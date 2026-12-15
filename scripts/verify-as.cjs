/**
 * `.as` 工程文件端到端验收（真实 Electron 主进程 + preload + 渲染层）。
 *
 * 覆盖：
 *   A. 新格式编码：kind / schemaVersion / 无 BOM
 *   B. IPC 原子保存：目标文件、`.bak` 备份、无 `.tmp` 残留
 *   C. 覆盖保存后旧内容进 `.bak`
 *   D. IPC 打开：返回文本可被渲染层解码
 *   E. 文件关联事件：主进程 project:open-path → 编辑器加载并显示文件名
 *
 * 运行：node scripts/start-electron.mjs --app scripts/verify-as.cjs --no-sandbox
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.verify', 'as');
const TARGET = path.join(OUT, '工程测试.as');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// 加载真实主进程：窗口、preload、project:* IPC 全是生产代码。
require(path.join(ROOT, 'dist-electron', 'main.cjs'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};

async function waitFor(fn, timeout = 20000, step = 200) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      if (await fn()) return true;
    } catch {
      /* 继续等 */
    }
    await sleep(step);
  }
  return false;
}

app.whenReady().then(async () => {
  const win = await new Promise((resolve) => {
    const t = setInterval(() => {
      const w = BrowserWindow.getAllWindows()[0];
      if (w) {
        clearInterval(t);
        resolve(w);
      }
    }, 100);
  });
  const js = (code) => win.webContents.executeJavaScript(code);

  const ready = await waitFor(() => js('!!window.asr && !!document.querySelector("button")'));
  check('A00 应用与 preload 就绪', ready);
  if (!ready) {
    app.exit(1);
    return;
  }

  // 新建一个空白原型，拿到真实 AsoarDoc。
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.includes('新建原型')); if(b) b.click(); })()`);
  await sleep(500);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>/空白/.test(e.textContent)); if(b) b.click(); })()`);
  await sleep(300);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='创建原型'); if(b) b.click(); })()`);
  const editorReady = await waitFor(() => js('!!window.__asor?.store?.doc?.pages?.length'), 20000);
  check('A01 进入编辑器并拿到文档', editorReady);
  if (!editorReady) {
    app.exit(1);
    return;
  }

  // 用渲染层真实文档编码，走 preload → IPC → 原子写。
  const firstText = await js(`(() => {
    const doc = window.__asor.store.doc;
    return JSON.stringify({ kind: 'asoar.project', ...doc }, null, 2) + '\\n';
  })()`);
  check('A02 编码带 kind 且无 BOM', firstText.startsWith('{\n  "kind": "asoar.project"') && !firstText.includes('\uFEFF'));
  check('A03 编码 2 空格缩进', firstText.includes('\n  "schemaVersion": "1.0.0"'));

  const saved1 = await js(`window.asr.saveProject({ path: ${JSON.stringify(TARGET)}, text: ${JSON.stringify(firstText)}, suggestedName: '工程测试' })`);
  check('B01 IPC 保存成功', saved1?.ok === true && saved1.path === TARGET, saved1);
  const disk1 = fs.readFileSync(TARGET, 'utf8');
  check('B02 落盘内容与编码一致', disk1 === firstText);
  check('B03 无 .tmp 残留', fs.readdirSync(OUT).every((f) => !f.endsWith('.tmp')), fs.readdirSync(OUT));

  // 改内容后覆盖保存：旧内容进 .bak。
  const secondText = firstText.replace('"name": "未命名原型"', '"name": "覆盖保存"');
  const saved2 = await js(`window.asr.saveProject({ path: ${JSON.stringify(TARGET)}, text: ${JSON.stringify(secondText)}, suggestedName: '工程测试' })`);
  const bakPath = `${TARGET}.bak`;
  check('C01 覆盖保存成功', saved2?.ok === true, saved2);
  check('C02 .bak 保留旧内容', fs.existsSync(bakPath) && fs.readFileSync(bakPath, 'utf8') === firstText);
  check('C03 新内容已生效', fs.readFileSync(TARGET, 'utf8').includes('覆盖保存'));

  // IPC 打开。
  const opened = await js(`window.asr.openProject(${JSON.stringify(TARGET)})`);
  check('D01 IPC 打开返回文本', opened?.ok === true && opened.text.includes('asoar.project'), { ok: opened?.ok, bytes: opened?.bytes });

  // 文件关联事件：主进程把路径推给渲染层，App 应加载并绑定 filePath。
  win.webContents.send('project:open-path', TARGET);
  const openedInUi = await waitFor(async () => {
    const state = await js(`({ title: document.title, path: window.__asor?.store?.filePath || null })`);
    return state.path === TARGET && state.title.includes('工程测试.as');
  }, 15000);
  const state = await js(`({ title: document.title, path: window.__asor?.store?.filePath || null, dirty: window.__asor?.store?.fileDirty })`);
  check('E01 open-path 事件驱动 UI 打开', openedInUi, state);
  check('E02 打开后脏标记为 false', state.dirty === false, state);

  // F. 真实 UI：改文档 → 顶栏变脏 → 点「保存」写回同一路径。
  await js(`window.__asor.store.setDocName('保存按钮测试')`);
  const dirty = await waitFor(async () => {
    const st = await js(`({ dirty: window.__asor.store.fileDirty, title: document.title })`);
    return st.dirty === true && st.title.startsWith('• ');
  }, 8000);
  const dirtyState = await js(`({ dirty: window.__asor.store.fileDirty, title: document.title })`);
  check('F01 编辑后脏标记与标题生效', dirty, dirtyState);

  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='保存'); if(b) b.click(); })()`);
  const savedByUi = await waitFor(() => fs.readFileSync(TARGET, 'utf8').includes('保存按钮测试'), 12000);
  check('F02 顶栏「保存」写回当前 .as', savedByUi);
  const clean = await waitFor(() => js('window.__asor.store.fileDirty === false'), 5000);
  check('F03 保存后脏标记清除', clean);

  // G. 另存为：只替换系统对话框返回值，其余全走生产 IPC。
  const { dialog } = require('electron');
  const ALT = path.join(OUT, '另存为.as');
  const originalSave = dialog.showSaveDialog;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: ALT });
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>(e.getAttribute('title')||'').includes('另存为')); if(b) b.click(); })()`);
  const saveAsOk = await waitFor(() => fs.existsSync(ALT), 12000);
  dialog.showSaveDialog = originalSave;
  check('G01 另存为写入新路径', saveAsOk);
  if (saveAsOk) {
    const alt = JSON.parse(fs.readFileSync(ALT, 'utf8'));
    check('G02 另存为内容为新格式', alt.kind === 'asoar.project' && alt.name === '保存按钮测试', { kind: alt.kind, name: alt.name });
  }

  // J. 工作台「继续编辑」：localStorage 草稿仍记得最后一次 .as 路径。
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>(e.getAttribute('title')||'').startsWith('返回工作区')); if(b) b.click(); })()`);
  const backToWs = await waitFor(() => js(`!!document.querySelector('[data-ws-new]')`), 8000);
  check('J01 返回工作台', backToWs);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.includes('继续编辑')); if(b) b.click(); })()`);
  const resumed = await waitFor(async () => {
    const st = await js(`({ path: window.__asor?.store?.filePath ?? null })`);
    return st.path === ALT;
  }, 12000);
  const resumedState = await js(`({ path: window.__asor?.store?.filePath ?? null, dirty: window.__asor?.store?.fileDirty })`);
  check('J02 继续编辑恢复 .as 路径', resumed, resumedState);

  // H. 旧 .asr.json 只读兼容：打开后不绑定保存路径，避免写回旧格式。
  const LEGACY = path.join(OUT, '旧工程.asr.json');
  const flat = JSON.parse(firstText);
  const legacyName = flat.name;
  delete flat.kind;
  fs.writeFileSync(LEGACY, JSON.stringify({ format: 'asoard', schemaVersion: 2, appVersion: '0.2.1', savedAt: new Date().toISOString(), doc: flat }, null, 2));
  win.webContents.send('project:open-path', LEGACY);
  const legacyOpened = await waitFor(async () => {
    const st = await js(`({ path: window.__asor?.store?.filePath, name: window.__asor?.store?.doc?.name })`);
    return st.path === null && st.name === legacyName;
  }, 15000);
  const legacyState = await js(`({ path: window.__asor?.store?.filePath, name: window.__asor?.store?.doc?.name })`);
  check('H01 旧 .asr.json 可打开且不绑定保存路径', legacyOpened, legacyState);

  // I. 关闭拦截：有未保存修改时弹「保存 / 不保存 / 取消」，选取消不关窗。
  await js(`window.__asor.store.setDocName('关闭前修改')`);
  await waitFor(() => js('window.__asor.store.fileDirty === true'), 5000);
  const { dialog: dlg } = require('electron');
  let closeOpts = null;
  const originalBox = dlg.showMessageBoxSync;
  dlg.showMessageBoxSync = (_w, opts) => {
    closeOpts = opts;
    return 2;
  };
  await sleep(2000);
  win.close();
  await sleep(400);
  check('I01 关闭拦截三选一且取消不关窗', closeOpts?.buttons?.join('/') === '保存/不保存/取消' && !win.isDestroyed(), { buttons: closeOpts?.buttons, destroyed: win.isDestroyed() });
  dlg.showMessageBoxSync = originalBox;

  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} 通过`);
  console.log(`产物：${TARGET}`);
  app.exit(passed === results.length ? 0 : 1);
});
