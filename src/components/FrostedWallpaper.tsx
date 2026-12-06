import React from 'react';
import {
  ImageBackground,
  ImageSourcePropType,
  StyleSheet,
  View,
} from 'react-native';
import {observer} from 'mobx-react';

import {useTheme} from '../hooks';
import {wallpaperScrim} from '../theme/cards';
import {frostedVibrancy, frostedWallpaperBlurRadius} from '../theme/frosted';

/**
 * 全局共享壁纸层 —— 方案 A 的「1」。
 *
 * App 根层、Drawer 的 `screenLayout`、转场时的 `renderSceneBackdrop` 三处
 * 都用同一个组件渲染同一张图，视觉上完全重合。以前是**每张卡片各自**
 * 建一个原生 BlurView 抓屏模糊（N 次全屏软件光栅化），现在实时抓屏已
 * 全部移除、壁纸默认**清晰原样呈现**（用户要求「能正常看到壁纸」）；
 * 仅当 `blurRadius > 0`（可选，建议 4~8）才在静态图上做一次轻微柔化，
 * Fresco 按 `source + postprocessor` 缓存，切页 / 滚动都不会重算。
 *
 * ⚠️ 其它风格（液态玻璃 / 标准 / MIUIX 关磨砂）下 `blurRadius` 完全不传、
 * vibrancy 层不渲染，渲染出的节点与改动前逐字一致 —— 这是「只重做
 * MIUIX 开磨砂这一支」的保证。
 */
export const FrostedWallpaper: React.FC<{source: ImageSourcePropType}> =
  observer(({source}) => {
    const theme = useTheme();
    const blur = frostedWallpaperBlurRadius();
    const vibrancy = frostedVibrancy(theme);

    return (
      <>
        <ImageBackground
          source={source}
          resizeMode="cover"
          style={StyleSheet.absoluteFill}
          {...(blur > 0 ? {blurRadius: blur} : {})}
        />
        {/* 极淡冷色膜：近似 HyperOS 的 saturate(1.6) 提饱和，不额外抓屏 */}
        {vibrancy ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, {backgroundColor: vibrancy}]}
          />
        ) : null}
        {/* 原有蒙版：压一点壁纸锐度，深色文字才读得清（保持原值） */}
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {backgroundColor: wallpaperScrim(theme)},
          ]}
        />
      </>
    );
  });
