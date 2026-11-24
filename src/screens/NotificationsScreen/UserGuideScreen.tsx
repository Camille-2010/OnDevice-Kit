import React, {useMemo} from 'react';
import {ScrollView, Text, View} from 'react-native';
import {useNavigation, NavigationProp} from '@react-navigation/native';
import {Icon} from 'react-native-paper';

import {SubHeader} from '../../components/SubHeader';
import {SurfaceCard} from '../../components/GlassSurface';
import {PillLabel} from '../../components/PillLabel';
import {Entrance} from '../../components/Entrance';
import {useTheme} from '../../hooks';
import {ROUTES} from '../../utils/navigationConstants';
import {
  GUIDE_GROUPS,
  GUIDE_TONES,
  USER_GUIDE_CARDS,
  GuideCard,
} from '../../content/userGuide';
import {createGuideStyles} from './guideStyles';

/**
 * 使用说明 · 列表页。
 *
 * 从「系统通知」页置顶的「使用说明」卡进入（走 Drawer 路由，不再用 Modal，
 * 因为要能再往里进详情页）。卡片按分组铺成一排排的玻璃卡，
 * 点任意一张 -> ROUTES.USER_GUIDE_DETAIL，参数 n = 卡片编号。
 *
 * 视觉沿用通知页/更多页：SubHeader + SurfaceCard + PillLabel + Entrance，
 * 主题色随深浅主题走，分类色只用于编号块。
 */
export const UserGuideScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp<any>>();
  const theme = useTheme();
  const styles = useMemo(() => createGuideStyles(theme), [theme]);

  const openDetail = (n: string) =>
    navigation.navigate(ROUTES.USER_GUIDE_DETAIL, {n});

  const renderCard = (card: GuideCard, idx: number) => {
    const tone = GUIDE_TONES[card.tone];
    return (
      <Entrance key={card.n} index={idx + 1} screenKey="userGuide">
        <SurfaceCard
          radius={16}
          style={styles.item}
          contentStyle={styles.itemInner}
          onPress={() => openDetail(card.n)}
          accessibilityRole="button"
          accessibilityLabel={`查看使用说明：${card.title}`}>
          <View style={[styles.numTile, {backgroundColor: tone}]}>
            <Text style={styles.numText}>{card.n}</Text>
          </View>
          <View style={styles.itemText}>
            <Text style={styles.itemTitle}>{card.title}</Text>
            <Text style={styles.itemLead} numberOfLines={2}>
              {card.lead}
            </Text>
            {card.badges?.length ? (
              <View style={styles.badgeRow}>
                {card.badges.map(b => (
                  <Text key={b} style={styles.badge}>
                    {b}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
          <Icon
            source="chevron-right"
            size={20}
            color={theme.colors.onSurfaceVariant}
          />
        </SurfaceCard>
      </Entrance>
    );
  };

  return (
    <View style={styles.root}>
      <SubHeader
        title="使用说明"
        subtitle={`${USER_GUIDE_CARDS.length} 张卡片 · 点开看详细步骤`}
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        <PillLabel style={styles.introPill}>
          <Text style={styles.introText}>
            给第一次用的人。每张卡片一个功能，照着从上往下点就行。
          </Text>
        </PillLabel>

        {GUIDE_GROUPS.map(group => {
          const cards = USER_GUIDE_CARDS.filter(
            c => c.n >= group.from && c.n <= group.to,
          );
          if (!cards.length) {
            return null;
          }
          return (
            <View key={group.title}>
              <PillLabel style={styles.groupWrap}>
                <Text style={styles.groupText}>
                  {group.title} · {cards.length} 张
                </Text>
              </PillLabel>
              {cards.map((c, i) => renderCard(c, i))}
            </View>
          );
        })}

        <Text style={styles.footer}>
          界面文字如有细微出入，以手机上实际显示为准。
        </Text>
      </ScrollView>
    </View>
  );
};

export default UserGuideScreen;
