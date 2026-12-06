/* eslint-disable react-native/no-inline-styles */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Alert,
  AppState,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import {Icon, IconButton} from 'react-native-paper';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Clipboard from '@react-native-clipboard/clipboard';
import DeviceInfo from 'react-native-device-info';
import * as RNFS from '@dr.pogodin/react-native-fs';
import {observer} from 'mobx-react';

import {Entrance} from '../../components/Entrance';
import {SectionLabel} from '../../components/SectionLabel';
import {PillLabel} from '../../components/PillLabel';
import {SurfaceCard} from '../../components/GlassSurface';
import {GlassButton as Button} from '../../components/GlassButton';
import {SliderRow as SharedSliderRow} from '../../components/SliderRow/SliderRow';
import {diskButtonMaterial} from './buttonMaterial';
import {PressScale} from './PressScale';
import {getCpuCoreCount} from '../../utils/deviceCapabilities';
import {useTheme} from '../../hooks';
import {modelStore, uiStore} from '../../store';
import {DeviceEventEmitter} from 'react-native';
import {Theme, Model, ModelType} from '../../utils/types';
import {createStyles} from './styles';
import {
  diskInferAvailable,
  diskInferEngineInstalled,
  diskInferIsReady,
  diskInferCancel,
  diskInferBenchRead,
  DISKINFER_EVENTS,
} from '../../specs/NativeDiskInfer';
import {
  copyContentUriToFile,
  isAllFilesAccessGranted,
  isProcFdPath,
  pickGgufFile,
  requestAllFilesAccess,
  resolveRealPathIfAccessible,
} from '../../services/modelUri';
import {activateKeepAwake, deactivateKeepAwake} from '../../utils/keepAwake';
import DiskChatView from './DiskChatView';
import {DISK_ENGINE_VISION} from './engineCapabilities';
import {
  clearDiskHistory,
  fmtHistoryTime,
  loadDiskHistory,
  removeDiskConversation,
  type DiskConversation,
} from './diskHistory';

/**
 * 磁盘推理（实验）· 二级页 —— 已接原生引擎，缺引擎/缺真实路径则不可用。
 *
 * 目标能力（来自 Horn-Studio/diskinfer-android）：llama.cpp no_alloc +
 * ggml 节点级回调，权重常驻磁盘、按张量 pread 进固定 arena、LRU 换出。
 * 代价：每个 token 都要把整份模型读一遍，实测 7~30 秒/字，只适合极限
 * 场景或把玩，不进主聊天栈。
 *
 * 主体已接入：原生模块 DiskInfer（libdiskinfer.so = 上游 llama-completion 二进制）。
 * 只有 APK 内置二进制、且所选模型有「子进程可读的真实路径」时才可推理；
 * 不满足条件时按钮禁用并说明原因，不做模拟输出。
 *
 * 真实引擎接入点（已实现）：
 *   NativeModules.DiskInfer.start(opts) / cancel() /
 *   DeviceEventEmitter: DiskInferState / DiskInferToken / DiskInferStats /
 *                       DiskInferLog / DiskInferDone / DiskInferError
 * 下载模型（fullPath 真实路径）可直接用；SAF content:// 引用需先下载到 App
 * 或授权「所有文件访问」得到真实路径，否则子进程读不到。
 */

// v2：默认值改为按本机性能分档（线程/上下文/ubatch/生成数）。升版本让新默认生效一次；
// 之后用户手调的值一律持久化，不再被默认覆盖。
const PREFS_KEY = 'diskinfer.prefs.v2';
/** 顺序读闪存的典型带宽（README 实测 150~250 MB/s），仅用于估算。 */
const BANDWIDTH_MB_S = 200;
/** 纯计算耗时的粗略估计（秒/token），与 io 相加得到 s/tok。 */
const CMP_SEC = 8;

type ChatMode = 'raw' | 'chat';

interface Prefs {
  modelId: string;
  arenaAuto: boolean;
  arenaMb: number;
  nCtx: number;
  nPredict: number;
  ubatch: number;
  threads: number;
  temp: number;
  topK: number;
  topP: number;
  mode: ChatMode;
  sys: string;
  prompt: string;
  oDirect: boolean;
  mlock: boolean;
  prefetch: boolean;
  verbose: boolean;
  debug: boolean;
  lookahead: number;
  /** 识图用的视觉投影文件真实路径（mmproj-*.gguf），空 = 纯文本模式。 */
  mmprojPath: string;
  /** 同上，只用于界面显示文件名。 */
  mmprojName: string;
}

const DEFAULT_PREFS: Prefs = {
  modelId: '',
  arenaAuto: true,
  arenaMb: 512,
  nCtx: 256,
  nPredict: 1000,
  ubatch: 4,
  threads: 4,
  temp: 0.3,
  topK: 20,
  topP: 0.95,
  mode: 'raw',
  sys: '',
  prompt: 'The capital of France is',
  oDirect: true,
  mlock: true,
  prefetch: false,
  verbose: false,
  debug: false,
  lookahead: 16,
  mmprojPath: '',
  mmprojName: '',
};

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, Math.round(v)));

