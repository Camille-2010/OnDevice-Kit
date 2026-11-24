import React, {useMemo} from 'react';
import {ScrollView, Text, View} from 'react-native';
import {
  NavigationProp,
  RouteProp,
  useNavigation,
  useRoute,
} from '@react-navigation/native';
import {Icon} from 'react-native-paper';

import {SubHeader} from '../../components/SubHeader';
import {SurfaceCard} from '../../components/GlassSurface';
import {PillLabel} from '../../components/PillLabel';
import {useTheme} from '../../hooks';
import {ROUTES} from '../../utils/navigationConstants';
import {
  GUIDE_TONES,
  USER_GUIDE_CARDS,
  GuideCard,
} from '../../content/userGuide';
import {GUIDE_SHOTS} from '../../content/guideShots';
import GuideShot from './GuideShot';
import {GuideText} from './GuideText';
import {createGuideStyles} from './guideStyles';

/** 段落容器：小标题（PillLabel）+ 一张玻璃卡 */
const Section: React.FC<{
  label: string;
  tone: string;
  labelStyle: any;
  sectionStyle: any;
  labelWrapStyle: any;
  cardStyle: any;
  children: React.ReactNode;
}> = ({
  label,
  tone,
  labelStyle,
  sectionStyle,
  labelWrapStyle,
  cardStyle,
  children,
}) => (
  <View style={sectionStyle}>
    <PillLabel style={labelWrapStyle} radius={11}>
      <Text style={[labelStyle, {color: tone}]}>{label}</Text>
    </PillLabel>
    <SurfaceCard radius={14} style={cardStyle}>
      {children}
    </SurfaceCard>
  </View>
);

/** 编号步骤 */
const Steps: React.FC<{
  items: string[];
  tone: string;
  styles: ReturnType<typeof createGuideStyles>;
}> = ({items, tone, styles}) => (
  <View>
    {items.map((s, i) => (
      <View key={i} style={styles.stepRow}>
        <View style={[styles.stepNum, {backgroundColor: tone}]}>
          <Text style={styles.stepNumText}>{i + 1}</Text>
        </View>
        <GuideText tone={tone} style={styles.stepText}>
          {s}
        </GuideText>
      </View>
    ))}
  </View>
);

/**
 * 使用说明 · 详情页。
 *
 * 参数 n = 卡片编号（'01'~'21'）。把该卡的结构化内容按固定顺序铺开：
 * 顶部 hero -> 介绍/地图 -> 从哪进/准备/默认路线 -> 手把手（支持多路线）
 * -> 成功标志 -> 卡住了速查 -> 小提醒 -> 截图占位 -> 上一张/下一张。
 *
 * 按钮文案里的「」由 GuideText 高亮；截图位等真机图后再换成 Image。
 */
