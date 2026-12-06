import {makeAutoObservable, runInAction} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import axios from 'axios';
import * as RNFS from '@dr.pogodin/react-native-fs';

import {
  removePartialDownload,
  withDownloadLock,
} from '../services/downloads/downloadGuard';

/**
 * 图像生成 store。
 *
 * 【它是真的在出图】
 * 走标准的 Stable Diffusion WebUI（Automatic1111 / SD.Next / Forge）HTTP API：
 *   POST {serverUrl}/sdapi/v1/txt2img
 * 服务可以架在你自己电脑上（同一个 Wi-Fi 就能连），也可以架在服务器上。
 * 返回的 images[0] 是 base64 PNG，直接拼成 data URI 就能显示。
 *
 * 【为什么不做纯本地】
 * 本项目只有 llama.cpp（跑文字），llama.cpp 跑不了扩散模型 —— 两者网络结构完全不同。
 * 手机上真正本地出图需要移植一整套采样器 + VAE + 文本编码器，
 * 还要 1~2GB 的 ONNX 模型，不是这个项目现有能力能覆盖的。
 *
 * 所有可调参数（步数 / 引导 / 种子 / 尺寸 / 采样器 / 批量）都会真的发到服务端，
 * 并且持久化保存，下次打开还在。
 */

export interface GenImage {
  id: string;
  /** data:image/png;base64,... 可直接给 <Image source={{uri}} /> */
  uri: string;
  prompt: string;
  negative: string;
  steps: number;
  guidance: number;
  seed: number;
  width: number;
  height: number;
  sampler: string;
  scheduler: string;
  createdAt: number;
}

/** Automatic1111 常用的采样器名 */
export const SAMPLERS = [
  'Euler a',
  'Euler',
  'DPM++ 2M',
  'DPM++ 2M Karras',
  'DPM++ SDE',
  'DPM++ SDE Karras',
  'DDIM',
  'LMS',
  'Heun',
  'LCM',
  'UniPC',
] as const;

/** A1111 的调度器（scheduler）取值 */
export const SCHEDULERS = [
  'Automatic',
  'Karras',
  'Exponential',
  'SGM Uniform',
] as const;

/** 推理设备（Runtime）。CPU 更省显存但慢，GPU 快但吃显存。 */
export const RUNTIMES = ['CPU', 'GPU'] as const;
export type Runtime = (typeof RUNTIMES)[number];

/**
 * 内置模型目录（SD1.5 系，装机量最大的一批）。
 *
 * 这些名字同时用作 A1111 的 `sd_model_checkpoint`：
 * 生成时通过 `override_settings` 直接切到它，
 * 所以**服务端装了同名权重就能真的切换**。
 */
export interface LocalModel {
  /** 卡片主标题（同时就是 checkpoint 名） */
  name: string;
  /** 一句话中文说明 */
  desc: string;
  /** 权重体积（GB），和参考应用一致按精简版标注 */
  sizeGB: number;
  /** 推荐分辨率区间 */
  resMin: number;
  resMax: number;
  /** 更适合用哪块算力跑 */
  tag: Runtime;
}

export const MODEL_CATALOG: LocalModel[] = [
  {
    name: 'Anything V5.0',
    desc: '动漫图像生成模型',
    sizeGB: 1.2,
    resMin: 128,
    resMax: 512,
    tag: 'CPU',
  },
  {
    name: 'QteaMix',
    desc: '动漫Q版风格模型',
    sizeGB: 1.2,
    resMin: 128,
    resMax: 512,
    tag: 'CPU',
  },
  {
    name: 'Absolute Reality',
    desc: '现实场景生成模型',
    sizeGB: 1.2,
    resMin: 128,
    resMax: 512,
    tag: 'CPU',
  },
  {
    name: 'CuteYukiMix',
    desc: '动漫特化可爱风格',
    sizeGB: 1.2,
    resMin: 128,
    resMax: 512,
    tag: 'CPU',
  },
  {
    name: 'ChilloutMix',
    desc: '人物图像生成模型',
    sizeGB: 1.2,
    resMin: 128,
    resMax: 512,
    tag: 'CPU',
  },
  {
    name: 'DreamShaper',
    desc: '通用创意插画模型',
    sizeGB: 2.0,
    resMin: 256,
    resMax: 768,
    tag: 'GPU',
  },
  {
    name: 'Realistic Vision',
    desc: '写实人像/摄影风',
    sizeGB: 2.0,
    resMin: 256,
    resMax: 768,
    tag: 'GPU',
  },
];

/**
 * 端侧 SD 权重下载源（stable-diffusion.cpp 可直读的单文件 GGUF）。
 *
 * 全部来自 Hugging Face 的真实公开仓库（下载前逐个验证过 GGUF 文件头与大小），
 * 国内走 hf-mirror 镜像（稳定、快），失败再回退 huggingface 直连。
 * 每个条目标明擅长的画风（写实 / 动漫 / 通用），下载后自动出现在图像生成页的
 * 模型选择器里可直接切换。
 */
export interface SdDownloadOption {
  id: string;
  label: string;
  /** 擅长的画风（界面上的小标签） */
  tag: '通用' | '写实' | '动漫';
  /** 一句话说明擅长什么 */
  desc: string;
  fileName: string;
  sizeGB: number;
  /** 适配的最低设备档位 */
  minTier: 'low' | 'mid' | 'high' | 'flagship';
  url: string;
  fallbackUrl: string;
  /**
   * 该模型的推荐采样参数：选中此模型时自动套用（不同模型的最佳
   * 步数/CFG 差别很大——例如 Hyper 加速版必须低 CFG，套默认 20步/CFG7
   * 会出糊图且拉步数无效）。
   */
  rec: {steps: number; cfg: number; sampler: string};
}

const SD_HF_MIRROR =
  'https://hf-mirror.com/second-state/stable-diffusion-v1-5-GGUF/resolve/main';
const SD_HF_ORIGIN =
  'https://huggingface.co/second-state/stable-diffusion-v1-5-GGUF/resolve/main';

/** Hugging Face 仓库文件的双通道下载地址：hf-mirror 优先，HF 直连回退 */
const hfLinks = (repo: string, file: string) => ({
  url: `https://hf-mirror.com/${repo}/resolve/main/${file}`,
  fallbackUrl: `https://huggingface.co/${repo}/resolve/main/${file}`,
});

