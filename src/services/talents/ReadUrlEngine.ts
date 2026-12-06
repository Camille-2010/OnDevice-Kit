import {TalentEngine, TalentResult, ToolDefinition} from './types';
import type {SearchAccess} from './searchAccess';
import type {PageContent} from '../search/types';
import {budgetPage} from '../search/searchBudget';
import {wrapUntrusted} from './untrustedContent';
import {isReadUrlAllowed} from './readUrlAllowlist';

/**
 * Reject non-http(s) schemes and embedded credentials so a malicious page
 * can't steer a later read at an exfiltration target or non-web resource.
 *
 * 2026-11-11 审计补强:同时拒绝内网/环回目标(SSRF 防护)——read_url 是
 * 用户手机发起的请求,内网地址(路由器/IoT/局域网服务)与环回端口
 * 不应是模型的抓取目标。只拦明文内网形态;域名解析到内网 IP 的
 * 情形(DNS rebinding)由抓取层处理成本过高,作为已知边界记录。
 */
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '[::1]',
  '[0:0:0:0:0:0:0:1]',
  'metadata.google.internal',
]);

const isPrivateOrLoopbackHost = (hostname: string): boolean => {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.has(h)) {
    return true;
  }
  // IPv4 私有/环回/链路本地段
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 10 || a === 127 || (a === 192 && b === 168) || a === 0) {
      return true;
    }
    if (a === 172 && b >= 16 && b <= 31) {
      return true;
    }
    if (a === 169 && b === 254) {
      return true;
    }
  }
  return false;
};

const isAllowedReadUrl = (raw: string): boolean => {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.hostname.length === 0) {
    return false;
  }
  return !isPrivateOrLoopbackHost(parsed.hostname);
};

export class ReadUrlEngine implements TalentEngine {
  readonly name = 'read_url';
  readonly recommendedContextTokens = 1200;

  constructor(private access: SearchAccess) {}

  async execute(args: Record<string, any>): Promise<TalentResult> {
    const url = typeof args.url === 'string' ? args.url.trim() : '';
    if (!url) {
      return {
        type: 'error',
        summary: 'read_url: missing or empty "url" argument',
        errorMessage: 'url argument is required and must be a non-empty string',
      };
    }

    if (!isAllowedReadUrl(url)) {
      const summary = 'read_url: only http(s) URLs are allowed';
      return {type: 'error', summary, errorMessage: summary};
    }

    if (!this.access.canSearch()) {
      const provider = this.access.getActiveProvider();
      return {
        type: 'error',
        summary: `read_url: ${provider.id} not enabled`,
        errorMessage: `Internet search is not enabled. Accept the disclosure and set an API key for ${provider.id} in Settings → Internet Search.`,
      };
    }

    // Exfiltration guard: only URLs from this conversation's web_search
    // results or the user's own messages may be fetched.
    if (!isReadUrlAllowed(url)) {
      const summary =
        'read_url: this URL is not from a web_search result or a user message in this conversation. Copy the URL exactly as the user wrote it or as shown in web_search results, or run web_search first.';
      return {type: 'error', summary, errorMessage: summary};
    }

    // Fetch the canonical URL, not the raw argument: allowlist matching
    // ignores fragments, so a smuggled `#data` must never reach a provider
    // that transmits the URL verbatim (Exa sends it in a JSON body).
    const canonical = new URL(url);
    canonical.hash = '';
    const targetUrl = canonical.toString();

    const provider = this.access.getActiveProvider();

    let page: PageContent;
    try {
      page = provider.read
        ? await provider.read(targetUrl)
        : await this.access.readWithDefaultReader(targetUrl);
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      return {
        type: 'error',
        summary: `read_url: ${errMsg}`,
        errorMessage: errMsg,
      };
    }

    const bounded = budgetPage(page, this.recommendedContextTokens);
    if (__DEV__) {
      console.log('[read_url]', {
        url: targetUrl,
        provider: provider.read ? provider.id : 'default-reader',
        textLength: bounded.text.length,
      });
    }
    if (!bounded.text) {
      const summary = `read_url: no readable content at ${targetUrl}`;
      return {type: 'error', summary, errorMessage: summary};
    }

    const header = bounded.title ? `${bounded.title}\n${targetUrl}` : targetUrl;
    return {
      type: 'text',
      summary: wrapUntrusted(`${header}\n\n${bounded.text}`),
    };
  }

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: 'read_url',
        description:
          'Fetch the full text of one web page. Use this directly when the user gives you a URL to read — no search needed first. Also use it after web_search when a snippet mentions the answer but does not fully contain it. Pass the exact URL as the user wrote it or as shown in a web_search result. Do not invent URLs.',
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description:
                "Exact URL from the user's message or a web_search result.",
            },
          },
          required: ['url'],
        },
      },
    };
  }
}
