import * as RNFS from '@dr.pogodin/react-native-fs';

import {__resetDownloadLocks} from '../../downloads/downloadGuard';
import {downloadTtsFile} from '../modelSource';

const KITTEN_MANIFEST =
  'https://huggingface.co/palshub/kitten-tts-nano-0.8-fp32/resolve/main/voices-manifest.json';
const KITTEN_ONNX =
  'https://huggingface.co/palshub/kitten-tts-nano-0.8-fp32/resolve/main/kitten_tts_nano_v0_8.onnx';

/** 按 URL 定制每个候选的响应；返回 downloadFile 看到过的全部 fromUrl。 */
const mockSources = (
  respond: (url: string) => number | Error,
): jest.Mock => {
  const seen: string[] = [];
  (RNFS.downloadFile as jest.Mock).mockImplementation(
    ({fromUrl}: {fromUrl: string}) => {
      seen.push(fromUrl);
      const outcome = respond(fromUrl);
      return {
        promise:
          outcome instanceof Error
            ? Promise.reject(outcome)
            : Promise.resolve({statusCode: outcome, bytesWritten: 1}),
      };
    },
  );
  return RNFS.downloadFile as jest.Mock;
};

describe('downloadTtsFile 选源', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetDownloadLocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('小文本文件在主候选全挂时用 hf-mirror 的 /raw/ 兜底', async () => {
    // 实测 2026-11-09：魔搭 404、hf-mirror resolve 503、HF 官方不通，
    // 只有 /raw/main/ 能取到 Kitten 的 voices-manifest.json。
    const downloadFile = mockSources(url =>
      url.includes('/raw/main/') && url.startsWith('https://hf-mirror.com/')
        ? 200
        : url.startsWith('https://huggingface.co/')
        ? new Error('network unreachable')
        : url.startsWith('https://hf-mirror.com/')
        ? 503
        : 404,
    );

    const result = await downloadTtsFile({
      fromUrl: KITTEN_MANIFEST,
      toFile: '/tmp/voices-manifest.json',
    });

    expect(result.statusCode).toBe(200);
    const urls = downloadFile.mock.calls.map(c => c[0].fromUrl as string);
    expect(urls).toContain(
      'https://hf-mirror.com/palshub/kitten-tts-nano-0.8-fp32/raw/main/voices-manifest.json',
    );
    // raw 必须排在三个主候选之后，不能抢在能用的正式源前面
    expect(urls.findIndex(u => u.includes('/raw/'))).toBeGreaterThan(2);
  });

  it('大权重文件不追加 /raw/ 候选（防 LFS 指针文本被当成模型）', async () => {
    // 让前两个源失败，逼着走完三个正式候选，才能确认没有第四个 raw 候选
    const downloadFile = mockSources(url =>
      url.startsWith('https://huggingface.co/') ? 200 : 404,
    );
    const result = await downloadTtsFile({
      fromUrl: KITTEN_ONNX,
      toFile: '/tmp/kitten.onnx',
    });

    expect(result.statusCode).toBe(200);
    const urls = downloadFile.mock.calls.map(c => c[0].fromUrl as string);
    expect(urls).toHaveLength(3);
    expect(urls.some(u => u.includes('/raw/'))).toBe(false);
  });

  it('同一个 toFile 并发触发只下载一次', async () => {
    const downloadFile = mockSources(url =>
      url.startsWith('https://modelscope.cn/') ? 200 : 500,
    );
    const opts = {fromUrl: KITTEN_MANIFEST, toFile: '/tmp/concurrent.json'};

    const [a, b] = await Promise.all([
      downloadTtsFile(opts),
      downloadTtsFile(opts),
    ]);

    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(downloadFile).toHaveBeenCalledTimes(1);
  });

  it('全部源失败时清掉半成品，避免下次被误判为已装好', async () => {
    mockSources(() => 500);
    (RNFS.exists as jest.Mock).mockResolvedValue(true);

    const result = await downloadTtsFile({
      fromUrl: KITTEN_MANIFEST,
      toFile: '/tmp/broken.json',
    });

    expect(result.statusCode).toBe(500);
    expect(RNFS.unlink).toHaveBeenCalledWith('/tmp/broken.json');
  });

  it('第一顺位可用时不会碰备用源', async () => {
    const downloadFile = mockSources(url =>
      url.startsWith('https://modelscope.cn/') ? 200 : 500,
    );
    const result = await downloadTtsFile({
      fromUrl: KITTEN_MANIFEST,
      toFile: '/tmp/voices-manifest.json',
    });

    expect(result.statusCode).toBe(200);
    expect(downloadFile).toHaveBeenCalledTimes(1);
  });
});
