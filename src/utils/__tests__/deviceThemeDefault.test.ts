import {
  ANDROID_15_API,
  freshInstallThemeStyle,
  isAndroid15OrAbove,
  type PlatformLike,
} from '../deviceThemeDefault';

const at = (os: string, version: unknown): PlatformLike => ({
  OS: os,
  Version: version,
});

describe('全新安装默认界面风格（2026-11-15：一律 MIUIX 磨砂）', () => {
  it('Android 15 = API 35', () => {
    expect(ANDROID_15_API).toBe(35);
  });

  it.each([30, 33, 34, 35, 36, 40])(
    'Android API %i 都默认 MIUIX（不再是高版本默认液态玻璃）',
    api => {
      expect(freshInstallThemeStyle(at('android', api))).toBe('rounded');
    },
  );

  it.each([undefined, '', 'abc', NaN, 0, -1])(
    '版本号读不到（%p）仍是 MIUIX',
    version => {
      expect(freshInstallThemeStyle(at('android', version))).toBe('rounded');
    },
  );

  it('字符串型 API level 结果一致', () => {
    expect(freshInstallThemeStyle(at('android', '35'))).toBe('rounded');
    expect(freshInstallThemeStyle(at('android', '34'))).toBe('rounded');
  });

  it('非 Android 同样是 MIUIX', () => {
    expect(freshInstallThemeStyle(at('ios', '18.0'))).toBe('rounded');
  });

  it('默认策略完全不受设备版本影响', () => {
    expect(freshInstallThemeStyle(at('android', '35'))).toBe(
      freshInstallThemeStyle(at('android', '30')),
    );
  });

  it('不传参时读真实 Platform，返回合法值', () => {
    expect(['liquid-glass', 'rounded', 'standard']).toContain(
      freshInstallThemeStyle(),
    );
  });
});

describe('设备能力探测工具（保留，但已不参与默认策略）', () => {
  it.each([35, 36, 40])('Android API %i 判定为 15 及以上', api => {
    expect(isAndroid15OrAbove(at('android', api))).toBe(true);
  });

  it.each([undefined, '', 'abc', NaN, 0, -1, 33, 34])(
    'Android 版本 %p 判定为否',
    version => {
      expect(isAndroid15OrAbove(at('android', version))).toBe(false);
    },
  );

  it('非 Android 恒为 false', () => {
    expect(isAndroid15OrAbove(at('ios', '18.0'))).toBe(false);
  });
});
