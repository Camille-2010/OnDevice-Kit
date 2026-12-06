/**
 * OneBot v11 协议层 —— QQ 机器人「一体机」的连接底座。
 *
 * 设计原则：解析/构造都是**纯函数**，可脱离 WebSocket 单测；
 * 真正的 WS 客户端只负责收发字符串，把字节变成事件后交给上层。
 *
 * 为什么不做成 NapCat 内置：App 只是 OneBot 的**客户端**，
 * NapCat（协议端 + Linux QQ）跑在哪（手机容器 / 电脑 / 局域网）与本层无关，
 * 默认连 ws://127.0.0.1:3001，地址可由用户在页面上改。
 */

/** OneBot v11 消息段（array 格式）。 */
export interface OneBotSegment {
  type: string;
  data?: Record<string, unknown>;
}

/** 一条已解析的、我们需要关心的消息事件。 */
export interface OneBotMessageEvent {
  postType: 'message';
  messageType: 'group' | 'private';
  subType: string;
  selfId: number;
  userId: number;
  groupId?: number;
  messageId: number;
  /** array 格式的段（NapCat 正向 WS 默认发这个）。 */
  segments: OneBotSegment[];
  /** raw_message（CQ 码字符串），segments 为空时用它兜底。 */
  rawMessage: string;
  timestamp: number;
}

/**
 * 给 WS 地址带上 access_token（OneBot v11 约定的查询参数）。
 * 地址里已经有 access_token 时原样返回，尊重用户自填的配置。
 */
export function withOneBotToken(url: string, token: string): string {
  if (!token || /[?&]access_token=/.test(url)) {
    return url;
  }
  return `${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`;
}

