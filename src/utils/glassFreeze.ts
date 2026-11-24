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
 * ## 2026-11-16 回归修复：默认关闭全局冻结
 *
 * 用户实测「液态玻璃向下翻动明显卡顿、背景没有完全跟着动、一卡一卡」，
 * 且「翻页不如以前流畅」。根因就在本模块：
 *   · setSuspended(true) 让原生 LiquidGlassView 停止背板重截，只重画
 *     **最后一次静态画面**；而持有窗口是 exit+enter+150 ≈ 930ms
 *     （抽屉看门狗另有 1.5s）。用户往往在转场刚结束就开始滚动，
 *     此时玻璃背板仍是一张不动的照片 —— 「背景不跟着动」由此而来；
 *   · 冻结起止是一次全进程开关切换，叠在淡入淡出上，切页反而更生硬。
 *
 * 现在默认 false：hold/release 全部变成空操作，原生侧永远实时跟随。
 * 代码、原生模块与 App.tsx 的调用点都保留，需要 A/B 对比时把开关改回
 * true 即可（重新启用前请确认看门狗贴住真实转场时长，别再用 1.2/1.5s）。
 */
import {NativeModules} from 'react-native';

/**
 * 全局冻结总开关。
 * false = 恢复 2026-11-15 之前「玻璃背板实时跟随滚动 / 切页」的行为。
 */
// ⚠️ 2026-11-17 起默认 false（其他会话实测决定，勿擅自改回 true）：
// 冻结方案两轮实测均有问题——①引用泄漏致永久定格（已修但信任已损）；
// ②持有窗会拖进用户滚动期，「背景不跟着动一卡一卡」。真磨砂
// （REAL_FROSTED）需要背板实时跟随，冻结与之冲突。转场期的栅格化
// 尖峰接受现状；如需重启冻结方案，必须真机逐页 A/B 验证后再改。
export const GLASS_BACKDROP_FREEZE_ENABLED = false;

type FreezeModule = {setSuspended: (suspended: boolean) => void};

const holders = new Set<number>();
let nextId = 1;

const getModule = (): FreezeModule | null => {
  const mod = (NativeModules as Record<string, FreezeModule | undefined>)
    .ReactNativeBlurFreezer;
  return mod ?? null;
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

// 关闭状态下主动清一次原生全局位：热重载 / 上一次运行可能把
// backdropSuspendedGlobal 留在 true，仅靠「JS 不再调用」不会复位。
// 延后一个宏任务，避开 bundle 求值期 bridge 尚未就绪的窗口。
if (!GLASS_BACKDROP_FREEZE_ENABLED) {
  setTimeout(apply, 0);
}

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

/** 兼容旧调用的便捷封装：立即持有，seconds 后自动释放。 */
export const setGlassBackdropFrozen = (
  frozen: boolean,
  seconds = 0.45,
): void => {
  if (frozen) {
    const id = holdGlassBackdrop();
    setTimeout(() => releaseGlassBackdrop(id), seconds * 1000);
  } else {
    // frozen=false = 释放全部（旧调用点语义）
    for (const id of Array.from(holders)) {
      releaseGlassBackdrop(id);
    }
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
      setTimeout(() => {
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