export const UserGuideDetailScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp<any>>();
  const theme = useTheme();
  const styles = useMemo(() => createGuideStyles(theme), [theme]);
  const {params} = useRoute<RouteProp<Record<string, {n?: string}>, string>>();
  const n = (params as {n?: string})?.n ?? '01';
  const index = Math.max(
    0,
    USER_GUIDE_CARDS.findIndex(c => c.n === n),
  );
  const card: GuideCard = USER_GUIDE_CARDS[index] ?? USER_GUIDE_CARDS[0];
  const shots = GUIDE_SHOTS[card.n];
  const tone = GUIDE_TONES[card.tone];
  const prev = index > 0 ? USER_GUIDE_CARDS[index - 1] : null;
  const next =
    index < USER_GUIDE_CARDS.length - 1 ? USER_GUIDE_CARDS[index + 1] : null;

  const sectionProps = {
    tone,
    labelStyle: styles.sectionLabel,
    sectionStyle: styles.section,
    labelWrapStyle: styles.sectionLabelWrap,
    cardStyle: styles.block,
  };

  const body = (text: string) => (
    <GuideText tone={tone} style={styles.body}>
      {text}
    </GuideText>
  );

  return (
    <View style={styles.root}>
      <SubHeader
        title={card.title}
        subtitle={`第 ${card.n} / ${USER_GUIDE_CARDS.length} 张`}
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        {/* hero */}
        <SurfaceCard radius={16} style={styles.hero}>
          <View style={styles.heroRow}>
            <View style={[styles.heroNum, {backgroundColor: tone}]}>
              <Text style={styles.numText}>{card.n}</Text>
            </View>
            <Text style={styles.heroIndex}>使用说明 · {card.lead}</Text>
          </View>
          <Text style={styles.heroTitle}>{card.title}</Text>
          <Text style={styles.heroLead}>{card.lead}</Text>
          {card.badges?.length ? (
            <View style={styles.badgeRow}>
              {card.badges.map(b => (
                <Text key={b} style={styles.badge}>
                  {b}
                </Text>
              ))}
            </View>
          ) : null}
        </SurfaceCard>

        {card.intro ? (
          <Section {...sectionProps} label="这是什么">
            {body(card.intro)}
          </Section>
        ) : null}

        {card.map?.length ? (
          <Section {...sectionProps} label={card.mapLabel ?? '功能地图'}>
            {card.map.map((row, i) => (
              <View
                key={i}
                style={[
                  styles.kvRow,
                  i === (card.map?.length ?? 0) - 1 ? styles.kvRowLast : null,
                ]}>
                <Text style={[styles.kvKey, {color: tone}]}>{row[0]}</Text>
                <GuideText tone={tone} style={styles.kvVal}>
                  {row[1]}
                </GuideText>
              </View>
            ))}
          </Section>
        ) : null}

        {card.path ? (
          <Section {...sectionProps} label="从哪进">
            {body(card.path)}
          </Section>
        ) : null}

        {card.pre ? (
          <Section {...sectionProps} label="开始前要准备">
            {body(card.pre)}
          </Section>
        ) : null}

        {card.routeNote ? (
          <Section {...sectionProps} label="默认走哪条路线">
            {body(card.routeNote)}
          </Section>
        ) : null}

        {card.steps?.length || card.routes?.length ? (
          <Section {...sectionProps} label="手把手">
            {card.routes?.length ? (
              card.routes.map(r => (
                <View key={r.name} style={styles.route}>
                  <Text style={[styles.routeName, {color: tone}]}>
                    {r.name}
                  </Text>
                  <Steps items={r.steps} tone={tone} styles={styles} />
                </View>
              ))
            ) : (
              <Steps items={card.steps ?? []} tone={tone} styles={styles} />
            )}
          </Section>
        ) : null}

        {card.done ? (
          <Section {...sectionProps} label="看到什么算成功">
            <View style={styles.doneBox}>
              <GuideText tone={tone} style={styles.doneText}>
                {card.done}
              </GuideText>
            </View>
          </Section>
        ) : null}

        {card.stuck?.length ? (
          <Section {...sectionProps} label={card.stuckLabel ?? '卡住了'}>
            {card.stuck.map((row, i) => (
              <View
                key={i}
                style={[
                  styles.kvRow,
                  i === (card.stuck?.length ?? 0) - 1 ? styles.kvRowLast : null,
                ]}>
                <GuideText tone={tone} style={styles.stuckKey}>
                  {row[0]}
                </GuideText>
                <GuideText tone={tone} style={styles.stuckVal}>
                  {row[1]}
                </GuideText>
              </View>
            ))}
          </Section>
        ) : null}

        {card.tips?.length ? (
          <Section {...sectionProps} label="小提醒">
            {card.tips.map((t, i) => (
              <View key={i} style={styles.tipRow}>
                <Text style={styles.tipDot}>·</Text>
                <GuideText tone={tone} style={styles.tipText}>
                  {t}
                </GuideText>
              </View>
            ))}
          </Section>
        ) : null}

        {shots?.length ? (
          <Section {...sectionProps} label="界面截图">
            <View style={styles.shotGallery}>
              {shots.map((src, i) => (
                <GuideShot
                  key={i}
                  source={src}
                  wrapStyle={styles.shotImgWrap}
                />
              ))}
            </View>
          </Section>
        ) : card.shot ? (
          <View style={styles.shot}>
            <View style={styles.shotHead}>
              <Icon
                source="image-outline"
                size={16}
                color={theme.colors.primary}
              />
              <Text style={styles.shotTitle}>截图位（待补）</Text>
            </View>
            <Text style={styles.shotBody}>{card.shot}</Text>
          </View>
        ) : null}

        {/* 上一张 / 下一张 */}
        <View style={styles.pager}>
          {prev ? (
            <SurfaceCard
              radius={13}
              style={styles.pagerBtn}
              contentStyle={styles.pagerBtnInner}
              onPress={() =>
                navigation.navigate(ROUTES.USER_GUIDE_DETAIL, {n: prev.n})
              }
              accessibilityRole="button"
              accessibilityLabel={`上一张：${prev.title}`}>
              <Icon
                source="chevron-left"
                size={18}
                color={theme.colors.onSurfaceVariant}
              />
              <View style={styles.pagerTextWrap}>
                <Text style={styles.pagerLabel}>上一张</Text>
                <Text style={styles.pagerTitle} numberOfLines={1}>
                  {prev.title}
                </Text>
              </View>
            </SurfaceCard>
          ) : null}
          {next ? (
            <SurfaceCard
              radius={13}
              style={styles.pagerBtn}
              contentStyle={styles.pagerBtnInner}
              onPress={() =>
                navigation.navigate(ROUTES.USER_GUIDE_DETAIL, {n: next.n})
              }
              accessibilityRole="button"
              accessibilityLabel={`下一张：${next.title}`}>
              <View style={styles.pagerTextWrap}>
                <Text style={styles.pagerLabel}>下一张</Text>
                <Text style={styles.pagerTitle} numberOfLines={1}>
                  {next.title}
                </Text>
              </View>
              <Icon
                source="chevron-right"
                size={18}
                color={theme.colors.onSurfaceVariant}
              />
            </SurfaceCard>
          ) : null}
        </View>

        <Text style={styles.footer}>
          界面文字如有细微出入，以手机上实际显示为准。
        </Text>
      </ScrollView>
    </View>
  );
};

export default UserGuideDetailScreen;
