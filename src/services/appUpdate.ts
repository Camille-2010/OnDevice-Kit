import DeviceInfo from 'react-native-device-info';

/**
 * 「检测更新」—— 直接读 GitHub Releases 的 latest。
 *
 * 应用没有自建更新服务器，所以以仓库最新 release 的 tag 作为最新版本号。
 * 只做「比较 + 提示」，不做静默下载安装（安装仍走用户自己去 Release 页下载）。
 *
 * ⚠️ GitHub 未登录的 API 限流是 60 次/小时/IP，够用；失败一律降级成
 * status: 'error'，由调用方提示「稍后再试」，不抛异常、不阻塞 UI。
 */
export const APP_REPO = 'Camille-2010/OnDevice-Kit';
export const APP_REPO_URL = `https://github.com/${APP_REPO}`;
export const APP_RELEASES_URL = `https://github.com/${APP_REPO}/releases`;
const LATEST_RELEASE_API = `https://api.github.com/repos/${APP_REPO}/releases/latest`;

export interface UpdateCheckResult {
  status: 'latest' | 'available' | 'no-release' | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  error?: string;
}

/**
 * 语义化版本比较：a > b 返回 1，相等 0，a < b 返回 -1。
 * 忽略前缀 `v`、预发布后缀（`-beta.1`）与构建号（`+12`）；缺位的段按 0 补。
 */
export const compareVersions = (a: string, b: string): number => {
  const parse = (raw: string): number[] =>
    String(raw)
      .trim()
      .replace(/^v/i, '')
      .split(/[-+]/)[0]
      .split('.')
      .map(part => {
        const n = parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });

  const left = parse(a);
  const right = parse(b);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    if (l > r) {
      return 1;
    }
    if (l < r) {
      return -1;
    }
  }
  return 0;
};

/**
 * 拉取最新 release 并与本机版本比较。
 * @param timeoutMs 超时（默认 8s，弱网下不至于一直转圈）
 */
export const checkForAppUpdate = async (
  timeoutMs = 8000,
): Promise<UpdateCheckResult> => {
  const currentVersion = DeviceInfo.getVersion();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(LATEST_RELEASE_API, {
      headers: {Accept: 'application/vnd.github+json'},
      signal: controller.signal,
    });

    // 仓库还没发过 release 时 GitHub 返回 404 —— 不是错误，按「无更新信息」处理
    if (res.status === 404) {
      return {status: 'no-release', currentVersion};
    }
    if (!res.ok) {
      return {
        status: 'error',
        currentVersion,
        error: `HTTP ${res.status}`,
      };
    }

    const json: any = await res.json();
    const tag = String(json?.tag_name ?? '').trim();
    if (!tag) {
      return {status: 'no-release', currentVersion};
    }

    const latestVersion = tag.replace(/^v/i, '');
    return {
      status:
        compareVersions(latestVersion, currentVersion) > 0
          ? 'available'
          : 'latest',
      currentVersion,
      latestVersion,
      releaseUrl: String(json?.html_url ?? APP_RELEASES_URL),
    };
  } catch (error) {
    return {
      status: 'error',
      currentVersion,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
};
