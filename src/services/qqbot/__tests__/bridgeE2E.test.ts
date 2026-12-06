/**
 * 消息回复端到端闭环（不依赖扫码 / 不依赖真机）：
 * 模拟一条 QQ 消息 → 真 QqBridge.handle() → 调大脑 → sendMessage 发回。
 * 覆盖「本机模型」和「自己的 API」两种大脑，证明除扫码外的核心链路可用。
 */
import {parseMessageEvent} from '../onebot';
import {QqBridge, resetBridgeState} from '../bridge';

const mockCompletion = jest.fn();
const mockResolveActiveRequest = jest.fn();
const mockKpi = jest.fn();

jest.mock('../../../store', () => ({
  modelStore: {
    get engine() {
      return {completion: mockCompletion};
    },
  },
  modelDockStore: {
    resolveActiveRequest: () => mockResolveActiveRequest(),
    currentModelId: 'test-engine',
  },
}));

jest.mock('../../modelDock/kpi', () => ({
  recordDockKpi: (...args: any[]) => mockKpi(...args),
}));

const groupEvent = {
  time: 1700000000,
  self_id: 999,
  post_type: 'message',
  message_type: 'group',
  sub_type: 'normal',
  user_id: 12345,
  group_id: 67890,
  message_id: 1,
  message: [
    {type: 'at', data: {qq: '999'}},
    {type: 'text', data: {text: '你好'}},
  ],
  raw_message: '[CQ:at,qq=999] 你好',
};

const flush = () => new Promise<void>(r => setTimeout(r, 20));

beforeEach(() => {
  resetBridgeState();
  mockCompletion.mockReset();
  mockResolveActiveRequest.mockReset();
  mockKpi.mockReset();
});

describe('消息回复闭环（跳过扫码）', () => {
  it('本机模型大脑：收到群消息 → 调引擎 → 回复发回同一群', async () => {
    mockCompletion.mockResolvedValue({content: '你好呀'});
    const sent: Array<{target: any; text: string}> = [];
    const logs: string[] = [];
    const bridge = new QqBridge(
      (target, text) => {
        sent.push({target, text});
        return 'fake-id';
      },
      l => logs.push(l.text),
    );
    bridge.setConfig({
      brain: 'local',
      groupPolicy: 'at-only',
      systemPrompt: '你是个助手',
      historyLimit: 6,
      replyDelayMin: 0,
      replyDelayMax: 0,
      minIntervalMs: 0,
    });

    bridge.handle(parseMessageEvent(JSON.stringify(groupEvent))!);
    await flush();

    expect(mockCompletion).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toBe('你好呀');
    expect(sent[0].target.groupId).toBe(67890);
    expect(logs.some(l => l.includes('你好呀'))).toBe(true);
  });

  it('自己的 API 大脑：收到私聊 → POST 语义正确 → 回复发回', async () => {
    mockResolveActiveRequest.mockReturnValue({
      baseUrl: 'https://api.example.com/v1/',
      modelName: 'test-model',
      apiKey: 'sk-test',
    });
    (global as any).fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({choices: [{message: {content: 'API 回答'}}]}),
    });

    const sent: Array<{target: any; text: string}> = [];
    const bridge = new QqBridge(
      (target, text) => {
        sent.push({target, text});
        return 'fake-id';
      },
      () => {},
    );
    bridge.setConfig({
      brain: 'api',
      groupPolicy: 'at-only',
      systemPrompt: '你是个助手',
      historyLimit: 6,
      replyDelayMin: 0,
      replyDelayMax: 0,
      minIntervalMs: 0,
    });

    const privateEvent = {
      ...groupEvent,
      message_type: 'private',
      message: [{type: 'text', data: {text: '在吗'}}],
      raw_message: '在吗',
    };
    delete (privateEvent as any).group_id;
    bridge.handle(parseMessageEvent(JSON.stringify(privateEvent))!);
    await flush();

    const [url, opts] = (global as any).fetch.mock.calls[0];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect(JSON.parse(opts.body).model).toBe('test-model');
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toBe('API 回答');
    expect(sent[0].target.userId).toBe(12345);
    expect(mockKpi).toHaveBeenCalled();
  });

  it('没被 @ 的群消息不触发模型，也不回复', async () => {
    mockCompletion.mockResolvedValue({content: '不该出现'});
    const sent: any[] = [];
    const bridge = new QqBridge(
      (target, text) => {
        sent.push(text);
        return 'id';
      },
      () => {},
    );
    bridge.setConfig({
      brain: 'local',
      groupPolicy: 'at-only',
      systemPrompt: 'x',
      historyLimit: 6,
      replyDelayMin: 0,
      replyDelayMax: 0,
      minIntervalMs: 0,
    });

    const noAt = {
      ...groupEvent,
      message: [{type: 'text', data: {text: '闲聊'}}],
      raw_message: '闲聊',
    };
    bridge.handle(parseMessageEvent(JSON.stringify(noAt))!);
    await flush();

    expect(mockCompletion).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
});
