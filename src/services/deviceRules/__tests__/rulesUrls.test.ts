import {getRulesUrl, getRulesUrls, RULES_CDN_BASES} from '../rulesUrls';

describe('getRulesUrl', () => {
  it.each([
    [
      'android',
      'https://cdn.jsdelivr.net/gh/a-ghorbani/pocketpal-device-rules@main/rules.android.v2.json',
    ],
    [
      'ios',
      'https://cdn.jsdelivr.net/gh/a-ghorbani/pocketpal-device-rules@main/rules.ios.v2.json',
    ],
  ] as const)('points %s at the v2 rules file', (platform, url) => {
    expect(getRulesUrl(platform)).toBe(url);
  });

  it('提供多个 jsDelivr 备用域名，首选仍排第一', () => {
    const urls = getRulesUrls('android');
    expect(urls).toHaveLength(RULES_CDN_BASES.length);
    expect(urls[0]).toBe(getRulesUrl('android'));
    expect(urls.every(u => u.endsWith('/rules.android.v2.json'))).toBe(true);
    // cdn.jsdelivr.net 在国内 TLS 被重置，必须存在可回退的备用域名
    expect(urls.slice(1).some(u => u.includes('fastly.jsdelivr.net'))).toBe(
      true,
    );
  });
});
