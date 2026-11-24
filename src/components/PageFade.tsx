import {createContext, useContext, useState} from 'react';

import type {StyleProp, ViewStyle} from 'react-native';

import {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import {MOTION_ENABLED} from '../utils/disableMotion';
import {miuixMaterialMode} from '../theme/frosted';

/**
 * 转场曲线：让「退出」和「进入」在交接点**速度连续**。
 *
 * 之前两段都用接近匀速的 bezier（进入 0.25,0.1,0.25,1 / 退出
 * 0.4,0,0.6,1）：退出匀速淡到最淡 → 停一下 → 进入匀速淡回来。
 * 主观上就是「两个独立动作」，机械、有断点，也没有加减速的生命感。
 *
 * 现在：
 *   · 退出 = 慢起快收（accelerate），末段速度最快；
 *   · 进入 = 快起慢收（decelerate），初段速度最快；
 * 于是「退出末尾 → 换内容 → 进入开头」速度接得上，看起来是**一次**
 * 连贯的转场，而不是停一下再重新起步。
 *
 * 强度刻意取「均匀」与项目 EmphasizedDecelerate(0.05,0.7,0.1,1) 之间：
 * 后者前 25% 时间就走完 70% 进度，用户实测反馈过「太快、看不出来」；
 * 这里配合下面的透明度派生曲线，全程都看得见变化。
 */
const ENTER_EASE = Easing.bezier(0.2, 0.75, 0.25, 1.0);
const EXIT_EASE = Easing.bezier(0.4, 0.0, 0.8, 0.4);

/**
 * 页面级「淡入浮起 / 淡出消失」转场。
 *
 * ## 为什么是「一条进度轨道」而不是「几十个区块各自动画」
 *
 * 用户反馈打开独立页面时「内容浮上来有点一卡一卡」。原因在旧的
 * `Entrance`：一屏几十个区块各建一个 Reanimated 节点、按 index 错峰
 * 18ms 依次启动，且 `MAX_ANIMATED_INDEX=6` 之后的区块**直接静态**——
 * 前 7 个动、后面全不动，视觉上就是一段一段蹦出来，不连贯。叠加
 * `ScreenActiveProviderDeferred` 延迟两帧激活，还会先静态出页面再突然开动。
 *
 * 现在整页只用**一个** sharedValue 驱动一层壳，进度跑在 UI 线程，
 * JS 主线程完全不参与插值。
 *
 * ## 2026-11-06 精修：位移与透明度**分层**
 *
 * 用户最初的原话是「打开时内容浮上来，一开始是淡化的，到了卡片的标准
 * 位置后就完全显示」。旧实现让 opacity 和 translateY 共用同一条线性进度，
 * 两者同时到位 → 观感是「一起糊着进来」，没有落位那一刻变清晰的爽感。
 *
 * 现在从同一条主进度 `p` 派生两条**响应不同**的输出：
 *   · translateY 用 `1 - p`        → 快起慢收，浮起先落位；
 *   · opacity    用 `p^1.5`        → 落后一拍，落位之后才完全清晰。
 * 退出时自然反过来：先淡去、后轻微下沉，离场更克制。
 * 只多一次乘法，零额外动画节点，性能不变。
 *
 * ## ⚠️ opacity 绝不到 0
 *
 * 初版把进度 0 直接映射成 opacity 0，用户实测反馈两个问题其实是**同一个
 * 缺陷**：① 内容一开始完全看不见，等看得清时动画已过半 →「基本看不出来」；
 * ② 串行两阶段之间有一段整页全透明的窗口 →「每次打开和退出都有一刻
 * 特别明显的空屏」。
 *
 * 现在进度 0 映射成 `floor`（明显变淡、但内容仍在场）：
 *   · 「一开始是淡化的」== 变淡，不是消失；
 *   · 全程 opacity ≥ floor，任何时刻屏幕上都有内容，结构上不可能空屏。
 */
export const PAGE_FADE = {
  /**
   * 2026-11-10 调参（用户要求「时间稍长一点、幅度稍大一点、更流畅」）：
   * 220→300 / 380→480 / 26→38。时长放长让曲线中段（速度最快的一段）
   * 更可感知，配合曲线本身的快收尾，观感是「更从容」而不是「更慢」；
   * 帧率不变（全程 UI 线程 worklet），流畅度不受时长影响。
   * floor / frostedFloor / handoffRatio 是历史调优结果，不动。
   */
  /** 退出：逐渐淡出（ms）。 */
  exit: 300,
  /** 进入：淡化 + 浮起到完全显示（ms）。 */
  enter: 480,
  /** 起始下移距离（px）：内容从下方轻推到卡片的标准位置。 */
  rise: 38,
  /**
   * 最低透明度（进度 0 时的 opacity）。
   * ⚠️ 不要调到 0：那会重新引入「一刻空屏」。
   */
  floor: 0.18,
  /**
   * MIUIX 两种材质态（开磨砂 / 关磨砂）共用的下限。
   * 这两支都把**清晰壁纸**铺满全页，整页 opacity 掉到 0.18 时壁纸的
   * 上亮下暗会与内容叠加（半透明卡片像被切成两块色 / 关磨砂出现空屏）。
   * 液态玻璃 / 标准仍用 0.18，转场观感零变化。
   */
  frostedFloor: 0.55,
  /**
   * 交接点：淡出播到这个比例（按时间）时，就换内容并起播淡入。
   *
   * ⚠️ 不是等 exit 100% 播完再换：JS setTimeout 本身有几 ms~几十 ms
   * 抖动，加上换内容后还要等一帧 rAF 让 React 提交，旧实现会有一段
   * 「整页停在最淡状态」的死区 —— 这正是「换页时空了一下 / 不衔接」。
   *
   * 在 86% 处交接：退出曲线此时已在加速收尾，剩余进度约 0.1，内容几乎
   * 看不见，换页无痕；而 `playIn` **不再把进度硬归零**，直接从当前值
   * 平滑播到 1 —— 两段动画在数值上首尾相连，没有停顿、没有跳变。
   * 独立路由页的 goBack 仍等完整 exit（离开动作要播完），见 SceneEnterShell。
   */
  handoffRatio: 0.86,
} as const;

/**
 * 页面浮起进度的共享通道：Provider 由「页面壳」挂（App.tsx 的 Tab 翻页壳 /
 * SceneEnterShell 的路由壳），value 是该壳的 progress sharedValue。
 *
 * 顶栏（App.tsx 的 headerFor / SubPageHeader、各屏的 SubHeader 等）通过
 * usePinnedTopBarStyle 读到同一进度，在转场期间反向抵消整壳的 translateY
 * —— 顶栏钉在屏幕顶部，只有内容浮起。壳外（弹层 / 侧边栏等）没有
 * Provider，钩子返回 undefined，行为与从前完全一致。
 */
export const PageFadeProgressContext =
  createContext<SharedValue<number> | null>(null);

/**
 * 顶栏「转场钉顶」样式。
 *
 * 背景：整页转场壳浮起时 translateY 从 rise(38px) → 0，顶栏跟着一起
 * 下移 —— 转场中屏幕顶部会露出一条壁纸缝（顶栏没有完全占据顶部）。
 * 这里用同一个 progress 反向平移 -(1-p)·rise，把顶栏精确钉回 y=0：
 * 内容照常浮起，顶栏只在原地淡入淡出。两个动画读同一个 sharedValue，
 * 同帧同值，不会有 1px 错位。
 *
 * @param progressOverride 页面壳自持 progress 时可直接传入（如
 *   SettingsScreen 自管壳），免挂 Provider；不传则读 Context。
 */
export const usePinnedTopBarStyle = (
  progressOverride?: SharedValue<number>,
): StyleProp<ViewStyle> => {
  const fromContext = useContext(PageFadeProgressContext);
  const progress = progressOverride ?? fromContext;
  const style = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, progress?.value ?? 1));
    return {transform: [{translateY: -(1 - p) * PAGE_FADE.rise}]};
  });
  // 没有壳就没有位移可抵消：返回 undefined，连 animated 节点都不进
  // 布局树，非壳内场景（弹层等）零开销。
  return progress != null ? style : undefined;
};

