/**
 * 模型扩展坞（Model Dock）—— 多引擎动态路由的「引擎注册表」。
 *
 * 每个引擎描述一个「厂家」的接入点：baseUrl + 该厂家**旗下可切换的模型列表**
 * （models）。请求时按 currentModel（厂家）+ 用户在该厂家下选中的模型，
 * 配合 BYOK 密钥（见 storage.ts）发往对应厂家。
 * 全部走 OpenAI 兼容的 `/chat/completions`。
 *
 * 这里是**内置预设**；用户在界面里切换，密钥各自独立保存。
 * 每个厂家还带一条「费用 / 门槛」小提示（quota），让小白一眼看出哪些能白嫖、
 * 哪些有门槛（新用户福利、网络要求）。
 *
 * ⚠️ 模型清单对照各厂家官方「模型列表 / API 文档」维护（最近核对：2026-11-04）：
 *   · 智谱   https://docs.bigmodel.cn/cn/guide/start/pricing
 *   · 阿里云 https://help.aliyun.com/zh/model-studio/ （文本生成·模型列表）
 *   · DeepSeek https://api-docs.deepseek.com （官方 API 仅暴露 chat / reasoner 两个别名）
 *   · Kimi   https://platform.moonshot.cn/docs/models （moonshot-v1 系列已于 2026-08-31 下线）
 *   · Groq   https://console.groq.com / 官方 supported models 页
 *   · Google https://ai.google.dev/gemini-api/docs/models （OpenAI 兼容基址 /v1beta/openai）
 * 模型 ID 必须与厂家 API 完全一致，否则该模型会「不可用」。新增/调整请以官方页面为准。
 */

/** 额度/门槛提示的色调：绿=可白嫖 / 橙=新用户福利（非永久） / 红=需解决网络。 */
export type QuotaTone = 'free' | 'trial' | 'network';

export interface QuotaHint {
  /** 卡片上的小标签（一眼分类）。 */
  badge: string;
  /** 色调（决定标签/小字颜色）。 */
  tone: QuotaTone;
  /** 小字说明：免费额度规则 / 网络要求。 */
  note: string;
}

/**
 * 厂家旗下的单个可选模型。
 * 能力（看图 / 深度思考）直接标在模型上——胶囊栏按它显隐与提醒。
 */
export interface EngineModel {
  /** 发往 API 的 model 字段。 */
  modelName: string;
  /** 显示名。 */
  label: string;
  /** 支持图片输入（视觉）。 */
  vision?: boolean;
  /** 支持深度思考（推理）。 */
  thinking?: boolean;
  /** 覆盖引擎默认的历史上下文预算（字符数）。 */
  historyBudgetChars?: number;
  /**
   * 可调「思考深度」预算（token）。仅当该模型支持按请求调节推理长度时给出，
   * 例如阿里云 QwQ 系列（`enable_thinking` + `thinking_budget`）。
   * 给此字段即代表界面自动出现「思考深度」调节控件，并在发请求时注入对应参数。
   */
  thinkingBudget?: {min: number; max: number; step: number; default: number};
  /**
   * 可调「思考强度」（reasoning_effort）。仅 Groq 等以字符串档位控制推理量级的
   * 厂家使用（如 `low` / `medium` / `high`）。给此字段即代表界面自动出现
   * 「思考强度」分段选择，并在发请求时注入 `reasoning_effort`（OpenAI 兼容接口）。
   * 与 `thinkingBudget`（阿里云 QwQ 的 token 预算）互斥——同一模型只配其一。
   */
  reasoningEffort?: {options: string[]; default: string};
}

export interface EngineSpec {
  /** 稳定 id，也是 BYOK 密钥在 mmkv 里的存储键。 */
  id: string;
  /** 厂家名，界面上作为分组/标签展示。 */
  vendor: string;
  /** 显示名（= 默认模型的 label）。 */
  label: string;
  /** 默认模型名（= models[0].modelName，兼容既有消费方）。 */
  modelName: string;
  /** OpenAI 兼容基址（末尾不带 /chat/completions，请求时自动拼接）。 */
  baseUrl: string;
  /** 一句话能力说明。 */
  desc: string;
  /** 费用 / 门槛小提示（卡片上标注，帮小白判断能不能白嫖）。 */
  quota: QuotaHint;
  /**
   * 「去拿 Key」的官网地址：跳浏览器 → 登录 → 创建并复制 API Key →
   * 回 App 粘贴。交互站的入口（ChatGPT 官方 App 的 BYOK 做法）。
   */
  consoleUrl: string;
  /**
   * 引擎默认的历史上下文预算（字符数）；单个模型可用
   * models[].historyBudgetChars 覆盖（如 Kimi 长上下文收紧）。
   */
  historyBudgetChars: number;
  /** 该厂家旗下可切换的模型列表；第一个为默认。 */
  models: EngineModel[];
}

