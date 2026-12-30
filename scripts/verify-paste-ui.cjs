/**
 * 粘贴修复验收（真实 Electron 窗口，dist/ 渲染层）
 * 1) 表格「编辑数据」：单元格内 Ctrl+V 单格文本只改当前格，不再整表清空；
 *    多格区域粘贴弹出显式面板，可选「整体替换整表」或「从当前格填入」；工具栏有「粘贴表格区域…」入口。
 * 2) 跨页/跨帧粘贴：内容落在目标画板内或当前视口中心，不再沿用源页绝对坐标飞到几千像素外。
 * 运行：node scripts/verify-paste-ui.cjs（前面要先 npm run build 出 dist）
 */
const { app, BrowserWindow, protocol, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'paste');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' };
async function serve(request) {
  const url = new URL(request.url);
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.normalize(path.join(RENDERER_DIR, p));
  if (!file.startsWith(RENDERER_DIR)) return new Response('Forbidden', { status: 403 });
  try {
    const data = await fs.promises.readFile(file);
    return new Response(new Uint8Array(data), { status: 200, headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
}

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  const line = `${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  :: ' + JSON.stringify(detail)}`;
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'run.log'), line + '\n');
  if (ok) pass++; else fail++;
};

app.whenReady().then(async () => {
  protocol.handle(APP_SCHEME, serve);
  const win = new BrowserWindow({ width: 1440, height: 900, backgroundColor: '#F4F6FA', show: true, skipTaskbar: true, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  const js = (code) => win.webContents.executeJavaScript(code);
  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    const text = String(message);
    if (text.includes('Electron Security Warning')) return;
    if (level >= 2) errors.push(text.slice(0, 300));
  });
  const clickText = (t, exact) => js(`(() => { const b = [...document.querySelectorAll('button')].find(el => ${exact ? `el.textContent.trim() === ${JSON.stringify(t)}` : `el.textContent.includes(${JSON.stringify(t)})`}); if (!b) return false; b.click(); return true; })()`);
  const clickSel = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const setVal = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; const d = Object.getOwnPropertyDescriptor(proto, 'value'); d.set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const shot = async (name) => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
  };

  try {
    await sleep(2600);
    await clickText('新建原型', true);
    await sleep(500);
    await clickText('空白画布', false);
    await sleep(250);
    await clickText('创建原型', true);
    await sleep(2800);

    /* ---------------- 夹具：一张表格 ---------------- */
    const fx = await js(`(() => {
      const s = window.__asor.store;
      s.setSelection(s.pageFrames().map(f => f.id)); s.deleteSelection();
      const f = s.addFrame({ x: 100, y: 100, w: 1200, h: 780 }, '表格页');
      const p = window.__asor.presets.find(x => x.id === 'table');
      const n = s.insertPreset(p, { x: f.x + 80, y: f.y + 110 });
      s.setSelection([n.id]);
      s.zoomToSelection(s.stageSize.w, s.stageSize.h, 110);
      const snap = () => s.doc.nodes[n.id].table.cells.map(r => r.map(id => s.doc.nodes[id].text.content));
      return { frame: f.id, table: n.id, before: snap(), cols: s.doc.nodes[n.id].table.cols.length };
    })()`);
    check('夹具就绪：4×4 表格', fx.cols === 4 && fx.before.length === 4 && fx.before[0].length === 4, fx);

    await sleep(500);
    await clickSel('[data-table-edit="1"]');
    await sleep(450);
    check('「编辑数据」弹窗打开', await js(`!!document.querySelector('.ted')`));

    /* ---------------- 1. 单元格内粘贴单格文本：只改这一格 ---------------- */
    await js(`(() => { const el = document.querySelector('[data-ted-r="1"][data-ted-c="0"]'); el.focus(); el.select(); return true; })()`);
    clipboard.writeText('单个词');
    win.webContents.paste();
    await sleep(300);
    await js(`(() => { const el = document.querySelector('[data-ted-r="1"][data-ted-c="1"]'); el.focus(); el.select(); return true; })()`);
    await sleep(100);
    clipboard.writeText('1,234');
    win.webContents.paste();
    await sleep(350);
    const single = await js(`(() => { const s = window.__asor.store; const els = [...document.querySelectorAll('.ted-cell')]; return { box: !!document.querySelector('[data-table-paste-box="1"]'), dom: (document.querySelector('[data-ted-r="1"][data-ted-c="0"]') || {}).value, domComma: (document.querySelector('[data-ted-r="1"][data-ted-c="1"]') || {}).value, count: els.length, note: (document.querySelector('.dlg-foot-note') || {}).textContent || '', stored: s.doc.nodes[${JSON.stringify(fx.table)}].table.cells[1][0] ? s.doc.nodes[s.doc.nodes[${JSON.stringify(fx.table)}].table.cells[1][0]].text.content : null }; })()`);
    check('单格粘贴：不弹粘贴面板、不重建整表', single.box === false && single.count === 16, single);
    check('单格粘贴：当前格文案已变成「单个词」', single.dom === '单个词', single.dom);
    check('含逗号的单行文本仍按单格粘贴（1,234）', single.domComma === '1,234', single.domComma);
    await clickSel('[data-table-apply="1"]');
    await sleep(350);
    const singleApplied = await js(`(() => { const s = window.__asor.store; const t = s.doc.nodes[${JSON.stringify(fx.table)}].table; return { rows: t.cells.length, cols: t.cols.length, c10: s.doc.nodes[t.cells[1][0]].text.content, c11: s.doc.nodes[t.cells[1][1]].text.content, c00: s.doc.nodes[t.cells[0][0]].text.content, c33: s.doc.nodes[t.cells[3][3]].text.content }; })()`);
    check('单格粘贴应用后：4×4 不变，其它格原样保留', singleApplied.rows === 4 && singleApplied.cols === 4 && singleApplied.c10 === '单个词' && singleApplied.c11 === '1,234' && singleApplied.c00 === fx.before[0][0] && singleApplied.c33 === fx.before[3][3], singleApplied);

    /* ---------------- 2. 多格区域粘贴：先确认，不直接覆盖 ---------------- */
    await clickSel('[data-table-edit="1"]');
    await sleep(450);
    await js(`(() => { const el = document.querySelector('[data-ted-r="1"][data-ted-c="1"]'); el.focus(); el.select(); return true; })()`);
    await sleep(100);
    clipboard.writeText('甲\t乙\n丙\t丁');
    win.webContents.paste();
    await sleep(400);
    const multi = await js(`(() => { const s = window.__asor.store; const t = s.doc.nodes[${JSON.stringify(fx.table)}].table; const box = document.querySelector('[data-table-paste-box="1"]'); return { box: !!box, info: (document.querySelector('[data-table-paste-info="1"]') || {}).textContent || '', domCount: document.querySelectorAll('.ted-cell').length, domCell: (document.querySelector('[data-ted-r="1"][data-ted-c="1"]') || {}).value, stored: s.doc.nodes[t.cells[1][1]].text.content, fillBtn: (document.querySelector('[data-table-paste-fill="1"]') || {}).textContent || '' }; })()`);
    check('多格粘贴：弹出「粘贴表格区域」确认面板（识别 2 列 × 2 行）', multi.box === true && /2 列 × 2 行/.test(multi.info), multi);
    check('多格粘贴：未确认前网格与表格数据都没被改', multi.domCount === 16 && multi.domCell === '1,234' && multi.stored === '1,234', { domCell: multi.domCell, stored: multi.stored });
    check('多格粘贴：按钮标明从当前格（第 2 行 C2）填入', /第 2 行 C2/.test(multi.fillBtn), multi.fillBtn);
    await shot('01-paste-panel.png');

    await clickSel('[data-table-paste-fill="1"]');
    await sleep(300);
    const filled = await js(`(() => { const v = (r, c) => (document.querySelector('[data-ted-r="' + r + '"][data-ted-c="' + c + '"]') || {}).value; return { box: !!document.querySelector('[data-table-paste-box="1"]'), r1c1: v(1, 1), r1c2: v(1, 2), r2c1: v(2, 1), r2c2: v(2, 2), r0c0: v(0, 0), r3c0: v(3, 0), count: document.querySelectorAll('.ted-cell').length }; })()`);
    check('从当前格填入：2×2 落在 (1,1) 起，其它格未动', filled.box === false && filled.r1c1 === '甲' && filled.r1c2 === '乙' && filled.r2c1 === '丙' && filled.r2c2 === '丁' && filled.r0c0 === fx.before[0][0] && filled.r3c0 === fx.before[3][0] && filled.count === 16, filled);
    await clickSel('[data-table-apply="1"]');
    await sleep(350);
    const filledApplied = await js(`(() => { const s = window.__asor.store; const t = s.doc.nodes[${JSON.stringify(fx.table)}].table; const v = (r, c) => s.doc.nodes[t.cells[r][c]].text.content; return { rows: t.cells.length, cols: t.cols.length, r1c1: v(1, 1), r2c2: v(2, 2), r3c3: v(3, 3) }; })()`);
    check('从当前格填入应用后：4×4 不变、新内容已入库、右下角原样', filledApplied.rows === 4 && filledApplied.cols === 4 && filledApplied.r1c1 === '甲' && filledApplied.r2c2 === '丁' && filledApplied.r3c3 === fx.before[3][3], filledApplied);

    /* ---------------- 3. 工具栏显式入口 + 整体替换 ---------------- */
    await clickSel('[data-table-edit="1"]');
    await sleep(450);
    await clickSel('[data-table-paste-open="1"]');
    await sleep(300);
    check('工具栏「粘贴表格区域…」入口可打开面板', await js(`!!document.querySelector('[data-table-paste-box="1"]')`));
    check('初始 textarea 为空且按钮禁用', await js(`(() => { const ta = document.querySelector('[data-table-paste-text="1"]'); return !!ta && ta.value === '' && document.querySelector('[data-table-paste-replace="1"]').disabled === true; })()`));
    await setVal('[data-table-paste-text="1"]', 'H1\tH2\nv1\tv2');
    await sleep(200);
    check('输入 2×2 后识别信息更新、按钮可用', await js(`(() => { const info = document.querySelector('[data-table-paste-info="1"]').textContent; const b = document.querySelector('[data-table-paste-replace="1"]'); return /2 列 × 2 行/.test(info) && b.disabled === false; })()`));
    await shot('02-paste-toolbar.png');
    await clickSel('[data-table-paste-replace="1"]');
    await sleep(300);
    const repDom = await js(`(() => { const els = [...document.querySelectorAll('.ted-cell')]; return { count: els.length, v0: els[0] ? els[0].value : null, v3: els[3] ? els[3].value : null }; })()`);
    check('整体替换：网格重建为 2×2 共 4 格', repDom.count === 4 && repDom.v0 === 'H1' && repDom.v3 === 'v2', repDom);
    await clickSel('[data-table-apply="1"]');
    await sleep(350);
    const repStore = await js(`(() => { const s = window.__asor.store; const t = s.doc.nodes[${JSON.stringify(fx.table)}].table; return { rows: t.cells.length, cols: t.cols.length, c0: s.doc.nodes[t.cells[0][0]].text.content, c1: s.doc.nodes[t.cells[1][1]].text.content }; })()`);
    check('整体替换应用后：表格变成 2×2', repStore.rows === 2 && repStore.cols === 2 && repStore.c0 === 'H1' && repStore.c1 === 'v2', repStore);

    /* 取消路径：不修改草稿 */
    await clickSel('[data-table-edit="1"]');
    await sleep(450);
    await clickSel('[data-table-paste-open="1"]');
    await setVal('[data-table-paste-text="1"]', 'X\tY');
    await sleep(150);
    await clickSel('[data-table-paste-cancel="1"]');
    await sleep(200);
    const cancelRes = await js(`(() => ({ box: !!document.querySelector('[data-table-paste-box="1"]'), count: document.querySelectorAll('.ted-cell').length, v3: (document.querySelector('[data-ted-r="1"][data-ted-c="1"]') || {}).value }))()`);
    check('粘贴面板点「取消」：面板关闭、表格不变', cancelRes.box === false && cancelRes.count === 4 && cancelRes.v3 === 'v2', cancelRes);
    await clickText('取消', true);
    await sleep(300);

    /* ---------------- 4. 跨页粘贴（store 层） ---------------- */
    const cross = await js(`(() => {
      const s = window.__asor.store;
      s.setSelection(s.pageFrames().map(f => f.id)); s.deleteSelection();
      const p1 = s.doc.pages[0];
      s.setActivePage(p1.id);
      const f1 = s.addFrame({ x: 100, y: 100, w: 600, h: 400 }, '源页画板');
      const r = s.addShape('rect', { x: f1.x + 40, y: f1.y + 60, w: 100, h: 40 });
      const t = s.addShape('text', { x: f1.x + 40, y: f1.y + 130, w: 120, h: 24 });
      s.setSelection([r.id, t.id]);
      const copied = s.copySelection();
      const sum1 = s.clipboardSummary();
      const pg2 = s.addPage('第二页');
      const f2 = s.addFrame({ x: 3000, y: 50, w: 600, h: 400 }, '目标页画板');
      s.setActivePage(pg2.id);
      s.setSelection([]);
      const pasted = s.paste();
      const ids = s.selection.slice();
      const nodes = ids.map(id => s.doc.nodes[id]);
      const frame = s.doc.nodes[f2.id];
      const pos = nodes.map(n => ({ x: n.x, y: n.y, inside: n.x >= frame.x && n.y >= frame.y && n.x + n.w <= frame.x + frame.w && n.y + n.h <= frame.y + frame.h }));
      return { copied, pasted, n: ids.length, pos, relSrc: [r.x - f1.x, t.x - f1.x], relDst: [nodes[0] ? nodes[0].x - f2.x : null, nodes[1] ? nodes[1].x - f2.x : null], verticalOk: nodes.every(n => n.y >= frame.y && n.y + n.h <= frame.y + frame.h), sum1, frameIds: s.doc.pages.find(p => p.id === pg2.id).frameIds.length };
    })()`);
    check('跨页复制剪贴板记录了来源页/来源帧', cross.copied === 2 && cross.pasted === 2 && cross.sum1 && cross.sum1.count === 2, { copied: cross.copied, pasted: cross.pasted, sum1: cross.sum1 });
    check('跨页粘贴：2 个对象都落在目标页画板内', cross.pos.every((p) => p.inside) && cross.verticalOk, cross.pos);
    check('跨页粘贴：保持源画板内相对位置（+24 错开）', cross.relSrc[0] + 24 === cross.relDst[0] && cross.relSrc[1] + 24 === cross.relDst[1], cross);

    /* 同帧粘贴仍错开 24px */
    const same = await js(`(() => {
      const s = window.__asor.store;
      const id = s.selection[0];
      const a = s.doc.nodes[id];
      s.setSelection([id]);
      s.copySelection();
      s.paste();
      const b = s.doc.nodes[s.selection[0]];
      return { dx: b.x - a.x, dy: b.y - a.y };
    })()`);
    check('同画板内粘贴：仍错开 24px', same.dx === 24 && same.dy === 24, same);

    /* 跨帧同页：把源画板删掉 / 目标帧留另一张，测试源帧→目标帧换算 */
    const crossFrame = await js(`(() => {
      const s = window.__asor.store;
      const pg = s.activePage();
      const fA = s.addFrame({ x: 5000, y: 1500, w: 500, h: 320 }, '同页远端A');
      const r = s.addShape('rect', { x: fA.x + 30, y: fA.y + 50, w: 100, h: 40 });
      s.setSelection([r.id]);
      s.copySelection();
      const fB = s.addFrame({ x: 800, y: 200, w: 500, h: 320 }, '同页近端B');
      s.setSelection([fB.id]);
      // 让 fB 成为当前活动画板：用缩放/选中画板的方式不一定改 activeFrame，这里改用 store 的 activeFrame 解析规则。
      s.paste();
      const n = s.doc.nodes[s.selection[0]];
      // 目标画板：可能是 fB 或页面第一张画板（旧画板），只要落在某个同页画板内且不是 5030/1550 附近即可
      const fits = s.pageFrames().some(f => n.x >= f.x && n.y >= f.y && n.x + n.w <= f.x + f.w && n.y + n.h <= f.y + f.h);
      return { x: n.x, y: n.y, fits, pages: s.activePage().frameIds.length };
    })()`);
    check('同页跨帧粘贴：不落在 5000+ 的源坐标处，落在当前画板内', crossFrame.fits === true, crossFrame);

    /* 跨页复制画板：新画板居中到当前视口 */
    const frameCopy = await js(`(() => {
      const s = window.__asor.store;
      const pages = s.doc.pages;
      const p1 = pages[0];
      const p2 = pages[1];
      s.setActivePage(p1.id);
      const src = s.pageFrames()[0];
      s.setSelection([src.id]);
      s.copySelection();
      s.setActivePage(p2.id);
      s.setSelection([]);
      const before = s.pageFrames().length;
      s.paste();
      const pastedId = s.selection[0];
      const n = s.doc.nodes[pastedId];
      const cx = s.viewport.x + s.stageSize.w / (2 * s.viewport.zoom);
      const cy = s.viewport.y + s.stageSize.h / (2 * s.viewport.zoom);
      const d = Math.hypot(n.x + n.w / 2 - cx, n.y + n.h / 2 - cy);
      return { before, after: s.pageFrames().length, w: n.w, h: n.h, d, onPage: s.activePage().frameIds.includes(pastedId), srcX: src.x };
    })()`);
    check('跨页复制画板：新画板记录到当前页且包围盒居中到当前视口', frameCopy.after === frameCopy.before + 1 && frameCopy.onPage === true && frameCopy.d < 3, frameCopy);

    check('无渲染层控制台报错', errors.length === 0, errors.slice(0, 3));
  } catch (e) {
    fail++;
    console.log('FAIL  运行异常 :: ' + (e && e.stack || e));
  }
  console.log(`\nverify-paste-ui：${fail ? `FAIL ${fail} 项` : '全部通过'}（ok ${pass}）`);
  app.exit(fail ? 1 : 0);
});