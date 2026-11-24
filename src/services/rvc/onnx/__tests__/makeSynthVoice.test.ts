/**
 * makeSynthVoice 回归：测试信号的瞬时频率必须稳定在基频附近。
 *
 * 历史 bug：相位用 sin(2π·f(t)·t) 直接生成，f0 随时间变化时瞬时频率
 * = f0 + t·f0'(t) 会线性漂移（10 秒漂到 ~800Hz），FCPE 忠实追踪这个
 * 滑音哨子 → net_g 输出「不是人的声音」。修复 = 相位逐步积分。
 * 用过零率检测：200Hz 正弦的过零率 ≈ 2×200/秒，漂移版会远超此值。
 */
import {makeSynthVoice} from '../rvcBenchmark';

const zeroCrossingsPerSec = (x: Float32Array, sr: number): number => {
  let zc = 0;
  for (let i = 1; i < x.length; i++) {
    if ((x[i - 1] < 0 && x[i] >= 0) || (x[i - 1] >= 0 && x[i] < 0)) {
      zc++;
    }
  }
  return zc / (x.length / sr);
};

describe('makeSynthVoice', () => {
  it('keeps instantaneous frequency near the 200Hz base (no drift)', () => {
    const sr = 16000;
    const x = makeSynthVoice(10, sr); // 10 秒：漂移 bug 在长信号上最明显
    const zc = zeroCrossingsPerSec(x, sr);
    // 200Hz 基频 + 谐波/颤音/包络：过零率应在 ~400±80 次/秒内。
    // 漂移版（bug）后段瞬时频率会到 500-800Hz，全程均值远超此界。
    expect(zc).toBeGreaterThan(320);
    expect(zc).toBeLessThan(480);
  });

  it('has sane amplitude (no NaN, within ±1)', () => {
    const x = makeSynthVoice(2, 16000);
    let peak = 0;
    for (const v of x) {
      expect(Number.isNaN(v)).toBe(false);
      peak = Math.max(peak, Math.abs(v));
    }
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(1);
  });
});
