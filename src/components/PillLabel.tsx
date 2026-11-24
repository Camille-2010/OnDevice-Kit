import React from 'react';
import {StyleSheet, View, ViewStyle} from 'react-native';
import {observer} from 'mobx-react';

import {useTheme} from '../hooks';
import {uiStore} from '../store';
import {pillSolidBg} from '../theme/cards';
import {miuixMaterialMode} from '../theme/frosted';
import {GlassSurface} from './GlassSurface';

/**
 * 胶囊标签：在「没有卡片底、直接浮在壁纸上的小字」背后垫一层**液态玻璃**胶囊，
 * 让浮空小字（小节标题、标签等）在花哨壁纸上也能看清，不抢内容。
 *
 * 和页面大卡片一样走真·液态玻璃（AGSL / 磨砂降级），不透明度比大卡片
 * （wallpaper 模式 ~0.26）「稍微高一点点」，所以看起来是更实一点的小胶囊。
 * 玻璃会自动按系统版本降级（Android 13+ 原生玻璃，以下磨砂），无需调用方关心。
 */
interface Props {
  children: React.ReactNode;
  style?: ViewStyle | ViewStyle[];
  /** 档位：soft 默认（略实于卡片）；strong 更实一点（如激活态标签） */
  opacity?: 'soft' | 'strong';
  /** 背后是什么：默认壁纸（页面都铺了壁纸） */
  backdrop?: 'wallpaper' | 'solid';
  /** 圆角；默认 16（大胶囊）。小 chip 传 ~12 即满圆角 */
  radius?: number;
  /**
   * 玻璃色调（十六进制），如 '#10B981' 绿 / '#3B82F6' 蓝。
   * 不传则默认中性灰。用于按类别上色的类型胶囊（图像=绿、文本=蓝…）。
   */
  tint?: string;
  /** 边缘高光描边宽度（玻璃叠玻璃时加大以区分层级） */
  rimWidth?: number;
  /**
   * 自定义色调浓度（0~1），覆盖 opacity 档位（soft 0.40 / strong 0.52）。
   * 用于低浓度色胶囊（如红色警告 0.12）。
   */
  tintOpacity?: number;
}

export const PillLabel: React.FC<Props> = observer(
  ({
    children,
    style,
    opacity = 'soft',
    backdrop = 'wallpaper',
    radius = 16,
    rimWidth,
    tintOpacity: tintOpacityProp,
    tint,
  }) => {
    const theme = useTheme();
    // 大卡片 wallpaper 模式 alpha=0.26；这里 0.40 / 0.52 稍微高一点点。
    const tintOpacity = tintOpacityProp ?? (opacity === 'strong' ? 0.52 : 0.4);
    const border = theme.dark
      ? 'rgba(255,255,255,0.12)'
      : 'rgba(11,12,17,0.10)';
    // MIUIX：小标题/胶囊与卡片一样走磨砂色（forceFrosted），否则会是原生玻璃、
    // 和磨砂卡片不一致（用户反馈「有的小标题不是磨砂」）。
    const forceFrosted = uiStore.themeStyle === 'rounded';

    /**
     * 非 MIUIX 的实底模式（浅色深色通用）：小标题胶囊改不透明实底。
     * 玻璃层是半透明的，只补 backgroundColor 没用（会被玻璃 tint 盖掉），
     * 必须整块绕开玻璃。液态玻璃 / 标准 两种风格完全不变。
     *
     * ⚠️ MIUIX 关磨砂**不绕开**：它现在就是「不透明磨砂板」材质，
     * 小胶囊必须和卡片同源同观感（用户要求「都覆盖」）。
     */
    const solidBg = pillSolidBg(theme, tint, tintOpacity);
    if (solidBg !== null && !miuixMaterialMode()) {
      return (
        <View
          style={[
            styles.pill,
            {
              borderColor: border,
              backgroundColor: solidBg,
              borderRadius: radius,
            },
            style,
          ]}>
          {children}
        </View>
      );
    }

    return (
      <GlassSurface
        // 小标题胶囊固定不动：静态磨砂（整页壁纸高斯模糊），不逐帧抓屏（分层混合）
        staticFrost
        style={[styles.pill, {borderColor: border}, style]}
        radius={radius}
        backdrop={backdrop}
        // 关磨砂时把淡彩/纯白实底色作为自定义色交给材质面，
        // 保证小胶囊仍与卡片拉开层次；开磨砂沿用原来的 tint。
        tint={solidBg ?? tint}
        tintOpacity={tintOpacity}
        rimWidth={rimWidth}
        forceFrosted={forceFrosted}
        // ⚠️ 小标题胶囊是**直接调 GlassSurface**（不经 SurfaceCard），
        // 不传 materialLevel 就拿不到材质标记，会一直用老磨砂路径 ——
        // 这就是用户反馈「有的小卡片小标题没有覆盖」的原因。
        // thin = 小胶囊用最轻一档材质，与页面大卡片同源同观感。
        materialLevel="thin">
        {children}
      </GlassSurface>
    );
  },
);

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    // 极细描边增强胶囊轮廓（不透明度很低，不影响通透感）
    borderWidth: StyleSheet.hairlineWidth,
  },
});
