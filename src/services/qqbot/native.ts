/**
 * QQ 机器人原生桥（PRoot Ubuntu + 长驻会话）的 JS 封装。
 *
 * 底层是 NativePRoot（TurboModule），这里做三件事：
 *  1. 判空（低版本 APK 没编进新方法时优雅报错）
 *  2. 把事件订阅收敛成简单回调
 *  3. 统一命令执行结果类型
 *
 * 与 services/linuxBox（Alpine，Agent 用）完全独立，互不干扰。
 */

import {DeviceEventEmitter} from 'react-native';
import NativePRoot from '../../specs/NativePRoot';

export interface QqExecResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface QqRuntimeInfo {
  ready: boolean;
  version: string;
  rootfsMb: number;
}

/**
 * 原生模块是否具备完整 QQ 能力。
 *
 * 老 APK（在加入 QQ 方法之前编译的）里 PRoot 模块只有 Alpine 那套
 * isRuntimeReady/extractRootfs/exec，没有 QQ 这套。热重载只更新 JS bundle，
 * 不会替换 .so / Java bytecode，于是 JS 调得到、原生却是 undefined。
 * 这里显式探测，好在部署第一步就给出可操作的提示，而不是下载几百 MB 后才炸。
 */
export function hasQqNativeSupport(): boolean {
  const m = NativePRoot as unknown as Record<string, unknown> | null | undefined;
  if (!m) {
    return false;
  }
  return (
    typeof m.extractQqRootfs === 'function' &&
    typeof m.execQq === 'function' &&
    typeof m.qqRuntimeInfo === 'function' &&
    typeof m.startSession === 'function' &&
    typeof m.querySession === 'function' &&
    typeof m.stopSession === 'function'
  );
}

export const QQ_NATIVE_OLD_ERROR =
  '当前安装包是旧版本，不含 QQ 机器人原生模块。热重载只更新界面、不会更新原生代码，' +
  '请重新安装最新版 APK 后再使用 QQ 机器人。';

const native = () => {
  if (!NativePRoot) {
    throw new Error('当前安装包不含 QQ 机器人原生模块（PRoot）');
  }
  if (!hasQqNativeSupport()) {
    throw new Error(QQ_NATIVE_OLD_ERROR);
  }
  return NativePRoot;
};

export async function getQqRuntimeInfo(): Promise<QqRuntimeInfo> {
  if (!NativePRoot?.qqRuntimeInfo) {
    return {ready: false, version: '', rootfsMb: -1};
  }
  try {
    return await native().qqRuntimeInfo();
  } catch {
    return {ready: false, version: '', rootfsMb: -1};
  }
}

export async function extractQqRootfs(tarGzPath: string): Promise<boolean> {
  return native().extractQqRootfs(tarGzPath);
}

export async function removeQqRuntime(): Promise<boolean> {
  return native().removeQqRuntime();
}

export async function execQq(
  cmd: string,
  timeoutMs = 30000,
): Promise<QqExecResult> {
  return native().execQq(cmd, timeoutMs);
}

export async function startSession(
  sessionId: string,
  cmd: string,
): Promise<boolean> {
  return native().startSession(sessionId, cmd);
}

export async function writeStdin(
  sessionId: string,
  text: string,
): Promise<boolean> {
  return native().writeStdin(sessionId, text);
}

export async function querySession(
  sessionId: string,
): Promise<{running: boolean; pid: number}> {
  return native().querySession(sessionId);
}

export async function stopSession(sessionId: string): Promise<boolean> {
  return native().stopSession(sessionId);
}

/**
 * "管理所有文件"权限是否已开启。
 * 返回 null = 当前 APK 还没有这个原生方法（旧包），调用方应跳过权限守卫，
 * 不能让热重载的 JS 把本来能下载的功能卡死。
 */
export async function hasManageExternalStoragePermission(): Promise<
  boolean | null
> {
  const m = NativePRoot as unknown as Record<string, unknown> | null | undefined;
  if (typeof m?.hasManageExternalStoragePermission !== 'function') {
    return null;
  }
  try {
    const fn = m.hasManageExternalStoragePermission as () => Promise<boolean>;
    return Boolean(await fn());
  } catch {
    return null;
  }
}

/** 拉起系统"所有文件访问"授权页；旧包返回 false。 */
export async function requestManageExternalStoragePermission(): Promise<boolean> {
  const m = NativePRoot as unknown as Record<string, unknown> | null | undefined;
  if (typeof m?.requestManageExternalStoragePermission !== 'function') {
    return false;
  }
  try {
    const fn = m.requestManageExternalStoragePermission as () => Promise<boolean>;
    return Boolean(await fn());
  } catch {
    return false;
  }
}

export interface SessionOutput {
  sessionId: string;
  stream: 'stdout' | 'stderr';
  data: string;
}

export interface SessionExit {
  sessionId: string;
  exitCode: number;
}

export function onSessionOutput(cb: (e: SessionOutput) => void): () => void {
  const sub = DeviceEventEmitter.addListener('onQqSessionOutput', cb);
  return () => sub.remove();
}

export function onSessionExit(cb: (e: SessionExit) => void): () => void {
  const sub = DeviceEventEmitter.addListener('onQqSessionExit', cb);
  return () => sub.remove();
}

export function onQqExtract(cb: (e: {progress: number}) => void): () => void {
  const sub = DeviceEventEmitter.addListener('onQqBoxExtract', cb);
  return () => sub.remove();
}
