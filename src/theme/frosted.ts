/**
 * MIUIX（界面风格 = rounded）的**唯一样式参数源** —— 两种「磨砂」开关状态
 * 各对应一套材质，由同一个 `frostedMaterial()` 出口分发。
 *
 * ## 2026-11-06 定稿：两套材质按开关切换
 *
 *   · **关磨砂（solidBoardMode）→ 不透明磨砂板**
 *     均匀不透明底色 + 顶/底沿 1px 发丝线 + 静态颗粒 + 柔和阴影。
 *     底色完全不透光，稳态和切页动画期间都不可能透出壁纸明暗，
 *     从结构上杜绝「每个卡片两种颜色」。壁纸仍在卡片之外清晰可见。
 *
 *   · **开磨砂（frostedMode）→ 半透明磨砂玻璃（上一版的样子）**
 *     卡片内部铺一张 `blurRadius: 40` 的**静态模糊壁纸**（按卡片尺寸
 *     降采样解码，不是每帧抓屏），再叠分档半透明 tint + 顶沿亮线 +
 *     颗粒 + 阴影。卡片内被糊平、卡片外壁纸清晰，是真正的磨砂玻璃观感。
 *
 * 两者都是纯 RN 静态渲染：零原生抓屏、零逐帧计算。壁纸层永远清晰
 * （`wallpaper.blurRadius = 0`），用户要求「保证可以正常看到壁纸」。
 *
 * ## 影响范围（严格限定）
 * 所有判定都以 `miuixMaterialMode()` 为前提。**液态玻璃 / 标准两条支路
 * 完全不读取本文件的任何数值**，观感零变化。
 */

import {modelStore, uiStore} from '../store';
import type {Theme} from '../utils/types';

/** MIUIX（rounded）总判定：开磨砂 / 关磨砂都算。全项目唯一入口。 */
export const miuixMaterialMode = (): boolean =>
  uiStore.themeStyle === 'rounded';

/** MIUIX + 开磨砂 → 半透明磨砂玻璃（上一版观感）。 */
export const frostedMode = (): boolean =>
  miuixMaterialMode() && uiStore.frosted === true;

/** MIUIX + 关磨砂 → 不透明磨砂板。 */
export const solidBoardMode = (): boolean =>
  miuixMaterialMode() && !uiStore.frosted;

/**
 * 「半透明磨砂」档位（主题页半透明/实底二选一里的半透明）。
 *
 * 2026-11-18 定稿（用户要求「滑动时玻璃内容哗哗流动」）：半透明 = 真磨砂
 * （逐帧实时抓屏：LiquidGlassView 每帧栅格化屏幕，玻璃映出滑过的真实内容）。
 * 保留多卡共享抓屏 / 降采样 / 预模糊副本 / 33ms 节拍等减负，已非最初的
 * 「每卡每帧各自抓屏」卡顿版。实底 = 不透明磨砂板。
 * ⚠️ 曾短暂改「预糊静态背板 + 位置采样」（跟随壁纸但滑动不流动、看着不变），
 *    因用户要「内容流动」而撤销；不要再退回那套，两者观感需求不同。
 */
export const translucentFrostedMode = (): boolean =>
  frostedMode() && uiStore.frostedTranslucent;

/**
 * MIUIX + 开磨砂 + 选「实底」（frostedTranslucent=false）→ 静态磨砂贴纸档。
 *
 * 这档卡片内部铺一张固定的预模糊壁纸 + 半透明色罩，背景不逐帧流动。
 * 2026-11-21 只针对这一档做「色彩更柔和 / 更亮 / 模糊多一点」的观感调优，
 * 半透明档、液态玻璃、标准、关磨砂一律不读这几处新参数。
 */
export const solidFrostedMode = (): boolean =>
  frostedMode() && !uiStore.frostedTranslucent;

export type FrostedQuality = 'full' | 'reduced';

/**
 * 设备降级：低端机去掉阴影、tint 加实。
 * `deviceTier` 由 ModelStore 启动时分级，未分级（null）按 full 处理。
 */
export const frostedQuality = (): FrostedQuality =>
  modelStore.deviceTier === 'low' ? 'reduced' : 'full';

/** 材质层级：thin = 输入框/小胶囊，regular = 普通卡片，thick = 弹窗大面板 */
export type FrostedLevel = 'thin' | 'regular' | 'thick';

