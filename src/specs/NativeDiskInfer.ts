import {DeviceEventEmitter, NativeModules} from 'react-native';

/**
 * 磁盘推理原生模块 DiskInfer 的 JS 桥。
 *
 * 原生层见 android/app/src/main/java/com/pocketpalai/DiskInferModule.kt。
 * 二进制 libdiskinfer.so = 上游 Horn-Studio/diskinfer-android 的 llama-completion
 * （llama.cpp fork + 磁盘流式加载 patch，静态无依赖），随 APK 打在 jniLibs。
 *
 * 说明：这是「实验 / 极客」模式，每个 token 整份模型重读一遍（实测 7~30 s/tok），
 * 不接主聊天栈。原生层默认就是磁盘流式（LLAMA_DISK_STREAM_MB>0），
 * 设 0 才回退原生内存推理。
 */
/** 启动参数（详见 DiskInferModule.start 的 ReadableMap 解析）。 */
export interface DiskInferStartOpts {
  /** 模型真实文件路径（子进程可读；SAF content:// 需先转存 / 授权）。 */
  modelPath: string;
  prompt: string;
  nPredict: number;
  nCtx: number;
  ubatch: number;
  threads: number;
  temp: number;
  topK: number;
  topP: number;
  mode: 'raw' | 'chat';
  sys: string;
  /**
   * true = 开启思考：文本对话引擎不传 --reasoning off，让引擎按默认
   * （思考开）走，推理模型的 <think> 内容由 UI 侧解析标记。
   * 仅文本对话生效；识图轮（视觉引擎）与 raw 模式不受影响。
   */
  reasoning?: boolean;
  /** true = 引擎按 MemTotal/8 自定 arena；false = 用 arenaMb。 */
  arenaAuto: boolean;
  arenaMb: number;
  oDirect: boolean;
  mlock: boolean;
  prefetch: boolean;
  verbose: boolean;
  debug: boolean;
  lookahead: number;
  /** 估算用闪存带宽（MB/s），仅用于进度里的 io/cmp 拆分展示。 */
  bandwidthMbS: number;
  /**
   * 视觉投影文件（mmproj-*.gguf）的**真实路径**，只在识图时用。
   * 必须与主模型同源配套；子进程要能 open（content:// 不行）。
   */
  mmprojPath?: string;
  /**
   * 要识别的图片**真实路径**（非 file://）。非空时引擎会先加载 mmproj、
   * 把图片编码成视觉 token，再连同 prompt 一起送进模型。
   * 图片必须先转存到 App 私有目录（见 utils/imageStorage）。
   */
  imagePath?: string;
}

/** 原生回传事件名（与 DiskInferModule 一一对应）。 */
export const DISKINFER_EVENTS = {
  STATE: 'DiskInferState',
  TOKEN: 'DiskInferToken',
  STATS: 'DiskInferStats',
  LOG: 'DiskInferLog',
  DONE: 'DiskInferDone',
  ERROR: 'DiskInferError',
} as const;

type DiskInferNative = {
  isEngineInstalled: () => Promise<boolean>;
  isReady: (modelPath: string) => Promise<boolean>;
  start: (opts: DiskInferStartOpts) => Promise<unknown>;
  cancel: () => void;
  /** 模型文件读速测试（原生）：顺序读回指定文件，read 单位 MB/s。 */
  benchRead: (filePath: string) => Promise<{
    bytes: number;
    read: number;
    readSec: number;
  }>;
};

const DiskInfer: DiskInferNative | undefined = (NativeModules as any).DiskInfer;

/** 原生模块是否已注册（未打包 / 旧 APK 时为 false，UI 自动回退演示模式）。 */
export const diskInferAvailable = (): boolean => !!DiskInfer;

/** 引擎二进制是否就位（仅看 libdiskinfer.so 是否存在，不看模型）。 */
export const diskInferEngineInstalled = (): Promise<boolean> =>
  DiskInfer?.isEngineInstalled
    ? DiskInfer.isEngineInstalled()
    : Promise.resolve(false);

/** 引擎是否就绪：二进制存在 + 模型真实路径可读。 */
export const diskInferIsReady = (modelPath: string): Promise<boolean> =>
  DiskInfer?.isReady ? DiskInfer.isReady(modelPath) : Promise.resolve(false);

/** 启动一次推理；resolve(null) = 已成功派生子进程，结果经事件回传；reject = 启动失败。 */
export const diskInferStart = (opts: DiskInferStartOpts): Promise<unknown> =>
  DiskInfer
    ? DiskInfer.start(opts)
    : Promise.reject(new Error('DiskInfer 原生模块不可用'));

/**
 * 模型文件读速测试（原生）：顺序读回指定文件（即引擎运行时读取的那个模型
 * 文件），返回 {bytes, read, readSec}，read 单位 MB/s。比 JS 层测速准确
 * （JS 层走 RN 桥 + UTF-8 编解码，测的是桥不是盘）。
 */
export const diskInferBenchRead = (
  filePath: string,
): Promise<{bytes: number; read: number; readSec: number}> =>
  DiskInfer?.benchRead
    ? DiskInfer.benchRead(filePath)
    : Promise.reject(new Error('DiskInfer 原生模块不可用'));

/** 取消当前推理（若有）。 */
export const diskInferCancel = (): void => {
  try {
    DiskInfer?.cancel?.();
  } catch {
    /* 模块缺失时无操作 */
  }
};

/** 订阅全部磁盘推理事件；返回移除订阅的方法。 */
export const subscribeDiskInfer = (
  handler: (event: string, payload: any) => void,
): {remove: () => void} => {
  const subs = Object.values(DISKINFER_EVENTS).map(name =>
    DeviceEventEmitter.addListener(name, (payload: any) =>
      handler(name, payload),
    ),
  );
  return {
    remove: () => subs.forEach(s => s.remove()),
  };
};
