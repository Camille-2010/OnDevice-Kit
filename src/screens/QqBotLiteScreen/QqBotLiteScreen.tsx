import * as React from 'react';
import {observer} from 'mobx-react-lite';
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {useTheme} from '../../hooks';
import {cardBg, cardRadius} from '../../theme/cards';
import {AppIcon} from '../../components/AppIcon';
import {ExpandPill} from '../../components/ExpandPill';
import {QqLogViewer} from '../../components/QqLogViewer';
import QqDiagViewer from '../../components/QqDiagViewer/QqDiagViewer';
import {GlassButton} from '../../components/GlassButton';
import {PillLabel} from '../../components/PillLabel';
import {SectionLabel} from '../../components/SectionLabel';
import {SurfaceCard} from '../../components/GlassSurface';
import {qqBotStore, DEFAULT_QQBOT_WS} from '../../store/QqBotStore';
import {modelStore, modelDockStore} from '../../store';
import {ModelOrigin} from '../../utils/types';
import type {BotPhase} from '../../store/QqBotStore';
import type {ResourceKey} from '../../services/qqbot/deploy';
import {exportQqBotLog} from '../../services/qqbot/logExport';

/**
 * QQ 机器人（一体机）—— 真功能版。
 *
 * 三层依次进行，页面按这三层组织信息：
 *  ① 部署：把 Ubuntu + Linux QQ + NapCat 装进 App（运行时下载，不进安装包）
 *  ② 底座：起 NapCat 长驻会话，自己监听本机 WS:3001，扫码登录
 *  ③ 连接 + 大脑：App 连 WS:3001，收到的 QQ 消息用本机模型 / 自己的 API 回答
 *
 * 原「NapCat 环境 / 麦麦 MaiBot」页（QqBotScreen）保留不动。
 */

const STATUS_LABEL: Record<string, string> = {
  idle: '未连接',
  connecting: '连接中',
  open: '已连接',
  closed: '已断开',
  error: '连接错误',
};

const PHASE_LABEL: Record<BotPhase, string> = {
  idle: '未启动',
  checking: '检查中…',
  deploying: '安装环境中…',
  deployed: '环境就绪',
  starting: '启动中…',
  'waiting-qr': '等待扫码',
  'logging-in': '登录中…',
  running: '运行中',
  stopping: '停止中…',
  error: '出错',
};

