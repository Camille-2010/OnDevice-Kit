/**
 * 容错的 JSON 解析工具。
 *
 * 磁盘（WatermelonDB / MMKV / RNFS）里存的 JSON 字符串会因为迁移残留、
 * 写入中断、用户手改数据等原因损坏。直接 `JSON.parse` 一旦抛错，异常会
 * 顺着渲染链冒到 React 顶层，把整页刷成红屏。
 *
 * 这里统一成「失败返回 null，由调用方用 ?? / || 走默认值」的形态，
 * 避免再出现「一行坏数据崩一个页面」的问题。
 */

/** 解析失败或输入为空时返回 null。 */
export function parseJsonOrNull<T = unknown>(
  raw: string | null | undefined,
): T | null {
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return (parsed ?? null) as T | null;
  } catch {
    return null;
  }
}

/** 解析失败时返回给定的兜底值。 */
export function parseJsonOr<T>(raw: string | null | undefined, fallback: T): T {
  const parsed = parseJsonOrNull<T>(raw);
  return parsed === null ? fallback : parsed;
}

/** 解析成普通对象，非对象（数组 / 标量 / 损坏）一律退化为 {}。 */
export function parseJsonObject(
  raw: string | null | undefined,
): Record<string, any> {
  const parsed = parseJsonOrNull(raw);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, any>;
  }
  return {};
}
