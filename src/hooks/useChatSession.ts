import React, {useRef} from 'react';
import RNFS from '@dr.pogodin/react-native-fs';

import {toJS, runInAction} from 'mobx';
import type {JinjaFormattedChatResult} from 'llama.rn';

import {chatSessionRepository} from '../repositories/ChatSessionRepository';

import {randId} from '../utils';
import {L10nContext} from '../utils';
import {recordDockKpi} from '../services/modelDock/kpi';
import {
  apiStore,
  chatSessionStore,
  modelStore,
  modelDockStore,
  MODEL_DOCK_KEY_MISSING_ERROR,
  palStore,
  serverStore,
  searchProviderStore,
  ttsStore,
  uiStore,
} from '../store';
import type {PersistedTurnTimings} from '../utils/completionTypes';
import {resolveReasoningCapability} from '../utils/reasoningCapability';

import {MessageType, ModelOrigin, User} from '../utils/types';
import {createMultimodalWarning} from '../utils/errors';
import {
  assembleMessages,
  resolveSystemMessages,
} from '../utils/systemPromptResolver';
import {convertToChatMessages, removeThinkingParts} from '../utils/chat';
import {activateKeepAwake, deactivateKeepAwake} from '../utils/keepAwake';
import {
  toApiCompletionParams,
  ApiCompletionParams,
  CompletionParams,
  CompletionResult,
  CompletionResultSnapshot,
} from '../utils/completionTypes';
import {
  collectSystemPromptFragments,
  deriveToolSchemas,
  seedReadUrlAllowlist,
  talentRegistry,
} from '../services/talents';
import type {ToolDefinition} from '../services/talents/types';
import {
  agentStateReducer,
  createTriggerMarkerCache,
  DEFAULT_MAX_TURNS,
  initialAgentUiState,
  runAgent,
  type AgentEvent,
  type AgentUiState,
} from '../services/agent';
/**
 * 发送前校验每条带图消息的图片是否真实可读。
 *
 * 历史会话里持久化的 imageUris 可能指向已经被清掉的缓存文件
 * （旧实现用的是 RNFS.CachesDirectoryPath/vision_*.jpg，系统会在 App 重启 /
 * 存储压力 / 「清除缓存」后删掉它）。convertToChatMessages 仍会把它们当作
 * 有效图片塞进消息列表（只要它们处在最近 maxImageTurns 条带图消息里），
 * 而 mtmd 拿到死路径会在「读文件 / 解码」阶段卡住 —— 表现就是「一直转圈
 * 不动，直到报错」，正是「历史对话接不上」的复现。
 *
 * 这里在拼消息前把读不到的图片剔掉（降级为纯文本），保证永远不会把死路径
 * 交给原生层。当前这条新发的图片是刚选的、一定存在，不受此影响。
 */
async function resolveLiveImageMessages(
  messages: MessageType.Any[],
): Promise<MessageType.Any[]> {
  return Promise.all(
    messages.map(async (msg): Promise<MessageType.Any> => {
      if (
        msg.type !== 'text' ||
        !(msg as MessageType.Text).imageUris ||
        (msg as MessageType.Text).imageUris!.length === 0
      ) {
        return msg;
      }
      const textMsg = msg as MessageType.Text;
      const live: string[] = [];
      for (const uri of textMsg.imageUris!) {
        // 旧的 content:// 既不能被 mtmd 直接读、也无法可靠校验，直接丢弃。
        if (uri.startsWith('content://')) {
          continue;
        }
        const fsPath = uri.startsWith('file://')
          ? uri.slice('file://'.length)
          : uri;
        let exists = false;
        try {
          exists = await RNFS.exists(fsPath);
        } catch {
          exists = false;
        }
        if (exists) {
          live.push(uri);
        }
      }
      if (live.length === textMsg.imageUris!.length) {
        return msg;
      }
      if (live.length === 0) {
        // 图片全没了：降级为纯文本，避免把死路径交给 mtmd 卡死
        const {imageUris: _stripped, ...rest} = textMsg;
        void _stripped; // 仅用于从 rest 中剥掉 imageUris
        return rest as MessageType.Text;
      }
      return {...textMsg, imageUris: live} as MessageType.Text;
    }),
  );
}