const QqBotLiteScreen: React.FC<{header?: React.ReactNode}> = observer(
  ({header}) => {
    const theme = useTheme();
    const styles = React.useMemo(() => createStyles(theme), [theme]);
    const store = qqBotStore;
    const [advOpen, setAdvOpen] = React.useState(false);
    const [envOpen, setEnvOpen] = React.useState(true);
    const [logViewerOpen, setLogViewerOpen] = React.useState(false);
    const [diagOpen, setDiagOpen] = React.useState(false);
    const [wsDraft, setWsDraft] = React.useState(store.wsUrl);
    const [promptDraft, setPromptDraft] = React.useState(store.systemPrompt);

    React.useEffect(() => {
      setWsDraft(store.wsUrl);
    }, [store.wsUrl]);

    React.useEffect(() => {
      setPromptDraft(store.systemPrompt);
    }, [store.systemPrompt]);

    /** 把输入框草稿落盘，避免点操作按钮时 onBlur 还没触发。 */
    const flushDrafts = () => {
      if (promptDraft !== store.systemPrompt) {
        store.setSystemPrompt(promptDraft);
      }
      if (wsDraft !== store.wsUrl) {
        store.setWsUrl(wsDraft);
      }
    };

    React.useEffect(() => {
      // 进页面校准资源与会话状态（不打断热重载、不启停任何东西）
      store.refreshResources();
      store.refreshSession();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const onExportLog = async () => {
      try {
        await exportQqBotLog(store.logsAsText('lite'), 'qqbot-lite');
      } catch (e) {
        Alert.alert('导出失败', String(e));
      }
    };

    const isOpen = store.status === 'open';
    const isRunning = store.phase === 'running';
    const waitingLogin =
      store.phase === 'waiting-qr' || store.phase === 'logging-in';
    // 直接复用 store.isBusy（含 actionStarting / downloadingKey / 各阶段），
    // 手拼列表容易漏：权限框或启动前原生探测期间 phase 还没变，按钮仍可点，
    // 会让用户以为没反应而反复点。单一事实来源最稳。
    const busy = store.isBusy;
    const phaseColor = isRunning
      ? theme.colors.primary
      : store.phase === 'error'
        ? theme.colors.error
        : theme.colors.onSurfaceVariant;

    const allReady =
      store.resources.length > 0 && store.resources.every(r => r.ready);

    return (
      <>
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}>
          {header}
          <View style={styles.content}>
            <SurfaceCard style={styles.introCard}>
              <View style={styles.introRow}>
                <AppIcon name="chat" size={18} color={theme.colors.primary} />
                <Text style={styles.introTitle}>
                  在手机上跑 QQ 机器人，用本 App 的模型自动回消息
                </Text>
              </View>
              <View style={styles.riskWrap}>
                <AppIcon name="warning" size={16} color="#FFFFFF" />
                <Text style={styles.riskText}>
                  本项目基于非官方 QQ 协议开发，您的账号存在被官方风控限制或封禁的风险。强烈建议仅使用测试小号进行体验，由此产生的一切后果需由您自行承担。
                </Text>
              </View>
            </SurfaceCard>

            {!store.nativeReady ? (
              <SurfaceCard style={styles.nativeWarnCard}>
                <AppIcon name="warning" size={18} color={theme.colors.error} />
                <Text style={styles.nativeWarnText}>
                  这个安装包太旧，没有 QQ 机器人需要的原生模块。热更新只换界面，换不了原生代码，请重装最新版 APK。
                </Text>
              </SurfaceCard>
            ) : null}

            {/* 状态总览 + 主操作 */}
            <SurfaceCard style={styles.overview}>
              <View style={styles.overviewHead}>
                <View style={styles.overviewIcon}>
                  <AppIcon
                    name="chat"
                    size={22}
                    color={styles.overviewIconText.color}
                  />
                </View>
                <View style={styles.overviewText}>
                  <Text style={styles.overviewTitle}>机器人状态</Text>
                  <Text style={styles.overviewDesc}>
                    {PHASE_LABEL[store.phase] ?? store.phase} ·{' '}
                    {STATUS_LABEL[store.status] ?? store.status}
                  </Text>
                </View>
                <PillLabel
                  style={styles.statusPill}
                  opacity="strong"
                  radius={10}>
                  <Text style={[styles.statusText, {color: phaseColor}]}>
                    {PHASE_LABEL[store.phase] ?? store.phase}
                  </Text>
                </PillLabel>
              </View>
              <View style={styles.actionRow}>
                {isRunning ? (
                  <GlassButton mode="contained" onPress={() => store.stopBot()}>
                    停止机器人
                  </GlassButton>
                ) : waitingLogin ? (
                  <GlassButton mode="contained" disabled>
                    扫码登录中…
                  </GlassButton>
                ) : (
                  <GlassButton
                    mode="contained"
                    disabled={busy}
                    onPress={() => {
                      flushDrafts();
                      store.startBot();
                    }}>
                    {busy ? '请稍候…' : '启动机器人'}
                  </GlassButton>
                )}
              </View>
              {store.deployMessage && busy ? (
                <Text style={styles.progressText}>
                  {store.deployMessage} · {store.deployPercent}%
                </Text>
              ) : null}
              {/* 一键自检：哪一步卡住直接报出来，不用对着「未连接」猜 */}
              <Pressable
                style={styles.diagBtn}
                disabled={store.diagRunning}
                onPress={() => {
                  setDiagOpen(true);
                  void store.runDiagnostics();
                }}>
                <AppIcon
                  name="check"
                  size={15}
                  color={theme.colors.primary}
                />
                <Text style={styles.diagBtnText}>
                  {store.diagRunning ? '自检中…' : '一键自检（查是哪步卡住）'}
                </Text>
              </Pressable>
            </SurfaceCard>

            {/* 扫码登录 */}
            {waitingLogin ? (
              <View style={styles.section}>
                <SectionLabel title="扫码登录" style={styles.sectionLabel} />
                <SurfaceCard style={styles.card}>
                  {store.qrPath ? (
                    <View style={styles.qrBox}>
                      <View style={styles.qrFrame}>
                        <Image
                          // 必须加 file:// 前缀：store 里存的是裸绝对路径，
                          // RN 的 Image 拿到没有 scheme 的 uri 会直接加载失败，
                          // 界面只剩一个白色方框（真机 2026-11-29 踩过）。
                          source={{uri: `file://${store.qrPath}`}}
                          style={styles.qrImage}
                          resizeMode="contain"
                        />
                      </View>
                      <Text style={styles.qrMeta}>
                        {store.qrUpdatedAt
                          ? `${new Date(store.qrUpdatedAt).toLocaleTimeString('zh-CN', {hour12: false})} 更新 · 每 2 分钟换一次`
                          : '二维码获取中…'}
                      </Text>
                      <Text style={styles.qrHint}>
                        请拿另一台设备的 QQ 扫这个码。
                        {'\n'}本机 QQ 扫不了自己的屏幕，从相册选图也不行——
                        {'\n'}QQ 不认本地图片，只认另一台设备的摄像头实时扫码。
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.qrLoading}>正在获取二维码…</Text>
                  )}
                  <GlassButton
                    mode="contained"
                    onPress={() => {
                      flushDrafts();
                      store.refreshLogin();
                    }}>
                    我已扫码，检查登录
                  </GlassButton>
                  {/* 扫码阶段必须有退出入口：二维码不出来 / 想换号时，
                    以前只能杀 App 干等 10 分钟超时。 */}
                  <GlassButton
                    mode="outlined"
                    disabled={store.phase === 'stopping'}
                    onPress={() => void store.stopBot()}>
                    {store.phase === 'stopping' ? '正在取消…' : '取消登录'}
                  </GlassButton>
                </SurfaceCard>
              </View>
            ) : null}

            {/* 环境部署 */}
            <View style={styles.section}>
              <SectionLabel title="运行环境" style={styles.sectionLabel} />
              <SurfaceCard style={styles.card}>
                <Pressable
                  style={styles.cardHead}
                  onPress={() => setEnvOpen(v => !v)}>
                  <View style={styles.headLeft}>
                    <AppIcon
                      name="box"
                      size={16}
                      color={theme.colors.onSurfaceVariant}
                    />
                    <Text style={styles.cardTitle}>
                      {allReady ? '环境包已就绪' : '安装环境（约 300MB）'}
                    </Text>
                  </View>
                  <ExpandPill expanded={envOpen} />
                </Pressable>

                {envOpen ? (
                  <View style={styles.envBox}>
                    {store.resources.length === 0 ? (
                      <Text style={styles.fieldHint}>正在检查资源…</Text>
                    ) : (
                      store.resources.map(r => {
                        const isDownloading = store.downloadingKey === r.key;
                        const disabled = store.isBusy && !isDownloading;
                        return (
                          <View key={r.key} style={styles.resourceRow}>
                            <AppIcon
                              name={
                                r.ready
                                  ? 'check'
                                  : isDownloading
                                    ? 'loading'
                                    : 'download'
                              }
                              size={16}
                              color={
                                r.ready
                                  ? theme.colors.primary
                                  : theme.colors.onSurfaceVariant
                              }
                            />
                            <View style={styles.resourceInfo}>
                              <Text style={styles.resourceName}>
                                {r.label}
                                {r.ready
                                  ? ' · 已下载'
                                  : isDownloading
                                    ? ` · 下载中 ${store.deployPercent}%`
                                    : ''}
                              </Text>
                              <Text style={styles.resourceNote}>{r.note}</Text>
                            </View>
                            {!r.ready && r.canAutoDownload ? (
                              <Pressable
                                style={[
                                  styles.resourceBtn,
                                  (disabled || isDownloading) &&
                                    styles.resourceBtnDisabled,
                                ]}
                                disabled={disabled || isDownloading}
                                onPress={() =>
                                  store.downloadOne(r.key as ResourceKey)
                                }>
                                <Text style={styles.resourceBtnText}>
                                  {isDownloading ? '下载中' : '下载'}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        );
                      })
                    )}
                    {/* 资源齐 + 环境非出错：不再显示部署按钮，避免被误认为重复下载。
                      点上方「启动机器人」会自动补齐部署（startBot 内自愈）。
                      只有资源没下齐、或部署出错时才给下载 / 重试入口。 */}
                    {busy ? (
                      <GlassButton mode="contained" disabled>
                        {store.phase === 'deploying' ? '安装中…' : '请稍候…'}
                      </GlassButton>
                    ) : store.phase === 'running' ? (
                      // 运行中不给重装入口：apt 换掉 QQ 二进制会让正在登录的会话
                      // 当场崩，store.deploy() 也会直接拒绝。这里先说清怎么做。
                      <Text style={styles.fieldHint}>
                        机器人在跑，环境不用动。要重装就先停掉机器人。
                      </Text>
                    ) : !allReady ? (
                      <GlassButton
                        mode="contained"
                        onPress={() => store.deploy()}>
                        一键下载并安装
                      </GlassButton>
                    ) : store.phase === 'error' ? (
                      <GlassButton
                        mode="contained"
                        onPress={() => store.deploy()}>
                        重试安装环境
                      </GlassButton>
                    ) : (
                      <Text style={styles.fieldHint}>
                        环境已装好，点上方「启动机器人」就能登录。
                      </Text>
                    )}
                    <Text style={styles.fieldHint}>
                      资源下到 App 私有目录，不占安装包大小。NapCat
                      下载比较慢，也可以在电脑下好放进手机「下载」目录，安装时会自己导入。
                    </Text>
                  </View>
                ) : null}
              </SurfaceCard>
            </View>

            {/* 连接设置 */}
            <View style={styles.section}>
              <SectionLabel title="连接设置" style={styles.sectionLabel} />
              <SurfaceCard style={styles.card}>
                <Text style={styles.fieldLabel}>NapCat WebSocket 地址</Text>
                <TextInput
                  style={styles.input}
                  value={wsDraft}
                  onChangeText={setWsDraft}
                  onBlur={() => store.setWsUrl(wsDraft)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={DEFAULT_QQBOT_WS}
                  placeholderTextColor={theme.colors.onSurfaceVariant}
                />
                <Text style={styles.fieldHint}>
                  手机上部署的话保持默认就行，NapCat 会自己监听 3001。只有把 NapCat
                  装在电脑上时，才改成那台电脑的局域网地址。
                </Text>
                {isOpen ? (
                  <>
                    <Text style={styles.fieldHint}>已连上，可随时断开。</Text>
                    <GlassButton
                      mode="outlined"
                      onPress={() => store.disconnect()}>
                      断开连接
                    </GlassButton>
                  </>
                ) : isRunning ? (
                  // 底座还在跑，只是 WS 断了（手动断开/掉线）：给就地重连入口，
                  // 否则用户只能"停止机器人"再整个重启一遍。
                  <>
                    <Text style={styles.fieldHint}>
                      底座还在跑，只是断了连接，点下面重连就行。
                    </Text>
                    <GlassButton
                      mode="outlined"
                      onPress={() => {
                        flushDrafts();
                        store.connect();
                      }}>
                      重新连接
                    </GlassButton>
                  </>
                ) : null}
              </SurfaceCard>
            </View>

            {/* 大脑选择 + 模型切换 */}
            <View style={styles.section}>
              <SectionLabel title="回复模型" style={styles.sectionLabel} />
              <SurfaceCard style={styles.card}>
                <View style={styles.brainRow}>
                  <BrainButton
                    styles={styles}
                    active={store.brain === 'local'}
                    icon="models"
                    label="本机模型"
                    desc="离线运行，不花 API 钱"
                    onPress={() => store.setBrain('local')}
                  />
                  <BrainButton
                    styles={styles}
                    active={store.brain === 'api'}
                    icon="cloud"
                    label="自己的 API"
                    desc="用扩展坞里配好的 Key"
                    onPress={() => store.setBrain('api')}
                  />
                </View>
                <Text style={styles.brainHint}>
                  {store.brain === 'local'
                    ? '本机一次只能答一条，多条会排队。'
                    : 'Key 用扩展坞的，这里不用再填。'}
                </Text>
              </SurfaceCard>
              <ModelPickCard styles={styles} />
            </View>

            {/* 运行日志 */}
            <View style={styles.section}>
              <SectionLabel title="运行日志" style={styles.sectionLabel} />
              <SurfaceCard style={styles.card}>
                <View style={styles.cardHead}>
                  <View style={styles.headLeft}>
                    <AppIcon
                      name="box"
                      size={16}
                      color={theme.colors.onSurfaceVariant}
                    />
                    <Text style={styles.cardTitle}>
                      日志 · 共 {store.logs.length} 条
                    </Text>
                  </View>
                  <View style={styles.logActions}>
                    <Pressable
                      style={styles.clearBtn}
                      onPress={() => void onExportLog()}>
                      <Text style={styles.clearText}>导出</Text>
                    </Pressable>
                    <Pressable
                      style={styles.clearBtn}
                      onPress={() => store.clearLogs()}>
                      <Text style={styles.clearText}>清空</Text>
                    </Pressable>
                  </View>
                </View>
                <Pressable
                  style={styles.logPreview}
                  onPress={() => setLogViewerOpen(true)}>
                  {store.logs.length === 0 ? (
                    <>
                      <Text style={styles.logEmpty}>暂无日志</Text>
                      <Text style={styles.logHint}>
                        安装、启动、收发消息都会记在这里
                      </Text>
                    </>
                  ) : (
                    <>
                      {store.logs.slice(-3).map((log, i) => (
                        <Text
                          key={`${log.at}-${i}`}
                          numberOfLines={1}
                          style={[
                            styles.logLine,
                            log.level === 'error' && styles.logError,
                          ]}>
                          {new Date(log.at).toLocaleTimeString('zh-CN', {
                            hour12: false,
                          })}{' '}
                          {log.text}
                        </Text>
                      ))}
                      <Text style={styles.logMore}>
                        查看全部 {store.logs.length} 条 ›
                      </Text>
                    </>
                  )}
                </Pressable>
              </SurfaceCard>
            </View>

            {/* 高级 */}
            <View style={styles.section}>
              <SectionLabel title="高级" style={styles.sectionLabel} />
              <SurfaceCard style={styles.card}>
                <Pressable
                  style={styles.advancedToggle}
                  onPress={() => setAdvOpen(v => !v)}>
                  <View style={styles.headLeft}>
                    <AppIcon
                      name="settings"
                      size={16}
                      color={theme.colors.onSurfaceVariant}
                    />
                    <Text style={styles.logToggleText}>回复规则与提示词</Text>
                  </View>
                  <ExpandPill expanded={advOpen} />
                </Pressable>
                {advOpen ? (
                  <View style={styles.advancedBox}>
                    <Text style={styles.fieldLabel}>群聊回复策略</Text>
                    <View style={styles.brainRow}>
                      <PolicyButton
                        styles={styles}
                        active={store.groupPolicy === 'at-only'}
                        label="仅 @ 时回复"
                        onPress={() => store.setGroupPolicy('at-only')}
                      />
                      <PolicyButton
                        styles={styles}
                        active={store.groupPolicy === 'all'}
                        label="每条都回复"
                        onPress={() => store.setGroupPolicy('all')}
                      />
                    </View>
                    <Text style={styles.fieldLabel}>拟人回复节奏</Text>
                    <View style={styles.brainRow}>
                      <PolicyButton
                        styles={styles}
                        active={store.humanizeEnabled}
                        label="开启（随机延迟）"
                        onPress={() => store.setHumanizeEnabled(true)}
                      />
                      <PolicyButton
                        styles={styles}
                        active={!store.humanizeEnabled}
                        label="关闭（立即回复）"
                        onPress={() => store.setHumanizeEnabled(false)}
                      />
                    </View>
                    <Text style={styles.pickEmpty}>
                      开启后回复会等个一两秒，不像机器人秒回。
                    </Text>
                    <Text style={styles.fieldLabel}>角色设定</Text>
                    <TextInput
                      style={[styles.input, styles.promptInput]}
                      value={promptDraft}
                      onChangeText={setPromptDraft}
                      onBlur={() => store.setSystemPrompt(promptDraft)}
                      multiline
                      placeholder="你是一个 QQ 群里的智能助手…"
                      placeholderTextColor={theme.colors.onSurfaceVariant}
                    />
                  </View>
                ) : null}
              </SurfaceCard>
            </View>
          </View>
        </ScrollView>
        <QqLogViewer
          visible={logViewerOpen}
          onClose={() => setLogViewerOpen(false)}
          logs={store.logs}
          title="运行日志 · 一体机"
          onExport={() => void onExportLog()}
          onClear={() => store.clearLogs()}
        />
        <QqDiagViewer
          visible={diagOpen}
          onClose={() => setDiagOpen(false)}
          steps={store.diagSteps}
          running={store.diagRunning}
        />
      </>
    );
  },
);

interface brainBtnProps {
  styles: ReturnType<typeof createStyles>;
  active: boolean;
  icon: React.ComponentProps<typeof AppIcon>['name'];
  label: string;
  desc: string;
  onPress: () => void;
}

const BrainButton: React.FC<brainBtnProps> = ({
  styles,
  active,
  icon,
  label,
  desc,
  onPress,
}) => (
  <Pressable
    style={[styles.brainItem, active && styles.brainOn]}
    onPress={onPress}>
    {active ? <Text style={styles.brainSelected}>已选中</Text> : null}
    <AppIcon
      name={icon}
      size={16}
      color={active ? '#FFFFFF' : styles.brainText.color}
    />
    <Text style={[styles.brainLabel, active && styles.brainTextOn]}>
      {label}
    </Text>
    <Text style={[styles.brainDesc, active && styles.brainDescOn]}>{desc}</Text>
  </Pressable>
);

/** 模型选择卡：API 模式切已配置引擎/模型，本机模式加载已下载模型。 */
const ModelPickCard: React.FC<{styles: ReturnType<typeof createStyles>}> =
  observer(({styles}) => {
    const theme = useTheme();
    const isApi = qqBotStore.brain === 'api';

    // API：只列已配 Key 的引擎，点引擎=切换厂家，点模型=切换该厂家下的具体模型。
    const engines = modelDockStore.engines.filter(e =>
      modelDockStore.hasKey(e.id),
    );
    const engine = modelDockStore.currentModel;
    const engineModels = engine?.models ?? [];
    const selectedModelName = engine
      ? modelDockStore.getSelectedModel(engine.id)?.modelName
      : undefined;

    // 本机：已下载的非远程模型，点选即加载（和主聊天共用引擎）。
    const localModels = modelStore.models.filter(
      m => m.isDownloaded && m.origin !== ModelOrigin.REMOTE,
    );
    const activeId = modelStore.activeModelId;

    const current = isApi
      ? engine
        ? `${engine.vendor} · ${modelDockStore.getSelectedModel(engine.id)?.label ?? engine.label}`
        : '未配置 API'
      : (modelStore.activeModel?.name ?? '未加载模型');

    return (
      <SurfaceCard style={styles.card}>
        <View style={styles.pickHead}>
          <AppIcon
            name={isApi ? 'key' : 'models'}
            size={15}
            color={theme.colors.onSurfaceVariant}
          />
          <Text style={styles.pickTitle}>当前模型</Text>
          <Text style={styles.pickCurrent} numberOfLines={1}>
            {current}
          </Text>
        </View>

        {isApi ? (
          engines.length === 0 ? (
            <Text style={styles.pickEmpty}>
              还没有配置 API 密钥，去「多引擎路由」添加后再来切换。
            </Text>
          ) : (
            <>
              <Text style={styles.pickLabel}>已配置的 API · 点选切换</Text>
              <View style={styles.pickRow}>
                {engines.map(e => {
                  const on = e.id === modelDockStore.currentModelId;
                  return (
                    <Pressable
                      key={e.id}
                      style={[styles.pickChip, on && styles.pickChipOn]}
                      onPress={() => modelDockStore.setCurrentModel(e.id)}>
                      <Text
                        style={[
                          styles.pickChipText,
                          on && styles.pickChipTextOn,
                        ]}>
                        {e.vendor}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {engineModels.length > 1 ? (
                <>
                  <Text style={styles.pickLabel}>模型</Text>
                  <View style={styles.pickRow}>
                    {engineModels.map(m => {
                      const on = m.modelName === selectedModelName;
                      return (
                        <Pressable
                          key={m.modelName}
                          style={[styles.pickChip, on && styles.pickChipOn]}
                          onPress={() =>
                            modelDockStore.selectModel(engine!.id, m.modelName)
                          }>
                          <Text
                            style={[
                              styles.pickChipText,
                              on && styles.pickChipTextOn,
                            ]}>
                            {m.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}
            </>
          )
        ) : localModels.length === 0 ? (
          <Text style={styles.pickEmpty}>
            还没有下载本机模型，去「模型」页下载后再来加载。
          </Text>
        ) : (
          <>
            <Text style={styles.pickLabel}>
              {modelStore.loadingModel
                ? `正在加载 ${modelStore.loadingModel.name}…`
                : '已下载 · 点选加载'}
            </Text>
            <View style={styles.pickRow}>
              {localModels.map(m => {
                const on = m.id === activeId;
                const loading = modelStore.loadingModel?.id === m.id;
                return (
                  <Pressable
                    key={m.id}
                    disabled={!!modelStore.loadingModel}
                    style={[
                      styles.pickChip,
                      on && styles.pickChipOn,
                      loading && styles.pickChipLoading,
                    ]}
                    onPress={() => {
                      modelStore
                        .selectModel(m)
                        .catch(e => Alert.alert('模型加载失败', String(e)));
                    }}>
                    <Text
                      style={[
                        styles.pickChipText,
                        on && styles.pickChipTextOn,
                      ]}>
                      {loading ? '加载中…' : m.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}
      </SurfaceCard>
    );
  });

const PolicyButton: React.FC<{
  styles: ReturnType<typeof createStyles>;
  active: boolean;
  label: string;
  onPress: () => void;
}> = ({styles, active, label, onPress}) => (
  <Pressable
    style={[styles.policyItem, active && styles.policyOn]}
    onPress={onPress}>
    <Text style={[styles.policyText, active && styles.policyTextOn]}>
      {label}
    </Text>
  </Pressable>
);

const createStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    container: {flex: 1, backgroundColor: 'transparent'},
    scrollContent: {paddingBottom: 0},
    content: {padding: 16, paddingTop: 8, paddingBottom: 130},

    introCard: {
      borderRadius: cardRadius(),
      padding: 14,
      marginBottom: 14,
    },
    introRow: {flexDirection: 'row', alignItems: 'flex-start', gap: 9},
    introTitle: {
      flex: 1,
      fontSize: 13.5,
      fontWeight: '600',
      color: theme.colors.onSurface,
      lineHeight: 19,
    },
    riskWrap: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      marginTop: 10,
      padding: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: '#FF8A73',
      backgroundColor: '#E53212',
    },
    riskText: {
      flex: 1,
      fontSize: 12.5,
      fontWeight: '700',
      color: '#FFFFFF',
      lineHeight: 19,
    },

    nativeWarnCard: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      borderRadius: cardRadius(),
      padding: 14,
      marginBottom: 14,
      borderWidth: 1,
      borderColor: theme.colors.error,
    },
    nativeWarnText: {
      flex: 1,
      fontSize: 12.5,
      color: theme.colors.error,
      lineHeight: 18,
    },

    overview: {
      borderRadius: cardRadius(),
      padding: 14,
      marginBottom: 14,
    },
    overviewHead: {flexDirection: 'row', alignItems: 'center', gap: 10},
    overviewIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.surfaceVariant,
    },
    overviewIconText: {color: theme.colors.onSurfaceVariant},
    overviewText: {flex: 1},
    overviewTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    overviewDesc: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },
    statusPill: {paddingHorizontal: 8, paddingVertical: 5},
    statusText: {fontSize: 11, fontWeight: '700'},
    actionRow: {marginTop: 12, alignItems: 'flex-start'},
    progressText: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      marginTop: 8,
    },
    diagBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      marginTop: 12,
      paddingVertical: 9,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    diagBtnText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: theme.colors.onSurfaceVariant,
    },

    section: {marginTop: 8},
    sectionLabel: {alignSelf: 'flex-start', marginBottom: 14},

    card: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginBottom: 10,
    },
    cardHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    headLeft: {flexDirection: 'row', alignItems: 'center', gap: 8},
    cardTitle: {
      fontSize: 14.5,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },

    fieldLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: theme.colors.onSurfaceVariant,
      marginBottom: 6,
    },
    input: {
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.outlineVariant,
      backgroundColor: theme.colors.surfaceVariant,
      color: theme.colors.onSurface,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
    },
    fieldHint: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 17,
      marginTop: 8,
    },

    envBox: {marginTop: 12, gap: 10},
    resourceRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
    resourceInfo: {flex: 1},
    resourceName: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    resourceNote: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },
    resourceBtn: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    resourceBtnText: {fontSize: 12, color: theme.colors.onSurface},
    resourceBtnDisabled: {opacity: 0.45},

    qrBox: {alignItems: 'center', gap: 10, marginBottom: 12},
    qrFrame: {
      padding: 12,
      borderRadius: 14,
      backgroundColor: '#FFFFFF',
      // 二维码四周必须留白（quiet zone），否则 QQ 扫不出来
    },
    qrImage: {
      width: 200,
      height: 200,
      backgroundColor: '#FFFFFF',
    },
    qrMeta: {
      fontSize: 11,
      color: theme.colors.primary,
      textAlign: 'center',
    },
    qrHint: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
      lineHeight: 17,
    },
    qrLoading: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      marginBottom: 12,
      textAlign: 'center',
    },

    brainRow: {flexDirection: 'row', gap: 8},
    brainItem: {
      flex: 1,
      position: 'relative',
      alignItems: 'flex-start',
      gap: 3,
      paddingVertical: 10,
      paddingHorizontal: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
      backgroundColor: cardBg(theme),
    },
    brainSelected: {
      position: 'absolute',
      top: 8,
      right: 9,
      fontSize: 10,
      fontWeight: '600',
      color: 'rgba(255,255,255,0.75)',
    },
    brainOn: {backgroundColor: '#000000', borderColor: '#000000'},
    brainLabel: {
      fontSize: 13,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    brainText: {color: theme.colors.onSurfaceVariant},
    brainTextOn: {color: '#FFFFFF'},
    brainDesc: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 15,
    },
    brainDescOn: {color: 'rgba(255,255,255,0.8)'},
    brainHint: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 17,
      marginTop: 10,
    },

    pickHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 10,
    },
    pickTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    pickCurrent: {
      flex: 1,
      fontSize: 11.5,
      color: theme.colors.primary,
      textAlign: 'right',
    },
    pickLabel: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 8,
      marginBottom: 6,
    },
    pickRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 7},
    pickChip: {
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
      backgroundColor: cardBg(theme),
    },
    pickChipOn: {backgroundColor: '#000000', borderColor: '#000000'},
    pickChipLoading: {opacity: 0.6},
    pickChipText: {fontSize: 11.5, color: theme.colors.onSurface},
    pickChipTextOn: {color: '#FFFFFF'},
    pickEmpty: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 17,
    },

    clearBtn: {paddingHorizontal: 4, paddingVertical: 2},
    clearText: {fontSize: 12, color: theme.colors.onSurfaceVariant},
    logActions: {flexDirection: 'row', alignItems: 'center', gap: 6},
    foldBtn: {paddingVertical: 2},
    advancedToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    logToggleText: {fontSize: 13, color: theme.colors.onSurface},
    logPreview: {
      marginTop: 10,
      borderRadius: 10,
      padding: 12,
      backgroundColor: theme.colors.surfaceVariant,
    },
    logMore: {
      fontSize: 11.5,
      color: theme.colors.primary,
      marginTop: 6,
    },
    logEmpty: {fontSize: 12, color: theme.colors.onSurfaceVariant},
    logHint: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 5,
      opacity: 0.7,
    },
    logLine: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 18,
    },
    logError: {color: theme.colors.error},
    advancedBox: {marginTop: 10, paddingTop: 4, gap: 8},
    promptInput: {minHeight: 70, textAlignVertical: 'top'},

    policyItem: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    policyOn: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    policyText: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.colors.onSurfaceVariant,
    },
    policyTextOn: {color: theme.colors.onPrimary},
  });

export default QqBotLiteScreen;
