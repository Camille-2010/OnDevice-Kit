/**
 * 下载前「管理文件权限」守卫验证：
 *  1. Android 11+ 已授权 → 直接放行
 *  2. Android 11+ 未授权 → 系统 Alert → 系统授权页 → 返回前台自动续跑
 *  3. 用户取消 → 不续跑
 *  4. 老 APK 没有原生权限方法 → 放行，不把下载卡死
 *  5. Android 10（SDK 29）→ 必须放行（WRITE_EXTERNAL_STORAGE 在 SDK 29 上
 *     因 maxSdkVersion=28 根本不存在，真机实测会把下载永久卡死）
 */
jest.mock('react-native', () => ({
  Alert: {alert: jest.fn()},
  AppState: {addEventListener: jest.fn(() => ({remove: jest.fn()}))},
  PermissionsAndroid: {
    PERMISSIONS: {
      WRITE_EXTERNAL_STORAGE: 'WRITE_EXTERNAL_STORAGE',
      READ_EXTERNAL_STORAGE: 'READ_EXTERNAL_STORAGE',
    },
    RESULTS: {GRANTED: 'granted'},
    check: jest.fn(),
    request: jest.fn(),
  },
  Platform: {OS: 'android', Version: 33},
}));

jest.mock('../native', () => ({
  hasManageExternalStoragePermission: jest.fn(),
  requestManageExternalStoragePermission: jest.fn(),
}));

import {Alert, AppState, PermissionsAndroid, Platform} from 'react-native';

import * as nativeBridge from '../native';
import {
  __resetStoragePermissionPending,
  askStoragePermission,
  runWhenStoragePermissionGranted,
} from '../storagePermission';

const alertMock = Alert.alert as jest.Mock;
const addEventListenerMock = AppState.addEventListener as jest.Mock;
const hasPermission = nativeBridge.hasManageExternalStoragePermission as jest.Mock;
const requestPermission =
  nativeBridge.requestManageExternalStoragePermission as jest.Mock;

let appStateHandler: ((state: string) => void) | null = null;

beforeEach(() => {
  jest.clearAllMocks();
  __resetStoragePermissionPending();
  appStateHandler = null;
  (Platform as {Version: number}).Version = 33;
  hasPermission.mockResolvedValue(true);
  requestPermission.mockResolvedValue(true);
  addEventListenerMock.mockImplementation((_event, handler) => {
    appStateHandler = handler;
    return {remove: jest.fn()};
  });
});

describe('QQ 下载前管理文件权限守卫', () => {
  it('已开启管理文件权限时直接放行，不弹框', async () => {
    await expect(askStoragePermission()).resolves.toBe('granted');
    expect(alertMock).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('未授权时弹系统 Alert，点「去授权」打开系统页，返回后自动续跑', async () => {
    hasPermission.mockResolvedValue(false);
    alertMock.mockImplementation((_title, _message, buttons) => {
      // 第二个按钮是「去授权」
      buttons[1].onPress();
    });

    await expect(askStoragePermission()).resolves.toBe('will-request');
    expect(alertMock).toHaveBeenCalledTimes(1);
    expect(requestPermission).toHaveBeenCalledTimes(1);

    const action = jest.fn();
    runWhenStoragePermissionGranted(action);
    expect(addEventListenerMock).toHaveBeenCalled();

    // 仍在系统页时不要续跑
    appStateHandler?.('background');
    expect(action).not.toHaveBeenCalled();

    // 用户打开权限后返回 App
    hasPermission.mockResolvedValue(true);
    await appStateHandler?.('active');
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('用户取消时不拉起系统页，也不续跑', async () => {
    hasPermission.mockResolvedValue(false);
    alertMock.mockImplementation((_title, _message, buttons) => {
      buttons[0].onPress();
    });

    await expect(askStoragePermission()).resolves.toBe('denied');
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('老 APK 没有原生权限方法时不阻断下载', async () => {
    hasPermission.mockResolvedValue(null);
    await expect(askStoragePermission()).resolves.toBe('granted');
    expect(alertMock).not.toHaveBeenCalled();
  });

  it('Android 10 上放行：WRITE 不存在也不能把下载卡死', async () => {
    // SDK 29：manifest 里 WRITE_EXTERNAL_STORAGE 是 maxSdkVersion=28，
    // 该权限在系统里不存在，check/request 永远 denied（真机实测）。
    (Platform as {Version: number}).Version = 29;
    (PermissionsAndroid.check as jest.Mock).mockResolvedValue(false);
    (PermissionsAndroid.request as jest.Mock).mockResolvedValue('denied');
    hasPermission.mockResolvedValue(false);

    await expect(askStoragePermission()).resolves.toBe('granted');
    expect(alertMock).not.toHaveBeenCalled();
  });

  it('Android 10 上申请 READ 失败也不影响放行', async () => {
    (Platform as {Version: number}).Version = 29;
    (PermissionsAndroid.check as jest.Mock).mockRejectedValue(
      new Error('boom'),
    );

    await expect(askStoragePermission()).resolves.toBe('granted');
  });
});

afterEach(() => {
  // 清掉轮询定时器，避免 Jest 报 open handle
  __resetStoragePermissionPending();
});
