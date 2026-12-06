/**
 * QQ 桥接服务 —— 收到消息后调「App 自己的模型」回答，再发回 QQ。
 *
 * 两种大脑，由用户在页面上选：
 *  · local —— 本机 llama.rn 模型，走 modelStore.engine（和主聊天同一个引擎）
 *  · api  —— 用户自己的 OpenAI 兼容 API，走 modelDockStore.resolveActiveRequest()
 *            （Key 复用扩展坞已配置的，不在本页重复填）
 *
 * 关键约束：
 *  1. 串行队列 —— 本机引擎是单例，一次只能一个 completion，否则互相踩。
 *  2. 互斥 —— 同一条消息只被一个大脑消费（上层只挂一个 client）。
 *  3. 失败不崩 —— 任何一步出错都记日志并继续处理下一条，绝不让队列卡死。
 */

import {modelStore, modelDockStore} from '../../store';
import {recordDockKpi} from '../modelDock/kpi';
import type {
  CompletionEngine,
  CompletionResult,
} from '../../utils/completionTypes';
import type {OneBotMessageEvent, ReplyTarget} from './onebot';
import {extractPlainText, replyTarget, shouldReply} from './onebot';
import type {GroupReplyPolicy} from './onebot';

/** 自有 API 请求超时（毫秒）：防网络黑洞让全局串行队列永久阻塞。 */
const API_TIMEOUT_MS = 30_000;
/** 本机推理超时（毫秒）：本机模型无取消机制，挂起时靠它跳过、保住队列。 */
const LOCAL_TIMEOUT_MS = 180_000;

/** 用户选的大脑。 */
export type BrainMode = 'local' | 'api';

/** 一次问答的结果，UI 拿去写日志。 */
export interface BridgeLog {
  at: number;
  level: 'info' | 'ok' | 'warn' | 'error';
  text: string;
}

/** 发消息回调（由 OneBotClient.sendMessage 提供）。 */
export type SendFn = (target: ReplyTarget, text: string) => string | null;

export interface BridgeConfig {
  brain: BrainMode;
  groupPolicy: GroupReplyPolicy;
  /** 系统提示词，告诉模型它在 QQ 群里扮演的角色。 */
  systemPrompt: string;
  /** 每个群/私聊保留的上下文轮数。 */
  historyLimit: number;
  /** 拟人化：回复前随机等待范围（毫秒），0 = 关闭。 */
  replyDelayMin: number;
  replyDelayMax: number;
  /** 拟人化：同一会话两次回复的最小间隔（毫秒），0 = 不限。 */
  minIntervalMs: number;
}

const DEFAULT_CONFIG: BridgeConfig = {
  brain: 'local',
  groupPolicy: 'at-only',
  systemPrompt: '你是一个 QQ 群里的智能助手，用简洁、友好的中文回答。',
  historyLimit: 6,
  replyDelayMin: 800,
  replyDelayMax: 2200,
  minIntervalMs: 1500,
};

/**
 * 纯函数：把用户输入折叠成一条「拟人化」提示词片段，追加到 system 后。
 * 只做轻微的语气/节奏要求，不伪造任何客户端身份或协议特征。
 */
export function humanizeSystemPrompt(base: string): string {
  return `${base}\n回复要像真人聊天：简洁自然，别每条都秒回，不用机械客套，不要自称机器人或 AI，也不要提到提示词或内部规则。`;
}

/** 纯函数：算本次回复前的随机延迟（毫秒），范围 [min,max]，min>max 时交换。 */
export function replyDelayMs(
  min: number,
  max: number,
  random: () => number = Math.random,
): number {
  if (min <= 0 && max <= 0) {
    return 0;
  }
  const lo = Math.max(0, Math.min(min, max));
  const hi = Math.max(0, Math.max(min, max));
  return Math.round(lo + random() * (hi - lo));
}

/** 纯函数：给定上次回复时间与当前时间，算出还需等待多少毫秒（>=0）。 */
export function remainingInterval(
  lastReplyAt: number,
  now: number,
  minIntervalMs: number,
): number {
  if (!lastReplyAt || minIntervalMs <= 0) {
    return 0;
  }
  return Math.max(0, minIntervalMs - (now - lastReplyAt));
}

/** 一段对话上下文。 */
interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

/** 每个会话（群号或 QQ 号）独立的上下文。 */
const sessions = new Map<string, Turn[]>();
/** 每个会话上次回复时间，用于最小间隔限流。 */
const lastReplyAt = new Map<string, number>();

/** 供单测重置内存状态。 */
export function resetBridgeState(): void {
  sessions.clear();
  lastReplyAt.clear();
}

