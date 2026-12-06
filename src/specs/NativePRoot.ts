import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

/**
 * Linux 沙箱（PRoot）原生桥（Android）。
 * App 私有目录里的用户态 Linux，免 root。
 * proot/loader 走 jniLibs → nativeLibraryDir（W^X 正解）。
 *
 * 两套 rootfs 并存、互不干扰：
 *  · agent —— 现有 Alpine（filesDir/linux），给 Agent shell 用，一次性 exec
 *  · qq    —— 新增 Ubuntu（filesDir/qqbot），给 QQ 机器人用，长驻会话
 */
export interface Spec extends TurboModule {
  // ── agent（Alpine，现有）──
  /** 沙箱是否就绪（proot + rootfs + 版本匹配）。 */
  isRuntimeReady(): Promise<boolean>;
  /** ready / version / rootfsMb。 */
  runtimeInfo(): Promise<{
    ready: boolean;
    version: string;
    rootfsMb: number;
  }>;
  /** 解压 JS 侧下载好的 rootfs tar.gz（进度走 onLinuxBoxExtract 事件）。 */
  extractRootfs(tarGzPath: string): Promise<boolean>;
  /** 清空沙箱（rootfs + 临时目录 + home 全删）。 */
  removeRuntime(): Promise<boolean>;
  /** 一次性执行沙箱命令（非交互）。 */
  exec(
    cmd: string,
    timeoutMs: number,
  ): Promise<{
    code: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
  }>;

  // ── QQ 机器人专用 Ubuntu rootfs（新增）──
  /** QQ rootfs 是否就绪。 */
  qqRuntimeInfo(): Promise<{ready: boolean; version: string; rootfsMb: number}>;
  /** 解压 Ubuntu rootfs 到 filesDir/qqbot/rootfs（进度走 onQqBoxExtract）。 */
  extractQqRootfs(tarGzPath: string): Promise<boolean>;
  /** 清空 QQ rootfs。 */
  removeQqRuntime(): Promise<boolean>;
  /** 在 Ubuntu 里一次性执行（部署用，非交互）。 */
  execQq(
    cmd: string,
    timeoutMs: number,
  ): Promise<{
    code: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
  }>;

  // ── 长驻会话（NapCat / QQ 常驻）──
  /** 起一个长驻会话，输出走 onQqSessionOutput / onQqSessionExit 事件。 */
  startSession(sessionId: string, cmd: string): Promise<boolean>;
  /** 往会话 stdin 写内容（扫码确认等交互）。 */
  writeStdin(sessionId: string, text: string): Promise<boolean>;
  /** 查会话状态。 */
  querySession(sessionId: string): Promise<{running: boolean; pid: number}>;
  /** 停止会话（按进程树收割）。 */
  stopSession(sessionId: string): Promise<boolean>;

  // ── Android 管理文件权限（下载 QQ 运行时资源前请求）──
  /** Android 11+ 的「允许管理所有文件」是否已开启；低版本恒为 true。 */
  hasManageExternalStoragePermission(): Promise<boolean>;
  /** 打开系统「所有文件访问」授权页；返回是否成功拉起。 */
  requestManageExternalStoragePermission(): Promise<boolean>;
}

export default TurboModuleRegistry.get<Spec>('PRoot');
