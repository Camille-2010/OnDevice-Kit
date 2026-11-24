import {View} from 'react-native';
import React, {useMemo} from 'react';

import {IMGElement, useIMGElementProps} from 'react-native-render-html';
import type {
  CustomBlockRenderer,
  InternalRendererProps,
} from 'react-native-render-html';
import type {TBlock} from '@native-html/transient-render-engine';

import {useTheme} from '../../hooks';
import {isSafeInlineImageUrl} from '../../utils/inlineImage';
import {createSafeImageStyles} from './safeImageStyles';

/**
 * 正文内嵌图的安全渲染器。
 *
 * 模型 / 第三方 Pal 的回复是不可信输入，`marked` 不做净化（v16 已移除
 * sanitize），原始 `<img>` 会原样交给渲染引擎。所以这里不把 `img` 交给
 * 库的默认渲染器，而是先过一遍 `isSafeInlineImageUrl`：
 *
 * - 只放行公网 `https:`（详见 `src/utils/inlineImage.ts` 的规则）
 * - 不放行的图**静默丢弃**（返回 null），alt 文本也不渲染，避免一条
 *   回复靠 alt 塞进大段文字
 *
 * 与 `MarkdownProvider` 的关系：`img` 已从 `ignoredDomTags` 里移出，
 * 改由本渲染器接管；`picture` / `source` / `video` 仍整体丢弃。
 */

/**
 * 真正负责绘制的一层。拆成独立组件是为了让 `useIMGElementProps`
 * （内部有 hook）在没有条件分支的位置调用 —— 是否渲染由外层判定。
 */
const SafeImageBody: React.FC<InternalRendererProps<TBlock>> = props => {
  const theme = useTheme();
  const styles = useMemo(() => createSafeImageStyles(theme), [theme]);
  const imgProps = useIMGElementProps(props);

  return (
    <View style={styles.frame} testID="markdown-inline-image">
      <IMGElement {...imgProps} />
    </View>
  );
};

export const SafeImageRenderer: CustomBlockRenderer = props => {
  if (!isSafeInlineImageUrl(props.tnode.attributes.src)) {
    return null;
  }
  return <SafeImageBody {...props} />;
};
