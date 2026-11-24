/**
 * RVC 端侧模型文件层（镜像 gsvFiles.ts 的模式，不依赖 GSV 代码）：
 * 目录管理、Download/ 约定名导入（adb push 即可进机）、ONNX 魔数粗校验、
 * 半截文件不留脏数据。PoC 阶段没有公网下载源，只有导入通道；产品化
 * 接 downloadTtsFile（ModelScope→HF 三路源）时再补 downloadOne。
 */
import * as RNFS from '@dr.pogodin/react-native-fs';

import {withDownloadLock} from '../../downloads/downloadGuard';

import {
  RVC_MIRROR_BASE,
  RVC_MIRROR_CONFIGURED,
  RVC_PUBLIC_CONTENTVEC_URL,
  RVC_PUBLIC_FCPE_URL,
} from '../../../config/urls';

import {base64ToBytes} from '../../audio/wavPlayback';
import {
  CONTENTVEC_FP32_FILE,
  CONTENTVEC_FP16_FILE,
  FCPE_FILE,
  META_FILE,
  MIN_BYTES,
  NET_G_FILE,
  parseVoiceMeta,
  rvcModelsDir,
  rvcRootDir,
  rvcVoiceDir,
  rvcVoicesDir,
  rvcVoiceMetaPath,
  rvcVoiceNetGPath,
  isValidVoiceId,
  type RvcVoiceMeta,
} from './rvcLayout';

export interface RvcFileInfo {
  name: string;
  exists: boolean;
  size: number;
}

const statOrNull = async (path: string): Promise<{size: number} | null> => {
  try {
    const st = await RNFS.stat(path);
    return st.isFile() ? {size: Number(st.size)} : null;
  } catch {
    return null;
  }
};

export const mkdirSafe = async (dir: string): Promise<void> => {
  await RNFS.mkdir(dir).catch(() => {});
};

export const ensureRvcDirs = async (): Promise<void> => {
  await mkdirSafe(rvcRootDir());
  await mkdirSafe(rvcModelsDir());
  await mkdirSafe(rvcVoicesDir());
};

/** ONNX 魔数粗校验 —— 防止把 CDN 返回的 HTML 错误页当成模型。 */
const looksLikeOnnx = async (path: string): Promise<boolean> => {
  try {
    const head = await RNFS.read(path, 8, 0, 'base64');
    const bytes = base64ToBytes(head);
    let text = '';
    for (const b of bytes) {
      text += String.fromCharCode(b);
    }
    text = text.toLowerCase();
    return !text.includes('<') && !text.includes('ht');
  } catch {
    return false;
  }
};

export const statSharedModel = async (
  name:
    | typeof CONTENTVEC_FP32_FILE
    | typeof CONTENTVEC_FP16_FILE
    | typeof FCPE_FILE,
): Promise<RvcFileInfo> => {
  const st = await statOrNull(`${rvcModelsDir()}/${name}`);
  const min =
    name === FCPE_FILE
      ? MIN_BYTES.fcpe
      : name === CONTENTVEC_FP16_FILE
        ? MIN_BYTES.contentvecFp16
        : MIN_BYTES.contentvecFp32;
  return {name, exists: !!st && st.size >= min, size: st?.size ?? 0};
};

/** 单个音色的聚合状态。 */
export interface RvcVoiceStatus {
  voiceId: string;
  netGExists: boolean;
  meta: RvcVoiceMeta | null;
  netGBytes: number;
}

export const statVoice = async (voiceId: string): Promise<RvcVoiceStatus> => {
  const netGSt = await statOrNull(rvcVoiceNetGPath(voiceId));
  let meta: RvcVoiceMeta | null = null;
  try {
    meta = parseVoiceMeta(
      await RNFS.readFile(rvcVoiceMetaPath(voiceId), 'utf8'),
    );
  } catch {
    meta = null;
  }
  return {
    voiceId,
    netGExists: !!netGSt && netGSt.size >= MIN_BYTES.netG && meta != null,
    meta,
    netGBytes: netGSt?.size ?? 0,
  };
};

