/**
 * Parser for the `pocketpal://hub/run` deep link.
 *
 * This is the single parse/validate site for the hub/run route. Both delivery
 * paths (iOS native emitter, Android prod Linking) call it on a raw URL string.
 * It does not extend DeepLinkService.parseURL.
 *
 * Only `repo_id` is load-bearing: it gates acceptance and drives resolution.
 * `filename` is optional and never gates acceptance — the landing sheet lists
 * the full repo and the user picks a file; the parsed value is kept only for
 * future attribution use.
 */

export interface HubRunRequest {
  repoId: string; // "author/model"
  filename: string | undefined; // optional; kept for attribution, not load-bearing
  source: string | undefined; // optional attribution tag, e.g. "hf"
}

// Hugging Face repo-id grammar: exactly `org/name`, each segment limited to
// safe chars. Rejects path-traversal and unsafe input at parse time.
const REPO_ID_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** Attribution tags are short opaque tokens; anything else is discarded. */
const SOURCE_RE = /^[A-Za-z0-9._-]{1,32}$/;

/**
 * 深链是外部可控输入（任何 App / 浏览器都能拉起），所以附加字段也必须有界：
 * 无上限的 filename 可以被塞进几十 KB 的文本，进了日志或被拼进路径都麻烦。
 * 这里是「有界 + 去控制字符 + 去分隔符」，不是白名单——文件名允许中文和空格。
 */
const MAX_FILENAME_LEN = 256;

const sanitiseFilename = (raw: string): string | undefined => {
  const cleaned = raw
    // 控制字符（含换行/null）一律去掉，避免日志注入与路径截断
    .replace(/[\u0000-\u001f\u007f]/g, '')
    // 路径分隔符不允许出现：本字段只为归因保留，不应携带目录信息
    .replace(/[\\/]/g, '')
    .trim();
  if (!cleaned) {
    return undefined;
  }
  return cleaned.slice(0, MAX_FILENAME_LEN);
};

const isValidRepoId = (value: string): boolean => {
  if (!REPO_ID_RE.test(value)) {
    return false;
  }
  // Reject dot-only segments (`.`, `..`) that survive the char class but are
  // path-traversal.
  return value.split('/').every(seg => seg !== '.' && seg !== '..');
};

/**
 * True only for the exact `pocketpal://hub/run` route (host=hub, path=run),
 * regardless of query payload. Gates the delivery paths so non-hub URLs and
 * unknown hub paths are ignored silently; a malformed `hub/run` payload still
 * reaches the handler (and alerts). Never throws.
 */
export const isHubLink = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'hub' && parsed.pathname.replace(/^\/+/, '') === 'run'
    );
  } catch {
    return false;
  }
};

/**
 * Parses and validates a `pocketpal://hub/run?repo_id=…&filename=…&source=…`
 * URL. Returns a HubRunRequest on success, or null on any failure (unknown
 * host/path, missing or malformed `repo_id`). A missing or non-`.gguf`
 * `filename` is a normal success — it is trimmed and stored if present, else
 * left undefined. Never throws, never mutates state.
 */
export const parseHubRunURL = (url: string): HubRunRequest | null => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.hostname !== 'hub') {
    return null;
  }

  const path = parsed.pathname.replace(/^\/+/, '');
  if (path !== 'run') {
    return null;
  }

  const repoId = (parsed.searchParams.get('repo_id') || '').trim();
  if (!repoId || !isValidRepoId(repoId)) {
    return null;
  }

  const filename = sanitiseFilename(
    parsed.searchParams.get('filename') || '',
  );

  const rawSource = (parsed.searchParams.get('source') || '').trim();
  const source = SOURCE_RE.test(rawSource) ? rawSource : undefined;

  return {repoId, filename, source};
};
