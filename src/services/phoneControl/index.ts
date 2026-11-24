import NativePhoneControl from '../../specs/NativePhoneControl';

/**
 * 「操作手机」对外的执行层。
 *
 * 分工：
 *   · 原生（AccessibilityService）负责截屏、派发手势、读控件树
 *   · 这里负责**策略**：坐标安全区、滑动时长、点击吸附
 *
 * 策略放在 JS 侧而不是原生，是为了能跟探针脚本保持同一套规则
 * （探针已经用真机标定过，两边行为一致才不会「探针能过、App 里点偏」）。
 */

export const PHONE_CONTROL_NATIVE_READY = !!NativePhoneControl;

const native = () => {
  if (!NativePhoneControl) {
    throw new Error('当前安装包不含「操作手机」原生模块，请重新打包安装');
  }
  return NativePhoneControl;
};

export interface ScreenShot {
  /** 不带 `data:image/png;base64,` 前缀的 PNG base64。 */
  base64: string;
  width: number;
  height: number;
}

/** 截全屏（分辨率与 screenSize 一致）。 */
export async function captureScreen(): Promise<ScreenShot> {
  const mod = native();
  const [base64, size] = await Promise.all([
    mod.takeScreenshot(),
    mod.screenSize(),
  ]);
  return {base64, width: size.width, height: size.height};
}

export interface TapResult {
  ok: boolean;
  /** 实际点击的像素坐标（可能被吸附过）。 */
  x: number;
  y: number;
  snapped: boolean;
  /** 吸附到的控件文字，便于排查。 */
  label: string;
}

/**
 * 点按。默认先做**控件吸附**：
 *
 * 模型给的是 0~999 归一化的视觉估计，实测单点偏差 0~13px；开关、复选框这类
 * 小控件只有 60~90px，边缘误差就会点空。吸附把它对到最近可点击控件的中心，
 * 命中率从「大概率」变成「几乎必然」。吸附半径 160px，超出则认为附近没有
 * 可点控件（比如点在空白区域），保持原坐标。
 */
export async function tapAt(
  x: number,
  y: number,
  opts: {snap?: boolean} = {},
): Promise<TapResult> {
  const mod = native();
  let px = Math.round(x);
  let py = Math.round(y);
  let snapped = false;
  let label = '';
  if (opts.snap !== false) {
    try {
      const s = await mod.snapToClickable(px, py);
      // 只在吸附确实生效时才采用，避免控件树异常把点带偏
      if (s.snapped) {
        px = s.x;
        py = s.y;
        snapped = true;
        label = s.label;
      }
    } catch {
      // 吸附失败不影响点击本身
    }
  }
  const ok = await mod.tap(px, py);
  return {ok, x: px, y: py, snapped, label};
}

/**
 * 滑动前的安全区收敛 + 时长自适应（与探针脚本同一套规则）。
 *
 * 左右 6% / 顶 5% / 底 7%：从这些区域起手会被系统认成「返回」或「上滑回桌面」，
 * 动作名义上执行了，实际什么都没滑到。
 */
export function planSwipe(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  height: number,
): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  durationMs: number;
  clamped: boolean;
} {
  const insetX = Math.round(width * 0.06);
  const insetTop = Math.round(height * 0.05);
  const insetBottom = Math.round(height * 0.07);
  const clamp = (v: number, min: number, max: number) =>
    Math.max(min, Math.min(max, v));

  const sx1 = Math.round(clamp(x1, insetX, width - insetX - 1));
  const sy1 = Math.round(clamp(y1, insetTop, height - insetBottom - 1));
  const sx2 = Math.round(clamp(x2, insetX, width - insetX - 1));
  const sy2 = Math.round(clamp(y2, insetTop, height - insetBottom - 1));

  const dist = Math.hypot(sx2 - sx1, sy2 - sy1);
  // 约 2px/ms；低于 300 容易变 fling（冲过头），高于 900 会变成拖拽
  const durationMs = Math.max(300, Math.min(900, Math.round(dist / 2)));

  return {
    x1: sx1,
    y1: sy1,
    x2: sx2,
    y2: sy2,
    durationMs,
    clamped:
      sx1 !== Math.round(x1) ||
      sy1 !== Math.round(y1) ||
      sx2 !== Math.round(x2) ||
      sy2 !== Math.round(y2),
  };
}

/** 滑动（自动收敛到安全区、自动定时长）。 */
export async function swipeOn(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  height: number,
): Promise<{ok: boolean; plan: ReturnType<typeof planSwipe>}> {
  const mod = native();
  const plan = planSwipe(x1, y1, x2, y2, width, height);
  const ok = await mod.swipe(
    plan.x1,
    plan.y1,
    plan.x2,
    plan.y2,
    plan.durationMs,
  );
  return {ok, plan};
}

export const longPressAt = async (
  x: number,
  y: number,
  durationMs = 800,
): Promise<boolean> =>
  native().longPress(Math.round(x), Math.round(y), durationMs);

export const pressBack = (): Promise<boolean> => native().back();

export const pressHome = (): Promise<boolean> => native().home();

export const launchApp = (packageName: string): Promise<boolean> =>
  native().launchApp(packageName);

export const currentPackageName = (): Promise<string> =>
  native().currentPackageName();

export const screenSize = async (): Promise<{
  width: number;
  height: number;
}> => {
  const s = await native().screenSize();
  return {width: s.width, height: s.height};
};

/**
 * 向当前聚焦的输入框写入文本（无障碍 SET_TEXT）。
 * AutoGLM 的 Type 动作走这里——中文原生支持（探针的 adb 方案做不到）。
 */
export const typeText = (text: string): Promise<boolean> =>
  native().typeText(text);

/** 导出控件树（JSON 字符串），排查「为什么点不中」时用。 */
export const dumpNodes = (): Promise<string> => native().dumpNodes();

/** 只算吸附结果、不执行点击（用于校验/调试）。 */
export const snapAt = async (
  x: number,
  y: number,
): Promise<{x: number; y: number; snapped: boolean; label: string}> =>
  native().snapToClickable(Math.round(x), Math.round(y));

/**
 * 手势能力探针：屏幕正中做一次 1px 的短滑。
 *
 * 为什么是 1px：小于任何列表的 touch slop（通常 8px），不会真的滚动任何界面，
 * 但足以让系统走完一次完整的 `dispatchGesture` 流程 —— 返回 true 就说明
 * 「无障碍服务确实拿到了派发手势的能力」，不用靠 dumpsys 猜。
 */
export async function probeGesture(): Promise<boolean> {
  const mod = native();
  const {width, height} = await mod.screenSize();
  const cx = Math.round(width / 2);
  const cy = Math.round(height / 2);
  try {
    return await mod.swipe(cx, cy, cx, cy + 1, 120);
  } catch {
    return false;
  }
}
