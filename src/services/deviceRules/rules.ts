import {Platform} from 'react-native';

import {parseDeviceRules} from './parse';
import {getRulesUrls} from './rulesUrls';
import {DeviceRules, Tier} from './types';

// Online fetch of `rules.<platform>.v2.json`. Returns null (→ bundled floor) on
// any failure: network error, non-2xx, parse throw, platform mismatch, or a
// parse that yields zero models across all tiers (an incompatible hosted JSON).
// Never throws.

// 单个 CDN 的超时。主域名在国内可能 TLS 直接被重置，也可能挂起到超时，
// 必须给它一个短预算才能及时轮到备用域名；三个源最坏约 12s。
// fetchRules 是 fire-and-forget 的后台升级，不阻塞启动。
const PER_SOURCE_TIMEOUT_MS = 4_000;
const TIERS: Tier[] = ['low', 'mid', 'high', 'flagship'];

const hasAnyModels = (rules: DeviceRules): boolean =>
  TIERS.some(tier => rules.tiers[tier].models.length > 0);

export async function fetchRules(
  appVersion: string,
  platform: 'ios' | 'android' = Platform.OS as 'ios' | 'android',
): Promise<DeviceRules | null> {
  for (const url of getRulesUrls(platform)) {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      PER_SOURCE_TIMEOUT_MS,
    );
    try {
      const response = await fetch(url, {signal: controller.signal});
      if (!response.ok) {
        continue; // 该 CDN 不可用，试下一个
      }
      const json = await response.json();
      const rules = parseDeviceRules(json, appVersion);
      if (rules.platform !== platform) {
        continue;
      }
      // A model-less doc (wrong tier shape, or every candidate gated out) parses
      // cleanly but resolves an empty list; fall to the bundled floor instead.
      if (!hasAnyModels(rules)) {
        continue;
      }
      return rules;
    } catch {
      // 网络错误 / 超时 / 解析失败：该 CDN 不可用，试下一个
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}
