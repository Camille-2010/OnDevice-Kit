/**
 * 自定义音色生成的中间音源：文字 → 神经 TTS PCM → 重采样 16k。
 *
 * 链路：文字 →（kokoro/supertonic 静音合成，不播放）→ Float32 PCM
 * （24k/44.1k）→ resampleLinear 到 16k → 交给 RvcPipeline 换音色。
 *
 * 引擎路由（与 TTSStore 同口径的最小版）：
 *   - 含汉字：只支持 kokoro —— 走 chineseG2P 音素路径（其他引擎读不了中文）；
 *   - 纯拉丁：kokoro / supertonic 均可；
 *   - kitten：语音库未提供静音合成入口，不支持；system：拿不到 PCM，不支持。
 *
 * 引擎互斥走 ttsRuntime（防止与正在播放的 TTS 互相换引擎）。
 */
import {getEngine} from '../../tts';
import {ttsRuntime} from '../../tts/runtime';
import {chineseToIPA, containsHan} from '../../tts/chineseG2P';
import {resampleLinear} from './resample';
import type {Voice} from '../../tts/types';

export interface TtsSourceOptions {
  /** 语速（1.0 = 原速；0.8 慢 / 1.2 快），透传给引擎 */
  speed?: number;
}

/** 哪些引擎能当自定义音色生成的中间音源。 */
export const isCustomVoiceBaseEngine = (engine: Voice['engine']): boolean =>
  engine === 'kokoro' || engine === 'supertonic';

/** 文字 → 16k 单声道 PCM（-1..1）。 */
export async function synthesizeTextTo16k(
  text: string,
  voice: Voice,
  opts?: TtsSourceOptions,
): Promise<Float32Array> {
  const engineId = voice.engine;
  if (!isCustomVoiceBaseEngine(engineId)) {
    throw new Error(
      engineId === 'system'
        ? '系统引擎拿不到音频数据。自定义音色生成需要本机神经引擎（Kokoro / Supertonic）音色，先到「音色」里换一个'
        : '该引擎暂不支持自定义音色生成，请选 Kokoro 或 Supertonic 音色',
    );
  }
  const hasHan = containsHan(text);
  if (hasHan && engineId !== 'kokoro') {
    throw new Error(
      '中文文本的中间音源目前只支持 Kokoro 音色，先到「音色」里换一个 Kokoro 音色',
    );
  }

  const engine = getEngine(engineId);
  if (typeof engine.synthesizeSilent !== 'function') {
    throw new Error('当前引擎版本不支持静音合成');
  }

  // 分句合成：长文本整段转音素会超 Kokoro 的 token 上限（~510），
  // 按句切开逐段合成再拼接（顺带保留句间停顿）。非中文不分句——
  // 引擎自己按句子分块。
  const parts: (string | {phonemes: string})[] = [];
  if (hasHan) {
    // 按中英文句末标点切分（保留标点），空段丢弃
    const sentences = text
      .split(/(?<=[。！？；!?;])/)
      .map(s => s.trim())
      .filter(s => s.length > 0);
    for (const s of sentences.length > 0 ? sentences : [text]) {
      parts.push({phonemes: chineseToIPA(s)});
    }
  } else {
    parts.push(text);
  }

  let buffer: {samples: Float32Array; sampleRate: number} | null = null;
  await ttsRuntime.acquire(engine, async () => {
    const samples: Float32Array[] = [];
    let sampleRate = 16000;
    for (const input of parts) {
      const r = await engine.synthesizeSilent!(input, voice, {
        speed: opts?.speed ?? 1.0,
      });
      if (!r || r.samples.length === 0) {
        throw new Error('中间音源合成被中断');
      }
      samples.push(r.samples);
      sampleRate = r.sampleRate;
    }
    const total = samples.reduce((a, s) => a + s.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const s of samples) {
      merged.set(s, off);
      off += s.length;
    }
    buffer = {samples: merged, sampleRate};
  });
  // TS 不追踪闭包内的赋值：显式收窄
  const done = buffer as {samples: Float32Array; sampleRate: number} | null;
  if (!done || done.samples.length === 0) {
    throw new Error('中间音源合成被中断');
  }
  return resampleLinear(done.samples, done.sampleRate, 16000);
}
