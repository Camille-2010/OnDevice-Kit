import {DeviceEventEmitter, NativeModules} from 'react-native';

/**
 * 端侧（手机本地）图像生成 —— 原生模块 SdGen 的 JS 桥。
 *
 * sd-cli（stable-diffusion.cpp，OpenCL 构建）随 APK 内置（jniLibs → nativeLibraryDir）。
 * 后端由原生层 auto-fit 自动选：有 OpenCL GPU（Mali/Adreno）走 GPU，没有自动回退 CPU。
 * 实测某骁龙8+机型（Mali-G710）GPU：256×256/4 步 ≈ 73s、512×512/4 步 ≈ 6 分钟；
 * 强制 CPU：256×256/4 步 ≈ 110s。
 * 原生模块见 android/app/src/main/java/com/pocketpalai/SdGenModule.kt。
 */
/** 本地出图后端：gpu（默认）= 自动（OpenCL GPU，无则回退 CPU）；cpu = 强制纯 CPU。 */
export type SdGenBackend = 'gpu' | 'cpu' | 'mnn';

/** 蒙版笔画（坐标为「生成尺寸」像素空间，与 -W/-H 对齐）。 */
export interface SdGenMaskStroke {
  /** 笔刷直径（生成尺寸像素） */
  size: number;
  points: {x: number; y: number}[];
}

type SdGenNative = {
  isReady: (modelPath: string) => Promise<boolean>;
  generate: (
    modelPath: string,
    prompt: string,
    steps: number,
    threads: number,
    width: number,
    height: number,
    backend: SdGenBackend,
    negative: string,
    cfgScale: number,
    seed: number,
    sampler: string,
    initImagePath: string,
    maskPath: string,
    strength: number,
  ) => Promise<string>;
  cancel: () => void;
  makeMask: (
    width: number,
    height: number,
    strokesJson: string,
    outPath: string,
  ) => Promise<string>;
  prepareInitImage: (
    srcPath: string,
    outPath: string,
    targetW: number,
    targetH: number,
  ) => Promise<string>;
  isMnnReady: (modelDir: string) => Promise<boolean>;
  generateMnn: (
    modelDir: string,
    prompt: string,
    steps: number,
    seed: number,
    useGpu: boolean,
  ) => Promise<string>;
};

const SdGen: SdGenNative | undefined = (NativeModules as any).SdGen;

/**
 * 兜底默认模型路径。正常情况下 modelPath 一律由调用方传入
 * （ImageGenStore.activeLocalModel.path，位于 App 私有目录 sd-models/）。
 * 旧的手动 adb push 到 /sdcard 的路径在 targetSdk 36 下读不到，不再作为默认。
 */
export const DEFAULT_SD_MODEL = '';

export const sdGenAvailable = (): boolean => !!SdGen;

export const sdGenIsReady = (modelPath = DEFAULT_SD_MODEL): Promise<boolean> =>
  SdGen?.isReady ? SdGen.isReady(modelPath) : Promise.resolve(false);

/** 取消当前正在跑的生成（若有）。 */
export const sdGenCancel = (): void => {
  try {
    SdGen?.cancel?.();
  } catch {
    // ignore
  }
};

export type SdGenStage =
  | 'loading'
  | 'encoding'
  | 'sampling'
  | 'decoding'
  | 'done'
  | 'cancelled';

export interface SdGenProgress {
  stage: SdGenStage;
  message: string;
  /** 当前步（仅 sampling） */
  step?: number;
  /** 总步数（仅 sampling） */
  total?: number;
  /** 每步耗时（秒） */
  sPerIt?: number;
  /** 预计剩余秒数 */
  etaSec?: number;
}

/**
 * 订阅本地生成进度（原生 emitDeviceEvent → DeviceEventEmitter）。
 * 返回取消订阅函数。
 */
export const addSdGenProgressListener = (
  cb: (p: SdGenProgress) => void,
): (() => void) => {
  const sub = DeviceEventEmitter.addListener(
    'SdGenProgress',
    (p: SdGenProgress) => {
      try {
        cb(p);
      } catch {
        // ignore
      }
    },
  );
  return () => sub.remove();
};

/**
 * 本地出图。返回生成图片的 data URI。
 * 取消时 reject 的 code 为 'CANCELLED'（e?.code === 'CANCELLED'）。
 */
