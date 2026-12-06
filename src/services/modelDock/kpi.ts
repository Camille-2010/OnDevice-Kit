import {MMKV} from 'react-native-mmkv';

import {isCloudBaseConfigured} from '../cloudbase';
import {getCloudUser} from '../cloudbase/auth';
import {pullDockKpi, pushDockKpi} from '../cloudbase/secretVault';
import {modelDockStore} from '../../store/ModelDockStore';

/**
 * 模型扩展坞 KPI（2026-11-28 用户要求）——使用统计的**本机自动保存**。
 *
 * 需求：不登录也要自动保存；保存在本机；有一定安全防范；与 QQ 机器人连通。
 *
 * 统计口径：每次通过扩展坞发出的模型请求计一条，按「天 × 引擎模型 × 来源」
 * 聚合成功/失败次数、累计耗时、token 用量（响应带 usage 才记，没有不算）。
 * 来源 = 请求发起方：chat 主聊天 / dock 扩展坞对话 / qqbot QQ 机器人 / phone 操作手机。
 *
 * ## 安全防范（有意为之，勿放宽）
 *   1. **只存计数**：绝不记录消息文本、密钥、系统提示词——泄露了也只是一堆数字；
 *   2. **纯本机**：写 MMKV（与应用数据同沙箱），没有任何自动上云路径；
 *      离开设备的唯一方式是用户在界面点「导出」；
 *   3. **容量上限**：只保留最近 MAX_KPI_DAYS（90）天，写入时滚动清理旧键，
 *      防止无限增长；
 *   4. **MMKV 与密钥分实例**：kpi 用独立实例 id，与 BYOK 密钥的存储完全隔离
 *      （密钥在 Keychain，见 storage.ts）。
 *
 * MMKV 懒实例化（与 storage.ts 同款）：单测环境没有原生模块也能安全 import。
 */

export type DockKpiSource = 'chat' | 'dock' | 'qqbot' | 'phone';

/** 某一天、某个「引擎模型 × 来源」组合的聚合计数。 */
export interface DockKpiCell {
  /** 成功次数 */
  ok: number;
  /** 失败次数 */
  fail: number;
  /** 成功请求的累计耗时（ms，只算成功——失败耗时没有统计意义） */
  ms: number;
  /** 累计 token（响应带 usage 才累计；undefined = 该链路拿不到） */
  tok?: number;
}

/** 一天的聚合表：`engineId|modelName|source` → 计数单元。 */
type DayTable = Record<string, DockKpiCell>;

const KPI_MMKV_ID = 'model-dock-kpi';
const DAY_KEY_PREFIX = 'day:';
/**
 * 本机 KPI 数据「归属哪个云端账号」的元键（2026-12-01 防串号）。
 *
 * 场景：A 登录 → 本机数据全量推到 A 云端 → 退出登录 → B 登录。
 * 如果不记录归属，本机残留的 A 数据会被当成「B 的本机数据」推到 B 云端，
 * 两个账号的统计互相污染（且写进对方账号后无法撤回）。
 * 所以每次同步前比对：归属账号 ≠ 当前账号 → 先清空本机，再从新账号云端拉。
 * 未登录（空）时视为「设备数据」，首次登录哪个账号就归哪个账号。
 */
const KPI_OWNER_KEY = 'meta:owner-uid';
/** 只保留最近 90 天；再早的当天写入时顺手删掉。 */
export const MAX_KPI_DAYS = 90;

let kpiMmkv: MMKV | null = null;

function getMmkv(): MMKV | null {
  if (kpiMmkv) {
    return kpiMmkv;
  }
  try {
    kpiMmkv = new MMKV({id: KPI_MMKV_ID});
    return kpiMmkv;
  } catch {
    // 无原生模块（单测/极端环境）：KPI 变成纯内存态，不影响任何主流程
    return null;
  }
}

