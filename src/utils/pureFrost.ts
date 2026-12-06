/**
 * MIUIX 半透明档「纯磨砂」独立开关（2026-12-03）。
 *
 * ## 背景（为什么要单独走一条路）
 * MIUIX 半透明档要的是「会流动的纯磨砂」：下滑时玻璃里的内容跟着手指走，
 * 但没有液态玻璃的边缘折射 / 反色 / 高光 / 自带白色。
 * 原生侧（ReactNativeLiquidGlassView）其实早就写好了「物理摘掉 shader、只留
 * 抓屏 + 高斯模糊」的实现，但它由一个 codegen prop `flatFrost` 触发 ——
 * 实测这个 prop 在本机 ROM / 新架构下从未下发到 Kotlin（20 个玻璃视图全是
 * false、setter 0 次调用），导致此前每次改动都是死代码，用户看到的仍是液态玻璃。
 *
 * ## 这条路
 * 改走项目里**已验证可用**的 NativeModule 桥 `ReactNativeBlurFreezer`
 * （与转场冻结 setSuspended 同一条通道，见 glassFreeze.ts），单独下发一个全局
 * 开关 `setPureFrostEnabled`。原生侧把它与旧 prop 取或，驱动效果链摘/挂 shader。
 * 液态玻璃 / 标准 / 实底 / 关磨砂一律下发 false，观感零变化。
 *
 * 用 MobX reaction 订阅主题三要素，任何入口改主题（设置页开关、出厂默认、
 * hydration 回填）都会自动同步；模块加载时无条件复位一次，覆盖热重载残留。
 */
import {NativeModules, Platform} from 'react-native';
import {reaction} from 'mobx';

import {uiStore} from '../store';

type FreezerModule = {
  setPureFrostEnabled?: (enabled: boolean) => void;
  /** 诊断日志开关，仅开发验证期调用 */
  setPureFrostDiag?: (enabled: boolean) => void;
};

const getModule = (): FreezerModule | null => {
  try {
    return (
      (NativeModules as Record<string, FreezerModule | undefined>)
        .ReactNativeBlurFreezer ?? null
    );
  } catch {
    return null;
  }
};

/**
 * 当前是否应开启纯磨砂：MIUIX（rounded）+ 开磨砂 + 选半透明 + 设备支持原生玻璃。
 * 与 GlassSurface 里走原生玻璃分支的判定完全一致（translucentFrostedMode），
 * 这里展开写只是为了不在工具模块反向依赖 theme/frosted 的 UI store 取值时机。
 */
const hasNativeGlass = (): boolean =>
  Platform.OS === 'android' &&
  Number.parseInt(String(Platform.Version), 10) >= 33;

const shouldPureFrost = (): boolean =>
  uiStore.themeStyle === 'rounded' &&
  uiStore.frosted === true &&
  uiStore.frostedTranslucent === true &&
  hasNativeGlass();

let started = false;
let lastApplied: boolean | null = null;

const apply = (): void => {
  const want = shouldPureFrost();
  if (__DEV__) {
    console.log(
      '[pureFrost] apply want=',
      want,
      'last=',
      lastApplied,
      'mod=',
      !!getModule(),
      'theme=',
      uiStore.themeStyle,
      'frosted=',
      uiStore.frosted,
      'translucent=',
      uiStore.frostedTranslucent,
    );
  }
  if (lastApplied === want) {
    return;
  }
  lastApplied = want;
  try {
    getModule()?.setPureFrostEnabled?.(want);
  } catch {
    // 老包没有该桥方法 / bridge 未就绪：静默跳过，退回原 prop 行为
  }
};

/** 开发验证期打开原生诊断日志（正式验证通过后不再调用）。 */
export const setPureFrostDiag = (enabled: boolean): void => {
  try {
    getModule()?.setPureFrostDiag?.(enabled);
  } catch {
    // 老包无此方法：忽略
  }
};

/**
 * 启动同步。幂等，重复调用无副作用。
 * 订阅 themeStyle / frosted / frostedTranslucent 三个字段；任何一处变化都重算下发。
 */
export const startPureFrostSync = (): void => {
  if (__DEV__) {
    console.log('[pureFrost] start called');
  }
  if (started) {
    return;
  }
  started = true;

  // 开发诊断包自动打开原生日志，便于 logcat 验证纯磨砂开关真的下发到原生。
  // 正式包 __DEV__=false，不调用、不打日志，零开销。
  if (__DEV__) {
    setPureFrostDiag(true);
  }

  // 模块加载即复位一次并强制下发（覆盖热重载 / 上次运行残留的原生全局位）。
  lastApplied = null;
  apply();

  reaction(
    () => [
      uiStore.themeStyle,
      uiStore.frosted,
      uiStore.frostedTranslucent,
    ] as const,
    () => apply(),
  );
};
