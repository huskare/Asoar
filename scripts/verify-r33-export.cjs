// 第三十三轮验收：导出位置记忆（export.lastHtml）+ 一键覆盖导出（CLI / MCP）
// 用法：node scripts/verify-r33-export.cjs（需先 npm run build:cli）
// 退出码：0 全绿 / 1 有失败
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const PKG_VERSION = require(path.join(ROOT, 'package.json')).version;
const CLI = path.join(ROOT, 'dist-electron', 'asoard.cjs');
const BASE = path.join(ROOT, '.verify', 'r33');
const WS = path.join(BASE, 'ws');
const OUTSIDE = path.join(BASE, 'outside');
const RESULT = [];
const check = (name, pass, detail) => {
  RESULT.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: WS, encoding: 'utf8' });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
};
const runJson = (args) => {
  const r = run([...args, '--json']);
  let body = null;
  try {
    body = JSON.parse(r.out.trim().split('\n').pop());
  } catch {
    /* 保持 null */
  }
  let error = null;
  try {
    error = JSON.parse(r.err.trim().split('\n').find((l) => l.startsWith('{')) || 'null');
  } catch {
    /* 保持 null */
  }
  return { ...r, body, error };
};
const readDoc = (rel) => JSON.parse(fs.readFileSync(path.join(WS, rel), 'utf8'));
const writeDocRaw = (rel, doc) => fs.writeFileSync(path.join(WS, rel), JSON.stringify(doc), 'utf8');

