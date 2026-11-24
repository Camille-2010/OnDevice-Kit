/**
 * RvcPipeline 纯逻辑测试：用假的 OrtAdapter/Session 驱动 convert()，
 * 不加载任何真实 ONNX 模型，验证：
 *  - 单块 / 多块输出长度 == pLen * hop（crossfade 拼回不丢/不涨样本）
 *  - 特征上采样 + F0 解码 + 分块完成后没有 NaN/Infinity
 *  - 采样率透传正确
 * 这能覆盖「上采样对齐」「crossfade 拼接」两处改动的核心行为。
 */
import {RvcPipeline} from '../rvcPipeline';
import type {
  OrtAdapter,
  OrtSessionLike,
  OrtTensorData,
  OrtTensorLike,
} from '../../../gsv/onnx/gsvPipeline';

const t = (data: OrtTensorData, dims: readonly number[]): OrtTensorLike => ({
  data,
  dims,
});

const sessionOf = (
  run: (
    feeds: Record<string, OrtTensorLike>,
  ) => Promise<Record<string, OrtTensorLike>>,
): OrtSessionLike =>
  ({
    inputNames: [],
    outputNames: [],
    inputTypes: {},
    run,
  }) as unknown as OrtSessionLike;

const HOP = 400;

const makeAdapter = (): OrtAdapter => {
  const contentvec = sessionOf(async feeds => {
    // [1, 99, 768]，用 source 长度做点区分，避免全 0
    const n = (feeds.source.dims as number[])[1] ?? 0;
    const data = new Float32Array(99 * 768);
    for (let i = 0; i < data.length; i++) {
      data[i] = ((i % 97) - 48) * 0.001 + n * 1e-6;
    }
    return {features: t(data, [1, 99, 768])};
  });

  const f0 = sessionOf(async feeds => {
    const n = (feeds.audio.dims as number[])[1] ?? 0;
    const frames = Math.floor(n / 160) + 1;
    // 全 0 salience → decodeF0 走「全无声」路径（返回全 0），覆盖该分支
    return {salience: t(new Float32Array(frames * 360), [1, frames, 360])};
  });

  const netG = sessionOf(async feeds => {
    const cf = (feeds.phone.dims as number[])[1] ?? 0;
    const len = cf * HOP;
    const data = new Float32Array(len);
    // 每块用不同相位，确保拼接/crossfade 处理的是非恒定信号
    const ph = (feeds.sid.data as BigInt64Array)[0] === BigInt(0) ? 0 : 1;
    for (let i = 0; i < len; i++) {
      data[i] = Math.sin((i + ph) * 0.01) * 0.1;
    }
    return {audio: t(data, [1, len])};
  });

  return {
    createSession: async (path: string) =>
      path === 'contentvec' ? contentvec : path === 'f0' ? f0 : netG,
    tensorFloat32: (d, dims) => t(d, dims),
    tensorFloat16: (d, dims) => t(d as unknown as OrtTensorData, dims),
    tensorInt64: (d, dims) => t(d, dims),
  };
};

const makePipe = async () =>
  RvcPipeline.create(
    makeAdapter(),
    {contentvec: 'contentvec', f0: 'f0', netG: 'netG'},
    {chunkFrames: 200, hop: HOP, tgtSr: 40000},
  );

const allFinite = (a: Float32Array): boolean => {
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i])) {
      return false;
    }
  }
  return true;
};

describe('RvcPipeline.convert', () => {
  it('单块（1s）：输出长度 = pLen*hop，数值有限，采样率透传', async () => {
    const pipe = await makePipe();
    const r = await pipe.convert(new Float32Array(16000));
    const pLen = Math.floor(16000 / 160); // 100
    expect(r.sampleRate).toBe(40000);
    expect(r.audio.length).toBe(pLen * HOP);
    expect(allFinite(r.audio)).toBe(true);
    expect(Number.isFinite(r.stages.totalMs)).toBe(true);
  });

  it('多块（5s）：crossfade 拼接后长度仍 = pLen*hop', async () => {
    const pipe = await makePipe();
    const r = await pipe.convert(new Float32Array(16000 * 5));
    const pLen = Math.floor((16000 * 5) / 160); // 500
    expect(r.audio.length).toBe(pLen * HOP);
    expect(allFinite(r.audio)).toBe(true);
  });

  it('恰好两块边界（~2.5s）：长度不丢不涨', async () => {
    const pipe = await makePipe();
    const n = Math.floor(16000 * 2.5);
    const r = await pipe.convert(new Float32Array(n));
    const pLen = Math.floor(n / 160);
    expect(r.audio.length).toBe(pLen * HOP);
    expect(allFinite(r.audio)).toBe(true);
  });

  it('空/超短音频：不抛异常、输出为空（由 store 层拦截过短源）', async () => {
    const pipe = await makePipe();
    const r = await pipe.convert(new Float32Array(0));
    expect(r.audio.length).toBe(0);
  });
});