/** 当天日期键（本地时区），例：2026-11-28。 */
function todayKey(d = new Date()): string {
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** 单元聚合键。分隔符是 `|`——字段值里的 `|` 与控制字符一律清洗掉，
 * 否则用户自填的模型名会撑破 `key.split('|')` 的三段解析。 */
export function kpiCellKey(
  engineId: string,
  modelName: string,
  source: DockKpiSource,
): string {
  const clean = (s: string) => s.replace(/[|\r\n\t]/g, '_').slice(0, 120);
  return `${clean(engineId)}|${clean(modelName)}|${source}`;
}

/**
 * 内存镜像：登录云端后本机不再落盘（用户定稿「登录后自动删除本机」），
 * 但界面还要能看到统计，所以当前进程内保留一份内存表。冷启动后由云端拉回。
 */
const memDays = new Map<string, DayTable>();

/**
 * true = 已登录且两处「自动云端保存」开关都开：本机只留内存、不写 MMKV。
 * 一旦上传成功就置位，并立即清掉已有落盘 —— 之后云端是唯一持久来源。
 */
let diskSuppressed = false;

/**
 * 清盘后「本会话新增」的增量（2026-12-01）。
 *
 * 为什么需要：本机清空后计数从 0 重新开始，而云端是历史全量；同步时若直接
 * 「逐格取最大」，云端更大的旧值会把本会话新增的几条吃掉（每次冷启动丢几条）。
 * 这里把清盘后新记录的贡献单独攒着，同步时「先 max 合并云端基线，再把增量
 * 加回去」，既不丢新增、也不会与云端重复计数。
 *
 * 生命周期：合并进内存后立刻清空（失败时本机已含该增量，下次 max 会保留）。
 */
const pendingDelta = new Map<string, DockKpiCell>();
const DELTA_SEP = '\u0000';

/** 读某天的聚合表（内存优先 → MMKV；损坏/缺失 → 空表，绝不抛）。 */
function readDay(date: string): DayTable {
  const cached = memDays.get(date);
  if (cached) {
    return cached;
  }
  const kv = getMmkv();
  if (!kv) {
    return {};
  }
  try {
    const raw = kv.getString(DAY_KEY_PREFIX + date);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as DayTable;
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }
    memDays.set(date, parsed);
    return parsed;
  } catch {
    return {};
  }
}

function writeDay(date: string, table: DayTable): void {
  memDays.set(date, table);
  if (diskSuppressed) {
    return; // 登录态：只留内存，本机不落盘
  }
  const kv = getMmkv();
  if (!kv) {
    return;
  }
  try {
    kv.set(DAY_KEY_PREFIX + date, JSON.stringify(table));
  } catch {
    // 写失败（磁盘满等）：KPI 静默少记一条，不影响请求主流程
  }
}

/** 内存缓存：避免每次同步都读一次 MMKV（'' = 尚未记录归属）。 */
let ownerUidCache: string | null = null;

/** 读本机 KPI 的归属账号（空串 = 还没归属过任何账号）。 */
function getOwnerUid(): string {
  if (ownerUidCache !== null) {
    return ownerUidCache;
  }
  const kv = getMmkv();
  try {
    ownerUidCache = kv?.getString(KPI_OWNER_KEY) ?? '';
  } catch {
    ownerUidCache = '';
  }
  return ownerUidCache;
}

/** 记下归属账号（换账号时先清数据再写这里，见 syncDockKpiWithCloud）。 */
function setOwnerUid(uid: string): void {
  ownerUidCache = uid;
  try {
    getMmkv()?.set(KPI_OWNER_KEY, uid);
  } catch {
    // 写失败：下次同步会重新判定（最坏情况是多清一次本机，不会串号）
  }
}

/** 强制删掉全部落盘的日表键（不清内存、不改 diskSuppressed）。 */
function wipeDayKeys(): void {
  const kv = getMmkv();
  if (!kv) {
    return;
  }
  try {
    for (const key of kv.getAllKeys()) {
      if (key.startsWith(DAY_KEY_PREFIX)) {
        kv.delete(key);
      }
    }
  } catch {
    // 删失败：下次同步再试
  }
}

