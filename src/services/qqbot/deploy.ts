/**
 * QQ 机器人「一体机」手机端部署服务。
 *
 * 目标：在 App 私有目录里装一套 Ubuntu + Linux QQ + NapCat，让 NapCat 自己
 * 起来并监听 OneBot WS :3001，然后由 QqBotStore 里的 OneBotClient 连上去。
 *
 * ## 为什么这样设计
 *
 * 1. **运行时资源，不进安装包**：Ubuntu rootfs（30MB）、Linux QQ deb（198MB）、
 *    NapCat runtime（在 qqbot-termux 离线包里）都在用户手机上下载或导入，
 *    APK 体积不变。
 * 2. **复用已验证的原生能力**：解压用 `extractQqRootfs`，容器内命令用 `execQq`
 *    （它已经把 App 私有 qqbot/home bind 成容器 /root/home），长驻进程用 `startSession`。
 *    这些都在 PRootModule.kt 里编译通过，本文件不依赖任何新的原生方法。
 * 3. **一体机不需要 MaiBot**：NapCat 通过 LD_PRELOAD hook QQ 进程、自己起
 *    WS:3001；App 直接读消息、用自身模型回答。离线包里的麦麦/Python 一律不装。
 * 4. **每一步都可见、可重试**：部署拆成阶段，逐段回调进度；下载走 downloadGuard
 *    的 singleflight + 完整落盘判定，失败清半成品，重入不会重复下载。
 *
 * ## 资源来源（诚实说明）
 *
 * - rootfs / QQ deb：有实测稳定的直链，App 可自动下载。
 * - NapCat runtime：上游 NapCatQQ 无 release、npm 包已 unpublished，稳定来源是
 *   第三方整合包 qqbot-termux-repo.tar.gz（约 62MB，GitHub 直连较慢）。这里
 *   既支持 App 自动下载，也支持用户用电脑下好后放进「下载」目录再自动复制进
 *   App 私有资源目录，避免把下载速度作为功能可用性的硬门槛。
 *
 * ## 为什么资源不留在公共 Download（2026-11-27 EACCES 修复）
 *
 * targetSdk 36 + 分区存储下，Java `FileInputStream` / 容器内命令直读
 * `/sdcard/Download/...` 会被系统拒绝（open failed: EACCES）。所有运行时资源
 * 统一落到 `RNFS.DocumentDirectoryPath/qqbot/home/res`，它就是原生层的
 * `filesDir/qqbot/home`，native 可读、容器内已 bind 为 `/root/home/res`。
 * 公共 Download 只保留为用户手动导入入口，不再作为运行时路径。
 */

import * as RNFS from '@dr.pogodin/react-native-fs';

import {
  hasCompleteDownload,
  removePartialDownload,
  withDownloadLock,
} from '../downloads/downloadGuard';
import {
  execQq,
  extractQqRootfs,
  getQqRuntimeInfo,
  type QqExecResult,
  type QqRuntimeInfo,
} from './native';
import {getOneBotToken, withOneBotTokenConfig} from './onebotToken';

// ───────────────────────────── 资源清单 ─────────────────────────────

export type ResourceKey = 'rootfs' | 'qqDeb' | 'napcatPack';

export interface ResourceSpec {
  key: ResourceKey;
  label: string;
  fileName: string;
  /** 可自动下载的直链列表；按顺序尝试，某个源失败自动换下一个；空则只支持导入 */
  urls: string[];
  expectedBytes: number;
  minBytes: number;
  sha256?: string;
  note: string;
}

/**
 * 注意：不要给镜像下载加浏览器 UA！
 * 2026-11-26 实测清华源对 Chrome UA + Accept 组合返回 403，
 * 而 RNFS 默认（无 UA）请求是 200。这里统一用 RNFS 默认请求头。
 */

/**
 * 强制删除坏包，不依赖 exists 探测（内容校验失败时必须清掉，
 * 避免 exists 偶发失败让坏文件残留被当成完成）。
 */
async function forceRemoveFile(path: string): Promise<void> {
  try {
    await RNFS.unlink(path);
  } catch {
    // 文件本就不存在，忽略
  }
}

/**
 * 三个资源的版本与直链都是 2026-11-26 实测过的（无 UA 时均 200）。
 * rootfs 配 4 个国内镜像依次尝试，避免单个镜像抽风/被拦；四个文件内容一致（同一 SHA-256）。
 */
const ROOTFS_PATH =
  '/ubuntu-cdimage/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.5-base-arm64.tar.gz';

export const RESOURCES: Record<ResourceKey, ResourceSpec> = {
  rootfs: {
    key: 'rootfs',
    label: 'Ubuntu 系统',
    fileName: 'ubuntu-base-24.04.5-base-arm64.tar.gz',
    urls: [
      `https://mirrors.tuna.tsinghua.edu.cn${ROOTFS_PATH}`,
      `https://mirrors.aliyun.com${ROOTFS_PATH}`,
      `https://mirrors.ustc.edu.cn${ROOTFS_PATH}`,
      `https://repo.huaweicloud.com${ROOTFS_PATH}`,
    ],
    expectedBytes: 29936675,
    minBytes: 20 * 1024 * 1024,
    sha256: 'a91d5a93010193712d346d761372b7c9db6dfcf093893161c64ca107f05914f2',
    note: '约 30MB，国内镜像自动择优，通常几十秒完成',
  },
  qqDeb: {
    key: 'qqDeb',
    label: 'Linux QQ',
    fileName: 'linuxqq_3.2.34-53644_arm64.deb',
    urls: [
      'https://qqdl.gtimg.cn/qqfile/QQNT/9.9.36/beta/9ee04bef/linuxqq_3.2.34-53644_arm64.deb',
    ],
    expectedBytes: 207538924,
    minBytes: 150 * 1024 * 1024,
    sha256: '181b895cb573548e396e54bb0548cca92ffdc1b1a4b018fa4551bb062385fdca',
    note: '约 198MB，腾讯官方安装包',
  },
  napcatPack: {
    key: 'napcatPack',
    label: 'NapCat 运行环境',
    fileName: 'qqbot-termux-repo.tar.gz',
    urls: [
      // ⚠️ 2026-12-05 安全加固：原地址是 releases/latest/download（浮动），无法
      // 固定哈希 —— 这个包解到 /opt 后会以伪 root 执行，下载源一旦被劫持就是
      // App 权限下的任意代码执行。现固定到 v1.1.0 并校验 SHA-256。
      // 升级 NapCat 时必须同步改 tag 与 sha256，否则会判 mismatch 并重下。
      'https://github.com/ENDDREAM-ZM/qqbot-termux/releases/download/v1.1.0/qqbot-termux-repo.tar.gz',
      'https://gh-proxy.com/https://github.com/ENDDREAM-ZM/qqbot-termux/releases/download/v1.1.0/qqbot-termux-repo.tar.gz',
    ],
    expectedBytes: 64676268,
    minBytes: 40 * 1024 * 1024,
    // 来源：GitHub API 该 release 资产的 digest 字段（2026-12-05 读取）。
    sha256: '1ee436f5d501a8e01c267e47a37ef8e528338b45479df1c5a0eeb2c0aedce5c6',
    note: '约 62MB，GitHub 直连较慢；可放公共「下载」目录自动导入',
  },
};

/**
 * App 私有 QQ 机器人目录。RNFS.DocumentDirectoryPath 在 Android 上就是
 * filesDir（已核对 RNFS Android 源码），与 PRootModule.kt 的 qqHomeDir()
 * 完全同一个物理目录；容器里已 bind 为 /root/home。
 */
const QQBOT_DIR = `${RNFS.DocumentDirectoryPath}/qqbot`;
export const QQBOT_HOME_DIR = `${QQBOT_DIR}/home`;
export const QQBOT_RES_DIR = `${QQBOT_HOME_DIR}/res`;
/** 容器里访问运行时资源的固定路径（由 /root/home bind 过来）。 */
export const QQBOT_CONTAINER_RES_DIR = '/root/home/res';

/** 确保私有资源目录存在；多层都建，避免老版本 RNFS mkdir 不递归。 */
export async function ensureResourceDir(): Promise<void> {
  for (const dir of [QQBOT_DIR, QQBOT_HOME_DIR, QQBOT_RES_DIR]) {
    try {
      await RNFS.mkdir(dir);
    } catch {
      // 已存在就忽略；真建不出来时后续下载/解压会给出明确错误
    }
  }
}

/** 运行时资源实际路径（私有目录，native 与容器都可读）。 */
export function resourcePath(key: ResourceKey): string {
  return `${QQBOT_RES_DIR}/${RESOURCES[key].fileName}`;
}

/** 容器内读取同一资源的路径。 */
export function containerResourcePath(key: ResourceKey): string {
  return `${QQBOT_CONTAINER_RES_DIR}/${RESOURCES[key].fileName}`;
}

/** 公共 Download 仅作为用户手动导入入口，不再作为运行时路径。 */
export function publicResourcePath(key: ResourceKey): string {
  return `${RNFS.DownloadDirectoryPath}/${RESOURCES[key].fileName}`;
}

/**
 * 用户在公共 Download 放了资源时，复制进 App 私有资源目录。
 * 复制失败（分区存储拒绝等）不算错误：自动下载仍能兜底，不能让导入入口
 * 把整条部署链路卡死。
 */
async function importFromPublicDownload(key: ResourceKey): Promise<boolean> {
  const src = publicResourcePath(key);
  const dst = resourcePath(key);
  if (src === dst) {
    return false;
  }
  const spec = RESOURCES[key];
  if (!(await hasCompleteDownload(src, spec.expectedBytes, spec.minBytes))) {
    return false;
  }
  const verdict = await verifyResource(key, src);
  if (verdict === 'mismatch') {
    return false;
  }
  try {
    await ensureResourceDir();
    await RNFS.copyFile(src, dst);
    const copied = await verifyResource(key, dst);
    return copied === 'ok' || copied === 'unavailable';
  } catch {
    return false;
  }
}

export interface ResourceStatus {
  key: ResourceKey;
  label: string;
  ready: boolean;
  /** 内容级校验结果：mismatch=字节数够但内容坏了，必须重下。 */
  verdict: 'ok' | 'mismatch' | 'unavailable';
  bytes: number;
  path: string;
  note: string;
  canAutoDownload: boolean;
}

