/**
 * 验证用户配置的系统提示词在「本机模型」和「云端 API」两条路径都真正生效。
 * 之前 bridge 里写死 DEFAULT_CONFIG.systemPrompt，导致用户改了提示词却不生效。
 */

import {parseMessageEvent} from '../onebot';

const mockLocalCompletion = jest.fn(
  async (_params: {messages: {role: string; content: string}[]}) => ({
    content: 'ok',
    text: 'ok',
  }),
);
const mockRemoteResolve = jest.fn(() => ({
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
    resolveActiveRequest: () => mockRemoteResolve(),
  },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const {QqBridge} = require('../bridge') as typeof import('../bridge');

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

const CUSTOM_PROMPT = '你是专属测试助手，只说「收到」';

const flush = () => new Promise<void>(r => setImmediate(r));

describe('系统提示词在两条路径生效', () => {
  beforeEach(() => {
    mockLocalCompletion.mockClear();
    mockRemoteResolve.mockClear();
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({choices: [{message: {content: '收到'}}]}),
    })) as unknown as typeof fetch;
  });

  it('本机模型：messages 里带用户配置的 system', async () => {
    const bridge = new QqBridge(
      () => 'echo',
      () => undefined,
    );
    bridge.setConfig({
      brain: 'local',
      systemPrompt: CUSTOM_PROMPT,
      groupPolicy: 'at-only',
      historyLimit: 6,
      replyDelayMin: 0,
      replyDelayMax: 0,
      minIntervalMs: 0,
    });
    bridge.handle(parseMessageEvent(JSON.stringify(groupEvent))!);
    await flush();
    await flush();
    const messages = mockLocalCompletion.mock.calls[0]?.[0]?.messages as
      | {role: string; content: string}[]
      | undefined;
    expect(messages).toBeDefined();
    expect(messages![0].role).toBe('system');
    expect(messages![0].content).toContain(CUSTOM_PROMPT);
    expect(messages![0].content).toContain('像真人聊天');
  });

  it('云端 API：请求 body 里带用户配置的 system', async () => {
    const bridge = new QqBridge(
      () => 'echo',
      () => undefined,
    );
    bridge.setConfig({
      brain: 'api',
      systemPrompt: CUSTOM_PROMPT,
      groupPolicy: 'at-only',
      historyLimit: 6,
      replyDelayMin: 0,
      replyDelayMax: 0,
      minIntervalMs: 0,
    });
    bridge.handle(parseMessageEvent(JSON.stringify(groupEvent))!);
    await flush();
    await flush();
    const fetchMock = global.fetch as unknown as jest.Mock<
      Promise<unknown>,
      [string, {body: string}]
    >;
    expect(fetchMock).toHaveBeenCalled();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain(CUSTOM_PROMPT);
    expect(body.messages[0].content).toContain('像真人聊天');
  });
});
