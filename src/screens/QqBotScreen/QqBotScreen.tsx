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
import {qqBotStore} from '../../store/QqBotStore';
import type {BridgeLog} from '../../services/qqbot/bridge';
import {exportQqBotLog} from '../../services/qqbot/logExport';
import {renderDockKpiReport} from '../../services/modelDock/kpi';

/**
 * QQ 机器人（完整版）—— NapCat 环境 / 麦麦 MaiBot。
 *
 * 与「QQ 机器人」一体机页共用 Ubuntu + QQ + NapCat 底座，区别只在上层大脑：
 *  - NapCat 环境：部署底座 + 扫码登录，WS:3001 就绪
 *  - 麦麦 MaiBot：在容器里装 MaiBot + 官方适配器，接管 WS:3001
 * 两个大脑互斥，同一时刻只有一个消费消息（见 QqBotStore.activeBrain）。
 */

type Segment = 'napcat' | 'maibot';
type Styles = ReturnType<typeof createStyles>;

const QqBotScreen: React.FC<{header?: React.ReactNode}> = observer(
  ({header}) => {
    const theme = useTheme();
    const styles = React.useMemo(() => createStyles(theme), [theme]);
    const store = qqBotStore;
    const [segment, setSegment] = React.useState<Segment>('napcat');
    const [advancedOpen, setAdvancedOpen] = React.useState(false);
    const [logViewerOpen, setLogViewerOpen] = React.useState(false);
    const [diagOpen, setDiagOpen] = React.useState(false);
    // 安装步骤默认折叠；只有出错/下载失败才自动展开，让用户看到是哪一步。
    const [stepOpen, setStepOpen] = React.useState(false);

    // 配置草稿：失焦时写回 store，避免每敲一个字符都触发持久化
    const [qqDraft, setQqDraft] = React.useState(store.maiQqAccount);
    const [baseDraft, setBaseDraft] = React.useState(store.maiBaseUrl);
    const [modelDraft, setModelDraft] = React.useState(store.maiModelId);
    const [keyDraft, setKeyDraft] = React.useState(store.maiApiKey);

    // store 的配置是异步恢复的（Keychain / AsyncStorage）。若不同步草稿，
    // 用户一进来就点安装会把异步加载出来的 Key 用空草稿覆盖掉。
    React.useEffect(() => setQqDraft(store.maiQqAccount), [store.maiQqAccount]);
    React.useEffect(() => setBaseDraft(store.maiBaseUrl), [store.maiBaseUrl]);
    React.useEffect(() => setModelDraft(store.maiModelId), [store.maiModelId]);
    React.useEffect(() => setKeyDraft(store.maiApiKey), [store.maiApiKey]);

    React.useEffect(() => {
      void store.refreshResources();
      void store.refreshSession();
      void store.refreshMaiSession();
      // 只在进页面时校准一次；store 是模块单例，不会变。
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 下载/安装进行中自动展开看进度；失败时自动展开看是哪一步、并重下。
    const stepFailed =
      store.phase === 'error' ||
      store.resources.some(r => !r.ready && r.verdict === 'mismatch');
    const stepInProgress =
      store.downloadingKey !== null || store.phase === 'deploying';
    React.useEffect(() => {
      if (stepFailed || stepInProgress) {
        setStepOpen(true);
      }
    }, [stepFailed, stepInProgress]);

    const isNapcat = segment === 'napcat';

    const onExportLog = async () => {
      try {
        await exportQqBotLog(
          store.logsAsText(isNapcat ? 'lite' : 'mai'),
          isNapcat ? 'qqbot-napcat' : 'qqbot-maibot',
        );
      } catch (e) {
        Alert.alert('导出失败', String(e));
      }
    };

    // 2026-11-28 与扩展坞连通：机器人页可直接导出扩展坞 KPI 报告
    // （QQ 机器人自己的 API 大脑调用也被计入 KPI 的 qqbot 来源）
    const onExportDockKpi = async () => {
      try {
        await exportQqBotLog(renderDockKpiReport(), 'OnDeviceKit-扩展坞KPI');
      } catch (e) {
        Alert.alert('导出失败', String(e));
      }
    };

    // ── NapCat 环境状态 ──
    // starting / waiting-qr / logging-in 都是"底座已在跑"，不能再显示"未安装"
    // 或给出「一键安装」按钮，否则用户扫码时误点会重装修复好的环境。
    const envInProgress =
      store.phase === 'starting' ||
      store.phase === 'waiting-qr' ||
      store.phase === 'logging-in';
    const envReady =
      store.phase === 'deployed' || store.phase === 'running' || envInProgress;
    const envStatus =
      store.phase === 'error'
        ? '出错'
        : store.phase === 'running'
          ? '已登录'
          : store.phase === 'waiting-qr'
            ? '等待扫码'
            : store.phase === 'starting' || store.phase === 'logging-in'
              ? '启动中'
              : envReady
                ? '环境就绪'
                : store.deployPercent > 0
                  ? `安装中 ${store.deployPercent}%`
                  : '未安装';
    const envDesc = store.qrPath
      ? '拿另一台设备的 QQ 扫下面的码登录。'
      : store.phase === 'waiting-qr'
        ? '等扫码登录，扫完点「我已扫码」。'
        : envInProgress
          ? '底座启动中，稍后会进入扫码。'
          : envReady
            ? '底座就绪。可以启动机器人，或切到「麦麦 MaiBot」接管。'
            : '装好环境后就能登录 QQ 上线。';

    // ── MaiBot 状态 ──
    const maiRunning = store.maiPhase === 'running';
    const maiStatus =
      store.maiPhase === 'error'
        ? '出错'
        : store.maiPhase === 'deploying'
          ? `安装中 ${store.maiDeployPercent}%`
          : maiRunning
            ? '运行中'
            : store.maiPhase === 'ready'
              ? '已就绪'
              : '未安装';
    const maiOwns = store.activeBrain === 'maibot';

    const logs = isNapcat ? store.logs : store.maiLogs;

    const envAction =
      store.phase === 'running'
        ? '停止 NapCat'
        : envInProgress
          ? '扫码登录中…'
          : envReady
            ? '启动 NapCat'
            : '一键安装环境';

    const onEnvAction = () => {
      if (store.isBusy) {
        return;
      }
      if (store.phase === 'running') {
        void store.stopBot();
      } else if (envInProgress) {
        // 等待扫码期间主按钮只是状态展示，真正动作在下方扫码卡里。
        return;
      } else if (envReady) {
        void store.startBot();
      } else {
        void store.deploy();
      }
    };

    const maiAction = maiRunning
      ? '停止麦麦'
      : store.maiPhase === 'starting'
        ? '启动中…'
        : store.maiPhase === 'stopping'
          ? '停止中…'
          : store.maiPhase === 'ready'
            ? '启动麦麦（接管 WS:3001）'
            : '一键安装 MaiBot';

    const onMaiAction = () => {
      // 点按钮时 TextInput 的 onBlur 未必先触发（尤其键盘/无障碍操作），
      // 先把四个草稿显式落盘，否则 deployMai 读到的是上一次的空值。
      store.setMaiConfig({
        qqAccount: qqDraft,
        baseUrl: baseDraft,
        modelId: modelDraft,
        apiKey: keyDraft,
      });
      if (store.isMaiBusy || store.isBusy) {
        return;
      }
      if (maiRunning) {
        void store.stopMai();
      } else if (store.maiPhase === 'ready') {
        void store.startMai();
      } else {
        void store.deployMai();
      }
    };

    // 一键安装 MaiBot 前必须有可用底座，否则装完也连不上 3001。
    const maiBaseReady =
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
                <AppIcon name="spark" size={18} color={theme.colors.primary} />
                <Text style={styles.introTitle}>
                  跑 NapCat 底座，再让麦麦 MaiBot 接管 QQ 群
                </Text>
              </View>
              <View style={styles.riskWrap}>
                <AppIcon name="warning" size={16} color="#FFFFFF" />
                <Text style={styles.riskText}>
                  本项目基于非官方 QQ 协议开发，您的账号存在被官方风控限制或封禁的风险。强烈建议仅使用测试小号进行体验，由此产生的一切后果需由您自行承担。
                </Text>
              </View>
            </SurfaceCard>

            {/* 一键自检：哪一步卡住直接报出来，不用对着状态猜 */}
            <Pressable
              style={styles.diagBtn}
              disabled={store.diagRunning}
              onPress={() => {
                setDiagOpen(true);
                void store.runDiagnostics();
              }}>
              <AppIcon name="check" size={15} color={theme.colors.primary} />
              <Text style={styles.diagBtnText}>
                {store.diagRunning ? '自检中…' : '一键自检（查是哪步卡住）'}
              </Text>
            </Pressable>

            {!store.nativeReady ? (
              <SurfaceCard style={styles.nativeWarnCard}>
                <AppIcon name="warning" size={18} color={theme.colors.error} />
                <Text style={styles.nativeWarnText}>
                  当前安装包版本过旧，不含 QQ
                  机器人原生模块。热重载只更新界面，不会更新原生代码。
                  请重新安装最新版 APK 后再使用本功能。
                </Text>
              </SurfaceCard>
            ) : null}

            <View style={styles.seg}>
              <SegButton
                styles={styles}
                active={isNapcat}
                icon="settings"
                label="NapCat 环境"
                onPress={() => setSegment('napcat')}
              />
              <SegButton
                styles={styles}
                active={!isNapcat}
                icon="spark"
                label="麦麦 MaiBot"
                onPress={() => setSegment('maibot')}
              />
            </View>

            {isNapcat ? (
              <>
                <View style={styles.section}>
                  <SectionLabel title="安装步骤" style={styles.sectionLabel} />
                  <SurfaceCard style={[styles.card, styles.stepListCard]}>
                    <Pressable
                      style={styles.stepHead}
                      onPress={() => setStepOpen(v => !v)}>
                      <View style={styles.headLeft}>
                        <AppIcon
                          name="box"
                          size={18}
                          color={theme.colors.onSurfaceVariant}
                        />
                        <Text style={styles.stepHeadTitle}>
                          {stepFailed
                            ? '安装出错，点开查看'
                            : stepInProgress
                              ? `正在安装 ${store.deployPercent}%`
                              : '展开查看各步骤'}
                        </Text>
                      </View>
                      <ExpandPill expanded={stepOpen} />
                    </Pressable>
                    {stepOpen ? (
                      <View style={styles.stepBox}>
                        {store.resources.map((r, i) => {
                          const isDownloadingThis =
                            store.downloadingKey === r.key;
                          const isBad = !r.ready && r.verdict === 'mismatch';
                          const status = r.ready
                            ? '已就绪'
                            : isDownloadingThis
                              ? `下载中 ${store.deployPercent}%`
                              : isBad
                                ? '下载不完整 · 需重新下载'
                                : '待下载';
                          const action = r.ready
                            ? undefined
                            : isDownloadingThis
                              ? '下载中…'
                              : isBad
                                ? '重新下载'
                                : '下载';
                          // 下载中这行独占按钮：其他行在忙碌时禁用，避免多入口重复下载。
                          const disabled = isDownloadingThis || store.isBusy;
                          return (
                            <StepRow
                              key={r.key}
                              styles={styles}
                              num={String(i + 1)}
                              title={r.label}
                              status={status}
                              statusTone={
                                r.ready
                                  ? 'ok'
                                  : isBad
                                    ? 'error'
                                    : isDownloadingThis
                                      ? 'warn'
                                      : undefined
                              }
                              desc={r.note}
                              action={action}
                              divider={i > 0}
                              disabled={disabled}
                              onAction={() => void store.downloadOne(r.key)}
                            />
                          );
                        })}
                        <StepRow
                          styles={styles}
                          num={String(store.resources.length + 1)}
                          title="写入运行配置"
                          divider
                          status={envReady ? '已完成' : '待开始'}
                          desc="写好启动器和配置，之后就能扫码登录。"
                        />
                      </View>
                    ) : null}
                  </SurfaceCard>
                </View>

                <OverviewCard
                  styles={styles}
                  icon="settings"
                  title="运行环境"
                  status={envStatus}
                  statusTone={envReady ? 'ok' : 'warn'}
                  desc={envDesc}
                  progress={store.deployPercent}
                  action={envAction}
                  disabled={store.isBusy}
                  onAction={onEnvAction}
                />

                {store.qrPath ? (
                  <View style={styles.section}>
                    <SectionLabel
                      title="扫码登录"
                      style={styles.sectionLabel}
                    />
                    <SurfaceCard style={styles.card}>
                      <View style={styles.qrBox}>
                        <View style={styles.qrFrame}>
                          <Image
                            // 和一体机页一致：裸路径必须加 file:// 前缀，
                            // 否则 RN Image 加载失败只剩白框。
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
                      </View>
                      <Text style={styles.qrHint}>
                        请拿另一台设备的 QQ 扫这个码。
                        {'\n'}本机 QQ 扫不了自己的屏幕，从相册选图也不行——
                        {'\n'}QQ 不认本地图片，只认另一台设备的摄像头实时扫码。
                      </Text>
                      <GlassButton
                        mode="contained"
                        onPress={() => void store.refreshLogin()}>
                        我已扫码
                      </GlassButton>
                      {/* 扫码阶段退出入口：二维码不出来或想换号时，别逼用户杀 App */}
                      <GlassButton
                        mode="outlined"
                        disabled={store.phase === 'stopping'}
                        onPress={() => void store.stopBot()}>
                        {store.phase === 'stopping' ? '正在取消…' : '取消登录'}
                      </GlassButton>
                    </SurfaceCard>
                  </View>
                ) : null}
              </>
            ) : (
              <>
                <OverviewCard
                  styles={styles}
                  icon="spark"
                  title="麦麦 MaiBot"
                  status={maiStatus}
                  statusTone={maiRunning ? 'ok' : 'warn'}
                  desc={
                    maiOwns
                      ? '麦麦正在接管 QQ 消息。启动一体机时它会自动让出 3001。'
                      : '先在 NapCat 环境登录，再装 MaiBot，用它自己的 API 回消息。'
                  }
                  progress={store.maiDeployPercent}
                  action={maiAction}
                  disabled={
                    store.isMaiBusy ||
                    store.isBusy ||
                    (!maiBaseReady && store.maiPhase !== 'ready' && !maiRunning)
                  }
                  onAction={onMaiAction}
                />

                <PillLabel style={styles.hint} opacity="strong">
                  <Text style={styles.hintText}>
                    {maiOwns
                      ? '当前大脑：麦麦 MaiBot · 独占 WS:3001'
                      : store.activeBrain === 'app'
                        ? '当前大脑：一体机 · 麦麦未接管'
                        : '尚未启动任何大脑'}
                  </Text>
                </PillLabel>

                <View style={styles.section}>
                  <SectionLabel title="模型接口" style={styles.sectionLabel} />
                  <SurfaceCard style={styles.card}>
                    <Field
                      styles={styles}
                      label="QQ 号"
                      hint="适配器连上后会自己上报，这里填了只是兜底">
                      <TextInput
                        style={styles.input}
                        value={qqDraft}
                        onChangeText={setQqDraft}
                        onBlur={() => store.setMaiConfig({qqAccount: qqDraft})}
                        keyboardType="numeric"
                        placeholder="你的机器人 QQ 号"
                        placeholderTextColor={theme.colors.onSurfaceVariant}
                      />
                    </Field>
                    <Field
                      styles={styles}
                      label="接口地址"
                      hint="OpenAI 兼容 BaseURL，例如 https://api.xxx.com/v1">
                      <TextInput
                        style={styles.input}
                        value={baseDraft}
                        onChangeText={setBaseDraft}
                        onBlur={() => store.setMaiConfig({baseUrl: baseDraft})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="https://api.example.com/v1"
                        placeholderTextColor={theme.colors.onSurfaceVariant}
                      />
                    </Field>
                    <Field
                      styles={styles}
                      label="模型 ID"
                      hint="接口实际接受的模型标识符">
                      <TextInput
                        style={styles.input}
                        value={modelDraft}
                        onChangeText={setModelDraft}
                        onBlur={() => store.setMaiConfig({modelId: modelDraft})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="gpt-4o-mini"
                        placeholderTextColor={theme.colors.onSurfaceVariant}
                      />
                    </Field>
                    <Field
                      styles={styles}
                      label="API 密钥"
                      hint="只存系统钥匙串，不写进聊天记录或安装包">
                      <TextInput
                        style={styles.input}
                        value={keyDraft}
                        onChangeText={setKeyDraft}
                        onBlur={() => store.setMaiConfig({apiKey: keyDraft})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        secureTextEntry
                        placeholder="sk-..."
                        placeholderTextColor={theme.colors.onSurfaceVariant}
                      />
                    </Field>
                  </SurfaceCard>
                </View>

                <View style={styles.section}>
                  <SectionLabel title="准备" style={styles.sectionLabel} />
                  <SurfaceCard style={[styles.card, styles.stepListCard]}>
                    <StepRow
                      styles={styles}
                      num="1"
                      title="先完成 NapCat 环境包"
                      status={envReady ? '已完成' : '待开始'}
                      desc="环境包含 QQ 与 NapCat；安装 MaiBot 前先完成底座与扫码登录。"
                      divider
                    />
                    <StepRow
                      styles={styles}
                      num="2"
                      title="安装 MaiBot 与适配器"
                      status={
                        store.maiPhase === 'ready' || maiRunning
                          ? '已完成'
                          : store.maiPhase === 'deploying'
                            ? '进行中'
                            : '待开始'
                      }
                      desc="Python 与依赖在手机上装；适配器从官方仓库下载 v1.3.3，匹配 MaiBot 1.4.8。"
                    />
                    <StepRow
                      styles={styles}
                      num="3"
                      title="启动并接管 QQ"
                      status={maiRunning ? '运行中' : '待开始'}
                      desc="启动后麦麦独占 NapCat 的 WS:3001，回答群聊与私聊消息。"
                      divider
                    />
                  </SurfaceCard>
                </View>
              </>
            )}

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
                      日志 · 共 {logs.length} 条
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
                      onPress={() => void onExportDockKpi()}>
                      <Text style={styles.clearText}>扩展坞KPI</Text>
                    </Pressable>
                    <Pressable
                      style={styles.clearBtn}
                      onPress={() =>
                        isNapcat ? store.clearLogs() : store.clearMaiLogs()
                      }>
                      <Text style={styles.clearText}>清空</Text>
                    </Pressable>
                  </View>
                </View>
                <Pressable
                  style={styles.logPreview}
                  onPress={() => setLogViewerOpen(true)}>
                  {logs.length === 0 ? (
                    <>
                      <Text style={styles.logEmpty}>暂无日志</Text>
                      <Text style={styles.logHint}>
                        启动后这里会显示登录、连接与回复记录
                      </Text>
                    </>
                  ) : (
                    <>
                      {logs.slice(-3).map((log, i) => (
                        <Text
                          key={`${log.at}-${i}`}
                          numberOfLines={1}
                          style={[styles.logLine, logTone(styles, log.level)]}>
                          {new Date(log.at).toLocaleTimeString('zh-CN', {
                            hour12: false,
                          })}{' '}
                          {log.text}
                        </Text>
                      ))}
                      <Text style={styles.logMore}>
                        查看全部 {logs.length} 条 ›
                      </Text>
                    </>
                  )}
                </Pressable>
              </SurfaceCard>
            </View>

            <View style={styles.section}>
              <SectionLabel title="高级 / 调试" style={styles.sectionLabel} />

              <SurfaceCard style={styles.card}>
                <Pressable
                  style={styles.advancedToggle}
                  onPress={() => setAdvancedOpen(v => !v)}>
                  <View style={styles.headLeft}>
                    <AppIcon
                      name="settings"
                      size={16}
                      color={theme.colors.onSurfaceVariant}
                    />
                    <Text style={styles.logToggleText}>运行参数</Text>
                  </View>
                  <ExpandPill expanded={advancedOpen} />
                </Pressable>
                {advancedOpen ? (
                  <View style={styles.advancedBox}>
                    <InfoRow
                      styles={styles}
                      label="容器"
                      value="Ubuntu 24.04 · arm64"
                    />
                    <InfoRow
                      styles={styles}
                      label="协议"
                      value="OneBot v11 · 正向 WS"
                    />
                    <InfoRow styles={styles} label="MaiBot" value="1.4.8" />
                    <InfoRow
                      styles={styles}
                      label="适配器"
                      value="官方 SnowLuma v1.3.3"
                    />
                    <InfoRow
                      styles={styles}
                      label="当前大脑"
                      value={brainLabel(store.activeBrain)}
                    />
                    <InfoRow
                      styles={styles}
                      label="端口"
                      value={
                        store.activeBrain === 'maibot'
                          ? '3001 已被麦麦占用'
                          : '3001 / 6099 / 8001'
                      }
                    />
                  </View>
                ) : null}
              </SurfaceCard>
            </View>

            <PillLabel style={styles.ports}>
              <Text style={styles.portsText}>
                MaiBot WebUI :8001 · NapCat 正向 WS :3001
              </Text>
            </PillLabel>
          </View>
        </ScrollView>
        <QqLogViewer
          visible={logViewerOpen}
          onClose={() => setLogViewerOpen(false)}
          logs={logs}
          title={isNapcat ? '运行日志 · NapCat 环境' : '运行日志 · 麦麦 MaiBot'}
          onExport={() => void onExportLog()}
          onClear={() => (isNapcat ? store.clearLogs() : store.clearMaiLogs())}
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

const brainLabel = (brain: 'none' | 'app' | 'maibot'): string =>
  brain === 'maibot' ? '麦麦 MaiBot' : brain === 'app' ? '一体机' : '无';

const logTone = (styles: Styles, level: BridgeLog['level']) =>
  level === 'error'
    ? styles.logError
    : level === 'warn'
      ? styles.logWarn
      : level === 'ok'
        ? styles.logOk
        : styles.logInfo;

interface FieldProps {
  styles: Styles;
  label: string;
  hint: string;
  children: React.ReactNode;
}

const Field: React.FC<FieldProps> = ({styles, label, hint, children}) => (
  <View style={styles.field}>
    <Text style={styles.fieldLabel}>{label}</Text>
    {children}
    <Text style={styles.fieldHint}>{hint}</Text>
  </View>
);

interface SegButtonProps {
  styles: Styles;
  active: boolean;
  icon: React.ComponentProps<typeof AppIcon>['name'];
  label: string;
  onPress: () => void;
}

const SegButton: React.FC<SegButtonProps> = ({
  styles,
  active,
  icon,
  label,
  onPress,
}) => (
  <Pressable style={[styles.segItem, active && styles.segOn]} onPress={onPress}>
    <AppIcon
      name={icon}
      size={16}
      color={active ? '#FFFFFF' : styles.segText.color}
    />
    <Text style={[styles.segText, active && styles.segTextOn]}>{label}</Text>
    {active ? <View style={styles.segDotOn} /> : null}
  </Pressable>
);

interface OverviewCardProps {
  styles: Styles;
  icon: React.ComponentProps<typeof AppIcon>['name'];
  title: string;
  status: string;
  statusTone: 'ok' | 'warn';
  desc: string;
  progress: number;
  action: string;
  disabled: boolean;
  onAction: () => void;
}

const OverviewCard: React.FC<OverviewCardProps> = ({
  styles,
  icon,
  title,
  status,
  statusTone,
  desc,
  progress,
  action,
  disabled,
  onAction,
}) => (
  <SurfaceCard style={styles.overview}>
    <View style={styles.overviewHead}>
      <View style={styles.overviewIcon}>
        <AppIcon name={icon} size={22} color={styles.overviewIconText.color} />
      </View>
      <View style={styles.overviewText}>
        <Text style={styles.overviewTitle}>{title}</Text>
        <Text style={styles.overviewDesc}>{desc}</Text>
      </View>
      <PillLabel style={styles.statusPill} opacity="strong" radius={10}>
        <Text
          style={[
            styles.statusText,
            statusTone === 'warn' && styles.statusWarn,
          ]}>
          {status}
        </Text>
      </PillLabel>
    </View>
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, {width: `${progress}%`}]} />
    </View>
    <Text style={styles.progressLabel}>安装进度 {progress}%</Text>
    <View style={styles.overviewAction}>
      <GlassButton mode="contained" disabled={disabled} onPress={onAction}>
        {action}
      </GlassButton>
    </View>
  </SurfaceCard>
);

interface StepRowProps {
  styles: Styles;
  num: string;
  title: string;
  status: string;
  statusTone?: 'ok' | 'warn' | 'error';
  desc: string;
  action?: string;
  divider?: boolean;
  disabled?: boolean;
  onAction?: () => void;
}

const StepRow: React.FC<StepRowProps> = ({
  styles,
  num,
  title,
  status,
  statusTone,
  desc,
  action,
  divider,
  disabled,
  onAction,
}) => (
  <View style={[styles.stepRow, divider && styles.stepRowDivider]}>
    <View style={styles.cardHead}>
      <View style={styles.headLeft}>
        <View style={styles.stepBadge}>
          <Text style={styles.stepBadgeText}>{num}</Text>
        </View>
        <Text style={styles.cardTitle}>{title}</Text>
      </View>
      <Text
        style={[
          styles.stepStatus,
          statusTone === 'ok' && styles.stepStatusOk,
          statusTone === 'warn' && styles.stepStatusWarn,
          statusTone === 'error' && styles.stepStatusError,
        ]}>
        {status}
      </Text>
    </View>
    <Text style={styles.cardDesc}>{desc}</Text>
    {action ? (
      <View style={styles.actionRow}>
        <GlassButton
          mode="contained"
          disabled={disabled}
          onPress={onAction ?? (() => {})}>
          {action}
        </GlassButton>
      </View>
    ) : null}
  </View>
);

const InfoRow: React.FC<{styles: Styles; label: string; value: string}> = ({
  styles,
  label,
  value,
}) => (
  <View style={styles.infoRow}>
    <Text style={styles.infoLabel}>{label}</Text>
    <Text style={styles.infoValue}>{value}</Text>
  </View>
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
    diagBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      marginBottom: 14,
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    diagBtnText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: theme.colors.onSurfaceVariant,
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

    seg: {flexDirection: 'row', gap: 8, marginBottom: 14},
    segItem: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 11,
      borderRadius: cardRadius(),
      backgroundColor: cardBg(theme),
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    segOn: {backgroundColor: '#000000', borderColor: '#000000'},
    segText: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.onSurfaceVariant,
    },
    segTextOn: {color: '#FFFFFF', fontWeight: '700'},
    segDotOn: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: '#FFFFFF',
      marginLeft: 2,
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
      lineHeight: 16,
      marginTop: 2,
    },
    statusPill: {paddingHorizontal: 8, paddingVertical: 5},
    statusText: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      fontWeight: '600',
    },
    statusWarn: {color: theme.colors.error},
    progressTrack: {
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.surfaceVariant,
      marginTop: 12,
      overflow: 'hidden',
    },
    progressFill: {
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.primary,
    },
    progressLabel: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 5,
      textAlign: 'right',
    },
    overviewAction: {marginTop: 12, alignItems: 'flex-start'},

    hint: {marginBottom: 14, paddingVertical: 9, paddingHorizontal: 12},
    hintText: {fontSize: 12.5, color: theme.colors.onSurfaceVariant},

    qrBox: {alignItems: 'center', gap: 10, marginTop: 6},
    qrFrame: {
      padding: 12,
      borderRadius: 14,
      backgroundColor: '#FFFFFF',
      // 二维码四周留白（quiet zone），否则 QQ 扫不出来
    },
    qrImage: {
      // 必须是正方形：原来 width:'100%' + height:220 会把二维码拉伸变形，
      // QR 码非等比例缩放后 QQ 识别不出来。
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
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      marginTop: 10,
      marginBottom: 12,
      lineHeight: 17,
      textAlign: 'center',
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
    stepListCard: {paddingVertical: 2},
    stepHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 2,
    },
    stepHeadTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    stepBox: {
      marginTop: 4,
      paddingTop: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.outlineVariant,
    },
    stepRow: {paddingVertical: 12},
    stepRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.outlineVariant,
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
    cardDesc: {
      fontSize: 12.5,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 18,
      marginTop: 7,
    },
    stepBadge: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.surfaceVariant,
    },
    stepBadgeText: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.colors.onSurfaceVariant,
    },
    stepStatus: {fontSize: 11.5, color: theme.colors.onSurfaceVariant},
    stepStatusOk: {color: theme.colors.primary},
    stepStatusWarn: {color: '#E2930B'},
    stepStatusError: {color: theme.colors.error, fontWeight: '700'},
    actionRow: {marginTop: 11, alignItems: 'flex-start'},

    field: {marginBottom: 12},
    fieldLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: theme.colors.onSurface,
      marginBottom: 6,
    },
    fieldHint: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      opacity: 0.7,
      marginTop: 5,
      lineHeight: 15,
    },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      color: theme.colors.onSurface,
      backgroundColor: theme.colors.surfaceVariant,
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
    logMore: {fontSize: 11.5, color: theme.colors.primary, marginTop: 6},
    logEmpty: {fontSize: 12, color: theme.colors.onSurfaceVariant},
    logHint: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 5,
      opacity: 0.7,
    },
    logLine: {
      fontSize: 11,
      lineHeight: 17,
      color: theme.colors.onSurfaceVariant,
      marginBottom: 2,
    },
    logInfo: {},
    logOk: {color: theme.colors.primary},
    logWarn: {color: theme.colors.error},
    logError: {color: theme.colors.error, fontWeight: '600'},
    advancedBox: {marginTop: 10, paddingTop: 4},
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 7,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.outlineVariant,
    },
    infoLabel: {fontSize: 12, color: theme.colors.onSurfaceVariant},
    infoValue: {fontSize: 12, color: theme.colors.onSurface, fontWeight: '600'},

    ports: {marginTop: 14, paddingVertical: 9, alignItems: 'center'},
    portsText: {fontSize: 11.5, color: theme.colors.onSurfaceVariant},
  });

export default QqBotScreen;
