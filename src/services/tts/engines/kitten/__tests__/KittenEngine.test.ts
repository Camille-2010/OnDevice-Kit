/**
 * Tests for KittenEngine (single-phase all-or-nothing install).
 */

import {Platform} from 'react-native';
import * as RNFS from '@dr.pogodin/react-native-fs';
import Speech, {TTSEngine} from '@pocketpalai/react-native-speech';

import {KittenEngine} from '..';
import {KITTEN_MODEL_FILES, TTS_DICT_FILENAME} from '../../../constants';
import {writeBundledDict} from '../../../bundledDict';
import {KITTEN_VOICES} from '../voices';

// 字典改成随包写入（不联网），mock 掉避免加载 3.5MB base64
jest.mock('../../../bundledDict', () => ({
  writeBundledDict: jest.fn(() => Promise.resolve()),
}));

const setPlatform = (os: 'ios' | 'android') => {
  Object.defineProperty(Platform, 'OS', {
    configurable: true,
    get: () => os,
  });
};

describe('KittenEngine', () => {
  const anyVoice = KITTEN_VOICES[0]!;

  beforeEach(() => {
    jest.clearAllMocks();
    (RNFS as any).__resetMockState?.();
    setPlatform('ios');
    (RNFS.exists as jest.Mock).mockResolvedValue(false);
    (RNFS.mkdir as jest.Mock).mockResolvedValue(undefined);
    (RNFS.writeFile as jest.Mock).mockResolvedValue(undefined);
    (RNFS.unlink as jest.Mock).mockResolvedValue(undefined);
  });

  describe('getModelPath()', () => {
    it('returns iOS Application Support path on iOS', () => {
      setPlatform('ios');
      expect(new KittenEngine().getModelPath()).toBe(
        '/path/to/library/Application Support/tts/kitten',
      );
    });

    it('returns Documents path on Android', () => {
      setPlatform('android');
      expect(new KittenEngine().getModelPath()).toBe(
        '/path/to/documents/tts/kitten',
      );
    });
  });

  describe('isInstalled()', () => {
    it('returns true when all required files exist', async () => {
      (RNFS.exists as jest.Mock).mockResolvedValue(true);
      await expect(new KittenEngine().isInstalled()).resolves.toBe(true);
    });

    it('returns false when the ONNX model file is missing', async () => {
      (RNFS.exists as jest.Mock).mockImplementation((path: string) =>
        Promise.resolve(!path.endsWith('kitten.onnx')),
      );
      await expect(new KittenEngine().isInstalled()).resolves.toBe(false);
    });

    it('returns false when the IPA dict is missing', async () => {
      (RNFS.exists as jest.Mock).mockImplementation((path: string) =>
        Promise.resolve(!path.endsWith(TTS_DICT_FILENAME)),
      );
      await expect(new KittenEngine().isInstalled()).resolves.toBe(false);
    });
  });

  describe('downloadModel()', () => {
    const okDownload = () => ({
      promise: Promise.resolve({statusCode: 200, bytesWritten: 100}),
      jobId: 1,
    });

    it('downloads model files and writes the bundled dict in a single phase', async () => {
      (RNFS.downloadFile as jest.Mock).mockImplementation(okDownload);

      await new KittenEngine().downloadModel();

      expect(RNFS.downloadFile).toHaveBeenCalledTimes(
        KITTEN_MODEL_FILES.length,
      );
      for (const file of KITTEN_MODEL_FILES) {
        expect(RNFS.downloadFile).toHaveBeenCalledWith(
          expect.objectContaining({
            fromUrl: `https://modelscope.cn/models/KittenML/kitten-tts-nano-0.8-fp32/resolve/master/${file.urlPath}`,
            toFile: expect.stringContaining(`/tts/kitten/${file.name}`),
          }),
        );
      }
      // 字典随包写入，不再联网
      expect(writeBundledDict).toHaveBeenCalledWith(
        expect.stringContaining(`/tts/kitten/${TTS_DICT_FILENAME}`),
      );
    });

    it('cleans up and rethrows on any download failure (all-or-nothing)', async () => {
      (RNFS.exists as jest.Mock).mockResolvedValue(true);
      const fail = (jobId: number) => () => ({
        promise: Promise.resolve({statusCode: 500, bytesWritten: 0}),
        jobId,
      });
      (RNFS.downloadFile as jest.Mock)
        .mockImplementationOnce(okDownload)
        // 会依次试 ModelScope / HF 镜像 / HF 官方，三次都失败才抛错
        .mockImplementationOnce(fail(2))
        .mockImplementationOnce(fail(3))
        .mockImplementationOnce(fail(4));

      await expect(new KittenEngine().downloadModel()).rejects.toThrow(
        /HTTP 500/,
      );
      expect(RNFS.unlink).toHaveBeenCalledWith(
        expect.stringContaining('/tts/kitten'),
      );
    });

    it('reports progress ending at 1.0', async () => {
      (RNFS.downloadFile as jest.Mock).mockImplementation(okDownload);
      const progresses: number[] = [];
      await new KittenEngine().downloadModel(p => progresses.push(p));

      expect(progresses.length).toBeGreaterThan(0);
      expect(progresses[progresses.length - 1]).toBe(1);
      expect(Math.min(...progresses)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...progresses)).toBeLessThanOrEqual(1);
    });
  });

  describe('deleteModel()', () => {
    it('unlinks the model directory when present', async () => {
      (RNFS.exists as jest.Mock).mockResolvedValue(true);
      await new KittenEngine().deleteModel();
      expect(RNFS.unlink).toHaveBeenCalledWith(
        expect.stringContaining('/tts/kitten'),
      );
    });

    it('no-ops when the directory does not exist', async () => {
      (RNFS.exists as jest.Mock).mockResolvedValue(false);
      await expect(new KittenEngine().deleteModel()).resolves.toBeUndefined();
      expect(RNFS.unlink).not.toHaveBeenCalled();
    });
  });

  describe('play()', () => {
    it('throws when the model is not installed', async () => {
      (RNFS.exists as jest.Mock).mockResolvedValue(false);
      await expect(new KittenEngine().play('hello', anyVoice)).rejects.toThrow(
        /not installed/i,
      );
    });

    it('initializes lazily with Kitten engine id and delegates to Speech.speak', async () => {
      (RNFS.exists as jest.Mock).mockResolvedValue(true);

      const engine = new KittenEngine();
      await engine.play('hello', anyVoice);

      expect(Speech.initialize).toHaveBeenCalledTimes(1);
      expect(Speech.initialize).toHaveBeenCalledWith(
        expect.objectContaining({
          engine: TTSEngine.KITTEN,
          modelPath: expect.stringMatching(/^file:\/\/.*kitten\.onnx$/),
          voicesPath: expect.stringMatching(/voices-manifest\.json$/),
          dictPath: expect.stringMatching(/en-us\.bin$/),
          executionProviders: ['cpu'],
        }),
      );
      expect(Speech.speak).toHaveBeenCalledWith('hello', anyVoice.id);

      await engine.play('again', anyVoice);
      expect(Speech.initialize).toHaveBeenCalledTimes(1);
    });
  });

  describe('downloadVoices()', () => {
    /**
     * 2026-12-02 真机回归：Kitten 语音包整包装不上。
     *
     * 现象：每台机器上装 Kitten 都只看到
     *   [TTS download] modelscope…/voices/expr-voice-2-f.json → HTTP 404
     *   [KittenEngine] voice expr-voice-2-f download failed: HTTP 404
     * 每个文件只试了一次，没有回落 hf-mirror。
     *
     * 根因：manifest.baseUrl 先被 resolveTtsUrl() 折叠成 modelscope.cn 单源，
     * 而 candidateUrls() 只认 huggingface.co 开头的链接，折叠后多源展开失效。
     * 这里锁死「必须保留原始 HF baseUrl，让下载层自己展开多源」。
     */
    it('音色文件保留原始 HF baseUrl，ModelScope 404 时回落到 hf-mirror', async () => {
      (RNFS.exists as jest.Mock).mockImplementation((path: string) =>
        Promise.resolve(!path.includes('/voices/')),
      );
      (RNFS.readFile as jest.Mock).mockResolvedValue(
        JSON.stringify({
          baseUrl:
            'https://huggingface.co/palshub/kitten-tts-nano-0.8-fp32/resolve/main/voices',
          voices: ['expr-voice-1-f'],
        }),
      );
      const seen: string[] = [];
      (RNFS.downloadFile as jest.Mock).mockImplementation(
        ({fromUrl}: {fromUrl: string}) => {
          seen.push(fromUrl);
          return {
            promise: Promise.resolve({
              statusCode: fromUrl.startsWith('https://hf-mirror.com/')
                ? 200
                : 404,
              bytesWritten: 1,
            }),
            jobId: 1,
          };
        },
      );

      await (new KittenEngine() as unknown as {
        downloadVoices: (dir: string) => Promise<void>;
      }).downloadVoices('/tmp/tts/kitten');

      // 第一个候选仍是 ModelScope（源顺序不变）
      expect(seen[0]).toContain('modelscope.cn');
      // 关键：必须出现 hf-mirror 的回落候选，且最终拿到 200
      expect(seen).toContain(
        'https://hf-mirror.com/palshub/kitten-tts-nano-0.8-fp32/resolve/main/voices/expr-voice-1-f.json',
      );
    });
  });
});
