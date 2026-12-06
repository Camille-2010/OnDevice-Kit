import * as Keychain from 'react-native-keychain';
import {MMKV} from 'react-native-mmkv';

/**
 * 模型扩展坞（Model Dock）的 BYOK 密钥存储 —— **Keychain 安全存储**。
 *
 * 每个引擎一条 key。密钥是敏感数据，不能像聊天记录一样用明文 MMKV 存
 * （root/备份可提取，见安全审查 S-05）——全部走系统 Keychain（与 HF token
 * 同一套做法，HFStore.ts）。Keychain 无法枚举条目，所以整张
 * {engineId → key} 表以 JSON 存在**单个** Keychain 条目里。
 *
 * 兼容性（老用户无损升级）：
 *   - 旧版本密钥存在明文 MMKV（`apikey:<engineId>`）。首次 preload 时
 *     读出 → 并入 Keychain → **删掉 MMKV 里的明文**。
 *   - 对外 API（readEngineKey 等）保持同步签名不变，调用方零改动：读走
 *     内存镜像（preload 后与 Keychain 一致），写 = 更新镜像 + 异步持久化。
 */

const KEYCHAIN_SERVICE = 'model-dock-keys';
const KEY_PREFIX = 'apikey:';
/** 旧版明文 MMKV 实例 id（仅用于一次性迁移读取，新数据绝不写入）。 */
const LEGACY_MMKV_ID = 'model-dock';

/** engineId → key 的内存镜像，只属于当前账号。 */
const cache = new Map<string, string>();
const clearedEngines = new Set<string>();
let activeUid: string | null = null;
let scopeGeneration = 0;
let preloadPromise: Promise<void> | null = null;
let keychainBroken = false; // Keychain 异常时置位：只留会话级缓存并不再重试

function serviceFor(uid: string): string {
  return uid ? `${KEYCHAIN_SERVICE}:${uid}` : `${KEYCHAIN_SERVICE}:logged-out`;
}

function ensureScope(uid: string): void {
  if (activeUid === uid) {
    return;
  }
  activeUid = uid;
  scopeGeneration += 1;
  cache.clear();
  clearedEngines.clear();
  preloadPromise = null;
  keychainBroken = false;
}

/**
 * 启动当前账号的 Keychain → 内存镜像预加载（幂等，返回同一个 Promise）。
 * 返回 Promise 是为了让「云端备份」这类需要**完整**密钥表的调用方
 * 能等 preload 真正读完再取，避免只拿到本会话刚写的那一条。
 */
