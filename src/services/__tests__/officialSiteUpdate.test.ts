import {
  OFFICIAL_SITE_URL,
  UPDATE_MANIFEST_URL,
  checkOfficialSiteUpdate,
  isSafeDownloadUrl,
  parseOfficialSiteHtml,
  parseUpdateManifest,
} from '../officialSiteUpdate';

/** 123 云盘直链（带签名参数），模拟用户改完网页后的样子 */
const APK_URL =
  'https://dl.123pan.com/OnDeviceKit-v1.2.0.apk?sign=abc%3D&t=1730000000';
const OLD_REPO_LINK = 'https://github.com/Camille-2010/OnDevice-Kit';

describe('isSafeDownloadUrl', () => {
  it('accepts public https urls', () => {
    expect(isSafeDownloadUrl(APK_URL)).toBe(true);
    expect(isSafeDownloadUrl('https://cdn.example.com/app.apk')).toBe(true);
  });

  it.each([
    'http://cdn.example.com/app.apk',
    'file:///sdcard/app.apk',
    'data:application/octet-stream;base64,AAAA',
    'javascript:alert(1)',
    'https://localhost/app.apk',
    'https://192.168.1.1/app.apk',
    'https://nas.local/app.apk',
    'https://cdn.example.com/app.apk\nX-Evil: 1',
    '',
  ])('rejects unsafe url: %s', url => {
    expect(isSafeDownloadUrl(url)).toBe(false);
  });
});

describe('parseUpdateManifest', () => {
  it('reads apkUrl / version / size / notes', () => {
    const info = parseUpdateManifest(
      JSON.stringify({
        version: '1.2.0',
        apkUrl: APK_URL,
        size: 88000000,
        notes: '修复若干问题',
      }),
    );
    expect(info).toMatchObject({
      apkUrl: APK_URL,
      version: '1.2.0',
      size: 88000000,
      notes: '修复若干问题',
      direct: true,
      source: 'manifest',
    });
  });

  it('ignores SPA fallback html, broken json and unsafe urls', () => {
    expect(parseUpdateManifest('<!doctype html><html>...</html>')).toBeNull();
    expect(parseUpdateManifest('{not json')).toBeNull();
    expect(
      parseUpdateManifest(JSON.stringify({apkUrl: 'http://x.com/a.apk'})),
    ).toBeNull();
  });

  it('flags a 123 share page as not a direct link', () => {
    const info = parseUpdateManifest(
      JSON.stringify({apkUrl: 'https://www.123pan.com/s/abc123'}),
    );
    expect(info?.direct).toBe(false);
  });

  it('accepts a CDN download endpoint that has no .apk suffix', () => {
    const info = parseUpdateManifest(
      JSON.stringify({
        apkUrl: 'https://cdn.example.com/download/OnDeviceKit?token=abc',
      }),
    );
    expect(info?.direct).toBe(true);
  });
});

