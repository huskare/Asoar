import readline from 'node:readline';
import { Session } from '../cli/core/session';
import { AsrError, toAsrError } from '../cli/core/errors';
import { SERVER_INSTRUCTIONS } from './authoring';
import { callTool, promptGet, promptList, readResource, resourceList, toolList, type McpCtx } from './tools';
import { APP_VERSION } from '../shared/version';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2024-11-05'];
const SERVER_INFO = { name: 'asoard', title: 'Asoar', version: APP_VERSION };

export interface McpOptions {
  workspace: string;
  doc?: string;
  readOnly?: boolean;
}

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const CAPS = {
  tools: { listChanged: false },
  resources: { subscribe: false, listChanged: false },
  prompts: { listChanged: false },
  logging: {},
};

/** 写一行合法 JSON-RPC；日志一律走 stderr，stdout 只允许协议消息。 */
function send(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function ok(id: string | number | null | undefined, result: unknown): void {
  send({ jsonrpc: '2.0', id: id ?? null, result });
}

function fail(id: string | number | null | undefined, code: number, message: string, data?: unknown): void {
  send({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });
}

export function startMcpServer(opts: McpOptions): void {
  const ctx: McpCtx = { workspace: opts.workspace, doc: null, readOnly: !!opts.readOnly, session: null };
  if (opts.doc) {
    try {
      ctx.session = Session.open(opts.workspace, opts.doc, !!opts.readOnly);
      ctx.doc = opts.doc;
    } catch (err) {
      process.stderr.write(`[asoard] 预打开失败：${(err as Error).message}\n`);
    }
  }
  const cancelled = new Set<string | number>();

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line: string) => {
    const text = line.trim();
    if (!text) return;
    let req: RpcRequest;
    try {
      req = JSON.parse(text) as RpcRequest;
    } catch {
      fail(null, -32700, 'Parse error');
      return;
    }
    if (!req.method) return;
    if (req.id === undefined) {
      // 通知：只处理取消
      if (req.method === 'notifications/cancelled') {
        const rid = (req.params?.requestId ?? '') as string | number;
        if (rid) cancelled.add(rid);
      }
      return;
    }
    const id = req.id;
    try {
      const result = dispatch(req.method, req.params ?? {});
      const key = id as string | number;
      if (cancelled.has(key)) {
        cancelled.delete(key);
        return;
      }
      ok(id, result);
    } catch (err) {
      const e = toAsrError(err);
      const rpcCode = (err as { rpcCode?: number }).rpcCode;
      const code = rpcCode ?? (e.code === 'E_ARGS' || e.code === 'E_VALIDATE' ? -32602 : e.code === 'E_INTERNAL' ? -32603 : -32000);
      fail(id, code, e.message, e.toJSON());
    }
  });
  rl.on('close', () => process.exit(0));

  function dispatch(method: string, params: Record<string, unknown>): unknown {
    switch (method) {
      case 'server/discover':
        return { protocolVersion: MODERN, supportedVersions: [MODERN, ...LEGACY], capabilities: CAPS, serverInfo: SERVER_INFO, instructions: SERVER_INSTRUCTIONS };
      case 'initialize':
        return { protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : LEGACY[1], capabilities: CAPS, serverInfo: SERVER_INFO, instructions: SERVER_INSTRUCTIONS };
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: toolList(), ttlMs: 600_000 };
      case 'tools/call': {
        const name = String(params.name ?? '');
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        if (!toolList().some((t) => t.name === name)) {
          throw new AsrError('E_ARGS', `未知工具：${name}`);
        }
        // 工具执行失败按 MCP 约定走 result.isError，协议层只报未知方法/未知工具。
        try {
          const res = callTool(ctx, name, args);
          return {
            content: [{ type: 'text', text: res.text }],
            structuredContent: res.structured,
            ...(res.isError ? { isError: true } : {}),
          };
        } catch (err) {
          const e = toAsrError(err);
          return {
            content: [{ type: 'text', text: e.message }],
            structuredContent: { ok: false, ...e.toJSON() },
            isError: true,
          };
        }
      }
      case 'resources/list':
        return { resources: resourceList(ctx) };
      case 'resources/read': {
        const uri = String(params.uri ?? '');
        return { contents: [readResource(ctx, uri)] };
      }
      case 'prompts/list':
        return { prompts: promptList() };
      case 'prompts/get': {
        const name = String(params.name ?? '');
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const p = promptGet(name, args);
        return {
          description: p.description,
          messages: p.messages.map((m) => ({ role: m.role, content: m.content })),
        };
      }
      case 'logging/setLevel':
        return {};
      default:
        throw Object.assign(new AsrError('E_ARGS', `未实现的方法：${method}`), { rpcCode: -32601 });
    }
  }
}