/** 脱敏：去掉地址里的 access_token，用于日志。 */
export function redactOneBotToken(url: string): string {
  return url.replace(/([?&])access_token=[^&#]*&/g, '$1').replace(/[?&]access_token=[^&#]*/, '');
}

/** 回复目标。 */
export interface ReplyTarget {
  messageType: 'group' | 'private';
  groupId?: number;
  userId: number;
}

/** 群聊回复策略：只在被 @ 时回，还是每条都回。 */
export type GroupReplyPolicy = 'at-only' | 'all';

/** 可被注入的 WebSocket 句柄（RN 内置 WebSocket 与测试 mock 都满足）。 */
export interface SocketLike {
  onopen: ((ev?: unknown) => void) | null;
  onmessage: ((ev: {data?: unknown}) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  send(data: string): void;
  close(): void;
  readyState: number;
}

type SocketFactory = (url: string) => SocketLike;

/** RN 自带 WebSocket，作为默认工厂；测试时替换成 fake。 */
const defaultSocketFactory: SocketFactory = (url: string) =>
  new WebSocket(url) as unknown as SocketLike;

/** 把任意 JSON 值安全转成对象；不是对象返回 null。 */
function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 数字字段容错：OneBot 的 QQ 号/uin 有时是字符串。 */
function toNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/**
 * 解析一条 WS 推送。只认 message 事件，其余（meta_event / notice / request）
 * 一律返回 null —— 那些是心跳和状态变化，不该触发模型。
 */
export function parseMessageEvent(raw: string): OneBotMessageEvent | null {
  const parsed = asObject(JSON.parse(raw));
  if (!parsed || parsed.post_type !== 'message') {
    return null;
  }
  const messageType = parsed.message_type;
  if (messageType !== 'group' && messageType !== 'private') {
    return null;
  }
  const segments = Array.isArray(parsed.message)
    ? (parsed.message as unknown[])
        .map(asObject)
        .filter((s): s is Record<string, unknown> => s !== null)
        .map(s => ({
          type: typeof s.type === 'string' ? s.type : '',
          data: asObject(s.data) ?? undefined,
        }))
    : [];
  return {
    postType: 'message',
    messageType,
    subType: typeof parsed.sub_type === 'string' ? parsed.sub_type : '',
    selfId: toNumber(parsed.self_id),
    userId: toNumber(parsed.user_id),
    groupId: messageType === 'group' ? toNumber(parsed.group_id) : undefined,
    messageId: toNumber(parsed.message_id),
    segments,
    rawMessage:
      typeof parsed.raw_message === 'string' ? parsed.raw_message : '',
    timestamp: toNumber(parsed.time),
  };
}

/**
 * 从事件里取出纯文本。只拼 text 段，忽略 image/face/record/@ 等，
 * 避免把 [图片] 之类的占位或 CQ 码发给模型。
 */
export function extractPlainText(event: OneBotMessageEvent): string {
  const text = event.segments
    .filter(s => s.type === 'text')
    .map(s => (s.data?.text as string) ?? '')
    .join('')
    .trim();
  if (text) {
    return text;
  }
  // segments 为空的极端情况：从 raw_message 里剥掉 CQ 码。
  return event.rawMessage.replace(/\[CQ:[^\]]*\]/g, '').trim();
}

/** 这条消息是否在 @ 我（array 段的 at 或 raw_message 里的 CQ at）。 */
export function isMentioned(event: OneBotMessageEvent): boolean {
  if (event.messageType === 'private') {
    return true;
  }
  const bySegment = event.segments.some(s => {
    if (s.type !== 'at') {
      return false;
    }
    const qq = toNumber(s.data?.qq);
    return qq === event.selfId || s.data?.qq === 'all';
  });
  if (bySegment) {
    return true;
  }
  return (
    event.rawMessage.includes(`[CQ:at,qq=${event.selfId}]`) ||
    event.rawMessage.includes('[CQ:at,qq=all]')
  );
}

/**
 * 是不是机器人自己发的消息（或协议端的「消息同步」回环）。
 *
 * 致命性：NapCat/OneBot 会把机器人自己 send_msg 的消息再次以 message 事件
 * 推给客户端（群 sub_type=sent 或 user_id===self_id）。如果不过滤，
 * all 策略群聊会「自己问自己答」无限刷屏，私聊甚至 at-only 也会循环，
 * 直到被 QQ 风控。这是任何回复策略之前的第一道闸。
 */
export function isSelfMessage(event: OneBotMessageEvent): boolean {
  if (event.subType === 'sent' || event.subType === 'self_message') {
    return true;
  }
  return event.selfId > 0 && event.userId === event.selfId;
}

/** 是否应该回复这条消息。 */
export function shouldReply(
  event: OneBotMessageEvent,
  policy: GroupReplyPolicy,
): boolean {
  // 自己发的消息一律不回，必须先于所有策略，杜绝循环。
  if (isSelfMessage(event)) {
    return false;
  }
  if (event.messageType === 'private') {
    return true;
  }
  return policy === 'all' || isMentioned(event);
}

/** 回复该发往哪里。 */
export function replyTarget(event: OneBotMessageEvent): ReplyTarget {
  return {
    messageType: event.messageType,
    groupId: event.groupId,
    userId: event.userId,
  };
}

/**
 * 构造 send_msg 的 action 包。echo 用于把 API 回应和请求对上。
 * 群消息必须带 group_id，私聊必须带 user_id —— 写错 OneBot 会直接报错。
 */
export function buildSendMsg(
  target: ReplyTarget,
  text: string,
  echo: string,
): string {
  const params: Record<string, unknown> = {
    message_type: target.messageType,
    // 用 array 段而不是裸字符串：模型回复里若含 [1,2] 或 [CQ:at,...]，
    // 裸字符串会被 NapCat 当 CQ 码解析，导致乱 @ / 丢消息 / 格式错乱。
    message: [{type: 'text', data: {text}}],
  };
  if (target.messageType === 'group') {
    params.group_id = target.groupId;
  } else {
    params.user_id = target.userId;
  }
  return JSON.stringify({action: 'send_msg', params, echo});
}

/** 心跳间隔：30 秒一次。 */
const HEARTBEAT_INTERVAL_MS = 30_000;
/** 连续几次心跳无回应判定假死。第 1 拍发出、第 2~4 拍无 ack 才触发，即 4 × 30s = 120 秒。 */
const MAX_MISSED_HEARTBEATS = 3;

/** 构造心跳包（OneBot 正向 WS 客户端也要回 ping，防被踢）。 */
export function buildHeartbeat(echo: string): string {
  return JSON.stringify({action: 'get_status', echo});
}

export interface ClientCallbacks {
  onMessage: (event: OneBotMessageEvent) => void;
  onStatus: (status: 'connecting' | 'open' | 'closed' | 'error') => void;
  onLog: (line: string) => void;
}

/**
 * OneBot 正向 WebSocket 客户端。
 * 只做三件事：连接、把推送解析成事件、发 action 包。
 * 重连用指数退避（1s→2s→4s…上限 30s），断线不清空上层状态。
 */
export class OneBotClient {
  private socket: SocketLike | null = null;
  private closedByUser = false;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  /** 发出心跳的 echo；收到同 echo 的 API 回应才证明链路是活的。 */
  private pendingHeartbeatEcho: string | null = null;
  /** 连续没有收到心跳回应的次数。 */
  private missedHeartbeats = 0;
  private echoSeq = 0;

  constructor(
    private url: string,
    private callbacks: ClientCallbacks,
    private socketFactory: SocketFactory = defaultSocketFactory,
    /**
     * access_token（2026-12-05 安全加固）：连接时以 `?access_token=` 带上，
     * 防止本机其他应用连上 NapCat 的回环 WS。默认空串 = 行为与旧版一致。
     */
    private token: string = '',
  ) {}

  /** 改地址；若已连接则先断开再重连。 */
  setUrl(url: string): void {
    this.url = url;
    if (this.socket) {
      this.closedByUser = false;
      this.teardownSocket();
      this.connect();
    }
  }

  /** 实际建连用的地址（带 access_token）；日志里请用 this.url，别把 token 打出去。 */
  private socketUrl(): string {
    return withOneBotToken(this.url, this.token);
  }

  connect(): void {
    this.closedByUser = false;
    // 关键：清掉上一次排队的重连定时器。否则「重连等待期用户点连接」
    // 或 setUrl 后，旧 timer 仍会触发一次多余的 connect，出现两个客户端
    // 同时消费 WS:3001。retryTimer 去重是这里的第二道闸。
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.stopHeartbeat();
    this.pendingHeartbeatEcho = null;
    this.missedHeartbeats = 0;
    this.callbacks.onStatus('connecting');
    this.teardownSocket();
    try {
      const socket = this.socketFactory(this.socketUrl());
      this.socket = socket;
      socket.onopen = () => {
        this.retry = 0;
        this.callbacks.onStatus('open');
        this.callbacks.onLog(`已连接 ${this.url}`);
        this.startHeartbeat();
      };
      socket.onmessage = ev => {
        const data = ev?.data;
        if (typeof data !== 'string') {
          return;
        }
        try {
          const obj = JSON.parse(data) as {
            echo?: unknown;
            retcode?: unknown;
            message?: unknown;
          };
          // 先认心跳 ack：证明链路活着，重置假死计数。
          // 只判前缀、不要求与「当前在途 echo」完全相等：ack 可能晚到一拍，
          // 严格比对会把晚到的 ack 丢掉，连丢三拍就误判假死、白重连一次。
          if (typeof obj.echo === 'string' && obj.echo.startsWith('hb-')) {
            this.pendingHeartbeatEcho = null;
            this.missedHeartbeats = 0;
            return;
          }
          // send_msg 的 ack：retcode!=0 说明 NapCat 实际拒发（群号错/禁言/
          // 风控）。以前直接丢弃，App 记"成功"但用户从没收到回复且无提示。
          if (
            typeof obj.echo === 'string' &&
            obj.echo.startsWith('qb-') &&
            typeof obj.retcode === 'number' &&
            obj.retcode !== 0
          ) {
            this.callbacks.onLog(
              `发送失败：NapCat 返回 ${obj.retcode} ${String(obj.message ?? '')}（检查群号/是否被禁言）`,
            );
            return;
          }
          const event = parseMessageEvent(data);
          if (event) {
            this.callbacks.onMessage(event);
          }
        } catch {
          // API 回应（get_status / send_msg 的 ack）不是 message 事件，
          // JSON.parse 成功但 parseMessageEvent 返回 null，属正常，忽略。
        }
      };
      socket.onclose = () => {
        this.stopHeartbeat();
        this.callbacks.onStatus('closed');
        if (!this.closedByUser) {
          this.callbacks.onLog(
            'QQ 连接断开，准备自动重连（请确认 NapCat 仍在运行）',
          );
          this.scheduleReconnect();
        } else {
          this.callbacks.onLog('QQ 连接已断开');
        }
      };
      socket.onerror = () => {
        this.callbacks.onStatus('error');
        this.callbacks.onLog(
          `连接 NapCat（${this.url}）失败：请确认底座已启动、WS:3001 正在监听`,
        );
        // 有些 RN/WebSocket 实现 onerror 后不再触发 onclose，只等 onclose
        // 会导致永久停在 error。这里也排一次重连，由 retryTimer 去重。
        // 但如果 readyState 仍是 1（OPEN），说明链路其实好的——此时排重连
        // 会在几秒后把一条正常连接掐掉，所以只在非 OPEN 时排。
        if (!this.closedByUser && this.socket?.readyState !== 1) {
          this.scheduleReconnect();
        }
      };
    } catch (e) {
      this.callbacks.onStatus('error');
      this.callbacks.onLog(`连接失败：${(e as Error).message}`);
      this.scheduleReconnect();
    }
  }

  /** 主动断开：不再重连。 */
  disconnect(): void {
    this.closedByUser = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.stopHeartbeat();
    this.teardownSocket();
    this.callbacks.onStatus('closed');
    this.callbacks.onLog('已断开');
  }

  /** 发一条消息，返回 echo（上层可用它匹配 ack）。未连接时返回 null。 */
  sendMessage(target: ReplyTarget, text: string): string | null {
    if (!this.socket || this.socket.readyState !== 1) {
      return null;
    }
    const echo = `qb-${Date.now()}-${this.echoSeq++}`;
    // readyState 与 send 之间可能刚好断线（半开连接），RN 的 send 会抛
    // "Socket is closed"。不接住就变成未捕获异常（红屏 / 崩 JS 线程）。
    try {
      this.socket.send(buildSendMsg(target, text, echo));
    } catch {
      return null;
    }
    return echo;
  }

  get isConnected(): boolean {
    return this.socket?.readyState === 1;
  }

  private teardownSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (!socket) {
      return;
    }
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    try {
      socket.close();
    } catch {
      /* 已关闭时忽略 */
    }
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.retryTimer) {
      return;
    }
    const delay = Math.min(1000 * Math.pow(2, this.retry), 30000);
    this.retry += 1;
    this.callbacks.onLog(`${Math.round(delay / 1000)} 秒后重连`);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.missedHeartbeats = 0;
    this.pendingHeartbeatEcho = null;
    this.heartbeatTimer = setInterval(() => {
      if (this.socket?.readyState !== 1) {
        return;
      }
      // TCP 半开：对端已死但 readyState 仍是 1，send 不抛错也永不 onclose。
      // 靠心跳 ack 检测——上一拍没回应就计数，连续 3 拍无回应判定假死重连。
      if (this.pendingHeartbeatEcho !== null) {
        this.missedHeartbeats += 1;
        if (this.missedHeartbeats >= MAX_MISSED_HEARTBEATS) {
          this.callbacks.onLog('心跳连续无响应，判定连接假死，正在重连');
          this.stopHeartbeat();
          this.teardownSocket();
          this.callbacks.onStatus('closed');
          if (!this.closedByUser) {
            this.scheduleReconnect();
          }
          return;
        }
      }
      const echo = `hb-${Date.now()}`;
      this.pendingHeartbeatEcho = echo;
      // 同理：setInterval 回调里抛异常在 RN 里是未捕获异常，
      // 一次半开连接就能把整个 JS 线程搞崩，必须吞掉。
      try {
        this.socket.send(buildHeartbeat(echo));
      } catch {
        this.stopHeartbeat();
        this.teardownSocket();
        this.callbacks.onStatus('closed');
        if (!this.closedByUser) {
          this.scheduleReconnect();
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.pendingHeartbeatEcho = null;
    this.missedHeartbeats = 0;
  }
}
