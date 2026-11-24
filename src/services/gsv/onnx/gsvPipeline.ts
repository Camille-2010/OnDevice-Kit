/**
 * On-device GPT-SoVITS v2 inference pipeline (ONNX).
 *
 * Role packs are precomputed on PC (export_pack.py in the GSV toolchain): the
 * reference audio's ssl codes, spectrogram and reference-text BERT features
 * are frozen into the pack, so the device only runs four models:
 *   bert.onnx -> gpt_encoder.onnx -> gpt_step.onnx (autoregressive loop)
 *   -> sovits.onnx -> 32 kHz mono float32 PCM.
 *
 * The ORT binding is injected (OrtAdapter) so the same code runs under
 * onnxruntime-react-native on device and onnxruntime-node in the test
 * harness.
 */

import {f16ToF32Array, f32ToF16Array} from './half';
import {encodeForBert, parseVocab, type BertVocab} from './wordpiece';
import {g2pChinese, phonesToIds} from './g2pChinese';
import {correctPolyphones, type G2pwTables} from './g2pw';
import {asInt64LE, asUint16LE, bytesOf} from './packBinary';

// ── ORT adapter ──

export type OrtTensorData =
  | Float32Array
  | Uint16Array
  | Int32Array
  | BigInt64Array;

export interface OrtTensorLike {
  data: OrtTensorData;
  dims: readonly number[];
}

export interface OrtSessionLike {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  /** input name -> ORT type string ('float16' | 'float32' | 'int64' …) */
  readonly inputTypes: Record<string, string>;
  run(
    feeds: Record<string, OrtTensorLike>,
  ): Promise<Record<string, OrtTensorLike>>;
  release?(): Promise<void> | void;
}

export interface OrtAdapter {
  createSession(path: string): Promise<OrtSessionLike>;
  tensorFloat32(data: Float32Array, dims: readonly number[]): OrtTensorLike;
  tensorFloat16(bits: Uint16Array, dims: readonly number[]): OrtTensorLike;
  tensorInt64(data: BigInt64Array, dims: readonly number[]): OrtTensorLike;
}

// ── voice pack ──

export interface GsvPack {
  /** normalized reference text */
  refNormText: string;
  /** phone symbol ids of the reference text */
  refPhoneIds: number[];
  /** BERT feature of reference text, raw fp16 bits, [1024, T1] */
  refBertBits: Uint16Array;
  /** ssl codes of reference audio, [1, T_codes] after squeeze */
  promptSemantic: BigInt64Array;
  /** reference spectrogram, raw fp16 bits, [1, 1025, T_ref] */
  referSpecBits: Uint16Array;
  referSpecShape: readonly number[];
}

export interface GsvModelPaths {
  bert: string;
  gptEncoder: string;
  gptStep: string;
  sovits: string;
  /** 可选：G2PW int8 消歧模型（多音字神经修正层） */
  g2pw?: string;
}

export interface GsvSynthOptions {
  speed?: number;
  temperature?: number;
  maxSteps?: number;
  /** progress: generated token count out of an estimated total */
  onProgress?: (tokens: number) => void;
}

export interface GsvSynthResult {
  /** mono 32 kHz PCM */
  audio: Float32Array;
  sampleRate: number;
  tokens: number;
  elapsedMs: number;
}

const EOS_TOKEN = 1024;
// 导出图返回 top-50 logits；官方 WebUI 采样用 top_k=15——
// 只在头部 15 个里采样，显著降低随机波动（跑调/语速不稳的来源）
const TOPK = 15;
const BERT_DIM = 1024;

export class GsvPipeline {
  private sessions: {
    bert: OrtSessionLike;
    gptEncoder: OrtSessionLike;
    gptStep: OrtSessionLike;
    sovits: OrtSessionLike;
  } | null = null;

  private g2pwSession: OrtSessionLike | null = null;

  constructor(
    private readonly adapter: OrtAdapter,
    private readonly paths: GsvModelPaths,
    private readonly pack: GsvPack,
    private readonly vocab: BertVocab,
    /** G2PW 词典/候选表（未提供则跳过神经消歧，退回 pinyin-pro） */
    private readonly g2pwTables?: G2pwTables,
    /** G2PW 注音→拼音转换表 */
    private readonly g2pwBopomofoDict?: Map<string, string>,
  ) {}

  get isLoaded(): boolean {
    return this.sessions !== null;
  }

