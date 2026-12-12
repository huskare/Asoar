// 第三轮体验优化 · 门禁（verify:ui3）
// 覆盖：S1 越界命中 / S2 拖入落点 / S3 两栏缩略卡 / S4 右键菜单 / A1 悬停徽标 /
//       A4 拖拽读数 / A5 区间选择 / B1 提示淡出 / B2 状态栏三段。
// 运行：node scripts/start-electron.mjs --app scripts/verify-ui3.cjs --no-sandbox
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'r3');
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

  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    const text = String(message);
    // Electron 自己的 CSP 安全提醒不算应用报错（所有历史门禁同样忽略）。
    if (text.includes('Electron Security Warning')) return;
    if (level >= 2) errors.push(text.slice(0, 300));
  });

  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
  };
  const clickText = (t, exact) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find(el => ${exact ? `el.textContent.trim() === ${JSON.stringify(t)}` : `el.textContent.includes(${JSON.stringify(t)})`}); if (!b) return false; b.click(); return true; })()`);

  const results = {};
  const check = (key, ok, detail) => {
    results[key] = { ok: Boolean(ok), detail };
    console.log(`[ui3] ${ok ? 'PASS' : 'FAIL'} ${key} ${detail === undefined ? '' : JSON.stringify(detail)}`);
  };

  await sleep(2600);
  await clickText('新建原型', true);
  await sleep(500);
  await clickText('含持仓总览', false);
  await sleep(300);
  await clickText('创建原型', true);
  await sleep(3200);
  await shot('01-editor.png');

  const geom = await js(`(() => {
    const s = window.__asor.store;
    const f = s.pageFrames()[0];
    const kids = (f.children ?? []).map(id => s.doc.nodes[id]).filter(Boolean);
    // 挑一个高度适中、不依赖文字的卡片，便于拖动后仍可点选。
    const card = kids.find(n => n.w > 300 && n.h > 120) || kids[0];
    const r = document.querySelector('.as-stage').getBoundingClientRect();
    return { left: r.left, top: r.top, w: r.width, h: r.height, vp: { ...s.viewport }, frame: { id: f.id, x: f.x, y: f.y, w: f.w, h: f.h }, card: { id: card.id, name: card.name, x: card.x, y: card.y, w: card.w, h: card.h } };
  })()`);
  results.geom = geom;

  const toClient = (wx, wy) => ({
    x: Math.round(geom.left + (wx - geom.vp.x) * geom.vp.zoom),
    y: Math.round(geom.top + (wy - geom.vp.y) * geom.vp.zoom),
  });
  const mouse = (type, x, y, extra = {}) =>
    win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
      ...extra,
    });
  win.webContents.debugger.attach('1.3');

  /* ---------------- A1 悬停 ---------------- */
  const hoverPoint = toClient(geom.card.x + 30, geom.card.y + 24);
  await mouse('mouseMoved', hoverPoint.x, hoverPoint.y, { buttons: 0 });
  await sleep(300);
  const hover = await js(`(() => { const b = document.querySelector('.as-hover-badge'); return b ? { text: b.textContent, size: getComputedStyle(b).fontSize } : null; })()`);
  check('A1_hover_badge', hover && hover.text.includes(geom.card.name) && hover.size === '11px', hover);
  await shot('02-hover-badge.png');

  /* ---------------- S1 拖出画板 → 仍可命中 ---------------- */
  const start = toClient(geom.card.x + geom.card.w / 2, geom.card.y + 30);
  const dropWorld = { x: geom.frame.x - 160, y: geom.card.y + 40 };
  const dropPt = toClient(dropWorld.x, dropWorld.y);
  await mouse('mousePressed', start.x, start.y);
  await mouse('mouseMoved', start.x - 8, start.y, { buttons: 1 });
  await sleep(100);
  await mouse('mouseMoved', Math.round((start.x + dropPt.x) / 2), Math.round((start.y + dropPt.y) / 2), { buttons: 1 });
  await sleep(100);
  await mouse('mouseMoved', dropPt.x, dropPt.y, { buttons: 1 });
  await sleep(250);
  /* ---------------- A4 拖拽读数（松手前截图） ---------------- */
  const readout = await js(`(() => { const el = document.querySelector('.as-drag-readout'); return el ? { text: el.innerText.replace(/\\n/g, ' | '), warn: el.classList.contains('warn') } : null; })()`);
  check('A4_drag_readout', !!readout && /\d+ × \d+/.test(readout.text), readout);
  await shot('03-drag-readout.png');
  await mouse('mouseReleased', dropPt.x, dropPt.y);
  await sleep(500);
  await shot('04-dragged-outside.png');

  const afterDrag = await js(`(() => {
    const s = window.__asor.store;
    const n = s.doc.nodes[${JSON.stringify(geom.card.id)}];
    const hit = s.hitTest(n.x + n.w / 2, n.y + 20);
    s.setSelection([]);
    const loose = s.looseRoots().map(x => x.name);
    return { x: n.x, y: n.y, w: n.w, h: n.h, frameX: s.pageFrames()[0].x, hitId: hit ? hit.id : null, loose, status: document.querySelector('.st-loose') ? document.querySelector('.st-loose').textContent : null };
  })()`);
  check('S1_loose_hittest', afterDrag.hitId === geom.card.id && afterDrag.x < afterDrag.frameX, afterDrag);
  check('S1_loose_status', !!afterDrag.status && afterDrag.status.includes('画板外'), afterDrag.status);

  // 取消选中后，在画布上点回它
  const clickPt = toClient(afterDrag.x + afterDrag.w / 2, afterDrag.y + 20);
  await mouse('mousePressed', clickPt.x, clickPt.y);
  await mouse('mouseReleased', clickPt.x, clickPt.y);
  await sleep(350);
  const afterClick = await js(`(() => ({ selection: window.__asor.store.selection.length, name: window.__asor.store.singleSelected()?.name ?? null }))()`);
  check('S1_click_back', afterClick.selection === 1 && afterClick.name === geom.card.name, afterClick);
  await shot('05-click-back.png');

  // 一键收拢
  const gather = await js(`(() => { const b = document.querySelector('.st-loose'); if (!b) return null; b.click(); return true; })()`);
  await sleep(500);
  const afterGather = await js(`(() => { const s = window.__asor.store; const n = s.doc.nodes[${JSON.stringify(geom.card.id)}]; return { x: n.x, frameX: s.pageFrames()[0].x, loose: s.looseRoots().length }; })()`);
  check('S1_gather', gather && afterGather.loose === 0 && afterGather.x >= afterGather.frameX, afterGather);
  await shot('06-gathered.png');

  /* ---------------- S3 组件面板两栏缩略卡 ---------------- */
  await js(`(() => { const b = [...document.querySelectorAll('.panel-tabs button')].find(el => el.textContent.includes('组件')); if (b) b.click(); })()`);
  await sleep(700);
  const presets = await js(`(() => {
    const cards = [...document.querySelectorAll('.preset-card')];
    const grid = document.querySelector('.preset-grid');
    const panel = document.querySelector('.components');
    const gr = grid ? grid.getBoundingClientRect() : null;
    const pr = panel ? panel.getBoundingClientRect() : null;
    const firstScreen = pr ? cards.filter(c => c.getBoundingClientRect().bottom <= pr.bottom - 30).length : 0;
    const widths = [...new Set(cards.map(c => Math.round(c.getBoundingClientRect().width)))];
    const thumbs = document.querySelectorAll('.preset-thumb').length;
    return { count: cards.length, thumbs, widths, firstScreen, gridWidth: gr ? Math.round(gr.width) : 0, scrollW: grid ? grid.scrollWidth : 0 };
  })()`);
  check('S3_cards', presets.count === 40 && presets.thumbs === 40 && presets.widths.length === 1 && presets.widths[0] > 110, presets);
  check('S3_first_screen', presets.firstScreen >= 8 && presets.scrollW <= presets.gridWidth + 1, presets);
  await shot('07-presets.png');

  const searchRes = await js(`(() => {
    const input = document.querySelector('[data-preset-search="1"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '按钮');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(400);
  const searchCount = await js(`(() => document.querySelectorAll('.preset-card').length)()`);
  // 名称里带「按钮」的共有 5 项：主要 / 次要 / 文字 / 弹窗-单按钮 / 弹窗-双按钮。
  check('S3_search', searchRes && searchCount === 5, { count: searchCount });
  await js(`(() => { const input = document.querySelector('[data-preset-search="1"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(300);

  /* ---------------- S2 拖入画布 ---------------- */
  // 落点刻意选在画板左下：既不触发 insertPreset 的边界夹取，也能和「拖到画板外」对照。
  const targetWorld = { x: geom.frame.x + 20, y: geom.frame.y + 560 };
  const targetPt = toClient(targetWorld.x, targetWorld.y);
  const dndStart = await js(`(() => {
    const dt = new DataTransfer();
    const card = document.querySelector('.preset-card');
    if (!card) return { ok: false };
    card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const stage = document.querySelector('.as-stage');
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: ${targetPt.x}, clientY: ${targetPt.y} };
    stage.dispatchEvent(new DragEvent('dragover', opts));
    return { ok: true, presetId: card.dataset.presetId };
  })()`);
  await sleep(300);
  const dnd = await js(`(() => {
    const ghost = document.querySelector('.as-drop-ghost');
    return { ghost: ghost ? { inside: ghost.dataset.dropInside, name: ghost.querySelector('.dg-name')?.textContent, size: ghost.querySelector('.dg-size')?.textContent } : null };
  })()`);
  check('S2_drag_preview', dndStart.ok && dnd.ghost && dnd.ghost.inside === '1', { ...dndStart, ...dnd });
  await shot('08-preset-drop-preview.png');

  const drop = await js(`(() => {
    const dt = new DataTransfer();
    const card = document.querySelector('.preset-card');
    card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const stage = document.querySelector('.as-stage');
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: ${targetPt.x}, clientY: ${targetPt.y} };
    stage.dispatchEvent(new DragEvent('dragover', opts));
    stage.dispatchEvent(new DragEvent('drop', opts));
    const s = window.__asor.store;
    const n = s.singleSelected();
    return { presetId: card.dataset.presetId, name: n ? n.name : null, x: n ? n.x : null, y: n ? n.y : null, before: s.doc.nodes ? Object.keys(s.doc.nodes).length : 0 };
  })()`);
  await sleep(400);
  const dropRes = await js(`(() => { const s = window.__asor.store; const n = s.singleSelected(); return { name: n ? n.name : null, x: n ? n.x : null, y: n ? n.y : null }; })()`);
  const dx = dropRes.x === null ? 999 : Math.abs(dropRes.x - targetWorld.x);
  const dy = dropRes.y === null ? 999 : Math.abs(dropRes.y - targetWorld.y);
  check('S2_drop_accuracy', !!dropRes.name && dx <= 4 && dy <= 4, { ...dropRes, dx, dy, target: targetWorld });
  await shot('09-preset-dropped.png');

  const undo = await js(`(() => { const s = window.__asor.store; const id = s.selection[0]; s.undo(); return { gone: !s.doc.nodes[id] }; })()`);
  check('S2_one_undo', undo.gone, undo);

  // 拖到画板外不插入
  const outside = toClient(geom.frame.x - 260, geom.frame.y + 60);
  await js(`(() => {
    const dt = new DataTransfer();
    const card = document.querySelector('.preset-card');
    card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const stage = document.querySelector('.as-stage');
    stage.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: ${outside.x}, clientY: ${outside.y} }));
  })()`);
  await sleep(300);
  const ghostOut = await js(`(() => { const g = document.querySelector('.as-drop-ghost'); return g ? g.dataset.dropInside : null; })()`);
  const reject = await js(`(() => {
    const dt = new DataTransfer();
    const card = document.querySelector('.preset-card');
    card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const stage = document.querySelector('.as-stage');
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: ${outside.x}, clientY: ${outside.y} };
    stage.dispatchEvent(new DragEvent('dragover', opts));
    const before = Object.keys(window.__asor.store.doc.nodes).length;
    stage.dispatchEvent(new DragEvent('drop', opts));
    const after = Object.keys(window.__asor.store.doc.nodes).length;
    return { inserted: after !== before };
  })()`);
  await sleep(200);
  check('S2_reject_outside', ghostOut === '0' && reject.inserted === false, { ghostOut, ...reject });

  /* ---------------- S4 右键菜单 ---------------- */
  await js(`(() => { const b = [...document.querySelectorAll('.panel-tabs button')].find(el => el.textContent.includes('图层')); if (b) b.click(); })()`);
  await sleep(400);
  const menuPt = toClient(geom.card.x + 40, geom.card.y + 30);
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: menuPt.x, y: menuPt.y, button: 'right', buttons: 2, clickCount: 1 });
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: menuPt.x, y: menuPt.y, button: 'right', buttons: 0, clickCount: 1 });
  await sleep(400);
  const menu = await js(`(() => { const m = document.querySelector('[data-ctx-menu="canvas"]'); return m ? { items: [...m.querySelectorAll('.ctx-item')].map(b => b.textContent.replace(/\\s+/g, ' ').trim()), rect: m.getBoundingClientRect().toJSON() } : null; })()`);
  check('S4_canvas_menu', !!menu && menu.items.some((t) => t.includes('创建组件')) && menu.items.some((t) => t.includes('编组')), menu);
  await shot('10-context-menu.png');

  const createComp = await js(`(() => { const m = document.querySelector('[data-ctx-menu="canvas"]'); if (!m) return { ok: false }; const before = window.__asor.store.components().length; const b = [...m.querySelectorAll('.ctx-item')].find(el => el.textContent.includes('创建组件')); if (!b) return { ok: false }; b.click(); return { ok: true, before, after: window.__asor.store.components().length }; })()`);
  await sleep(400);
  check('S4_component_command', createComp.ok && createComp.after === createComp.before + 1, createComp);
  const closed = await js(`(() => !document.querySelector('[data-ctx-menu="canvas"]'))()`);
  check('S4_close_after_click', closed);

  /* ---------------- A5 区间选择 ---------------- */
  const rows = await js(`(() => {
    const rows = [...document.querySelectorAll('.layers .lay')];
    if (rows.length < 6) return { ok: false, rows: rows.length };
    rows[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    rows[6].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    return { ok: true, rows: rows.length };
  })()`);
  await sleep(500);
  const range = await js(`(() => ({
    range: window.__asor.store.selection.length,
    onRows: document.querySelectorAll('.layers .lay.on').length,
    names: window.__asor.store.selection.map(id => window.__asor.store.doc.nodes[id]?.name),
  }))()`);
  check('A5_range_select', rows.ok && range.range === 6 && range.onRows === 6, { ...rows, ...range });
  await shot('11-range-select.png');

  /* ---------------- B2 状态栏 ---------------- */
  const status = await js(`(() => { const f = document.querySelector('.ed-status'); return { groups: f.querySelectorAll('.st-grp').length, text: f.innerText.replace(/\\n/g, ' | '), hasSpaceHint: f.innerText.includes('空格拖拽'), wrap: f.scrollWidth > f.clientWidth + 1 }; })()`);
  check('B2_status', status.groups === 3 && !status.hasSpaceHint && !status.wrap, status);

  /* ---------------- B1/T2 提示淡出（提示已下沉到画布底部浮条） ---------------- */
  const hint = await js(`(() => { const el = document.querySelector('.tb-float-hint'); return { exists: !!el, faded: el ? el.classList.contains('faded') : null, opacity: el ? getComputedStyle(el).opacity : null, help: !!document.querySelector('.tb-help'), oldToolbar: document.querySelectorAll('.ed-toolbar').length }; })()`);
  check('B1_hint_fade', hint.exists === true && hint.faded === true && hint.help === true && hint.oldToolbar === 0, hint);
  await shot('12-status-hint.png');

  results.consoleErrors = errors;
  check('console_clean', errors.length === 0, errors.slice(0, 5));

  fs.writeFileSync(path.join(OUT, 'ui3-verify.json'), JSON.stringify(results, null, 2));
  console.log('[ui3] RESULT', JSON.stringify({ pass: Object.values(results).filter((r) => r && r.ok).length, total: Object.keys(results).filter((k) => results[k] && typeof results[k].ok === 'boolean').length }));
  app.quit();
});
