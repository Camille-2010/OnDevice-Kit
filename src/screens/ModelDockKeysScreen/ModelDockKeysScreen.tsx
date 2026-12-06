import React, {useState} from 'react';
import {Linking, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {Icon, Text} from 'react-native-paper';
import {ExpandPill} from '../../components/ExpandPill';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';

import {useTheme} from '../../hooks';
import {Theme} from '../../utils/types';
import {Entrance} from '../../components/Entrance';
import {SurfaceCard, GlassSurface} from '../../components/GlassSurface';
import {EngineApiKeyField} from '../../components/EngineApiKeyField';
import {SectionLabel} from '../../components/SectionLabel';
import {PillLabel} from '../../components/PillLabel';
import {SubHeader} from '../../components/SubHeader';
import {cardBg, cardRadius} from '../../theme/cards';
import {modelDockStore} from '../../store';
import {EngineSpec, QuotaTone} from '../../services/modelDock';

/**
 * 模型扩展坞 · 密钥管理（独立页面）。
 *
 * 从扩展坞页面的「二、BYOK 密钥」入口进入，按**模型逐项**列出可填写 /
 * 可选择的配置项：
 *   · 每个模型一张卡片，独立填写自己的 API Key、单独保存 / 清除；
 *   · 该厂家旗下有多个模型时，卡片内可直接点选当前要用的那个；
 *   · 延续本地存储定位：密钥只写本机系统安全存储（Keychain），不上传、
 *     不进 MobX 持久化（AsyncStorage），请求前才读取。
 *
 * 视觉与扩展坞页面同构：SectionLabel 蓝色竖杠小标题 + 玻璃卡片 +
 * PillLabel 状态胶囊 + Entrance 入场动画。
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

/** 单个模型的密钥配置卡：默认折叠，折叠态清晰展示模型名与配对状态；
 *  展开/折叠头与模型选择 chips 均为磨砂玻璃质感，与全应用风格统一。 */
const EngineKeyCard: React.FC<{
  engine: EngineSpec;
  styles: ReturnType<typeof createStyles>;
  theme: Theme;
}> = observer(({engine, styles, theme}) => {
  const [tip, setTip] = useState<string | null>(null);
  // 默认折叠：折叠态只露核心信息，展开后才显示填写/选择等编辑区
  const [expanded, setExpanded] = useState(false);

  const hasKey = modelDockStore.hasKey(engine.id);
  const isCurrent = modelDockStore.currentModelId === engine.id;
  const selectedName = modelDockStore.getSelectedModel(engine.id)?.modelName;
  const tone = toneColors(engine.quota.tone, theme.dark);

  const onSelectCurrent = () => {
    modelDockStore.setCurrentModel(engine.id);
    setTip('已设为当前模型');
  };

  return (
    <SurfaceCard noPressScale style={styles.card}>
      {/* 折叠/展开头：点击切换，磨砂玻璃质感；折叠态展示模型名 + 是否已配对 */}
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
          <View style={styles.flex1}>
            <View style={styles.titleRow}>
              <Text style={styles.vendor}>{engine.vendor}</Text>
              {isCurrent ? (
                <PillLabel
                  style={styles.currentPill}
                  radius={10}
                  rimWidth={1.2}>
                  <Text style={styles.currentPillText}>当前使用</Text>
                </PillLabel>
              ) : null}
            </View>
            <Text style={styles.label}>{engine.label}</Text>
          </View>
          {/* 配对状态：清晰展示当前是否已配置密钥 */}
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

      {/* 费用 / 门槛标签：折叠时也显示，便于快速识别该模型类别 */}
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

      {/* 展开区：密钥填写 / 操作 / 模型选择 / 官网入口 */}
      {expanded ? (
        <>
          <Text style={[styles.quotaNote, {color: tone.fg}]}>
            {engine.quota.note}
          </Text>

          {/* 可填写：该模型独立的 API Key。
              与「多引擎路由」页共用同一个控件与同一份本地存储 → 两处实时双向同步 */}
          <EngineApiKeyField engineId={engine.id} />

          {!isCurrent ? (
            <View style={styles.actions}>
              <Pressable
                onPress={onSelectCurrent}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel="设为当前模型">
                {/* 朴素描边按钮：不单独画玻璃背景，坐外层大卡片背景上，
                    零模糊 / 零原生图片，观感随大卡片在四种风格下自动跟随 */}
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
            </View>
          ) : null}
          {tip ? <Text style={styles.tip}>{tip}</Text> : null}

          {/* 可选择：该厂家旗下的具体模型（磨砂玻璃 chips） */}
          <Text style={styles.modelSectionLabel}>使用模型</Text>
          <View style={styles.modelChips}>
            {engine.models.map(m => {
              const active = selectedName === m.modelName;
              return (
                <Pressable
                  key={m.modelName}
                  onPress={() =>
                    modelDockStore.selectModel(engine.id, m.modelName)
                  }
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={`选择模型 ${m.label}`}>
                  {/* 朴素 chip：每个模型名不再各自渲染一张玻璃卡（原来一页十几个
                      GlassSurface，各带材质/描边/原生图片层，是展开后滑动卡顿的主因）。
                      现在直接坐外层大卡片背景上，只靠淡底 + 描边 + 文字区分选中态，
                      四种风格下观感随大卡片自动跟随，零额外合成层。 */}
                  <View
                    style={[
                      styles.modelChip,
                      {
                        borderColor: active
                          ? theme.colors.primary
                          : theme.colors.outlineVariant,
                        backgroundColor: active
                          ? theme.dark
                            ? 'rgba(41,124,242,0.20)'
                            : 'rgba(41,124,242,0.10)'
                          : theme.dark
                            ? 'rgba(255,255,255,0.05)'
                            : 'rgba(255,255,255,0.45)',
                      },
                    ]}>
                    <View style={styles.modelChipInner}>
                      <Text
                        style={[
                          styles.modelChipText,
                          {
                            color: active
                              ? theme.colors.primary
                              : theme.colors.onSurfaceVariant,
                          },
                        ]}
                        numberOfLines={1}>
                        {m.label}
                      </Text>
                      {(m.vision || m.thinking) && (
                        <Text style={styles.modelChipCaps}>
                          {[
                            m.vision ? '看图' : null,
                            m.thinking ? '思考' : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      )}
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.modelName} numberOfLines={1}>
            {selectedName ?? engine.modelName}
          </Text>

          {/* 去官网拿 Key，和扩展坞卡片同一条路径 */}
          <Pressable
            onPress={() => Linking.openURL(engine.consoleUrl).catch(() => undefined)}
            hitSlop={6}
            accessibilityRole="link"
            accessibilityLabel={`打开${engine.vendor}官网获取 API Key`}>
            <Text style={[styles.getKeyLink, {color: theme.colors.primary}]}>
              去官网获取 API Key ↗
            </Text>
          </Pressable>
        </>
      ) : null}
    </SurfaceCard>
  );
});

const ModelDockKeysScreen: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const styles = createStyles(theme);
  const engines = modelDockStore.engines;
  const configured = engines.filter(e => modelDockStore.hasKey(e.id)).length;

  return (
    <View style={styles.page}>
      <SubHeader title="密钥管理" onBack={() => navigation.goBack()} pinned />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
        {/* 本地存储定位说明 */}
        <Entrance index={0} screenKey="modelDockKeys">
          <View style={styles.introWrap}>
            <SectionLabel title="本地存储" style={styles.titlePill} />
            <SurfaceCard noPressScale style={styles.introCard}>
              <Text style={styles.introText}>
                每个模型的密钥独立保存在本机系统安全存储（Keychain），不上传服务器、不写入云同步；应用只在发起请求前读取一次，缺失则拦截该次请求。
              </Text>
              <View style={styles.introStats}>
                <Text style={styles.introNum}>{configured}</Text>
                <Text style={styles.introLabel}>
                  / {engines.length} 个模型已配置
                </Text>
              </View>
            </SurfaceCard>
          </View>
        </Entrance>

        {/* 按模型逐项列出 */}
        <Entrance index={1} screenKey="modelDockKeys">
          <SectionLabel title="按模型配置" style={styles.titlePill} />
        </Entrance>
        {engines.map((engine, i) => (
          <Entrance key={engine.id} index={2 + i} screenKey="modelDockKeys">
            <EngineKeyCard engine={engine} styles={styles} theme={theme} />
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
      marginBottom: 8,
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
    introLabel: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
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
    headStatus: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    headStatusText: {
      fontSize: 11,
      fontWeight: '600',
    },
    flex1: {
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
    stateDot: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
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
      marginTop: 4,
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 10,
      flexWrap: 'wrap',
    },
    // 操作键朴素描边胶囊：坐大卡片背景上，不单独渲染玻璃层
    actionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 8,
      minWidth: 78,
    },
    actionBtnText: {
      fontSize: 13,
      fontWeight: '700',
    },
    tip: {
      fontSize: 11.5,
      color: theme.colors.primary,
      marginTop: 8,
    },
    modelSectionLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginTop: 14,
      marginBottom: 6,
    },
    modelChips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    modelChip: {
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      maxWidth: 220,
    },
    modelChipText: {
      fontSize: 11.5,
      fontWeight: '600',
    },
    // 模型胶囊内的能力文字（看图 / 思考）
    modelChipInner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    modelChipCaps: {
      fontSize: 11,
    },
    modelName: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 6,
      fontVariant: ['tabular-nums'],
    },
    getKeyLink: {
      fontSize: 12,
      textDecorationLine: 'underline',
      marginTop: 10,
    },
  });

export default ModelDockKeysScreen;