  async load(): Promise<void> {
    if (this.sessions) {
      return;
    }
    const [bert, gptEncoder, gptStep, sovits] = await Promise.all([
      this.adapter.createSession(this.paths.bert),
      this.adapter.createSession(this.paths.gptEncoder),
      this.adapter.createSession(this.paths.gptStep),
      this.adapter.createSession(this.paths.sovits),
    ]);
    this.sessions = {bert, gptEncoder, gptStep, sovits};
    // G2PW 消歧模型（可选，提供路径+词典表时才创建）
    if (this.paths.g2pw && this.g2pwTables && this.g2pwBopomofoDict) {
      this.g2pwSession = await this.adapter.createSession(this.paths.g2pw);
    }
  }

  async release(): Promise<void> {
    const s = this.sessions;
    this.sessions = null;
    const g2pw = this.g2pwSession;
    this.g2pwSession = null;
    if (!s) {
      return;
    }
    await Promise.all(
      [s.bert, s.gptEncoder, s.gptStep, s.sovits, g2pw]
        .filter(Boolean)
        .map(m => m!.release?.() ?? Promise.resolve()),
    );
  }

  /** Synthesize Chinese text with the loaded role pack. */
  async synthesize(
    text: string,
    opts: GsvSynthOptions = {},
  ): Promise<GsvSynthResult> {
    const sess = this.sessions;
    if (!sess) {
      throw new Error('GsvOnnx: pipeline not loaded');
    }
    const t0 = Date.now();
    const speed = opts.speed ?? 1;
    // 官方 top_k=15 + 温度 1.0 的保守度更高；导出图固定 top-50，
    // 用温度 0.75 收紧分布，显著减少跑调/吞字/赶拍
    const temperature = opts.temperature ?? 0.75;
    // KV cache 预分配 1000：生成步数必须收在边界内，否则 ScatterElements 越界
    const maxSteps = opts.maxSteps ?? 900;

    // 1. text -> phones（有 G2PW 时先神经消歧，覆盖多音字读音再变调）
    const overrides =
      this.g2pwSession && this.g2pwTables && this.g2pwBopomofoDict
        ? await correctPolyphones(
            this.adapter,
            this.g2pwSession,
            this.g2pwTables,
            this.vocab.map,
            this.g2pwBopomofoDict,
            text,
          ).catch(() => undefined)
        : undefined;
    const {phones, word2ph, normText} = g2pChinese(text, overrides);
    if (phones.length === 0) {
      throw new Error('GsvOnnx: 没有可合成的中文内容');
    }
    const phoneIds = phonesToIds(phones);
    const allPhoneIds = [...this.pack.refPhoneIds, ...phoneIds];

    // 2. BERT features for the synthesis text, expanded per word2ph
    const bert2 = await this.runBert(sess.bert, normText, word2ph);
    const bertAll = this.concatBert(this.pack.refBertBits, bert2);

    // 3. GPT encoder (prompt + text) -> initial KV cache + first sample
    const encOut = await sess.gptEncoder.run({
      phoneme_ids: this.adapter.tensorInt64(
        BigInt64Array.from(allPhoneIds.map(BigInt)),
        [1, allPhoneIds.length],
      ),
      prompts: this.adapter.tensorInt64(this.pack.promptSemantic, [
        1,
        this.pack.promptSemantic.length,
      ]),
      bert_feature: this.feedHalf(
        sess.gptEncoder,
        'bert_feature',
        bertAll.bits,
        [1, BERT_DIM, bertAll.length],
      ),
    });

    let currentSample = this.sampleTopk(
      encOut.topk_values,
      encOut.topk_indices,
      temperature,
    );
    const generated: number[] = [currentSample];
    const xLen = encOut.x_len.data as BigInt64Array;
    const yLen = encOut.y_len.data as BigInt64Array;
    let kCache = encOut.k_cache;
    let vCache = encOut.v_cache;
    opts.onProgress?.(generated.length);

    // 4. autoregressive loop
    let steps = 1;
    for (let i = 0; i < maxSteps; i++) {
      const stepOut = await sess.gptStep.run({
        samples: this.adapter.tensorInt64(
          BigInt64Array.from([BigInt(currentSample)]),
          [1, 1],
        ),
        k_cache: this.cacheTensor(sess.gptStep, 'k_cache', kCache),
        v_cache: this.cacheTensor(sess.gptStep, 'v_cache', vCache),
        x_len: this.adapter.tensorInt64(BigInt64Array.from([xLen[0]]), [1]),
        y_len: this.adapter.tensorInt64(BigInt64Array.from([yLen[0]]), [1]),
        idx: this.adapter.tensorInt64(BigInt64Array.from([BigInt(i)]), [1]),
      });
      kCache = stepOut.k_cache_new;
      vCache = stepOut.v_cache_new;
      currentSample = this.sampleTopk(
        stepOut.topk_values,
        stepOut.topk_indices,
        temperature,
      );
      generated.push(currentSample);
      steps++;
      opts.onProgress?.(generated.length);
      if (currentSample === EOS_TOKEN) {
        break;
      }
      // 复读止损：合成文本与参考相近时 AR 会陷入循环复读，
      // 检测 16/30 token 窗口重复，命中即截断（音频在截断处自然收尾）
      const L = generated.length;
      if (L >= 60) {
        const a = generated.slice(L - 30).join(',');
        const b = generated.slice(L - 60, L - 30).join(',');
        if (a === b) {
          generated.length = L - 30;
          break;
        }
      }
      if (L >= 32) {
        const a = generated.slice(L - 16).join(',');
        const b = generated.slice(L - 32, L - 16).join(',');
        if (a === b) {
          generated.length = L - 16;
          break;
        }
      }
    }

    // 5. strip EOS + assemble semantic tokens (prompt excluded)
    let gen = generated;
    if (gen[gen.length - 1] === EOS_TOKEN) {
      gen = gen.slice(0, -1);
    }
    if (gen.length === 0) {
      throw new Error('GsvOnnx: 未生成语义 token');
    }
    const semantic = new BigInt64Array(gen.length);
    for (let i = 0; i < gen.length; i++) {
      semantic[i] = BigInt(gen[i]);
    }

    // 6. SoVITS vocoder (exported graph: speed scalar, noise_scale baked in)
    const sovOut = await sess.sovits.run({
      pred_semantic: this.adapter.tensorInt64(semantic, [1, 1, gen.length]),
      text_seq: this.adapter.tensorInt64(
        BigInt64Array.from(phoneIds.map(BigInt)),
        [1, phoneIds.length],
      ),
      refer_spec: this.feedHalf(
        sess.sovits,
        'refer_spec',
        this.pack.referSpecBits,
        this.pack.referSpecShape,
      ),
      speed: this.feedScalar(sess.sovits, 'speed', speed),
    });
    const audioOut = sovOut[Object.keys(sovOut)[0]];
    const audio = this.toF32(audioOut);

    return {
      audio,
      sampleRate: 32000,
      tokens: steps,
      elapsedMs: Date.now() - t0,
    };
  }

