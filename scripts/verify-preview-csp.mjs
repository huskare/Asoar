/**
 * 预览 CSP 回归验证（第十四轮）。
 *
 * 为什么单独做一个脚本：这个缺陷只在**打包壳**里出现 —— dev 模式不注入 CSP，
 * 预览里那份导出的内联运行时脚本照常执行，怎么点都是好的。
 * 所以这里必须用「生产 CSP + srcdoc iframe」的真实链路来验：
 *
 *   以 --remote-debugging-port 启动构建产物 dist-electron/main.cjs（不带 VITE_DEV_SERVER_URL
 *   → 走生产分支，注入 APP_CSP），用 CDP 驱动真实渲染进程：
 *   打开工程 → 点预览 → 断言 iframe 上报 ready、骨架消失、无 CSP 拦截。
 *
 * 用独立的 APPDATA 起一份档案副本，避免和正在使用的 Asoar 抢单实例锁。
 * 用法：npm run verify:preview:csp
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.join(import.meta.dirname, '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = Number(process.env.ASOAR_CDP_PORT || 9345);
const OUT = path.join(ROOT, '.verify', 'preview-csp');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

/* 档案副本：只带 localStorage（工程与最近列表都在里面），其余缓存不带，启动更干净。
   注意：Windows 上 Electron 走系统 Known Folder，不认 APPDATA 环境变量，必须用
   --user-data-dir 指定一个独立档案，否则会和正在使用的 Asoar 抢单实例锁
   （process_singleton_win.cc: Lock file can not be created）而静默退出。 */
const profileDir = path.join(OUT, 'profile');
const srcProfile = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Asoar');
fs.mkdirSync(profileDir, { recursive: true });
for (const dir of ['Local Storage', 'Session Storage']) {
  const from = path.join(srcProfile, dir);
  if (fs.existsSync(from)) fs.cpSync(from, path.join(profileDir, dir), { recursive: true });
}

const problems = [];
const log = (...m) => console.log(...m);

const proc = spawn(
  ELECTRON,
  [
    `--remote-debugging-port=${PORT}`,
    '--remote-allow-origins=*',
    '--no-sandbox',
    // 自动化环境里窗口常被判定为被遮挡，Chromium 会暂停 rAF / 节流定时器；
    // 这三个开关让渲染与计时保持前台节奏，测的才是用户真正看到的那条路径。
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    `--user-data-dir=${profileDir}`,
    path.join(ROOT, 'dist-electron', 'main.cjs'),
  ],
  { cwd: ROOT, stdio: 'ignore' },
);

async function findTarget() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url));
      if (page) return page;
    } catch {
      /* 还没开始监听调试端口 */
    }
    await sleep(200);
  }
  return null;
}

const target = await findTarget();
if (!target) {
  proc.kill();
  console.error('启动后 20s 内没有拿到渲染页面');
  process.exit(3);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});

let seq = 0;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
    return;
  }
  // 收集 CSP 拦截与运行时异常：这两个是本次回归的核心信号。
  if (msg.method === 'Log.entryAdded' && msg.params?.entry) {
    const e = msg.params.entry;
    if (e.level === 'error') consoleErrors.push(e.text);
  }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
    const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (text) consoleErrors.push(text);
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(msg.params?.exceptionDetails?.text || 'exception');
  }
};

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = (seq += 1);
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

const evaluate = async (expression) => {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'evaluate 失败');
  return res.result?.value;
};

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await sleep(2500);