// Helper function to prepare completion parameters using OpenAI-compatible
// messages API. Creates the empty `assistant_turn` row up-front so the
// active-vs-persisted predicate sees the right "last message" before the
// run flips to `preparing`.
const prepareCompletion = async ({
  imageUris,
  message,
  systemMessages,
  contextId,
  assistant,
  conversationIdRef,
  isMultimodalEnabled,
  l10n,
  currentMessages,
}: {
  imageUris: string[];
  message: MessageType.PartialText;
  systemMessages: Array<{role: 'system'; content: string}>;
  contextId: string;
  assistant: User;
  conversationIdRef: string;
  isMultimodalEnabled: boolean;
  l10n: any;
  currentMessages: MessageType.Any[];
}) => {
  const sessionCompletionSettings =
    await chatSessionStore.getCurrentCompletionSettings();
  const stopWords = toJS(modelStore.activeModel?.stopWords);

  // Check if we have images and if multimodal is enabled
  const hasImages = imageUris && imageUris.length > 0;

  // Create user message content - use array format only for multimodal,
  // string for text-only.
  let userMessageContent: any;

  if (hasImages && isMultimodalEnabled) {
    userMessageContent = [
      {
        type: 'text',
        text: message.text,
      },
      ...imageUris.map(path => ({
        type: 'image_url',
        image_url: {url: path},
      })),
    ];
  } else {
    userMessageContent = message.text;

    if (hasImages && !isMultimodalEnabled) {
      uiStore.setChatWarning(
        createMultimodalWarning(l10n.chat.multimodalNotEnabled),
      );
    }
  }

  // Convert chat session messages to llama.rn format. Filtering
  // image-typed messages happens here (multimodal user messages carry
  // their images via imageUris on the Text row, not a separate Image
  // message). AssistantTurn rows pass through to convertToChatMessages,
  // which expands each step into assistant + tool API messages.
  //
  // 先过一遍 resolveLiveImageMessages：把历史里已经读不到的图片（缓存被清）
  // 剔掉，降级为纯文本。否则这些死路径会被 mtmd 读文件阶段卡死，表现就是
  // 「历史对话接不上 / 一直转圈直到报错」。当前新发的图片一定存在，不受影响。
  const liveMessages = await resolveLiveImageMessages(currentMessages);
  let chatMessages = convertToChatMessages(
    liveMessages.filter(msg => msg.type !== 'image'),
    isMultimodalEnabled,
  );

  // Strip thinking parts from assistant context if the user opted out.
  const includeThinkingInContext =
    (sessionCompletionSettings as CompletionParams)
      ?.include_thinking_in_context !== false;
  if (!includeThinkingInContext) {
    chatMessages = chatMessages.map(msg => {
      if (msg.role === 'assistant' && typeof msg.content === 'string') {
        return {
          ...msg,
          content: removeThinkingParts(msg.content),
        };
      }
      return msg;
    });
  }

  // Talent-contributed system-prompt fragments (e.g. search grounding). Kept on
  // the initial messages array so they persist across every follow-up tool turn.
  // 对话页「联网搜索」胶囊开启时，把 web_search / read_url 也计入片段集合
  // （与 Pal pact 声明的工具并存，去重）。
  const pactToolNames = (
    (sessionCompletionSettings?.tools as ToolDefinition[] | undefined) ?? []
  ).map(tool => tool.function?.name ?? '');
  const sessionToolNames = chatSessionStore.chatWebSearchEnabled
    ? Array.from(new Set([...pactToolNames, 'web_search', 'read_url']))
    : pactToolNames;
  const systemPromptFragments = collectSystemPromptFragments(sessionToolNames, {
    now: new Date(),
    maxToolTurns: DEFAULT_MAX_TURNS,
  });

  const messages = assembleMessages(systemMessages, systemPromptFragments, [
    ...chatMessages,
    {role: 'user', content: userMessageContent},
  ]);

  // Reseed the read_url exfiltration allowlist for this run; the trust policy
  // (which sources count) lives in the talents module.
  seedReadUrlAllowlist(messages, currentMessages);

  const completionParamsWithAppProps = {
    ...sessionCompletionSettings,
    messages,
    stop: stopWords,
  };

  const cleanCompletionParams = toApiCompletionParams(
    completionParamsWithAppProps as CompletionParams,
  );

  // reasoning_format is always 'auto' for the local (llama.rn) path: a no-op for
  // non-reasoning models and the value that extracts reasoning into
  // reasoning_content instead of leaking raw channel/think markers into content
  // (e.g. gemma-4 emits an empty <|channel>thought block even when thinking is
  // off). On/off is carried solely by enable_thinking. "Off" stays a best-effort
  // hint — it never strips reasoning the model still returns (rendered by
  // ReasoningBlock); separate from include_thinking_in_context, which only
  // governs what prior <think> we SEND.
  const isReasoningCapable =
    resolveReasoningCapability(
      modelStore.activeModel,
      serverStore.remoteReasoning,
    ).isReasoning !== 'no';
  cleanCompletionParams.reasoning_format = 'auto';
  // The enable_thinking:false hint only matters for reasoning-capable models;
  // a non-reasoning model would just ignore it.
  if (isReasoningCapable && !cleanCompletionParams.enable_thinking) {
    cleanCompletionParams.chat_template_kwargs = {
      ...cleanCompletionParams.chat_template_kwargs,
      enable_thinking: false,
    };
  }
  // Graded effort (gpt-oss-style): carried by the resolver-populated intent.
  const reasoningEffort = cleanCompletionParams.reasoning?.effort;
  if (reasoningEffort) {
    cleanCompletionParams.chat_template_kwargs = {
      ...cleanCompletionParams.chat_template_kwargs,
      reasoning_effort: reasoningEffort,
    };
  }

  // Create the empty AssistantTurn row in the store BEFORE the run
  // flips agentUiState.status to `preparing` so the active-vs-persisted
  // predicate (last message AND status in active set) sees a coherent
  // state from the very first frame.
  const createdAt = Date.now();
  const emptyTurn: MessageType.AssistantTurn = {
    author: assistant,
    createdAt,
    id: '', // populated by addMessageToCurrentSession
    type: 'assistant_turn',
    steps: [],
    metadata: {
      contextId,
      conversationId: conversationIdRef,
      // copyable is intentionally absent here: the turn footer's copy
      // button renders iff metadata.copyable is set, and at this point
      // the turn has nothing worth copying yet. It is set later at
      // run_finished (success/maxTurns) or at the abort catch path with
      // partial content.
      multimodal: hasImages,
    },
  };

  await chatSessionStore.addMessageToCurrentSession(emptyTurn);

  const messageInfo = {
    createdAt,
    id: emptyTurn.id, // set by addMessageToCurrentSession
    sessionId: chatSessionStore.activeSessionId!,
  };

  return {cleanCompletionParams, messageInfo};
};

// Per-run TTS streaming state. The runner emits CUMULATIVE content/
// reasoning on each `token` event (mirroring llama.rn's callback
// semantics); the TTS streaming hooks expect per-call deltas, so we
// diff cumulative against `prev*` and forward only the new substring.
// Carried in ctx so a single run keeps a coherent audio stream.
type TtsRunState = {
  // Snapshot of autoSpeakEnabled at run start; gates the per-chunk
  // TTS hook. Per-run so mid-stream toggles don't flicker audio.
  enabled: boolean;
  started: boolean;
  prevContent: string;
  prevReasoning: string;
};

/**
 * 取出 OpenAI 兼容接口返回的正文。
 * 不同厂家 `message.content` 有 string 与 parts 数组两种形态
 * （多模态回包常见数组），统一拼成纯文本，避免「返回了内容但被当成空」。
 */
function extractApiContent(data: any): string {
  const raw = data?.choices?.[0]?.message?.content;
  if (typeof raw === 'string') {
    return raw;
  }
  if (Array.isArray(raw)) {
    return raw
      .map((part: any) => (typeof part === 'string' ? part : part?.text ?? ''))
      .join('');
  }
  return '';
}

// Normalise a finished turn's result into the snapshot the banner reads.// `contextFull` is frozen here as the OR of the native full/truncated flags
// and (remote only) a 'length' finish reason derived from `stopped_limit`.
function deriveSnapshotFromResult(
  result: CompletionResult,
  isRemote: boolean,
): CompletionResultSnapshot {
  // Without a prompt term the total is a predicted-only tally, which is not an
  // occupancy number on either path.
  const used =
    result.tokens_evaluated === undefined
      ? undefined
      : result.tokens_evaluated + (result.tokens_predicted ?? 0);
  // Local turns set context_full/truncated directly; finishReason only bridges
  // the remote engine's signal (stopped_limit) into the OR predicate below, so
  // it is intentionally remote-only.
  const finishReason =
    isRemote && result.stopped_limit === 1 ? 'length' : undefined;
  const contextFull =
    result.context_full === true ||
    result.truncated === true ||
    finishReason === 'length';
  return {
    content: result.content,
    reasoning_content: result.reasoning_content,
    used,
    contextFull,
    tokensPredicted: result.tokens_predicted,
    finishReason,
    isRemote,
  };
}

/**
 * Map a single AgentEvent into the corresponding store mutation(s).
 * Free of business logic — every event maps to a known action surface
 * on `chatSessionStore`. This is the only place inside the run
 * lifecycle that writes to the store. The reducer
 * (`agentStateReducer`) updates `agentUiState` separately.
 */