function startMcp() {
  const child = spawn(process.execPath, [CLI, 'mcp', '--workspace', WS], {
    cwd: WS,
    env: { ...process.env, ASOAR_ROOT: ROOT },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  let nextId = 1;
  const waiters = new Map();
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
  const call = (name, args) => rpc('tools/call', { name, arguments: args });
  return { child, rpc, call };
}

async function main() {
  fs.rmSync(BASE, { recursive: true, force: true });
  fs.mkdirSync(path.join(WS, 'out'), { recursive: true });
  fs.mkdirSync(OUTSIDE, { recursive: true });

  // A. 旧 / 新文件未导出时：无 export 字段（旧 .as 零迁移）
  run(['new', 'demo.as', '--name', '导出记忆验收']);
  const rawNew = fs.readFileSync(path.join(WS, 'demo.as'), 'utf8');
  check('T01 新工程无 export 字段', !/"export"\s*:/.test(rawNew), { bytes: rawNew.length });
  const updatedBefore = readDoc('demo.as').meta.updatedAt;

  // B. --html 导出：写回记录（path/dir/fileName/exportedAt/options/bytes/appVersion）
  await sleep(20);
  const a1 = runJson(['export', 'demo.as', '--html', 'out/a.html']);
  const absA = path.join(WS, 'out', 'a.html');
  const d1 = readDoc('demo.as');
  const r1 = d1.export?.lastHtml;
  check(
    'T02 --html 导出并记账',
    a1.code === 0 &&
      a1.body?.ok === true &&
      a1.body?.recorded?.path === absA &&
      !!r1 &&
      r1.path === absA &&
      r1.dir === path.join(WS, 'out') &&
      r1.fileName === 'a.html' &&
      r1.options?.shell === true &&
      r1.options?.hotspots === true &&
      r1.options?.watermark === false &&
      r1.bytes === fs.statSync(absA).size &&
      r1.appVersion === PKG_VERSION &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(r1.exportedAt),
    { code: a1.code, recorded: a1.body?.recorded, rec: r1 },
  );
  check(
    'T03 记账不改 meta.updatedAt',
    d1.meta.updatedAt === updatedBefore,
    { before: updatedBefore, after: d1.meta.updatedAt },
  );

  // C. gate 仍 14 项且全过（新顶层字段不影响体检）
  const g = runJson(['gate', 'demo.as']);
  const gItems = Array.isArray(g.body) ? g.body : g.body?.items || [];
  check('T04 gate 14 项全过', g.code === 0 && gItems.length === 14 && gItems.every((i) => i.pass), { code: g.code, total: gItems.length });

  // D. --last 覆盖：写回同一路径、刷新 exportedAt、不动其它字段
  const m1 = fs.statSync(absA).mtimeMs;
  const exp1 = r1.exportedAt;
  await sleep(1200);
  const l1 = runJson(['export', 'demo.as', '--last']);
  await sleep(30);
  const d2 = readDoc('demo.as');
  const r2 = d2.export.lastHtml;
  const m2 = fs.statSync(absA).mtimeMs;
  check(
    'T05 --last 覆盖上次位置并刷新记录',
    l1.code === 0 &&
      l1.body?.ok === true &&
      l1.body?.overwritten === true &&
      l1.body?.html === absA &&
      l1.body?.recorded?.path === absA &&
      m2 > m1 &&
      r2.exportedAt > exp1 &&
      r2.path === absA &&
      r2.bytes === fs.statSync(absA).size,
    { code: l1.code, body: l1.body, exp1, exp2: r2.exportedAt },
  );

  // E. --last 显式选项优先并写回记录
  const l2 = runJson(['export', 'demo.as', '--last', '--no-shell']);
  const d3 = readDoc('demo.as');
  check(
    'T06 --last --no-shell 写回选项',
    l2.code === 0 && l2.body?.overwritten === true && d3.export.lastHtml.options.shell === false && d3.export.lastHtml.options.hotspots === true,
    { code: l2.code, options: d3.export.lastHtml?.options, bytes: l2.body?.bytes },
  );

  // F. --last 与 --html 同给 → E_ARGS
  const bad1 = runJson(['export', 'demo.as', '--last', '--html', 'out/x.html']);
  check('T07 --last + --html → E_ARGS', bad1.code !== 0 && bad1.error?.code === 'E_ARGS', { code: bad1.code, error: bad1.error });

  // G. --no-record 不记账；无记录时 --last → E_NOT_FOUND
  run(['new', 'b.as', '--name', '无记录验收']);
  const b1 = runJson(['export', 'b.as', '--html', 'out/b.html', '--no-record']);
  const rawB = fs.readFileSync(path.join(WS, 'b.as'), 'utf8');
  check(
    'T08 --no-record 不写回记录',
    b1.code === 0 && b1.body?.ok === true && b1.body?.recorded === null && !/"export"\s*:/.test(rawB),
    { code: b1.code, recorded: b1.body?.recorded },
  );
  const b2 = runJson(['export', 'b.as', '--last']);
  check(
    'T09 无记录 --last → E_NOT_FOUND + hint',
    b2.code !== 0 && b2.error?.code === 'E_NOT_FOUND' && /--html/.test(b2.error?.detail?.hint || ''),
    b2.error,
  );

  // H. 手写 --html 仍限工作区内（E_PATH）
  const esc = runJson(['export', 'b.as', '--html', '../escape.html']);
  check('T10 --html 越界仍被拦', esc.code !== 0 && (esc.error?.code === 'E_PATH' || esc.error?.code === 'E_VALIDATE'), esc.error);

  // I. --last 是唯一允许写工作区外的出口（模拟 GUI 在别的盘/目录选过保存位置）
  fs.copyFileSync(absA, path.join(OUTSIDE, 'a.html'));
  const dOut = readDoc('demo.as');
  dOut.export.lastHtml.path = path.join(OUTSIDE, 'a.html');
  dOut.export.lastHtml.dir = OUTSIDE;
  dOut.export.lastHtml.fileName = 'a.html';
  writeDocRaw('demo.as', dOut);
  const mOut1 = fs.statSync(path.join(OUTSIDE, 'a.html')).mtimeMs;
  await sleep(50);
  const out1 = runJson(['export', 'demo.as', '--last']);
  const mOut2 = fs.statSync(path.join(OUTSIDE, 'a.html')).mtimeMs;
  check(
    'T11 --last 可覆盖工作区外路径',
    out1.code === 0 && out1.body?.html === path.join(OUTSIDE, 'a.html') && mOut2 > mOut1 && readDoc('demo.as').export.lastHtml.path === path.join(OUTSIDE, 'a.html'),
    { code: out1.code, html: out1.body?.html },
  );

  // J. 上次目录不存在 → E_NOT_FOUND，且不自动建目录
  fs.rmSync(OUTSIDE, { recursive: true, force: true });
  const out2 = runJson(['export', 'demo.as', '--last']);
  check(
    'T12 目录不存在 → E_NOT_FOUND 且不建目录',
    out2.code !== 0 && out2.error?.code === 'E_NOT_FOUND' && !fs.existsSync(OUTSIDE),
    out2.error,
  );

  // K. map：最近导出一行 + JSON lastExport
  const b3 = runJson(['export', 'b.as', '--html', 'out/b2.html']);
  const mapText = run(['map', 'b.as']).out;
  const mapJson = runJson(['map', 'b.as']);
  check(
    'T13 asoard map 显示最近导出',
    b3.code === 0 &&
      /最近导出：/.test(mapText) &&
      mapText.includes(path.join(WS, 'out', 'b2.html')) &&
      mapJson.body?.lastExport?.path === path.join(WS, 'out', 'b2.html'),
    { hasLine: /最近导出：/.test(mapText), lastExport: mapJson.body?.lastExport },
  );

  // L. MCP：asr_export {last:true} / html / record:false / 参数互斥 / 无记录
  const mcp = startMcp();
  const open1 = await mcp.call('asr_doc', { action: 'open', path: 'b.as' });
  const targetB2 = path.join(WS, 'out', 'b2.html');
  const mB1 = fs.statSync(targetB2).mtimeMs;
  await sleep(50);
  const e1 = await mcp.call('asr_export', { last: true });
  const e1s = e1.result?.structuredContent;
  check(
    'T14 MCP asr_export {last:true} 覆盖并记账',
    open1.result?.structuredContent?.ok === true &&
      e1s?.ok === true &&
      e1s?.overwritten === true &&
      e1s?.html === targetB2 &&
      e1s?.recorded?.path === targetB2 &&
      fs.statSync(targetB2).mtimeMs > mB1,
    e1s,
  );
  const e2 = await mcp.call('asr_export', { html: 'out/mcp.html' });
  const e2s = e2.result?.structuredContent;
  const dMcp = readDoc('b.as');
  check(
    'T15 MCP html 导出并记账',
    e2s?.ok === true && e2s?.recorded?.path === path.join(WS, 'out', 'mcp.html') && dMcp.export?.lastHtml?.path === path.join(WS, 'out', 'mcp.html'),
    { e2s, rec: dMcp.export?.lastHtml?.path },
  );
  const e3 = await mcp.call('asr_export', { last: true, html: 'out/x.html' });
  check(
    'T16 MCP last + html → E_ARGS',
    e3.result?.isError === true && /E_ARGS|二选一/.test(JSON.stringify(e3.result)),
    e3.result?.content?.[0]?.text,
  );
  const expBefore = readDoc('b.as').export.lastHtml.exportedAt;
  await sleep(1100);
  const e4 = await mcp.call('asr_export', { last: true, record: false });
  const e4s = e4.result?.structuredContent;
  const dMcp2 = readDoc('b.as');
  check(
    'T17 MCP record:false 不记账',
    e4s?.ok === true && e4s?.overwritten === true && e4s?.recorded === null && dMcp2.export.lastHtml.exportedAt === expBefore,
    { e4s, before: expBefore, after: dMcp2.export.lastHtml.exportedAt },
  );
  run(['new', 'c.as', '--name', '无记录MCP']);
  await mcp.call('asr_doc', { action: 'open', path: 'c.as' });
  const e5 = await mcp.call('asr_export', { last: true });
  check(
    'T18 MCP 无记录 last → E_NOT_FOUND',
    e5.result?.isError === true && /E_NOT_FOUND|导出记录/.test(JSON.stringify(e5.result)),
    e5.result?.content?.[0]?.text,
  );
  mcp.child.kill();

  // M. 兼容：其它命令照常（inspect / find 不受新字段影响）
  const ins = runJson(['inspect', 'demo.as']);
  check('T19 inspect 照常', ins.code === 0 && ins.body?.doc?.frames >= 1, { code: ins.code });

  const failed = RESULT.filter((r) => !r.pass);
  console.log(`\n${RESULT.length - failed.length}/${RESULT.length} 通过`);
  if (failed.length) console.log(`失败：${failed.map((f) => f.name).join('、')}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('R33 验收异常：', err);
  process.exit(1);
});