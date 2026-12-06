import {makeAutoObservable, runInAction} from 'mobx';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {makePersistable} from 'mobx-persist-store';

import type {ArrivedNotification} from '../services/push/jpush';

export interface NotificationEntry {
  /** msgId（推送去重键）；无 msgId 时本地生成 */
  id: string;
  title: string;
  body: string;
  /** 原生收到时间（毫秒） */
  receivedAt: number;
  extras: string;
}

const MAX_ITEMS = 100;

/**
 * 存档字段一律先收敛成字符串数组。
 * mobx-persist-store 的 hydrateStore 只在字段 !== undefined 时写回，
 * 但完全不校验类型：null / 字符串 / 对象都能直接落到 observable 上。
 */
const asStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : [];

/**
 * 把 hydrate 出来的任意存档收敛成合法结构，供 hydrate 完成后调用。
 *
 * - 旧版本只持久化 items，缺 readIds 时库会保留构造时的初始值 []，这本身安全；
 * - 但损坏/手改的存档可能是 null、字符串、对象，或混入缺 id / 非字符串正文的
 *   条目，直接喂给 .includes / .reduce / <Text> 会崩；
 * - 顺带去重、封顶 MAX_ITEMS，并清掉已不在列表里的 readIds，避免无限增长。
 */
export const normalizeNotificationState = (
  rawItems: unknown,
  rawReadIds: unknown,
): {items: NotificationEntry[]; readIds: string[]} => {
  const items: NotificationEntry[] = [];
  const seen = new Set<string>();
  if (Array.isArray(rawItems)) {
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') {
        continue;
      }
      const r = raw as Partial<NotificationEntry>;
      if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) {
        continue;
      }
      seen.add(r.id);
      items.push({
        id: r.id,
        title: typeof r.title === 'string' ? r.title : '',
        body: typeof r.body === 'string' ? r.body : '',
        receivedAt:
          typeof r.receivedAt === 'number' && Number.isFinite(r.receivedAt)
            ? r.receivedAt
            : Date.now(),
        extras: typeof r.extras === 'string' ? r.extras : '',
      });
      if (items.length >= MAX_ITEMS) {
        break;
      }
    }
  }
  const alive = new Set(items.map(i => i.id));
  const readIds = Array.from(
    new Set(asStringArray(rawReadIds).filter(x => alive.has(x))),
  ).slice(-MAX_ITEMS);
  return {items, readIds};
};

/**
 * 应用内消息（系统通知）。
 *
 * 数据来源只有推送：极光到达的每条通知由原生缓冲、JS 启动/回前台时
 * drain 进来（点没点开都算）。新消息靠时间排序自然置顶。
 *
 * 未读语义（2026-11-11）：readIds 记录已打开过的消息 id，随 items 一起
 * 持久化；未读 = 仍在列表里、且 id 不在 readIds 的条目。首页欢迎卡、
 * 顶栏铃铛红点、通知列表卡片红点都读同一个 unreadCount / isRead。
 */
class NotificationsStore {
  items: NotificationEntry[] = [];

  /** 已打开过的消息 id；持久化，重启后仍保持已读状态 */
  readIds: string[] = [];

  constructor() {
    makeAutoObservable(this);

    makePersistable(this, {
      name: 'NotificationsStore',
      properties: ['items', 'readIds'],
      storage: AsyncStorage,
    }).then(() => this.normalizeHydratedState());
  }

  /**
   * hydrate 完成后收敛存档。此时 PersistStore.init() 已 startPersisting()，
   * 修正后的值会自动写回 AsyncStorage，脏数据只会被修一次。
   */
  private normalizeHydratedState() {
    const next = normalizeNotificationState(this.items, this.readIds);
    runInAction(() => {
      this.items = next.items;
      this.readIds = next.readIds;
    });
  }

  /** 即使 hydrate 归一化还没跑到，读取侧也不能因为脏存档崩 */
  private get safeItems(): NotificationEntry[] {
    return Array.isArray(this.items) ? this.items : [];
  }

  get sorted(): NotificationEntry[] {
    return [...this.safeItems].sort((a, b) => b.receivedAt - a.receivedAt);
  }

  /** 未读条数：只统计当前仍在列表里的消息，淘汰掉的旧 id 不计入 */
  get unreadCount(): number {
    const read = new Set(asStringArray(this.readIds));
    return this.safeItems.reduce(
      (count, item) => count + (read.has(item.id) ? 0 : 1),
      0,
    );
  }

  isRead(id: string): boolean {
    return asStringArray(this.readIds).includes(id);
  }

  /** 打开详情即标记已读；去重，并顺手清掉已被淘汰条目的 id，避免无限增长 */
  markRead(id: string) {
    if (!id || this.isRead(id)) {
      return;
    }
    const alive = new Set(this.safeItems.map(i => i.id));
    const next = [...asStringArray(this.readIds).filter(x => alive.has(x)), id];
    this.readIds = next.length > MAX_ITEMS ? next.slice(-MAX_ITEMS) : next;
  }

  /** 推送落地：msgId 去重，新的在前，封顶 100 条。 */
  addFromPush(n: ArrivedNotification) {
    const id =
      n.msgId ||
      `local-${n.receivedAt}-${Math.random().toString(36).slice(2, 8)}`;
    if (this.safeItems.some(i => i.id === id)) {
      return;
    }
    this.items = [
      {
        id,
        title: typeof n.title === 'string' ? n.title : String(n.title ?? ''),
        body:
          typeof n.content === 'string' ? n.content : String(n.content ?? ''),
        receivedAt:
          typeof n.receivedAt === 'number' && Number.isFinite(n.receivedAt)
            ? n.receivedAt
            : Date.now(),
        extras:
          typeof n.extras === 'string' ? n.extras : String(n.extras ?? ''),
      },
      ...this.safeItems,
    ].slice(0, MAX_ITEMS);
  }

  clear() {
    this.items = [];
    this.readIds = [];
  }
}

export const notificationsStore = new NotificationsStore();
