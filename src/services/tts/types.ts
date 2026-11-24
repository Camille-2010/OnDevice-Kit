/**
 * TTS service types.
 *
 * Voices and engines are abstracted over `@pocketpalai/react-native-speech` so the
 * rest of the app doesn't touch that package directly.
 */

export type EngineId = 'kitten' | 'kokoro' | 'supertonic' | 'system';

/**
 * Discrete set of diffusion-step counts exposed in the Supertonic UI.
 * The fork supports `1|2|3|4|5|10|20|50`; PocketPal exposes
 * `1|2|3|5|10|20`. We skip 4 (perceptually too close to 3/5) and 50
 * (latency budget too high for interactive use).
 */
export type SupertonicSteps = 1 | 2 | 3 | 5 | 10 | 20;

export interface Voice {
  /** Stable identifier used to look up the voice on the underlying engine. */
  id: string;
  /** Human-readable display name (e.g., "Sarah"). */
  name: string;
  /** Engine that owns this voice. */
  engine: EngineId;
  /** Optional language code (BCP-47 or engine-specific). */
  language?: string;
  /** Optional gender hint for UI grouping. */
  gender?: 'f' | 'm';
}

export interface SpeakOptions {
  /** Explicit voice to use; falls back to the store's `currentVoice` otherwise. */
  voice?: Voice;
}

/**
 * A per-message streaming playback session. Returned by
 * `Engine.playStreaming`. The store feeds tokens in via `appendText` as the
 * LLM produces them, calls `finalize` when the response is complete, or
 * `cancel` to tear down on stop / chat switch / background.
 *
 * Implementations must be idempotent: after `finalize` or `cancel`, further
 * calls are no-ops (or the returned promise resolves immediately).
 */
export interface StreamingHandle {
  /** Append a text chunk (delta) from the LLM to the streaming buffer. */
  appendText(chunk: string): void;
  /** Flush remaining buffered text and resolve when playback drains. */
  finalize(): Promise<void>;
  /** Stop playback and discard any remaining buffered text. */
  cancel(): Promise<void>;
}

/**
 * 流式合成失败回调。批次失败不中断流（库会继续合成后续批次），错误
 * 实时回调给 store 展示；`finalize()` 最后仍会带首个错误 reject 一次，
 * 调用方需自行去重。取消（cancel）不触发。
 */
export type StreamingErrorCallback = (error: Error) => void;

/** 传给 `playStreaming` 的可选参数。 */
export interface StreamingOptions {
  onError?: StreamingErrorCallback;
}

export interface Engine {
  readonly id: EngineId;
  /** Returns whether the engine is ready to play (models installed, etc). */
  isInstalled(): Promise<boolean>;
  /** List available voices for this engine. */
  getVoices(): Promise<Voice[]>;
  /**
   * Initialize the underlying native engine. Called by `ttsRuntime` when
   * this engine becomes the active one. Idempotent at the runtime level
   * (the runtime won't call it twice without a `release` in between).
   *
   * System engine implements as a no-op — OS-native TTS does not require
   * setup.
   */
  loadInto(): Promise<void>;
  /**
   * Replay path — speak `text` in one call. Used by the v1.1 per-message
   * play button where the full text is available up-front.
   */
  play(text: string, voice: Voice): Promise<void>;
  /**
   * 直接用 IPA 音素串播放（跳过引擎自带的英文音素化）。
   * 只有内置中文 G2P 的引擎（Kokoro 的中文音色）需要实现这一条；
   * 没实现的引擎在遇到「中文文本 + 该引擎」时由 store 走别的路由。
   */
  playPhonemes?(phonemes: string, voice: Voice): Promise<void>;
  /**
   * Streaming path — returns a handle the store feeds tokens into as the
   * LLM generates them. Lets the first sentence start playing while the
   * tail of the response is still being synthesized.
   *
   * `waitFor` delays the first synthesis until the promise resolves,
   * preventing a prior `Speech.stop()` from killing the new stream.
   */
  playStreaming(
    voice: Voice,
    waitFor?: Promise<void>,
    opts?: StreamingOptions,
  ): StreamingHandle;
  /**
   * 静音合成：完整合成但不播放，返回 PCM —— 供自定义音色生成
   * （文字 → 中间语音 → RVC 换音色）取中间音频。
   * 只有无播放能力的神经引擎实现（kokoro/supertonic，OnDevKit patch）；
   * 未实现的引擎（system/kitten）不声明此方法。
   */
  synthesizeSilent?(
    input: string | {phonemes: string},
    voice: Voice,
    opts?: {speed?: number},
  ): Promise<{samples: Float32Array; sampleRate: number}>;
  /** Stop any in-flight playback. Safe to call when idle. */
  stop(): Promise<void>;
}
