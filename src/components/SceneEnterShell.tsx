import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {BackHandler, StyleSheet} from 'react-native';
import {useIsFocused, useNavigation} from '@react-navigation/native';
import Reanimated from 'react-native-reanimated';

import {MOTION_ENABLED} from '../utils/disableMotion';
import {PAGE_FADE, PageFadeProgressContext, usePageFade} from './PageFade';

/**
 * Drawer 场景转场壳 —— 负责**每一个独立路由页面**的打开与退出：
 *
 *   · 打开（focus → true）：整页内容从「淡化 + 下移」浮起到标准位置，
 *     到位后完全显示；
 *   · 退出（返回键 / 硬件返回）：整页逐渐淡出消失，播完才真正 goBack。
 *
 * ## 历史（避免走回头路）
 *
 * 2026-11-06 上午曾把这里退化成纯 Context 壳（用户要求「删除所有翻页和
 * 退出的动画效果」），当时删的是**整页右滑离场**那种横向翻页。
 * 现在用户要的是「淡入浮起 / 逐渐消失」，属于另一类效果，故重新接上，
 * 但**依旧不做任何整页横向位移 / 缩放 / 翻页**。
 *
 * 更早的坑（2026-11-05~06）：这里一度叠了「整页上浮 + 视差 + fade +
 * 几十个 Entrance 区块动画」四层，观感「错杂、改了比没改更糟」。现在
 * 只有**一层**页面级轨道（见 PageFade.tsx），Entrance 已静态化，不再叠加。
 *
 * 性能：整页仅一块半透明层，进度由 Reanimated 在 UI 线程插值，
 * JS 主线程不参与；淡出到 0 时透出 screenLayout 铺好的壁纸，不是白底。
 */

/** 退出动画 API（SceneEnterShell 提供，SubHeader/页面返回键消费）。 */
export interface SceneExitApi {
  /**
   * 执行退出：先逐渐淡出，再执行回调（默认 goBack 返回上级路由）。
   * 接口形状与旧版一致，调用方（SubHeader 返回键）无需改动。
   */
  requestExit: (then?: () => void) => void;
}

export const SceneExitContext = createContext<SceneExitApi | null>(null);

interface Props {
  children: React.ReactNode;
}

