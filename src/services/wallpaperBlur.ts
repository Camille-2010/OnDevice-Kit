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
 *
 * ## 2026-12-02 四修：路径持久化，消掉「回落窗口」
 *
 * 用户实测「MIUIX 磨砂实底风格下图标/头像仍偶发不加载，切页回来才好」。
 * 两个叠加成因（原生侧内存峰值见 WallpaperBlurModule.kt 文件头）：
 *
 *   1. 原生预模糊一次要 ~90MB 级别的瞬时分配 → 冲空 Fresco bitmap pool →
 *      同屏正在解码的 3D 图标 / 头像失败。**已由原生降采样修正**。
 *   2. 冷启动时本模块的 cacheSticker 是 null（内存态），必须等原生重新生成
 *      完才就绪；这 2~5 秒里**每一张磨砂卡**都回落成逐卡运行时模糊
 *      （`GlassSurface` 的 fallbackBlurRadius，每张卡各自解码+模糊一遍全图），
 *      一屏十几张卡就把 bitmap pool 占满。实底档比半透明档严重，正是因为
 *      实底档的**每张卡**都读这张图（半透明档的大卡片走原生 LiquidGlassView，
 *      只有顶栏/小胶囊读它）。
 *
 * 修正：生成成功后把 `{key, sticker, chip, glass}` 写进 AsyncStorage；
 * 下次冷启动在模块加载时就恢复（并用原生 `exists()` 校验文件还在），
 * 校验通过则 `refreshWallpaperBlurCache` 直接短路返回 —— **完全不重跑预模糊，
 * 回落窗口消失**，首屏的磨砂卡第一帧就是共享图。
 * 壁纸/参数变了（key 不同）仍会照常重生成；文件被清掉则校验失败，退回原流程。
 *
 * ## 2026-12-03 撤回：五修已回滚，观感回到四修状态
 *
 * 五修当时做了两件事，现均已撤回：
 *
 *   1. 把 `GlassSurface` 两处回落从 `ImageBackground(壁纸, blurRadius)`
 *      改成纯色罩 —— **观感不可接受**：实底档缓存未就绪时整页卡片失去
 *      雾面纹理，只剩一层半透明色罩（用户实测截图确认）。已恢复原回落。
 *   2. 持久化从 AsyncStorage 换成 MMKV 同步读 —— 会让首帧可能命中
 *      「陈旧路径」，短暂无模糊。已退回 AsyncStorage。
 *
 * 现在的行为与 2026-12-02 版本完全一致：缓存命中用共享预糊图，
 * 未命中回落成逐卡运行时模糊（观感同改动前）。
 */
import {useState, useEffect} from 'react';
import {NativeModules, PixelRatio} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {MMKV} from 'react-native-mmkv';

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
   * 2026-11-26 签名（原生一次解码、三份模糊落盘）：
   *   · sticker = 原始分辨率 + 170dp 半径 + 提亮 8%（大卡片静态磨砂贴纸）
   *   · chip    = 原始分辨率 + 250dp 半径 3 轮 + 提亮 14%（小按键专用，更糊更亮）
   *   · glass   = 屏幕尺寸 + 18px 半径（真磨砂着色器采样用）
   * resolve {sticker, chip, glass} 三个绝对路径。
   * ⚠️ 兼容：旧原生模块只返回 {sticker, glass}，chip 缺失时调用方回落到 sticker。
   */
  preblur: (
    sourceType: string,
    sourceValue: string,
  ) => Promise<{
    sticker: string;
    chip?: string;
    glass: string;
  }>;
  /**
   * 2026-12-02：文件是否还在（冷启动恢复持久化路径时校验）。
   * 旧原生模块没有这个方法 → 恢复逻辑整体跳过，退回原流程。
   */
  exists?: (path: string) => Promise<boolean>;
};

const getModule = (): WallpaperBlurModuleType | null => {
  const mod = (
    NativeModules as Record<string, WallpaperBlurModuleType | undefined>
  ).WallpaperBlur;
  return mod ?? null;
};

let cacheSticker: string | null = null;
let cacheChip: string | null = null;
let cacheGlass: string | null = null;
let lastKey: string | null = null;
let inFlight = false;
const listeners = new Set<() => void>();

/** 持久化键（2026-12-02）：只存路径与生成时的壁纸 key，不存任何图片数据。 */
const CACHE_STORAGE_KEY = 'wallpaperBlur.cache.v1';

/**
 * 当前共享预模糊图路径的只读快照（不做任何加载/恢复）。
 * 供单测断言「模块求值期已同步恢复」；运行时与 hook 的首帧值一致。
 */
export function peekWallpaperBlurCache(): string | null {
  return cacheSticker;
}

/** 恢复是否已结束（成功/失败/模块缺失都算结束），之后才允许跑刷新。 */
let restoreDone = false;
/**
 * 恢复期间收到的刷新请求（存它的 delay）。
 * 恢复一结束就按原 delay 重放一次，避免「恢复还没完就被判成已就绪」。
 */
