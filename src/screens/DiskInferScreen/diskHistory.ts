import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * 磁盘推理 · 本地历史记录（照主聊天「历史记录」的样子做一套轻量版）。
 *
 * 为什么不复用 ChatSessionStore：
 *   · 那套走数据库（WatermelonDB）+ 会话分组/重命名/云端同步，字段模型和
 *     「一问一答」的磁盘对话完全不同；
 *   · 磁盘对话每分钟才出几个字，量级极小，整条 JSON 存 AsyncStorage 足够；
 *   · 不想让实验功能污染主聊天库，删掉这个文件也不影响主链路。
 *
 * 只存**已经完成**的问答（生成结束后落盘），不存正在流式输出的半成品，
 * 避免每来一个 token 就写一次磁盘。
 */

export interface DiskHistoryMsg {
  role: 'user' | 'assistant';
  text: string;
  error?: boolean;
  /** 用户消息带的识图缩略图（file:// uri），历史回看时气泡内显示。 */
  imageUri?: string;
}

export interface DiskConversation {
  id: string;
  /** 首条提问截断后的标题。 */
  title: string;
  /** 当时的模型名，只用于副标题展示。 */
  modelName: string;
  updatedAt: number;
  messages: DiskHistoryMsg[];
}

const KEY = 'diskinfer.history.v1';
/** 最多留 20 条会话，超了丢最旧的。 */
const MAX_CONVS = 20;
/** 单条会话最多留 40 条消息（磁盘对话本来就短，防异常数据撑爆存储）。 */
const MAX_MSGS = 40;

const isMsg = (m: any): m is DiskHistoryMsg =>
  !!m &&
  (m.role === 'user' || m.role === 'assistant') &&
  typeof m.text === 'string';

const sanitize = (raw: any): DiskConversation[] => {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: DiskConversation[] = [];
  for (const c of raw) {
    if (!c || typeof c.id !== 'string') {
      continue;
    }
    const messages = Array.isArray(c.messages)
      ? c.messages.filter(isMsg).slice(-MAX_MSGS)
      : [];
    if (!messages.length) {
      continue;
    }
    out.push({
      id: c.id,
      title: typeof c.title === 'string' ? c.title : '磁盘对话',
      modelName: typeof c.modelName === 'string' ? c.modelName : '',
      updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : 0,
      messages,
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVS);
};

export const loadDiskHistory = async (): Promise<DiskConversation[]> => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? sanitize(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
};

const writeAll = (list: DiskConversation[]) =>
  AsyncStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_CONVS)));

/** 新增或覆盖一条会话（同 id 覆盖，置顶）。 */
export const saveDiskConversation = async (
  conv: DiskConversation,
): Promise<DiskConversation[]> => {
  const list = await loadDiskHistory();
  const trimmed: DiskConversation = {
    ...conv,
    messages: conv.messages.slice(-MAX_MSGS),
  };
  const next = [trimmed, ...list.filter(c => c.id !== conv.id)].slice(
    0,
    MAX_CONVS,
  );
  await writeAll(next);
  return next;
};

export const removeDiskConversation = async (
  id: string,
): Promise<DiskConversation[]> => {
  const list = await loadDiskHistory();
  const next = list.filter(c => c.id !== id);
  await writeAll(next);
  return next;
};

export const clearDiskHistory = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
};

/** 「今天 21:30 / 昨天 09:12 / 11-12 08:00」这种短时间标签。 */
export const fmtHistoryTime = (ts: number): string => {
  if (!ts) {
    return '';
  }
  const d = new Date(ts);
  const now = new Date();
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}`;
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `今天 ${hhmm}`;
  }
  const yst = new Date(now.getTime() - 86400000);
  const isYst =
    d.getFullYear() === yst.getFullYear() &&
    d.getMonth() === yst.getMonth() &&
    d.getDate() === yst.getDate();
  if (isYst) {
    return `昨天 ${hhmm}`;
  }
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')} ${hhmm}`;
};