export const FROSTED = {
  /**
   * 根层壁纸：**永远清晰**（blurRadius 0）。
   * 首版曾把整张壁纸糊掉（`blurRadius: 22`），用户反馈「看不清壁纸」。
   * 模糊只发生在「开磨砂」时的卡片内部，见 `glass.card.blurRadius`。
   */
  wallpaper: {
    blurRadius: 0,
    vibrancyLight: 'rgba(96, 132, 210, 0.02)',
    vibrancyDark: 'rgba(52, 84, 150, 0.03)',
  },
  /** 两套材质共用的底色；刻意是柔和雾面灰而不是纯白 */
  tint: {
    light: '#F1F2F7',
    dark: '#1C2027',
    /** 顶栏与系统面板的实色（沿用原值，收口但零视觉变化） */
    headerAlpha: 0.62,
  },
  /**
   * 2026-11-21 「开磨砂 + 实底」档专属色罩：更柔和、更亮一点。
   * 只被 frostedMaterial() 在 solidFrostedMode() 下读取；
   * 半透明磨砂 / 液态玻璃 / 标准 / 关磨砂全部沿用原值，零变化。
   * 浅色往暖白提一档（降低与壁纸的灰蒙对比），深色往中灰提一档（不再发闷）。
   * 2026-11-24：应「整体稍微偏亮」，各再提一档（light #F7F8FC→#FAFBFF、
   * dark #262B35→#2B303B）；仍只提亮颜色本身、不动 alpha。
   * 2026-11-25：应「整体卡片亮度再稍微提高一点点」，再提一档
   * （light #FAFBFF→#FCFDFF 已近纯白、只微提；dark #2B303B→#333A48 提得更明显）。
   * 2026-11-25 三次：用户反馈「暗色壁纸下整体灰蒙蒙」，深色档再提一档
   * （dark #333A48→#3D4657）。浅色档已近纯白、无提亮空间故保持不动。
   * 只提亮色罩颜色本身、不动 alpha —— 壁纸纹理透出比例不变，避免变花。
   */
  solidFrostTint: {
    light: '#FCFDFF',
    dark: '#3D4657',
  },
  /** 关磨砂：不透明磨砂板 */
  board: {
    level: {
      thin: {elevation: 1, noise: 0.1},
      regular: {elevation: 2, noise: 0.12},
      thick: {elevation: 5, noise: 0.14},
    },
    /**
     * 只画**顶/底沿各 1px**，绝不铺满整卡。
     * ⚠️ 第一版用覆盖整卡的「上亮下暗」渐变，卡片被切成上浅下深两块
     * （用户「两种不一样的颜色」的第一层成因），不要再改回去。
     */
    edge: {
      height: 1,
      topLight: 'rgba(255,255,255,0.42)',
      topDark: 'rgba(255,255,255,0.22)',
      bottomLight: 'rgba(0,0,0,0.055)',
      bottomDark: 'rgba(0,0,0,0.12)',
    },
  },
  /** 开磨砂：上一版半透明磨砂玻璃 */
  glass: {
    /**
     * 卡片内部的静态模糊壁纸。40 才能把壁纸的大尺度上亮下暗糊平；
     * 16 只能糊掉图案细节。box blur 用滑动窗口，加大半径不增加单像素
     * 成本，且 RN 已按卡片尺寸降采样解码，滚动 / 静止都不重算。
     *
     * 2026-11-21：应「模糊程度加一点」从 40 → 50。
     * 2026-11-24：应「静态模糊再加深」从 50 → 65（实底档专属观感）。
     * 2026-11-25：应「模糊效果更加模糊一些」从 65 → 80；同时小按键
     * chip 也改用这张预模糊图铺底（见 GlassSurface flatMaterial 分支），
     * 让小按键同样「特别模糊」。
     * 2026-11-25 二次：80 → 130。用户实测「65→80 调了跟没调一样」——
     * 壁纸是大色块渐变，2 轮盒式模糊下 15dp 的差肉眼不可辨，故加大到
     * 130dp 才有可感知变化。实底档顶栏恢复磨砂纹理后同样用这张图。
     * 2026-11-26：130 → 170，并配套原生「糊后提亮 8% + 小按键专用更糊图」。
     * 用户再次反馈纯加半径看不出变化，故这次靠提亮（亮度最敏感）+ 让雾面
     * 明暗透出更多来保证肉眼可见，半径只是其中一环。
     * ⚠️ release 包真正生效的是原生预模糊图的半径（见
     * WallpaperBlurModule.kt 的 stickerRadius，已同步到 170dp，且
     * coerceIn 上限 300→400 避免高密度屏被截断）；
     * 这里的值只管 dev / 缓存未就绪的 Fresco 回退路径，两处必须一起改
     * 才能观感一致。currentKey() 也用这个值做缓存键，改后会自动重生成图。
     */
    card: {blurRadius: 170},
    /**
     * 三档 tint 不透明度。thin 反而比 regular 更实：输入框文字密度最高，
     * 底要够实；「薄」指阴影/颗粒更轻。仍留约 50% 通透，磨砂雾面不丢。
     */
    level: {
      thin: {light: 0.6, dark: 0.64, elevation: 1, noise: 0.05},
      regular: {light: 0.54, dark: 0.58, elevation: 2, noise: 0.06},
      thick: {light: 0.68, dark: 0.72, elevation: 5, noise: 0.07},
    },
    /** 旧玻璃路径 tintOpacity ×0.45 才是实际 alpha，这里作为下限保底 */
    legacyAlphaScale: 0.45,
    /** 低端机无模糊兜底时 tint 加实的倍数 */
    reducedTintBoost: 1.25,
    edge: {
      height: 1,
      light: 'rgba(255,255,255,0.42)',
      dark: 'rgba(255,255,255,0.22)',
    },
  },
  /** 柔和环境阴影：让材质板「浮」在壁纸之上（两套共用） */
  shadow: {
    color: '#000000',
    opacityLight: 0.1,
    opacityDark: 0.28,
    radius: 12,
    offsetY: 5,
  },
} as const;

