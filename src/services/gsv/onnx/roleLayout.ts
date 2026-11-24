/**
 * Multi-role on-device GPT-SoVITS layout (pure helpers, no RN imports).
 *
 * Directory contract (under the app's gsv root):
 *   bert-vocab.txt                      — bundled asset
 *   models/bert.onnx                    — shared BERT, downloaded once
 *   roles/<roleId>/pack/…               — small precomputed role pack
 *       meta.json, ref_bert.bin, prompt_semantic.bin, refer_spec.bin, ref.wav
 *   roles/<roleId>/models/…             — role-specific fp16 weights
 *       gpt_encoder.onnx, gpt_step.onnx, sovits.onnx
 *
 * Roles come from three sources:
 *   · bundled  — pack ships in the APK (arona); models still need download
 *   · download — files fetched from a server base URL
 *   · import   — copied from Download/ with "<roleId>_<file>" naming, or a
 *     SAF multi-pick of the five small pack files
 */

export const ROLE_MODEL_FILES = [
  'gpt_encoder.onnx',
  'gpt_step.onnx',
  'sovits.onnx',
] as const;

export const ROLE_PACK_FILES = [
  'meta.json',
  'ref_bert.bin',
  'prompt_semantic.bin',
  'refer_spec.bin',
  'ref.wav',
] as const;

export type RoleModelFile = (typeof ROLE_MODEL_FILES)[number];
export type RolePackFile = (typeof ROLE_PACK_FILES)[number];

export const SHARED_BERT_FILE = 'bert.onnx';
/** Bundled vocab asset; bytes for the size check after copy. */
export const SHARED_VOCAB_FILE = 'bert-vocab.txt';
/**
 * Exact byte size of the shared BERT on the mirror. Used as both a download
 * skip-check and a staleness detector: the pre-fix fp16 export was
 * 599245073 bytes and must be re-downloaded.
 */
export const BERT_EXPECTED_BYTES = 1197579356;

/** G2PW int8 量化模型（多音字消歧，所有音色共用） */
export const G2PW_INT8_FILE = 'g2pw_int8.onnx';
export const G2PW_INT8_EXPECTED_BYTES = 159287333;

export type RoleSource = 'bundled' | 'custom';

export interface RoleModelStatus {
  roleId: string;
  source: RoleSource;
  hasPack: boolean;
  /** pack files present, by name */
  packFiles: string[];
  /** role model files present, by name */
  modelFiles: string[];
  modelBytes: number;
}

export const isRoleReady = (s: RoleModelStatus): boolean =>
  s.hasPack && ROLE_MODEL_FILES.every(f => s.modelFiles.includes(f));

export const roleStatusLabel = (s: RoleModelStatus): string => {
  if (isRoleReady(s)) {
    return '可用';
  }
  if (s.hasPack && s.modelFiles.length === 0) {
    return '角色包就绪 · 待导入权重';
  }
  if (s.modelFiles.length === ROLE_MODEL_FILES.length) {
    return '权重就绪 · 缺角色包';
  }
  if (s.modelFiles.length > 0) {
    return `权重不完整（${s.modelFiles.length}/${ROLE_MODEL_FILES.length}）`;
  }
  return '空角色';
};

/** Role ids become folder names and download URLs — keep them safe. */
export function isValidRoleId(roleId: string): boolean {
  return /^[a-zA-Z0-9_-]{1,48}$/.test(roleId);
}

export function rolePackDirPath(root: string, roleId: string): string {
  return `${root}/roles/${roleId}/pack`;
}

export function roleModelsDirPath(root: string, roleId: string): string {
  return `${root}/roles/${roleId}/models`;
}

export function sharedModelsDirPath(root: string): string {
  return `${root}/models`;
}

/** Server layout mirrored by the toolchain make_gsv_server.py script. */
export function rolePackUrl(
  baseUrl: string,
  roleId: string,
  file: string,
): string {
  return `${baseUrl.replace(/\/+$/, '')}/roles/${roleId}/pack/${file}`;
}

export function roleModelUrl(
  baseUrl: string,
  roleId: string,
  file: string,
): string {
  return `${baseUrl.replace(/\/+$/, '')}/roles/${roleId}/models/${file}`;
}

export function sharedBertUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/shared/${SHARED_BERT_FILE}`;
}

/** Download-folder import convention: "<roleId>_<file>" */
export function downloadedPackFileName(
  roleId: string,
  file: RolePackFile,
): string {
  return `${roleId}_${file}`;
}

export function downloadedModelFileName(
  roleId: string,
  file: RoleModelFile,
): string {
  return `${roleId}_${file}`;
}

/** Bundled role catalog (label shown in UI; model sizes for progress hints). */
export interface RoleCatalogEntry {
  roleId: string;
  label: string;
  description: string;
  source: RoleSource;
  modelBytes: Record<string, number>;
}

export const BUNDLED_ROLE_CATALOG: RoleCatalogEntry[] = [
  {
    roleId: 'arona',
    label: '阿罗娜（中配）',
    description:
      '碧蓝档案 · 角色包随 APK 自带，只需下载 3 个角色权重 + 共享 BERT',
    source: 'bundled',
    modelBytes: {
      'gpt_encoder.onnx': 318837953,
      'gpt_step.onnx': 315311092,
      'sovits.onnx': 162559003,
    },
  },
];

export const catalogEntryFor = (roleId: string): RoleCatalogEntry | undefined =>
  BUNDLED_ROLE_CATALOG.find(r => r.roleId === roleId);