const fmtBytes = (b: number) => {
  const mb = b / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(0)} MB`;
};

const fmtDuration = (sec: number) => {
  if (!isFinite(sec) || sec <= 0) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m > 0 ? `${m} 分 ${s} 秒` : `${s} 秒`;
};

/** 保屏幕/CPU 不休眠（复用 chat 推理同款 keepAwake）；原生缺失时静默忽略。 */
const setKeepAwake = (on: boolean) => {
  try {
    if (on) {
      activateKeepAwake();
    } else {
      deactivateKeepAwake();
    }
  } catch {
    /* 原生模块缺失时忽略 */
  }
};

type Styles = ReturnType<typeof createStyles>;

/**
 * 小节：浮空胶囊标题 + 一张玻璃卡。
 * collapsible = 参数类大卡片，默认折叠；标题底下**常驻**一张摘要小卡
 * （照「多引擎路由」二级页的 introCard：说明文字 + 主色当前值），
 * 展开时完整大卡追加在其下方。点小卡或标题都能切换。
 */
const Section: React.FC<{
  title: string;
  styles: Styles;
  index: number;
  children: React.ReactNode;
  tight?: boolean;
  collapsible?: boolean;
  defaultOpen?: boolean;
  summary?: string;
  summaryValue?: string;
  /** true = children 自带多张卡片，展开时不再套单层 SurfaceCard */
  cards?: boolean;
}> = ({
  title,
  styles,
  index,
  children,
  tight,
  collapsible = false,
  defaultOpen = false,
  summary,
  summaryValue,
  cards = false,
}) => {
  const theme = useTheme();
  const [open, setOpen] = useState(defaultOpen);
  const show = !collapsible || open;
  return (
    <Entrance index={index} screenKey="diskInfer">
      <View style={styles.section}>
        <Pressable
          onPress={collapsible ? () => setOpen(v => !v) : undefined}
          disabled={!collapsible}
          style={styles.sectionHead}>
          <SectionLabel
            title={title}
            style={
              collapsible
                ? [styles.titlePill, styles.titlePillInHead]
                : styles.titlePill
            }
          />
          {collapsible ? (
            <PillLabel style={styles.sectionToggle} radius={12}>
              <Text
                style={[
                  styles.sectionToggleText,
                  {color: theme.colors.primary},
                ]}>
                {open ? '收起' : '展开'}
              </Text>
              <Icon
                source={open ? 'chevron-up' : 'chevron-down'}
                size={20}
                color={theme.colors.primary}
              />
            </PillLabel>
          ) : null}
        </Pressable>
        {collapsible && (summary || summaryValue) ? (
          <PressScale
            onPress={() => setOpen(v => !v)}
            style={open ? styles.summaryCardSpacer : undefined}>
            <SurfaceCard noPressScale style={styles.summaryCard}>
              {summary ? (
                <Text style={styles.summaryText}>{summary}</Text>
              ) : null}
              {summaryValue ? (
                <Text style={styles.summaryValue}>{summaryValue}</Text>
              ) : null}
            </SurfaceCard>
          </PressScale>
        ) : null}
        {show ? (
          cards ? (
            <>{children}</>
          ) : (
            <SurfaceCard
              noPressScale
              style={tight ? [styles.card, styles.cardTight] : styles.card}>
              {children}
            </SurfaceCard>
          )
        ) : null}
      </View>
    </Entrance>
  );
};

const SwitchRow: React.FC<{
  label: string;
  hint?: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  styles: Styles;
  theme: Theme;
}> = ({label, hint, value, onValueChange, styles, theme}) => (
  <View style={styles.switchRow}>
    <View style={styles.switchTextWrap}>
      <Text style={styles.label}>{label}</Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
    <Switch
      value={value}
      onValueChange={onValueChange}
      thumbColor={theme.colors.onPrimary}
      trackColor={{
        false: theme.colors.outlineVariant,
        true: theme.colors.primary,
      }}
    />
  </View>
);

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  hint?: string;
  onChange: (v: number) => void;
  styles: Styles;
  theme: Theme;
}> = ({label, value, min, max, step = 1, format, hint, onChange, styles}) => (
  <View style={styles.paramRow}>
    <SharedSliderRow
      noCard
      label={label}
      value={value}
      min={min}
      max={max}
      step={step}
      onValue={onChange}
      stepText={hint}
      formatValue={format}
    />
  </View>
);

const DiskInferScreen: React.FC<{header?: React.ReactNode}> = observer(
  ({header}) => {
    const theme = useTheme();
    // themeStyle 不进 useTheme 的缓存键：切换液态玻璃时 theme 引用不变，
    // 显式作为依赖才能让按钮的磨砂底即时重算。(原 Seg 组件已移除:未使用)
    const themeStyle = uiStore.themeStyle;
    const styles = useMemo(
      () => createStyles(theme, themeStyle),
      [theme, themeStyle],
    );
    // 液态玻璃下按钮用真磨砂实底，避免半透明叠玻璃看不清。
    const btnMat = diskButtonMaterial(theme);
    const glassBtnText = theme.colors.primary;

    const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
    const [totalMemMb, setTotalMemMb] = useState(0);
    const [logs, setLogs] = useState<string[]>([]);
    const [binaryReady, setBinaryReady] = useState<boolean | null>(null);
    const [engineReady, setEngineReady] = useState<boolean | null>(null);
    const [realPath, setRealPath] = useState<string | null>(null);
    const [importing, setImporting] = useState(false);
    const [recheckKey, setRecheckKey] = useState(0);
    const [chatOpen, setChatOpen] = useState(false);
    // 历史记录（照主聊天：答完自动存一条，点开可继续问）
    const [history, setHistory] = useState<DiskConversation[]>([]);
    // 当前打开的是哪条历史；null = 新对话
    const [openConv, setOpenConv] = useState<DiskConversation | null>(null);

    // 硬盘测速状态（只测读）。
    const [benchRunning, setBenchRunning] = useState(false);
    const [benchResult, setBenchResult] = useState<{
      read: number;
      mb: number;
    } | null>(null);

    const hydratedRef = useRef(false);
    const logScrollRef = useRef<ScrollView>(null);
    const prefsRef = useRef<Prefs>(DEFAULT_PREFS);
    // 始终指向最新参数，供卸载时立即落盘（防抖未触发就离开时不丢手调值）。
    prefsRef.current = prefs;

    // 参数持久化：只存参数，输出/日志/运行状态一律不存。
    // 首次启动按本机性能（CPU 核数 + 内存）分档调好默认值；
    // 之后一律以已存参数为准 —— 用户手调过的值不会被默认覆盖。
    useEffect(() => {
      (async () => {
        let cores = 4;
        try {
          cores = await getCpuCoreCount();
        } catch {
          /* 探测失败按 4 核 */
        }
        let ramMb = 0;
        try {
          ramMb = (await DeviceInfo.getTotalMemory()) / 1024 / 1024;
          setTotalMemMb(ramMb);
        } catch {
          /* 读不到内存就不分档 */
        }

        // 分档：低端（<4GB 或 ≤4 核）/ 中端 / 高端（≥8GB 且 ≥8 核）
        const low = ramMb > 0 ? ramMb < 4096 : cores <= 4;
        const high = ramMb >= 8192 && cores >= 8;
        const recThreads = cores <= 4 ? cores : Math.floor(cores * 0.8);
        const deviceDefaults: Partial<Prefs> = {
          threads: clamp(recThreads, 1, 12),
          nCtx: low ? 128 : high ? 512 : 256,
          ubatch: low ? 1 : high ? 8 : 4,
          // nPredict 不分档：回答上限是用户意图（默认 1000），与机器快慢无关
          arenaAuto: true,
          oDirect: true,
          mlock: true,
          temp: 0.3,
        };

        try {
          const raw = await AsyncStorage.getItem(PREFS_KEY);
          if (raw) {
            // 已有存档 → 用户调过的值优先，缺失字段用默认补齐
            const merged = {...DEFAULT_PREFS, ...JSON.parse(raw)};
            // 旧量纲迁移（2026-11-22）：nPredict 滑条旧版从不生效（对话是
            // 硬编码 32），存档里的 12~32 都是老默认/分档值。统一后若仍是
            // 老量纲（<64）按新默认抬到 1000；用户在新滑条下调过的值尊重。
            if ((merged.nPredict ?? 0) < 64) {
              merged.nPredict = DEFAULT_PREFS.nPredict;
            }
            setPrefs(merged);
          } else {
            setPrefs({...DEFAULT_PREFS, ...deviceDefaults});
          }
        } catch {
          /* 读失败用默认 */
        }
        hydratedRef.current = true;
      })();
    }, []);

    // 拖 Slider 会连续改值，防抖后再落盘，避免每帧写一次 AsyncStorage。
    useEffect(() => {
      if (!hydratedRef.current) return;
      const t = setTimeout(() => {
        AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs)).catch(() => {});
      }, 350);
      return () => clearTimeout(t);
    }, [prefs]);

    // 历史记录：进页面读一次；之后由 DiskChatView 每次答完回传最新列表。
    useEffect(() => {
      loadDiskHistory()
        .then(setHistory)
        .catch(() => {});
    }, []);

    const patch = useCallback((p: Partial<Prefs>) => {
      setPrefs(prev => ({...prev, ...p}));
    }, []);

    /** 把模型解析成子进程可读的真实文件路径。 */
    const getModelPath = async (m: Model): Promise<string | null> => {
      if (m.fullPath && !isProcFdPath(m.fullPath)) return m.fullPath;
      if (m.contentUri) {
        try {
          return await resolveRealPathIfAccessible(m.contentUri);
        } catch {
          return null;
        }
      }
      return null;
    };

    /** 从手机本地「直接引用」导入一个 GGUF（不复制文件；SAF content://）。 */
    const importLocal = async () => {
      if (importing) return;
      // 无「所有文件访问」→ 先弹系统授权页再导入：磁盘推理必须让子进程
      // 直读原文件，几十 GB 的模型走复制回退不现实。授权回来后再点一次
      // 「从手机导入模型」即可（回前台会自动重新探测权限状态）。
      if (!(await isAllFilesAccessGranted())) {
        await requestAllFilesAccess();
        setRecheckKey(k => k + 1);
        return;
      }
      setImporting(true);
      try {
        const picked = await pickGgufFile();
        if (!picked) return;
        // 列表只认 .gguf 结尾的名字（见下方 localModels 过滤）。picker 在
        // 部分 provider 下返回不带扩展名的显示名，会把模型挡在列表外，
        // 用户看到的就是「导入了没反应」。这里统一补上后缀。
        const name = /\.gguf$/i.test(picked.name)
          ? picked.name
          : `${picked.name}.gguf`;
        await modelStore.addLocalModelByUri(picked.uri, name, picked.size);
        // 选中刚导入的模型（按 contentUri 匹配）。
        // 用 modelStore.models 而不是 availableModels：后者会过滤掉投影模型
        // （mmproj），若用户误选了投影文件，用 availableModels 会找不到、
        // 静默跳过，同样是「导入了没反应」。
        const added = modelStore.models.find(m => m.contentUri === picked.uri);
        if (added && added.modelType === ModelType.PROJECTION) {
          // mmproj 视觉投影文件不能单独对话。之前它会被 availableModels
          // 静默过滤，用户看到「导入了没反应」；现在明确告知去哪里绑定。
          Alert.alert(
            '这是视觉投影文件',
            'mmproj 不能单独用来对话，请到模型的视觉设置里绑定 mmproj，或重新选择一个主模型 GGUF。',
          );
        } else if (added) {
          // 磁盘推理需要子进程可读的真实路径：
          //  - 有「所有文件访问」→ resolveRealPath 零拷贝直连
          //  - 没有 → /proc/self/fd 子进程打不开 → 复制进应用存储
          //    （2026-11-15 修复：此前无权限时探针永远失败 = 无法使用）
          const real = await resolveRealPathIfAccessible(picked.uri);
          let finalPath: string;
          if (real) {
            finalPath = real;
          } else {
            finalPath = `${RNFS.DocumentDirectoryPath}/disk-models/${name}`;
            await copyContentUriToFile(picked.uri, finalPath);
          }
          // 2026-11-20 修复「导入了没反应」：路径定下来后统一回写并
          // 强制标为已下载。ModelStore 导入阶段不再触发全量校验，这里
          // 必须自己把 isDownloaded/fullPath 落实，否则模型虽进了 store
          // 却会被列表的 isDownloaded 过滤吞掉。
          modelStore.confirmLocalModelReady(added.id, finalPath, picked.size);
          patch({modelId: added.id});
          setRecheckKey(k => k + 1);
          Alert.alert('导入成功', `已添加模型：${name}`);
        } else {
          Alert.alert(
            '未找到刚导入的模型',
            '该文件可能不是可对话的 GGUF 模型。请确认选的是主模型文件，而不是 mmproj 视觉投影文件。',
          );
        }
      } catch (e: any) {
        Alert.alert('导入失败', e?.message ?? String(e));
      } finally {
        setImporting(false);
      }
    };

    /**
     * 选配「视觉投影」文件（mmproj-*.gguf），用于识图。
     *
     * 和主模型一样不复制文件：需要「所有文件访问」权限换成真实路径，
     * 否则子进程 open 不了 content://。
     */
    const importMmproj = async () => {
      try {
        const picked = await pickGgufFile();
        if (!picked) return;
        let real = await resolveRealPathIfAccessible(picked.uri);
        if (!real) {
          // 无「所有文件访问」→ 复制进应用存储（mmproj 走 addLocalModelByPath
          // 路线，子进程只能读真实文件；2026-11-15 修复：此前直接弹窗要求
          // 授权，无权限时 mmproj 根本没法用）
          const dest = `${RNFS.DocumentDirectoryPath}/disk-models/${picked.name}`;
          await copyContentUriToFile(picked.uri, dest);
          real = dest;
        }
        patch({mmprojPath: real, mmprojName: picked.name});
      } catch (e: any) {
        Alert.alert('选择失败', e?.message ?? String(e));
      }
    };

    /** 授予「所有文件访问」——直接引用(content://)给子进程真实路径的前提，无需复制。 */
    const grantAllFiles = async () => {
      try {
        await requestAllFilesAccess();
      } catch (e: any) {
        Alert.alert('打开授权页失败', e?.message ?? String(e));
      }
      setRecheckKey(k => k + 1);
    };

    // 状态栏回前台时重探：用户去系统设置开「所有文件访问」后回来，
    // 就绪状态立即刷新（不用重新进页面）。
    useEffect(() => {
      const sub = AppState.addEventListener('change', s => {
        if (s === 'active') {
          setRecheckKey(k => k + 1);
        }
      });
      return () => sub.remove();
    }, []);

    // 未开「所有文件访问」时点「开始对话」→ 弹系统权限提醒（每会话一次，
    // 取消后本次会话不再打扰；复制回退已让对话本身可用）。
    const permRemindedRef = useRef(false);
    const openChat = useCallback(() => {
      // 从「开始对话」进入 = 新对话，不能带上上次打开的历史
      setOpenConv(null);
      setChatOpen(true);
    }, []);
    const startChat = useCallback(async () => {
      if (!(await isAllFilesAccessGranted())) {
        if (!permRemindedRef.current) {
          permRemindedRef.current = true;
          Alert.alert(
            '建议开启「所有文件访问」',
            '磁盘推理引擎需要直接读取模型文件。\n\n开启后：导入模型零拷贝直连，也无需重复授权。\n（当前模型已复制到应用内，直接开始也能用。）',
            [
              {text: '取消', style: 'cancel'},
              {
                text: '去授权',
                onPress: () => {
                  requestAllFilesAccess().catch(() => {});
                },
              },
              {text: '直接开始', onPress: () => openChat()},
            ],
          );
          return;
        }
      }
      openChat();
    }, [openChat]);

    // 状态栏回前台时重探（2026-11-15）：用户去系统设置开「所有文件访问」
    // 后回来，就绪状态立即刷新（不用重新进页面）。
    useEffect(() => {
      const sub = AppState.addEventListener('change', s => {
        if (s === 'active') {
          setRecheckKey(k => k + 1);
        }
      });
      return () => sub.remove();
    }, []);

    // 卸载：取消进程、释放 keepAwake，并把最新参数立即落盘
    // （避免调完滑块 350ms 防抖没触发就离开，导致下次启动还原成默认）。
    useEffect(
      () => () => {
        if (hydratedRef.current) {
          AsyncStorage.setItem(
            PREFS_KEY,
            JSON.stringify(prefsRef.current),
          ).catch(() => {});
        }
        diskInferCancel();
        setKeepAwake(false);
      },
      [],
    );

    // 不走 useMemo：availableModels 是 computed，缓存空依赖会漏掉新下载的模型。
    const localModels = modelStore.availableModels.filter(
      m => m.isDownloaded && /\.gguf$/i.test(m.filename || m.name || ''),
    );

    const selected =
      localModels.find(m => m.id === prefs.modelId) ?? localModels[0];

    // 探测引擎：二进制是否内置 + 所选模型是否有子进程可读的真实路径。
    useEffect(() => {
      let cancelled = false;
      if (!diskInferAvailable()) {
        setBinaryReady(false);
        setEngineReady(false);
        setRealPath(null);
        return;
      }
      setBinaryReady(null);
      setEngineReady(null);
      (async () => {
        const binOk = await diskInferEngineInstalled();
        if (cancelled) return;
        setBinaryReady(binOk);
        if (!binOk) {
          setEngineReady(false);
          setRealPath(null);
          return;
        }
        const p = selected ? await getModelPath(selected) : null;
        if (cancelled) return;
        setRealPath(p);
        if (!p) {
          setEngineReady(false);
          return;
        }
        const ok = await diskInferIsReady(p);
        if (!cancelled) setEngineReady(ok);
      })();
      return () => {
        cancelled = true;
      };
    }, [selected, recheckKey]);

    const sizeMb = selected ? selected.size / 1024 / 1024 : 0;
    const ioSec = sizeMb / BANDWIDTH_MB_S;
    const secPerTok = ioSec + CMP_SEC;
    const promptTokens = Math.max(1, Math.ceil(prefs.prompt.length / 3));
    const etaSec = (promptTokens + prefs.nPredict) * secPerTok;
    const autoArena = clamp(totalMemMb / 8, 176, 2048);
    const arenaMb = prefs.arenaAuto ? autoArena : prefs.arenaMb;

    const appendLog = useCallback((line: string) => {
      setLogs(prev => [...prev.slice(-79), line]);
    }, []);

    // 硬盘测速（只测读）：原生层顺序读回当前模型文件本身——文件多大测多大，
    // 不写临时文件。数字会吃到系统缓存加速，仅供大致参考。
    const runBenchmark = useCallback(async () => {
      if (benchRunning) return;
      if (!realPath) {
        Alert.alert('无法测速', '测速就是读当前模型文件，请先导入并选中模型。');
        return;
      }
      setBenchRunning(true);
      setBenchResult(null);
      setLogs([]);
      setKeepAwake(true);
      const onLog = DeviceEventEmitter.addListener(
        DISKINFER_EVENTS.LOG,
        (e: {text?: string}) => {
          if (e?.text) appendLog(e.text);
        },
      );
      try {
        appendLog('[bench] 原生读速测试开始（读模型文件）');
        const res = await diskInferBenchRead(realPath);
        const mb = res.bytes / 1024 / 1024;
        appendLog(
          `[bench] 完成：读 ${res.read.toFixed(1)} MB/s（${mb.toFixed(0)} MB）`,
        );
        setBenchResult({read: res.read, mb});
      } catch (e: any) {
        appendLog(`[bench] 失败：${e?.message ?? String(e)}`);
        Alert.alert('测速失败', e?.message ?? String(e));
      } finally {
        onLog.remove();
        setKeepAwake(false);
        setBenchRunning(false);
      }
    }, [benchRunning, realPath, appendLog]);

    const copyText = (text: string, tip: string) => {
      if (!text) return;
      Clipboard.setString(text);
      Alert.alert('已复制', tip);
    };

    /** 打开一条历史记录继续问；模型没就绪时给明确原因，不静默失败。 */
    const openHistory = useCallback(
      (c: DiskConversation) => {
        if (!realPath) {
          Alert.alert(
            '模型没就绪',
            '历史记录要用当前选中的模型才能接着问。请先在「选择模型」里选一个能读到真实路径的模型，再点开这条记录。',
          );
          return;
        }
        setOpenConv(c);
        setChatOpen(true);
      },
      [realPath],
    );

    const confirmRemoveHistory = useCallback((c: DiskConversation) => {
      Alert.alert('删除这条记录？', c.title, [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            removeDiskConversation(c.id)
              .then(setHistory)
              .catch(() => {});
          },
        },
      ]);
    }, []);

    const confirmClearHistory = useCallback(() => {
      Alert.alert(
        '清空全部历史？',
        '只删除本机的磁盘对话记录，不影响模型和设置。',
        [
          {text: '取消', style: 'cancel'},
          {
            text: '清空',
            style: 'destructive',
            onPress: () => {
              clearDiskHistory()
                .then(() => setHistory([]))
                .catch(() => {});
            },
          },
        ],
      );
    }, []);

    // 对话视图：整页替换为独立的极简对话（自包含，用同一磁盘引擎）。
    if (chatOpen && realPath) {
      return (
        <DiskChatView
          modelPath={realPath}
          modelName={selected?.name || selected?.filename}
          secPerTok={secPerTok}
          mmprojPath={
            DISK_ENGINE_VISION ? prefs.mmprojPath || undefined : undefined
          }
          initialMessages={openConv?.messages}
          conversationId={openConv?.id}
          onPersisted={setHistory}
          base={{
            nCtx: prefs.nCtx,
            nPredict: prefs.nPredict,
            ubatch: prefs.ubatch,
            threads: prefs.threads,
            temp: prefs.temp,
            topK: prefs.topK,
            topP: prefs.topP,
            arenaAuto: prefs.arenaAuto,
            arenaMb,
            oDirect: prefs.oDirect,
            mlock: prefs.mlock,
            prefetch: prefs.prefetch,
            verbose: prefs.verbose,
            debug: prefs.debug,
            lookahead: prefs.lookahead,
            bandwidthMbS: BANDWIDTH_MB_S,
          }}
          onClose={() => {
            setChatOpen(false);
            setOpenConv(null);
            setLogs([]);
          }}
        />
      );
    }

    return (
      <View style={styles.page}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {header}

          {/* 顶栏在容器外全宽渲染；以下分区才带左右内边距（与其他二级页一致）。 */}
          <View style={styles.sectionWrap}>
            {/* 0 · 定位警示：小标题 + 小卡片（与「多引擎路由」二级页同构） */}
            <Entrance index={0} screenKey="diskInfer">
              <View style={styles.section}>
                <SectionLabel title="定位说明" style={styles.titlePill} />
                <SurfaceCard noPressScale style={styles.warnCard}>
                  <View style={styles.warnHead}>
                    <Text style={styles.warnBadge}>实验</Text>
                    <Text style={styles.warnTitle}>
                      权重留在磁盘，跑远超内存的大模型
                    </Text>
                  </View>
                  <Text style={styles.warnText}>
                    手机内存装不下的超大模型，可把权重放存储里「边读边跑」。代价是每写一个字都要重读整份权重，慢到分钟级（实测约{' '}
                    <Text style={styles.bigNum}>20 秒 / 字</Text>
                    ）——这不是卡死。只适合尝鲜，不能接日常聊天，也不支持图片、语音和工具调用。
                  </Text>
                  <View style={styles.divider} />
                  <Text style={styles.hint}>
                    来源：Horn-Studio/diskinfer-android（llama.cpp 改版，Apache-2.0）。目前仅 Qwen3
                    系稠密模型实测可用，MoE 无意义。
                  </Text>
                </SurfaceCard>
              </View>
            </Entrance>

            {/* 1 · 模型与引擎（原「引擎状态」+「选择模型」合并为一张卡） */}
            <Section title="模型与引擎" styles={styles} index={1}>
              {/* 引擎状态：一眼看清能不能跑 */}
              <View style={[styles.rowBetween, {marginBottom: 10}]}>
                <Text style={styles.label}>引擎</Text>
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor:
                        engineReady === true ? '#72CB88' : '#9AA0A6',
                    },
                  ]}>
                  <Text style={[styles.badgeText, {color: '#1C2027'}]}>
                    {engineReady
                      ? '已就绪'
                      : engineReady === false
                        ? '不可用'
                        : '检测中…'}
                  </Text>
                </View>
              </View>
              {engineReady === false ? (
                <>
                  <Text
                    style={[styles.hint, {marginTop: -4, marginBottom: 10}]}>
                    {binaryReady === false
                      ? '安装包未内置引擎，需重新打包。'
                      : realPath
                        ? '模型读不到，请授予「所有文件访问」。'
                        : '请先在下方选一个已下载的模型。'}
                  </Text>
                  {/* 2026-12-04：「模型读不到」这一支（binaryReady 且 realPath
                      有值、但引擎探针失败）此前没有任何跳转入口 —— 下方那个
                      「授予所有文件访问」按钮条件是 !realPath，恰好与这里互斥。
                      补一个去授权页的入口；两个按钮状态互斥，不会同时出现。 */}
                  {binaryReady !== false && realPath ? (
                    <Button
                      mode="contained"
                      icon="shield-check"
                      style={[
                        styles.smallBtn,
                        btnMat,
                        {marginBottom: 10, alignSelf: 'flex-start'},
                      ]}
                      textColor={glassBtnText}
                      onPress={grantAllFiles}>
                      去授权所有文件访问
                    </Button>
                  ) : null}
                </>
              ) : null}

              {localModels.length === 0 ? (
                <Text style={styles.emptyText}>
                  还没有可用的 GGUF 模型，点下方导入或到「模型」页下载。
                </Text>
              ) : (
                localModels.map((m, i) => {
                  const on = (selected?.id ?? '') === m.id;
                  const saf = !!m.contentUri;
                  return (
                    <PressScale
                      key={m.id}
                      onPress={() => patch({modelId: m.id})}
                      style={[
                        styles.modelRow,
                        i === localModels.length - 1 ? styles.modelLast : null,
                      ]}>
                      <View style={[styles.radio, on ? styles.radioOn : null]}>
                        {on ? <View style={styles.radioDot} /> : null}
                      </View>
                      <View style={styles.modelText}>
                        <Text style={styles.modelName} numberOfLines={1}>
                          {m.name || m.filename}
                        </Text>
                        <Text style={styles.modelMeta}>
                          {fmtBytes(m.size)}
                          {saf ? (
                            <Text style={styles.warnInline}> · 直接引用</Text>
                          ) : null}
                        </Text>
                      </View>
                    </PressScale>
                  );
                })
              )}
              <View style={[styles.row, {marginTop: 10}]}>
                <Button
                  mode="contained"
                  icon="folder-open"
                  style={[styles.smallBtn, btnMat]}
                  textColor={glassBtnText}
                  onPress={importLocal}
                  loading={importing}
                  disabled={importing}>
                  {importing ? '导入中…' : '从手机导入模型'}
                </Button>
              </View>
              {selected && selected.contentUri && binaryReady && !realPath ? (
                <>
                  <View style={styles.divider} />
                  <Text style={styles.hint}>
                    这是「直接引用」，引擎读不到；请授予「所有文件访问」直接读原位置。
                  </Text>
                  <Button
                    mode="contained"
                    icon="shield-check"
                    style={[
                      styles.smallBtn,
                      btnMat,
                      {marginTop: 8, alignSelf: 'flex-start'},
                    ]}
                    textColor={glassBtnText}
                    onPress={grantAllFiles}>
                    授予所有文件访问
                  </Button>
                </>
              ) : null}
              {selected ? (
                <>
                  <View style={styles.divider} />
                  <View style={styles.rowBetween}>
                    <Text style={styles.labelSm}>预计速度</Text>
                    <Text style={[styles.label, {color: theme.colors.primary}]}>
                      约 {secPerTok.toFixed(1)} 秒/字
                    </Text>
                  </View>
                  {!/qwen/i.test(`${selected.name} ${selected.filename}`) ? (
                    <Text style={styles.hint}>
                      当前模型未实测适配，可能报错或乱码，建议先用 Qwen3
                      小模型。
                    </Text>
                  ) : null}
                </>
              ) : null}

              <View style={styles.divider} />
              <SectionLabel
                title="识图"
                pill={false}
                style={styles.cardSubTitle}
              />
              {DISK_ENGINE_VISION ? (
                <>
                  <Text style={styles.hint}>
                    选配配套的 mmproj 文件即可识图；不选就是纯文本。
                  </Text>
                  {prefs.mmprojPath ? (
                    <View style={[styles.rowBetween, {marginTop: 8}]}>
                      <Text
                        style={[styles.labelSm, {flex: 1}]}
                        numberOfLines={1}>
                        {prefs.mmprojName || '已选择 mmproj'}
                      </Text>
                      <Button
                        mode="text"
                        onPress={() => patch({mmprojPath: '', mmprojName: ''})}>
                        清除
                      </Button>
                    </View>
                  ) : null}
                  <Button
                    mode="contained"
                    icon="image-search"
                    style={[
                      styles.smallBtn,
                      btnMat,
                      {marginTop: 8, alignSelf: 'flex-start'},
                    ]}
                    textColor={glassBtnText}
                    onPress={importMmproj}>
                    {prefs.mmprojPath ? '更换 mmproj' : '选择 mmproj 文件'}
                  </Button>
                </>
              ) : (
                <Text style={styles.hint}>当前引擎不支持识图。</Text>
              )}
            </Section>

            {/* 5 · 生成参数 */}
            <Section
              title="生成参数"
              styles={styles}
              index={5}
              collapsible
              summary="控制：能记住多少前文、一次说多少字、用几个 CPU 核心、说话有多随机。"
              summaryValue={`ctx ${prefs.nCtx} · n ${prefs.nPredict} · 线程 ${prefs.threads} · temp ${prefs.temp.toFixed(2)}`}>
              <SliderRow
                label="上下文 n_ctx"
                value={prefs.nCtx}
                min={128}
                max={2048}
                step={128}
                hint="模型一次能记住的「前文」长度。越大越能记住更多上文，但也更占内存。"
                onChange={v => patch({nCtx: v})}
                styles={styles}
                theme={theme}
              />
              <SliderRow
                label="最多生成 n"
                value={prefs.nPredict}
                min={8}
                max={2048}
                step={8}
                format={v => `${v} 字`}
                hint={`对话与单轮一次最多输出 ${prefs.nPredict} 个字，按当前速度估算约 ${fmtDuration(etaSec)}。`}
                onChange={v => patch({nPredict: v})}
                styles={styles}
                theme={theme}
              />
              <SliderRow
                label="预填充批 ub"
                value={prefs.ubatch}
                min={1}
                max={16}
                format={v => String(v)}
                hint="每次一口气读入多少。1 最省内存但启动最慢；调大启动快一点，但更吃内存。"
                onChange={v => patch({ubatch: v})}
                styles={styles}
                theme={theme}
              />
              <SliderRow
                label="线程 t"
                value={prefs.threads}
                min={1}
                max={12}
                hint="用几个 CPU 核心来算。多了更快，但开太多可能发热、抢别的 App 资源。"
                onChange={v => patch({threads: v})}
                styles={styles}
                theme={theme}
              />
              <View style={styles.divider} />
              <SliderRow
                label="温度"
                value={prefs.temp}
                min={0}
                max={2}
                step={0.05}
                format={v => v.toFixed(2)}
                hint="越高说话越随机、越有创意；越低越稳、越像背书。事实问答用 0.3 左右。"
                onChange={v => patch({temp: v})}
                styles={styles}
                theme={theme}
              />
              <SliderRow
                label="top-k"
                value={prefs.topK}
                min={1}
                max={100}
                hint="每一步只从「最可能的 K 个词」里挑。越小越保守，越大越发散。"
                onChange={v => patch({topK: v})}
                styles={styles}
                theme={theme}
              />
              <SliderRow
                label="top-p"
                value={prefs.topP}
                min={0.1}
                max={1}
                step={0.05}
                format={v => v.toFixed(2)}
                hint="只在「累计概率到 p」的候选词里挑。越小越保守，越大越发散。"
                onChange={v => patch({topP: v})}
                styles={styles}
                theme={theme}
              />
            </Section>

            {/* 6 · 高级 / 诊断 */}
            <Section
              title="高级 · 环境变量"
              styles={styles}
              index={6}
              collapsible
              summary="进阶开关，一般保持默认即可；乱改可能更慢或不稳。"
              summaryValue={`O_DIRECT ${prefs.oDirect ? '开' : '关'} · mlock ${prefs.mlock ? '开' : '关'} · 预取 ${prefs.prefetch ? '开' : '关'}`}>
              <SwitchRow
                label="O_DIRECT（LLAMA_DISK_ODIRECT）"
                hint="让读取绕过系统缓存、直接读磁盘。手机外部存储多半不支持，会自动关掉；一般不用管。"
                value={prefs.oDirect}
                onValueChange={v => patch({oDirect: v})}
                styles={styles}
                theme={theme}
              />
              <SwitchRow
                label="mlock（LLAMA_DISK_MLOCK）"
                hint="把缓存「钉」在内存里，防止被系统压缩到 zram。内存紧张时反而更慢，默认关。"
                value={prefs.mlock}
                onValueChange={v => patch({mlock: v})}
                styles={styles}
                theme={theme}
              />
              <SwitchRow
                label="后台预读（LLAMA_DISK_PREFETCH）"
                hint="提前把后面的数据读进来。实测没帮助，默认关。"
                value={prefs.prefetch}
                onValueChange={v => patch({prefetch: v})}
                styles={styles}
                theme={theme}
              />
              <SwitchRow
                label="详细计数（LLAMA_DISK_VERBOSE）"
                hint="在诊断日志里打印更详细的进度数字，排查问题时才需要开。"
                value={prefs.verbose}
                onValueChange={v => patch({verbose: v})}
                styles={styles}
                theme={theme}
              />
              <SwitchRow
                label="看门狗诊断（LLAMA_DISK_DEBUG）"
                hint="输出「看门狗」（防卡死）的诊断信息，排查问题时才需要开。"
                value={prefs.debug}
                onValueChange={v => patch({debug: v})}
                styles={styles}
                theme={theme}
              />
              <SliderRow
                label="预读看前几个张量（LOOKAHEAD）"
                value={prefs.lookahead}
                min={0}
                max={64}
                hint="提前预读后面几个权重块。0 = 不预读；调大可能快一点，也更吃内存。"
                onChange={v => patch({lookahead: v})}
                styles={styles}
                theme={theme}
              />
            </Section>

            {/* 7 · 对话与硬盘测速 */}
            <Section title="对话与硬盘测速" styles={styles} index={7}>
              <Button
                mode="contained"
                icon="chat-processing"
                style={[
                  styles.smallBtn,
                  btnMat,
                  {alignSelf: 'stretch', paddingVertical: 4},
                ]}
                textColor={glassBtnText}
                disabled={!engineReady || !realPath || benchRunning}
                onPress={() => void startChat()}>
                {engineReady ? '开始对话（用当前模型）' : '对话需引擎就绪'}
              </Button>
              <View style={styles.divider} />
              <View style={styles.btnRow}>
                <Button
                  mode={benchRunning ? 'outlined' : 'contained'}
                  icon={benchRunning ? 'loading' : 'speedometer'}
                  onPress={runBenchmark}
                  disabled={!realPath || benchRunning}
                  style={[styles.runBtn, btnMat]}
                  textColor={benchRunning ? undefined : glassBtnText}>
                  {benchRunning ? '测速中…' : '测试硬盘读速度'}
                </Button>
              </View>
              {benchResult ? (
                <>
                  <View style={styles.divider} />
                  <View style={styles.statGrid}>
                    <View style={styles.statCell}>
                      <Text style={styles.statNum}>
                        {benchResult.read.toFixed(1)} MB/s
                      </Text>
                      <Text style={styles.statLabel}>读取速度</Text>
                    </View>
                    <View style={styles.statCell}>
                      <Text style={styles.statNum}>
                        {benchResult.mb.toFixed(0)} MB
                      </Text>
                      <Text style={styles.statLabel}>模型大小</Text>
                    </View>
                  </View>
                </>
              ) : (
                <Text style={styles.hint}>
                  直接读当前模型文件：文件多大就测多大，几秒到十几秒。
                </Text>
              )}
              <Text style={[styles.hint, {marginTop: 8}]}>
                数字可能因系统缓存偏高，仅供大致参考。
              </Text>
            </Section>

            {/* 9 · 日志 */}
            <Section title="诊断日志" styles={styles} index={10}>
              <View style={styles.row}>
                <Button
                  mode="contained"
                  icon="content-copy"
                  style={[styles.smallBtn, btnMat]}
                  textColor={glassBtnText}
                  onPress={() => copyText(logs.join('\n'), '日志已复制')}>
                  复制全部
                </Button>
                <Button
                  mode="contained"
                  icon="delete-outline"
                  style={[styles.smallBtn, btnMat]}
                  textColor={glassBtnText}
                  onPress={() => setLogs([])}>
                  清空
                </Button>
              </View>
              <ScrollView
                ref={logScrollRef}
                style={[styles.box, styles.logBox]}
                nestedScrollEnabled
                onContentSizeChange={() =>
                  logScrollRef.current?.scrollToEnd({animated: false})
                }>
                {logs.length ? (
                  logs.map((l, i) => (
                    <Text key={i} style={styles.mono}>
                      {l}
                    </Text>
                  ))
                ) : (
                  <Text style={styles.emptyText}>暂无日志。</Text>
                )}
              </ScrollView>
            </Section>

            {/* 11 · 历史记录（照主聊天：答完自动存一条，点开可继续问） */}
            <Section title="历史记录" styles={styles} index={11}>
              {history.length ? (
                <View style={styles.rowBetween}>
                  <Text style={styles.hint}>
                    共 {history.length} 条 · 答完自动保存，只存在本机
                  </Text>
                  <Button
                    mode="contained"
                    icon="delete-sweep-outline"
                    style={[styles.smallBtn, btnMat]}
                    textColor={glassBtnText}
                    onPress={confirmClearHistory}>
                    清空
                  </Button>
                </View>
              ) : (
                <Text style={styles.emptyText}>
                  还没有记录。点上面的「开始对话」，答完一次就会存到这里。
                </Text>
              )}
              {history.map(c => (
                <View key={c.id}>
                  <View style={styles.divider} />
                  <Pressable
                    onPress={() => openHistory(c)}
                    style={({pressed}) => [
                      styles.historyRow,
                      pressed ? {opacity: 0.55} : null,
                    ]}>
                    <View style={{flex: 1}}>
                      <Text style={styles.historyTitle} numberOfLines={1}>
                        {c.title}
                      </Text>
                      <Text style={styles.hint} numberOfLines={1}>
                        {[
                          c.modelName,
                          fmtHistoryTime(c.updatedAt),
                          `${Math.max(1, Math.ceil(c.messages.length / 2))} 轮`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </View>
                    <IconButton
                      icon="delete-outline"
                      size={18}
                      iconColor={theme.colors.error}
                      style={{margin: 0}}
                      onPress={() => confirmRemoveHistory(c)}
                    />
                  </Pressable>
                </View>
              ))}
            </Section>
          </View>
        </ScrollView>
      </View>
    );
  },
);

export default DiskInferScreen;