  // ── internals ──

  /** Feed a KV cache tensor back, adapting dtype if the model wants the other precision. */
  private cacheTensor(
    sess: OrtSessionLike,
    name: string,
    t: OrtTensorLike,
  ): OrtTensorLike {
    const want = sess.inputTypes[name];
    const have = t.data instanceof Uint16Array ? 'float16' : 'float32';
    if (want === have || (want !== 'float32' && want !== 'float16')) {
      return t;
    }
    return want === 'float32'
      ? this.adapter.tensorFloat32(f16ToF32Array(t.data as Uint16Array), t.dims)
      : this.adapter.tensorFloat16(
          f32ToF16Array(t.data as Float32Array),
          t.dims,
        );
  }

  /** Feed fp16-bits data, converting to fp32 when the model expects it. */
  private feedHalf(
    sess: OrtSessionLike,
    name: string,
    bits: Uint16Array,
    dims: readonly number[],
  ): OrtTensorLike {
    return sess.inputTypes[name] === 'float32'
      ? this.adapter.tensorFloat32(f16ToF32Array(bits), dims)
      : this.adapter.tensorFloat16(bits, dims);
  }

  /** Feed a float scalar in the dtype the model wants. */
  private feedScalar(
    sess: OrtSessionLike,
    name: string,
    value: number,
  ): OrtTensorLike {
    return sess.inputTypes[name] === 'float16'
      ? this.adapter.tensorFloat16(f32ToF16Array(Float32Array.of(value)), [1])
      : this.adapter.tensorFloat32(Float32Array.of(value), [1]);
  }

  /** Decode any float output (fp16 bits or fp32) to Float32Array. */
  private toF32(t: OrtTensorLike): Float32Array {
    return t.data instanceof Float32Array
      ? t.data
      : f16ToF32Array(t.data as Uint16Array);
  }

