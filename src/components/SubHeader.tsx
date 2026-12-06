import React, {useContext, type ReactNode} from 'react';
import {
  View,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
  type TextStyle,
} from 'react-native';
import {Text} from 'react-native-paper';
import LinearGradient from 'react-native-linear-gradient';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import Reanimated from 'react-native-reanimated';

import {BackButton} from './BackButton';
import {SceneExitContext} from './SceneEnterShell';
import {usePinnedTopBarStyle} from './PageFade';
import {useTheme} from '../hooks';
import {
  HEADER_EXTRA,
  HEADER_HEIGHT,
  HEADER_ICON_SIZE,
  HEADER_TITLE_SIZE,
  HEADER_TITLE_WEIGHT,
  headerBg,
  headerBottomRadius,
  headerTranslucent,
} from '../theme/cards';
import {SurfaceCard} from './GlassSurface';
import {GlassSheen} from './GlassSheen';
import {uiStore} from '../store';

export interface SubHeaderProps {
  title: string;
  /** 返回回调；不传就不渲染返回键 */
  onBack?: () => void;
  /** 标题右侧的额外内容（图标按钮、chips 等） */
  right?: ReactNode;
  /** 标题下方的一行说明文字 */
  subtitle?: string;
  /** 是否在底部画一条分隔线。默认 false —— 二级页通常靠间距分层 */
  divider?: boolean;
  /**
   * 顶栏固定在滚动容器外时传 true：归零 marginBottom。
   * 默认 false —— 顶栏在滚动容器内、跟着滚走的页面零变化。
   */
  pinned?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * 二级页面统一顶栏。
 *
 * 与主屏幕顶部栏（App.tsx 的 headerFor）和二级页内联 SubPageHeader
 * **完全同构**：同一个 SurfaceCard、同一套几何（高度 / 内边距 / 下圆角 /
 * 下间距）、同一个标题字号字重、同一段光效 —— 三者看起来是同一块顶栏，
 * 不会出现「二级页顶栏和主页不一样」。
 *
 * 液态玻璃风格下 SurfaceCard 自动渲染成真 AGSL 玻璃（其余风格自动回落成
 * 原来的实底，零视觉变化）。
 */
export const SubHeader: React.FC<SubHeaderProps> = ({
  title,
  onBack,
  right,
  subtitle,
  divider = false,
  pinned = false,
  style,
}) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  // 转场钉顶：整页浮起/下沉时顶栏反向抵消位移、钉在屏幕顶部，
  // 转场中顶部不再露出壁纸缝（壳外没有 Provider 时为 undefined，行为不变）。
  const topBarPin = usePinnedTopBarStyle();
  // Drawer 转场壳提供的退出动画：返回键先让整页逐渐淡出消失，结束后
  // 再执行页面自己的 onBack（路由 goBack / 页内切换都兼容；页内切换
  // 由 SceneEnterShell 自己把页面淡回来）。
  // 不在 Drawer 壳内时 context 为 null，行为不变。
  const sceneExit = useContext(SceneExitContext);
  const handleBack = onBack
    ? () => {
        if (sceneExit) {
          sceneExit.requestExit(onBack);
          return;
        }
        onBack();
      }
    : () => {};

  const titleStyle: TextStyle = {
    color: theme.colors.onSurface,
    fontSize: HEADER_TITLE_SIZE,
    fontWeight: HEADER_TITLE_WEIGHT,
    letterSpacing: 0.2,
  };

  return (
    <Reanimated.View style={topBarPin}>
      <SurfaceCard
        // 顶栏固定不动：静态磨砂（整页壁纸高斯模糊），不逐帧抓屏（分层混合）
        staticFrost
        style={[
          styles.header,
          {
            backgroundColor: headerTranslucent(theme, headerBg(theme)),
            height: HEADER_HEIGHT + insets.top + HEADER_EXTRA,
            paddingTop: insets.top,
            paddingBottom: HEADER_EXTRA,
            // 顶栏提到滚动容器外固定时，styles.header 的 marginBottom:10
            // 会变成顶栏与内容之间的永久缝隙、露出壁纸。固定页归零。
            // 用展开而非 `pinned ? 0 : undefined` —— 后者会把 undefined
            // 显式写进 style、覆盖掉 10，导致非固定页也丢掉边距。
            ...(pinned ? {marginBottom: 0} : {}),
            borderBottomLeftRadius: headerBottomRadius(),
            borderBottomRightRadius: headerBottomRadius(),
            borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0,
            borderBottomColor: theme.colors.outlineVariant,
          },
          style,
        ]}>
        {uiStore.sheenEffect ? (
          <>
            <View pointerEvents="none" style={styles.highlight}>
              <LinearGradient
                colors={
                  // 静态层降为环境底光：光带扫过时两层叠加不再爆亮
                  theme.dark
                    ? [
                        'rgba(248,250,252,0)',
                        'rgba(248,250,252,0.08)',
                        'rgba(248,250,252,0)',
                      ]
                    : [
                        'rgba(255,255,255,0)',
                        'rgba(255,255,255,0.16)',
                        'rgba(255,255,255,0)',
                      ]
                }
                start={{x: 0, y: 0}}
                end={{x: 1, y: 0}}
                style={StyleSheet.absoluteFill}
              />
            </View>
            <GlassSheen dark={theme.dark} />
          </>
        ) : null}
        {onBack ? (
          <BackButton onPress={handleBack} iconSize={HEADER_ICON_SIZE} />
        ) : null}
        <View style={styles.titleWrap}>
          <Text style={titleStyle} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text
              style={[styles.subtitle, {color: theme.colors.onSurfaceVariant}]}
              numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {right ? <View style={styles.right}>{right}</View> : null}
      </SurfaceCard>
    </Reanimated.View>
  );
};

const styles = StyleSheet.create({
  // 与主页顶栏一致：横排、整条铺满、底边两角磨圆、底部留 10 间距
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    marginBottom: 10,
    overflow: 'hidden',
  },
  // 光效高光带容器（与主页顶栏同款，需被 overflow:hidden 裁住）
  highlight: {
    ...StyleSheet.absoluteFillObject,
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
  },
  subtitle: {
    fontSize: 12,
    marginTop: 1,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
});

export default SubHeader;
