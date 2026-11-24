/**
 * 线性插值重采样（任意采样率 → 16k）。
 *
 * PoC 用线性插值：语音内容特征的精度足够，设备端无需引入卷积核的
 * sinc 重采样。质量若在试听中不达标，替换此文件实现即可（管线无感）。
 */

/** 单声道 Float32 波形重采样。输出长度 = ceil(n * to / from)。 */
export const resampleLinear = (
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array => {
  if (fromRate === toRate || input.length === 0) {
    return input;
  }
  const outLen = Math.ceil((input.length * toRate) / fromRate);
  const out = new Float32Array(outLen);
  const step = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * step;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = input[i0];
    const b = i0 + 1 < input.length ? input[i0 + 1] : a;
    out[i] = a + (b - a) * frac;
  }
  return out;
};