/** 已知的全部日期（内存 ∪ 落盘），升序。落盘被清空后仍能遍历内存。 */
function allDayDates(): string[] {
  const set = new Set<string>(memDays.keys());
  const kv = getMmkv();
  if (kv) {
    try {
      for (const key of kv.getAllKeys()) {
        if (key.startsWith(DAY_KEY_PREFIX)) {
          set.add(key.slice(DAY_KEY_PREFIX.length));
        }
      }
    } catch {
      // 读键失败 → 用内存里的日期
    }
  }
  return [...set].sort();
}

/**
 * 清空本机落盘（保留内存镜像）。只在「云端上传成功」之后调用 ——
 * 顺序必须是「拉云端 → 合并 → 推送 → 确认成功 → 再删」，绝不可提前删。
 */
function clearLocalDisk(): void {
  diskSuppressed = true;
  const kv = getMmkv();
  if (!kv) {
    return;
  }
  try {
    for (const key of kv.getAllKeys()) {
      if (key.startsWith(DAY_KEY_PREFIX)) {
        kv.delete(key);
      }
    }
  } catch {
    // 删失败：下次上传成功再试，不影响云端那份
  }
}

/**
 * 回到「本机模式」：恢复落盘，并把内存镜像写回磁盘。
 * 退出登录 / 关掉「自动云端保存」时必须调用，否则未登录期间记的数据
 * 只活在内存里，重启就没了（云端虽然有，但用户此时看的是本机）。
 */
function resumeLocalDisk(): void {
  if (!diskSuppressed) {
    return;
  }
  // 内存表在记录时就已包含新增条目，增量标记不再需要
  pendingDelta.clear();
  diskSuppressed = false;
  const kv = getMmkv();
  if (!kv) {
    return;
  }
  try {
    for (const [date, table] of memDays) {
      if (Object.keys(table).length > 0) {
        kv.set(DAY_KEY_PREFIX + date, JSON.stringify(table));
      }
    }
  } catch {
    // 写回失败：下次记录时会再写，不阻塞
  }
}

/** 攒下「清盘后新增」的一条贡献（只在该状态下才需要，见 pendingDelta 注释）。 */
function addPendingDelta(entry: DockKpiEntry, date: string): void {
  const key =
    date + DELTA_SEP + kpiCellKey(entry.engineId, entry.modelName, entry.source);
  const cell = pendingDelta.get(key) ?? {ok: 0, fail: 0, ms: 0};
  if (entry.ok) {
    cell.ok += 1;
    cell.ms += Math.max(0, entry.elapsedMs ?? 0);
    if (typeof entry.tokens === 'number') {
      cell.tok = (cell.tok ?? 0) + entry.tokens;
    }
  } else {
    cell.fail += 1;
  }
  pendingDelta.set(key, cell);
}

/** 清理超过保留期的日期键。60 秒节流——聊天高频记账时不必每次全扫键表。 */
let lastPruneAt = 0;
function maybePruneOldDays(): void {
  const now = Date.now();
  if (now - lastPruneAt < 60_000) {
    return;
  }
  lastPruneAt = now;
  pruneOldDays();
}

function pruneOldDays(): void {
  const kv = getMmkv();
  if (!kv) {
    return;
  }
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - MAX_KPI_DAYS);
  const cutoffKey = todayKey(cutoff);
  try {
    for (const key of kv.getAllKeys()) {
      if (!key.startsWith(DAY_KEY_PREFIX)) {
        continue;
      }
      const date = key.slice(DAY_KEY_PREFIX.length);
      if (date < cutoffKey) {
        kv.delete(key);
      }
    }
  } catch {
    // 清理失败无所谓，下次写入再试
  }
  // 内存镜像同步清理：进程长期运行也不会攒满 90 天前的数据
  for (const date of [...memDays.keys()]) {
    if (date < cutoffKey) {
      memDays.delete(date);
    }
  }
  // 增量标记同理（key 形如 `<date>\0<cell>`）
  for (const key of [...pendingDelta.keys()]) {
    if (key.slice(0, key.indexOf(DELTA_SEP)) < cutoffKey) {
      pendingDelta.delete(key);
    }
  }
}

