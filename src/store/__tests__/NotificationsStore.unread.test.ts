import type {ArrivedNotification} from '../../services/push/jpush';

import {
  normalizeNotificationState,
  notificationsStore,
} from '../NotificationsStore';

const arrived = (msgId: string, receivedAt: number): ArrivedNotification => ({
  msgId,
  receivedAt,
  title: '系统通知',
  content: '内容',
  extras: '',
  notificationId: 1,
});

describe('NotificationsStore unread semantics', () => {
  beforeEach(() => {
    notificationsStore.clear();
  });

  afterEach(() => {
    notificationsStore.clear();
  });

  it('treats every arrived notification as unread until opened', () => {
    notificationsStore.addFromPush(arrived('a', 1000));
    notificationsStore.addFromPush(arrived('b', 2000));
    expect(notificationsStore.unreadCount).toBe(2);
    expect(notificationsStore.isRead('a')).toBe(false);
    expect(notificationsStore.isRead('b')).toBe(false);
  });

  it('markRead clears only that message and is idempotent', () => {
    notificationsStore.addFromPush(arrived('a', 1000));
    notificationsStore.addFromPush(arrived('b', 2000));
    notificationsStore.markRead('a');
    expect(notificationsStore.unreadCount).toBe(1);
    expect(notificationsStore.isRead('a')).toBe(true);
    expect(notificationsStore.isRead('b')).toBe(false);

    notificationsStore.markRead('a');
    expect(notificationsStore.unreadCount).toBe(1);
    expect(notificationsStore.readIds).toEqual(['a']);
  });

  it('a duplicate push does not resurrect a read message', () => {
    notificationsStore.addFromPush(arrived('a', 1000));
    notificationsStore.markRead('a');
    notificationsStore.addFromPush(arrived('a', 1000));
    expect(notificationsStore.items).toHaveLength(1);
    expect(notificationsStore.unreadCount).toBe(0);
  });

  it('goes back to zero unread after every message is opened', () => {
    ['a', 'b', 'c'].forEach((id, i) => {
      notificationsStore.addFromPush(arrived(id, 1000 + i));
    });
    expect(notificationsStore.unreadCount).toBe(3);
    ['a', 'b', 'c'].forEach(id => notificationsStore.markRead(id));
    expect(notificationsStore.unreadCount).toBe(0);
    expect(notificationsStore.isRead('c')).toBe(true);
  });

  it('clear resets both items and read state', () => {
    notificationsStore.addFromPush(arrived('a', 1000));
    notificationsStore.markRead('a');
    notificationsStore.clear();
    expect(notificationsStore.unreadCount).toBe(0);
    expect(notificationsStore.readIds).toEqual([]);

    notificationsStore.addFromPush(arrived('a', 2000));
    expect(notificationsStore.unreadCount).toBe(1);
  });

  it('survives a corrupt persisted readIds without crashing', () => {
    notificationsStore.addFromPush(arrived('a', 1000));

    // hydrateStore 不校验类型：损坏的存档可能把 readIds 写成 null / 字符串 / 对象
    [null, 'oops', 42, {a: true}, undefined].forEach(bad => {
      (notificationsStore as any).readIds = bad;
      expect(() => notificationsStore.unreadCount).not.toThrow();
      expect(() => notificationsStore.isRead('a')).not.toThrow();
      expect(() => notificationsStore.markRead('a')).not.toThrow();
    });

    expect(notificationsStore.readIds).toEqual(['a']);
    expect(notificationsStore.unreadCount).toBe(0);
  });

  it('survives a corrupt persisted items without crashing', () => {
    (notificationsStore as any).items = null;
    expect(notificationsStore.unreadCount).toBe(0);
    expect(notificationsStore.sorted).toEqual([]);
    expect(() =>
      notificationsStore.addFromPush(arrived('fresh', 1000)),
    ).not.toThrow();
    expect(notificationsStore.unreadCount).toBe(1);
  });
});

describe('normalizeNotificationState (hydrate compatibility)', () => {
  const item = (id: string, receivedAt = 1000) => ({
    id,
    title: '系统通知',
    body: '内容',
    receivedAt,
    extras: '',
  });

  it('keeps the legacy payload that has no readIds as all-unread', () => {
    const next = normalizeNotificationState([item('a'), item('b')], undefined);
    expect(next.items.map(i => i.id)).toEqual(['a', 'b']);
    expect(next.readIds).toEqual([]);
  });

  it('preserves already-read ids from a valid payload', () => {
    const next = normalizeNotificationState(
      [item('a'), item('b')],
      ['a', 'a', 'ghost', 7, null],
    );
    expect(next.readIds).toEqual(['a']);
  });

  it('turns non-array payloads into empty state', () => {
    [null, 'oops', 42, {items: []}].forEach(bad => {
      expect(normalizeNotificationState(bad, bad)).toEqual({
        items: [],
        readIds: [],
      });
    });
  });

  it('drops malformed / duplicate entries and caps at 100', () => {
    const many = Array.from({length: 130}, (_, i) => item(`m${i}`, i));
    const next = normalizeNotificationState(
      [null, 5, 'bad', {id: ''}, item('dup'), item('dup'), ...many],
      ['m0', 'gone'],
    );
    expect(next.items).toHaveLength(100);
    expect(new Set(next.items.map(i => i.id)).size).toBe(100);
    expect(next.items.every(i => typeof i.title === 'string')).toBe(true);
    // 仍在列表里的已读 id 保留，被淘汰/不存在的幽灵 id 清掉
    expect(next.readIds).toEqual(['m0']);
  });

  it('repairs non-string text and non-finite timestamps', () => {
    const next = normalizeNotificationState(
      [
        {
          id: 'x',
          title: {oops: true},
          body: null,
          receivedAt: Number.NaN,
          extras: 12,
        },
      ],
      [],
    );
    expect(next.items[0].title).toBe('');
    expect(next.items[0].body).toBe('');
    expect(next.items[0].extras).toBe('');
    expect(Number.isFinite(next.items[0].receivedAt)).toBe(true);
  });
});
