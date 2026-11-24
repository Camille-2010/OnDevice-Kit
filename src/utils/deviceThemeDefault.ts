/**
 * 全新安装的「界面风格」默认策略（2026-11-15 更新）。
 *
 * 规则：**所有设备一律 MIUIX（rounded）+ 打开磨砂**。
 *
 * 历史：2026-11-13 曾按 Android 版本分流 —— 能确定是 Android 15（API 35）
 * 及以上默认液态玻璃，其余默认 MIUIX + 磨砂。2026-11-15 用户改为「软件默认
 * 主题为 MIUIX 磨砂」，理由是液态玻璃对性能要求更高，部分机型切页 / 滚动会
 * 卡顿、显示不稳定。想用液态玻璃的用户在「设置 → 界面风格」手动切换，切换时
 * 会先弹出风险提醒。因此 **Android 版本不再参与默认风格判定**。
 *
 * 只作用于「第一次安装」。老实例在 UIStore.applyDeviceThemeDefaultOnce()
 * 里被跳过，用户手动选过的风格不会被覆盖。
 *
 * `isAndroid15OrAbove()` 保留为独立的设备能力探测工具（将来若要按性能分级
 * 恢复分流可直接复用），但当前不参与任何默认策略。注入 platform 参数是为了
 * 单测不必改 RN 的只读 Platform.Version。
 */
import {Platform} from 'react-native';

/** Android 15 = API level 35 */
export const ANDROID_15_API = 35;

export type ThemeStyle = 'standard' | 'rounded' | 'liquid-glass';

export type PlatformLike = {OS: string; Version?: unknown};

/** 取 Android API level；非 Android 或读不到时返回 null。 */
const androidApiLevel = (platform: PlatformLike = Platform): number | null => {
  if (platform.OS !== 'android') {
    return null;
  }
  const api = Number.parseInt(String(platform.Version ?? ''), 10);
  return Number.isFinite(api) && api > 0 ? api : null;
};

/**
 * 是否「确定」是 Android 15 及以上。
 * 版本号缺失 / 非法 / 非数字一律返回 false。
 * 仅作能力探测，不参与默认风格判定（见文件头）。
 */
export const isAndroid15OrAbove = (
  platform: PlatformLike = Platform,
): boolean => {
  const api = androidApiLevel(platform);
  return api !== null && api >= ANDROID_15_API;
};

/**
 * 全新安装应落到哪个界面风格：恒定 MIUIX。
 *
 * 保留 platform 入参以维持调用签名与单测可注入性；当前策略不读取它，
 * 避免在真机上因为 ROM 版本号异常而落到性能开销更高的液态玻璃。
 */
export const freshInstallThemeStyle = (
  platform: PlatformLike = Platform,
): ThemeStyle => {
  void platform;
  return 'rounded';
};
