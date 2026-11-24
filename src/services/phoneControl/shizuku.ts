import NativeShizuku from '../../specs/NativeShizuku';

/**
 * Shizuku 通道 JS 封装——「高级」点击通路（第 4 层）。
 *
 * 用法：无障碍点击被 App 风控拦截时，切 Shizuku 点击。
 * 文字输入仍走无障碍 SET_TEXT（Shizuku 的 input text 不支持中文）。
 */

const native = () => {
  if (!NativeShizuku) {
    throw new Error('当前安装包不含 Shizuku 原生模块');
  }
  return NativeShizuku;
};

/** Shizuku 是否在运行。 */
export const isShizukuRunning = (): Promise<boolean> => {
  try {
    return native().isShizukuRunning();
  } catch {
    return Promise.resolve(false);
  }
};

/** Shizuku 权限是否已授权（binder 存活 + API 权限）。 */
export const isShizukuPermissionGranted = (): Promise<boolean> => {
  try {
    return native().isShizukuPermissionGranted();
  } catch {
    return Promise.resolve(false);
  }
};

/** 请求 Shizuku 权限（弹 Shizuku Manager 的授权对话框）。 */
export const requestShizukuPermission = (): Promise<boolean> => {
  try {
    return native().requestShizukuPermission();
  } catch {
    return Promise.resolve(false);
  }
};

/** Shizuku 点击（shell 级 `input tap`，坐标为屏幕绝对像素）。 */
export const shizukuTap = (x: number, y: number): Promise<boolean> => {
  try {
    return native().shizukuTap(x, y);
  } catch {
    return Promise.resolve(false);
  }
};

/** Shizuku 滑动。 */
export const shizukuSwipe = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  durationMs: number,
): Promise<boolean> => {
  try {
    return native().shizukuSwipe(x1, y1, x2, y2, durationMs);
  } catch {
    return Promise.resolve(false);
  }
};

/** Shizuku 通道的完整状态（小白引导用）。 */
export type ShizukuStatus =
  | 'ready'
  | 'running_no_permission'
  | 'not_running'
  | 'not_installed'
  | 'unknown';

/** 一步到位地检测 Shizuku 全链路状态。 */
export async function getShizukuStatus(): Promise<ShizukuStatus> {
  try {
    const running = await isShizukuRunning();
    if (!running) {
      // pingBinder false = Shizuku Manager 没开或没装
      return 'not_running';
    }
    const granted = await isShizukuPermissionGranted();
    if (!granted) {
      return 'running_no_permission';
    }
    return 'ready';
  } catch {
    return 'unknown';
  }
}

/** 给小白看的 Shizuku 状态文案。 */
export function shizukuStatusText(status: ShizukuStatus): string {
  switch (status) {
    case 'ready':
      return '✅ Shizuku 已就绪';
    case 'running_no_permission':
      return '⚠️ Shizuku 在运行但需要授权';
    case 'not_running':
      return 'Shizuku 未运行——请打开 Shizuku Manager 启动';
    case 'not_installed':
      return '请先安装 Shizuku Manager（Play 商店搜 "Shizuku"）';
    default:
      return '无法检测 Shizuku 状态';
  }
}
