import {Dimensions} from 'react-native';

import {Theme} from '../utils/types';
import {uiStore} from '../store';
import {FROSTED, frostedMode} from './frosted';

// 全应用统一 BAVoice / MIUIX 风格：
//   - 页面底：近白（浅色 #FAF9FF）
//   - 卡片：浅灰（theme.colors.surface），无边框、无阴影
//   - 小节标题：蓝色竖杠 + 深色粗体字
export const CARD_RADIUS = 18;

/** 强调色：跟随「关键色」设置，未设置时用默认那套蓝 */
export const sectionAccent = (): string => uiStore.keyColor ?? '#297CF2';

/**
 * 模块圆角：跟随「界面风格」设置
 *   - MIUIX（HyperOS）：18，大圆角浅灰模块
 *   - 标准（Material）：12，收敛的标准 Material 圆角
 */
export const cardRadius = (): number =>
  uiStore.themeStyle === 'standard' ? 12 : CARD_RADIUS;

/**
 * 悬浮胶囊栏圆角，跟随界面风格。
 * 半径直接由胶囊栏高度推导（高 ÷ 2），两端永远是完整半圆 —— 也就是最圆的胶囊形。
 * 这样以后调胖瘦只需要改 PILL_BAR_HEIGHT 一个数，圆角会自动跟上，
 * 不会再出现「高度改了、半径还写死」导致两端变方的问题。
 * 标准（Material）风格下不做胶囊，用 12 的常规圆角。
 */
export const pillRadius = (): number =>
  uiStore.themeStyle === 'standard' ? 12 : PILL_BAR_HEIGHT / 2;

/* ------------------------------------------------------------------
 * 横向尺寸：按屏宽等比推导，不能写死
 * ------------------------------------------------------------------
 * 之前左右边距全是固定 dp（胶囊栏 40），那些数字是照着某机型
 * （720x1600 / 320dpi = 360dp 宽）调的。搬到 411dp 宽的机器上（如
 * 1440x3200 / 560dpi）占屏比例就变了，看起来就是「错位」—— 实际是
 * 横向留白没跟着屏宽走。
 *
 * 所以下面统一按「基准 360dp」折算：360dp 屏上算出来还是原来的数，
 * 宽屏上按比例放大，两台机器观感一致。
 * ------------------------------------------------------------------ */

/** 基准设计宽度（dp）。360 = 常见窄屏，数值与旧版写死值保持一致 */
const BASE_WIDTH = 360;

/** 当前屏宽（dp），取竖屏短边，横竖屏切换时自动跟随 */
const screenWidthDp = (): number => {
  const {width, height} = Dimensions.get('window');
  return Math.min(width, height);
};

/**
 * 把「按360dp 设计出来的固定值」换算成当前屏宽下的值。
 * 屏宽 ≥ 基准时按比例放大，但设上限 1.15 —— 不然平板/折叠屏上会拉得太夸张。
 */
const scaleX = (designDp: number): number =>
  Math.min(designDp * (screenWidthDp() / BASE_WIDTH), designDp * 1.15);

/** 胶囊栏左右外边距（屏宽的 ~11%，360dp 屏上 = 40） */
export const PILL_BAR_SIDE = scaleX(40);
/** 胶囊栏离屏幕底部的距离 */
export const PILL_BAR_BOTTOM = 36;
/** 胶囊栏固定高度（只影响「胖瘦」，左右两端由 PILL_BAR_SIDE 决定） */
export const PILL_BAR_HEIGHT = 64;

/**
 * 「添加模型」按钮：宽度、离屏幕右侧的距离、与胶囊栏之间的间距。
 * 高度不在这里定 —— 它跟胶囊栏共用 PILL_BAR_HEIGHT，保证两者上下沿严格对齐。
 */
export const ADD_BUTTON_SIZE = 56;
export const ADD_BUTTON_SIDE = scaleX(24);
export const ADD_BUTTON_GAP = 12;

/* ------------------------------------------------------------------
 * 顶部栏（页面标题栏）统一尺寸
 * 主屏幕顶部栏与设置页（含所有二级页）顶部栏共用这几个值，
 * 保证两边完全一致、不会各改各的而走样。
 * ------------------------------------------------------------------ */