/** 扫描 App 私有资源目录（并兼容公共 Download 手动导入），判断资源是否完整落盘。 */
export async function checkResources(): Promise<ResourceStatus[]> {
  const keys: ResourceKey[] = ['rootfs', 'qqDeb', 'napcatPack'];
  const out: ResourceStatus[] = [];
  for (const key of keys) {
    const spec = RESOURCES[key];
    const path = resourcePath(key);
    let ready = await hasCompleteDownload(
      path,
      spec.expectedBytes,
      spec.minBytes,
    );
    // 公共 Download 里的旧文件/手动导入件，复制进私有目录后再判定就绪。
    if (!ready && (await importFromPublicDownload(key))) {
      ready = await hasCompleteDownload(
        path,
        spec.expectedBytes,
        spec.minBytes,
      );
    }
    let bytes = 0;
    try {
      const st = await RNFS.stat(path);
      bytes = Number((st as {size?: number} | undefined)?.size) || 0;
    } catch {
      bytes = 0;
    }
    // 字节数够不代表内容对：做一次内容级校验，坏包/半包一律不算就绪，
    // 这样页面会显示「重新下载」按钮，用户能单独重下这一个，而不是卡在假就绪。
    let verdict: ResourceStatus['verdict'] = 'unavailable';
    if (ready) {
      verdict = await verifyResource(key, path);
      if (verdict === 'mismatch') {
        ready = false;
      }
    }
    out.push({
      key,
      label: spec.label,
      ready,
      verdict,
      bytes,
      path,
      note: spec.note,
      canAutoDownload: spec.urls.length > 0,
    });
  }
  return out;
}

export class DeployError extends Error {
  readonly phase: DeployPhase;
  constructor(phase: DeployPhase, message: string) {
    super(message);
    this.name = 'DeployError';
    this.phase = phase;
  }
}

export interface DownloadTick {
  phase: DeployPhase;
  bytesWritten: number;
  contentLength: number;
  ratio: number;
}

/** 资源 key → 下载阶段（纯函数，保证进度标签正确）。 */
export function downloadPhaseOf(key: ResourceKey): DeployPhase {
  if (key === 'rootfs') {
    return 'download-rootfs';
  }
  if (key === 'qqDeb') {
    return 'download-qq';
  }
  return 'install-napcat';
}

/**
 * 按资源 key 排出下载源顺序（纯函数，便于单测）。
 * useMirror=true 时把含代理前缀的源排前面（NapCat 用）；其余保持清单顺序。
 */
export function orderedUrls(key: ResourceKey, useMirror: boolean): string[] {
  const urls = [...RESOURCES[key].urls];
  // useMirror 现仅作语义保留：代理源总是优先，GitHub 直连作为最后兜底。
  void useMirror;
  // GitHub 系资源：代理源优先（国内直连已知很慢），非 GitHub 镜像保持清单顺序。
  const hasGithub = urls.some(u => u.includes('github.com'));
  if (!hasGithub) {
    return urls;
  }
  return urls.sort((a, b) => {
    const rank = (u: string) =>
      u.includes('gh-proxy') || u.includes('ghfast') ? 0 : 1;
    // useMirror=false 时也应代理优先；参数保留是为了将来能强制直连
    return rank(a) - rank(b);
  });
}

/** 单个源的下载结果（内部用）。 */
type OneSourceResult = {kind: 'ok'} | {kind: 'fail'; reason: string};

