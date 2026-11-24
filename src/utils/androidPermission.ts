import {Platform, PermissionsAndroid, Alert} from 'react-native';
import {uiStore} from '../store';

export async function ensureLegacyStoragePermission() {
  // Skip everything on iOS or any Android 11+ device (API 29+)
  if (Platform.OS !== 'android' || Platform.Version >= 29) {
    return true;
  }

  // Ask for storage permission on API 23‑28 (Android 6-9)
  const needed = PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE;

  // Already granted? → done
  const already = await PermissionsAndroid.check(needed);
  if (already) {
    return true;
  }

  const l10n = uiStore.l10n;

  // Optional rationale dialog
  const rationale = {
    title: l10n.components.exportUtils.permissionRequired,
    message: l10n.components.exportUtils.permissionMessage,
    buttonPositive: l10n.components.exportUtils.continue,
    buttonNegative: l10n.common.cancel,
  };

  // Show the system prompt
  const results = await PermissionsAndroid.request(needed, rationale);

  const granted = results === PermissionsAndroid.RESULTS.GRANTED;

  if (!granted) {
    Alert.alert(
      l10n.components.exportUtils.permissionDenied,
      l10n.components.exportUtils.permissionDeniedMessage,
      [{text: 'OK'}],
    );
  }
  return granted;
}

let notificationPermissionAsked: Promise<void> | undefined;

async function askNotificationPermission(): Promise<void> {
  const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
  try {
    if (!(await PermissionsAndroid.check(permission))) {
      await PermissionsAndroid.request(permission);
    }
  } catch (error) {
    console.warn('Notification permission request failed:', error);
  }
}

/** Asks at most once per app session, so chained downloads never re-prompt. */
export function ensureNotificationPermission(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 34) {
    return Promise.resolve();
  }
  notificationPermissionAsked ??= askNotificationPermission();
  return notificationPermissionAsked;
}

/**
 * 首次进入 App 时请求一次通知权限（Android 13 / API 33+）。
 *
 * 与 [ensureNotificationPermission] 的分工：
 *   · 那个是「下载任务要用通知」时的惰性询问，按 **session** 缓存、门槛 API 34；
 *   · 这个是产品要求「第一次进入软件时询问一次」，覆盖 API 33+。
 *
 * ⚠️ 「只弹一次」由调用方的持久化标记控制（`uiStore.notificationPermissionPrompted`），
 * 本函数只负责弹系统框，自己不做去重 —— 因为「只在第一次进入」必须跨进程
 * 生效，session 级缓存不够。
 *
 * 返回值只用于日志，不阻塞启动；系统版本不够 / 权限名不存在 / 抛错都算 skipped。
 */
export async function requestNotificationPermissionOnce(): Promise<
  'granted' | 'denied' | 'skipped'
> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) {
    return 'skipped';
  }
  try {
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (!permission) {
      return 'skipped';
    }
    if (await PermissionsAndroid.check(permission)) {
      return 'granted';
    }
    const result = await PermissionsAndroid.request(permission);
    return result === PermissionsAndroid.RESULTS.GRANTED ? 'granted' : 'denied';
  } catch (error) {
    console.warn('Notification permission request failed:', error);
    return 'skipped';
  }
}

/**
 * 首次访问相册时请求系统媒体权限（系统默认弹窗）：
 *  - Android 13+（API 33）：READ_MEDIA_IMAGES
 *  - Android 14+（API 34）：额外请求 READ_MEDIA_VISUAL_USER_SELECTED（“仅选中的照片”）
 *  - Android 12 及以下：READ_EXTERNAL_STORAGE
 * 已授权后系统不会重复弹窗；返回是否已授权。
 */
export async function ensurePhotoPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  try {
    const api = Number(Platform.Version);
    if (api >= 33) {
      const permissions: Array<
        Parameters<typeof PermissionsAndroid.request>[0]
      > = [PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES];
      if (api >= 34) {
        permissions.push(
          PermissionsAndroid.PERMISSIONS.READ_MEDIA_VISUAL_USER_SELECTED,
        );
      }
      const results = await PermissionsAndroid.requestMultiple(permissions);
      const granted = Object.values(results).some(
        status => status === PermissionsAndroid.RESULTS.GRANTED,
      );
      if (!granted) {
        Alert.alert('需要相册权限', '请允许访问相册后再选择图片。');
      }
      return granted;
    }

    const permission = PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
    if (await PermissionsAndroid.check(permission)) {
      return true;
    }
    const result = await PermissionsAndroid.request(permission);
    const granted = result === PermissionsAndroid.RESULTS.GRANTED;
    if (!granted) {
      Alert.alert('需要相册权限', '请允许访问相册后再选择图片。');
    }
    return granted;
  } catch (error) {
    // 拿不到权限信息时放行，避免系统选择器完全用不了
    console.warn('Photo permission request failed:', error);
    return true;
  }
}

/**
 * 拍照权限：调用系统相机拍一张照片。
 *
 * Android 上 `launchCamera` 走的是外部相机 App（ACTION_IMAGE_CAPTURE），
 * 严格来说不需要 CAMERA 权限；但本 App 在 Manifest 里**声明了** CAMERA
 * （语音/视觉等其他功能需要），此时系统会要求先授权，否则部分 ROM 直接
 * 返回 errorCode。所以统一先请求一次，已授权则立即返回。
 */
export async function ensureCameraPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  try {
    const permission = PermissionsAndroid.PERMISSIONS.CAMERA;
    if (await PermissionsAndroid.check(permission)) {
      return true;
    }
    const result = await PermissionsAndroid.request(permission);
    const granted = result === PermissionsAndroid.RESULTS.GRANTED;
    if (!granted) {
      Alert.alert('需要相机权限', '请允许使用相机后再拍照识别。');
    }
    return granted;
  } catch (error) {
    console.warn('Camera permission request failed:', error);
    return false;
  }
}
