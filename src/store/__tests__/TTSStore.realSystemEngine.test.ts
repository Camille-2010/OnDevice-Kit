/**
 * 端到端验证「点了播放键真的会调用系统发声 API」，全程用 Jest 的原生
 * Speech mock，不需要真机 / adb。
 *
 * 与 TTSStore.test.ts 的区别：那个文件把 getEngine mock 掉了，只能证明
 * 「调到了 engine.play()」；这里刻意走真实的 engineRegistry + SystemEngine
 * + ttsRuntime，断言最末端的 Speech.speak() 收到了文本与音色 id。
 */
import Speech from '@pocketpalai/react-native-speech';

// 构造 TTSStore 时会 makePersistable，测试里无需真的读写 AsyncStorage。
jest.mock('mobx-persist-store', () => ({
  makePersistable: jest.fn().mockReturnValue(Promise.resolve()),
}));

import {runInAction} from 'mobx';

import {ttsRuntime} from '../../services/tts/runtime';
import type {Voice} from '../../services/tts/types';

import {TTSStore} from '../TTSStore';

const SYSTEM_VOICE: Voice = {
  id: 'com.google.android.tts:cmn-CN',
  name: '系统中文语音',
  engine: 'system',
  language: 'cmn-CN',
};

/** 不跑 init()：直接把可用性门槛和音色摆成「用户已就绪」的状态。 */
const readyStore = () => {
  const store = new TTSStore();
  runInAction(() => {
    store.deviceMeetsMemory = true;
    store.userTTSOverride = true;
    store.currentVoice = SYSTEM_VOICE;
  });
  return store;
};

describe('播放链路末端：真实 SystemEngine → Speech.speak', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ttsRuntime._resetForTests();
  });

  it('VoiceChip 传来的参数能一路走到系统发声 API', async () => {
    const store = readyStore();

    // 这正是 VoiceChip.handlePlayPress 的调用形态
    await store.play('ai-1', '这是 AI 的回复', {
      hadReasoning: false,
      fromChat: true,
    });

    // 引擎切换 / 初始化确实发生过（国产 ROM 的引擎探测也在这一条上）
    expect(Speech.initialize).toHaveBeenCalled();
    // 末端：文本原样、音色 id 正确 —— 这就是真正出声的那一次调用
    expect(Speech.speak).toHaveBeenCalledTimes(1);
    expect(Speech.speak).toHaveBeenCalledWith(
      '这是 AI 的回复',
      SYSTEM_VOICE.id,
    );
    expect(store.speechError).toBeNull();
    expect(store.playbackState.mode).toBe('idle');
  });

  it('英文回复同样发声', async () => {
    const store = readyStore();

    await store.play('ai-2', 'Hello from the assistant');

    expect(Speech.speak).toHaveBeenCalledWith(
      'Hello from the assistant',
      SYSTEM_VOICE.id,
    );
  });

  it('TTS 关闭时不会发声，且给出可读原因', async () => {
    const store = readyStore();
    runInAction(() => {
      store.userTTSOverride = false;
    });

    await store.play('ai-3', '不该出声');

    expect(Speech.speak).not.toHaveBeenCalled();
    expect(store.speechError).toContain('语音功能已在设置里关闭');
  });

  it('没选音色时不会发声（VoiceChip 会改为打开音色弹窗）', async () => {
    const store = readyStore();
    runInAction(() => {
      store.currentVoice = null;
    });

    await store.play('ai-4', '不该出声');

    expect(Speech.speak).not.toHaveBeenCalled();
    expect(store.speechError).toContain('还没有选择音色');
  });

  it('超长 AI 回复会切段朗读，不会整条被原生长度上限拒掉', async () => {
    // Android 上 maxInputLength 通常是 4000；这里刻意设小，验证切段逻辑。
    const original = (Speech as any).maxInputLength;
    (Speech as any).maxInputLength = 40;
    try {
      const store = readyStore();
      const longReply = '这是第一句话，内容比较长。'.repeat(20);

      await store.play('ai-long', longReply, {fromChat: true});

      const calls = (Speech.speak as jest.Mock).mock.calls;
      expect(calls.length).toBeGreaterThan(1);
      for (const [chunk] of calls) {
        expect(chunk.length).toBeLessThanOrEqual(40);
        expect(chunk.trim().length).toBeGreaterThan(0);
      }
      // 拼回去不丢字；每段都用同一个音色
      expect(calls.map(c => c[0]).join('')).toBe(longReply);
      expect(calls.every(c => c[1] === SYSTEM_VOICE.id)).toBe(true);
      expect(store.speechError).toBeNull();
    } finally {
      (Speech as any).maxInputLength = original;
    }
  });
});