/** 顶部栏内容区基准高度（不含系统状态栏那一段） */
export const HEADER_HEIGHT = 56;

/**
 * 顶部栏额外向下加长的部分：只加长下半段，文字与图标位置不变。
 *
 * 2026-12-04：14 → 11 → 9，全局顶栏累计缩小 5dp（用户要求「稍微往小缩」）。
 * 所有页面的顶栏高度都是 `HEADER_HEIGHT + insets.top + HEADER_EXTRA`，
 * paddingBottom 也用它，所以改这一处即可全体生效；内容区（56dp）和
 * paddingTop（状态栏高度）都不变 → 标题/图标位置完全不变，只是底部留白变少。
 */
export const HEADER_EXTRA = 9;

/**
 * 「实底模式」：MIUIX 风格 + 关闭「磨砂」。
 *
 * **浅色和深色都生效**（用户明确要求深色下也一样）。深色下不是铺纯白，
 * 而是同样「撤掉玻璃、回落到不透明实底」，只是底色换成深色面 ——
 * 强行铺纯白会让 onSurface 浅色字完全读不出来。
 *
 * 为什么单独抽一个判定：磨砂开关只在 MIUIX 下可用，而全项目卡片底色
 * 散落在 cardBg / headerBg / 各页 styles.ts，各处各写判断迟早漏页。
 * 统一收口，风格 + 开关任一变化都一起跟随。
 */
export const solidCardMode = (): boolean =>
  uiStore.themeStyle === 'rounded' && !uiStore.frosted;

/** 实底模式 + 浅色：需要铺纯白的场景用它 */
export const plainWhiteCard = (theme: Theme): boolean =>
  solidCardMode() && !theme.dark;

/**
 * 页面根容器是否透明、让全局壁纸透上来。
 *
 * App 根层 + Drawer `screenLayout` 铺的是同一张壁纸，首页 / 设置页的
 * 根容器都是 `transparent`；唯独对话页 `ChatView` 在非液态玻璃下用
 * `activePal` 主题色 / `theme.colors.background` 实底把壁纸整片盖住 ——
 * 用户反馈「在对话页面进行对话时不能正常显示背景」。
 *
 * 液态玻璃一直透明；实底模式（MIUIX 关磨砂）也要透明，和其它页面一致。
 *
 * ⚠️ 2026-11-06 磨砂重做：**MIUIX 开磨砂也必须透明**。之前这里返回 false，
 * 对话页 `ChatView` 用 `activePal` / `theme.colors.background` 实底把壁纸整片
 * 盖住 → 背景是纯色，而「糊纯色」等于没糊，最主要的使用场景（聊天页）
 * 磨砂其实是失效的。改成透明后，对话页透出根层那张共享模糊壁纸，
 * 卡片材质才真正落在有纹理的底上。标准风格保持原样（不动其他风格）。
 */
export const pageShowsWallpaper = (): boolean =>
  uiStore.themeStyle === 'liquid-glass' || solidCardMode() || frostedMode();

/**
 * 顶部栏底色：整条铺满状态栏区域。
 *
 * 刻意与 cardBg() 拉开**一档**层次：
 *   · 浅色：卡片纯白 #FFFFFF，顶栏保持浅灰 #F1F2F7；
 *   · 深色：卡片 #1C2027，顶栏压到 #161A20（比卡片暗）。
 * 顶栏不是「卡片」。留出色差，顶栏上的圆角模块按钮才有边界、
 * 不会融进顶栏看不出形状。
 */
export const headerBg = (theme: Theme): string =>
  solidCardMode() && theme.dark ? '#161A20' : theme.colors.surface;

/**
 * 磨砂（毛玻璃）模式下，顶栏与卡片共用的统一半透明色。
 * 与首页卡片的磨砂底色完全一致（0.62 alpha），保证「顶栏 = 底卡」同透明。
 *
 * 2026-11-06：alpha 收口到 `FROSTED.tint.headerAlpha`（**值仍是 0.62**，
 * 零视觉变化），让 MIUIX 磨砂这一支的观感参数只有一个来源。
 */
