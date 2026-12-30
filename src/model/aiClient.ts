/**
 * 第二十四轮：编辑器内 AI 助手的模型客户端（OpenAI 兼容 `/chat/completions`）。
 *
 * 为什么走主进程：生产壳的 CSP 是 `connect-src 'self'`，渲染进程直连外部接口会被拦。
 * Electron 下由 preload 暴露的 `window.asr.aiChat` 转主进程 fetch；纯浏览器预览时退回原生 fetch。
 * 这一层只负责「发消息 → 拿文本」，不解析 ops、不碰文档。
 */
import type { AIConfig } from './settings';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type AIChatResult =
  | { ok: true; content: string }
  | { ok: false; error: string; status?: number };

export function aiConfigured(cfg: Partial<AIConfig> | null | undefined): boolean {
  return !!(cfg && cfg.baseUrl && cfg.model && cfg.apiKey);
}

export function aiEndpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

/** 从各家不同的错误体里挖一句人能看懂的说明。 */
function errorTextOf(status: number, raw: string): string {
  let detail = '';
  try {
    const j = JSON.parse(raw) as { error?: { message?: string } | string; message?: string; msg?: string };
    if (typeof j.error === 'string') detail = j.error;
    else if (j.error && typeof j.error.message === 'string') detail = j.error.message;
    else if (typeof j.message === 'string') detail = j.message;
    else if (typeof j.msg === 'string') detail = j.msg;
  } catch {
    detail = raw.replace(/\s+/g, ' ').slice(0, 200);
  }
  if (status === 401) return `API Key 无效或未授权（401）${detail ? `：${detail}` : ''}`;
  if (status === 404) return `接口地址或模型名不对（404）${detail ? `：${detail}` : ''}`;
  if (status === 429) return `请求太频繁或额度不足（429）${detail ? `：${detail}` : ''}`;
  return `模型接口返回 ${status}${detail ? `：${detail}` : ''}`;
}

function contentOf(json: unknown): string {
  const j = json as {
    choices?: Array<{ message?: { content?: unknown } }>;
    output_text?: unknown;
  };
  const msg = j?.choices?.[0]?.message?.content;
  if (typeof msg === 'string') return msg;
  // 部分兼容实现把 content 返回成片段数组。
  if (Array.isArray(msg)) {
    return msg
      .map((p) => (typeof p === 'string' ? p : typeof (p as { text?: unknown })?.text === 'string' ? (p as { text: string }).text : ''))
      .join('');
  }
  if (typeof j?.output_text === 'string') return j.output_text;
  return '';
}

export async function aiChat(
  cfg: AIConfig,
  messages: ChatMessage[],
  opts: { timeoutMs?: number; temperature?: number; maxTokens?: number } = {},
): Promise<AIChatResult> {
  if (!aiConfigured(cfg)) return { ok: false, error: '还没配置模型（设置 → AI 服务）' };
  const url = aiEndpoint(cfg.baseUrl);
  const body = JSON.stringify({
    model: cfg.model,
    messages,
    temperature: opts.temperature ?? 0.2,
    stream: false,
    ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
  });
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${cfg.apiKey}`,
  };
  const timeoutMs = opts.timeoutMs ?? 90_000;

  try {
    if (window.asr?.aiChat) {
      const res = await window.asr.aiChat({ url, headers, body, timeoutMs });
      if (!res.ok) return { ok: false, error: res.error || '请求失败' };
      if (res.status < 200 || res.status >= 300) return { ok: false, error: errorTextOf(res.status, res.text), status: res.status };
      let json: unknown;
      try {
        json = JSON.parse(res.text);
      } catch {
        return { ok: false, error: '模型接口返回的不是 JSON，检查 Base URL 是否填对' };
      }
      return { ok: true, content: contentOf(json) };
    }
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method: 'POST', headers, body, signal: ac.signal });
      const raw = await res.text();
      if (!res.ok) return { ok: false, error: errorTextOf(res.status, raw), status: res.status };
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return { ok: false, error: '模型接口返回的不是 JSON，检查 Base URL 是否填对' };
      }
      return { ok: true, content: contentOf(json) };
    } finally {
      window.clearTimeout(timer);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort/i.test(msg)) return { ok: false, error: '模型响应超时，稍后再试' };
    return { ok: false, error: `连不上模型接口：${msg}` };
  }
}

/** 设置里的「测试连接」：发一句最短的 ping，能拿到任意回复就算连通。 */
export async function testAIConnection(cfg: AIConfig): Promise<AIChatResult> {
  return aiChat(cfg, [{ role: 'user', content: 'ping，只回复 OK' }], { timeoutMs: 20_000, maxTokens: 8 });
}