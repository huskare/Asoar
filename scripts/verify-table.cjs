// 第五轮 T9 正式验收：表格结构化改造（真实 Electron 窗口，store + DOM 双层断言）
// 用法：node scripts/start-electron.mjs --app scripts/verify-table.cjs
// 退出码：0 全绿 / 1 有断言失败
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.verify', 'r6');
fs.mkdirSync(OUT, { recursive: true });

protocol.registerSchemesAsPrivileged([
  { scheme: 'asr', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RESULT = [];
const check = (name, pass, detail) => {
  RESULT.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};

app.whenReady().then(async () => {
  protocol.handle('asr', async (req) => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p === '') p = '/index.html';
    const f = path.join(DIR, p);
    try {
      const d = await fs.promises.readFile(f);
      return new Response(new Uint8Array(d), { status: 200, headers: { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' } });
    } catch {
      return new Response('404', { status: 404 });
    }
  });

  const win = new BrowserWindow({ width: 1440, height: 900, backgroundColor: '#F4F6FA', show: true, skipTaskbar: true, webPreferences: { contextIsolation: true } });
  await win.loadURL('asr://app/index.html');
  const js = (c) => win.webContents.executeJavaScript(c);
  const jsTry = async (c) => {
    try {
      return await js(c);
    } catch (e) {
      return { __error: String(e && e.message ? e.message : e) };
    }
  };
  const shot = async (name) => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
  };

  await sleep(2600);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='新建原型'); b&&b.click(); })()`);
  await sleep(600);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.includes('空白画布')); b&&b.click(); })()`);
  await sleep(200);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='创建原型'); b&&b.click(); })()`);
  await sleep(3200);

  /* ---------------------------------------------------------------- */
  /* 1. 插入预设：结构 / 几何 / 默认文案                                */
  /* ---------------------------------------------------------------- */
  const base = await jsTry(`(() => {
    const s = window.__asor.store;
    s.setSelection(s.pageFrames().map(f => f.id)); s.deleteSelection();
    const f = s.addFrame({ x: 160, y: 120, w: 1200, h: 780 }, '后台 · 表格');
    const p = window.__asor.presets.find(x => x.id === 'table');
    const n = s.insertPreset(p, { x: f.x + 80, y: f.y + 110 });
    s.setSelection([n.id]);
    s.zoomToSelection(s.stageSize.w, s.stageSize.h, 110);
    const m = n.table;
    return {
      id: n.id, w: n.w, h: n.h, kids: n.children.length,
      cols: m.cols.length, rows: m.cells.length, rules: m.rules.length, fills: m.rowFills.length,
      themeId: m.themeId, rowh: m.rowh, zebra: m.zebra,
      head: m.cells[0].map(id => s.doc.nodes[id].text.content),
      widths: m.cols.map(c => c.w),
    };
  })()`);
  check('T1 预设结构 = 4 列 / 4 行(含表头) / 25 子层', base.cols === 4 && base.rows === 4 && base.kids === 25, base);
  check('T1 默认几何 520×204（42 + 3×54）', base.w === 520 && base.h === 204, { w: base.w, h: base.h });
  check('T1 默认列宽 104/216/96/104 合计=总宽', JSON.stringify(base.widths) === '[104,216,96,104]' && base.widths.reduce((a, b) => a + b, 0) === base.w, base.widths);
  check('T1 默认文案与方案一致', JSON.stringify(base.head) === JSON.stringify(['序号', '项目名称', '状态', '金额']), base.head);
  await sleep(500);
  await shot('v01-insert.png');

  /* ---------------------------------------------------------------- */
  /* 2. 8 套主题：文案零变化 + 表头色/行高按主题生效                     */
  /* ---------------------------------------------------------------- */
  const themes = await jsTry(`(() => {
    const s = window.__asor.store;
    const root = s.doc.nodes[${JSON.stringify(base.id)}];
    const ids = ['table-line','table-zebra','table-plain','table-card','table-dark','table-finance','table-compact','table-mobile'];
    const snap = () => root.table.cells.map(r => r.map(id => s.doc.nodes[id].text.content).join('|')).join('/');
    const before = snap();
    const out = ids.map(id => {
      s.setTableTheme(root.id, id);
      const hf = root.table.headerFill ? s.doc.nodes[root.table.headerFill] : null;
      return { id, themeId: root.table.themeId, rowh: root.table.rowh, zebra: root.table.zebra, headFill: hf ? hf.fill : null, same: snap() === before };
    });
    return { before, out, w: root.w, h: root.h };
  })()`);
  const allSame = themes.out.every((t) => t.same && t.themeId === t.id);
  const distinctFills = new Set(themes.out.map((t) => t.headFill)).size;
  const rowhSet = new Set(themes.out.map((t) => t.rowh));
  check('T2 8 套主题逐一应用，单元格文案零变化', allSame, themes.out.map((t) => `${t.id}:${t.same}`).join(' '));
  check('T2 表头底色至少 5 种（角色确实分开）', distinctFills >= 5, { distinctFills, fills: themes.out.map((t) => t.headFill) });
  check('T2 紧凑 32 / 移动 56 行高生效', rowhSet.has(32) && rowhSet.has(56), [...rowhSet]);

  /* ---------------------------------------------------------------- */
  /* 3. 手动开关不被主题洗掉；切主题回落到主题默认                        */
  /* ---------------------------------------------------------------- */
  const opts = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    s.setTableTheme(root.id, 'table-line');
    s.setTableOption(root.id, { rowh: 70, zebra: true });
    const afterManual = { rowh: root.table.rowh, zebra: root.table.zebra };
    s.setTableOption(root.id, { headerCol: true });
    const afterToggle = { rowh: root.table.rowh, zebra: root.table.zebra, headerCol: root.table.headerCol };
    s.setTableTheme(root.id, 'table-mobile');
    const afterTheme = { rowh: root.table.rowh, zebra: root.table.zebra };
    s.setTableOption(root.id, { rowh: 54, zebra: false, headerCol: false });
    return { afterManual, afterToggle, afterTheme };
  })()`);
  check('T2 手动行高/斑马纹在后续 setTableOption 间保留', opts.afterToggle.rowh === 70 && opts.afterToggle.zebra === true, opts.afterToggle);
  check('T2 切主题回落到主题默认行高（移动 56）', opts.afterTheme.rowh === 56, opts.afterTheme);

  /* ---------------------------------------------------------------- */
  /* 4. 4 → 10 列：几何重算、子层数、总宽 = 列宽之和                     */
  /* ---------------------------------------------------------------- */
  const ten = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    for (let i = 0; i < 6; i += 1) s.addTableColumn(root.id);
    const sum = root.table.cols.reduce((a, c) => a + c.w, 0);
    return { cols: root.table.cols.length, w: root.w, sum, kids: root.children.length, h: root.h,
      lastColName: s.doc.nodes[root.table.cells[0][9]].name, lastHead: s.doc.nodes[root.table.cells[0][9]].text.content };
  })()`);
  check('T3 加到 10 列：模型 / 总宽 / 子层一致', ten.cols === 10 && ten.w === ten.sum && ten.w === 1096 && ten.kids === 49, ten);
  await sleep(400);
  await shot('v02-ten-cols.png');

  /* ---------------------------------------------------------------- */
  /* 5. 画布列尺：C1..C10 按钮 + 「+」加列/加行（DOM 真点击）            */
  /* ---------------------------------------------------------------- */
  const ruler = await jsTry(`(() => {
    const cols = document.querySelectorAll('[data-table-col]').length;
    const rows = document.querySelectorAll('[data-table-row]').length;
    const handles = document.querySelectorAll('[data-table-handle]').length;
    const meta = (document.querySelector('.as-tbl-meta') || {}).textContent || '';
    return { cols, rows, handles, meta, visible: !!document.querySelector('[data-table-ruler]') };
  })()`);
  check('T6 列尺渲染 C1–C10 / 3 行号 / 9 个边界手柄', ruler.visible && ruler.cols === 10 && ruler.rows === 3 && ruler.handles === 9, ruler);

  const clickAdd = await jsTry(`(async () => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    const c = document.querySelector('[data-table-add-col]'); if (c) c.click();
    await new Promise(r => setTimeout(r, 120));
    const r = document.querySelector('[data-table-add-row]'); if (r) r.click();
    await new Promise(r => setTimeout(r, 120));
    return { cols: root.table.cols.length, rows: root.table.cells.length, kids: root.children.length, selLen: s.selection.length };
  })()`);
  check('T5 列尺「+」加列 → 11 列，「+」加行 → 5 行(含表头)', clickAdd.cols === 11 && clickAdd.rows === 5 && clickAdd.kids === 66, clickAdd);
  const undone = await jsTry(`(() => {
    const s = window.__asor.store;
    s.undo(); s.undo();
    const root = s.doc.nodes[${JSON.stringify(base.id)}];
    return { cols: root.table.cols.length, rows: root.table.cells.length, canRedo: s.canRedo() };
  })()`);
  check('T5 加列/加行各一条历史（两次撤销回到 10 列 4 行）', undone.cols === 10 && undone.rows === 4, undone);

  /* ---------------------------------------------------------------- */
  /* 6. 粘贴重建：10 列 × 6 行(含表头)，主题/列宽保留                    */
  /* ---------------------------------------------------------------- */
  const matrix = [
    ['代码', '产品', '规模', '日期', '负责人', '区域', '渠道', '单价', '数量', '金额'],
    ['A01', '稳健增利', '1.2 亿', '2026-01', '陈婷', '华南', '直销', '1.02', '30 万', '306,000'],
    ['A02', '科创 50', '8000 万', '2025-11', '李昊', '华东', '代销', '0.98', '50 万', '490,000'],
    ['A03', '现金管理', '166 万', '2026-02', '王琳', '华北', '直销', '1.00', '16.6 万', '166,000'],
    ['A04', '红利低波', '420 万', '2025-12', '赵磊', '西南', '银行', '1.05', '42 万', '441,000'],
    ['A05', '纳指 100', '210 万', '2026-03', '周敏', '华南', '券商', '1.11', '21 万', '233,100'],
  ];
  const paste = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    s.setTableTheme(root.id, 'table-line');
    s.setTableData(root.id, ${JSON.stringify(matrix)});
    const sum = root.table.cols.reduce((a, c) => a + c.w, 0);
    return { cols: root.table.cols.length, rows: root.table.cells.length, h: root.h, w: root.w, sum,
      kids: root.children.length, selLen: s.selection.length, selIsRoot: s.selection[0] === root.id,
      head: root.table.cells[0].map(id => s.doc.nodes[id].text.content) };
  })()`);
  check('T4 粘贴 10 列 × 6 行：列/行/高度/子层全部重建', paste.cols === 10 && paste.rows === 6 && paste.h === 312 && paste.kids === 73, paste);
  check('T4 粘贴后表头 = 剪贴板首行', JSON.stringify(paste.head) === JSON.stringify(matrix[0]), paste.head);
  check('T4 粘贴后选区落回表格（列尺不消失）', paste.selIsRoot === true, { selLen: paste.selLen });
  await sleep(400);
  await shot('v03-paste.png');

  /* ---------------------------------------------------------------- */
  /* 7. 列宽拖拽（真实 pointer 事件）：一条历史、可撤销可重做             */
  /* ---------------------------------------------------------------- */
  const dragPrep = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    const h = document.querySelector('[data-table-handle="2"]');
    if (!h) return { err: 'no-handle' };
    const r = h.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 40), before: root.table.cols[1].w, zoom: s.viewport.zoom };
  })()`);
  if (dragPrep.err) {
    check('T5 列宽拖拽手柄存在', false, dragPrep);
  } else {
    await js(`(() => { const h = document.querySelector('[data-table-handle="2"]');
      h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: ${dragPrep.x}, clientY: ${dragPrep.y}, pointerId: 1, isPrimary: true })); })()`);
    await sleep(200);
    await js(`(() => { window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: ${dragPrep.x + 64}, clientY: ${dragPrep.y}, pointerId: 1, isPrimary: true })); })()`);
    await sleep(160);
    await shot('v04-drag.png');
    await js(`(() => { window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: ${dragPrep.x + 64}, clientY: ${dragPrep.y}, pointerId: 1, isPrimary: true })); })()`);
    await sleep(300);
    const drag = await jsTry(`(() => {
      const s = window.__asor.store;
      const read = () => { const r = s.doc.nodes[${JSON.stringify(base.id)}]; return { w: r.table.cols[1].w, total: r.w }; };
      const after = read().w;
      const label = s.undoLabel();
      s.undo();
      const back = read().w;
      s.redo();
      const again = read().w;
      return { before: ${dragPrep.before}, after, back, again, label, totalAfter: read().total, zoom: s.viewport.zoom };
    })()`);
    const expected = dragPrep.before + Math.round(64 / dragPrep.zoom);
    check('T5 拖拽改宽（±3px 内）', Math.abs(drag.after - expected) <= 3, { ...drag, expected });
    check('T5 一次拖拽 = 一条历史，撤销回到原宽、重做恢复', drag.back === dragPrep.before && drag.again === drag.after && drag.label === '调整列宽', drag);
  }

  /* ---------------------------------------------------------------- */
  /* 8. 整列选中 + 列属性块                                             */
  /* ---------------------------------------------------------------- */
  const colSel = await jsTry(`(() => {
    const s = window.__asor.store;
    const b = document.querySelector('[data-table-col="3"]'); if (b) b.click();
    return null;
  })()`);
  await sleep(400);
  const colPanel = await jsTry(`(() => {
    const s = window.__asor.store;
    const p = document.querySelector('[data-table-col-panel]');
    return { sel: s.selection.length, panel: !!p, head: p ? p.querySelector('.tbl-col-h').innerText.replace(/\\n/g, ' ') : '',
      attr: !!document.querySelector('[data-table-col-panel] input') };
  })()`);
  check('T6 点列尺 C3 选中整列（表头 + 5 行 = 6 格）+ 列属性块', colPanel.sel === 6 && colPanel.panel && colPanel.attr, colPanel);
  void colSel;

  /* ---------------------------------------------------------------- */
  /* 9. 样式入口守卫：按钮样式不能把表压平                              */
  /* ---------------------------------------------------------------- */
  const guard = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    s.setSelection([root.id]);
    const before = JSON.stringify(root.table.cells.flat().map(id => [s.doc.nodes[id].fill, s.doc.nodes[id].text.color, s.doc.nodes[id].text.content]));
    const touched = s.applyComponentStyle('btn-primary');
    const after = JSON.stringify(root.table.cells.flat().map(id => [s.doc.nodes[id].fill, s.doc.nodes[id].text.color, s.doc.nodes[id].text.content]));
    return { touched, same: before === after };
  })()`);
  check('T0 表格上有按钮样式守卫：0 图层被改，文案/配色原样', guard.touched === 0 && guard.same === true, guard);

  // 表格上的样式下拉 = 8 套表格主题；普通矩形上仍是 5 条按钮样式（入口按类型过滤）
  await sleep(400);
  await js(`(() => { const b = document.querySelector('.style-line'); if (b) b.click(); })()`);
  await sleep(400);
  const tblMenu = await jsTry(`(() => {
    const items = [...document.querySelectorAll('[data-table-style] .style-item')];
    return { count: items.length, groups: [...new Set(items.map(i => (i.querySelector('.style-item-group') || {}).textContent || ''))] };
  })()`);
  await js(`(() => { const b = document.querySelector('.style-line'); if (b) b.click(); })()`);
  await sleep(200);
  check('T0 表格的样式下拉 = 8 套表格主题，分组标「表格」', tblMenu.count === 8 && tblMenu.groups.join() === '表格', tblMenu);

  const plainMenu = await jsTry(`(() => {
    const s = window.__asor.store;
    const r = s.addShape('rect', { x: 220, y: 640, w: 120, h: 40 });
    s.setSelection([]); s.setSelection([r.id]); s.touch();
    return { id: r.id };
  })()`);
  // 面板重渲染是异步的：轮询等样式行出现，再点开
  for (let i = 0; i < 20; i += 1) {
    const ok = await js(`!!document.querySelector('.panel-r .style-line')`);
    if (ok) break;
    await sleep(100);
  }
  await js(`(() => { const b = document.querySelector('.panel-r .style-line'); if (b) b.click(); })()`);
  await sleep(400);
  const rectMenu = await jsTry(`(() => {
    const items = [...document.querySelectorAll('.panel-r .style-pop .style-item')];
    return { count: items.length, groups: [...new Set(items.map(i => (i.querySelector('.style-item-group') || {}).textContent || ''))] };
  })()`);
  await js(`(() => { const b = document.querySelector('.panel-r .style-line'); if (b) b.click(); })()`);
  await sleep(200);
  check('T0 普通矩形的样式下拉不含表格主题（仍 5 条按钮样式）', rectMenu.count === 5 && !rectMenu.groups.includes('表格'), { rectMenu, id: plainMenu.id });

  /* ---------------------------------------------------------------- */
  /* 10. 导出：10 列全量进入 HTML，无 undefined                          */
  /* ---------------------------------------------------------------- */
  const exp = await jsTry(`(() => {
    const html = window.__asor.exportHtml();
    const heads = ${JSON.stringify(matrix[0])};
    const missing = heads.filter(h => !html.includes(h));
    // 产物自带运行时代码里会出现 "a === undefined" 这类合法判断，只查标记部分
    const markup = html.replace(/<script[\\s\\S]*?<\\/script>/g, '');
    const undefHits = (markup.match(/undefined/g) || []).length;
    return { len: html.length, missing, undefHits };
  })()`);
  check('导出：10 列表头全部出现在 HTML，标记里无 undefined', exp.missing.length === 0 && exp.undefHits === 0, exp);

  /* ---------------------------------------------------------------- */
  /* 11. 深色表头：表头文字转白，正文不变                                */
  /* ---------------------------------------------------------------- */
  const dark = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    s.setTableTheme(root.id, 'table-dark');
    const headNode = s.doc.nodes[root.table.cells[0][0]];
    const rowNode = s.doc.nodes[root.table.cells[1][0]];
    return { headColor: headNode.text.color, headFill: s.doc.nodes[root.table.headerFill].fill, rowColor: rowNode.text.color, head: headNode.text.content };
  })()`);
  check('T2 深色表头：表头白字 #FFFFFF + 深底 #141A26，正文仍深色', dark.headColor === '#FFFFFF' && dark.headFill === '#141A26' && dark.rowColor !== '#FFFFFF', dark);
  await sleep(500);
  await shot('v05-dark.png');

  /* ---------------------------------------------------------------- */
  /* 12. 旧文档（无 table 字段）：当普通 group，不崩、不迁移              */
  /* ---------------------------------------------------------------- */
  const legacy = await jsTry(`(() => {
    const s = window.__asor.store;
    const a = s.addShape('rect', { x: 260, y: 700, w: 100, h: 36 });
    const b = s.addShape('rect', { x: 380, y: 700, w: 100, h: 36 });
    s.setSelection([a.id, b.id]);
    const grouped = s.groupSelection();
    const gid = s.selection[0];
    const g = s.doc.nodes[gid];
    if (!g) return { err: 'no-group', grouped, sel: s.selection };
    const isNull = s.tableOf(g) === null;
    const before = { kids: (g.children || []).length, w: g.w, type: g.type };
    const changed = s.setTableTheme(gid, 'table-dark');
    const after = { kids: (g.children || []).length, w: s.doc.nodes[gid].w };
    return { gid, grouped, isNull, changed, before, after, hasTable: !!s.doc.nodes[gid].table };
  })()`);
  check('T8 旧文档普通 group：tableOf = null，setTableTheme 不生效也不改结构',
    legacy.err === undefined && legacy.isNull && legacy.changed === 0 && legacy.before.kids === legacy.after.kids && legacy.before.w === legacy.after.w && legacy.hasTable === false, legacy);

  /* ---------------------------------------------------------------- */
  /* 13. 多选框列（format = checkbox）：默认值 / 画布 / 导出 / 预览运行态   */
  /* ---------------------------------------------------------------- */
  const cbMatrix = [
    ['选择', '产品', '状态', '金额'],
    ['是', '稳健增利', '已生效', '1,280.00'],
    ['否', '科创 50', '待确认', '860.00'],
    ['是', '现金管理', '已生效', '2,400.00'],
    ['否', '红利低波', '草稿', '520.00'],
  ];
  const cbSetup = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    s.setTableTheme(root.id, 'table-line');
    const cols = [
      { w: 64, align: 'center', format: 'checkbox' },
      { w: 140, align: 'left' },
      { w: 100, align: 'left', format: 'status' },
      { w: 110, align: 'right' },
    ];
    s.setTableData(root.id, ${JSON.stringify(cbMatrix)}, cols);
    const c0 = root.table.cols[0];
    const wAuto = s.autoFitTableColumn(root.id, 0);
    return { cols: root.table.cols.length, rows: root.table.cells.length, format: c0.format, cb: c0.checkbox,
      w: c0.w, wAuto, codes: root.table.cells.slice(1).map(r => s.doc.nodes[r[0]].text.content) };
  })()`);
  check('CB1 切多选框：默认配置 = 9 个勾选值 / showLabel:false / selectAll:true / interactive:true / 主色 #3E6BE0',
    cbSetup.format === 'checkbox' && Array.isArray(cbSetup.cb && cbSetup.cb.checkedValues) && cbSetup.cb.checkedValues.length === 9 &&
      cbSetup.cb.showLabel === false && cbSetup.cb.selectAll === true && cbSetup.cb.interactive === true && cbSetup.cb.color === '#3E6BE0',
    { format: cbSetup.format, cb: cbSetup.cb });
  check('CB1 智能列宽：多选框列 ≥ 56 且为数字', typeof cbSetup.wAuto === 'number' && cbSetup.wAuto >= 56, { wAuto: cbSetup.wAuto, w: cbSetup.w });

  const cbCanvas = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    s.setSelection([root.id]);
    return { id: root.id };
  })()`);
  await sleep(500);
  await sleep(300);
  const cbDom = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    const ids = root.table.cells.slice(1).map(r => r[0]);
    const els = ids.map(id => document.querySelector('[data-node-id="' + id + '"]'));
    const headEl = document.querySelector('[data-node-id="' + root.table.cells[0][0] + '"]');
    return { tchk: els.map(e => e ? e.dataset.tchk : null), text: els.map(e => e ? e.textContent : null),
      headTchk: headEl ? headEl.dataset.tchk : null, headText: headEl ? headEl.textContent : null,
      ids, allCount: document.querySelectorAll('[data-node-id]').length,
      sample: Array.from(document.querySelectorAll('[data-node-id]')).slice(0, 5).map(e => e.getAttribute('data-node-id')),
      rootVisible: root.visible, cellVisible: s.doc.nodes[ids[0]] && s.doc.nodes[ids[0]].visible,
      frames: s.pageFrames().map(f => f.id), parent: s.doc.nodes[ids[0]] && s.doc.nodes[ids[0]].parentId };
  })()`);
  check('CB2 画布：数据行 data-tchk = 1/0/1/0，默认不显示原文（文案为空）',
    JSON.stringify(cbDom.tchk) === '["1","0","1","0"]' && JSON.stringify(cbDom.text) === '["","","",""]', cbDom);
  check('CB2 画布：表头全选框 data-tchk=all + 保留表头文字「选择」',
    cbDom.headTchk === 'all' && cbDom.headText === '选择', { headTchk: cbDom.headTchk, headText: cbDom.headText });
  await shot('v06-checkbox-canvas.png');

  const cbHtml = await js('window.__asor.exportHtml()');
  const cbExportFile = path.join(OUT, 'checkbox-export.html');
  fs.writeFileSync(cbExportFile, cbHtml);
  const cbMark = {
    hasCss: cbHtml.includes('.asr-grid .asr-cb{'),
    hasAll: cbHtml.includes('data-cb-all="1"'),
    rowCount: (cbHtml.match(/data-cb="1"/g) || []).length,
    checkedCount: (cbHtml.match(/data-cv="1"/g) || []).length,
    hasInit: cbHtml.includes('__asrTblCheckInit'),
    hasRaw: cbHtml.includes('data-raw="是"'),
    hasHeadLabel: cbHtml.includes('class="asr-cbl">选择</span>'),
    hasDataLabel: cbHtml.includes('class="asr-cbl">是</span>') || cbHtml.includes('class="asr-cbl">否</span>'),
  };
  check('CB3 导出标记：表头全选（保留标题）+ 4 行复选框 + 2 行 checked + data-cv/data-raw + 运行时初始化，默认不带原文标签',
    cbMark.hasCss && cbMark.hasAll && cbMark.rowCount === 4 && cbMark.checkedCount === 2 && cbMark.hasInit && cbMark.hasRaw &&
      cbMark.hasHeadLabel && !cbMark.hasDataLabel,
    cbMark);

  if (cbMark.hasAll && cbMark.rowCount === 4) {
    const pw = new BrowserWindow({ width: 1100, height: 800, show: false, skipTaskbar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false } });
    await pw.loadFile(cbExportFile);
    await sleep(900);
    const cbRt = await pw.webContents.executeJavaScript(`(() => {
      const tbl = document.querySelector('.asr-tbl');
      const all = tbl.querySelector('.asr-cb[data-cb-all]');
      const rows = Array.prototype.slice.call(tbl.querySelectorAll('tbody tr')).map(tr => tr.querySelector('td .asr-cb'));
      const init = { all: all ? { checked: all.checked, ind: all.indeterminate, disabled: all.disabled } : null,
        rows: rows.map(c => ({ checked: c.checked, disabled: c.disabled })) };
      all.checked = true; all.dispatchEvent(new Event('change', { bubbles: true }));
      const afterAll = { rows: rows.map(c => c.checked), allInd: all.indeterminate, cvs: rows.map(c => c.getAttribute('data-cv')) };
      rows[0].click();
      const afterOne = { allChecked: all.checked, allInd: all.indeterminate, rows: rows.map(c => c.checked) };
      rows[0].click();
      const afterBack = { allChecked: all.checked, allInd: all.indeterminate, rows: rows.map(c => c.checked) };
      return { init, afterAll, afterOne, afterBack };
    })()`);
    pw.close();
    check('CB4 预览：初始半选态（2/4 勾选）、未禁用；表头全选→4 行全勾 + data-cv 同步、半选消失',
      cbRt.init.all && cbRt.init.all.ind === true && cbRt.init.all.checked === false && cbRt.init.all.disabled === false &&
        JSON.stringify(cbRt.init.rows.map((r) => r.checked)) === '[true,false,true,false]' &&
        JSON.stringify(cbRt.afterAll.rows) === '[true,true,true,true]' && cbRt.afterAll.allInd === false &&
        JSON.stringify(cbRt.afterAll.cvs) === '["1","1","1","1"]',
      cbRt);
    check('CB4 预览：取消一行→表头回到半选；再点上→表头全选、半选消失',
      cbRt.afterOne.allChecked === false && cbRt.afterOne.allInd === true &&
        JSON.stringify(cbRt.afterOne.rows) === '[false,true,true,true]' &&
        cbRt.afterBack.allChecked === true && cbRt.afterBack.allInd === false &&
        JSON.stringify(cbRt.afterBack.rows) === '[true,true,true,true]',
      { afterOne: cbRt.afterOne, afterBack: cbRt.afterBack });
  }

  const cbCustom = await jsTry(`(() => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    s.setTableColumn(root.id, 0, { checkbox: { checkedValues: ['否'], showLabel: true, selectAll: true, interactive: false, color: '#0F9D67' } });
    const html = window.__asor.exportHtml();
    return { hasLabel: html.includes('class="asr-cbl">否</span>'), hasGreen: html.includes('--cb:#0F9D67'),
      checkedCount: (html.match(/data-cv="1"/g) || []).length,
      disabledCount: (html.match(/class="asr-cb"[^>]*disabled/g) || []).length };
  })()`);
  check('CB5 自定义：checkedValues=[否] + showLabel + 主色 #0F9D67 + 只读 → 2 行勾选、显示原文「否」、5 个框 disabled（含表头）',
    cbCustom.hasLabel && cbCustom.hasGreen && cbCustom.checkedCount === 2 && cbCustom.disabledCount === 5, cbCustom);

  const cbDlg = await jsTry(`(async () => {
    const s = window.__asor.store; const root = s.doc.nodes[${JSON.stringify(base.id)}];
    s.setSelection([root.id]);
    await new Promise(r => setTimeout(r, 400));
    const btn = document.querySelector('[data-table-edit]');
    if (!btn) return { err: 'no-edit-btn' };
    btn.click();
    await new Promise(r => setTimeout(r, 400));
    const fmts = Array.prototype.slice.call(document.querySelectorAll('.ted-fmts button')).map(b => b.textContent.trim());
    const cbCells = document.querySelectorAll('.ted-cbcell').length;
    const sideBoxes = document.querySelectorAll('.ted-side .ted-chk input').length;
    const cancel = Array.prototype.slice.call(document.querySelectorAll('button')).find(b => b.textContent.trim() === '取消');
    if (cancel) cancel.click();
    await new Promise(r => setTimeout(r, 200));
    return { fmts, cbCells, sideBoxes };
  })()`);
  check('CB6 编辑数据弹窗：特殊格式 6 按钮（含 多选框）+ checkbox 列单元格显示框 + 侧栏 3 个配置开关',
    cbDlg.err === undefined && cbDlg.fmts.length === 6 && cbDlg.fmts.includes('多选框') && cbDlg.cbCells === 4 && cbDlg.sideBoxes === 3,
    cbDlg);

  /* ---------------------------------------------------------------- */
  const pass = RESULT.filter((r) => r.pass).length;
  const fail = RESULT.length - pass;
  const summary = { time: new Date().toISOString(), pass, fail, total: RESULT.length, items: RESULT };
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ pass, fail, total: RESULT.length }));
  console.log('FAILED', JSON.stringify(RESULT.filter((r) => !r.pass).map((r) => r.name)));
  app.exit(fail ? 1 : 0);
});
