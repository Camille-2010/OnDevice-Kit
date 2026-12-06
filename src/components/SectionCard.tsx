import React, {type ReactNode} from 'react';
import {View, StyleSheet, type StyleProp, type ViewStyle} from 'react-native';

import {useTheme} from '../hooks';
import {cardBg, solidCardMode, solidOutline} from '../theme/cards';
import {miuixMaterialMode} from '../theme/frosted';
import {GlassSurface} from './GlassSurface';

export interface SectionCardProps {
  children: ReactNode;
  /** 卡片内边距，默认 14 */
  padding?: number;
  /** 圆角，默认跟随 theme.borders.default */
  radius?: number;
  /** 卡片背景，默认跟随主题；传 'transparent' 做纯分组容器 */
  background?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * 通用内容卡片。
 *
 * 2026-10-19 抽出：二级页面里的卡片圆角/内边距/背景各写各的
 * （有的 12 有的 16，有的用 surface 有的用 surfaceVariant），
 * 同一个页面里层级就分不清了。这里统一成一套 token。
 */
export const SectionCard: React.FC<SectionCardProps> = ({
  children,
  padding = 14,
  radius,
  background,
  style,
}) => {
  const theme = useTheme();
  const r = radius ?? theme.borders.default;
  const cardStyle = [
    styles.card,
    {
      backgroundColor: background ?? cardBg(theme),
      borderRadius: r,
      padding,
      /**
       * 实底模式（MIUIX 关磨砂，浅色深色通用）：页面底是近白 #FAF9FF，
       * 纯白卡片几乎没有对比，必须补一圈极淡轮廓才看得出卡片边界。
       * 显式传了 background 的分组容器不加（可能本来就是透明容器）。
       */
      ...(solidCardMode() && background === undefined
        ? {
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: solidOutline(theme),
          }
        : {}),
    },
    style,
  ];

  /**
   * MIUIX 两种材质态：内容卡也要吃到统一材质。
   * 之前这里是纯 View + 不透明 `cardBg`，在所有二级页面里都是「一块实色卡」，
   * 与首页的材质卡完全不同 —— 用户反馈「有的小卡片没有覆盖」。
   * 用 GlassSurface 只是为了走 miuixMaterialMode 的材质短路分支，
   * style/圆角/内边距原样透传，布局与普通 View 一致；
   * 其它风格仍走下面的 View，零变化。
   */
  if (miuixMaterialMode() && background === undefined) {
    return (
      <GlassSurface style={cardStyle} radius={r} materialLevel="regular">
        {children}
      </GlassSurface>
    );
  }

  return <View style={cardStyle}>{children}</View>;
};

const styles = StyleSheet.create({
  card: {
    // 卡片之间的统一间距；页面想更紧凑/更松散时用 style 覆盖 marginBottom
    marginBottom: 12,
  },
});

export default SectionCard;
