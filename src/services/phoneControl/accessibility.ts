import {Platform} from 'react-native';

import NativePhoneControl from '../../specs/NativePhoneControl';

/**
 * 「操作手机」所需的无障碍权限状态。
 *
 * 原生侧是一个 AccessibilityService，同时提供三件事：
 *   · takeScreenshot()   —— Android 11+ 直接截全屏，不弹录屏授权
 *   · dispatchGesture()  —— 点按 / 长按 / 滑动
 *   · rootInActiveWindow —— 控件树，用来把模型坐标吸附到真实控件中心
 *
 * `NativePhoneControl` 为 null 只可能是 iOS 或还没打包含原生模块的包，
 * 这时返回 'unknown' 而不是 'denied'，界面才能如实区分「没开」和「没接」。
 */
export type AccessibilityStatus =
  /** 已开启。 */
  | 'granted'
  /** 系统里确认没开。 */
  | 'denied'
  /** 原生模块缺失（iOS / 旧包）。 */
  | 'unknown'
  /** 非 Android 平台，此功能不存在。 */
  | 'unsupported';

/** 查询当前无障碍权限状态。永不抛错。 */
export const queryAccessibilityStatus =
  async (): Promise<AccessibilityStatus> => {
    if (Platform.OS !== 'android') {
      return 'unsupported';
    }
    if (!NativePhoneControl) {
      return 'unknown';
    }
    try {
      const on = await NativePhoneControl.isAccessibilityEnabled();
      return on ? 'granted' : 'denied';
    } catch {
      // 原生调用失败（服务被系统回收等）按「没开」处理，让用户去设置里确认
      return 'denied';
    }
  };

/** 跳转系统无障碍设置页。返回是否成功唤起。 */
export const openAccessibilitySettings = async (): Promise<boolean> => {
  if (Platform.OS !== 'android' || !NativePhoneControl) {
    return false;
  }
  try {
    return await NativePhoneControl.openAccessibilitySettings();
  } catch {
    return false;
  }
};

/** 状态 → 界面文案。 */
export const describeAccessibilityStatus = (
  status: AccessibilityStatus,
): {label: string; tone: 'ok' | 'warn' | 'muted'} => {
  switch (status) {
    case 'granted':
      return {label: '已开启', tone: 'ok'};
    case 'denied':
      return {label: '未开启', tone: 'warn'};
    case 'unsupported':
      return {label: '当前平台不支持', tone: 'warn'};
    default:
      return {label: '待检测', tone: 'muted'};
  }
};
