import {gcm} from '@noble/ciphers/aes.js';
import {pbkdf2} from '@noble/hashes/pbkdf2.js';
// ⚠️ noble 2.x 的 exports map 只登记带 .js 后缀的 subpath——
// 不带后缀的导入在 tsc 里报 Cannot find module、在 Metro 里报
// ERR_PACKAGE_PATH_NOT_EXPORTED(2026-11-11 修复)
import {sha256} from '@noble/hashes/sha2.js';
import {
  bytesToHex,
  hexToBytes,
  utf8ToBytes,
} from '@noble/hashes/utils.js';

import {requireCloudBase} from './index';
import type {CloudResult} from './auth';

/**
 * UTF-8 字节 → 字符串（Hermes 没有 TextDecoder 全局）。
 * 与 visionProbe.ts / cloudPlayer.ts / wav.ts 的实现同源，已在本机验证。
 * 只处理 GCM 认证通过后的明文（必然是合法 UTF-8），故不做畸形序列兜底。
 */
const decodeUtf8 = (bytes: Uint8Array): string => {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if (b0 < 0xe0) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f));
      i += 2;
    } else if (b0 < 0xf0) {
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) |
          ((bytes[i + 1] & 0x3f) << 6) |
          (bytes[i + 2] & 0x3f),
      );
      i += 3;
    } else {
      out += String.fromCodePoint(
        ((b0 & 0x07) << 18) |
          ((bytes[i + 1] & 0x3f) << 12) |
          ((bytes[i + 2] & 0x3f) << 6) |
          (bytes[i + 3] & 0x3f),
      );
      i += 4;
    }
  }
  return out;
};

/**
 * 云端密钥保险柜（secret vault）。
 *
 * 定位：把用户在本机填写的各家 API Key（BYOK）**在设备上加密后**备份到
 * 腾讯云 CloudBase 的 **私有桶 `vault`**，实现「换机同账号一键恢复」。
 *
 * 安全设计（按需求「保存的密钥不容易泄露」落地）：
 *   · 明文永不出设备：先用 AES-256-GCM 加密，云端只存密文。
 *   · 密钥派生：KEK = PBKDF2-SHA256(uid, 每用户随机盐, 1 万次, 32B)。
 *     uid 是账号级稳定标识（同一账号在任意设备一致），所以新设备登录后
 *     无需再输其它口令即可解密；盐随密文一起存（盐不保密，只防彩虹表）。
 *   · 桶必须是私有的 + 访问规则「仅本人可读写自己的文件」：这是本方案
 *     唯一的保密边界。⚠️ uid 同时就是对象路径 `vault/<uid>/vault.json` 里的
 *     那一段 —— 拿到密文文件的人也就拿到了派生密钥，「只有密文」并不能
 *     挡住他。所以桶规则一旦被改成公开读，保险柜就等于明文。
 *     （2026-12-05 审计订正：此处原写「12 万次」「就算拿到了也只有密文」，
 *     与实现不符。）URL 一律用**限时签名地址**下载，不落公开链接。
 *   · 覆盖式写入（同路径 upsert）：改了 Key 再保存 = 旧密文被新密文覆盖，
 *     云端永远只有一份最新备份，不会残留旧值。
 *
 * 说明（诚实边界）：由于 KEK 由 uid 派生、而 uid 本身由云端掌握，因此本方案
 * 主要防的是「公开桶误配 / 他人越权读取 / 传输与静态明文泄露」，并非对抗
 * 云端自身。这符合「不容易泄露」的目标；若将来要「连腾讯云也解不开」，
 * 需改为以登录密码为 KEK（代价是恢复时必须再输一次密码）。
 */

export const VAULT_BUCKET = 'vault';
const VAULT_VERSION = 1;
/**
 * PBKDF2 迭代次数。
 *
 * 注意：这里的「口令」是云端 uid（高熵随机串，不是人想出来的弱密码），
 * 迭代次数带来的抗暴力破解收益很小，却要付出全部在 JS 线程同步跑掉的
 * CPU 时间（实测桌面 12 万次 ≈ 430ms，低端手机可达数秒 → 卡界面）。
 * 因此取一个「够用且不卡」的值；迭代数会随密文一起存（字段 n），
 * 以后调整不会让云端老备份解不开。
 */
const PBKDF2_ITERATIONS = 10_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

/** 每个用户一个固定路径：覆盖语义 = 云端永远只有一份最新备份。 */
const vaultPathOf = (uid: string) => `vault/${uid}/vault.json`;

/**
 * uid 格式校验（纵深防御）：uid 由云端签发，正常是高熵随机串。
 * 显式拒绝包含路径分隔符/点段的 uid——即使上游被污染，也构造不出
 * 桶内任意路径的穿越读写（vault/ 与 dock-kpi 文件都走这里）。
 */
