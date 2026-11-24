/**
 * RVC 端侧模型的目录布局与文件名契约（manifest-as-code，镜像 gsv 的
 * roleLayout.ts 模式）：常量即契约，所有路径拼接/校验收敛在这里。
 *
 * <Documents>/rvc/
 *   models/contentvec_nomask.onnx   共享内容编码器（fp32 ~378MB）
 *   models/contentvec_int8.onnx     共享内容编码器（int8 ~130MB，二选一）
 *   models/fcpe.onnx                共享 F0 提取（~48MB）
 *   voices/<voiceId>/net_g.onnx     目标音色生成器（~60-150MB）
 *   voices/<voiceId>/meta.json      {tgtSr, hop, chunkFrames, chunkSec}
 */
import * as RNFS from '@dr.pogodin/react-native-fs';
import {Platform} from 'react-native';

export const RVC_DIR_SUBPATH = 'rvc';
export const CONTENTVEC_FP32_FILE = 'contentvec_nomask.onnx';
export const CONTENTVEC_FP16_FILE = 'contentvec_fp16.onnx';
export const FCPE_FILE = 'fcpe.onnx';
export const NET_G_FILE = 'net_g.onnx';
export const META_FILE = 'meta.json';

/** 体积下限（防半截/错误文件；精确字节随导出物不同，只设下限）。 */
export const MIN_BYTES = {
  contentvecFp32: 300_000_000,
  contentvecFp16: 150_000_000,
  fcpe: 30_000_000,
  netG: 20_000_000,
} as const;

export interface RvcVoiceMeta {
  tgtSr: number;
  hop: number;
  chunkFrames: number;
  chunkSec: number;
}

export const parseVoiceMeta = (raw: string): RvcVoiceMeta | null => {
  try {
    const m = JSON.parse(raw) as Partial<RvcVoiceMeta>;
    if (
      typeof m.tgtSr === 'number' &&
      typeof m.hop === 'number' &&
      typeof m.chunkFrames === 'number' &&
      m.tgtSr > 0 &&
      m.hop > 0 &&
      m.chunkFrames > 0
    ) {
      return {
        tgtSr: m.tgtSr,
        hop: m.hop,
        chunkFrames: m.chunkFrames,
        chunkSec: m.chunkSec ?? m.chunkFrames / 100,
      };
    }
    return null;
  } catch {
    return null;
  }
};

/** 音色 id 同时做文件夹名/下载路径段：只允许安全字符，防路径注入。 */
export const isValidVoiceId = (id: string): boolean =>
  /^[a-zA-Z0-9_-]{1,64}$/.test(id);

export const rvcRootDir = (): string =>
  Platform.OS === 'ios'
    ? `${RNFS.LibraryDirectoryPath}/Application Support/${RVC_DIR_SUBPATH}`
    : `${RNFS.DocumentDirectoryPath}/${RVC_DIR_SUBPATH}`;

export const rvcModelsDir = (): string => `${rvcRootDir()}/models`;
export const rvcVoicesDir = (): string => `${rvcRootDir()}/voices`;
export const rvcVoiceDir = (voiceId: string): string =>
  `${rvcVoicesDir()}/${voiceId}`;
export const rvcVoiceMetaPath = (voiceId: string): string =>
  `${rvcVoiceDir(voiceId)}/${META_FILE}`;
export const rvcVoiceNetGPath = (voiceId: string): string =>
  `${rvcVoiceDir(voiceId)}/${NET_G_FILE}`;
