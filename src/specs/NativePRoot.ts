import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

/**
 * Linux 沙箱（PRoot）原生桥（Android）。
 * App 私有目录里的用户态 Alpine Linux，免 root。
 * proot/loader 走 jniLibs → nativeLibraryDir（W^X 正解）。
 */
export interface Spec extends TurboModule {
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
}

export default TurboModuleRegistry.get<Spec>('PRoot');