/** 已导入的音色列表（扫描 voices/ 目录）。 */
export const listVoices = async (): Promise<string[]> => {
  const dir = rvcVoicesDir();
  if (!(await RNFS.exists(dir))) {
    return [];
  }
  const items = await RNFS.readDir(dir);
  return items
    .filter(i => i.isDirectory() && isValidVoiceId(i.name))
    .map(i => i.name)
    .sort();
};

const downloadCandidates = (): string[] => [
  RNFS.DownloadDirectoryPath,
  `${RNFS.DownloadDirectoryPath}/OnDeviceKit`,
];

/**
 * 从 Download/（或 Download/OnDeviceKit/）按约定名导入共享模型。
 * 约定名 = 文件原名（contentvec_nomask.onnx / contentvec_int8.onnx /
 * fcpe.onnx）。导入后做魔数 + 体积校验，失败即删目标文件。
 */
export const importSharedFromDownloads = async (
  onProgress: (msg: string) => void,
): Promise<string[]> => {
  const imported: string[] = [];
  // fp16 contentvec 实测在图优化阶段卡死/类型断裂，已废弃；只导 fp32。
  const names = [CONTENTVEC_FP32_FILE, FCPE_FILE];
  for (const dir of downloadCandidates()) {
    if (!(await RNFS.exists(dir))) {
      continue;
    }
    for (const name of names) {
      const src = `${dir}/${name}`;
      if (!(await RNFS.exists(src))) {
        continue;
      }
      const st = await statOrNull(src);
      const min =
        name === FCPE_FILE
          ? MIN_BYTES.fcpe
          : name === CONTENTVEC_FP16_FILE
            ? MIN_BYTES.contentvecFp16
            : MIN_BYTES.contentvecFp32;
      if (!st || st.size < min) {
        continue; // 半截文件：跳过不删（用户可能还在传）
      }
      onProgress(`导入 ${name}（约 ${Math.round(st.size / 1e6)}MB）`);
      await mkdirSafe(rvcModelsDir());
      const dst = `${rvcModelsDir()}/${name}`;
      if (!(await looksLikeOnnx(src))) {
        throw new Error(`${name} 不是有效的 ONNX 文件`);
      }
      await RNFS.copyFile(src, dst);
      imported.push(name);
    }
  }
  return imported;
};

/**
 * 从 Download/ 导入一个音色：`<voiceId>_net_g.onnx` +
 * `<voiceId>_meta.json`（导出脚本产出的 .meta.json 重命名而来）。
 */
export const importVoiceFromDownloads = async (
  voiceId: string,
  onProgress: (msg: string) => void,
): Promise<string[]> => {
  if (!isValidVoiceId(voiceId)) {
    throw new Error(`音色名不合法：${voiceId}`);
  }
  const imported: string[] = [];
  const voiceDir = rvcVoiceDir(voiceId);
  await mkdirSafe(voiceDir);
  for (const dir of downloadCandidates()) {
    if (!(await RNFS.exists(dir))) {
      continue;
    }
    const srcMeta = `${dir}/${voiceId}_meta.json`;
    const srcNetG = `${dir}/${voiceId}_${NET_G_FILE}`;
    if (await RNFS.exists(srcMeta)) {
      const meta = parseVoiceMeta(await RNFS.readFile(srcMeta, 'utf8'));
      if (!meta) {
        throw new Error(`${voiceId}_meta.json 格式不对`);
      }
      onProgress(`导入 ${voiceId}_meta.json`);
      await RNFS.copyFile(srcMeta, rvcVoiceMetaPath(voiceId));
      imported.push(META_FILE);
    }
    if (await RNFS.exists(srcNetG)) {
      const st = await statOrNull(srcNetG);
      if (!st || st.size < MIN_BYTES.netG) {
        throw new Error(
          `${voiceId}_${NET_G_FILE} 不完整（${st?.size ?? 0} 字节）`,
        );
      }
      if (!(await looksLikeOnnx(srcNetG))) {
        throw new Error(`${voiceId}_${NET_G_FILE} 不是有效的 ONNX 文件`);
      }
      onProgress(
        `导入 ${voiceId}_${NET_G_FILE}（约 ${Math.round(st.size / 1e6)}MB）`,
      );
      await RNFS.copyFile(srcNetG, rvcVoiceNetGPath(voiceId));
      imported.push(NET_G_FILE);
    }
  }
  if (imported.length === 0) {
    throw new Error(
      `在 Download 里没找到「${voiceId}_」开头的文件（命名如 ${voiceId}_net_g.onnx、${voiceId}_meta.json）`,
    );
  }
  const status = await statVoice(voiceId);
  if (!status.netGExists) {
    throw new Error(
      '音色不完整：需要 <音色>_net_g.onnx 和 <音色>_meta.json 两个文件',
    );
  }
  return imported;
};

