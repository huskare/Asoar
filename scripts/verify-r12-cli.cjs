// 第十二轮 A 组验收：文件级读写 / 路径安全 / 锁 / 审计 / CLI 门面（真跑 dist-electron/asoard.cjs）
// 用法：node scripts/verify-r12-cli.cjs
// 退出码：0 全绿 / 1 有失败
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'dist-electron', 'asoard.cjs');
const WS = path.join(ROOT, '.verify', 'r12', 'verify-cli');
const RESULT = [];
const check = (name, pass, detail) => {
  RESULT.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};

function run(args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: WS,
    encoding: 'utf8',
    timeout: 180_000,
    env: { ...process.env, ASOAR_ROOT: ROOT, ...env },
  });
  const pick = (s) => {
    const lines = String(s || '').trim().split('\n').filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        /* 继续往前找 */
      }
    }
    return null;
  };
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: pick(r.stdout), err: pick(r.stderr) };
}

fs.rmSync(WS, { recursive: true, force: true });
fs.mkdirSync(path.join(WS, 'proto'), { recursive: true });

// A01 新建：信封字段齐全
{
  const r = run(['new', 'proto/demo.as', '--name', '演示', '--json']);
  const env = JSON.parse(fs.readFileSync(path.join(WS, 'proto/demo.as'), 'utf8'));
  check(
    'A01 new 写 .as',
    r.status === 0 && env.kind === 'asoar.project' && env.schemaVersion === '1.0.0' && !!env.id && env.meta?.appVersion,
    { status: r.status, kind: env.kind, schemaVersion: env.schemaVersion, appVersion: env.meta?.appVersion },
  );
}

// A02 扩展名守卫
{
  const r = run(['new', 'proto/x.txt', '--json']);
  check('A02 非 .as 后缀拒绝', r.status === 1 && (r.err?.code === 'E_PATH' || r.err?.code === 'E_VALIDATE'), r.err || r.stdout.trim());
}

// A03 目录逃逸守卫
{
  const r = run(['new', '../escape.as', '--json']);
  check('A03 ../ 逃逸拒绝', r.status === 1 && r.err?.code === 'E_PATH', r.err || r.stdout.trim());
}

// A04 重复新建冲突
{
  const r = run(['new', 'proto/demo.as', '--json']);
  check('A04 重复 new → E_CONFLICT', r.status === 1 && r.err?.code === 'E_CONFLICT', r.err?.code || r.stdout.trim());
}

// A04b 旧 .asr.json 不允许 undo 直接覆盖
{
  const current = JSON.parse(fs.readFileSync(path.join(WS, 'proto/demo.as'), 'utf8'));
  const { kind, ...doc } = current;
  fs.writeFileSync(
    path.join(WS, 'proto/legacy.asr.json'),
    `${JSON.stringify({ format: 'asoard', schemaVersion: 2, doc }, null, 2)}\n`,
    'utf8',
  );
  const r = run(['undo', 'proto/legacy.asr.json', '--json']);
  check('A04b 旧格式 undo 拒绝', r.status === 1 && r.err?.code === 'E_VALIDATE', r.err?.code || r.stdout.trim());
}

// B01 plan 一次性生成 + 门禁
const plan = {
  doc: 'proto/demo.as',
  ops: [
    { op: 'frame.add', name: '首页', w: 390, h: 844, bg: '#F7F8FB' },
    { op: 'text.set', frame: '$0', x: 24, y: 96, w: 320, text: '对账单', size: 22, autoH: true },
    { op: 'preset.insert', frame: '$0', preset: 'btn-primary', at: [24, 620], patch: { text: '开始对账' } },
    { op: 'frame.clone', from: '$0', name: '详情' },
    { op: 'link.add', node: '$1', action: 'navigate', to: '$3', transition: 'push' },
  ],
};
fs.writeFileSync(path.join(WS, 'plan.json'), JSON.stringify(plan, null, 2));
{
  const r = run(['run', 'plan.json', '--json']);
  check('B01 run 5 条 op', r.status === 0 && r.json?.ops === 5 && r.json?.saved === true, r.json || r.err);
}

