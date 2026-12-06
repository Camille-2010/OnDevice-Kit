/**
 * 液态玻璃背板转场冻结（2026-11-15 切页卡顿优化）。
 *
 * 转场期间两页的玻璃子树同时在场：任何一块玻璃的背板刷新都会让 HWUI 的
 * 离屏合成层（转场 opacity<1）整层重画 —— 这是切页掉帧的常驻来源。转场
 * 起止调用冻结：冻结期间所有玻璃画最后一次的静态画面（原生侧
 * ReactNativeBlurFreezeModule → ReactNativeLiquidGlassView
 * .backdropSuspendedGlobal），转场结束自动恢复实时背板。
 *
 * 引用计数制（2026-11-15）：Tab 切换（runWithFade 定时恢复）与抽屉二级页
 * 转场（transitionStart/End 事件驱动）可能重叠，用持有集合而非布尔值，
 * 全部释放才解冻；每个持有者可选看门狗兜底（事件丢失时不永久冻结）。
 *
 * 经典模块走 interop；老包没有该模块时静默跳过（行为同修复前）。
 *
 * ## 2026-11-16 回归修复：当时默认关闭
 *
 * 用户实测「液态玻璃向下翻动明显卡顿、背景没有完全跟着动、一卡一卡」，
 * 且「翻页不如以前流畅」。根因就在本模块：
 *   · setSuspended(true) 让原生 LiquidGlassView 停止背板重截，只重画
 *     **最后一次静态画面**；而持有窗口是 exit+enter+150 ≈ 930ms
 *     （抽屉看门狗另有 1.5s）。用户往往在转场刚结束就开始滚动，
 *     此时玻璃背板仍是一张不动的照片 —— 「背景不跟着动」由此而来；
 *   · 冻结起止是一次全进程开关切换，叠在淡入淡出上，切页反而更生硬。
 *
 * ## 2026-12-02 重新启用（收窄到「转场窗口」，不再覆盖滚动）
 *
 * 上面两个回归都源于**持有窗口太长/太晚**，不是冻结本身。现在改成：
 *   · 只由 PageFade 的 playIn / playOut 触发（全 App 六条转场路径统一走它），
 *     时长 = 该段动画时长 + 80ms，**动画一结束就解冻**；
 *   · 每次持有都在同一个同步调用里排好释放定时器，不存在「等回调」的路径
 *     —— 结构上不会出现「持有了却没人释放」；
 *   · 冻结时长硬上限 HOLD_MAX_MS（2.5s），任何调用都超不过它；
 *   · App 切后台 / 进入非 active 态立即释放全部持有；
 *   · 模块加载时无条件把原生全局位复位一次（热重载/上次运行可能残留 true）。
 *
 * 为什么这样能省：转场期间内容本身是静止的（只是整页 opacity 在变），
 * 玻璃背板每 33ms 重截一次全屏 + 失效，会逼着「带硬件纹理的整页离屏层」
 * 每帧重合成 —— 这才是打开/返回掉帧、返回首页卡死的主因。冻结后玻璃画
 * 最后一帧静态画面，整层只剩透明度变化，GPU 不再重绘。
 *
 * ⚠️ 绝不能在**滚动**期间持有：那会回到「背景不跟着手指走」的老问题。
 * 所以不要把 hold 挂到 ScrollView / 手势 / 焦点之外的长时间窗口上。
 */
import {AppState, NativeModules} from 'react-native';

/**
 * 全局冻结总开关。
 * true = 仅在「页面转场窗口」内冻结背板（见文件头 2026-12-02 说明）。
 */
export const GLASS_BACKDROP_FREEZE_ENABLED = true;

/**
 * 冻结时长的硬上限（ms）。
 * 只作为 freezeGlassForTransition 的封顶：任何一次冻结都不会超过它，
 * 保证最坏情况也不会把静止画面拖进用户开始滚动的时刻。
 */
const HOLD_MAX_MS = 2500;

type FreezeModule = {setSuspended: (suspended: boolean) => void};

const holders = new Set<number>();
let nextId = 1;

/**
 * setTimeout 的薄封装：在 Node/Jest 环境里对返回的 Timeout 调 unref()。
 *
 * 原因：本模块的释放定时器最长 780ms（动画时长 + 300ms 兜底），jest 的
 * 单个测试文件可能在它触发前就结束并 teardown 环境；此时定时器仍会触发，
 * 去碰已销毁的 NativeModules，打出 "worker failed to exit gracefully"。
 * unref 让定时器不再阻塞进程退出。
 * 生产（Hermes）的 setTimeout 返回数字，没有 unref，可选调用自动跳过。
 */
const later = (fn: () => void, ms: number): void => {
  const t: any = setTimeout(fn, ms);
  t?.unref?.();
};