function isSafeUid(uid: string): boolean {
  return typeof uid === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(uid);
}
/** 测试可见（安全回归用）。 */
export {isSafeUid};

/**
 * 扩展坞 KPI 快照的云端路径（2026-11-28）：与密钥备份同桶、不同文件。
 * KPI 只有聚合计数（无任何消息内容/密钥），**明文 JSON** 即可；
 * 独立文件保证密钥备份的加密语义不被稀释。
 */
const kpiPathOf = (uid: string) => `vault/${uid}/dock-kpi.json`;

/**
 * 上传扩展坞 KPI 快照（整份覆盖语义，与密钥备份一致）。
 * 数据本体只有计数，明文存储；上传前做体积上限校验。
 */
export async function pushDockKpi(
  uid: string,
  json: string,
): Promise<CloudResult<null>> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  try {
    if (!isSafeUid(uid)) {
      return {ok: false, error: '用户标识不合法'};
    }
    if (typeof json !== 'string' || json.length === 0) {
      return {ok: false, error: 'KPI 数据为空'};
    }
    if (json.length > 200_000) {
      // 90 天聚合撑不到这个量级；超限只可能是数据被污染，拒收
      return {ok: false, error: 'KPI 数据异常，已停止上传'};
    }
    const bucket = (cloudbase as any).storage.from(VAULT_BUCKET);
    const res = await withTimeout(
      bucket.upload(kpiPathOf(uid), json, {
        contentType: 'application/json',
        upsert: true,
      }),
      25_000,
    );
    if (res?.error) {
      return {ok: false, error: pickStorageError(res.error)};
    }
    return {ok: true, data: null};
  } catch (e: any) {
    return {ok: false, error: e?.message ?? '上传 KPI 失败'};
  }
}

/**
 * KPI 快照拉取结果。
 *
 * 必须区分两种「没拿到数据」：
 *   · `empty: true`  → 云端**确实还没有**这份备份（首台设备首次上传前），
 *                      此时上传是安全的，不会覆盖任何东西；
 *   · `empty` 不设    → 网络 / 鉴权 / 下载失败，**云端可能有数据但没读到**。
 *                      调用方在这种情况必须**放弃上传**，否则本机空数据
 *                      会把云端已有备份整份覆盖掉（不可逆丢数据）。
 */
export type PullKpiResult =
  | {ok: true; data: string}
  | {ok: false; error: string; empty?: boolean};

/** 下载扩展坞 KPI 快照（原始 JSON 字符串；云端没有 → ok:false + empty:true）。 */
export async function pullDockKpi(uid: string): Promise<PullKpiResult> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  if (!isSafeUid(uid)) {
    return {ok: false, error: '用户标识不合法'};
  }
  try {
    const bucket = (cloudbase as any).storage.from(VAULT_BUCKET);
    const ex = await withTimeout(bucket.exists(kpiPathOf(uid)), 15_000);
    // exists 自己报错（鉴权/网络）→ 属于「不确定云端有没有」，不可上传
    if (ex?.error) {
      return {ok: false, error: pickStorageError(ex.error)};
    }
    if (ex && ex.data === false) {
      return {ok: false, error: '云端还没有 KPI 备份', empty: true};
    }
    const signed = await createSignedDownloadUrl(
      bucket,
      kpiPathOf(uid),
      300,
    );
    if (signed.error) {
      return {ok: false, error: pickStorageError(signed.error)};
    }
    if (!signed.url) {
      return {ok: false, error: '获取 KPI 下载地址失败'};
    }
    const url = signed.url;
    const res = await withTimeout(fetch(url), 20_000);
    if (!res?.ok) {
      return {ok: false, error: `下载 KPI 失败（${res?.status ?? '网络'}）`};
    }
    const text = await res.text();
    if (typeof text !== 'string' || text.length > 200_000) {
      return {ok: false, error: '云端 KPI 内容异常，已停止读取'};
    }
    return {ok: true, data: text};
  } catch (e: any) {
    return {ok: false, error: e?.message ?? '读取 KPI 失败'};
  }
}

/**
 * 系统 CSPRNG（`react-native-get-random-values` 已在 index.js 顶层注入）。
 *
 * ⚠️ 取不到强随机数时**必须抛错**，绝不用 Math.random 兜底：
 * GCM 的 IV 一旦可预测/重复，密文等同明文，这是加密实现里最危险的一类缺陷。
 * 宁可这次同步失败（用户看到错误提示），也不能悄悄产出弱密文。
 */
function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const g: any = globalThis as any;
  if (!g?.crypto?.getRandomValues) {
    throw new Error('设备缺少安全随机数，已停止上传备份');
  }
  g.crypto.getRandomValues(out);
  return out;
}

/** uid + 每用户随机盐 → 32 字节 AES 密钥。 */
function deriveKey(
  uid: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): Uint8Array {
  return pbkdf2(sha256, utf8ToBytes(uid), salt, {
    c: iterations,
    dkLen: 32,
  });
}

