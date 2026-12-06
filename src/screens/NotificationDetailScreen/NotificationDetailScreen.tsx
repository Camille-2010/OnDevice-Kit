import React, {useEffect, useMemo} from 'react';
import {ScrollView, Text, View} from 'react-native';
import {observer} from 'mobx-react';
import {RouteProp, useNavigation, useRoute} from '@react-navigation/native';
import {Icon} from 'react-native-paper';

import {SubHeader} from '../../components/SubHeader';
import {SurfaceCard} from '../../components/GlassSurface';
import {PillLabel} from '../../components/PillLabel';
import {useTheme} from '../../hooks';
import {notificationsStore} from '../../store/NotificationsStore';
import {createStyles} from './styles';

/**
 * 通知详情页：完整展示一条应用内消息。
 *
 * 从通知页卡片点入（route params 传 msgId），在 notificationsStore 里
 * 查回条目；条目可能已被清理（上限 100 条淘汰）——查不到时给出提示并
 * 返回上一页。作为 Drawer 路由挂在 NotificationDetail 下，自动获得
 * SceneEnterShell 的转场（打开淡化浮起、退出渐隐）。
 *
 * ⚠️ 返回统一用 goBack()，不要写成 navigate(ROUTES.NOTIFICATIONS)：
 * Drawer 的 backBehavior='history' 下，navigate 到已访问过的页面会
 * 在历史里残留本详情页，用户再按返回会绕回详情而不是回主页。
 */
export const NotificationDetailScreen: React.FC = observer(() => {
  const navigation = useNavigation<any>();
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const {params} = useRoute<RouteProp<Record<string, {id: string}>, string>>();
  const id = (params as {id?: string})?.id ?? '';

  const entry = notificationsStore.items.find(i => i.id === id);

  // 打开详情即标记已读：返回通知列表时这张卡的红点消失；
  // 全部读完后首页欢迎卡恢复原文案、顶栏铃铛红点也会隐藏。
  useEffect(() => {
    if (id && entry) {
      notificationsStore.markRead(id);
    }
  }, [id, entry]);

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(
      d.getDate(),
    )} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  // 条目不存在（被淘汰/参数缺失）：提示后回通知列表
  if (!entry) {
    return (
      <View style={styles.root}>
        <SubHeader title="通知详情" onBack={() => navigation.goBack()} pinned />
        <View style={styles.emptyWrap}>
          <PillLabel style={styles.emptyPill}>
            <Text style={styles.emptyText}>这条消息已不存在</Text>
          </PillLabel>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <SubHeader
        title={entry.title || '通知详情'}
        onBack={() => navigation.goBack()}
        pinned
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        <SurfaceCard radius={16} style={styles.card}>
          <View style={styles.headRow}>
            <View style={[styles.iconTile, styles.iconTileBlue]}>
              <Icon source="bell-ring-outline" size={22} color="#3D6FD1" />
            </View>
            <Text style={styles.time}>{formatDate(entry.receivedAt)}</Text>
          </View>
          <Text style={styles.title}>{entry.title || '系统通知'}</Text>
          <Text style={styles.body}>{entry.body}</Text>
        </SurfaceCard>
        {entry.extras ? (
          <View style={styles.extrasWrap}>
            <Text style={styles.extrasLabel}>附加数据</Text>
            <Text style={styles.extras}>{entry.extras}</Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
});

export default NotificationDetailScreen;
