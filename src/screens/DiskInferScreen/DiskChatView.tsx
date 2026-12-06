import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {KeyboardAvoidingView} from 'react-native-keyboard-controller';
import Animated from 'react-native-reanimated';
import {observer} from 'mobx-react';
import {Icon, IconButton} from 'react-native-paper';
import {launchImageLibrary} from 'react-native-image-picker';

import {ensurePhotoPermission} from '../../utils/androidPermission';
import {persistPickedImage} from '../../utils/imageStorage';

import {SubHeader} from '../../components/SubHeader';
import {GlassButton as Button} from '../../components/GlassButton';
import {SurfaceCard} from '../../components/GlassSurface';
import {PAGE_FADE, usePageFade} from '../../components/PageFade';
import {SceneExitContext} from '../../components/SceneEnterShell';
import {MOTION_ENABLED} from '../../utils/disableMotion';
import {useTheme} from '../../hooks';
import {uiStore} from '../../store';
import {
  diskFrostedBase,
  diskIconMaterial,
  diskSendMaterial,
} from './buttonMaterial';
import {cardBg, cardRadius} from '../../theme/cards';
import {DISK_ENGINE_VISION} from './engineCapabilities';
import {
  saveDiskConversation,
  type DiskConversation,
  type DiskHistoryMsg,
} from './diskHistory';
import {activateKeepAwake, deactivateKeepAwake} from '../../utils/keepAwake';
import {
  DISKINFER_EVENTS,
  diskInferCancel,
  diskInferStart,
  subscribeDiskInfer,
  type DiskInferStartOpts,
} from '../../specs/NativeDiskInfer';

/** 生成期间保屏幕/CPU 不休眠（原生缺失时静默忽略）。 */
const setKeepAwake = (on: boolean) => {
  try {
    if (on) {
      activateKeepAwake();
    } else {
      deactivateKeepAwake();
    }
  } catch {
    /* ignore */
  }
};

/**
 * 磁盘推理 · 极简对话视图（自包含，无导航依赖）。
 *
 * 用内置磁盘引擎（libdiskinfer.so）做「一次问、一次答」：
 *   · 只保留消息列表 + 输入框 + 发送/停止 —— 图片、模型切换、思考、搜索、
 *     工具、多会话等扩展坞里的功能一律没有（本引擎用不了，留着只会误点）。
 *   · 发送时走引擎自带的对话模式（`-cnv --jinja`）：引擎读模型 GGUF 里
 *     自带的模板自动套格式（Llama3/Qwen/Gemma/Mistral 各家格式都认），
 *     历史压成纯文本走 `-sys`，当前问题走 `-p`，不再手拼 User:/Assistant:。
 *   · 每个字都要重读整份模型，很慢 —— 可随时「停止」。
 */

const MAX_HISTORY_TURNS = 4;

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  error?: boolean;
  /** 用户消息带的识图缩略图（file:// uri），气泡内显示，历史一并保存。 */
  imageUri?: string;
  /** 本轮真实计时（完成后挂到助手消息上，显示为底部小字）。 */
  stats?: {
    totalSec: number;
    firstSec: number;
    chars: number;
    secPerChar: number;
  };
}

export interface DiskChatBase {
  nCtx: number;
  /** 单轮回答字数上限（配置页「最多生成 n」滑条，默认 1000）。 */
  nPredict: number;
  ubatch: number;
  threads: number;
  temp: number;
  topK: number;
  topP: number;
  arenaAuto: boolean;
  arenaMb: number;
  oDirect: boolean;
  mlock: boolean;
  prefetch: boolean;
  verbose: boolean;
  debug: boolean;
  lookahead: number;
  bandwidthMbS: number;
}

interface Props {
  modelPath: string;
  modelName?: string;
  secPerTok: number;
  base: DiskChatBase;
  /**
   * 视觉投影文件（mmproj）真实路径。为空 = 纯文本模式，输入框不显示图片按钮；
   * 非空 = 模型可以识图，按钮点亮。
   */
  mmprojPath?: string;
  /** 从「历史记录」打开时带进来的消息；新对话不传。 */
  initialMessages?: DiskHistoryMsg[];
  /** 历史记录里的会话 id；新对话不传则自动生成一个。 */
  conversationId?: string;
  /** 落盘成功后回传最新列表，让配置页的历史记录即时刷新。 */
  onPersisted?: (list: DiskConversation[]) => void;
  onClose: () => void;
}

let seq = 0;
const nextId = () => `m${++seq}`;

/**
 * 引擎日志 / 交互横幅识别（兜底）。
 *
 * 新 APK 的原生层已加 `--log-disable` + `--single-turn`，正常不该再有这些行；
 * 但没重新编译的旧 APK 仍会把模型加载日志、交互横幅和 stdout 合并流进来。
 * 这里挡掉明确的引擎噪声，保证对话气泡里只有模型真正说的话。
 * 下面这些前缀不会出现在正常回答里（刻意不含 `chat_` / `error:` 这类
 * 可能出现在正文或需要展示给用户的词）。
 */
