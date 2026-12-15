// 第十三轮样式批改能力探针（只测量，不改产品代码）
// 用法：node scripts/start-electron.mjs --app scripts/probe-r13-style.cjs
// 产出：.verify/r13/style-probe.json + before.png / token.png / flat.png
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.verify', 'r13');
fs.mkdirSync(OUT, { recursive: true });

protocol.registerSchemesAsPrivileged([
  { scheme: 'asr', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

  // 工作区首页 → 新建空白原型 → 编辑器挂载 window.__asor
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.includes('新建原型')); if(b) b.click(); })()`, 'new');
  await sleep(600);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>/空白/.test(e.textContent)); if(b) b.click(); })()`, 'blank');
  await sleep(300);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='创建原型'); if(b) b.click(); })()`, 'create');
  await sleep(3200);

  const ready = await js('({ hasAsor: !!window.__asor, frames: window.__asor ? window.__asor.store.pageFrames().length : -1 })', 'ready');
  console.log('READY', JSON.stringify(ready));

  const setup = await js(
    `(() => { try {
      const s = window.__asor.store;
      const P = window.__asor.presets;
      const find = (id) => P.find((p) => p.id === id);
      // 清空示例内容，只留一张干净画板，保证截图可读
      s.run('清空示例', () => {
        s.doc.nodes = {};
        s.doc.pages = [{ id: 'p_probe', name: '页面 1', frameIds: [] }];
        s.doc.prototype.links = [];
        s.doc.datasets = [];
        s.doc.prototype.startFrameId = null;
      });
      const frame = s.addFrame({ x: 0, y: 0, w: 760, h: 820 }, '样式测试');
      s.setStartFrame(frame.id);
      const nav = s.insertPreset(find('nav-side'), { x: frame.x + 16, y: frame.y + 72 });
      const btn = s.insertPreset(find('btn-primary'), { x: frame.x + 620, y: frame.y + 72 });
      const table = s.insertPreset(find('table'), { x: frame.x + 220, y: frame.y + 240 });
      if (table) s.setTableTheme(table.id, 'table-zebra');
      s.setSelection([]);
      window.__probe = {
        ids: { frame: frame.id, nav: nav && nav.id, btn: btn && btn.id, table: table && table.id },
        walk: (rootId) => {
          const out = [];
          const ids = [rootId];
          while (ids.length) {
            const id = ids.shift();
            const n = s.doc.nodes[id];
            if (!n) continue;
            out.push(n);
            for (const c of n.children || []) ids.push(c);
          }
          return out;
        },
        colors: (rootId) => {
          const out = [];
          for (const n of window.__probe.walk(rootId)) {
            if (typeof n.fill === 'string') out.push(n.fill.toLowerCase());
            if (n.text && typeof n.text.color === 'string') out.push(n.text.color.toLowerCase());
            if (n.stroke && typeof n.stroke.color === 'string') out.push(n.stroke.color.toLowerCase());
          }
          return out;
        },
      };
      return { ...window.__probe.ids, nodes: Object.keys(s.doc.nodes).length };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'setup',
  );
  console.log('SETUP', JSON.stringify(setup));
  await sleep(800);
  fs.writeFileSync(path.join(OUT, 'before.png'), (await win.webContents.capturePage()).toPNG());

  const token = await js(
    `(() => { try {
      const s = window.__asor.store;
      const ids = window.__probe.ids;
      const before = { table: window.__probe.colors(ids.table), nav: window.__probe.colors(ids.nav) };
      const touched = s.setStyleToken('brand', '#C8102E', 'doc');
      const after = { table: window.__probe.colors(ids.table), nav: window.__probe.colors(ids.nav) };
      const diff = (a, b) => a.filter((x, i) => b[i] !== undefined && b[i] !== x).length;
      return {
        touched,
        navChanged: diff(before.nav, after.nav),
        tableChanged: diff(before.table, after.table),
        tableBeforeColors: Array.from(new Set(before.table)),
        tableAfterColors: Array.from(new Set(after.table)),
        docToken: s.doc.styles && s.doc.styles.brand,
      };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'token',
  );
  console.log('TOKEN', JSON.stringify(token));
  await sleep(500);
  fs.writeFileSync(path.join(OUT, 'token.png'), (await win.webContents.capturePage()).toPNG());

  const flat = await js(
    `(() => { try {
      const s = window.__asor.store;
      const ids = window.__probe.ids;
      const before = Array.from(new Set(window.__probe.colors(ids.table)));
      const touched = s.restyleComponents({ fill: '#CCCCCC' }, 'doc');
      const after = window.__probe.colors(ids.table);
      const navAfter = Array.from(new Set(window.__probe.colors(ids.nav)));
      return {
        touched,
        tableBeforeColors: before,
        tableAfterColors: Array.from(new Set(after)),
        tableAllSame: after.length > 1 && after.every((c) => c === after[0]),
        navAfterColors: navAfter,
      };
    } catch (e) { return { error: String((e && e.message) || e) }; } })()`,
    'flat',
  );
  console.log('FLAT', JSON.stringify(flat));
  await sleep(500);
  fs.writeFileSync(path.join(OUT, 'flat.png'), (await win.webContents.capturePage()).toPNG());

  const api = await js(
    `(() => {
      const s = window.__asor.store;
      const names = [];
      for (const k of Object.getOwnPropertyNames(Object.getPrototypeOf(s))) if (/theme|style|token|restyle/i.test(k)) names.push(k);
      return { methods: names.sort(), hasBulkTableTheme: names.some((n) => /allTable|tablesTheme|restyleTable/i.test(n)) };
    })()`,
    'api',
  );
  console.log('API', JSON.stringify(api));

  const result = { at: new Date().toISOString(), ready, setup, token, flat, api };
  fs.writeFileSync(path.join(OUT, 'style-probe.json'), JSON.stringify(result, null, 2));
  app.exit(0);
});