export const SD_DOWNLOAD_CATALOG: SdDownloadOption[] = [
  {
    id: 'sd15-q4_0',
    label: 'SD1.5 · Q4_0（省内存）',
    tag: '通用',
    desc: '最通用的底模，什么风格都能出，最省内存；新手先用它',
    fileName: 'stable-diffusion-v1-5-pruned-emaonly-Q4_0.gguf',
    sizeGB: 1.57,
    minTier: 'low',
    rec: {steps: 20, cfg: 7, sampler: 'auto'},
    url: `${SD_HF_MIRROR}/stable-diffusion-v1-5-pruned-emaonly-Q4_0.gguf`,
    fallbackUrl: `${SD_HF_ORIGIN}/stable-diffusion-v1-5-pruned-emaonly-Q4_0.gguf`,
  },
  {
    id: 'sd15-q8_0',
    label: 'SD1.5 · Q8_0（更清晰）',
    tag: '通用',
    desc: '同底模的高精度版，细节和稳定度更好，需要较大内存',
    fileName: 'stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf',
    sizeGB: 1.76,
    minTier: 'high',
    rec: {steps: 20, cfg: 7, sampler: 'auto'},
    url: `${SD_HF_MIRROR}/stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf`,
    fallbackUrl: `${SD_HF_ORIGIN}/stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf`,
  },
  {
    id: 'epicrealism-q4_0',
    label: 'epiCRealism（写实人物·推荐）',
    tag: '写实',
    desc: '真实人像 / 摄影质感，标准参数直出，写实首选',
    fileName: 'epiCRealism-Q4_0.gguf',
    sizeGB: 1.63,
    minTier: 'low',
    rec: {steps: 25, cfg: 7, sampler: 'auto'},
    ...hfLinks('ygohel18/epiCRealism-SD15-GGUF', 'epiCRealism-Q4_0.gguf'),
  },
  {
    id: 'rv60-q4_0',
    label: 'Realistic Vision V6.0 Hyper（写实·加速）',
    tag: '写实',
    desc: 'Hyper 加速版：步数少出图快，但必须低 CFG——选中已自动配好；常规出图更推荐 epiCRealism',
    fileName: 'realisticVisionV60B1_v51HyperVAE-Q4_0.gguf',
    sizeGB: 1.57,
    minTier: 'low',
    rec: {steps: 8, cfg: 2, sampler: 'auto'},
    ...hfLinks(
      'second-state/Realistic_Vision_V6.0_B1-GGUF',
      'realisticVisionV60B1_v51HyperVAE-Q4_0.gguf',
    ),
  },
  {
    id: 'anythingv5-q4_0',
    label: 'Anything V5（动漫）',
    tag: '动漫',
    desc: '最经典的动漫模型，二次元 / 插画首选，配动漫风提示词效果最佳',
    fileName: 'anything_v50.q4_0.gguf',
    sizeGB: 1.57,
    minTier: 'low',
    rec: {steps: 25, cfg: 7, sampler: 'auto'},
    ...hfLinks('mzwing/Anything-GGUF', 'anything_v50.q4_0.gguf'),
  },
  // 注：曾考察过 MeinaMix（DaNS2025/MeinaMixFinal.GGUF）——解析其 GGUF 头
  // 发现是 UNet-only 的 ComfyUI-GGUF 格式（686 张量，无 VAE/无 CLIP），与
  // sd.cpp 的全管线单文件格式不兼容，已排除。收录新模型前务必做同样的
  // 头部结构校验（VAE/UNet/CLIP 三组件齐全）。
];

/** 运行位置：云端（电脑/服务器上的 A1111）/ 本机（手机 CPU）。 */
export type GenMode = 'cloud' | 'local';

/** 端侧模型：下载或从文件导入后落在 App 私有目录，路径直接交给 SdGen。 */
export interface LocalSdModel {
  id: string;
  name: string;
  /** 绝对文件路径（不带 file://），传给原生 sd-cli */
  path: string;
  sizeBytes?: number;
  addedAt: number;
}

/** 端侧模型存放目录（App 私有，卸载才清）。 */
export const LOCAL_MODELS_DIR = `${RNFS.DocumentDirectoryPath}/sd-models`;

/** 出厂默认参数：按钮「恢复默认参数」用，也作为各字段初值的唯一来源 */
export const DEFAULT_PARAMS = {
  steps: 20,
  guidance: 7.5,
  seed: -1,
  width: 512,
  height: 512,
  sampler: 'DPM++ 2M',
  scheduler: 'Karras',
  batchSize: 1,
  runtime: 'GPU' as Runtime,
  hiresFix: false,
  hiresScale: 1.5,
  denoise: 0.6,
};

const ENHANCE_KEYCHAIN_SERVICE = 'image-gen-enhance-cloud-key';

export class ImageGenStore {
  /** 服务地址，例如 http://192.168.1.56:7860 */
  serverUrl = '';

  /**
   * 图像增强专用的「云端服务」地址与密钥（与「生成图片」页的 serverUrl 分开）。
   * 指向任何 A1111/Forge 兼容的云端 SD 服务即可（形如 https://xxx/sdapi/v1/img2img）。
   * 留空则云端增强不可用；不再借用「生成图片」页的本地服务器。
   */
  enhanceCloudUrl = '';
  enhanceCloudKey = '';

  positivePrompt = 'sky, white clouds, ultra-detailed';
  negativePrompt = 'anatomy, low quality, text, watermark';

  // ── 可调参数（都会真的发给服务端）──
  steps = DEFAULT_PARAMS.steps;
  guidance = DEFAULT_PARAMS.guidance;
  /** -1 = 每次随机 */
  seed = DEFAULT_PARAMS.seed;
  width = DEFAULT_PARAMS.width;
  height = DEFAULT_PARAMS.height;
  sampler: string = DEFAULT_PARAMS.sampler;
  /** A1111 的采样调度器，和 sampler 是两回事，会一起发 */
  scheduler: string = DEFAULT_PARAMS.scheduler;
  batchSize = DEFAULT_PARAMS.batchSize;
  /** 当前选中的模型（= checkpoint 名）。空串表示用服务端当前模型 */
  modelName = '';
  runtime: Runtime = DEFAULT_PARAMS.runtime;
  /** 高清修复：开启后 denoise 才真正生效 */
  hiresFix = DEFAULT_PARAMS.hiresFix;
  hiresScale = DEFAULT_PARAMS.hiresScale;
  /** 去噪强度 0~1，配合高清修复使用 */
  denoise = DEFAULT_PARAMS.denoise;

  // ── 运行态 ──
  isGenerating = false;
  error: string | null = null;
  /** 进度文案（服务端是同步接口，这里只显示阶段） */
  status = '';
  /** 最近一次生成成功的时间，用于触发界面刷新 */
  lastOkAt = 0;
  /** 从服务端读回来的 checkpoint 列表（用于判断本地目录里的模型服务端是否装了） */
  serverModels: string[] = [];
  isLoadingModels = false;
  /** 最近一次「用某个模型成功出图」的模型名 —— 这是「确实能用」的最硬证据 */
  readyModelName = '';

  // ── 运行位置（云端 / 本机）──
  /** 当前出图走哪边：cloud = 服务端 A1111，local = 手机 CPU */
  mode: GenMode = 'cloud';

