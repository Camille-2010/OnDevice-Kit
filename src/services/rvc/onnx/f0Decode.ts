/**
 * FCPE salience → F0（Hz）解码，复刻 rtrvc.py `get_f0_fcpe` 的
 * local_argmax 语义：
 *   1. 逐帧取最大概率桶 ±4 桶窗口内做加权质心（亚桶精度）
 *   2. 置信度 ≤ 0.006 的帧判为无声（f0 = 0）
 *   3. 无声帧用有声帧线性插值补齐
 *   4. 乘 2^(f0UpKey/12) 做变调（男→女一般 +12）
 */
import {FCPE_CENT_TABLE} from './centTable';

const HALF_WINDOW = 4; // 峰值桶 ±4 的 9 桶窗口
const CONFIDENCE_THRESHOLD = 0.006;

/**
 * @param salience FCPE 输出 [frames, 360]（sigmoid 概率）
 * @param f0UpKey 变调半音数（可为负）
 * @returns 与输入同帧数的 F0（Hz），无声段已插值
 */
export const decodeF0 = (
  salience: Float32Array,
  frameCount: number,
  f0UpKey: number = 0,
): Float32Array => {
  const bins = FCPE_CENT_TABLE.length;
  const f0 = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const base = f * bins;
    // 1) 峰值桶
    let maxIdx = 0;
    let maxVal = -Infinity;
    for (let b = 0; b < bins; b++) {
      const v = salience[base + b];
      if (v > maxVal) {
        maxVal = v;
        maxIdx = b;
      }
    }
    // 2) ±4 桶加权质心
    let num = 0;
    let den = 0;
    for (let d = -HALF_WINDOW; d <= HALF_WINDOW; d++) {
      const idx = Math.min(bins - 1, Math.max(0, maxIdx + d));
      const w = salience[base + idx];
      num += FCPE_CENT_TABLE[idx] * w;
      den += w;
    }
    let cents = num / (den + 1e-9);
    // 3) 置信度门限 → 无声
    if (maxVal <= CONFIDENCE_THRESHOLD) {
      cents = -Infinity;
    }
    f0[f] = cents === -Infinity ? 0 : 10 * Math.pow(2, cents / 1200);
  }
  // 4) 无声段线性插值
  let first = -1;
  let last = -1;
  for (let f = 0; f < frameCount; f++) {
    if (f0[f] > 0) {
      if (first === -1) {
        first = f;
      }
      last = f;
    }
  }
  if (first === -1) {
    return f0; // 全无声：保持全 0
  }
  let prev = first;
  for (let f = 0; f < first; f++) {
    f0[f] = f0[first];
  }
  for (let f = first + 1; f < frameCount; f++) {
    if (f0[f] > 0) {
      const gap = f - prev;
      if (gap > 1) {
        const a = f0[prev];
        const b = f0[f];
        for (let g = 1; g < gap; g++) {
          f0[prev + g] = a + ((b - a) * g) / gap;
        }
      }
      prev = f;
    }
  }
  for (let f = last + 1; f < frameCount; f++) {
    f0[f] = f0[last];
  }
  // 5) 变调
  if (f0UpKey !== 0) {
    const ratio = Math.pow(2, f0UpKey / 12);
    for (let f = 0; f < frameCount; f++) {
      f0[f] *= ratio;
    }
  }
  return f0;
};

/**
 * F0 → RVC 256-bin 粗化音高（rtrvc.py `get_f0_post` 的 JS 版）。
 * 输出 int64（BigInt64Array），直接喂 net_g 的 pitch 输入。
 */
export const f0ToCoarse = (f0: Float32Array): BigInt64Array => {
  const f0MelMin = 1127 * Math.log(1 + 50 / 700);
  const f0MelMax = 1127 * Math.log(1 + 1100 / 700);
  const out = new BigInt64Array(f0.length);
  for (let i = 0; i < f0.length; i++) {
    let mel = 1127 * Math.log(1 + f0[i] / 700);
    if (mel > 0) {
      mel = ((mel - f0MelMin) * 254) / (f0MelMax - f0MelMin) + 1;
    }
    mel = Math.min(255, Math.max(1, mel));
    out[i] = BigInt(Math.round(mel));
  }
  return out;
};
