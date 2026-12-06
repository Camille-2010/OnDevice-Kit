/**
 * PC 端（onnxruntime-node）跑同一份 RvcPipeline，验证转换输出是否正常。
 *
 * 与 GSV 的双环境测试同模式：OrtAdapter 注入，管线代码零改动。
 * 需要 poc/rvc-export/models 下的真实模型（378MB+48MB+110MB），
 * 不在 CI 里跑（jest --testPathIgnorePatterns 不排除它，用文件存在性
 * 自行 skip）。
 *
 * 产物：poc/rvc-export/js_pipeline_out.wav —— 用 PC 工具分析频谱就能
 * 判断「是不是正常的说话声」（有 200Hz 基频谐波结构、能量非零）。
 */
import * as fs from 'fs';
import * as path from 'path';

import {RvcPipeline} from '../rvcPipeline';
import type {
  OrtAdapter,
  OrtSessionLike,
  OrtTensorLike,
} from '../../../gsv/onnx/gsvPipeline';

const MODELS_DIR = path.resolve(
  __dirname,
  '../../../../../poc/rvc-export/models',
);
const NET_G = path.resolve(
  __dirname,
  '../../../../../poc/rvc-export/models/f0g40k.onnx',
);
const OUT_WAV = path.resolve(
  __dirname,
  '../../../../../poc/rvc-export/js_pipeline_out.wav',
);

type OrtModule = {
  InferenceSession: {
    create: (path: string, opts?: unknown) => Promise<any>;
  };
  Tensor: new (type: string, data: unknown, dims: unknown) => any;
};

const makeNodeAdapter = (ort: OrtModule): OrtAdapter => ({
  createSession: async (p: string) => {
    const session = await ort.InferenceSession.create(p, {
      executionProviders: ['cpu'],
    });
    const like: OrtSessionLike = {
      inputNames: session.inputNames,
      outputNames: session.outputNames,
      inputTypes: Object.fromEntries(
        session.inputMetadata.map((m: any) => [m.name, m.type ?? '']),
      ),
      run: async (feeds: Record<string, OrtTensorLike>) => {
        const map: Record<string, any> = {};
        for (const [k, v] of Object.entries(feeds)) {
          const type = v.data instanceof BigInt64Array ? 'int64' : 'float32';
          map[k] = new ort.Tensor(type, v.data, v.dims as never);
        }
        const out = await session.run(map);
        const wrapped: Record<string, OrtTensorLike> = {};
        for (const [k, v] of Object.entries(out)) {
          const tv = v as {data: unknown; dims: unknown};
          wrapped[k] = {
            data: tv.data as any,
            dims: tv.dims as readonly number[],
          };
        }
        return wrapped;
      },
      release: () => session.release(),
    };
    return like;
  },
  tensorFloat32: (data, dims) => ({data, dims}),
  tensorFloat16: (bits, dims) => ({data: bits, dims}),
  tensorInt64: (data, dims) => ({data, dims}),
});

const encodeWav16 = (pcm: Float32Array, sampleRate: number): Buffer => {
  const int16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const v = Math.max(-1, Math.min(1, pcm[i]));
    int16[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + int16.length * 2, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(int16.length * 2, 40);
  return Buffer.concat([
    header,
    Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength),
  ]);
};

// ⚠️ 默认 skip：jest 的 vm 沙箱里 Float32Array 与原生模块（C++ 绑定）返回的
// 不是同一个 realm，ORT 给输出建 Tensor 时 instanceof 检查必炸（输入是 jest
// realm 建的所以没事，输出数据是宿主 realm 的）。模型在、且确实要对拍时用
// RVC_PC_PARITY=1 npx jest ... 手动跑；常规对拍建议照 GSV 的模式写成 node 脚本。
const itOrModels =
  fs.existsSync(NET_G) && process.env.RVC_PC_PARITY === '1' ? it : it.skip;

describe('RvcPipeline on PC (onnxruntime-node)', () => {
  itOrModels(
    'converts a 2s synthetic clip with audible, speech-like output',
    async () => {
      const ort: OrtModule = require('onnxruntime-node');
      const meta = JSON.parse(
        fs.readFileSync(NET_G + '.meta.json', 'utf8'),
      ) as {tgtSr: number; hop: number; chunkFrames: number};
      const pipeline = await RvcPipeline.create(
        makeNodeAdapter(ort),
        {
          contentvec: path.join(MODELS_DIR, 'contentvec_nomask.onnx'),
          f0: path.join(MODELS_DIR, 'fcpe.onnx'),
          netG: NET_G,
        },
        {
          chunkFrames: meta.chunkFrames,
          hop: meta.hop,
          tgtSr: meta.tgtSr,
        },
      );
      try {
        // 2 秒合成人声样信号（与真机「机型验证」同款）
        const sr = 16000;
        const n = meta.chunkFrames * 160;
        const wav = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          const f0 = 200 * (1 + 0.03 * Math.sin(2 * Math.PI * 5 * t));
          const s =
            Math.sin(2 * Math.PI * f0 * t) +
            Math.sin(4 * Math.PI * f0 * t) / 2 +
            Math.sin(6 * Math.PI * f0 * t) / 3;
          wav[i] = s * 0.5 * (1 + Math.sin(2 * Math.PI * 1.7 * t)) * 0.3;
        }
        const r = await pipeline.convert(wav);

        const stats = {
          samples: r.audio.length,
          rms: Math.sqrt(
            r.audio.reduce((a, v) => a + v * v, 0) / r.audio.length,
          ),
          peak: Math.max(...Array.from(r.audio, Math.abs)),
          nan: Array.from(r.audio).some(v => Number.isNaN(v)),
        };

        console.log(
          'PC pipeline stats:',
          JSON.stringify(stats),
          'stages:',
          JSON.stringify(r.stages),
        );

        // 输出必须是「有能量的有限值」：静音或 NaN 都说明管线断了
        expect(stats.nan).toBe(false);
        expect(stats.samples).toBeGreaterThan(0);
        expect(stats.rms).toBeGreaterThan(0.005);
        expect(stats.peak).toBeGreaterThan(0.05);

        fs.writeFileSync(OUT_WAV, encodeWav16(r.audio, r.sampleRate));

        console.log('written', OUT_WAV);
      } finally {
        await pipeline.release();
      }
    },
    300000,
  );
});