const ENGINE_NOISE =
  /^(==|- Press |- To return |- If you want |llama_|ggml_|gguf_|print_info|main:|generate:|system_info|warning:)/;
const isEngineNoise = (line: string): boolean => {
  const t = line.trimStart();
  return t === '>' || ENGINE_NOISE.test(t);
};

/**
 * 把消息文本按 <think>…</think> 切成「思考段 / 回答段」序列。
 *
 * 推理模型（DeepSeek-R1 系等）会在正文里吐 <think> 标签，原生层 --reasoning
 * off 不做解析、原样透传。解析每次跑在**完整累积文本**上，所以 token 分块
 * 把标签切在中间也不会漏判。没有标签的普通模型输出 → 单个 answer 段，
 * 渲染与从前完全一致。
 */
interface ThinkSegment {
  kind: 'think' | 'answer';
  text: string;
  /** think 段专属：还没等到 </think>（仍在思考）。 */
  open?: boolean;
}

const parseThinkSegments = (text: string): ThinkSegment[] => {
  // 模板自动补开标签的情形（Qwen3 系的 --jinja 模板在 prompt 末尾自带
  // "<think>\n"，模型正文里只出现闭合的 </think>）：它之前的内容是思考。
  // 限制：闭合标签到达前无法预判是思考，流式期间先按普通回答显示，
  // 收到 </think> 后整体回溯成思考块（完成后默认收起，可点开回看）。
  if (!text.includes('<think>') && text.includes('</think>')) {
    const cut = text.indexOf('</think>');
    const segs: ThinkSegment[] = [];
    const thought = text.slice(0, cut).trim();
    if (thought) {
      segs.push({kind: 'think', text: thought, open: false});
    }
    const answer = text.slice(cut + '</think>'.length).replace(/^\s+/, '');
    if (answer) {
      segs.push({kind: 'answer', text: answer});
    }
    return segs.length ? segs : [{kind: 'answer', text: ''}];
  }
  const segs: ThinkSegment[] = [];
  let rest = text;
  let first = true;
  for (;;) {
    const start = rest.indexOf('<think>');
    if (start === -1) {
      // 思考块后的回答段掐掉开头换行；开头前的普通文本原样保留
      const body = first ? rest : rest.replace(/^\s+/, '');
      if (body) {
        segs.push({kind: 'answer', text: body});
      }
      return segs;
    }
    const before = first ? rest.slice(0, start) : rest.slice(0, start);
    if (before) {
      segs.push({kind: 'answer', text: before});
    }
    const after = rest.slice(start + '<think>'.length);
    const end = after.indexOf('</think>');
    if (end === -1) {
      segs.push({kind: 'think', text: after, open: true});
      return segs;
    }
    segs.push({kind: 'think', text: after.slice(0, end), open: false});
    rest = after.slice(end + '</think>'.length);
    first = false;
  }
};

/** 思考区块（DeepSeek 同款交互）：思考中随流展开，结束后默认收起、可点开。 */
const ThinkBlock: React.FC<{
  seg: {text: string; open?: boolean};
  streaming: boolean;
}> = ({seg, streaming}) => {
  const theme = useTheme();
  const s = React.useMemo(() => thinkStyles(theme), [theme]);
  const [collapsed, setCollapsed] = useState(true);
  const open = !!seg.open;
  // 真正的「思考中」= 还没等到 </think> 且仍在流式生成。生成结束但仍无
  // 闭合标签（token 预算耗尽被截断）也算已结束，不能永远转圈。
  const stillThinking = open && streaming;
  // 思考未结束强制展开；结束后默认收起（collapsed=true），点标题可展开回看
  const expanded = stillThinking || !collapsed;
  const body = seg.text.trim();
  if (!body && !open) {
    return null;
  }
  return (
    <View style={s.box}>
      <View style={s.headRow}>
        {stillThinking ? (
          <ActivityIndicator size="small" style={s.headSpin} />
        ) : (
          <IconButton
            icon="lightbulb-outline"
            size={14}
            iconColor={theme.colors.onSurfaceVariant}
            style={s.headIcon}
          />
        )}
        <Text style={s.label}>{stillThinking ? '思考中…' : '已深度思考'}</Text>
        {!stillThinking ? (
          <IconButton
            icon={expanded ? 'chevron-up' : 'chevron-down'}
            size={16}
            iconColor={theme.colors.onSurfaceVariant}
            onPress={() => setCollapsed(c => !c)}
            style={s.chev}
          />
        ) : null}
      </View>
      {expanded && body ? <Text style={s.body}>{body}</Text> : null}
    </View>
  );
};

const thinkStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    box: {
      marginTop: 2,
      marginBottom: 4,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 5,
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.06)'
        : 'rgba(0,0,0,0.05)',
    },
    headRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    headSpin: {marginRight: 4},
    headIcon: {margin: 0},
    chev: {margin: 0},
    label: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      flexShrink: 1,
    },
    body: {
      marginTop: 4,
      fontSize: 12.5,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
  });