export const frostedSurface = (theme: Theme): string => {
  const a = FROSTED.tint.headerAlpha;
  return theme.dark ? `rgba(28, 28, 32, ${a})` : `rgba(255, 255, 255, ${a})`;
};

/** 顶部栏标题字（主标题统一用这套字重字号） */
export const HEADER_TITLE_SIZE = 23;
export const HEADER_TITLE_WEIGHT = '800' as const;

/** 顶部栏左右「模块」按钮尺寸：主屏幕的设置/侧边栏按钮、二级页返回按钮共用 */
export const HEADER_MODULE_SIZE = 46;
/** 上面这些模块按钮里的图标大小 */
export const HEADER_ICON_SIZE = 24;

/**
 * 顶部栏左右「模块」按钮的圆角：跟随「界面风格」
 *   - MIUIX：13，圆角方块
 *   - 标准（Material）：8，更收敛
 *   - 实底模式：16 —— 按钮变成纯白/亮色实底后，13 在 46×46 上看起来
 *     就是一块「白色小方格」；给足圆角才像 MIUIX 的模块化按钮。
 */
export const headerModuleRadius = (): number => {
  if (uiStore.themeStyle === 'standard') {
    return 8;
  }
  return solidCardMode() ? 16 : 13;
};

/**
 * 顶部栏底部两个角的圆角：跟随「界面风格」
 *   - MIUIX（rounded）和液态玻璃：20，条子像一块圆角模块盖下来
 *   - 标准（standard）：0，直角
 * 主屏幕、设置页（含二级页）、对话二级页都用这一个值，保证一致。
 *
 * ⚠️ 这里判断的是「是不是 standard」而不是「是不是 rounded」——
 * 液态玻璃风格的几何必须与 MIUIX **完全一致**（玻璃只改表面质感，不改尺寸），
 * 如果写成 `=== 'rounded' ? 20 : 0`，选液态玻璃时顶栏会变成直角，就和 MIUIX 不一样了。
 */
export const headerBottomRadius = (): number =>
  uiStore.themeStyle === 'standard' ? 0 : 20;

/**
 * 卡片底色（全应用唯一入口：`flatCard` / `SectionCard` / 各页 styles 都走这里）。
 *
 * MIUIX + 关磨砂 + 浅色 → 纯白 `#FFFFFF`；其余情况维持主题原有的
 * 浅灰面 / 深色面，零视觉变化。
 */
export const cardBg = (theme: Theme): string =>
  plainWhiteCard(theme) ? '#FFFFFF' : theme.colors.surface;

/* ------------------------------------------------------------------
 * 实底模式的「层次色阶」
 * ------------------------------------------------------------------
 * 液态玻璃模式靠 rim 高光描边 + 半透明叠层区分层级；实底模式把这些
 * 全撤了，而页面底本身是近白 #FAF9FF，纯白卡片铺上去几乎没有对比，
 * 纯白输入框再压在纯白卡片上就彻底糊成一片（用户反馈「背景和输入框
 * 糊在一起」）。所以实底模式必须靠**色阶 + 极淡描边**重建层级：
 *
 *            浅色                     深色
 *  页面底    #FAF9FF                  #0F1115
 *  顶栏      #F1F2F7                  #161A20   ← 见 headerBg
 *  卡片      #FFFFFF                  #1C2027   ← 见 cardBg
 *  内嵌块    #EFF1F6                  #262A32   ← 输入框 / 卡片内次级面
 *  顶栏按钮  #FFFFFF + 描边           #2A303A + 描边
 * ------------------------------------------------------------------ */

/** 内嵌块底色：输入框、卡片内次级面。比卡片低一档，专门用来拉开边界 */
export const solidInsetBg = (theme: Theme): string =>
  theme.dark ? '#262A32' : '#EFF1F6';

/** 实底模式极淡描边：给纯白/深色实底画出模块轮廓，不发灰、不抢内容 */
export const solidOutline = (theme: Theme): string =>
  theme.dark ? 'rgba(255,255,255,0.11)' : 'rgba(11,12,17,0.09)';