/** 落盘的密文封装。hex 编码避免依赖 btoa/atob。 */
interface VaultPayload {
  v: number;
  n?: number; // PBKDF2 迭代数（可选：老数据没这个字段时用当前默认值）
  s: string; // salt(hex)
  i: string; // iv(hex)
  c: string; // ciphertext(hex)
}

/** 把 {engineId: key} 加密成可上传的 JSON 字符串。 */
export function encryptVault(
  uid: string,
  keys: Record<string, string>,
): string {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = deriveKey(uid, salt);
  const plaintext = utf8ToBytes(JSON.stringify(keys));
  const ct = gcm(key, iv).encrypt(plaintext);
  const payload: VaultPayload = {
    v: VAULT_VERSION,
    n: PBKDF2_ITERATIONS,
    s: bytesToHex(salt),
    i: bytesToHex(iv),
    c: bytesToHex(ct),
  };
  return JSON.stringify(payload);
}

/** 解密云端 JSON 字符串 → {engineId: key}。 */
export function decryptVault(
  uid: string,
  raw: string,
): Record<string, string> {
  const payload = JSON.parse(raw) as VaultPayload;
  if (!payload || payload.v !== VAULT_VERSION) {
    throw new Error('云端备份版本不兼容，请更新应用后再试');
  }
  // 头部字段（盐/IV/迭代数）在解密前就要用，属于「未认证输入」：
  // 逐个校验形状与长度，否则一个畸形的 n 就能把设备卡死（拒服式攻击）。
  if (
    typeof payload.s !== 'string' ||
    typeof payload.i !== 'string' ||
    typeof payload.c !== 'string'
  ) {
    throw new Error('云端备份格式不正确');
  }
  const salt = hexToBytes(payload.s);
  const iv = hexToBytes(payload.i);
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES) {
    throw new Error('云端备份格式不正确');
  }
  // 迭代数夹在合理区间：太大是攻击（白耗 CPU 卡死界面），太小是异常数据。
  // 上限留到 20 万，兼容早期用 12 万次写入的备份。
  const iterations = Math.min(
    Math.max(Number(payload.n) || PBKDF2_ITERATIONS, 1_000),
    200_000,
  );
  const ct = hexToBytes(payload.c);
  const key = deriveKey(uid, salt, iterations);
  const pt = gcm(key, iv).decrypt(ct);
  // Hermes 无 TextDecoder，用项目同源的 UTF-8 解码器（见文件头 decodeUtf8）
  const obj = JSON.parse(decodeUtf8(pt));
  if (!obj || typeof obj !== 'object') {
    return {};
  }
  // 只收「非空字符串值」，不把意外字段原样灌进本机存储
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' && v) {
      out[k] = v;
    }
  }
  return out;
}

/** 上传（覆盖）全部密钥。无可用密钥时删除云端旧备份，避免残留。 */
export async function pushVault(
  uid: string,
  keys: Record<string, string>,
): Promise<CloudResult<{count: number}>> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  if (!isSafeUid(uid)) {
    return {ok: false, error: '用户标识不合法'};
  }
  const entries = Object.entries(keys).filter(([, v]) => !!v);
  if (entries.length === 0) {
    await removeVaultObject(cloudbase, uid);
    return {ok: true, data: {count: 0}};
  }
  try {
    const body = utf8ToBytes(encryptVault(uid, Object.fromEntries(entries)));
    const bucket = (cloudbase as any).storage.from(VAULT_BUCKET);
    const res = await withTimeout(
      bucket.upload(vaultPathOf(uid), body, {
        contentType: 'application/json',
        upsert: true,
      }),
      25_000,
    );
    if (res?.error) {
      return {ok: false, error: pickStorageError(res.error)};
    }
    return {ok: true, data: {count: entries.length}};
  } catch (e: any) {
    return {ok: false, error: e?.message ?? '上传备份失败'};
  }
}