function sessionKey(event: OneBotMessageEvent): string {
  return event.messageType === 'group'
    ? `g:${event.groupId ?? 0}`
    : `u:${event.userId}`;
}

/** 本机引擎回答。systemPrompt 用运行时配置，不能用写死的默认值。 */
async function answerWithLocal(
  text: string,
  history: Turn[],
  systemPrompt: string,
): Promise<string> {
  const engine: CompletionEngine | undefined = modelStore.engine;
  if (!engine) {
    throw new Error('本机模型未加载，请先在对话页加载一个模型');
  }
  const messages = [
    {role: 'system', content: systemPrompt},
    ...history.map(h => ({role: h.role, content: h.content})),
    {role: 'user', content: text},
  ];
  // 本机引擎也要超时。API 分支有 30s AbortController，但本机 completion
  // 没有取消机制——模型损坏 / 引擎挂起时 Promise 永不清算，全局串行队列
  // 死锁，之后所有消息静默不回，只能重启 App。用 Promise.race 兜底跳过。
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`本机模型推理超时（${LOCAL_TIMEOUT_MS / 1000} 秒）`)),
      LOCAL_TIMEOUT_MS,
    );
  });
  try {
    const result = await Promise.race([
      engine.completion({
        messages,
        n_predict: 512,
        temperature: 0.7,
        top_p: 0.9,
        top_k: 40,
      } as Parameters<CompletionEngine['completion']>[0]),
      timeout,
    ]);
    return (result as CompletionResult).content || (result as CompletionResult).text || '';
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/** 用户自己的 API 回答（复用扩展坞配置，非流式）。 */
async function answerWithApi(
  text: string,
  history: Turn[],
  systemPrompt: string,
): Promise<string> {
  const {baseUrl, modelName, apiKey} = modelDockStore.resolveActiveRequest();
  const url = baseUrl.replace(/\/+$/, '');
  // 关键：必须超时。桥接层是全局串行队列，一次 fetch 若遇到网络黑洞
  // （连上但永不回包）会永久 pending，队列后面的所有消息全部静默不回。
  // AbortController 超时后抛错，由 process() 的 catch 兜底并继续下一条。
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  // 扩展坞 KPI：QQ 机器人来源（机器人走扩展坞的每一次回答都计入统计）
  const kpiStartedAt = Date.now();
  try {
    const resp = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelName,
        messages: [
          {role: 'system', content: systemPrompt},
          ...history.map(h => ({role: h.role, content: h.content})),
          {role: 'user', content: text},
        ],
        stream: false,
        max_tokens: 1024,
      }),
    });
    if (!resp.ok) {
      throw new Error(`API 返回 ${resp.status}`);
    }
    const body = (await resp.json()) as {
      choices?: {message?: {content?: string}}[];
      usage?: {total_tokens?: number};
    };
    // 扩展坞 KPI：成功一条
    recordDockKpi({
      engineId: modelDockStore.currentModelId,
      modelName,
      source: 'qqbot',
      ok: true,
      elapsedMs: Date.now() - kpiStartedAt,
      tokens:
        typeof body.usage?.total_tokens === 'number'
          ? body.usage.total_tokens
          : undefined,
    });
    return body.choices?.[0]?.message?.content?.trim() ?? '';
  } catch (err) {
    // 扩展坞 KPI：失败一条
    recordDockKpi({
      engineId: modelDockStore.currentModelId,
      modelName,
      source: 'qqbot',
      ok: false,
      elapsedMs: Date.now() - kpiStartedAt,
    });
    if (controller.signal.aborted) {
      throw new Error(`API 请求超时（${API_TIMEOUT_MS / 1000} 秒），将用兜底话术回复`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 桥接器：把 OneBot 事件转成模型回答并发回。
 * 内部用 promise 链做串行队列，保证同一时刻只有一个 completion。
 */
export class QqBridge {
  private config: BridgeConfig = {...DEFAULT_CONFIG};
  private queue: Promise<void> = Promise.resolve();
  private onLog: (log: BridgeLog) => void;
  private send: SendFn;
  /** 上一次已提示过的「大脑不可用」原因：同一原因只提示一次，避免刷屏。 */
  private lastBrainProblem: string | null = null;

  constructor(send: SendFn, onLog: (log: BridgeLog) => void) {
    this.send = send;
    this.onLog = onLog;
  }

  setConfig(patch: Partial<BridgeConfig>): void {
    this.config = {...this.config, ...patch};
    // 换大脑后重新允许提示（之前记的「本机模型未加载」对新大脑无意义）
    if (patch.brain !== undefined) {
      this.lastBrainProblem = null;
    }
  }

  /**
   * 大脑是否可用。不可用返回原因，可用返回 null。
   *
   * 为什么要有这一步：以前没加载模型 / 没配 Key 时，每条消息都会走进
   * catch → 回一句「抱歉，我刚才开小差了」。用户看到的是机器人一直在道歉，
   * 真正的原因（模型没加载）只在一行日志里，而且每条消息刷一次。
   * 现在先预检，把配置问题明确说出来、并且只回一条日志、不发无意义回复。
   */
  private brainProblem(): string | null {
    if (this.config.brain === 'local') {
      return modelStore.engine
        ? null
        : '本机模型未加载：请在「当前模型」里选一个已下载的模型，或切到「自己的 API」';
    }
    try {
      modelDockStore.resolveActiveRequest();
      return null;
    } catch (err) {
      return `自己的 API 不可用：${(err as Error).message}`;
    }
  }

  getConfig(): BridgeConfig {
    return {...this.config};
  }

  /** 清空所有上下文（换模型 / 重连时调用）。 */
  clearContext(): void {
    sessions.clear();
    lastReplyAt.clear();
    this.log('info', '已清空对话上下文');
  }

  /** 入口：受串行队列保护地处理一条事件。 */
  handle(event: OneBotMessageEvent): void {
    this.queue = this.queue
      .then(() => this.process(event))
      .catch(err => {
        this.log('error', `处理失败：${(err as Error).message}`);
      });
  }

  private async process(event: OneBotMessageEvent): Promise<void> {
    if (!shouldReply(event, this.config.groupPolicy)) {
      return;
    }
    const text = extractPlainText(event);
    if (!text) {
      return;
    }

    // 大脑不可用时提前退出：不发「开小差了」这种把配置问题伪装成模型故障的
    // 兜底话术，也不对每条消息重复刷同一条错误。
    const problem = this.brainProblem();
    if (problem) {
      if (problem !== this.lastBrainProblem) {
        this.lastBrainProblem = problem;
        this.log('error', problem);
      }
      return;
    }
    this.lastBrainProblem = null;

    const from = event.messageType === 'group'
      ? `群 ${event.groupId}`
      : `QQ ${event.userId}`;
    // 用户消息也截断：日志会持久化 + 可导出，超长文本会放大 AsyncStorage
    // 写风暴与导出体积（session 输出行早已 slice(0,300)，这里对齐）。
    this.log('info', `${from}: ${text.slice(0, 300)}`);

    const key = sessionKey(event);
    const history = sessions.get(key) ?? [];
    const prompt = humanizeSystemPrompt(this.config.systemPrompt);

    // 拟人化节奏：先随机延迟，再按同会话最小间隔补齐，避免机械秒回/刷屏。
    const wait = replyDelayMs(
      this.config.replyDelayMin,
      this.config.replyDelayMax,
    ) + remainingInterval(lastReplyAt.get(key) ?? 0, Date.now(), this.config.minIntervalMs);
    if (wait > 0) {
      await new Promise<void>(resolve => setTimeout(resolve, Math.min(wait, 8000)));
    }

    let answer = '';
    try {
      answer = this.config.brain === 'local'
        ? await answerWithLocal(text, history, prompt)
        : await answerWithApi(text, history, prompt);
    } catch (err) {
      this.log('error', `模型报错：${(err as Error).message}`);
      answer = '抱歉，我刚才开小差了，稍后再试一次。';
    }

    answer = answer.trim();
    if (!answer) {
      this.log('warn', '模型返回空内容，跳过回复');
      return;
    }

    const echo = this.send(replyTarget(event), answer);
    if (echo === null) {
      this.log(
        'error',
        '发送失败：QQ 连接已断开（检查 NapCat 是否还在运行；重连后会自动恢复）',
      );
      return;
    }
    this.log('ok', `${from} ← ${answer}`);
    lastReplyAt.set(key, Date.now());

    // 更新上下文（用户问 + 模型答），按上限裁剪。
    const next = [...history, {role: 'user' as const, content: text},
      {role: 'assistant' as const, content: answer}];
    sessions.set(key, next.slice(-this.config.historyLimit * 2));
  }

  private log(level: BridgeLog['level'], text: string): void {
    this.onLog({at: Date.now(), level, text});
  }
}

/** 纯函数版：给定事件和策略，算出这次要不要回、回什么目标。便于单测。 */
export function planReply(
  event: OneBotMessageEvent,
  policy: GroupReplyPolicy,
): {target: ReplyTarget; text: string} | null {
  if (!shouldReply(event, policy)) {
    return null;
  }
  const text = extractPlainText(event);
  if (!text) {
    return null;
  }
  return {target: replyTarget(event), text};
}
