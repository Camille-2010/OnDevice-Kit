import React, {useCallback, useEffect, useState} from 'react';
import {
  Alert,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import {Button, Icon, Switch, Text} from 'react-native-paper';
import {ExpandPill} from '../../components/ExpandPill';
import {GlassButton} from '../../components/GlassButton';
import {PressFeedback} from '../../components/PressFeedback';
import {PRESS_SCALE} from '../../theme/motion';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';

import {useTheme} from '../../hooks';
import {Theme} from '../../utils/types';
import {Entrance} from '../../components/Entrance';
import {SurfaceCard} from '../../components/GlassSurface';
import {SectionLabel} from '../../components/SectionLabel';
import {PhoneControlDialog} from '../../components/PhoneControlDialog';
import {
  cardBg,
  cardRadius,
  solidCardMode,
  solidInsetBg,
  solidOutline,
} from '../../theme/cards';
import {chatSessionStore, modelDockStore} from '../../store';
import {
  isShizukuPermissionGranted,
  isShizukuRunning,
  requestShizukuPermission,
} from '../../services/phoneControl/shizuku';
import {
  getLinuxBoxInfo,
  installLinuxBox,
  onLinuxBoxProgress,
  uninstallLinuxBox,
  type LinuxBoxInfo,
  type LinuxBoxInstallPhase,
} from '../../services/linuxBox';
import {
  createDockSessionId,
  deleteDockSession,
  listDockSessions,
  subscribeDockSessions,
  type DockChatSessionMeta,
} from '../../services/modelDock/storage';
import {
  AccessibilityStatus,
  openAccessibilitySettings,
  queryAccessibilityStatus,
} from '../../services/phoneControl/accessibility';
import {
  captureScreen,
  dumpNodes,
  probeGesture,
} from '../../services/phoneControl';
import {ROUTES} from '../../utils/navigationConstants';

/**
 * 模型扩展坞（Model Dock）—— 软件作为「交互站」的管理界面：
 *   一、多引擎动态路由：列出智谱 / DeepSeek / Groq / Moonshot / 阿里云等引擎，
 *       选一个作为 currentModel；请求层据此把消息发往对应厂家。
 *   二、BYOK 密钥：跳官网登录拿 Key → 回来粘贴；密钥独立存本机系统
 *       安全存储（Keychain，见 services/modelDock/storage.ts），请求前读取，
 *       无密钥则拦截。
 *   三、上下文记忆：切换模型不丢历史，每次请求把完整历史一起发过去
 *       （按当前模型的上下文预算自动压缩）。
 * 「开始对话」进入独立的 AI 对话页（DockChatScreen），与主聊天互不干扰。
 */

/** 警示色：橙（与密钥校验、PhoneControlDialog 一致）。 */
const WARN_COLOR = '#D97706';

interface Props {
  header?: React.ReactNode;
}

// 段标题：直接用全应用统一的 SectionLabel —— 蓝色竖杠前缀 + 玻璃胶囊底，
// 与其它二级页的小标题样式/位置完全一致（关键色跟随设置）。
const SectionTitle: React.FC<{title: string; styles: any}> = ({
  title,
  styles,
}) => <SectionLabel title={title} style={styles.titlePill} />;

/** 历史对话的时间标签：今天只显示时分，更早显示月日。 */
const formatSessionTime = (ts: number): string => {
  const d = new Date(ts);
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  return sameDay ? hm : `${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}`;
};

const ModelDockScreen: React.FC<Props> = observer(({header}) => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const styles = createStyles(theme);

  const current = modelDockStore.currentModel;

  // 历史对话：进页面读一次，并订阅「对话页自动保存」的索引变化即时刷新。
  const [sessions, setSessions] = useState<DockChatSessionMeta[]>(() =>
    listDockSessions(),
  );
  useEffect(
    () => subscribeDockSessions(() => setSessions(listDockSessions())),
    [],
  );

  const msgCount = chatSessionStore.currentSessionMessages.length;

  /* ───────── 操作手机：开关 → 免责声明 → 权限申请 ─────────
   * 打开顺序刻意如此：先让用户看清截图会离开本机，再要系统权限。
   * 关闭不需要任何确认——危险的是「开」，不是「关」。
   */
  const [pcVisible, setPcVisible] = useState(false);
  const [pcStep, setPcStep] = useState<'disclaimer' | 'permission'>(
    'disclaimer',
  );
  const [a11y, setA11y] = useState<AccessibilityStatus>('unknown');

  // 端到端自检：只截图 + 读控件树，**不点击**，用来确认原生链路真的通了
  const [pcTest, setPcTest] = useState<{
    state: 'idle' | 'running' | 'ok' | 'fail';
    text: string;
  }>({state: 'idle', text: ''});

  // Shizuku 状态：'checking' | 'not_installed' | 'not_running' | 'no_permission' | 'ready'
  const [shizukuStatus, setShizukuStatus] = useState<string>('checking');
  // Shizuku 进阶区默认收起，展开才显示长说明 + 激活按钮，避免卡片过高
  const [shizukuExpanded, setShizukuExpanded] = useState(false);

  const refreshShizukuStatus = useCallback(async () => {
    try {
      const running = await isShizukuRunning();
      if (!running) {
        setShizukuStatus('not_running');
        return;
      }
      const granted = await isShizukuPermissionGranted();
      setShizukuStatus(granted ? 'ready' : 'no_permission');
    } catch {
      setShizukuStatus('not_installed');
    }
  }, []);

  useEffect(() => {
    refreshShizukuStatus();
  }, [refreshShizukuStatus]);

  // Linux 沙箱（PRoot）：可选安装，给 Agent 加 shell 能力（grep/python3 等）。
  // 默认收起；未安装时展示安装按钮（下载 ~4MB + 解压），已装展示占用与卸载。
  const [linuxBox, setLinuxBox] = useState<LinuxBoxInfo | null>(null);
  const [linuxBoxExpanded, setLinuxBoxExpanded] = useState(false);
  const [linuxBoxBusy, setLinuxBoxBusy] = useState(false);
  const [linuxBoxPhase, setLinuxBoxPhase] = useState<
    LinuxBoxInstallPhase | 'idle'
  >('idle');
  const [linuxBoxProgress, setLinuxBoxProgress] = useState(0);
  const [linuxBoxErr, setLinuxBoxErr] = useState('');

  const refreshLinuxBox = useCallback(async () => {
    setLinuxBox(await getLinuxBoxInfo());
  }, []);

  useEffect(() => {
    refreshLinuxBox();
  }, [refreshLinuxBox]);

  // 订阅解压进度；下载进度由 installLinuxBox 的回调直接 setState
  useEffect(
    () =>
      onLinuxBoxProgress((phase, p) => {
        setLinuxBoxPhase(phase);
        setLinuxBoxProgress(p);
        if (phase === 'done') {
          refreshLinuxBox();
        }
      }),
    [refreshLinuxBox],
  );

  const installLinuxBoxFlow = async () => {
    if (linuxBoxBusy) {
      return;
    }
    setLinuxBoxBusy(true);
    setLinuxBoxErr('');
    setLinuxBoxPhase('downloading');
    try {
      await installLinuxBox();
      await refreshLinuxBox();
    } catch (e: any) {
      setLinuxBoxErr(e?.message ?? '安装失败');
    } finally {
      setLinuxBoxBusy(false);
      setLinuxBoxPhase('idle');
    }
  };

  const uninstallLinuxBoxFlow = async () => {
    if (linuxBoxBusy) {
      return;
    }
    setLinuxBoxBusy(true);
    try {
      await uninstallLinuxBox();
      await refreshLinuxBox();
    } catch (e: any) {
      setLinuxBoxErr(e?.message ?? '卸载失败');
    } finally {
      setLinuxBoxBusy(false);
    }
  };

  const runSelfTest = async () => {
    if (pcTest.state === 'running') {
      return;
    }
    setPcTest({state: 'running', text: '正在截屏…'});
    const t0 = Date.now();
    try {
      const shot = await captureScreen();
      const gestureOk = await probeGesture();
      const raw = await dumpNodes();
      let nodes = 0;
      try {
        nodes = JSON.parse(raw)?.nodes?.length ?? 0;
      } catch {
        /* 只用于展示 */
      }
      setPcTest({
        state: gestureOk ? 'ok' : 'fail',
        text: `截图 ${shot.width}×${shot.height} · ${Date.now() - t0}ms · 手势${
          gestureOk ? '✓' : '✗ 未获授权'
        } · 控件 ${nodes || '?'} 个`,
      });
    } catch (e: any) {
      setPcTest({
        state: 'fail',
        text: `✗ ${e?.message ?? '自检失败'}`,
      });
    }
  };

  const refreshA11y = useCallback(async () => {
    const status = await queryAccessibilityStatus();
    setA11y(status);
    // 同步给门禁：权限被系统回收后（MIUI 强杀会清授权），
    // 操控指令必须立刻变回「被拦截」，而不是等到执行时才报错
    modelDockStore.setPhoneControlAccessibilityReady(status === 'granted');
  }, []);

  // 挂载时 + 每次从系统设置/其它 App 回到前台时重查权限
  useEffect(() => {
    refreshA11y();
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') {
        refreshA11y();
      }
    });
    return () => sub.remove();
  }, [refreshA11y]);

  // 弹窗刚打开时也查一次，避免展示上次的旧状态
  useEffect(() => {
    if (pcVisible) {
      refreshA11y();
    }
  }, [pcVisible, refreshA11y]);

  const onTogglePhoneControl = (next: boolean) => {
    if (!next) {
      modelDockStore.setPhoneControlEnabled(false);
      return;
    }
    // 前置条件：操控模型所属厂家必须有 Key，否则开了也跑不起来
    const engine = modelDockStore.phoneControlEngine;
    const model = modelDockStore.phoneControlModel;
    if (engine && !modelDockStore.hasKey(engine.id)) {
      Alert.alert(
        '还缺一个 API Key',
        `「操作手机」需要调用 ${engine.vendor} 的 ${model?.label ?? '模型'}，请先为它填写密钥。`,
        [
          {text: '取消', style: 'cancel'},
          {
            text: '去配置',
            onPress: () => navigation.navigate(ROUTES.MODEL_DOCK_KEYS),
          },
        ],
      );
      return;
    }
    // 同意过免责声明就不再重复打扰，直接进权限步骤
    setPcStep(
      modelDockStore.phoneControlPolicyAccepted ? 'permission' : 'disclaimer',
    );
    setPcVisible(true);
  };

  const onAgreePolicy = () => {
    modelDockStore.acceptPhoneControlPolicy();
    setPcStep('permission');
  };

  const onConfirmPhoneControl = () => {
    modelDockStore.setPhoneControlEnabled(true);
    setPcVisible(false);
  };

  const onOpenAccessibilitySettings = async () => {
    const ok = await openAccessibilitySettings();
    if (!ok) {
      Alert.alert(
        '打不开系统设置',
        '请手动前往「系统设置 → 无障碍 → 已下载的服务」找到本应用并开启。',
      );
    }
  };

  const openSession = (id: string) => {
    navigation.navigate(ROUTES.DOCK_CHAT, {sessionId: id});
  };

  const onDeleteSession = (item: DockChatSessionMeta) => {
    deleteDockSession(item.id);
    setSessions(listDockSessions());
  };

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled">
        {header}
        <View style={styles.content}>
          {/* 浮空小字：垫玻璃胶囊 */}
          <SurfaceCard noPressScale style={styles.subtitleWrap}>
            <Text style={styles.subtitle}>
              多引擎动态路由 · 本地密钥 · 上下文记忆
            </Text>
          </SurfaceCard>

          {/* ── 小白三步说明：怎么拿到 API Key 并开始 ── */}
          <Entrance index={0} screenKey="modelDock">
            <SurfaceCard style={styles.howToCard}>
              <Text style={styles.howToTitle}>怎么用？（三步）</Text>
              <Text style={styles.howToStep}>
                ① 在下面选一个模型 —— 新手推荐第一个「GLM-4-Flash」，免费
              </Text>
              <Text style={styles.howToStep}>
                ② 点它卡片里的「去官网获取 API Key」→ 注册登录 → 创建并复制
              </Text>
              <Text style={styles.howToStep}>
                ③ 回到这里粘贴 → 保存 → 点「开始对话」就能聊了
              </Text>
            </SurfaceCard>
          </Entrance>

          {/* ── 对话入口：新建一段对话 ── */}
          <Entrance index={0} screenKey="modelDock">
            <Button
              mode="contained"
              onPress={() =>
                navigation.navigate(ROUTES.DOCK_CHAT, {
                  sessionId: createDockSessionId(),
                })
              }
              style={styles.chatEntryBtn}
              contentStyle={styles.chatEntryBtnContent}
              labelStyle={styles.chatEntryLabel}>
              开始 AI 对话
            </Button>
          </Entrance>

          {/* ── 历史对话：每轮聊天自动保存，点开恢复上下文接着聊 ── */}
          <Entrance index={1} screenKey="modelDock">
            <SurfaceCard noPressScale style={styles.historyCard}>
              <View style={styles.historyHeader}>
                <Text style={styles.historyHeaderTitle}>对话记录</Text>
                <Text style={styles.historyCount}>{sessions.length} 段</Text>
              </View>
              {sessions.length === 0 ? (
                <Text style={styles.historyEmpty}>
                  还没有对话记录。每轮聊天结束后会自动保存在这里，点开即可接着上次的上下文继续。
                </Text>
              ) : (
                sessions.map(item => (
                  <Pressable
                    key={item.id}
                    onPress={() => openSession(item.id)}
                    style={({pressed}) => [
                      styles.historyRow,
                      pressed && styles.historyRowPressed,
                    ]}>
                    <Icon
                      source="chat-outline"
                      size={19}
                      color={theme.colors.primary}
                    />
                    <View style={styles.historyText}>
                      <Text style={styles.historyTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={styles.historyMeta} numberOfLines={1}>
                        {formatSessionTime(item.updatedAt)} ·{' '}
                        {item.modelLabel || '扩展坞'} · {item.messageCount} 条
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => onDeleteSession(item)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="删除这条对话">
                      <Icon
                        source="trash-can-outline"
                        size={17}
                        color={theme.colors.onSurfaceVariant}
                      />
                    </Pressable>
                    <Icon
                      source="chevron-right"
                      size={18}
                      color={theme.colors.onSurfaceVariant}
                    />
                  </Pressable>
                ))
              )}
            </SurfaceCard>
          </Entrance>

          {/* ── 操作手机总闸（占的就是原来「启用扩展坞路由」开关的位置） ── */}
          <Entrance index={1} screenKey="modelDock">
            <SurfaceCard style={styles.enableCard}>
              <View style={styles.rowBetween}>
                <View style={styles.flex1}>
                  <Text style={styles.cardTitle}>操作手机</Text>
                  <Text style={styles.cardDesc}>
                    让模型看着屏幕自动点击、滑动、返回，替你完成手机上的操作。
                    关闭后一切操控指令立即失效。
                  </Text>
                </View>
                <Switch
                  value={modelDockStore.phoneControlEnabled}
                  onValueChange={onTogglePhoneControl}
                />
              </View>

              {/* 支持的模型：这是硬性限制，必须写在卡片上，不能只藏在弹窗里 */}
              <View style={styles.pcMetaRow}>
                <Icon
                  source="cellphone-link"
                  size={14}
                  color={theme.colors.primary}
                />
                <Text style={styles.pcMetaText}>
                  支持两家：{' '}
                  {modelDockStore.phoneControlModels
                    .map(m => `${m.vendor} · ${m.label}`)
                    .join('、')}
                </Text>
              </View>

              {/* 阿里 GUI-Plus 的专用端点需要业务空间 ID：选填，
                  不填则先试 DashScope 标准端点（对小白零负担） */}
              <View style={styles.pcMetaRow}>
                <Icon
                  source="cube-outline"
                  size={14}
                  color={theme.colors.onSurfaceVariant}
                />
                <Text style={styles.pcMetaText}>阿里百炼 Workspace ID：</Text>
                <TextInput
                  style={styles.pcWorkspaceInput}
                  value={modelDockStore.guiWorkspaceId}
                  onChangeText={v => modelDockStore.setGuiWorkspaceId(v)}
                  placeholder="选填"
                  placeholderTextColor={theme.colors.onSurfaceVariant}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <View style={styles.pcMetaRow}>
                <Icon
                  source={
                    a11y === 'granted'
                      ? 'shield-check-outline'
                      : 'shield-alert-outline'
                  }
                  size={14}
                  color={
                    a11y === 'granted'
                      ? theme.colors.primary
                      : theme.colors.onSurfaceVariant
                  }
                />
                <Text style={styles.pcMetaText}>
                  无障碍权限：
                  {a11y === 'granted'
                    ? '已开启'
                    : a11y === 'denied'
                      ? '未开启'
                      : a11y === 'unsupported'
                        ? '当前平台不支持'
                        : '待检测'}
                </Text>
              </View>

              {/* ⚠️ 主动提示：总闸开了但无障碍没开 = 操作手机完全不生效。
                  不能等用户发消息才发现——卡片上直接给出醒目警示 +
                  一键跳转按钮（openAccessibilitySettings 内部已做
                  系统版本适配与打不开时的兜底）。 */}
              {modelDockStore.phoneControlEnabled && a11y !== 'granted' ? (
                <View style={styles.pcA11yWarn}>
                  <Icon source="alert-outline" size={16} color={WARN_COLOR} />
                  <View style={styles.flex1}>
                    <Text style={[styles.pcWarnText, {fontWeight: '700'}]}>
                      还差最后一步：开启无障碍权限
                    </Text>
                    <Text style={styles.pcWarnText}>
                      不开启的话，操作手机完全不生效（发消息也不会有动作）。
                    </Text>
                  </View>
                  <Button
                    mode="contained"
                    compact
                    onPress={() => {
                      void onOpenAccessibilitySettings();
                    }}
                    style={styles.pcWarnBtn}>
                    一键开启
                  </Button>
                </View>
              ) : null}

              {modelDockStore.phoneControlEnabled ? (
                <View style={styles.pcMetaRow}>
                  <Icon
                    source="lock-open-variant-outline"
                    size={14}
                    color={theme.colors.primary}
                  />
                  <Text style={styles.pcMetaText}>
                    操控指令已放行
                    {modelDockStore.phoneControlBlockReason
                      ? `（但仍被拦截：${modelDockStore.phoneControlBlockReason}）`
                      : ''}
                  </Text>
                </View>
              ) : (
                <View style={styles.pcMetaRow}>
                  <Icon
                    source="lock-outline"
                    size={14}
                    color={theme.colors.onSurfaceVariant}
                  />
                  <Text style={styles.pcMetaText}>
                    开关关闭，所有「操作手机」指令都会被拦截
                  </Text>
                </View>
              )}

              {/* Shizuku 高级子卡：标注两家 + 仅限娱乐 + 状态/激活。
                  默认收起，点标题展开长说明与激活按钮，避免卡片过高。 */}
              <View style={styles.pcShizukuCard}>
                <Pressable
                  onPress={() => setShizukuExpanded(v => !v)}
                  style={({pressed}) => [
                    styles.pcShizukuHead,
                    pressed && {opacity: 0.6},
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    shizukuExpanded ? '收起 Shizuku 说明' : '展开 Shizuku 说明'
                  }>
                  <Icon
                    source="shield-star-outline"
                    size={15}
                    color={theme.colors.primary}
                  />
                  <Text style={styles.pcShizukuTitle}>
                    Shizuku 模式（进阶）
                  </Text>
                  <View style={styles.flex1} />
                  <ExpandPill expanded={shizukuExpanded} />
                </Pressable>
                {shizukuExpanded ? (
                  <>
                    <Text style={styles.pcShizukuDesc}>
                      某些 App 会拦截无障碍服务，Shizuku 可绕过。需先装 Shizuku
                      Manager 并激活（仅限娱乐，并不能真正可靠地完成任务）。
                    </Text>
                    {shizukuStatus === 'not_running' ? (
                      <Pressable
                        onPress={() => {
                          Linking.openURL(
                            'https://play.google.com/store/apps/details?id=moe.shizuku.privileged.api',
                          ).catch(() => undefined);
                        }}
                        style={styles.pcShizukuInstallLink}>
                        <Text style={styles.pcShizukuLinkText}>
                          去安装 Shizuku Manager ↗
                        </Text>
                      </Pressable>
                    ) : null}
                    <View style={styles.pcShizukuStatusRow}>
                      <Text style={styles.pcShizukuStatusText}>
                        {shizukuStatus === 'ready'
                          ? '✅ 已就绪'
                          : shizukuStatus === 'no_permission'
                            ? '⚠️ 需要授权——点右侧按钮'
                            : shizukuStatus === 'not_running'
                              ? '请先在 Shizuku Manager 里启动服务'
                              : '检测中…'}
                      </Text>
                      {shizukuStatus === 'no_permission' ? (
                        <GlassButton
                          mode="outlined"
                          compact
                          onPress={() => {
                            void requestShizukuPermission();
                          }}
                          style={styles.pcShizukuBtn}>
                          授权
                        </GlassButton>
                      ) : null}
                    </View>
                  </>
                ) : (
                  <View style={styles.pcShizukuStatusRow}>
                    <Text style={styles.pcShizukuStatusText}>
                      {shizukuStatus === 'ready'
                        ? '✅ 已就绪'
                        : shizukuStatus === 'no_permission'
                          ? '⚠️ 需要授权'
                          : shizukuStatus === 'not_running'
                            ? 'Shizuku 未运行'
                            : '检测中…'}
                    </Text>
                  </View>
                )}
              </View>

              {/* Linux 沙箱子卡（可选进阶）：给 Agent 加完整 shell 能力。
                  未安装 → 一键下载安装（~4MB，双镜像+SHA-256）；已装 → 占用/卸载。 */}
              <View style={styles.pcShizukuCard}>
                <Pressable
                  onPress={() => setLinuxBoxExpanded(v => !v)}
                  style={({pressed}) => [
                    styles.pcShizukuHead,
                    pressed && {opacity: 0.6},
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    linuxBoxExpanded ? '收起沙箱说明' : '展开沙箱说明'
                  }>
                  <Icon
                    source="console-line"
                    size={15}
                    color={theme.colors.primary}
                  />
                  <Text style={styles.pcShizukuTitle}>
                    Linux 沙箱（可选进阶）
                  </Text>
                  <View style={styles.flex1} />
                  <ExpandPill expanded={linuxBoxExpanded} />
                </Pressable>
                {linuxBoxExpanded ? (
                  <>
                    <Text style={styles.pcShizukuDesc}>
                      在 App 私有目录里跑一个完整 Linux（Alpine，免
                      root）。装上后 Agent 多一个 shell
                      能力：文件统计、批量搜索、跑 python 脚本。占用约
                      10MB，随时可卸载。
                    </Text>
                    {linuxBoxErr ? (
                      <Text style={styles.pcShizukuStatusText}>
                        ⚠️ {linuxBoxErr}
                      </Text>
                    ) : null}
                    <View style={styles.pcShizukuStatusRow}>
                      <Text style={styles.pcShizukuStatusText}>
                        {linuxBox === null
                          ? '检测中…'
                          : linuxBoxBusy
                            ? linuxBoxPhase === 'downloading'
                              ? `下载中 ${Math.round(linuxBoxProgress * 100)}%`
                              : linuxBoxPhase === 'verifying'
                                ? '校验中…'
                                : linuxBoxPhase === 'extracting'
                                  ? `解压中 ${Math.round(linuxBoxProgress * 100)}%`
                                  : '处理中…'
                            : linuxBox?.ready
                              ? `✅ 已就绪 · ${linuxBox.rootfsMb}MB`
                              : '未安装'}
                      </Text>
                      {linuxBox?.ready ? (
                        <GlassButton
                          mode="outlined"
                          compact
                          disabled={linuxBoxBusy}
                          onPress={() => {
                            void uninstallLinuxBoxFlow();
                          }}
                          style={styles.pcShizukuBtn}>
                          卸载
                        </GlassButton>
                      ) : (
                        <GlassButton
                          mode="outlined"
                          compact
                          disabled={linuxBoxBusy}
                          onPress={() => {
                            void installLinuxBoxFlow();
                          }}
                          style={styles.pcShizukuBtn}>
                          安装
                        </GlassButton>
                      )}
                    </View>
                  </>
                ) : (
                  <View style={styles.pcShizukuStatusRow}>
                    <Text style={styles.pcShizukuStatusText}>
                      {linuxBox === null
                        ? '检测中…'
                        : linuxBox.ready
                          ? '✅ 已就绪'
                          : '未安装'}
                    </Text>
                  </View>
                )}
              </View>

              {/* 端到端自检：只截图读控件树，不点击，安全可重复 */}
              {modelDockStore.phoneControlEnabled ? (
                <Pressable
                  onPress={runSelfTest}
                  disabled={pcTest.state === 'running'}
                  style={styles.pcTestRow}>
                  <Icon
                    source={
                      pcTest.state === 'ok'
                        ? 'check-circle-outline'
                        : pcTest.state === 'fail'
                          ? 'alert-circle-outline'
                          : 'camera-outline'
                    }
                    size={14}
                    color={
                      pcTest.state === 'fail'
                        ? theme.colors.error
                        : pcTest.state === 'ok'
                          ? theme.colors.primary
                          : theme.colors.onSurfaceVariant
                    }
                  />
                  <Text
                    style={[
                      styles.pcTestText,
                      pcTest.state === 'ok' && {color: theme.colors.primary},
                      pcTest.state === 'fail' && {color: theme.colors.error},
                    ]}>
                    {pcTest.state === 'idle'
                      ? '运行自检（只截屏，不点击）'
                      : pcTest.text}
                  </Text>
                </Pressable>
              ) : null}
            </SurfaceCard>
          </Entrance>

          {/* ── 一、多引擎动态路由 ── */}
          <Entrance index={1} screenKey="modelDock">
            <SectionTitle title="一、多引擎动态路由" styles={styles} />
          </Entrance>
          {/* 各厂家卡片已集中到独立页面：这里只留一个入口，避免首页过长 */}
          <Entrance index={1} screenKey="modelDock">
            {/*
              按下反馈只做整卡放大（1.05 弹簧，原生驱动），不改透明度。
              原来外面套 Pressable + opacity:0.75，会把半透明磨砂卡压成双重透光：
              卡底几乎不变、深色文字却被壁纸抬成灰色，看起来像「蒙了一层雾」。
              glowOpacity={0} 关掉高光层，保证按下时只有尺寸变化。
            */}
            <PressFeedback
              onPress={() => navigation.navigate(ROUTES.MODEL_DOCK_ENGINES)}
              scaleTo={PRESS_SCALE}
              glowOpacity={0}
              style={styles.engineEntryCard}>
              <SurfaceCard noPressScale style={styles.engineEntryInner}>
                <View style={styles.rowBetween}>
                  <View style={styles.flex1}>
                    <Text style={styles.cardTitle}>查看与切换可用模型</Text>
                    <Text style={styles.cardDesc}>
                      集中查看各厂家的模型、免费额度与官网入口，一键切换当前路由。
                    </Text>
                  </View>
                  <Icon
                    source="chevron-right"
                    size={22}
                    color={theme.colors.onSurfaceVariant}
                  />
                </View>
                <View style={styles.engineEntryStats}>
                  <Text style={styles.engineEntryStatNum}>
                    {
                      modelDockStore.engines.filter(e =>
                        modelDockStore.hasKey(e.id),
                      ).length
                    }
                  </Text>
                  <Text style={styles.engineEntryStatLabel}>
                    / {modelDockStore.engines.length} 个厂家已配密钥
                  </Text>
                </View>
                {current ? (
                  <Text style={styles.engineEntryCurrent} numberOfLines={1}>
                    当前路由：{current.vendor} · {current.label}
                  </Text>
                ) : null}
              </SurfaceCard>
            </PressFeedback>
          </Entrance>

          {/* ── 当前模型的路由信息 ── */}
          {current && (
            <Entrance index={2} screenKey="modelDock">
              <SurfaceCard style={styles.routeCard}>
                <Text style={styles.routeLabel}>当前路由</Text>
                <Text style={styles.routeLine}>
                  厂家：{current.vendor} · {current.label}
                </Text>
                <Text style={styles.routeMono} numberOfLines={1}>
                  POST {current.baseUrl}/chat/completions
                </Text>
                <Text style={styles.routeMono} numberOfLines={1}>
                  model = {current.modelName}
                </Text>
              </SurfaceCard>
            </Entrance>
          )}

          {/* ── 二、BYOK 密钥 ── */}
          <Entrance index={3} screenKey="modelDock">
            <SectionTitle title="二、BYOK 密钥（本地存储）" styles={styles} />
          </Entrance>
          {/* 密钥填写已移到独立页面：这里只留一个入口，按模型逐项管理 */}
          <Entrance index={4} screenKey="modelDock">
            {/* 同上：按下只有整卡放大，不压透明度，文字不会发灰 */}
            <PressFeedback
              onPress={() => navigation.navigate(ROUTES.MODEL_DOCK_KEYS)}
              scaleTo={PRESS_SCALE}
              glowOpacity={0}
              style={styles.keyEntryCard}>
              <SurfaceCard noPressScale style={styles.keyEntryInner}>
                <View style={styles.rowBetween}>
                  <View style={styles.flex1}>
                    <Text style={styles.cardTitle}>管理各模型密钥</Text>
                    <Text style={styles.cardDesc}>
                      按模型逐项填写或选择密钥，独立保存、互不干扰。
                    </Text>
                  </View>
                  <Icon
                    source="chevron-right"
                    size={22}
                    color={theme.colors.onSurfaceVariant}
                  />
                </View>
                <View style={styles.keyEntryStats}>
                  <Text style={styles.keyEntryStatNum}>
                    {
                      modelDockStore.engines.filter(e =>
                        modelDockStore.hasKey(e.id),
                      ).length
                    }
                  </Text>
                  <Text style={styles.keyEntryStatLabel}>
                    / {modelDockStore.engines.length} 个模型已配置 · 仅存本机
                  </Text>
                </View>
              </SurfaceCard>
            </PressFeedback>
          </Entrance>

          {/* ── 三、上下文记忆 ── */}
          <Entrance index={5} screenKey="modelDock">
            <SectionTitle title="三、上下文记忆" styles={styles} />
          </Entrance>
          <Entrance index={6} screenKey="modelDock">
            <SurfaceCard style={styles.ctxCard}>
              <View style={styles.rowBetween}>
                <View style={styles.flex1}>
                  <Text style={styles.cardTitle}>切换模型保留历史</Text>
                  <Text style={styles.cardDesc}>
                    无论切换到哪个模型，历史聊天记录都完好保留；每次请求都会把完整历史一起发过去，新模型接着上文继续对话。
                  </Text>
                </View>
                <Switch value={true} disabled />
              </View>
              <View style={styles.ctxStats}>
                <Text style={styles.ctxStatNum}>{msgCount}</Text>
                <Text style={styles.ctxStatLabel}>当前会话消息（条）</Text>
              </View>
            </SurfaceCard>
          </Entrance>
        </View>
      </ScrollView>

      {/* 开启「操作手机」的两步弹窗：免责声明 → 无障碍权限 */}
      <PhoneControlDialog
        visible={pcVisible}
        step={pcStep}
        accessibility={a11y}
        onAgreePolicy={onAgreePolicy}
        onConfirm={onConfirmPhoneControl}
        onCancel={() => setPcVisible(false)}
        onOpenSettings={onOpenAccessibilitySettings}
        onRecheck={refreshA11y}
      />
    </>
  );
});

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    scrollContent: {
      paddingBottom: 40,
    },
    content: {
      padding: 16,
      paddingTop: 8,
    },
    subtitleWrap: {
      marginBottom: 16,
      alignSelf: 'flex-start',
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    subtitle: {
      fontSize: 13,
      color: theme.colors.onSurfaceVariant,
    },
    // 小白三步说明卡
    howToCard: {
      marginBottom: 14,
      padding: 14,
    },
    howToTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginBottom: 6,
    },
    howToStep: {
      fontSize: 13,
      lineHeight: 22,
      color: theme.colors.onSurfaceVariant,
    },
    // 对话入口按钮：整宽醒目主行动
    chatEntryBtn: {
      borderRadius: cardRadius(),
      marginBottom: 14,
    },
    chatEntryBtnContent: {
      height: 50,
    },
    chatEntryLabel: {
      fontSize: 15,
      fontWeight: '700',
    },
    // 段标题：SectionLabel 自带蓝色竖杠前缀 + 玻璃胶囊底；
    // 这里只控制位置，和 HomeScreen / AccountProfileScreen 等保持一致。
    titlePill: {
      alignSelf: 'flex-start',
      marginTop: 10,
      marginBottom: 8,
    },
    // 历史对话列表
    historyCard: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 12,
      marginBottom: 8,
    },
    historyHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 4,
      paddingHorizontal: 2,
    },
    historyHeaderTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    historyCount: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    historyEmpty: {
      fontSize: 12.5,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
      paddingHorizontal: 2,
      paddingVertical: 4,
    },
    historyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 9,
      paddingHorizontal: 2,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.outlineVariant,
    },
    historyRowPressed: {
      opacity: 0.6,
    },
    historyText: {
      flex: 1,
      minWidth: 0,
    },
    historyTitle: {
      fontSize: 13.5,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    historyMeta: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },
    // 密钥管理入口
    keyEntryCard: {
      marginBottom: 8,
    },
    keyEntryInner: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 14,
    },
    keyEntryStats: {
      flexDirection: 'row',
      alignItems: 'baseline',
      marginTop: 12,
    },
    keyEntryStatNum: {
      fontSize: 24,
      fontWeight: '800',
      color: theme.colors.primary,
      marginRight: 8,
    },
    keyEntryStatLabel: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    // 通用卡片
    enableCard: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 12,
      marginBottom: 8,
    },
    // 「操作手机」卡片里的限制/状态小行
    pcMetaRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
      marginTop: 8,
    },
    pcMetaText: {
      flex: 1,
      fontSize: 11.5,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
    },
    // 无障碍未开启的主动警示条（总闸开了但权限没开时显示）
    pcA11yWarn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 10,
      padding: 10,
      borderRadius: 12,
      backgroundColor: theme.dark
        ? 'rgba(217,119,6,0.14)'
        : 'rgba(217,119,6,0.10)',
      borderWidth: 1,
      borderColor: 'rgba(217,119,6,0.35)',
    },
    pcWarnText: {
      flex: 1,
      fontSize: 12,
      lineHeight: 17,
      color: WARN_COLOR,
    },
    pcWarnBtn: {
      borderRadius: 10,
    },
    pcWorkspaceInput: {
      flex: 1.2,
      minHeight: 30,
      fontSize: 11.5,
      color: theme.colors.onSurface,
      // 实底模式（MIUIX 关磨砂）：半透明白压在纯白卡片上会和背景连成一片，
      // 改用内嵌色阶 + 发丝描边勾出输入框边界（与 GlassTextField 一致）。
      backgroundColor: solidCardMode()
        ? solidInsetBg(theme)
        : theme.dark
          ? 'rgba(255,255,255,0.08)'
          : 'rgba(255,255,255,0.7)',
      borderWidth: solidCardMode() ? StyleSheet.hairlineWidth : 0,
      borderColor: solidOutline(theme),
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    // 自检行：可点，点一下跑一次截图 + 控件树读取
    pcTestRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 10,
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.outlineVariant,
    },
    pcTestText: {
      flex: 1,
      fontSize: 11.5,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
    },
    // Shizuku 进阶子卡：收起态只占标题一行，展开才露说明
    pcShizukuCard: {
      marginTop: 12,
      padding: 10,
      borderRadius: 12,
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.05)'
        : 'rgba(0,0,0,0.035)',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.outlineVariant,
    },
    pcShizukuHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    pcShizukuTitle: {
      flexShrink: 1,
      fontSize: 13,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    pcShizukuDesc: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginTop: 8,
    },
    pcShizukuStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 8,
    },
    pcShizukuStatusText: {
      flex: 1,
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    pcShizukuBtn: {
      borderRadius: 10,
    },
    pcShizukuInstallLink: {
      alignSelf: 'flex-start',
      marginBottom: 8,
      paddingVertical: 4,
    },
    pcShizukuLinkText: {
      fontSize: 12.5,
      color: theme.colors.primary,
      textDecorationLine: 'underline',
    },
    routeCard: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 14,
      marginTop: 8,
      marginBottom: 4,
    },
    routeLabel: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      marginBottom: 4,
    },
    routeLine: {
      fontSize: 13,
      color: theme.colors.onSurface,
      marginBottom: 2,
    },
    routeMono: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      fontVariant: ['tabular-nums'],
    },
    ctxCard: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 14,
      marginBottom: 8,
    },
    cardTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    cardDesc: {
      fontSize: 12.5,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 18,
      marginTop: 4,
    },
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    flex1: {
      flex: 1,
      paddingRight: 10,
    },
    // 多引擎路由入口卡（厂家卡片已集中到独立页面）
    engineEntryCard: {
      marginBottom: 8,
    },
    engineEntryInner: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 14,
    },
    engineEntryStats: {
      flexDirection: 'row',
      alignItems: 'baseline',
      marginTop: 12,
    },
    engineEntryStatNum: {
      fontSize: 24,
      fontWeight: '800',
      color: theme.colors.primary,
      marginRight: 8,
    },
    engineEntryStatLabel: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    engineEntryCurrent: {
      fontSize: 12,
      color: theme.colors.onSurface,
      marginTop: 8,
    },
    // 上下文区
    ctxStats: {
      flexDirection: 'row',
      alignItems: 'baseline',
      marginTop: 12,
    },
    ctxStatNum: {
      fontSize: 24,
      fontWeight: '800',
      color: theme.colors.primary,
      marginRight: 8,
    },
    ctxStatLabel: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
  });

export default ModelDockScreen;
