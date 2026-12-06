import React, {useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import {Button, Icon} from 'react-native-paper';
// react-native-image-crop-picker 改为函数内懒加载（见 sendImage），避免新架构下
// 模块顶层 getEnforcing('RNCImageCropPicker') 崩溃；该库 Android 仍是旧架构模块。

import * as RNFS from '@dr.pogodin/react-native-fs';
import {observer} from 'mobx-react';
// ⚠️ 键盘规避必须用 keyboard-controller 的 KAV：应用是边到边（edge-to-edge），
// Android 的 adjustResize 不生效——RN 自带 KAV（behavior undefined）时
// 系统键盘会直接盖住底部输入区（用户反馈「被系统打字框挡住」）。
import {KeyboardAvoidingView} from 'react-native-keyboard-controller';

import {useNavigation, useRoute} from '@react-navigation/native';
import {SubHeader} from '../../components/SubHeader';
import {GlassSurface} from '../../components/GlassSurface';
import {useTheme} from '../../hooks';
import {solidCardMode, solidInsetBg, solidOutline} from '../../theme/cards';
import {modelDockStore, searchProviderStore, uiStore} from '../../store';
import {recordDockKpi} from '../../services/modelDock/kpi';
import {ROUTES} from '../../utils/navigationConstants';
import {
  createDockSessionId,
  deleteDockSession,
  loadDockSessionMessages,
  saveDockSession,
  type DockChatMessage,
} from '../../services/modelDock/storage';
import {registerDefaultTalents, talentRegistry} from '../../services/talents';
import {runPhoneTask} from '../../services/phoneControl/agent';
import {openAccessibilitySettings} from '../../services/phoneControl/accessibility';
import {ensurePhotoPermission} from '../../utils/androidPermission';

/** 正式页面名称（与其他二级页统一的命名） */
const DOCK_CHAT_TITLE = 'AI 对话';

/**
 * 模型扩展坞的正式对话页（独立极简对话页）。
 *
 * 与主聊天系统**完全独立**：本页就是一个本地 messages 数组 +
 * 「按当前模型从 MMKV 取 Key → 发到对应接口」的最小实现。
 *   · 一个聊天界面里随时切模型（顶部胶囊），上下文自动接续——
 *     代码不清理历史，换了模型接着聊；
 *   · 发请求时按新模型的上下文预算自动压缩历史（从最新往回保留）；
 *   · 联网搜索为默认能力：不再提供开关，可用时自动检索并注入上下文，
 *     不可用/失败则静默跳过，绝不阻断发送；
 *   · 多会话历史：每轮对话自动落盘为一条历史记录，扩展坞页面可点开
 *     任意记录恢复上下文接着聊；「清空」删除当前这条记录。
 * 主聊天的会话列表 / 助手 / 工具等一概不涉及，互不干扰。
 */

export const DockChatScreen: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const styles = createStyles(theme);
  const listRef = useRef<ScrollView>(null);

  /** 路由参数带 sessionId = 打开一条历史对话；否则新建一条会话。 */
  const paramSessionId: string | undefined = route.params?.sessionId;
  const sessionIdRef = useRef<string>(paramSessionId ?? createDockSessionId());
  const [messages, setMessages] = useState<DockChatMessage[]>(() =>
    paramSessionId ? loadDockSessionMessages(paramSessionId) : [],
  );
  const [draft, setDraft] = useState('');
  // 图片全屏预览（点对话里的缩略图 / 输入框附件缩略图打开）
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  // 厂家旗下「模型细选」面板（胶囊栏的模型名点开）
  const [modelModalVisible, setModelModalVisible] = useState(false);
  // 底部胶囊只保留：附件 / 深度思考 / 模型细选 / 发送（联网已改为默认能力）
  const [attachments, setAttachments] = useState<{uri: string}[]>([]);

  const engine = modelDockStore.currentModel;
  const hasKey = engine ? modelDockStore.hasKey(engine.id) : false;
  /** 当前厂家下选中的模型（决定请求的 model 字段与能力）。 */
  const selectedModel = engine
    ? modelDockStore.getSelectedModel(engine.id)
    : undefined;
  const thinkingActive = !!selectedModel?.thinking;
  // 深度思考胶囊仅在「该厂家有推理模型」时出现（其余厂家不显示，避免点了才提醒）
  const vendorSupportsThinking = !!engine?.models.some(m => m.thinking);
  // 当前模型是否支持「可调思考深度」（阿里云 QwQ 等）；支持则界面出现 −/+ 调节
  const tbConfig = selectedModel?.thinkingBudget;
  const thinkBudget = tbConfig
    ? engine
      ? modelDockStore.getThinkingBudget(engine.id)
      : undefined
    : undefined;
  const stepThink = (dir: number) => {
    if (!engine || !tbConfig) {
      return;
    }
    modelDockStore.setThinkingBudget(
      engine.id,
      (thinkBudget ?? tbConfig.default) + dir * tbConfig.step,
    );
  };
  // 当前模型是否支持「思考强度」档位（Groq 等 reasoning_effort 字符串档位）；
  // 支持则界面出现 低/中/高 分段选择，发请求时注入 reasoning_effort。
  const reConfig = selectedModel?.reasoningEffort;
  const reEffort = reConfig
    ? engine
      ? modelDockStore.getReasoningEffort(engine.id)
      : undefined
    : undefined;

  // 每轮对话变化即自动保存到「当前会话」（MMKV，重启不丢）。
  // 空消息不落盘，避免点进历史列表却什么都没聊时产生空记录。
  React.useEffect(() => {
    saveDockSession({
      id: sessionIdRef.current,
      messages,
      engineId: engine?.id ?? '',
      modelLabel: selectedModel?.label ?? engine?.label ?? '',
    });
  }, [messages, engine?.id, engine?.label, selectedModel?.label]);

  // 页面已挂载时从历史列表再点另一条记录：React Navigation 会复用 Screen，
  // 不会重新跑 useState 初始化，所以这里显式切换会话并恢复上下文。
  const lastParamRef = React.useRef<string | undefined>(paramSessionId);
  React.useEffect(() => {
    if (paramSessionId === lastParamRef.current) {
      return;
    }
    lastParamRef.current = paramSessionId;
    sessionIdRef.current = paramSessionId ?? createDockSessionId();
    setMessages(paramSessionId ? loadDockSessionMessages(paramSessionId) : []);
  }, [paramSessionId]);

  // 新消息 / 生成状态变化时滚到底部
  React.useEffect(() => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({animated: true}));
  }, [messages, generating]);

  const openKeyPage = () => {
    if (engine) {
      Linking.openURL(engine.consoleUrl).catch(() => undefined);
    }
  };

  /** 回「扩展坞卡片」粘贴 Key：先回主界面，再请求跳进扩展坞子页 */
  const backToDockCard = () => {
    navigation.navigate(ROUTES.CHAT);
    uiStore.requestMoreSub('modelDock');
  };

  // ── 胶囊栏：图片 / 联网 / 深度思考（不支持的模型给提醒）──
  const pickImage = () => {
    if (!engine) {
      return;
    }
    const visionModel = engine.models.find(m => m.vision);
    if (!visionModel) {
      Alert.alert(
        '当前厂家不支持图片',
        `${engine.vendor} 旗下的模型都是纯文本；想发图片请在胶囊栏切换到智谱 / Kimi / Groq。`,
      );
      return;
    }
    if (!selectedModel?.vision) {
      // 当前选的不是视觉模型：自动切到该厂家的视觉模型（对小白最省事）
      modelDockStore.selectModel(engine.id, visionModel.modelName);
    }
    // 与其他入口一致:选图前先确保照片权限(2026-11-11 审计遗漏类);
    // pickImage 本身是同步函数,权限走异步 then 链
    ensurePhotoPermission()
      .then(granted => {
        if (!granted) {
          return;
        }
        let ImagePicker;
        try {
          const ImagePickerModule = require('react-native-image-crop-picker');
          ImagePicker = ImagePickerModule.default || ImagePickerModule;
        } catch {
          // 原生未注册（新架构下该库未提供 TurboModule）：放弃选图，不抛红屏
          return;
        }
        ImagePicker.openPicker({
          mediaType: 'photo',
          multiple: false,
          compressImageQuality: 0.8,
        })
          .then(img => {
            const path = Array.isArray(img) ? img[0]?.path : img.path;
            if (path) {
              setAttachments(prev => [...prev, {uri: path}]);
            }
          })
          .catch(() => undefined); // 用户取消选择
      })
      .catch(() => undefined);
  };

  /** 深度思考胶囊：在「默认模型 ↔ 该厂家的推理模型」之间切换；
   *  厂家旗下没有推理模型时给提醒。 */
  const toggleThinking = () => {
    if (!engine) {
      return;
    }
    if (thinkingActive) {
      // 已在思考模型上：切回该厂家默认模型
      modelDockStore.selectModel(engine.id, engine.models[0].modelName);
      return;
    }
    const thinkModel = engine.models.find(m => m.thinking);
    if (!thinkModel) {
      Alert.alert(
        '当前厂家不支持深度思考',
        `${engine.vendor} 旗下暂时没有推理模型；DeepSeek 旗下有（R1），点「切换模型」试试。`,
      );
      return;
    }
    modelDockStore.selectModel(engine.id, thinkModel.modelName);
  };

  // 「操作手机」模式：总闸开启 → 用户说一句话 = 一个手机任务，
  // agent 循环（截屏 → AutoGLM → 执行）逐步跑，气泡实时播报每一步。
  const dockAbortRef = useRef<AbortController | null>(null);

  const runPhoneTaskFlow = async (task: string) => {
    setDraft('');
    const block = modelDockStore.phoneControlBlockReason;
    if (block) {
      const canFix = block.includes('无障碍');
      Alert.alert('操作手机还不能用', block, [
        ...(canFix
          ? [
              {
                text: '去开启',
                onPress: () => {
                  void openAccessibilitySettings();
                },
              },
            ]
          : []),
        {text: '知道了', style: 'cancel'},
      ]);
      return;
    }
    setMessages(prev => [
      ...prev,
      {id: `u${Date.now()}`, role: 'user', text: task},
    ]);
    setGenerating(true);
    const controller = new AbortController();
    dockAbortRef.current = controller;
    try {
      const result = await runPhoneTask(task, {
        maxSteps: 10,
        signal: controller.signal,
        onEvent: e => {
          if (e.type === 'step') {
            setMessages(prev => [
              ...prev,
              {
                id: `s${Date.now()}-${Math.random()}`,
                role: 'assistant',
                text: `🔧 ${e.text}${e.thinking ? `\n💭 ${e.thinking.slice(0, 80)}` : ''}`,
              },
            ]);
          } else if (e.type === 'blocked') {
            setMessages(prev => [
              ...prev,
              {id: `b${Date.now()}`, role: 'assistant', text: `⛔ ${e.text}`},
            ]);
          } else if (e.type === 'error') {
            setMessages(prev => [
              ...prev,
              {id: `e${Date.now()}`, role: 'assistant', text: `⚠️ ${e.text}`},
            ]);
          } else if (e.type === 'done') {
            setMessages(prev => [
              ...prev,
              {
                id: `d${Date.now()}`,
                role: 'assistant',
                text: `✅ 完成：${e.text}`,
              },
            ]);
          }
        },
      });
      if (!result.finished) {
        setMessages(prev => [
          ...prev,
          {
            id: `r${Date.now()}`,
            role: 'assistant',
            text: `（${result.message}）`,
          },
        ]);
      }
    } finally {
      dockAbortRef.current = null;
      setGenerating(false);
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || generating) {
      return;
    }
    // 总闸开启 = 消息即手机任务（说一句话，自动执行到完成）；
    // 总闸关闭 = 普通对话测试（原逻辑不变）。
    if (modelDockStore.phoneControlEnabled) {
      const block = modelDockStore.phoneControlBlockReason;
      if (!block) {
        await runPhoneTaskFlow(text);
        return;
      }
      // 权限一个都没开也照常对话：提示一句，随后按普通对话回答。
      // 去开启的入口在「模型扩展坞」卡片的橙色警示条（一键跳转）。
      setMessages(prev => [
        ...prev,
        {
          id: `n${Date.now()}`,
          role: 'assistant',
          text: `⚠️ 操作手机的权限还没开，这条先按普通对话回答。要开启请到「模型扩展坞」卡片：${block}`,
        },
      ]);
      // 不 return——落到下面的普通对话逻辑
    }
    if (!engine || !hasKey) {
      return;
    }
    const userMsg: DockChatMessage = {
      id: `u${Date.now()}`,
      role: 'user',
      text,
      image: attachments[0]?.uri,
    };
    const next = [...messages, userMsg];
    setMessages(next);
    setDraft('');
    setGenerating(true);

    // 扩展坞 KPI 计时（声明在 try 外，catch 里也要读）
    const kpiStartedAt = Date.now();
    try {
      const {
        baseUrl,
        modelName,
        apiKey,
        historyBudgetChars: budget,
        vision,
      } = modelDockStore.resolveActiveRequest();

      // 带图但选中的模型不支持视觉（理论到不了：附图时已自动切换，
      // 双保险）→ 按普通文本发送
      const visionOk = attachments.length > 0 && vision;

      // 联网搜索已改为默认能力（不再有开关）：授权可用时自动检索并注入
      // system 上下文；未授权 / 搜索失败一律静默跳过，绝不阻断发送。
      let searchContext: string | null = null;
      if (searchProviderStore.canSearch) {
        try {
          registerDefaultTalents();
          const webEngine = talentRegistry.get('web_search');
          const r = webEngine ? await webEngine.execute({query: text}) : null;
          if (r && (r.type === 'search' || r.type === 'text')) {
            searchContext =
              '以下是刚刚联网搜索到的资料，请优先依据它回答并标注来源；资料里没有答案就如实说明：\n' +
              r.summary;
          }
        } catch {
          // 搜索失败不阻塞对话，按普通提问继续
        }
      }

      // 上下文压缩：按当前模型的预算从最新往回保留（防 8K 撑爆）；
      // ⚠️ 开头的提示气泡（⚠️）不作为上下文发送
      const prior = next.slice(0, -1);
      const kept: {role: string; content: string}[] = [];
      let used = userMsg.text.length;
      for (let i = prior.length - 1; i >= 0; i--) {
        if (prior[i].text.startsWith('⚠️')) {
          continue;
        }
        const len = prior[i].text.length;
        if (kept.length > 0 && used + len > budget) {
          break;
        }
        kept.unshift({role: prior[i].role, content: prior[i].text});
        used += len;
      }

      // 本轮用户消息：纯文本，或「文本 + 图片」的多模态内容
      let userContent: any = text;
      if (visionOk) {
        const imageParts: Array<{type: 'image_url'; image_url: {url: string}}> =
          [];
        for (const att of attachments) {
          try {
            const b64 = await RNFS.readFile(
              att.uri.replace(/^file:\/\//, ''),
              'base64',
            );
            imageParts.push({
              type: 'image_url',
              image_url: {url: `data:image/jpeg;base64,${b64}`},
            });
          } catch {
            /* 单张读取失败就跳过 */
          }
        }
        if (imageParts.length > 0) {
          userContent = [{type: 'text', text}, ...imageParts];
        }
      }

      // 90s 超时：厂家挂起不无限转圈
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 90000);
      let resp: Response;
      try {
        resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: modelName,
            // ⚠️ kept 只含历史，**必须**把本轮用户消息追加上——
            // 漏掉它接口收到空对话，厂家回「你没有说话」甚至 404。
            messages: [
              ...(searchContext
                ? [{role: 'system', content: searchContext}]
                : []),
              ...kept,
              {role: 'user', content: userContent},
            ],
            stream: false,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(
          `接口返回 ${resp.status}（${modelName} @ ${baseUrl}）：${errText.slice(0, 160)}`,
        );
      }
      const data = await resp.json();
      const content = data?.choices?.[0]?.message?.content;
      // 部分 OpenAI 兼容接口在响应里返回 token 用量；拿到就随消息存下，
      // 在回答框底部显示「消耗多少 Talking」，没有就静默跳过。
      const usage = data?.usage ?? undefined;
      if (!content) {
        throw new Error('接口返回为空');
      }
      // 扩展坞 KPI：成功一条（放在「返回为空」校验后，空响应按失败计）
      recordDockKpi({
        engineId: modelDockStore.currentModel?.id ?? '',
        modelName,
        source: 'dock',
        ok: true,
        elapsedMs: Date.now() - kpiStartedAt,
        tokens:
          typeof usage?.total_tokens === 'number'
            ? usage.total_tokens
            : undefined,
      });
      setAttachments([]);
      setMessages(prev => [
        ...prev,
        {
          id: `a${Date.now()}`,
          role: 'assistant',
          text: String(content),
          ...(usage ? {usage} : {}),
        },
      ]);
    } catch (e: any) {
      // 扩展坞 KPI：失败一条（超时也算）
      recordDockKpi({
        engineId: modelDockStore.currentModel?.id ?? '',
        modelName: modelDockStore.currentModel?.label ?? '',
        source: 'dock',
        ok: false,
        elapsedMs: Date.now() - kpiStartedAt,
      });
      const msg =
        e?.name === 'AbortError'
          ? '请求超时（90 秒无响应），稍后再试'
          : e?.message || '未知错误';
      setMessages(prev => [
        ...prev,
        {id: `e${Date.now()}`, role: 'assistant', text: `⚠️ ${msg}`},
      ]);
    } finally {
      setGenerating(false);
    }
  };

  const confirmClear = () => {
    Alert.alert('清空对话', '确定清空当前这段对话？其它历史记录会保留。', [
      {text: '取消', style: 'cancel'},
      {
        text: '清空',
        style: 'destructive',
        onPress: () => {
          deleteDockSession(sessionIdRef.current);
          sessionIdRef.current = createDockSessionId();
          setMessages([]);
        },
      },
    ]);
  };

  const dockChip = engine ? (
    <Pressable
      testID="dock-chat-model-chip"
      onPress={() => setPickerVisible(true)}
      style={styles.modelChip}>
      <Text style={styles.modelChipText} numberOfLines={1}>
        {engine.label}
      </Text>
      <Icon source="chevron-down" size={14} color={theme.colors.primary} />
    </Pressable>
  ) : null;

  // ── 未配置 Key：小白引导态 ──
  if (engine && !hasKey) {
    return (
      <View style={styles.page}>
        <SubHeader
          title={DOCK_CHAT_TITLE}
          onBack={() => navigation.goBack()}
          pinned
          right={dockChip}
        />
        <ScrollView contentContainerStyle={styles.guideWrap}>
          <View style={styles.guideCard}>
            <Text style={styles.guideTitle}>
              还差一步：配置 {engine.label} 的 Key
            </Text>
            <Text style={styles.guideStep}>① 点下面按钮，跳转到官网</Text>
            <Text style={styles.guideStep}>
              ② 注册 / 登录 → 创建并复制 API Key
            </Text>
            <Text style={styles.guideStep}>
              ③ 回到「模型扩展坞」卡片粘贴保存，再回来这里对话
            </Text>
            <Button
              mode="contained"
              onPress={openKeyPage}
              style={styles.guideBtn}>
              去官网获取 API Key ↗
            </Button>
            <Button
              mode="outlined"
              onPress={backToDockCard}
              style={styles.guideBtn}>
              回扩展坞粘贴 Key
            </Button>
          </View>
        </ScrollView>

        {/* 切模型面板（与顶栏胶囊共用） */}
        <Modal
          visible={pickerVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setPickerVisible(false)}>
          <View style={styles.sheetOverlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setPickerVisible(false)}
            />
            <GlassSurface
              radius={18}
              backdrop="solid"
              glassType="regular"
              forceFrosted
              blur
              blurAmount={48}
              rimWidth={1.4}
              style={styles.sheet}>
              <Text style={styles.sheetTitle}>切换模型</Text>
              <ScrollView style={styles.sheetList}>
                {modelDockStore.engines.map(en => {
                  const selected = en.id === modelDockStore.currentModelId;
                  return (
                    <Pressable
                      key={en.id}
                      onPress={() => modelDockStore.setCurrentModel(en.id)}
                  style={[
                    styles.engineRow,
                    selected && styles.engineRowSelected,
                  ]}>
                  <View style={{flex: 1}}>
                    <Text
                      style={[
                        styles.engineLabel,
                        selected && styles.engineLabelSelected,
                      ]}>
                      {en.vendor} · {en.label}
                    </Text>
                    <Text style={styles.engineMeta} numberOfLines={1}>
                      {en.quota.badge} ·{' '}
                      {modelDockStore.hasKey(en.id)
                        ? '已配 Key'
                        : '未配 Key'}
                    </Text>
                      </View>
                      {selected ? (
                        <Icon
                          source="check"
                          size={20}
                          color={theme.colors.primary}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
              <Button
                mode="outlined"
                style={styles.sheetAction}
                onPress={() => {
                  setPickerVisible(false);
                  backToDockCard();
                }}>
                去扩展坞配置 Key
              </Button>
            </GlassSurface>
          </View>
        </Modal>
      </View>
    );
  }

  // ── 正常对话态 ──
  return (
    <KeyboardAvoidingView style={styles.page} behavior="padding">
      <SubHeader
        title={DOCK_CHAT_TITLE}
        onBack={() => navigation.goBack()}
        pinned
        right={
          <>
            {dockChip}
            <Pressable
              onPress={confirmClear}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="清空对话">
              <Icon
                source="delete-outline"
                size={22}
                color={theme.colors.onSurfaceVariant}
              />
            </Pressable>
          </>
        }
      />

      <ScrollView ref={listRef} style={styles.list}>
        <View style={styles.msgWrap}>
          {messages.length === 0 ? (
            <Text style={styles.emptyHint}>
              直接输入问题即可开始。当前模型：{engine?.label}
              {'\n'}切换顶部模型不会丢这里的对话，上下文自动接续。
            </Text>
          ) : null}
          {messages.map(m => {
            const isUser = m.role === 'user';
            const isError = m.text.startsWith('⚠️');
            // 真·AI 回答（非用户、非报错提示）→ 磨砂玻璃；报错保持警示样式
            const isAnswer = !isUser && !isError;
            const Wrapper: React.ComponentType<any> = isAnswer
              ? GlassSurface
              : View;
            const used =
              m.usage?.completion_tokens ?? m.usage?.total_tokens ?? null;
            const copyText = () => {
              Clipboard.setString(m.text);
              ToastAndroid.show('已复制', ToastAndroid.SHORT);
            };
            return (
              <Wrapper
                key={m.id}
                {...(isAnswer
                  ? {
                      radius: 16,
                      materialLevel: 'regular',
                      glassType: 'regular',
                      rimWidth: 1.2,
                    }
                  : {})}
                style={[
                  styles.bubble,
                  isUser ? styles.bubbleUser : styles.bubbleAssistant,
                  isError && styles.bubbleError,
                ]}>
                {m.image ? (
                  <Pressable onPress={() => setPreviewUri(m.image!)}>
                    <Image
                      source={{uri: m.image}}
                      style={styles.msgImage}
                      resizeMode="cover"
                    />
                  </Pressable>
                ) : null}
                <Text
                  onLongPress={copyText}
                  style={[styles.bubbleText, isUser && styles.bubbleTextUser]}>
                  {m.text}
                </Text>
                {isAnswer && used != null ? (
                  <Text style={styles.usageLine}>{`消耗 ${used} Talking`}</Text>
                ) : null}
              </Wrapper>
            );
          })}
          {generating ? (
            <View style={[styles.bubble, styles.bubbleAssistant]}>
              <ActivityIndicator size="small" />
            </View>
          ) : null}
        </View>
      </ScrollView>

      {/* 底部：一整块液态玻璃容器——文字框在上（磨砂内芯），选择胶囊在下。
          实底模式走 solidAsCard 短路成不透明实底，避免「玻璃外层 + 半透明
          文字框内芯」两层叠在实底页面上糊成一片（用户反馈）。 */}
      <GlassSurface
        radius={24}
        backdrop="wallpaper"
        glassType="regular"
        solidAsCard
        style={styles.inputDock}>
        {attachments.length > 0 ? (
          <View style={styles.attachRow}>
            {attachments.map((a, i) => (
              <View key={`${a.uri}-${i}`} style={styles.attachThumbWrap}>
                <Pressable onPress={() => setPreviewUri(a.uri)}>
                  <Image source={{uri: a.uri}} style={styles.attachThumb} />
                </Pressable>
                <Pressable
                  style={styles.attachRemove}
                  onPress={() =>
                    setAttachments(prev => prev.filter((_, j) => j !== i))
                  }>
                  <Icon source="close" size={12} color="#fff" />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
        <View style={styles.inputInner}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder={
              hasKey ? `向 ${engine?.label} 提问…` : '请先配置该模型的 Key'
            }
            placeholderTextColor={theme.colors.onSurfaceVariant}
            multiline
            editable={!generating}
          />
        </View>
        {thinkingActive && tbConfig ? (
          <View style={styles.thinkDepthRow}>
            <Icon
              source="tune"
              size={14}
              color={theme.colors.onSurfaceVariant}
            />
            <Text style={styles.thinkDepthLabel}>思考深度</Text>
            <Pressable
              onPress={() => stepThink(-1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="降低思考深度"
              style={styles.stepBtn}>
              <Icon
                source="minus"
                size={16}
                color={theme.colors.onSurfaceVariant}
              />
            </Pressable>
            <Text style={styles.thinkDepthVal}>{thinkBudget} tokens</Text>
            <Pressable
              onPress={() => stepThink(1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="提高思考深度"
              style={styles.stepBtn}>
              <Icon
                source="plus"
                size={16}
                color={theme.colors.onSurfaceVariant}
              />
            </Pressable>
          </View>
        ) : null}
        {reConfig ? (
          <View style={styles.thinkDepthRow}>
            <Icon
              source="tune"
              size={14}
              color={theme.colors.onSurfaceVariant}
            />
            <Text style={styles.thinkDepthLabel}>思考强度</Text>
            <View style={styles.effortSeg}>
              {reConfig.options.map(opt => {
                const active = reEffort === opt;
                return (
                  <Pressable
                    key={opt}
                    onPress={() =>
                      engine &&
                      modelDockStore.setReasoningEffort(engine.id, opt)
                    }
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel={`思考强度 ${opt}`}
                    style={[
                      styles.effortSegItem,
                      active && styles.effortSegItemActive,
                    ]}>
                    <Text
                      style={[
                        styles.effortSegText,
                        active && {color: theme.colors.primary},
                      ]}>
                      {opt === 'low' ? '低' : opt === 'medium' ? '中' : '高'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
        <View style={styles.capsuleRow}>
          <Pressable style={styles.capsulePill} onPress={pickImage}>
            <Icon
              source="paperclip"
              size={14}
              color={theme.colors.onSurfaceVariant}
            />
            {attachments.length > 0 ? (
              <Text style={styles.capsulePillText}>{attachments.length}</Text>
            ) : null}
          </Pressable>
          {vendorSupportsThinking ? (
            <Pressable
              style={[
                styles.capsulePill,
                thinkingActive && styles.capsulePillActive,
              ]}
              onPress={toggleThinking}>
              <Icon
                source="lightbulb-on-outline"
                size={14}
                color={
                  thinkingActive
                    ? theme.colors.primary
                    : theme.colors.onSurfaceVariant
                }
              />
              <Text
                style={[
                  styles.capsulePillText,
                  thinkingActive && {color: theme.colors.primary},
                ]}>
                深度思考
              </Text>
            </Pressable>
          ) : null}
          <View style={styles.capsuleSpacer} />
          <Pressable
            style={[styles.capsulePill, styles.modelPill]}
            onPress={() => setModelModalVisible(true)}>
            <Icon
              source="swap-horizontal"
              size={14}
              color={theme.colors.onSurfaceVariant}
            />
            <Text
              style={[styles.capsulePillText, styles.modelPillText]}
              numberOfLines={1}>
              {selectedModel?.label ?? '模型'}
            </Text>
            <Icon
              source="chevron-down"
              size={14}
              color={theme.colors.onSurfaceVariant}
            />
          </Pressable>
          <Pressable
            onPress={send}
            disabled={generating || !draft.trim()}
            style={[
              styles.sendBtn,
              (!draft.trim() || generating) && styles.sendBtnDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="发送">
            {generating ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Icon source="send" size={18} color="#fff" />
            )}
          </Pressable>
        </View>
      </GlassSurface>

      {/* 切模型面板 */}
      <Modal
        visible={pickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerVisible(false)}>
        <View style={styles.sheetOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setPickerVisible(false)}
          />
          <GlassSurface
            radius={18}
            backdrop="solid"
            glassType="regular"
            forceFrosted
            blur
            blurAmount={48}
            rimWidth={1.4}
            style={styles.sheet}>
            <Text style={styles.sheetTitle}>切换模型</Text>
            <Text style={styles.sheetSub}>
              对话保留，上下文自动接续；发请求时按新模型压缩历史
            </Text>
            <ScrollView style={styles.sheetList}>
              {modelDockStore.engines.map(en => {
                const selected = en.id === modelDockStore.currentModelId;
                return (
                  <Pressable
                    key={en.id}
                    onPress={() => modelDockStore.setCurrentModel(en.id)}
                    style={[
                      styles.engineRow,
                      selected && styles.engineRowSelected,
                    ]}>
                    <View style={{flex: 1}}>
                      <Text
                        style={[
                          styles.engineLabel,
                          selected && styles.engineLabelSelected,
                        ]}>
                        {en.vendor} · {en.label}
                      </Text>
                      <Text style={styles.engineMeta} numberOfLines={1}>
                        {en.quota.badge} ·{' '}
                        {modelDockStore.hasKey(en.id) ? '已配 Key' : '未配 Key'}
                        {' · '}
                        {[
                          en.models.some(m => m.vision) ? '支持看图' : null,
                          en.models.some(m => m.thinking)
                            ? '支持深度思考'
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' / ') || '纯文本'}
                      </Text>
                    </View>
                    {selected ? (
                      <Icon
                        source="check"
                        size={20}
                        color={theme.colors.primary}
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
            <Button
              mode="outlined"
              style={styles.sheetAction}
              onPress={() => setPickerVisible(false)}>
              关闭
            </Button>
          </GlassSurface>
        </View>
      </Modal>

      {/* 厂家旗下「模型细选」面板：切换该厂家的不同模型（能力不同） */}
      <Modal
        visible={modelModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModelModalVisible(false)}>
        <View style={styles.sheetOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModelModalVisible(false)}
          />
          <GlassSurface
            radius={18}
            backdrop="solid"
            glassType="regular"
            forceFrosted
            blur
            blurAmount={48}
            rimWidth={1.4}
            style={styles.sheet}>
            <Text style={styles.sheetTitle}>{engine?.vendor} 的模型</Text>
            <Text style={styles.sheetSub}>
              模型名后标注「看图」或「思考」表示能力；对话保留，直接切换
            </Text>
            <ScrollView style={styles.sheetList}>
              {engine?.models.map(m => {
                const selected = selectedModel?.modelName === m.modelName;
                return (
                  <Pressable
                    key={m.modelName}
                    onPress={() =>
                      modelDockStore.selectModel(engine.id, m.modelName)
                    }
                    style={[
                      styles.engineRow,
                      selected && styles.engineRowSelected,
                    ]}>
                    <View style={{flex: 1}}>
                      <Text
                        style={[
                          styles.engineLabel,
                          selected && styles.engineLabelSelected,
                        ]}>
                        {m.label}
                      </Text>
                      <Text style={styles.engineMeta} numberOfLines={1}>
                        {m.modelName}
                      </Text>
                    </View>
                    <View style={styles.engineCaps}>
                      {m.vision ? (
                        <Text style={styles.engineCap}>看图</Text>
                      ) : null}
                      {m.thinking ? (
                        <Text style={styles.engineCap}>思考</Text>
                      ) : null}
                      {selected ? (
                        <Icon
                          source="check"
                          size={20}
                          color={theme.colors.primary}
                        />
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Button
              mode="outlined"
              style={styles.sheetAction}
              onPress={() => setModelModalVisible(false)}>
              关闭
            </Button>
          </GlassSurface>

          {/* 图片全屏预览：点缩略图打开，点任意处关闭 */}
          <Modal
            visible={previewUri != null}
            transparent
            animationType="fade"
            onRequestClose={() => setPreviewUri(null)}>
            <Pressable
              style={styles.previewOverlay}
              onPress={() => setPreviewUri(null)}>
              {previewUri ? (
                <Image
                  source={{uri: previewUri}}
                  style={styles.previewImage}
                  resizeMode="contain"
                />
              ) : null}
            </Pressable>
          </Modal>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
});

const createStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    page: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    modelChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.06)'
        : 'rgba(41,124,242,0.08)',
    },
    modelChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.colors.primary,
      maxWidth: 140,
    },
    list: {
      flex: 1,
    },
    msgWrap: {
      padding: 14,
      gap: 10,
    },
    emptyHint: {
      fontSize: 13,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
      lineHeight: 20,
      marginTop: 24,
    },
    // 底部大液态玻璃容器（输入框在上、胶囊在下）
    inputDock: {
      marginHorizontal: 10,
      marginBottom: 8,
      padding: 10,
    },
    // 文字框的「磨砂玻璃」内芯：半透明浅色底 + 圆角，压在玻璃上即磨砂质感。
    // 实底模式改不透明内嵌色 + 发丝描边，和纯白外层拉开一档，文字不再糊。
    inputInner: {
      borderRadius: 16,
      backgroundColor: solidCardMode()
        ? solidInsetBg(theme)
        : theme.dark
          ? 'rgba(28,32,39,0.55)'
          : 'rgba(255,255,255,0.55)',
      borderWidth: solidCardMode() ? StyleSheet.hairlineWidth : 0,
      borderColor: solidOutline(theme),
      paddingHorizontal: 14,
      paddingVertical: 8,
      marginBottom: 8,
    },
    capsuleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      // 单排：删掉「联网」开关后，剩余胶囊与发送按钮全部同排，发送固定在最右
      flexWrap: 'nowrap',
      gap: 6,
    },
    capsuleSpacer: {
      flex: 1,
      minWidth: 0,
    },
    capsulePill: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 0,
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.dark ? 'rgba(255,255,255,0.20)' : 'rgba(0,0,0,0.12)',
      maxWidth: 150,
    },
    // 模型细选胶囊可被挤压，给右侧发送按钮让位
    modelPill: {
      flexShrink: 1,
      minWidth: 0,
      maxWidth: 120,
    },
    modelPillText: {
      flexShrink: 1,
    },
    capsulePillActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.08)'
        : 'rgba(41,124,242,0.10)',
    },
    capsulePillText: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    // 思考深度调节行：仅深度思考模型（如阿里云 QwQ）出现
    thinkDepthRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingTop: 6,
      paddingBottom: 2,
    },
    thinkDepthLabel: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    stepBtn: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: theme.dark ? 'rgba(255,255,255,0.20)' : 'rgba(0,0,0,0.12)',
    },
    thinkDepthVal: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.colors.onSurfaceVariant,
      minWidth: 72,
      textAlign: 'center',
    },
    // 思考强度分段选择（Groq 等 reasoning_effort 字符串档位：低 / 中 / 高）
    effortSeg: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    effortSegItem: {
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.dark ? 'rgba(255,255,255,0.20)' : 'rgba(0,0,0,0.12)',
    },
    effortSegItemActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.10)'
        : 'rgba(0,0,0,0.05)',
    },
    effortSegText: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.colors.onSurfaceVariant,
    },
    // 已选图片缩略图
    attachRow: {
      flexDirection: 'row',
      gap: 6,
      paddingHorizontal: 10,
      paddingBottom: 6,
    },
    attachThumbWrap: {
      width: 44,
      height: 44,
      borderRadius: 8,
      overflow: 'hidden',
    },
    attachThumb: {
      width: '100%',
      height: '100%',
    },
    attachRemove: {
      position: 'absolute',
      top: 0,
      right: 0,
      width: 16,
      height: 16,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.55)',
    },
    bubble: {
      maxWidth: '86%',
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    bubbleUser: {
      alignSelf: 'flex-end',
      backgroundColor: theme.colors.primary,
      borderBottomRightRadius: 4,
    },
    bubbleAssistant: {
      alignSelf: 'flex-start',
      // 背景交给外层 GlassSurface 的磨砂提供，这里不再铺实色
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
    },
    msgImage: {
      width: 200,
      height: 140,
      borderRadius: 12,
      marginBottom: 6,
    },
    previewOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.92)',
    },
    previewImage: {
      flex: 1,
    },
    bubbleTextUser: {
      color: '#fff',
    },
    // AI 回答框底部的用量小字：消耗多少 Talking（token）
    usageLine: {
      fontSize: 11,
      lineHeight: 15,
      color: theme.colors.onSurfaceVariant,
      marginTop: 6,
      textAlign: 'right',
      opacity: 0.8,
    },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      padding: 10,
      paddingBottom: Math.max(10, 10),
    },
    input: {
      // 磨砂质感由外层 inputInner 提供，输入框本身透明
      minHeight: 64,
      maxHeight: 160,
      paddingHorizontal: 12,
      paddingVertical: 12,
      fontSize: 15,
      lineHeight: 22,
      color: theme.colors.onSurface,
      textAlignVertical: 'top',
    },
    sendBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.primary,
    },
    sendBtnDisabled: {
      opacity: 0.4,
    },
    // 引导态 / 切换面板
    guideWrap: {
      padding: 20,
      justifyContent: 'center',
      flexGrow: 1,
    },
    guideCard: {
      borderRadius: 18,
      padding: 18,
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.06)'
        : 'rgba(255,255,255,0.9)',
    },
    guideTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginBottom: 10,
    },
    guideStep: {
      fontSize: 13.5,
      lineHeight: 24,
      color: theme.colors.onSurfaceVariant,
    },
    guideBtn: {
      marginTop: 12,
    },
    sheetOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.4)',
      justifyContent: 'center',
      padding: 20,
    },
    sheet: {
      // 背景交给外层 GlassSurface 的磨砂提供，这里不再铺实色
      borderRadius: 18,
      padding: 16,
      elevation: 10,
    },
    sheetTitle: {
      fontSize: 17,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginBottom: 6,
    },
    sheetSub: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginBottom: 14,
    },
    sheetList: {
      maxHeight: 300,
      // 行与行之间留出间隔（配合 engineRow 的 marginBottom），
      // 让每个选项成为独立可辨的一块，不再糊成一片文字。
      paddingRight: 2,
    },
    // 弹窗底部按钮：outlined 描边 + 上间距，和上面的选项列表分开，
    // 不再贴着最后一行；描边色随主题，四种风格下都清晰。
    sheetAction: {
      marginTop: 8,
      borderRadius: 12,
    },
    /**
     * 选项行：做成独立小卡片。四种风格（标准 / MIUIX 实底 / MIUIX 半透明 /
     * 液态玻璃）下弹窗底板都是 forceFrosted 磨砂面板，所以这里统一用
     * 「主题色淡底 + 描边」把边界做出来，不用玻璃嵌套（避免逐帧抓屏卡顿）。
     * 颜色全部走 theme，深浅主题自动适配。
     */
    engineRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 12,
      marginBottom: 8,
      borderRadius: 12,
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.045)'
        : 'rgba(255,255,255,0.55)',
      borderWidth: 1,
      borderColor: theme.dark
        ? 'rgba(255,255,255,0.16)'
        : 'rgba(15,23,42,0.16)',
    },
    engineRowSelected: {
      backgroundColor: theme.dark
        ? 'rgba(41,124,242,0.22)'
        : 'rgba(41,124,242,0.14)',
      borderColor: theme.colors.primary,
      borderWidth: 1,
    },
    engineLabel: {
      fontSize: 14,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    engineLabelSelected: {
      color: theme.colors.primary,
      fontWeight: '700',
    },
    engineMeta: {
      fontSize: 11,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
      marginTop: 3,
    },
    // 能力小徽标文字（看图 / 思考）
    engineCaps: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    engineCap: {
      fontSize: 11,
      fontWeight: '700',
      color: theme.colors.primary,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      borderRadius: 6,
      paddingHorizontal: 5,
      paddingVertical: 1,
      overflow: 'hidden',
    },
  });