  // ── 本机模型 ──
  /** 已下载/导入到手机上的模型（落 App 私有目录） */
  localModels: LocalSdModel[] = [];
  /** 当前选中的本机模型 id */
  localModelId = '';
  /** 图像增强（超分）上次选中的模型 id：重开页面时默认回到它 */
  enhanceSrModelId = '';
  /** 默认超分模型的迁移版本号。
   *  老用户本地存着旧默认（如 cugan-2x），改默认值后他们看不到变化；
   *  用这个版本号做一次性迁移：小于当前版本就丢弃旧选择、回到新默认。 */
  enhanceSrDefaultVer = 0;
  /** 本机出图（LocalCpuGen）用户参数：单独存，避免和云端高级参数混淆；会持久化。
   *  负向提示词不在这里 —— 与云端共用 negativePrompt（顶部提示词卡片只有一个输入框）。 */
  localSteps = 20;
  localSize = 512;
  localBackend: 'gpu' | 'cpu' | 'mnn' = 'gpu';
  /** CFG 引导系数（本机出图） */
  localCfg = 7;
  /** 采样器（sd.cpp 枚举名；'auto' = 模型默认 euler_a） */
  localSampler = 'dpm++2m';
  /** 种子；-1 = 每次随机 */
  localSeed = -1;
  /** 重绘强度（图生图/局部重绘） */
  localStrength = 0.75;
  /** 出图宽高比（localSize 为基准边，实际宽高按面积守恒换算，64 对齐） */
  localRatio = '1:1';
  /** 本机出图模式（持久化，重开页面回到上次用的模式） */
  localGenMode: 'txt2img' | 'img2img' | 'inpaint' = 'txt2img';
  /** 局部重绘专用提示词：默认空（不继承正向提示词），重画区域不受旧提示词牵引 */
  inpaintPrompt = '';

  /** 实际出图宽（由 localSize × localRatio 换算，64 的倍数） */
  get localWidth(): number {
    return this.ratioDims()[0];
  }
  /** 实际出图高 */
  get localHeight(): number {
    return this.ratioDims()[1];
  }
  private ratioDims(): [number, number] {
    const [rw, rh] = this.localRatio.split(':').map(Number);
    const r = rw > 0 && rh > 0 ? rw / rh : 1;
    const snap = (v: number) => Math.max(192, Math.round(v / 64) * 64);
    // 面积守恒：W×H ≈ localSize²，两边都 64 对齐（SD 的 VAE 友好尺寸）
    const w = snap(this.localSize * Math.sqrt(r));
    const h = snap(this.localSize / Math.sqrt(r));
    return [w, h];
  }

  /** 本机模型下载状态 */
  downloadingLocal = false;
  /** 下载进度 0~1 */
  downloadProgress = 0;
  /** 正在下载的文件名 */
  downloadName = '';
  /** 服务器没回 Content-Length 时拿不到百分比，进度条转不确定态 */
  downloadIndeterminate = false;

  // ── 云端自动检测 ──
  /** 正在探测服务端模型列表 */
  cloudDetecting = false;
  /** 最近一次自动检测的错误（空串表示没问题） */
  cloudDetectError = '';
  /** 最近一次检测成功的时间戳 */
  cloudDetectedAt = 0;

  /** 生成历史（新的在前），最多留 30 张 */
  history: GenImage[] = [];

  constructor() {
    makeAutoObservable(this);
    const legacyRawPromise = AsyncStorage.getItem('ImageGenStore');
    void this.migrateAndLoadEnhanceKey(legacyRawPromise);
    makePersistable(this, {
      name: 'ImageGenStore',
      properties: [
        'serverUrl',
        'enhanceCloudUrl',
        'positivePrompt',
        'negativePrompt',
        'steps',
        'guidance',
        'seed',
        'width',
        'height',
        'sampler',
        'scheduler',
        'batchSize',
        'modelName',
        'runtime',
        'hiresFix',
        'hiresScale',
        'denoise',
        'history',
        'mode',
        'localModels',
        'localModelId',
        'enhanceSrModelId',
        'enhanceSrDefaultVer',
        'localSteps',
        'localSize',
        'localBackend',
        'localCfg',
        'localSampler',
        'localSeed',
        'localStrength',
        'localRatio',
        'localGenMode',
        'inpaintPrompt',
      ],
      storage: AsyncStorage,
    }).then(() => {
      // 步数下限提高到 15（标准 SD1.5 低于 15 步会糊成一团）：
      // 旧持久化值若低于 15，拉回 20；采样器旧默认 auto（euler_a）→ DPM++ 2M。
      runInAction(() => {
        if (this.localSteps < 15) {
          this.localSteps = 20;
        }
        if (this.localSampler === 'auto') {
          this.localSampler = 'dpm++2m';
        }
      });
    });
  }

