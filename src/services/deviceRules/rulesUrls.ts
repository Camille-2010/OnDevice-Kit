import {Platform} from 'react-native';

/**
 * jsDelivr 的 GitHub CDN 有多个等价域名。国内实测（2026-11-09）：
 * `cdn.jsdelivr.net` 的 TCP 能连、但 TLS 握手被重置，在线规则更新会永远
 * 失败并回落到内置规则；`fastly` / `gcore` 两个备用域名都能正常返回规则 JSON。
 * 按顺序回退，主域名仍是首选（在不受干扰的网络里它最快）。
 */
export const RULES_CDN_BASES = [
  'https://cdn.jsdelivr.net/gh/a-ghorbani/pocketpal-device-rules@main',
  'https://fastly.jsdelivr.net/gh/a-ghorbani/pocketpal-device-rules@main',
  'https://gcore.jsdelivr.net/gh/a-ghorbani/pocketpal-device-rules@main',
] as const;

// The advisory rules repo serves one file per platform. iPadOS reports as
// 'ios', so the iOS rules file covers iPad too.
export const getRulesUrls = (
  platform: 'ios' | 'android' = Platform.OS as 'ios' | 'android',
): string[] =>
  RULES_CDN_BASES.map(base => `${base}/rules.${platform}.v2.json`);

/** 首选地址；在线拉取请用 getRulesUrls() 逐个回退。 */
export const getRulesUrl = (
  platform: 'ios' | 'android' = Platform.OS as 'ios' | 'android',
): string => getRulesUrls(platform)[0]!;
