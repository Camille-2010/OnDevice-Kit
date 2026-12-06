import * as React from 'react';

/**
 * 位图 `<Image>` 的「慢速续试」（2026-12-05）。
 *
 * 背景：`Icon3D` / `useImageRetry` 的常规重试只有 6 次、约 11 秒，用尽后
 * **永久放弃**。小米 12 实测：冷启动后「我的」页三张卡片的图标 10 分钟都没
 * 出现 —— 启动后那段「图片请求拿不到结果」的窗口比 11 秒长得多，重试在
 * 窗口内就用完了，之后只剩用户手动切页重新挂载这一条路。
 *
 * 这里在常规重试用尽**之后**接一段低频续试：5s → 10s → 20s → …（上限 60s），
 * 共 8 次、约 4 分钟。拿不到就再等一轮，拿到了立即停。
 *
 * ⚠️ 只对「用尽后仍未 onLoad」的图生效：已加载成功的图
 * （`loadedAttempt.current === attempt`）一次定时器都不会建，观感零变化。
 * 调用方的 `bump` 必须不受 MAX_RETRY 封顶。
 */

/** 第 n 次（从 0 起）慢速续试的延迟。 */
export const slowRetryDelayFor = (n: number): number =>
  Math.min(5000 * Math.pow(2, n), 60000);

const SLOW_RETRY_COUNT = 8;

export function useSlowImageRetry(args: {
  attempt: number;
  maxRetry: number;
  loadedAttempt: React.MutableRefObject<number>;
  bump: () => void;
  /** false 时不启用（没有图片源时）。默认 true。 */
  enabled?: boolean;
}): void {
  const {attempt, maxRetry, loadedAttempt, bump} = args;
  const enabled = args.enabled ?? true;
  React.useEffect(() => {
    if (!enabled || attempt < maxRetry || loadedAttempt.current === attempt) {
      return;
    }
    const n = attempt - maxRetry;
    if (n >= SLOW_RETRY_COUNT) {
      return;
    }
    const t = setTimeout(() => {
      if (loadedAttempt.current !== attempt) {
        bump();
      }
    }, slowRetryDelayFor(n));
    return () => clearTimeout(t);
  }, [enabled, attempt, maxRetry, loadedAttempt, bump]);
}