function startPreload(uid: string): Promise<void> {
  ensureScope(uid);
  if (preloadPromise) {
    return preloadPromise;
  }
  const service = serviceFor(uid);
  const generation = scopeGeneration;
  let legacyGlobalToDelete = false;
  preloadPromise = (async () => {
    try {
      const creds = await Keychain.getGenericPassword({service});
      if (generation !== scopeGeneration) {
        return;
      }
      if (creds !== false && creds.password) {
        // 条目内容损坏时只当作「没有旧密钥」，不能让它把后面的 MMKV
        // 迁移一起带崩（否则老用户升上来会丢 key）。
        let parsed: Record<string, string> = {};
        try {
          const decoded = JSON.parse(creds.password);
          if (decoded && typeof decoded === 'object') {
            parsed = decoded as Record<string, string>;
          }
        } catch {
          console.warn('[ModelDock] Keychain 密钥条目损坏，按空表处理');
        }
        // 只补缺：preload 期间用户可能已写入新 key（cache.has），别覆盖
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && !cache.has(k) && !clearedEngines.has(k)) {
            cache.set(k, v);
          }
        }
      } else if (uid && creds === false) {
        // 旧版本只有全局条目。首次以明确账号登录时迁移到该账号命名空间，
        // 但必须等新条目持久化成功后再删除旧副本。
        const legacy = await Keychain.getGenericPassword({
          service: KEYCHAIN_SERVICE,
        });
        if (generation !== scopeGeneration) {
          return;
        }
        if (legacy !== false && legacy.password) {
          legacyGlobalToDelete = true;
          try {
            const decoded = JSON.parse(legacy.password);
            if (decoded && typeof decoded === 'object') {
              for (const [k, v] of Object.entries(decoded)) {
                if (
                  typeof v === 'string' &&
                  !cache.has(k) &&
                  !clearedEngines.has(k)
                ) {
                  cache.set(k, v);
                }
              }
            }
          } catch {
            console.warn('[ModelDock] 旧 Keychain 密钥条目损坏，按空表处理');
          }
        }
      }
      // 一次性迁移：明文 MMKV 里的旧密钥并入 Keychain，持久化成功后再删明文。
      let migrated = false;
      const legacyMmkvStore = legacyMmkv();
      const legacyMmkvKeys: string[] = [];
      if (legacyMmkvStore) {
        const keys = legacyMmkvStore
          .getAllKeys()
          .filter(k => k.startsWith(KEY_PREFIX));
        for (const k of keys) {
          const engineId = k.slice(KEY_PREFIX.length);
          const v = legacyMmkvStore.getString(k);
          if (v && !cache.has(engineId) && !clearedEngines.has(engineId)) {
            cache.set(engineId, v);
            migrated = true;
          }
          legacyMmkvKeys.push(k);
        }
      }
      if (generation !== scopeGeneration) {
        return;
      }
      if (migrated || legacyGlobalToDelete || creds === false || cache.size > 0) {
        await persist(uid);
        if (legacyGlobalToDelete) {
          await Keychain.resetGenericPassword({service: KEYCHAIN_SERVICE});
        }
        legacyMmkvKeys.forEach(k => legacyMmkvStore?.delete(k));
      }
    } catch (e) {
      console.warn('[ModelDock] Keychain 不可用，密钥仅本次会话有效:', e);
      keychainBroken = true;
    }
  })();
  return preloadPromise;
}

/** 旧版明文 MMKV（懒加载；拿不到返回 null，迁移自然跳过）。 */
function legacyMmkv(): MMKV | null {
  try {
    return new MMKV({id: LEGACY_MMKV_ID});
  } catch {
    return null;
  }
}

/** 把整张密钥表持久化到 Keychain（JSON 单条目）。 */
async function persist(uid: string): Promise<void> {
  const map: Record<string, string> = {};
  cache.forEach((v, k) => {
    map[k] = v;
  });
  await Keychain.setGenericPassword('keys', JSON.stringify(map), {
    service: serviceFor(uid),
  });
}

function schedulePersist(uid: string): void {
  if (keychainBroken) {
    return; // Keychain 已确认不可用：只保留会话级缓存，不再刷失败日志
  }
  void persist(uid).catch(e => {
    console.warn('[ModelDock] 密钥写入 Keychain 失败（仅本次会话有效）:', e);
  });
}

/** 读某引擎的 API Key（无则空串）。同步：读内存镜像。 */
export function readEngineKey(engineId: string, uid: string): string {
  startPreload(uid);
  return cache.get(engineId) ?? '';
}

/** 写（或清空）某引擎的 API Key。空串视为删除。 */
export function writeEngineKey(engineId: string, key: string, uid: string): void {
  startPreload(uid);
  if (key) {
    clearedEngines.delete(engineId);
    cache.set(engineId, key);
  } else {
    clearedEngines.add(engineId);
    cache.delete(engineId);
  }
  schedulePersist(uid);
}

/** 删除某引擎的 API Key。 */
export function clearEngineKey(engineId: string, uid: string): void {
  writeEngineKey(engineId, '', uid);
}

/**
 * 读取**全部**已配置的密钥（{engineId: key}），供云端加密备份使用。
 * 会等 Keychain 预加载完成，保证拿到的是完整表而非本会话刚写入的子集。
 */
export async function readAllEngineKeys(
  uid: string,
): Promise<Record<string, string>> {
  try {
    await startPreload(uid);
  } catch {
    /* 预加载异常时退回当前内存镜像 */
  }
  const out: Record<string, string> = {};
  cache.forEach((v, k) => {
    if (v) {
      out[k] = v;
    }
  });
  return out;
}

