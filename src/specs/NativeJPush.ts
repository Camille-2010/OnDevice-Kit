import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export interface JPushInfo {
  registrationId: string;
  appKey: string;
  udid: string;
}

/**
 * 极光推送 (JPush) 原生桥。
 * Android 端由 JPushModule 实现；iOS 端不提供时 get() 返回 null，JS 侧需判空。
 */
export interface Spec extends TurboModule {
  /** 初始化极光 SDK（幂等）。原生 Application 已初始化，这里可再次调用。 */
  initialize(): void;
  /** 获取当前设备注册 ID（极光未就绪时返回空串）。 */
  getRegistrationID(): Promise<string>;
  /** 获取注册信息：registrationId / appKey / udid。 */
  getInfo(): Promise<JPushInfo>;
  /** 设置别名（用于定向推送）。 */
  setAlias(alias: string): Promise<boolean>;
  /** 删除别名。 */
  deleteAlias(): Promise<boolean>;
  /** 设置标签集合。 */
  setTags(tags: string[]): Promise<boolean>;
  /** 清空标签。 */
  clearTags(): Promise<boolean>;
  /** 读取最近一次用户点击通知的载荷（JSON 字符串，无则空串）。 */
  getLastOpenedNotification(): Promise<string>;
  /** 清除最近一次已点击通知的载荷。 */
  clearLastOpenedNotification(): void;
  /**
   * 读取「到达通知」缓冲并清空（JSON 数组字符串，无则 "[]"）。
   * 接收器把每一条到达的通知（无论用户是否点击）都追加上来，
   * JS 侧启动/回前台时取走，供应用内消息页展示。
   */
  drainArrivedNotifications(): Promise<string>;
  /** Android 13+ 请求 POST_NOTIFICATIONS 运行时权限。 */
  requestNotificationPermission(): Promise<boolean>;
  /** 清空通知栏中极光推送的所有通知（App 回到前台时调用）。 */
  clearAllNotifications(): void;
}

export default TurboModuleRegistry.get<Spec>('JPush');
