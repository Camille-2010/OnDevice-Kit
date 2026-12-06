import React, {useCallback, useState} from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {Icon, Switch, Text} from 'react-native-paper';
import {ExpandPill} from '../../components/ExpandPill';
import {observer} from 'mobx-react';
import {useNavigation, useFocusEffect} from '@react-navigation/native';

import {useTheme} from '../../hooks';
import {Theme} from '../../utils/types';
import {Entrance} from '../../components/Entrance';
import {GlassSurface, SurfaceCard} from '../../components/GlassSurface';
import {EngineApiKeyField} from '../../components/EngineApiKeyField';
import {SectionLabel} from '../../components/SectionLabel';
import {PillLabel} from '../../components/PillLabel';
import {SubHeader} from '../../components/SubHeader';
import {cardBg, cardRadius} from '../../theme/cards';
import {modelDockStore, userStore} from '../../store';
import {EngineSpec, QuotaTone} from '../../services/modelDock';
import {
  DOCK_KPI_SOURCE_LABEL,
  getDockKpiSnapshot,
  renderDockKpiReport,
  resumeKpiLocalSave,
  syncDockKpiWithCloud,
  type DockKpiRow,
} from '../../services/modelDock/kpi';
import {exportQqBotLog} from '../../services/qqbot/logExport';

/**
 * 模型扩展坞 · 多引擎路由（独立页面）。
 *
 * 从扩展坞页面「一、多引擎动态路由」的入口进入，集中展示原先散落在
 * 首页的厂家卡片：厂家 / 模型 / 说明 / 费用门槛 / 免费额度备注 /
 * 模型 ID / 官网取 Key 入口，并可直接「设为当前模型」完成路由切换。
 *
 * 交互与「密钥管理」页一致：卡片默认折叠，折叠态露出核心信息
 * （厂家、模型名、费用标签、当前使用 / 密钥配对状态），点开才展开
 * 完整说明与操作区；折叠头为磨砂玻璃质感。
 */

const toneColors = (tone: QuotaTone, dark: boolean) => {
  switch (tone) {
    case 'free':
      return {
        bg: dark ? 'rgba(102,187,106,0.20)' : 'rgba(46,125,50,0.12)',
        fg: dark ? '#81C784' : '#2E7D32',
      };
    case 'trial':
      return {
        bg: dark ? 'rgba(255,167,38,0.20)' : 'rgba(230,81,0,0.12)',
        fg: dark ? '#FFB74D' : '#E65100',
      };
    case 'network':
      return {
        bg: dark ? 'rgba(239,83,80,0.20)' : 'rgba(198,40,40,0.12)',
        fg: dark ? '#E57373' : '#C62828',
      };
  }
};

