import {createContext, useContext, useRef, useState} from 'react';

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
import {freezeGlassForTransition} from '../utils/glassFreeze';
import {solidBoardMode} from '../theme/frosted';

/**
 * 进入曲线：快起慢收（decelerate），初段速度最快。
 *
 * 强度刻意取「均匀」与项目 EmphasizedDecelerate(0.05,0.7,0.1,1) 之间：
 * 后者前 25% 时间就走完 70% 进度，用户实测反馈过「太快、看不出来」。
 */
const ENTER_EASE = Easing.bezier(0.2, 0.75, 0.25, 1.0);

/**
 * 退出曲线：起步稳、收尾快（accelerate）。
 *
 * 与进入曲线刻意不同：进入是「落位」（越来越慢），退出是「被带走」
 * （越来越快）。两条曲线首尾相接，读起来是一次连贯动作，而不是
 * 「慢慢淡掉 → 停住 → 重新淡出来」。
 */
const EXIT_EASE = Easing.bezier(0.35, 0, 0.7, 0.35);

/**
 * 淡出实际时长占 `PAGE_FADE.exit` 的比例。
 *
 * 各调用方的兜底定时器（ChatScreen / SettingsScreen / GPT-SoVITS /
 * DiskChatView 都是 `exit * 0.92` 或 `exit`）按这个系数对齐；改这里
 * 必须同步改那些调用点，否则会出现「回调没来就被定时器抢跑」。
 */
const EXIT_DURATION_RATIO = 0.92;

/**
 * 页面级「淡出淡入 + 浮起落位」转场。
 *
 * ## 为什么是「一条进度轨道」而不是「几十个区块各自动画」
 *
 * 用户反馈打开独立页面时「内容浮上来有点一卡一卡」。原因在旧的
 * `Entrance`：一屏几十个区块各建一个 Reanimated 节点、按 index 错峰
 * 18ms 依次启动，且 `MAX_ANIMATED_INDEX=6` 之后的区块**直接静态**——
 * 前 7 个动、后面全不动，视觉上就是一段一段蹦出来，不连贯。
 *
 * 现在整页只用**一个** sharedValue 驱动一层壳，进度跑在 UI 线程，
 * JS 主线程完全不参与插值。
 *
 * ## 2026-12-02：先删淡化、当天又按用户要求恢复（务必读懂这一节）
 *
 * 上午用户要求「翻页那个淡化的效果去掉，只保留动画效果」，于是
 * opacity 被摘掉、`exit` 归零，全 App 只剩纯位移。
 *
 * 晚上用户改回来：「内容从下方浮上来的位移也加上效果，还是那个逐渐
 * 消失和逐渐显现的，要求不影响其他功能和画面，只有在这些翻页的动画中
 * 才会有」。
 *
 * 所以现在的实现有一条硬约束：
 *
 *   **淡化只在「转场窗口」里存在，静止时整页 opacity 必然是 1。**
 *
 * 怎么保证？
 *
 *   ① 透明度不是独立轨道，而是从同一条进度 p 派生：
 *      `opacity = floor + (1 - floor) * p`。p 只在 playIn/playOut 里被
 *      推动，静止时 p 保持 1 → opacity 正好 1。没有第二份状态需要同步，
 *      也就不存在「动画忘了收尾、页面永久半透明」的路径。
 *   ② 淡出的最低点是 `floor`（0.2），**绝不归 0**：整页永远不会淡到
 *      「什么都没有」，转场中任何时候都还有 20% 的内容压着，不会露出
 *      壁纸/黑底闪一下。这也是各页面注释里提到的「PageFade 内置 floor」。
 *   ③ 淡出只在**明确的退出动作**里播（playOut 由调用方显式调用）；
 *      失焦、Tab 预挂载、冷启动都不会触发，静止页面不会被误淡化。
 *   ④ 动画被中途打断（连点 / 交接）时，playIn 会接续到 1；即使画面
 *      停在中间，那也是位移同时停住的那一帧，交接触发后立刻收敛。
 *
 * 位移与透明度共用 p，所以「从下方浮上来」的同时「从淡到实」——不是
 * 两个各播各的动画。
 */