async function applyEventToStore(
  event: AgentEvent,
  ctx: {
    messageId: string;
    sessionId: string;
    completionStartTime: number;
    timeToFirstTokenMs: {value: number | null};
    hasImages: boolean;
    isMultimodalEnabled: boolean;
    tts: TtsRunState;
    /**
     * 把本次 run 的累积正文/思考实时回传给调用方。
     *
     * 为什么需要它：图像识别页只靠 `chatSessionStore` 反查「本次那一条
     * assistant_turn」来展示答案，一旦 store 侧出现任何偏差（新会话
     * 走 createNewSession 会重新从 DB 水化对象、id 未回填、消息被截断、
     * MobX 代理引用不一致……）页面就永远拿不到文本 → 用户看到「分析完
     * 了但没有回答」。把引擎真正吐出来的文本直接回传，展示层就不再依赖
     * 任何反查逻辑。
     */
    onText?: (content: string, reasoning: string) => void;
    /** 本次 run 的累积正文 / 思考，供 onText 回传 */
    cumulative: {content: string; reasoning: string};
  },
): Promise<void> {
  switch (event.type) {
    case 'run_started':
      // Status flip happens in the reducer; the empty AssistantTurn
      // already exists (created in prepareCompletion). Nothing else to
      // persist here — the message was added before the run started.
      return;
    case 'step_started':
      await chatSessionStore.pushAgentStep(ctx.messageId, ctx.sessionId, {
        partial: true,
      });
      return;
    case 'token': {
      const hasFirstTokenSignal = !!(
        event.delta.content || event.delta.reasoningContent
      );
      if (ctx.timeToFirstTokenMs.value === null && hasFirstTokenSignal) {
        ctx.timeToFirstTokenMs.value = Date.now() - ctx.completionStartTime;
      }
      if (!modelStore.isStreaming) {
        modelStore.setIsStreaming(true);
      }
      // 实时回传累积文本（delta 是累积语义）。放在最前面：即使后面
      // 的 store 写入、TTS、reducer 任何一步抛错，调用方也已经拿到文本。
      if (ctx.onText) {
        if (event.delta.content !== undefined) {
          ctx.cumulative.content = event.delta.content;
        }
        if (event.delta.reasoningContent !== undefined) {
          ctx.cumulative.reasoning = event.delta.reasoningContent;
        }
        try {
          ctx.onText(ctx.cumulative.content, ctx.cumulative.reasoning);
        } catch (cbErr) {
          console.warn('[chat] onText callback failed:', cbErr);
        }
      }
      // Learn-from-stream: the first time a model emits reasoning while the
      // resolver does not already know it reasons, persist the learned flag so
      // the pill becomes reachable on the next render. The store writer is
      // idempotent and never downgrades a user/learned 'yes'.
      if (
        event.delta.reasoningContent &&
        event.delta.reasoningContent.length > 0
      ) {
        const activeModel = modelStore.activeModel;
        if (
          activeModel &&
          resolveReasoningCapability(activeModel, serverStore.remoteReasoning)
            .isReasoning !== 'yes'
        ) {
          modelStore.recordReasoningObserved(activeModel.id);
        }
      }
      // TTS streaming hooks. Open a StreamingHandle on the first token
      // that carries content OR reasoning, then forward each new
      // substring via onAssistantMessageChunk. Wrapped defensively so a
      // UI-path failure cannot kill the completion stream. Skipped
      // when auto-speak is off — ttsStore calls would early-return
      // anyway, but the slice math is the residual per-token cost.
      if (ctx.tts.enabled) {
        try {
          const cumulativeContent = event.delta.content ?? ctx.tts.prevContent;
          const cumulativeReasoning =
            event.delta.reasoningContent ?? ctx.tts.prevReasoning;
          if (
            !ctx.tts.started &&
            (event.delta.content || event.delta.reasoningContent)
          ) {
            ctx.tts.started = true;
            ttsStore.onAssistantMessageStart(ctx.messageId);
          }
          const contentDelta =
            cumulativeContent.length > ctx.tts.prevContent.length
              ? cumulativeContent.slice(ctx.tts.prevContent.length)
              : '';
          const reasoningDelta =
            cumulativeReasoning.length > ctx.tts.prevReasoning.length
              ? cumulativeReasoning.slice(ctx.tts.prevReasoning.length)
              : '';
          if (contentDelta || reasoningDelta) {
            ctx.tts.prevContent = cumulativeContent;
            ctx.tts.prevReasoning = cumulativeReasoning;
            ttsStore.onAssistantMessageChunk(
              ctx.messageId,
              contentDelta,
              reasoningDelta || undefined,
            );
          }
        } catch (ttsErr) {
          console.warn('[useChatSession] TTS stream hook failed:', ttsErr);
        }
      }
      // Per-token writes go through the throttled streaming path so
      // they coalesce. Only forward fields that were actually present in
      // this delta to avoid clobbering existing content with empty.
      // toolCalls are not written here — the reducer still consumes
      // `event.delta.toolCalls` for pendingTalentNames, but the
      // canonical step.toolCalls write happens after step_finished via
      // appendToolCall so ids match outcomes by construction.
      const partial: Partial<MessageType.AssistantTurn['steps'][number]> = {};
      if (event.delta.content) {
        partial.content = event.delta.content.replace(/^\s+/, '');
      }
      if (event.delta.reasoningContent) {
        partial.reasoningContent = event.delta.reasoningContent;
      }
      if (Object.keys(partial).length > 0) {
        chatSessionStore.updateActiveStepStreaming(
          ctx.messageId,
          ctx.sessionId,
          partial,
        );
      }
      return;
    }
    case 'marker_seen':
      // Reducer handles status flip; no per-step persistence needed.
      return;
    case 'tool_call_started':
      // Reducer handles status flip; the call payload is already on
      // the active step from the preceding `token` event with toolCalls.
      return;
    case 'tool_call_finished':
      await chatSessionStore.appendToolOutcome(
        ctx.messageId,
        ctx.sessionId,
        event.outcome,
      );
      return;
    case 'step_finished':
      // Land step.toolCalls AFTER step_finished with the runner's
      // authoritative normalized ids so they match outcomes' callIds by
      // construction. Skipped for text-only and final-of-chain steps
      // (no payload attached).
      if (event.toolCalls && event.toolCalls.length > 0) {
        await chatSessionStore.appendToolCall(
          ctx.messageId,
          ctx.sessionId,
          event.toolCalls,
        );
      }
      await chatSessionStore.finalizeActiveStep(ctx.messageId, ctx.sessionId);
      return;
    case 'run_finished': {
      // Final timings + observability for hit-max-turns. Kept here
      // (not in the runner) because timings are an observability
      // concern of the hook, not the runner.
      const finalResult = event.result.finalResult;
      const snapshot = deriveSnapshotFromResult(
        finalResult,
        modelStore.activeModel?.origin === ModelOrigin.REMOTE,
      );
      const draftTimings =
        finalResult.draft_tokens != null && finalResult.draft_tokens > 0
          ? {
              draft_tokens: finalResult.draft_tokens,
              draft_tokens_accepted: finalResult.draft_tokens_accepted,
            }
          : {};
      const timings: PersistedTurnTimings = {
        ...(finalResult.timings ?? {}),
        time_to_first_token_ms: ctx.timeToFirstTokenMs.value,
        ...draftTimings,
      };
      await chatSessionStore.updateMessage(ctx.messageId, ctx.sessionId, {
        metadata: {
          timings,
          copyable: true,
          multimodal: ctx.hasImages && ctx.isMultimodalEnabled,
          completionResult: snapshot,
          ...(event.result.hitMaxTurns ? {hitMaxTurns: true} : {}),
        },
      });
      chatSessionStore.recordCompletionSnapshot(snapshot);
      if (snapshot.isRemote) {
        modelStore.reprobeRemoteCapsAfterCompletion();
      }
      if (event.result.hitMaxTurns) {
        console.warn(
          '[useChatSession] agent run hit maxTurns; surfacing last available content',
        );
      }
      // Fire TTS auto-speak after the final text is observable. Store
      // enforces auto-speak / voice / idempotency gating internally.
      // Wrapped defensively — UI-path errors must not bubble.
      try {
        ttsStore.onAssistantMessageComplete(
          ctx.messageId,
          finalResult.text ?? '',
          {hadReasoning: !!finalResult.reasoning_content?.trim()},
        );
      } catch (ttsErr) {
        console.warn('[useChatSession] TTS complete hook failed:', ttsErr);
      }
      return;
    }
    case 'run_failed':
      // Failure handled by the surrounding try/catch in the hook.
      return;
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

export const useChatSession = (
  currentMessageInfo: React.MutableRefObject<{
    createdAt: number;
    id: string;
    sessionId: string;
  } | null>,
  user: User,
  assistant: User,
  options?: {
    /**
     * 本次 run 的累积正文/思考回调（流式途中与结束都会触发）。
     * 供「图像识别」这类需要**保证看得见答案**的页面直接消费，
     * 不依赖从 chatSessionStore 反查消息。
     */
    onRunText?: (content: string, reasoning: string) => void;
  },
) => {
  // 用 ref 持有回调：既避免闭包过期，也避免把回调放进依赖里导致
  // 每次渲染都重建 handleSendPress。
  const onRunTextRef = React.useRef(options?.onRunText);
  onRunTextRef.current = options?.onRunText;
  const l10n = React.useContext(L10nContext);
  const conversationIdRef = useRef<string>(randId());
  // Trigger-marker cache lifetime is scoped to the hook (useRef). No
  // module-level mutable state — see triggerMarkers.ts contract.
  // Resolved before each runAgent call; the resulting string[] is
  // passed into AgentRunOptions.triggerMarkers so the runner has no
  // direct dependency on the cache, modelStore, or getFormattedChat.
  const triggerCacheRef = useRef(createTriggerMarkerCache());
  // AbortController for the active run. Replaced per run; signal is
  // forwarded to runAgent for stop-mid-tool semantics.
  const abortRef = useRef<AbortController | null>(null);

  const addMessage = async (message: MessageType.Any) => {
    await chatSessionStore.addMessageToCurrentSession(message);
  };

  const addSystemMessage = async (text: string, metadata = {}) => {
    const textMessage: MessageType.Text = {
      author: assistant,
      createdAt: Date.now(),
      id: randId(),
      text,
      type: 'text',
      metadata: {system: true, ...metadata},
    };
    await addMessage(textMessage);
  };

  // 云端模型服务（API 模式）：非流式调用 OpenAI 兼容 /chat/completions
  const handleApiSendPress = async (message: MessageType.PartialText) => {
    // 先取历史（不含本轮）：本轮要单独按「可能带图」的方式追加，
    // 否则加了消息再取历史会把本轮重复塞进请求。
    const priorMessages = toJS(chatSessionStore.currentSessionMessages);
    const textMessage: MessageType.Text = {
      author: user,
      createdAt: Date.now(),
      id: '',
      text: message.text,
      type: 'text',
      imageUris:
        message.imageUris && message.imageUris.length > 0
          ? message.imageUris
          : undefined,
      metadata: {copyable: true},
    };
    await addMessage(textMessage);
    modelStore.setInferencing(true);
    modelStore.setIsStreaming(true);
    chatSessionStore.setIsGenerating(true);
    abortRef.current = new AbortController();

    try {
      const history = priorMessages
        .filter(
          (m: MessageType.Any) =>
            m.type === 'text' && !!m.text && !m.metadata?.system,
        )
        .slice(0, 24)
        .reverse()
        .map((m: MessageType.Any) => ({
          role: m.author?.id === user.id ? 'user' : 'assistant',
          content: m.type === 'text' ? m.text : '',
        })) as {role: string; content: string}[];

      const activeSession = chatSessionStore.sessions.find(
        s => s.id === chatSessionStore.activeSessionId,
      );
      const pal = activeSession?.activePalId
        ? palStore.pals.find(p => p.id === activeSession.activePalId)
        : null;
      const systemPrompt = pal?.systemPrompt || '你是一个乐于助人的 AI 助手。';

      // ── 云端对话的联网搜索 ──
      // 当此 Pal 启用了 web_search（Pal 设置里勾选）且搜索可用
      // （已同意声明 + 供应商就绪；DuckDuckGo 免密钥即可）时，先跑一次搜索，
      // 把结果注入 system 上下文，让云端模型依据实时结果回答。
      // 未启用搜索 / 未同意 / 没有可用供应商 → 这里什么都不做（不偷偷联网）。
      const queryText = (message.text || '').trim();
      // VisionScreen 留空时会用这句默认提示词，它不是有意义的搜索词，跳过。
      const isDefaultVisionPrompt = queryText === '描述这张图片的内容';
      const wantsSearch =
        (pal?.pact?.talents ?? []).some(t => t.name === 'web_search') ||
        chatSessionStore.chatWebSearchEnabled;
      let systemContent = systemPrompt;
      if (
        wantsSearch &&
        searchProviderStore.canSearch &&
        queryText.length > 0 &&
        !isDefaultVisionPrompt
      ) {
        try {
          const searchEngine = talentRegistry.get('web_search');
          if (searchEngine) {
            const searchResult = await searchEngine.execute({
              query: queryText,
            });
            if (
              searchResult.type === 'search' ||
              searchResult.type === 'text'
            ) {
              systemContent =
                `${systemPrompt}\n\n` +
                '下面是刚刚联网搜索到的结果。请优先依据这些事实回答，' +
                '并在相关句末标注来源 URL；如果结果中没有答案，请如实说明，不要编造。\n\n' +
                searchResult.summary;
            }
          }
        } catch (searchErr) {
          console.warn('[api] 云端联网搜索失败，本次不带搜索结果:', searchErr);
        }
      }

      // 本轮图片 → OpenAI 兼容的 image_url（data URI）。
      // 这样「AI 服务」里配置的云端多模态模型也能识别图片；
      // 没有图片时仍是普通文本请求。读不到图就跳过该图，不阻断文字。
      const imageParts: Array<{
        type: 'image_url';
        image_url: {url: string};
      }> = [];
      for (const uri of message.imageUris ?? []) {
        try {
          const path = uri.replace(/^file:\/\//, '');
          const base64 = await RNFS.readFile(path, 'base64');
          const rawExt = (
            uri.match(/\.(jpg|jpeg|png|webp|gif|bmp)/i)?.[1] || 'jpeg'
          ).toLowerCase();
          const mime = rawExt === 'jpg' ? 'jpeg' : rawExt;
          imageParts.push({
            type: 'image_url',
            image_url: {url: `data:image/${mime};base64,${base64}`},
          });
        } catch (imgErr) {
          console.warn('[api] 读取图片失败，已跳过该图:', uri, imgErr);
        }
      }

      const userContent: any =
        imageParts.length > 0
          ? [
              {type: 'text', text: message.text || '描述这张图片的内容'},
              ...imageParts,
            ]
          : message.text || '';

      const baseUrl = apiStore.baseUrl.replace(/\/+$/, '');
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiStore.apiKey}`,
        },
        body: JSON.stringify({
          model: apiStore.model,
          messages: [
            {role: 'system', content: systemContent},
            ...history,
            {role: 'user', content: userContent},
          ],
          stream: false,
          max_tokens: 2048,
        }),
        signal: abortRef.current.signal,
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`API ${resp.status}: ${errText.slice(0, 200)}`);
      }

      const data = await resp.json();
      const content = extractApiContent(data);
      if (!content) {
        throw new Error('API 返回为空');
      }
      // 直接把返回的正文回传给调用方：图像识别页靠它保证「有答案就一定看得见」
      onRunTextRef.current?.(content, '');

      await addMessage({
        author: assistant,
        createdAt: Date.now(),
        id: '',
        text: content,
        type: 'text',
        metadata: {copyable: true},
      });
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        await addSystemMessage('已停止生成');
      } else {
        const msg = e?.message || '未知错误';
        await addSystemMessage(`云端 AI 请求失败：${msg}`);
      }
    } finally {
      modelStore.setInferencing(false);
      modelStore.setIsStreaming(false);
      chatSessionStore.setIsGenerating(false);
    }
  };

  /**
   * 判断后端报错是否指向「模型不存在 / 模型名不符」。
   *
   * 各厂家 OpenAI 兼容接口的措辞不同，这里用「状态码 + 关键词」双保险覆盖主流情况：
   *   · 404（资源不存在，绝大多数厂家对未知 model 直接 404）；
   *   · 400/422 且同时出现「model / 模型」与「not found / does not exist /
   *     不存在 / invalid / unknown model」字样（OpenAI / 智谱 / Kimi / Groq 等）。
   *
   * 命中即提示用户去「模型扩展坞 → 密钥管理」核对模型 ID（尤其上一轮标出的
   * glm-5.3、qwen/qwen3-32b 这类需按控制台实际字符串填写的模型），
   * 避免把「模型名拼错」误当成网络或别的问题。
   */
  const isModelNotFound = (errorText: string): boolean => {
    const t = errorText.toLowerCase();
    if (/api 404/.test(t)) {
      return true;
    }
    const hasModelKeyword = /model|模型/.test(t);
    const hasNotFoundKeyword =
      /not (found|exist)|does not exist|no such|unknown model|找不到|不存在|invalid/i.test(
        t,
      );
    return hasModelKeyword && hasNotFoundKeyword;
  };

  // 模型扩展坞（Model Dock）路由：按 currentModel 发往对应厂家，
  // BYOK 密钥从本地 mmkv 读取（无 key 抛 MODEL_DOCK_KEY_MISSING_ERROR），
  // 并把**完整历史**一起发过去 —— 切换模型后新模型接着上文继续对话。
  const handleModelDockSend = async (message: MessageType.PartialText) => {
    // 先取历史（不含本轮）：本轮单独追加，避免重复塞进请求。
    const priorMessages = toJS(chatSessionStore.currentSessionMessages);
    const textMessage: MessageType.Text = {
      author: user,
      createdAt: Date.now(),
      id: '',
      text: message.text,
      type: 'text',
      imageUris:
        message.imageUris && message.imageUris.length > 0
          ? message.imageUris
          : undefined,
      metadata: {copyable: true},
    };
    await addMessage(textMessage);
    modelStore.setInferencing(true);
    modelStore.setIsStreaming(true);
    chatSessionStore.setIsGenerating(true);
    abortRef.current = new AbortController();
    // 超时标记：与「用户手动停止」区分开，两者的报错文案不同
    let dockTimedOut = false;
    // 扩展坞 KPI 计时（声明在 try 外，catch 里也要读）
    const kpiStartedAt = Date.now();

    try {
      // BYOK + 多引擎路由：读当前厂家下选中模型的接入点；无 key 会抛拦截错误。
      const {
        baseUrl,
        modelName,
        modelLabel,
        apiKey,
        historyBudgetChars,
        thinkingBudget,
        reasoningEffort,
      } = modelDockStore.resolveActiveRequest();
      const currentEngine = modelDockStore.currentModel;
      const sentKey = `${currentEngine?.id ?? ''}:${modelName}`;

      // 上下文记忆（ChatGPT 式接续）：
      //   1) 过滤内部系统消息（「已停止生成」「请求失败」这类提示不该发给厂家）；
      //   2) 按当前模型的上下文预算压缩历史——从最新往回保留，
      //      防止长会话把 Kimi 8K 这类小上下文模型撑爆（默认行为，
      //      代码不清理历史记录，换了模型依然接着聊）。
      const rawHistory = priorMessages
        .map((m: MessageType.Any) =>
          m.type === 'text' && !!m.text && !m.metadata?.system
            ? {
                role: m.author?.id === user.id ? 'user' : 'assistant',
                content: m.text,
              }
            : null,
        )
        .filter(Boolean) as {role: string; content: string}[];

      const budget = historyBudgetChars;
      const kept: {role: string; content: string}[] = [];
      let used = 0;
      for (let i = 0; i < rawHistory.length; i++) {
        const len = rawHistory[i].content.length;
        if (kept.length > 0 && used + len > budget) {
          break;
        }
        kept.push(rawHistory[i]);
        used += len;
      }
      const droppedCount = rawHistory.length - kept.length;
      const history = kept.reverse();

      // 切换模型提示：同一条聊天里换了模型就明确告诉用户「上下文接续」——
      // 代码不清理历史，换了模型自然接着聊（需求的核心体验）。
      if (
        modelDockStore.lastSentModelId &&
        modelDockStore.lastSentModelId !== sentKey &&
        rawHistory.length > 0
      ) {
        await addSystemMessage(
          `已切换到 ${modelLabel}，上下文接续` +
            (droppedCount > 0
              ? `（历史已按其上下文压缩，省略较早 ${droppedCount} 条）`
              : ''),
        );
      }
      runInAction(() => {
        modelDockStore.lastSentModelId = sentKey;
      });

      const activeSession = chatSessionStore.sessions.find(
        s => s.id === chatSessionStore.activeSessionId,
      );
      const pal = activeSession?.activePalId
        ? palStore.pals.find(p => p.id === activeSession.activePalId)
        : null;
      const systemPrompt = pal?.systemPrompt || '你是一个乐于助人的 AI 助手。';

      // 本轮图片 → OpenAI 兼容 image_url（data URI），复用云端多模态通路。
      const imageParts: Array<{
        type: 'image_url';
        image_url: {url: string};
      }> = [];
      for (const uri of message.imageUris ?? []) {
        try {
          const path = uri.replace(/^file:\/\//, '');
          const base64 = await RNFS.readFile(path, 'base64');
          const rawExt = (
            uri.match(/\.(jpg|jpeg|png|webp|gif|bmp)/i)?.[1] || 'jpeg'
          ).toLowerCase();
          const mime = rawExt === 'jpg' ? 'jpeg' : rawExt;
          imageParts.push({
            type: 'image_url',
            image_url: {url: `data:image/${mime};base64,${base64}`},
          });
        } catch (imgErr) {
          console.warn('[modelDock] 读取图片失败，已跳过该图:', uri, imgErr);
        }
      }
      const userContent: any =
        imageParts.length > 0
          ? [
              {type: 'text', text: message.text || '描述这张图片的内容'},
              ...imageParts,
            ]
          : message.text || '';

      // 超时 + 用户停止 双通道 abort：厂家挂起时 90s 自动断开，不无限转圈
      const controller = new AbortController();
      const onDockUserAbort = () => controller.abort();
      abortRef.current.signal.addEventListener('abort', onDockUserAbort);
      const dockTimeoutId = setTimeout(() => {
        dockTimedOut = true;
        controller.abort();
      }, 90000);
      let resp: Response;
      try {
        resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: modelName,
            // 仅在当前模型支持可调思考深度时注入（阿里云 QwQ 经 DashScope
            // OpenAI 兼容接口接受 enable_thinking + thinking_budget）；
            // 其它厂家/thinking 模型不传，避免发送不被识别的参数。
            ...(thinkingBudget !== undefined
              ? {enable_thinking: true, thinking_budget: thinkingBudget}
              : {}),
            // 仅在当前模型支持「思考强度」档位时注入（Groq 等经 OpenAI 兼容接口
            // 接受 reasoning_effort 字符串档位 low / medium / high）；
            // 与上面 QwQ 的 token 预算互斥，不会同时出现。
            ...(reasoningEffort !== undefined
              ? {reasoning_effort: reasoningEffort}
              : {}),
            messages: [
              {role: 'system', content: systemPrompt},
              ...(droppedCount > 0
                ? [
                    {
                      role: 'system',
                      content: '（更早的对话已按当前模型上下文压缩省略。）',
                    },
                  ]
                : []),
              ...history,
              {role: 'user', content: userContent},
            ],
            stream: false,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(dockTimeoutId);
        abortRef.current.signal.removeEventListener('abort', onDockUserAbort);
      }

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`API ${resp.status}: ${errText.slice(0, 200)}`);
      }

      const data = await resp.json();
      const content = extractApiContent(data);
      if (!content) {
        throw new Error('API 返回为空');
      }
      // 扩展坞 KPI：成功一条（响应带 usage 就把 token 也记上）
      recordDockKpi({
        engineId: currentEngine?.id ?? '',
        modelName,
        source: 'chat',
        ok: true,
        elapsedMs: Date.now() - kpiStartedAt,
        tokens:
          typeof data?.usage?.total_tokens === 'number'
            ? data.usage.total_tokens
            : undefined,
      });
      // 直接把返回的正文回传给调用方：图像识别页靠它保证「有答案就一定看得见」
      onRunTextRef.current?.(content, '');

      await addMessage({
        author: assistant,
        createdAt: Date.now(),
        id: '',
        text: content,
        type: 'text',
        metadata: {copyable: true},
      });
    } catch (e: any) {
      // 扩展坞 KPI：失败一条（用户主动停止不算失败不记；90 秒超时算失败）
      if (e?.name !== 'AbortError' || dockTimedOut) {
        recordDockKpi({
          engineId: modelDockStore.currentModel?.id ?? '',
          modelName:
            modelDockStore.lastSentModelId?.split(':').slice(1).join(':') ??
            '',
          source: 'chat',
          ok: false,
          elapsedMs: Date.now() - kpiStartedAt,
        });
      }
      if (e?.name === 'AbortError') {
        await addSystemMessage(
          dockTimedOut
            ? '请求超时（90 秒无响应），可稍后再试或换个模型'
            : '已停止生成',
        );
      } else if (e?.message === MODEL_DOCK_KEY_MISSING_ERROR) {
        // BYOK 拦截：无密钥，直接把提示原样弹出（需求指定的文案）。
        await addSystemMessage(MODEL_DOCK_KEY_MISSING_ERROR);
      } else {
        const msg = e?.message || '未知错误';
        if (isModelNotFound(msg)) {
          await addSystemMessage(
            `模型扩展坞请求失败：${msg}\n\n该模型名可能与你的账号 / 控制台不符，请到「模型扩展坞 → 密钥管理」核对模型 ID，或换一个模型试试。`,
          );
        } else {
          await addSystemMessage(`模型扩展坞请求失败：${msg}`);
        }
      }
    } finally {
      modelStore.setInferencing(false);
      modelStore.setIsStreaming(false);
      chatSessionStore.setIsGenerating(false);
    }
  };

  const handleSendPress = async (message: MessageType.PartialText) => {
    // 模型扩展坞路由：启用时按 currentModel 发往对应厂家（BYOK + 上下文记忆）
    if (modelDockStore.active) {
      await handleModelDockSend(message);
      return;
    }
    // 云端模型服务（API 模式）：启用且已配置 API Key 时走云端对话
    if (apiStore.ready) {
      await handleApiSendPress(message);
      return;
    }

    const engine = modelStore.engine;
    if (!engine) {
      await addSystemMessage(l10n.chat.modelNotLoaded);
      return;
    }

    const contextId = modelStore.contextId;
    if (!contextId) {
      await addSystemMessage(l10n.chat.modelNotLoaded);
      return;
    }

    // ⚠️ 并发守卫（只作用于本地推理路径）：正在推理/流式输出时忽略新请求。
    //
    // 2026-10-18 实测：识别图像页连点两下发送，第二个请求打到同一个
    // LlamaContext，llama.rn 抛 "Context is busy" —— 用户看到的就是
    // 「弹个报错，而且不知道为什么」。
    //
    // 放在这里而不是函数最前面，有两个原因：
    //   1) 云端 API 模式本来就能并发，不该被这个守卫挡住；
    //   2) 位置必须在 apiStore/engine 校验之后，否则单测里没 mock 到
    //      apiStore 时会先在这里炸掉。
    //
    // 选择「忽略」而不是「排队」：本地推理动辄几十秒，排队会让用户以为
    // 按钮失灵；忽略至少行为可预期（点了没反应 = 正在忙）。
    if (
      modelStore.inferencing ||
      modelStore.isStreaming ||
      chatSessionStore.isGenerating
    ) {
      return;
    }

    const imageUris = message.imageUris;
    const hasImages = !!(imageUris && imageUris.length > 0);

    const isMultimodalEnabled = modelStore.activeModelCaps.visionActive;

    const currentMessages = toJS(chatSessionStore.currentSessionMessages);

    const textMessage: MessageType.Text = {
      author: user,
      createdAt: Date.now(),
      id: '',
      text: message.text,
      type: 'text',
      imageUris: hasImages ? imageUris : undefined,
      metadata: {
        contextId,
        conversationId: conversationIdRef.current,
        copyable: true,
        multimodal: hasImages,
      },
    };
    await addMessage(textMessage);
    modelStore.setInferencing(true);
    modelStore.setIsStreaming(false);
    chatSessionStore.setIsGenerating(true);

    try {
      activateKeepAwake();
    } catch (error) {
      console.error('Failed to activate keep awake during chat:', error);
    }

    const activeSession = chatSessionStore.sessions.find(
      s => s.id === chatSessionStore.activeSessionId,
    );
    const pal = activeSession?.activePalId
      ? palStore.pals.find(p => p.id === activeSession.activePalId)
      : null;

    const systemMessages = resolveSystemMessages({
      pal,
      model: modelStore.activeModel,
    });

    // ⚠️ prepareCompletion 抛异常必须清理 inferencing / isGenerating。
    //
    // 上面已经 setInferencing(true)、setIsGenerating(true)，真正的
    // try/finally 却在这段之后才开始。如果 prepareCompletion（读设置、
    // 拼消息、写 session）失败，两个 flag 就永远停在 true ——
    // 而 handleSendPress 开头的并发守卫会据此**静默 return**，
    // 用户看到的就是「点开始识别完全没反应」，而且没有任何报错。
    // 2026-10-18 实测踩到这个坑。
    let prepared: Awaited<ReturnType<typeof prepareCompletion>>;
    try {
      prepared = await prepareCompletion({
        imageUris: imageUris || [],
        message,
        systemMessages,
        contextId,
        assistant,
        conversationIdRef: conversationIdRef.current,
        isMultimodalEnabled,
        l10n,
        currentMessages,
      });
    } catch (e) {
      modelStore.setInferencing(false);
      modelStore.setIsStreaming(false);
      chatSessionStore.setIsGenerating(false);
      await addSystemMessage(`准备发送失败：${(e as Error)?.message ?? e}`);
      return;
    }
    const {cleanCompletionParams, messageInfo} = prepared;

    // 对话页「联网搜索」胶囊开启时：为本次请求补齐 web_search / read_url
    // 工具 schema（Pal pact 已声明的工具不重复）。必须在 trigger marker
    // 计算之前合并——markers 由 tools 推导，晚了就不认新工具。
    if (chatSessionStore.chatWebSearchEnabled) {
      const existingTools = (cleanCompletionParams.tools ??
        []) as ToolDefinition[];
      const have = new Set(existingTools.map(t => t.function?.name));
      const extra = deriveToolSchemas(['web_search', 'read_url']).filter(
        t => !have.has(t.function.name),
      );
      if (extra.length > 0) {
        cleanCompletionParams.tools = [
          ...existingTools,
          ...extra,
        ] as typeof cleanCompletionParams.tools;
      }
    }

    currentMessageInfo.current = messageInfo;

    // Allowed talent names for this Pal. The runner rejects any
    // tool call whose function.name isn't in this list.
    // 对话页「联网搜索」胶囊开启时，追加 web_search / read_url（去重）。
    const palTalents = (pal?.pact?.talents ?? []).map(t => t.name);
    const allowedTalentNames = chatSessionStore.chatWebSearchEnabled
      ? Array.from(new Set([...palTalents, 'web_search', 'read_url']))
      : palTalents;

    abortRef.current = new AbortController();
    const completionStartTime = Date.now();
    const timeToFirstTokenMs: {value: number | null} = {value: null};
    // 本次 run 的累积文本（onText 回传用）
    const cumulative = {content: '', reasoning: ''};
    const tts: TtsRunState = {
      enabled: ttsStore.autoSpeakEnabled,
      started: false,
      prevContent: '',
      prevReasoning: '',
    };
    let uiState: AgentUiState = initialAgentUiState;

    // Precompute trigger markers via the per-hook cache. We use the
    // CLOSURE form of `getFormattedChat` (NOT `.bind(...)`) because the
    // method is multi-arg and requires `params: {tools, jinja: true}`
    // to populate `grammar_triggers`. A bare bind would call the
    // method with no arguments and silently return empty markers,
    // defeating marker detection. Failure is non-fatal: we fall back
    // to `[]` and let `tool_call_started` drive the UX flip (one beat
    // later) instead of `marker_seen`.
    const tools =
      (cleanCompletionParams.tools as ToolDefinition[] | undefined) ?? [];
    let triggerMarkers: string[] = [];
    // Marker detection reads `grammar_triggers` from a local Jinja
    // `getFormattedChat` call — only meaningful when a local llama.rn
    // context exists. In server mode (`modelStore.context` undefined)
    // the remote llama.cpp parser handles tool-call detection on its
    // own, so this whole step is skipped. Without the guard the
    // non-null assertion below throws TypeError on every server-mode
    // turn (caught + warned, but noisy).
    const localContext = modelStore.context;
    if (localContext) {
      try {
        triggerMarkers = await triggerCacheRef.current.getMarkers(
          String(localContext.id),
          tools,
          () =>
            localContext.getFormattedChat(
              cleanCompletionParams.messages ?? [],
              undefined,
              {tools: cleanCompletionParams.tools, jinja: true},
            ) as Promise<JinjaFormattedChatResult>,
        );
      } catch (e) {
        console.warn('[chat] trigger marker compute failed; falling back', e);
      }
    }

    try {
      const events = runAgent({
        engine,
        initialParams: cleanCompletionParams as ApiCompletionParams,
        allowedTalentNames: allowedTalentNames,
        talentLookup: name => talentRegistry.get(name),
        triggerMarkers,
        messageId: messageInfo.id,
        signal: abortRef.current.signal,
      });

      // The chunk-cycle would otherwise run entirely via microtask
      // resumption from queue.next(), starving the macrotask queue
      // where touch events ride — Stop taps could sit for tens of
      // seconds during long streams. A setTimeout(_, 0) yield every
      // YIELD_INTERVAL_MS lets touches dispatch. The yield also
      // decouples native production from consumption, so a backlog
      // can grow on fast models; the abort guard below drops queued
      // token events on stop while lifecycle events still run.
      let lastYieldTs = performance.now();
      const YIELD_INTERVAL_MS = 100;

      // Bucket the tool-token counter: PendingIndicator hides counts
      // below 10, so publish every increment up to 10, then only on
      // bucket boundaries. Drops the indicator's re-render rate by
      // ~10× without visible loss.
      let toolCallTokensRaw = 0;
      const TOOL_TOKEN_BUCKET = 10;

      for await (const event of events) {
        if (abortRef.current?.signal.aborted && event.type === 'token') {
          continue;
        }

        // Reference guard before MobX write: deep observables wrap
        // values in a proxy, so equality inside the setter can't see
        // "same object". The reducer returns the input ref when nothing
        // changed; without this guard every event still publishes.
        const nextUiState = agentStateReducer(uiState, event);
        if (nextUiState !== uiState) {
          uiState = nextUiState;
          chatSessionStore.setAgentUiState(nextUiState);
        }

        switch (event.type) {
          case 'run_started':
          case 'step_started':
          case 'tool_call_started':
          case 'run_finished':
          case 'run_failed':
            toolCallTokensRaw = 0;
            chatSessionStore.setToolCallTokenCount(0);
            break;
          case 'token':
            if (event.delta.toolCalls && event.delta.toolCalls.length > 0) {
              toolCallTokensRaw += 1;
              if (
                toolCallTokensRaw < TOOL_TOKEN_BUCKET ||
                toolCallTokensRaw % TOOL_TOKEN_BUCKET === 0
              ) {
                chatSessionStore.setToolCallTokenCount(toolCallTokensRaw);
              }
            }
            break;
          default:
            break;
        }

        await applyEventToStore(event, {
          messageId: messageInfo.id,
          sessionId: messageInfo.sessionId,
          completionStartTime,
          timeToFirstTokenMs,
          hasImages,
          isMultimodalEnabled,
          tts,
          onText: onRunTextRef.current
            ? (c: string, r: string) => onRunTextRef.current?.(c, r)
            : undefined,
          cumulative,
        });

        if (performance.now() - lastYieldTs >= YIELD_INTERVAL_MS) {
          await new Promise(resolve => setTimeout(resolve, 0));
          lastYieldTs = performance.now();
        }

        if (event.type === 'run_failed') {
          throw event.error;
        }
      }

      modelStore.setInferencing(false);
      modelStore.setIsStreaming(false);
      chatSessionStore.setIsGenerating(false);
      chatSessionStore.setIsStopping(false);
    } catch (error) {
      console.error('Completion error:', error);
      modelStore.setInferencing(false);
      modelStore.setIsStreaming(false);
      chatSessionStore.setIsGenerating(false);
      chatSessionStore.setIsStopping(false);
      // Reset agentUiState back to idle so renderers don't get
      // stuck in a failed state across the next user message.
      chatSessionStore.setAgentUiState(initialAgentUiState);
      chatSessionStore.setToolCallTokenCount(0);

      // Stop any in-flight TTS — the completion errored, so buffered
      // audio should not keep playing.
      ttsStore.stop().catch(ttsErr => {
        console.warn('[useChatSession] TTS stop on error failed:', ttsErr);
      });

      const errorMessage = (error as Error).message;
      // Native tool-call parser throws on truncated JSON when the model
      // ran out of context mid-args (most often `render_html` with a
      // long string). Detect by error shape and route through the
      // turn's metadata so the footer can show a friendlier hint
      // instead of a multi-KB raw error dump.
      const isToolArgsParseError =
        /Failed to parse tool call arguments as JSON/i.test(errorMessage);
      // Prompt-processing overflow: when the prompt itself exceeds n_ctx
      // (ctx_shift is off — the llama.rn default), the native layer throws
      // "Context is full" before any token is generated, so it never reaches
      // run_finished. Treat it as an n_ctx-exhaustion signal so the banner
      // surfaces instead of a raw error dump.
      // LLAMARN-DEP: string-coupled to the native throw in RNLlamaJSI.cpp.
      // No typed flag exists yet; a llama.rn reword would silently stop the
      // prompt-overflow banner. Re-verify on upgrade; prefer a typed
      // CompletionResult flag upstream when available.
      const isContextFullError = /context is full/i.test(errorMessage);
      const treatAsContextFull = isToolArgsParseError || isContextFullError;
      // Low-RAM devices can fail to allocate the speculative draft context at
      // first completion (the load-time memory check has no term for it).
      // LLAMARN-DEP: string-coupled to the throw in rn-completion.cpp; a
      // reword would silently demote this back to the raw dump.
      const isSpeculativeInitError = /failed to create MTP draft context/i.test(
        errorMessage,
      );

      // Error rollback path. The empty/in-flight AssistantTurn row
      // already exists; preserve any partial steps and tag with
      // {interrupted, copyable} (plus {truncationLikely} on the
      // tool-call parse case). The store widening from step 2 ensures
      // this metadata write does not silently no-op on assistant_turn
      // rows and does not clobber metadata.steps.
      let turnAbsorbedError = false;
      if (currentMessageInfo.current) {
        const session = chatSessionStore.sessions.find(
          s => s.id === currentMessageInfo.current!.sessionId,
        );
        const currentMsg = session?.messages.find(
          msg => msg.id === currentMessageInfo.current!.id,
        );

        const hasAnyStepContent =
          currentMsg?.type === 'assistant_turn' &&
          ((currentMsg as MessageType.AssistantTurn).steps ?? []).some(
            s => (s.content?.length ?? 0) > 0 || (s.toolCalls?.length ?? 0) > 0,
          );
        const hasLegacyText =
          currentMsg?.type === 'text' &&
          !!(currentMsg as MessageType.Text).text;
        const hasPartialContent = hasAnyStepContent || hasLegacyText;

        if (hasPartialContent) {
          // No finalResult on the abort path, so no turn reported a count.
          // truncationLikely is the n_ctx-exhaustion signal: when set, treat
          // the turn as full and pin `used` to the context window so the
          // sticky banner's freshness gate holds. Otherwise the count is
          // unknown, which is not zero.
          const isRemote =
            modelStore.activeModel?.origin === ModelOrigin.REMOTE;
          const effectiveNCtx =
            modelStore.activeModelCaps.effectiveContextLength;
          const abortSnapshot: CompletionResultSnapshot = {
            used: treatAsContextFull ? effectiveNCtx : undefined,
            contextFull: treatAsContextFull,
            isRemote,
          };
          await chatSessionStore.updateMessage(
            currentMessageInfo.current.id,
            currentMessageInfo.current.sessionId,
            {
              metadata: {
                interrupted: true,
                copyable: true,
                completionResult: abortSnapshot,
                ...(isToolArgsParseError ? {truncationLikely: true} : {}),
              },
            },
          );
          chatSessionStore.recordCompletionSnapshot(abortSnapshot);
          // The turn now carries the failure context; suppress the
          // duplicate `Completion failed: …` system message dump.
          turnAbsorbedError = true;
        } else {
          // A prompt that overflows n_ctx throws before any token, so there
          // is no content to keep — but still record the snapshot so the
          // banner surfaces the full state. The empty turn is cleaned up
          // below; the store snapshot drives the banner independently.
          // Per-process for this draft: with no message persisted, the banner
          // does not rehydrate after a session switch / restart (it re-fires
          // on the next overflowing send).
          if (isContextFullError) {
            const isRemote =
              modelStore.activeModel?.origin === ModelOrigin.REMOTE;
            const effectiveNCtx =
              modelStore.activeModelCaps.effectiveContextLength;
            chatSessionStore.recordCompletionSnapshot({
              used: effectiveNCtx,
              contextFull: true,
              isRemote,
            });
            turnAbsorbedError = true;
          }
          try {
            await chatSessionRepository.deleteMessage(
              currentMessageInfo.current.id,
            );
            if (session) {
              runInAction(() => {
                session.messages = session.messages.filter(
                  msg => msg.id !== currentMessageInfo.current!.id,
                );
              });
            }
          } catch (cleanupError) {
            console.error(
              'Failed to clean up empty message after error:',
              cleanupError,
            );
          }
        }
      }

      if (turnAbsorbedError) {
        // Footer already surfaces interrupted / truncationLikely; nothing
        // more to add to chat.
      } else if (errorMessage.includes('network')) {
        await addSystemMessage(l10n.common.networkError);
      } else if (isToolArgsParseError) {
        // No turn content to attach the hint to — fall back to a
        // friendly system message instead of the raw native error dump.
        await addSystemMessage(l10n.chat.toolCallTruncated);
      } else if (isSpeculativeInitError) {
        await addSystemMessage(l10n.chat.speculativeInitFailed);
      } else if (isContextFullError) {
        // No turn to attach to; surface the banner via a store snapshot
        // rather than dumping the raw "Context is full" native error.
        chatSessionStore.recordCompletionSnapshot({
          used: modelStore.activeModelCaps.effectiveContextLength,
          contextFull: true,
          isRemote: modelStore.activeModel?.origin === ModelOrigin.REMOTE,
        });
      } else {
        await addSystemMessage(`${l10n.chat.completionFailed}${errorMessage}`);
      }
    } finally {
      try {
        deactivateKeepAwake();
      } catch (error) {
        console.error('Failed to deactivate keep awake after chat:', error);
      }
    }
  };

  const handleResetConversation = async () => {
    conversationIdRef.current = randId();
    await addSystemMessage(l10n.chat.conversationReset);
  };

  const handleStopPress = async () => {
    // Enter the `stopping` state IMMEDIATELY: the user gets visible
    // feedback ("Stopping…") and the send button is gated off so a
    // new completion can't try to use the still-busy native context.
    // We do NOT touch `inferencing` / `isGenerating` here — those get
    // cleared by the for-await cleanup in handleSendPress once the
    // runner has actually exited (native llama.rn has returned from
    // its current llama_decode chunk; see ChatSessionStore.isStopping
    // for the rationale).
    chatSessionStore.setIsStopping(true);
    // The runner's abort listener owns engine.stopCompletion — this
    // signal is the single source of stop intent.
    abortRef.current?.abort();
    // Stop any in-flight TTS so buffered audio doesn't keep playing
    // after the user tapped Stop. Inferencing/isStreaming/isGenerating
    // flags are NOT cleared here — those get cleared by the for-await
    // cleanup in handleSendPress once the runner has actually exited.
    ttsStore.stop().catch(err => {
      console.warn('[useChatSession] TTS stop on user-stop failed:', err);
    });

    // Note: deactivateKeepAwake intentionally stays here so the device
    // can sleep as soon as the user signals stop, even if native is
    // still finishing the current chunk.
    try {
      deactivateKeepAwake();
    } catch (error) {
      console.error(
        'Failed to deactivate keep awake after stopping chat:',
        error,
      );
    }
  };

  return {
    handleSendPress,
    handleResetConversation,
    handleStopPress,
  };
};
