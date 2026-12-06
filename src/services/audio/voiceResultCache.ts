/**
 * 语音结果统一缓存与下载（2026-11-18，用户要求全语音功能接入）。
 *
 * 每个语音功能（云端 TTS / GPT-SoVITS 云端 / 音色转换 / 端侧 ONNX）合成
 * 成功后，把结果 WAV 通过这里暂存：
 *   · 内存记录 key → 路径（相同输入再点合成 = 直接复用，不重跑）
 *   · 应用缓存目录里每 feature 只保留**当前一份**临时 WAV
 *     （合成下一条不同内容时，上一条自动删除）
 *   · downloadToPublic 复制到公共 Download 目录（文件管理刷新可见），
 *     手动下载的副本不在缓存目录里，永不被自动清理
 *
 * 目录：CachesDirectoryPath/voice-result/（系统低存储时可回收，
 * 功能侧回落到重新合成；下载副本在 Download 不受影响）。
 */
import * as RNFS from '@dr.pogodin/react-native-fs';

import {base64ToBytes} from './wavPlayback';
import {parseWav} from '../gptsovits/wav';

const BASE_DIR = `${RNFS.CachesDirectoryPath}/voice-result`;

const keyHash = (key: string): string => {
  let h = 5381;
  for (let i = 0; i < key.length; i++) {
    h = (h * 33) ^ key.charCodeAt(i);
  }
  return (h >>> 0).toString(36);
};

/** Uint8Array → base64（分块攒数组再 join，避免字符串级联 O(n²)；
 *  与 cloudPlayer.bytesToBase64 同一算法，输出逐字节一致）。 */
const toBase64 = (bytes: Uint8Array): string => {
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const out: string[] = [];
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out.push(chars[b0 >> 2]);
    out.push(chars[((b0 & 3) << 4) | (b1 >> 4)]);
    out.push(has1 ? chars[((b1 & 15) << 2) | (b2 >> 6)] : '=');
    out.push(has2 ? chars[b2 & 63] : '=');
  }
  return out.join('');
};

interface Slot {
  key: string;
  path: string;
}

const slots = new Map<string, Slot>(); // feature → 当前临时文件
const featureQueues = new Map<string, Promise<void>>();

const slotDir = (feature: string): string => `${BASE_DIR}/${feature}`;

function serializeFeature<T>(feature: string, task: () => Promise<T>): Promise<T> {
  const previous = featureQueues.get(feature) ?? Promise.resolve();
  const next = previous.then(task, task);
  const tail = next.then(
    () => undefined,
    () => undefined,
  );
  featureQueues.set(feature, tail);
  void tail.then(() => {
    if (featureQueues.get(feature) === tail) {
      featureQueues.delete(feature);
    }
  });
  return next;
}

/** 清掉某 feature 除 keepPath 外的全部旧临时文件。失败绝不影响主流程。 */
async function cleanupExcept(
  feature: string,
  keepPath: string | null,
): Promise<void> {
  try {
    const dir = slotDir(feature);
    const entries = await RNFS.readDir(dir).catch(() => []);
    await Promise.all(
      entries
        .filter(e => e.isFile() && e.path !== keepPath)
        .map(e => RNFS.unlink(e.path).catch(() => {})),
    );
  } catch {
    // readDir 不可用 / 目录不存在等：清理失败无所谓，不影响保存与播放
  }
}

/**
 * 保存一份临时结果 WAV（同名 key 覆盖写，不同 key = 上一份自动删除）。
 * 返回临时文件绝对路径。
 */
export function saveVoiceResultTemp(
  feature: string,
  key: string,
  wavBytes: Uint8Array,
): Promise<string> {
  return serializeFeature(feature, async () => {
    const dir = slotDir(feature);
    await RNFS.mkdir(dir).catch(() => {});
    const path = `${dir}/${feature}-${keyHash(key)}.wav`;
    await RNFS.writeFile(path, toBase64(wavBytes), 'base64');
    slots.set(feature, {key, path});
    await cleanupExcept(feature, path);
    return path;
  });
}