describe('parseOfficialSiteHtml', () => {
  it('current site (repo link, not a direct link) is reported as non-direct', () => {
    const info = parseOfficialSiteHtml(
      `<a href="${OLD_REPO_LINK}">Android 安装包</a>`,
    );
    expect(info).toMatchObject({
      apkUrl: OLD_REPO_LINK,
      direct: false,
      source: 'anchor',
    });
  });

  it('prefers the explicit data-apk-url attribute', () => {
    const info = parseOfficialSiteHtml(`
      <a href="${OLD_REPO_LINK}">开源仓库</a>
      <a href="#" data-apk-url="${APK_URL.replace(/&/g, '&amp;')}" data-version="1.2.0">立即下载</a>
    `);
    expect(info).toMatchObject({
      apkUrl: APK_URL,
      version: '1.2.0',
      direct: true,
      source: 'data-attr',
    });
  });

  it('recognizes a plain .apk href in a download button', () => {
    const info = parseOfficialSiteHtml(
      `<a class="btn-download" href="${APK_URL.replace(/&/g, '&amp;')}">下载 APK</a>`,
    );
    expect(info).toMatchObject({apkUrl: APK_URL, direct: true});
  });

  it('recognizes meta apk-url', () => {
    const info = parseOfficialSiteHtml(
      `<meta name="ondevice-kit:apk-url" content="https://cdn.example.com/app.apk" data-version="2.0.0">`,
    );
    expect(info).toMatchObject({
      apkUrl: 'https://cdn.example.com/app.apk',
      version: '2.0.0',
      direct: true,
      source: 'meta',
    });
  });

  it('recognizes the real site layout where the title sits outside the <a>', () => {
    const info = parseOfficialSiteHtml(`
      <div><b>Android 安装包</b><span>
        <a href="${OLD_REPO_LINK}" target="_blank">侧载安装，无需应用商店</a>
      </span></div>
    `);
    expect(info).toMatchObject({
      apkUrl: OLD_REPO_LINK,
      direct: false,
      source: 'anchor',
    });
  });

  it('reads JSON-LD downloadUrl + softwareVersion (what the site has today)', () => {
    const info = parseOfficialSiteHtml(`<script type="application/ld+json">
      {"@type":"SoftwareApplication","downloadUrl":"${OLD_REPO_LINK}/releases","softwareVersion":"1.19.29"}
    </script>`);
    expect(info).toMatchObject({
      apkUrl: `${OLD_REPO_LINK}/releases`,
      version: '1.19.29',
      direct: false,
      source: 'jsonld',
    });
  });

  it('accepts a direct 123 link placed in JSON-LD (no .apk extension)', () => {
    const link = 'https://dl.123pan.com/get/abc123?sign=xyz';
    const info = parseOfficialSiteHtml(`<script type="application/ld+json">
      {"@type":"SoftwareApplication","downloadUrl":"${link}","softwareVersion":"1.2.0"}
    </script>`);
    expect(info).toMatchObject({
      apkUrl: link,
      version: '1.2.0',
      direct: true,
      source: 'jsonld',
    });
  });

  it('returns null when the page has no download entry', () => {
    expect(
      parseOfficialSiteHtml('<a href="https://example.com/about">关于</a>'),
    ).toBeNull();
  });
});

describe('checkOfficialSiteUpdate', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockFetch = (impl: (url: string) => any) => {
    globalThis.fetch = jest.fn((url: string) => impl(url)) as any;
  };
  const html = (body: string) => ({ok: true, status: 200, text: () => Promise.resolve(body)});
  const missing = {ok: false, status: 404, text: () => Promise.resolve('')};

  it('uses download.json when available and reports ready', async () => {
    mockFetch(url =>
      Promise.resolve(
        url === UPDATE_MANIFEST_URL
          ? html(JSON.stringify({version: '1.2.0', apkUrl: APK_URL}))
          : missing,
      ),
    );
    const result = await checkOfficialSiteUpdate();
    expect(result).toMatchObject({status: 'ready', currentVersion: '1.0.0'});
    if (result.status === 'ready') {
      expect(result.info.apkUrl).toBe(APK_URL);
    }
  });

  it('falls back to the home page direct link', async () => {
    mockFetch(url =>
      Promise.resolve(
        url === OFFICIAL_SITE_URL
          ? html(`<a href="${APK_URL}">Android 安装包</a>`)
          : missing,
      ),
    );
    expect(await checkOfficialSiteUpdate()).toMatchObject({status: 'ready'});
  });

  it('reports latest when the site version is not newer', async () => {
    mockFetch(url =>
      Promise.resolve(
        url === UPDATE_MANIFEST_URL
          ? html(JSON.stringify({version: '1.0.0', apkUrl: APK_URL}))
          : missing,
      ),
    );
    expect(await checkOfficialSiteUpdate()).toMatchObject({status: 'latest'});
  });

  it('explains that the site has no direct download link yet', async () => {
    mockFetch(url =>
      Promise.resolve(
        url === OFFICIAL_SITE_URL
          ? html(`<a href="${OLD_REPO_LINK}">Android 安装包</a>`)
          : missing,
      ),
    );
    expect(await checkOfficialSiteUpdate()).toMatchObject({
      status: 'no-apk-link',
      candidateUrl: OLD_REPO_LINK,
    });
  });

  it('returns error (never throws) when the site is unreachable', async () => {
    mockFetch(() => Promise.reject(new Error('network down')));
    expect(await checkOfficialSiteUpdate()).toMatchObject({status: 'error'});
  });
});