/* ================================================================== *
 * 扩展坞 AI 对话：历史会话（多会话）持久化
 *
 * 索引与消息体分开存：
 *   `dockchat:sessions:index`      → DockChatSessionMeta[]（轻量摘要）
 *   `dockchat:session:<id>`        → DockChatMessage[]（单条会话的消息体）
 * 列表页只读索引，不会为了渲染标题反序列化全部聊天内容 —— 低端设备更流畅。
 * 会话数封顶 MAX_SESSIONS，超出自动淘汰最旧的并删掉对应消息体。
 * ================================================================== */

/** 扩展坞 AI 对话的单条消息。 */
export interface DockChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** 用户随消息发出的图片（本地 uri），点按可放大预览。 */
  image?: string;
  /** 该轮回答消耗的 token 用量（部分 OpenAI 兼容接口在响应里返回）。 */
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

/** 历史会话摘要（索引项，不含消息体）。 */
export interface DockChatSessionMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** 聊这条时用的引擎 id / 模型显示名，列表里给个上下文提示。 */
  engineId: string;
  modelLabel: string;
  messageCount: number;
}

const LEGACY_CHAT_KEY = 'dockchat:messages';
const SESSIONS_INDEX_KEY = 'dockchat:sessions:index';
const SESSION_BODY_PREFIX = 'dockchat:session:';
const MAX_SESSIONS = 50;

/** MMKV 实例（懒加载 + 兜底）：会话记录等非敏感数据用，密钥走 Keychain。 */
let mmkvInstance: MMKV | null = null;
let mmkvFailed = false;
const memoryFallback = new Map<string, string>();

function store(): MMKV | null {
  if (mmkvFailed) {
    return null;
  }
  if (mmkvInstance) {
    return mmkvInstance;
  }
  try {
    mmkvInstance = new MMKV();
    return mmkvInstance;
  } catch (e) {
    mmkvFailed = true;
    console.warn('[ModelDock] MMKV 不可用，会话记录降级为内存存储:', e);
    return null;
  }
}

/** 会话索引变化订阅：让「历史对话列表」在保存/删除后即时刷新，
 *  不依赖页面的 focus 时机（扩展坞是子页，focus 事件不稳定）。 */
type SessionListener = () => void;
const sessionListeners = new Set<SessionListener>();

export function subscribeDockSessions(fn: SessionListener): () => void {
  sessionListeners.add(fn);
  return () => {
    sessionListeners.delete(fn);
  };
}

function notifyDockSessions(): void {
  sessionListeners.forEach(fn => {
    try {
      fn();
    } catch {
      /* 单个订阅者异常不影响其它订阅者 */
    }
  });
}

/** 通用字符串读写（MMKV 不可用时统一落到内存兜底，行为与密钥一致）。 */
function readString(key: string): string | undefined {
  const s = store();
  if (!s) {
    return memoryFallback.get(key);
  }
  try {
    return s.getString(key);
  } catch {
    return undefined;
  }
}

function writeString(key: string, value: string): void {
  const s = store();
  if (!s) {
    memoryFallback.set(key, value);
    return;
  }
  try {
    s.set(key, value);
  } catch {
    memoryFallback.set(key, value);
  }
}

function removeKey(key: string): void {
  const s = store();
  if (!s) {
    memoryFallback.delete(key);
    return;
  }
  try {
    s.delete(key);
  } catch {
    memoryFallback.delete(key);
  }
}

