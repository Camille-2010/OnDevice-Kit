import {TurboModuleRegistry} from 'react-native';
import cloudbaseSDK from '@cloudbase/js-sdk';

import {CLOUDBASE_ENV_ID, CLOUDBASE_REGION, CLOUDBASE_ACCESS_KEY} from '@env';

/**
 * 腾讯云开发 CloudBase（国内站）。
 *
 * 与 Supabase 那套并存但互不依赖：Supabase 未配置时是 null，
 * 这里同样「没配就是 null」，不会影响任何现有功能。
 *
 * ⚠️ 懒加载说明（重要）：
 * `@cloudbase/adapter-rn` 在模块加载时就会同步 `new MMKV()`，而 mmkv 是
 * 原生模块——若原生没链接，在 import 阶段就会把整个 App 带崩。
 * 因此 adapter 的 import 与 init 全部推迟到 `ensureCloudBase()`（首次真正
 * 用到时才执行）。这样即使不重新打包 APK 也能安全推送，不会启动即崩。
 *
 * 账号体系提醒：国内站 / 国际站账号、环境、API Key 完全不互通。
 * 这里固定按国内站（cloud.tencent.com）走，region 默认 ap-shanghai。
 */

/** 三个配置项齐全才算可用：环境 ID 与 Publishable Key 缺一不可。 */
export const isCloudBaseConfigured = !!(
  CLOUDBASE_ENV_ID && CLOUDBASE_ACCESS_KEY
);

/**
 * 原生 MMKV 是否真的链接进了当前 APK。
 *
 * ⚠️ 为什么必须先探测（2026-11-05 修复红屏）：
 * `@cloudbase/adapter-rn` 在**模块顶层**就 `new MMKV()`。如果装的是没链接
 * mmkv 原生模块的旧包（当前 1.19.27-HOTRELOAD 就是），`await import()` 触发
 * 模块初始化时抛的错**绕过**了这里的 try/catch —— RN 会把它当 Uncaught Error
 * 弹红屏（实测：`Failed to create a new MMKV instance: react-native-mmkv 3.x.x
 * requires TurboModules`）。所以探测必须放在 import **之前**：没有原生模块
 * 就根本不去 require 那个包，链路直接降级为「不可用」。
 *
 * `get`（而非 getEnforcing）拿不到时返回 null，不会抛。
 */
const hasMmkvNative = (): boolean => {
  try {
    return !!TurboModuleRegistry.get('MmkvCxx');
  } catch {
    return false;
  }
};

/** 国内站默认地域 */
export const CLOUDBASE_DEFAULT_REGION = 'ap-shanghai';

// ---- 懒加载实例：顶层绝不触碰原生模块 ----
let _cloudbase: any = null;
let _ensuring: Promise<any | null> | null = null;

/**
 * 首次真正用到 CloudBase 时才加载 adapter-rn 并 init。
 * 重复调用返回同一个 Promise（幂等）。原生模块缺失 / 配置错误时不会把异常
 * 抛到调用栈外，而是把 `_cloudbase` 置 null，由调用方降级处理（ping 报 init_failed）。
 */