/** 单个引擎（厂家）卡：默认折叠，可展开查看完整信息并设为当前模型。 */
const EngineRouteCard: React.FC<{
  engine: EngineSpec;
  styles: ReturnType<typeof createStyles>;
  theme: Theme;
}> = observer(({engine, styles, theme}) => {
  const [expanded, setExpanded] = useState(false);

  const selected = engine.id === modelDockStore.currentModelId;
  const hasKey = modelDockStore.hasKey(engine.id);
  const selectedName = modelDockStore.getSelectedModel(engine.id)?.modelName;
  const tone = toneColors(engine.quota.tone, theme.dark);

  const caps = [
    engine.models.some(m => m.vision) ? '支持看图' : null,
    engine.models.some(m => m.thinking) ? '支持深度思考' : null,
  ]
    .filter(Boolean)
    .join(' / ');

  const onSelect = () => modelDockStore.setCurrentModel(engine.id);

  return (
    <SurfaceCard noPressScale style={styles.card}>
      {/* 折叠/展开头：磨砂玻璃；折叠态露出厂家、模型名、当前使用与密钥状态 */}
      <Pressable
        onPress={() => setExpanded(e => !e)}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={expanded ? '折叠' : '展开'}
        accessibilityState={{expanded}}>
        {/* materialLevel：MIUIX 下让卡头走与卡片本体一致的材质路径。
          不传的话 MIUIX 会漏进原生 AGSL 分支 —— 每个卡头一个
          LiquidGlassView，各自驱动共享抓屏（滚动时整屏软件光栅化
          20fps），一页 11 个头就会把整页拖到异常卡（其余页面全是
          材质路径、零抓屏，所以只有这两页卡）。液态玻璃 / 标准
          模式下 materialLevel 不参与分发，观感零变化。 */}
        <GlassSurface style={styles.cardHead} rimWidth={1.6} materialLevel="thin">
          {/* 选中指示：当前路由的厂家 */}
          <View
            style={[
              styles.radio,
              selected && {borderColor: theme.colors.primary},
            ]}>
            {selected && <View style={styles.radioDot} />}
          </View>
          <View style={styles.headMain}>
            <View style={styles.titleRow}>
              <Text style={styles.vendor}>{engine.vendor}</Text>
              {selected ? (
                <PillLabel
                  style={styles.currentPill}
                  radius={10}
                  rimWidth={1.2}>
                  <Text style={styles.currentPillText}>当前使用</Text>
                </PillLabel>
              ) : null}
            </View>
            <Text style={styles.label} numberOfLines={1}>
              {engine.label}
            </Text>
          </View>
          {/* 密钥配对状态 */}
          <View style={styles.headStatus}>
            <View
              style={[
                styles.stateDot,
                {backgroundColor: hasKey ? theme.colors.primary : tone.bg},
              ]}>
              <Icon
                source={hasKey ? 'check' : 'key-outline'}
                size={13}
                color={hasKey ? '#fff' : tone.fg}
              />
            </View>
            <Text
              style={[
                styles.headStatusText,
                {
                  color: hasKey
                    ? theme.colors.primary
                    : theme.colors.onSurfaceVariant,
                },
              ]}>
              {hasKey ? '已配对' : '未配对'}
            </Text>
          </View>
          <ExpandPill expanded={expanded} />
        </GlassSurface>
      </Pressable>

      {/* 费用 / 门槛标签 + 一句话说明：折叠时也显示，便于快速识别 */}
      <View style={styles.badgeRow}>
        <View style={[styles.badge, {backgroundColor: tone.bg}]}>
          <Text style={[styles.badgeText, {color: tone.fg}]}>
            {engine.quota.badge}
          </Text>
        </View>
        <Text style={styles.desc} numberOfLines={1}>
          {engine.desc}
        </Text>
      </View>

      {/* 展开区：完整说明 / 模型 ID / 能力 / 就地绑定 Key / 设为当前 / 官网入口 */}
      {expanded ? (
        <>
          <Text style={[styles.quotaNote, {color: tone.fg}]}>
            {engine.quota.note}
          </Text>

          <View style={styles.metaRow}>
            <Text style={styles.metaKey}>模型 ID</Text>
            <Text style={styles.metaVal} numberOfLines={1}>
              {selectedName ?? engine.modelName}
            </Text>
          </View>
          <View style={styles.metaRow}>
            <Text style={styles.metaKey}>能力</Text>
            <Text style={styles.metaVal} numberOfLines={1}>
              {caps || '纯文本'}
            </Text>
          </View>
          <View style={styles.metaRow}>
            <Text style={styles.metaKey}>共</Text>
            <Text style={styles.metaVal} numberOfLines={1}>
              {engine.models.length} 个可用模型
            </Text>
          </View>

          {/* 就地绑定：展开即可填写并保存该厂家的 API Key，
              无需跳转密钥管理页；两处共用同一份本地存储，实时双向同步 */}
          <EngineApiKeyField engineId={engine.id} />

          <View style={styles.actions}>
            {selected ? (
              <Text style={styles.currentHint}>已作为当前路由模型</Text>
            ) : (
              <Pressable
                onPress={onSelect}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel="设为当前模型">
                {/* 朴素描边按钮：不单独画玻璃背景，坐外层大卡片背景上，
                    零模糊 / 零原生图片；与密钥管理页同款，观感随大卡片跟随 */}
                <View
                  style={[
                    styles.actionBtn,
                    {borderColor: theme.colors.primary},
                  ]}>
                  <Text
                    style={[
                      styles.actionBtnText,
                      {color: theme.colors.primary, fontWeight: '800'},
                    ]}>
                    设为当前模型
                  </Text>
                </View>
              </Pressable>
            )}
          </View>

          {/* 交互站入口：跳官网登录 → 创建并复制 API Key → 回来粘贴 */}
          <Pressable
            onPress={() => Linking.openURL(engine.consoleUrl).catch(() => undefined)}
            hitSlop={6}
            accessibilityRole="link"
            accessibilityLabel={`打开${engine.vendor}官网获取 API Key`}>
            <Text style={[styles.getKeyLink, {color: theme.colors.primary}]}>
              去官网获取 API Key ↗（登录 → 创建并复制 → 回来粘贴）
            </Text>
          </Pressable>
        </>
      ) : null}
    </SurfaceCard>
  );
});

