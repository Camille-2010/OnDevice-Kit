/**
 * 正文内嵌图的地址白名单判定。
 *
 * 独立成**纯函数**（不引用 react-native / 渲染库），一是便于单测，
 * 二是这套规则以后可能被别的富文本入口复用。
 *
 * 设计前提：输入来自模型回复或第三方 Pal，属于不可信内容。允许渲染
 * 正文图之后，渲染引擎会真的对 `src` 发起网络请求，所以这里必须挡住
 * 「不是图片」和「探测内网」两类地址。
 */

/** 单张图片 URL 的长度上限，超出视为异常输入。 */
const MAX_IMAGE_URL_LENGTH = 2048;

/** 空白 & 控制字符：合法的 http(s) URL 不会包含，出现即视为走私。 */
// eslint-disable-next-line no-control-regex
const ILLEGAL_URL_CHARS = /[\s\u0000-\u001F\u007F\u2028\u2029]/;

/** 形如 192.168.1.1 / 10.0.0.1 的裸 IPv4。 */
const IPV4_LITERAL = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** 内网 / 本地专用的主机后缀。 */
const PRIVATE_HOST_SUFFIXES = ['.local', '.internal', '.lan', '.home.arpa'];

/**
 * 从 https URL 里取出主机名（小写、不含端口）。取不出时返回空串，
 * 交给调用方按“不安全”处理。
 */
function hostOf(url: string): string {
  const withoutScheme = url.slice('https://'.length);
  const end = withoutScheme.search(/[/?#]/);
  const authority = end === -1 ? withoutScheme : withoutScheme.slice(0, end);
  // 去 userinfo（https://user:pass@host/），只留 host[:port]
  const at = authority.lastIndexOf('@');
  const hostAndPort = at === -1 ? authority : authority.slice(at + 1);
  if (hostAndPort.startsWith('[')) {
    // IPv6 字面量：正文图几乎不会用，直接判为不安全
    return '';
  }
  const colon = hostAndPort.indexOf(':');
  const host = colon === -1 ? hostAndPort : hostAndPort.slice(0, colon);
  return host.toLowerCase();
}

/**
 * 判断一个 `src` 是否可以作为正文内嵌图加载。
 *
 * 返回 false 时调用方应当**丢弃**该节点：不渲染、不请求，也不回退到
 * 渲染库的默认图片渲染器（回退等于让所有检查失效）。
 *
 * 规则：
 * - 只允许 `https://`；`http:` / `data:` / `file:` / `javascript:` 全部拒绝
 * - URL 内不得出现空白或控制字符（防 `https://evil\nx` 换行走私）
 * - 主机名必须含点，排除 `localhost` 这类单段名
 * - 排除裸 IPv4 / IPv6 字面量、`.local` 等内网专用后缀
 */
export function isSafeInlineImageUrl(src: unknown): src is string {
  if (typeof src !== 'string') {
    return false;
  }
  const url = src.trim();
  if (!url || url.length > MAX_IMAGE_URL_LENGTH) {
    return false;
  }
  if (ILLEGAL_URL_CHARS.test(url)) {
    return false;
  }
  if (!/^https:\/\//i.test(url)) {
    return false;
  }
  const host = hostOf(url);
  if (!host || !host.includes('.') || host === 'localhost') {
    return false;
  }
  if (IPV4_LITERAL.test(host)) {
    return false;
  }
  if (PRIVATE_HOST_SUFFIXES.some(suffix => host.endsWith(suffix))) {
    return false;
  }
  return true;
}
