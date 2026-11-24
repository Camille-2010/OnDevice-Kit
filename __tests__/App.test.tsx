/**
 * @format
 */

import 'react-native';
import React from 'react';
import App from '../App';
jest.useFakeTimers(); // Mock all timers

// Note: import explicitly to use the types shipped with jest.
import {it} from '@jest/globals';

import {act, render} from '@testing-library/react-native';

// Hydration gate test plumbing — see __mocks__/external/mobx-persist-store.js.
// __setHydrated() flips the controllable mock; we restore the default
// (true) after each test so other suites are unaffected.

const {__setHydrated} = require('mobx-persist-store');

afterEach(() => {
  __setHydrated(true);
});

// 2026-11-14 开屏预热窗口：水合完成后 App 树立即挂载，但「图标+名称」遮罩
// 还要盖 SPLASH_MIN_MS(1700ms, __E2E__ 为 0) + 200ms 淡出才卸载 —— 这段时间
// 在遮罩下面预热液态玻璃 shader 与首页。测试里用假时钟推过去。
const ADVANCE_PAST_SPLASH_MS = 4000;

it('renders correctly', () => {
  const result = render(<App />);
  expect(result).toBeDefined();
  // With _hydrated === true (default), the gate must fall through — closes
  // the regression where the gate could be silently disabled (app tree
  // never mounts and only the splash shows).
  expect(result.queryByTestId('drawer-item-benchmark')).not.toBeNull();
  // 预热遮罩在水合后仍然存在（真图标 + 名称），属预期行为；
  // 推过 1.7s + 淡出后应卸载。
  expect(result.queryByTestId('hydration-splash')).not.toBeNull();
  act(() => {
    jest.advanceTimersByTime(ADVANCE_PAST_SPLASH_MS);
  });
  expect(result.queryByTestId('hydration-splash')).toBeNull();
});

it('renders hydration splash while UIStore is not hydrated', () => {
  __setHydrated(false);
  const result = render(<App />);
  // The splash must mount, AND <PaperProvider> must NOT — i.e. nothing
  // below the gate is in the tree. The drawer header titles, only
  // present after PaperProvider + NavigationContainer mount, are the
  // proxy: they should be absent.
  expect(result.queryByTestId('hydration-splash')).not.toBeNull();
  // 侧栏改版后抽屉里不再有 'Models'，改用常驻的基准测试入口作为判据
  expect(result.queryByTestId('drawer-item-benchmark')).toBeNull();
  expect(result.queryByText('Settings')).toBeNull();
  // 旧品牌残留（PocketPal / LLM Ventures）不许回来；开屏名称是 OnDevice Kit。
  expect(result.queryByText('LLM Ventures')).toBeNull();
  expect(result.queryByText('PocketPal')).toBeNull();
});

it('mounts the app once UIStore hydration completes (splash stays as warmup overlay)', () => {
  // Pending hydration: splash mounts, nothing below.
  __setHydrated(false);
  const result = render(<App />);
  expect(result.queryByTestId('hydration-splash')).not.toBeNull();
  // 侧栏改版后抽屉里不再有 'Models'，改用常驻的基准测试入口作为判据
  expect(result.queryByTestId('drawer-item-benchmark')).toBeNull();

  // Hydration completes. The observable flag flips inside MobX action;
  // the observer-wrapped gate re-renders and falls through to the app.
  act(() => {
    __setHydrated(true);
  });

  // 2026-11-14 新契约：应用树**立即**挂载（在遮罩下面预热），遮罩只是
  // 覆盖层而非门 —— 两者共存，直到预热窗口结束。
  expect(result.queryByTestId('drawer-item-benchmark')).not.toBeNull();
  expect(result.queryByTestId('hydration-splash')).not.toBeNull();

  // 推过 1.7s 预热窗口 + 200ms 淡出 → 遮罩卸载，露出预热好的首页。
  act(() => {
    jest.advanceTimersByTime(ADVANCE_PAST_SPLASH_MS);
  });
  expect(result.queryByTestId('hydration-splash')).toBeNull();
});