export interface PageFadeApi {
  /** 挂到包住整页内容的 Reanimated.View 上。 */
  animatedStyle: ReturnType<typeof useAnimatedStyle>;
  /**
   * ⚠️ 转场进行中为 true：调用方必须把它挂到同一个 Reanimated.View 的
   * `renderToHardwareTextureAndroid` 上。整页 opacity 动画每一帧都要
   * 重绘整棵视图层级（HWUI 离屏合成税，11-04 定论）；挂上硬件纹理后
   * 页面只渲染一次进纹理，之后每帧只是「换透明度画一张纹理」——
   * 这是转场帧率的关键开关。动画结束自动释放，不占常驻内存。
   */
  hardwareTex: boolean;
  /** 打开：从淡化/下移播到完全显示。 */
  playIn: () => void;
  /**
   * 退出：逐渐淡出消失。
   * @param onDone 可选：动画**真正跑完**时在 JS 线程触发（UI 线程回调
   *   经 runOnJS 转发，零定时器抖动）。用于「淡出 → 换内容 → 淡入」的
   *   两阶段交接——换页时机精确到帧，页面不会在最淡状态悬停。
   *   被打断（finished=false）时不触发。
   */
  playOut: (onDone?: () => void) => void;
  /** 把进度瞬时钉到指定值（首帧/异常恢复用，不播动画）。 */
  setImmediate: (value: number) => void;
  /**
   * 原始进度轨道（0~1 的 sharedValue）：供 PageFadeProgressContext
   * 下发给顶栏做「转场钉顶」（见 usePinnedTopBarStyle）。
   */
  progress: SharedValue<number>;
}

