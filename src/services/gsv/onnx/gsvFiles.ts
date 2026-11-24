import {Platform} from 'react-native';

import * as RNFS from '@dr.pogodin/react-native-fs';

import {withDownloadLock} from '../../downloads/downloadGuard';

import {base64ToBytes} from '../../audio/wavPlayback';
import {
  BERT_EXPECTED_BYTES,
  G2PW_INT8_EXPECTED_BYTES,
  G2PW_INT8_FILE,
  catalogEntryFor,
  ROLE_MODEL_FILES,
  ROLE_PACK_FILES,
  SHARED_BERT_FILE,
  SHARED_VOCAB_FILE,
  downloadedModelFileName,
  downloadedPackFileName,
  isRoleReady,
  roleModelsDirPath,
  rolePackDirPath,
  sharedModelsDirPath,
  type RoleModelFile,
  type RoleModelStatus,
  type RolePackFile,
} from './roleLayout';

/**
 * File layer for multi-role on-device GPT-SoVITS.
 *
 * Layout (see roleLayout.ts for the contract):
 *   <root>/bert-vocab.txt                 bundled
 *   <root>/models/bert.onnx               shared BERT (download/import once)
 *   <root>/roles/<id>/pack/…              role pack (bundled / downloaded / imported)
 *   <root>/roles/<id>/models/…            role-specific fp16 weights
 *
 * Roles enter the device three ways:
 *   · bundled pack (arona) + downloaded/imported weights
 *   · full download from a server base URL (shared + per-role)
 *   · manual import from Download/ with "<roleId>_<file>" naming
 */

export const GSV_DIR_SUBPATH = 'gsv';

/** G2PW 神经消歧的数据文件（内置资产，随 APK 分发） */
export const G2PW_DATA_FILES = [
  'g2pw_polyphonic.txt',
  'g2pw_monophonic.txt',
  'g2pw_bopomofo_map.json',
] as const;

export interface GsvFileInfo {
  name: string;
  exists: boolean;
  size: number;
  expectedBytes?: number;
}

export function gsvRootDir(): string {
  if (Platform.OS === 'ios') {
    return `${RNFS.LibraryDirectoryPath}/Application Support/${GSV_DIR_SUBPATH}`;
  }
  return `${RNFS.DocumentDirectoryPath}/${GSV_DIR_SUBPATH}`;
}

export function gsvSharedModelsDir(): string {
  return sharedModelsDirPath(gsvRootDir());
}

export function gsvSharedBertPath(): string {
  return `${gsvSharedModelsDir()}/${SHARED_BERT_FILE}`;
}

/** G2PW int8 模型路径；体积与镜像版本一致才返回（否则 undefined → 跳过消歧）。 */
export async function g2pwModelPathIfPresent(): Promise<string | undefined> {
  const st = await statOrNull(`${gsvSharedModelsDir()}/${G2PW_INT8_FILE}`);
  return st && st.size === G2PW_INT8_EXPECTED_BYTES ? p2(st) : undefined;
  // 内部返回路径（statOrNull 已校验存在性）
  function p2(_st: {size: number}): string {
    return `${gsvSharedModelsDir()}/${G2PW_INT8_FILE}`;
  }
}

export function gsvVocabPath(): string {
  return `${gsvRootDir()}/${SHARED_VOCAB_FILE}`;
}

export function gsvRolePackDir(roleId: string): string {
  return rolePackDirPath(gsvRootDir(), roleId);
}

export function gsvRoleModelsDir(roleId: string): string {
  return roleModelsDirPath(gsvRootDir(), roleId);
}

export function gsvRoleModelPath(roleId: string, file: RoleModelFile): string {
  return `${gsvRoleModelsDir(roleId)}/${file}`;
}

async function mkdirSafe(dir: string): Promise<void> {
  await RNFS.mkdir(dir).catch(() => {});
}

async function statOrNull(path: string): Promise<{size: number} | null> {
  try {
    const st = await RNFS.stat(path);
    return st.isFile() ? {size: Number(st.size)} : null;
  } catch {
    return null;
  }
}

/**
 * First-run setup: copy the bundled vocab + every bundled role pack out of
 * the APK, and migrate the pre-multi-role flat model layout
 * (<root>/models/{gpt_encoder,…}) into roles/arona/models.
 */
