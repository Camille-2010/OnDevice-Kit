import React, {useMemo} from 'react';
import {ScrollView, Text, View} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';
import {NavigationProp, useFocusEffect} from '@react-navigation/native';
import {Icon} from 'react-native-paper';

import {SubHeader} from '../../components/SubHeader';
import {SurfaceCard} from '../../components/GlassSurface';
import {PillLabel} from '../../components/PillLabel';
import {useTheme} from '../../hooks';
import {notificationsStore} from '../../store/NotificationsStore';
import {drainArrivedNotifications} from '../../services/push/jpush';
import {ROUTES} from '../../utils/navigationConstants';
import {createStyles} from './styles';

/**
 * 通知页（系统通知列表）。
 *
 * 数据来自极光推送：每条到达的通知（点没点开都算）由原生缓冲、App 启动/
 * 回前台/进入本页时 drain 进 notificationsStore，这里只负责展示。
 * 新消息靠时间排序置顶；未读卡片左上角带小红点，
 * 已读状态由 NotificationDetailScreen 打开时写入 notificationsStore。
 *
 * 通知卡可点开，进入独立的通知详情页
 * （ROUTES.NOTIFICATION_DETAIL，完整正文 + 时间 + 推送 extras）。
 * 顶部置顶一张「使用说明」卡（首次安装的新手入口），
 * 点开进入 ROUTES.USER_GUIDE（使用说明卡片的列表页），再点单卡进详情页。
 */
export const NotificationsScreen: React.FC = observer(() => {
  const navigation = useNavigation<NavigationProp<any>>();
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  // 进入页面时补一次 drain：App 在前台期间到达的通知也能立即出现在列表里
  useFocusEffect(
    React.useCallback(() => {
      void drainArrivedNotifications().then(arrived =>
        arrived.forEach(n => notificationsStore.addFromPush(n)),
      );
    }, []),
  );

  const notifications = notificationsStore.sorted;

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
      d.getHours(),
    )}:${pad(d.getMinutes())}`;
  };

  // 置顶的「使用说明」卡片：常驻第一位,点开全屏阅读
  const guideCard = (
    <SurfaceCard
      radius={16}
      style={styles.item}
      contentStyle={styles.itemInner}
      onPress={() => navigation.navigate(ROUTES.USER_GUIDE)}
      accessibilityRole="button"
      accessibilityLabel="打开使用说明">
      <View style={[styles.iconTile, styles.iconTileGreen]}>
        <Icon source="book-open-variant" size={24} color="#33A852" />
      </View>
      <View style={styles.itemText}>
        <Text style={styles.itemTitle}>使用说明(新手必读)</Text>
        <Text style={styles.itemBody} numberOfLines={2}>
          使用说明：认路 / 先跑通 / 对话 / 图像 / 语音 / 账号 /
          实验功能，点开看详细步骤
        </Text>
      </View>
      <Icon
        source="chevron-right"
        size={20}
        color={theme.colors.onSurfaceVariant}
      />
    </SurfaceCard>
  );

  return (
    <View style={styles.root}>
      <SubHeader title="系统通知" onBack={() => navigation.goBack()} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        {guideCard}
        {notifications.length === 0 ? (
          <View style={styles.emptyWrap}>
            <PillLabel style={styles.emptyPill}>
              <Text style={styles.emptyText}>当前没有消息</Text>
            </PillLabel>
          </View>
        ) : (
          notifications.map(n => {
            const unread = !notificationsStore.isRead(n.id);
            return (
              <View key={n.id} style={styles.itemWrap}>
                <SurfaceCard
                  radius={16}
                  style={styles.item}
                  contentStyle={styles.itemInner}
                  onPress={() =>
                    navigation.navigate(ROUTES.NOTIFICATION_DETAIL, {
                      id: n.id,
                    })
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`查看通知详情：${n.title || '系统通知'}`}>
                  <View style={[styles.iconTile, styles.iconTileBlue]}>
                    <Icon
                      source="bell-ring-outline"
                      size={24}
                      color="#3D6FD1"
                    />
                  </View>
                  <View style={styles.itemText}>
                    <Text style={styles.itemTitle}>
                      {n.title || '系统通知'}
                    </Text>
                    <Text style={styles.itemBody} numberOfLines={2}>
                      {n.body}
                    </Text>
                    <Text style={styles.itemDate}>
                      {formatDate(n.receivedAt)}
                    </Text>
                  </View>
                  {/* 可点开的视觉提示 */}
                  <Icon
                    source="chevron-right"
                    size={20}
                    color={theme.colors.onSurfaceVariant}
                  />
                </SurfaceCard>
                {/* 未读红点放在卡片外层，避免被 SurfaceCard 的圆角裁剪 */}
                {unread && (
                  <View
                    pointerEvents="none"
                    style={styles.unreadDot}
                    accessibilityLabel="未读消息"
                    testID={`notification-unread-dot-${n.id}`}
                  />
                )}
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
});

export default NotificationsScreen;
