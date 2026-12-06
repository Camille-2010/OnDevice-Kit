import {DeviceEventEmitter} from 'react-native';
import * as RNFS from '@dr.pogodin/react-native-fs';
import NativePRoot from '../../specs/NativePRoot';
import {withDownloadLock} from '../downloads/downloadGuard';
import {checkShellCommand} from '../phoneControl/pathGuard';

/**
 * Linux 沙箱（PRoot）JS 层 —— 状态机 + rootfs 分发 + exec 封装。
 *
 * 分发链路对齐 superres：多镜像直连下载（阿里云 → 清华 → 官方），
 * SHA-256 校验后才交给原生解包。rootfs 不进 APK（首次使用时下载）。
 *
 * 探针实证（2026-11-07 小米 12）：apk update 5564 包、python3 安装运行、
 * 网络出访全部通过。DNS/repositories 由原生解包时写好。
 */

/** rootfs 包身份：版本号必须与 PRootModule.ROOTFS_VERSION 一致。 */
const ROOTFS_VERSION = '3.21.9';
const ROOTFS_FILE = `alpine-minirootfs-${ROOTFS_VERSION}-aarch64.tar.gz`;
/** 上传时对整包做的 SHA-256（本地探针下载件实测一致）。 */
const ROOTFS_SHA256 =
  'a389940ee42579ead202fb91607fb25698a58a3a5b55c15b4603e5d39cfa4492';

/** Alpine 大版本号（3.21.9 → 3.21）。 */
const ROOTFS_MAJOR = ROOTFS_VERSION.slice(0, ROOTFS_VERSION.lastIndexOf('.'));

/** 双国内镜像 + 官方 CDN 兜底（同 superres 分发模式）。 */
const MIRRORS = [
  `https://mirrors.aliyun.com/alpine/v${ROOTFS_MAJOR}/releases/aarch64/${ROOTFS_FILE}`,
  `https://mirrors.tuna.tsinghua.edu.cn/alpine/v${ROOTFS_MAJOR}/releases/aarch64/${ROOTFS_FILE}`,
  `https://dl-cdn.alpinelinux.org/alpine/v${ROOTFS_MAJOR}/releases/aarch64/${ROOTFS_FILE}`,
];

export interface LinuxBoxInfo {
  /** 原生模块存在（低版本 APK 没编进去）。 */
  available: boolean;
  ready: boolean;
  version: string;
  rootfsMb: number;
}

export type LinuxBoxInstallPhase =
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'done';

/** 下载/解压进度（phase 内 0~1）。 */
export type LinuxBoxProgressListener = (
  phase: LinuxBoxInstallPhase,
  progress: number,
) => void;

const native = () => {
  if (!NativePRoot) {
    throw new Error('当前安装包不含 Linux 沙箱原生模块');
  }
  return NativePRoot;
};

/** 沙箱完整状态（UI 子卡和 Agent 都用它）。 */
export async function getLinuxBoxInfo(): Promise<LinuxBoxInfo> {
  if (!NativePRoot) {
    return {available: false, ready: false, version: '', rootfsMb: -1};
  }
  try {
    const info = await native().runtimeInfo();
    return {
      available: true,
      ready: info.ready,
      version: info.version,
      rootfsMb: info.rootfsMb,
    };
  } catch {
    return {available: true, ready: false, version: '', rootfsMb: -1};
  }
}

const listeners = new Set<LinuxBoxProgressListener>();
/** 原生解包进度事件的原生订阅（引用保留才能正确移除，防泄漏）。 */
let extractSubscription: {remove: () => void} | null = null;

function ensureNativeSub() {
  if (!extractSubscription) {
    extractSubscription = DeviceEventEmitter.addListener(
      'onLinuxBoxExtract',
      (e: {progress: number}) => {
        listeners.forEach(l => l('extracting', e.progress));
      },
    );
  }
}

function maybeDropNativeSub() {
  if (listeners.size === 0 && extractSubscription) {
    extractSubscription.remove();
    extractSubscription = null;
  }
}