export const PAGE_FADE = {
  /**
   * 退出阶段时长（ms）。
   *
   * 实际淡出动画播 `exit * 0.92`（276ms），调用方的兜底定时器也按
   * 0.92 对齐；剩下 8% 是留给交接的缓冲，**不等淡完就换内容**，
   * 新旧两段首尾相接、中间没有「停在最淡处」的死区。
   *
   * 路由返回（goBack）等完整 `exit` 再执行，见 SceneEnterShell。
   */
  exit: 300,
  /** 进入：从 rise 处浮起到标准位置（ms）。 */
  enter: 480,
  /** 起始下移距离（px）：内容从下方轻推到标准位置。 */
  rise: 38,
  /**
   * 转场中整页最淡的透明度（0~1）。
   *
   * 0.2 = 最淡时仍有两成内容盖着屏幕。**不要改成 0**：那会在新旧内容
   * 交接的一两帧里露出壁纸/纯背景，观感是「闪一下」。
   */
  floor: 0.2,
  /**
   * 历史交接比例：退出播到八成多时换内容（`exit * 0.86` ≈ 258ms）。
   * 刻意比淡出时长（276ms）略早 —— 交接早于淡完，新内容从 floor 起，
   * 旧内容已经几乎看不见，两段之间不会出现静止空等。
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
 *
 * ⚠️ 透明度不做单独补偿：顶栏跟着整页一起淡出淡入，这是刻意的。
 * （给顶栏单独维持不透明会变成"内容在消散、顶栏一块死死亮着"。）
 */
export const PageFadeProgressContext =
  createContext<SharedValue<number> | null>(null);

/**
 * 整壳转场 API 的共享通道（2026-12-05 新增）。
 *
 * 用途：页面内部需要「页内切换」转场时（如设置页 list ↔ 各二级页），
 * 如果外面已经有一层 SceneEnterShell 转场壳，页面应当**复用外层这条
 * 轨道**，而不是自己再建一个 usePageFade。
 *
 * 否则就是双层转场叠加（实测观感「中间多一层、顶栏单独沉一下」）：
 *   · 两条 progress 各自播各自的，淡入时刻/曲线不同步；
 *   · 透明度相乘，转场中比设计的 floor 更暗、壁纸透出来；
 *   · 两块硬件纹理嵌套，HWUI 要合成两层离屏纹理。
 *
 * 由 SceneEnterShell provide；没有外层壳（非 Drawer 嵌入路径）时为 null，
 * 页面退回自管 usePageFade，行为与从前完全一致。
 */
export const PageFadeApiContext = createContext<PageFadeApi | null>(null);

/**
 * 顶栏「转场钉顶」样式。
 *
 * 背景：整页转场壳浮起时 translateY 从 rise(38px) → 0，顶栏跟着一起
 * 下移 —— 转场中屏幕顶部会露出一条壁纸缝（顶栏没有完全占据顶部）。
 * 这里用同一个 progress 反向平移 -(1-p)·rise，把顶栏精确钉回 y=0：
 * 内容照常浮起，顶栏原地不动。两个动画读同一个 sharedValue，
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
   * `renderToHardwareTextureAndroid` 上。整页位移 + 淡变期间挂上硬件纹理后，
   * 页面只渲染一次进纹理，之后每帧只是「挪动一张纹理 + 改一次 alpha」
   * （HWUI 合成税，11-04 定论）。动画结束自动释放，不占常驻内存。
   */
  hardwareTex: boolean;
  /** 打开：从下方 rise 处浮起、同时由淡到实地显示出来。 */
  playIn: () => void;
  /**
   * 退出：旧页「逐渐消失」（透明度落到 `PAGE_FADE.floor`）+ 轻微下沉，
   * 动画跑完（`exit * 0.92`）时把交接交给调用方。
   *
   * @param onDone 可选：淡出播完时触发（用于「换内容 → 浮起」的交接）。
   *   调用方（SettingsScreen / GptSovits / ChatScreen）都同时挂了
   *   `exit * 0.92` 的兜底定时器并用一次性标志防重，两个都到也只会换一次。
   */
  playOut: (onDone?: () => void) => void;
  /**
   * 把进度瞬时钉到指定值（首帧/异常恢复用，不播动画）。
   *
   * ⚠️ 进度同时决定透明度：钉 0 = 「rise + 最淡」，用于路由页首帧；
   * 钉 1 = 标准位置且完全实心。
   */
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
 * 初始进度为 1（内容在标准位置）：常驻挂载的页面不会在 App 启动时莫名上浮。
 * 只有真正「打开 / 换内容」时由调用方显式 playIn / playOut。
 *
 * ⚠️ 防连点交给调用方（App.tsx 的 transitionBusy / SceneEnterShell 的
 * exitTimer）。这里不持有 JS ref 并在 worklet 回调里改它 —— Reanimated 的
 * 完成回调跑在 UI 线程，跨线程写 React ref 是不安全的。
 * （`needsRise` 只在 playOut / playIn 这两个 **JS 侧**函数里读写，不进
 * worklet 回调，不涉及跨线程。）
 */
export const usePageFade = (): PageFadeApi => {
  const progress = useSharedValue(1);
  /** 转场期间挂硬件纹理（renderToHardwareTextureAndroid），结束自动释放 */
  const [hardwareTex, setHardwareTex] = useState(false);
  /**
   * 刚 playOut、还没 playIn 播过：下次 playIn 必须从「浮起起点」起播。
   * 用 JS 侧布尔而不是读 progress.value —— UI 线程动画期间 JS 副本可能滞后。
   */
  const needsRise = useRef(false);

  /**
   * 转场最淡时的地板（PAGE_FADE.floor，0.2）。整页淡到 0.2 后回弹，
   * 静止时 p=1 → opacity=1，非转场状态完全不受影响。用 sharedValue
   * 承载只为与 animatedStyle 在同一轨道读取，值本身是常量。
   */
  const floor = useSharedValue(PAGE_FADE.floor);

  const animatedStyle = useAnimatedStyle(() => {
    //  clamp 到 [0,1]：中断/连点时 withTiming 的瞬时值理论上不会越界。
    const p = Math.min(1, Math.max(0, progress.value));
    // 两条输出都从同一个 p 派生：
    //   · 位移：1 → 0 时从 rise 处浮到标准位置；
    //   · 透明度：floor → 1（**不归 0**，见 PAGE_FADE.floor 注释）。
    // p 静止在 1 时 opacity 正好是 1，所以页面在非转场状态完全不受影响。
    return {
      opacity: floor.value + (1 - floor.value) * p,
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
      needsRise.current = false;
      return;
    }
    cancelAnimation(progress);
    // ⚠️ 只有「刚交接完」（playOut 之后）才把进度归零，让新内容从 rise 处
    // 与最淡处起播；其它场景（独立路由页首次打开时调用方已在 render 期
    // setImmediate(0)，或上一段动画被打断）从当前值平滑接续，不跳变。
    if (needsRise.current) {
      needsRise.current = false;
      progress.value = 0;
    }
    // 转场期间挂硬件纹理：整页只渲一次进纹理，每帧只挪纹理。
    // ⚠️ 实底（MIUIX 关磨砂）跳过：无玻璃可冻结，不透明卡片本就能 GPU
    // 廉价合成，栅格化整页进纹理反而在交接帧多一次一次性重栅格化 ——
    // 这正是「新页出现前一帧卡一下」的来源。
    if (!solidBoardMode()) {
      setHardwareTex(true);
    }
    // 转场期间冻结玻璃背板：否则玻璃每 33ms 重截一次全屏，会逼着这层
    // 硬件纹理每帧重合成（打开/返回卡顿的主因）。
    // ⚠️ 解冻挂在**动画完成回调**上（不是定时器）：动画一结束立刻恢复实时，
    // 不占用用户开始滑动的那几十毫秒 —— 冻结绝不能拖进滚动期，否则就是
    // 「背景不跟着手指走」的老回归。见 utils/glassFreeze.ts。
    const releaseGlass = freezeGlassForTransition(PAGE_FADE.enter);
    progress.value = withTiming(
      1,
      {
        duration: PAGE_FADE.enter,
        easing: ENTER_EASE,
      },
      (finished?: boolean) => {
        // 无论 finished 与否都释放本段：被打断时新动画已持有自己的冻结。
        runOnJS(releaseGlass)();
        // ⚠️ 只有真正跑完才释放。被打断（cancelAnimation）的回调也会进来，
        // 此时新动画刚把纹理挂上，无条件释放会把新动画的纹理提前拆掉。
        if (finished) {
          runOnJS(setHardwareTex)(false);
        }
      },
    );
  };

  /**
   * 退出：旧页**逐渐消失** + 轻微下沉，播完再交接。
   *
   * 与进入对称：同一套曲线思路、同一条进度轨道，只是方向相反。
   * 位移只下沉 `rise` 的同一量（不会继续往下飘），透明度落到 floor，
   * 所以"消散"的主观感来自明暗，位移只是让它看起来"退场"而不是"熄灯"。
   *
   * ⚠️ 这里只做动画，不换内容：换内容由调用方在 `onDone` / 兜底定时器里
   * 执行，`needsRise` 保证新内容一定从 rise + floor 重新起播。
   */
  const playOut = (onDone?: () => void) => {
    cancelAnimation(progress);
    // 下一次 playIn 从起点（rise + floor）起播
    needsRise.current = true;

    if (!MOTION_ENABLED) {
      // 关动效：不做任何透明度变化 —— 旧页保持实心到被换掉那一帧，
      // 避免把页面钉在 floor 上（那才是真正会"影响画面"的情况）。
      setHardwareTex(false);
      if (onDone) {
        onDone();
      }
      return;
    }

    // 淡出期间同样挂硬件纹理：整页只栅格化一次，每帧只改纹理的 alpha
    // 与位置，低端机上这段消散才不会拖帧。
    // ⚠️ 实底（MIUIX 关磨砂）跳过：见 playIn 的说明。
    if (!solidBoardMode()) {
      setHardwareTex(true);
    }
    const duration = Math.round(PAGE_FADE.exit * EXIT_DURATION_RATIO);
    // 与 playIn 同款冻结：转场窗口内玻璃背板不重截，动画结束立刻解冻。
    const releaseGlass = freezeGlassForTransition(duration);
    const notifyDone = () => onDone?.();
    progress.value = withTiming(
      0,
      {
        duration,
        easing: EXIT_EASE,
      },
      (finished?: boolean) => {
        // 无论 finished 与否都释放本段冻结：被打断时新动画已持有自己的。
        runOnJS(releaseGlass)();
        // 只有真正播完才交接 / 释放纹理：被打断说明有新的转场接管了，
        // 提前释放纹理会把新动画的硬件纹理拆掉（露重绘卡顿）。
        if (finished) {
          runOnJS(setHardwareTex)(false);
          if (onDone) {
            runOnJS(notifyDone)();
          }
        }
      },
    );
  };

  return {animatedStyle, playIn, playOut, setImmediate, hardwareTex, progress};
};
