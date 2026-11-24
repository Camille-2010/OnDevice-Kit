/**
 * 随机值工具。
 *
 * 会话 id / 消息 id / 提示注入 nonce 这类标识都用 `Math.random` 生成过
 * （Hermes 的 xorshift，可预测）。标识本身不直接承载权限，但一旦被用来
 * 关联本地数据、或作为「不可伪造」的分隔符出现在提示词里，可预测性就成
 * 了弱点（CWE-330）。
 *
 * 这里优先调用系统 CSPRNG（`react-native-get-random-values` 提供的
 * `crypto.getRandomValues`，已在 index.js 里全局装载），拿不到时退化为
 * `Math.random`——行为与旧实现一致，不会因为缺少原生模块而崩。
 */

function cryptoObj(): {getRandomValues?: (a: Uint8Array) => Uint8Array} | null {
  try {
    const c = (globalThis as any)?.crypto;
    return c && typeof c.getRandomValues === 'function' ? c : null;
  } catch {
    return null;
  }
}

/** 生成 [0-9a-z] 组成的随机串，默认 9 位（与旧 randId 的长度保持一致）。 */
export function randomId(length = 9): string {
  const c = cryptoObj();
  if (c?.getRandomValues) {
    try {
      const bytes = new Uint8Array(length);
      c.getRandomValues(bytes);
      let out = '';
      for (let i = 0; i < bytes.length; i++) {
        out += (bytes[i] % 36).toString(36);
      }
      return out;
    } catch {
      /* 落到下面的兜底 */
    }
  }
  return Math.random()
    .toString(36)
    .substring(2, 2 + length);
}

/** 生成十六进制随机串（默认 16 字节 = 32 字符）。 */
export function randomHex(byteLength = 16): string {
  const c = cryptoObj();
  if (c?.getRandomValues) {
    try {
      const bytes = new Uint8Array(byteLength);
      c.getRandomValues(bytes);
      let out = '';
      for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
      }
      return out;
    } catch {
      /* 落到下面的兜底 */
    }
  }
  let out = '';
  for (let i = 0; i < byteLength; i++) {
    out += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return out;
}
