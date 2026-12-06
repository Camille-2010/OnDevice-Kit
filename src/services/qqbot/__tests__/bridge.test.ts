import {parseMessageEvent} from '../onebot';
import {
  humanizeSystemPrompt,
  planReply,
  remainingInterval,
  replyDelayMs,
} from '../bridge';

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
    {type: 'text', data: {text: '讲个笑话'}},
  ],
  raw_message: '[CQ:at,qq=999] 讲个笑话',
};

describe('planReply', () => {
  it('被 @ 的群消息 → 给出回复计划和纯文本', () => {
    const e = parseMessageEvent(JSON.stringify(groupEvent))!;
    const plan = planReply(e, 'at-only');
    expect(plan).not.toBeNull();
    expect(plan!.text).toBe('讲个笑话');
    expect(plan!.target.messageType).toBe('group');
    expect(plan!.target.groupId).toBe(67890);
  });

  it('没被 @ → 不回（at-only）', () => {
    const e = parseMessageEvent(
      JSON.stringify({
        ...groupEvent,
        message: [{type: 'text', data: {text: '闲聊'}}],
        raw_message: '闲聊',
      }),
    )!;
    expect(planReply(e, 'at-only')).toBeNull();
    expect(planReply(e, 'all')!.text).toBe('闲聊');
  });

  it('纯图片消息（无文字）→ 不回', () => {
    const e = parseMessageEvent(
      JSON.stringify({
        ...groupEvent,
        message: [{type: 'image', data: {file: 'x.jpg'}}],
        raw_message: '[CQ:image,file=x.jpg]',
      }),
    )!;
    expect(planReply(e, 'at-only')).toBeNull();
  });

  it('私聊直接回', () => {
    const e = parseMessageEvent(
      JSON.stringify({
        ...groupEvent,
        message_type: 'private',
        message: [{type: 'text', data: {text: 'hi'}}],
        raw_message: 'hi',
      }),
    )!;
    const plan = planReply(e, 'at-only');
    expect(plan!.text).toBe('hi');
    expect(plan!.target.messageType).toBe('private');
    expect(plan!.target.userId).toBe(12345);
  });
});

describe('拟人化回复节奏（纯函数）', () => {
  it('随机延迟落在区间内，关闭时为 0', () => {
    expect(replyDelayMs(800, 2200, () => 0)).toBe(800);
    expect(replyDelayMs(800, 2200, () => 1)).toBe(2200);
    expect(replyDelayMs(500, 100, () => 0.5)).toBe(300);
    expect(replyDelayMs(0, 0, () => 0.5)).toBe(0);
  });

  it('同会话最小间隔：未到补足，到了不等待', () => {
    expect(remainingInterval(1000, 1500, 1500)).toBe(1000);
    expect(remainingInterval(1000, 2500, 1500)).toBe(0);
    expect(remainingInterval(0, 2500, 1500)).toBe(0);
    expect(remainingInterval(1000, 1500, 0)).toBe(0);
  });

  it('系统提示词追加拟人要求但保留原文', () => {
    const out = humanizeSystemPrompt('你是助手');
    expect(out).toContain('你是助手');
    expect(out).toContain('像真人聊天');
    expect(out).toContain('不要自称机器人');
  });
});
