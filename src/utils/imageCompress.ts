import {Image} from 'react-native';
import * as RNFS from '@dr.pogodin/react-native-fs';
// ⚠️ 注意：react-native-image-crop-picker 的 JS 端在模块顶层即
// `getEnforcing('RNCImageCropPicker')`，而该库 0.52.0 的 Android 实现仍是
// 旧架构 ReactContextBaseJavaModule，在 RN 0.82 新架构下没有被注册为
// TurboModule。因此**绝不能**在模块顶层 import 它，否则 App 一加载就崩（红屏）。
// 改为在真正需要重编码时才 require，把崩溃风险限制在「用户主动上传头像」路径，
// 且由调用方 try/catch 兜底。原生侧的彻底修复需重建 native 或换库。

/**
 * 头像上传前的硬性压缩：保证产物 ≤ limit 字节（默认 200KB），达不到就返回空串
 * 让调用方放弃上传——**绝不把超限文件传上云**。
 *
 * ⚠️ RN 0.82 已从核心移除 `ImageEditor`（`import {ImageEditor} from 'react-native'`
 * 会直接类型报错、运行时是 undefined），所以重编码改用
 * `react-native-image-crop-picker` 的 `openCropper`（`cropping: false` 时不弹裁剪框，
 * 只按给定尺寸 + 质量重新编码）。
 *
 * 主路径：选图时已经过 `width/height=512 + quality 0.85` 裁剪压缩，
 * 产物通常 30~80KB，`stat` 一测就直接放行，几乎不会走到降采样。
 */

const DEFAULT_LIMIT = 200 * 1024;
/** 头像体积硬上限（字节）。上传前实测校验，超过一律放弃上传。 */
export const AVATAR_MAX_BYTES = DEFAULT_LIMIT;
// 降采样档位从大到小。RN 的 ImageEditor.cropImage 输出的是**无损 PNG**，
// 体积比同尺寸 JPEG 大 3~6 倍，所以档位必须一路下探到 96，
// 才能保证复杂照片也能压进 200KB（每档都用 fs.stat 实测，不靠估算）。
const STEP_SIZES = [384, 320, 256, 192, 160, 128, 96];

const toFileUri = (p: string) => (p.startsWith('file://') ? p : `file://${p}`);

const statSize = async (p: string): Promise<number | null> => {
  try {
    const stat = await RNFS.stat(p.replace('file://', ''));
    return typeof stat?.size === 'number' ? stat.size : null;
  } catch {
    return null;
  }
};

const getImageSize = (uri: string): Promise<{width: number; height: number}> =>
  new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({width, height}),
      err => reject(typeof err === 'string' ? new Error(err) : err),
    );
  });

/** 把整张图降采样到 target 边长，返回新 file:// uri；失败抛错由上层接。 */
const downscale = async (uri: string, target: number): Promise<string> => {
  const {width, height} = await getImageSize(uri);
  const scale = Math.min(1, target / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  // cropping:false → 不显示裁剪框，只做尺寸重编码 + 质量压缩
  const ImagePickerModule = require('react-native-image-crop-picker');
  const ImagePicker = ImagePickerModule.default || ImagePickerModule;
  const out = await ImagePicker.openCropper({
    path: uri,
    mediaType: 'photo',
    width: w,
    height: h,
    cropping: false,
    forceJpg: true, // 强制输出 JPEG：比 PNG 小一个量级
    compressImageMaxWidth: w,
    compressImageMaxHeight: h,
    compressImageQuality: 0.8,
    includeBase64: false,
  });
  if (!out?.path) {
    throw new Error('重编码失败');
  }
  return toFileUri(out.path);
};

/** base64 字符 → 字节值的查找表（避免每次 indexOf，200KB 级别也够快） */
const B64_LUT = (() => {
  const lut = new Uint8Array(256).fill(255);
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < chars.length; i++) {
    lut[chars.charCodeAt(i)] = i;
  }
  return lut;
})();