let pendingRefreshDelay = -1;
/** preblur 连续失败计数：瞬时的内存压力不代表永远失败，但也不能无限重试。 */
let preblurFailCount = 0;
let preblurRetryScheduled = false;

type PersistedCache = {
  key?: string;
  sticker?: string;
  chip?: string;
  glass?: string;
};

/**
 * 同步恢复用的 MMKV 实例（2026-12-05 六修）。
 *
 * 为什么必须同步：四修用 AsyncStorage 恢复路径，但它是**异步**的 —— 冷启动时
 * JS 线程正忙着水合各 store，`.then` 要排很久；而首屏卡片在第一帧就挂载，
 * 那时 `cacheSticker` 还是 null，于是每张磨砂卡都先按「逐卡运行时模糊」发了一
 * 个 Fresco 重活（GlassSurface 的 fallbackBlurRadius）。等恢复完成、卡片切到
 * 共享图时，那几十个重活已经在解码线程里排队，同屏的 3D 图标 / 头像 / 轮播图
 * 被挤到失败或超时 —— 这就是「MIUIX 磨砂（实底最重）冷启动后图标空白、切页
 * 才恢复」的成因。MMKV 的读是同步的，模块求值期就能把路径放进 cacheSticker，
 * 首帧的卡片直接用共享图，回落风暴不再发生。
 *
 * 与被撤回的「五修 · MMKV 同步读」的区别：五修只同步读、不校验文件；这里是
 * 「先同步用上，再沿用四修的异步 exists 校验」，文件不在就清掉并通知卡片回到
 * 原回落（见 restoreCache）。所以唯一的行为变化是：首帧不再回落。
 * MMKV 不可用（旧包 / 单测）→ 什么都不做，走四修的 AsyncStorage 路径。
 */
const CACHE_MMKV_ID = 'wallpaper-blur-cache';
let cacheMmkv: MMKV | null = null;

function getCacheMmkv(): MMKV | null {
  if (cacheMmkv) {
    return cacheMmkv;
  }
  try {
    cacheMmkv = new MMKV({id: CACHE_MMKV_ID});
    return cacheMmkv;
  } catch {
    return null;
  }
}

function parsePersisted(raw: string | null | undefined): PersistedCache | null {
  if (!raw) {
    return null;
  }
  try {
    const saved = JSON.parse(raw) as PersistedCache;
    return saved?.key && saved.sticker ? saved : null;
  } catch {
    return null;
  }
}

function applyPersisted(saved: PersistedCache): void {
  cacheSticker = saved.sticker as string;
  cacheChip = saved.chip ?? (saved.sticker as string);
  cacheGlass = saved.glass ?? (saved.sticker as string);
  lastKey = saved.key ?? null;
}

/** 模块求值期同步恢复：有记录就立刻可用（随后由 restoreCache 校验文件还在）。 */
function syncRestore(): void {
  let saved: PersistedCache | null = null;
  try {
    saved = parsePersisted(getCacheMmkv()?.getString(CACHE_STORAGE_KEY));
  } catch {
    saved = null;
  }
  if (saved) {
    applyPersisted(saved);
  }
}

/** 生成成功 → 落盘路径，下次冷启动直接复用（见文件头「四修」）。 */
function persistCache(): void {
  if (cacheSticker === null || lastKey === null) {
    return;
  }
  const payload: PersistedCache = {
    key: lastKey,
    sticker: cacheSticker,
    chip: cacheChip ?? cacheSticker,
    glass: cacheGlass ?? cacheSticker,
  };
  try {
    getCacheMmkv()?.set(CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // MMKV 不可用：只走 AsyncStorage（行为同四修）
  }
  AsyncStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(payload)).catch(
    () => {},
  );
}

/**
 * 冷启动恢复（模块加载即发起，早于 mobx 水合与首屏渲染）。
 *
 * ⚠️ 这里**不比对 currentKey()**：此刻 uiStore 还没水合，壁纸源读不到，
 * 比对必然失败。只把 key 原样记进 `lastKey`，等水合后 App 调
 * `refreshWallpaperBlurCache()` 时再按真实 key 判断要不要重生成 ——
 * key 相同就直接短路（这是绝大多数情况：壁纸没换），不同则重生成覆盖。
 *
 * 恢复期间卡片用盘上那张图（最多是「上一次的壁纸」，几百毫秒后就被替换），
 * 也好过让十几张卡各自跑一遍运行时全图模糊把图标挤掉。
 */
