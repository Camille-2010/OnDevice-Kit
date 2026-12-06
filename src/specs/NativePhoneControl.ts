import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

/** 屏幕像素尺寸（含状态栏与导航栏，与截图像素一一对应）。 */
export type PhoneControlSize = {
  width: number;
  height: number;
};

/** 坐标吸附结果。 */
export type PhoneControlSnap = {
  x: number;
  y: number;
  /** true = 确实吸附到了某个可点击控件；false = 原样返回。 */
  snapped: boolean;
  /** 吸附到的控件文字（用于日志排查，可能为空）。 */
  label: string;
};

/**
 * 「操作手机」原生桥（Android 无障碍服务）。
 *
 * 一个 AccessibilityService 同时提供两种能力，不需要 Shizuku / adb / 录屏授权：
 *   · takeScreenshot()   —— Android 11+（API 30）直接截全屏
 *   · dispatchGesture()  —— 点按 / 长按 / 滑动（API 24+）
 *
 * ⚠️ 设备侧必须先在「系统设置 → 无障碍」里启用本应用的服务，
 *    否则所有方法都会 reject（E_NOT_ENABLED）。
 * ⚠️ takeScreenshot 在 Android 11 以下不可用（系统没有该 API），
 *    会 reject（E_UNSUPPORTED）。
 */
export interface Spec extends TurboModule {
  /** 无障碍服务当前是否真的连上了（可用于判断能否执行手势）。 */
  isAccessibilityEnabled(): Promise<boolean>;
  /** 打开系统无障碍设置页。 */
  openAccessibilitySettings(): Promise<boolean>;
  /**
   * 截取全屏，返回**不带前缀**的 base64 PNG。
   * 分辨率与 screenSize() 完全一致，坐标可直接对应。
   */
  takeScreenshot(): Promise<string>;
  screenSize(): Promise<PhoneControlSize>;
  /** 点按。坐标为屏幕绝对像素。 */
  tap(x: number, y: number): Promise<boolean>;
  /** 滑动。durationMs 建议 300~900，太短会变成 fling。 */
  swipe(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number,
  ): Promise<boolean>;
  longPress(x: number, y: number, durationMs: number): Promise<boolean>;
  /** 全局返回。 */
  back(): Promise<boolean>;
  /** 回到桌面。 */
  home(): Promise<boolean>;
  /** 按包名启动应用（走 Launcher Intent，不需要无障碍）。 */
  launchApp(packageName: string): Promise<boolean>;
  /** 当前前台应用的包名。 */
  currentPackageName(): Promise<string>;
  /**
   * 把 (x, y) 吸附到附近可点击控件的中心。
   *
   * 模型给的是 0~999 归一化的视觉估计，常见 5~15px 误差；
   * 有了控件树就能校正到控件中心，小图标 / 密集列表命中率显著提升。
   */
  snapToClickable(x: number, y: number): Promise<PhoneControlSnap>;
  /**
   * 向当前聚焦的输入框写入文本（无障碍 SET_TEXT，中文原生支持）。
   * AutoGLM 的 Type 动作走这里；需先 Tap 输入框聚焦。
   */
  typeText(text: string): Promise<boolean>;
  /**
   * 按元素编号直接执行节点动作（语义级操作，不走坐标）：
   *   action: "click" | "settext" | "focus" | "scrollforward" |
   *           "scrollbackward" | "longclick"
   * text 为 settext 的内容。返回 ok（是否执行成功）+ 控件中心坐标
   * （失败时调用方回落到坐标点击）。
   * 元素编号必须与 dumpNodes 的遍历顺序一致（同一个确定性 BFS）。
   */
  performNodeAction(
    index: number,
    action: string,
    text: string,
  ): Promise<{ok: boolean; x: number; y: number}>;
  /** 导出当前界面的控件树（JSON 字符串，调试用）。 */
  dumpNodes(): Promise<string>;
}

export default TurboModuleRegistry.get<Spec>('PhoneControl');