/**
 * 【已停用 · 保留供参考】把最近几轮压成纯文本随 `-sys` 交给引擎。
 *
 * 停用原因（2026-11-17 真机实证）：手拼的「用户：/助手：」与 --jinja 模型
 * 自带模板冲突，且会把上一轮的识图乱码当背景喂给模型，滚雪球污染后续回答。
 * 现在改单轮问答，-sys 不再传历史，send() 里已移除调用。
 *
 * 原设计说明（为何当初不手拼进 -p）：各家模型的对话格式完全
 * 不同（Llama3 的 `<|start_header_id|>`、Gemma 的 `<start_of_turn>`、
 * Qwen 的 `<|im_start|>`），手拼只对 ChatML 系勉强有效，对其它模型等于
 * 用错语法 —— 会答非所问、甚至停不下来继续自问自答。
 *
 * 现在改走引擎自带的 `-cnv --jinja`：它读 GGUF 里自带的模板自动套格式，
 * `-p` 只放当前这一句，历史则以纯文本背景放在 `-sys`。
 *
 * maxChars 按 n_ctx 估算，从最新往回保留，避免撑爆上下文。
 */
const buildHistory = (msgs: ChatMsg[], maxChars: number): string => {
  const recent = msgs.slice(-MAX_HISTORY_TURNS * 2);
  const lines: string[] = [];
  for (const m of recent) {
    if (!m.text.trim() || m.error) {
      continue;
    }
    lines.push(`${m.role === 'user' ? '用户' : '助手'}：${m.text}`);
  }
  const picked: string[] = [];
  let total = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (total + lines[i].length + 1 > maxChars) {
      break;
    }
    picked.unshift(lines[i]);
    total += lines[i].length + 1;
  }
  return picked.join('\n');
};