export async function ensureBundledAssets(): Promise<void> {
  const root = gsvRootDir();
  await mkdirSafe(root);
  await mkdirSafe(gsvSharedModelsDir());

  const vocab = gsvVocabPath();
  if (!(await RNFS.exists(vocab))) {
    await RNFS.copyFileAssets(`gsv/${SHARED_VOCAB_FILE}`, vocab);
  }
  // G2PW 神经消歧的数据文件（词典/候选表，每句合成时查询）
  for (const f of G2PW_DATA_FILES) {
    const dst = `${root}/${f}`;
    if (!(await RNFS.exists(dst))) {
      await RNFS.copyFileAssets(`gsv/${f}`, dst).catch(() => {});
    }
  }

  for (const role of ['arona']) {
    const packDir = gsvRolePackDir(role);
    await mkdirSafe(packDir);
    for (const f of ROLE_PACK_FILES) {
      const dst = `${packDir}/${f}`;
      if (!(await RNFS.exists(dst))) {
        await RNFS.copyFileAssets(`gsv/packs/${role}/${f}`, dst).catch(
          () => {}, // ref.wav 等可选文件缺失不阻断
        );
      }
    }
  }

  // 迁移：第一版单角色把三个角色权重放在共享 models/ 下，挪回 arona 名下
  const legacyAronaModels = gsvRoleModelsDir('arona');
  for (const f of ROLE_MODEL_FILES) {
    const legacy = `${gsvSharedModelsDir()}/${f}`;
    const dst = `${legacyAronaModels}/${f}`;
    if ((await RNFS.exists(legacy)) && !(await RNFS.exists(dst))) {
      await mkdirSafe(legacyAronaModels);
      await RNFS.moveFile(legacy, dst).catch(() => {});
    }
  }
}

/**
 * 共享 BERT 状态（唯一跨角色权重）。
 * exists = 存在且体积与当前镜像版本精确一致 —— 旧导出（如 fp16 时代的
 * 599MB 版）会被判为过期，由一键下载自动重下。
 */
export async function statSharedBert(): Promise<GsvFileInfo> {
  const st = await statOrNull(gsvSharedBertPath());
  return {
    name: SHARED_BERT_FILE,
    exists: !!st && st.size === BERT_EXPECTED_BYTES,
    size: st?.size ?? 0,
    expectedBytes: BERT_EXPECTED_BYTES,
  };
}

/** 单个角色的聚合状态（角色包 5 小文件 + 3 个角色权重）。 */
export async function statRole(
  roleId: string,
  bundled: boolean,
): Promise<RoleModelStatus> {
  const packDir = gsvRolePackDir(roleId);
  const packFiles: string[] = [];
  for (const f of ROLE_PACK_FILES) {
    if (await RNFS.exists(`${packDir}/${f}`)) {
      packFiles.push(f);
    }
  }
  const hasPack = packFiles.includes('meta.json');

  // 体积精确匹配才算就绪：目录里有期望体积的角色（如内置阿罗娜），
  // 旧版本文件（fp16 时代导出）会被判为过期并触发重新下载
  const catalog = catalogEntryFor(roleId);
  let modelBytes = 0;
  const modelFiles: string[] = [];
  for (const f of ROLE_MODEL_FILES) {
    const st = await statOrNull(gsvRoleModelPath(roleId, f));
    if (!st) {
      continue;
    }
    const expected = catalog?.modelBytes[f];
    const ok = expected != null ? st.size === expected : st.size > 1_000_000;
    if (ok) {
      modelFiles.push(f);
      modelBytes += st.size;
    }
  }
  return {
    roleId,
    source: bundled ? 'bundled' : 'custom',
    hasPack,
    packFiles,
    modelFiles,
    modelBytes,
  };
}

