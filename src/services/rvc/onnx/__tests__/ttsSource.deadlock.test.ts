/**
 * 死锁根因验证（真实锁语义，不简化）：
 * 用真实 TTSRuntime 单例的串行锁，并让引擎 synthesizeSilent 内部真的 acquire
 * （与 kokoro / supertonic 的写法一致）。
 *  - 用例 A：修复后的 synthesizeTextTo16k 应能正常跑完（不再自等待）。
 *  - 用例 B（对照）：故意套回旧写法的外层 acquire，应确实卡死不返回。
 * 两头印证，证明「一直卡住」的根因与本次修复都成立。
 */
import {ttsRuntime} from '../../../tts/runtime';
import {synthesizeTextTo16k} from '../ttsSource';
import type {Voice} from '../../../tts/types';

const fakeVoice = (engine: Voice['engine']): Voice =>
  ({id: 'v1', name: 'V', engine}) as Voice;

// 让真实 TTSRuntime 能在 Jest 里运行：mock 掉原生语音模块。
jest.mock('@pocketpalai/react-native-speech', () => ({
  __esModule: true,
  default: {
    release: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    speak: jest.fn(async () => {}),
  },
}));

// 假引擎：synthesizeSilent 内部真的走 ttsRuntime.acquire（与真引擎同构）。
const mockEngine: any = {
  id: 'kokoro',
  loadInto: async () => {},
  synthesizeSilent: async () => {
    let buf: any;
    await ttsRuntime.acquire(mockEngine, async () => {
      buf = {samples: new Float32Array(24000).fill(0.1), sampleRate: 24000};
    });
    return buf;
  },
};

jest.mock('../../../tts', () => ({
  getEngine: () => mockEngine,
}));

describe('自定义音色生成 · 死锁根因验证（真实锁语义）', () => {
  beforeEach(() => {
    ttsRuntime._resetForTests();
  });

  it('A 修复后：synthesizeTextTo16k 在真实锁下能正常完成', async () => {
    let timer: any;
    try {
      const out = (await Promise.race([
        synthesizeTextTo16k('hello world', fakeVoice('kokoro')),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('TIMEOUT: 仍然死锁')), 2000);
        }),
      ])) as Float32Array;
      expect(out.length).toBe(Math.ceil((24000 * 16000) / 24000));
      expect(out[0]).toBeCloseTo(0.1, 5);
    } finally {
      clearTimeout(timer);
    }
  });

  it('B 对照：旧写法（外层再 acquire）会自等待死锁', async () => {
    // 模拟旧 ttsSource：外层 acquire 包住 synthesizeSilent，
    // 而 synthesizeSilent 内部又 acquire 同一把串行锁 → 互相等待。
    const oldStyle = () =>
      ttsRuntime.acquire(mockEngine, async () => {
        await mockEngine.synthesizeSilent();
      });

    let settled = false;
    oldStyle().then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await new Promise(resolve => setTimeout(resolve, 300));
    // 300ms 仍没完成 → 证明双层 acquire 确实死锁（不是臆断）
    expect(settled).toBe(false);
  });
});