/**
 * 内置引擎：覆盖「多厂家」路由（智谱 / DeepSeek / Groq / Moonshot / 阿里云）。
 *
 * ⚠️ 数组顺序 = 界面卡片顺序，按「推荐度」从高到低排：
 *   可白嫖（智谱 / 通义）→ 新用户福利·非永久（DeepSeek / Kimi）→ 需解决网络（Groq / Google）。
 * 最推荐的排最前、最不推荐的排最后，方便小白从上往下挑。
 */
export const BUILTIN_ENGINES: EngineSpec[] = [
  {
    id: 'zhipu-glm4-flash',
    vendor: '智谱 AI',
    label: 'GLM-4-Flash',
    modelName: 'glm-4-flash',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    desc: '速度快、中文友好',
    consoleUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    historyBudgetChars: 24000,
    models: [
      {modelName: 'glm-4-flash', label: 'GLM-4-Flash（免费）'},
      {
        modelName: 'glm-4v-flash',
        label: 'GLM-4V-Flash（看图·免费）',
        vision: true,
      },
      {modelName: 'glm-4.7-flash', label: 'GLM-4.7-Flash（免费）'},
      {modelName: 'glm-4.5-air', label: 'GLM-4.5-Air（性价比）'},
      {modelName: 'glm-4.7', label: 'GLM-4.7'},
      {modelName: 'glm-5', label: 'GLM-5'},
      {modelName: 'glm-5.1', label: 'GLM-5.1'},
      {modelName: 'glm-5.2', label: 'GLM-5.2'},
      {modelName: 'glm-5.3', label: 'GLM-5.3（旗舰）'},
      {modelName: 'glm-4.6v', label: 'GLM-4.6V（看图）', vision: true},
      {modelName: 'glm-5v-turbo', label: 'GLM-5V-Turbo（看图）', vision: true},
    ],
    quota: {
      badge: '可白嫖',
      tone: 'free',
      note: '每日可领免费额度，日常对话不超量就能一直免费用',
    },
  },
  {
    id: 'qwen-turbo',
    vendor: '阿里云',
    label: '通义千问 Turbo',
    modelName: 'qwen-turbo',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    desc: '多场景通用，稳定',
    // 阿里云百炼官方控制台：dashscope.console.aliyun.com 已于 2026-08-01 由官方关停
    // （访问直接回「该域名已下线」并跳 bailian.console.aliyun.com），故改回百炼控制台。
    // 用北京地域的 API Key 管理深链，直接落到「创建 API Key」页；若手机端仍提示需电脑，
    // 属阿里云自身控制台限制，建议用 PC 或阿里云 App 打开。
    consoleUrl: 'https://bailian.console.aliyun.com/cn-beijing#/api-key',
    historyBudgetChars: 24000,
    models: [
      {modelName: 'qwen-turbo', label: 'Qwen-Turbo'},
      {modelName: 'qwen-plus', label: 'Qwen-Plus（更强）'},
      {modelName: 'qwen-flash', label: 'Qwen-Flash（极速·低价）'},
      {modelName: 'qwen-max', label: 'Qwen-Max（旗舰）'},
      {modelName: 'qwen-long', label: 'Qwen-Long（超长文）'},
      {
        modelName: 'qwq-plus',
        label: 'QwQ-Plus（深度思考）',
        thinking: true,
        thinkingBudget: {min: 1024, max: 8192, step: 512, default: 4096},
      },
      {modelName: 'qwen-coder-plus', label: 'Qwen-Coder-Plus（编程）'},
      {modelName: 'qwen3-coder-plus', label: 'Qwen3-Coder-Plus（编程）'},
      {modelName: 'qwen-vl-plus', label: 'Qwen-VL-Plus（看图）', vision: true},
      {
        modelName: 'qwen3-vl-plus',
        label: 'Qwen3-VL-Plus（看图）',
        vision: true,
      },
      {
        modelName: 'qwen-vl-max',
        label: 'Qwen-VL-Max（看图·旗舰）',
        vision: true,
      },
    ],
    quota: {
      badge: '可白嫖',
      tone: 'free',
      note: '每日可领免费额度，日常对话不超量就能一直免费用',
    },
  },
  {
    id: 'deepseek-chat',
    vendor: 'DeepSeek',
    label: 'DeepSeek Chat',
    modelName: 'deepseek-chat',
    baseUrl: 'https://api.deepseek.com',
    desc: '推理与性价比均衡',
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    historyBudgetChars: 24000,
    // 官方 API 仅暴露这两个稳定别名：deepseek-chat → V3（非思考）、
    // deepseek-reasoner → R1（思考）。底层模型会随官方升级自动迭代
    // （网页端显示的「V3.1 / R1」即此二者），API 没有 deepseek-v3 这类独立 ID。
    models: [
      {modelName: 'deepseek-chat', label: 'DeepSeek V3（默认）'},
      {
        modelName: 'deepseek-reasoner',
        label: 'DeepSeek R1（深度思考）',
        thinking: true,
      },
    ],
    quota: {
      badge: '新用户福利 · 非永久',
      tone: 'trial',
      note: '注册新用户赠送额度（限时，非永久），用完需付费，不是一直免费',
    },
  },
  {
    id: 'moonshot-kimi',
    vendor: 'Moonshot',
    label: 'Kimi K3.1 Pro',
    modelName: 'kimi-k3.1-pro',
    baseUrl: 'https://api.moonshot.cn/v1',
    desc: '长文本，中文理解强',
    consoleUrl: 'https://platform.moonshot.cn/console/api-keys',
    // moonshot-v1 系列（含 8k / 32k / vision-preview）已于 2026-08-31 全线下线，
    // 改用当前在售的 K2.6 / K3 / K3.1 系列；长上下文给到 32K 预算。
    historyBudgetChars: 32000,
    models: [
      {
        modelName: 'kimi-k3.1-pro',
        label: 'Kimi K3.1 Pro（旗舰·看图）',
        vision: true,
      },
      {modelName: 'kimi-k3', label: 'Kimi K3（看图）', vision: true},
      {modelName: 'kimi-k2.6', label: 'Kimi K2.6（看图·思考）', vision: true},
      {modelName: 'kimi-k2.7-code', label: 'Kimi K2.7 Code（编程）'},
    ],
    quota: {
      badge: '新用户福利 · 非永久',
      tone: 'trial',
      note: '注册新用户赠送额度（限时，非永久），用完需付费，不是一直免费',
    },
  },
  {
    id: 'groq-llama',
    vendor: 'Groq',
    label: 'Llama 3.3 70B',
    modelName: 'llama-3.3-70b-versatile',
    baseUrl: 'https://api.groq.com/openai/v1',
    desc: '极速推理，英文强',
    consoleUrl: 'https://console.groq.com/keys',
    historyBudgetChars: 24000,
    models: [
      {modelName: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B'},
      {modelName: 'llama-3.1-70b-versatile', label: 'Llama 3.1 70B'},
      {modelName: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B（轻量）'},
      {
        modelName: 'meta-llama/llama-4-scout-17b-16e-instruct',
        label: 'Llama 4 Scout（看图）',
        vision: true,
      },
      {
        modelName: 'meta-llama/llama-4-maverick-17b-128e-instruct',
        label: 'Llama 4 Maverick（看图）',
        vision: true,
      },
      {modelName: 'qwen/qwen3-32b', label: 'Qwen3 32B'},
      {
        modelName: 'deepseek-r1-distill-70b',
        label: 'DeepSeek R1 Distill（思考）',
        thinking: true,
        // Groq 的 DeepSeek-R1 蒸馏模型经 OpenAI 兼容接口接受 reasoning_effort
        // （low / medium / high），这里挂上让界面出现「思考强度」分段、发请求注入。
        reasoningEffort: {
          options: ['low', 'medium', 'high'],
          default: 'medium',
        },
      },
      {
        modelName: 'gpt-oss-120b',
        label: 'GPT-OSS 120B（思考）',
        thinking: true,
        // 同上，GPT-OSS 系列也接受 reasoning_effort（low / medium / high）。
        reasoningEffort: {
          options: ['low', 'medium', 'high'],
          default: 'medium',
        },
      },
    ],
    quota: {
      badge: '需解决网络',
      tone: 'network',
      note: '需自行解决网络访问门槛，有能力的用户使用',
    },
  },
  {
    id: 'google-gemini',
    vendor: 'Google',
    label: 'Gemini 2.5 Flash',
    modelName: 'gemini-2.5-flash',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    desc: '多模态长上下文，海外模型',
    consoleUrl: 'https://aistudio.google.com/apikey',
    historyBudgetChars: 60000,
    // Gemini 全部走 OpenAI 兼容接口（/v1beta/openai），鉴权用 Bearer API Key，
    // 与既有方案完全一致；思考能力经 reasoning_effort 控制（与 QwQ 的
    // enable_thinking 不同），故此处不挂 thinkingBudget，避免发出不被识别的参数。
    // 2.5 全系原生支持图片输入（vision）。
    models: [
      {
        modelName: 'gemini-2.5-flash',
        label: 'Gemini 2.5 Flash（极速·看图）',
        vision: true,
      },
      {
        modelName: 'gemini-2.5-flash-lite',
        label: 'Gemini 2.5 Flash-Lite（低价·看图）',
        vision: true,
      },
      {
        modelName: 'gemini-2.5-pro',
        label: 'Gemini 2.5 Pro（深度思考·看图）',
        vision: true,
        thinking: true,
      },
    ],
    quota: {
      badge: '需解决网络',
      tone: 'network',
      note: 'API 与拿 Key 均需自行解决网络访问门槛（与 Groq 同类），有能力的用户使用',
    },
  },
];

/**
 * 「操作手机」可用的 GUI 专用模型。
 *
 * ⚠️ 这类模型**不是聊天模型**：输入是「屏幕截图 + 任务描述」，输出是
 *    `do(action="Tap", element=[x,y])` 这样的**动作指令**，当聊天模型用会
 *    一本正经地往外吐动作语法。所以单独登记，**不混进各厂家的 models 列表**，
 *    避免用户在对话页误切过去。
 *
 * 实测约束（2026-11-04，真机验证）：
 *   · 坐标体系 0~999 归一化：pixel = round(v / 999 * (边长 - 1))
 *   · 上下文 20K 输入 / 2048 输出；每步都要带当前截图（≈4k token），
 *     历史**只能留文本**，否则第 3 步就撑爆
 *   · 输出是裸 `do(...)`，不一定带官方文档里的 `<think></think><answer>` 包裹
 */
export interface PhoneControlModel {
  /** 归属引擎：复用该引擎的 baseUrl 与 API Key。 */
  engineId: string;
  vendor: string;
  /** 发往 API 的 model 字段。 */
  modelName: string;
  /** 显示名。 */
  label: string;
  /** 一句话说明（界面标注用）。 */
  note: string;
  /** 是否已可实际执行（false = 即将支持，仅标注、不参与执行分发）。 */
  available?: boolean;
}

/**
 * 支持「操作手机」的模型清单（两家）。
 *
 *   · 智谱 AutoGLM-Phone —— 已接入并验证（探针真机跑通闭环），限时免费。
 *   · 阿里 GUI-Owl（通义 UI Agent）—— 百炼 UI Agent API（2026-11-07 接入）：
 *     自定义单步协议、像素坐标、session_id 串联、限时免费、复用通义 Key；
 *   · 阿里 GUI-Plus —— 百炼托管（mobile_use 协议，1000 归一化坐标），
 *     作 GUI-Owl 之后的兜底层。
 *   调度链（agent.ts runPhoneTask）：树模式 → AutoGLM → GUI-Owl → GUI-Plus，
 *   基础设施级失败自动降级，任务级失败不重试。
 */
export const PHONE_CONTROL_MODELS: PhoneControlModel[] = [
  {
    engineId: 'zhipu-glm4-flash',
    vendor: '智谱 AI',
    modelName: 'autoglm-phone',
    label: 'AutoGLM-Phone',
    note: '视觉定位 + 动作输出 · 限时免费',
    available: true,
  },
  {
    engineId: 'qwen-turbo',
    vendor: '阿里云',
    modelName: 'gui-owl',
    label: '通义 UI Agent（GUI-Owl）',
    note: '百炼 UI Agent API · 限时免费 · 用通义 Key',
    available: true,
  },
  {
    engineId: 'qwen-turbo',
    vendor: '阿里云',
    modelName: 'gui-plus',
    label: 'GUI-Plus（兜底）',
    note: '百炼托管的界面操作模型 · 用通义 Key · 自动兜底',
    available: true,
  },
];

/** 按 id 找可操控手机的模型。 */
export const findPhoneControlModel = (
  modelName: string,
): PhoneControlModel | undefined =>
  PHONE_CONTROL_MODELS.find(m => m.modelName === modelName);

export const DEFAULT_ENGINE_ID = BUILTIN_ENGINES[0].id;

export const findEngine = (id: string): EngineSpec | undefined =>
  BUILTIN_ENGINES.find(e => e.id === id);
