// 第十三轮 P0 验收（真实 Electron 窗口，零模拟）
// 用法：node scripts/start-electron.mjs --app scripts/verify-r13-p0.cjs
// 产出：.verify/r13-p0/result.json + system.png / dark.png
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.verify', 'r13-p0');
fs.mkdirSync(OUT, { recursive: true });

protocol.registerSchemesAsPrivileged([
  { scheme: 'asr', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (id, label, pass, detail) => {
  checks.push({ id, label, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${label} — ${detail}`);
};

app.whenReady().then(async () => {
  protocol.handle('asr', async (req) => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p === '') p = '/index.html';
    try {
      const d = await fs.promises.readFile(path.join(DIR, p));
      return new Response(new Uint8Array(d), { status: 200, headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
    } catch {
      return new Response('404', { status: 404 });
    }
  });

  const win = new BrowserWindow({ width: 1440, height: 900, backgroundColor: '#F4F6FA', show: true, skipTaskbar: true });
  await win.loadURL('asr://app/index.html');
  await sleep(2600);

  const js = async (code, label) => {
    try {
      return await win.webContents.executeJavaScript(code);
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      console.log(`JS_ERR ${label}: ${msg}`);
      return { error: msg };
    }
  };

  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.includes('新建原型')); if(b) b.click(); })()`, 'new');
  await sleep(600);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>/空白/.test(e.textContent)); if(b) b.click(); })()`, 'blank');
  await sleep(300);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='创建原型'); if(b) b.click(); })()`, 'create');
  await sleep(3200);

  const setup = await js(
    `(() => { try {
      const s = window.__asor.store;
      const P = window.__asor.presets;
      const find = (id) => P.find((p) => p.id === id);
      s.run('清空示例', () => {
        s.doc.nodes = {};
        s.doc.pages = [{ id: 'p_probe', name: '页面 1', frameIds: [] }];
        s.doc.prototype.links = [];
        s.doc.datasets = [];
        s.doc.prototype.startFrameId = null;
        s.doc.styles = {};
        s.doc.componentStyles = [];
      });
      const frame = s.addFrame({ x: 0, y: 0, w: 980, h: 860 }, 'P0 验收');
      s.setStartFrame(frame.id);
      s.insertPreset(find('nav-side'), { x: frame.x + 16, y: frame.y + 72 });
      s.insertPreset(find('btn-primary'), { x: frame.x + 820, y: frame.y + 72 });
      const t1 = s.insertPreset(find('table'), { x: frame.x + 220, y: frame.y + 200 });
      const t2 = s.insertPreset(find('table'), { x: frame.x + 220, y: frame.y + 480 });
      if (t1) s.setTableTheme(t1.id, 'table-zebra');
      if (t2) s.setTableTheme(t2.id, 'table-line');
      s.setSelection([]);
      window.__p0 = {
        ids: { frame: frame.id, t1: t1 && t1.id, t2: t2 && t2.id },
        table: (id) => s.doc.nodes[id] && s.doc.nodes[id].table,
        fills: (id) => {
          const m = window.__p0.table(id);
          const out = [];
          const walk = (nid) => {
            const n = s.doc.nodes[nid];
            if (!n) return;
            if (typeof n.fill === 'string') out.push(n.fill.toLowerCase());
            if (n.stroke && typeof n.stroke.color === 'string') out.push(n.stroke.color.toLowerCase());
            if (n.text && typeof n.text.color === 'string') out.push(n.text.color.toLowerCase());
            (n.children || []).forEach(walk);
          };
          walk(id);
          return out.sort();
        },
        text: (id) => {
          const m = window.__p0.table(id);
          const out = [];
          m.cells.forEach((row) => row.forEach((c) => { const n = s.doc.nodes[c]; if (n && n.text) out.push(n.text.content); }));
          return out;
        },
      };
      return { t1: !!t1, t2: !!t2, nodes: Object.keys(s.doc.nodes).length };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'setup',
  );
  console.log('SETUP', JSON.stringify(setup));

  // A1：批量刷系统主题 + 改表头令牌 → 两张表同时换皮，文案不变
  const a1 = await js(
    `(() => { try {
      const s = window.__asor.store;
      const { t1, t2 } = window.__p0.ids;
      const textBefore = window.__p0.text(t1).join('|');
      const bulk = s.applyTableThemeAll('table-system', 'doc');
      const headOf = (id) => {
        const m = window.__p0.table(id);
        const n = m && m.headerFill ? s.doc.nodes[m.headerFill] : null;
        return n ? String(n.fill).toLowerCase() : null;
      };
      const afterSystem = { t1: headOf(t1), t2: headOf(t2) };
      const hit = s.setStyleToken('tableHeaderBg', '#FFE9CC', 'doc');
      const afterToken = { t1: headOf(t1), t2: headOf(t2) };
      const surface = window.__p0.table(t1) ? String(s.doc.nodes[window.__p0.table(t1).surface].fill).toLowerCase() : null;
      const textAfter = window.__p0.text(t1).join('|');
      return {
        bulk, hit, afterSystem, afterToken, surface,
        textKept: textBefore === textAfter,
        themeIds: [window.__p0.table(t1).themeId, window.__p0.table(t2).themeId],
      };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'A1',
  );
  console.log('A1', JSON.stringify(a1));
  await sleep(400);
  fs.writeFileSync(path.join(OUT, 'system.png'), (await win.webContents.capturePage()).toPNG());
  check('A1', '批量系统主题 + 表头令牌联动', a1.bulk && a1.bulk.tables === 2 && a1.afterToken.t1 === '#ffe9cc' && a1.afterToken.t2 === '#ffe9cc' && a1.textKept, JSON.stringify({ tables: a1.bulk && a1.bulk.tables, t1: a1.afterToken && a1.afterToken.t1, t2: a1.afterToken && a1.afterToken.t2, textKept: a1.textKept }));

  // A2：一键切回固定主题（旧 8 套不随令牌漂移）
  const a2 = await js(
    `(() => { try {
      const s = window.__asor.store;
      const { t1, t2 } = window.__p0.ids;
      const r = s.applyTableThemeAll('table-dark', 'doc');
      const headOf = (id) => {
        const m = window.__p0.table(id);
        const n = m && m.headerFill ? s.doc.nodes[m.headerFill] : null;
        return n ? String(n.fill).toLowerCase() : null;
      };
      const darkHeads = [headOf(t1), headOf(t2)];
      // 旧主题必须冻结：把 tableBorder 改成紫色，再刷 zebra，线色仍应是主题自带 #E8EEF8
      s.setStyleToken('tableBorder', '#7B1FA2', 'doc');
      s.applyTableThemeAll('table-zebra', 'doc');
      const rule = window.__p0.table(t1);
      const lineNode = rule && rule.rules && rule.rules[0] ? s.doc.nodes[rule.rules[0]] : null;
      return { r, heads: darkHeads, zebraLine: lineNode && lineNode.stroke ? lineNode.stroke.color.toLowerCase() : null };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'A2',
  );
  console.log('A2', JSON.stringify(a2));
  await sleep(400);
  fs.writeFileSync(path.join(OUT, 'dark.png'), (await win.webContents.capturePage()).toPNG());
  check('A2', '固定主题不受令牌影响', a2.r && a2.r.tables === 2 && a2.heads[0] === '#141a26' && a2.heads[1] === '#141a26' && a2.zebraLine === '#e8eef8', JSON.stringify(a2));

  // A3：批量统一组件样式时表格被保护（颜色多重集不变）
  const a3 = await js(
    `(() => { try {
      const s = window.__asor.store;
      const { t1 } = window.__p0.ids;
      const before = window.__p0.fills(t1).join(',');
      const nav = s.doc.nodes[Object.keys(s.doc.nodes).find((id) => /nav/i.test(s.doc.nodes[id].name))];
      const navBefore = nav ? String(nav.fill) : null;
      const count = s.restyleComponents({ fill: '#CCCCCC' }, 'doc');
      const after = window.__p0.fills(t1).join(',');
      return { count, tableSame: before === after, navBefore, navAfter: nav ? String(nav.fill) : null };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'A3',
  );
  console.log('A3', JSON.stringify(a3));
  check('A3', 'restyleComponents 跳过表格', a3.tableSame === true && a3.count > 0, JSON.stringify({ count: a3.count, tableSame: a3.tableSame }));

  // A4：主题包导出 → 改坏 → 导入还原；坏包拒绝
  const a4 = await js(
    `(() => { try {
      const s = window.__asor.store;
      s.setStyleToken('brand', '#C8102E', 'doc');
      const pack = s.exportThemePack('客户A·红');
      const serialized = JSON.stringify(pack);
      s.setStyleToken('brand', '#3E6BE0', 'doc');
      const back = s.applyThemePack(JSON.parse(serialized));
      const bad = s.applyThemePack({ schema: 'asr-theme/2', tokens: { brand: 'red' } });
      return {
        bytes: serialized.length,
        tokenCount: Object.keys(pack.tokens).length,
        restored: s.doc.styles && s.doc.styles.brand,
        tableThemeId: pack.tableThemeId,
        backOk: back.ok,
        badOk: bad.ok,
        badError: bad.errors[0],
      };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'A4',
  );
  console.log('A4', JSON.stringify(a4));
  check('A4', '主题包导出/导入/坏包拒绝', a4.backOk === true && a4.restored === '#C8102E' && a4.badOk === false && !!a4.badError && a4.bytes < 20000, JSON.stringify(a4));

  // A5：导出体检新增「游离样式」，且 severity=warn 不阻断
  const a5 = await js(
    `(() => { try {
      const A = window.__asor;
      const s = A.store;
      const html = A.exportHtml();
      const gate = A.api.runGate(s.doc, html, { shell: true, hotspots: false, watermark: false });
      const item = gate.find((g) => g.id === 'stray-style');
      return { has: !!item, pass: item && item.pass, severity: item && item.severity, detail: item && item.detail, gateCount: gate.length };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'A5',
  );
  console.log('A5', JSON.stringify(a5));
  check('A5', 'gate 游离样式 warn 级', a5.has === true && a5.severity === 'warn', JSON.stringify(a5));

  // A6：旧文档零迁移 —— 没有 table 字段的 group 当作普通 group，导出字节口径由旧门禁验证
  const a6 = await js(
    `(() => { try {
      const s = window.__asor.store;
      const t = window.__p0.table(window.__p0.ids.t1);
      const sample = s.doc.nodes[t.cells[1][0]];
      return { cellExists: !!sample, schema: s.doc.schemaVersion, styles: Object.keys(s.doc.styles || {}).length };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'A6',
  );
  console.log('A6', JSON.stringify(a6));
  check('A6', '文档结构未破坏', a6.cellExists === true && a6.schema === '1.0.0', JSON.stringify(a6));

  // A7：UI 冒烟 —— 管理样式 → 令牌·批量 里能看到表格批量与主题包入口
  await js(`(() => { const b = document.querySelector('.sm-open'); if (b) b.click(); })()`, 'A7-open');
  await sleep(350);
  await js(
    `(() => { const t = [...document.querySelectorAll('.sm-tabs button')].find((b) => b.textContent.includes('令牌')); if (t) t.click(); })()`,
    'A7-tab',
  );
  await sleep(350);
  const a7 = await js(
    `(() => { try {
      const pop = document.querySelector('.sm-pop');
      const text = pop ? pop.textContent : '';
      const selects = pop ? [...pop.querySelectorAll('select')] : [];
      const themeSel = selects.find((s) => [...s.options].some((o) => o.textContent.includes('系统主题')));
      const close = document.querySelector('.sm-close');
      if (close) close.click();
      return {
        open: !!pop,
        hasTableTheme: text.includes('表格主题 · 一次刷全表'),
        hasPack: text.includes('主题包 .asr-theme.json'),
        hasSystemOption: !!themeSel,
        optionCount: themeSel ? themeSel.options.length : 0,
      };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'A7',
  );
  console.log('A7', JSON.stringify(a7));
  check('A7', '管理面板 UI 入口', a7.hasTableTheme === true && a7.hasPack === true && a7.hasSystemOption === true, JSON.stringify(a7));

  const summary = {
    at: new Date().toISOString(),
    total: checks.length,
    passed: checks.filter((c) => c.pass).length,
    checks,
    a1, a2, a3, a4, a5, a7,
  };
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(summary, null, 2));
  console.log(`SUMMARY ${summary.passed}/${summary.total}`);
  app.exit(summary.passed === summary.total ? 0 : 1);
});
