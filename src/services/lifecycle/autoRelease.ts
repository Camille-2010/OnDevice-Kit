/**
 * 全局「自动卸载 / 自动加载」注册表。
 *
 * ModelStore 只负责 LLM，但 App 里还有 GSV 端侧、RVC 端侧等各自持有
 * 几百 MB 原生 session 的模块。它们在这里登记「是否已加载 / 怎么释放 /
 * 怎么重新加载」，退到后台时统一释放，回到前台统一恢复 —— 这样
 * 设置里的「自动卸载与加载」对所有模型一致生效。
 */
export interface AutoReleaseEntry {
  key: string;
  /** 当前是否有原生资源已加载 */
  isActive: () => boolean;
  release: () => Promise<void> | void;
  /** 可选：回前台后是否自动重新加载（不填表示按需惰性加载） */
  reload?: () => Promise<void> | void;
}

const entries = new Map<string, AutoReleaseEntry>();

export const registerAutoRelease = (entry: AutoReleaseEntry): (() => void) => {
  entries.set(entry.key, entry);
  return () => {
    if (entries.get(entry.key) === entry) {
      entries.delete(entry.key);
    }
  };
};

/** 是否有任何已注册模型处于加载状态（决定是否值得延迟释放/保活）。 */
export const hasActiveAutoRelease = (): boolean => {
  for (const e of entries.values()) {
    try {
      if (e.isActive()) {
        return true;
      }
    } catch {
      // 单个模块探测失败不影响整体
    }
  }
  return false;
};

/** 释放所有已加载的注册模型，返回被释放的 key（用于回前台恢复）。 */
export const releaseAllAutoRelease = async (): Promise<string[]> => {
  const released: string[] = [];
  for (const e of entries.values()) {
    let active = false;
    try {
      active = e.isActive();
    } catch {
      active = false;
    }
    if (!active) {
      continue;
    }
    try {
      await e.release();
      released.push(e.key);
    } catch {
      // 释放失败保留状态，回前台重试加载也无意义，直接跳过
    }
  }
  return released;
};

/** 回到前台：把之前释放掉的模型按需重新加载（没有 reload 的模块不用管）。 */
export const reloadAutoRelease = async (keys: string[]): Promise<void> => {
  for (const key of keys) {
    const e = entries.get(key);
    if (!e?.reload) {
      continue;
    }
    try {
      await e.reload();
    } catch {
      // 重新加载失败不阻塞其他模块，用户手动使用时还会再触发一次
    }
  }
};
