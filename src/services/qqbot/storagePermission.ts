/**
 * QQ 机器人下载前的「管理文件权限」守卫。
 *
 * Android 11+（API 30+）的 MANAGE_EXTERNAL_STORAGE 是特殊权限，不能像普通
 * dangerous permission 那样用 PermissionsAndroid.request 弹运行时框。系统唯一
 * 允许的交互是：拉起 Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION，
 * 由用户在系统页打开「允许管理所有文件」。
 *
 * 这里做成"点下载 → 系统 Alert 确认 → 系统授权页 → 用户返回自动续跑"：
 *  - Alert.alert 用的是系统原生对话框，不是自定义 Modal；
 *  - 授权结果无法 startActivityForResult，所以用 AppState 监听 + 定时轮询双保险；
 *  - 老 APK 没有对应原生方法时直接放行，避免热重载 JS 把下载链路卡死。
 *
 * ## Android 10 及以下为什么直接放行（2026-11-28 真机实测）
 *
 * 运行时资源全部落在 App 私有目录（RNFS.DocumentDirectoryPath = filesDir），
 * 写私有目录**不需要任何存储权限**。而 AndroidManifest 里
 * `WRITE_EXTERNAL_STORAGE` 声明为 `android:maxSdkVersion="28"`——在 Android 10
 * （SDK 29）上这个权限**根本不存在**，`PermissionsAndroid.check/request` 只会
 * 一直返回 denied。
 *
 * 真机复现（Android 10 / KOZ-AL00，2026-11-28）：
 *   点「一键下载并安装」→ 系统弹「是否允许访问照片、媒体内容和文件」→
 *   点「始终允许」→ 运行日志仍记「已取消管理文件权限，下载未开始」，
 *   按钮恢复原样，下载永远起不来。
 * 因为那次弹框授的是 READ_EXTERNAL_STORAGE，而我们问的是 WRITE（不存在）。
 *
 * 所以 SDK < 30 时一律放行；只顺手申请 READ（仅用于「下载」目录手动导入这个
 * 可选入口），无论允许还是跳过都不阻断自动下载。
 */

import {
  Alert,
  AppState,
  type AppStateStatus,
  PermissionsAndroid,
  Platform,
} from 'react-native';

import {
  hasManageExternalStoragePermission,
  requestManageExternalStoragePermission,
} from './native';

export type StoragePermissionResult = 'granted' | 'will-request' | 'denied';

type PendingAction = () => void;

let pendingAction: PendingAction | null = null;
let appStateSub: {remove(): void} | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

/** 轮询兜底间隔与上限：1.5s × 40 ≈ 60s。 */
const POLL_INTERVAL_MS = 1500;
const POLL_MAX_TRIES = 40;

const isAndroid11Plus = (): boolean =>
  Platform.OS === 'android' && Number(Platform.Version) >= 30;

/**
 * 静默检查「可以开始下载了吗」，不弹任何框。
 *
 * - 非 Android / Android 10 及以下 → true（写 App 私有目录不需要权限，
 *   见文件头注释；再拦下去就是下载永远起不来）。
 * - 老 APK 缺原生方法（返回 null）→ 当作已满足，保持旧行为不阻断。
 */
async function isGrantedSilently(): Promise<boolean> {
  if (Platform.OS !== 'android' || !isAndroid11Plus()) {
    return true;
  }
  const granted = await hasManageExternalStoragePermission();
  return granted === null ? true : granted;
}

/**
 * Android 10 及以下：顺手申请 READ（只为「下载」目录手动导入），
 * 结果不影响下载。失败/拒绝一律吞掉。
 */
