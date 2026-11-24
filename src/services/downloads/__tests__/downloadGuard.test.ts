import * as RNFS from '@dr.pogodin/react-native-fs';

import {
  __resetDownloadLocks,
  activeDownloadKeys,
  hasCompleteDownload,
  isDownloadInFlight,
  removePartialDownload,
  withDownloadLock,
} from '../downloadGuard';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

describe('downloadGuard — 同一目标文件不能重复下载', () => {
  beforeEach(() => {
    __resetDownloadLocks();
    jest.clearAllMocks();
  });

  afterEach(() => {
    __resetDownloadLocks();
  });

  it('并发调用同一个 key：任务只跑一次，所有调用拿到同一个结果', async () => {
    let started = 0;
    const task = jest.fn(async () => {
      started++;
      await tick();
      return 'done';
    });

    const [a, b, c] = await Promise.all([
      withDownloadLock('/models/a.gguf', task),
      withDownloadLock('/models/a.gguf', task),
      withDownloadLock('/models/a.gguf', task),
    ]);

    expect(started).toBe(1);
    expect([a, b, c]).toEqual(['done', 'done', 'done']);
    expect(isDownloadInFlight('/models/a.gguf')).toBe(false);
  });

  it('锁在任何 await 之前就已占位（跨 await 窗口也不漏）', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    let started = 0;
    const task = async () => {
      started++;
      await gate;
      return started;
    };

    const first = withDownloadLock('/models/b.gguf', task);
    // 同步立即发起第二次调用：此时 task 还没开始跑，但占位必须已经生效
    const second = withDownloadLock('/models/b.gguf', task);
    expect(isDownloadInFlight('/models/b.gguf')).toBe(true);
    expect(activeDownloadKeys()).toEqual(['/models/b.gguf']);

    await tick();
    // task 已进入、仍在 gate 上等待，第三次调用同样复用
    const third = withDownloadLock('/models/b.gguf', task);
    release();

    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(1);
    await expect(third).resolves.toBe(1);
    expect(started).toBe(1);
    expect(activeDownloadKeys()).toEqual([]);
  });

  it('不同目标文件互不阻塞', async () => {
    let releaseA!: () => void;
    const gateA = new Promise<void>(resolve => {
      releaseA = resolve;
    });
    const a = withDownloadLock('/models/a.gguf', async () => {
      await gateA;
      return 'a';
    });
    const b = withDownloadLock('/models/b.gguf', async () => 'b');

    await expect(b).resolves.toBe('b');
    expect(isDownloadInFlight('/models/a.gguf')).toBe(true);
    releaseA();
    await expect(a).resolves.toBe('a');
  });

  it('成功 / 失败后都释放锁，允许下一次真正重试', async () => {
    const failing = jest.fn(async () => {
      throw new Error('network down');
    });
    await expect(withDownloadLock('/models/c.gguf', failing)).rejects.toThrow(
      'network down',
    );
    expect(isDownloadInFlight('/models/c.gguf')).toBe(false);

    const retry = jest.fn(async () => 'ok');
    await expect(withDownloadLock('/models/c.gguf', retry)).resolves.toBe('ok');
    expect(retry).toHaveBeenCalledTimes(1);
    expect(isDownloadInFlight('/models/c.gguf')).toBe(false);
  });

  it('并发调用在任务失败时一起失败，且不会留下残留锁', async () => {
    const task = async (): Promise<string> => {
      await tick();
      throw new Error('boom');
    };
    const results = await Promise.allSettled([
      withDownloadLock('/models/d.gguf', task),
      withDownloadLock('/models/d.gguf', task),
    ]);
    expect(results.every(r => r.status === 'rejected')).toBe(true);
    expect(isDownloadInFlight('/models/d.gguf')).toBe(false);
  });
});

describe('downloadGuard — 完整性判定与半成品清理', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('体积达标才算完整；偏小、stat 不可用、stat 抛错都不算', async () => {
    (RNFS.stat as jest.Mock).mockResolvedValueOnce({size: 1000});
    await expect(hasCompleteDownload('/m/a', 1000)).resolves.toBe(true);

    // 允许 1% 误差
    (RNFS.stat as jest.Mock).mockResolvedValueOnce({size: 995});
    await expect(hasCompleteDownload('/m/a', 1000)).resolves.toBe(true);

    // 明显残缺
    (RNFS.stat as jest.Mock).mockResolvedValueOnce({size: 400});
    await expect(hasCompleteDownload('/m/a', 1000)).resolves.toBe(false);

    // 测试环境 / 老 RNFS 不返回 size：不能据此认定完整
    (RNFS.stat as jest.Mock).mockResolvedValueOnce(undefined);
    await expect(hasCompleteDownload('/m/a', 1000)).resolves.toBe(false);

    (RNFS.stat as jest.Mock).mockRejectedValueOnce(new Error('ENOENT'));
    await expect(hasCompleteDownload('/m/a', 1000)).resolves.toBe(false);
  });

  it('清理半成品：存在才删，不存在不动，删失败不抛', async () => {
    (RNFS.exists as jest.Mock).mockResolvedValueOnce(true);
    await removePartialDownload('/m/broken.gguf');
    expect(RNFS.unlink).toHaveBeenCalledWith('/m/broken.gguf');

    (RNFS.exists as jest.Mock).mockResolvedValueOnce(false);
    await removePartialDownload('/m/missing.gguf');
    expect(RNFS.unlink).toHaveBeenCalledTimes(1);

    (RNFS.exists as jest.Mock).mockRejectedValueOnce(new Error('EACCES'));
    await expect(removePartialDownload('/m/err.gguf')).resolves.toBeUndefined();

    await removePartialDownload(undefined);
  });
});
