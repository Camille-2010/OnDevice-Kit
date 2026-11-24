import {resampleLinear} from '../resample';

describe('resampleLinear', () => {
  it('returns the same buffer when rates match', () => {
    const x = new Float32Array([1, 2, 3]);
    expect(resampleLinear(x, 16000, 16000)).toBe(x);
  });

  it('handles empty input', () => {
    expect(resampleLinear(new Float32Array(0), 44100, 16000).length).toBe(0);
  });

  it('downsamples a constant signal exactly', () => {
    const x = new Float32Array(44100).fill(0.5);
    const out = resampleLinear(x, 44100, 16000);
    expect(out.length).toBe(16000);
    for (const v of out) {
      expect(v).toBeCloseTo(0.5, 5);
    }
  });

  it('upsamples a ramp without overshoot', () => {
    const x = new Float32Array([0, 1]);
    const out = resampleLinear(x, 1000, 2000);
    // 输出长度 ceil(2*2)=4：0, .5, 1, 1（末值保持）
    expect(out.length).toBe(4);
    expect(out[0]).toBeCloseTo(0, 5);
    expect(out[1]).toBeCloseTo(0.5, 5);
    expect(out[2]).toBeCloseTo(1, 5);
    expect(out[3]).toBeCloseTo(1, 5);
  });

  it('never exceeds source bounds for a bounded signal', () => {
    const x = new Float32Array(4800);
    for (let i = 0; i < x.length; i++) {
      x[i] = Math.sin((2 * Math.PI * 220 * i) / 48000);
    }
    const out = resampleLinear(x, 48000, 16000);
    for (const v of out) {
      expect(Math.abs(v)).toBeLessThanOrEqual(1.0001);
    }
  });
});
