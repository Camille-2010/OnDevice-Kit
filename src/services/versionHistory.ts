/**
 * 版本历史记录：用户用过的每个版本号 + 首次运行该版本的日期。
 *
 * 数据来源：每次 App 启动（App.tsx 调 recordCurrentVersion）时，把当前
 * versionName 与已记录的比对——没见过就追加一条。这样：
 *   - 首次安装 → 记下第一版（历史的第一张卡）
 *   - 覆盖升级 → 新版本追加一条
 *   - 同版本反复启动 → 不重复记录（保留「下载更新那天的日期」）
 *
 * 存储：独立 MMKV 实例（key: version_history，JSON 数组，上限 50 条）。
 * 展示按时间倒序（最新版本在最上），由「设置 → 版本与开源」消费。
 */
import {MMKV} from 'react-native-mmkv';
import DeviceInfo from 'react-native-device-info';

export interface VersionHistoryEntry {
  /** versionName，如 1.20.1 */
  version: string;
  /** 首次运行该版本的时间（ms） */
  timestamp: number;
}

const STORAGE_ID = 'version-history';
const KEY = 'version_history';
const MAX_ENTRIES = 50;

let storage: MMKV | null | undefined;
const getStorage = (): MMKV | null => {
  if (storage === undefined) {
    try {
      storage = new MMKV({id: STORAGE_ID});
    } catch (e) {
      // MMKV 原生未链接等异常：功能整体静默降级为空列表
      console.warn('[versionHistory] MMKV 不可用', e);
      storage = null;
    }
  }
  return storage;
};

function load(): VersionHistoryEntry[] {
  const raw = getStorage()?.getString(KEY);
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (x): x is VersionHistoryEntry =>
          x && typeof x.version === 'string' && typeof x.timestamp === 'number',
      )
      .slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

function save(entries: VersionHistoryEntry[]): void {
  getStorage()?.set(KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
}

/**
 * 启动时记录当前版本：没有记录过该版本就追加一条（日期=今天，
 * 即用户拿到这个版本的日子）。返回最新的历史数组，供 UI 直接展示。
 */
export function recordCurrentVersion(
  version: string = DeviceInfo.getVersion(),
): VersionHistoryEntry[] {
  const entries = load();
  if (!entries.some(e => e.version === version)) {
    entries.push({version, timestamp: Date.now()});
    save(entries);
  }
  return listVersionHistory();
}

/** 历史列表，新版本在前。 */
export function listVersionHistory(): VersionHistoryEntry[] {
  return load().sort((a, b) => b.timestamp - a.timestamp);
}

/** 「2026年11月13日」形式的日期文本（历史卡片的小字用）。 */
export function formatVersionDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
