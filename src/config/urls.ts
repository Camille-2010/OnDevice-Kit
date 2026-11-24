import {FIREBASE_FUNCTIONS_URL, GSV_MIRROR_URL, RVC_MIRROR_URL} from '@env';

export const HF_DOMAIN = 'https://huggingface.co';
export const HF_API_BASE = `${HF_DOMAIN}/api/models`;

// Fallback for Firebase Functions URL if not configured
const FIREBASE_BASE =
  FIREBASE_FUNCTIONS_URL || 'https://placeholder-firebase-functions.com';

/**
 * 反馈/基准上报后端是否真的配置过。未配置时上面的占位域名不可达，
 * 而且不该把用户填写的反馈内容 POST 给一个占位域名（域名可被第三方
 * 抢注）——提交前调用方须先检查这个开关，未配置直接报错（fail closed）。
 */
export const FIREBASE_FUNCTIONS_CONFIGURED = !!FIREBASE_FUNCTIONS_URL;

/**
 * 端侧 GPT-SoVITS 的默认模型镜像（可选配置）。
 *
 * 指向一个静态文件服务，目录契约见 gsv/onnx/roleLayout.ts：
 *   {base}/shared/bert.onnx
 *   {base}/roles/<roleId>/pack/…   {base}/roles/<roleId>/models/…
 * 发布构建时在 .env 里配置（如 ModelScope/HuggingFace 的直链前缀）；
 * 未配置时端侧页回落到「用户自建服务器 / 本地导入」两种方式。
 */
export const GSV_MIRROR_BASE = (GSV_MIRROR_URL || '').replace(/\/+$/, '');
export const GSV_MIRROR_CONFIGURED = GSV_MIRROR_BASE.length > 0;

/**
 * 端侧 RVC 变声的模型镜像（可选配置）。
 *
 * 目录契约（与 rvcFiles.ts 一致）：
 *   {base}/contentvec_nomask.onnx
 *   {base}/fcpe.onnx
 *   {base}/voices/<voiceId>_net_g.onnx
 *   {base}/voices/<voiceId>_meta.json
 * 未配置时，共享模型仍可从下面的公共直连下载；音色包则只能用导入。
 */
export const RVC_MIRROR_BASE = (RVC_MIRROR_URL || '').replace(/\/+$/, '');
export const RVC_MIRROR_CONFIGURED = RVC_MIRROR_BASE.length > 0;

/** 公共直连（hf-mirror，已实测 200 且字节与官方导出一致）。 */
export const RVC_PUBLIC_CONTENTVEC_URL =
  'https://hf-mirror.com/ohnoitsaninja/rvc-base-onnx/resolve/main/onnx/hubert_base_layer12_nomask_32000.onnx';
export const RVC_PUBLIC_FCPE_URL =
  'https://hf-mirror.com/Scicom-intl/fcpe-onnx/resolve/main/fcpe.onnx';

export const urls = {
  // API URLs
  modelsList: () => `${HF_API_BASE}`,
  modelTree: (modelId: string) => `${HF_API_BASE}/${modelId}/tree/main`,
  modelSpecs: (modelId: string) => `${HF_API_BASE}/${modelId}`,

  // Web URLs
  modelDownloadFile: (modelId: string, filename: string) =>
    `${HF_DOMAIN}/${modelId}/resolve/main/${filename}`,
  modelWebPage: (modelId: string) => `${HF_DOMAIN}/${modelId}`,

  // Benchmark Endpoint
  benchmarkSubmit: () => `${FIREBASE_BASE}/api/v1/submit`,

  // Feedback Endpoint
  feedbackSubmit: () => `${FIREBASE_BASE}/feedback`,
};
