import {getCurrentPageBackground} from './pageBackgrounds';

/**
 * 每张壁纸的平均亮度（0~1，L 通道均值），构建期用 PIL 离线算好。
 * 重新生成：python 用 PIL 对 src/assets/home-bg/portrait/*.jpg 求 L 均值。
 *
 * 用途：液态玻璃模仿 iOS 的 adaptive material —— 暗壁纸上玻璃 tint 转暗
 * （否则亮色调在暗壁纸上就是「白蒙蒙一片」，看不出玻璃感），亮壁纸回到亮玻璃。
 */
export const WALLPAPER_LUMINANCE: Record<string, number> = {
  'wall-1': 0.389,
  'wall-2': 0.438,
  'wall-3': 0.621,
  'wall-4': 0.553,
  'wall-5': 0.403,
  'wall-6': 0.559,
  'wall-7': 0.77,
  'wall-8': 0.729,
  'wall-9': 0.573,
  'wall-10': 0.719,
  'wall-11': 0.613,
  'wall-12': 0.751,
  'wall-13': 0.638,
  'wall-14': 0.75,
  'wall-15': 0.77,
  'wall-16': 0.488,
  'wall-17': 0.369,
  'wall-18': 0.608,
  'wall-19': 0.474,
  'wall-20': 0.614,
  'wall-21': 0.433,
  'wall-22': 0.441,
  'wall-23': 0.697,
  'wall-24': 0.644,
  'wall-25': 0.69,
  'wall-26': 0.435,
  'wall-27': 0.395,
  'wall-28': 0.481,
  'wall-29': 0.233,
  'wall-30': 0.419,
  'wall-31': 0.417,
  'wall-32': 0.661,
  'wall-33': 0.776,
  'wall-34': 0.493,
  'wall-35': 0.349,
  'wall-36': 0.852,
  'wall-37': 0.727,
  'wall-38': 0.625,
  'wall-39': 0.271,
  'wall-40': 0.49,
  'wall-41': 0.536,
  'wall-42': 0.415,
  'wall-43': 0.532,
  'wall-44': 0.69,
  'wall-45': 0.804,
  'wall-46': 0.485,
  'wall-47': 0.325,
  'wall-48': 0.337,
  'wall-49': 0.44,
  'wall-50': 0.485,
  'wall-51': 0.676,
  'wall-52': 0.79,
  'wall-53': 0.372,
  'wall-54': 0.573,
  'wall-55': 0.367,
  'wall-56': 0.231,
  'wall-57': 0.314,
  'wall-58': 0.458,
};

/** 亮度低于该值视为「暗背景」，玻璃 tint 转暗（iOS adaptive material 行为）。 */
export const DARK_BACKDROP_THRESHOLD = 0.4;

/** 当前壁纸是否属于暗背景（按用户选择的/随机到的那张查表，缺省按亮处理）。 */
export function isWallpaperDark(): boolean {
  // 防御：测试环境/极端时序下 getCurrentPageBackground 可能拿不到，
  // 缺省按亮处理（与上方注释一致），不让整个渲染链崩掉
  const bg = getCurrentPageBackground();
  const lum = bg ? WALLPAPER_LUMINANCE[bg.key] : undefined;
  return typeof lum === 'number' && lum < DARK_BACKDROP_THRESHOLD;
}