  /** Run BERT for synthesis text and expand to phone level via word2ph. */
  private async runBert(
    sess: OrtSessionLike,
    normText: string,
    word2ph: number[],
  ): Promise<Uint16Array> {
    const enc = encodeForBert(this.vocab, normText);
    const out = await sess.run({
      input_ids: this.adapter.tensorInt64(enc.inputIds, [
        1,
        enc.inputIds.length,
      ]),
      attention_mask: this.adapter.tensorInt64(enc.attentionMask, [
        1,
        enc.attentionMask.length,
      ]),
      token_type_ids: this.adapter.tensorInt64(enc.tokenTypeIds, [
        1,
        enc.tokenTypeIds.length,
      ]),
    });
    const hidden = out.hidden_states;
    // [1, T_bert, 1024] -> drop [CLS]/[SEP] -> tile per word2ph
    const data =
      hidden.data instanceof Float32Array
        ? hidden.data
        : f16ToF32Array(hidden.data as Uint16Array);
    const T = hidden.dims[1];
    const res = data.subarray(1 * BERT_DIM, (T - 1) * BERT_DIM); // [T-2, 1024]

    const total = word2ph.reduce((a, b) => a + b, 0);
    if (T - 2 !== word2ph.length) {
      throw new Error(
        `GsvOnnx: BERT token 数 ${T - 2} 与 word2ph ${word2ph.length} 不一致（文本含生僻字符?）`,
      );
    }
    const bits = new Uint16Array(total * BERT_DIM);
    let w = 0;
    const f32 = new Float32Array(BERT_DIM);
    for (let i = 0; i < word2ph.length; i++) {
      const off = i * BERT_DIM;
      for (let d = 0; d < BERT_DIM; d++) {
        f32[d] = res[off + d];
      }
      const f16 = f32ToF16Array(f32);
      for (let r = 0; r < word2ph[i]; r++) {
        bits.set(f16, w);
        w += BERT_DIM;
      }
    }
    return bits;
  }

  /** Concat reference BERT bits with synthesis BERT bits along the time axis. */
  private concatBert(
    refBits: Uint16Array,
    textBits: Uint16Array,
  ): {bits: Uint16Array; length: number} {
    const refLen = refBits.length / BERT_DIM;
    const textLen = textBits.length / BERT_DIM;
    const bits = new Uint16Array(refBits.length + textBits.length);
    bits.set(refBits, 0);
    bits.set(textBits, refBits.length);
    return {bits, length: refLen + textLen};
  }

  /** Softmax sample from top-k logits (fp16 bits + int64 indices). */
  private sampleTopk(
    topkValues: OrtTensorLike,
    topkIndices: OrtTensorLike,
    temperature: number,
  ): number {
    // 模型输出经 fix_fp16_outputs.py 手术后回传 fp32；旧 fp16 导出走位转换
    const vals =
      topkValues.data instanceof Float32Array
        ? topkValues.data
        : f16ToF32Array(topkValues.data as Uint16Array);
    const idx = topkIndices.data as BigInt64Array;
    const k = Math.min(TOPK, vals.length);
    let max = -Infinity;
    for (let i = 0; i < k; i++) {
      const v = vals[i] / temperature;
      vals[i] = v;
      if (v > max) {
        max = v;
      }
    }
    let sum = 0;
    const probs = new Float64Array(k);
    for (let i = 0; i < k; i++) {
      probs[i] = Math.exp(vals[i] - max);
      sum += probs[i];
    }
    let r = Math.random() * sum;
    for (let i = 0; i < k; i++) {
      r -= probs[i];
      if (r <= 0) {
        return Number(idx[i]);
      }
    }
    return Number(idx[k - 1]);
  }
}

// ── pack loading helpers (pure; file IO stays outside) ──

export interface GsvPackFiles {
  meta: string; // meta.json content
  refBert: ArrayBuffer | Uint8Array; // fp16 bits
  promptSemantic: ArrayBuffer | Uint8Array; // int64
  referSpec: ArrayBuffer | Uint8Array; // fp16 bits
}

export function parseGsvPack(files: GsvPackFiles): GsvPack {
  // meta.json 是模型包自带的文件，损坏/版本不匹配时给一条可读错误，
  // 避免在推理链里抛裸 SyntaxError 让人无从判断。
  let meta: {
    refNormText: string;
    refPhonesIds: number[];
    refBertShape: number[];
    referSpecShape: number[];
    promptSemanticLen: number;
  };
  try {
    meta = JSON.parse(files.meta);
  } catch (error) {
    throw new Error(
      `音色包 meta.json 解析失败，请重新导入该音色包（${String(error)}）`,
    );
  }
  // 导出为 [1,1,T] int64（v2 单量化器）：整段拉平即 [1,T]，顺序与 Python
  // 的 codes[0, 0] 完全一致。注意不能用 meta.promptSemanticLen 做截断——
  // 它历史上误存了 shape[1]（=1），按它裁剪会把提示语义砍到只剩 1 个 token。
  const promptSemantic = asInt64LE(bytesOf(files.promptSemantic));
  return {
    refNormText: meta.refNormText,
    refPhoneIds: meta.refPhonesIds,
    refBertBits: asUint16LE(bytesOf(files.refBert)),
    promptSemantic: promptSemantic,
    referSpecBits: asUint16LE(bytesOf(files.referSpec)),
    referSpecShape: meta.referSpecShape,
  };
}

/** Parse the bundled vocab asset. */
export function loadVocabFromText(text: string): BertVocab {
  return parseVocab(text);
}
