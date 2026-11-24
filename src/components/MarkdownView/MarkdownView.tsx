import {View} from 'react-native';
import React, {useMemo} from 'react';

import {marked} from 'marked';
import {RenderHTMLSource} from 'react-native-render-html';

marked.use({});

interface MarkdownViewProps {
  markdownText: string;
  maxMessageWidth: number;
  selectable?: boolean;
}

const isEmptyContent = (content: string): boolean => {
  return !content || content.trim() === '';
};

/**
 * 链接 scheme 白名单已统一到 `MarkdownProvider` 的
 * `renderersProps.a.onPress`（react-native-render-html v6 里 `onLinkPress`
 * 顶层 prop 已废弃、返回值被忽略，挂在这里等于没挂）。
 * 本组件只负责把 markdown 转成 HTML 并渲染，点击策略交给 provider。
 */
export const MarkdownView: React.FC<MarkdownViewProps> = React.memo(
  ({markdownText, maxMessageWidth}) => {
    const htmlContent = useMemo(
      () => marked(markdownText) as string,
      [markdownText],
    );
    const source = useMemo(() => ({html: htmlContent}), [htmlContent]);

    return (
      <View testID="markdown-content" style={{maxWidth: maxMessageWidth}}>
        {!isEmptyContent(markdownText) && (
          <RenderHTMLSource source={source} contentWidth={maxMessageWidth} />
        )}
      </View>
    );
  },
  (prevProps, nextProps) =>
    prevProps.markdownText === nextProps.markdownText &&
    prevProps.maxMessageWidth === nextProps.maxMessageWidth &&
    prevProps.selectable === nextProps.selectable,
);
