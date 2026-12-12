/**
 * 已安装应用复验：启动安装后的 Asoar.exe → 新建项目 → 画布/图层检查 → 导出 HTML。
 *
 * 做法：以 --remote-debugging-port 启动安装目录里的 exe（不在被安全策略加固的源码树内），
 * 用 Chrome DevTools Protocol 驱动真实渲染进程。这样验证的是“用户安装后拿到的那个包”，
 * 而不是源码目录里跑的 Electron。
 *
 * 前置：先运行 Asoar-Setup-<version>-x64.exe /S 完成安装。
 * 用法：npm run verify:installed
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const EXE =
  process.env.ASOAR_EXE ||
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Asoar', 'Asoar.exe');
const PORT = Number(process.env.ASOAR_CDP_PORT || 9333);
const ROOT = path.join(import.meta.dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!fs.existsSync(EXE)) {
  console.error(`未找到已安装的 Asoar：${EXE}\n请先运行 release\\Asoar-Setup-0.1.0-x64.exe /S`);
  process.exit(2);
}

const proc = spawn(EXE, [`--remote-debugging-port=${PORT}`, '--remote-allow-origins=*'], {
  detached: false,
  stdio: 'ignore',
});

async function targets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return res.json();
}

let target = null;
for (let i = 0; i < 80; i += 1) {
  try {
    const list = await targets();
    target = list.find((t) => t.type === 'page');
    if (target) break;
  } catch {
    /* 应用还没监听调试端口 */
  }
  await sleep(250);
}
if (!target) {
  proc.kill();
  console.error('启动后 20s 内没有拿到调试页面');
  process.exit(3);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});

let msgId = 0;
const pending = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression, awaitPromise = false) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
};

await send('Runtime.enable');
await send('Page.enable');

const clickText = (text, exact = true) =>
  evaluate(
    `(() => { const b = [...document.querySelectorAll('button')].find((el) => ${
      exact ? `el.textContent.trim() === ${JSON.stringify(text)}` : `el.textContent.includes(${JSON.stringify(text)})`
    }); if (!b) return false; b.click(); return true; })()`,
  );

// 等工作区渲染
let ready = false;
for (let i = 0; i < 40; i += 1) {
  ready = await evaluate(`!!document.querySelector('.ws-hero, .editor-shell, .ws-top')`);
  if (ready) break;
  await sleep(250);
}
await sleep(500);

const title = await evaluate('document.title');
const workspace = await evaluate(`(() => ({
  hero: !!document.querySelector('.ws-hero'),
  recent: document.querySelectorAll('.file-card').length,
  buttons: [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter(Boolean).slice(0, 12),
}))()`);

const created1 = await clickText('新建原型');
await sleep(600);
const picked = await clickText('含持仓总览', false);
await sleep(300);
await evaluate(
  `(() => { const i = document.querySelector('input[placeholder="未命名原型"]'); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, '安装包验收项目'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`,
);
const created2 = await clickText('创建原型');
await sleep(3000);

const editor = await evaluate(`(() => {
  if (!window.__asor) return null;
  const s = window.__asor.store;
  return {
    pages: s.doc.pages.length,
    frames: s.pageFrames().length,
    boxes: document.querySelectorAll('.as-frame-box').length,
    texts: document.querySelectorAll('.as-text-node').length,
    name: s.doc.name,
  };
})()`);

const exported = await evaluate(`(() => {
  const html = window.__asor.exportHtml();
  return {
    bytes: new TextEncoder().encode(html).length,
    frames: (html.match(/class="asr-frame[ "]/g) || []).length,
    remote: /https?:\\/\\//i.test(html),
    hasRuntime: html.includes('asr-frame'),
  };
})()`);

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.mkdirSync(path.join(ROOT, '.verify'), { recursive: true });
if (shot.result?.data) fs.writeFileSync(path.join(ROOT, '.verify', 'installed.png'), Buffer.from(shot.result.data, 'base64'));

const ok =
  ready && created1 && picked && created2 &&
  editor && editor.name === '安装包验收项目' && editor.pages === 1 && editor.frames === 3 && editor.boxes === 3 &&
  exported && exported.frames === 3 && exported.bytes > 30000 && !exported.remote;

const result = { ok, exe: EXE, title, workspace, created1, picked, created2, editor, exported, shot: 'installed.png' };
console.log(JSON.stringify(result, null, 2));
fs.writeFileSync(path.join(ROOT, '.verify', 'installed-verify.json'), JSON.stringify(result, null, 2));

try {
  ws.close();
} catch {}
proc.kill();
setTimeout(() => process.exit(ok ? 0 : 1), 300);
