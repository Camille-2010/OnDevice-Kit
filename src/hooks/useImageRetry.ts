import * as React from 'react';
import {AppState} from 'react-native';

import {useSlowImageRetry} from './useSlowImageRetry';

/**
 * 位图 `<Image>` 的「静默失败」自愈（2026-12-02）。
 *
 * 背景见 `src/components/Icon3D.tsx` 文件头：低内存 / ROM 抢内存时 Fresco 会
 * 静默丢弃请求或解码失败，`<Image>` 拿不到 drawable 就画空白，而且**自己不会
 * 重试** —— 用户看到「图标/头像偶尔不显示，切到别的页面再回来又好了」。
 *
 * `Icon3D` 与 `UserAvatar` 各自内联了一套同样的逻辑（UserAvatar 还带 spark
 * 兜底状态机，不适合抽象）。本 hook 抽的是「没有兜底、只需要自愈」的通用版，
 * 供聊天里的对方头像（`Avatar.tsx`）、TTS 引擎 logo（`EngineLogo.tsx`）这类
 * 裸 `<Image>` 使用。
 *
 * 行为（正常路径零变化）：
 *   1. `onError` → 指数退避后换 key 重建 Image，重新发一次请求；
 *   2. 看门狗：既没 onLoad 也没 onError（请求被静默吞掉）时同样重建；
 *   3. 回到前台时，若重试已用尽仍未成功，再补一次
 *      （只在用尽后才动，避免启动瞬间的 AppState 'active' 把每个图都白重建）。
 *   4. 用尽后进入慢速续试（`useSlowImageRetry`）：5s→10s→…，共 8 次、约 4 分钟。
 *
 * ⚠️ 调用方必须把 `attempt` 拼进 `<Image>` 的 `key`，否则重建不会发生。
 */

const DEFAULT_MAX_RETRY = 6;
/** 首次重试延迟；之后按 2 的幂退避，上限 MAX_DELAY_MS。 */
const BASE_DELAY_MS = 400;
const MAX_DELAY_MS = 3000;
/** 超过这个时间还没 onLoad 就当作请求丢了（正常远小于它）。 */
const WATCHDOG_MS = 1500;

const delayFor = (attempt: number): number =>
  Math.min(BASE_DELAY_MS * Math.pow(2, attempt), MAX_DELAY_MS);

export type ImageRetry = {
  /** 第几次尝试：拼进 `<Image key>`，值变化 = 重新挂载 = 重新发请求。 */
  attempt: number;
  /** 挂到 `<Image onLoad>`。 */
  onLoad: () => void;
  /** 挂到 `<Image onError>`。 */
  onError: () => void;
};

export function useImageRetry(opts?: {
  maxRetry?: number;
  /** false 时不启用任何定时器/监听（例如没有图片源时）。默认 true。 */
  enabled?: boolean;
}): ImageRetry {
  const maxRetry = opts?.maxRetry ?? DEFAULT_MAX_RETRY;
  const enabled = opts?.enabled ?? true;

  const [attempt, setAttempt] = React.useState(0);
  /**
   * 记录「哪一次尝试已经 onLoad」，而不是布尔值 —— 用布尔值就必须在
   * attempt 变化时重置，而 onLoad 可能先于 effect 到达（缓存命中时），
   * 标记会被错误抹掉、看门狗随后白重建一次（闪一下）。记序号无此顺序依赖。
   */
  const loadedAttempt = React.useRef(-1);
  const retryTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const bump = React.useCallback(() => {
    setAttempt(a => (a < maxRetry ? a + 1 : a));
  }, [maxRetry]);

  /** 慢速续试（2026-12-05）：常规重试用尽后低频再试约 4 分钟，不再永久放弃。 */
  const bumpBeyond = React.useCallback(() => {
    setAttempt(a => a + 1);
  }, []);
  useSlowImageRetry({
    attempt,
    maxRetry,
    loadedAttempt,
    bump: bumpBeyond,
    enabled,
  });

  const onLoad = React.useCallback(() => {
    loadedAttempt.current = attempt;
  }, [attempt]);

  const onError = React.useCallback(() => {
    if (retryTimer.current) {
      return;
    }
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      bump();
    }, delayFor(attempt));
  }, [bump, attempt]);

  // 看门狗：请求被静默吞掉时兜底重建
  React.useEffect(() => {
    if (!enabled || attempt >= maxRetry) {
      return;
    }
    const t = setTimeout(() => {
      if (loadedAttempt.current !== attempt) {
        bump();
      }
    }, WATCHDOG_MS);
    return () => clearTimeout(t);
  }, [enabled, attempt, maxRetry, bump]);

  // 回到前台补一次：只在重试全部用尽仍未成功时动
  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    const sub = AppState.addEventListener('change', state => {
      if (
        state === 'active' &&
        attempt >= maxRetry &&
        loadedAttempt.current !== attempt
      ) {
        setAttempt(a => a + 1);
      }
    });
    return () => sub.remove();
  }, [enabled, attempt, maxRetry]);

  // 卸载时清掉在途的重试定时器
  React.useEffect(
    () => () => {
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
      }
    },
    [],
  );

  return {attempt, onLoad, onError};
}
