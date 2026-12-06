/**
 * 「检查更新」的真实链路：自动访问官网 → 找到安装包直链 → 把 APK 下到手机。
 *
 * ## 官网需要提供什么（两种任选，第一种最稳）
 *
 * 1) 在官网根目录放 `download.json`（推荐）：
 *    {
 *      "version": "1.2.3",              // 可选，用于判断是否已是最新
 *      "apkUrl": "https://xxx/xxx.apk", // 必填，123 云盘**直链**
 *      "size": 123456789,               // 可选，用于断点/复用校验
 *      "notes": "更新说明"              // 可选
 *    }
 *
 * 2) 改首页现有的下载区，任选一处（优先级从高到低）：
 *      - <a href="https://xxx/xxx.apk">…</a>  ← 把「Android 安装包」那条的 href 换掉
 *      - JSON-LD 里的 "downloadUrl"（官网现在就有，配 "softwareVersion" 做版本比对）
 *      - <a data-apk-url="https://xxx/xxx.apk" data-version="1.2.3"> 明确标记
 *      - <meta name="ondevice-kit:apk-url" content="https://xxx/xxx.apk">
 *    页面里任何一处出现 .apk 直链也能被认出来。
 *
 * ⚠️ 必须是「直链」：下载下来就是 APK 字节。123 云盘的**分享页**
 *    （/s/xxx 那种）下下来是 HTML，这里会靠 APK 魔数识别并明确报错，
 *    不会把网页伪装成安装包交给用户。
 *
 * ## 安全边界
 * 官网自身是 https 且是我们自己的域名，因此把它给出的链接当作可信来源，
 * 但仍然挡掉非 https、内网/裸 IP、控制字符、过长 URL，且在下载完成后
 * 校验「文件确实是 APK」。链接指向任意公网 CDN 都可以，用户以后换服务商
 * 不用改 App。
 */
import * as RNFS from '@dr.pogodin/react-native-fs';
import DeviceInfo from 'react-native-device-info';

import {compareVersions} from './appUpdate';
import {
  hasCompleteDownload,
  removePartialDownload,
  withDownloadLock,
} from './downloads/downloadGuard';

/**
 * 官网（2026-11-10 换成新站）。
 * 关于页、设置页「打开官网」和「检查更新」都从这里取，换域名只改这两行。
 * 注意：/download.json 等下载入口在新站上还没配置好，当前「检查更新」会
 * 正常给出「官网尚未配置安装包直链」的提示，等网页侧配好即自动生效。
 */
export const OFFICIAL_SITE_URL = 'https://ondevkit-10h3s3oe.maozi.io/';
export const OFFICIAL_SITE_ORIGIN = 'https://ondevkit-10h3s3oe.maozi.io';
export const UPDATE_MANIFEST_URL = `${OFFICIAL_SITE_ORIGIN}/download.json`;

const REQUEST_TIMEOUT_MS = 8000;
const MIN_APK_BYTES = 1024 * 1024;
const MAX_URL_LENGTH = 2048;
/** 123 云盘等直链常带防盗链，补一个正常浏览器 UA + 官网 Referer */
const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

// eslint-disable-next-line no-control-regex
const ILLEGAL_URL_CHARS = /[\s\u0000-\u001F\u007F\u2028\u2029]/;
const IPV4_LITERAL = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const PRIVATE_HOST_SUFFIXES = ['.local', '.internal', '.lan', '.home.arpa'];

export interface SiteDownloadInfo {
  apkUrl: string;
  /** 官网声明的版本号；没有就不做新旧比较，用户主动点更新就直接下 */
  version?: string;
  size?: number;
  notes?: string;
  /** true = 看起来是可直接下载的 APK；false = 分享页 / 仓库页，不是直链 */
  direct: boolean;
  source: 'manifest' | 'jsonld' | 'data-attr' | 'meta' | 'anchor' | 'apk-link';
}

