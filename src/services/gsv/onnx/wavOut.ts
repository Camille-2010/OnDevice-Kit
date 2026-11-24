/**
 * Float32 mono PCM -> 16-bit WAV file bytes / playback helpers for the
 * on-device GSV pipeline (32 kHz mono, matching api_v2 cloud output).
 */

import {
  bytesToBase64,
  playPcmBase64,
  stopPcmPlayback,
} from '../../tts/cloudPlayer';

export function floatPcmToInt16(pcm: Float32Array): Int16Array {
  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/** Encode mono 16-bit PCM as a RIFF/WAVE byte array. */
export function encodeWav16(pcm: Int16Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + pcm.length * 2);
  const dv = new DataView(bytes.buffer);
  const w = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      dv.setUint8(off + i, s.charCodeAt(i));
    }
  };
  w(0, 'RIFF');
  dv.setUint32(4, 36 + pcm.length * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  w(36, 'data');
  dv.setUint32(40, pcm.length * 2, true);
  new Uint8Array(dv.buffer).set(
    new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.length * 2),
    44,
  );
  return bytes;
}

// ── 音色 EQ（peaking biquad 级联）──
// 频谱分析实测：端侧输出 1-4k 过量（金属感），4-12k 缺失（闷）。
// 三个 peaking biquad 级联校正，参数按官方原声频谱分布校准（2026-11-15）。
// O(n) 纯 JS 滤波，短音频开销可忽略。

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function peakingEq(
  sr: number,
  f0: number,
  gainDb: number,
  q: number,
): BiquadCoeffs {
  const a = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sr;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha / a;
  return {
    b0: (1 + alpha * a) / a0,
    b1: (-2 * cosW) / a0,
    b2: (1 - alpha * a) / a0,
    a1: (-2 * cosW) / a0,
    a2: (1 - alpha / a) / a0,
  };
}

/** 频段校正参数（对应实测：1-4k 24.1%→目标 11.6%，4-8k 1.7%→目标 10.4%） */
const TIMBRE_EQ_STAGES: Array<{f0: number; gainDb: number; q: number}> = [
  {f0: 2500, gainDb: -3.5, q: 1.0}, // 压 1-4k 金属感
  {f0: 6000, gainDb: 8.0, q: 1.0}, // 提 4-8k 清晰度
  {f0: 10000, gainDb: 6.0, q: 1.0}, // 提 8-12k 亮度
];

function applyBiquadCascade(
  data: Float32Array,
  stages: BiquadCoeffs[],
): Float32Array {
  for (const c of stages) {
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < data.length; i++) {
      const x0 = data[i];
      const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      data[i] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
  }
  return data;
}

/** 播放前的音色均衡 + 防削波 */
export function applyTimbreEq(
  pcm: Float32Array,
  sampleRate: number,
): Float32Array {
  const out = pcm.slice();
  const stages = TIMBRE_EQ_STAGES.map(s =>
    peakingEq(sampleRate, s.f0, s.gainDb, s.q),
  );
  applyBiquadCascade(out, stages);
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const v = Math.abs(out[i]);
    if (v > peak) {
      peak = v;
    }
  }
  if (peak > 0.95) {
    const scale = 0.95 / peak;
    for (let i = 0; i < out.length; i++) {
      out[i] *= scale;
    }
  }
  return out;
}

/** Play synthesized mono float PCM through EQ + native player. */
export function playPcm32k(pcm: Float32Array): void {
  const eqPcm = applyTimbreEq(pcm, 32000);
  const i16 = floatPcmToInt16(eqPcm);
  const u8 = new Uint8Array(i16.buffer, i16.byteOffset, i16.byteLength);
  playPcmBase64(bytesToBase64(u8), 32000, 1);
}

export {stopPcmPlayback};
