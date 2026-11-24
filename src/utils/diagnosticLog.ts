/**
 * 诊断日志（面向用户的 Bug 反馈用）。
 *
 * 安全原则（改动前先读）：
 *   1. **白名单生成**：报告元数据只来自 `collectMeta()` 写死的几项，
 *      绝不 dump store / env / 请求对象 / 设备唯一标识。
 *   2. **只收错误**：仅捕获 console.error / console.warn 与未捕获 JS 异常，
 *      不采集聊天内容、模型输入输出、用户文件。
 *   3. **强制净化**：URL / 域名 / IP / 路径 / 令牌 / 密钥 / UUID / 邮箱 /
 *      手机号 / 超长串在生成报告时一律替换为占位符（`redact()`）。
 *   4. **不落盘**：仅内存环形缓冲，退出即清空，用户可手动清空。
 *   5. **绝不失败**：`buildDiagnosticReport()` 内部兜底，任何异常都返回
 *      一份最小可用报告，不允许出现「提取不了」。
 */

import {Platform} from 'react-native';

export type DiagLevel = 'error' | 'warn';

export interface DiagEntry {
  t: number;
  level: DiagLevel;
  msg: string;
}

const MAX_ENTRIES = 300;
const MAX_LINE_CHARS = 800;
const MAX_REPORT_CHARS = 80000;
const TIMELINE_LIMIT = 60;

const buffer: DiagEntry[] = [];

let installed = false;
let captureStartedAt = 0;
let droppedCount = 0;

/** 占位符（集中定义，一眼看清哪些东西被抹掉） */
const REDACTED = {
  url: '[链接已隐藏]',
  domain: '[域名已隐藏]',
  ip: '[IP已隐藏]',
  path: '[路径已隐藏]',
  token: '[令牌已隐藏]',
  secret: '[密钥已隐藏]',
  id: '[标识已隐藏]',
  email: '[邮箱已隐藏]',
  phone: '[手机号已隐藏]',
  long: '[长串已隐藏]',
} as const;

/**
 * 净化规则。顺序重要：
 *   控制字符 → URL（带斜杠，必须先处理）→ 域名 → IP → 令牌 → 路径 → 通用长串。
 */
