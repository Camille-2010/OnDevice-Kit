/**
 * RVC v2 端侧音色转换管线（ONNX，OrtAdapter 注入式）。
 *
 * 语义逐项对齐 RVC-WebUI 的 `infer/rtrvc.py`（离线单段路径）：
 *   1. 16k 波形按 2 秒块过 ContentVec（nomask 导出固定 [1,32000]，
 *      输出 [1,99,768]，50Hz 帧率）
 *   2. FCPE 全段提 F0（100Hz），local_argmax 解码 + 无声插值 + 变调
 *   3. 特征 50Hz → 100Hz 逐对帧线性插值（rtrvc 的
 *      F.interpolate(scale_factor=2)）
 *   4. net_g 按 chunkFrames 分块推理，末块重复末帧/末值补齐，输出按
 *      有效帧裁剪（导出是固定形状，规避 RVC issue #1830 的动态长度坑）
 *
 * PoC 约束：分块零重叠拼接（块边界可能轻微不连续）；基准测试统一用
 * 整段 = 单块（chunkSec 秒）的音频规避该问题。产品化再引入跨块上下文。
 *
 * 内存：三 session 约占 contentvec(378MB fp32)+fcpe(48MB)+net_g(~74MB)。
 * 与 GSV 端侧引擎（约 1GB）并存吃紧——加载前由 store 层提示释放。
 * CPU EP only：NNAPI 对这类图会静默输出错误结果（gsv/rnAdapter 同教训）。
 */
import type {
  OrtAdapter,
  OrtSessionLike,
  OrtTensorLike,
} from '../../gsv/onnx/gsvPipeline';
import {decodeF0, f0ToCoarse} from './f0Decode';

export const CONTENTVEC_BLOCK_SAMPLES = 32000; // 2s @16k
export const CONTENTVEC_BLOCK_FRAMES = 99;
export const CONTENTVEC_FRAME_RATE = 50; // Hz
export const FEATURE_RATE = 100; // Hz，net_g 输入帧率（16k/160）

export interface RvcPipelinePaths {
  contentvec: string;
  f0: string;
  netG: string;
}

export interface RvcStageTimes {
  contentvecMs: number;
  f0Ms: number;
  netGMs: number;
  totalMs: number;
}

export interface RvcConvertResult {
  /** 单声道 Float32 PCM，采样率 = netG 的 tgtSr */
  audio: Float32Array;
  sampleRate: number;
  stages: RvcStageTimes;
}

const tensor = (
  adapter: OrtAdapter,
  data: Float32Array | BigInt64Array,
  dims: readonly number[],
): OrtTensorLike =>
  data instanceof BigInt64Array
    ? adapter.tensorInt64(data, dims)
    : adapter.tensorFloat32(data, dims);

export class RvcPipeline {
  private adapter: OrtAdapter;
  private sessions: {
    contentvec: OrtSessionLike;
    f0: OrtSessionLike;
    netG: OrtSessionLike;
  } | null = null;
  /** net_g 元信息（从导出 meta 传入） */
  readonly chunkFrames: number;
  readonly hop: number;
  readonly tgtSr: number;

  constructor(
    adapter: OrtAdapter,
    meta: {chunkFrames: number; hop: number; tgtSr: number},
  ) {
    this.adapter = adapter;
    this.chunkFrames = meta.chunkFrames;
    this.hop = meta.hop;
    this.tgtSr = meta.tgtSr;
  }

  get loaded(): boolean {
    return this.sessions != null;
  }

  static async create(
    adapter: OrtAdapter,
    paths: RvcPipelinePaths,
    meta: {chunkFrames: number; hop: number; tgtSr: number},
  ): Promise<RvcPipeline> {
    const p = new RvcPipeline(adapter, meta);
    const [contentvec, f0, netG] = await Promise.all([
      adapter.createSession(paths.contentvec),
      adapter.createSession(paths.f0),
      adapter.createSession(paths.netG),
    ]);
    p.sessions = {contentvec, f0, netG};
    return p;
  }

  async release(): Promise<void> {
    const s = this.sessions;
    this.sessions = null;
    if (!s) {
      return;
    }
    await Promise.all([
      s.contentvec.release?.(),
      s.f0.release?.(),
      s.netG.release?.(),
    ]).catch(() => {});
  }

  /** ContentVec 全段特征：[T, 768]，T = 50Hz 帧率（末块按有效帧裁剪）。 */
  private async contentvecFeats(wav16k: Float32Array): Promise<Float32Array> {
    const s = this.sessions!.contentvec;
    const n = wav16k.length;
    const chunks: Float32Array[] = [];
    for (let off = 0; off < n; off += CONTENTVEC_BLOCK_SAMPLES) {
      const end = Math.min(n, off + CONTENTVEC_BLOCK_SAMPLES);
      const block = new Float32Array(CONTENTVEC_BLOCK_SAMPLES);
      block.set(wav16k.subarray(off, end));
      const out = await s.run({
        source: tensor(this.adapter, block, [1, CONTENTVEC_BLOCK_SAMPLES]),
      });
      const dims = out.features.dims as number[];
      const frames =
        end < n
          ? CONTENTVEC_BLOCK_FRAMES
          : Math.max(1, Math.ceil((end - off) / 320));
      const data = out.features.data as Float32Array;
      const valid = Math.min(frames, dims[1]);
      chunks.push(data.subarray(0, valid * 768));
    }
    const total = chunks.reduce((a, c) => a + c.length, 0);
    const feats = new Float32Array(total);
    let off = 0;
    for (const c of chunks) {
      feats.set(c, off);
      off += c.length;
    }
    return feats;
  }