/**
 * 扫描 Download/（及 Download/OnDeviceKit/）里所有 `<音色>_net_g.onnx`，
 * 解析出音色 id。用于「导入」时发现**新**音色（之前只补已存在目录，
 * 导致新机根本导不进音色）。
 */
export const scanDownloadVoiceIds = async (): Promise<string[]> => {
  const ids = new Set<string>();
  const suffix = `_${NET_G_FILE}`; // _net_g.onnx
  for (const dir of downloadCandidates()) {
    if (!(await RNFS.exists(dir))) {
      continue;
    }
    let items: Array<{name: string; isFile: () => boolean}> = [];
    try {
      items = await RNFS.readDir(dir);
    } catch {
      continue;
    }
    for (const it of items) {
      if (!it.isFile()) {
        continue;
      }
      const n = it.name;
      if (!n.toLowerCase().endsWith(suffix)) {
        continue;
      }
      const id = n.slice(0, n.length - suffix.length);
      if (isValidVoiceId(id)) {
        ids.add(id);
      }
    }
  }
  return [...ids];
};

/** 删除一个音色目录。 */
export const deleteVoice = async (voiceId: string): Promise<void> => {
  if (!isValidVoiceId(voiceId)) {
    throw new Error(`音色名不合法：${voiceId}`);
  }
  await RNFS.unlink(rvcVoiceDir(voiceId)).catch(() => {});
};

/** 删除共享模型文件（contentvec fp32 / fp16 / fcpe）。 */
export const deleteSharedModels = async (): Promise<void> => {
  for (const name of [CONTENTVEC_FP32_FILE, CONTENTVEC_FP16_FILE, FCPE_FILE]) {
    await RNFS.unlink(`${rvcModelsDir()}/${name}`).catch(() => {});
  }
};

// ────────── 端侧下载通道（手机直接下，不用 USB） ──────────

export interface RvcDownloadOpts {
  onProgress: (label: string, ratio: number) => void;
  /** 把 RNFS 的 jobId 交给调用方，便于取消时 stopDownload */
  registerJob?: (jobId: number) => void;
  isCancelled?: () => boolean;
}

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('/'));

/** 单文件下载：按候选 URL 依次尝试，做 HTTP/体积/ONNX 魔数校验，失败即删。 */
const downloadOne = (
  urls: string[],
  dst: string,
  minBytes: number,
  label: string,
  opts: RvcDownloadOpts,
  isOnnx: boolean,
): Promise<void> =>
  // 按目标文件加锁：整个多源重试循环只跑一次，避免并发调用互相 unlink
  withDownloadLock(dst, () =>
    downloadOneUnlocked(urls, dst, minBytes, label, opts, isOnnx),
  );

