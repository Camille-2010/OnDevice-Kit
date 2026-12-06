/**
 * 「机型验证」基准：一台手机到底能不能跑本地音色转换。
 *
 * 流程：合成一段 chunkSec 秒的 16k 人声样信号 → 加载三 session（计时）
 * → 全管线转换（分段计时）→ 释放 → 给结论。
 *
 * 门槛（Stage 2 go/no-go）：
 *   go   ：RTF ≤ 1.0 且无错误（理想 ≤ 0.5）
 *   slow ：RTF > 1.0（能跑但比实时慢，体验差）
 *   fail ：加载/推理抛错（内存不够 / 模型不完整）
 * 结果 JSON 由 UI 直接展示。
 */
import DeviceInfo from 'react-native-device-info';
import RNFS from '@dr.pogodin/react-native-fs';

import {rnOrtAdapter} from '../../gsv/onnx/rnAdapter';
import {floatPcmToInt16, encodeWav16} from '../../gsv/onnx/wavOut';
import {bytesToBase64} from '../../tts/cloudPlayer';
import {RvcPipeline} from './rvcPipeline';
import type {RvcPipelinePaths} from './rvcPipeline';

export interface RvcBenchmarkResult {
  ok: boolean;
  error?: string;
  deviceRamBytes: number;
  freeDiskBytes: number;
  sessionsLoadedMs: number;
  stages: {
    contentvecMs: number;
    f0Ms: number;
    netGMs: number;
    totalMs: number;
  };
  /** 测试音频时长（秒） */
  clipSec: number;
  /** 总耗时 / 音频时长，<1 即快于实时 */
  rtf: number;
  verdict: 'go' | 'fast' | 'slow' | 'fail';
  verdictText: string;
  /** 转换结果音频（试听用；fail 时缺省） */
  audio?: Float32Array;
  sampleRate?: number;
}

/** 合成人声样信号（基频+谐波+颤音+包络），与 PC ground truth 同款。
 *
 * ⚠️ 相位必须逐步积分（phase += 2πf/sr），不能用 sin(2π·f(t)·t) 直接写：
 * f0 随时间变化时后者的瞬时频率 = f0 + t·f0'(t)，会随时间线性漂移——
 * 信号本质是个滑音哨子，FCPE 忠实追踪后喂给 net_g 的就是 200→800Hz
 * 的扫频，产出「不是人的声音」（2026-11-03 机型验证试听怪声的根因）。
 */
export const makeSynthVoice = (sec: number, sr: number): Float32Array => {
  const n = Math.floor(sec * sr);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f0 = 200 * (1 + 0.03 * Math.sin(2 * Math.PI * 5 * t));
    phase += (2 * Math.PI * f0) / sr;
    const s =
      Math.sin(phase) +
      Math.sin(2 * phase) / 2 +
      Math.sin(3 * phase) / 3 +
      Math.sin(4 * phase) / 4 +
      Math.sin(5 * phase) / 5;
    const env = 0.5 * (1 + Math.sin(2 * Math.PI * 1.7 * t));
    out[i] = s * env * 0.3;
  }
  return out;
};

export const runRvcBenchmark = async (
  paths: RvcPipelinePaths,
  meta: {chunkFrames: number; hop: number; tgtSr: number; chunkSec: number},
  clipSec?: number,
): Promise<RvcBenchmarkResult> => {
  const result: RvcBenchmarkResult = {
    ok: false,
    deviceRamBytes: 0,
    freeDiskBytes: 0,
    sessionsLoadedMs: 0,
    stages: {contentvecMs: 0, f0Ms: 0, netGMs: 0, totalMs: 0},
    clipSec: clipSec ?? meta.chunkSec,
    rtf: Infinity,
    verdict: 'fail',
    verdictText: '',
  };
  try {
    result.deviceRamBytes = await DeviceInfo.getTotalMemory();
    result.freeDiskBytes = await DeviceInfo.getFreeDiskStorage('important');

    const t0 = Date.now();
    const pipeline = await RvcPipeline.create(rnOrtAdapter, paths, meta);
    result.sessionsLoadedMs = Date.now() - t0;
    try {
      const wav = makeSynthVoice(result.clipSec, 16000);
      const r = await pipeline.convert(wav);
      result.stages = r.stages;
      result.audio = r.audio;
      result.sampleRate = r.sampleRate;
      result.rtf = r.stages.totalMs / (result.clipSec * 1000);
      result.ok = true;

      // ── 诊断：统计 + 落盘 WAV（adb pull 分析设备端输出是否正常）──
      let rms = 0;
      let peak = 0;
      let hasNaN = false;
      for (const v of r.audio) {
        rms += v * v;
        const a = Math.abs(v);
        if (a > peak) {
          peak = a;
        }
        if (Number.isNaN(v)) {
          hasNaN = true;
        }
      }
      rms = Math.sqrt(rms / Math.max(1, r.audio.length));

      console.log(
        `[RVC] convert done: samples=${r.audio.length} rms=${rms.toFixed(4)} peak=${peak.toFixed(3)} nan=${hasNaN}`,
      );
      try {
        const pcm16 = floatPcmToInt16(r.audio);
        const wavBytes = encodeWav16(pcm16, r.sampleRate);
        // 写到外部存储：release 包 run-as 进不了内部目录，adb 直读
        // /sdcard/Android/data/<pkg>/files/ 才拉得出来
        const dir = `${RNFS.ExternalDirectoryPath}/rvc`;
        await RNFS.mkdir(dir).catch(() => {});
        await RNFS.writeFile(
          `${dir}/last_benchmark.wav`,
          bytesToBase64(wavBytes),
          'base64',
        );

        console.log(`[RVC] wav saved: ${dir}/last_benchmark.wav`);
      } catch (dumpErr) {
        console.warn('[RVC] wav dump failed:', dumpErr);
      }

      if (result.rtf <= 0.5) {
        result.verdict = 'fast';
        result.verdictText = `能跑，且明显快于实时（RTF ${result.rtf.toFixed(2)}）`;
      } else if (result.rtf <= 1.0) {
        result.verdict = 'go';
        result.verdictText = `能跑（RTF ${result.rtf.toFixed(2)}，快于实时）`;
      } else {
        result.verdict = 'slow';
        result.verdictText = `能出声但慢于实时（RTF ${result.rtf.toFixed(2)}），体验差`;
      }
    } finally {
      await pipeline.release();
    }
  } catch (e) {
    result.verdict = 'fail';
    result.error = e instanceof Error ? e.message : String(e);
    result.verdictText = `跑不起来：${result.error}`;
  }
  return result;
};