/** 用单个 URL 尝试下载到 path，不带任何自定义 header（避免镜像 403）。 */
async function downloadFromUrl(
  key: ResourceKey,
  fromUrl: string,
  path: string,
  onTick?: (p: DownloadTick) => void,
): Promise<OneSourceResult> {
  const spec = RESOURCES[key];
  const task = RNFS.downloadFile({
    fromUrl,
    toFile: path,
    // 关键修复：不要设置 User-Agent/Accept。清华源对 Chrome UA 返回 403，
    // RNFS 默认请求头实测 200。Accept 头也一并去掉，保持最朴素请求。
    connectionTimeout: 20000,
    readTimeout: 120000,
    progressDivider: 5,
    begin: res => {
      onTick?.({
        phase: downloadPhaseOf(key),
        bytesWritten: 0,
        contentLength: Number(res.contentLength) || spec.expectedBytes,
        ratio: 0,
      });
    },
    progress: res => {
      const total = Number(res.contentLength) || spec.expectedBytes || 0;
      const written = Number(res.bytesWritten) || 0;
      onTick?.({
        phase: downloadPhaseOf(key),
        bytesWritten: written,
        contentLength: total,
        ratio: total > 0 ? Math.min(1, written / total) : 0,
      });
    },
  });

  let statusCode = 0;
  let bytesWritten = 0;
  try {
    const res = await task.promise;
    statusCode = Number(res.statusCode) || 0;
    bytesWritten = Number(res.bytesWritten) || 0;
  } catch (err) {
    return {
      kind: 'fail',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
  if (statusCode >= 400) {
    return {kind: 'fail', reason: `HTTP ${statusCode}`};
  }
  if (!hasCompleteBytes(key, bytesWritten)) {
    return {kind: 'fail', reason: `下载不完整（${bytesWritten} 字节）`};
  }
  // 字节数够了还要验内容哈希，坏包判失败让上层换源重下
  const verdict = await verifyResource(key, path);
  if (verdict === 'mismatch') {
    return {kind: 'fail', reason: '内容校验不匹配'};
  }
  return {kind: 'ok'};
}

/** 下载单个资源。singleflight + 已有文件复用 + 多源依次 fallback + 失败清半成品。 */
export async function downloadResource(
  key: ResourceKey,
  onTick?: (p: DownloadTick) => void,
  useMirror = false,
): Promise<string> {
  const spec = RESOURCES[key];
  const urls = orderedUrls(key, useMirror);
  if (!urls.length) {
    throw new DeployError('check', `${spec.label}没有自动下载地址，请手动导入`);
  }
  const path = resourcePath(key);
  return withDownloadLock(`qqbot-resource:${key}`, async () => {
    await ensureResourceDir();
    let exists = await hasCompleteDownload(
      path,
      spec.expectedBytes,
      spec.minBytes,
    );
    // 兼容用户放公共 Download 的手动导入件；复制成功就当私有资源已就绪。
    if (!exists && (await importFromPublicDownload(key))) {
      exists = await hasCompleteDownload(
        path,
        spec.expectedBytes,
        spec.minBytes,
      );
    }
    // 已存在同名字节数够的文件：再验一次内容哈希，坏文件/半成品一律重下。
    if (exists) {
      const verdict = await verifyResource(key, path);
      if (verdict === 'ok') {
        onTick?.({
          phase: downloadPhaseOf(key),
          bytesWritten: spec.expectedBytes,
          contentLength: spec.expectedBytes,
          ratio: 1,
        });
        return path;
      }
      await forceRemoveFile(path);
    }

    const failures: string[] = [];
    for (const fromUrl of urls) {
      await removePartialDownload(path);
      const result = await downloadFromUrl(key, fromUrl, path, onTick);
      if (result.kind === 'ok') {
        return path;
      }
      failures.push(`${hostOf(fromUrl)}: ${result.reason}`);
      await forceRemoveFile(path);
    }
    throw new DeployError(
      downloadPhaseOf(key),
      `下载${spec.label}失败（已尝试 ${urls.length} 个源）：${failures.join('；')}`,
    );
  });
}

/** 取 URL 的 host 用于错误摘要（纯函数）。 */
export function hostOf(url: string): string {
  const m = /^https?:\/\/([^/]+)/.exec(url);
  return m ? m[1] : url;
}

/** 纯函数：下载字节数是否达到最小可信阈值。 */
export function hasCompleteBytes(key: ResourceKey, bytes: number): boolean {
  const spec = RESOURCES[key];
  return Number.isFinite(bytes) && bytes >= spec.minBytes;
}

/**
 * 内容校验缓存：`路径|大小|修改时间` → 结论。
 *
 * 为什么要缓存：checkResources() 会在每次进页面、每次下载完成、每次部署开头
 * 各跑一遍，而 QQ deb 是 198MB、NapCat 包 62MB、rootfs 30MB。真机上全量算一次
 * SHA-256 要几秒到十几秒，页面会长时间停在「正在检查资源…」，看着像卡死。
 * 只要大小和 mtime 都没变，内容就没变，不必重算。
 * 重下前一律先删文件，新文件 mtime 必然不同，不会命中旧结论。
 */
const verifyCache = new Map<string, 'ok' | 'mismatch' | 'unavailable'>();
const VERIFY_CACHE_MAX = 24;

/** 生成缓存指纹（大小 + mtime）；任一取不到就返回空串 → 该次不缓存、每次重算。 */
async function statFingerprint(path: string): Promise<string> {
  try {
    const st = (await RNFS.stat(path)) as unknown as {
      size?: number;
      mtime?: number | string | Date;
    };
    const size = Number(st.size) || 0;
    const mtime = new Date(st.mtime ?? 0).getTime() || 0;
    // mtime 缺失时指纹不可靠（无法判断文件是否被换过），宁可不缓存。
    return size > 0 && mtime > 0 ? `${size}|${mtime}` : '';
  } catch {
    return '';
  }
}

/** 测试辅助：清空校验缓存。 */
export function resetVerifyCache(): void {
  verifyCache.clear();
}

/**
 * 内容级校验：对有 sha256 的资源算哈希比对，防止「字节数够但内容错了」
 * （下到 HTML 错误页 / CDN 返回坏块）被当成完成，下次就不再重下。
 * 返回：
 *  - 'ok'          校验一致（或无 sha256 时按大小判定通过）
 *  - 'mismatch'    内容不符，必须删掉重下
 *  - 'unavailable' 本机 RNFS 不支持 hash，退回大小判定（不阻断功能）
 */
export async function verifyResource(
  key: ResourceKey,
  path: string,
): Promise<'ok' | 'mismatch' | 'unavailable'> {
  const fp = await statFingerprint(path);
  const cacheKey = `${path}|${fp}`;
  if (fp) {
    const cached = verifyCache.get(cacheKey);
    if (cached) {
      return cached;
    }
  }
  const verdict = await computeVerdict(key, path);
  if (fp) {
    if (verifyCache.size >= VERIFY_CACHE_MAX) {
      verifyCache.clear();
    }
    verifyCache.set(cacheKey, verdict);
  }
  return verdict;
}

/** 真正的内容校验（不走缓存）。 */
async function computeVerdict(
  key: ResourceKey,
  path: string,
): Promise<'ok' | 'mismatch' | 'unavailable'> {
  const spec = RESOURCES[key];
  if (!spec.sha256) {
    // 无sha256 的资源（NapCat 包）：按大小 + gzip 魔数双重判定。
    // 只按大小会把「下到的 HTML 错误页」当成好包，等部署时 tar 才炸。
    if (!(await hasCompleteDownload(path, spec.expectedBytes, spec.minBytes))) {
      return 'unavailable';
    }
    try {
      // gzip 魔数 0x1f 0x8b → base64 前两位是 "H4sI"；
      // 该 RNFS 只支持 ascii/base64/utf8，不支持 hex，故用 base64。
      const head = await RNFS.read(path, 3, 0, 'base64');
      return String(head).startsWith('H4sI') ? 'ok' : 'mismatch';
    } catch {
      return 'ok'; // read 不可用时不阻断，退回大小判定
    }
  }
  try {
    const actual = await (RNFS.hash(path, 'sha256') as Promise<string>);
    const ok = String(actual).toLowerCase() === spec.sha256.toLowerCase();
    return ok ? 'ok' : 'mismatch';
  } catch {
    // hash API 不可用（老版本 RNFS）时退回大小判定，别让功能卡死
    return (await hasCompleteDownload(path, spec.expectedBytes, spec.minBytes))
      ? 'ok'
      : 'unavailable';
  }
}

// ───────────────────────────── 部署命令构造（纯函数，便于单测） ─────────────────────────────

/** 一体机只需要 QQ 能起来的库，去掉麦麦/Python/git/ffmpeg 那一堆。 */
export const QQ_DEPENDENCIES: string[][] = [
  // mawk：xvfb-run 脚本用 awk 解析参数。ubuntu-base 精简镜像里没有 awk，
  // 缺了会 `/usr/bin/xvfb-run: 24: awk: not found` → xvfb 起不来 →
  // QQ 没有虚拟显示 → launcher.sh exit 1（真机 2026-11-29 实测）。
  ['ca-certificates', 'curl', 'unzip', 'mawk', 'xvfb', 'xauth', 'fonts-noto-cjk'],
  [
    'libgtk-3-0t64',
    'libnss3',
    'libnspr4',
    'libasound2t64',
    'libgbm1',
    'libxss1',
    'libxtst6',
  ],
  [
    'libatk1.0-0t64',
    'libatk-bridge2.0-0t64',
    'libcups2t64',
    'libdrm2',
    'libxkbcommon0',
    'libxcomposite1',
    'libxdamage1',
    'libxrandr2',
    // Qt6 xcb 平台插件在 Ubuntu 24.04 需这个库，缺了 QQ 直接起不来
    'libxcb-cursor0',
  ],
  [
    'libpango-1.0-0',
    'libcairo2',
    'libdbus-1-3',
    'libatspi2.0-0t64',
    'libsecret-1-0',
    'libxfixes3',
    'libx11-xcb1',
    'libxcb-dri3-0',
    'libxshmfence1',
  ],
  [
    // Qt GUI 运行时（QQ 是 Qt 应用，启动要创建 OpenGL 上下文）。
    // 这些库由 Qt 在运行时 dlopen 加载，**ldd 查不出来**——所以
    // 「主程序无缺失」不代表能跑。缺了 Qt 会在初始化 GUI 阶段静默退出，
    // 表现为 launcher.sh exit 1 且会话零输出（真机 2026-11-29 实测）。
    'libgl1',
    'libegl1',
    'libgles2',
    'libglx-mesa0',
    'libegl-mesa0',
    'libglu1-mesa',
    'libopengl0',
  ],
];

const APT =
  'apt-get -o Acquire::http::Timeout=20 -o Acquire::Retries=4 -o Acquire::ForceIPv4=true';

/**
 * 容器里禁止任何服务自启（chroot/proot 装包的经典坑）。
 *
 * PRoot 里没有 systemd，包 postinst 里的 `invoke-rc.d xxx start` 必然失败。
 * Ubuntu 的 invoke-rc.d 只有在发现 `/usr/sbin/policy-rc.d` 时才肯以「策略拒绝」
 * （退出码 101）优雅退出；没有这个文件它会真的去启动服务并报错，dpkg 随之以
 * **code 2** 中断，并把 dpkg 留在 half-configured 状态。
 *
 * 真机实锤（2026-11-28 / Android 10 / KOZ-AL00，第 1/4 批
 * ca-certificates curl unzip xvfb xauth fonts-noto-cjk）：
 *   debconf: delaying package configuration, since apt-utils is not installed
 *   E: Sub-process /usr/bin/dpkg returned an error code (2)
 *   E: dpkg was interrupted, you must manually run 'dpkg --configure -a'
 * 之后 b() 三次重试全是「dpkg was interrupted」，真正的首错被尾部截断吃掉。
 */
const POLICY_RCD =
  'printf "#!/bin/sh\\nexit 101\\n" > /usr/sbin/policy-rc.d 2>/dev/null; ' +
  'chmod +x /usr/sbin/policy-rc.d 2>/dev/null || true';

/**
 * apt/dpkg 操作前的通用修复前缀（2026-11-28 真机实锤）。
 * rootfs 是持久化的：上次部署若被中断（进程被系统回收 / App 被杀 / 超时 killTree），
 * dpkg 会残留半配置状态，此后任何 apt-get install 都直接报
 *   "dpkg was interrupted, you must manually run 'dpkg --configure -a'"
 * 且 b() 重试 3 次全是同一个错误——不先修复，重装的机器永远卡在这一步。
 * DEBIAN_FRONTEND=noninteractive 避免 debconf 在无人值守容器里卡住/报错。
 */
/**
 * dpkg 数据库自检 + 修复结果回传。
 *
 * 失败分支里带一组权限探针：真机 2026-11-28 出现过
 *   dpkg: error: error creating new backup file '/var/lib/dpkg/status-old':
 *   Permission denied
 * 而 `ls -ld` 显示目录是 0733（属主 rwx，写权限齐全），说明不是普通模式位
 * 问题。探针直接测「建文件 / 复制文件」两个动作，把到底哪一步失败、
 * 目录里有没有异常条目一次性打出来，避免再来一轮盲猜。
 */
const DPKG_PREPARE = [
  'export DEBIAN_FRONTEND=noninteractive',
  POLICY_RCD,
  // 上次被 kill 留下的锁文件会让 dpkg 误以为还有进程在跑
  'rm -f /var/lib/dpkg/lock /var/lib/dpkg/lock-frontend /var/cache/apt/archives/lock',
  // 真机 2026-11-28 实测组合拳（每一项都有现场数据支撑）：
  //  · 清 /var/lib/dpkg/updates/*：dpkg 判断「上次被中断」就是看这个目录非空，
  //    不清掉它，任何操作都会先撞 "dpkg was interrupted" 而拒绝干活。
  //  · 预建 status-old：dpkg 自己 open(O_CREAT) 这个文件会拿到 EACCES，
  //    但同一个目录里 shell 建文件/复制文件都成功（PROBE_CREATE_OK/COPY_OK），
  //    说明不是目录权限问题。先由 shell 建好，dpkg 后续只是 O_TRUNC 写它。
  'rm -rf /var/lib/dpkg/updates/* 2>/dev/null || true',
  'cp -f /var/lib/dpkg/status /var/lib/dpkg/status-old 2>/dev/null || true',
  'chmod 0644 /var/lib/dpkg/status-old 2>/dev/null || true',
  'rm -f /var/lib/dpkg/status-new',
  'rm -rf /var/lib/dpkg/tmp.ci',
  // dpkg 数据库可写性兜底（2026-11-28 真机实锤）：用 a+rwX 而不是 u+rwX，
  // 万一进程在容器里的真实身份不是属主，只有 a 位能真正放开写权限。
  'mkdir -p /var/lib/dpkg/info /var/lib/dpkg/updates /var/lib/apt/lists/partial /var/cache/apt/archives/partial',
  // /tmp 必须是可写目录：xvfb-run 用 mktemp 建临时目录，缺了它整个启动链断掉。
  'mkdir -p /tmp && chmod 1777 /tmp',
  // /dev/shm 是 App 私有目录 bind 进来的，默认 700；Qt 的 POSIX shm 需要
  // 所有用户可读写（容器内进程身份未必是属主），按标准设成 1777。
  'chmod 1777 /dev/shm 2>/dev/null || true',
  'chmod -R a+rwX /var/lib/dpkg /var/lib/apt /var/cache/apt /etc/apt 2>/dev/null || true',
  'if dpkg --configure -a >/tmp/dpkgfix.log 2>&1; then echo "DPKG_OK=1"; else',
  '  echo "DPKG_OK=0"',
  '  id 2>&1',
  '  stat -c "%a %u %g %n" /var /var/lib /var/lib/dpkg /var/lib/dpkg/status 2>&1',
  '  ls -la /var/lib/dpkg 2>&1 | head -n 20',
  '  ( : > /var/lib/dpkg/_probe ) 2>/dev/null && echo "PROBE_CREATE_OK" || echo "PROBE_CREATE_FAIL"',
  '  ( cp /var/lib/dpkg/status /var/lib/dpkg/_probe2 ) 2>/dev/null && echo "PROBE_COPY_OK" || echo "PROBE_COPY_FAIL"',
  '  rm -f /var/lib/dpkg/_probe /var/lib/dpkg/_probe2',
  '  tail -n 20 /tmp/dpkgfix.log',
  // 备选方案可行性探测：apt 只下载 + dpkg -x 只解包，完全不碰 dpkg 数据库。
  // QQ 需要的只是动态库文件，不走 configure 也够用。
  '  cd /tmp && rm -rf /tmp/xtest && mkdir -p /tmp/xtest && cd /tmp/xtest',
  '  if apt-get download curl >/tmp/dl.log 2>&1 && ls *.deb >/dev/null 2>&1 && dpkg -x *.deb /tmp/xtest/extracted >/dev/null 2>&1; then echo "EXTRACT_TEST_OK"; else echo "EXTRACT_TEST_FAIL"; tail -n 10 /tmp/dl.log; fi',
  // 重建兜底：解压出来的 inode 可能带异常属性（模式位看着正常，内核仍拒绝
  // 写入）。cp -a 复制成全新 inode 通常能绕过；失败时把原目录换回来。
  '  rm -rf /var/lib/dpkg.rebuild',
  '  if cp -a /var/lib/dpkg /var/lib/dpkg.rebuild 2>/tmp/rebuild.log; then',
  '    if mv /var/lib/dpkg /var/lib/dpkg.broken 2>/dev/null && mv /var/lib/dpkg.rebuild /var/lib/dpkg 2>/dev/null; then',
  '      echo "DPKG_REBUILD_OK"',
  '      if dpkg --configure -a >/tmp/dpkgfix2.log 2>&1; then echo "DPKG_OK=1"; else echo "DPKG_OK=0"; tail -n 20 /tmp/dpkgfix2.log; fi',
  '    else',
  '      echo "DPKG_REBUILD_SWAP_FAIL"',
  '      rm -rf /var/lib/dpkg; mv /var/lib/dpkg.broken /var/lib/dpkg 2>/dev/null',
  '    fi',
  '  else',
  '    echo "DPKG_REBUILD_CP_FAIL"; tail -n 10 /tmp/rebuild.log',
  '  fi',
  'fi',
].join('\n');

/** 从「准备 apt 源」的输出里读 dpkg 修复结果；没有标记时按正常处理。 */
export function parseDpkgFixResult(stdout: string): boolean {
  // 以**最后一次**标记为准：失败分支里先打 DPKG_OK=0，重建目录后可能再打
  // 一个 DPKG_OK=1，只看「出现过 0」会把已经修好的情况误判成坏。
  const all = String(stdout || '').match(/DPKG_OK=[01]/g);
  if (!all || all.length === 0) {
    return true;
  }
  return all[all.length - 1] === 'DPKG_OK=1';
}

/**
 * 单次重试之间的自愈：每批是独立 shell，第一批失败后 dpkg 已中断，
 * 若不在重试前修一次，第 2、3 次只会重复报 "dpkg was interrupted"，
 * 真正的失败原因（哪个包的 postinst 挂了）永远看不到。
 *
 * `-f install` 放在这里而不是准备阶段：此时镜像源已切好，不会拿默认源
 * 白等几十秒；而且它专治「包已解包但没配置完」的半成品状态。
 */
const DPKG_SELF_HEAL =
  'dpkg --configure -a >/dev/null 2>&1 || true; ' +
  `${APT} install -y -f >/dev/null 2>&1 || true`;

/**
 * apt 镜像候选（ubuntu-ports = arm64 源）。与 qqbot-termux/restore.sh 一致。
 * 注意：单个镜像在手机上可能抽风，必须逐个试并能拿到可用索引才算成功。
 */
export const APT_MIRRORS = [
  'http://mirrors.tuna.tsinghua.edu.cn/ubuntu-ports',
  'http://mirrors.aliyun.com/ubuntu-ports',
  'http://mirrors.ustc.edu.cn/ubuntu-ports',
  'http://ports.ubuntu.com/ubuntu-ports',
];

/**
 * apt 装依赖。两个来自真机排障的硬性要求（restore.sh 血泪经验，别简化）：
 *
 * 1. apt update 部分失败时**退出码仍是 0**，只看 $? 会把空容器当成成功，
 *    后面 dpkg / NapCat 全崩。必须真查 /var/lib/apt/lists/*_Packages*
 *    且 apt-cache policy xvfb 有候选版本。
 * 2. 重试循环若写成 `for ...; do apt && break; sleep 3; done`，三次全失败时
 *    循环退出码来自末尾 sleep = 0，部署会假成功。必须在全部失败后显式 return 1。
 *
 * 每批用 b() 装并在全失败时 return 1，各批之间用 && 串，任一批失败整条命令失败。
 */
/**
 * 镜像 fallback 必须是真正的 for 循环。曾经写成
 *   mirrors.map(url => `...; if ok; then UPDATE_OK=1; break; fi`).join('; ')
 * break 被摊平成裸语句，bash 报 "break: only meaningful in a for/while" 后
 * 继续执行每个镜像块，而每块开头都 `rm -rf /var/lib/apt/lists/*`，把前一块
 * 刚下好的索引删光。结果只剩最后一个镜像的索引；最后一个失败时 UPDATE_OK
 * 仍是 1（前面成功过），apt install 全部 Unable to locate package。
 * 现在用单一 for 循环体 + shell 变量 $MIRROR，成功即 break，索引保留。
 */
function depsPrepareLines(): string[] {
  return [
    DPKG_PREPARE,
    `UPDATE_OK=0; for MIRROR in ${APT_MIRRORS.join(' ')}; do`,
    `  mkdir -p /etc/apt/sources.list.d`,
    `  printf "Types: deb\\nURIs: $MIRROR\\nSuites: noble noble-updates noble-security\\nComponents: main restricted universe multiverse\\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\\n" > /etc/apt/sources.list.d/ubuntu.sources`,
    `  rm -f /etc/apt/sources.list`,
    `  rm -rf /var/lib/apt/lists/*`,
    `  ${APT} update >/dev/null 2>&1`,
    `  if ls /var/lib/apt/lists/*_Packages* >/dev/null 2>&1 && apt-cache policy xvfb 2>/dev/null | grep -q 'Candidate: [0-9]'; then UPDATE_OK=1; break; fi`,
    `done`,
    'test "$UPDATE_OK" = 1 || { echo "所有 apt 镜像都拿不到包索引"; exit 3; }',
  ];
}

function depsBatchFn(): string {
  // 每次重试前先自愈 dpkg（见 DPKG_SELF_HEAL 注释），否则第 2、3 次重试
  // 只会重复「dpkg was interrupted」，把真正的首错盖掉。
  return [
    'export DEBIAN_FRONTEND=noninteractive',
    // 单独重试某一批（没跑准备阶段）时，权限兜底也得在场
    'chmod -R a+rwX /var/lib/dpkg 2>/dev/null || true',
    `b() { for i in 1 2 3; do ${APT} install -y --no-install-recommends "$@" && return 0; ${DPKG_SELF_HEAL}; sleep 3; done; echo "依赖安装失败: $*"; return 1; }`,
  ].join('\n');
}

/** 准备 apt 源（修复 dpkg + 镜像 fallback + 真查索引）。分批部署的第一步。 */
export function buildDepsPrepareCommand(): string {
  return depsPrepareLines().join('\n');
}

/** 安装第 index 批依赖（自带重试函数，因为每次 execQq 是独立 shell）。 */
export function buildDepsBatchCommand(index: number): string {
  // POLICY_RCD 在准备阶段已写盘并持久化，这里再写一次只是兜底：
  // 用户直接重试某一批（跳过准备阶段）时也不会因为缺它而 postinst 失败。
  return [
    POLICY_RCD,
    depsBatchFn(),
    `b ${QQ_DEPENDENCIES[index].join(' ')}`,
  ].join('\n');
}

/** 整条形式（保留给测试与外部调用；端到端部署走分批版本以显示进度）。 */
export function buildDepsCommand(): string {
  return [
    ...depsPrepareLines(),
    depsBatchFn(),
    ...QQ_DEPENDENCIES.map(pkgs => `b ${pkgs.join(' ')}`),
  ].join('\n');
}

/** 安装 QQ：dpkg 装依赖由 apt -f 兜底。 */
export function buildQqInstallCommand(): string {
  const deb = containerResourcePath('qqDeb');
  // dpkg -i 后必须真验包状态：apt -f install 可能退出 0 但 QQ 仍未装上，
  // 后续 launcher 找不到 /usr/bin/qq 会以「部署成功但起不来」的形式失败。
  // POLICY_RCD：linuxqq 的 postinst 也会调 invoke-rc.d，没有它同样会 code 2。
  return (
    `${POLICY_RCD}; export DEBIAN_FRONTEND=noninteractive; ` +
    `chmod -R a+rwX /var/lib/dpkg 2>/dev/null || true; ` +
    `dpkg -i "${deb}" || ${APT} install -y -f; ` +
    `QQ_OK=0; for p in linuxqq qq; do ` +
    `dpkg-query -W -f='\${Status}' "$p" 2>/dev/null | grep -q '^install ok installed$' && QQ_OK=1 && break; done; ` +
    `test "$QQ_OK" = 1 || { echo "QQ 未成功安装"; exit 5; }`
  );
}

// ─────────────── 备选路径：只下载 + 只解包，完全不碰 dpkg 数据库 ───────────────

/**
 * 为什么需要这条备选路径（真机 2026-11-28 实锤）：
 *
 * 在 PRoot 里 dpkg 创建 `/var/lib/dpkg/status-old` 恒失败：
 *   dpkg: error: error creating new backup file '/var/lib/dpkg/status-old':
 *   Permission denied
 * 而同一次执行里 `ls` 显示 `/var/lib/dpkg` 是 **777**、shell 自己
 * `: > /var/lib/dpkg/_probe` 和 `cp status _probe2` 都成功（PROBE_CREATE_OK /
 * PROBE_COPY_OK），用 `cp -a` 把整个目录换成全新 inode 后依然同样报错。
 * 也就是说：权限位、inode、目录内容都不是原因，是 dpkg 这条调用路径在 PRoot
 * 下走不通。dpkg 因此永远停在 "was interrupted"，apt install 一步都推不动。
 *
 * 但 QQ 真正需要的只是**动态库文件本身**，不需要任何 postinst 去配置服务。
 * 所以退化成「apt 只下载 deb → dpkg -x 只解包 → ldconfig 刷新缓存」：
 * 全程不写 dpkg 数据库，天然绕开这个坑。
 */
export function buildDepsExtractCommand(): string {
  const pkgs = QQ_DEPENDENCIES.flat().join(' ');
  const qqDeb = containerResourcePath('qqDeb');
  return [
    'export DEBIAN_FRONTEND=noninteractive',
    // 清掉待处理事务标记，避免 apt 因为「上次被中断」直接拒绝下载
    'rm -rf /var/lib/dpkg/updates/* 2>/dev/null || true',
    'mkdir -p /var/cache/apt/archives/partial',
    // --download-only 只把 deb 拉到缓存，不调用 dpkg；依赖集合由 apt 自己算。
    `if ! ${APT} install --download-only -y --no-install-recommends ${pkgs} >/tmp/dl.log 2>&1; then`,
    '  echo "apt 下载依赖集合失败，改为逐个下载（可能缺少量间接依赖）"',
    '  cd /var/cache/apt/archives',
    `  for p in ${pkgs}; do ${APT} download "$p" >>/tmp/dl.log 2>&1 || echo "跳过 $p"; done`,
    'fi',
    // ⚠️ QQ 本体走 dpkg -x 解包，apt **不知道**它需要哪些库：
    // 上面下载的只是我们自己列的清单，官方 deb 的 Depends 里还可能有
    // Qt xcb 插件依赖（libxcb-icccm4 / libxcb-image0 / libxkbcommon-x11-0 等）。
    // 缺了它们 Qt 平台插件加载失败，QQ 启动即崩、launcher.sh 直接 exit 1。
    // 所以把 deb 的 Depends 读出来再下一遍——这是权威清单，不是猜测。
    `QQDEPS=$(dpkg-deb -f "${qqDeb}" Depends 2>/dev/null | tr ',' '\\n' | sed 's/([^)]*)//g' | sed 's/|.*//' | tr -d ' ' | grep -v '^$')`,
    'echo "QQ deb 声明的依赖: $(echo $QQDEPS | tr \'\\n\' \' \')"',
    // 逐个下载：Ubuntu 24.04 有 t64 改名（libgtk-3-0 → libgtk-3-0t64），
    // deb 里写的老名字会查不到，跳过即可，不要因此整体失败。
    'for p in $QQDEPS; do',
    `  ${APT} install --download-only -y --no-install-recommends "$p" >>/tmp/dl.log 2>&1 || echo "跳过 $p";`,
    'done',
    // 只解包：dpkg -x 不读也不写 dpkg 数据库。
    // ⚠️ 必须先解到临时目录，再「只补缺失文件」地铺到 /：
    // 真机 2026-11-28 直接 `dpkg -x "$d" /` 把 /usr/bin/bash 覆盖掉，
    // 之后整个容器都 proot execve 失败、彻底起不来。只补缺失文件就绝不会
    // 破坏 base 系统里已有的东西，最坏情况也只是某些库没装上。
    'rm -rf /tmp/qqnew && mkdir -p /tmp/qqnew',
    'X=0; FAIL=""; for d in /var/cache/apt/archives/*.deb; do [ -f "$d" ] || continue; if dpkg -x "$d" /tmp/qqnew 2>/dev/null; then X=$((X+1)); else FAIL="$FAIL $(basename "$d")"; fi; done',
    'echo "已解包 $X 个 deb"',
    'test -z "$FAIL" || echo "解包失败:$FAIL"',
    'cp -an /tmp/qqnew/. / 2>/dev/null || true',
    'rm -rf /tmp/qqnew',
    'ldconfig 2>/dev/null || true',
    // mawk 包的 /usr/bin/awk 是指向 /etc/alternatives/awk 的软链，而那个
    // alternatives 链接是 **postinst** 注册的——解包模式不跑 postinst，
    // 于是 /usr/bin/awk 成了坏链，xvfb-run 仍然 "awk: not found"。
    // 直接把它指到 mawk 本体，绕开 alternatives。
    'if [ -x /usr/bin/mawk ]; then ln -sf /usr/bin/mawk /usr/bin/awk; fi',
    'command -v awk >/dev/null 2>&1 && echo "awk 就绪: $(command -v awk)" || echo "awk 仍缺失"',
    'test "$X" -ge 8 || { echo "解包数量不足（$X），依赖不完整"; tail -n 15 /tmp/dl.log; exit 10; }',
    // 抽查关键库。multiarch 目录名按实际探测取，不写死 aarch64-linux-gnu，
    // 否则镜像里若用别的 triplet，这里会误报「全部缺失」。
    'LIBDIR=$(ls -d /usr/lib/*-linux-gnu 2>/dev/null | head -n 1); test -n "$LIBDIR" || LIBDIR=/usr/lib',
    'echo "库目录: $LIBDIR"',
    'MISS=""; for f in libgtk-3.so.0 libnss3.so libasound.so.2 libgbm.so.1 libxkbcommon.so.0 libxcb-cursor.so.0; do ls "$LIBDIR/$f" >/dev/null 2>&1 || MISS="$MISS $f"; done',
    'test -z "$MISS" || {',
    '  echo "缺少关键库:$MISS"',
    '  echo "--- 诊断：库目录内容（前 15 项） ---"; ls "$LIBDIR" 2>/dev/null | head -n 15',
    '  echo "--- 诊断：gtk 实际落点 ---"; find / -maxdepth 6 -name "libgtk-3.so*" 2>/dev/null | head -n 5',
    '  echo "--- 诊断：已下载的 deb（前 8 个） ---"; ls -1 /var/cache/apt/archives/*.deb 2>/dev/null | head -n 8',
    '  exit 11',
    '}',
  ].join('\n');
}

/**
 * 备选路径下的 QQ 安装：dpkg -x 解包 + 手工补 /usr/bin/qq 软链。
 *
 * 官方 deb 的 postinst 只做「建软链 / 注册桌面项」这类事，解包后自己补上
 * 软链就够了；launcher.sh 里 `qq` 靠 PATH 找到 /usr/bin/qq。
 */
export function buildQqInstallExtractCommand(): string {
  const deb = containerResourcePath('qqDeb');
  return [
    'export DEBIAN_FRONTEND=noninteractive',
    `dpkg -x "${deb}" / || { echo "QQ deb 解包失败"; exit 5; }`,
    'QQBIN=$(ls /opt/QQ/qq /opt/QQ/bin/qq 2>/dev/null | head -n 1)',
    'test -n "$QQBIN" || QQBIN=$(find /opt -maxdepth 3 -name qq -type f 2>/dev/null | head -n 1)',
    'test -n "$QQBIN" || { echo "QQ 解包后找不到可执行文件"; exit 5; }',
    'chmod +x "$QQBIN" 2>/dev/null || true',
    'ln -sf "$QQBIN" /usr/bin/qq',
    'test -e /usr/bin/qq || { echo "创建 /usr/bin/qq 软链失败"; exit 5; }',
    'echo "QQ 已解包到 $QQBIN"',
  ].join('\n');
}

/**
 * 生成 NapCat 静态注入三件套（幂等，可随时重写）：
 *   /opt/QQ/resources/app/loadNapCat.js  —— 入口脚本
 *   /opt/QQ/resources/app/package.json   —— main 指向 loadNapCat.js
 *
 * 为什么单独抽出来：`buildEnvInstalledCommand` 只看文件在不在，
 * 已部署环境不会重跑 buildNapcatInstallCommand，后加的改动（比如这里的
 * try/catch）永远进不去老环境。启动前刷一次就补上了。
 *
 * ⚠️ import 必须包 try/catch。QQ 主进程是 Electron，main 入口里抛出的
 * uncaught exception 会直接结束整个进程——真机 2026-11-29 的表现就是
 * 「启动约 15 秒后静默退出、stdout 一个字都没有」，因为错误栈也随进程消失。
 * 现在失败只记日志，QQ 照常起来（没有 NapCat，但至少能看见、能继续排查）。
 */
export function buildLoadNapcatCommand(): string {
  return [
    // 用 printf 逐行写（不用 heredoc，heredoc 结束符不能和后面的 && 同处一行）。
    `printf '%s\\n' 'const path = require("path");' 'const fs = require("fs");' 'const { pathToFileURL } = require("url");' 'const CurrentPath = process.env.NAPCAT_BOOTMAIN || "/opt/napcat-install";' 'const LOG = "/tmp/napcat-load.log";' 'function log(s) {' '  try { fs.appendFileSync(LOG, String(s) + "\\n"); } catch (e) {}' '  try { console.error("[loadNapCat] " + s); } catch (e) {}' '}' 'log("start, CurrentPath=" + CurrentPath);' '(async () => {' '  try {' '    const target = path.join(CurrentPath, "./napcat/napcat.mjs");' '    log("import " + target + ", exists=" + fs.existsSync(target));' '    await import(pathToFileURL(target).href);' '    log("import ok");' '  } catch (e) {' '    log("import FAILED: " + (e && e.stack ? e.stack : String(e)));' '  }' '})();' > /opt/QQ/resources/app/loadNapCat.js`,
    // 备份原始 package.json，便于回滚
    'test -f /opt/QQ/resources/app/package.json.bak || cp /opt/QQ/resources/app/package.json /opt/QQ/resources/app/package.json.bak',
    'sed -i \'s#"main"[[:space:]]*:[[:space:]]*"[^"]*"#"main": "./loadNapCat.js"#\' /opt/QQ/resources/app/package.json',
    'grep -q \'"main": "./loadNapCat.js"\' /opt/QQ/resources/app/package.json || { echo "改写 package.json main 失败"; exit 6; }',
  ].join(' && ');
}

/**
 * 生成 launcher.sh（幂等，可随时重写）。
 *
 * 单独抽出来是因为它需要「老环境也能升级」：`buildEnvInstalledCommand` 只看
 * 文件在不在，已部署好的环境不会重跑 buildNapcatInstallCommand，
 * 于是 launcher.sh 里后加的东西永远进不去。启动前刷一次就补上了。
 *
 * 为什么不再用 xvfb-run（真机 2026-11-29 实测 `xvfb-run -a true` → rc=1 且零输出）：
 * 它是个 shell 脚本，依赖 awk / xauth / mktemp / 临时 Xauthority 文件，
 * 解包安装（postinst 没跑）时任何一环坏了都会静默失败。
 * 而它失败后 QQ 根本没被执行，日志却只有「退出 code 1、零输出」，
 * 极难定位。这里直接起 Xvfb 二进制，只依赖 Xvfb 本身。
 */
export function buildLauncherScriptCommand(): string {
  const lines = [
    '#!/bin/bash',
    'cd -- "$(dirname -- "${BASH_SOURCE[0]}")" || exit 1',
    'trap "" SIGPIPE',
    // QQ 被 kill -9 后不会自己清理单实例锁与 QSharedMemory 段，
    // 下一轮启动会「看到已有实例」而静默退出。
    'pkill -x qq 2>/dev/null || true',
    'sleep 1',
    'rm -f /root/.config/QQ/SingletonLock /root/.config/QQ/SingletonSocket /root/.config/QQ/SingletonCookie 2>/dev/null || true',
    'rm -f /dev/shm/qipc_* /dev/shm/QQ* 2>/dev/null || true',
    // Xvfb 需要 /tmp/.X11-unix 这个 1777 目录，解包安装时不会自动建。
    'mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix 2>/dev/null || true',
    'pkill -x Xvfb 2>/dev/null || true',
    'sleep 1',
    // -nolock 是必须的：Xvfb 默认用 link() 把 /tmp/.X99-lock 原子落到位，
    // 而 PRoot 下这个 link() 返回 EACCES（真机 2026-11-29 实测：
    // "(EE) Linking lock file (/tmp/.X99-lock) in place failed: Permission denied"），
    // Xvfb 直接 Fatal error 退出 → DISPLAY 无效 → QQ 一次都没真正跑起来，
    // 表现却只是「启动约 20 秒后静默退出、零输出」。
    'Xvfb :99 -screen 0 720x1600x24 -nolisten tcp -nolock >/tmp/xvfb.log 2>&1 &',
    'XVFB_PID=$!',
    'sleep 3',
    'if ! kill -0 $XVFB_PID 2>/dev/null; then',
    '  echo "[launcher] Xvfb 起不来，日志："',
    '  cat /tmp/xvfb.log 2>&1 | head -n 20',
    '  exit 90',
    'fi',
    'export DISPLAY=:99',
    'if command -v stdbuf >/dev/null 2>&1; then STD="stdbuf -oL -eL"; else STD=""; fi',
    // --disable-gpu：Android PRoot 里没有 GPU，Electron 会卡在 GL 初始化。
    // --enable-logging=stderr + ELECTRON_ENABLE_LOGGING：默认 QQ 一个字都不写
    // stderr，出问题时只能看到「静默退出」，这两项是唯一能看到 Chromium 报错的口子。
    'ELECTRON_ENABLE_LOGGING=1 env NAPCAT_BOOTMAIN=/opt/napcat-install /usr/bin/qq --no-sandbox --disable-dev-shm-usage --disable-gpu --enable-logging=stderr "$@" 2>&1 | $STD tee -a /tmp/napcat-run.log',
    'RC=${PIPESTATUS[0]}',
    'kill $XVFB_PID 2>/dev/null || true',
    'exit $RC',
  ];
  // printf '%s\n' 逐行写：单引号里不能再有单引号，所以统一用双引号包内容。
  const args = lines.map(l => `'${l}'`).join(' ');
  return (
    `printf '%s\\n' ${args} > /opt/napcat-install/launcher.sh` +
    ' && chmod +x /opt/napcat-install/launcher.sh'
  );
}

/**
 * 部署 NapCat：从离线包里只取 payload/napcat-install，不碰麦麦和包内 rootfs。
 * --strip-components=2 把 qqbot-termux/payload/napcat-install 落成 /opt/napcat-install。
 */
export function buildNapcatInstallCommand(): string {
  const pack = containerResourcePath('napcatPack');
  return [
    'rm -rf /opt/napcat-install',
    'mkdir -p /opt',
    `tar xzf "${pack}" -C /opt --strip-components=2 qqbot-termux/payload/napcat-install`,
    'chmod +x /opt/napcat-install/launcher.sh',
    'mkdir -p /opt/napcat-install/napcat/config',
    // ⚠️ 注入方式改为「静态改 package.json」（NapCat 官方 Linux 装法），
    // 不再用包里的 libnapcat_launcher.so + LD_PRELOAD。
    //
    // 原因（真机 2026-11-29 实测）：
    //   QQ 3.2.34 的 /opt/QQ/resources/app/package.json 里 main 是
    //   "./application.asar/app_launcher/index.js"，
    //   而 so 的注入依赖 hook 打开 "/opt/QQ/resources/app/loadNapCat.js" 这个文件——
    //   3.2.34 里**根本没有这个文件**（ls 报 No such file），QQ 也不会去读它，
    //   于是 so 的替换逻辑一次都没触发，NapCat 永远不会被加载。
    //   带注入跑 QQ 时表现就是 rc=1 且零输出（so 加载后 hook 干扰了启动）。
    //
    // 静态注入不依赖任何 hook：写好 loadNapCat.js，把 main 指过去即可。
    // 具体内容见 buildLoadNapcatCommand——那边单独导出，启动前也会刷一次，
    // 保证老环境不重装也能拿到带 try/catch 的最新版本。
    buildLoadNapcatCommand(),
    // 重写 launcher.sh（去掉 LD_PRELOAD，加单实例残留清理）。
    // 具体内容见 buildLauncherScriptCommand——那边单独导出，启动前也会刷一次，
    // 保证老环境不重装也能拿到最新的 launcher。
    buildLauncherScriptCommand(),
  ].join(' && ');
}

/** onebot11.json 配置：正向 WS 127.0.0.1:3001，array 格式，无 token。 */
export const ONEBOT_CONFIG = {
  network: {
    httpServers: [],
    httpSseServers: [],
    httpClients: [],
    websocketServers: [
      {
        name: 'ws-local',
        enable: true,
        host: '127.0.0.1',
        port: 3001,
        messagePostFormat: 'array',
        reportSelfMessage: false,
        token: '',
        enableForcePushEvent: true,
        debug: false,
        heartInterval: 30000,
      },
    ],
    websocketClients: [],
  },
  musicSignUrl: '',
  enableLocalFile2Url: false,
  parseMultMsg: false,
} as const;

/** 用 heredoc 写配置，避免引号转义问题。 */
export function buildWriteConfigCommand(
  json: string = JSON.stringify(ONEBOT_CONFIG),
): string {
  return `cat > /opt/napcat-install/napcat/config/onebot11.json <<'QQBOT_EOF'\n${json}\nQQBOT_EOF`;
}

/**
 * 启动 NapCat 长驻会话（launcher.sh 里是 xvfb-run + LD_PRELOAD + qq）。
 *
 * 输出用 tee 同时进会话流（UI 日志）和文件（/tmp/napcat-run.log）：
 * 会话流会被采样过滤，且进程异常退出时末尾几行可能来不及 emit，
 * 文件是排查时唯一完整的一份。
 */
export const NAPCAT_SESSION_ID = 'napcat-qq';
export const NAPCAT_START_CMD =
  'cd /opt/napcat-install && set -o pipefail; bash launcher.sh 2>&1 | tee -a /tmp/napcat-run.log';

/** NapCat 生成的二维码 PNG 在容器内的位置。 */
export const QRCODE_SRC = '/opt/napcat-install/napcat/cache/qrcode.png';
/** 容器内目标路径：/root/home 已 bind 到 App 私有 qqbot/home。 */
export const QRCODE_CONTAINER_PATH = '/root/home/qqbot-qr.png';
export function qrcodePath(): string {
  return `${QQBOT_HOME_DIR}/qqbot-qr.png`;
}
/** 兼容旧调用名；语义已改为 App 私有路径，不再是公共 Download。 */
export const qrcodePublicPath = qrcodePath;

/**
 * 把容器内的二维码拷到 App 私有 home，供 RNFS 直接读出来显示。
 *
 * 两个必须做的保护（真机 2026-11-29 踩过：界面显示空白二维码框）：
 *   1. `-s` 非空校验。NapCat 每 30 秒左右刷新一次二维码，刷新瞬间文件可能
 *      是 0 字节；直接 cp 会把这个空文件覆盖到目标上，RN 加载出来就是白框。
 *   2. 先 cp 到 .tmp 再 mv。mv 在同一文件系统内是原子的，RN 永远不会读到
 *      「复制到一半」的 PNG。
 * 最后 echo 出实际字节数，日志里能直接看出是「没生成」还是「生成但为空」。
 */
export function buildCopyQrcodeCommand(): string {
  const tmp = `${QRCODE_CONTAINER_PATH}.tmp`;
  return (
    `if [ -s "${QRCODE_SRC}" ]; then ` +
    `cp -f "${QRCODE_SRC}" "${tmp}" 2>/dev/null && ` +
    `mv -f "${tmp}" "${QRCODE_CONTAINER_PATH}" 2>/dev/null && ` +
    `echo "yes $(wc -c < "${QRCODE_CONTAINER_PATH}" 2>/dev/null)"; ` +
    `else echo no; fi`
  );
}

/**
 * 纯函数：判断 execQq 输出是否表示二维码已就绪。
 *
 * 除了 yes，还要看字节数：正常二维码 PNG 是几 KB，如果只有几十字节
 * 说明是空图/半截图，显示出来就是白框，宁可继续等下一轮刷新。
 */
export function qrcodeCopied(result: QqExecResult): boolean {
  if (result.code !== 0) {
    return false;
  }
  const m = /(?:^|\s)yes(?:\s+(\d+))?(?:\s|$)/.exec(result.stdout);
  if (!m) {
    return false;
  }
  // 没有字节数（老格式）时按通过处理
  if (!m[1]) {
    return true;
  }
  return parseInt(m[1], 10) > 500;
}

/**
 * 登录态是否建立：用 OneBot 端口 3001 是否在监听判定，而不是看 QQ 配置目录。
 *
 * 真机坑：/root/.config/QQ 在 QQ 进程**一启动**就创建，此时还没扫码登录。
 * 用它判定会把首次登录误判成「已登录」，跳过二维码、后面永远连不上 WS。
 * qqbot-termux 的 start-bot.sh 也是用 (exec 3<>/dev/tcp/127.0.0.1/3001) 探端口，
 * NapCat 只有 QQ 真正登录后才会监听这个端口——这才是可靠信号。
 */
export function buildLoginCheckCommand(): string {
  return '(exec 3<>/dev/tcp/127.0.0.1/3001) 2>/dev/null && echo yes || echo no';
}

/**
 * 启动 NapCat 前的自检：把「QQ 能不能跑」这件事的硬证据摆到运行日志里。
 *
 * 为什么需要它：真机 2026-11-28 出现 launcher.sh 启动 1 秒后 exit 1，
 * 而会话输出被采样过滤掉，日志里只剩「NapCat 退出（code 1）」，完全无法定位。
 *
 * 2026-11-29 又遇到「起来约 15 秒后静默退出，/tmp/napcat-run.log 0 行」：
 * Linux QQ 是 Qt 应用，stdout 几乎不输出任何东西，光看会话流永远是空的。
 * 所以这里按「能不能跑」的四层假设逐层验证，每层都给可判读的结论：
 *   1. xvfb-run 自身能不能起来（缺 awk/mktemp 时它直接死，且不关 QQ 的事）
 *   2. 裸跑 QQ 能不能活满 12 秒（rc=124 = 活着；rc=1 = 本体起不来）
 *   3. 走 launcher.sh（含 NapCat 静态注入）能不能活满 12 秒
 *   4. 前两层都活着但端口没开时，用 QT_DEBUG_PLUGINS 逼 Qt 吐出平台插件加载过程
 * 另外把 QQ 自己的日志目录也抓出来——Qt 的 qDebug 落在这里，不在 stdout。
 */
export function buildStartDiagnoseCommand(): string {
  return [
    'echo "== 启动自检 =="',
    // /dev/shm 是 Qt QSharedMemory 的硬依赖。只 chmod 不够——它可能是
    // 普通目录而非 tmpfs，甚至根本不存在（宿主 Android 没有 /dev/shm，
    // 而 `-b /dev` 会把宿主的 /dev 整个盖进来）。所以这里实测能不能写。
    'echo "--- /dev/shm 实测 ---"',
    'ls -ld /dev/shm 2>&1',
    'if [ -d /dev/shm ]; then touch /dev/shm/.qqprobe 2>&1 && echo "写OK" && rm -f /dev/shm/.qqprobe || echo "写失败"; else echo "不存在"; fi',
    'grep -E " /dev/shm " /proc/mounts 2>&1 || echo "(非独立挂载点)"',
    'echo "--- 关键文件 ---"',
    'ls -l /usr/bin/qq /opt/napcat-install/launcher.sh /opt/QQ/resources/app/loadNapCat.js 2>&1',
    'echo "--- package.json main ---"',
    'grep -E \'"main"\' /opt/QQ/resources/app/package.json 2>&1 | head -n 3',
    // NapCat 加载结果：loadNapCat.js 里的 try/catch 会写这个文件。
    // import 失败（node_modules 不全 / mjs 语法不兼容）是静默退出的头号嫌疑。
    'echo "--- NapCat 加载日志（/tmp/napcat-load.log） ---"',
    'if [ -f /tmp/napcat-load.log ]; then tail -n 30 /tmp/napcat-load.log; else echo "(无文件：loadNapCat.js 没被执行)"; fi',
    'echo "--- NapCat 包完整性 ---"',
    'ls /opt/napcat-install/napcat/ 2>&1 | head -n 20',
    'echo -n "node_modules 条目数: "; ls /opt/napcat-install/napcat/node_modules 2>/dev/null | wc -l',
    'echo "--- 会话输出（/tmp/napcat-run.log） ---"',
    'if [ -f /tmp/napcat-run.log ]; then wc -l /tmp/napcat-run.log; tail -n 40 /tmp/napcat-run.log; else echo "(无文件)"; fi',
    // 第 1 层：xvfb-run 到底能不能用。真机 2026-11-29 实测
    // `xvfb-run -a true` → rc=1 且**零输出**，说明它内部静默失败了。
    // 它依赖 awk / xauth / mktemp / 临时 Xauthority，解包安装（postinst 没跑）
    // 时任何一环坏了都会这样。sh -x 跟踪能直接指出死在第几行。
    'echo "--- xvfb-run 依赖 ---"',
    'ls -l /usr/bin/xvfb-run /usr/bin/Xvfb /usr/bin/awk /usr/bin/xauth 2>&1',
    'awk --version 2>&1 | head -n 1',
    'mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix 2>/dev/null || true',
    'ls -ld /tmp/.X11-unix 2>&1',
    'echo "--- xvfb-run 冒烟（sh -x 跟踪） ---"',
    'xvfb-run -a true 2>&1; echo "xvfb rc=$?"',
    'sh -x /usr/bin/xvfb-run -a true 2>&1 | tail -n 40',
    // 第 2 层：绕开 xvfb-run，直接起 Xvfb。launcher.sh 现在走的就是这条路。
    // 关键点：必须带 -nolock。Xvfb 默认用 link() 把 /tmp/.X99-lock 原子落位，
    // 而 PRoot 下 link() 返回 EACCES（"Linking lock file in place failed:
    // Permission denied"），Xvfb 直接 Fatal error 退出 → DISPLAY 无效 →
    // QQ 一次都没真正跑起来，表现却只是「静默退出、零输出」。
    'echo "--- link() 在 PRoot 下的行为 ---"',
    'rm -f /tmp/.lnk_a /tmp/.lnk_b; touch /tmp/.lnk_a 2>&1 && ln /tmp/.lnk_a /tmp/.lnk_b 2>&1 && echo "link OK" && rm -f /tmp/.lnk_a /tmp/.lnk_b || echo "link 失败"',
    'echo "--- 直接起 Xvfb（-nolock） ---"',
    'pkill -x Xvfb 2>/dev/null || true',
    'rm -f /tmp/.X99-lock 2>/dev/null || true',
    'sleep 1',
    'Xvfb :99 -screen 0 720x1600x24 -nolisten tcp -nolock >/tmp/xvfb.log 2>&1 & echo "xvfbpid=$!"',
    'sleep 3',
    'ls -l /tmp/.X11-unix 2>&1',
    'cat /tmp/xvfb.log 2>&1 | head -n 20',
    'ps -A -o pid,args 2>/dev/null | grep "[X]vfb" || echo "(Xvfb 没起来)"',
    'echo "--- 裸跑 QQ（DISPLAY=:99，40 秒） ---"',
    'ELECTRON_ENABLE_LOGGING=1 timeout 40 env DISPLAY=:99 /usr/bin/qq --no-sandbox --disable-dev-shm-usage --disable-gpu --enable-logging=stderr >/tmp/raw.log 2>&1; echo "raw rc=$?"',
    'wc -l /tmp/raw.log 2>/dev/null; tail -n 40 /tmp/raw.log 2>/dev/null',
    'pkill -x qq 2>/dev/null || true',
    'sleep 1',
    // 第 3 层：走 launcher.sh（= 手动 Xvfb + 静态注入 NapCat），和正式启动同一条路径。
    'echo "--- 走 launcher.sh 40 秒 ---"',
    'cd /opt/napcat-install && timeout 40 bash launcher.sh >/tmp/lch.log 2>&1; echo "launcher rc=$?"',
    'wc -l /tmp/lch.log 2>/dev/null; tail -n 40 /tmp/lch.log 2>/dev/null',
    'echo "--- NapCat 加载日志（跑完再看一次） ---"',
    'if [ -f /tmp/napcat-load.log ]; then tail -n 30 /tmp/napcat-load.log; else echo "(仍然无文件)"; fi',
    'pkill -x qq 2>/dev/null || true',
    'pkill -x Xvfb 2>/dev/null || true',
    'sleep 1',
    // 运行环境体检：解包模式最容易缺动态库，QQ 加载到一半发现缺库就 exit 1。
    // 容器里没有 file 命令，用 head 看 ELF magic 代替。
    'echo "--- QQ 二进制与缺失库 ---"',
    'ls -l /opt/QQ/qq 2>&1; head -c 4 /opt/QQ/qq 2>/dev/null | od -c | head -n 1',
    'ldd /opt/QQ/qq 2>&1 | grep -i "not found" | head -n 20; echo "(以上为缺失库，空=齐全)"',
    'echo "--- /root 与 /tmp ---"',
    'ls -ld /root /root/.config /tmp 2>&1',
    'touch /root/.qqprobe 2>&1 && echo "/root 可写" && rm -f /root/.qqprobe || echo "/root 不可写"',
    'df -h /tmp /root 2>&1 | tail -n 3',
    // Chromium 会尝试连 session bus，容器里通常没有；缺它一般只警告不致命，
    // 但配合别的错误就成了压死骆驼的最后一根稻草，记一笔便于对照。
    'echo "--- dbus / 显示环境 ---"',
    'ls -ld /run/dbus /run/user/0 2>&1',
    'command -v dbus-daemon Xvfb 2>&1 || echo "(部分缺失)"',
    // QQ 自己的日志：Qt 的 qDebug 落在这里，stdout 永远是空的。
    'echo "--- QQ 日志目录 ---"',
    'ls -lt /root/.config/QQ 2>&1 | head -n 12',
    'for f in $(find /root/.config/QQ -maxdepth 3 -name "*.log" -type f 2>/dev/null | head -n 3); do echo "### $f"; tail -n 20 "$f" 2>&1; done',
    'echo "--- NapCat 日志 ---"',
    'ls -lt /opt/napcat-install/napcat/logs 2>&1 | head -n 8',
    'NCLOG=$(ls -t /opt/napcat-install/napcat/logs/* 2>/dev/null | head -n 1)',
    'if [ -n "$NCLOG" ]; then echo "日志: $NCLOG"; tail -n 40 "$NCLOG" 2>&1; else echo "(无)"; fi',
    'echo "== 自检结束 =="',
  ].join('\n');
}

/**
 * 环境是否**完整**可用（不只是 rootfs）：QQ 已装 + NapCat 已部署 + OneBot 配置在。
 *
 * 为什么需要它：`qqRuntimeInfo().ready` 只反映 rootfs（proot + bash + meta）。
 * 上次部署若在「装依赖 / 装 QQ / 部署 NapCat」中途失败（真机 2026-11-28 的
 * dpkg interrupted 就是这种情况），rootfs 是好的但 QQ 没装上。若启动时只看
 * rootfs.ready 就跳过部署，直接起 launcher.sh 必然「找不到 QQ」秒退。
 * 用一条命令判定，完整才跳过部署，避免每次启动重跑十几分钟 apt。
 */
export function buildEnvInstalledCommand(): string {
  // 包名兜底：官方 deb 是 linuxqq，个别旧版/改包是 qq。
  // 只认一个名字的话，装的是另一种名字时这条永远回 no，
  // 每次点启动都会白跑一遍十几分钟的部署。
  // 最后两个分支覆盖「只解包安装」：dpkg -x 不写数据库，dpkg-query 永远查不到，
  // 只能靠 /usr/bin/qq（我们补的软链）或 /opt/QQ/qq 存在来判定。
  return (
    `( dpkg-query -W -f='\${Status}' linuxqq 2>/dev/null | grep -q '^install ok installed$'` +
    ` || dpkg-query -W -f='\${Status}' qq 2>/dev/null | grep -q '^install ok installed$'` +
    ` || test -x /usr/bin/qq || test -x /opt/QQ/qq )` +
    // awk 是 xvfb-run 的硬依赖：缺了 xvfb 起不来、QQ 没有虚拟显示、
    // launcher.sh 直接 exit 1。老环境（解包模式第一版）可能没有，
    // 这里判为「未就绪」以触发一次自愈部署，而不是让用户对着秒退的日志猜。
    ` && command -v awk >/dev/null 2>&1` +
    // Qt GUI 运行时：libGL 是 dlopen 加载的，ldd 查不出来，只能显式探。
    // 缺了它 QQ 在初始化 GUI 阶段静默退出，日志里什么都没有。
    ` && ls /usr/lib/*/libGL.so.1 >/dev/null 2>&1` +
    ` && test -f /opt/napcat-install/launcher.sh` +
    // 静态注入的两个必要条件：loadNapCat.js 在、package.json 的 main 指向它。
    // 老环境（LD_PRELOAD 方案）这两条都不满足，判为未就绪触发一次自愈部署。
    ` && test -f /opt/QQ/resources/app/loadNapCat.js` +
    ` && grep -q '"main": "./loadNapCat.js"' /opt/QQ/resources/app/package.json` +
    ` && test -f /opt/napcat-install/napcat/config/onebot11.json` +
    ` && echo yes || echo no`
  );
}
export function isLoggedIn(result: QqExecResult): boolean {
  return result.code === 0 && /(^|\s)yes(\s|$)/.test(result.stdout);
}

// ───────────────────────────── 部署阶段编排 ─────────────────────────────

export type DeployPhase =
  | 'idle'
  | 'check'
  | 'download-rootfs'
  | 'download-qq'
  | 'install-rootfs'
  | 'install-deps'
  | 'install-qq'
  | 'install-napcat'
  | 'done'
  | 'error';

export interface DeployState {
  phase: DeployPhase;
  percent: number;
  message: string;
}

const PHASE_WEIGHTS: Record<DeployPhase, number> = {
  idle: 0,
  check: 2,
  'download-rootfs': 10,
  'download-qq': 28,
  'install-rootfs': 42,
  'install-deps': 55,
  'install-qq': 72,
  'install-napcat': 90,
  done: 100,
  error: 0,
};

/** 由阶段 + 阶段内 0~1 进度算总百分比（纯函数）。 */
export function overallPercent(phase: DeployPhase, within = 0): number {
  const start = PHASE_WEIGHTS[phase] ?? 0;
  const next = PHASE_WEIGHTS[nextPhase(phase)] ?? start;
  const span = next > start ? next - start : 0;
  return Math.min(
    100,
    Math.round(start + span * Math.max(0, Math.min(1, within))),
  );
}

function nextPhase(phase: DeployPhase): DeployPhase {
  const order: DeployPhase[] = [
    'idle',
    'check',
    'download-rootfs',
    'download-qq',
    'install-rootfs',
    'install-deps',
    'install-qq',
    'install-napcat',
    'done',
  ];
  const i = order.indexOf(phase);
  return i >= 0 && i < order.length - 1 ? order[i + 1] : 'done';
}

/**
 * 压缩失败输出给用户看。
 *
 * 真机踩过：b() 三次重试各吐一遍同样的 "E: dpkg was interrupted..."，
 * 400 字符的尾部窗口里塞满重复行，真正的首错（哪个包挂了）被挤出窗口，
 * 用户只能看到一句「你必须手动 dpkg --configure -a」，等于没说。
 * 这里先去连续重复行，再取尾部，最后收敛到 1200 字符。
 */
function tailForLog(raw: string, limit = 1200): string {
  const lines = String(raw || '')
    .split('\n')
    .map(l => l.trimEnd())
    .filter((l, i, arr) => l.trim() !== '' && l !== arr[i - 1]);
  const text = lines.join('\n');
  return text.length > limit ? `…${text.slice(-limit)}` : text;
}

/** 执行一条部署命令，非 0 / 超时都抛 DeployError，带原始输出供排查。 */
async function runInstall(
  phase: DeployPhase,
  cmd: string,
  timeoutMs: number,
  label: string,
  onLog?: (line: string) => void,
): Promise<QqExecResult> {
  const res = await execQq(cmd, timeoutMs);
  if (res.timedOut) {
    throw new DeployError(phase, `${label}超时，可稍后重试`);
  }
  if (res.code !== 0) {
    const full = String(res.stderr || res.stdout || '');
    // 先把失败输出交给运行日志，再抛只带尾部的错误——否则真正的首错会被
    // 进度行截断吃掉。限 60 行：apt 一次失败的完整输出可能有几百行，
    // 全塞进日志会把用户真正要看的几条挤到看不见的地方。
    if (onLog && full.trim()) {
      const lines = full.split('\n').filter(l => l.trim());
      const shown = lines.slice(-60);
      onLog(`【${label}】失败输出（退出码 ${res.code}，共 ${lines.length} 行）：`);
      for (const line of shown) {
        onLog(line);
      }
    }
    throw new DeployError(phase, `${label}失败：${tailForLog(full)}`);
  }
  return res;
}

export interface DeployOptions {
  onState?: (s: DeployState) => void;
  /** 返回 true 则中止（在阶段之间检查） */
  shouldCancel?: () => boolean;
  /** NapCat 包是否走镜像下载 */
  useMirror?: boolean;
  /**
   * 逐行回传诊断信息，进「运行日志」。
   *
   * 为什么需要它：apt/dpkg 的失败原因几乎全在 stderr，而进度行只能显示
   * 一句「第 1/4 批失败」。真机 2026-11-28 就吃过这个亏——日志里只剩
   * "dpkg was interrupted"，看不出到底是哪个包配置失败、为什么失败，
   * 用户和开发者都无从下手。这里把完整输出直接摆到用户面前。
   */
  onLog?: (line: string) => void;
}

/**
 * 部署的 singleflight 占位：同一时刻只允许一次端到端部署在跑。
 * 连点「安装环境」会复用同一个 Promise，绝不会跑两遍 apt / dpkg。
 * 注意不能复用 downloadGuard 的 key —— 部署是「一串阶段」，和资源下载不是一个层级。
 */
let deployInFlight: Promise<void> | null = null;

/** 诊断用：当前是否有部署在跑 */
export const isDeploying = (): boolean => deployInFlight !== null;

/**
 * 端到端部署（带整体 singleflight）：资源 → rootfs → 依赖 → QQ → NapCat 配置。
 * 每一步幂等；重复调用会跳过已完成的阶段。启停长驻会话由 store 负责。
 */
export function deployQqRuntime(opts: DeployOptions = {}): Promise<void> {
  if (deployInFlight) {
    // 复用在途部署；挂空 catch 防止调用方没接住被 RN 当未处理 rejection
    deployInFlight.catch(() => undefined);
    return deployInFlight;
  }
  const task = doDeploy(opts);
  deployInFlight = task;
  const release = () => {
    if (deployInFlight === task) {
      deployInFlight = null;
    }
  };
  task.then(release, release);
  return task;
}

/** 真正的部署实现（由 deployQqRuntime 加壳保护）。 */
async function doDeploy(opts: DeployOptions = {}): Promise<void> {
  const say = (phase: DeployPhase, message: string, within = 0) =>
    opts.onState?.({phase, percent: overallPercent(phase, within), message});
  const log = (line: string) => opts.onLog?.(line);
  const guard = () => {
    if (opts.shouldCancel?.()) {
      throw new DeployError('idle', '已取消部署');
    }
  };

  say('check', '检查运行环境…');
  guard();
  const status = await getQqRuntimeInfo();

  // 0. 容器健康预检：rootfs 目录在、meta 也在，不代表真能跑命令。
  //    真机 2026-11-28 就出现过解包模式把 /usr/bin/bash 覆盖掉的情况——
  //    之后每条命令都是 proot "execve(/usr/bin/bash): No such file or directory"，
  //    而部署流程只会在「dpkg 自检失败」时才重解压，于是永远卡死无法自愈。
  //    这里先实跑一句 echo，跑不通就立刻重解压。
  if (status.ready) {
    const alive = await execQq('echo alive', 30 * 1000).catch(() => null);
    const ok = !!alive && alive.code === 0 && /alive/.test(alive.stdout);
    if (!ok) {
      log('Ubuntu 容器无法执行命令（rootfs 可能已损坏），正在重新解压系统…');
      say('check', '修复 Ubuntu 系统…', 0.3);
      await forceRemoveFile(`${RNFS.DocumentDirectoryPath}/qqbot/rootfs`);
      const restored = await extractQqRootfs(resourcePath('rootfs'));
      if (!restored) {
        throw new DeployError('install-rootfs', 'Ubuntu 重新解压失败');
      }
      log('Ubuntu 系统已恢复');
    }
  }

  // 1. 资源就绪。checkResources 只按大小判 ready，这里再补一次内容校验，
  //    防止「字节数对但内容错」的残留文件跳过下载、直接进解压把环境搞坏。
  const resources = await checkResources();
  const need: ResourceKey[] = [];
  for (const r of resources) {
    guard();
    if (!r.ready) {
      need.push(r.key);
      continue;
    }
    const verdict = await verifyResource(r.key, r.path);
    if (verdict === 'mismatch') {
      // 坏文件：删掉并加入待下载列表
      await forceRemoveFile(r.path);
      need.push(r.key);
    }
  }
  if (need.length) {
    const labels = need.map(k => RESOURCES[k].label).join('、');
    say('check', `还需准备：${labels}`);
  }
  for (const key of need) {
    guard();
    if (RESOURCES[key].urls.length === 0) {
      throw new DeployError(
        'check',
        `${RESOURCES[key].label}请放入公共「下载」目录（会自动复制到 App 私有目录）：${publicResourcePath(key)}`,
      );
    }
    await downloadResource(
      key,
      tick =>
        say(
          tick.phase,
          `下载${RESOURCES[key].label} ${Math.round(tick.ratio * 100)}%`,
          tick.ratio,
        ),
      key === 'napcatPack' ? opts.useMirror : false,
    );
  }

  // 2. 解压 Ubuntu rootfs（原生层已解压就跳过）
  if (!status.ready) {
    guard();
    say('install-rootfs', '安装 Ubuntu 系统…');
    const ok = await extractQqRootfs(resourcePath('rootfs'));
    if (!ok) {
      throw new DeployError('install-rootfs', 'Ubuntu 解压失败');
    }
  }

  // 3. 装依赖：准备源 + 逐批安装。分批的每批单独超时 + 进度回传，
  //    避免「一条 20 分钟黑盒命令卡住、只能等报错」——用户能看到走到第几批，
  //    失败也能定位是哪批依赖，而不是笼统一句「安装运行库失败」。
  guard();
  say('install-deps', '准备 apt 源…', 0);

  /** 跑一次「准备 apt 源」，返回原始 stdout（含 DPKG_OK 标记与自检输出）。 */
  const runDepsPrepare = async (): Promise<string> => {
    const res = await runInstall(
      'install-deps',
      buildDepsPrepareCommand(),
      5 * 60 * 1000,
      '准备 apt 源',
      log,
    );
    return String(res.stdout || '');
  };

  let prepOut = await runDepsPrepare();
  /** dpkg 数据库写不进去 → 整个依赖安装和 QQ 安装都要走「只解包」路径。 */
  let dpkgBroken = false;

  // dpkg 修不回来 = rootfs 的包状态已经坏了（上次安装被系统杀掉时最常见）。
  // 官方 ubuntu-base 包里的 dpkg 库是干净的，重新解压就能回到可用状态；
  // 资源在 qqbot/home 下、与 rootfs 同级，不会被这次重解压波及。
  if (!parseDpkgFixResult(prepOut)) {
    log('Ubuntu 里的 dpkg 状态已损坏（多半是上次安装被中断），正在重新解压系统…');
    say('install-deps', '修复 Ubuntu 系统状态…', 0);
    await forceRemoveFile(`${RNFS.DocumentDirectoryPath}/qqbot/rootfs`);
    const repaired = await extractQqRootfs(resourcePath('rootfs'));
    if (!repaired) {
      throw new DeployError('install-rootfs', 'Ubuntu 重新解压失败');
    }
    prepOut = await runDepsPrepare();
    if (!parseDpkgFixResult(prepOut)) {
      // 重解压也没用 → 不是 rootfs 脏，而是 dpkg 在 PRoot 下根本写不了数据库
      // （真机 2026-11-28：/var/lib/dpkg 是 777、shell 能建文件，dpkg 仍 EACCES）。
      // 直接切「只下载 + 只解包」，QQ 只需要库文件，不依赖任何 postinst。
      dpkgBroken = true;
      log(
        'dpkg 无法写入数据库（PRoot 下 dpkg 建 status-old 恒报 Permission denied），' +
          '改用「只下载 + 只解包」模式安装运行库，不影响 QQ 使用',
      );
    } else {
      log('Ubuntu 系统已恢复到干净状态');
    }
  }

  // 自检输出摆进运行日志：用户重试时能看到究竟卡在哪个包。
  const prepDiag = prepOut.replace(/DPKG_OK=[01]/g, '').trim();
  if (prepDiag) {
    log('apt 准备阶段自检输出：');
    for (const line of prepDiag.split('\n')) {
      if (line.trim()) {
        log(line);
      }
    }
  }
  if (dpkgBroken) {
    // 解包模式：apt 只下载 deb，dpkg -x 只解包，全程不写 dpkg 数据库。
    say('install-deps', '安装运行库（解包模式）…', 0.5);
    const extractRes = await runInstall(
      'install-deps',
      buildDepsExtractCommand(),
      15 * 60 * 1000,
      '解包安装运行库',
      log,
    );
    // 成功路径也要露出来：解包了几个 deb、库目录是哪个、QQ 声明的依赖是什么。
    // 这些是判断「依赖到底齐没齐」的唯一依据，缺了就只能盲猜。
    const extractOut = String(extractRes.stdout || '').trim();
    if (extractOut) {
      for (const line of extractOut.split('\n')) {
        if (line.trim()) {
          log(line.slice(0, 300));
        }
      }
    }
  } else {
    for (let i = 0; i < QQ_DEPENDENCIES.length; i += 1) {
      guard();
      const within = (i + 0.5) / QQ_DEPENDENCIES.length;
      say(
        'install-deps',
        `安装 QQ 运行库 ${i + 1}/${QQ_DEPENDENCIES.length}…`,
        within,
      );
      await runInstall(
        'install-deps',
        buildDepsBatchCommand(i),
        8 * 60 * 1000,
        `安装运行库第 ${i + 1}/${QQ_DEPENDENCIES.length} 批`,
        log,
      );
    }
  }

  // 4. 装 Linux QQ（解包模式下 dpkg -i 同样走不通，改用 dpkg -x + 补软链）
  guard();
  say('install-qq', '安装 Linux QQ…');
  const qqInstallRes = await runInstall(
    'install-qq',
    dpkgBroken ? buildQqInstallExtractCommand() : buildQqInstallCommand(),
    10 * 60 * 1000,
    '安装 QQ',
    log,
  );
  {
    const qqOut = String(qqInstallRes.stdout || '').trim();
    if (qqOut) {
      for (const line of qqOut.split('\n')) {
        if (line.trim()) {
          log(line.slice(0, 300));
        }
      }
    }
  }

  // 5. 部署 NapCat 并写 OneBot 配置
  guard();
  say('install-napcat', '部署 NapCat 运行环境…');
  await runInstall(
    'install-napcat',
    buildNapcatInstallCommand(),
    3 * 60 * 1000,
    '部署 NapCat',
    log,
  );
  await runInstall(
    'install-napcat',
    // 2026-12-05：写入时给 WS 服务端填上本机 access_token（ONEBOT_CONFIG
    // 常量本身保持 token 为空，供单测与结构断言）。
    buildWriteConfigCommand(
      JSON.stringify(withOneBotTokenConfig(ONEBOT_CONFIG, getOneBotToken())),
    ),
    30 * 1000,
    '写入 OneBot 配置',
    log,
  );

  say('done', '环境就绪，可以启动机器人了');
}

/** 读取当前 QQ 运行时信息（给 UI 显示 Volume/版本）。 */
export async function getRuntimeInfo(): Promise<QqRuntimeInfo> {
  return getQqRuntimeInfo();
}