export const DiskChatView: React.FC<Props> = observer(
  ({
    modelPath,
    modelName,
    secPerTok,
    base,
    mmprojPath,
    initialMessages,
    conversationId,
    onPersisted,
    onClose,
  }) => {
    const theme = useTheme();
    // themeStyle 不进 useTheme 的缓存键，切换「液态玻璃」时 theme 引用不变 →
    // 显式作为依赖，保证磨砂底即时重算。
    const themeStyle = uiStore.themeStyle;
    const styles = React.useMemo(
      () => createStyles(theme, themeStyle),
      [theme, themeStyle],
    );
    const sendMat = diskSendMaterial(theme);
    const iconMat = diskIconMaterial(theme);

    // 与其他二级页同款页面级「淡化浮起」转场（本页是页内切换，不走 App 的
    // moreSub 转场，需自己挂一条进度轨道，否则切进来没有回弹感）。
    const fade = usePageFade();
    // layout 阶段先把进度钉到淡化态（绘制前，不会闪一帧全亮），下一帧播入。
    useLayoutEffect(() => {
      fade.setImmediate(0);
      const id = requestAnimationFrame(() => fade.playIn());
      return () => cancelAnimationFrame(id);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const [messages, setMessages] = useState<ChatMsg[]>(() =>
      (initialMessages ?? []).map(m => ({id: nextId(), ...m})),
    );
    const [draft, setDraft] = useState('');
    const [generating, setGenerating] = useState(false);
    // 识图：imagePath 交给引擎（真实路径，不带 file://）；imageUri 只给缩略图。
    const [imagePath, setImagePath] = useState<string | null>(null);
    const [imageUri, setImageUri] = useState<string | null>(null);
    const [pickingImage, setPickingImage] = useState(false);
    // 思考开关（默认关）：开启后引擎不传 --reasoning off，推理模型会先输出
    // <think> 思考内容（由 ThinkBlock 自动标记为「思考中/已深度思考」）。
    // 普通模型开了也没有副作用（只是不会出现思考块）。
    const [thinkOn, setThinkOn] = useState(false);
    const toggleThink = useCallback(() => {
      if (!thinkOn) {
        // 「模型不能思考」的提醒：无思考模板的模型开了等于没开；
        // 带图片的提问走视觉引擎（不认 --reasoning），不参与思考。
        Alert.alert(
          '思考已开启',
          '只对支持思考的模型生效（DeepSeek-R1、Qwen3 系列等）；普通模型开了也不会有思考内容。\n另外：带图片的提问走视觉引擎，不参与思考。',
          [{text: '知道了'}],
        );
      }
      setThinkOn(!thinkOn);
    }, [thinkOn]);

    // 引擎没编进 mtmd 时一律当纯文本：图片按钮不亮，避免传参害子进程直接退出。
    const canSeeImages = DISK_ENGINE_VISION && !!mmprojPath;

    /** 选一张图 → 转存成 App 私有目录的真实文件，给引擎用。 */
    const pickImage = useCallback(async () => {
      if (!canSeeImages) {
        Alert.alert(
          '还不能识图',
          DISK_ENGINE_VISION
            ? '当前模型没有指定视觉投影文件（mmproj）。请回到上一页「选择模型」，在「识图」里选一个和模型配套的 mmproj 文件。'
            : '内置引擎没有编进视觉模块（mtmd），这一版跑不了识图。换成带视觉能力的引擎后才能开。',
        );
        return;
      }
      if (pickingImage) {
        return;
      }
      try {
        if (!(await ensurePhotoPermission())) {
          return;
        }
        setPickingImage(true);
        const result = await launchImageLibrary({
          mediaType: 'photo',
          selectionLimit: 1,
          quality: 0.9,
          // 与主聊天栈一致：限 768 边长，否则视觉编码在手机上要几十秒。
          maxWidth: 768,
          maxHeight: 768,
        });
        const uri = result.assets?.[0]?.uri;
        if (!uri) {
          return;
        }
        const local = await persistPickedImage(uri);
        setImageUri(local);
        setImagePath(local.replace(/^file:\/\//, ''));
      } catch (e: any) {
        Alert.alert('选图失败', e?.message ?? String(e));
      } finally {
        setPickingImage(false);
      }
    }, [canSeeImages, pickingImage]);

    const clearImage = useCallback(() => {
      setImagePath(null);
      setImageUri(null);
    }, []);
    const listRef = useRef<ScrollView>(null);
    const generatingRef = useRef(false);
    generatingRef.current = generating;
    // 最新消息快照：send 里在 setState 之外拼 prompt 用（updater 不在调用时同步执行）。
    const messagesRef = useRef<ChatMsg[]>([]);
    messagesRef.current = messages;

    // 历史记录：同一条会话每次覆盖写同一个 id（打开旧记录时沿用原 id）
    const convIdRef = useRef(conversationId ?? `d${Date.now().toString(36)}`);
    // 本次进来有没有真的问过：没问就退出时不必重写（否则会把旧记录顶到最前）
    const dirtyRef = useRef(false);
    // 本轮真实计时：提问发出时刻 / 首个 token 到达时刻（统计小字用）
    const askT0Ref = useRef(0);
    const firstTokRef = useRef(0);

    /**
     * 把当前对话落盘（只存有实际内容的消息）。
     * 只在「生成结束 / 退出页面」时调用，不在流式过程中写 —— 磁盘推理本来
     * 就慢，每来一个 token 写一次闪存毫无必要，还会拖慢出字。
     */
    const persist = useCallback(
      (msgs: ChatMsg[]) => {
        const clean: DiskHistoryMsg[] = msgs
          .filter(m => m.text.trim() || m.error)
          .map(m => ({
            role: m.role,
            text: m.text,
            error: m.error,
            imageUri: m.imageUri,
          }));
        // 只有提问、没等到回答（启动就失败）的半截对话不留档
        if (!clean.some(m => m.role === 'assistant' && m.text.trim())) {
          return;
        }
        const firstUser = clean.find(m => m.role === 'user');
        saveDiskConversation({
          id: convIdRef.current,
          title:
            (firstUser?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) ||
            '磁盘对话',
          modelName: modelName ?? '',
          updatedAt: Date.now(),
          messages: clean,
        })
          .then(list => onPersisted?.(list))
          .catch(() => {});
      },
      [modelName, onPersisted],
    );

    // 生成结束（正常出字 / 出错 / 手动停止都会把 generating 置回 false）→ 落盘一次
    const wasGeneratingRef = useRef(false);
    useEffect(() => {
      if (wasGeneratingRef.current && !generating) {
        persist(messagesRef.current);
      }
      wasGeneratingRef.current = generating;
    }, [generating, persist]);

    // 原生事件 → 追加到当前这条助手消息
    useEffect(() => {
      const sub = subscribeDiskInfer((event, payload) => {
        switch (event) {
          case DISKINFER_EVENTS.TOKEN:
            if (payload?.text) {
              if (firstTokRef.current === 0) {
                firstTokRef.current = Date.now();
              }
              const add = String(payload.text);
              if (isEngineNoise(add)) {
                break;
              }
              setMessages(prev => {
                const copy = [...prev];
                const last = copy[copy.length - 1];
                if (last && last.role === 'assistant') {
                  copy[copy.length - 1] = {...last, text: last.text + add};
                }
                return copy;
              });
            }
            break;
          case DISKINFER_EVENTS.STATE:
            if (payload?.state === 'decode') {
              setGenerating(true);
            }
            break;
          case DISKINFER_EVENTS.DONE:
          case DISKINFER_EVENTS.ERROR: {
            setGenerating(false);
            setKeepAwake(false);
            const isErr = event === DISKINFER_EVENTS.ERROR;
            const msg = payload?.message ?? '未知错误';
            // 真实计时（JS 侧）：总耗时=提问→完成；首字等待=加载+预填充；
            // 生成速度=（总-首字等待）/字数。不依赖原生 STATS 的估算字段。
            const t0 = askT0Ref.current;
            const ft = firstTokRef.current;
            const totalSec = t0 ? (Date.now() - t0) / 1000 : 0;
            const firstSec = t0 && ft ? Math.max(0, (ft - t0) / 1000) : 0;
            const genSec = Math.max(0, totalSec - firstSec);
            setMessages(prev => {
              const copy = [...prev];
              const last = copy[copy.length - 1];
              if (last && last.role === 'assistant' && !last.text) {
                copy[copy.length - 1] = isErr
                  ? {...last, text: `⚠️ ${msg}`, error: true}
                  : {...last, text: '（无输出）'};
                return copy;
              }
              // 正常出字完成 → 统计小字挂到最后一条助手消息（出错不挂）
              if (
                !isErr &&
                last &&
                last.role === 'assistant' &&
                last.text.trim() &&
                totalSec > 0
              ) {
                const chars = last.text.trim().length;
                copy[copy.length - 1] = {
                  ...last,
                  stats: {
                    totalSec,
                    firstSec,
                    chars,
                    secPerChar: chars > 0 ? genSec / chars : 0,
                  },
                };
              }
              return copy;
            });
            break;
          }
          default:
            break;
        }
      });
      return () => sub.remove();
    }, []);

    // 卸载即取消（避免离开后子进程还在跑）
    useEffect(
      () => () => {
        diskInferCancel();
        setKeepAwake(false);
      },
      [],
    );

    const scrollToEnd = () => {
      listRef.current?.scrollToEnd({animated: true});
    };

    const stop = useCallback(() => {
      diskInferCancel();
      setKeepAwake(false);
      setGenerating(false);
    }, []);

    const send = useCallback(() => {
      const text = draft.trim();
      if (!text || generatingRef.current) {
        return;
      }
      setDraft('');
      setGenerating(true);
      setKeepAwake(true);
      dirtyRef.current = true;
      askT0Ref.current = Date.now();
      firstTokRef.current = 0;
      // 用 ref 拿最新消息，在 setState 之外拼 prompt
      // （React 的 updater 不在调用时同步执行，不能在里面给 prompt 赋值）。
      // 图片随消息走：uri 留在气泡里显示（引擎用 imagePath，这里只留展示）。
      const sentImageUri = imageUri;
      const userMsg: ChatMsg = {
        id: nextId(),
        role: 'user',
        text,
        imageUri: sentImageUri ?? undefined,
      };
      const assistantMsg: ChatMsg = {id: nextId(), role: 'assistant', text: ''};
      const nextMsgs = [...messagesRef.current, userMsg, assistantMsg];
      setMessages(nextMsgs);
      // 单轮问答：只把当前这一句作为 `-p` 交给引擎，不注入历史。
      // 磁盘页走 --jinja（模型自带对话模板），而历史是手拼的「用户：/助手：」
      // 纯文本，两套格式冲突；更严重的是一旦某轮识别/生成出乱码，乱码会被
      // 当成历史背景继续喂给模型，滚雪球式污染后续所有回答——实测识图轮
      // 输出 yuki_yuki 后，再问「你好」也回 yuki_yuki + [end of text]。
      // 历史仍保存在本机、界面左侧可回看，只是不再作为模型上下文。
      const hasImage = !!imagePath;

      // 识图专用引导词：视觉模型默认爱只吐一个 Danbooru 标签（真机实测识图
      // 只回 `ayaka_(genshin_impact)` 这种角色代号，不是一句正常回答），根因
      // 是识图轮此前没给任何引导，模型便按训练习惯打标签。
      //
      // 关键：引导词拼进 -p（用户问题）前面，而不是放进 -sys。
      // 用户这台是 Gemma3——它的 jinja 对话模板没有独立 system 角色，-sys 在
      // --jinja 下会被忽略或塞错位置，引导词白发。-p 通道一定进模型输入，稳。
      // 纯文本轮不加引导，保持原样（不回退历史污染修复）。
      const VISION_GUIDE =
        '请仔细观察这张图片，用简洁的中文自然语言描述你看到的内容（人物、场景、动作等），写成完整通顺的句子。不要只输出标签、角色代号或括号注释。';
      const finalPrompt = hasImage ? `${VISION_GUIDE}\n\n${text}` : text;

      // 上下文自动放宽：回答上限来自滑条（默认 1000），而配置页默认 nCtx
      // 只有 256——不放宽的话 nPredict 会被 nCtx-8 钳到 248，上限改了也白
      // 改。文本模式按「prompt 粗估 + 回答上限 + 余量」抬高（中文约 0.5~0.7
      // token/字，除以 2 属宽松低估），上限 4608 防手滑；识图模式原就抬到
      // 2048（视觉 token 通常 256~1024），但长回答可能还不够，同样按
      // prompt+回答+视觉预算抬，不够会报上下文溢出。
      const replyCap = Math.max(8, Math.min(base.nPredict, 2048));
      const promptEst = Math.ceil(finalPrompt.length / 2) + 16;
      const nCtx = hasImage
        ? Math.max(base.nCtx, 2048, replyCap + promptEst + 1088)
        : Math.max(base.nCtx, Math.min(replyCap + promptEst + 32, 4608));

      const opts: DiskInferStartOpts = {
        modelPath,
        prompt: finalPrompt,
        nPredict: Math.max(8, Math.min(replyCap, nCtx - 8)),
        nCtx,
        ubatch: base.ubatch,
        threads: base.threads,
        temp: base.temp,
        topK: base.topK,
        topP: base.topP,
        mode: 'chat',
        // 空 sys：引导已拼进 prompt，不走 -sys（Gemma3 无独立 system 角色）。
        // 也不塞历史，避免乱码经 -sys 滚雪球污染（见上方注释）。
        // 原生端 sys.isNotEmpty() 为 false 时不拼 -sys，故空串安全。
        sys: '',
        arenaAuto: base.arenaAuto,
        arenaMb: base.arenaMb,
        oDirect: base.oDirect,
        mlock: base.mlock,
        prefetch: base.prefetch,
        verbose: base.verbose,
        debug: base.debug,
        lookahead: base.lookahead,
        bandwidthMbS: base.bandwidthMbS,
        // 只有真带了图片才把 mmproj / image 交出去（引擎据此加载视觉编码器）。
        mmprojPath: hasImage ? mmprojPath : undefined,
        imagePath: (hasImage ? imagePath : undefined) ?? undefined,
        // 思考开关：仅文本轮生效（识图轮走视觉引擎，原生侧不加思考参数）。
        reasoning: thinkOn && !hasImage,
      };
      // 图片已交给引擎，立刻清掉预览，避免下一轮重复带同一张图。
      if (hasImage) {
        clearImage();
      }
      diskInferStart(opts).catch((e: any) => {
        setGenerating(false);
        setKeepAwake(false);
        setMessages(prev => {
          const copy = [...prev];
          const last = copy[copy.length - 1];
          if (last && last.role === 'assistant') {
            copy[copy.length - 1] = {
              ...last,
              text: `⚠️ 启动失败：${e?.message ?? e}`,
              error: true,
            };
          }
          return copy;
        });
      });
    }, [
      draft,
      modelPath,
      base,
      imagePath,
      imageUri,
      mmprojPath,
      clearImage,
      thinkOn,
    ]);

    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
      () => () => {
        if (closeTimer.current) {
          clearTimeout(closeTimer.current);
        }
      },
      [],
    );

    const handleClose = useCallback(() => {
      diskInferCancel();
      // 退出前再存一次：用户点了「停止」或生成到一半就退出时也能留下记录
      // （没问过任何一句就直接退出时不写，避免无意义地把旧记录顶到最前）
      if (dirtyRef.current) {
        persist(messagesRef.current);
      }
      if (closeTimer.current) {
        clearTimeout(closeTimer.current);
      }
      if (!MOTION_ENABLED) {
        onClose();
        return;
      }
      // 返回配置页时先渐隐，进出动效与其他二级页一致。
      fade.playOut();
      // 与 ChatScreen / SettingsScreen / GptSovitsScreen 对齐：淡出实际只播
      // exit*0.92（276ms，见 PageFade 的 EXIT_DURATION_RATIO）。此前这里用
      // 完整 exit(300ms)，淡出播完后页面还要在 floor(0.2) 透明度上多停 24ms
      // 才 onClose，低端机上会被看成「卡一下」。
      closeTimer.current = setTimeout(
        onClose,
        Math.round(PAGE_FADE.exit * 0.92),
      );
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [onClose, persist]);

    // 硬件返回：本页是页内视图，必须回到配置页而不是直接退回「更多」列表。
    // 后注册先执行，return true 会挡住 Drawer 壳（SceneEnterShell）的监听。
    useEffect(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        handleClose();
        return true;
      });
      return () => sub.remove();
    }, [handleClose]);

    return (
      <Animated.View
        renderToHardwareTextureAndroid={fade.hardwareTex}
        style={[styles.page, fade.animatedStyle]}>
        <KeyboardAvoidingView style={styles.page} behavior="padding">
          {/* 局部屏蔽 SceneExitContext：否则 SubHeader 返回键会走 Drawer 壳的
              requestExit，与本页 fade 叠成双层转场、多等一次延时。 */}
          <SceneExitContext.Provider value={null}>
            <SubHeader
              title="磁盘对话"
              onBack={handleClose}
              pinned
              subtitle={
                modelName
                  ? `${modelName} · 约 ${Math.round(secPerTok)} 秒/字`
                  : `约 ${Math.round(secPerTok)} 秒/字`
              }
              right={
                <SurfaceCard
                  noPressScale
                  flatMaterial
                  onPress={toggleThink}
                  tint={
                    thinkOn
                      ? theme.colors.secondary
                      : theme.colors.surfaceVariant
                  }
                  rimWidth={1.6}
                  style={styles.thinkBtn}>
                  <View style={styles.thinkBtnRow}>
                    <Icon
                      source={
                        thinkOn ? 'lightbulb-on-outline' : 'lightbulb-outline'
                      }
                      size={12}
                      color={
                        thinkOn
                          ? theme.colors.onSecondary
                          : theme.colors.onSurfaceVariant
                      }
                    />
                    <Text
                      style={[
                        styles.thinkBtnText,
                        {
                          color: thinkOn
                            ? theme.colors.onSecondary
                            : theme.colors.onSurfaceVariant,
                        },
                      ]}>
                      思考
                    </Text>
                  </View>
                </SurfaceCard>
              }
            />
          </SceneExitContext.Provider>

          <ScrollView
            ref={listRef}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            onContentSizeChange={scrollToEnd}
            keyboardShouldPersistTaps="handled">
            {messages.length === 0 ? (
              <SurfaceCard noPressScale style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>输入问题开始</Text>
                <Text style={styles.empty}>
                  每个字约 {Math.round(secPerTok)} 秒，可随时点「停止」。
                </Text>
              </SurfaceCard>
            ) : null}
            {messages.map((m, i) => {
              const isUser = m.role === 'user';
              // 正在生成、且这条助手消息还没出字 → 气泡内显示转圈（不再另起一个气泡）
              const thinking = m.role === 'assistant' && generating && !m.text;
              // 已开始出字但还没出完 → 文字旁挂小转圈，标记"正在加载中"
              const streaming =
                m.role === 'assistant' &&
                generating &&
                !!m.text &&
                i === messages.length - 1;
              return (
                <View
                  key={m.id}
                  style={[
                    styles.bubble,
                    isUser ? styles.bubbleUser : styles.bubbleAssistant,
                    m.error ? styles.bubbleError : null,
                  ]}>
                  {isUser && m.imageUri ? (
                    <Image
                      source={{uri: m.imageUri}}
                      style={styles.bubbleImg}
                    />
                  ) : null}
                  {thinking ? (
                    <ActivityIndicator size="small" />
                  ) : isUser ? (
                    <View style={styles.bubbleRow}>
                      <Text style={[styles.bubbleText, styles.bubbleTextUser]}>
                        {m.text}
                      </Text>
                    </View>
                  ) : (
                    parseThinkSegments(m.text).map((seg, si, arr) =>
                      seg.kind === 'think' ? (
                        <ThinkBlock
                          key={si}
                          seg={seg}
                          streaming={streaming && si === arr.length - 1}
                        />
                      ) : (
                        <View key={si} style={styles.bubbleRow}>
                          <Text style={styles.bubbleText}>{seg.text}</Text>
                          {streaming && si === arr.length - 1 ? (
                            <ActivityIndicator
                              size="small"
                              style={styles.streamSpin}
                            />
                          ) : null}
                        </View>
                      ),
                    )
                  )}
                  {m.stats ? (
                    <Text style={styles.statsLine}>
                      {`耗时 ${m.stats.totalSec.toFixed(1)} 秒${
                        m.stats.firstSec > 0
                          ? `（首字等待 ${m.stats.firstSec.toFixed(1)} 秒）`
                          : ''
                      } · 生成 ${m.stats.chars} 字${
                        m.stats.secPerChar > 0
                          ? ` · 约 ${m.stats.secPerChar.toFixed(1)} 秒/字`
                          : ''
                      }`}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </ScrollView>

          {imageUri ? (
            <View style={styles.imageBar}>
              <Image source={{uri: imageUri}} style={styles.imageThumb} />
              <Text style={styles.imageHint} numberOfLines={2}>
                发送时会一起识别（上下文自动提到 2048）
              </Text>
              <IconButton
                icon="close"
                size={18}
                onPress={clearImage}
                style={styles.imageClear}
              />
            </View>
          ) : null}

          <View style={styles.inputBar}>
            {/* 引擎没编进 mtmd 时不显示选图按钮：点了一定失败，留着就是误导 */}
            {DISK_ENGINE_VISION ? (
              <View
                style={[
                  styles.imageBtnWrap,
                  iconMat,
                  generating || pickingImage ? styles.imageBtnWrapOff : null,
                ]}>
                <IconButton
                  icon="image-plus"
                  size={22}
                  onPress={pickImage}
                  disabled={generating || pickingImage}
                  iconColor={
                    canSeeImages
                      ? theme.colors.primary
                      : theme.colors.onSurfaceVariant
                  }
                  style={styles.imageBtn}
                />
              </View>
            ) : null}
            <TextInput
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              placeholder={canSeeImages ? '输入问题，或选一张图…' : '输入问题…'}
              placeholderTextColor={theme.colors.onSurfaceVariant}
              multiline
              editable={!generating}
            />
            {generating ? (
              <Button
                mode="contained"
                icon="stop"
                style={[styles.sendBtn, sendMat]}
                textColor={theme.colors.primary}
                onPress={stop}>
                停止
              </Button>
            ) : (
              <Button
                mode="contained"
                icon="send"
                style={[styles.sendBtn, sendMat]}
                textColor={theme.colors.primary}
                disabled={!draft.trim()}
                onPress={send}>
                发送
              </Button>
            )}
          </View>
        </KeyboardAvoidingView>
      </Animated.View>
    );
  },
);

const createStyles = (
  theme: ReturnType<typeof useTheme>,
  themeStyle: string,
) => {
  // 液态玻璃下输入框也用不透明磨砂底，避免半透明叠玻璃看不清。
  const inputMat =
    themeStyle === 'liquid-glass' ? diskFrostedBase(theme) : null;
  return StyleSheet.create({
    page: {flex: 1},
    list: {flex: 1},
    listContent: {paddingHorizontal: 14, paddingTop: 12, paddingBottom: 16},
    // 空状态小卡：与其他二级页同源的玻璃/实底卡，不再让说明文字裸贴壁纸
    emptyCard: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    emptyTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    empty: {
      fontSize: 12.5,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
      marginTop: 5,
    },
    bubble: {
      maxWidth: '86%',
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 9,
      marginBottom: 10,
    },
    bubbleUser: {
      alignSelf: 'flex-end',
      backgroundColor: theme.colors.primary,
      borderBottomRightRadius: 4,
    },
    bubbleAssistant: {
      alignSelf: 'flex-start',
      backgroundColor: theme.colors.surfaceVariant,
      borderBottomLeftRadius: 4,
    },
    bubbleError: {
      backgroundColor: theme.dark
        ? 'rgba(239,83,80,0.16)'
        : 'rgba(198,40,40,0.10)',
    },
    bubbleText: {
      fontSize: 14,
      lineHeight: 21,
      color: theme.colors.onSurface,
      flexShrink: 1,
    },
    bubbleTextUser: {color: '#fff'},
    // 文字 + 流式小转圈的横向排布
    bubbleRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 6,
    },
    streamSpin: {marginBottom: 3},
    // 用户气泡里的识图缩略图
    bubbleImg: {
      width: 160,
      height: 120,
      borderRadius: 10,
      marginBottom: 6,
      backgroundColor: 'rgba(0,0,0,0.15)',
    },
    // 回答完成后的统计小字
    statsLine: {
      marginTop: 6,
      fontSize: 11,
      lineHeight: 15,
      color: theme.colors.onSurfaceVariant,
    },
    // 已选图片的预览条（仅选过图时出现）
    imageBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginHorizontal: 12,
      marginBottom: 2,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceVariant,
    },
    imageThumb: {
      width: 40,
      height: 40,
      borderRadius: 8,
      backgroundColor: theme.colors.surface,
    },
    imageHint: {
      flex: 1,
      fontSize: 11.5,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
    },
    imageClear: {margin: 0},
    // 圆角也给 IconButton 自己一份：paper 内部容器是 overflow:hidden，
    // 这样水波纹会收在圆角里，而不用给外层加 overflow（避开 Android
    // elevation + overflow:hidden 吞子内容的老问题）
    imageBtn: {margin: 0, borderRadius: 12},
    // 选图图标的磨砂小底：40×40 圆角方块，颜色/描边/阴影由 diskIconMaterial 给
    imageBtnWrap: {
      width: 40,
      height: 40,
      borderRadius: 12,
      marginBottom: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    imageBtnWrapOff: {opacity: 0.45},
    inputBar: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 10,
      // 底部多留 12：整栏（含选图预览条）整体上移，不压手势条
      paddingBottom: 22,
    },
    input: {
      flex: 1,
      minHeight: 44,
      maxHeight: 140,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: inputMat?.borderColor ?? theme.colors.outlineVariant,
      backgroundColor: inputMat?.backgroundColor ?? theme.colors.surfaceVariant,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      lineHeight: 21,
      color: theme.colors.onSurface,
      textAlignVertical: 'top',
    },
    sendBtn: {borderRadius: 14, paddingVertical: 4},
    // 顶栏右侧的思考开关按钮
    // height 只负责把按钮定成 30px；alignSelf 防止被 SubHeader 整条拉成竖长条。
    // ⚠️ 这里的 justifyContent 对图标文字**不起作用**：SurfaceCard(flatMaterial,
    // onPress) 在 MIUIX/液态下会再套一层 flex:1 的 TouchableOpacity，把 30px
    // 占满，外层的居中就被架空了。真正居中在 thinkBtnRow 里做。
    thinkBtn: {
      borderRadius: 9,
      paddingHorizontal: 3,
      paddingVertical: 0,
      marginRight: 2,
      minWidth: 0,
      height: 30,
      alignSelf: 'center',
      justifyContent: 'center',
    },
    // ⚠️ 2026-11-25 修正「图标文字偏上」的真正根因：
    // 内容行原本写死 height:22，而父层是 flex:1 的 TouchableOpacity(30px)，
    // 它没有居中设置 → 22px 行默认贴顶、下方空 8px，看起来就是整体偏上。
    // 之前反复改外层按钮的 justifyContent 都够不到这一层，所以一直没好。
    // 改成 flex:1 让内容行撑满 30px 后，本行的 alignItems:'center'
    // （row 方向即垂直居中）才真正把图标和文字放到按钮正中。
    // 标准风格下父层 justifyContent:center 与此处 flex:1 结果一致，观感不变。
    thinkBtnRow: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 1,
    },
    thinkBtnText: {fontSize: 11, fontWeight: '600', textAlign: 'center'},
  });
};

export default DiskChatView;
