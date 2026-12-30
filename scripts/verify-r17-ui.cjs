// 第十七轮验收（编辑器）：双击进入容器（浮窗容器 / 动态面板）+ 容器内新增内容归属。
// 覆盖：双击文字→入容器并改字 / 双击空白→入浮窗 / 浮窗内画图形·插预设·粘贴 /
//       动态面板双击→当前状态 / 状态内画图形·插预设·粘贴 / 退出后新增回到画板 / 图层栏容器标签。
// 运行：node scripts/start-electron.mjs --app scripts/verify-r17-ui.cjs --no-sandbox
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'r17-ui');
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, 'run.log');
if (fs.existsSync(LOG)) fs.unlinkSync(LOG);
const log = (...m) => fs.appendFileSync(LOG, m.join(' ') + '\n');

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm',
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
    width: 1440, height: 900, backgroundColor: '#F4F6FA', show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  const js = (code) => win.webContents.executeJavaScript(code);
  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    const text = String(message);
    if (text.includes('Electron Security Warning')) return;
    if (level >= 2) errors.push(text.slice(0, 300));
  });

  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail });
    log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' ' + JSON.stringify(detail)}`);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' ' + JSON.stringify(detail)}`);
  };

  await sleep(2600);
  const clickText = (t, exact) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find(el => ${exact ? `el.textContent.trim() === ${JSON.stringify(t)}` : `el.textContent.includes(${JSON.stringify(t)})`}); if (!b) return false; b.click(); return true; })()`);
  await clickText('新建原型', true);
  await sleep(500);
  await clickText('含持仓总览', false);
  await sleep(300);
  await clickText('创建原型', true);
  await sleep(3000);

  // 工具：在世界坐标中心派发一次真实 dblclick（复用画布自己的命中与双击逻辑）
  await js(`window.__dbl = (wx, wy) => {
    const s = window.__asor.store;
    const vp = s.viewport;
    const stage = document.querySelector('.as-stage');
    const rect = stage.getBoundingClientRect();
    stage.dispatchEvent(new MouseEvent('dblclick', {
      bubbles: true,
      clientX: rect.left + (wx - vp.x) * vp.zoom,
      clientY: rect.top + (wy - vp.y) * vp.zoom,
    }));
  }; true`);

  // ---------- T1：浮窗容器 · 双击文字 → 入容器 + 改字 ----------
  const t1 = await js(`(() => {
    const s = window.__asor.store;
    const frame = s.pageFrames()[0];
    const fp = window.__asor.presets.find((p) => p.id === 'float-window');
    const root = s.insertPreset(fp, { x: frame.x + 20, y: frame.y + 40 }, frame.id);
    const title = (root.children || []).map((id) => s.doc.nodes[id]).find((n) => n && n.name === '浮窗标题');
    window.__floatRoot = root.id;
    window.__floatTitle = title.id;
    s.exitIsolation();
    s.setSelection([]);
    window.__dbl(title.x + title.w / 2, title.y + title.h / 2);
    return {
      root: root.id, title: title.id,
      iso: s.isolationRootId, editing: s.editingTextId, selection: s.selection.slice(),
    };
  })()`);
  check('T1 双击浮窗里的文字：先进入浮窗容器', t1.iso === t1.root, { iso: t1.iso, root: t1.root });
  check('T1 同时直接打开该文字编辑', t1.editing === t1.title && t1.selection[0] === t1.title, { editing: t1.editing, sel: t1.selection });

  // ---------- T2：浮窗容器 · 双击空白进入 + 容器内画图形 / 插预设 / 粘贴 ----------
  const t2 = await js(`(() => {
    const s = window.__asor.store;
    const root = s.doc.nodes[window.__floatRoot];
    s.setEditingText(null);
    s.exitIsolation();
    s.setSelection([]);
    window.__dbl(root.x + 8, root.y + root.h - 8);
    const isoAfterDbl = s.isolationRootId;
    // 画一个矩形
    const rect = s.addShape('rect', { x: root.x + 30, y: root.y + root.h - 46, w: 40, h: 22 });
    // 插一个表格预设（不传容器，应自动落到隔离容器）
    const tp = window.__asor.presets.find((p) => p.id === 'table');
    const tbl = s.insertPreset(tp, { x: root.x + 24, y: root.y + 74 });
    const isoAfterInsert = s.isolationRootId;
    // 复制刚画的矩形并粘贴（普通粘贴应进入当前容器）
    s.setSelection([rect.id]);
    s.copySelection();
    const before = new Set(Object.keys(s.doc.nodes));
    const n = s.paste();
    const pasted = Object.keys(s.doc.nodes).filter((id) => !before.has(id)).map((id) => s.doc.nodes[id]).find((x) => x && x.name === '矩形');
    return {
      isoAfterDbl,
      rectParent: s.doc.nodes[rect.id].parentId,
      tblParent: tbl ? tbl.parentId : null,
      isoAfterInsert,
      pasteCount: n,
      pastedParent: pasted ? pasted.parentId : null,
    };
  })()`);
  check('T2 双击浮窗空白：进入浮窗容器', t2.isoAfterDbl === t1.root, { iso: t2.isoAfterDbl });
  check('T2 容器内画矩形：挂在浮窗根下', t2.rectParent === t1.root, { parent: t2.rectParent });
  check('T2 容器内插预设：挂在浮窗根下且留在容器内', t2.tblParent === t1.root && t2.isoAfterInsert === t1.root, { parent: t2.tblParent, iso: t2.isoAfterInsert });
  check('T2 容器内粘贴：新图层挂在浮窗根下', t2.pasteCount >= 1 && t2.pastedParent === t1.root, { count: t2.pasteCount, parent: t2.pastedParent });

  const t2bar = await js(`(() => {
    const bar = document.querySelector('.iso-bar');
    return bar ? bar.textContent.replace(/\\s+/g, ' ').trim() : '';
  })()`);
  check('T2 图层栏容器标签显示「浮窗容器内部」', /浮窗容器内部/.test(t2bar), { bar: t2bar });

  // ---------- T3：动态面板 · 双击进入当前状态 + 状态内画图形 / 插预设 / 粘贴 ----------
  const t3 = await js(`(() => {
    const s = window.__asor.store;
    s.exitIsolation();
    const frame = s.pageFrames()[0];
    const base = s.addShape('rect', { x: frame.x + 60, y: frame.y + 420, w: 160, h: 70 });
    s.setSelection([base.id]);
    const pid = s.createPanelFromSelection();
    const panel = s.doc.nodes[pid];
    const stateId = panel.children[0];
    window.__panelId = pid;
    window.__panelState = stateId;
    s.setSelection([]);
    s.exitIsolation();
    window.__dbl(panel.x + panel.w / 2, panel.y + panel.h / 2);
    const isoAfterDbl = s.isolationRootId;
    s.setEditingText(null);
    s.exitIsolation();
    // 再进一次（避免上一步若命中文字，现在改从不命中文字的角落进）
    window.__dbl(panel.x + 4, panel.y + 4);
    const iso2 = s.isolationRootId;
    const rect = s.addShape('rect', { x: panel.x + 20, y: panel.y + panel.h - 26, w: 30, h: 18 });
    const tag = window.__asor.presets.find((p) => p.id === 'tag');
    const tagRoot = s.insertPreset(tag, { x: panel.x + 30, y: panel.y + 20 });
    const isoAfterInsert = s.isolationRootId;
    const before = Object.keys(s.doc.nodes).length;
    const pasted = s.paste();
    return {
      isoAfterDbl, iso2, stateId,
      rectParent: s.doc.nodes[rect.id].parentId,
      tagParent: tagRoot ? tagRoot.parentId : null,
      isoAfterInsert,
      pasted,
      after: Object.keys(s.doc.nodes).length - before,
    };
  })()`);
  check('T3 双击动态面板：进入当前状态（不是面板根）', t3.isoAfterDbl === t3.stateId && t3.iso2 === t3.stateId, { iso: t3.isoAfterDbl, iso2: t3.iso2, state: t3.stateId });
  check('T3 状态内画矩形：挂在当前状态下', t3.rectParent === t3.stateId, { parent: t3.rectParent });
  check('T3 状态内插预设：挂在当前状态下且留在容器内', t3.tagParent === t3.stateId && t3.isoAfterInsert === t3.stateId, { parent: t3.tagParent, iso: t3.isoAfterInsert });
  check('T3 状态内粘贴：新图层挂在当前状态下', t3.pasted >= 1 && t3.after > 0, { pasted: t3.pasted, added: t3.after });

  const t3bar = await js(`(() => { const bar = document.querySelector('.iso-bar'); return bar ? bar.textContent.replace(/\\s+/g, ' ').trim() : ''; })()`);
  check('T3 图层栏容器标签显示「动态面板内部」', /动态面板内部/.test(t3bar), { bar: t3bar });

  // ---------- T4：退出容器后，新增内容回到画板 ----------
  const t4 = await js(`(() => {
    const s = window.__asor.store;
    const frame = s.pageFrames()[0];
    s.exitIsolation();
    const c = s.addShape('ellipse', { x: frame.x + 30, y: frame.y + 520, w: 40, h: 40 });
    return { iso: s.isolationRootId, parent: s.doc.nodes[c.id].parentId, frame: frame.id };
  })()`);
  check('T4 退出容器后画图形：仍挂回画板', t4.iso === null && t4.parent === t4.frame, t4);

  await sleep(300);
  if (errors.length) log('console errors: ' + JSON.stringify(errors.slice(0, 5)));
  const failed = results.filter((r) => !r.ok);
  log(`\n${results.length - failed.length}/${results.length} PASS`);
  log(`RESULT ${failed.length ? 'FAIL' : 'PASS'}`);
  console.log(`RESULT ${failed.length ? 'FAIL' : 'PASS'} (${results.length - failed.length}/${results.length})`);
  app.exit(failed.length ? 1 : 0);
}).catch((e) => {
  console.error(e);
  log('ERROR ' + ((e && e.stack) || e));
  app.exit(1);
});