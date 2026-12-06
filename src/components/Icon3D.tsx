import React from 'react';
import {
  AppState,
  Dimensions,
  Image,
  ImageStyle,
  PixelRatio,
  StyleProp,
} from 'react-native';

import {ICON3D, Icon3DName} from '../assets/icons3d';
import {useSlowImageRetry} from '../hooks/useSlowImageRetry';

/**
 * 位图图标「静默失败」自愈（2026-12-02）。
 *
 * 现象（用户实测 + 截图）：冷启动后偶尔整页位图图标全空 —— 我的页三张卡
 * 的 3D 图标、用户头像都没了，而文字、矢量图标（iconoir / SVG）全正常；
 * **切到别的页面再回来又全好了**。
 *
 * 定性依据：
 *   · 矢量图标正常、位图 `<Image>` 全灭 → 不是布局/层级/颜色问题；
 *   · 头像走的是 `onError` 兜底（黄色 spark），说明是**加载失败**不是没画；
 *   · 换页回来就好 = 重新挂载 = 重新发请求，说明失败态是**粘在 Image 上**的。
 *
 * 结论：Fresco 在低内存 / ROM 抢内存时会静默丢弃请求或解码失败，`Image`
 * 拿不到 drawable 就画空白，而且**自己不会重试**。原生侧同类触发点见
 * `MainApplication.clearFrescoMemoryCaches()`（已加前台保护）。
 *
 * 这里补三层自愈，正常路径**零变化**：
 *   1. `onError` → 隔一小段（指数退避）换 key 重建 Image，重新发一次请求；
 *   2. 看门狗：既没 onLoad 也没 onError（请求被静默吞掉）时同样重建一次；
 *   3. 回到前台时，若这张图至今没加载成功，再补一次（内存压力通常已经过去）。
 * 用尽 MAX_RETRY 次仍失败就维持原样，不再反复打扰。
 * 正常情况 onLoad 在 1~2 帧内就回来，定时器被 clearTimeout 掉，不会重建。
 *
 * 2026-12-02 二次：原来 MAX_RETRY=2 + 固定 400ms，总共约 3 秒就放弃 ——
 * 而磨砂实底档冷启动时「预模糊回落窗口 + 原生预模糊分配风暴」能持续
 * 5 秒以上，重试在压力最大的那段时间就用完了，于是只能等用户切页重新
 * 挂载。改成 4 次 + 指数退避（约 5.2 秒），并补上回前台再试一次。
 *
 * 2026-12-03 三次：实测装了上一版的包**仍偶发**（概率降低但没消失），说明
 * 压力窗口比 5 秒更长（系统 GC + 首屏十几张卡的解码叠加）。真正的根因
 * 已在 `GlassSurface` 修掉（回落不再做运行时全图模糊，见那处注释），
 * 这里把重试预算放宽到 6 次 / 约 11 秒，作为「万一还是撞上」的兜底。
 * 代价可以忽略：只有失败过的图才会走定时器，成功的图第一帧就 clearTimeout。
 */
const MAX_RETRY = 6;
/** 首次重试延迟；之后按 2 的幂退避，上限 RETRY_DELAY_MAX_MS。 */
const RETRY_DELAY_MS = 400;
const RETRY_DELAY_MAX_MS = 3000;
/** 看门狗阈值：超过这个时间还没 onLoad 就当作请求丢了（正常远小于它）。 */
const LOAD_WATCHDOG_MS = 1500;

const retryDelayFor = (attempt: number): number =>
  Math.min(RETRY_DELAY_MS * Math.pow(2, attempt), RETRY_DELAY_MAX_MS);

/**
 * 3D 图标尺寸按屏宽缩放。
 *
 * 调用方仍然传「按 360dp 设计出来的值」（如 66/ 40 / 36 / 34），
 * 这里统一折算到当前屏宽，避免在 411dp 宽的机器上图标显得偏小、
 * 和周围文字对不上（之前就是这个毛病）。
 *
 * 上限 1.15倍，防止宽屏/平板上被放得过大。
 */
const BASE_WIDTH = 360;
/** 图标源文件边长（icons3d 全是 256×256） */
const SOURCE_PX = 256;

const scaleForScreen = (designDp: number): number => {
  const {width, height} = Dimensions.get('window');
  const w = Math.min(width, height);
  return Math.min(designDp * (w / BASE_WIDTH), designDp * 1.15);
};

// 统一使用用户提供的 3D 图标：正方形贴图，不额外加色块底
interface Props {
  name: Icon3DName;
  /** 按 360dp 基准设计的尺寸，内部会按屏宽折算 */
  size?: number;
  /** 传true 则不做缩放，用于已经自己算好尺寸的场景 */
  fixed?: boolean;
  style?: StyleProp<ImageStyle>;
}