/** 16-bit 裸 PCM 包一层 WAV 头（CloudTTS /v1/audio/speech 返回 pcm 用）。 */
function wrapPcmAsWav(
  pcm: Uint8Array,
  sampleRate: number,
  channels: number,
): Uint8Array {
  const pcmLen = pcm.length;
  const bytes = new Uint8Array(44 + pcmLen);
  const dv = new DataView(bytes.buffer);
  const w = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      dv.setUint8(off + i, s.charCodeAt(i));
    }
  };
  w(0, 'RIFF');
  dv.setUint32(4, 36 + pcmLen, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  dv.setUint32(16, 16, true); // fmt 块长
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * channels * 2, true); // byteRate
  dv.setUint16(32, channels * 2, true); // blockAlign
  dv.setUint16(34, 16, true); // bitsPerSample
  w(36, 'data');
  dv.setUint32(40, pcmLen, true);
  bytes.set(pcm, 44);
  return bytes;
}

/**
 * 保存一份裸 16-bit PCM 结果（自动包 WAV 头落盘，语义同 saveVoiceResultTemp）。
 * CloudTTS 服务端 `response_format: 'pcm'` 返回的就是裸 PCM。
 */
export async function saveVoiceResultPcmTemp(
  feature: string,
  key: string,
  pcmBytes: Uint8Array,
  sampleRate: number,
  channels = 1,
): Promise<string> {
  return saveVoiceResultTemp(
    feature,
    key,
    wrapPcmAsWav(pcmBytes, sampleRate, channels),
  );
}

/**
 * 登记一份已在磁盘上的结果文件（端侧/云端 RVC 的变声输出本来就是文件，
 * 不必再经 base64 绕一圈）：复制进槽目录、注册、清旧。语义同上。
 */
export function registerVoiceResultFile(
  feature: string,
  key: string,
  srcPath: string,
): Promise<string> {
  return serializeFeature(feature, async () => {
    const dir = slotDir(feature);
    await RNFS.mkdir(dir).catch(() => {});
    const path = `${dir}/${feature}-${keyHash(key)}.wav`;
    // 目标同名（应用重启后同一 key 重新登记）先清，避免 copyFile 对已存在
    // 目标报错（不同实现行为不一）
    await RNFS.unlink(path).catch(() => {});
    await RNFS.copyFile(srcPath, path);
    slots.set(feature, {key, path});
    await cleanupExcept(feature, path);
    return path;
  });
}

/** 命中查询：同 feature+key 的临时文件路径（不存在/已被清理 → null）。 */
export function peekVoiceResultTemp(
  feature: string,
  key: string,
): string | null {
  const slot = slots.get(feature);
  return slot && slot.key === key ? slot.path : null;
}

/**
 * 读取一份缓存槽里的 WAV：返回裸 PCM 字节段 + 采样参数。
 * TTS/云 TTS 直接拿 bytes 播；RVC 类拿 bytes 转 Float32 再用。
 */
export async function readVoiceResultWav(path: string): Promise<{
  bytes: Uint8Array;
  sampleRate: number;
  channels: number;
}> {
  const bin = base64ToBytes(await RNFS.readFile(path, 'base64'));
  const wav = parseWav(bin);
  return {
    bytes: bin.subarray(wav.dataOffset, wav.dataOffset + wav.dataLength),
    sampleRate: wav.sampleRate,
    channels: wav.channels,
  };
}

/** 16-bit LE PCM 字节 → Float32（-1..1）。RVC 类消费方用。 */
export function pcmBytesToFloat32(bytes: Uint8Array): Float32Array {
  const pcm = new Float32Array(bytes.length >> 1);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < pcm.length; i++) {
    pcm[i] = dv.getInt16(i * 2, true) / 32768;
  }
  return pcm;
}

/**
 * 把某 feature 当前的临时结果复制到公共 Download 目录。
 * baseName 例：'OnDeviceKit-TTS'。返回公共目录里的绝对路径（无结果 → null）。
 */
export async function downloadVoiceResultToPublic(
  feature: string,
  baseName: string,
): Promise<string | null> {
  const slot = slots.get(feature);
  if (!slot) {
    return null;
  }
  const d = new Date();
  const p2 = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(
    d.getDate(),
  )}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  const dest = `${RNFS.DownloadDirectoryPath}/${baseName}-${stamp}.wav`;
  await RNFS.copyFile(slot.path, dest);
  return dest;
}
