/**
 * 第二十五轮验收（三）：编辑器（真实窗口，dist/ 渲染层）
 * 覆盖 R10（展开滚动区）/ R11（清伪母版标）/ R12（批量替换）/ R13（幽灵显示）/
 *      R14（重名编号）/ R15（悬空清理）/ R16（近似色合并）/ R17（孤儿数据集 + 字段改名）。
 * 运行：node scripts/verify-r25-ui.cjs   （前面要先 npm run build 出 dist）
 */
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'r25', 'ui');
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
  const win = new BrowserWindow({ width: 1440, height: 900, backgroundColor: '#F4F6FA', show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  const js = (code) => win.webContents.executeJavaScript(code);
  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    const text = String(message);
    if (text.includes('Electron Security Warning')) return;
    if (level >= 2) errors.push(text.slice(0, 300));
  });
  const clickText = (t, exact) => js(`(() => { const b = [...document.querySelectorAll('button')].find(el => ${exact ? `el.textContent.trim() === ${JSON.stringify(t)}` : `el.textContent.includes(${JSON.stringify(t)})`}); if (!b) return false; b.click(); return true; })()`);
  const setVal = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; const d = Object.getOwnPropertyDescriptor(proto, 'value'); d.set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
  const clickSel = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);

  try {
    await sleep(2600);
    await clickText('新建原型', true);
    await sleep(500);
    await clickText('含持仓总览', false);
    await sleep(300);
    await clickText('创建原型', true);
    await sleep(2800);

    /* ---------------- 布夹具 ---------------- */
    const ids = await js(`(() => {
      const s = window.__asor.store;
      const f = s.pageFrames()[0];
      const out = {};
      const mkText = (content, x, y) => { const n = s.addShape('text', { x: f.x + x, y: f.y + y, w: 220, h: 24 }); if (!n) return null; s.updateText(n.id, { content }); return n.id; };
      out.t1 = mkText('删除产品', 20, 30);
      out.t2 = mkText('批量删除产品', 20, 70);
      const r1 = s.addShape('rect', { x: f.x + 20, y: f.y + 120, w: 60, h: 30 });
      const r2 = s.addShape('rect', { x: f.x + 100, y: f.y + 120, w: 60, h: 30 });
      s.updateNode(r1.id, { name: '按钮' }); s.updateNode(r2.id, { name: '按钮' });
      out.r1 = r1.id; out.r2 = r2.id;
      const c1 = s.addShape('rect', { x: f.x + 20, y: f.y + 170, w: 40, h: 30 });
      const c2 = s.addShape('rect', { x: f.x + 70, y: f.y + 170, w: 40, h: 30 });
      s.updateNode(c1.id, { fill: '#303133' }); s.updateNode(c2.id, { fill: '#333333' });
      out.c1 = c1.id; out.c2 = c2.id;
      const p = window.__asor.presets.find((pp) => pp.id === 'input');
      const m = s.insertPreset(p, { x: f.x + 20, y: f.y + 220 }, f.id);
      out.masterBlock = m.id;
      const pm = s.addShape('rect', { x: f.x + 300, y: f.y + 220, w: 40, h: 30 });
      s.updateNode(pm.id, { isComponent: true });
      out.masterPlain = pm.id;
      const ds1 = s.importDataset('a\\tb\\n1\\t2', { name: '孤儿数据A' });
      const ds2 = s.importDataset('k\\tv\\nx\\ty', { name: '孤儿数据B' });
      out.ds1 = ds1.id; out.ds2 = ds2.id;
      s.run('注入悬空连线', () => { s.doc.prototype.links.push({ id: 'l_dead_ui', sourceNodeId: 'n_not_exist', trigger: 'click', action: 'navigate', targetFrameId: f.id, transition: { type: 'none', duration: 0 } }); });
      s.setSelection([]);
      out.frame = f.id;
      return out;
    })()`);
    check('夹具就绪', !!ids.t1 && !!ids.r1 && !!ids.c1 && !!ids.masterBlock && !!ids.ds1, ids);

    /* ---------------- R10 / R13：画布视图开关 ---------------- */
    const u0 = await js(`(() => { const s = window.__asor.store; return { u: s.unfoldScroll, g: s.ghostHidden }; })()`);
    check('R13 初始 ghostHidden=false', u0.g === false, u0);
    await clickSel('[data-ghost-hidden]'); await sleep(150);
    const u1 = await js(`window.__asor.store.ghostHidden`);
    check('R13 点「显示隐藏层」→ ghostHidden=true', u1 === true, u1);
    await clickSel('[data-ghost-hidden]'); await sleep(150);
    check('R13 再点一次 → ghostHidden=false', (await js(`window.__asor.store.ghostHidden`)) === false);

    check('R10 初始 unfoldScroll=false', u0.u === false, u0);
    await clickSel('[data-unfold-scroll]'); await sleep(150);
    const u2 = await js(`window.__asor.store.unfoldScroll`);
    check('R10 点「展开滚动区」→ unfoldScroll=true', u2 === true, u2);
    const u2txt = await js(`document.querySelector('[data-unfold-scroll]').textContent.trim()`);
    check('R10 按钮文案切到「滚动区：已展开」', /已展开/.test(u2txt), u2txt);
    await clickSel('[data-unfold-scroll]'); await sleep(150);
    check('R10 再点一次 → unfoldScroll=false', (await js(`window.__asor.store.unfoldScroll`)) === false);

    /* ---------------- 打开整理与体检 ---------------- */
    await clickSel('[data-tidy-open]');
    await sleep(400);
    const dlg = await js(`(() => { const d = document.querySelector('[aria-label="整理与体检"]'); return d ? { ok: true, txt: d.textContent.slice(0, 200) } : { ok: false }; })()`);
    check('整理与体检对话框打开', dlg.ok === true, dlg.txt);
    check('对话框含 R12 批量替换区', await js(`!!document.querySelector('[data-tidy-replace="1"]')`));
    const secTxt = await js(`document.body.innerText`);
    const dangTxt = await js(`document.querySelector('[data-tidy-dangling]').textContent`);
    check('R15 区块列出 1 处悬空引用', /1 处/.test(dangTxt) && /l_dead_ui/.test(dangTxt), dangTxt.slice(0, 120));
    check('R11 区块列出块级母版 1 个', /其中控件 \/ 表格 \/ 面板等块 1/.test(secTxt), secTxt.match(/母版[^\n]{0,40}/));

    /* ---------------- R12 批量替换 ---------------- */
    await setVal('[data-tidy-find="1"]', '删除');
    await setVal('[data-tidy-repl="1"]', '移除');
    await sleep(150);
    await clickSel('[data-tidy-replace-text="1"]');
    await sleep(250);
    const r12a = await js(`(() => { const s = window.__asor.store; return { t1: s.doc.nodes[${JSON.stringify(ids.t1)}].text.content, t2: s.doc.nodes[${JSON.stringify(ids.t2)}].text.content, msg: (document.querySelector('[data-tidy-msg]') || {}).textContent || '' }; })()`);
    check('R12 替换文案：2 条（含子串）', r12a.t1 === '移除产品' && r12a.t2 === '批量移除产品', r12a);
    check('R12 提示条报 2 条', /已替换 2 条文案/.test(r12a.msg || ''), r12a.msg);
    await js(`window.__asor.store.undo(); true`); await sleep(200);
    const r12b = await js(`(() => { const s = window.__asor.store; return [s.doc.nodes[${JSON.stringify(ids.t1)}].text.content, s.doc.nodes[${JSON.stringify(ids.t2)}].text.content]; })()`);
    check('R12 一次撤销把两条都还原（单事务）', r12b[0] === '删除产品' && r12b[1] === '批量删除产品', r12b);

    /* ---------------- R16 近似色合并 ---------------- */
    const cl0 = await js(`(() => { const s = window.__asor.store; const cs = s.nearColorClusters(36); const c = cs[0]; return { n: cs.length, usage: s.colorUsage().length, c: c ? { suggest: c.suggest, colors: c.colors.map((x) => x.hex) } : null }; })()`);
    check('R16 近似色聚类识别出 ≥1 组', cl0.n >= 1 && !!cl0.c && cl0.c.colors.length >= 2, cl0);
    const others = (cl0.c ? cl0.c.colors : []).filter((h) => h !== (cl0.c && cl0.c.suggest));
    const before16 = await js(`(() => { const s = window.__asor.store; const hey = ${JSON.stringify(others)}; const hit = Object.values(s.doc.nodes).filter((n) => (n.fill && hey.includes(String(n.fill).toUpperCase())) || (n.stroke?.color && hey.includes(String(n.stroke.color).toUpperCase()))); return { ids: hit.map((n) => n.id), hexes: ${JSON.stringify(others)} }; })()`);
    const mergeSel = `[data-tidy-merge="${cl0.c ? cl0.c.suggest : ''}"]`;
    check('R16 对话框出现「并到 …」按钮', (await js(`!!document.querySelector(${JSON.stringify(mergeSel)})`)) === true, cl0.c);
    await clickSel(mergeSel); await sleep(250);
    const r16 = await js(`(() => { const s = window.__asor.store; const hey = ${JSON.stringify(others)}; const hit = ${JSON.stringify(before16.ids)}; const left = Object.values(s.doc.nodes).filter((n) => (n.fill && hey.includes(String(n.fill).toUpperCase())) || (n.stroke?.color && hey.includes(String(n.stroke.color).toUpperCase()))).length; const fixed = hit.every((id) => { const n = s.doc.nodes[id]; return !n || (String(n.fill || '').toUpperCase() === ${JSON.stringify(cl0.c ? cl0.c.suggest : '')} || String(n.stroke?.color || '').toUpperCase() === ${JSON.stringify(cl0.c ? cl0.c.suggest : '')}); }); return { left, fixed, n: hit.length, msg: (document.querySelector('[data-tidy-msg]') || {}).textContent || '' }; })()`);
    check('R16 点合并 → 该组其它色全部归到建议色', r16.left === 0 && r16.fixed === true && r16.n >= 1, r16);
    check('R16 提示条报合并处数', /已把 \d+ 处近似色合并到/.test(r16.msg || ''), r16.msg);
    await js(`window.__asor.store.undo(); true`); await sleep(200);
    const r16b = await js(`(() => { const s = window.__asor.store; const hey = ${JSON.stringify(others)}; return Object.values(s.doc.nodes).filter((n) => (n.fill && hey.includes(String(n.fill).toUpperCase())) || (n.stroke?.color && hey.includes(String(n.stroke.color).toUpperCase()))).length; })()`);
    check('R16 合并可撤销（原色值回来）', r16b === before16.ids.length, { back: r16b, expect: before16.ids.length });

    /* ---------------- R14 重名编号 ---------------- */
    const dupTxt = await js(`document.querySelector('[data-tidy-dups]').textContent`);
    check('R14 对话框列出重名组（含「按钮 × 2」）', /重名图层/.test(dupTxt) && /按钮 × 2/.test(dupTxt) && /\d+ 组/.test(dupTxt), dupTxt.slice(0, 120));
    await clickSel('[data-tidy-number="1"]'); await sleep(250);
    const r14 = await js(`(() => { const s = window.__asor.store; return [s.doc.nodes[${JSON.stringify(ids.r1)}].name, s.doc.nodes[${JSON.stringify(ids.r2)}].name]; })()`);
    check('R14 一键编号 →「按钮 1 / 按钮 2」', r14[0] === '按钮 1' && r14[1] === '按钮 2', r14);

    /* ---------------- R11 清伪母版标 ---------------- */
    await clickSel('[data-tidy-clear-block-masters="1"]'); await sleep(250);
    const r11a = await js(`(() => { const s = window.__asor.store; return { b: !!s.doc.nodes[${JSON.stringify(ids.masterBlock)}].isComponent, p: !!s.doc.nodes[${JSON.stringify(ids.masterPlain)}].isComponent }; })()`);
    check('R11 清块级母版标：控件母版清掉、普通母版保留', r11a.b === false && r11a.p === true, r11a);
    await clickSel('[data-tidy-clear-all-masters="1"]'); await sleep(250);
    const r11b = await js(`(() => { const s = window.__asor.store; return !!s.doc.nodes[${JSON.stringify(ids.masterPlain)}].isComponent; })()`);
    check('R11 清全部母版标：普通母版也清掉', r11b === false, r11b);

    /* ---------------- R15 悬空清理 ---------------- */
    await clickSel('[data-tidy-prune="1"]'); await sleep(250);
    const r15 = await js(`(() => { const s = window.__asor.store; return { left: s.danglingRefs().length, has: s.doc.prototype.links.some((l) => l.id === 'l_dead_ui') }; })()`);
    check('R15 点「清理全部悬空引用」→ 0 处、死链已删', r15.left === 0 && r15.has === false, r15);

    /* ---------------- R17 孤儿数据集 + 字段改名 ---------------- */
    const orphTxt = await js(`document.querySelector('[data-tidy-orphans]').textContent`);
    check('R17 对话框列出 2 个孤儿数据集', /2 个没人引用/.test(orphTxt) && /孤儿数据A/.test(orphTxt), orphTxt.slice(0, 120));
    const r17 = await js(`(() => { const s = window.__asor.store; const a = s.orphanDatasets().length; const ds0 = s.doc.datasets.find((d) => d.id === ${JSON.stringify(ids.ds2)}); const oldKey = ds0.fields[1].key; const firstKey = ds0.fields[0].key; const ok1 = s.renameDatasetFieldByKey(${JSON.stringify(ids.ds2)}, oldKey, '值'); const ds = s.doc.datasets.find((d) => d.id === ${JSON.stringify(ids.ds2)}); const keys = ds.fields.map((f) => f.key); const bad = s.renameDatasetFieldByKey(${JSON.stringify(ids.ds2)}, '值', firstKey); return { a, ok1, oldKey, keys, bad }; })()`);
    check('R17 orphanDatasets 识别 2 个', r17.a === 2, r17.a);
    check(`R17 renameDatasetFieldByKey 改键成功（${r17.oldKey} → 值）`, r17.ok1 === true && r17.keys[1] === '值', r17.keys);
    check('R17 改键冲突（改成已存在的键）被拒绝', r17.bad === false, r17.bad);

    check('无渲染层控制台报错', errors.length === 0, errors.slice(0, 3));
  } catch (e) {
    fail++;
    console.log('FAIL  运行异常 :: ' + (e && e.stack || e));
  }
  console.log(`\nverify-r25-ui：${fail ? `FAIL ${fail} 项` : '全部通过'}（ok ${pass}）`);
  app.exit(fail ? 1 : 0);
});