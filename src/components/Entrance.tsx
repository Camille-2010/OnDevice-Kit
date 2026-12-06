import React from 'react';
import {StyleProp, View, ViewStyle} from 'react-native';

/**
 * 页面内容区块容器（**静态**）。
 *
 * ## 2026-11-06 改动：区块级入场动画已移除
 *
 * 之前每个区块各建一个 Reanimated 节点，按 index 错峰 18ms 依次上浮：
 *   · `MAX_ANIMATED_INDEX=6` 之后的区块直接静态 → 前 7 个动、后面全不动，
 *     视觉上一段一段蹦出来，就是用户说的「一卡一卡」；
 *   · `ScreenActiveProviderDeferred` 延迟两帧激活 → 页面先静态出现再突然开动；
 *   · 切页时几十个动画节点一起 start，和布局抢线程。
 *
 * 现在改为**页面级统一转场**（见 `PageFade.tsx`）：整页只有一条进度轨道，
 * 所有卡片一起「淡化 + 上浮到标准位置 → 完全显示」，退出时一起渐隐。
 * 节奏连续、没有断层，且半透明层只有一块（不会触发 HWUI 的离屏合成掉帧）。
 * 打开与退出对所有页面生效，不再依赖 `screenKey` 分桶重播。
 *
 * ## 兼容性
 *
 * Props 与旧版完全一致（`index / offset / duration / floor / screenKey`），
 * 111 处调用点无需改动；这些参数现在只是**被接受但不再参与动画**。
 * `style` 仍然包一层 `View`，保持原有布局层级（HomeScreen 的 bannerWrap
 * 依赖它）。`MOTION_ENABLED` 的开关由页面级 `usePageFade` 统一处理。
 */

interface Props {
  /** @deprecated 兼容保留：区块级错峰已废弃，统一由页面级转场驱动。 */
  index?: number;
  /** @deprecated 兼容保留 */
  offset?: number;
  /** @deprecated 兼容保留 */
  duration?: number;
  /** @deprecated 兼容保留 */
  floor?: number;
  /** @deprecated 兼容保留：不再按页分桶重播。 */
  screenKey?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

export const Entrance: React.FC<Props> = ({style, children}) => (
  <View style={style}>{children}</View>
);