export const createDockSessionId = (): string =>
  `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const sessionBodyKey = (id: string) => SESSION_BODY_PREFIX + id;

/** 会话标题 = 第一条用户消息（压缩空白、超长截断）。 */
const deriveTitle = (messages: DockChatMessage[]): string => {
  const first = messages.find(m => m.role === 'user' && m.text.trim());
  const raw = (first?.text ?? '新对话').replace(/\s+/g, ' ').trim();
  return raw.length > 24 ? `${raw.slice(0, 24)}…` : raw || '新对话';
};

function readIndex(): DockChatSessionMeta[] {
  const raw = readString(SESSIONS_INDEX_KEY);
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DockChatSessionMeta[]) : [];
  } catch {
    return [];
  }
}

/**
 * 一次性迁移：旧版本只有 `dockchat:messages` 一条会话。
 * 首次读取索引时把它转成历史列表里的第一条，用户已有对话不丢。
 */
function migrateLegacyChat(): void {
  if (readString(SESSIONS_INDEX_KEY) !== undefined) {
    return;
  }
  const list: DockChatSessionMeta[] = [];
  const legacyRaw = readString(LEGACY_CHAT_KEY);
  if (legacyRaw) {
    try {
      const msgs = JSON.parse(legacyRaw);
      if (Array.isArray(msgs) && msgs.length > 0) {
        const id = createDockSessionId();
        const now = Date.now();
        writeString(sessionBodyKey(id), JSON.stringify(msgs));
        list.push({
          id,
          title: deriveTitle(msgs),
          createdAt: now,
          updatedAt: now,
          engineId: '',
          modelLabel: '',
          messageCount: msgs.length,
        });
      }
    } catch {
      /* 旧数据损坏就跳过 */
    }
    removeKey(LEGACY_CHAT_KEY);
  }
  writeString(SESSIONS_INDEX_KEY, JSON.stringify(list));
}

/** 历史会话列表（索引已按 updatedAt 倒序维护）。 */
export function listDockSessions(): DockChatSessionMeta[] {
  migrateLegacyChat();
  return readIndex();
}

/** 读取某条历史会话的消息体，用于恢复上下文。 */
export function loadDockSessionMessages(id: string): DockChatMessage[] {
  const raw = readString(sessionBodyKey(id));
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DockChatMessage[]) : [];
  } catch {
    return [];
  }
}

export interface SaveDockSessionInput {
  /** 不传 = 新建一条会话。 */
  id?: string;
  messages: DockChatMessage[];
  engineId?: string;
  modelLabel?: string;
}

/**
 * 自动保存一条会话（每轮聊天结束后调用）。
 * 空消息不落盘，避免「点进去什么都没聊」产生一堆空记录。
 */
export function saveDockSession(
  input: SaveDockSessionInput,
): DockChatSessionMeta | null {
  if (input.messages.length === 0) {
    return null;
  }
  const index = listDockSessions();
  const now = Date.now();
  const existing = input.id ? index.find(s => s.id === input.id) : undefined;
  const id = existing?.id ?? input.id ?? createDockSessionId();
  const meta: DockChatSessionMeta = {
    id,
    title: deriveTitle(input.messages),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    engineId: input.engineId ?? existing?.engineId ?? '',
    modelLabel: input.modelLabel ?? existing?.modelLabel ?? '',
    messageCount: input.messages.length,
  };
  writeString(sessionBodyKey(id), JSON.stringify(input.messages));
  let next = [meta, ...index.filter(s => s.id !== id)];
  if (next.length > MAX_SESSIONS) {
    next.slice(MAX_SESSIONS).forEach(s => removeKey(sessionBodyKey(s.id)));
    next = next.slice(0, MAX_SESSIONS);
  }
  writeString(SESSIONS_INDEX_KEY, JSON.stringify(next));
  notifyDockSessions();
  return meta;
}

/** 删除一条历史会话（含消息体）。 */
export function deleteDockSession(id: string): void {
  removeKey(sessionBodyKey(id));
  writeString(
    SESSIONS_INDEX_KEY,
    JSON.stringify(readIndex().filter(s => s.id !== id)),
  );
  notifyDockSessions();
}

/** 清空全部历史会话。 */
export function clearAllDockSessions(): void {
  readIndex().forEach(s => removeKey(sessionBodyKey(s.id)));
  writeString(SESSIONS_INDEX_KEY, '[]');
  notifyDockSessions();
}

/* ---- 旧单会话 API：保留为兼容包装，语义改为「最近一条会话」 ---- */

/** @deprecated 改用 loadDockSessionMessages + listDockSessions。 */
export function loadDockChat(): DockChatMessage[] {
  const latest = listDockSessions()[0];
  return latest ? loadDockSessionMessages(latest.id) : [];
}

/** @deprecated 改用 saveDockSession。 */
export function saveDockChat(messages: DockChatMessage[]): void {
  const latest = listDockSessions()[0];
  saveDockSession({id: latest?.id, messages});
}

/** @deprecated 改用 deleteDockSession / clearAllDockSessions。 */
export function clearDockChat(): void {
  clearAllDockSessions();
}