/** ONNX 魔数粗校验 —— 防止把 CDN 返回的 HTML 错误页当成模型存下来。 */
async function looksLikeOnnx(path: string): Promise<boolean> {
  try {
    // RN 运行时没有 Buffer，用项目现成的 base64ToBytes 解前 8 字节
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
}

/**
 * 下载单个文件：进度回调 + 大小校验（onnx 再加魔数校验）。
 * 校验不过就删掉半截文件再抛错，不留脏数据。
 */
function downloadOne(
  fromUrl: string,
  toFile: string,
  opts: {
    minBytes?: number;
    onnx?: boolean;
    onProgress?: (written: number, total: number) => void;
    shouldAbort?: () => boolean;
  } = {},
): Promise<void> {
  // 同一目标文件全局只下一次（GSV 的角色包/共享权重可能被多个入口同时触发）
  return withDownloadLock(toFile, () =>
    downloadOneUnlocked(fromUrl, toFile, opts),
  );
}

async function downloadOneUnlocked(
  fromUrl: string,
  toFile: string,
  opts: {
    minBytes?: number;
    onnx?: boolean;
    onProgress?: (written: number, total: number) => void;
    shouldAbort?: () => boolean;
  },
): Promise<void> {
  const job = RNFS.downloadFile({
    fromUrl,
    toFile,
    connectionTimeout: 15000,
    readTimeout: 60000,
    progressInterval: 500,
    progress: res => opts.onProgress?.(res.bytesWritten, res.contentLength),
  });
  const res = await job.promise;
  if (opts.shouldAbort?.()) {
    await RNFS.unlink(toFile).catch(() => {});
    throw new Error('已取消');
  }
  if (res.statusCode && res.statusCode >= 300) {
    await RNFS.unlink(toFile).catch(() => {});
    throw new Error(`HTTP ${res.statusCode}（${fromUrl}）`);
  }
  const st = await statOrNull(toFile);
  if (!st || st.size < (opts.minBytes ?? 1024)) {
    await RNFS.unlink(toFile).catch(() => {});
    throw new Error(`文件不完整（${st?.size ?? 0} 字节）`);
  }
  if (opts.onnx && !(await looksLikeOnnx(toFile))) {
    await RNFS.unlink(toFile).catch(() => {});
    throw new Error('不是有效的 ONNX 模型（检查服务端文件）');
  }
}

/** 下载共享 BERT 权重。幂等：完整则跳过。多个源依次尝试。 */
export async function downloadSharedBert(
  baseUrls: string[],
  onProgress: (written: number, total: number) => void,
  shouldAbort: () => boolean = () => false,
): Promise<void> {
  const dst = gsvSharedBertPath();
  const st = await statOrNull(dst);
  if (st && st.size === BERT_EXPECTED_BYTES) {
    return;
  }
  await mkdirSafe(gsvSharedModelsDir());
  await downloadOneFromAny(
    baseUrls,
    base => `${base}/shared/${SHARED_BERT_FILE}`,
    dst,
    {
      minBytes: BERT_EXPECTED_BYTES - 1024 * 1024,
      onnx: true,
      onProgress,
      shouldAbort,
    },
  );
}

/** G2PW int8 消歧模型状态（多音字神经修正，所有音色共用）。 */
export async function statG2pw(): Promise<GsvFileInfo> {
  const p = `${gsvSharedModelsDir()}/${G2PW_INT8_FILE}`;
  const st = await statOrNull(p);
  return {
    name: G2PW_INT8_FILE,
    exists: !!st && st.size === G2PW_INT8_EXPECTED_BYTES,
    size: st?.size ?? 0,
    expectedBytes: G2PW_INT8_EXPECTED_BYTES,
  };
}

/** 下载 G2PW int8 模型。幂等：完整则跳过。 */
export async function downloadG2pw(
  baseUrls: string[],
  onProgress: (written: number, total: number) => void,
  shouldAbort: () => boolean = () => false,
): Promise<void> {
  const dst = `${gsvSharedModelsDir()}/${G2PW_INT8_FILE}`;
  const st = await statOrNull(dst);
  if (st && st.size === G2PW_INT8_EXPECTED_BYTES) {
    return;
  }
  await mkdirSafe(gsvSharedModelsDir());
  await downloadOneFromAny(
    baseUrls,
    base => `${base}/shared/${G2PW_INT8_FILE}`,
    dst,
    {
      minBytes: G2PW_INT8_EXPECTED_BYTES - 1024 * 1024,
      onnx: true,
      onProgress,
      shouldAbort,
    },
  );
}

/**
 * 在多个镜像/服务器候选间依次尝试下载同一文件：自建服务器优先，
 * 默认镜像兜底（反之亦然，取决于调用方给的顺序）。全部失败抛最后一个错。
 */
async function downloadOneFromAny(
  baseUrls: string[],
  buildUrl: (base: string) => string,
  toFile: string,
  opts: NonNullable<Parameters<typeof downloadOne>[2]>,
): Promise<void> {
  let lastError: Error | null = null;
  for (const base of baseUrls) {
    try {
      await downloadOne(buildUrl(base), toFile, opts);
      return;
    } catch (e) {
      if (opts.shouldAbort?.()) {
        throw e;
      }
      lastError = e as Error;
    }
  }
  throw lastError ?? new Error('没有可用的下载源');
}

/**
 * 整角色下载：角色包 5 小文件 + 3 个角色权重。已存在的文件自动跳过；
 * 共享 BERT 由调用方（store）负责，通常同一批源一次带下来。
 * 每个文件都在 baseUrls 里依次尝试（自建服务器优先、默认镜像兜底）。
 */
export async function downloadRole(
  baseUrls: string[],
  roleId: string,
  onProgress: (file: string, written: number, total: number) => void,
  shouldAbort: () => boolean = () => false,
): Promise<void> {
  const packDir = gsvRolePackDir(roleId);
  const modelsDir = gsvRoleModelsDir(roleId);
  await mkdirSafe(packDir);
  await mkdirSafe(modelsDir);

  for (const f of ROLE_PACK_FILES) {
    if (shouldAbort()) {
      throw new Error('已取消');
    }
    if (await RNFS.exists(`${packDir}/${f}`)) {
      continue;
    }
    onProgress(f, 0, 0);
    await downloadOneFromAny(
      baseUrls,
      base => `${base}/roles/${roleId}/pack/${f}`,
      `${packDir}/${f}`,
      {
        minBytes: f === 'meta.json' ? 128 : 512,
        onProgress: (w, t) => onProgress(f, w, t),
        shouldAbort,
      },
    );
  }

  const catalog = catalogEntryFor(roleId);
  for (const f of ROLE_MODEL_FILES) {
    if (shouldAbort()) {
      throw new Error('已取消');
    }
    const dst = `${modelsDir}/${f}`;
    const st = await statOrNull(dst);
    const expected = catalog?.modelBytes[f];
    if (st && expected != null) {
      // 目录里有精确体积：大小不符 = 模型过期（如 fp16 输出修复前的旧导出），强制重下
      if (st.size === expected) {
        continue;
      }
    } else if (st && st.size > 1_000_000 && (await looksLikeOnnx(dst))) {
      continue;
    }
    onProgress(f, 0, 0);
    await downloadOneFromAny(
      baseUrls,
      base => `${base}/roles/${roleId}/models/${f}`,
      dst,
      {
        minBytes: 10_000_000,
        onnx: true,
        onProgress: (w, t) => onProgress(f, w, t),
        shouldAbort,
      },
    );
  }

  const status = await statRole(roleId, false);
  if (!isRoleReady(status)) {
    throw new Error('下载完成后校验不通过（缺文件），请重试');
  }
}

/**
 * 从 Download/ 目录按「<roleId>_<文件名>」约定导入一个角色，如：
 *   shiroko_meta.json、shiroko_ref_bert.bin、shiroko_gpt_encoder.onnx…
 * ref.wav 可选；角色包 4 个必需小文件（meta.json 等）必须齐。
 */
export async function importRoleFromDownloads(
  roleId: string,
  onProgress: (msg: string) => void,
): Promise<string[]> {
  const candidates = [
    RNFS.DownloadDirectoryPath,
    `${RNFS.DownloadDirectoryPath}/OnDeviceKit`,
  ];
  const imported: string[] = [];
  const packDir = gsvRolePackDir(roleId);
  const modelsDir = gsvRoleModelsDir(roleId);
  await mkdirSafe(packDir);
  await mkdirSafe(modelsDir);

  for (const dir of candidates) {
    if (!(await RNFS.exists(dir))) {
      continue;
    }
    for (const f of ROLE_PACK_FILES) {
      const src = `${dir}/${downloadedPackFileName(roleId, f)}`;
      if (!(await RNFS.exists(src))) {
        continue;
      }
      onProgress(`导入 ${f}`);
      await RNFS.copyFile(src, `${packDir}/${f}`);
      imported.push(f);
    }
    for (const f of ROLE_MODEL_FILES) {
      const src = `${dir}/${downloadedModelFileName(roleId, f)}`;
      if (!(await RNFS.exists(src))) {
        continue;
      }
      if (!(await looksLikeOnnx(src))) {
        throw new Error(`${f} 不是有效的 ONNX 文件`);
      }
      const sizeMb = Math.round(((await statOrNull(src))?.size ?? 0) / 1e6);
      onProgress(`导入 ${f}（约 ${sizeMb}MB）`);
      await RNFS.copyFile(src, gsvRoleModelPath(roleId, f));
      imported.push(f);
    }
  }

  if (imported.length === 0) {
    throw new Error(
      `在 Download 里没找到「${roleId}_」开头的文件（命名如 ${roleId}_meta.json、${roleId}_gpt_encoder.onnx）`,
    );
  }
  const status = await statRole(roleId, false);
  if (!status.hasPack) {
    throw new Error('角色包不完整：至少需要 <角色>_meta.json 等 4 个小文件');
  }
  return imported;
}

/** 从 Download/ 导入共享 BERT（约定名 bert.onnx）。 */
export async function importSharedBertFromDownloads(
  onProgress: (msg: string) => void,
): Promise<boolean> {
  const candidates = [
    RNFS.DownloadDirectoryPath,
    `${RNFS.DownloadDirectoryPath}/OnDeviceKit`,
  ];
  for (const dir of candidates) {
    const src = `${dir}/${SHARED_BERT_FILE}`;
    if (!(await RNFS.exists(src))) {
      continue;
    }
    const st = await statOrNull(src);
    if (!st || st.size < BERT_EXPECTED_BYTES - 1024 * 1024) {
      throw new Error('bert.onnx 大小不符（可能没传完整）');
    }
    onProgress('导入 bert.onnx（1.2GB）');
    await mkdirSafe(gsvSharedModelsDir());
    await RNFS.copyFile(src, gsvSharedBertPath());
    return true;
  }
  return false;
}

/**
 * 导入用户通过系统文件选择器挑出的角色包小文件。
 * picks: 每项 = 选中的 content:// URI + 它对应的包文件名。
 * 只允许小文件（角色包最大 refer_spec.bin 约 210KB），base64 中转足够。
 */
export async function importRolePackFromPicks(
  roleId: string,
  picks: {uri: string; packFile: RolePackFile}[],
): Promise<string[]> {
  const packDir = gsvRolePackDir(roleId);
  await mkdirSafe(packDir);
  const imported: string[] = [];
  for (const {uri, packFile} of picks) {
    const b64 = await RNFS.readFile(uri, 'base64');
    await RNFS.writeFile(`${packDir}/${packFile}`, b64, 'base64');
    imported.push(packFile);
  }
  return imported;
}

/** 删除一个角色的权重（角色包保留，内置角色只能这样删）。 */
export async function deleteRoleModels(roleId: string): Promise<void> {
  await RNFS.unlink(gsvRoleModelsDir(roleId)).catch(() => {});
}

/** 整目录删除一个角色（自定义角色专用）。 */
export async function deleteRoleCompletely(roleId: string): Promise<void> {
  if (roleId === 'arona') {
    throw new Error('内置角色不能整目录删除，只能删权重');
  }
  await RNFS.unlink(`${gsvRootDir()}/roles/${roleId}`).catch(() => {});
}

/** 删除共享 BERT（bert.onnx，约 1.2GB）。 */
export async function deleteSharedBert(): Promise<void> {
  await RNFS.unlink(gsvSharedBertPath()).catch(() => {});
}

/** 扫描 roles/ 目录列出已有角色 id（含内置 arona）。 */
export async function listRoleIds(): Promise<string[]> {
  const rolesDir = `${gsvRootDir()}/roles`;
  const ids = new Set<string>(['arona']);
  try {
    const entries = await RNFS.readDir(rolesDir);
    for (const e of entries) {
      if (e.isDirectory()) {
        ids.add(e.name);
      }
    }
  } catch {
    // roles 目录还没建 —— 只有内置角色
  }
  return [...ids];
}
