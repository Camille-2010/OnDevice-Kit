import {decodeF0, f0ToCoarse} from '../f0Decode';
import {FCPE_CENT_TABLE} from '../centTable';

/** 构造一个以指定 Hz 为中心的 salience（正态形状，峰在最近桶）。 */
const makeSalience = (f0Hz: number, frames: number): Float32Array => {
  const bins = FCPE_CENT_TABLE.length;
  const centsTarget = 1200 * Math.log2(f0Hz / 10);
  const sal = new Float32Array(frames * bins);
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < bins; b++) {
      const d = Math.abs(FCPE_CENT_TABLE[b] - centsTarget);
      sal[f * bins + b] = Math.exp(-(d * d) / (2 * 50 * 50)) * 0.9;
    }
  }
  return sal;
};

describe('decodeF0', () => {
  it('decodes a voiced tone to ~its frequency', () => {
    const f0 = decodeF0(makeSalience(220, 10), 10, 0);
    for (const v of f0) {
      expect(v).toBeGreaterThan(210);
      expect(v).toBeLessThan(230);
    }
  });

  it('marks low-confidence frames as unvoiced (0)', () => {
    const sal = new Float32Array(5 * FCPE_CENT_TABLE.length); // 全 0
    const f0 = decodeF0(sal, 5, 0);
    for (const v of f0) {
      expect(v).toBe(0);
    }
  });

  it('interpolates unvoiced gaps between voiced frames', () => {
    const bins = FCPE_CENT_TABLE.length;
    const sal = new Float32Array(5 * bins);
    for (let f of [0, 4]) {
      const tone = makeSalience(220, 1);
      sal.set(tone, f * bins);
    }
    const f0 = decodeF0(sal, 5, 0);
    expect(f0[0]).toBeGreaterThan(0);
    expect(f0[4]).toBeGreaterThan(0);
    // 中间的无声帧被插值补齐
    expect(f0[2]).toBeGreaterThan(0);
    expect(f0[2]).toBeCloseTo((f0[0] + f0[4]) / 2, 0);
  });

  it('shifts pitch by semitones (f0UpKey)', () => {
    const base = decodeF0(makeSalience(220, 4), 4, 0);
    const up = decodeF0(makeSalience(220, 4), 4, 12);
    expect(up[0] / base[0]).toBeCloseTo(2, 1); // +12 半音 = 2 倍频
  });
});

describe('f0ToCoarse', () => {
  it('clamps to the 1..255 RVC range', () => {
    const out = f0ToCoarse(new Float32Array([0, 1, 440, 100000]));
    expect(out[0]).toBeGreaterThanOrEqual(1n);
    expect(out[3]).toBeLessThanOrEqual(255n);
  });

  it('maps A4 (440Hz) into a plausible mel-bin', () => {
    const out = f0ToCoarse(new Float32Array([440]));
    // 440Hz → mel ≈ 1127*ln(1+440/700) ≈ 589；落在 1..255 刻度中段
    const v = Number(out[0]);
    expect(v).toBeGreaterThan(100);
    expect(v).toBeLessThan(200);
  });
});
