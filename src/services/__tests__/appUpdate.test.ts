import {checkForAppUpdate, compareVersions} from '../appUpdate';

describe('compareVersions', () => {
  it('compares numeric segments, not strings', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.9.9', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
  });

  it('ignores a leading v and prerelease/build suffixes', () => {
    expect(compareVersions('v1.2.0', '1.2.0')).toBe(0);
    expect(compareVersions('1.2.0-beta.1', '1.2.0')).toBe(0);
    expect(compareVersions('1.2.0+42', '1.2.0')).toBe(0);
  });

  it('pads missing segments with zero', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1.2.1', '1.2')).toBe(1);
  });
});

describe('checkForAppUpdate', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const mockFetch = (impl: (url: string) => any) => {
    global.fetch = jest.fn((url: string) => impl(url)) as any;
  };

  it('reports "available" when the latest release tag is newer', async () => {
    mockFetch(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            tag_name: 'v1.2.0',
            html_url: 'https://example.test/release',
          }),
      }),
    );

    const result = await checkForAppUpdate();

    // 测试环境里 DeviceInfo.getVersion() 固定为 1.0.0
    expect(result.status).toBe('available');
    expect(result.currentVersion).toBe('1.0.0');
    expect(result.latestVersion).toBe('1.2.0');
    expect(result.releaseUrl).toBe('https://example.test/release');
  });

  it('reports "latest" when the tag is the same or older', async () => {
    mockFetch(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({tag_name: 'v1.0.0'}),
      }),
    );

    await expect(checkForAppUpdate()).resolves.toMatchObject({
      status: 'latest',
      latestVersion: '1.0.0',
    });
  });

  it('treats a 404 (no releases yet) as "no-release", not an error', async () => {
    mockFetch(() => Promise.resolve({ok: false, status: 404}));

    await expect(checkForAppUpdate()).resolves.toMatchObject({
      status: 'no-release',
    });
  });

  it('degrades to "error" instead of throwing on network failure', async () => {
    mockFetch(() => Promise.reject(new Error('boom')));

    const result = await checkForAppUpdate();

    expect(result.status).toBe('error');
    expect(result.error).toBe('boom');
  });
});