/**
 * 共享壁纸的模糊半径。当前恒为 0（清晰壁纸）。
 * 调用方只在 >0 时才把 `blurRadius` 传给 `ImageBackground`，保证
 * 「标准 / 液态玻璃」拿到的 props 与改动前完全一致。
 */
export const frostedWallpaperBlurRadius = (): number =>
  !frostedMode() || frostedQuality() === 'reduced'
    ? 0
    : FROSTED.wallpaper.blurRadius;

/** 仅在确实开了轻微柔化时才叠的极淡冷色膜；默认返回 null，壁纸原色。 */
export const frostedVibrancy = (theme: Theme): string | null => {
  if (
    !frostedMode() ||
    frostedQuality() === 'reduced' ||
    frostedWallpaperBlurRadius() <= 0
  ) {
    return null;
  }
  return theme.dark
    ? FROSTED.wallpaper.vibrancyDark
    : FROSTED.wallpaper.vibrancyLight;
};

/**
 * 从调用方遗留的 `blurAmount` 推断材质层级（数值本身已不参与渲染）：
 * ≥40 → 弹窗 / 大面板 thick；其余 regular。输入框、小胶囊显式传 thin。
 */
export const resolveFrostedLevel = (blurAmount?: number): FrostedLevel =>
  blurAmount !== undefined && blurAmount >= 40 ? 'thick' : 'regular';

/** '#RRGGBB' / 'rgb()' / 'rgba()' + alpha → 指定 alpha 的颜色 */
export const withAlpha = (color: string, alpha: number): string => {
  const a = Math.min(1, Math.max(0, alpha));
  if (color.startsWith('#')) {
    const h = color.slice(1);
    const full =
      h.length === 3
        ? h
            .split('')
            .map(c => c + c)
            .join('')
        : h;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) {
      return color;
    }
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  if (color.startsWith('rgba(')) {
    return color.replace(/,\s*[\d.]+\s*\)$/, `, ${a})`);
  }
  if (color.startsWith('rgb(')) {
    return `rgba(${color.slice(4, -1)}, ${a})`;
  }
  return color;
};

export type FrostedMaterial = {
  /** board = 不透明磨砂板；glass = 卡片内糊壁纸的半透明磨砂玻璃 */
  kind: 'board' | 'glass';
  /** board 下是 alpha=1 的实色；glass 下是分档半透明色 */
  backgroundColor: string;
  topEdgeColor: string;
  topEdgeHeight: number;
  /** 仅 board 画底沿暗线；glass 为 null */
  bottomEdgeColor: string | null;
  bottomEdgeHeight: number;
  noiseOpacity: number;
  /** glass 专用：卡片内那张静态壁纸的模糊半径；board 为 0 */
  cardBlurRadius: number;
  shadowStyle: {
    shadowColor: string;
    shadowOffset: {width: number; height: number};
    shadowOpacity: number;
    shadowRadius: number;
    elevation: number;
  };
};

/**
 * 生成某一层级的完整材质样式。
 * `GlassSurface` 在 `miuixMaterialMode()` 短路分支里调用；其它风格不会走到。
 *
 * `opts.customTint` 用于「自带实色」的控件：
 *   · 用户输入气泡（深青 + 白字）—— 两套材质都必须保持不透明实底，
 *     否则白字对比度崩掉；
 *   · 输入框 / 小胶囊传的是**淡彩/内嵌色**，让层级与卡片拉开。
 */
