/**
 * 位图「慢速续试」单测：常规重试用尽后不再永久放弃；已加载的图零动作。
 */
import React from 'react';
import {act, renderHook} from '@testing-library/react-native';

import {slowRetryDelayFor, useSlowImageRetry} from '../useSlowImageRetry';

const MAX_RETRY = 2;

type Args = {initial: number; loaded: boolean; enabled?: boolean};

/** attempt 从 initial 起步；返回 {attempt, markLoaded, bumps}。 */
const useHarness = ({initial, loaded, enabled}: Args) => {
  const [attempt, setAttempt] = React.useState(initial);
  const loadedAttempt = React.useRef(-1);
  const bumps = React.useRef(0);
  if (loaded) {
    loadedAttempt.current = attempt;
  }
  const bump = React.useCallback(() => {
    bumps.current += 1;
    setAttempt(a => a + 1);
  }, []);
  useSlowImageRetry({attempt, maxRetry: MAX_RETRY, loadedAttempt, bump, enabled});
  return {
    attempt,
    bumps: bumps.current,
    markLoaded: () => {
      loadedAttempt.current = attempt;
    },
  };
};

describe('useSlowImageRetry', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('常规重试未用尽时不介入', () => {
    const {result} = renderHook(() => useHarness({initial: 0, loaded: false}));
    act(() => {
      jest.advanceTimersByTime(600000);
    });
    expect(result.current.bumps).toBe(0);
  });

  it('已加载成功的图不续试', () => {
    const {result} = renderHook(() =>
      useHarness({initial: MAX_RETRY, loaded: true}),
    );
    act(() => {
      jest.advanceTimersByTime(600000);
    });
    expect(result.current.bumps).toBe(0);
  });

  it('用尽且未加载 → 按递增间隔续试，最多 8 次后停止', () => {
    const {result} = renderHook(() =>
      useHarness({initial: MAX_RETRY, loaded: false}),
    );
    act(() => {
      jest.advanceTimersByTime(4999);
    });
    expect(result.current.bumps).toBe(0);
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current.bumps).toBe(1);
    // 第 2 次要等 10s
    act(() => {
      jest.advanceTimersByTime(9999);
    });
    expect(result.current.bumps).toBe(1);
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current.bumps).toBe(2);
    // 跑完全部窗口：每次续试后 effect 要等 act 提交才会排下一个定时器，
    // 所以分多轮推进。最多只多 8 次。
    for (let i = 0; i < 12; i++) {
      act(() => {
        jest.advanceTimersByTime(61000);
      });
    }
    expect(result.current.bumps).toBe(8);
    expect(result.current.attempt).toBe(MAX_RETRY + 8);
  });

  it('续试途中加载成功 → 立即停止', () => {
    const {result} = renderHook(() =>
      useHarness({initial: MAX_RETRY, loaded: false}),
    );
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(result.current.bumps).toBe(1);
    // 第 MAX_RETRY+1 次加载成功了
    act(() => {
      result.current.markLoaded();
    });
    act(() => {
      jest.advanceTimersByTime(900000);
    });
    expect(result.current.bumps).toBe(1);
  });

  it('enabled=false 时完全不建定时器', () => {
    const {result} = renderHook(() =>
      useHarness({initial: MAX_RETRY, loaded: false, enabled: false}),
    );
    act(() => {
      jest.advanceTimersByTime(900000);
    });
    expect(result.current.bumps).toBe(0);
  });

  it('延迟递增且封顶 60s', () => {
    expect(slowRetryDelayFor(0)).toBe(5000);
    expect(slowRetryDelayFor(1)).toBe(10000);
    expect(slowRetryDelayFor(3)).toBe(40000);
    expect(slowRetryDelayFor(4)).toBe(60000);
    expect(slowRetryDelayFor(9)).toBe(60000);
  });
});
