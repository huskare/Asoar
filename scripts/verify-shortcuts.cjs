/**
 * V7 快捷键门禁（Electron 真窗口 + 生产构建 asr:// 协议）
 *
 * 覆盖：
 * 1) 剪贴板：Ctrl+C / Ctrl+X / Ctrl+V 的对象语义（子树 + 选区 + 历史）；
 * 2) 编辑键位：Ctrl+A / Ctrl+D / Ctrl+Z / Ctrl+Shift+Z / Delete；
 * 3) 编组：Ctrl+G / Ctrl+Shift+G；
 * 4) 文本：Ctrl+B / Ctrl+I / Ctrl+Shift+. 且导出 HTML 同步 italic；
 * 5) 视图与界面：Ctrl+' 网格、V/F/R/T 工具、P 模式、Ctrl+/ 面板、Ctrl+Shift+E 导出、Ctrl+Enter 预览。
 *
 * 键盘事件由渲染进程 dispatchEvent 派发，经过与真实按键完全相同的 window 监听链路。
 *
 * 注意：npm script 带 --no-sandbox 仅用于当前终端安全策略下让测试窗口的 GPU 子进程能创建；
 * 交付应用（electron/main.ts）仍保留 Chromium 沙箱，不受此测试开关影响。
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
  const js = (code) => win.webContents.executeJavaScript(code);
  await js(
    `(() => { window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(((e.error && e.error.stack) || e.message) + ' @' + e.filename + ':' + e.lineno)); window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej:' + String(e.reason))); return true; })()`,
  );

  // 派发键盘事件：key/code 与浏览器真实按键一致。
  const press = async (code, key, mods = {}) => {
    await js(`(() => {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      window.dispatchEvent(new KeyboardEvent('keydown', {
        key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)},
        ctrlKey: ${!!mods.ctrl}, shiftKey: ${!!mods.shift}, altKey: ${!!mods.alt},
        bubbles: true, cancelable: true,
      }));
      return true;
    })()`);
    await sleep(120);
  };
  const clickText = (text, exact = true) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find((el) => ${exact ? `el.textContent.trim() === ${JSON.stringify(text)}` : `el.textContent.includes(${JSON.stringify(text)})`}); if (!b) return false; b.click(); return true; })()`);
  const state = () =>
    js(`(() => { const s = window.__asor.store; return {
      nodes: Object.keys(s.doc.nodes).length,
      selected: s.selection.length,
      tool: s.tool, mode: s.mode, grid: s.gridVisible,
      clipboard: window.__asor.clipboard(),
      dialog: !!document.querySelector('.sc-panel'),
      exportDlg: !!document.querySelector('.dlg-title') && document.querySelector('.dlg-title').textContent.includes('导出'),
      preview: !!document.querySelector('.pv'),
      noGridClass: !!document.querySelector('.ed.no-grid'),
    }; })()`);

  await sleep(2200);

  /* 0) 新建移动模板项目 */
  await clickText('新建原型');
  await sleep(400);
  await clickText('含持仓总览', false);
  await sleep(250);
  await js(
    `(() => { const i = document.querySelector('input[placeholder="未命名原型"]'); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, 'V7 快捷键验证'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`,
  );
  await clickText('创建原型');
  await sleep(2400);

  const base = await state();

  /* 1) 选中文本 → Ctrl+C → Ctrl+V：对象语义复制 */
  const pickText = await js(`(() => {
    const s = window.__asor.store;
    const n = Object.values(s.doc.nodes).find((x) => x.type === 'text' && x.text && x.text.content);
    if (!n) return false;
    s.setSelection([n.id]);
    return true;
  })()`);
  await press('KeyC', 'c', { ctrl: true });
  const afterCopy = await state();
  await press('KeyV', 'v', { ctrl: true });
  const afterPaste = await state();

  /* 2) Ctrl+X → Ctrl+V：剪切后再粘贴，节点总数回到粘贴后水平 */
  await press('KeyX', 'x', { ctrl: true });
  const afterCut = await state();
  await press('KeyV', 'v', { ctrl: true });
  const afterRepaste = await state();

  /* 3) Ctrl+Z / Ctrl+Shift+Z：粘贴可撤销可重做 */
  await press('KeyZ', 'z', { ctrl: true });
  const afterUndo = await state();
  await press('KeyZ', 'Z', { ctrl: true, shift: true });
  const afterRedo = await state();

  /* 4) Ctrl+A / Ctrl+D / Delete */
  await press('KeyA', 'a', { ctrl: true });
  const afterSelectAll = await state();
  await press('KeyD', 'd', { ctrl: true });
  const afterDuplicate = await state();
  await press('Delete', 'Delete');
  const afterDelete = await state();

  /* 5) 编组与取消编组 */
  const pickedPair = await js(`(() => {
    const s = window.__asor.store;
    const texts = Object.values(s.doc.nodes).filter((n) => n.type === 'text' && n.parentId && !n.instanceOf);
    const first = texts[0];
    const pair = texts.filter((n) => n.parentId === first.parentId).slice(0, 2);
    if (pair.length < 2) return false;
    s.setSelection(pair.map((n) => n.id));
    return true;
  })()`);
  await press('KeyG', 'g', { ctrl: true });
  const grouped = await js(`(() => { const s = window.__asor.store; const g = s.singleSelected(); return { ok: g && g.type === 'group', kids: g ? (g.children || []).length : 0 }; })()`);
  await press('KeyG', 'G', { ctrl: true, shift: true });
  const ungrouped = await js(`(() => { const s = window.__asor.store; return { groups: Object.values(s.doc.nodes).filter((n) => n.type === 'group').length, selected: s.selection.length }; })()`);

  /* 6) 文本粗体 / 斜体 / 字号 + 导出同步 */
  const textInfo = await js(`(() => {
    const s = window.__asor.store;
    const n = Object.values(s.doc.nodes).find((x) => x.type === 'text' && !x.instanceOf);
    if (!n) return null;
    s.setSelection([n.id]);
    return { id: n.id, fontSize: n.text.fontSize };
  })()`);
  await press('KeyB', 'b', { ctrl: true });
  await press('KeyI', 'i', { ctrl: true });
  await press('Period', '.', { ctrl: true, shift: true });
  const textStyle = await js(`(() => {
    const s = window.__asor.store;
    const t = s.doc.nodes[${JSON.stringify(textInfo.id)}].text;
    const html = window.__asor.exportHtml();
    return { weight: t.fontWeight, italic: !!t.italic, fontSize: t.fontSize, exportItalic: html.includes('font-style:italic') };
  })()`);

  /* 7) 视图：网格、工具键、原型模式 */
  await press('Quote', "'", { ctrl: true });
  const gridOff = await state();
  await press('Quote', "'", { ctrl: true });
  const gridOn = await state();
  await press('KeyR', 'r');
  const toolR = (await state()).tool;
  await press('KeyT', 't');
  const toolT = (await state()).tool;
  await press('KeyV', 'v');
  const toolV = (await state()).tool;
  await press('KeyP', 'p');
  const modeP = (await state()).mode;
  await press('KeyP', 'p');
  const modeBack = (await state()).mode;

  /* 8) 快捷键面板：Ctrl+/ 打开，Esc 关闭 */
  await press('Slash', '/', { ctrl: true });
  const help = await js(`(() => ({
    open: !!document.querySelector('.sc-panel'),
    rows: document.querySelectorAll('.sc-row').length,
    title: document.querySelector('.dlg-title') && document.querySelector('.dlg-title').textContent,
  }))()`);
  const shot = await win.webContents.capturePage();
  fs.mkdirSync(path.join(ROOT, '.verify'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, '.verify', 'shortcuts-dialog.png'), shot.toPNG());
  await press('Escape', 'Escape');
  const helpClosed = !(await state()).dialog;

  /* 9) 导出 / 预览快捷键 */
  await press('KeyE', 'E', { ctrl: true, shift: true });
  const exportOpened = (await state()).exportDlg;
  await press('Escape', 'Escape');
  await press('Enter', 'Enter', { ctrl: true });
  const previewOpened = (await state()).preview;
  await press('Escape', 'Escape');
  const previewClosed = !(await state()).preview;

  const errs = await js('window.__errs || []');
  const checks = {
    base: base.nodes > 10 && base.selected === 0,
    copy: afterCopy.clipboard && afterCopy.clipboard.count === 1 && afterCopy.clipboard.nodes >= 1,
    paste: afterPaste.nodes > base.nodes && afterPaste.selected === 1,
    cut: afterCut.nodes === base.nodes && afterCut.selected === 0,
    repaste: afterRepaste.nodes === afterPaste.nodes && afterRepaste.selected === 1,
    undoRedo: afterUndo.nodes === base.nodes && afterRedo.nodes === afterPaste.nodes,
    selectAll: afterSelectAll.selected > 1,
    duplicate: afterDuplicate.nodes > afterSelectAll.nodes,
    delete: afterDelete.nodes < afterDuplicate.nodes,
    group: pickedPair && grouped.ok && grouped.kids === 2,
    ungroup: ungrouped.groups === 0 && ungrouped.selected === 2,
    text: textInfo && textStyle.weight === 700 && textStyle.italic && textStyle.fontSize === textInfo.fontSize + 2 && textStyle.exportItalic,
    grid: gridOff.noGridClass && !gridOff.grid && !gridOn.noGridClass && gridOn.grid,
    tools: toolR === 'rect' && toolT === 'text' && toolV === 'select',
    mode: modeP === 'prototype' && modeBack === 'design',
    // 行数跟随 SHORTCUT_SPECS（V0.1.1 加入 原位粘贴 / Shift+0 / Shift+1 / Shift+2 / 对齐分布，共 50 行；第十一轮加「创建动态面板」= 51 行；第二十四轮方案的 AI 助手加「AI 框选」「打开 / 收起 AI 助手」= 54 行；第二十六轮补齐已实现未列出的 7 个键位（Enter / Esc / 置顶·置底 / 垂直等距 / 右·下对齐）= 61 行）
    help: help.open && help.rows === 61 && help.title === '键盘快捷键' && helpClosed,
    exportAndPreview: exportOpened && previewOpened && previewClosed,
    noErrors: errs.length === 0,
  };
  const result = {
    ok: Object.values(checks).every(Boolean),
    checks,
    states: { base, afterCopy, afterPaste, afterCut, afterRepaste, afterUndo, afterRedo, afterSelectAll, afterDuplicate, afterDelete },
    group: { pickedPair, grouped, ungrouped },
    textStyle,
    help,
    errors: errs,
    shot: 'shortcuts-dialog.png',
  };
  console.log(JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(ROOT, '.verify', 'shortcuts-verify.json'), JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