const downloadOneUnlocked = async (
  urls: string[],
  dst: string,
  minBytes: number,
  label: string,
  opts: RvcDownloadOpts,
  isOnnx: boolean,
): Promise<void> => {
  await mkdirSafe(dirOf(dst));
  let lastErr: unknown = null;
  for (const url of urls) {
    try {
      if (opts.isCancelled?.()) {
        throw new Error('已取消');
      }
      await RNFS.unlink(dst).catch(() => {});
      const ret = RNFS.downloadFile({
        fromUrl: url,
        toFile: dst,
        progressInterval: 500,
        progress: p => {
          const ratio =
            p.contentLength > 0 ? p.bytesWritten / p.contentLength : 0;
          opts.onProgress(label, Math.max(0, Math.min(1, ratio)));
        },
      });
      if (typeof ret.jobId === 'number') {
        opts.registerJob?.(ret.jobId);
      }
      const res = await ret.promise;
      if (opts.isCancelled?.()) {
        throw new Error('已取消');
      }
      if (res.statusCode >= 300) {
        throw new Error(`HTTP ${res.statusCode}`);
      }
      const st = await statOrNull(dst);
      if (!st || st.size < minBytes) {
        throw new Error(`文件不完整（${st?.size ?? 0} 字节）`);
      }
      if (isOnnx && !(await looksLikeOnnx(dst))) {
        throw new Error('不是有效的 ONNX 文件');
      }
      opts.onProgress(label, 1);
      return;
    } catch (e) {
      lastErr = e;
      await RNFS.unlink(dst).catch(() => {});
      if (opts.isCancelled?.()) {
        throw new Error('已取消');
      }
    }
  }
  throw new Error(
    `${label} 下载失败：${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
  );
};

/** 下载共享模型（contentvec fp32 + fcpe）。约 425MB。 */
export const downloadSharedModels = async (
  opts: RvcDownloadOpts,
): Promise<void> => {
  await ensureRvcDirs();
  const cvUrls = RVC_MIRROR_CONFIGURED
    ? [`${RVC_MIRROR_BASE}/contentvec_nomask.onnx`, RVC_PUBLIC_CONTENTVEC_URL]
    : [RVC_PUBLIC_CONTENTVEC_URL];
  await downloadOne(
    cvUrls,
    `${rvcModelsDir()}/${CONTENTVEC_FP32_FILE}`,
    MIN_BYTES.contentvecFp32,
    'contentvec',
    opts,
    true,
  );
  if (opts.isCancelled?.()) {
    throw new Error('已取消');
  }
  const f0Urls = RVC_MIRROR_CONFIGURED
    ? [`${RVC_MIRROR_BASE}/fcpe.onnx`, RVC_PUBLIC_FCPE_URL]
    : [RVC_PUBLIC_FCPE_URL];
  await downloadOne(
    f0Urls,
    `${rvcModelsDir()}/${FCPE_FILE}`,
    MIN_BYTES.fcpe,
    'fcpe',
    opts,
    true,
  );
};

/** 从镜像下载一个音色包（net_g.onnx + meta.json）。 */
export const downloadVoicePackage = async (
  voiceId: string,
  opts: RvcDownloadOpts,
): Promise<void> => {
  if (!isValidVoiceId(voiceId)) {
    throw new Error(`音色名不合法：${voiceId}`);
  }
  if (!RVC_MIRROR_CONFIGURED) {
    throw new Error(
      '未配置音色下载源（RVC_MIRROR_URL）：请到「从 Download 导入」，或让发布方配置镜像',
    );
  }
  await mkdirSafe(rvcVoiceDir(voiceId));
  await downloadOne(
    [`${RVC_MIRROR_BASE}/voices/${voiceId}_net_g.onnx`],
    rvcVoiceNetGPath(voiceId),
    MIN_BYTES.netG,
    'net_g',
    opts,
    true,
  );
  await downloadOne(
    [`${RVC_MIRROR_BASE}/voices/${voiceId}_meta.json`],
    rvcVoiceMetaPath(voiceId),
    128,
    'meta',
    opts,
    false,
  );
  const st = await statVoice(voiceId);
  if (!st.netGExists) {
    throw new Error('音色下载后校验不通过（缺 net_g 或 meta 格式错误）');
  }
};
