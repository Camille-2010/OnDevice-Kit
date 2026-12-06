import React, {useMemo} from 'react';

import {
  RenderHTMLConfigProvider,
  TRenderEngineProvider,
  defaultSystemFonts,
} from 'react-native-render-html';

import {useTheme} from '../../hooks';
import {openExternalUrl} from '../../utils/externalUrl';

import {CodeRenderer} from './CodeRenderer';
import {SafeImageRenderer} from './SafeImageRenderer';
import {createTagsStyles} from './styles';
import {tableHTMLElementModels, tableRenderers} from './TableRenderers';

/**
 * Hosts the heavy parts of react-native-render-html once for the app:
 *
 * - `TRenderEngineProvider` owns the parser + style engine
 *   (tagsStyles, customHTMLElementModels, systemFonts). Rebuilds only
 *   when theme changes — NOT on every token during streaming.
 * - `RenderHTMLConfigProvider` owns the per-tag renderer overrides and
 *   default text props. Stable across the app lifetime.
 *
 * Components that render markdown should sit under this provider and
 * use `<RenderHTMLSource>` (lightweight, per-instance) instead of the
 * combined `<RenderHTML>` — which would mount its own engine + config
 * on every render and trigger the library's "costly tree rerenders"
 * warning during streaming.
 *
 * See https://stackoverflow.com/a/68966121 — the maintainer's canonical
 * guidance on splitting providers from sources.
 */

// Module-level constants — never change → never invalidate the engine.
const SYSTEM_FONTS = defaultSystemFonts;
// 长按复制走 ChatView 的 Pressable.onLongPress → 操作菜单（复制/重新生成/编辑）。
// 文字若设为可选中（selectable:true），长按会被系统文本选择手势吞掉，
// 操作菜单就永远弹不出来、长按复制随之失效。因此这里保持不可选中，
// 全文复制交给菜单的 Copy 项。若以后想要「局部选取复制」，需要换一套
// 不与长按菜单冲突的方案（例如独立的选取模式），不能靠 selectable 硬开。
const DEFAULT_TEXT_PROPS = {
  selectable: false,
  userSelect: 'none' as const,
};

// Renderer map at module scope so its identity is stable across every
// render of MarkdownProvider (the library's useProfiler warns when this
// reference changes between renders). Component functions inside the
// map can still call hooks — they're rendered as part of the React tree,
// not stored as data.
const renderers = {
  code: (props: any) => <CodeRenderer {...props} />,
  img: SafeImageRenderer,
  ...tableRenderers,
};

/**
 * 链接点击的**真正**入口。
 *
 * ⚠️ react-native-render-html v6 已废弃 `onLinkPress` 顶层 prop（库会打
 * `outdatedOnLinkPressProp` 警告，release 包连警告都不打），那个 prop 的
 * 返回值被完全忽略——之前挂在它上面的 scheme 白名单因此是死代码，
 * `<a href="intent://…">` / `file://` 仍会被库默认实现交给
 * `Linking.openURL` 原样拉起。
 *
 * 模型回复是不可信输入（OWASP LLM05），所以这里接管 `a` 标签的点击，
 * 统一走 `openExternalUrl`：只放行 http / https / mailto / tel，
 * intent / file / content / javascript 等一律拒绝。
 *
 * 模块级常量：引用保持不变，避免 useProfiler 报 renderersProps 抖动。
 */
const RENDERERS_PROPS = {
  a: {
    onPress: (_event: unknown, href: string) => {
      void openExternalUrl(href);
    },
  },
};

/**
 * 不渲染的标签白名单——模型 / 第三方 Pal 的回复是不可信输入。
 *
 * `marked` 不做净化（v16 已移除 sanitize），原始 HTML 会原样透传给
 * react-native-render-html。若不拦截，一条回复里塞
 * `<iframe>` / `<video>` / `<object>` 就会被渲染。
 *
 * `ignoredDomTags` 会连同子节点一起丢弃，所以脚本文本也不会漏成正文。
 * 保留 a / code / pre / table 等纯排版标签，文本类 Markdown 渲染效果不变。
 *
 * ⚠️ `img` **不在**这个列表里，但也不是走库自带的默认渲染器：它由
 * `SafeImageRenderer` 接管，只放行公网 `https:` 的地址（详见该文件）。
 * 这样正文可以显示正常的网络图片，而模型输出无法让客户端去请求
 * `http:` / `data:` / 内网 IP（跟踪像素或局域网探测）。
 * `picture` / `source` / `video` 仍然整体丢弃：它们属于“多源适配图片”
 * 与媒体播放，聊天里用不到，且 `<source srcset>` 能绕过单点 URL 检查。
 */
const IGNORED_TAGS: string[] = [
  'script',
  'style',
  'link',
  'meta',
  'base',
  'iframe',
  'frame',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'picture',
  'source',
  'video',
  'audio',
  'track',
  'svg',
  'math',
];

export const MarkdownProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const theme = useTheme();
  const tagsStyles = useMemo(() => createTagsStyles(theme), [theme]);

  return (
    <TRenderEngineProvider
      tagsStyles={tagsStyles}
      ignoredDomTags={IGNORED_TAGS}
      customHTMLElementModels={tableHTMLElementModels}
      systemFonts={SYSTEM_FONTS}>
      <RenderHTMLConfigProvider
        defaultTextProps={DEFAULT_TEXT_PROPS}
        renderersProps={RENDERERS_PROPS}
        renderers={renderers}>
        {children}
      </RenderHTMLConfigProvider>
    </TRenderEngineProvider>
  );
};
