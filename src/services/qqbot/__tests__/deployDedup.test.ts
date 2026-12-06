/**
 * 防重复下载机制的验证：
 *  1. 同一资源并发下载只发一次请求（downloadGuard singleflight）
 *  2. 已有完整且哈希匹配的文件直接复用，不再下载
 *  3. 大小够但哈希不匹配 → 删掉重下（坏文件不复用）
 *  4. 端到端部署并发只跑一次（deploy singleflight）
 */
import * as RNFS from '@dr.pogodin/react-native-fs';

import {
  DeployError,
  checkResources,
  deployQqRuntime,
  downloadResource,
  hasCompleteBytes,
  isDeploying,
  orderedUrls,
  resourcePath,
  verifyResource,
} from '../deploy';
import {__resetDownloadLocks} from '../../downloads/downloadGuard';

jest.mock('@dr.pogodin/react-native-fs', () => ({
  DocumentDirectoryPath: '/data/user/0/test/files',
  DownloadDirectoryPath: '/sdcard/Download',
  hash: jest.fn(),
  read: jest.fn(),
  downloadFile: jest.fn(),
  stat: jest.fn(),
  exists: jest.fn(),
  unlink: jest.fn(),
  mkdir: jest.fn(),
  copyFile: jest.fn(),
}));

jest.mock('../native', () => ({
  getQqRuntimeInfo: jest.fn(),
  extractQqRootfs: jest.fn(),
  execQq: jest.fn(),
}));

const rootfsSpec = {
  expectedBytes: 29936675,
  minBytes: 20 * 1024 * 1024,
  sha256: 'a91d5a93010193712d346d761372b7c9db6dfcf093893161c64ca107f05914f2',
};

// 2026-12-05：NapCat 离线包固定到 v1.1.0 并加了 SHA-256（原先无哈希、按大小判定）
const napcatSpec = {
  expectedBytes: 64676268,
  sha256: '1ee436f5d501a8e01c267e47a37ef8e528338b45479df1c5a0eeb2c0aedce5c6',
};

beforeEach(() => {
  jest.clearAllMocks();
  __resetDownloadLocks();
  (RNFS.stat as jest.Mock).mockResolvedValue({size: 0});
  (RNFS.exists as jest.Mock).mockResolvedValue(false);
  (RNFS.unlink as jest.Mock).mockResolvedValue(undefined);
  (RNFS.mkdir as jest.Mock).mockResolvedValue(undefined);
  (RNFS.copyFile as jest.Mock).mockResolvedValue(undefined);
  (RNFS.hash as jest.Mock).mockResolvedValue(rootfsSpec.sha256);
  (RNFS.read as jest.Mock).mockResolvedValue('H4sI'); // gzip 魔数
});

describe('checkResources 坏包识别', () => {
  it('字节数够但哈希不匹配的资源标为未就绪 + mismatch（触发单独重新下载）', async () => {
    // rootfs 字节数够，但哈希坏；qqDeb / napcat 给足够大小 + 正确哈希。
    (RNFS.stat as jest.Mock).mockImplementation((p: string) => {
      if (p.includes('linuxqq')) return Promise.resolve({size: 207538924});
      if (p.includes('qqbot-termux-repo')) return Promise.resolve({size: napcatSpec.expectedBytes});
      return Promise.resolve({size: rootfsSpec.expectedBytes});
    });
    (RNFS.hash as jest.Mock).mockImplementation((p: string) => {
      if (p.includes('linuxqq')) {
        return Promise.resolve(
          '181b895cb573548e396e54bb0548cca92ffdc1b1a4b018fa4551bb062385fdca',
        );
      }
      if (p.includes('qqbot-termux-repo')) return Promise.resolve(napcatSpec.sha256);
      return Promise.resolve('deadbeef'); // rootfs 哈希坏
    });
    const list = await checkResources();
    const rootfs = list.find(r => r.key === 'rootfs')!;
    expect(rootfs.ready).toBe(false);
    expect(rootfs.verdict).toBe('mismatch');
    // 其余两个应正常就绪
    expect(list.find(r => r.key === 'qqDeb')!.ready).toBe(true);
    expect(list.find(r => r.key === 'napcatPack')!.ready).toBe(true);
  });
});