export interface DockKpiEntry {
  engineId: string;
  modelName: string;
  source: DockKpiSource;
  ok: boolean;
  /** 本次请求耗时（ms）；失败时可不传 */
  elapsedMs?: number;
  /** 本次 token 总量（prompt+completion；响应带 usage 才传） */
  tokens?: number;
}

/**
 * 记一条 KPI（自动保存的核心入口）。同步写 MMKV，绝不抛——KPI 故障
 * 不能反过来影响调用它的请求主流程。
 */
export function recordDockKpi(entry: DockKpiEntry): void {
  try {
    // 之前是「只留内存」状态（登录且云端保存开启），现在开关被关掉 →
    // 立刻恢复落盘，避免关掉开关后记录的条目在进程退出时丢失。
    if (diskSuppressed && !modelDockStore.vaultSyncEnabled) {
      resumeLocalDisk();
    }
    const date = todayKey();
    const table = readDay(date);
    const key = kpiCellKey(entry.engineId, entry.modelName, entry.source);
    const cell: DockKpiCell = table[key] ?? {ok: 0, fail: 0, ms: 0};
    if (entry.ok) {
      cell.ok += 1;
      cell.ms += Math.max(0, entry.elapsedMs ?? 0);
      if (typeof entry.tokens === 'number') {
        cell.tok = (cell.tok ?? 0) + entry.tokens;
      }
    } else {
      cell.fail += 1;
    }
    table[key] = cell;
    writeDay(date, table);
    // 清盘状态下本机计数从 0 重新开始，同步时「逐格取最大」会让云端的旧全量
    // 吃掉本次新增 —— 单独攒一份增量，合并时回补（见 pendingDelta 注释）。
    if (diskSuppressed) {
      addPendingDelta(entry, date);
    }
    maybePruneOldDays();
    // 登录态下延迟推送云端（3 秒去抖）；未登录时这是无成本空操作
    scheduleKpiCloudPush();
  } catch {
    // KPI 永远不影响主流程
  }
}

export interface DockKpiRow {
  engineId: string;
  modelName: string;
  source: DockKpiSource;
  ok: number;
  fail: number;
  /** 平均耗时 ms（成功请求；无成功样本 → null） */
  avgMs: number | null;
  tokens: number | null;
}

export interface DockKpiSnapshot {
  /** 最近 N 天合计（含今天），按来源与引擎细分 */
  rows: DockKpiRow[];
  /** 今天一行的快捷视图（界面首屏用） */
  todayRows: DockKpiRow[];
  days: string[];
}

function mergeCell(target: DockKpiCell, cell: DockKpiCell | undefined): void {
  if (!cell) {
    return;
  }
  target.ok += cell.ok;
  target.fail += cell.fail;
  target.ms += cell.ms;
  if (typeof cell.tok === 'number') {
    target.tok = (target.tok ?? 0) + cell.tok;
  }
}

function rowsFromTable(
  table: Record<string, DockKpiCell>,
): {key: string; cell: DockKpiCell}[] {
  return Object.keys(table)
    .sort()
    .map(key => ({key, cell: table[key]}));
}

function toRow(key: string, cell: DockKpiCell): DockKpiRow {
  const [engineId, modelName, source] = key.split('|');
  return {
    engineId,
    modelName,
    source: source as DockKpiSource,
    ok: cell.ok,
    fail: cell.fail,
    avgMs: cell.ok > 0 ? Math.round(cell.ms / cell.ok) : null,
    tokens: typeof cell.tok === 'number' ? cell.tok : null,
  };
}

