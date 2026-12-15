// 第十五轮 · 网页页面模式的界面门禁（verify:r15:ui）
// 覆盖：新建模板卡 / 右栏页面开关 / 对齐 / 填充 / 画布不裁剪 / 预览铺满。
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'r15-page');
fs.mkdirSync(OUT, { recursive: true });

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
async function serve(req) {
  const url = new URL(req.url);
  const rel = decodeURIComponent(url.pathname.replace(/^\//, '')) || 'index.html';
  const file = path.join(RENDERER_DIR, rel);
  if (!file.startsWith(RENDERER_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    return new Response('Not Found', { status: 404 });
  }
  return new Response(fs.readFileSync(file), {
    headers: { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' },
  });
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
  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    const text = String(message);
    if (text.includes('Electron Security Warning')) return;
    if (level >= 2) errors.push(text.slice(0, 300));
  });
  const js = (code) => win.webContents.executeJavaScript(code);
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });

  await sleep(1600);

  // 1) 打开新建对话框 → 出现「网页页面」模板
  const opened = await js(`(() => {
    const btn = document.querySelector('[data-ws-new]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  await sleep(700);
  const cards = await js(`Array.from(document.querySelectorAll('.tpl-card')).map((c) => (c.textContent || '').replace(/\\s+/g, ' ').trim())`);
  check('工作台点「新建原型」能打开对话框', opened && cards.length >= 4, cards.length);
  check('模板列表出现「网页页面」', cards.some((t) => t.includes('网页页面')), cards.map((c) => c.slice(0, 12)));

  // 2) 选「网页页面」→ 创建
  const created = await js(`(() => {
    const card = Array.from(document.querySelectorAll('.tpl-card')).find((c) => (c.textContent || '').includes('网页页面'));
    if (!card) return { ok: false, reason: 'card missing' };
    card.click();
    const input = document.querySelector('.dlg-body input.inp.text');
    if (input) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, '页面验收');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const go = Array.from(document.querySelectorAll('button')).find((b) => /创建原型/.test(b.textContent || ''));
    if (!go) return { ok: false, reason: 'create button missing' };
    go.click();
    return { ok: true };
  })()`);
  await sleep(1800);

  const doc = await js(`(() => {
    const s = window.__asor && window.__asor.store;
    if (!s) return { ok: false };
    const f = s.pageFrames()[0];
    return { ok: true, name: s.doc.name, mode: f && f.page && f.page.mode, w: f && f.w, h: f && f.h };
  })()`);
  check('创建后文档是页面模式', created.ok && doc.ok && doc.mode === 'page', { created, doc });
  check('页面高度按内容自动撑开（> 900）', doc.h > 900, doc.h);

  // 3) 右栏：页面开关 / 对齐 / 填充
  await js(`(() => {
    const s = window.__asor.store;
    s.setSelectedLink(null);
    s.setSelection([s.pageFrames()[0].id]);
    return true;
  })()`);
  await sleep(600);
  const text = await js(`document.body.innerText`);
  check('右栏出现「网页页面」开关', /网页页面/.test(text));
  check('右栏出现「页面对齐」', /页面对齐/.test(text));
  check('右栏出现「页面填充」', /页面填充/.test(text));
  const sizeText = await js(`(() => { const el = document.querySelector('[data-page-size]'); return el ? el.value : ''; })()`);
  check('尺寸显示「随内容自动」', /随内容自动/.test(sizeText), sizeText);
  const alignBtns = await js(`document.querySelectorAll('[data-align-page] button').length`);
  check('对齐按钮 2 个（居中 / 左对齐）', alignBtns === 2, alignBtns);

  // 4) 切左对齐
  const left = await js(`(() => {
    const s = window.__asor.store;
    const f = s.pageFrames()[0];
    s.setPageStyle(f.id, { align: 'left' });
    return { align: s.pageFrames()[0].page.align, onCount: document.querySelectorAll('[data-align-page] button.on').length };
  })()`);
  check('左对齐写进模型', left.align === 'left', left);

  // 5) 画布页面帧不裁剪
  const overflow = await js(`(() => {
    const box = document.querySelector('.as-frame-box[data-page="1"]');
    return box ? getComputedStyle(box).overflow : 'missing';
  })()`);
  check('画布页面帧不裁剪内容', overflow === 'visible', overflow);

  // 6) 预览：页面模式
  await js(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => /^\\s*预览\\s*$/.test(b.textContent || ''));
    if (btn) btn.click();
    return true;
  })()`);
  await sleep(2200);
  const pv = await js(`(() => {
    const body = document.querySelector('.pv-body');
    const dev = document.querySelector('.pv-device');
    const zoom = document.querySelector('.pv-zoom');
    return {
      bodyPage: body ? body.className.includes('page') : false,
      devOn: dev ? dev.className.includes('on') : null,
      zoomHidden: zoom ? getComputedStyle(zoom).display === 'none' : null,
      iframe: !!document.querySelector('iframe.pv-frame'),
    };
  })()`);
  check('预览进入页面模式（无点阵底）', pv.bodyPage, pv);
  check('预览不套机型外壳', pv.devOn === false, pv.devOn);
  check('预览隐藏缩放档位', pv.zoomHidden === true, pv.zoomHidden);

  // sandbox 没开 allow-same-origin，iframe 内部不可跨域访问；改为断言 srcdoc 产物本身。
  const iframeState = await js(`(() => {
    const f = document.querySelector('iframe.pv-frame');
    if (!f) return null;
    const doc = f.getAttribute('srcdoc') || '';
    return {
      hasPageMode: doc.includes('data-mode="page"'),
      hasPagemodeClass: doc.includes('asr-pagemode'),
      hasPageFrame: doc.includes('data-page="'),
      hasBodyOverride: doc.includes('body.asr-pagemode{overflow:visible'),
      len: doc.length,
    };
  })()`);
  check(
    '预览 iframe 内是真网页布局',
    iframeState && iframeState.hasPageMode && iframeState.hasPagemodeClass && iframeState.hasPageFrame && iframeState.hasBodyOverride,
    iframeState,
  );

  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, 'ui-r15.png'), img.toPNG());

  check('全程无控制台报错', errors.length === 0, errors.slice(0, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${JSON.stringify(r.detail)}`).join('\n'));
  console.log(JSON.stringify({ ok: failed.length === 0, passed: results.length - failed.length, total: results.length }, null, 2));
  setTimeout(() => app.quit(), 250);
});