/**
 * 冷启动主题镜像：把 App 的实际深浅色（uiStore.effectiveColorScheme）落到
 * 两个启动阶段都能「立刻」读到的位置，让开屏窗口与 App 主题一致。
 *
 * 两个读端：
 *  - 原生 MainActivity（super.onCreate 前）：读 filesDir/boot-theme.json
 *    → setTheme(AppTheme.Light/Dark)，决定系统启动窗口的背景与启动图。
 *    这是「第一帧」，必须原生可读 —— MMKV 的二进制格式 Kotlin 侧不好解，
 *    所以这里同时落一份纯 JSON 文件。
 *  - JS HydrationHold（mobx-persist 水合前）：MMKV 同步读 —— AsyncStorage
 *    是异步的、水合前拿不到用户主题，MMKV 是唯一同步通道。
 *
 * 写端：AppWithMigrationWrapper 在水合后 + colorScheme 变化 + 系统深浅色
 * 切换（跟随系统时）调用 writeBootScheme。首次安装两处都没数据 → 双端
 * 默认浅色，与出厂默认一致。
 */
import {MMKV} from 'react-native-mmkv';
import * as RNFS from '@dr.pogodin/react-native-fs';

export type BootScheme = 'light' | 'dark';

let storage: MMKV | null | undefined;
const getStorage = (): MMKV | null => {
  if (storage === undefined) {
    try {
      storage = new MMKV({id: 'boot-theme'});
    } catch (e) {
      // MMKV 原生未就绪等异常：JS 端降级为浅色（与原生默认一致）
      console.warn('[bootTheme] MMKV 不可用', e);
      storage = null;
    }
  }
  return storage;
};

/** 水合前的同步读取：上次会话的 App 深浅色。无记录 → 'light'（出厂默认）。 */
export function getBootScheme(): BootScheme {
  return getStorage()?.getString('scheme') === 'dark' ? 'dark' : 'light';
}

/** 主题变化时调用：双写 MMKV（JS 同步读）+ JSON 文件（原生 onCreate 读）。 */
export async function writeBootScheme(scheme: BootScheme): Promise<void> {
  try {
    getStorage()?.set('scheme', scheme);
  } catch {
    // MMKV 写失败不阻塞；文件写失败同样静默（下次启动回落浅色）
  }
  try {
    await RNFS.writeFile(
      `${RNFS.DocumentDirectoryPath}/boot-theme.json`,
      JSON.stringify({dark: scheme === 'dark'}),
      'utf8',
    );
  } catch {
    // 静默：读端已有兜底
  }
}