function restoreCache(): void {
  const mod = getModule();
  const finish = () => {
    restoreDone = true;
    notify();
    if (pendingRefreshDelay >= 0) {
      const delay = pendingRefreshDelay;
      pendingRefreshDelay = -1;
      refreshWallpaperBlurCache(delay);
    }
  };
  const run = async (): Promise<void> => {
    let saved: PersistedCache | null = null;
    if (cacheSticker !== null) {
      // 六修：模块求值期已同步恢复（见 syncRestore）—— 这里只校验同一份记录。
      saved = parsePersisted(getCacheMmkv()?.getString(CACHE_STORAGE_KEY));
      if (!saved) {
        return; // 记录读不出来却已有路径（不该发生）→ 保持现状
      }
    } else {
      // 没有同步记录（首次 / MMKV 不可用）：走四修的 AsyncStorage 路径
      const raw = await AsyncStorage.getItem(CACHE_STORAGE_KEY);
      saved = parsePersisted(raw);
      if (!saved) {
        return;
      }
      try {
        // 迁移到 MMKV，下次冷启动可同步命中
        getCacheMmkv()?.set(CACHE_STORAGE_KEY, JSON.stringify(saved));
      } catch {
        // 写不进去不影响本次
      }
      if (!mod || typeof mod.exists !== 'function') {
        applyPersisted(saved); // 旧原生模块无法校验：行为同四修
        return;
      }
    }
    if (!mod || typeof mod.exists !== 'function') {
      return;
    }
    const [okSticker, okChip, okGlass] = await Promise.all([
      mod.exists(saved.sticker as string).catch(() => false),
      saved.chip ? mod.exists(saved.chip).catch(() => false) : Promise.resolve(false),
      saved.glass ? mod.exists(saved.glass).catch(() => false) : Promise.resolve(false),
    ]);
    if (!okSticker) {
      // 文件被清掉了：撤销同步恢复的路径，通知卡片回到原回落，
      // 之后由 refreshWallpaperBlurCache 正常重生成。
      if (cacheSticker === saved.sticker) {
        cacheSticker = null;
        cacheChip = null;
        cacheGlass = null;
        lastKey = null;
      }
      return;
    }
    applyPersisted({
      key: saved.key,
      sticker: saved.sticker,
      chip: okChip ? saved.chip : saved.sticker,
      glass: okGlass ? saved.glass : saved.sticker,
    });
  };
  run()
    .catch(() => {
      // 读不出来/JSON 坏了：当作没有缓存，正常重生成
    })
    .finally(finish);
}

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
  // 恢复还没结束：先记下这次请求的 delay，恢复结束后重放（见 restoreCache）
  if (!restoreDone) {
    pendingRefreshDelay = Math.max(pendingRefreshDelay, delayMs);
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
  let pending: Promise<{sticker: string; chip?: string; glass: string}>;
  try {
    pending = mod.preblur(src.type, src.value);
  } catch {
    inFlight = false;
    return;
  }
  pending
    .then(paths => {
      cacheSticker = paths.sticker;
      // 旧原生模块没有 chip 字段 → 回落到 sticker（行为同改动前）
      cacheChip = paths.chip ?? paths.sticker;
      cacheGlass = paths.glass;
      lastKey = key;
      preblurFailCount = 0;
      // 2026-11-18 用户明确要「滑动时玻璃里的内容哗哗流动」→ 回到逐帧实时
      // 抓屏。不装静态背板（保持 null），SharedBackdropCapture 因此走
      // source.draw 逐帧栅格化，玻璃映出滑过的真实内容。预糊 glass PNG 仍
      // 生成（贴纸路径用），但不注入 LiquidGlassView 引擎。传 null 同时清掉
      // 可能的旧背板残留。
      applyStaticBackdrop(null);
      // 2026-12-02：落盘路径 → 下次冷启动直接复用，不再重跑预模糊
      persistCache();
      notify();
    })
    .catch(() => {
      // 生成失败：保持回落，下次壁纸变化再试；清掉可能的旧背板
      applyStaticBackdrop(null);
      /**
       * 2026-12-02：失败后隔一会儿再试（最多 2 次）。
       * 预模糊失败的主因是瞬时内存压力（用户切页/下载/模型加载期间），
       * 一次失败不代表永远失败；而「永远停在回落路径」正是逐卡运行时
       * 模糊一直存在、图标反复被挤掉的根因。
       */
      preblurFailCount += 1;
      if (preblurFailCount <= 2 && !preblurRetryScheduled) {
        preblurRetryScheduled = true;
        setTimeout(() => {
          preblurRetryScheduled = false;
          refreshWallpaperBlurCache(0);
        }, 3000);
      }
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

/**
 * 小按键用：更糊更亮的 chip 贴纸（2026-11-26）。
 * 旧原生模块没有 chip 时 cacheChip 已在生成时回落到 sticker，观感同改动前。
 */
export function useWallpaperBlurChipPath(): string | null {
  const [path, setPath] = useState<string | null>(cacheChip);
  useEffect(() => {
    const l = () => setPath(cacheChip);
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

// 模块加载即发起恢复（早于 mobx 水合与首屏渲染）：AsyncStorage 读一个小
// 键 + 原生 exists 校验，通常在水合完成前就结束，首屏卡片就能拿到共享
// 预模糊图，不必回落成逐卡运行时模糊。
if (WALLPAPER_BLUR_CACHE_ENABLED) {
  // 先同步恢复（有 MMKV 记录就立刻可用），再做四修的异步校验。
  syncRestore();
  restoreCache();
}
