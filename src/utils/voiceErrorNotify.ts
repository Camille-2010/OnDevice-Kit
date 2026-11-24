import {safeAlert} from './safeAlert';

/**
 * 语音功能失败统一弹窗（2026-11-22 用户要求：语音功能哪一步失败了都要有
 * 弹窗报错，不许静默）。
 *
 * 与页面内联错误并存：内联负责停留查看，弹窗负责"立刻知道失败了"。
 * 聊天链路例外——TTSStore 的 fromChat 错误已有 TTSErrorDialog 全局弹窗，
 * 调用方要避开重复弹。
 */
export function notifyVoiceError(title: string, message: string): void {
  try {
    safeAlert(title, message);
  } catch {
    // 弹窗不可用（单测/极端环境）：绝不影响主流程
  }
}
