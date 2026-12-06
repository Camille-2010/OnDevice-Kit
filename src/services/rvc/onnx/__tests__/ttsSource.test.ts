/**
 * ttsSource（自定义音色生成的中间音源）路由与重采样测试。
 * 引擎与 runtime 全部 mock：只验证「路由规则 + 16k 重采样」。
 */
import {synthesizeTextTo16k} from '../ttsSource';
import type {Voice} from '../../../tts/types';

const fakeVoice = (engine: Voice['engine']): Voice =>
  ({id: 'v1', name: 'V', engine}) as Voice;

let mockSilentImpl: (
  input: any,
  voice: Voice,
  opts?: {speed?: number},
) => Promise<any>;
let mockAcquireCalls = 0;

jest.mock('../../../tts', () => ({
  getEngine: () => ({
    synthesizeSilent: (input: any, voice: Voice, opts?: {speed?: number}) =>
      mockSilentImpl(input, voice, opts),
  }),
}));

jest.mock('../../../tts/runtime', () => ({
  ttsRuntime: {
    acquire: async (_engine: unknown, fn: () => Promise<void>) => {
      mockAcquireCalls += 1;
      return fn();
    },
  },
}));

beforeEach(() => {
  mockAcquireCalls = 0;
  mockSilentImpl = async () => ({
    samples: new Float32Array(24000).fill(0.1), // 1s @24k
    sampleRate: 24000,
  });
});

describe('synthesizeTextTo16k', () => {
  it('kokoro 纯拉丁：走静音合成并重采样到 16k', async () => {
    const out = await synthesizeTextTo16k('hello world', fakeVoice('kokoro'));
    expect(out.length).toBe(Math.ceil((24000 * 16000) / 24000));
    expect(out[0]).toBeCloseTo(0.1, 5);
  });

  it('kokoro 中文：转音素后合成（不是原文直送）', async () => {
    let seen: any;
    mockSilentImpl = async (input: any) => {
      seen = input;
      return {samples: new Float32Array(24000).fill(0.1), sampleRate: 24000};
    };
    await synthesizeTextTo16k('你好', fakeVoice('kokoro'));
    expect(seen && typeof seen === 'object' && 'phonemes' in seen).toBe(true);
  });

  it('kokoro 长中文：按句拆分逐段合成（防超 token 上限）', async () => {
    const chunks: string[] = [];
    mockSilentImpl = async (input: any) => {
      chunks.push(input.phonemes);
      return {samples: new Float32Array(12000).fill(0.1), sampleRate: 24000};
    };
    const out = await synthesizeTextTo16k(
      '第一句话。第二句话！第三句话？',
      fakeVoice('kokoro'),
    );
    // 三句 → 三段音素分别合成，输出 3×0.5s@24k 重采样到 16k
    expect(chunks.length).toBe(3);
    expect(out.length).toBe(3 * Math.ceil((12000 * 16000) / 24000));
  });

  it('supertonic + 中文 → 拒绝并说明原因', async () => {
    await expect(
      synthesizeTextTo16k('你好', fakeVoice('supertonic')),
    ).rejects.toThrow('Kokoro');
  });

  it('system 引擎 → 拒绝（拿不到 PCM）', async () => {
    await expect(
      synthesizeTextTo16k('hello', fakeVoice('system')),
    ).rejects.toThrow('系统引擎');
  });

  it('speed 透传给引擎', async () => {
    let seenOpts: any;
    mockSilentImpl = async (_input: any, _v: Voice, o?: {speed?: number}) => {
      seenOpts = o;
      return {samples: new Float32Array(24000).fill(0.1), sampleRate: 24000};
    };
    await synthesizeTextTo16k('hello', fakeVoice('kokoro'), {speed: 0.8});
    expect(seenOpts.speed).toBe(0.8);
  });

  // 回归护栏：这里若再套一层 ttsRuntime.acquire，会和引擎 synthesizeSilent
  // 内部的 acquire 形成自等待死锁，导致「自定义音色生成」永久卡住。
  it('不在外层重复 acquire（防死锁回归）', async () => {
    await synthesizeTextTo16k('hello world', fakeVoice('kokoro'));
    expect(mockAcquireCalls).toBe(0);
  });
});
