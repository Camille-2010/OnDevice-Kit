/**
 * 目录体积统计小工具。
 *
 * 下载管理页要展示「真实占用」而不是注册表里的估算值：TTS 引擎解压后
 * 的文件数/体积和常量估算差很多，只有递归 stat 才准。
 */
import * as RNFS from '@dr.pogodin/react-native-fs';

/** 单文件体积；取不到（不存在/权限）返回 0。 */
export const safeStatSize = async (path: string): Promise<number> => {
  try {
    const st = await RNFS.stat(path);
    return st.isFile() ? Number(st.size) || 0 : 0;
  } catch {
    return 0;
  }
};

/** 递归统计目录体积；目录不存在返回 0。 */
export const dirSize = async (dir: string): Promise<number> => {
  try {
    const items = await RNFS.readDir(dir);
    let total = 0;
    for (const item of items) {
      if (item.isDirectory()) {
        total += await dirSize(item.path);
      } else {
        total += Number(item.size) || 0;
      }
    }
    return total;
  } catch {
    return 0;
  }
};
