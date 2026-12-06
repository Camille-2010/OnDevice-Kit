import {useCallback, useEffect, useRef, useState} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type {RunMode} from '../components/ModeToggle';

/**
 * 运行位置（本机 / 云端）的持久化状态。
 *
 * 默认本机 —— 用户首次进入语音三页时选中「本机」。
 * 切换后立即写盘；下次进入页面沿用上次选择，不再重置。
 *
 * 读取异步：首帧用默认值 local 渲染，读盘完成后若存的是 cloud 再切。
 * 若用户在读盘完成前就手动切换了，以用户选择为准（不被旧值覆盖）。
 */
const KEY_PREFIX = 'runMode.';

export function usePersistentMode(
  pageKey: string,
): [RunMode, (mode: RunMode) => void] {
  const key = KEY_PREFIX + pageKey;
  const [mode, setModeState] = useState<RunMode>('local');
  const userPicked = useRef(false);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(key)
      .then(saved => {
        // 用户已手动切换 → 读盘结果不再覆盖
        if (!cancelled && !userPicked.current) {
          if (saved === 'local' || saved === 'cloud') {
            setModeState(saved);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [key]);

  const setMode = useCallback(
    (next: RunMode) => {
      userPicked.current = true;
      setModeState(next);
      AsyncStorage.setItem(key, next).catch(() => {});
    },
    [key],
  );

  return [mode, setMode];
}
