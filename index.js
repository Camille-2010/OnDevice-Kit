/**
 * @format
 */

// Hermes/React Native ship no URL; it must exist before the app graph loads.
import 'react-native-url-polyfill/auto';
// 系统 CSPRNG（crypto.getRandomValues）。会话 id / 提示注入 nonce 用它生成，
// 比 Math.random 更适合作为不可预测的标识。必须在应用图加载前装上。
import 'react-native-get-random-values';

import {AppRegistry, LogBox} from 'react-native';

// Silence LogBox in E2E builds so the in-app warning toast doesn't cover
// chat-bottom controls Appium needs. Left active otherwise so warnings
// surface during development.
if (__E2E__) {
  LogBox.ignoreAllLogs(true);
}

// 开发时屏蔽与测试机无关的噪音警告：这台测试机没有 Google Play，
// 应用内购（IAP）必然初始化失败，弹窗会盖住底部胶囊栏、妨碍点按调试。
// 只忽略这一条，其它警告照常显示。
if (__DEV__) {
  LogBox.ignoreLogs([
    '[RN-IAP] Failed to initialize IAP connection',
    'Failed to initialize billing connection',
  ]);
}

// 运行时构建标记。前几轮反复出现「改了和没改一样」，本质是热重载没落到
// 验收机；重启 App 后在 logcat 里 grep `[BUILD]` 即可一锤定音地确认手机
// 当前跑的是哪一份 JS bundle。不参与任何 UI / 动画逻辑。
if (__DEV__) {
  console.log('[BUILD] MOTION-V6 2026-11-05 scene-only-transition');
}

import App from './App';
import {name as appName} from './app.json';
import {initializeJPush} from './src/services/push/jpush';
import {pingCloudBase} from './src/services/cloudbase';

// 极光推送：启动时初始化并申请通知权限（失败不阻塞 App）
initializeJPush().catch(() => {});

// 腾讯云开发 CloudBase：启动时做一次连通性自检，结果打到 logcat，
// 便于区分「没配置 / 网络不通 / 只是还没登录」。失败不阻塞 App。
pingCloudBase()
  .then(result => console.log('[CloudBase] health check:', result))
  .catch(() => {});

AppRegistry.registerComponent(appName, () => App);