/**
 * 一个页面（或一层内容壳）一个实例。
 *
 * 初始进度为 1（完全显示）：常驻挂载的页面不会在 App 启动时莫名淡一下。
 * 只有真正「打开 / 退出」时由调用方显式 playIn / playOut。
 *
 * ⚠️ 防连点交给调用方（App.tsx 的 transitionBusy / SceneEnterShell 的
 * exitTimer）。这里不持有 JS ref 并在 worklet 回调里改它 —— Reanimated 的
 * 完成回调跑在 UI 线程，跨线程写 React ref 是不安全的。
 */
export const usePageFade = (): PageFadeApi => {
  const progress = useSharedValue(1);
  /** 转场期间挂硬件纹理（renderToHardwareTextureAndroid），结束自动释放 */
  const [hardwareTex, setHardwareTex] = useState(false);
  // 在 JS 侧算好再让 worklet 捕获（worklet 里不能读 MobX store）。
  const floor = miuixMaterialMode() ? PAGE_FADE.frostedFloor : PAGE_FADE.floor;

  const animatedStyle = useAnimatedStyle(() => {
    //  clamp 到 [0,1]：中断/连点时 withTiming 的瞬时值理论上不会越界，
    //  但派生曲线用了 sqrt，负数会出 NaN，这里兜一层。
    const p = Math.min(1, Math.max(0, progress.value));
    // p * sqrt(p) == p^1.5。用乘法而不是 Math.pow：worklet 里无兼容问题，
    // 且 p 恒 ≥ 0 不会有负值开方。
    const fade = p * Math.sqrt(p);
    return {
      // 进度 0 → floor（明显变淡但仍在场），进度 1 → 完全不透明。
      opacity: floor + (1 - floor) * fade,
      transform: [{translateY: (1 - p) * PAGE_FADE.rise}],
    };
  });

  const setImmediate = (value: number) => {
    progress.value = value;
  };

  const playIn = () => {
    if (!MOTION_ENABLED) {
      progress.value = 1;
      setHardwareTex(false);
      return;
    }
    // ⚠️ 不再「先归零再播」：换内容时进度通常还剩约 0.1，硬归零会产生
    // 一帧跳变并把两段动画切成两截。从当前值平滑接续，视觉上就是一次
    // 连贯的淡出→淡入。首次打开时调用方已在 render 期用 setImmediate(0)
    // 把进度钉到淡化态，所以「一开始是淡化的」仍然成立。
    cancelAnimation(progress);
    // 转场期间挂硬件纹理：opacity 每帧只画纹理，不再逐帧重绘整页层级
    setHardwareTex(true);
    progress.value = withTiming(
      1,
      {
        duration: PAGE_FADE.enter,
        easing: ENTER_EASE,
      },
      (finished?: boolean) => {
        // ⚠️ 只有真正跑完才释放。中断路径（cancelAnimation，如退出交接
        // handoffRatio 处 playIn 打断 playOut）的回调也会进来——此时新
        // 动画刚把纹理挂上，这里若无条件释放会把新动画的纹理提前拆掉。
        // finished=false 时纹理交给新动画接管，由它结束时释放。
        if (finished) {
          runOnJS(setHardwareTex)(false);
        }
      },
    );
  };

  const playOut = (onDone?: () => void) => {
    if (!MOTION_ENABLED) {
      progress.value = 0;
      setHardwareTex(false);
      if (onDone) {
        onDone();
      }
      return;
    }
    cancelAnimation(progress);
    setHardwareTex(true);
    progress.value = withTiming(
      0,
      {
        duration: PAGE_FADE.exit,
        easing: EXIT_EASE,
      },
      (finished?: boolean) => {
        if (!finished) {
          // 被新动画接管：纹理由新动画负责，不在此处释放
          return;
        }
        // 有交接回调时**保持纹理挂载**跨过交接（即将到来的 playIn
        // 会重新挂并最终释放），避免交接处出现一帧无纹理的回退
        if (onDone) {
          runOnJS(onDone)();
        } else {
          runOnJS(setHardwareTex)(false);
        }
      },
    );
  };

  return {animatedStyle, playIn, playOut, setImmediate, hardwareTex, progress};
};
