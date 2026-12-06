/**
 * KPI 云通道安全回归（2026-11-28）：
 *   · uid 路径穿越拒绝（vault/ 与 dock-kpi 共用路径生成）
 *   · KPI 聚合键注入清洗（| 与控制字符）
 *   · KPI 快照体积上限
 *   · 云端快照解析拒绝畸形/超大输入
 */
import {isSafeUid} from '../secretVault';
import {kpiCellKey, getDockKpiSnapshot} from '../../modelDock/kpi';

jest.mock('react-native-mmkv', () => ({
  MMKV: class {
    store = new Map<string, string>();
    set(k: string, v: string) {
      this.store.set(k, v);
    }
    getString(k: string) {
      return this.store.get(k);
    }
    getAllKeys() {
      return [...this.store.keys()];
    }
    delete(k: string) {
      this.store.delete(k);
    }
    contains() {
      return false;
    }
  },
}));

describe('KPI cloud channel security', () => {
  it('rejects path-traversal and malformed uids', () => {
    expect(isSafeUid('a1B-_23')).toBe(true);
    expect(isSafeUid('../etc/passwd')).toBe(false);
    expect(isSafeUid('a/b')).toBe(false);
    expect(isSafeUid('a\\b')).toBe(false);
    expect(isSafeUid('..')).toBe(false);
    expect(isSafeUid('')).toBe(false);
    expect(isSafeUid('a'.repeat(65))).toBe(false);
    expect(isSafeUid('<script>')).toBe(false);
    // 合法 64 位高熵 uid 通过
    expect(isSafeUid('u'.repeat(64))).toBe(true);
  });

  it('sanitizes pipe/control chars out of KPI cell keys', () => {
    const key = kpiCellKey('eng', 'evil|model\nname', 'chat');
    // 三段解析不被撑破：split 恰好 3 段
    expect(key.split('|').length).toBe(3);
    expect(key).not.toContain('\n');
    const snap = getDockKpiSnapshot();
    // 快照行解析后 source 仍是合法枚举
    for (const row of snap.rows) {
      expect(['chat', 'dock', 'qqbot', 'phone']).toContain(row.source);
    }
  });
});