/** 顶栏圆角模块按钮底色：比顶栏亮一档，避免「白方块贴灰顶栏」的突兀感 */
export const solidModuleBg = (theme: Theme): string =>
  theme.dark ? '#2A303A' : '#FFFFFF';

/**
 * 把彩色 tint 按 amount 混进**不透明底色**，得到不透明的淡彩实底。
 * 浅色混白、深色混深灰，彩色语义在两种主题下都保留。
 * 半透明 rgba 铺在壁纸上仍会透出背景，用户要的是实底，所以必须直接
 * 算出混合后的 RGB，而不是继续用 alpha 叠一层。
 */
const mixOn = (baseHex: string, tintHex: string, amount: number): string => {
  const parse = (hex: string): [number, number, number] => {
    const h = hex.replace('#', '');
    const full =
      h.length === 3
        ? h
            .split('')
            .map(c => c + c)
            .join('')
        : h;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ];
  };
  const [r, g, b] = parse(tintHex);
  const [br, bg, bb] = parse(baseHex);
  if ([r, g, b, br, bg, bb].some(Number.isNaN)) {
    return baseHex;
  }
  const a = Math.min(1, Math.max(0, amount));
  const ch = (c: number, base: number) => Math.round(c * a + base * (1 - a));
  return `rgb(${ch(r, br)}, ${ch(g, bg)}, ${ch(b, bb)})`;
};

/**
 * 小标题 / 胶囊栏 / 状态标签的底色（实底模式专用，浅色深色都生效）。
 *
 * 返回 null = 当前不是实底模式，调用方走原来的玻璃渲染，零视觉变化。
 * 返回色值 = 一律**不透明**：
 *   · 无 tint → 浅色纯白 / 深色 #262A32（比卡片亮一档，能看出是浮起的胶囊）
 *   · 有 tint → 淡彩实底，保留彩色语义（用户偏好彩色模块化标识）
 * tintOpacity 沿用玻璃路径的 0.45 全局系数，让淡彩浓度和之前接近。
 */
export const pillSolidBg = (
  theme: Theme,
  tint?: string,
  tintOpacity?: number,
): string | null => {
  if (!solidCardMode()) {
    return null;
  }
  const base = theme.dark ? '#262A32' : '#FFFFFF';
  if (!tint) {
    return base;
  }
  return mixOn(base, tint, (tintOpacity ?? 0.4) * 0.45);
};

/**
 * 弹窗（Modal）专用玻璃色调。
 *
 * 历史：曾用过近白 #F1F2F7（太亮，像白纸）→ 又压成 #E3E6EC 中性灰（用户反馈
 * 「磨砂有点太暗」）。现在取两者之间偏亮的中性色 #EEF1F6：既不泛白，也不会
 * 把整块面板压成灰板；配合更低的 tintOpacity，让背后的模糊层透出来。
 */
export const dialogGlassTint = (theme: Theme): string =>
  theme.dark ? '#343943' : '#EEF1F6';

/**
 * 玻璃（液态玻璃 / 磨砂）色调。
 *
 * alpha 就是「不透明度」：0.25 = 通透 75%。
 * 壁纸现在铺到了每一个页面，所以两档几乎一致（0.25 / 0.26）；
 * 之前 0.45 的白叠在浅色底上会显得惨白。
 */
export const glassTint = (
  theme: Theme,
  backdrop: 'wallpaper' | 'solid' = 'solid',
): string => {
  const a = backdrop === 'wallpaper' ? 0.28 : 0.38;
  // 中性灰（MIUIX 卡片面）而不是纯白：浅色壁纸下纯白会泛白刺眼
  return theme.dark ? `rgba(28, 32, 39, ${a})` : `rgba(241, 242, 247, ${a})`;
};

/**
 * 导航顶栏的底色。
 *
 * 液态玻璃风格下用半透明（透出根层壁纸，近似磨砂玻璃）；
 * 其他风格保持原来的实底，零视觉变化。
 *
 * ⚠️ 顶栏**不能**直接放真玻璃视图：顶栏在 scene 之上，而壁纸在 scene 内，
 * 玻璃采样不到背景就会渲染成一片空白亮白。
 */
