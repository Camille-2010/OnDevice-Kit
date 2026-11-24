import Speech, {TTSEngine} from '@pocketpalai/react-native-speech';

import {ttsRuntime} from '../../runtime';
import {createEngineStreamingHandle} from '../../streamingHandle';
import type {
  Engine,
  StreamingHandle,
  StreamingOptions,
  Voice,
} from '../../types';
import {getSystemVoices} from './voices';
import {ensureSystemEngineReady} from './engineSelect';

/**
 * Android 的 TextToSpeech 单次 speak 有字符上限
 * （`getMaxSpeechInputLength()`，常见设备是 4000）。超长文本原生层会直接
 * reject("Text exceeds the maximum input length...")，用户看到的就是
 * 「点了播放完全没声音」——长一点的 AI 回复很容易撞上。
 *
 * 原生侧自带 speechQueue：连续入队的 utterance 会依次朗读，一次 stop()
 * 也会把队列整体清掉（见 RNSpeechModule.stop → resetQueueState），
 * 所以这里按上限切段后顺序入队即可，不需要自己做播放协调。
 * 断点优先落在句末标点 / 换行 / 词边界，别把一句话拦腰截断。
 */
const SENTENCE_BOUNDARIES = [
  '\n\n',
  '\n',
  '。',
  '！',
  '？',
  '；',
  '，',
  '. ',
  '! ',
  '? ',
  '; ',
  ', ',
  ' ',
];

const splitForSpeech = (text: string, limit: number): string[] => {
  if (text.length === 0) {
    return [];
  }
  if (!Number.isFinite(limit) || limit <= 0 || text.length <= limit) {
    return [text];
  }
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const head = rest.slice(0, limit);
    let cut = 0;
    for (const sep of SENTENCE_BOUNDARIES) {
      const idx = head.lastIndexOf(sep);
      if (idx >= 0 && idx + sep.length > cut) {
        cut = idx + sep.length;
      }
    }
    // 断点太靠前会产生大量碎片；cut 为 0 时更要硬切，否则死循环。
    if (cut < limit * 0.5) {
      cut = limit;
    }
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.trim().length > 0) {
    chunks.push(rest);
  }
  return chunks;
};

/**
 * Thin wrapper around the OS native TTS path exposed by
 * `@pocketpalai/react-native-speech`. Always available on iOS 13+ / Android 8+.
 */
export class SystemEngine implements Engine {
  readonly id = 'system' as const;

  async isInstalled(): Promise<boolean> {
    return true;
  }

  getVoices(): Promise<Voice[]> {
    return getSystemVoices();
  }

  /**
   * The fork still requires `Speech.initialize({engine: OS_NATIVE})` when
   * switching from a neural engine — needed so playback routes through the
   * OS native path instead of staying on the previously-active neural
   * engine. The runtime calls this whenever System becomes the active
   * engine; switching back to a neural engine triggers its own loadInto.
   *
   * 另外必须先 `ensureSystemEngineReady()`：部分国产 ROM（小米实测）没有设置
   * 默认 TTS 引擎、也没装 Google TTS，原生默认引擎绑定会直接失败
   * （"Failed to initialize TTS engine"），必须显式指定设备上存在的引擎包名。
   */
  async loadInto(): Promise<void> {
    await Speech.initialize({engine: TTSEngine.OS_NATIVE});
    const pkg = await ensureSystemEngineReady();
    if (!pkg) {
      throw new Error('系统 TTS 不可用：设备上没有找到可用的语音引擎');
    }
  }

  async play(text: string, voice: Voice): Promise<void> {
    // 单次 speak 有平台字符上限；长回复必须切段，否则原生层直接 reject，
    // 表现为点了没声音。短文本仍是原来的单次调用。
    const limit = Speech.maxInputLength;
    const chunks = splitForSpeech(
      text,
      Number.isFinite(limit) ? limit : Number.MAX_VALUE,
    );
    await ttsRuntime.acquire(this, async () => {
      for (const chunk of chunks) {
        // 具体系统音色：按 id 指定。语言兜底音色（无 id，来自 TTSStore 的系统
        // 路由 —— 不少国产 TTS 引擎不实现 getVoices，枚举不到音色但
        // setLanguage(lang) 依然有效）：用 language 选项让引擎挑默认嗓音。
        if (voice.id) {
          await Speech.speak(chunk, voice.id);
        } else if (voice.language) {
          await Speech.speak(chunk, undefined, {language: voice.language});
        } else {
          await Speech.speak(chunk);
        }
      }
    });
  }

  /**
   * Streaming path. The library's stream degrades to roughly per-sentence
   * speaks on OS engine (native `speak()` resolves on dispatch, so the
   * stream's underrun guard fires immediately), but the OS native queue
   * handles the chaining — behavior is equivalent to the prior JS-side
   * `onFinish` loop and we inherit the library's CJK sentence handling.
   */
  playStreaming(
    voice: Voice,
    waitFor?: Promise<void>,
    opts?: StreamingOptions,
  ): StreamingHandle {
    // 语言兜底音色（无 id）：把 language 透传进流式合成的每个批次，
    // 让系统引擎按语言挑默认嗓音。
    const streamOptions =
      voice.id || !voice.language
        ? opts?.onError
          ? {onError: opts.onError}
          : undefined
        : {language: voice.language, onError: opts?.onError};
    return createEngineStreamingHandle(this, voice.id, streamOptions, waitFor);
  }

  async stop(): Promise<void> {
    await Speech.stop();
  }
}