  private async migrateAndLoadEnhanceKey(
    legacyRawPromise: Promise<string | null>,
  ) {
    let legacyKey = '';
    let legacyKeySafe = false;
    try {
      const raw = await legacyRawPromise;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.enhanceCloudKey === 'string') {
          legacyKey = parsed.enhanceCloudKey;
        }
      }
    } catch {
      /* 旧数据损坏时继续从 Keychain 读取 */
    }

    try {
      const stored = await Keychain.getGenericPassword({
        service: ENHANCE_KEYCHAIN_SERVICE,
      });
      if (stored !== false && stored.password) {
        runInAction(() => {
          this.enhanceCloudKey = stored.password;
        });
        legacyKeySafe = true;
      } else if (legacyKey) {
        await Keychain.setGenericPassword('key', legacyKey, {
          service: ENHANCE_KEYCHAIN_SERVICE,
        });
        runInAction(() => {
          this.enhanceCloudKey = legacyKey;
        });
        legacyKeySafe = true;
      }
    } catch (e) {
      console.warn('[ImageGen] 增强密钥读取失败', e);
    }

    if (!legacyKeySafe) {
      return;
    }
    try {
      const raw = await AsyncStorage.getItem('ImageGenStore');
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw);
      if (parsed && 'enhanceCloudKey' in parsed) {
        delete parsed.enhanceCloudKey;
        await AsyncStorage.setItem('ImageGenStore', JSON.stringify(parsed));
      }
    } catch {
      /* Keychain 已是权威存储，清不掉旧值也不影响使用 */
    }
  }

  setServerUrl(v: string) {
    runInAction(() => {
      this.serverUrl = v.trim();
    });
  }
  setEnhanceCloudUrl(v: string) {
    runInAction(() => {
      this.enhanceCloudUrl = v.trim();
    });
  }
  setEnhanceCloudKey(v: string) {
    const key = v.trim();
    runInAction(() => {
      this.enhanceCloudKey = key;
    });
    if (key) {
      void Keychain.setGenericPassword('key', key, {
        service: ENHANCE_KEYCHAIN_SERVICE,
      }).catch(e => console.warn('[ImageGen] 增强密钥保存失败', e));
    } else {
      void Keychain.resetGenericPassword({
        service: ENHANCE_KEYCHAIN_SERVICE,
      }).catch(e => console.warn('[ImageGen] 增强密钥清除失败', e));
    }
  }
  /** 记住图像增强上次选中的超分模型（重开页面默认回到它） */
  setEnhanceSrModelId(id: string) {
    if (this.enhanceSrModelId !== id) {
      runInAction(() => {
        this.enhanceSrModelId = id;
      });
    }
  }
  /** 记录「默认超分模型」已迁移到的版本（只升不降） */
  markEnhanceSrDefaultVer(v: number) {
    if (this.enhanceSrDefaultVer !== v) {
      runInAction(() => {
        this.enhanceSrDefaultVer = v;
      });
    }
  }
  setPositivePrompt(v: string) {
    runInAction(() => {
      this.positivePrompt = v;
    });
  }
  setNegativePrompt(v: string) {
    runInAction(() => {
      this.negativePrompt = v;
    });
  }
  setSteps(v: number) {
    runInAction(() => {
      this.steps = Math.max(1, Math.min(150, Math.round(v)));
    });
  }
  setGuidance(v: number) {
    runInAction(() => {
      this.guidance = Math.max(1, Math.min(30, v));
    });
  }
  setSeed(v: number) {
    runInAction(() => {
      this.seed = Math.round(v);
    });
  }
  setSize(w: number, h: number) {
    runInAction(() => {
      this.width = Math.max(64, Math.min(2048, Math.round(w / 64) * 64));
      this.height = Math.max(64, Math.min(2048, Math.round(h / 64) * 64));
    });
  }
  setSampler(v: string) {
    runInAction(() => {
      this.sampler = v;
    });
  }
  setScheduler(v: string) {
    runInAction(() => {
      this.scheduler = v;
    });
  }
  setBatchSize(v: number) {
    runInAction(() => {
      // A1111 的 batch_size 上限一般给到 8，之前卡在 4 太保守
      this.batchSize = Math.max(1, Math.min(8, Math.round(v)));
    });
  }
  setModel(name: string) {
    runInAction(() => {
      this.modelName = name;
    });
  }
  setRuntime(v: Runtime) {
    runInAction(() => {
      this.runtime = v;
    });
  }
  setHiresFix(v: boolean) {
    runInAction(() => {
      this.hiresFix = v;
    });
  }
  setHiresScale(v: number) {
    runInAction(() => {
      this.hiresScale = Math.max(1, Math.min(2, Number(v.toFixed(2))));
    });
  }
  setDenoise(v: number) {
    runInAction(() => {
      this.denoise = Math.max(0, Math.min(1, Number(v.toFixed(2))));
    });
  }
  setLocalSteps(v: number) {
    runInAction(() => {
      this.localSteps = Math.max(15, Math.min(30, Math.round(v)));
    });
  }
  setLocalSize(v: number) {
    runInAction(() => {
      this.localSize = Math.max(64, Math.min(2048, Math.round(v / 64) * 64));
    });
  }
  setLocalBackend(v: 'gpu' | 'cpu' | 'mnn') {
    runInAction(() => {
      this.localBackend = v;
    });
  }
  setLocalCfg(v: number) {
    runInAction(() => {
      this.localCfg = Math.max(1, Math.min(20, Number(v.toFixed(1))));
    });
  }
  setLocalSampler(v: string) {
    runInAction(() => {
      this.localSampler = v;
    });
  }
  setLocalSeed(v: number) {
    runInAction(() => {
      this.localSeed = Math.max(-1, Math.min(2147483647, Math.round(v)));
    });
  }
  setLocalStrength(v: number) {
    runInAction(() => {
      this.localStrength = Math.max(0.2, Math.min(1, Number(v.toFixed(2))));
    });
  }
  setLocalRatio(v: string) {
    runInAction(() => {
      this.localRatio = v;
    });
  }
  setLocalGenMode(v: 'txt2img' | 'img2img' | 'inpaint') {
    runInAction(() => {
      this.localGenMode = v;
    });
  }
  setInpaintPrompt(v: string) {
    runInAction(() => {
      this.inpaintPrompt = v;
    });
  }

  // ── 运行位置 ────────────────────────────────────────────────
  setMode(m: GenMode) {
    runInAction(() => {
      this.mode = m;
      this.error = null;
    });
  }

  /** 云端是否「填了地址 + 探测成功过」 */
  get cloudReady(): boolean {
    return !!this.serverUrl.trim() && this.serverModels.length > 0;
  }

  // ── 本机模型 ────────────────────────────────────────────────
  /** 当前选中的本机模型（没选过就取第一个） */
  get activeLocalModel(): LocalSdModel | undefined {
    return (
      this.localModels.find(m => m.id === this.localModelId) ??
      this.localModels[0]
    );
  }

  get localReady(): boolean {
    return !!this.activeLocalModel;
  }

  setLocalModel(id: string) {
    runInAction(() => {
      this.localModelId = id;
    });
  }

  removeLocalModel(id: string) {
    const target = this.localModels.find(m => m.id === id);
    runInAction(() => {
      this.localModels = this.localModels.filter(m => m.id !== id);
      if (this.localModelId === id) {
        this.localModelId = this.localModels[0]?.id ?? '';
      }
    });
    // 顺手删掉磁盘上的权重，避免白占几个 GB
    if (target) {
      RNFS.unlink(target.path).catch(() => {
        // 文件可能被占用或已被用户手动删掉。列表已移除，但要让用户知道
        // 磁盘上可能还有残留，不能完全静默。
        runInAction(() => {
          this.error =
            '模型已从列表移除，但磁盘文件删除失败（可能正被占用），可稍后到系统存储设置里清理';
        });
      });
    }
  }

  /** 文件名清洗：去掉路径分隔符与非法字符，强制 .gguf 结尾 */
  private normalizeModelFileName(raw: string): string {
    const base = (raw || 'model')
      .split(/[\\/]/)
      .pop()!
      .replace(/[^\w.-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const named = base || `sd-model-${Date.now()}`;
    return /\.gguf$/i.test(named) ? named : `${named}.gguf`;
  }

  // ── MNN 引擎模型（官方 taobao-mnn SD1.5 OpenCL 包，多文件）──
  /** 官方包文件清单与期望大小（字节）：下载后逐一校验，杜绝截断文件 */
  private static readonly MNN_SD15_FILES: [string, number][] = [
    ['text_encoder.mnn', 249944],
    ['text_encoder.mnn.weight', 238120368],
    ['unet.mnn', 1248536],
    ['unet.mnn.weight', 863262988],
    ['vae_decoder.mnn', 128248],
    ['vae_decoder.mnn.weight', 49639112],
    ['vocab.json', 1059962],
    ['merges.txt', 524619],
    ['alphas.txt', 6999],
  ];
  private static readonly MNN_SD15_BASE_MIRROR =
    'https://hf-mirror.com/taobao-mnn/stable-diffusion-v1-5-mnn-opencl/resolve/main';
  private static readonly MNN_SD15_BASE_ORIGIN =
    'https://huggingface.co/taobao-mnn/stable-diffusion-v1-5-mnn-opencl/resolve/main';

  /**
   * MNN 模型包是否已完整下载。
   * 判定口径必须与 downloadMnnSd15Opencl 的落盘校验一致：那里用 2% 容差
   * （见 diff <= 0.02），这里原来却要求字节数精确相等，导致有的文件下载
   * 成功后重进页面又被判成「未下载」。改为按清单校验全部大权重文件，
   * 且用同样的 2% 容差；小配置文件只判存在。
   */
  async isMnnModelDownloaded(): Promise<boolean> {
    try {
      const dir = this.mnnModelDir;
      for (const [name, expected] of ImageGenStore.MNN_SD15_FILES) {
        let size: number;
        try {
          const st = await RNFS.stat(`${dir}/${name}`);
          size = Number(st.size);
        } catch {
          return false;
        }
        // 大文件（>1MB）按 2% 容差，小文件只要求非空
        if (expected > 1024 * 1024) {
          if (Math.abs(size - expected) / expected > 0.02) {
            return false;
          }
        } else if (size <= 0) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /** MNN 引擎模型目录（generateMnn 的 modelDir 就传它） */
  get mnnModelDir(): string {
    return `${RNFS.DocumentDirectoryPath}/sd-mnn-models/sd15-opencl`;
  }
  mnnDownloading = false;
  mnnDownloadProgress = 0;
  /** 当前正在下载的 MNN 文件名（UI 显示用） */
  mnnDownloadFile = '';

  /**
   * 下载 MNN 官方 SD1.5 模型包（9 个文件，双源 + 逐文件大小校验）。
   * tokenizer.mtok 不在下载清单里——由原生层在生成时从 App assets 拷入。
   */
  async downloadMnnSd15Opencl(): Promise<boolean> {
    if (this.mnnDownloading) {
      return false;
    }
    runInAction(() => {
      this.mnnDownloading = true;
      this.mnnDownloadProgress = 0;
      this.error = null;
    });
    try {
      const dir = this.mnnModelDir;
      if (!(await RNFS.exists(dir))) {
        await RNFS.mkdir(dir);
      }
      const files = ImageGenStore.MNN_SD15_FILES;
      let done = 0;
      for (const [name, expected] of files) {
        const dest = `${dir}/${name}`;
        // 已存在且大小一致 → 跳过（支持中断后补齐）
        try {
          const st = await RNFS.stat(dest);
          if (Number(st.size) === expected) {
            done++;
            continue;
          }
        } catch {
          // 不存在，正常下载
        }
        runInAction(() => {
          this.mnnDownloadFile = name;
        });
        const ok = await this.downloadMnnFileResumable(
          name,
          expected,
          dest,
          frac => {
            runInAction(() => {
              this.mnnDownloadProgress = Math.min(
                0.99,
                (done + frac) / files.length,
              );
            });
          },
        );
        if (!ok) {
          // 该文件的半截残留一并清掉，避免占空间
          await RNFS.unlink(dest).catch(() => undefined);
          runInAction(() => {
            this.error = `MNN 模型文件 ${name} 下载失败（已重试多次并轮换镜像/直连）`;
          });
          return false;
        }
        done++;
        runInAction(() => {
          this.mnnDownloadProgress = done / files.length;
        });
      }
      runInAction(() => {
        this.mnnDownloadProgress = 1;
      });
      return true;
    } catch (e: any) {
      runInAction(() => {
        this.error = 'MNN 模型下载失败：' + (e?.message ?? String(e));
      });
      return false;
    } finally {
      runInAction(() => {
        this.mnnDownloading = false;
      });
    }
  }

  /**
   * 单文件下载（带卡死看门狗 + 双源轮替重试）。
   * hf-mirror 的大文件传输偶尔会中途停滞，RNFS.downloadFile 没有超时，
   * 不加看门狗就会永久挂起（用户实测「下载到一半卡住」就是这个）。
   * 策略：镜像 → 直连 → 镜像 → 直连 共 4 次尝试；每次 45 秒无字节推进
   * 即 stopDownload 取消，换下一个源重来。
   */
  private async downloadMnnFileResumable(
    name: string,
    expected: number,
    dest: string,
    onFrac: (frac: number) => void,
  ): Promise<boolean> {
    const bases = [
      ImageGenStore.MNN_SD15_BASE_MIRROR,
      ImageGenStore.MNN_SD15_BASE_ORIGIN,
      ImageGenStore.MNN_SD15_BASE_MIRROR,
      ImageGenStore.MNN_SD15_BASE_ORIGIN,
    ];
    for (let attempt = 0; attempt < bases.length; attempt++) {
      // 每次尝试前清掉上一轮的半截文件（RNFS 不支持断点续传）
      try {
        if (await RNFS.exists(dest)) {
          await RNFS.unlink(dest);
        }
      } catch {
        // 忽略
      }
      const baseU = bases[attempt];
      let jobId = -1;
      let lastBytes = -1;
      let lastTick = Date.now();
      const watchdog = setInterval(() => {
        if (jobId > 0 && Date.now() - lastTick > 45000) {
          // 45 秒无字节推进 = 卡死，取消本次（promise 会以错误结束）
          RNFS.stopDownload(jobId);
        }
      }, 5000);
      try {
        const task = RNFS.downloadFile({
          fromUrl: `${baseU}/${name}`,
          toFile: dest,
          connectionTimeout: 20000,
          progressInterval: 500,
          progress: p => {
            if (p.bytesWritten !== lastBytes) {
              lastBytes = p.bytesWritten;
              lastTick = Date.now();
            }
            if (p.contentLength > 0) {
              onFrac(Math.min(1, p.bytesWritten / p.contentLength));
            }
          },
        });
        jobId = task.jobId;
        const res = await task.promise;
        clearInterval(watchdog);
        if (res.statusCode !== 200) {
          continue;
        }
        const st = await RNFS.stat(dest);
        const diff = Math.abs(Number(st.size) - expected) / expected;
        if (diff <= 0.02) {
          return true;
        }
        // 大小不符 = 截断/损坏 → 删掉，下一次尝试换源
        await RNFS.unlink(dest).catch(() => undefined);
      } catch {
        clearInterval(watchdog);
        // 本次尝试失败（卡死被看门狗取消/网络错误）→ 换下一个源
      }
    }
    // 全部尝试失败：删掉最后留下的半截文件，避免占着几百 MB 直到下次下载
    await RNFS.unlink(dest).catch(() => undefined);
    return false;
  }

  private async ensureModelsDir(): Promise<string> {
    if (!(await RNFS.exists(LOCAL_MODELS_DIR))) {
      await RNFS.mkdir(LOCAL_MODELS_DIR);
    }
    return LOCAL_MODELS_DIR;
  }

  private async registerLocalFile(
    dest: string,
    displayName: string,
  ): Promise<LocalSdModel> {
    let sizeBytes: number | undefined;
    try {
      const st = await RNFS.stat(dest);
      sizeBytes = Number(st.size) || undefined;
    } catch {
      sizeBytes = undefined;
    }
    const model: LocalSdModel = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: displayName,
      path: dest,
      sizeBytes,
      addedAt: Date.now(),
    };
    runInAction(() => {
      // 同一路径只保留一条（重复下载覆盖时替换而不是累加）
      this.localModels = [
        model,
        ...this.localModels.filter(m => m.path !== dest),
      ];
      this.localModelId = model.id;
    });
    return model;
  }

  /**
   * 下载一个端侧模型到 App 私有目录。
   * 直链即可（Hugging Face resolve 链接、镜像链接都行）。
   */
  downloadLocalModel(url: string, name?: string): Promise<LocalSdModel | null> {
    if (this.downloadingLocal) {
      return Promise.resolve(null);
    }
    const from = url.trim();
    if (!/^https?:\/\//i.test(from)) {
      runInAction(() => {
        this.error = '请填写 http(s) 开头的模型直链';
      });
      return Promise.resolve(null);
    }
    const fileName = this.normalizeModelFileName(
      name || decodeURIComponent(from.split('?')[0].split('/').pop() || ''),
    );
    // 原来 `downloadingLocal` 的检查在 `await ensureModelsDir()` **之前**、
    // 置位却在它之后，连点会同时通过检查。这里按目标文件名做 singleflight，
    // 锁在同步阶段就占位，连点与 catalog 的 fallback 二次调用都不会重复下载。
    return withDownloadLock(`sd:${fileName}`, () =>
      this.downloadLocalModelLocked(from, fileName),
    );
  }

  private async downloadLocalModelLocked(
    from: string,
    fileName: string,
  ): Promise<LocalSdModel | null> {
    let dest = '';
    try {
      const dir = await this.ensureModelsDir();
      dest = `${dir}/${fileName}`;
      // 先清掉同名半截文件，避免下载失败后残留被当成可用模型
      if (await RNFS.exists(dest)) {
        await RNFS.unlink(dest);
      }
      runInAction(() => {
        this.downloadingLocal = true;
        this.downloadProgress = 0;
        this.downloadName = fileName;
        this.downloadIndeterminate = false;
        this.error = null;
      });

      // 卡死看门狗：hf-mirror 大文件传输偶尔中途停滞，RNFS 无超时——
      // 45 秒无字节推进即 stopDownload，让外层的镜像/直连回退接管
      // （与 MNN 下载流的看门狗同款；GGUF 模型下载同样是 GB 级大文件）。
      let jobId = -1;
      let lastBytes = -1;
      let lastTick = Date.now();
      const watchdog = setInterval(() => {
        if (jobId > 0 && Date.now() - lastTick > 45000) {
          RNFS.stopDownload(jobId);
        }
      }, 5000);

      const task = RNFS.downloadFile({
        fromUrl: from,
        toFile: dest,
        connectionTimeout: 20000,
        progressInterval: 500,
        progressDivider: 2,
        progress: p => {
          if (p.bytesWritten !== lastBytes) {
            lastBytes = p.bytesWritten;
            lastTick = Date.now();
          }
          if (p.contentLength > 0) {
            const ratio = p.bytesWritten / p.contentLength;
            runInAction(() => {
              this.downloadIndeterminate = false;
              // 留 1% 给「落盘 + 校验」，避免进度条到 100% 却还在等
              this.downloadProgress = Math.max(0, Math.min(0.99, ratio));
            });
          } else {
            // 服务器没回 Content-Length：切到不确定态，UI 上转圈而不是假 0%
            runInAction(() => {
              this.downloadIndeterminate = true;
            });
          }
        },
      });
      jobId = task.jobId;
      try {
        var res = await task.promise;
      } finally {
        clearInterval(watchdog);
      }
      if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
        throw new Error(`HTTP ${res.statusCode}`);
      }

      const displayName = fileName.replace(/\.gguf$/i, '');
      const model = await this.registerLocalFile(dest, displayName);
      runInAction(() => {
        this.downloadingLocal = false;
        this.downloadProgress = 1;
        this.downloadName = '';
        this.downloadIndeterminate = false;
      });
      return model;
    } catch (e: any) {
      // 失败留下的半截 .gguf 必须删掉：否则注册过的同名模型会指向坏文件，
      // 用户只能删了重下（表现为「同一个模型反复下载」）。
      void removePartialDownload(dest);
      runInAction(() => {
        this.downloadingLocal = false;
        this.downloadProgress = 0;
        this.downloadName = '';
        this.downloadIndeterminate = false;
        this.error = `模型下载失败：${e?.message ?? String(e)}`;
      });
      return null;
    }
  }

  /**
   * 按设备档位挑一个「适配本机」的 SD 权重：
   * 低/中端 → Q4_0（省内存），高端/旗舰 → Q8_0（更清晰）。缺省按 mid。
   */
  recommendedSdDownload(
    tier?: 'low' | 'mid' | 'high' | 'flagship',
  ): SdDownloadOption {
    const t = tier ?? 'mid';
    return t === 'high' || t === 'flagship'
      ? SD_DOWNLOAD_CATALOG[1]!
      : SD_DOWNLOAD_CATALOG[0]!;
  }

  /** 一键下载「适配本机」的 SD 权重（镜像失败自动回退 HF 直连）。 */
  async downloadRecommendedModel(
    tier?: 'low' | 'mid' | 'high' | 'flagship',
  ): Promise<LocalSdModel | null> {
    const opt = this.recommendedSdDownload(tier);
    let model = await this.downloadLocalModel(opt.url, opt.fileName);
    if (!model && opt.fallbackUrl) {
      model = await this.downloadLocalModel(opt.fallbackUrl, opt.fileName);
    }
    return model;
  }

  /** 下载下载目录里的任意一个 SD 权重（镜像失败自动回退 HF 直连）。 */
  async downloadSdCatalogOption(
    opt: SdDownloadOption,
  ): Promise<LocalSdModel | null> {
    let model = await this.downloadLocalModel(opt.url, opt.fileName);
    if (!model && opt.fallbackUrl) {
      model = await this.downloadLocalModel(opt.fallbackUrl, opt.fileName);
    }
    if (model) {
      // 完整性校验：实际文件大小与目录标注差超过 5% 视为下载不完整。
      // 截断的 GGUF 能被加载一部分权重，生成的就是糊图——必须拦住。
      try {
        const st = await RNFS.stat(model.path);
        const expected = opt.sizeGB * 1e9;
        const actual = Number(st.size) || 0;
        if (actual > 0 && Math.abs(actual - expected) / expected > 0.05) {
          this.removeLocalModel(model.id);
          runInAction(() => {
            this.error =
              '模型下载不完整（文件大小与标注不符），已自动清理，请重新下载';
          });
          return null;
        }
      } catch {
        // stat 失败不拦（个别设备 stat 异常，宁可放行也别误杀正常下载）
      }
    }
    return model;
  }

  /** 从本机文件导入一个 .gguf（复制到私有目录，原文件不动） */
  async importLocalModel(
    uri: string,
    name?: string,
  ): Promise<LocalSdModel | null> {
    try {
      const dir = await this.ensureModelsDir();
      const fileName = this.normalizeModelFileName(
        name || uri.split('/').pop() || '',
      );
      const dest = `${dir}/${fileName}`;
      await RNFS.copyFile(uri, dest);
      const model = await this.registerLocalFile(
        dest,
        fileName.replace(/\.gguf$/i, ''),
      );
      return model;
    } catch (e: any) {
      runInAction(() => {
        this.error = `模型导入失败：${e?.message ?? String(e)}`;
      });
      return null;
    }
  }

  /**
   * 云端自动检测：连上服务端后把可用的 checkpoint 拉回来。
   *
   * 触发点：进入页面（已有地址）、测试连接成功、手动「重新检测」。
   * 没选模型时自动选第一个；已选但服务端没有这个权重时也切到第一个，
   * 免得用户对着一个「服务端没有」的名字反复点生成。
   */
  async detectCloudModels(): Promise<boolean> {
    if (this.cloudDetecting) {
      return false;
    }
    if (!this.serverUrl.trim()) {
      runInAction(() => {
        this.cloudDetectError = '还没填服务地址';
        this.serverModels = [];
        this.cloudDetectedAt = 0;
      });
      return false;
    }
    runInAction(() => {
      this.cloudDetecting = true;
      this.cloudDetectError = '';
    });
    const r = await this.probe();
    runInAction(() => {
      this.cloudDetecting = false;
      if (!r.ok) {
        this.serverModels = [];
        this.cloudDetectedAt = 0;
        this.cloudDetectError = r.message ?? '连接失败';
        return;
      }
      this.serverModels = r.models ?? [];
      this.cloudDetectedAt = Date.now();
      this.cloudDetectError = '';
      if (this.serverModels.length === 0) {
        return;
      }
      if (!this.modelName || !this.serverHasModel(this.modelName)) {
        this.modelName = this.serverModels[0];
      }
    });
    return r.ok;
  }

  /** 服务端是否装了某个 checkpoint（名字可能带 / 子目录，做宽松匹配） */
  serverHasModel(name: string): boolean {
    if (!name) {
      return false;
    }
    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/\.(safetensors|ckpt)$/, '')
        .trim();
    const target = norm(name);
    return this.serverModels.some(m => {
      const n = norm(m);
      // 服务端返回的常常是 "anything-v5" 这种，去空格/连字符后再比一次
      return (
        n === target ||
        n.replace(/[\s_-]/g, '') === target.replace(/[\s_-]/g, '')
      );
    });
  }

  /**
   * 模型是否「已就绪、可正常使用」—— 只有它为 true，
   * 「若使用本地模型，请点击加载模型」那句提示才会消失。
   *
   * 判定要求同时满足「选了模型」+ 下面任一条：
   *   1. 这个模型本会话已经成功出过图（最硬的证据）；
   *   2. 从服务端读回的权重列表里确实有这个模型（说明服务端装了）。
   * 两条都不满足（没选 / 服务端没这个权重 / 还没读到列表）→ 一律视为未就绪。
   */
  get modelReady(): boolean {
    if (!this.modelName) {
      return false;
    }
    if (this.readyModelName && this.readyModelName === this.modelName) {
      return true;
    }
    return this.serverHasModel(this.modelName);
  }

  /** 从服务端读 checkpoint 列表（供模型选择页显示真实可用项） */
  async loadServerModels(): Promise<boolean> {
    if (this.isLoadingModels) {
      return false;
    }
    runInAction(() => {
      this.isLoadingModels = true;
    });
    try {
      const r = await this.probe();
      runInAction(() => {
        this.serverModels = r.models ?? [];
        this.isLoadingModels = false;
      });
      return r.ok;
    } catch {
      runInAction(() => {
        this.isLoadingModels = false;
      });
      return false;
    }
  }

  /** 把参数恢复成出厂默认（不动服务地址、提示词和当前模型） */
  resetParams() {
    runInAction(() => {
      this.steps = DEFAULT_PARAMS.steps;
      this.guidance = DEFAULT_PARAMS.guidance;
      this.seed = DEFAULT_PARAMS.seed;
      this.width = DEFAULT_PARAMS.width;
      this.height = DEFAULT_PARAMS.height;
      this.sampler = DEFAULT_PARAMS.sampler;
      this.scheduler = DEFAULT_PARAMS.scheduler;
      this.batchSize = DEFAULT_PARAMS.batchSize;
      this.runtime = DEFAULT_PARAMS.runtime;
      this.hiresFix = DEFAULT_PARAMS.hiresFix;
      this.hiresScale = DEFAULT_PARAMS.hiresScale;
      this.denoise = DEFAULT_PARAMS.denoise;
    });
  }

  /** 清空历史（file:// 条目连文件一起删 = 彻底删除） */
  async clearHistory() {
    const old = this.history;
    runInAction(() => {
      this.history = [];
    });
    for (const item of old) {
      await this.unlinkEntry(item);
    }
  }

  /** 历史图落盘目录(本机/云端出图共用;条目只存 file:// 路径) */
  private readonly historyDir = `${RNFS.DocumentDirectoryPath}/sd-history`;

  /**
   * 把本机出图结果写进历史（顶部预览 / 历史条据此显示，且会持久化）。
   * 图片落盘成文件（AsyncStorage 存 base64 会膨胀到几 MB 且拖慢启动），
   * 历史条目里只存 file:// 路径；删除历史时连文件一起删（彻底删除）。
   */
  async addLocalResult(
    uri: string,
    opts: {
      steps: number;
      backend: 'gpu' | 'cpu' | 'mnn';
      width: number;
      height: number;
      /** 实际使用的提示词（局部重绘 = 重绘提示词，其余 = 正向提示词） */
      prompt: string;
    },
  ) {
    const id = `${Date.now()}`;
    let stored = uri;
    // data URI → 落盘成文件
    if (uri.startsWith('data:')) {
      try {
        const dir = `${this.historyDir}`;
        if (!(await RNFS.exists(dir))) {
          await RNFS.mkdir(dir);
        }
        const ext = uri.startsWith('data:image/jpeg') ? '.jpg' : '.png';
        const path = `${dir}/${id}${ext}`;
        const b64 = uri.includes(',') ? uri.split(',')[1] : uri;
        await RNFS.writeFile(path, b64, 'base64');
        stored = `file://${path}`;
      } catch {
        stored = uri; // 落盘失败就退回 data URI，至少历史不丢
      }
    }
    const item: GenImage = {
      id,
      uri: stored,
      prompt: opts.prompt,
      negative: this.negativePrompt,
      steps: opts.steps,
      guidance: 0,
      seed: -1,
      width: opts.width,
      height: opts.height,
      sampler: '端侧',
      scheduler:
        opts.backend === 'gpu' ? 'GPU' : opts.backend === 'mnn' ? 'MNN' : 'CPU',
      createdAt: Date.now(),
    };
    const merged = [item, ...this.history];
    // 先取被挤出上限的条目再截断：旧代码在 slice 之后取，恒为空数组，
    // 被挤出的本地图文件从不删除（磁盘泄漏，2026-11-05 审查 P2）
    const evicted = merged.slice(30);
    runInAction(() => {
      this.history = merged.slice(0, 30);
      this.lastOkAt = Date.now();
    });
    for (const e of evicted) {
      void this.unlinkEntry(e);
    }
  }

  /** 删除一条历史（file:// 条目连文件一起删 = 彻底删除） */
  async deleteHistoryItem(id: string) {
    const item = this.history.find(h => h.id === id);
    if (item) {
      await this.unlinkEntry(item);
    }
    runInAction(() => {
      this.history = this.history.filter(h => h.id !== id);
    });
  }

  /** 批量删除 */
  async deleteHistoryItems(ids: string[]) {
    for (const id of ids) {
      const item = this.history.find(h => h.id === id);
      if (item) {
        await this.unlinkEntry(item);
      }
    }
    const idSet = new Set(ids);
    runInAction(() => {
      this.history = this.history.filter(h => !idSet.has(h.id));
    });
  }

  private async unlinkEntry(item: GenImage) {
    if (item.uri.startsWith('file://')) {
      try {
        const path = item.uri.replace(/^file:\/\//, '');
        if (await RNFS.exists(path)) {
          await RNFS.unlink(path);
        }
      } catch {
        // 文件可能已被系统清理，忽略
      }
    }
  }

  /**
   * 真的发一次请求去出图。
   * 成功返回第一张图；失败把原因写进 this.error。
   */
  async generate(): Promise<GenImage | null> {
    if (this.isGenerating) {
      return null;
    }
    if (!this.positivePrompt.trim()) {
      runInAction(() => {
        this.error = '请先填写正向提示词';
      });
      return null;
    }
    if (!this.serverUrl.trim()) {
      runInAction(() => {
        this.error = '请先填写服务地址，例如 http://192.168.1.56:7860';
      });
      return null;
    }

    const base = this.serverUrl.replace(/\/+$/, '');
    runInAction(() => {
      this.isGenerating = true;
      this.error = null;
      this.status = '正在请求服务端…';
    });

    try {
      const res = await axios.post(
        `${base}/sdapi/v1/txt2img`,
        {
          prompt: this.positivePrompt,
          negative_prompt: this.negativePrompt,
          steps: this.steps,
          cfg_scale: this.guidance,
          seed: this.seed,
          width: this.width,
          height: this.height,
          sampler_name: this.sampler,
          scheduler: this.scheduler,
          batch_size: this.batchSize,
          // 选了具体模型就通过 override_settings 切过去（A1111 的原生做法）
          ...(this.modelName
            ? {override_settings: {sd_model_checkpoint: this.modelName}}
            : {}),
          // 高清修复：打开后 denoising_strength 才真正参与计算
          ...(this.hiresFix
            ? {
                enable_hr: true,
                hr_scale: this.hiresScale,
                hr_upscaler: 'Latent',
                denoising_strength: this.denoise,
              }
            : {}),
        },
        {timeout: 300000},
      );

      const b64: string | undefined = res?.data?.images?.[0];
      if (!b64) {
        throw new Error('服务端没有返回图像');
      }

      runInAction(() => {
        this.status = '正在解码图像…';
      });

      // 服务端可能已经把 seed 定下来了，用 info 里的实际值回填
      let usedSeed = this.seed;
      try {
        const info = JSON.parse(res?.data?.info ?? '{}');
        if (typeof info?.seed === 'number') {
          usedSeed = info.seed;
        }
      } catch {
        // info 不是合法 JSON 就算了，不影响出图
      }

      // 云端结果也落盘(与本机结果同目录):data URI 直接进持久化 history
      // 会把几 MB 的 base64 写进 AsyncStorage 拖慢启动(2026-11-05 审查 P1)
      let storedUri = `data:image/png;base64,${b64}`;
      try {
        const dir = this.historyDir;
        if (!(await RNFS.exists(dir))) {
          await RNFS.mkdir(dir);
        }
        const path = `${dir}/${Date.now()}.png`;
        await RNFS.writeFile(path, b64, 'base64');
        storedUri = `file://${path}`;
      } catch {
        storedUri = `data:image/png;base64,${b64}`; // 落盘失败退回 data URI
      }

      const item: GenImage = {
        id: `${Date.now()}`,
        uri: storedUri,
        prompt: this.positivePrompt,
        negative: this.negativePrompt,
        steps: this.steps,
        guidance: this.guidance,
        seed: usedSeed,
        width: this.width,
        height: this.height,
        sampler: this.sampler,
        scheduler: this.scheduler,
        createdAt: Date.now(),
      };

      // 挤出上限的条目若已落盘,连文件一起删(与本机路径同款收尾)
      const merged = [item, ...this.history];
      const evicted = merged.slice(30);
      runInAction(() => {
        this.history = merged.slice(0, 30);
        this.lastOkAt = Date.now();
        // 出图成功 = 这次用的模型确实能用，记下来
        this.readyModelName = this.modelName;
        this.status = '';
        this.isGenerating = false;
      });
      for (const e of evicted) {
        void this.unlinkEntry(e);
      }
      return item;
    } catch (e: any) {
      const msg =
        e?.response?.status != null
          ? `服务端返回 ${e.response.status}（检查地址和模型是否已加载）`
          : e?.code === 'ECONNABORTED'
            ? '请求超时。大尺寸 / 高步数会比较慢，可先降低再试'
            : e?.message?.includes('Network')
              ? '连不上服务端。确认电脑和手机在同一个 Wi-Fi，且服务监听了 0.0.0.0'
              : (e?.message ?? '生成失败');
      runInAction(() => {
        this.error = msg;
        this.status = '';
        this.isGenerating = false;
      });
      return null;
    }
  }

  /**
   * 图像增强（云端）：走 SD WebUI 的 img2img。
   * denoising_strength 越低 = 只做轻微重绘/增强；越高 = 改写幅度更大。
   * 返回可直接显示的 data URI。
   */
  async enhanceImg2Img(
    base64: string,
    opts: {denoise: number; prompt?: string; width?: number; height?: number},
    override?: {baseUrl?: string; apiKey?: string},
  ): Promise<string | null> {
    if (this.isGenerating) {
      return null;
    }
    const rawBase = (override?.baseUrl ?? this.serverUrl).trim();
    if (!rawBase) {
      runInAction(() => {
        this.error = '请先填写云端服务地址';
      });
      return null;
    }
    // 允许传完整端点（…/sdapi/v1/img2img）或只传主机（自动补路径）
    const base = rawBase.replace(/\/+$/, '');
    const endpoint = /\/img2img\/?$/.test(base)
      ? base
      : `${base}/sdapi/v1/img2img`;
    const apiKey = override?.apiKey?.trim();
    runInAction(() => {
      this.isGenerating = true;
      this.error = null;
      this.status = '正在请求云端服务…';
    });
    try {
      const res = await axios.post(
        endpoint,
        {
          init_images: [base64],
          prompt:
            opts.prompt ?? 'high quality, sharp, detailed, 4k, best quality',
          negative_prompt: this.negativePrompt,
          denoising_strength: opts.denoise,
          steps: Math.max(12, Math.min(40, this.steps)),
          cfg_scale: this.guidance,
          sampler_name: this.sampler,
          scheduler: this.scheduler,
          ...(opts.width && opts.height
            ? {width: opts.width, height: opts.height}
            : {}),
          ...(this.modelName
            ? {override_settings: {sd_model_checkpoint: this.modelName}}
            : {}),
        },
        {
          timeout: 300000,
          ...(apiKey ? {headers: {Authorization: `Bearer ${apiKey}`}} : {}),
        },
      );
      const b64: string | undefined = res?.data?.images?.[0];
      if (!b64) {
        throw new Error('服务端没有返回图像');
      }
      runInAction(() => {
        this.status = '';
        this.isGenerating = false;
      });
      return `data:image/png;base64,${b64}`;
    } catch (e: any) {
      const msg =
        e?.response?.status != null
          ? `服务端返回 ${e.response.status}（检查地址和模型是否已加载）`
          : e?.code === 'ECONNABORTED'
            ? '请求超时，可先降低强度再试'
            : e?.message?.includes('Network')
              ? '连不上服务端。确认手机与电脑在同一 Wi-Fi'
              : (e?.message ?? '增强失败');
      runInAction(() => {
        this.error = msg;
        this.status = '';
        this.isGenerating = false;
      });
      return null;
    }
  }

  /** 探一下服务端在不在，返回可用的模型名列表 */
  async probe(): Promise<{ok: boolean; models?: string[]; message?: string}> {
    const base = this.serverUrl.replace(/\/+$/, '');
    if (!base) {
      return {ok: false, message: '还没填服务地址'};
    }
    try {
      const res = await axios.get(`${base}/sdapi/v1/sd-models`, {
        timeout: 15000,
      });
      const models = Array.isArray(res.data)
        ? res.data.map((m: any) => m?.model_name ?? m?.title).filter(Boolean)
        : [];
      return {ok: true, models};
    } catch (e: any) {
      return {ok: false, message: e?.message ?? '连接失败'};
    }
  }
}

export const imageGenStore = new ImageGenStore();
