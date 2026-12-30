/**
 * 单行输入文案不越界复验（Electron + 生产构建）：
 * 新建空白项目 → 插入「输入框」预设 → 右栏把占位文案改成超长串 →
 * 断言画布上的占位文案层：单行不换行 + 省略号截断 + 右边缘不越过输入框底框；
 * 同时断言文案层内容跟着控件 placeholder 同步，导出的原生 input 也带同一段文案。
 */
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT_DIR = path.join(ROOT, '.verify');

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
/** 超长占位文案：中英混排，比预设的 280 宽文案层明显更长。 */
const LONG_PH = '请输入客户全称或统一社会信用代码，用于对账时定位客户档案（支持模糊检索）';

app.whenReady().then(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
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
  await js(`(() => { window.__errs=[]; window.addEventListener('error',(e)=>window.__errs.push(((e.error&&e.error.stack)||e.message))); window.addEventListener('unhandledrejection',(e)=>window.__errs.push('rej:'+String(e.reason))); return true; })()`);
  const shot = async (name) => {
    const png = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT_DIR, name), png.toPNG());
    return name;
  };
  const clickText = (text) =>
    js(`(() => { const b=[...document.querySelectorAll('button')].find((el)=>el.textContent.trim()===${JSON.stringify(text)}); if(!b)return false; b.click(); return true; })()`);

  await sleep(2500);
  await clickText('新建原型');
  await sleep(600);
  await js(
    `(() => { const b=[...document.querySelectorAll('button')].find((el)=>el.textContent.includes('空白')); if(!b)return false; b.click(); return true; })()`,
  );
  await sleep(400);
  await js(`(() => { const i=document.querySelector('input[placeholder="未命名原型"]'); if(!i)return false; const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(i,'占位文案复验'); i.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
  await clickText('创建原型');
  await sleep(2200);

  const inserted = await js(`(() => {
    const s = window.__asor.store;
    const preset = window.__asor.presets.find((p) => p.name === '输入框');
    const n = s.insertPreset(preset);
    if (!n) return { ok: false, hint: 'insertPreset 返回 null' };
    const sel = s.singleSelected();
    return { ok: true, id: n.id, control: sel && sel.control ? sel.control : null };
  })()`);
  await sleep(600);

  // 走右栏同一条通路：只改控件声明里的占位文案。
  const edited = await js(
    `(() => { const s=window.__asor.store; const n=window.__asor.store.doc.nodes[${JSON.stringify(
      inserted.id,
    )}]; s.updateControl(n.id, { placeholder: ${JSON.stringify(LONG_PH)} }, '修改占位文案'); const c=n.control; return { placeholder: c.placeholder, textNodeId: c.textNodeId, boxNodeId: c.boxNodeId, textContent: c.textNodeId && s.doc.nodes[c.textNodeId].text.content }; })()`,
  );
  await sleep(500);
  await shot('ctl-text-canvas.png');

  const measured = await js(`(() => {
    const s = window.__asor.store;
    const root = s.doc.nodes[${JSON.stringify(inserted.id)}];
    const c = root.control;
    const textEl = document.querySelector('[data-node-id="' + c.textNodeId + '"]');
    const world = document.querySelector('.as-content-world');
    if (!textEl || !world) return { ok: false, hint: '画布上找不到文案层' };
    const cs = getComputedStyle(textEl);
    const t = textEl.getBoundingClientRect();
    const box = s.doc.nodes[c.boxNodeId];
    const tn = s.doc.nodes[c.textNodeId];
    // 底框是 CanvasKit 画的，没有 DOM；用 world 原点 + 视口缩放换算出它的屏幕矩形。
    const wr = world.getBoundingClientRect();
    const z = s.viewport.zoom;
    const b = { left: wr.left + box.x * z, top: wr.top + box.y * z, right: wr.left + (box.x + box.w) * z, bottom: wr.top + (box.y + box.h) * z };
    return {
      ok: true,
      textNode: { x: tn.x, y: tn.y, w: tn.w, h: tn.h },
      boxNode: { x: box.x, y: box.y, w: box.w, h: box.h },
      style: { whiteSpace: cs.whiteSpace, overflow: cs.overflow, textOverflow: cs.textOverflow, maxWidth: cs.maxWidth },
      clipped: textEl.scrollWidth > textEl.clientWidth + 1,
      overflowRight: +(t.right - b.right).toFixed(2),
      overflowBottom: +(t.bottom - b.bottom).toFixed(2),
      content: s.doc.nodes[c.textNodeId].text.content,
    };
  })()`);

  // 预览产物：原生 input 的 placeholder 与文案层同步，且画布文案层不再溢出。
  const html = await js('window.__asor.exportHtml()');
  const exportedHtml = path.join(OUT_DIR, 'ctl-text-export.html');
  fs.writeFileSync(exportedHtml, html);
  const m = html.match(/<input class="asr-in"[^>]*placeholder="([^"]*)"/);
  const css = html.match(/\.asr-in::placeholder\{[^}]*\}/);
  const exported = { hasInput: !!m, placeholder: m ? m[1] : '', placeholderCss: css ? css[0] : '' };

  // Chromium 不支持 ::placeholder 的 text-overflow，运行时按输入宽度补省略号。
  const pw = new BrowserWindow({ width: 900, height: 400, show: true, skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false } });
  await pw.loadFile(exportedHtml);
  await sleep(900);
  const preview = await pw.webContents.executeJavaScript(`(() => {
    const i = document.querySelector('.asr-ctl[data-kind="input"] input[data-ctl-in]');
    if (!i) return { ok: false };
    const cs = getComputedStyle(i);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = (cs.fontWeight || '400') + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    const avail = (i.clientWidth || 320) - ((parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0));
    return { ok: true, placeholder: i.placeholder, endsEllipsis: /…$/.test(i.placeholder),
      fits: ctx.measureText(i.placeholder).width <= avail + 1 };
  })()`);
  pw.close();

  const result = {
    ok:
      inserted.ok &&
      !!inserted.control &&
      inserted.control.kind === 'input' &&
      edited.placeholder === LONG_PH &&
      edited.textContent === LONG_PH &&
      measured.ok &&
      measured.style.whiteSpace === 'nowrap' &&
      measured.style.textOverflow === 'ellipsis' &&
      measured.style.overflow === 'hidden' &&
      measured.clipped &&
      measured.overflowRight <= 0.5 &&
      measured.overflowBottom <= 0.5 &&
      exported.hasInput &&
      exported.placeholder === LONG_PH &&
      preview.ok &&
      preview.endsEllipsis &&
      preview.fits,
    inserted: { ok: inserted.ok, kind: inserted.control && inserted.control.kind },
    edited,
    measured,
    exported,
    preview,
    errs: await js('window.__errs.slice(0,5)'),
  };
  console.log(JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'ctl-text.json'), JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});