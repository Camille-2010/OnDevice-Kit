import {Theme} from '../../utils/types';

/**
 * 正文内嵌图的容器样式。
 *
 * 只做“圆角 + 裁切 + 底色”，刻意不加 elevation / 绝对定位 / 动画层：
 * 在 HyperOS 上，`elevation` + `overflow:'hidden'` + 原生 Image 的组合
 * 在状态切换重渲染时会把图片刷成容器底色（白块）。正文图会随消息流
 * 反复重渲染，必须保持结构朴素。
 */
export const createSafeImageStyles = (theme: Theme) => ({
  frame: {
    alignSelf: 'flex-start' as const,
    maxWidth: '100%' as const,
    marginVertical: 6,
    borderRadius: 14,
    overflow: 'hidden' as const,
    backgroundColor: theme.colors.surfaceContainerHigh,
  },
});