/** 纯 JS 的 base64 解码（atob 不可用时的兜底） */
const base64ToBytes = (b64: string): Uint8Array => {
  let clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_LUT[clean.charCodeAt(i)];
    const b = B64_LUT[clean.charCodeAt(i + 1)] ?? 255;
    const c = B64_LUT[clean.charCodeAt(i + 2)] ?? 255;
    const d = B64_LUT[clean.charCodeAt(i + 3)] ?? 255;
    if (a === 255 || b === 255) {
      break;
    }
    out[o++] = (a << 2) | (b >> 4);
    if (c !== 255) {
      out[o++] = ((b & 15) << 4) | (c >> 2);
    }
    if (d !== 255) {
      out[o++] = ((c & 3) << 6) | d;
    }
  }
  return o === out.length ? out : out.slice(0, o);
};

/**
 * 读本地文件为二进制（Uint8Array）。
 *
 * CloudBase 新版存储 API（storage.from(bucket).upload）传的是**文件内容**，
 * 不是本地路径，所以必须先把文件读成字节。走 base64 中转是因为 RNFS 的
 * utf8 读法会破坏二进制数据。
 *
 * 优先用原生 atob（快），环境里没有就退回纯 JS 解码——这一步失败会让
 * 头像上传静默中断，所以不能只依赖全局 API。
 */
export async function readFileAsBytes(uri: string): Promise<Uint8Array | null> {
  try {
    const b64 = await RNFS.readFile(uri.replace('file://', ''), 'base64');
    if (!b64) {
      return null;
    }
    const g: any = globalThis as any;
    if (typeof g.atob === 'function') {
      const bin = g.atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      return bytes;
    }
    return base64ToBytes(b64);
  } catch {
    return null;
  }
}

/**
 * 实测本地文件字节数；拿不到返回 null。
 * 上传前用它做最后一道硬校验——宁可放弃上传，也不能让超限文件上云。
 */
export async function fileSizeBytes(uri: string): Promise<number | null> {
  if (!uri) {
    return null;
  }
  return statSize(uri);
}

/**
 * 返回 ≤ limit 的 file:// uri；原文已达标则原样返回；
 * 全部档位仍超限则返回 ''（调用方必须放弃上传）。
 */
export async function ensureImageUnderLimit(
  uri: string,
  limitBytes: number = DEFAULT_LIMIT,
): Promise<string> {
  if (!uri) {
    return '';
  }
  const original = await statSize(uri);
  if (original !== null && original <= limitBytes) {
    return toFileUri(uri);
  }
  for (const size of STEP_SIZES) {
    try {
      const out = await downscale(uri, size);
      const outSize = await statSize(out);
      if (outSize !== null && outSize <= limitBytes) {
        return out;
      }
    } catch {
      // 该档失败（解码失败等）→ 下一档
    }
  }
  return '';
}

/**
 * 头像持久目录（2026-11-25）。
 *
 * image-crop-picker 返回的 path 在 Android 上通常是 cache 目录里的临时文件，
 * 系统清理缓存 / 低端机存储紧张时会被删掉。届时 userStore.avatarUri 还指向
 * 那个 file://，<Image> 加载失败 → 只剩黄色 fallback 底盘，就是用户看到的
 * 「头像有时不显示」。这里把选好的头像复制进 Documents 下的固定文件，
 * 系统不会清理，路径长期有效；上传链路读的也是这个文件，完全兼容。
 */
const AVATAR_DIR = `${RNFS.DocumentDirectoryPath}/avatars`;
const AVATAR_FILE = `${AVATAR_DIR}/local-avatar.jpg`;

export async function persistAvatar(uri: string): Promise<string> {
  const src = uri.replace('file://', '');
  if (!src) {
    return toFileUri(uri);
  }
  try {
    if (!(await RNFS.exists(AVATAR_DIR))) {
      await RNFS.mkdir(AVATAR_DIR);
    }
    // 先删旧文件再复制：copyFile 在目标已存在时部分平台会失败
    if (await RNFS.exists(AVATAR_FILE)) {
      await RNFS.unlink(AVATAR_FILE);
    }
    await RNFS.copyFile(src, AVATAR_FILE);
    return toFileUri(AVATAR_FILE);
  } catch {
    // 持久化失败不能挡住用户换头像：退回原临时路径，行为与改动前一致
    return toFileUri(uri);
  }
}
