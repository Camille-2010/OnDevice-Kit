import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

/**
 * 后台保活（前台服务）。
 *
 * 只在「App 退到后台且当前没有加载任何模型」时由 JS 启动：用一个
 * IMPORTANCE_MIN 的静默常驻通知把进程钉在后台，避免切到别的 App 后
 * 被系统直接回收。回到前台立刻 stop，不做激进保活。
 */
export interface Spec extends TurboModule {
  start(): void;
  stop(): void;
  /**
   * 声明「是否需要保活」（如：App 在前台且没有加载模型 = true）。
   * 只置标志不启动服务——真正的前台服务在原生 onHostPause（前台最后一刻）
   * 按此标志拉起，规避 MIUI 对后台 FGS 启动的封杀（2026-11-05 闪退修复）。
   */
  setWanted(want: boolean): void;
}

export default TurboModuleRegistry.get<Spec>('KeepAliveModule');
