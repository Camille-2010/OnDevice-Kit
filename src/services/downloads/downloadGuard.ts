import * as RNFS from '@dr.pogodin/react-native-fs';

/**
 * 全局「不能重复下载」机制。
 *
 * 为什么需要统一的一层：项目里原本有 7 套各自为政的布尔锁
 * （DownloadManager.downloadJobs / TTSStore.downloadState / SuperResStore.states /
 * GsvOnnxStore.downloadActive / RvcStore.downloading / ImageGenStore 的两个标志），
 * 它们按 **model.id** 去重，且大多在若干 await 之后才置位。于是：
 *   - 快速连点 / 同一动作多入口，检查与置位之间跨 await → 两个下载同时写同一路径；
 *   - 两个不同 id 指向同一个物理文件（超分 anime-fast 与 animevideo-v3 复用
 *     realesr-animevideov3.onnx）时，按 id 的锁完全拦不住；
 *   - 失败留下半成品，下次状态翻转又重下一遍。
 *
 * 这里按**目标文件的绝对路径**做 singleflight：同一个文件，同一时刻只会有一个
 * 下载任务在跑；并发调用直接复用同一个 Promise，不会重复发请求、更不会互相
 * 覆盖写文件。锁在任务结束（成功 / 失败 / 取消）时自动释放。
 */

/** 正在进行的下载：key → 该次下载的 Promise */
const inFlight = new Map<string, Promise<unknown>>();

/** 诊断用：某个 key 当前是否有下载在跑 */
export const isDownloadInFlight = (key: string): boolean => inFlight.has(key);

/** 诊断用：当前所有在途下载的 key */
export const activeDownloadKeys = (): string[] => [...inFlight.keys()];

/**
 * 同一个 key 只允许一个 task 在跑，并发调用返回**同一个 Promise**。
 *
 * 关键点：占位必须在任何 await 之前同步完成。task 被放进微任务再执行，
 * 这样即便 task 在同步阶段重入 withDownloadLock（同一个 key）也能命中占位，
 * 不会自我递归。
 */
export function withDownloadLock<T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const running = inFlight.get(key);
  if (running) {
    // 不要把 key 打进 logcat：它常是模型下载 URL 或本地绝对路径，
    // 发布包里任何进程都能读到 logcat，没必要暴露这些。
    console.log('[downloadGuard] 已有下载在途，复用现有任务');
    // 很多 UI 的 onPress 不 await；给共享 Promise 挂一个空 catch，
    // 避免「复用方没接住」被 RN 当成未处理的 rejection 弹红屏。
    // 原始 Promise 的 rejection 仍会正常传给每个调用方。
    running.catch(() => undefined);
    return running as Promise<T>;
  }

  let promise!: Promise<T>;
  const run = async (): Promise<T> => {
    try {
      return await task();
    } finally {
      // 只删自己的占位，避免极端情况下误删后一轮任务的锁
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
    }
  };
  promise = Promise.resolve().then(run);
  inFlight.set(key, promise); // ← 同步占位，杜绝 TOCTOU 竞态
  return promise;
}

/**
 * 目标文件是否已经**完整**落盘。
 *
 * 只有能明确确认完整时才返回 true；stat 不可用 / size 缺失一律返回 false，
 * 让调用方走原来的下载路径（宁可多下一次，也不能把半成品当好文件跳过）。
 * `expectedBytes` 给定时允许 1% 误差，兼容 CDN 元数据与实际字节的细微差异。
 */
export async function hasCompleteDownload(
  path: string,
  expectedBytes?: number,
  minBytes = 1,
): Promise<boolean> {
  try {
    const st = await RNFS.stat(path);
    const size = Number((st as {size?: number} | undefined)?.size);
    if (!Number.isFinite(size) || size <= 0) {
      return false;
    }
    if (expectedBytes && expectedBytes > 0) {
      return size >= Math.floor(expectedBytes * 0.99);
    }
    return size >= minBytes;
  } catch {
    return false;
  }
}

/** 删除失败的半成品，避免下次被误判为「已下载」或反复覆盖重下。 */
export async function removePartialDownload(path?: string): Promise<void> {
  if (!path) {
    return;
  }
  try {
    if (await RNFS.exists(path)) {
      await RNFS.unlink(path);
      console.log(`[downloadGuard] 清理半成品：${path}`);
    }
  } catch (err) {
    console.warn(`[downloadGuard] 清理半成品失败：${path}`, err);
  }
}

/** 仅供测试：清空在途表（生产代码不要调用） */
export const __resetDownloadLocks = (): void => {
  inFlight.clear();
};
