/**
 * 扩展坞 KPI 单测：聚合口径 / 滚动清理 / 报告渲染 / 故障兜底。
 * MMKV 用内存 Map 模拟（kpi.ts 的懒实例化让 mock 能接管）。
 */
import {MMKV as MockedMMKV} from 'react-native-mmkv';

jest.mock('react-native-mmkv', () => {
  class MemMMKV {
    static __instances: any[] = [];
    store = new Map<string, string>();
    constructor(_opts?: {id?: string}) {
      (MemMMKV as any).__instances.push(this);
    }
    set(k: string, v: string) {
      this.store.set(k, v);
    }
    getString(k: string): string | undefined {
      return this.store.get(k);
    }
    getAllKeys(): string[] {
      return [...this.store.keys()];
    }
    delete(k: string) {
      this.store.delete(k);
    }
    contains(_k: string) {
      return false;
    }
  }
  return {MMKV: MemMMKV};
});

import {
  recordDockKpi,
  getDockKpiSnapshot,
  renderDockKpiReport,
  resetDockKpiForTest,
  resetKpiPruneGateForTest,
  kpiCellKey,
  mergeCloudSnapshot,
  MAX_KPI_DAYS,
} from '../kpi';

const getStore = (): {
  store: Map<string, string>;
  set: (k: string, v: string) => void;
  getAllKeys: () => string[];
} => {
  // kpi.ts 的 MMKV 是懒实例化：先确保实例存在
  recordDockKpi({
    engineId: 'warmup',
    modelName: 'warmup',
    source: 'chat',
    ok: true,
    elapsedMs: 0,
  });
  const insts = ((MockedMMKV as any).__instances ?? []) as any[];
  return insts[insts.length - 1];
};

beforeEach(() => {
  resetDockKpiForTest();
});

describe('dock KPI', () => {
  it('records success with elapsed and tokens, aggregates avgMs', () => {
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'chat',
      ok: true,
      elapsedMs: 1000,
      tokens: 100,
    });
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'chat',
      ok: true,
      elapsedMs: 3000,
      tokens: 50,
    });
    const snap = getDockKpiSnapshot();
    const row = snap.rows.find(
      r => r.engineId === 'kimi' && r.source === 'chat',
    );
    expect(row?.ok).toBe(2);
    expect(row?.fail).toBe(0);
    expect(row?.avgMs).toBe(2000);
    expect(row?.tokens).toBe(150);
    // 今日视图与累计一致（只有今天的数据）
    expect(snap.todayRows.length).toBe(snap.rows.length);
  });

  it('separates sources and failures', () => {
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'chat',
      ok: false,
    });
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'qqbot',
      ok: true,
      elapsedMs: 500,
    });
    const snap = getDockKpiSnapshot();
    expect(snap.rows.length).toBe(2);
    const chat = snap.rows.find(r => r.source === 'chat');
    const qq = snap.rows.find(r => r.source === 'qqbot');
    expect(chat?.fail).toBe(1);
    expect(chat?.avgMs).toBeNull();
    expect(qq?.ok).toBe(1);
  });

  it('prunes days older than the retention window on write', () => {
    // 手工塞一个 91 天前的日期键
    const old = new Date();
    old.setDate(old.getDate() - (MAX_KPI_DAYS + 1));
    const p2 = (n: number) => String(n).padStart(2, '0');
    const oldDate = `${old.getFullYear()}-${p2(old.getMonth() + 1)}-${p2(old.getDate())}`;
    const store = getStore();
    resetKpiPruneGateForTest(); // 节流门打开：下一条记录立即触发清理
    store.set(
      `day:${oldDate}`,
      JSON.stringify({[kpiCellKey('x', 'm', 'chat')]: {ok: 9, fail: 0, ms: 0}}),
    );
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'chat',
      ok: true,
      elapsedMs: 10,
    });
    // 旧键被清理：累计里不再有它的 ok=9
    const snap = getDockKpiSnapshot();
    const row = snap.rows.find(r => r.engineId === 'kimi');
    expect(row?.ok).toBe(1);
    for (const key of store.store.keys()) {
      expect(key).not.toBe(`day:${oldDate}`);
    }
  });

  it('renders a report with counts but never message content', () => {
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'qqbot',
      ok: true,
      elapsedMs: 1200,
      tokens: 42,
    });
    const report = renderDockKpiReport();
    expect(report).toContain('QQ机器人');
    expect(report).toContain('kimi-k2');
    expect(report).toContain('42');
    // 报告里只有统计，绝不包含「消息正文」这类字段
    expect(report).not.toContain('message');
  });

  it('never throws on garbage storage state', () => {
    const store = getStore();
    store.set('day:today-broken', 'not-json{{{');
    expect(() =>
      recordDockKpi({
        engineId: 'e',
        modelName: 'm',
        source: 'chat',
        ok: true,
        elapsedMs: 1,
      }),
    ).not.toThrow();
    expect(() => getDockKpiSnapshot()).not.toThrow();
    expect(() => renderDockKpiReport()).not.toThrow();
  });

  it('merges cloud snapshot monotonically without double counting', () => {
    // 本地：kimi 成功 2 次
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'chat',
      ok: true,
      elapsedMs: 1000,
      tokens: 10,
    });
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'chat',
      ok: true,
      elapsedMs: 3000,
    });
    const key = kpiCellKey('kimi', 'kimi-k2', 'chat');
    const d = new Date();
    const p2 = (n: number) => String(n).padStart(2, '0');
    const today = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    // 云端：同一格已有 5 次成功（另一台设备攒下的）→ 合并后取 5，不是 2+5
    const cloud = JSON.stringify({
      [today]: {[key]: {ok: 5, fail: 1, ms: 30000, tok: 500}},
    });
    expect(mergeCloudSnapshot(cloud)).toBe(true);
    const row = getDockKpiSnapshot().rows.find(r => r.engineId === 'kimi')!;
    expect(row.ok).toBe(5);
    expect(row.fail).toBe(1);
    expect(row.tokens).toBe(500);
    // 再合并同一份云端快照：幂等，不会变成 10 次
    mergeCloudSnapshot(cloud);
    expect(getDockKpiSnapshot().rows.find(r => r.engineId === 'kimi')!.ok).toBe(
      5,
    );
    // 本地新增（6 次）+ 推云端再拉回 → 仍 6（只增不减）
    recordDockKpi({
      engineId: 'kimi',
      modelName: 'kimi-k2',
      source: 'chat',
      ok: true,
      elapsedMs: 2000,
    });
    expect(getDockKpiSnapshot().rows.find(r => r.engineId === 'kimi')!.ok).toBe(
      6,
    );
  });

  it('rejects malformed cloud snapshots', () => {
    expect(mergeCloudSnapshot('not-json')).toBe(false);
    expect(mergeCloudSnapshot('[]')).toBe(false);
    expect(
      mergeCloudSnapshot(JSON.stringify({'bad-date!': {x: {ok: 9}}}))
    ).toBe(false);
  });
});
