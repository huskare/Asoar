/**
 * 第三十三轮验收（GUI）：导出浮层「导出位置」+ 覆盖导出（真实窗口，dist/ 渲染层）
 * 运行：node scripts/start-electron.mjs --app scripts/verify-r33-ui.cjs --no-sandbox
 * 或：  npm run verify:r33:ui
 *
 * 用注入的 window.asr 桩（与 Electron preload 同名 API）记录 saveHtml / writeHtml / inspectExportTarget 调用，
 * 断言浮层各状态与记账结果；真实磁盘写入链路由 verify-r33-export.cjs（CLI/MCP）与主进程 IPC 校验覆盖。
 */
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'r33', 'ui');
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
  fs.writeFileSync(path.join(OUT, 'run.log'), '');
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
  const clickSel = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const snap = () => js(`(() => { const q = (s) => document.querySelector(s); const ow = q('[data-export-overwrite]'); const sv = q('[data-export-save]'); const rec = q('[data-export-record]'); const shell = q('.switch[aria-label="保留设备外壳"]'); return {
    hasDialog: !!q('.modal'),
    recAttr: rec ? rec.getAttribute('data-export-record') : null,
    state: (q('[data-export-loc-state]') || {}).textContent || '',
    name: (q('[data-export-loc-name]') || {}).textContent || '',
    dir: (q('[data-export-loc-dir]') || {}).textContent || '',
    meta: (q('[data-export-loc-meta]') || {}).textContent || '',
    note: (q('[data-export-loc-note]') || {}).textContent || '',
    tag: (q('[data-export-loc-tag]') || {}).textContent || '',
    overwrite: ow ? { text: ow.textContent.trim(), cls: ow.className, disabled: ow.disabled, title: ow.title } : null,
    save: sv ? { text: sv.textContent.trim(), cls: sv.className, disabled: sv.disabled } : null,
    shellOn: shell ? shell.getAttribute('aria-pressed') === 'true' : null,
    body: document.body.innerText,
  }; })()`);

  try {
    await sleep(2600);
    await clickText('新建原型', true);
    await sleep(500);
    await clickText('含持仓总览', false);
    await sleep(300);
    await clickText('创建原型', true);
    await sleep(2800);

    // 注入 window.asr 桩：记录调用；dirOk / fileOk 可切
    await js(`(() => {
      window.__r33 = { calls: [], dirOk: true, fileOk: true, savedPath: 'X:\\\\verify\\\\r33\\\\out\\\\demo.html' };
      window.asr = {
        inspectExportTarget: async (p) => { window.__r33.calls.push({ k: 'inspect', p }); return { ok: true, dirExists: window.__r33.dirOk, fileExists: window.__r33.fileOk }; },
        writeHtml: async (html, p) => { window.__r33.calls.push({ k: 'write', p, bytes: html.length }); return { ok: true, path: p, bytes: html.length }; },
        saveHtml: async (html, name, defaultPath) => { window.__r33.calls.push({ k: 'save', name, defaultPath: defaultPath || null, bytes: html.length }); return { ok: true, path: window.__r33.savedPath, bytes: html.length }; },
        reveal: (p) => { window.__r33.calls.push({ k: 'reveal', p }); },
        setDirty: () => {},
      };
      return true;
    })()`);

    /* ---------- U01 无记录：首次导出，仅「立即导出 .html」主按钮 ---------- */
    await clickText('导出 HTML', false);
    await sleep(500);
    let s = await snap();
    check('U01 首次打开：有浮层 · 第 1 节「导出位置」未记录', s.hasDialog && s.recAttr === '0' && s.state === '未记录' && s.tag === '首次导出', { recAttr: s.recAttr, state: s.state, tag: s.tag });
    check('U02 无记录时没有「覆盖导出」，立即导出是主按钮', s.overwrite === null && !!s.save && /primary/.test(s.save.cls) && s.save.text.includes('立即导出'), s.save);

    /* ---------- U03 点「立即导出 .html」：saveHtml（无 defaultPath）→ 记账到 doc ---------- */
    await clickSel('[data-export-save]');
    await sleep(600);
    const afterSave = await js(`(() => {
      const st = window.__asor.store; const r = st.doc.export && st.doc.export.lastHtml; const call = window.__r33.calls.find((c) => c.k === 'save');
      return { call, rec: r || null, dialog: !!document.querySelector('.modal'), body: document.body.innerText };
    })()`);
    check('U03 立即导出调用 saveHtml 且未指定 defaultPath', !!afterSave.call && afterSave.call.defaultPath === null, afterSave.call);
    check('U04 导出成功后记录写入 doc.export.lastHtml（路径/选项）', !!afterSave.rec && afterSave.rec.path === 'X:\\verify\\r33\\out\\demo.html' && afterSave.rec.dir === 'X:\\verify\\r33\\out' && afterSave.rec.fileName === 'demo.html' && afterSave.rec.options.shell === false && afterSave.rec.options.hotspots === false && afterSave.rec.options.watermark === false, afterSave.rec);
    check('U05 浮层关闭，toast 提示已导出且（草稿）保存 .as 后才写入文件', afterSave.dialog === false && /已导出/.test(afterSave.body) && /保存 \.as 后才会写入文件/.test(afterSave.body), afterSave.body.slice(-260));

    /* ---------- U06 再次打开：位置回显 + 覆盖按钮为主按钮 + 选项回填 ---------- */
    await clickText('导出 HTML', false);
    await sleep(700);
    s = await snap();
    check('U06 再次打开：第 1 节回显记录（文件名/目录/可覆盖）', s.recAttr === '1' && s.name === 'demo.html' && s.dir === 'X:\\verify\\r33\\out' && s.state === '可覆盖' && s.tag === '已记住' && /上次导出/.test(s.meta) && /纯画板/.test(s.meta), { name: s.name, dir: s.dir, state: s.state, meta: s.meta });
    check('U07 有记录：「覆盖导出」为主按钮，「立即导出 .html」降为描边', !!s.overwrite && /primary/.test(s.overwrite.cls) && s.overwrite.text === '覆盖导出' && s.overwrite.disabled === false && !/primary/.test(s.save.cls), { ow: s.overwrite, sv: s.save });
    check('U08 打开浮层时选项开关回填为记录里的选项（外壳关）', s.shellOn === false, s.shellOn);

    /* ---------- U09 改开关后点「覆盖导出」：writeHtml 用记录路径，选项写回记录 ---------- */
    const exp0 = afterSave.rec.exportedAt;
    await clickSel('.switch[aria-label="保留设备外壳"]');
    await sleep(200);
    const shellNow = await snap();
    await sleep(1100);
    await clickSel('[data-export-overwrite]');
    await sleep(600);
    const afterOw = await js(`(() => {
      const st = window.__asor.store; const r = st.doc.export.lastHtml; const call = window.__r33.calls.find((c) => c.k === 'write');
      const sv = window.__r33.calls.filter((c) => c.k === 'save');
      return { call, rec: r, dialog: !!document.querySelector('.modal'), saves: sv.length, body: document.body.innerText };
    })()`);
    check('U09 开关切换只改本地状态（未写盘）', shellNow.shellOn === true, shellNow.shellOn);
    check('U10 覆盖导出：writeHtml 直接写记录路径（不弹保存框）', !!afterOw.call && afterOw.call.p === 'X:\\verify\\r33\\out\\demo.html' && afterOw.saves === 1, afterOw.call);
    check('U11 覆盖后 exportedAt 刷新、选项写回（shell:true）', afterOw.rec.exportedAt > exp0 && afterOw.rec.options.shell === true && afterOw.rec.options.hotspots === false, { before: exp0, rec: afterOw.rec });
    check('U12 覆盖后浮层关闭，toast 为「已覆盖导出」', afterOw.dialog === false && /已覆盖导出/.test(afterOw.body), afterOw.body.slice(-240));

    /* ---------- U13 目录不存在：徽标 + 黄/红条 + 覆盖置灰 + 提示改用立即导出 ---------- */
    await js(`window.__r33.dirOk = false; true`);
    await clickText('导出 HTML', false);
    await sleep(700);
    s = await snap();
    check('U13 目录不存在：徽标「目录不存在」+ 覆盖导出置灰', s.state === '目录不存在' && !!s.overwrite && s.overwrite.disabled === true && /立即导出/.test(s.note) && s.save.disabled === false, { state: s.state, ow: s.overwrite, note: s.note });
    await clickText('取消', true);
    await sleep(300);

    /* ---------- U14 文件已删：徽标「文件已删」，覆盖仍可用并重建同名文件 ---------- */
    await js(`window.__r33.dirOk = true; window.__r33.fileOk = false; true`);
    await clickText('导出 HTML', false);
    await sleep(700);
    s = await snap();
    check('U14 文件已删：徽标「文件已删」+ 提示将新建同名文件 + 覆盖可用', s.state === '文件已删' && /新建同名文件/.test(s.note) && !!s.overwrite && s.overwrite.disabled === false, { state: s.state, note: s.note, ow: s.overwrite });
    await clickSel('[data-export-overwrite]');
    await sleep(600);
    const writes = await js(`window.__r33.calls.filter((c) => c.k === 'write').length`);
    check('U15 文件已删时点覆盖导出仍写回原路径', writes === 2, writes);

    /* ---------- U16 立即导出（有记录）→ 保存框 defaultPath 指向记录路径 ---------- */
    await clickText('导出 HTML', false);
    await sleep(700);
    await clickSel('[data-export-save]');
    await sleep(600);
    const lastSave = await js(`(() => { const sv = window.__r33.calls.filter((c) => c.k === 'save'); return sv[sv.length - 1] || null; })()`);
    check('U16 立即导出（有记录）系统保存框默认停在上次路径', !!lastSave && lastSave.defaultPath === 'X:\\verify\\r33\\out\\demo.html', lastSave);

    check('无渲染层控制台报错', errors.length === 0, errors.slice(0, 3));
  } catch (e) {
    fail++;
    console.log('FAIL  运行异常 :: ' + (e && e.stack || e));
  }
  console.log(`\nverify-r33-ui：${fail ? `FAIL ${fail} 项` : '全部通过'}（ok ${pass}）`);
  app.exit(fail ? 1 : 0);
});