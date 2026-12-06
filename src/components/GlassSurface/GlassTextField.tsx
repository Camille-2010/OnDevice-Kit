import React from 'react';
import {StyleProp, StyleSheet, TextStyle, ViewStyle} from 'react-native';
import {TextInput, TextInputProps} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {solidCardMode, solidInsetBg, solidOutline} from '../../theme/cards';
import {SurfaceCard} from './GlassSurface';

/**
 * 玻璃文字框（输入框）。
 *
 * 与普通玻璃卡片的区别只有一处：**磨砂更重** ——
 *   · glassType="regular"（原生玻璃的「更磨砂」档，模糊半径更大）
 *   · tintOpacity 0.55（普通卡 0.40）—— 底色更实，壁纸花纹不会从字缝里透出来
 *
 * 文字是玻璃上信息密度最高的内容，糊得不够时背后的壁纸会和文字互相干扰，
 * 所以输入框单独用一档更重的参数，而不是跟卡片共用。
 *
 * ⚠️ cursorColor 必须显式给：玻璃模式下外层 SurfaceCard 会剥掉
 * TextInput 的默认背景，Paper 的光标色继承链断掉，不设就是透明/黑，
 * 用户看到的就是「能打字、找不到光标」。
 *
 * ⚠️ 外层 `style` 是玻璃容器样式（圆角/内边距/外边距），
 *    输入文字本身的样式走 `inputStyle`。
 *
 * ## 2026-11-06 修复：MIUIX 关磨砂后输入框「和背景连成一片」
 *
 * 根因：`SurfaceCard` 把「传了 tintOpacity / blur / tint / forceFrosted」
 * 当作**显式玻璃豁免**（注释里连输入框一起列进去了），所以关磨砂时
 * 输入框仍走玻璃路径：style 里的 backgroundColor 被剥掉、换成半透明
 * 磨砂色，压在同为浅色的外层实底卡片上，两层叠加后色差极小，又拿不到
 * 实底分支补的发丝描边 —— 用户看到的就是「分不清输入框在哪里」。
 *
 * 做法与 `ChatInput` 的实底输入框一致（项目既定方案）：
 *   1. 实底模式**撤掉所有显式玻璃 props**（tintOpacity / tint / blur /
 *      forceFrosted），让 SurfaceCard 的 explicitGlass=false → 回落实底分支；
 *   2. 在容器 style 上补 `solidInsetBg`（浅 #EFF1F6 / 深 #262A32，
 *      比卡片低一档）+ `solidOutline` 发丝描边，重建层级。
 * 保留 SurfaceCard 本身，不绕过它 —— 它对子节点的圆角注入等处理仍然生效。
 * 只影响输入框；AI 回答框、用户气泡、弹窗面板的磨砂效果一律不动。
 */
export const GlassTextField: React.FC<
  {
    style?: StyleProp<ViewStyle>;
    inputStyle?: StyleProp<TextStyle>;
    /** 原生玻璃类型：'regular' = 更磨砂（默认，已是输入框专用重磨砂档）。 */
    glassType?: 'clear' | 'regular';
    /**
     * 底色不透明度。默认 0.55（输入框本就比普通卡片更实）。
     * 调高 → 壁纸花纹更难从字缝里透出来，文字更清晰（视觉上「磨砂更强」）。
     */
    tintOpacity?: number;
    /**
     * 自定义玻璃色调。不传则用默认近白色（页面输入框用默认即可）；
     * 弹窗内（如添加助手 / 图像生成设置）传 dialogGlassTint 让输入框和面板
     * 同色系，避免输入框比面板更白、显得刺眼。
     */
    tint?: string;
    /**
     * 真实模糊（磨砂路径才生效；原生玻璃路径下 blur 被忽略）。
     * 用于「要求更糊」的输入框——背景被真正抹开，而不是只靠半透明底色。
     */
    blur?: boolean;
    blurAmount?: number;
    blurRounds?: number;
    /**
     * 强制走磨砂路径。**嵌在玻璃卡片里的输入框必须开**：原生
     * LiquidGlassView 在部分 ROM 的覆盖层里采样不到背景，会渲染成透明；
     * 磨砂路径不依赖抓屏，任何 ROM 都稳定，且 blur 才会真正生效。
     */
    forceFrosted?: boolean;
  } & Omit<TextInputProps, 'style' | 'mode'>
> = ({
  style,
  inputStyle,
  glassType = 'regular',
  tintOpacity = 0.55,
  tint,
  blur,
  blurAmount,
  blurRounds,
  forceFrosted,
  ...rest
}) => {
  const theme = useTheme();
  const solid = solidCardMode();

  // MIUIX 关磨砂（不透明磨砂板）：容器内嵌色阶 + 发丝描边。
  // backgroundColor 会被 SurfaceCard 的材质分支剥掉，所以真正的内嵌色
  // 通过下面 `tint={solidInsetBg(theme)}` 传给材质面；这里保留是为了
  // 兼容其它风格 / 早期路径，并让描边生效。
  const containerStyle: StyleProp<ViewStyle> = solid
    ? [
        style,
        {
          backgroundColor: solidInsetBg(theme),
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: solidOutline(theme),
        },
      ]
    : style;

  return (
    <SurfaceCard
      style={containerStyle}
      // 实底模式必须把这些全部撤掉：SurfaceCard 只要看到其中任意一个
      // 非 undefined，就判定为「显式玻璃」而继续走玻璃路径。
      glassType={solid ? undefined : glassType}
      tintOpacity={solid ? undefined : tintOpacity}
      // 关磨砂：内嵌色作为自定义色交给不透明磨砂板，输入框比卡片低一档；
      // 开磨砂 / 其它风格沿用调用方的 tint。
      tint={solid ? solidInsetBg(theme) : tint}
      blur={solid ? undefined : blur}
      blurAmount={blurAmount}
      blurRounds={blurRounds}
      forceFrosted={solid ? false : forceFrosted}
      // MIUIX 开磨砂：输入框走「薄材质」档（底更实、阴影/颗粒更轻），
      // 保证文字密度最高的控件仍然清晰；其它风格下这个 prop 不生效。
      materialLevel="thin">
      <TextInput
        mode="flat"
        underlineColor="transparent"
        activeUnderlineColor="transparent"
        cursorColor={theme.colors.primary}
        selectionColor={theme.colors.primary}
        style={[{backgroundColor: 'transparent'}, inputStyle]}
        {...rest}
      />
    </SurfaceCard>
  );
};
