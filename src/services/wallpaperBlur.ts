/**
 * 磨砂壁纸预模糊缓存（2026-11-15 MIUIX 磨砂挂载卡顿根治）。
 *
 * 现状：每张磨砂卡 = ImageBackground(壁纸, blurRadius:40dp)，Fresco 逐卡
 * CPU 模糊且缓存键逐实例不共享 —— 页面挂载时 N 张卡各算一遍全图模糊，
 * 低内存机缓存被逐出后反复重算 = 打开/退出页面卡顿。
 *
 * 方案：原生模块（WallpaperBlurModule）在壁纸变化/冷启动后**后台**把当前
 * 壁纸按相同参数预模糊一次、落盘 PNG；磨砂卡片改用该文件（blurRadius=0），
 * Fresco 对同一 URI 只解码一次、所有卡共享 → 挂载期 CPU 模糊归零。
 *
 * 时序与回落：
 *   · 缓存未就绪（首次/换壁纸后的生成窗口）→ 卡片走原运行时模糊路径，
 *     视觉正确（只是那几秒保持原有开销）；
 *   · 原生模块缺失/生成失败 → 永久回落原路径，行为同修复前；
 *   · 缓存就绪 → 所有卡无感切换到共享模糊图（参数相同，观感一致）。
 *
 * ## 2026-11-16 二次修正：恢复开启（只对 MIUIX 开磨砂生效）
 *
 * 当日稍早曾把这个开关关掉，想省掉「整屏大图被每张卡各画一遍」的开销。
 * 复查后确认那是误判，而且代价很大：
 *   · 液态玻璃 / 标准 / MIUIX 关磨砂**根本不会渲染 FrostedMaterialSurface**，
 *     这条路径只服务「MIUIX + 开磨砂」的卡片 —— 关掉它对液态玻璃的卡顿
 *     毫无帮助，却把 MIUIX 磨砂推回了「每张卡片各自做一次 40px 全图模糊」；
 *   · 首页十几张卡片同时各持一份 1080×2400 级的模糊位图（Fresco
 *     BlurPostprocessor 的中间位图），解码器与 bitmap 池被挤爆，后续
 *     本地图片（首页轮播 banner 的背景图）直接解码失败 → 用户看到
 *     「MIUIX 开磨砂后首页轮播壁纸不显示了」。
 *
 * 恢复共享预模糊图后：模糊只算一次、落盘一个 PNG，所有卡片用
 * `blurRadius=0` 解码同一张图（Fresco 按 URI 共享缓存），轮播图不再被挤掉。
 * 液态玻璃的跟手/流畅由原生背板节拍（33ms）与 glassFreeze 关闭负责，与本文件无关。
 */
import {useState, useEffect} from 'react';
import {NativeModules, PixelRatio} from 'react-native';

import {getCurrentPageBackground} from '../theme/pageBackgrounds';
import {FROSTED, frostedMode} from '../theme/frosted';

/**
 * 把预糊 glass 背板装进液态玻璃引擎（原生 ReactNativeBlurFreezer）。
 * path = glass PNG 绝对路径 → 玻璃逐帧从这张固定壁纸按位置采样（跟随壁纸、
 * 零抓屏）；null = 清除、回到逐帧抓屏模式。模块缺失（老包）静默跳过。
 */
function applyStaticBackdrop(path: string | null): void {
  try {
    const mod = (
      NativeModules as Record<
        string,
        {setStaticBackdrop?: (p: string | null) => void} | undefined
      >
    ).ReactNativeBlurFreezer;
    mod?.setStaticBackdrop?.(path);
  } catch {
    // 原生模块缺失/方法不存在：保持逐帧抓屏（等同修复前行为）
  }
}

/** 预模糊缓存总开关。只服务 MIUIX 开磨砂卡片，其它风格零开销。 */
export const WALLPAPER_BLUR_CACHE_ENABLED = true;

type WallpaperBlurModuleType = {
  /**
   * 2026-11-18 新签名（原生一次解码、两次模糊、两份落盘）：
   *   · sticker = 原始分辨率 + 40dp 半径（静态磨砂贴纸用，观感=旧运行时路径）
   *   · glass   = 屏幕尺寸 + 18px 半径（真磨砂着色器采样用）
   * resolve {sticker, glass} 两个绝对路径。
   */
  preblur: (
    sourceType: string,
    sourceValue: string,
  ) => Promise<{
    sticker: string;
    glass: string;
  }>;
};

const getModule = (): WallpaperBlurModuleType | null => {
  const mod = (
    NativeModules as Record<string, WallpaperBlurModuleType | undefined>
  ).WallpaperBlur;
  return mod ?? null;
};

let cacheSticker: string | null = null;
let cacheGlass: string | null = null;
let lastKey: string | null = null;
let inFlight = false;
const listeners = new Set<() => void>();

/** 当前壁纸 + 模糊参数的唯一标识（变化 = 缓存失效需重生成）。 */
function currentKey(): string | null {
  const src = getCurrentPageBackground().source as unknown;
  const radiusPx =
    Math.floor(FROSTED.glass.card.blurRadius * PixelRatio.get()) / 2;
  if (typeof src === 'number') {
    // release：require() 图片 = 资源 ID
    return `resource:${src}:${radiusPx}`;
  }
  if (
    src &&
    typeof src === 'object' &&
    typeof (src as {uri?: unknown}).uri === 'string'
  ) {
    return `uri:${(src as {uri: string}).uri}:${radiusPx}`;
  }
  return null;
}

