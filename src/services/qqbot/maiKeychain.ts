/**
 * 完整版 MaiBot 的 API Key —— 系统 Keychain 存储。
 *
 * 与 model-dock-keys 同一套做法：敏感数据不进 AsyncStorage / MMKV 明文，
 * 只存系统钥匙串；Keychain 不可用时降级为本次会话内存（不落盘）。
 */

import * as Keychain from 'react-native-keychain';

const KEYCHAIN_SERVICE = 'qqbot-maibot-key';
const KEYCHAIN_USER = 'maibot-api-key';

let memoryKey = '';
let broken = false;

/** 启动预加载（异步）。页面渲染时同步读 memoryKey，preload 完成后 MobX 刷新。 */
export async function preloadMaiKey(): Promise<string> {
  if (broken) {
    return memoryKey;
  }
  try {
    const creds = await Keychain.getGenericPassword({service: KEYCHAIN_SERVICE});
    if (creds !== false && creds.password) {
      memoryKey = creds.password;
    }
  } catch {
    broken = true;
  }
  return memoryKey;
}

/** 同步读内存镜像（preload 后与 Keychain 一致）。 */
export function readMaiKey(): string {
  return memoryKey;
}

/** 写入（空串 = 删除）。异步持久化，失败只影响本次会话。 */
export function writeMaiKey(key: string): void {
  memoryKey = key ?? '';
  if (broken) {
    return;
  }
  void (async () => {
    try {
      if (memoryKey) {
        await Keychain.setGenericPassword(KEYCHAIN_USER, memoryKey, {
          service: KEYCHAIN_SERVICE,
        });
      } else {
        await Keychain.resetGenericPassword({service: KEYCHAIN_SERVICE});
      }
    } catch {
      broken = true;
    }
  })();
}