// 图例小项：彩色小圆点 + 文字（帮小白一眼分辨三类标签）
const LegendDot: React.FC<{
  tone: QuotaTone;
  label: string;
  theme: Theme;
  styles: ReturnType<typeof createStyles>;
}> = ({tone, label, theme, styles}) => {
  const c = toneColors(tone, theme.dark);
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, {backgroundColor: c.fg}]} />
      <Text style={[styles.legendLabel, {color: c.fg}]}>{label}</Text>
    </View>
  );
};

/** KPI 单行：来源 · 模型 — 调用数/成功率/平均耗时/token。 */
const KpiRow: React.FC<{row: DockKpiRow; styles: any}> = ({row, styles}) => {
  const total = row.ok + row.fail;
  const rate = total > 0 ? Math.round((row.ok / total) * 100) : 0;
  const parts = [
    `${DOCK_KPI_SOURCE_LABEL[row.source] ?? row.source} · ${row.modelName}`,
    `${total} 次（成功 ${row.ok} / 失败 ${row.fail}，${rate}%）`,
  ];
  if (row.avgMs != null) {
    parts.push(`平均 ${(row.avgMs / 1000).toFixed(1)}s`);
  }
  if (row.tokens != null) {
    parts.push(`${row.tokens} tokens`);
  }
  return <Text style={styles.kpiRow}>{parts.join(' · ')}</Text>;
};