export const headerTranslucent = (
  theme: Theme,
  /** 非玻璃风格下的回落色（各顶栏原本的实底，保证 MIUIX/标准 零视觉变化） */
  base: string = theme.colors.background,
): string => {
  if (uiStore.themeStyle === 'liquid-glass') {
    return theme.dark ? 'rgba(28, 32, 39, 0.30)' : 'rgba(241, 242, 247, 0.40)';
  }
  // 2026-11-15 修复：MIUIX + 磨砂开启时，顶栏与磨砂卡片同透明
  // （frostedSurface，和首页顶栏的既有处理一致）——原来这里直接回落
  // headerBg 实底，导致对话/生成图片等子页顶栏是一片不透明白。
  if (uiStore.themeStyle === 'rounded' && uiStore.frosted) {
    return frostedSurface(theme);
  }
  return base;
};

/**
 * 壁纸蒙版：铺在壁纸上、内容下面的一层极淡的膜。
 *
 * 作用：壁纸是彩色插画，直接在上面放深色文字（比如「推荐模型」、空状态说明）
 * 会糊成一片。加一层和文字方向相反的淡色膜把对比度拉回来：
 *   · 浅色主题 → 极淡的白（提亮底，深色字更清楚）
 *   · 深色主题 → 极淡的黑（压暗底，浅色字更清楚）
 * 数值刻意压得很低（0.22），壁纸的图案和颜色依然清楚可见。
 */
export const wallpaperScrim = (theme: Theme): string =>
  theme.dark ? 'rgba(0, 0, 0, 0.30)' : 'rgba(255, 255, 255, 0.22)';

/**
 * 按钮「最外圈高光」的颜色。
 *
 * 液态玻璃风格下给按钮描一圈亮白边（按键的玻璃质感全靠这圈边）；
 * 其他风格返回 transparent —— 和原来完全一致。
 */
export const buttonRing = (theme: Theme): string =>
  uiStore.themeStyle === 'liquid-glass'
    ? theme.dark
      ? 'rgba(255,255,255,0.34)'
      : 'rgba(255,255,255,0.68)'
    : 'transparent';

/** 玻璃边缘的高光描边色 */
export const glassStroke = (theme: Theme): string =>
  theme.dark ? 'rgba(226, 232, 240, 0.22)' : 'rgba(255, 255, 255, 0.65)';

/**
 * 液态玻璃风格的按钮底。
 *
 * Paper v5 Button 的背景/边框由内部 buttonStyle 提供，但调用方 `style`
 * 在样式数组里排在 buttonStyle **之后** —— 传 backgroundColor /
 * borderColor / borderWidth 会覆盖内部值，所以不需要动 Button 源码。
 *
 * 用法（两种风格零分支）：
 *   outlined: style={[styles.btn, glassButton(theme)]}
 *   contained: style={[styles.btn, glassButton(theme, 'filled')]}
 *             textColor={theme.colors.primary}
 *
 * 非玻璃风格返回 {} —— 展开进数组是空对象，观感与原来完全一致。
 */
export const glassButton = (
  theme: Theme,
  variant: 'filled' | 'outlined' = 'outlined',
): {
  backgroundColor: string;
  borderWidth: number;
  borderColor: string;
} => {
  // 所有风格统一：小按键用「磨砂半透明」底（alpha 稍高但不糊）。
  // 不再只在液态玻璃下生效 —— 用户要求所有可点小按键都是磨砂玻璃。
  const alpha = variant === 'filled' ? 0.52 : 0.42;
  return {
    backgroundColor: theme.dark
      ? `rgba(44, 48, 56, ${alpha})`
      : `rgba(255, 255, 255, ${alpha})`,
    borderWidth: 1,
    borderColor: buttonRing(theme),
  };
};

export const flatCard = (theme: Theme) => ({
  backgroundColor: cardBg(theme),
  borderRadius: cardRadius(),
});
