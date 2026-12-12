/**
 * 编辑器 UI/交互复验（Electron + 生产构建 asr:// 协议）
 *
 * 为什么不用浏览器：窗口处于后台/最小化时 Chromium 会暂停 rAF，
 * CanvasKit 的画布不会出帧、DOM 内容层也不会同步，无法验证画布表现。
 * 这里用真实 Electron 窗口（可见、不节流）驱动同一套生产构建，既能截图也能发可信输入事件。
 *
 * 覆盖：新建移动模板项目 → 三帧/文本层定位 → Ctrl+滚轮缩放 → 中键平移
 *      → 原型模式连线标签 → 预览（iframe 内 3 帧、可点击热区）→ 截图。
 */
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

async function serve(request) {
  const url = new URL(request.url);
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.normalize(path.join(RENDERER_DIR, p));
  if (!file.startsWith(RENDERER_DIR)) return new Response('Forbidden', { status: 403 });
  try {
    const data = await fs.promises.readFile(file);
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' },
    });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  protocol.handle(APP_SCHEME, serve);
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#F4F6FA',
    show: true,
    skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  const js = (code) => win.webContents.executeJavaScript(code);
  // 捕获 rAF 里的未捕获异常：画布绘制/内容层同步都在 rAF 内，一旦抛错会静默中断，
  // 表现为“画布空白、DOM 内容层不出现”，必须把它们打印出来才能定位。
  await js(
    `(() => { window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(((e.error && e.error.stack) || e.message) + ' @' + e.filename + ':' + e.lineno)); window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej:' + String(e.reason) + '|' + ((e.reason && e.reason.stack) || ''))); return true; })()`,
  );
  const shot = async (name) => {
    const png = await win.webContents.capturePage();
    fs.writeFileSync(path.join(ROOT, '.verify', name), png.toPNG());
    return name;
  };

  await sleep(2500); // 等 CanvasKit wasm 初始化 + 首帧

  // 1) 新建移动模板项目
  const clickText = (text) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`);
  const created1 = await clickText('新建原型');
  await sleep(500);
  const pickedTemplate = await js(
    `(() => { const b = [...document.querySelectorAll('button')].find((el) => el.textContent.includes('含持仓总览')); if (!b) return false; b.click(); return true; })()`,
  );
  await sleep(300);
  await js(
    `(() => { const i = document.querySelector('input[placeholder="未命名原型"]'); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, 'Asoar 验证项目'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`,
  );
  const created2 = await clickText('创建原型');
  await sleep(2600);

  const baseline = await js(`(() => {
    const boxes = [...document.querySelectorAll('.as-frame-box')].map((b) => b.style.left + ',' + b.style.top);
    const t = [...document.querySelectorAll('.as-text-node')].slice(0, 3).map((n) => ({ text: (n.textContent || '').slice(0, 10), left: n.style.left, top: n.style.top }));
    const hud = document.querySelector('.hud-zoom');
    return { frames: boxes.length, boxes, texts: t.length, textTotal: document.querySelectorAll('.as-text-node').length, sample: t, zoom: hud ? hud.textContent : null, errs: window.__errs || [], body: document.body.innerText.slice(-120) };
  })()`);
  const shotEditor = await shot('editor-canvas.png');

  // 2) Ctrl+滚轮缩放：用可信输入事件，模拟真实用户手势
  win.webContents.debugger.attach('1.3');
  const stage = await js(`(() => { const r = document.querySelector('.as-stage').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  const cx = stage.x + stage.w / 2;
  const cy = stage.y + stage.h / 2;
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: -240, modifiers: 2,
  });
  await sleep(400);
  const zoomAfter = await js(`document.querySelector('.hud-zoom') ? document.querySelector('.hud-zoom').textContent : null`);

  // 3) 中键拖拽平移：内容层的 transform 应变化
  const beforePan = await js(`document.querySelector('.as-content-world').style.transform`);
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'middle', buttons: 4, clickCount: 1 });
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx + 120, y: cy + 80, button: 'middle', buttons: 4 });
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx + 120, y: cy + 80, button: 'middle', buttons: 0, clickCount: 1 });
  await sleep(300);
  const afterPan = await js(`document.querySelector('.as-content-world').style.transform`);

  // 4) 原型模式：3 条连线的标签
  const modeProto = await clickText('原型');
  await sleep(600);
  const linkLabels = await js(`[...document.querySelectorAll('.as-link-label')].map((e) => e.textContent)`);
  const shotProto = await shot('editor-prototype.png');

  // 5) 预览：iframe 内 3 帧 + 点击热区切换
  await clickText('设计');
  await sleep(300);
  const openedPreview = await clickText('预览');
  await sleep(1400);
  // 预览 iframe 带 sandbox="allow-scripts"（无 same-origin），父页面拿不到 contentDocument，
  // 因此改为验证「iframe 已挂载 + srcDoc 内容 + postMessage 导航回传」这条链路。
  const preview = await js(`(() => {
    const f = document.querySelector('iframe.pv-frame');
    const count = document.querySelector('.pv-count');
    return { ok: !!f, sandbox: f ? f.getAttribute('sandbox') : null, srcdoc: f ? (f.getAttribute('srcdoc') || '').length : 0, count: count ? count.textContent : null };
  })()`);
  await js(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); return true; })()`);
  await sleep(900);
  const previewAfter = await js(`document.querySelector('.pv-count') ? document.querySelector('.pv-count').textContent : null`);
  const shotPreview = await shot('editor-preview.png');

  const result = {
    ok:
      created1 && pickedTemplate && created2 &&
      baseline.frames === 3 &&
      baseline.boxes.join('|') === '0px,0px|520px,0px|1040px,0px' &&
      baseline.textTotal >= 30 &&
      baseline.errs.length === 0 &&
      zoomAfter !== baseline.zoom &&
      beforePan !== afterPan &&
      linkLabels.length === 3 &&
      openedPreview && preview.ok && preview.srcdoc > 5000 && String(previewAfter || '').trim().startsWith('02'),
    steps: { created1, pickedTemplate, created2 },
    baseline,
    zoom: { before: baseline.zoom, after: zoomAfter },
    pan: { before: beforePan, after: afterPan },
    prototype: { modeClicked: modeProto, linkLabels },
    preview: { opened: openedPreview, ...preview, afterId: previewAfter },
    shots: [shotEditor, shotProto, shotPreview],
  };
  console.log(JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(ROOT, '.verify', 'editor-verify.json'), JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
