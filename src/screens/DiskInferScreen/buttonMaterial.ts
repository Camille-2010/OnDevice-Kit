import {glassButton} from '../../theme/cards';
import {frostedMaterial} from '../../theme/frosted';
import {uiStore} from '../../store';
import {Theme} from '../../utils/types';

/**
 * 磁盘推理页「真磨砂」控件的底色。
 *
 * 液态玻璃风格下 `glassButton()` 只有 0.42~0.52 alpha，`frostedMaterial()`
 * 的 glass 档也只有 0.54~0.6 —— 叠在 AGSL 玻璃卡片 + 壁纸上文字/图标
 * 对比度都不够（用户反馈「看不清」）。这里对齐项目 `solidBoardMode()` 的
 * 思路，用不透明磨砂板 + 顶沿高光 + 阴影，保证任何壁纸上都读得清。
 */
export const diskFrostedBase = (theme: Theme) => {
  const m = frostedMaterial(theme, 'regular');
  return {
    backgroundColor: theme.dark ? 'rgb(42,46,55)' : 'rgba(255,255,255,0.96)',
    borderColor: theme.dark
      ? m.topEdgeColor || 'rgba(255,255,255,0.22)'
      : 'rgba(20,24,34,0.12)',
  };
};

/** 按钮材质：仅液态玻璃风格改用真磨砂，其他风格沿用项目通用玻璃按钮。 */
export const diskButtonMaterial = (theme: Theme) => {
  if (uiStore.themeStyle !== 'liquid-glass') {
    return glassButton(theme, 'filled');
  }
  const m = frostedMaterial(theme, 'regular');
  return {
    ...diskFrostedBase(theme),
    borderWidth: 1,
    ...m.shadowStyle,
  };
};

/**
 * 磁盘对话页「发送 / 停止」按钮：**不分风格一律真磨砂玻璃**。
 *
 * 与页面卡片同源（`frostedMaterial`）而不是 `glassButton` 的随手 rgba：
 *   · 半透明 tint + 顶沿高光 + 柔和阴影 = 磨砂玻璃的观感；
 *   · MIUIX 关磨砂时 `frostedMaterial` 自动落回不透明磨砂板，
 *     壁纸再花也不会把蓝色图标糊掉；
 *   · 取 thick 档 tint（0.68/0.72）而不是 regular，因为按钮上顶着
 *     蓝色图标，需要比卡片更实一点的底才读得清。
 *
 * ⚠️ 刻意**不用** GlassSurface / BlurView：这是常驻高频控件，MIUIX 下
 * 不跑实时模糊（低端机流畅性优先），且 Animated + 玻璃叠加在 HyperOS
 * 重绘时容易把子内容刷成底色（见 GlassSurface 的 plainChip 修法）。
 * 这里只换底色/描边/阴影，结构完全不动，零吞字风险。
 */
export const diskSendMaterial = (theme: Theme) => {
  const m = frostedMaterial(theme, 'thick');
  return {
    backgroundColor: m.backgroundColor,
    borderWidth: 1,
    borderColor: theme.dark
      ? 'rgba(255,255,255,0.22)'
      : 'rgba(20,24,34,0.10)',
    // 小按钮不需要卡片那么重的浮起感，压到常规档
    ...m.shadowStyle,
    elevation: Math.min(m.shadowStyle.elevation ?? 0, 2),
  };
};

/**
 * 输入栏左侧「选图」小图标按钮的磨砂底。
 *
 * 和发送按钮同一套 frostedMaterial，但取 regular 档（更轻）+ 阴影压到 1：
 *   · 它是次要入口，不能和发送按钮抢视觉重量；
 *   · regular 档在 MIUIX 开磨砂时是半透明 tint，关磨砂时自动落回不透明板；
 *   · 图标是蓝色 primary，底色再淡也不会糊（不像正文小字）。
 *
 * 结构上包一层普通 View 承载底色（不用 GlassSurface/BlurView），
 * 避免 HyperOS 下 elevation + 玻璃叠加把子内容刷成底色。
 */
export const diskIconMaterial = (theme: Theme) => {
  const m = frostedMaterial(theme, 'regular');
  return {
    backgroundColor: m.backgroundColor,
    borderWidth: 1,
    borderColor: theme.dark
      ? 'rgba(255,255,255,0.16)'
      : 'rgba(20,24,34,0.08)',
    ...m.shadowStyle,
    elevation: Math.min(m.shadowStyle.elevation ?? 0, 1),
  };
};