/** 汇总最近 N 天（含今天）的 KPI 快照。绝不变现异常。 */
export function getDockKpiSnapshot(): DockKpiSnapshot {
  const days: string[] = [];
  const total: Record<string, DockKpiCell> = {};
  const today: Record<string, DockKpiCell> = {};
  const todayDate = todayKey();
  try {
    for (const date of allDayDates()) {
      days.push(date);
      const table = readDay(date);
      const isToday = date === todayDate;
      for (const {key: cellKey, cell} of rowsFromTable(table)) {
        // 累计含今日；今日视图额外单独一份
        const totalCell = (total[cellKey] ??= {ok: 0, fail: 0, ms: 0});
        mergeCell(totalCell, cell);
        if (isToday) {
          const todayCell = (today[cellKey] ??= {ok: 0, fail: 0, ms: 0});
          mergeCell(todayCell, cell);
        }
      }
    }
  } catch {
    // 读失败 → 返回空快照
  }
  days.sort();
  return {
    rows: rowsFromTable(total).map(({key, cell}) => toRow(key, cell)),
    todayRows: rowsFromTable(today).map(({key, cell}) => toRow(key, cell)),
    days,
  };
}

export const DOCK_KPI_SOURCE_LABEL: Record<DockKpiSource, string> = {
  chat: '主聊天',
  dock: '扩展坞对话',
  qqbot: 'QQ机器人',
  phone: '操作手机',
};

/** 渲染文本报告（导出/分享用；只有计数，无任何对话内容）。 */
export function renderDockKpiReport(): string {
  const snap = getDockKpiSnapshot();
  const lines: string[] = [];
  lines.push(`模型扩展坞 KPI 报告（${new Date().toLocaleString()}）`);
  lines.push(`统计范围：最近 ${MAX_KPI_DAYS} 天（含今日）`);
  lines.push('');
  const section = (title: string, rows: DockKpiRow[]) => {
    lines.push(`── ${title} ──`);
    if (rows.length === 0) {
      lines.push('（暂无数据）');
      return;
    }
    for (const r of rows) {
      const total = r.ok + r.fail;
      const rate = total > 0 ? Math.round((r.ok / total) * 100) : 0;
      const parts = [
        `${DOCK_KPI_SOURCE_LABEL[r.source] ?? r.source} · ${r.modelName}`,
        `调用 ${total}（成功 ${r.ok} / 失败 ${r.fail}，成功率 ${rate}%）`,
      ];
      if (r.avgMs != null) {
        parts.push(`平均 ${(r.avgMs / 1000).toFixed(1)}s`);
      }
      if (r.tokens != null) {
        parts.push(`token ${r.tokens}`);
      }
      lines.push(parts.join(' · '));
    }
    lines.push('');
  };
  section('今日', snap.todayRows);
  section(`累计（${snap.days.length} 天）`, snap.rows);
  return lines.join('\n');
}

/** 测试辅助：重置清理节流门（让下一次写入立即触发 prune）。 */
export function resetKpiPruneGateForTest(): void {
  lastPruneAt = 0;
}

/** 测试辅助：清空本机 KPI（正式界面不暴露）。 */
export function resetDockKpiForTest(): void {
  lastPruneAt = 0;
  memDays.clear();
  pendingDelta.clear();
  diskSuppressed = false;
  ownerUidCache = null;
  const kv = getMmkv();
  if (!kv) {
    return;
  }
  try {
    kv.delete(KPI_OWNER_KEY);
    for (const key of kv.getAllKeys()) {
      if (key.startsWith(DAY_KEY_PREFIX)) {
        kv.delete(key);
      }
    }
  } catch {
    // 忽略
  }
}

/* ───────────── 云端同步（2026-12-01 用户定稿） ─────────────
 * 保存策略：**登录后云端是唯一持久来源，本机不留副本**。
 *   · 未登录 / 「自动云端保存」开关关闭 → 只存本机 MMKV，永久保留，
 *     只有这台设备看得到；
 *   · 登录且两处开关都开 → 每次同步走「拉 → 合 → 推 → 删本机」闭环，
 *     本机落盘被清空，只留内存镜像供界面显示（冷启动从云端拉回）；
 *   · 合并用「逐格取最大值」：计数只增不减，多台设备各自的贡献叠加，
 *     重复上传/下载永远不会双计——整份快照覆盖语义下最安全的合并方式。
 */