export const Icon3D: React.FC<Props> = ({
  name,
  size = 34,
  fixed = false,
  style,
}) => {
  const raw = fixed ? size : scaleForScreen(size);
  /**
   * 关键：**取整 + 不允许把源图放大**。
   *
   * 1. 取整：分数 dp 在设备上会落到半像素，RN 的缩放会产生重采样模糊
   *    （用户反馈「图标模糊不清」）。
   * 2. 不放大：源图只有 256px。高 DPI 机器（如小米 560dpi≈3.5x）上
   *    66dp 实际要 ~231px，再乘 1.15 上限就超过 256px —— 源图被拉伸，
   *    必糊。这里把渲染尺寸钳在「源图像素 / 像素密度」以内，宁可小
   *    1~2dp 也不放大，保证任何密度下都清晰。
   */
  const maxDp = SOURCE_PX / PixelRatio.get();
  const px = Math.max(1, Math.min(Math.round(raw), Math.floor(maxDp)));

  // ── 静默失败自愈（见文件头）──
  /** 第几次尝试：作为 key 变化 → Image 重新挂载 → 重新发请求 */
  const [attempt, setAttempt] = React.useState(0);
  /**
   * 记录「哪一次尝试已经 onLoad」，而不是布尔值。
   *
   * 用布尔值就必须在 attempt 变化时把它重置回 false，而重置只能放在
   * effect 里 —— 一旦 onLoad 先于 effect 到达（缓存命中时是可能的），
   * 标记会被错误地抹掉，看门狗随后白重建一次（闪一下）。
   * 记成 attempt 序号就没有这个顺序依赖：只有当前这次尝试的 onLoad 才算数。
   */
  const loadedAttempt = React.useRef(-1);
  const retryTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const bump = React.useCallback(() => {
    setAttempt(a => (a < MAX_RETRY ? a + 1 : a));
  }, []);

  /**
   * 慢速续试（2026-12-05）：常规重试用尽后不再永久放弃。
   * 真机实测冷启动后图标能空 10 分钟 —— 11 秒的重试窗口不够长。
   * 只对「用尽后仍没 onLoad」的图生效，已加载的图标完全不受影响。
   */
  const bumpBeyond = React.useCallback(() => {
    setAttempt(a => a + 1);
  }, []);
  useSlowImageRetry({
    attempt,
    maxRetry: MAX_RETRY,
    loadedAttempt,
    bump: bumpBeyond,
  });

  // onError：隔一小会儿再试，避免同一瞬间又撞上同样的内存压力
  const handleError = React.useCallback(() => {
    if (retryTimer.current) {
      return;
    }
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      bump();
    }, retryDelayFor(attempt));
  }, [bump, attempt]);

  // 看门狗：请求被静默吞掉时兜底重建一次
  React.useEffect(() => {
    if (attempt >= MAX_RETRY) {
      return;
    }
    const t = setTimeout(() => {
      if (loadedAttempt.current !== attempt) {
        bump();
      }
    }, LOAD_WATCHDOG_MS);
    return () => clearTimeout(t);
  }, [attempt, name, bump]);

  /**
   * 回到前台补一次（2026-12-02）。
   *
   * 冷启动的内存压力窗口可能比 MAX_RETRY 的退避总时长还长（原生预模糊
   * 分配风暴 / 系统 GC），重试用尽后图标会一直空着，只有重新挂载才好 ——
   * 用户看到的「切个页面回来就正常了」。这里在 App 回到前台时，若这张图
   * 至今没 onLoad 成功就再挂载一次，把「必须手动切页」变成自动恢复。
   * 已加载成功的图标不受影响（loadedAttempt === attempt，直接跳过）；
   * 只在**重试全部用尽仍未成功**时才补这一下，避免启动瞬间的
   * AppState 'active' 事件把每个图标都白重建一次（会多一次无谓的闪烁）。
   */
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (
        state === 'active' &&
        attempt >= MAX_RETRY &&
        loadedAttempt.current !== attempt
      ) {
        setAttempt(a => a + 1);
      }
    });
    return () => sub.remove();
  }, [attempt]);

  // 卸载时清掉在途的重试定时器
  React.useEffect(
    () => () => {
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
      }
    },
    [],
  );

  return (
    <Image
      key={`${name}-${attempt}`}
      source={ICON3D[name]}
      /**
       * 图标是「3D 玻璃底板 + 浮雕符号」，四角透明、无外围画布。
       * 底板（圆形 / 圆角方形）是立体效果的一部分，刻意保留。
       * ⚠️ 不要加 tintColor：会把底板的明暗层次一起染平。
       * 深浅底板都有，浅色/深色主题下都能看清，无需按主题反相。
       */
      style={[{width: px, height: px}, style]}
      resizeMode="contain"
      onLoad={() => {
        loadedAttempt.current = attempt;
      }}
      onError={handleError}
    />
  );
};