describe('verifyResource 内容校验', () => {
  it('哈希匹配返回 ok', async () => {
    (RNFS.hash as jest.Mock).mockResolvedValue(rootfsSpec.sha256.toUpperCase());
    await expect(verifyResource('rootfs', '/sdcard/Download/x.tar.gz')).resolves.toBe('ok');
  });

  it('哈希不匹配返回 mismatch', async () => {
    (RNFS.hash as jest.Mock).mockResolvedValue('deadbeef');
    await expect(verifyResource('rootfs', '/sdcard/Download/x.tar.gz')).resolves.toBe('mismatch');
  });

  it('NapCat 包现在走 SHA-256：哈希对就 ok，不再依赖大小', async () => {
    // 2026-12-05 安全加固：固定到 v1.1.0 + 哈希。大小不符但哈希对也算 ok。
    (RNFS.stat as jest.Mock).mockResolvedValue({size: 1});
    (RNFS.hash as jest.Mock).mockResolvedValue(napcatSpec.sha256.toUpperCase());
    await expect(verifyResource('napcatPack', '/sdcard/Download/p.tar.gz')).resolves.toBe('ok');
  });

  it('NapCat 包大小够但哈希不匹配 → mismatch（被替换/劫持的包必须重下）', async () => {
    (RNFS.stat as jest.Mock).mockResolvedValue({size: napcatSpec.expectedBytes});
    (RNFS.read as jest.Mock).mockResolvedValue('H4sI'); // 连 gzip 魔数都伪装了也没用
    (RNFS.hash as jest.Mock).mockResolvedValue('deadbeef');
    await expect(verifyResource('napcatPack', '/sdcard/Download/p.tar.gz')).resolves.toBe(
      'mismatch',
    );
  });

  it('hash API 抛错时退回大小判定，不阻断', async () => {
    (RNFS.hash as jest.Mock).mockRejectedValue(new Error('no hash'));
    (RNFS.stat as jest.Mock).mockResolvedValue({size: rootfsSpec.expectedBytes});
    await expect(verifyResource('rootfs', '/sdcard/Download/x.tar.gz')).resolves.toBe('ok');
  });
});

describe('downloadResource 防重复下载', () => {
  it('并发调用同一资源只触发一次 downloadFile', async () => {
    (RNFS.stat as jest.Mock).mockResolvedValue({size: 0});
    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 1,
      promise: Promise.resolve({statusCode: 200, bytesWritten: rootfsSpec.expectedBytes}),
    });
    // hash 首次（下载后校验）返回正确
    (RNFS.hash as jest.Mock).mockResolvedValue(rootfsSpec.sha256);

    const p1 = downloadResource('rootfs');
    const p2 = downloadResource('rootfs');
    await Promise.all([p1, p2]);

    expect(RNFS.downloadFile).toHaveBeenCalledTimes(1);
  });

  it('已存在哈希匹配的文件直接复用，不下载', async () => {
    (RNFS.stat as jest.Mock).mockResolvedValue({size: rootfsSpec.expectedBytes});
    (RNFS.hash as jest.Mock).mockResolvedValue(rootfsSpec.sha256);

    await downloadResource('rootfs');

    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });

  it('公共 Download 的手动导入件复制到私有目录后复用，不再直读公共路径', async () => {
    let copied = false;
    (RNFS.copyFile as jest.Mock).mockImplementation(async () => {
      copied = true;
    });
    (RNFS.stat as jest.Mock).mockImplementation((p: string) => {
      if (p.includes('/qqbot/home/res/')) {
        return Promise.resolve({size: copied ? rootfsSpec.expectedBytes : 0});
      }
      if (p.includes('/sdcard/Download/')) {
        return Promise.resolve({size: rootfsSpec.expectedBytes});
      }
      return Promise.resolve({size: 0});
    });
    (RNFS.hash as jest.Mock).mockResolvedValue(rootfsSpec.sha256);

    const path = await downloadResource('rootfs');

    expect(path).toBe(resourcePath('rootfs'));
    expect(RNFS.copyFile).toHaveBeenCalledWith(
      '/sdcard/Download/ubuntu-base-24.04.5-base-arm64.tar.gz',
      resourcePath('rootfs'),
    );
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });

  it('大小够但哈希不匹配 → 删掉重下', async () => {
    (RNFS.exists as jest.Mock).mockResolvedValue(true);
    (RNFS.stat as jest.Mock).mockResolvedValue({size: rootfsSpec.expectedBytes});
    (RNFS.hash as jest.Mock)
      .mockResolvedValueOnce('bad-hash') // 复用前的校验失败
      .mockResolvedValue(rootfsSpec.sha256); // 重下后校验通过
    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 2,
      promise: Promise.resolve({statusCode: 200, bytesWritten: rootfsSpec.expectedBytes}),
    });

    await downloadResource('rootfs');

    expect(RNFS.unlink).toHaveBeenCalled();
    expect(RNFS.downloadFile).toHaveBeenCalledTimes(1);
  });

  it('下载后哈希不匹配 → 删除并抛错，绝不留下坏文件', async () => {
    (RNFS.stat as jest.Mock).mockResolvedValue({size: 0});
    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 3,
      promise: Promise.resolve({statusCode: 200, bytesWritten: rootfsSpec.expectedBytes}),
    });
    (RNFS.hash as jest.Mock).mockResolvedValue('wrong-hash');

    await expect(downloadResource('rootfs')).rejects.toBeInstanceOf(DeployError);
    expect(RNFS.unlink).toHaveBeenCalled();
  });

  it('hasCompleteBytes 用最小阈值', () => {
    expect(hasCompleteBytes('rootfs', 20 * 1024 * 1024)).toBe(true);
    expect(hasCompleteBytes('rootfs', 19 * 1024 * 1024)).toBe(false);
  });
});