/** 串行链：云同步一次只跑一个，失败也继续下一次。 */
let kpiSyncChain: Promise<void> = Promise.resolve();
/** 记录后延迟推送的定时器（3 秒去抖：连发多条请求只推一次）。 */
let pushTimer: ReturnType<typeof setTimeout> | null = null;

/** 导出全部本地日表为 JSON（云端快照格式：{date: DayTable}）。 */
function exportAllDaysJson(): string {
  const out: Record<string, DayTable> = {};
  try {
    for (const date of allDayDates()) {
      const table = readDay(date);
      if (Object.keys(table).length > 0) {
        out[date] = table;
      }
    }
  } catch {
    // 读失败 → 返回现有内容
  }
  return JSON.stringify(out);
}

/** 单格单调合并：逐字段取最大（计数只增不减 → 永不双计）。 */
function mergeCellMax(local: DockKpiCell, cloud: DockKpiCell): void {
  if (cloud.ok > local.ok) {
    local.ok = cloud.ok;
  }
  if (cloud.fail > local.fail) {
    local.fail = cloud.fail;
  }
  if (cloud.ms > local.ms) {
    local.ms = cloud.ms;
  }
  if (typeof cloud.tok === 'number' && (local.tok ?? 0) < cloud.tok) {
    local.tok = cloud.tok;
  }
}

/** 把云端快照 {date: DayTable} 单调合并进本机存储（导出供测试）。 */
export function mergeCloudSnapshot(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false; // 畸形 JSON → 直接拒收（调用方无需再兜底）
  }
  const tables = parsed as Record<string, DayTable>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false;
  }
  // 不强制要求 MMKV：登录态下本机不落盘，合并结果只进内存镜像也要生效
  let changed = false;
  for (const [date, cloudTable] of Object.entries(tables)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !cloudTable) {
      continue;
    }
    if (typeof cloudTable !== 'object') {
      continue;
    }
    const localTable = readDay(date);
    // 按天判定是否需要回写（原来用外层总开关，会让「当天没变」也重复写盘）
    let dayChanged = false;
    for (const [cellKey, cloudCell] of Object.entries(cloudTable)) {
      if (!cloudCell || typeof cloudCell.ok !== 'number') {
        continue;
      }
      const local = localTable[cellKey] ?? {ok: 0, fail: 0, ms: 0};
      const before = `${local.ok}|${local.fail}|${local.ms}`;
      mergeCellMax(local, cloudCell);
      // 回补「清盘后本会话新增」的增量：目标值 = 云端值 + 本会话增量，
      // 与本机取最大。这样云端旧全量不会被丢掉，本次新增也不会被吃掉，
      // 且重复同步（云端已含该增量）时取最大不会双计。
      const pend = pendingDelta.get(date + DELTA_SEP + cellKey);
      if (pend) {
        mergeCellMax(local, {
          ok: (cloudCell.ok ?? 0) + pend.ok,
          fail: (cloudCell.fail ?? 0) + pend.fail,
          ms: (cloudCell.ms ?? 0) + pend.ms,
          tok:
            typeof cloudCell.tok === 'number' || typeof pend.tok === 'number'
              ? (cloudCell.tok ?? 0) + (pend.tok ?? 0)
              : undefined,
        });
      }
      if (`${local.ok}|${local.fail}|${local.ms}` !== before) {
        localTable[cellKey] = local;
        dayChanged = true;
        changed = true;
      }
    }
    if (dayChanged && Object.keys(localTable).length > 0) {
      writeDay(date, localTable);
    }
  }
  // 合并完成：增量已并入内存表，标记清空（云端没有对应格子的增量本来就在
  // 本机内存里，同样无需保留）。
  pendingDelta.clear();
  return changed;
}

