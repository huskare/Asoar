// 第十二轮 B 组验收：MCP stdio 服务器（双协议 / 工具面 / 资源 / 提示 / 只读）
// 用法：node scripts/verify-r12-mcp.cjs
// 退出码：0 全绿 / 1 有失败
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const PKG_VERSION = require(path.join(ROOT, 'package.json')).version;
const CLI = path.join(ROOT, 'dist-electron', 'asoard.cjs');
const WS = path.join(ROOT, '.verify', 'r12', 'verify-mcp');
const RESULT = [];
const check = (name, pass, detail) => {
  RESULT.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};

function startMcp(extra = []) {
  const child = spawn(process.execPath, [CLI, 'mcp', '--workspace', WS, ...extra], {
    cwd: WS,
    env: { ...process.env, ASOAR_ROOT: ROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const waiters = new Map();
  let nextId = 1;
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += String(d);
  });
  child.stdout.on('data', (d) => {
    buf += String(d);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id != null && waiters.has(msg.id)) {
        waiters.get(msg.id)(msg);
        waiters.delete(msg.id);
      }
    }
  });
  const rpc = (method, params) => {
    const id = nextId++;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ timeout: true }), 30_000);
      waiters.set(id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });
  };
  const notify = (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  return { child, rpc, notify, stderrOf: () => stderr };
}

const textOf = (res) => res?.result?.content?.map((c) => c.text).join('\n') ?? '';
const toolCall = (mcp, name, args) => mcp.rpc('tools/call', { name, arguments: args });