  /** 16k 波形 → 100Hz F0（Hz，无声段已插值）。 */
  private async extractF0(wav16k: Float32Array): Promise<Float32Array> {
    const s = this.sessions!.f0;
    const out = await s.run({
      audio: tensor(this.adapter, wav16k, [1, wav16k.length]),
    });
    const dims = out.salience.dims as number[];
    const frameCount = Math.floor(wav16k.length / 160);
    const salience = out.salience.data as Float32Array;
    return decodeF0(salience, Math.min(frameCount, dims[1]), 0);
  }

  /**
   * 全管线转换。
   * @param wav16k 单声道 16k Float32（-1..1），长度任意（内部按 2s 块对齐）
   */
  async convert(wav16k: Float32Array): Promise<RvcConvertResult> {
    if (!this.sessions) {
      throw new Error('RvcPipeline 未加载');
    }
    const t0 = Date.now();
    const feats = await this.contentvecFeats(wav16k);
    const t1 = Date.now();
    const f0 = await this.extractF0(wav16k);
    const t2 = Date.now();

    const dim = 768;
    const featFrames = feats.length / dim;
    // 50Hz → 100Hz：与 PC 参考实现（parity_check.py 的
    // np.linspace(0, featFrames-1, pLen)）一致，按两端对齐做时间轴线性插值。
    // 之前用固定 f/2 映射，nomask 导出每块少 1 帧时会逐块累积漂移，这里改掉。
    const pLen = Math.floor(wav16k.length / 160);
    const feats2 = new Float32Array(pLen * dim);
    const lastSrc = Math.max(0, featFrames - 1);
    const denom = pLen > 1 ? pLen - 1 : 1;
    for (let f = 0; f < pLen; f++) {
      const src = pLen > 1 ? (f * lastSrc) / denom : 0;
      const i0 = Math.floor(src);
      const frac = src - i0;
      const a = Math.min(i0, featFrames - 1);
      const b = Math.min(a + 1, featFrames - 1);
      for (let d = 0; d < dim; d++) {
        const va = feats[a * dim + d];
        feats2[f * dim + d] = va + (feats[b * dim + d] - va) * frac;
      }
    }
    const pitch = f0ToCoarse(f0.subarray(0, pLen));

    // net_g 分块推理：块间留 overlapFrames 帧重叠，拼回时做线性 crossfade，
    // 消除 2s 边界断层（之前零重叠、块边界可听）。末块重复末帧/末值补齐，
    // 输出裁回有效长度。
    const s = this.sessions.netG;
    const overlapFrames = Math.min(
      this.chunkFrames - 1,
      Math.max(0, Math.round(this.chunkFrames * 0.12)),
    );
    const step = this.chunkFrames - overlapFrames;
    const numChunks = Math.max(1, Math.ceil(pLen / step));
    const ov = overlapFrames * this.hop;

    let acc = new Float32Array(0);
    for (let c = 0; c < numChunks; c++) {
      const start = c * step;
      const valid = Math.min(this.chunkFrames, pLen - start);
      if (valid <= 0) {
        break;
      }
      const phone = new Float32Array(this.chunkFrames * dim);
      const pitchC = new BigInt64Array(this.chunkFrames);
      const pitchfC = new Float32Array(this.chunkFrames);
      for (let f = 0; f < this.chunkFrames; f++) {
        const src = Math.min(start + f, pLen - 1);
        phone.set(feats2.subarray(src * dim, (src + 1) * dim), f * dim);
        pitchC[f] = pitch[src];
        pitchfC[f] = f0[src];
      }
      const out = await s.run({
        phone: tensor(this.adapter, phone, [1, this.chunkFrames, dim]),
        phone_lengths: tensor(
          this.adapter,
          BigInt64Array.from([BigInt(this.chunkFrames)]),
          [1],
        ),
        pitch: tensor(this.adapter, pitchC, [1, this.chunkFrames]),
        pitchf: tensor(this.adapter, pitchfC, [1, this.chunkFrames]),
        sid: tensor(this.adapter, BigInt64Array.from([BigInt(0)]), [1]),
      });
      const audioOut = out.audio.data as Float32Array;
      const validSamples = valid * this.hop;
      const chunkBuf =
        audioOut.length > validSamples
          ? audioOut.subarray(0, validSamples)
          : audioOut;

      if (acc.length === 0) {
        acc = new Float32Array(chunkBuf.length);
        acc.set(chunkBuf);
        continue;
      }
      // 与本块重叠的尾部做线性淡入淡出（本块淡入、上一块尾部淡出）
      const overlap = Math.min(ov, acc.length, chunkBuf.length);
      const tailStart = acc.length - overlap;
      for (let i = 0; i < overlap; i++) {
        const t = (i + 1) / (overlap + 1);
        acc[tailStart + i] = acc[tailStart + i] * (1 - t) + chunkBuf[i] * t;
      }
      const addLen = chunkBuf.length - overlap;
      if (addLen > 0) {
        const next = new Float32Array(acc.length + addLen);
        next.set(acc, 0);
        next.set(chunkBuf.subarray(overlap), acc.length);
        acc = next;
      }
    }
    const audio = acc;
    const t3 = Date.now();
    return {
      audio,
      sampleRate: this.tgtSr,
      stages: {
        contentvecMs: t1 - t0,
        f0Ms: t2 - t1,
        netGMs: t3 - t2,
        totalMs: Date.now() - t0,
      },
    };
  }
}