/**
 * 云同步一循环。登录态 + 开关开启时执行，未登录/未配置静默跳过。绝不抛。
 *
 * 顺序固定为「拉 → 合 → 推 → 删本机」，四条约束缺一不可：
 *   1. **每次都拉**（不再只在会话首次拉）：本机可能已被清空，不拉就推 = 把云端洗成空；
 *   2. **逐格取最大值合并**：几台设备各自的计数叠加，永不双计、永不互相覆盖；
 *   3. **拉取失败直接放弃**：宁可不推，也不能让本机不完整的数据覆盖云端；
 *   4. **只有推送成功才删本机**：删的是落盘，内存镜像保留 → 界面照常显示。
 */
export async function syncDockKpiWithCloud(): Promise<void> {
  const run = async () => {
    try {
      if (!isCloudBaseConfigured) {
        resumeLocalDisk();
        return;
      }
      // 两处「自动云端保存」开关任一关闭 → 只存本机，不碰云端
      if (!modelDockStore.vaultSyncEnabled) {
        resumeLocalDisk();
        return;
      }
      const user = await getCloudUser().catch(() => null);
      if (!user) {
        resumeLocalDisk(); // 退出登录：把内存镜像写回磁盘，本机继续自动保存
        return;
      }

      // 0) 换账号保护：本机数据归属的账号 ≠ 当前登录账号 → 本机这份属于上一个
      //    账号，绝不能推到新账号云端。清内存 + 清盘，一切从新账号云端重建。
      const owner = getOwnerUid();
      if (owner && owner !== user.uid) {
        memDays.clear();
        pendingDelta.clear();
        wipeDayKeys();
        diskSuppressed = false;
        lastPruneAt = 0;
      }
      setOwnerUid(user.uid);

      // 1) 云端 → 本机
      const pulled = await pullDockKpi(user.uid);
      if (!pulled.ok) {
        if (!pulled.empty) {
          // 拉取失败（网络/鉴权/下载），云端可能有数据但没读到 → 放弃本次上传
          return;
        }
        // empty = 云端确实还没有备份，本机就是全量，可以推
      } else if (typeof pulled.data === 'string') {
        try {
          mergeCloudSnapshot(pulled.data);
        } catch {
          // 云端数据畸形 → 忽略，以本机为准
        }
      }

      // 2) 本机 → 云端（整份覆盖，内容已是合并后的全量）
      const pushed = await pushDockKpi(user.uid, exportAllDaysJson());
      if (!pushed.ok) {
        return; // 推送失败 → 本机照旧保留，下次再试
      }

      // 3) 推送成功 → 清空本机落盘（内存镜像保留，界面不受影响）
      //    增量已随本次快照一起上传，标记必须同时清掉，否则下次同步会重复回补。
      pendingDelta.clear();
      clearLocalDisk();
    } catch {
      // 云同步失败静默：KPI 永不影响主流程；本机数据不受影响
    }
  };
  kpiSyncChain = kpiSyncChain.then(run, run);
  return kpiSyncChain;
}

/**
 * 回到「本机保存」模式：把内存镜像写回磁盘。
 *
 * 两个调用时机（缺一不可）：
 *   1. 退出云端登录（clearCloudLogin 之后）；
 *   2. 关闭「自动云端保存」开关。
 * 不调用的话 diskSuppressed 仍为 true，之后记的 KPI 只活在内存里，
 * 一关 App 就没了。不触发网络、不清归属账号。
 */
export function resumeKpiLocalSave(): void {
  resumeLocalDisk();
}

/** 记录后的延迟推送（3 秒去抖）。登录态才真正发网络请求。 */
function scheduleKpiCloudPush(): void {
  if (!isCloudBaseConfigured) {
    return;
  }
  if (pushTimer) {
    clearTimeout(pushTimer);
  }
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void syncDockKpiWithCloud();
  }, 3000);
}