const RULES: Array<[RegExp, string]> = [
  // ANSI 颜色控制符
  // eslint-disable-next-line no-control-regex
  [/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, ''],
  // 链接（含 query 中的 token / 签名）
  [/\b(?:https?|ftp|ws|wss):\/\/[^\s"'<>，。）]+/gi, REDACTED.url],
  // 邮箱 / 手机号必须早于「裸域名」，否则只会抹掉域名、留下用户名
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, REDACTED.email],
  [/\b(?:\+?86[- ]?)?1[3-9]\d{9}\b/g, REDACTED.phone],
  // 裸域名
  [/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|cn|net|org|io|dev|app|host|co|me|xyz|top|cc|info|tech|site|cloud|run)\b/gi, REDACTED.domain],
  // IPv4（含端口）
  [/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b/g, REDACTED.ip],
  // JWT
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, REDACTED.token],
  // Bearer / Basic 认证信息
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED.token}`],
  // 常见密钥前缀
  [/\b(?:sk|pk|ak|rk|api|key|token|secret)[-_][A-Za-z0-9]{10,}\b/gi, REDACTED.secret],
  // key=value / key: value / JSON "key":"value" 形式的敏感字段
  // 保留键名与引号，值整体替换，输出形如 `"apiKey": [密钥已隐藏]`
  [/(["']?)(access[_-]?key|api[_-]?key|apikey|app[_-]?key|secret|client[_-]?secret|token|refresh[_-]?token|password|passwd|pwd|authorization|signature|cookie|session[_-]?id)\1\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;)}\]]+)/gi, `$1$2$1: ${REDACTED.secret}`],
  // Windows 绝对路径
  [/\b[A-Za-z]:\\(?:[^\\\s"'<>]+\\)*[^\\\s"'<>]*/g, REDACTED.path],
  // Unix 绝对路径（至少两级）
  [/(?:\/(?:[\w.@+-]+)){2,}\/?/g, REDACTED.path],
  // file:// / content:// 资源地址
  [/\b(?:file|content):\/\/\S+/gi, REDACTED.path],
  // UUID
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, REDACTED.id],
  // 超长连续串（哈希 / base64 / 模型 token 片段）
  [/\b[A-Za-z0-9_+/=-]{32,}\b/g, REDACTED.long],
  // 长数字串（设备编号 / 订单号 / 毫秒级 ID）
  [/\b\d{15,}\b/g, REDACTED.id],
];

/** 对单段文本做净化。导出便于单测。 */
export function redact(input: string): string {
  let out = String(input ?? '');
  for (const [re, rep] of RULES) {
    out = out.replace(re, rep);
  }
  out = out.replace(/[ \t]{2,}/g, ' ').trim();
  if (out.length > MAX_LINE_CHARS) {
    out = out.slice(0, MAX_LINE_CHARS) + '…';
  }
  return out;
}

function push(level: DiagLevel, args: unknown[]) {
  try {
    const msg = redact(args.map(argToString).join(' '));
    if (!msg) {
      return;
    }
    buffer.push({t: Date.now(), level, msg});
    if (buffer.length > MAX_ENTRIES) {
      droppedCount += buffer.length - MAX_ENTRIES;
      buffer.splice(0, buffer.length - MAX_ENTRIES);
    }
  } catch {
    // 日志自身绝不抛错，避免影响业务
  }
}

function argToString(value: unknown): string {
  if (value === null || value === undefined) {
    return String(value);
  }
  // 跨 JS/native 边界的错误对象可能不是 Error 实例
  const maybeError = value as {name?: unknown; message?: unknown; stack?: unknown};
  if (
    value instanceof Error ||
    (typeof maybeError?.stack === 'string' &&
      typeof maybeError?.message === 'string')
  ) {
    const name = String(maybeError.name ?? 'Error');
    const message = String(maybeError.message ?? '');
    const stackLines = String(maybeError.stack ?? '')
      .split('\n')
      .filter(line => line.trim().startsWith('at ') || /^\s*at\s/.test(line))
      .slice(0, 6)
      .join('\n');
    return `${name}: ${message}${stackLines ? `\n${stackLines}` : ''}`;
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'object') {
    try {
      const json = JSON.stringify(value, (_k, v) => {
        if (typeof v === 'string' && v.length > 300) {
          return `${v.slice(0, 300)}…`;
        }
        return v;
      });
      return json.length > 1000 ? `${json.slice(0, 1000)}…` : json;
    } catch {
      return '[对象]';
    }
  }
  return String(value);
}

/**
 * 安装日志捕获。幂等，重复调用无副作用。必须在 App 启动早期调用一次。
 */
export function installDiagnosticCapture(): void {
  if (installed) {
    return;
  }
  installed = true;
  captureStartedAt = Date.now();

  const originalError = console.error;
  const originalWarn = console.warn;

  console.error = (...args: unknown[]) => {
    push('error', args);
    originalError.apply(console, args as never);
  };
  console.warn = (...args: unknown[]) => {
    push('warn', args);
    originalWarn.apply(console, args as never);
  };

  // 未捕获 JS 异常：记录后交还默认处理器（不吞异常，行为不变）
  try {
    const errorUtils = (
      global as unknown as {
        ErrorUtils?: {
          getGlobalHandler?: () => (e: Error, isFatal?: boolean) => void;
          setGlobalHandler?: (h: (e: Error, isFatal?: boolean) => void) => void;
        };
      }
    ).ErrorUtils;
    if (errorUtils?.getGlobalHandler && errorUtils?.setGlobalHandler) {
      const prev = errorUtils.getGlobalHandler();
      errorUtils.setGlobalHandler((error, isFatal) => {
        push('error', [`[未捕获异常${isFatal ? '·致命' : ''}]`, error]);
        if (prev) {
          prev(error, isFatal);
        }
      });
    }
  } catch {
    // 拿不到 ErrorUtils 就只保留 console 捕获
  }

  // 未处理的 Promise 拒绝（部分 RN/Hermes 版本支持）
  try {
    const g = global as unknown as {
      onunhandledrejection?: (e: unknown) => void;
    };
    const prevRejection = g.onunhandledrejection;
    g.onunhandledrejection = (e: unknown) => {
      push('error', [
        '[未处理的 Promise 拒绝]',
        (e as {reason?: unknown})?.reason ?? e,
      ]);
      if (prevRejection) {
        prevRejection(e);
      }
    };
  } catch {
    // ignore
  }
}

export function clearDiagnosticLog(): void {
  buffer.length = 0;
  droppedCount = 0;
}

export function getDiagnosticEntries(): ReadonlyArray<DiagEntry> {
  return buffer;
}

/** 上报元数据：固定白名单。新增字段前确认不含设备/密钥信息。 */
function collectMeta(): string[] {
  let appVersion = '未知';
  let buildNumber = '未知';
  try {
    // 延迟 require：避免极早期原生模块未就绪时报错
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const DeviceInfo = require('react-native-device-info');
    appVersion = String(DeviceInfo.getVersion?.() ?? '未知');
    buildNumber = String(DeviceInfo.getBuildNumber?.() ?? '未知');
  } catch {
    // ignore
  }

  return [
    `- 应用版本: ${appVersion} (build ${buildNumber})`,
    `- 平台: ${Platform.OS} ${String(Platform.Version ?? '')}`.trim(),
  ];
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function timeOf(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(
    d.getSeconds(),
  )}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function durationText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) {
    return `${s} 秒`;
  }
  const m = Math.floor(s / 60);
  const rest = s % 60;
  if (m < 60) {
    return `${m} 分 ${rest} 秒`;
  }
  return `${Math.floor(m / 60)} 时 ${m % 60} 分`;
}

/** 抽取堆栈帧（已净化过的文本） */
function framesOf(msg: string): string[] {
  return msg
    .split('\n')
    .filter(line => /^\s*at\s/.test(line))
    .slice(0, 5);
}

/** 错误签名：首行 + 抹掉数字/十六进制，用于合并同类错误 */
function signatureOf(msg: string): string {
  const firstLine = msg.split('\n')[0] ?? '';
  return firstLine
    .replace(/0x[0-9a-f]+/gi, '#')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

interface ErrorGroup {
  sig: string;
  count: number;
  first: number;
  last: number;
  sample: string;
  frames: string[];
}

function groupErrors(entries: DiagEntry[]): ErrorGroup[] {
  const map = new Map<string, ErrorGroup>();
  for (const e of entries) {
    if (e.level !== 'error') {
      continue;
    }
    const sig = signatureOf(e.msg);
    const existing = map.get(sig);
    if (existing) {
      existing.count += 1;
      existing.last = e.t;
      // 保留信息量最大（最长）的一条作为样本
      if (e.msg.length > existing.sample.length) {
        existing.sample = e.msg;
        existing.frames = framesOf(e.msg);
      }
    } else {
      map.set(sig, {
        sig,
        count: 1,
        first: e.t,
        last: e.t,
        sample: e.msg,
        frames: framesOf(e.msg),
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

function buildBody(): string {
  // 兜底：任何入口调用时若尚未安装捕获，立即安装（幂等），
  // 避免报告里出现「采集未启动」这种看似提取失败的结论。
  if (!installed) {
    installDiagnosticCapture();
  }

  const entries = buffer.slice();
  const errors = entries.filter(e => e.level === 'error');
  const warnings = entries.length - errors.length;
  const groups = groupErrors(entries);
  const lastError = errors.length ? errors[errors.length - 1].t : 0;

  const now = new Date();
  const startedAt = captureStartedAt || now.getTime();

  const lines: string[] = [];
  lines.push('# OnDevice Kit 诊断报告');
  lines.push(
    `生成时间: ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
      now.getDate(),
    )} ${timeOf(now.getTime())}`,
  );
  lines.push(
    `采集状态: ${installed ? '运行中' : '未启动'}，已运行 ${durationText(
      now.getTime() - startedAt,
    )}，缓冲区 ${entries.length}/${MAX_ENTRIES} 条` +
      (droppedCount > 0 ? `（较早的 ${droppedCount} 条已滚动丢弃）` : ''),
  );
  lines.push('');
  lines.push('## 环境');
  lines.push(...collectMeta());
  lines.push(`- 界面风格: ${String((global as any)?.__diagTheme ?? '未知')}`);
  lines.push('');
  lines.push('## 概览');
  lines.push(`- 总条目: ${entries.length}`);
  lines.push(`- 错误: ${errors.length} / 警告: ${warnings}`);
  lines.push(`- 同类错误签名: ${groups.length}`);
  lines.push(
    `- 最近一次错误: ${lastError ? timeOf(lastError) : '本次会话未出现'}`,
  );
  lines.push('');
  lines.push('## 错误分组（按出现次数降序，优先看第 1 组的堆栈首帧）');

  if (groups.length === 0) {
    lines.push('（本段为空：本次会话没有捕获到错误级日志）');
  } else {
    groups.forEach((g, i) => {
      lines.push('');
      lines.push(
        `### [${i + 1}] ×${g.count}  首次 ${timeOf(g.first)}  最近 ${timeOf(
          g.last,
        )}`,
      );
      lines.push(g.sample);
    });
  }

  lines.push('');
  lines.push(`## 完整时间线（旧 → 新，最多 ${TIMELINE_LIMIT} 条）`);
  if (entries.length === 0) {
    lines.push('（本次会话未捕获到错误或警告）');
    lines.push(
      '提示: 若问题可以复现，请先复现一次，再回到本页点「生成报告」；',
    );
    lines.push(
      '若仍为空，说明该问题没有经过 JS 错误通道，请连同操作步骤一起反馈。',
    );
  } else {
    const start = Math.max(0, entries.length - TIMELINE_LIMIT);
    for (const e of entries.slice(start)) {
      const tag = e.level === 'error' ? 'E' : 'W';
      lines.push(`[${timeOf(e.t)}][${tag}] ${e.msg}`);
    }
  }

  lines.push('');
  lines.push('## 说明');
  lines.push(
    '- 本报告仅含版本、平台、界面风格与错误摘要，不含账号、聊天内容、文件、网络地址或密钥。',
  );
  lines.push('- 链接、域名、IP、路径、令牌等已自动替换为占位符，不影响复现。');

  let text = lines.join('\n');
  if (text.length > MAX_REPORT_CHARS) {
    text = `${text.slice(0, MAX_REPORT_CHARS)}\n…（内容过长已截断）`;
  }
  return text;
}

/**
 * 生成纯文本报告。任何内部异常都会退化为最小报告，绝不抛错、绝不返回空串。
 */
export function buildDiagnosticReport(): string {
  try {
    return buildBody();
  } catch (error) {
    try {
      return [
        '# OnDevice Kit 诊断报告',
        `生成时间: ${new Date().toISOString()}`,
        '',
        '报告生成时发生异常，已降级为最小报告。',
        `异常信息: ${redact(String((error as Error)?.message ?? error))}`,
        `缓冲条目: ${buffer.length}`,
      ].join('\n');
    } catch {
      return '# OnDevice Kit 诊断报告\n报告生成失败，请重启应用后重试。';
    }
  }
}

/** 供 UI 层写入非敏感的环境信息（如界面风格），只接受短字符串 */
export function setDiagnosticContext(key: 'theme', value: string): void {
  if (!key || typeof value !== 'string') {
    return;
  }
  try {
    // 只允许极短白名单值，避免被塞入任意内容
    (global as any).__diagTheme = redact(value).slice(0, 24);
  } catch {
    // ignore
  }
}
