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
import {
  PAGE_FADE,
  PageFadeApiContext,
  PageFadeProgressContext,
  usePageFade,
} from './PageFade';

/**
 * Drawer 场景转场壳 —— 负责**每一个独立路由页面**的打开与退出：
 *
 *   · 打开（focus → true）：整页从下方 rise 处浮起，同时由淡到实
 *     （2026-12-02 上午曾去掉淡化，当晚按用户要求恢复，见 PageFade.tsx）；
 *   · 退出（返回键 / 硬件返回）：旧页先淡出下沉再交接（goBack）；
 *     父页重新获得焦点时自己再播一次淡入浮起。
 *
 * 2026-12-05：把本壳的 PageFadeApi 通过 PageFadeApiContext 下发，
 * 让「页内切换」类子页（设置 list↔二级页等）复用外层轨道，不再叠第二层。
 *
 * ## 历史（避免走回头路）
 *
 * 2026-11-06 上午曾把这里退化成纯 Context 壳（用户要求「删除所有翻页和
 * 退出的动画效果」），当时删的是**整页右滑离场**那种横向翻页。
 * 2026-12-02 一度删掉整页透明度渐变、只留位移，当天晚上又恢复
 * 「逐渐消失 + 逐渐显现」。
 * **依旧不做任何整页横向位移 / 缩放 / 翻页**。
 *
 * 更早的坑（2026-11-05~06）：这里一度叠了「整页上浮 + 视差 + fade +
 * 几十个 Entrance 区块动画」四层，观感「错杂、改了比没改更糟」。现在
 * 只有**一层**页面级轨道（见 PageFade.tsx），Entrance 已静态化，不再叠加。
 *
 * 性能：整页仅一块半透明层，进度由 Reanimated 在 UI 线程插值，
 * JS 主线程不参与。
 */

/** 退出动画 API（SceneEnterShell 提供，SubHeader/页面返回键消费）。 */
export interface SceneExitApi {
  /**
   * 执行退出：先播本壳的淡出下沉，再在交接点执行回调（默认 goBack 返回
   * 上级路由）。页内返回（传 then）在 `exit * handoffRatio` 处换内容并
   * 自动补播淡入；路由返回等完整 `exit` 再 goBack。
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
   * 卸载标志：退出兜底的 setTimeout 可能落在壳卸载之后（goBack 成功但仍然
   * 排了一个 80ms 的检查）。那时不能再调 playIn —— 它会 setState 硬件纹理。
   */
  const mountedRef = useRef(true);

  /**
   * ⚠️ 首帧必须**已经**停在浮起起点，不能等 useEffect 再归零。
   *
   * useEffect 在 commit / paint 之后才跑：若让 progress 以 1（标准位置）
   * 出生，用户会先看到一帧已落位的内容，再突然跳到下方重新浮起 —— 这正是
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
   * 真正执行退出：旧页淡出下沉，播完再切换路由 / 执行页内返回。
   *
   *   · 路由返回（goBack）：等完整 `exit`，淡出播完再返回；
   *     本壳随后卸载/失焦，父页 focus→true 时自己播淡入浮起；
   *   · 页内返回（then，不换路由）：在交接比例处换内容，然后自己补播一次
   *     淡入浮起（focus 不变，不会自动触发）。
   *
   * 两种延时都用 `PAGE_FADE` 的常量算，不在这里写死毫秒。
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
      /**
       * 淡出态收回：只给「仍在焦点」的页补播。
       *
       * SubHeader 的 onBack 也可能是路由返回（goBack）：此时本页已失焦，
       * 再 playIn 会在离场页上多播一次浮起。所以等导航状态提交后再判断。
       * ⚠️ 调用方必须保证它一定会走到（见下面两处）—— 淡出停在 floor
       * 就是"整页淡淡地挂在那里"，比没有动画严重得多。
       */
      const replayIfFocused = () => {
        setTimeout(() => {
          if (mountedRef.current && navigation.isFocused()) {
            pageFade.playIn();
          }
        }, 0);
      };
      if (then) {
        try {
          then();
        } finally {
          // 页内返回（如 GPT-SoVITS 内部子页）不换路由，focus 不会变化，
          // 不会自动触发 playIn —— 必须自己收回来。放 finally 是防 then()
          // 抛错时页面停在淡出态。
          replayIfFocused();
        }
      } else {
        // 路由返回：当前壳会被卸载 / 失焦，父页的壳 focus→true 时
        // 自己会播 playIn，这里不要重复播。
        navigation.goBack();
        // 兜底：goBack 没生效（已在栈底 / 被别处拦下）时本页仍在前台，
        // 淡出态必须收回。80ms 留给导航状态提交；真返回成功时
        // isFocused() 已是 false，这里不会多播。
        setTimeout(() => {
          if (mountedRef.current && navigation.isFocused()) {
            pageFade.playIn();
          }
        }, 80);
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

  // 卸载时清掉在途的退出定时器，并立起 mounted 标志：退出兜底的 80ms
  // 检查可能正好落在卸载之后，那时不能再写组件内 state。
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (exitTimer.current) {
        clearTimeout(exitTimer.current);
        exitTimer.current = null;
      }
    };
  }, []);

  return (
    <SceneExitContext.Provider value={exitApi}>
      <Reanimated.View
        renderToHardwareTextureAndroid={pageFade.hardwareTex}
        style={[styles.fill, pageFade.animatedStyle]}>
        {/* 把本壳的浮起进度下发给页内顶栏（SubHeader 等），转场期间
          顶栏反向抵消位移、钉在屏幕顶部（见 usePinnedTopBarStyle）。 */}
        <PageFadeProgressContext.Provider value={pageFade.progress}>
          {/* 同时把整条转场 API 下发：页内切换（如设置二级页）应复用
            外层这条轨道，避免双层转场叠加 / 双份硬件纹理。页面拿到
            null（非 Drawer 嵌入）时自管 usePageFade，行为不变。 */}
          <PageFadeApiContext.Provider value={pageFade}>
            {children}
          </PageFadeApiContext.Provider>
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