export const SceneEnterShell: React.FC<Props> = ({children}) => {
  const isFocused = useIsFocused();
  const navigation = useNavigation<any>();
  const [exitApi, setExitApi] = useState<SceneExitApi | null>(null);
  const pageFade = usePageFade();

  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitingRef = useRef(false);

  /**
   * ⚠️ 首帧必须**已经**是淡化态，不能等 useEffect 再归零。
   *
   * useEffect 在 commit / paint 之后才跑：若让 progress 以 1（完全显示）
   * 出生，用户会先看到一帧完整内容，再突然消失、重新淡入 —— 这正是
   * 「一卡一卡」的观感。所以首次挂载、以及每次 focus false→true 的**那一帧
   * render 期间**就同步把进度钉到 0，随后的 playIn 从 0 平滑起播。
   */
  const prevFocusRef = useRef<boolean | null>(null);
  if (prevFocusRef.current === null || (isFocused && !prevFocusRef.current)) {
    if (isFocused) {
      pageFade.setImmediate(0);
    }
  }
  prevFocusRef.current = isFocused;

  /**
   * 真正执行退出：先播淡出，再切换路由 / 执行页内返回。
   *
   * 2026-11-06 精修：两种退出**分开定时**。
   *   · 路由返回（goBack）是真正的「离开」，淡出播满 exit 才走，
   *     否则用户看不到完整的「逐渐消失」；
   *   · 页内返回（then，不换路由）是原地换内容，走 handoffRatio 提前
   *     交接 —— 和 App.tsx 的 Tab/二级页一致，避免「停在最淡状态」的
   *     死区。playIn 不硬归零，从当前进度平滑接上。
   */
  const runExit = (then?: () => void) => {
    // 防连点：返回键连按会起两条 timing 抢同一个 sharedValue
    if (exitingRef.current) {
      return;
    }
    exitingRef.current = true;
    pageFade.playOut();
    if (exitTimer.current) {
      clearTimeout(exitTimer.current);
    }
    const delay = MOTION_ENABLED
      ? then
        ? Math.round(PAGE_FADE.exit * PAGE_FADE.handoffRatio)
        : PAGE_FADE.exit
      : 0;
    exitTimer.current = setTimeout(() => {
      exitTimer.current = null;
      exitingRef.current = false;
      if (then) {
        then();
        // 页内返回（如 GPT-SoVITS 内部子页）不换路由，focus 不会变化，
        // 所以不会触发上面的 playIn —— 必须自己把页面淡回来，否则整页
        // 会一直停在淡出后的最淡状态。等一帧让新内容提交完即可。
        requestAnimationFrame(() => pageFade.playIn());
      } else {
        // 路由返回：当前壳会被卸载 / 失焦，父页的壳 focus→true 时
        // 自己会播 playIn，这里不要重复播。
        navigation.goBack();
      }
    }, delay);
  };

  // 冻结进 ref：Context 值与 BackHandler 监听都保持长期稳定，
  // 不受每次 render 新闭包影响（sharedValue 本身是同一个）。
  const runExitRef = useRef(runExit);
  runExitRef.current = runExit;

  /**
   * 打开页面：focus 变 true（含首次挂载）时淡化浮起到完全显示。
   *
   * ⚠️ 失焦时**不要**主动 playOut：冷启动 / NavigationContainer 初始化期间
   * isFocused 可能短暂为 false，那会让首页先淡出再淡入（闪一下）。
   * 前进 navigate 时旧页本来就被新页盖住，也无需淡出。
   * 「退出时逐渐消失」只由明确的退出动作（requestExit / 硬件返回）触发。
   */
  useEffect(() => {
    if (isFocused) {
      pageFade.playIn();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused]);

  // 硬件返回键：仅在焦点页且能返回时拦截，先淡出再 goBack。
  // Modal（弹窗/表单/菜单）自己订阅的返回监听注册得更晚、会先收到，
  // 所以弹层打开时硬件返回仍由弹层自己消费，不受这里影响。
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.canGoBack()) {
        // 首页：交给系统默认行为（退出应用）
        return false;
      }
      runExitRef.current();
      return true;
    });
    return () => sub.remove();
  }, [isFocused, navigation]);

  // Context 只建一次，避免消费方无谓重渲染。
  useEffect(() => {
    setExitApi({
      requestExit: (then?: () => void) => runExitRef.current(then),
    });
  }, []);

  // 卸载时清掉在途的退出定时器，避免回调打到已卸载的页面上。
  useEffect(
    () => () => {
      if (exitTimer.current) {
        clearTimeout(exitTimer.current);
      }
    },
    [],
  );

  return (
    <SceneExitContext.Provider value={exitApi}>
      <Reanimated.View
        renderToHardwareTextureAndroid={pageFade.hardwareTex}
        style={[styles.fill, pageFade.animatedStyle]}>
        {/* 把本壳的浮起进度下发给页内顶栏（SubHeader 等），转场期间
          顶栏反向抵消位移、钉在屏幕顶部（见 usePinnedTopBarStyle）。 */}
        <PageFadeProgressContext.Provider value={pageFade.progress}>
          {children}
        </PageFadeProgressContext.Provider>
      </Reanimated.View>
    </SceneExitContext.Provider>
  );
};

const styles = StyleSheet.create({
  fill: {flex: 1},
});

/** 页面内取退出 API（供自定义返回键使用）；不在 Drawer 壳内时为 null。 */
export const useSceneExit = (): SceneExitApi | null =>
  useContext(SceneExitContext);