function sourceForNative(key: string): {type: string; value: string} | null {
  const scheme = key.slice(0, key.indexOf(':'));
  const rest = key.slice(key.indexOf(':') + 1);
  if (scheme === 'resource') {
    return {type: 'resource', value: rest.slice(0, rest.lastIndexOf(':'))};
  }
  if (scheme === 'uri') {
    const uri = rest.slice(0, rest.lastIndexOf(':'));
    if (uri.startsWith('file://')) {
      return {type: 'file', value: uri.replace(/^file:\/\//, '')};
    }
    return null; // dev Metro http 等：原生解码不了 → 回落原路径
  }
  return null;
}

function notify(): void {
  listeners.forEach(l => l());
}

/**
 * 刷新预模糊缓存（幂等、后台执行）：
 *   · 壁纸/参数未变且已有缓存 → 什么都不做；
 *   · 否则后台生成，成功后通知卡片切换到共享模糊图。
 * 在 App 水合后与壁纸变化时调用。开关关闭时直接返回，不触碰原生模块。
 */
export function refreshWallpaperBlurCache(delayMs = 0): void {
  if (!WALLPAPER_BLUR_CACHE_ENABLED) {
    return;
  }
  if (delayMs > 0) {
    // 冷启动路径：延后再生成（避开首屏渲染与图标解码的 CPU 竞争窗口，
    // 2026-11-18 用户实测图标消失的缓解）。壁纸变化路径传 0 立即执行。
    setTimeout(() => refreshWallpaperBlurCache(0), delayMs);
    return;
  }
  // 只有「MIUIX + 开磨砂」的卡片会读这张图（FrostedMaterialSurface）。
  // 液态玻璃 / 标准 / 关磨砂都不渲染那条分支 —— 不为它们白跑一次全图模糊。
  if (!frostedMode()) {
    // 从 MIUIX 磨砂切到其它主题/关磨砂：清掉已装的真磨砂静态背板，
    // 否则液态玻璃的顶栏/tab 条会错误地从这张固定壁纸图采样。
    applyStaticBackdrop(null);
    return;
  }
  const mod = getModule();
  if (!mod || inFlight) {
    return;
  }
  const key = currentKey();
  if (!key || (cacheSticker !== null && key === lastKey)) {
    return; // 源不可用 / 已就绪且壁纸未变
  }
  const src = sourceForNative(key);
  if (!src) {
    return; // dev Metro http 等 → 卡片维持原路径
  }
  inFlight = true;
  // 兼容性保护：新签名是 2 个参数（+ promise），但设备上若还装着旧签名
  // 的原生模块（4 个参数），热重载时这里会**同步**抛
  // "called with 2 arguments (expected argument count: 4)"。该异常若冒泡到
  // React 的 useEffect 就会弹 RedBox 红字。捕获后静默回落（卡片走逐卡
  // 模糊的老路径），不打断 App；重新打包后原生追上新签名，本调用不再抛，
  // 预模糊缓存照常生成。inFlight 一并在同步失败时复位，避免卡住后续刷新。
  let pending: Promise<{sticker: string; glass: string}>;
  try {
    pending = mod.preblur(src.type, src.value);
  } catch {
    inFlight = false;
    return;
  }
  pending
    .then(paths => {
      cacheSticker = paths.sticker;
      cacheGlass = paths.glass;
      lastKey = key;
      // 2026-11-18 用户明确要「滑动时玻璃里的内容哗哗流动」→ 回到逐帧实时
      // 抓屏。不装静态背板（保持 null），SharedBackdropCapture 因此走
      // source.draw 逐帧栅格化，玻璃映出滑过的真实内容。预糊 glass PNG 仍
      // 生成（贴纸路径用），但不注入 LiquidGlassView 引擎。传 null 同时清掉
      // 可能的旧背板残留。
      applyStaticBackdrop(null);
      notify();
    })
    .catch(() => {
      // 生成失败：保持回落，下次壁纸变化再试；清掉可能的旧背板
      applyStaticBackdrop(null);
    })
    .finally(() => {
      inFlight = false;
    });
}

/**
 * 磨砂卡片用：缓存开启且预模糊贴纸图就绪时返回文件绝对路径，否则 null。
 * ⚠️ hooks 必须无条件调用，开关只影响返回值。
 */
export function useWallpaperBlurCachePath(): string | null {
  const [path, setPath] = useState<string | null>(cacheSticker);
  useEffect(() => {
    const l = () => setPath(cacheSticker);
    listeners.add(l);
    l();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return WALLPAPER_BLUR_CACHE_ENABLED ? path : null;
}

/** 真磨着色器采样用（LiquidGlassView 静态背板，未来接入），与贴纸图同源。 */
export function useWallpaperBlurGlassPath(): string | null {
  const [path, setPath] = useState<string | null>(cacheGlass);
  useEffect(() => {
    const l = () => setPath(cacheGlass);
    listeners.add(l);
    l();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return WALLPAPER_BLUR_CACHE_ENABLED ? path : null;
}
