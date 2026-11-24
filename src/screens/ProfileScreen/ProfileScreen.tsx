import React from 'react';
import {ScrollView, Text, View, TouchableOpacity, Image} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';
import {NavigationProp} from '@react-navigation/native';

import {AppIcon} from '../../components/AppIcon';
import {Icon3D} from '../../components/Icon3D';
import {Entrance} from '../../components/Entrance';
import {Icon3DName} from '../../assets/icons3d';
import {
  chatSessionStore,
  imageGenStore,
  modelStore,
  userStore,
} from '../../store';
import {useTheme} from '../../hooks';
import {createStyles} from './styles';
import {SurfaceCard} from '../../components/GlassSurface';
import {PillLabel} from '../../components/PillLabel';

// 常用入口：BAVoice 我的页用「一排小卡片」承载
const FEATURES: {
  key: string;
  title: string;
  desc: string;
  icon3d: Icon3DName;
  route: string;
  params?: object;
}[] = [
  {
    key: 'cloud',
    title: '云端管理',
    desc: '云端对话模型',
    // 与「更多 → 云端AI服务」同入口语义，图标保持一致
    icon3d: 'settings',
    route: 'Settings',
    // 直接落到「AI 服务」子页（云端模型配置）
    params: {subPage: 'api'},
  },
  {
    key: 'downloads',
    title: '下载管理',
    desc: '已下载模型',
    // 专用下载箭头；models 是首页/更多页共用的「模型」图标，不能改
    icon3d: 'download',
    route: 'Downloads',
  },
  {
    key: 'about',
    title: '关于应用',
    desc: '版本与开源',
    icon3d: 'gallery',
    route: 'App Info',
  },
];

interface ProfileScreenProps {
  header?: React.ReactNode;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = observer(
  ({header}: ProfileScreenProps) => {
    const navigation = useNavigation<NavigationProp<any>>();
    const theme = useTheme();
    const styles = createStyles({theme});
    const modelCount = modelStore.availableModels.length;

    // 统计数字接真实数据，不再一律显示 0。
    // 视觉识别目前没有独立的结果 store（识别结果只在会话里），所以这一格不编造。
    const stats = [
      {num: String(modelCount), label: '模型'},
      {num: String(chatSessionStore.sessions.length), label: '对话'},
      {num: String(imageGenStore.history.length), label: '图片'},
      {num: String(modelStore.isContextLoading ? 1 : 0), label: '已加载'},
    ];

    return (
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>
        {header}
        <View style={styles.container}>
          {/* 头像 + 名字（点整行进入个人资料页；头像/用户名都可点） */}
          <Entrance index={0} screenKey="profile">
            <TouchableOpacity
              style={styles.identityRow}
              onPress={() => navigation.navigate('AccountProfile')}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="查看个人资料">
              <View style={styles.avatar}>
                {userStore.avatarUri ? (
                  <Image
                    source={{uri: userStore.avatarUri}}
                    style={styles.avatarImg}
                  />
                ) : (
                  <AppIcon name="spark" size={30} color="#7A5B00" />
                )}
              </View>
              <View style={styles.identityText}>
                <Text style={styles.name}>{userStore.displayName}</Text>
                {userStore.bio.trim() ? (
                  <Text style={styles.bio} numberOfLines={1}>
                    {userStore.bio.trim()}
                  </Text>
                ) : null}
              </View>
            </TouchableOpacity>
          </Entrance>

          {/* 统计：整条合并为一个大液态玻璃栏，内部小字仍保留胶囊 */}
          <Entrance index={1} screenKey="profile">
            <SurfaceCard style={styles.statsBar} backdrop="wallpaper">
              {stats.map((s, i) => (
                <View
                  key={s.label}
                  style={[
                    styles.statItem,
                    i < stats.length - 1 ? styles.statDivider : null,
                  ]}>
                  <Text style={styles.statNum}>{s.num}</Text>
                  <PillLabel style={styles.statLabelPill}>
                    <Text style={styles.statLabel}>{s.label}</Text>
                  </PillLabel>
                </View>
              ))}
            </SurfaceCard>
          </Entrance>

          {/* 标签 */}
          <Entrance index={2} screenKey="profile">
            <View style={styles.chipsRow}>
              {['本地离线', '云端可选', '模型自持'].map(t => (
                <PillLabel key={t} style={styles.chipPill}>
                  <Text style={styles.chipText}>{t}</Text>
                </PillLabel>
              ))}
            </View>
          </Entrance>

          {/* 常用入口：一排三张小卡 */}
          <Entrance index={3} screenKey="profile">
            <View style={styles.infoRow}>
              {FEATURES.map(f => (
                <SurfaceCard
                  key={f.key}
                  style={styles.infoCard}
                  onPress={() =>
                    f.params
                      ? navigation.navigate(f.route, f.params)
                      : navigation.navigate(f.route)
                  }
                  accessibilityRole="button">
                  {/* 图标改水印：去掉图标底色，大而淡垫在内容背后，
                      水平居中、垂直居中偏上，留边距不贴卡片边缘 */}
                  <View pointerEvents="none" style={styles.infoIconWatermark}>
                    <Icon3D name={f.icon3d} size={64} fixed />
                  </View>
                  <Text style={styles.infoTitle}>{f.title}</Text>
                  <Text style={styles.infoDesc}>{f.desc}</Text>
                </SurfaceCard>
              ))}
            </View>
          </Entrance>

          <Entrance index={4} screenKey="profile">
            <PillLabel style={styles.footerPill}>
              <Text style={styles.footer}>
                OnDevice Kit · 基于 PocketPal AI
              </Text>
            </PillLabel>
          </Entrance>
        </View>
      </ScrollView>
    );
  },
);

export default ProfileScreen;