export function onLinuxBoxProgress(l: LinuxBoxProgressListener): () => void {
  listeners.add(l);
  ensureNativeSub();
  return () => {
    listeners.delete(l);
    maybeDropNativeSub();
  };
}

/**
 * 安装沙箱：下载 → SHA-256 → 原生解包 → 写 DNS/镜像源。
 * 断点续装：已下载且校验通过的包直接复用，解压失败重试不再重新下载。
 */
export function installLinuxBox(): Promise<void> {
  const dest = `${RNFS.CachesDirectoryPath}/${ROOTFS_FILE}`;
  // 重复点「安装」或启动时并发触发时，只跑一次下载 + 解包，
  // 否则多个 downloadFile 会同时写同一个 dest，SHA-256 必然对不上。
  return withDownloadLock(dest, () => installLinuxBoxUnlocked(dest));
}

async function installLinuxBoxUnlocked(dest: string): Promise<void> {
  let ok = false;

  // 断点续装：上次已下载且通过校验的包直接复用，不再重复下载
  try {
    if (await RNFS.exists(dest)) {
      const existing = await RNFS.hash(dest, 'sha256');
      if (existing.toLowerCase() === ROOTFS_SHA256) {
        ok = true;
      } else {
        await RNFS.unlink(dest).catch(() => {});
      }
    }
  } catch {
    /* 文件不可读就当不存在 */
  }

  if (ok) {
    listeners.forEach(l => l('downloading', 1));
  } else {
    await downloadFromMirrors(dest);
  }

  listeners.forEach(l => l('verifying', 0));
  const hash = await RNFS.hash(dest, 'sha256');
  if (hash.toLowerCase() !== ROOTFS_SHA256) {
    await RNFS.unlink(dest).catch(() => {});
    throw new Error('rootfs 包校验失败（SHA-256 不匹配），已删除');
  }

  try {
    await native().extractRootfs(dest);
  } catch (e) {
    // 校验过的包保留：解压失败重试时不必重新下载
    throw e;
  }
  await RNFS.unlink(dest).catch(() => {});
  listeners.forEach(l => l('done', 1));
}

/** 依序尝试双国内镜像 + 官方 CDN 下载 rootfs 包。 */
async function downloadFromMirrors(dest: string): Promise<void> {
  let lastErr: unknown = null;
  for (const url of MIRRORS) {
    try {
      listeners.forEach(l => l('downloading', 0));
      const dl = RNFS.downloadFile({
        fromUrl: url,
        toFile: dest,
        progressInterval: 500,
        progress: res => {
          listeners.forEach(l =>
            l('downloading', res.bytesWritten / Math.max(1, res.contentLength)),
          );
        },
      });
      const res = await dl.promise;
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        return;
      }
      lastErr = new Error(`镜像返回 ${res.statusCode}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('所有镜像均下载失败');
}

/** 卸载沙箱（释放全部占用）。 */
export async function uninstallLinuxBox(): Promise<void> {
  await native().removeRuntime();
}

export interface SandboxExecResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/**
 * 沙箱里执行一条命令（非交互、一次性）。
 * 工作目录 = /root/home（持久化在 App 私有目录）。
 * 未安装时抛错，调用方（Agent）自行回落 RNFS 文件工具。
 *
 * ⚠️ 命令内容可能来自模型输出（不可信）。这里再做一次守卫，即使将来
 * 新增调用方忘了校验，也挡得住破坏性 / 外发类命令。
 */
export async function sandboxExec(
  cmd: string,
  timeoutMs = 30000,
): Promise<SandboxExecResult> {
  const guard = checkShellCommand(cmd);
  if (!guard.ok) {
    throw new Error(`命令被安全策略拦截：${guard.reason ?? '不允许执行'}`);
  }
  const info = await getLinuxBoxInfo();
  if (!info.available) {
    throw new Error('当前安装包不含 Linux 沙箱模块');
  }
  if (!info.ready) {
    throw new Error('沙箱未安装');
  }
  return native().exec(cmd, timeoutMs);
}