export type OfficialUpdateResult =
  | {status: 'ready'; info: SiteDownloadInfo; currentVersion: string}
  | {
      status: 'latest';
      currentVersion: string;
      latestVersion: string;
      info: SiteDownloadInfo;
    }
  | {
      status: 'no-apk-link';
      currentVersion: string;
      candidateUrl?: string;
      reason?: string;
    }
  | {status: 'error'; currentVersion: string; error: string};

export type DownloadProgress = {
  bytesWritten: number;
  contentLength: number;
  /** 0~1；拿不到总长度时为 0 */
  ratio: number;
};

export class ApkDownloadError extends Error {
  readonly code: 'network' | 'http' | 'not-apk' | 'cancelled' | 'io';
  constructor(code: ApkDownloadError['code'], message: string) {
    super(message);
    this.name = 'ApkDownloadError';
    this.code = code;
  }
}

function hostOf(url: string): string {
  const withoutScheme = url.slice('https://'.length);
  const end = withoutScheme.search(/[/?#]/);
  const authority = end === -1 ? withoutScheme : withoutScheme.slice(0, end);
  const at = authority.lastIndexOf('@');
  const hostAndPort = at === -1 ? authority : authority.slice(at + 1);
  if (hostAndPort.startsWith('[')) {
    return '';
  }
  const colon = hostAndPort.indexOf(':');
  return (colon === -1 ? hostAndPort : hostAndPort.slice(0, colon)).toLowerCase();
}

/** 下载链接白名单：只放行公网 https，挡住内网探测与非图片协议走私。 */
export function isSafeDownloadUrl(src: unknown): src is string {
  if (typeof src !== 'string') {
    return false;
  }
  const url = src.trim();
  if (!url || url.length > MAX_URL_LENGTH || ILLEGAL_URL_CHARS.test(url)) {
    return false;
  }
  if (!/^https:\/\//i.test(url)) {
    return false;
  }
  const host = hostOf(url);
  if (!host || !host.includes('.') || host === 'localhost') {
    return false;
  }
  if (IPV4_LITERAL.test(host)) {
    return false;
  }
  return !PRIVATE_HOST_SUFFIXES.some(suffix => host.endsWith(suffix));
}

/** HTML 属性值里的实体解码（下载直链常带 & 与 = ，被写成 &amp;） */
function decodeEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

/** 相对地址按官网 origin 补全；顺便过滤掉协议走私。 */
function absolutize(href: string, base: string): string {
  const raw = decodeEntities(href.trim());
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  if (raw.startsWith('//')) {
    return `https:${raw}`;
  }
  if (raw.startsWith('/')) {
    return `${base}${raw}`;
  }
  return `${base}/${raw}`;
}

/**
 * 判断是不是「下下来就是 APK」的直链。
 * 123 云盘分享页（/s/xxx）、GitHub 仓库页、普通落地页都不算。
 */
function looksLikeApkDirectLink(url: string): boolean {
  if (!isSafeDownloadUrl(url)) {
    return false;
  }
  const host = hostOf(url);
  const path = url.slice('https://'.length).replace(/^[^/]*/, '').split(/[?#]/)[0];
  if (path.toLowerCase().endsWith('.apk')) {
    return true;
  }
  // 123 云盘的下载域名（直链域名会变，用 123 + pan/cloud/download 组合识别）
  const is123 =
    /123/.test(host) && /(pan|cloud|cdn|download|file)/.test(host);
  if (is123 && !/(^|\/)s\//.test(path)) {
    return true;
  }
  // 换别的 CDN 时直链未必以 .apk 结尾，放行典型的下载端点路径；
  // 真下了 HTML 也会被后面的 APK 魔数校验拦住，不会伪装成安装包。
  if (/(^|\/)(download|dl|file|get)\//i.test(path)) {
    return true;
  }
  // GitHub release 资产：/releases/download/xxx.apk 已被上面的 .apk 覆盖
  return false;
}

function readAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  );
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : undefined;
}

/** 解析 download.json；不是 JSON 就返回 null（官网可能是 SPA fallback 返回 HTML） */
export function parseUpdateManifest(text: string): SiteDownloadInfo | null {
  if (!text || !text.trim().startsWith('{')) {
    return null;
  }
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const apkUrl = typeof json.apkUrl === 'string' ? json.apkUrl.trim() : '';
    if (!isSafeDownloadUrl(apkUrl)) {
      return null;
    }
    const version =
      typeof json.version === 'string' ? json.version.trim() : undefined;
    const size =
      typeof json.size === 'number' && Number.isFinite(json.size)
        ? json.size
        : undefined;
    const notes =
      typeof json.notes === 'string' ? json.notes.trim() : undefined;
    return {
      apkUrl,
      version,
      size,
      notes,
      direct: looksLikeApkDirectLink(apkUrl),
      source: 'manifest',
    };
  } catch {
    return null;
  }
}

/**
 * 从官网 HTML 里找安装包入口。优先级：
 *   data-apk-url / data-download="apk" > meta > 下载语义的 <a> > 任意 .apk 链接
 * 返回值可能是 direct:false（网页还没改成直链），由 UI 提示并给打开官网的入口。
 */
export function parseOfficialSiteHtml(
  html: string,
  base = OFFICIAL_SITE_ORIGIN,
): SiteDownloadInfo | null {
  if (!html || typeof html !== 'string') {
    return null;
  }

  // ① meta 标记（最不容易误判）
  const metaRe =
    /<meta\b([^>]*\bname\s*=\s*["']?(?:ondevice-kit:apk-url|apk-url|download-url)["']?[^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRe.exec(html))) {
    const raw = readAttr(match[1], 'content');
    if (!raw) {
      continue;
    }
    const apkUrl = absolutize(raw, base);
    if (!isSafeDownloadUrl(apkUrl)) {
      continue;
    }
    const versionRaw = readAttr(match[1], 'data-version');
    return {
      apkUrl,
      version: versionRaw,
      direct: looksLikeApkDirectLink(apkUrl),
      source: 'meta',
    };
  }

  const anchors: Array<{attrs: string; text: string; context: string}> = [];
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  while ((match = anchorRe.exec(html))) {
    // 官网把标题写在 <b> 里（「Android 安装包」），<a> 内只剩「侧载安装…」。
    // 取锚点前 220 字符的纯文本作为上下文，才能认出这个下载区。
    const before = html.slice(Math.max(0, match.index - 220), match.index);
    anchors.push({
      attrs: match[1],
      text: match[2].replace(/<[^>]*>/g, ' '),
      context: before.replace(/<[^>]*>/g, ' '),
    });
  }

  // ② 显式的 data-apk-url / data-download 标记
  for (const a of anchors) {
    const raw = readAttr(a.attrs, 'data-apk-url');
    if (!raw) {
      continue;
    }
    const apkUrl = absolutize(raw, base);
    if (!isSafeDownloadUrl(apkUrl)) {
      continue;
    }
    return {
      apkUrl,
      version: readAttr(a.attrs, 'data-version'),
      direct: looksLikeApkDirectLink(apkUrl),
      source: 'data-attr',
    };
  }

  // ③ 页面里任意 .apk 直链（即使不是 <a>，例如 data-url / JS 常量里的）
  const apkLinkRe = /https:\/\/[^\s"'<>\\]+\.apk(?:\?[^\s"'<>\\]*)?/gi;
  const apkLink = apkLinkRe.exec(html)?.[0];
  if (apkLink && isSafeDownloadUrl(apkLink)) {
    return {
      apkUrl: decodeEntities(apkLink),
      direct: true,
      source: 'apk-link',
    };
  }

  // ④ 结构化数据 JSON-LD：官网现状就是 SoftwareApplication +
  //    downloadUrl / softwareVersion。用户只要把 downloadUrl 换成 123 直链即可。
  let fallback: SiteDownloadInfo | null = null;
  const ldRe =
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((match = ldRe.exec(html))) {
    try {
      const data = JSON.parse(match[1]) as Record<string, unknown>;
      const raw = typeof data.downloadUrl === 'string' ? data.downloadUrl : '';
      if (!raw) {
        continue;
      }
      const apkUrl = absolutize(raw, base);
      if (!isSafeDownloadUrl(apkUrl)) {
        continue;
      }
      const version =
        typeof data.softwareVersion === 'string'
          ? data.softwareVersion.trim()
          : undefined;
      const info: SiteDownloadInfo = {
        apkUrl,
        version,
        direct: looksLikeApkDirectLink(apkUrl),
        source: 'jsonld',
      };
      if (info.direct) {
        return info;
      }
      fallback ??= info;
    } catch {
      // 不是合法 JSON-LD，跳过
    }
  }

  // ⑤ 下载语义的 <a>：文本 / 紧贴的上文或属性含「安装包 / 下载 / download / apk」
  const downloadWord = /(安装包|下载|更新|download|apk|android)/i;
  for (const a of anchors) {
    const href = readAttr(a.attrs, 'href');
    if (!href) {
      continue;
    }
    const marked =
      downloadWord.test(a.text) ||
      downloadWord.test(a.context) ||
      /(data-download|download|apk)/i.test(a.attrs);
    if (!marked) {
      continue;
    }
    const url = absolutize(href, base);
    if (!isSafeDownloadUrl(url)) {
      continue;
    }
    const version = readAttr(a.attrs, 'data-version');
    const direct = looksLikeApkDirectLink(url);
    if (direct) {
      return {apkUrl: url, version, direct, source: 'anchor'};
    }
    // 记下第一个「有下载按钮但还不是直链」的候选，便于提示用户改网页
    fallback ??= {apkUrl: url, version, direct: false, source: 'anchor'};
  }
  return fallback;
}

async function fetchText(url: string, timeoutMs: number): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json, text/html;q=0.9, */*;q=0.8',
        'Cache-Control': 'no-cache',
        'User-Agent': BROWSER_UA,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return null;
    }
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 访问官网，取回安装包信息。manifest 与首页并行请求，manifest 优先。
 * 任何网络异常都不抛，统一返回 status:'error' 由 UI 兜底。
 */
export async function checkOfficialSiteUpdate(
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<OfficialUpdateResult> {
  const currentVersion = DeviceInfo.getVersion();
  const [manifestText, homeText] = await Promise.all([
    fetchText(UPDATE_MANIFEST_URL, timeoutMs),
    fetchText(OFFICIAL_SITE_URL, timeoutMs),
  ]);

  if (manifestText === null && homeText === null) {
    return {
      status: 'error',
      currentVersion,
      error: '无法访问官网，请检查网络',
    };
  }

  const info =
    (manifestText ? parseUpdateManifest(manifestText) : null) ??
    (homeText ? parseOfficialSiteHtml(homeText) : null);

  if (!info) {
    return {
      status: 'no-apk-link',
      currentVersion,
      reason: '官网还没有可识别的下载入口',
    };
  }
  if (!info.direct) {
    return {
      status: 'no-apk-link',
      currentVersion,
      candidateUrl: info.apkUrl,
      reason: '官网下载链接还不是 APK 直链（请把「Android 安装包」改成 123 云盘直链）',
    };
  }
  if (info.version && compareVersions(info.version, currentVersion) <= 0) {
    return {
      status: 'latest',
      currentVersion,
      latestVersion: info.version,
      info,
    };
  }
  return {status: 'ready', info, currentVersion};
}

/** 下载目标路径（公共 Download 目录，用户可在「文件管理 / 下载」里找到） */
export function apkDownloadPath(info: SiteDownloadInfo): string {
  const version = (info.version ?? 'latest').replace(/[^0-9A-Za-z._-]/g, '_');
  return `${RNFS.DownloadDirectoryPath}/OnDeviceKit-v${version}.apk`;
}

let activeCancel: (() => void) | null = null;

/** 取消当前正在进行的 APK 下载（进度弹窗的「取消」按钮调用） */
export function cancelActiveApkDownload(): void {
  activeCancel?.();
}

/**
 * 把 APK 下到手机。带 singleflight 防连点、进度回调、失败清理半成品、
 * 以及「下下来的到底是不是 APK」的魔数校验。
 */
export async function downloadOfficialApk(
  info: SiteDownloadInfo,
  onProgress?: (p: DownloadProgress) => void,
): Promise<string> {
  const path = apkDownloadPath(info);
  return withDownloadLock(`official-apk:${info.apkUrl}`, async () => {
    if (await hasCompleteDownload(path, info.size, MIN_APK_BYTES)) {
      onProgress?.({
        bytesWritten: info.size ?? MIN_APK_BYTES,
        contentLength: info.size ?? MIN_APK_BYTES,
        ratio: 1,
      });
      return path;
    }
    await removePartialDownload(path);

    let jobId = -1;
    let cancelled = false;
    let serverLength = 0;
    const headers: Record<string, string> = {
      'User-Agent': BROWSER_UA,
      Referer: `${OFFICIAL_SITE_ORIGIN}/`,
      Accept: 'application/vnd.android.package-archive, application/octet-stream, */*',
    };

    const task = RNFS.downloadFile({
      fromUrl: info.apkUrl,
      toFile: path,
      headers,
      connectionTimeout: 20000,
      readTimeout: 60000,
      progressDivider: 10,
      begin: res => {
        serverLength = Number(res.contentLength) || 0;
      },
      progress: res => {
        const total =
          Number(res.contentLength) || serverLength || info.size || 0;
        const written = Number(res.bytesWritten) || 0;
        onProgress?.({
          bytesWritten: written,
          contentLength: total,
          ratio: total > 0 ? Math.min(1, written / total) : 0,
        });
      },
    });
    jobId = task.jobId;
    activeCancel = () => {
      cancelled = true;
      try {
        RNFS.stopDownload(jobId);
      } catch {
        // 已经结束时 stopDownload 会抛，忽略
      }
    };

    let statusCode = 0;
    let bytesWritten = 0;
    try {
      const res = await task.promise;
      statusCode = Number(res.statusCode) || 0;
      bytesWritten = Number(res.bytesWritten) || 0;
    } catch (err) {
      await removePartialDownload(path);
      if (cancelled) {
        throw new ApkDownloadError('cancelled', '已取消下载');
      }
      throw new ApkDownloadError(
        'network',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      activeCancel = null;
    }

    if (cancelled || statusCode >= 400 || bytesWritten < MIN_APK_BYTES) {
      await removePartialDownload(path);
      if (cancelled) {
        throw new ApkDownloadError('cancelled', '已取消下载');
      }
      if (statusCode >= 400) {
        throw new ApkDownloadError('http', `下载失败（HTTP ${statusCode}）`);
      }
      throw new ApkDownloadError(
        'not-apk',
        `下载内容过小（${bytesWritten} 字节），链接可能不是直链`,
      );
    }

    // APK 本质是 zip：前两个字节必须是 'PK'。123 云盘分享页 / 风控页
    // 会下成 HTML，这一步能挡住「把网页当安装包」。
    try {
      const head = await RNFS.read(path, 2, 0, 'ascii');
      if (!String(head).startsWith('PK')) {
        await removePartialDownload(path);
        throw new ApkDownloadError(
          'not-apk',
          '下载到的不是安装包（链接可能是分享页或已过期），请到官网确认直链',
        );
      }
    } catch (err) {
      if (err instanceof ApkDownloadError) {
        throw err;
      }
      await removePartialDownload(path);
      throw new ApkDownloadError('io', '安装包校验失败');
    }

    onProgress?.({bytesWritten, contentLength: bytesWritten, ratio: 1});
    return path;
  });
}
