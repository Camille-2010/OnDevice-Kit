/**
 * 桥接层关键守卫的端到端测试。
 * 覆盖「测试全绿但 bug 仍在」的四处：
 *  - process 层自消息过滤（不是只测 shouldReply 纯函数）
 *  - 自有 API fetch 超时 → 队列继续（网络黑洞死锁）
 *  - 本机 completion 超时 → 队列继续（引擎挂起死锁）
 *  - 自消息在所有策略下都不调模型、不发送
 */

const mockLocalCompletion = jest.fn(
  async (_params: {messages: {role: string; content: string}[]}) => ({
    content: '回复',
    text: '回复',
  }),
);
const mockResolve = jest.fn(() => ({
  baseUrl: 'https://api.example.com/v1',
  modelName: 'test-model',
  apiKey: 'k',
  modelLabel: 'test',
  vendor: 'test',
  historyBudgetChars: 6000,
  vision: false,
  thinking: false,
  thinkingBudget: undefined,
  reasoningEffort: undefined,
}));

jest.mock('../../../store', () => ({
  modelStore: {
    get engine() {
      return {completion: mockLocalCompletion};
    },
  },
  modelDockStore: {
    resolveActiveRequest: () => mockResolve(),
  },
}));

import {parseMessageEvent} from '../onebot';
import {QqBridge, type BridgeLog} from '../bridge';

const selfGroupEvent = {
  time: 1700000000,
  self_id: 999,
  post_type: 'message',
  message_type: 'group',
  sub_type: 'sent',
  user_id: 999,
  group_id: 67890,
  message_id: 1,
  message: [{type: 'text', data: {text: '我自己发的'}}],
  raw_message: '我自己发的',
};

const otherGroupEvent = {
  ...selfGroupEvent,
  sub_type: 'normal',
  user_id: 12345,
  message: [{type: 'text', data: {text: '在吗'}}],
  raw_message: '在吗',
};

function makeBridge(brain: 'local' | 'api', policy: 'at-only' | 'all', send: () => string | null) {
  const logs: BridgeLog[] = [];
  const bridge = new QqBridge(send, log => logs.push(log));
  bridge.setConfig({
    brain,
    groupPolicy: policy,
    systemPrompt: '你是助手',
    historyLimit: 6,
    replyDelayMin: 0,
    replyDelayMax: 0,
    minIntervalMs: 0,
  });
  return {bridge, logs};
}

/** 只冲 microtask，不依赖 setImmediate（fake timers 下会被冻结）。 */
const flush = async () => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

const okFetch = (content: string) =>
  jest.fn(async () => ({
    ok: true,
    json: async () => ({choices: [{message: {content}}]}),
  })) as unknown as typeof fetch;

describe('process 层自消息过滤（真实 handle 入口）', () => {
  beforeEach(() => {
    mockLocalCompletion.mockClear();
    global.fetch = okFetch('回复');
  });

  it.each(['local', 'api'] as const)(
    '%s 大脑：自己发的群消息不调模型、不发送',
    async brain => {
      const send = jest.fn(() => 'echo');
      const {bridge} = makeBridge(brain, 'all', send);
      bridge.handle(parseMessageEvent(JSON.stringify(selfGroupEvent))!);
      await flush();
      expect(mockLocalCompletion).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('别人的消息正常处理（确保过滤没扩大化）', async () => {
    const send = jest.fn(() => 'echo');
    const {bridge} = makeBridge('local', 'all', send);
    bridge.handle(parseMessageEvent(JSON.stringify(otherGroupEvent))!);
    await flush();
    expect(mockLocalCompletion).toHaveBeenCalled();
    expect(send).toHaveBeenCalled();
  });
});

describe('超时保住串行队列', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('本机 completion 挂起时超时跳过，队列继续', async () => {
    jest.useFakeTimers();
    mockLocalCompletion.mockReset();
    mockLocalCompletion.mockImplementationOnce(() => new Promise(() => {}));
    const send = jest.fn(() => 'echo');
    const {bridge, logs} = makeBridge('local', 'all', send);
    bridge.handle(parseMessageEvent(JSON.stringify(otherGroupEvent))!);
    await flush();

    jest.advanceTimersByTime(180000);
    await flush();
    expect(logs.some(l => l.text.includes('超时'))).toBe(true);

    mockLocalCompletion.mockImplementationOnce(async () => ({content: '恢复', text: '恢复'}));
    bridge.handle(parseMessageEvent(JSON.stringify({...otherGroupEvent, message_id: 3}))!);
    await flush();
    expect(send).toHaveBeenCalledWith(expect.anything(), '恢复');
  });

  it('API fetch 挂起 abort 后，队列能处理下一条', async () => {
    jest.useFakeTimers();
    let capturedSignal: AbortSignal | undefined;
    let callNo = 0;
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      callNo += 1;
      capturedSignal = init?.signal ?? undefined;
      if (callNo === 1) {
        return new Promise((_resolve, reject) => {
          capturedSignal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({choices: [{message: {content: '第二条'}}]}),
      });
    }) as unknown as typeof fetch;

    const send = jest.fn(() => 'echo');
    const {bridge, logs} = makeBridge('api', 'all', send);
    bridge.handle(parseMessageEvent(JSON.stringify(otherGroupEvent))!);
    await flush();
    expect(global.fetch).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(30000);
    await flush();
    expect(logs.some(l => l.text.includes('超时'))).toBe(true);

    bridge.handle(parseMessageEvent(JSON.stringify({...otherGroupEvent, message_id: 2}))!);
    await flush();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(expect.anything(), '第二条');
  });
});
