import NativeJPush from '../../specs/NativeJPush';

export interface OpenedNotification {
  title: string;
  content: string;
  extras: string;
  notificationId: number;
  msgId: string;
}

/** 一条到达的推送通知（无论用户是否点击，接收器都会缓冲）。 */
export interface ArrivedNotification {
  title: string;
  content: string;
  extras: string;
  notificationId: number;
  msgId: string;
  /** 原生收到该通知的时间戳（毫秒） */
  receivedAt: number;
}

/**
 * 初始化只跑一次的缓存。
 * index.js 在启动时调一次，App.tsx 在挂载后为消化离线通知又调一次——
 * 没有这层缓存就会对原生重复 initialize（重复注册、registrationId 抖动）。
 */
let initPromise: Promise<string | null> | null = null;

/**
 * 初始化极光推送，返回 registrationId（不可用时返回 null）。
 *
 * 注意：**不主动申请系统通知权限**——应用内消息页是主通道（原生接收器
 * 把每条到达的通知落盘，与通知权限无关，未授权用户照样在消息页收到）。
 * 系统通知栏展示是锦上添花：用户自己在系统设置里开权限就有，没开也不影响。
 */
export function initializeJPush(): Promise<string | null> {
  if (!initPromise) {
    initPromise = doInitialize();
  }
  return initPromise;
}

async function doInitialize(): Promise<string | null> {
  if (!NativeJPush) {
    return null;
  }
  try {
    NativeJPush.initialize();
    const registrationId = await NativeJPush.getRegistrationID();
    if (__DEV__) {
      console.log('[JPush] registrationId =', registrationId);
    }
    return registrationId;
  } catch (error) {
    // 失败不缓存，允许下次重试（网络/未授权等瞬时原因）
    initPromise = null;
    if (__DEV__) {
      console.warn('[JPush] initialize failed', error);
    }
    return null;
  }
}

/** 读取并消费“用户点击通知”的载荷；无则返回 null。 */
export async function consumeOpenedNotification(): Promise<OpenedNotification | null> {
  if (!NativeJPush) {
    return null;
  }
  try {
    const raw = await NativeJPush.getLastOpenedNotification();
    if (!raw) {
      return null;
    }
    NativeJPush.clearLastOpenedNotification();
    return JSON.parse(raw) as OpenedNotification;
  } catch (error) {
    if (__DEV__) {
      console.warn('[JPush] consumeOpenedNotification failed', error);
    }
    return null;
  }
}

/**
 * 取走「到达通知」缓冲并清空（启动/回前台时调用）。
 * 接收器把每条到达的通知（点没点开都有）追加上来，这里统一消费进消息页。
 */
export async function drainArrivedNotifications(): Promise<
  ArrivedNotification[]
> {
  if (!NativeJPush) {
    return [];
  }
  try {
    const raw = await NativeJPush.drainArrivedNotifications();
    if (!raw) {
      return [];
    }
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) {
      return [];
    }
    return arr
      .filter(
        (n: any) =>
          n && typeof n === 'object' && (n.msgId || n.title || n.content),
      )
      .map((n: any) => ({
        title: String(n.title ?? ''),
        content: String(n.content ?? ''),
        extras: String(n.extras ?? ''),
        notificationId: Number(n.notificationId ?? 0),
        msgId: String(n.msgId ?? ''),
        receivedAt: Number(n.receivedAt ?? Date.now()),
      }));
  } catch (error) {
    if (__DEV__) {
      console.warn('[JPush] drainArrivedNotifications failed', error);
    }
    return [];
  }
}

export async function setJPushAlias(alias: string): Promise<boolean> {
  if (!NativeJPush) {
    return false;
  }
  try {
    return await NativeJPush.setAlias(alias);
  } catch {
    return false;
  }
}

/** 删除极光别名（退出登录时调用，避免换人登录收到上一个人的推送）。 */
export async function deleteJPushAlias(): Promise<boolean> {
  if (!NativeJPush) {
    return false;
  }
  try {
    return await NativeJPush.deleteAlias();
  } catch {
    return false;
  }
}

export async function setJPushTags(tags: string[]): Promise<boolean> {
  if (!NativeJPush) {
    return false;
  }
  try {
    return await NativeJPush.setTags(tags);
  } catch {
    return false;
  }
}

/** 清空通知栏中极光推送的所有通知（App 回到前台时调用）。 */
export function clearJPushNotifications(): void {
  if (!NativeJPush) {
    return;
  }
  try {
    NativeJPush.clearAllNotifications();
  } catch (error) {
    if (__DEV__) {
      console.warn('[JPush] clearAllNotifications failed', error);
    }
  }
}

export default {
  initializeJPush,
  consumeOpenedNotification,
  drainArrivedNotifications,
  setJPushAlias,
  deleteJPushAlias,
  setJPushTags,
  clearJPushNotifications,
};