async function ensureLegacyReadPermission(): Promise<void> {
  const perm = PermissionsAndroid.PERMISSIONS?.READ_EXTERNAL_STORAGE;
  if (!perm) {
    return;
  }
  try {
    if (await PermissionsAndroid.check(perm)) {
      return;
    }
    await PermissionsAndroid.request(perm, {
      title: '读取「下载」目录（可选）',
      message:
        '用于导入你手动放进手机「下载」目录的 QQ 运行环境资源。选择「跳过」也能正常自动下载。',
      buttonPositive: '允许',
      buttonNegative: '跳过',
    });
  } catch {
    // 只影响可选的手动导入，绝不阻断下载
  }
}

/**
 * 下载前询问权限。
 *  - 'granted'      已授权（或本平台不需要授权），调用方直接继续
 *  - 'will-request' 用户点了「去授权」，调用方应记下待续动作
 *  - 'denied'       用户取消或请求失败，调用方不要续跑
 */
export async function askStoragePermission(): Promise<StoragePermissionResult> {
  // Android 10 及以下：核心下载不需要权限（见文件头）。顺手申请 READ，
  // 无论结果都继续——这里若返回 denied，下载按钮就永久卡死。
  if (Platform.OS === 'android' && !isAndroid11Plus()) {
    await ensureLegacyReadPermission();
    return 'granted';
  }

  if (await isGrantedSilently()) {
    return 'granted';
  }

  // Android 11+：系统 Alert 确认 → 系统授权页。
  return new Promise<StoragePermissionResult>(resolve => {
    Alert.alert(
      '需要管理文件权限',
      '下载 QQ 运行环境时需要它来导入「下载」目录里手动放好的资源，并让 QQ 容器正常读写共享目录。请在接下来的系统页面打开「允许管理所有文件」，返回 App 后会自动继续。',
      [
        {
          text: '取消',
          style: 'cancel',
          onPress: () => resolve('denied'),
        },
        {
          text: '去授权',
          onPress: () => {
            void requestManageExternalStoragePermission().then(
              () => resolve('will-request'),
              () => resolve('will-request'),
            );
          },
        },
      ],
      {cancelable: false},
    );
  });
}

function stopGrantedPoll(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

/**
 * AppState 兜底轮询。
 *
 * 只靠 AppState 监听并不可靠：部分定制 ROM 从系统设置页返回时不会发
 * background/active（或授权页以悬浮窗形式出现、App 从未进过后台），
 * 用户明明开了权限却「回来还是没反应」。
 * 这里每 1.5 秒静默查一次，授权生效后立刻续跑，最多等 60 秒。
 */
function startGrantedPoll(): void {
  if (pollTimer) {
    return;
  }
  let tries = 0;
  pollTimer = setInterval(() => {
    tries += 1;
    if (!pendingAction || tries > POLL_MAX_TRIES) {
      stopGrantedPoll();
      return;
    }
    void (async () => {
      if (!(await isGrantedSilently())) {
        return;
      }
      const action = pendingAction;
      if (!action) {
        stopGrantedPoll();
        return;
      }
      pendingAction = null;
      stopGrantedPoll();
      appStateSub?.remove();
      appStateSub = null;
      action();
    })();
  }, POLL_INTERVAL_MS);
}

/** 用户从系统授权页返回且权限已生效后，自动执行这个动作。 */
export function runWhenStoragePermissionGranted(action: PendingAction): void {
  pendingAction = action;
  if (!appStateSub) {
    appStateSub = AppState.addEventListener('change', onAppStateChange);
  }
  startGrantedPoll();
}

async function onAppStateChange(state: AppStateStatus): Promise<void> {
  if (state !== 'active' || !pendingAction) {
    return;
  }
  if (!(await isGrantedSilently())) {
    // 用户没打开开关就返回：保留待续动作，轮询/下次回前台仍会再查。
    return;
  }
  const action = pendingAction;
  pendingAction = null;
  stopGrantedPoll();
  appStateSub?.remove();
  appStateSub = null;
  action();
}

/** 仅供测试：清掉待续动作、监听与轮询。 */
export function __resetStoragePermissionPending(): void {
  pendingAction = null;
  stopGrantedPoll();
  appStateSub?.remove();
  appStateSub = null;
}
