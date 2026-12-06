/**
 * 预模糊缓存「同步恢复」（2026-12-05 六修）单测。
 *
 * 关键断言：模块一加载 `cacheSticker` 就有值 —— 首帧的磨砂卡直接用共享图，
 * 不再回落成逐卡运行时模糊（那是图标被挤掉的成因）。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('react-native-mmkv', () => {
  class MemMMKV {
    store = new Map<string, string>();
    set(k: string, v: string) {
      this.store.set(k, v);
    }
    getString(k: string) {
      return this.store.get(k);
    }
  }
  return {MMKV: MemMMKV};
});

const RECORD = {
  key: 'resource:2131886100:170',
  sticker: '/data/user/0/com.pocketpalai/files/wallpaper-blur-sticker-1.png',
  chip: '/data/user/0/com.pocketpalai/files/wallpaper-blur-chip-1.png',
  glass: '/data/user/0/com.pocketpalai/files/wallpaper-blur-glass-1.png',
};

/** 重新加载模块（模块求值期就会同步恢复），立刻读当前路径。 */
const firstFramePath = (mmkvRaw: string | undefined) => {
  jest.resetModules();
  const {MMKV: Mocked} = require('react-native-mmkv');
  jest.spyOn(Mocked.prototype, 'getString').mockReturnValue(mmkvRaw);
  jest.spyOn(Mocked.prototype, 'set').mockImplementation(() => undefined);
  const api = require('../wallpaperBlur');
  return api.peekWallpaperBlurCache() as string | null;
};

describe('wallpaperBlur 同步恢复', () => {
  beforeEach(() => {
    (AsyncStorage.getItem as jest.Mock).mockImplementation(
      () => new Promise(() => {}),
    );
  });

  it('MMKV 有记录 → 模块加载后同步就有路径（不等 AsyncStorage / exists）', () => {
    expect(firstFramePath(JSON.stringify(RECORD))).toBe(RECORD.sticker);
  });

  it('MMKV 没有记录 → 保持 null（走原回落，等异步恢复）', () => {
    expect(firstFramePath(undefined)).toBeNull();
  });

  it('MMKV 记录损坏 → 当作没有，不抛错', () => {
    expect(firstFramePath('{not json')).toBeNull();
  });

  it('缺 sticker 的记录不采用', () => {
    expect(firstFramePath(JSON.stringify({key: 'k'}))).toBeNull();
  });
});