export async function ensureCloudBase(): Promise<any | null> {
  if (_ensuring) {
    return _ensuring;
  }
  _ensuring = (async () => {
    if (!isCloudBaseConfigured) {
      return null;
    }
    // 原生 mmkv 不在这个包里 → 直接放弃，别去 import adapter（顶层 new MMKV
    // 会抛，且该异常会以 Uncaught Error 弹红屏，见 hasMmkvNative 注释）。
    if (!hasMmkvNative()) {
      console.warn(
        '[CloudBase] 原生 mmkv 未链接，跳过初始化（需重新打包 APK 才能启用）',
      );
      _cloudbase = null;
      return null;
    }
    try {
      const {default: adapter} = await import('@cloudbase/adapter-rn');
      // adapter 是动态 import 的，TS 只能推断成 unknown；
      // 运行时它就是 useAdapters 要的 CloudbaseAdapter，这里显式断言。
      cloudbaseSDK.useAdapters(adapter as any);
      _cloudbase = cloudbaseSDK.init({
        env: CLOUDBASE_ENV_ID,
        region: CLOUDBASE_REGION || CLOUDBASE_DEFAULT_REGION,
        // Publishable Key：控制台「API Key 配置」里生成的客户端密钥（可公开）
        accessKey: CLOUDBASE_ACCESS_KEY,
      });
    } catch (e) {
      console.warn('[CloudBase] init failed (原生模块缺失或配置错误):', e);
      _cloudbase = null;
      // 不缓存失败结果：偶发错误（adapter 加载竞争等）下次调用还能重试，
      // 否则一次失败会让本次进程内所有云端功能永久不可用。
      _ensuring = null;
    }
    return _cloudbase;
  })();
  return _ensuring;
}

/** 取已初始化的实例；未初始化 / 失败返回 null。 */
export function getCloudBase(): any | null {
  return _cloudbase;
}

/**
 * 便捷封装：业务函数直接用。先 ensure 再返回实例；未配置 / 初始化失败都返回 null。
 */
export async function requireCloudBase(): Promise<any | null> {
  if (!isCloudBaseConfigured) {
    return null;
  }
  await ensureCloudBase();
  return _cloudbase;
}

export type CloudBasePingResult = {
  configured: boolean;
  ok: boolean;
  /** 未配置时给出缺哪一项，避免只知道「没通」 */
  missing?: string[];
  env?: string;
  region?: string;
  /** 匿名态 = 链路通但还没登录；logged_in = 已有登录态 */
  loginState?: 'anonymous' | 'logged_in';
  error?: string;
};

/**
 * 连通性自检。
 *
 * 用 `auth().getLoginState()` 做探针：它一定会走一次网络，
 * 但未登录时正常返回 null（不报错），所以能干净地区分
 * 「网络/配置有问题」和「只是还没登录」。
 *
 * 即便原生 mmkv 没链接（init 失败），这里也只会返回 ok:false，不会崩。
 */
export async function pingCloudBase(): Promise<CloudBasePingResult> {
  const missing: string[] = [];
  if (!CLOUDBASE_ENV_ID) {
    missing.push('CLOUDBASE_ENV_ID');
  }
  if (!CLOUDBASE_ACCESS_KEY) {
    missing.push('CLOUDBASE_ACCESS_KEY');
  }

  if (!isCloudBaseConfigured) {
    return {configured: false, ok: false, missing};
  }

  await ensureCloudBase();
  if (!_cloudbase) {
    return {
      configured: true,
      ok: false,
      env: CLOUDBASE_ENV_ID,
      region: CLOUDBASE_REGION || CLOUDBASE_DEFAULT_REGION,
      // 区分「原生模块没打进包」和「配置/网络错误」：前者只能重新打包解决，
      // 后者通常是环境 ID / Key 写错。
      error: hasMmkvNative() ? 'init_failed' : 'native_missing',
    };
  }

  const env = CLOUDBASE_ENV_ID;
  const region = CLOUDBASE_REGION || CLOUDBASE_DEFAULT_REGION;

  try {
    // 自检也必须有时限：`getLoginState` 在弱网/被墙时会挂很久，
    // About 页的按钮就会一直转圈（点完没有任何反馈）。
    const state = await Promise.race([
      _cloudbase.auth().getLoginState(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('连接超时')), 8_000),
      ),
    ]);
    return {
      configured: true,
      ok: true,
      env,
      region,
      loginState: state ? 'logged_in' : 'anonymous',
    };
  } catch (error: any) {
    return {
      configured: true,
      ok: false,
      env,
      region,
      error: error?.message ?? error?.code ?? 'request_failed',
    };
  }
}

export default getCloudBase;