export const sdGenGenerate = (
  prompt: string,
  opts?: {
    steps?: number;
    threads?: number;
    width?: number;
    height?: number;
    modelPath?: string;
    /** 后端：gpu（默认，自动）/ cpu（强制纯 CPU） */
    backend?: SdGenBackend;
    /** 负向提示词（空串不传） */
    negative?: string;
    /** CFG 引导系数（默认 7） */
    cfgScale?: number;
    /** 种子；<0 = 每次随机（默认 -1） */
    seed?: number;
    /** 采样器：'auto' = 模型默认（SD1.5=euler_a），其余如 euler/dpm++2m/lcm */
    sampler?: string;
    /** 图生图/局部重绘原图绝对路径（空 = 纯文生图） */
    initImagePath?: string;
    /** 局部重绘蒙版 PNG 绝对路径（白=重画区；空 = 整图 img2img） */
    maskPath?: string;
    /** 重绘强度 0~1（默认 0.75，仅 img 模式生效） */
    strength?: number;
  },
): Promise<string> => {
  if (!SdGen) {
    return Promise.reject(new Error('本地生成模块不可用（未打包原生模块）'));
  }
  return SdGen.generate(
    opts?.modelPath ?? DEFAULT_SD_MODEL,
    prompt,
    opts?.steps ?? 10,
    opts?.threads ?? 8,
    opts?.width ?? 512,
    opts?.height ?? 512,
    opts?.backend ?? 'gpu',
    opts?.negative ?? '',
    opts?.cfgScale ?? 7,
    opts?.seed ?? -1,
    opts?.sampler ?? 'auto',
    opts?.initImagePath ?? '',
    opts?.maskPath ?? '',
    opts?.strength ?? 0.75,
  );
};

/**
 * 把蒙版笔画画成 PNG（局部重绘用），返回输出路径。
 * 白 = 重画区、黑 = 保留区。坐标为「生成尺寸」像素空间。
 */
export const sdGenMakeMask = (
  width: number,
  height: number,
  strokes: SdGenMaskStroke[],
  outPath: string,
): Promise<string> => {
  if (!SdGen?.makeMask) {
    return Promise.reject(new Error('本地生成模块不可用（未打包原生模块）'));
  }
  return SdGen.makeMask(width, height, JSON.stringify(strokes), outPath);
};

/**
 * 来源图预处理（图生图/局部重绘用）：按 EXIF 摆正 → 中心裁剪到目标宽高比 →
 * 缩放到 width×height → 写 PNG 到 outPath，返回 outPath。
 * 不做这步的话 sd-cli 会把照片直接拉伸到 -W×-H，非等比照片会被压扁。
 */
export const sdGenPrepareInitImage = (
  srcPath: string,
  outPath: string,
  width: number,
  height: number,
): Promise<string> => {
  if (!SdGen?.prepareInitImage) {
    return Promise.reject(new Error('本地生成模块不可用（未打包原生模块）'));
  }
  return SdGen.prepareInitImage(srcPath, outPath, width, height);
};

/**
 * MNN 引擎（Local Dream 同款架构：MNN CPU/OpenCL 管线，512×512 固定尺寸）。
 * 与 sd-cli 引擎并存；模型来自官方 taobao-mnn 包（store 负责下载到
 * sd-mnn-models/sd15-opencl/，tokenizer.mtok 由原生层从 assets 拷入）。
 * 注意：MNN 管线不支持负向提示词 / CFG / 采样器 / 自定义分辨率。
 */

export const sdGenMnnReady = (modelDir: string): Promise<boolean> =>
  SdGen?.isMnnReady ? SdGen.isMnnReady(modelDir) : Promise.resolve(false);

export const sdGenGenerateMnn = (
  modelDir: string,
  prompt: string,
  opts?: {
    /** 采样步数（官方管线建议 10 左右） */
    steps?: number;
    /** 种子；<0 = 随机 */
    seed?: number;
    /** true = OpenCL 后端（快），false = CPU */
    useGpu?: boolean;
  },
): Promise<string> => {
  if (!SdGen?.generateMnn) {
    return Promise.reject(
      new Error('MNN 引擎不可用（需重打包包含 libdiffusion_demo.so 的 APK）'),
    );
  }
  return SdGen.generateMnn(
    modelDir,
    prompt,
    opts?.steps ?? 10,
    opts?.seed ?? -1,
    opts?.useGpu ?? true,
  );
};