// B02 门禁（8 项，0 阻断）
{
  const r = run(['gate', 'proto/demo.as', '--json']);
  const blocked = Array.isArray(r.json) ? r.json.filter((i) => !i.pass && i.severity !== 'warn').length : -1;
  check('B02 gate 全绿', r.status === 0 && Array.isArray(r.json) && r.json.length >= 6 && blocked === 0, { status: r.status, total: r.json?.length, blocked });
}

// B03 导出 HTML 字节口径稳定
{
  const r1 = run(['export', 'proto/demo.as', '--html', 'out/a.html', '--json']);
  const h1 = fs.existsSync(path.join(WS, 'out/a.html')) ? crypto.createHash('sha256').update(fs.readFileSync(path.join(WS, 'out/a.html'))).digest('hex') : '';
  const r2 = run(['export', 'proto/demo.as', '--html', 'out/b.html', '--json']);
  const h2 = fs.existsSync(path.join(WS, 'out/b.html')) ? crypto.createHash('sha256').update(fs.readFileSync(path.join(WS, 'out/b.html'))).digest('hex') : '';
  check('B03 导出两次字节一致', r1.status === 0 && r2.status === 0 && h1 === h2 && h1.length === 64, { h1: h1.slice(0, 12), h2: h2.slice(0, 12), bytes: r1.json?.bytes });
}

// B04 离屏截图非空白文件
{
  const r = run(['shot', 'out/a.html', '--png', 'out/a.png', '--w', '390', '--h', '844', '--json']);
  const p = path.join(WS, 'out/a.png');
  const size = fs.existsSync(p) ? fs.statSync(p).size : 0;
  const buf = size ? fs.readFileSync(p) : Buffer.alloc(0);
  const isPng = buf.length > 8 && buf.slice(1, 4).toString() === 'PNG';
  check('B04 PNG 自检', r.status === 0 && size > 5_000 && isPng, { status: r.status, size, isPng });
}

// A05 inspect 只读查询
{
  const r = run(['inspect', 'proto/demo.as', '--json']);
  const frames = r.json?.pages?.reduce((n, p) => n + p.frames.length, 0) ?? -1;
  check('A05 inspect 结构', r.status === 0 && frames === 2 && r.json?.doc?.nodes > 3, { frames, nodes: r.json?.doc?.nodes, problems: r.json?.problems?.length });
}

// A06 锁：持锁时写入被拒
{
  fs.writeFileSync(path.join(WS, 'proto/demo.as.lock'), JSON.stringify({ pid: 1, at: Date.now() }));
  const r = run(['run', 'plan.json', '--json']);
  fs.rmSync(path.join(WS, 'proto/demo.as.lock'), { force: true });
  check('A06 并发锁 E_LOCK', r.status === 1 && r.err?.code === 'E_LOCK', r.err?.code || r.stdout.trim().slice(-120));
}

// A07 原子写：无 .tmp 残留
{
  const leftovers = fs.readdirSync(path.join(WS, 'proto')).filter((f) => f.includes('.tmp'));
  check('A07 原子写无残留', leftovers.length === 0, leftovers);
}

// A08 审计日志
{
  const log = path.join(WS, '.asoard', 'audit.jsonl');
  const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
  check('A08 审计日志', lines.length >= 2 && lines.every((l) => JSON.parse(l).op === 'save'), { lines: lines.length });
}

// B05 undo
{
  const r = run(['undo', 'proto/demo.as', '--json']);
  check('B05 undo', r.status === 0 && r.json?.undone === 1, r.json || r.err);
}

// B06 list
{
  const r = run(['list', '--json']);
  const hit = Array.isArray(r.json) ? r.json.find((d) => d.file === 'proto/demo.as') : null;
  check('B06 list 列出文档', r.status === 0 && !!hit && hit.frames >= 1, hit || r.json);
}

const failed = RESULT.filter((r) => !r.pass);
console.log(`\n${RESULT.length - failed.length}/${RESULT.length} 通过`);
if (failed.length) console.log(`失败：${failed.map((f) => f.name).join('、')}`);
process.exit(failed.length ? 1 : 0);