/* 1) 打开一份真实工程：优先「继续编辑」，没有就新建一个原型。 */
const opened = await evaluate(`(() => {
  const btns = [...document.querySelectorAll('button')];
  const pick = (t) => btns.find((b) => (b.textContent || '').trim().includes(t));
  const resume = pick('继续编辑');
  if (resume) { resume.click(); return 'resume'; }
  const create = pick('新建原型');
  if (create) { create.click(); return 'create'; }
  const card = document.querySelector('[data-project-card], .ws-card');
  if (card) { card.click(); return 'card'; }
  return 'none';
})()`);
await sleep(2500);
if (opened === 'create') {
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim().includes('创建原型'));
    if (b) b.click();
    return !!b;
  })()`);
  await sleep(2500);
}
log('打开工程方式:', opened, '标题:', await evaluate('document.title'));

/* 2) 打开预览。先在父层挂一个消息收集器：沙箱 iframe 是不透明源，外部读不到它的 DOM，
   只能靠运行时自己 postMessage 出来的 ready / nav 来判断「脚本真的跑了」。 */
await evaluate(`(() => {
  window.__asrMsgs = [];
  window.__asrT0 = 0;
  window.addEventListener('message', (e) => {
    const d = e.data || {};
    if (typeof d.asr === 'string') window.__asrMsgs.push({ asr: d.asr, index: d.index ?? null, total: d.total ?? null, t: Date.now() - window.__asrT0 });
  });
  return true;
})()`);

const openedPreview = await evaluate(`(() => {
  const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === '预览');
  if (!b) return false;
  window.__asrT0 = Date.now();
  b.click();
  return true;
})()`);
if (!openedPreview) problems.push('找不到预览按钮');
await sleep(800);

/* 3) 等 ready：这是修复生效的直接判据。 */
let state = null;
for (let i = 0; i < 40; i += 1) {
  state = await evaluate(`(() => {
    const f = document.querySelector('iframe.pv-frame');
    const skel = document.querySelector('[data-pv-skeleton]');
    return {
      hasFrame: !!f,
      frameClass: f ? f.className : null,
      hasSkeleton: !!skel,
      skeletonText: skel ? (skel.textContent || '').trim().slice(0, 40) : null,
    };
  })()`);
  if (state.hasFrame && /\\bready\\b/.test(state.frameClass || '')) break;
  await sleep(250);
}
log('预览状态:', JSON.stringify(state));

if (!state?.hasFrame) problems.push('预览里没有 iframe');
else if (!/\bready\b/.test(state.frameClass || '')) problems.push(`iframe 未进入 ready（${state.frameClass}）`);
if (state?.hasSkeleton) problems.push(`骨架仍在：${state.skeletonText}`);

/* 4) 运行时自己发回的消息：ready 只可能由产物的内联脚本发出，
   所以「收到 ready」本身就等于「CSP 没拦、运行时在跑」。nav 顺带证明首帧已上屏。 */
const msgs = await evaluate('window.__asrMsgs || []');
const readyMsg = msgs.find((m) => m.asr === 'ready');
const navMsg = msgs.find((m) => m.asr === 'nav');
log('运行时消息:', JSON.stringify(msgs.slice(0, 6)));
if (!readyMsg) problems.push('运行时没有上报 ready（内联脚本仍未执行）');
else if (readyMsg.t > 3000) problems.push(`ready 来得太慢：${readyMsg.t}ms`);
else log(`ready 用时 ${readyMsg.t}ms，首帧 ${navMsg ? navMsg.index + 1 : '?'}/${navMsg ? navMsg.total : '?'}`);
if (!navMsg) problems.push('运行时没有上报首帧 nav');

const cspErrors = consoleErrors.filter((t) => /Content Security Policy|CSP|Refused to execute|unsafe-inline/i.test(t));
if (cspErrors.length) problems.push(`仍有 CSP 拦截：${cspErrors[0].slice(0, 160)}`);

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(OUT, 'preview.png'), Buffer.from(shot.data, 'base64'));

ws.close();
proc.kill();
await sleep(400);

if (problems.length) {
  console.error('\n✗ 预览 CSP 回归未通过：');
  for (const p of problems) console.error('  -', p);
  if (consoleErrors.length) {
    console.error('  控制台错误（前 3 条）：');
    for (const e of consoleErrors.slice(0, 3)) console.error('    ·', e.slice(0, 200));
  }
  process.exit(1);
}
console.log('\n✓ 打包壳预览：iframe ready、骨架已撤、无 CSP 拦截');
console.log('  截图：', path.relative(ROOT, path.join(OUT, 'preview.png')));
process.exit(0);