/** 下载并解密备份。 */
export async function pullVault(
  uid: string,
): Promise<CloudResult<Record<string, string>>> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  if (!isSafeUid(uid)) {
    return {ok: false, error: '用户标识不合法'};
  }
  try {
    const bucket = (cloudbase as any).storage.from(VAULT_BUCKET);
    // 先探测是否存在：不存在时给友好提示，而不是抛一段底层报错
    const ex = await withTimeout(bucket.exists(vaultPathOf(uid)), 15_000);
    // exists 自己报错（鉴权/网络）→ 不能说成「云端还没有备份」，
    // 否则用户会误以为备份丢了（实际只是没读到）。
    if (ex?.error) {
      return {ok: false, error: pickStorageError(ex.error)};
    }
    if (ex && ex.data === false) {
      return {ok: false, error: '云端还没有备份'};
    }
    const signed = await createSignedDownloadUrl(
      bucket,
      vaultPathOf(uid),
      300,
    );
    if (signed.error) {
      return {ok: false, error: pickStorageError(signed.error)};
    }
    if (!signed.url) {
      return {ok: false, error: '获取备份地址失败'};
    }
    const url = signed.url;
    const res = await withTimeout(fetch(url), 20_000);
    if (!res?.ok) {
      return {ok: false, error: `下载备份失败（${res?.status ?? '网络'}）`};
    }
    const text = await res.text();
    // 体积上限：正常备份几百字节；异常巨响应直接拒收，避免解一个未知大对象
    if (typeof text !== 'string' || text.length > 200_000) {
      return {ok: false, error: '云端备份内容异常，已停止读取'};
    }
    return {ok: true, data: decryptVault(uid, text)};
  } catch (e: any) {
    const msg = e?.message ?? '读取备份失败';
    if (/decrypt|auth|tag/i.test(String(msg))) {
      return {ok: false, error: '备份解密失败（数据可能已损坏）'};
    }
    return {ok: false, error: msg};
  }
}

/** 删除当前登录用户的云端备份（退出登录 / 关闭备份时清理用）。 */
export async function deleteVaultForUser(uid: string): Promise<void> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase || !uid) {
    return;
  }
  await removeVaultObject(cloudbase, uid);
}

async function removeVaultObject(
  cloudbase: any,
  uid: string,
): Promise<void> {
  try {
    const bucket = cloudbase.storage.from(VAULT_BUCKET);
    await bucket.remove([vaultPathOf(uid)]);
  } catch {
    // 静默：删不掉最多留一个孤儿密文对象，不影响使用
  }
}

/**
 * 申请一个限时下载地址（私有桶必须走签名地址，不落公开链接）。
 *
 * ⚠️ 2026-12-02 修复「获取备份地址失败」的真正原因：**读错字段名**。
 *
 * `@cloudbase/js-sdk@3.11.0` 里有两套 storage 实现，签名的返回结构不同：
 *
 *   · 手机 / Web 走 `dist/index.esm.js`（Supabase 兼容层）
 *       POST /object/sign/<bucket>/<path> → `{data: {fullSignedURL}}`
 *   · Node / CJS 走 `dist/index.cjs.js`（原生 API）
 *       → `{data: {signedUrl}}`
 *
 * 原来的代码只读 `data.signedUrl`（按 CJS 写的）。手机上拿到的是
 * `undefined` → 既不报错、也拿不到地址 → 界面就报「获取备份地址失败」。
 * KPI 同步（pullDockKpi）同一处写法，所以也一直是失败的。
 *
 * 这里两个字段都读，将来 SDK 换成哪一种都能用。`fullSignedURL` 已经是
 * 补全过 host 的完整 URL（内部 toFullUrl），可直接 fetch。
 */
async function createSignedDownloadUrl(
  bucket: any,
  path: string,
  ttlSeconds: number,
): Promise<{url: string | null; error: any}> {
  const pick = (d: any): string | null => {
    const raw = d?.fullSignedURL ?? d?.signedUrl ?? null;
    return typeof raw === 'string' && raw ? raw : null;
  };

  // 主路：单数接口（一次一个文件）
  try {
    const one = await withTimeout(
      bucket.createSignedUrl(path, ttlSeconds),
      15_000,
    );
    const url = pick(one?.data);
    if (url) {
      return {url, error: null};
    }
    if (one?.error) {
      return {url: null, error: one.error};
    }
  } catch {
    // 单数接口在个别环境下不可用 → 继续走复数
  }

  // 回退：复数接口（同一网关，另一条返回路径；字段仍是 fullSignedURL）
  try {
    const many = await withTimeout(
      bucket.createSignedUrls([path], ttlSeconds),
      15_000,
    );
    const first = many?.data?.[0];
    const url = pick(first);
    if (url) {
      return {url, error: null};
    }
    return {url: null, error: first?.error ?? many?.error ?? null};
  } catch (e: any) {
    return {url: null, error: e};
  }
}

function pickStorageError(e: any): string {
  const s = String(e?.message ?? e?.error_description ?? e?.code ?? '存储操作失败');
  if (/permission|policy|denied|403|auth/i.test(s)) {
    return '云端拒绝了访问，请检查 vault 桶的 RLS 规则';
  }
  return s;
}

function withTimeout<T>(p: T | Promise<T>, ms: number): Promise<T> {
  // 定时器在请求先完成时必须清掉：否则每次云端调用都会在 JS 线程里
  // 残留一个 15~25 秒的定时器（高频同步时累积成无谓的开销）。
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('网络不畅，请稍后重试')), ms);
  });
  return Promise.race([Promise.resolve(p), timeout]).finally(() => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }) as Promise<T>;
}