describe('多源 fallback（修复清华源 403）', () => {
  it('rootfs 有 4 个镜像源，且都不含会触发 403 的自定义 UA 逻辑', () => {
    const urls = orderedUrls('rootfs', false);
    expect(urls.length).toBe(4);
    expect(urls[0]).toContain('mirrors.tuna.tsinghua.edu.cn');
    expect(urls.every(u => u.includes('ubuntu-base-24.04.5-base-arm64.tar.gz'))).toBe(true);
  });

  it('NapCat 代理源排在 GitHub 直连前面', () => {
    const urls = orderedUrls('napcatPack', false);
    expect(urls[0]).toContain('gh-proxy.com');
    expect(urls.some(u => u.includes('github.com/ENDDREAM-ZM'))).toBe(true);
  });

  it('第一个源 HTTP 403 → 自动换第二个源成功', async () => {
    (RNFS.stat as jest.Mock).mockResolvedValue({size: 0});
    (RNFS.hash as jest.Mock).mockResolvedValue(rootfsSpec.sha256);
    (RNFS.downloadFile as jest.Mock)
      .mockReturnValueOnce({
        jobId: 1,
        promise: Promise.resolve({statusCode: 403, bytesWritten: 15344}),
      })
      .mockReturnValueOnce({
        jobId: 2,
        promise: Promise.resolve({statusCode: 200, bytesWritten: rootfsSpec.expectedBytes}),
      });

    const path = await downloadResource('rootfs');

    expect(path).toContain('ubuntu-base');
    expect(RNFS.downloadFile).toHaveBeenCalledTimes(2);
    const firstCallUrl = (RNFS.downloadFile as jest.Mock).mock.calls[0][0].fromUrl;
    const secondCallUrl = (RNFS.downloadFile as jest.Mock).mock.calls[1][0].fromUrl;
    expect(firstCallUrl).toContain('mirrors.tuna.tsinghua.edu.cn');
    expect(secondCallUrl).toContain('mirrors.aliyun.com');
  });

  it('downloadFile 请求不带 User-Agent / Accept（避免镜像 403）', async () => {
    (RNFS.stat as jest.Mock).mockResolvedValue({size: 0});
    (RNFS.hash as jest.Mock).mockResolvedValue(rootfsSpec.sha256);
    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 9,
      promise: Promise.resolve({statusCode: 200, bytesWritten: rootfsSpec.expectedBytes}),
    });

    await downloadResource('rootfs');

    const options = (RNFS.downloadFile as jest.Mock).mock.calls[0][0];
    expect(options.headers).toBeUndefined();
  });
});

describe('deployQqRuntime 端到端 singleflight', () => {
  it('并发两次部署只跑一次（不会重复 apt/dpkg）', async () => {
    // 通过 mock native 让部署在 install-deps 卡住，制造并发窗口
    const native = require('../native');
    let resolveExec!: (v: unknown) => void;
    const gate = new Promise(r => {
      resolveExec = r;
    });
    native.getQqRuntimeInfo.mockResolvedValue({ready: true, version: 'x', rootfsMb: 300});
    // 健康预检会先跑一句 `echo alive` 探容器是否真能执行命令；
    // 它必须立刻返回（否则会走到重解压分支），其余命令卡在 gate 上制造并发窗口。
    native.execQq.mockImplementation((cmd: string) => {
      if (String(cmd).includes('echo alive')) {
        return Promise.resolve({code: 0, stdout: 'alive', stderr: '', timedOut: false});
      }
      return gate;
    });
    // 让三个资源都显示「已完整下载」：按路径返回足够大小（checkResources 会对每个资源 stat 两次）
    (RNFS.stat as jest.Mock).mockImplementation((p: string) => {
      if (p.includes('linuxqq')) {
        return Promise.resolve({size: 207538924});
      }
      if (p.includes('qqbot-termux-repo')) {
        return Promise.resolve({size: 64676268});
      }
      return Promise.resolve({size: 29936675}); // rootfs
    });
    // 哈希按资源返回对应值（doDeploy 会对每个已就绪资源做内容校验）
    (RNFS.hash as jest.Mock).mockImplementation((p: string) => {
      if (p.includes('linuxqq')) {
        return Promise.resolve(
          '181b895cb573548e396e54bb0548cca92ffdc1b1a4b018fa4551bb062385fdca',
        );
      }
      if (p.includes('qqbot-termux-repo')) return Promise.resolve(napcatSpec.sha256);
      return Promise.resolve(rootfsSpec.sha256);
    });

    const p1 = deployQqRuntime();
    expect(isDeploying()).toBe(true);
    const p2 = deployQqRuntime();

    // 放行 execQq，让部署走完
    resolveExec({code: 0, stdout: '', stderr: '', timedOut: false});
    await Promise.all([p1, p2]);

    // 一次部署现执行 10 条命令：容器健康预检 + 准备 apt 源 + 5 批依赖 + QQ + NapCat + 写配置
    // （依赖从一条 20 分钟黑盒拆成逐批，为了进度可见 + 失败可定位）。
    // 并发两次若防重失败会变成 20 条；断言 = 10 证明 singleflight 仍生效，
    // 没有重复跑 apt/dpkg。
    expect(native.execQq).toHaveBeenCalledTimes(10);
    expect(isDeploying()).toBe(false);
  });
});
