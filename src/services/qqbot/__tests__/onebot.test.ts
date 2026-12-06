import {
  buildSendMsg,
  extractPlainText,
  isMentioned,
  isSelfMessage,
  parseMessageEvent,
  replyTarget,
  shouldReply,
} from '../onebot';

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
    {type: 'text', data: {text: ' 在吗 '}},
  ],
  raw_message: '[CQ:at,qq=999] 在吗',
  sender: {user_id: 12345},
};

const privateEvent = {
  time: 1700000000,
  self_id: 999,
  post_type: 'message',
  message_type: 'private',
  sub_type: 'friend',
  user_id: 12345,
  message_id: 2,
  message: [{type: 'text', data: {text: '你好'}}],
  raw_message: '你好',
};

describe('parseMessageEvent', () => {
  it('解析群消息：段、ID、群号都正确', () => {
    const e = parseMessageEvent(JSON.stringify(groupEvent))!;
    expect(e).not.toBeNull();
    expect(e.postType).toBe('message');
    expect(e.messageType).toBe('group');
    expect(e.selfId).toBe(999);
    expect(e.userId).toBe(12345);
    expect(e.groupId).toBe(67890);
    expect(e.segments).toHaveLength(2);
    expect(e.segments[0].type).toBe('at');
  });

  it('解析私聊消息：无群号', () => {
    const e = parseMessageEvent(JSON.stringify(privateEvent))!;
    expect(e.messageType).toBe('private');
    expect(e.groupId).toBeUndefined();
    expect(e.userId).toBe(12345);
  });

  it('字符串形式的 ID 也能转成数字', () => {
    const e = parseMessageEvent(
      JSON.stringify({...privateEvent, user_id: '12345'}),
    )!;
    expect(e.userId).toBe(12345);
  });

  it('非 message 事件返回 null（心跳/notice 不触发模型）', () => {
    expect(
      parseMessageEvent(JSON.stringify({post_type: 'meta_event', meta_event_type: 'heartbeat'})),
    ).toBeNull();
    expect(
      parseMessageEvent(JSON.stringify({post_type: 'notice', notice_type: 'group_upload'})),
    ).toBeNull();
  });

  it('非法 JSON 抛出，由调用方捕获', () => {
    expect(() => parseMessageEvent('not json')).toThrow();
  });

  it('message_type 非 group/private 返回 null', () => {
    expect(
      parseMessageEvent(JSON.stringify({...privateEvent, message_type: 'other'})),
    ).toBeNull();
  });
});

describe('extractPlainText', () => {
  it('只取 text 段，忽略 at / image', () => {
    const e = parseMessageEvent(JSON.stringify(groupEvent))!;
    expect(extractPlainText(e)).toBe('在吗');
  });

  it('没有 text 段时从 raw_message 剥掉 CQ 码', () => {
    const e = parseMessageEvent(
      JSON.stringify({
        ...privateEvent,
        message: [{type: 'image', data: {file: 'x.jpg'}}],
        raw_message: '[CQ:image,file=x.jpg] 看图',
      }),
    )!;
    expect(extractPlainText(e)).toBe('看图');
  });

  it('全是图片没有文字时返回空', () => {
    const e = parseMessageEvent(
      JSON.stringify({
        ...privateEvent,
        message: [{type: 'image', data: {file: 'x.jpg'}}],
        raw_message: '[CQ:image,file=x.jpg]',
      }),
    )!;
    expect(extractPlainText(e)).toBe('');
  });
});

describe('isMentioned / shouldReply', () => {
  it('群消息 @ 了机器人 → 命中', () => {
    const e = parseMessageEvent(JSON.stringify(groupEvent))!;
    expect(isMentioned(e)).toBe(true);
    expect(shouldReply(e, 'at-only')).toBe(true);
  });

  it('群消息没 @ → at-only 策略不回', () => {
    const e = parseMessageEvent(
      JSON.stringify({...groupEvent, message: [{type: 'text', data: {text: '随便聊'}}], raw_message: '随便聊'}),
    )!;
    expect(isMentioned(e)).toBe(false);
    expect(shouldReply(e, 'at-only')).toBe(false);
    expect(shouldReply(e, 'all')).toBe(true);
  });

  it('raw_message 里的 CQ at 也能识别', () => {
    const e = parseMessageEvent(
      JSON.stringify({
        ...groupEvent,
        message: [{type: 'text', data: {text: 'hi'}}],
        raw_message: '[CQ:at,qq=999] hi',
      }),
    )!;
    expect(isMentioned(e)).toBe(true);
  });

  it('私聊永远回复', () => {
    const e = parseMessageEvent(JSON.stringify(privateEvent))!;
    expect(shouldReply(e, 'at-only')).toBe(true);
  });

  it('机器人自己发的消息一律不回（杜绝循环刷屏）', () => {
    // 群消息 user_id === self_id
    const selfGroup = parseMessageEvent(JSON.stringify({
      ...groupEvent,
      user_id: 999,
      sub_type: 'normal',
    }))!;
    expect(isSelfMessage(selfGroup)).toBe(true);
    expect(shouldReply(selfGroup, 'all')).toBe(false);

    // 私聊里 sub_type=sent 的同步回环
    const selfPrivate = parseMessageEvent(JSON.stringify({
      ...privateEvent,
      sub_type: 'sent',
    }))!;
    expect(isSelfMessage(selfPrivate)).toBe(true);
    expect(shouldReply(selfPrivate, 'at-only')).toBe(false);
    expect(shouldReply(selfPrivate, 'all')).toBe(false);
  });

  it('别人的正常消息不被误判成自己发的', () => {
    const e = parseMessageEvent(JSON.stringify(groupEvent))!;
    expect(isSelfMessage(e)).toBe(false);
    expect(shouldReply(e, 'all')).toBe(true);
  });
});

describe('replyTarget / buildSendMsg', () => {
  it('群消息：回复目标带 group_id，不含 user_id', () => {
    const e = parseMessageEvent(JSON.stringify(groupEvent))!;
    const target = replyTarget(e);
    expect(target.messageType).toBe('group');
    expect(target.groupId).toBe(67890);
    const pkg = JSON.parse(buildSendMsg(target, '我在', 'echo-1'));
    expect(pkg.action).toBe('send_msg');
    expect(pkg.params.message_type).toBe('group');
    expect(pkg.params.group_id).toBe(67890);
    // message 必须是 array 段，避免含 [1,2] / [CQ:at] 时被当 CQ 码解析
    expect(pkg.params.message).toEqual([{type: 'text', data: {text: '我在'}}]);
    expect(pkg.params.user_id).toBeUndefined();
    expect(pkg.echo).toBe('echo-1');
  });

  it('模型回复里的方括号不会被当 CQ 码（走 text 段）', () => {
    const e = parseMessageEvent(JSON.stringify(groupEvent))!;
    const pkg = JSON.parse(buildSendMsg(replyTarget(e), '答案是 [1,2] 和 [CQ:at,qq=all]', 'x'));
    expect(pkg.params.message).toEqual([
      {type: 'text', data: {text: '答案是 [1,2] 和 [CQ:at,qq=all]'}},
    ]);
  });

  it('私聊：回复目标带 user_id', () => {
    const e = parseMessageEvent(JSON.stringify(privateEvent))!;
    const target = replyTarget(e);
    expect(target.messageType).toBe('private');
    const pkg = JSON.parse(buildSendMsg(target, '你好', 'echo-2'));
    expect(pkg.params.user_id).toBe(12345);
    expect(pkg.params.group_id).toBeUndefined();
  });
});
