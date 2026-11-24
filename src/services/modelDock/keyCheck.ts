/**
 * BYOK 密钥自检 —— 「保存即校验」。
 *
 * 起因：密钥输入框是 `secureTextEntry`（密码态），用户看不见自己粘了什么；
 * `saveKey` 又只做 `trim()`，去不掉混进来的其它字符。结果是「看起来已绑定、
 * 实际每次都 401」，而且现象和「Key 过期」完全一样，极难自查。
 *
 * 所以保存时做两层检查：
 *   1) `inspectKeyShape` —— 纯本地、零成本、同步返回，抓形态类错误
 *      （多/少字符、混入空格、缺分隔点）。智谱的 Key 是
 *      `{32 位十六进制}.{16 位以上字母数字}`，前段长度是硬指标：
 *      多一位少一位都能立刻指出来。
 *   2) `verifyKey` —— 拿该厂家的第一个模型发一次 `max_tokens` 极小的真实请求，
 *      直接看服务端认不认。这一步才能区分「形态对但已被删除」。
 *
 * 两层都不阻塞保存：Key 先落盘（不丢数据），校验结果作为提示展示。
 */

import {findEngine} from './registry';

export type KeyCheckLevel = 'ok' | 'warn' | 'error';

export interface KeyShapeResult {
  level: KeyCheckLevel;
  /** 给用户看的一句话。 */
  message: string;
}

/**
 * 本地形态检查（同步、零成本）。
 *
 * - `error`：明显不可能成功的值（空 / 含空白 / 含不可见字符）→ 调用方应拒绝保存。
 * - `warn` ：形态可疑但服务端仍可能认（长度不对、缺分隔符）→ 照常保存，提示核对。
 * - `ok`   ：形态正常。
 */
export function inspectKeyShape(engineId: string, raw: string): KeyShapeResult {
  const key = raw.trim();

  if (!key) {
    return {level: 'error', message: 'Key 为空'};
  }

  // 空白：最常见的粘贴事故（从网页复制时带进了换行或空格）
  const ws = key.search(/\s/);
  if (ws >= 0) {
    return {
      level: 'error',
      message: `第 ${ws + 1} 位混入了空格或换行，请删掉后再保存`,
    };
  }

  // 不可见字符：全角空格、零宽字符、制表符等
  const invisible = key.search(/[^\x20-\x7e]/);
  if (invisible >= 0) {
    return {
      level: 'error',
      message: `第 ${invisible + 1} 位含不可见字符（复制时带进来的），请重新复制`,
    };
  }

  // 智谱：{32 位 hex}.{16 位以上字母数字}
  if (engineId.startsWith('zhipu')) {
    const m = key.match(/^([0-9a-fA-F]+)\.([A-Za-z0-9]+)$/);
    if (!m) {
      return {
        level: 'warn',
        message: key.includes('.')
          ? '形态异常：应为「32 位 + 点 + 16 位以上」，中间不要有其它符号'
          : '缺少中间的「.」分隔符，可能没复制完整',
      };
    }
    const [, head, tail] = m;
    if (head.length !== 32) {
      const diff = head.length - 32;
      return {
        level: 'warn',
        message:
          diff > 0
            ? `点号前多出 ${diff} 个字符（应为 32 位，当前 ${head.length} 位）——开头多半混进了多余字符`
            : `点号前少了 ${-diff} 个字符（应为 32 位，当前 ${head.length} 位）——可能没复制完整`,
      };
    }
    if (tail.length < 16) {
      return {
        level: 'warn',
        message: `点号后只有 ${tail.length} 位（通常 16 位以上），可能没复制完整`,
      };
    }
  }

  return {level: 'ok', message: `${key.length} 字符`};
}

export interface KeyVerifyResult {
  ok: boolean;
  /** HTTP 状态码；网络失败为 0。 */
  status: number;
  message: string;
  ms: number;
}

/** 把各厂家的错误响应翻译成「该怎么办」。 */
function explain(status: number, body: string, engineId: string): string {
  let code = '';
  let msg = '';
  try {
    const j = JSON.parse(body);
    code = j?.error?.code !== undefined ? String(j.error.code) : '';
    msg = j?.error?.message || j?.message || j?.error || '';
  } catch {
    msg = body.slice(0, 120);
  }
  msg = String(msg).slice(0, 120);

  if (status === 401 || status === 403) {
    // 智谱的三种 401 含义不同，分开说才可行动
    if (engineId.startsWith('zhipu') && code === '1000') {
      return '服务端不认这个 Key（code 1000）——多为复制时多/少了字符，请重新复制整串';
    }
    if (engineId.startsWith('zhipu') && code === '401') {
      return '令牌为空或已过期，请重新创建一枚';
    }
    return `鉴权失败（${status}）：${msg || 'Key 无效或无该模型权限'}`;
  }
  if (status === 429) return '限流或额度用尽——Key 本身有效，但当前不可用';
  if (status === 404) return `接口或模型不存在（404）：${msg}`;
  if (status >= 500) return `厂家服务端异常（${status}），稍后再试`;
  return `校验失败（${status}）：${msg || '未知错误'}`;
}

/**
 * 真实试调：用该厂家的第一个模型发一次极小的对话请求。
 *
 * 只为了确认「鉴权能不能过」，不关心回复内容，`max_tokens` 压到 8。
 * 超时默认 10s —— 手机网络下再长就不如让用户自己判断了。
 */
export async function verifyKey(
  engineId: string,
  raw: string,
  timeoutMs = 10000,
): Promise<KeyVerifyResult> {
  const key = raw.trim();
  const engine = findEngine(engineId);
  if (!engine) {
    return {ok: false, status: 0, message: '未找到该厂家的接入配置', ms: 0};
  }

  const model = engine.models[0]?.modelName || engine.modelName;
  const url = `${engine.baseUrl}/chat/completions`;
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        messages: [{role: 'user', content: 'hi'}],
        max_tokens: 8,
        stream: false,
      }),
      signal: ac.signal,
    });
    const text = await res.text();
    const ms = Date.now() - t0;
    clearTimeout(timer);

    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        message: `可用（${ms}ms，已用 ${model} 试调）`,
        ms,
      };
    }
    return {
      ok: false,
      status: res.status,
      message: explain(res.status, text, engineId),
      ms,
    };
  } catch (e: any) {
    clearTimeout(timer);
    const ms = Date.now() - t0;
    const aborted = e?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      message: aborted
        ? `校验超时（${Math.round(timeoutMs / 1000)}s）——网络不通或该厂家不可直连`
        : `网络错误：${String(e?.message || e).slice(0, 80)}`,
      ms,
    };
  }
}
