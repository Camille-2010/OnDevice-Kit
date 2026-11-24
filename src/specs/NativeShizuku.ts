import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

/**
 * Shizuku 通道原生桥（Android）。
 * 通过 shell 级权限执行 input tap/swipe，绕过无障碍服务的 App 风控。
 * 仅作为第 4 层高级通道，不是主通路。
 */
export interface Spec extends TurboModule {
  isShizukuRunning(): Promise<boolean>;
  isShizukuPermissionGranted(): Promise<boolean>;
  requestShizukuPermission(): Promise<boolean>;
  shizukuTap(x: number, y: number): Promise<boolean>;
  shizukuSwipe(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number,
  ): Promise<boolean>;
}

export default TurboModuleRegistry.get<Spec>('Shizuku');