export const frostedMaterial = (
  theme: Theme,
  level: FrostedLevel,
  opts?: {
    customTint?: string;
    darkBackdrop?: boolean;
    tintOpacity?: number;
  },
): FrostedMaterial => {
  const reduced = frostedQuality() === 'reduced';
  /**
   * ⚠️ 底色明暗**只看 theme.dark**：文字颜色由 theme 决定，浅色主题下
   * 若因为壁纸暗把面板刷成深色，深色文字会完全读不出来。
   * 暗壁纸只把浅色 tint 略微调透（glass 分支）。
   */
  const dark = theme.dark;
  /**
   * 2026-11-21：实底档（开磨砂 + 选实底）用更柔和、更亮的专属色罩。
   * 自定义实色控件（用户气泡等）仍优先用自己的 tint，对比度不受影响。
   * 只提亮颜色本身、不动 alpha —— 避免壁纸纹理透出更多反而变花。
   */
  const defaultTint = solidFrostedMode()
    ? dark
      ? FROSTED.solidFrostTint.dark
      : FROSTED.solidFrostTint.light
    : dark
      ? FROSTED.tint.dark
      : FROSTED.tint.light;
  const base = opts?.customTint ?? defaultTint;
  const shadow = (elevation: number) => ({
    shadowColor: FROSTED.shadow.color,
    shadowOffset: {width: 0, height: FROSTED.shadow.offsetY},
    shadowOpacity: dark
      ? FROSTED.shadow.opacityDark
      : FROSTED.shadow.opacityLight,
    shadowRadius: FROSTED.shadow.radius,
    elevation: reduced ? 0 : elevation,
  });

  // ── 关磨砂：不透明磨砂板 ──────────────────────────────────────
  if (solidBoardMode()) {
    const cfg = FROSTED.board.level[level];
    return {
      kind: 'board',
      // 不透明是「不再出现两种颜色」的根本保证
      backgroundColor: withAlpha(base, 1),
      topEdgeColor: dark
        ? FROSTED.board.edge.topDark
        : FROSTED.board.edge.topLight,
      topEdgeHeight: FROSTED.board.edge.height,
      bottomEdgeColor: dark
        ? FROSTED.board.edge.bottomDark
        : FROSTED.board.edge.bottomLight,
      bottomEdgeHeight: FROSTED.board.edge.height,
      noiseOpacity: Math.min(0.16, cfg.noise * (dark ? 0.85 : 1.15)),
      cardBlurRadius: 0,
      shadowStyle: shadow(cfg.elevation),
    };
  }

  // ── 开磨砂：上一版半透明磨砂玻璃 ────────────────────────────────
  const cfg = FROSTED.glass.level[level];
  const backdropDamp = !dark && opts?.darkBackdrop ? 0.88 : 1;
  const legacyAlpha = (opts?.tintOpacity ?? 0) * FROSTED.glass.legacyAlphaScale;
  const baseAlpha = Math.max(
    (dark ? cfg.dark : cfg.light) * backdropDamp,
    legacyAlpha,
  );
  let alpha = Math.min(
    0.92,
    baseAlpha * (reduced ? FROSTED.glass.reducedTintBoost : 1),
  );
  /**
   * 2026-11-26：实底档「模糊感觉没调 / 都很清晰」修正。
   * 根因：实底色罩被一路提到近白 #FCFDFF 且 alpha 0.54，盖得太实，
   * 底下那张 130dp 预模糊壁纸的明暗几乎透不出来 —— 看着就是一块清晰白板。
   * 这里只把实底档色罩再透一点点（regular 0.54→约0.48），让糊壁纸的雾面
   * 明暗真正露出来；**颜色本身不变**（仍是 solidFrostTint，不引入偏暗）。
   * 只作用于「开磨砂 + 实底」的普通卡片；自定义实色控件（气泡白字）、
   * 半透明档 / 液态玻璃 / 标准 / 关磨砂全部不读这段，观感零变化。
   */
  if (solidFrostedMode() && !opts?.customTint) {
    alpha *= 0.89;
  }
  /** 自定义实色控件（深青气泡 + 白字）必须保持实底 */
  if (opts?.customTint) {
    alpha = Math.max(alpha, 0.82);
  }
  return {
    kind: 'glass',
    backgroundColor: withAlpha(base, alpha),
    topEdgeColor: dark ? FROSTED.glass.edge.dark : FROSTED.glass.edge.light,
    topEdgeHeight: FROSTED.glass.edge.height,
    bottomEdgeColor: null,
    bottomEdgeHeight: 0,
    noiseOpacity: Math.min(0.1, cfg.noise * (dark ? 0.85 : 1.15)),
    cardBlurRadius: FROSTED.glass.card.blurRadius,
    shadowStyle: shadow(cfg.elevation),
  };
};