const ModelDockEnginesScreen: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const styles = createStyles(theme);
  const engines = modelDockStore.engines;
  const configured = engines.filter(e => modelDockStore.hasKey(e.id)).length;
  const current = modelDockStore.currentModel;
  /* 一键获取云端备份的进行中状态（仅本页按钮用）。 */
  const [vaultBusy, setVaultBusy] = useState(false);
  /** 登录门禁：未登录时保存 Key 与云端备份都不可用（持久化 uid，登录/退出即刷新）。 */
  const loggedIn = userStore.isCloudLoggedIn;

  // ── 使用统计（KPI）：本机自动保存；登录时自动云同步，进页面刷新 ──
  const [kpiSnap, setKpiSnap] = useState(() => getDockKpiSnapshot());
  const [kpiBusy, setKpiBusy] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setKpiSnap(getDockKpiSnapshot());
      // 登录态下：先拉云端单调合并（换机恢复），再把本地整份推上去；
      // 未登录/未配置 → 内部静默跳过，零成本。
      // ⚠️ 必须在同步完成后再刷一次快照：登录后本机不落盘，冷启动时
      // 本机是空的，同步前渲染只会显示「暂无数据」。
      void syncDockKpiWithCloud().then(() => {
        setKpiSnap(getDockKpiSnapshot());
      });
    }, []),
  );
  const onExportKpi = async () => {
    if (kpiBusy) {
      return;
    }
    setKpiBusy(true);
    try {
      await exportQqBotLog(renderDockKpiReport(), 'OnDeviceKit-扩展坞KPI');
      setKpiSnap(getDockKpiSnapshot());
    } catch (e) {
      Alert.alert('导出失败', String(e));
    } finally {
      setKpiBusy(false);
    }
  };

  return (
    <View style={styles.page}>
      <SubHeader title="多引擎路由" onBack={() => navigation.goBack()} pinned />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
        {/* 页面定位说明 */}
        <Entrance index={0} screenKey="modelDockEngines">
          <View style={styles.introWrap}>
            <SectionLabel title="动态路由" style={styles.titlePill} />
            <SurfaceCard noPressScale style={styles.introCard}>
              <Text style={styles.introText}>
                按厂家列出全部可用引擎。点开卡片可查看模型、免费额度与官网入口，点「设为当前模型」即把对话请求路由到该厂家；切换后历史上下文仍完整保留。
              </Text>
              <View style={styles.introStats}>
                <Text style={styles.introNum}>{configured}</Text>
                <Text style={styles.introLabel}>
                  / {engines.length} 个厂家已配密钥
                </Text>
              </View>
              {current ? (
                <Text style={styles.introCurrent} numberOfLines={1}>
                  当前路由：{current.vendor} · {current.label}
                </Text>
              ) : null}

              {/* 原扩展坞首页的总开关搬到这里：那个位置已让给「操作手机」 */}
              <View style={styles.routeSwitchRow}>
                <View style={styles.routeSwitchMain}>
                  <Text style={styles.routeSwitchTitle}>接管主聊天</Text>
                  <Text style={styles.routeSwitchDesc}>
                    开启后，主聊天页的消息会发往当前路由的厂家；关闭则继续使用本地
                    / 云端 API 模型。扩展坞内自己的对话不受影响。
                  </Text>
                </View>
                <Switch
                  value={modelDockStore.enabled}
                  onValueChange={v => modelDockStore.setEnabled(v)}
                />
              </View>
            </SurfaceCard>
          </View>
        </Entrance>

        {/* 密钥保存方式（2026-11-11 新增）：说明在左、开关在右，与「AI 服务」页同款 */}
        <Entrance index={1} screenKey="modelDockEngines">
          <SurfaceCard noPressScale style={styles.card}>
            <View style={styles.cloudSaveRow}>
              <View style={styles.cloudSaveText}>
                <Text style={styles.cloudSaveTitle}>自动云端保存</Text>
                <Text style={styles.cloudSaveDesc}>
                  登录后自动保存 API Key 与使用统计（KPI）。API Key 先在本机加密再上传，云端只留最新一份；KPI 多设备取最大值合并，不重复计数。关闭后两者都只存本机。
                </Text>
              </View>
              <Switch
                testID="cloud-key-save-switch-engines"
                value={modelDockStore.cloudKeySaveEnabledEngines}
                onValueChange={v => {
                  modelDockStore.setCloudKeySaveEnabledEngines(v);
                  // 关掉云端保存 → 立刻恢复本机落盘（否则之后记的 KPI 只在内存里）
                  if (!v) {
                    resumeKpiLocalSave();
                  }
                }}
                disabled={!loggedIn}
                style={styles.cloudSaveSwitch}
                accessibilityLabel="自动云端保存"
              />
            </View>
            {!loggedIn ? (
              <Text style={[styles.vaultStatusText, {color: '#D97706'}]}>
                未登录云端账号 · API Key 备份与使用统计同步都不可用，请先到「我的 →
                个人资料」登录
              </Text>
            ) : null}
            {/* 两处开关独立：这里开着、AI 服务页关着时，同步其实是暂停的 */}
            {loggedIn &&
            modelDockStore.cloudKeySaveEnabledEngines &&
            !modelDockStore.cloudKeySaveEnabled ? (
              <Text style={[styles.vaultStatusText, {color: '#D97706'}]}>
                「AI 服务」页的开关已关闭 · 云端同步暂停中
              </Text>
            ) : null}
            <Pressable
              onPress={async () => {
                if (!userStore.isCloudLoggedIn) {
                  Alert.alert(
                    '请先登录',
                    '请先在「我的 → 个人资料」登录云端账号，再用同一账号取回备份。',
                  );
                  return;
                }
                setVaultBusy(true);
                try {
                  const r = await modelDockStore.restoreVaultFromCloud();
                  Alert.alert(r.ok ? '恢复成功' : '未能恢复', r.message);
                } finally {
                  setVaultBusy(false);
                }
              }}
              disabled={vaultBusy}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityState={{disabled: vaultBusy || !loggedIn}}
              accessibilityLabel="一键获取云端备份"
              style={{opacity: vaultBusy || !loggedIn ? 0.45 : 1}}>
              <Text
                style={[
                  styles.vaultRestoreText,
                  {
                    color: loggedIn
                      ? theme.colors.primary
                      : theme.colors.onSurfaceVariant,
                  },
                ]}>
                {vaultBusy ? '正在获取…' : '一键获取云端备份'}
              </Text>
            </Pressable>
            {modelDockStore.vaultMessage ? (
              <Text
                style={[
                  styles.vaultStatusText,
                  modelDockStore.vaultStatus === 'error' && {
                    color: theme.colors.error,
                  },
                ]}>
                {modelDockStore.vaultMessage}
              </Text>
            ) : null}
          </SurfaceCard>
        </Entrance>

        {/* 标签图例 */}
        <Entrance index={2} screenKey="modelDockEngines">
          <View style={styles.legend}>
            <LegendDot
              tone="free"
              label="可白嫖"
              theme={theme}
              styles={styles}
            />
            <LegendDot
              tone="trial"
              label="新用户福利·非永久"
              theme={theme}
              styles={styles}
            />
            <LegendDot
              tone="network"
              label="需解决网络"
              theme={theme}
              styles={styles}
            />
          </View>
        </Entrance>

        {/* 使用统计（KPI）：本机自动保存，不登录也生效；不记录任何对话内容 */}
        <Entrance index={2} screenKey="modelDockEngines">
          <View style={styles.kpiWrap}>
            <SectionLabel title="使用统计（KPI）" style={styles.titlePill} />
            <SurfaceCard noPressScale style={styles.introCard}>
              <Text style={styles.introText}>
                每次经扩展坞发出的请求（主聊天 / 扩展坞对话 / QQ 机器人 /
                操作手机）自动记一条：只有次数、耗时、token，不含任何对话内容，
                保留 90 天。未登录只存本机；登录并开启「自动云端保存」后同步到
                你的云端私有空间，本机不再保留，换机登录同一账号即可看到全部。
              </Text>
              <Text style={styles.kpiSection}>今日</Text>
              {kpiSnap.todayRows.length === 0 ? (
                <Text style={styles.kpiEmpty}>今天还没有经过扩展坞的请求</Text>
              ) : (
                kpiSnap.todayRows.map((r, i) => (
                  <KpiRow key={`t${i}`} row={r} styles={styles} />
                ))
              )}
              <Text style={styles.kpiSection}>累计</Text>
              {kpiSnap.rows.length === 0 ? (
                <Text style={styles.kpiEmpty}>暂无数据</Text>
              ) : (
                kpiSnap.rows
                  .slice(0, 12)
                  .map((r, i) => (
                    <KpiRow key={`c${i}`} row={r} styles={styles} />
                  ))
              )}
              <Pressable
                onPress={onExportKpi}
                disabled={kpiBusy}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="导出 KPI 报告"
                style={styles.kpiExport}>
                <Text style={styles.kpiExportText}>
                  {kpiBusy ? '导出中…' : '导出 KPI 报告（分享 / 存到下载）'}
                </Text>
              </Pressable>
            </SurfaceCard>
          </View>
        </Entrance>

        {/* 各厂家卡片 */}
        {engines.map((engine, i) => (
          <Entrance key={engine.id} index={3 + i} screenKey="modelDockEngines">
            <EngineRouteCard engine={engine} styles={styles} theme={theme} />
          </Entrance>
        ))}
      </ScrollView>
    </View>
  );
});

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    page: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    scroll: {
      flex: 1,
    },
    content: {
      padding: 16,
      paddingTop: 6,
      paddingBottom: 40,
    },
    titlePill: {
      alignSelf: 'flex-start',
      marginTop: 10,
      marginBottom: 8,
    },
    introWrap: {
      marginBottom: 6,
    },
    introCard: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 14,
    },
    introText: {
      fontSize: 12.5,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
    },
    introStats: {
      flexDirection: 'row',
      alignItems: 'baseline',
      marginTop: 12,
    },
    introNum: {
      fontSize: 24,
      fontWeight: '800',
      color: theme.colors.primary,
      marginRight: 8,
    },
    // ── 使用统计（KPI）卡 ──
    kpiWrap: {marginTop: 10, marginBottom: 10},
    kpiSection: {
      fontSize: 13,
      fontWeight: '800',
      color: theme.colors.onSurface,
      marginTop: 10,
      marginBottom: 4,
    },
    kpiRow: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
    kpiEmpty: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      opacity: 0.7,
    },
    kpiExport: {
      marginTop: 12,
      paddingVertical: 8,
      alignItems: 'center',
      borderRadius: cardRadius(),
      borderWidth: 1,
      borderColor: theme.colors.outline,
    },
    kpiExportText: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.primary,
    },
    introLabel: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    introCurrent: {
      fontSize: 12,
      color: theme.colors.onSurface,
      marginTop: 8,
    },
    // 「接管主聊天」开关行（原首页总开关，搬家到这里）
    routeSwitchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 14,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.outlineVariant,
    },
    // 自动云端保存卡片：说明在左、开关在右，开关竖向居中
    cloudSaveRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    cloudSaveSwitch: {
      marginLeft: 14,
    },
    cloudSaveText: {
      flex: 1,
    },
    cloudSaveTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    cloudSaveDesc: {
      fontSize: 11.5,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
      marginTop: 3,
    },
    // 「一键获取云端备份」文字按钮 + 同步状态提示
    vaultRestoreText: {
      marginTop: 12,
      /* 与「AI 服务」页保持一致：略放大 + 加粗，更显眼 */
      fontSize: 14.5,
      fontWeight: '800',
      letterSpacing: 0.2,
      textDecorationLine: 'underline',
    },
    vaultStatusText: {
      marginTop: 6,
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
    },
    routeSwitchMain: {
      flex: 1,
      paddingRight: 10,
    },
    routeSwitchTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    routeSwitchDesc: {
      fontSize: 11.5,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
      marginTop: 3,
    },
    // 图例
    legend: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
      marginTop: 10,
      marginBottom: 10,
      paddingHorizontal: 4,
    },
    legendItem: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    legendDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      marginRight: 5,
    },
    legendLabel: {
      fontSize: 11,
      fontWeight: '600',
    },
    // 卡片
    card: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 12,
      marginBottom: 10,
    },
    // 折叠/展开头：磨砂玻璃质感的可点击条
    cardHead: {
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: cardRadius(),
      paddingVertical: 9,
      paddingHorizontal: 12,
      gap: 8,
    },
    headMain: {
      flex: 1,
      minWidth: 0,
      paddingRight: 8,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    vendor: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      backgroundColor: theme.colors.surfaceVariant,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 6,
      overflow: 'hidden',
    },
    currentPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    currentPillText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: theme.colors.primary,
    },
    label: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginTop: 4,
    },
    radio: {
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: theme.colors.onSurfaceVariant,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: theme.colors.primary,
    },
    headStatus: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    stateDot: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headStatusText: {
      fontSize: 11,
      fontWeight: '600',
    },
    badgeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 8,
    },
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 8,
      marginRight: 8,
    },
    badgeText: {
      fontSize: 11,
      fontWeight: '700',
    },
    desc: {
      flex: 1,
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    quotaNote: {
      fontSize: 11,
      lineHeight: 16,
      marginTop: 8,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 6,
    },
    metaKey: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      width: 52,
    },
    metaVal: {
      flex: 1,
      fontSize: 11.5,
      color: theme.colors.onSurface,
      fontVariant: ['tabular-nums'],
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 12,
      flexWrap: 'wrap',
    },
    // 操作键磨砂胶囊：真模糊 + 1px 描边（玻璃描边层全局关闭，需自己画边）
    actionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 8,
      minWidth: 78,
      // 朴素描边按钮：极淡底色随主题，不画独立玻璃背景
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.05)'
        : 'rgba(255,255,255,0.45)',
    },
    actionBtnText: {
      fontSize: 13,
      fontWeight: '700',
    },
    currentHint: {
      fontSize: 11.5,
      color: theme.colors.primary,
      fontWeight: '600',
    },
    getKeyLink: {
      fontSize: 12,
      textDecorationLine: 'underline',
      marginTop: 10,
    },
  });

export default ModelDockEnginesScreen;