async function main() {
  fs.rmSync(WS, { recursive: true, force: true });
  fs.mkdirSync(path.join(WS, 'proto'), { recursive: true });
  spawnSync(process.execPath, [CLI, 'new', 'proto/ro.as', '--workspace', WS], { encoding: 'utf8' });

  const mcp = startMcp();

  // M01 server/discover：新协议版本 + 回退清单
  const disc = await mcp.rpc('server/discover', {});
  check(
    'M01 discover 协议',
    disc.result?.protocolVersion === '2026-07-28' && Array.isArray(disc.result?.supportedVersions) && disc.result.supportedVersions.includes('2025-11-25'),
    { version: disc.result?.protocolVersion, supported: disc.result?.supportedVersions },
  );

  // M02 legacy initialize 回退
  const init = await mcp.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify', version: '1' } });
  check(
    'M02 initialize 兼容',
    init.result?.protocolVersion === '2025-06-18' &&
      init.result?.serverInfo?.name === 'asoard' &&
      init.result?.serverInfo?.version === PKG_VERSION,
    init.result?.serverInfo,
  );

  // M03 tools/list：17 个（第二十九轮 + asr_find；第三十一轮 + asr_diff / asr_undo），全部带 outputSchema
  const tl = await mcp.rpc('tools/list', {});
  const tools = tl.result?.tools ?? [];
  const withOut = tools.filter((t) => t.outputSchema && t.inputSchema);
  check('M03 17 工具 + outputSchema', tools.length === 17 && withOut.length === 17 && tl.result?.ttlMs > 0 && tools.some((t) => t.name === 'asr_find') && tools.some((t) => t.name === 'asr_diff') && tools.some((t) => t.name === 'asr_undo'), { count: tools.length, withSchema: withOut.length });

  // M04 resources：含 AI 作者规范（markdown）；read schema/op 拿到 16 种 op
  const rl = await mcp.rpc('resources/list', {});
  const rd = await mcp.rpc('resources/read', { uri: 'asr://schema/op' });
  const rg = await mcp.rpc('resources/read', { uri: 'asr://guide/authoring' });
  let ops = [];
  try {
    ops = JSON.parse(rd.result?.contents?.[0]?.text ?? '{}').ops ?? [];
  } catch {
    /* 保持空 */
  }
  const guideText = rg.result?.contents?.[0]?.text ?? '';
  check(
    'M04 资源与 op 规范',
    (rl.result?.resources?.length ?? 0) === 7 &&
      rl.result.resources.some((r) => r.uri === 'asr://guide/authoring') &&
      rl.result.resources.some((r) => r.uri === 'asr://guide/short') &&
      rg.result?.contents?.[0]?.mimeType === 'text/markdown' &&
      guideText.length > 5000 &&
      ops.length >= 16,
    { resources: rl.result?.resources?.length, ops: ops.length, guide: guideText.length },
  );

  // M05 prompts：含 authoring-guide；build-flow 带需求占位与规范指引
  const pl = await mcp.rpc('prompts/list', {});
  const pg = await mcp.rpc('prompts/get', { name: 'build-flow', arguments: { 需求: '报销审批' } });
  check(
    'M05 prompts',
    (pl.result?.prompts?.length ?? 0) === 4 &&
      pl.result.prompts.some((p) => p.name === 'authoring-guide') &&
      /报销审批/.test(pg.result?.messages?.[0]?.content?.text ?? '') &&
      /asr:\/\/guide\/authoring/.test(pg.result?.messages?.[0]?.content?.text ?? ''),
    { count: pl.result?.prompts?.length },
  );

  // M06 新建文档 + status
  const created = await toolCall(mcp, 'asr_doc', { action: 'new', path: 'proto/mcp.as', name: 'MCP 演示' });
  const status = await toolCall(mcp, 'asr_doc', { action: 'status' });
  check('M06 建文档', created.result?.structuredContent?.ok === true && status.result?.structuredContent?.frames === 1, created.result?.structuredContent);

  // M07 asr_batch 原子事务 + 门禁
  const batch = await toolCall(mcp, 'asr_batch', {
    label: 'MCP 批量',
    ops: [
      { op: 'frame.add', name: '首页', w: 390, h: 844, bg: '#F7F8FB' },
      { op: 'text.set', frame: '$0', x: 24, y: 96, w: 320, text: '报销单', size: 22, autoH: true },
      { op: 'preset.insert', frame: '$0', preset: 'btn-primary', at: [24, 620], patch: { text: '提交' } },
    ],
  });
  const gate = await toolCall(mcp, 'asr_gate', {});
  check(
    'M07 批量 + 门禁',
    batch.result?.structuredContent?.results?.length === 3 && gate.result?.structuredContent?.ok === true,
    { ops: batch.result?.structuredContent?.results?.length, gate: gate.result?.structuredContent?.total },
  );

  // M08 导出 HTML（字节数达标）
  const exp = await toolCall(mcp, 'asr_export', { html: 'out/mcp.html' });
  const htmlPath = path.join(WS, 'out/mcp.html');
  const bytes = fs.existsSync(htmlPath) ? fs.statSync(htmlPath).size : 0;
  check('M08 导出 HTML', exp.result?.structuredContent?.ok === true && bytes > 20_000, { bytes, reported: exp.result?.structuredContent?.bytes });

  // M09 协议错误：未知方法 -32601 / 未知工具 isError
  const unknownMethod = await mcp.rpc('definitely/not/here', {});
  const unknownTool = await toolCall(mcp, 'asr_nope', {});
  const emptyBatch = await toolCall(mcp, 'asr_batch', { ops: [] });
  check('M09 未知方法/工具', unknownMethod.error?.code === -32601 && unknownTool.error?.code === -32602 && emptyBatch.result?.isError === true, { code: unknownMethod.error?.code, toolCode: unknownTool.error?.code, isError: emptyBatch.result?.isError });

  // 取消通知不应打断后续请求
  mcp.notify('notifications/cancelled', { requestId: 999 });
  const ping = await mcp.rpc('ping', {});
  mcp.child.kill();

  // M10 只读模式拒写
  const ro = startMcp(['--doc', 'proto/ro.as', '--read-only']);
  const write = await toolCall(ro, 'asr_batch', { ops: [{ op: 'frame.add', name: 'X' }] });
  ro.child.kill();
  check(
    'M10 只读拒写',
    ping.result !== undefined && write.result?.isError === true && /只读/.test(write.result?.content?.[0]?.text ?? ''),
    { message: write.result?.content?.[0]?.text },
  );

  const failed = RESULT.filter((r) => !r.pass);
  console.log(`\n${RESULT.length - failed.length}/${RESULT.length} 通过`);
  if (failed.length) console.log(`失败：${failed.map((f) => f.name).join('、')}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('MCP 验收异常：', err);
  process.exit(1);
});


