/**
 * 第一轮体验优化复验（V0.1.1）：Electron 真窗口 + 生产构建
 *
 * 覆盖 8 项：
 *   S1 吸附与参考线（真实鼠标拖拽，含 Alt 临时关闭）
 *   S2 对齐 / 分布（含相对画板）
 *   S3 画板设备尺寸预设（新建 + 右栏下拉切换）
 *   S4 右栏分区折叠（默认展开集合 + 折叠状态持久化 + 标签不换行）
 *   A2 图层搜索与类型筛选（命中数 / 回车定位）
 *   A4 复制画板等距排布 + 原位粘贴
 *   A5 缩放入口（菜单 + 缩放至所选）
 *   B1 原型提示条（不与画板标题相交、胶囊里的旧提示已移除）
 *
 * 与既有脚本一致：点击 → 读 DOM 都拆成两次 executeJavaScript（React 不会同步重渲染）。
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
  const js = async (code) => {
    try {
      return await win.webContents.executeJavaScript(code);
    } catch (e) {
      throw new Error('js failed [' + code.replace(/\s+/g, ' ').slice(0, 70) + '] :: ' + (e && e.message));
    }
  };
  await js(
    `(() => { window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(((e.error && e.error.stack) || e.message) + ' @' + e.filename + ':' + e.lineno)); window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej:' + String(e.reason))); return true; })()`,
  );
  await sleep(2500);

  const clickText = (text, exact = true) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find((el) => ${exact ? `el.textContent.trim() === ${JSON.stringify(text)}` : `el.textContent.includes(${JSON.stringify(text)})`}); if (!b) return false; b.click(); return true; })()`);

  const shot = async (name) => {
    await sleep(320);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(ROOT, '.verify', name), img.toPNG());
    return name;
  };

  const checks = [];
  const check = (id, pass, detail) => checks.push({ id, pass: !!pass, detail });
  const out = {};

  try {
    /* ---------- 0) 建一份空白文档 ---------- */
    await clickText('新建原型');
    await sleep(500);
    await clickText('空白画布');
    await sleep(300);
    out.created = await clickText('创建原型');
    await sleep(2600);
    const base = await js(`(() => { const s = window.__asor.store; return { frames: s.pageFrames().length, nodes: Object.keys(s.doc.nodes).length }; })()`);
    check('0 空白文档就绪', out.created && base.frames >= 1, base);

    /* ---------- S3：设备预设新建 ---------- */
    const deviceAdd = await js(`(() => {
      const s = window.__asor.store;
      const f = s.addFrameFromPreset('iphone-15-pro');
      return f ? { w: f.w, h: f.h, preset: s.framePresetId, undo: s.undoLabel() } : null;
    })()`);
    await sleep(300);
    check(
      'S3 按预设新建画板 393×852',
      deviceAdd && deviceAdd.w === 393 && deviceAdd.h === 852 && deviceAdd.undo.includes('iPhone 15 Pro'),
      deviceAdd,
    );

    /* ---------- S4：折叠默认集合 + 状态持久化 ---------- */
    await js(`(() => { const s = window.__asor.store; const fr = s.pageFrames(); s.setSelection([fr[fr.length - 1].id]); return true; })()`);
    await sleep(450);
    const secs = await js(`(() => [...document.querySelectorAll('.prop-sec[data-sec]')].map((s) => [s.dataset.sec, s.classList.contains('sec-closed')]))()`);
    const secMap = Object.fromEntries(secs || []);
    check(
      'S4 默认展开 画板/几何，其余折叠',
      secMap.basic === false && secMap.geometry === false && secMap.component === true && secMap.quick === true &&
        secMap.fill === true && secMap.stroke === true && secMap.opacity === true && secMap.layer === true,
      secMap,
    );

    const deviceSelect = await js(`(() => { const s = window.__asor.store; const el = document.querySelector('[data-device-select]'); const n = s.singleSelected(); return el ? { value: el.value, options: el.options.length, frames: s.pageFrames().map((f) => [f.w, f.h]), node: n ? [n.type, n.w, n.h] : null } : null; })()`);
    check('S3 右栏尺寸下拉识别当前预设', deviceSelect && deviceSelect.value === 'iphone-15-pro' && deviceSelect.options >= 11, deviceSelect);
    await shot('ux-01-inspector.png');

    // 折叠 → 再展开 → 再折叠，验证 localStorage 记录
    const toggleSel = '.prop-sec[data-sec="component"] .sec-toggle';
    const clickToggle = () => js(`(() => { const b = document.querySelector(${JSON.stringify(toggleSel)}); if (!b) return false; b.click(); return true; })()`);
    await clickToggle();
    await sleep(300);
    const openedSec = await js(`(() => { const s = document.querySelector('.prop-sec[data-sec="component"]'); return s ? !s.classList.contains('sec-closed') : null; })()`);
    await clickToggle();
    await sleep(300);
    const closedInfo = await js(`(() => {
      const s = document.querySelector('.prop-sec[data-sec="component"]');
      let stored = null;
      try { stored = JSON.parse(localStorage.getItem('asoar.insp.closed.v1') || '[]'); } catch (e) { stored = 'ERR'; }
      return { closed: s ? s.classList.contains('sec-closed') : null, stored };
    })()`);
    check('S4 分区可展开/折叠并写入 localStorage', openedSec === true && closedInfo.closed === true && Array.isArray(closedInfo.stored) && closedInfo.stored.includes('component'), { openedSec, ...closedInfo });
    await clickToggle(); // 复位为展开，避免遮挡后续读取

    /* ---------- S3：下拉切换尺寸（内容按中心跟随） ---------- */
    const deviceSwitch = await js(`(() => {
      const s = window.__asor.store;
      const all = s.pageFrames();
      const f = all[all.length - 1];
      s.setSelection([f.id]);
      const child = s.addShape('rect', { x: f.x + 10, y: f.y + 10, w: 40, h: 40 });
      const before = { frame: { x: f.x, y: f.y, w: f.w, h: f.h }, dx: child.x - f.x, dy: child.y - f.y };
      s.setFrameSize(f.id, 768, 1024);
      const after = { frame: { x: f.x, y: f.y, w: f.w, h: f.h }, dx: child.x - f.x, dy: child.y - f.y };
      return { before, after };
    })()`);
    check(
      'S3 改尺寸后内容随中心锚点跟随',
      deviceSwitch && deviceSwitch.after.frame.w === 768 && deviceSwitch.after.frame.h === 1024 &&
        Math.abs(deviceSwitch.after.dx - deviceSwitch.before.dx) <= 1 &&
        Math.abs(deviceSwitch.after.dy - deviceSwitch.before.dy) <= 1,
      deviceSwitch,
    );

    /* ---------- S2：对齐 / 分布 ---------- */
    await js(`(() => {
      const s = window.__asor.store;
      const f = s.pageFrames()[0];
      s.setSelection([f.id]);
      s.run('setup-align', () => {
        const a = s.addShape('rect', { x: f.x + 20, y: f.y + 100, w: 50, h: 30 });
        const b = s.addShape('rect', { x: f.x + 100, y: f.y + 140, w: 50, h: 30 });
        const c = s.addShape('rect', { x: f.x + 260, y: f.y + 60, w: 50, h: 30 });
        s.setSelection([a.id, b.id, c.id]);
      });
      return true;
    })()`);
    await sleep(450);
    const alignDom = await js(`(() => ({
      align: document.querySelectorAll('[data-align-row] button').length,
      distribute: document.querySelectorAll('[data-distribute-row] button').length,
      frameAlign: document.querySelectorAll('[data-align-frame] button').length,
    }))()`);
    check('S2 右栏出现 6 对齐 + 2 分布', alignDom.align === 6 && alignDom.distribute === 2, alignDom);

    const distribute = await js(`(() => {
      const s = window.__asor.store;
      s.distributeSelection('h');
      const ns = s.selectedNodes().slice().sort((a, b) => a.x - b.x);
      const gaps = [ns[1].x - (ns[0].x + ns[0].w), ns[2].x - (ns[1].x + ns[1].w)];
      return { gaps, equal: Math.abs(gaps[0] - gaps[1]) <= 0.5, undo: s.undoLabel() };
    })()`);
    check('S2 水平等距分布', distribute.equal && distribute.undo.includes('分布'), distribute);

    const alignTop = await js(`(() => {
      const s = window.__asor.store;
      s.alignSelection('top');
      const ys = s.selectedNodes().map((n) => n.y);
      return { ys, equal: new Set(ys).size === 1, undo: s.undoLabel() };
    })()`);
    check('S2 顶部对齐（一步撤销）', alignTop.equal && alignTop.undo.includes('对齐'), alignTop);

    const undoAlign = await js(`(() => { const s = window.__asor.store; s.undo(); s.undo(); const ys = s.selectedNodes().map((n) => n.y); return { ys, restored: new Set(ys).size > 1 }; })()`);
    check('S2 撤销回到分布后的状态', undoAlign.restored === true, undoAlign);

    /* ---------- A4：复制画板 / 原位粘贴 ---------- */
    const dup = await js(`(() => {
      const s = window.__asor.store;
      const before = s.pageFrames().map((f) => ({ id: f.id, x: f.x, w: f.w }));
      s.setSelection([s.pageFrames()[0].id]);
      s.duplicateSelection();
      const after = s.pageFrames().map((f) => ({ id: f.id, x: f.x, w: f.w }));
      const created = after.find((f) => !before.some((b) => b.id === f.id));
      const overlap = created ? after.filter((f) => f.id !== created.id).some((f) => created.x < f.x + f.w && created.x + created.w > f.x) : true;
      return { created, overlap, count: after.length };
    })()`);
    check('A4 复制画板不重叠且按已有间距落位', dup.created && dup.overlap === false, dup);
    const undoneCount = await js(`(() => { const s = window.__asor.store; s.undo(); return s.pageFrames().length; })()`);
    check('A4 复制画板可一步撤销', undoneCount === dup.count - 1, { undoneCount, expect: dup.count - 1 });

    const paste = await js(`(() => {
      const s = window.__asor.store;
      const rect = s.selectedNodes().find((n) => n.type !== 'frame') || s.selectedNodes()[0] || s.pageFrames()[0];
      s.setSelection([rect.id]);
      s.copySelection();
      s.paste();
      const p1 = s.singleSelected();
      const off = { dx: p1.x - rect.x, dy: p1.y - rect.y };
      s.undo();
      s.setSelection([rect.id]);
      s.copySelection();
      s.paste(true);
      const p2 = s.singleSelected();
      const inPlace = { dx: p2.x - rect.x, dy: p2.y - rect.y };
      s.undo();
      return { off, inPlace };
    })()`);
    check('A4 原位粘贴（Ctrl+Shift+V）坐标不变', paste.off.dx === 24 && paste.inPlace.dx === 0 && paste.inPlace.dy === 0, paste);

    /* ---------- S1：吸附（真实鼠标） ---------- */
    const snapSetup = await js(`(() => {
      const s = window.__asor.store;
      const f = s.pageFrames()[0];
      s.setSelection([]);
      s.run('snap-setup', () => {
        const a = s.addShape('rect', { x: f.x + 40, y: f.y + 300, w: 100, h: 40 });
        s.setSelection([a.id]);
        const b = s.addShape('rect', { x: f.x + 143, y: f.y + 380, w: 100, h: 40 });
        s.setSelection([b.id]);
      });
      s.setViewport({ x: f.x - 60, y: f.y + 220, zoom: 1 });
      const n = s.singleSelected();
      return { aRight: f.x + 140, b: { id: n.id, x: n.x, y: n.y, w: n.w, h: n.h } };
    })()`);
    await sleep(600);

    win.webContents.debugger.attach('1.3');
    const geom = await js(`(() => { const r = document.querySelector('.as-stage').getBoundingClientRect(); const s = window.__asor.store; return { left: r.left, top: r.top, vp: s.viewport }; })()`);
    const toScreen = (wx, wy) => ({ x: Math.round(geom.left + (wx - geom.vp.x) * geom.vp.zoom), y: Math.round(geom.top + (wy - geom.vp.y) * geom.vp.zoom) });
    const mouse = (type, x, y, extra = {}) =>
      win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra,
      });

    const sb = snapSetup.b;
    const start = toScreen(sb.x + sb.w / 2, sb.y + sb.h / 2);
    const target = toScreen(sb.x + sb.w / 2 - 3, sb.y + sb.h / 2);
    await mouse('mousePressed', start.x, start.y);
    await mouse('mouseMoved', start.x - 1, start.y, { buttons: 1 });
    await sleep(80);
    await mouse('mouseMoved', target.x, target.y, { buttons: 1 });
    await sleep(200);
    const during = await js(`(() => { const s = window.__asor.store; const n = s.singleSelected(); return { guides: s.snapGuides.length, measure: !!s.snapMeasure, x: n ? n.x : null }; })()`);
    await shot('ux-02-snap.png');
    await mouse('mouseReleased', target.x, target.y);
    await sleep(280);
    const after = await js(`(() => { const s = window.__asor.store; const n = s.singleSelected(); return { x: n ? n.x : null, guides: s.snapGuides.length }; })()`);
    check(
      'S1 拖到距边 3px 时吸到邻居右边缘',
      during.guides > 0 && during.x === snapSetup.aRight && after.guides === 0 && after.x === snapSetup.aRight,
      { aRight: snapSetup.aRight, during, after },
    );

    // Alt 拖拽：明确不吸附
    const altSetup = await js(`(() => {
      const s = window.__asor.store;
      const n = s.singleSelected();
      s.run('alt-reset', () => { n.x = n.x + 5; });
      return { x: n.x, y: n.y, w: n.w, h: n.h };
    })()`);
    await sleep(250);
    const altStart = toScreen(altSetup.x + altSetup.w / 2, altSetup.y + altSetup.h / 2);
    const altTarget = toScreen(altSetup.x + altSetup.w / 2 - 3, altSetup.y + altSetup.h / 2);
    await mouse('mousePressed', altStart.x, altStart.y, { modifiers: 1 });
    await mouse('mouseMoved', altTarget.x, altTarget.y, { modifiers: 1, buttons: 1 });
    await sleep(200);
    const altDuring = await js(`(() => ({ guides: window.__asor.store.snapGuides.length }))()`);
    await mouse('mouseReleased', altTarget.x, altTarget.y, { modifiers: 1 });
    await sleep(250);
    const altAfter = await js(`(() => { const n = window.__asor.store.singleSelected(); return { x: n ? n.x : null }; })()`);
    check(
      'S1 按住 Alt 时不吸附',
      altDuring.guides === 0 && altAfter.x === altSetup.x - 3,
      { expect: altSetup.x - 3, altDuring, altAfter },
    );

    /* ---------- A5：缩放入口 ---------- */
    const zoom = await js(`(() => {
      const s = window.__asor.store;
      const f = s.pageFrames()[0];
      s.setSelection([f.id]);
      const { w, h } = s.stageSize;
      s.setZoom(0.4, w, h);
      const before = s.viewport.zoom;
      s.zoomToSelection(w, h);
      const after = s.viewport.zoom;
      const cx = (f.x + f.w / 2 - s.viewport.x) * s.viewport.zoom;
      const cy = (f.y + f.h / 2 - s.viewport.y) * s.viewport.zoom;
      return { before, after, cx: Math.round(cx), cy: Math.round(cy), w: Math.round(w), h: Math.round(h) };
    })()`);
    check(
      'A5 缩放至所选并居中',
      zoom.after > zoom.before && Math.abs(zoom.cx - zoom.w / 2) <= 3 && Math.abs(zoom.cy - zoom.h / 2) <= 3,
      zoom,
    );

    const menuOpen = await js(`(() => { const t = document.querySelector('[data-zoom-menu]'); if (!t) return null; t.click(); return true; })()`);
    await sleep(350);
    const menuCount = await js(`(() => document.querySelectorAll('.zoom-menu [data-zoom]').length)()`);
    const menuPick = await js(`(() => { const b = document.querySelector('.zoom-menu [data-zoom="100"]'); if (!b) return false; b.click(); return true; })()`);
    await sleep(350);
    const zoomApplied = await js('window.__asor.store.viewport.zoom');
    check('A5 缩放下拉含 8 个入口且 100% 生效', menuOpen && menuCount >= 8 && menuPick && zoomApplied === 1, { menuCount, zoomApplied });

    const shift2 = await js(`(() => {
      const s = window.__asor.store;
      const { w, h } = s.stageSize;
      s.setZoom(0.3, w, h);
      const before = s.viewport.zoom;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', code: 'Digit2', shiftKey: true, bubbles: true }));
      return { before, after: s.viewport.zoom };
    })()`);
    check('A5 Shift+2 快捷键缩放至所选', shift2.after > shift2.before, shift2);

    /* ---------- A2：图层搜索 ---------- */
    await js(`(() => {
      const s = window.__asor.store;
      const f = s.pageFrames()[0];
      s.run('name', () => {
        const n = s.addShape('rect', { x: f.x + 20, y: f.y + 520, w: 60, h: 24 });
        s.renameNode(n.id, '搜索靶子');
        s.setSelection([]);
      });
      return true;
    })()`);
    await sleep(300);
    const searchType = await js(`(() => {
      const input = document.querySelector('[data-layer-search] input');
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '搜索靶子');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(500);
    const searchHits = await js(`(() => ({ rows: document.querySelectorAll('[data-layer-hits] .lay.hit').length }))()`);
    const searchEnter = await js(`(() => {
      const input = document.querySelector('[data-layer-search] input');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
      const n = window.__asor.store.singleSelected();
      return { name: n ? n.name : null };
    })()`);
    check('A2 搜索命中并回车定位', searchType && searchHits.rows >= 1 && searchEnter.name === '搜索靶子', { searchHits, searchEnter });
    await shot('ux-03-search.png');

    const cleared = await js(`(() => {
      const input = document.querySelector('[data-layer-search] input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(350);
    const treeBack = await js(`(() => !document.querySelector('[data-layer-hits]'))()`);
    check('A2 清空搜索后恢复图层树', cleared && treeBack, { treeBack });

    /* ---------- B1：原型引导条 ---------- */
    await js(`(() => { window.__asor.store.setMode('prototype'); return true; })()`);
    await sleep(750);
    const hint = await js(`(() => {
      const el = document.querySelector('.as-mode-hint');
      const tags = [...document.querySelectorAll('.as-frame-tag')].map((t) => t.getBoundingClientRect());
      const hr = el ? el.getBoundingClientRect() : null;
      const overlap = hr ? tags.filter((t) => !(t.right <= hr.left || t.left >= hr.right || t.bottom <= hr.top || t.top >= hr.bottom)).length : -1;
      const inner = el ? el.querySelector('.mh-text') : null;
      return {
        exists: !!el,
        overlap,
        pillBadge: !!document.querySelector('.tool-pill .badge'),
        textHeight: inner ? Math.round(inner.getBoundingClientRect().height) : null,
      };
    })()`);
    check('B1 引导条不压画板标题且单行显示', hint.exists && hint.overlap === 0 && hint.pillBadge === false && hint.textHeight !== null && hint.textHeight < 26, hint);
    await shot('ux-04-prototype.png');
    await js(`(() => { window.__asor.store.setMode('design'); return true; })()`);
    await sleep(400);

    /* ---------- S4：几何标签不换行 ---------- */
    await js(`(() => { const s = window.__asor.store; s.setSelection([s.pageFrames()[0].id]); return true; })()`);
    await sleep(450);
    const labels = await js(`(() => [...document.querySelectorAll('.prop-sec[data-sec="geometry"] .nb > span')].map((el) => ({ text: el.textContent, h: Math.round(el.getBoundingClientRect().height) })))()`);
    check('S4 圆角/旋转标签单行不折行', labels.length >= 2 && labels.every((l) => l.h < 26), labels);

    await shot('ux-05-editor.png');
  } catch (e) {
    check('无异常中断', false, String(e && e.stack ? e.stack : e));
  }

  const errs = await js('window.__errs || []');
  check('控制台无报错', errs.length === 0, errs.slice(0, 4));

  const ok = checks.every((c) => c.pass);
  const result = { ok, checks, shots: ['ux-01-inspector.png', 'ux-02-snap.png', 'ux-03-search.png', 'ux-04-prototype.png', 'ux-05-editor.png'] };
  console.log(JSON.stringify(result, null, 2));
  fs.writeFileSync(
    path.join(ROOT, '.verify', 'ux-round1.json'),
    JSON.stringify({ ok, checks, generatedAt: new Date().toISOString() }, null, 2),
  );
  app.exit(ok ? 0 : 1);
});