const getModule = (): FreezeModule | null => {
  try {
    const mod = (NativeModules as Record<string, FreezeModule | undefined>)
      .ReactNativeBlurFreezer;
    return mod ?? null;
  } catch {
    // NativeModules 在 bridge 销毁 / 测试环境 teardown 后取用会抛错。
    // 这里吞掉：拿不到模块等价于「没有冻结能力」，行为与修复前一致。
    return null;
  }
};

const apply = (): void => {
  try {
    getModule()?.setSuspended(
      GLASS_BACKDROP_FREEZE_ENABLED && holders.size > 0,
    );
  } catch {
    // 模块缺失/bridge 未就绪：静默跳过（等同修复前行为）
  }
};

// 启动时无条件复位一次：热重载 / 上一次运行可能把原生全局位留在 true，
// 仅靠「JS 不再调用」不会复位。延后一个宏任务，避开 bundle 求值期
// bridge 尚未就绪的窗口（holders 为空 → 写入 false）。
later(apply, 0);

// App 进入后台 / 非 active：立即释放全部持有。系统可能不回调动画完成，
// 不释放的话回到前台会是一张定格的玻璃。
AppState.addEventListener('change', state => {
  if (state !== 'active') {
    releaseAllGlassBackdrop();
  }
});

/** 释放全部持有（后台/异常恢复用）。 */
export const releaseAllGlassBackdrop = (): void => {
  holders.clear();
  apply();
};

/** 持有一个冻结引用，返回释放用的 id。开关关闭时返回 0（空操作）。 */
export const holdGlassBackdrop = (): number => {
  if (!GLASS_BACKDROP_FREEZE_ENABLED) {
    return 0;
  }
  const id = nextId++;
  holders.add(id);
  apply();
  return id;
};

/** 释放一个冻结引用（未知 id 或重复释放均无害）。 */
export const releaseGlassBackdrop = (id: number): void => {
  if (!GLASS_BACKDROP_FREEZE_ENABLED) {
    return;
  }
  if (holders.delete(id)) {
    apply();
  }
};

/**
 * 转场窗口冻结：返回一个「立即解冻」函数，调用方在**动画真正跑完**时调它。
 *
 * 为什么不再用「duration + 余量」的定时器：
 *   · 定时器只会晚不会早，余量必须留够（80ms+），于是动画结束后玻璃还要
 *     定格几十毫秒 —— 用户此时往往已经开始滑动，那几十毫秒就是「背景不跟手」；
 *   · 定时器在卡顿时还会漂移，留少了会提前解冻（最后一帧重新抓屏、正好卡在收尾）。
 * 所以改成：完成回调里精确释放，定时器只做兜底（duration + 300ms，正常永远
 * 走不到）。释放是幂等的，两条路径都到也只会 apply 一次。
 *
 * 由 PageFade 的 playIn / playOut 调用 —— 那是全 App 页面转场的唯一引擎，
 * 所以 Tab 切换、二级页、Drawer 路由、设置二级页、对话列表↔聊天、
 * GPT-SoVITS、磁盘对话全部自动覆盖，不需要各页面自己接。
 */
export const freezeGlassForTransition = (durationMs: number): (() => void) => {
  if (!GLASS_BACKDROP_FREEZE_ENABLED || durationMs <= 0) {
    return () => {};
  }
  const id = holdGlassBackdrop();
  const release = () => releaseGlassBackdrop(id);
  // 兜底：动画完成回调丢失（页面卸载 / 被取消且没有新动画接管）时释放。
  // 正常路径永远先走回调，这个定时器到点发现 id 已释放，空转一次。
  later(release, Math.min(durationMs + 300, HOLD_MAX_MS));
  return release;
};

/** 兼容旧调用的便捷封装：立即持有，seconds 后自动释放。 */
export const setGlassBackdropFrozen = (
  frozen: boolean,
  seconds = 0.45,
): void => {
  if (frozen) {
    const id = holdGlassBackdrop();
    later(() => releaseGlassBackdrop(id), seconds * 1000);
  } else {
    // frozen=false = 释放全部（旧调用点语义）
    releaseAllGlassBackdrop();
  }
};

// ---- 抽屉二级页转场接入（2026-11-15）----
// React Navigation 的 Drawer.Navigator 会发 transitionStart/End 事件；
// 二级页的滑入滑出此前不在 runWithFade 冻结覆盖内。单持有者 +
// 看门狗（事件丢失时自动解冻，不永久冻结）。
// 2026-11-16：1.5s → 600ms。即使重新启用冻结，也不能让玻璃在用户
// 已经开始滚动之后还停在一张静态画面上。
let drawerHoldId: number | null = null;

export const glassBackdropDrawerTransition = (phase: 'start' | 'end'): void => {
  if (phase === 'start') {
    if (drawerHoldId == null) {
      drawerHoldId = holdGlassBackdrop();
      later(() => {
        if (drawerHoldId != null) {
          releaseGlassBackdrop(drawerHoldId);
          drawerHoldId = null;
        }
      }, 600);
    }
  } else if (drawerHoldId != null) {
    releaseGlassBackdrop(drawerHoldId);
    drawerHoldId = null;
  }
};
