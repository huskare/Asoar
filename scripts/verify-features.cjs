/**
 * 多页面 + 组件/实例复验（Electron 真窗口 + 生产构建 asr:// 协议）
 *
 * 覆盖：
 * 1) 页面栏：新建页面、切页视口/画布隔离、页面内添加画板、切回后帧完整、重命名；
 * 2) 组件：选中文本 → 创建主组件 → 插入实例 → 改主组件文字实例同步；
 * 3) 覆盖：改实例文字生成覆盖 → 重置覆盖回主组件 → 脱离实例后不再跟随；
 * 4) 导出：单文件包含两页全部帧（4 帧）；
 * 5) 删除页面可撤销。
 *
 * 与 verify-editor 一样用真实窗口而非后台浏览器：Chromium 在后台上会暂停 rAF，
 * CanvasKit 不出帧，DOM 内容层也不同步，无法可信断言。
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

  await sleep(2500);

  const clickText = (text, exact = true) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find((el) => ${exact ? `el.textContent.trim() === ${JSON.stringify(text)}` : `el.textContent.includes(${JSON.stringify(text)})`}); if (!b) return false; b.click(); return true; })()`);

  /* 0) 新建移动模板项目 */
  const created1 = await clickText('新建原型');
  await sleep(500);
  const picked = await clickText('含持仓总览', false);
  await sleep(300);
  await js(
    `(() => { const i = document.querySelector('input[placeholder="未命名原型"]'); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, 'Asoar 多页组件验证'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`,
  );
  const created2 = await clickText('创建原型');
  await sleep(2600);

  const baseline = await js(`(() => {
    const s = window.__asor.store;
    return {
      pages: s.doc.pages.length,
      frames: s.pageFrames().length,
      boxes: document.querySelectorAll('.as-frame-box').length,
      pageRows: document.querySelectorAll('.page-row').length,
      pageLabel: s.activePage().name,
    };
  })()`);

  /* 1) 新建页面 → 新页画布为空 → 添加画板 → 切回第 1 页 */
  const clickedNewPage = await js(
    `(() => { const b = document.querySelector('.pages-head .mini'); if (!b) return false; b.click(); return true; })()`,
  );
  await sleep(400);
  const pageAdded = await js(`(() => {
    const s = window.__asor.store;
    return {
      pages: s.doc.pages.length,
      active: s.activePage().name,
      frames: s.pageFrames().length,
      boxes: document.querySelectorAll('.as-frame-box').length,
      pageRows: document.querySelectorAll('.page-row').length,
    };
  })()`);

  const addedFrame = await clickText('添加画板');
  await sleep(400);
  const page2Frame = await js(`(() => {
    const s = window.__asor.store;
    return { frames: s.pageFrames().length, boxes: document.querySelectorAll('.as-frame-box').length };
  })()`);

  const switchedBack = await js(
    `(() => { const r = document.querySelectorAll('.page-row')[0]; if (!r) return false; r.click(); return true; })()`,
  );
  await sleep(500);
  const backPage1 = await js(`(() => {
    const s = window.__asor.store;
    return {
      active: s.activePage().name,
      frames: s.pageFrames().length,
      boxes: document.querySelectorAll('.as-frame-box').length,
      pageRows: document.querySelectorAll('.page-row').length,
    };
  })()`);

  const renamed = await js(
    `(() => { const s = window.__asor.store; s.renamePage(s.doc.pages[0].id, '启动页'); return s.doc.pages[0].name; })()`,
  );

  /* 2) 组件：选中文本 → 创建组件 → 插入实例 */
  const masterInfo = await js(`(() => {
    const s = window.__asor.store;
    const m = Object.values(s.doc.nodes).find((n) => n.name === '今日收益');
    if (!m) return null;
    s.focusNode(m.id);
    return { id: m.id, text: m.text && m.text.content };
  })()`);
  await sleep(300);

  const clickedCreateComponent = await clickText('创建组件');
  await sleep(300);
  const compState = await js(`(() => {
    const s = window.__asor.store;
    const m = Object.values(s.doc.nodes).find((n) => n.isComponent);
    return { ok: !!m, name: m && m.name, components: s.components().length };
  })()`);

  const clickedInsert = await clickText('插入实例');
  await sleep(400);
  const instanceInfo = await js(`(() => {
    const s = window.__asor.store;
    const inst = Object.values(s.doc.nodes).find((n) => n.instanceOf);
    const master = Object.values(s.doc.nodes).find((n) => n.isComponent);
    if (!inst || !master) return null;
    return {
      id: inst.id,
      sameMaster: inst.instanceOf === master.id,
      text: inst.text ? inst.text.content : null,
      overrides: Object.keys(inst.overrides || {}).length,
    };
  })()`);

  /* 3) 改主组件 → 实例同步 */
  const synced = await js(`(() => {
    const s = window.__asor.store;
    const master = Object.values(s.doc.nodes).find((n) => n.isComponent);
    const inst = Object.values(s.doc.nodes).find((n) => n.instanceOf);
    s.updateText(master.id, { content: '主组件改动' });
    const i = s.doc.nodes[inst.id];
    const m = s.doc.nodes[master.id];
    return { masterText: m.text.content, instanceText: i.text.content, synced: i.text.content === '主组件改动' };
  })()`);

  /* 4) 实例覆盖 → 重置 → 脱离 */
  const overridden = await js(`(() => {
    const s = window.__asor.store;
    const inst = Object.values(s.doc.nodes).find((n) => n.instanceOf);
    s.updateText(inst.id, { content: '实例覆盖' });
    const i = s.doc.nodes[inst.id];
    return { text: i.text.content, overrides: Object.keys(i.overrides || {}).length };
  })()`);

  const reset = await js(`(() => {
    const s = window.__asor.store;
    const inst = Object.values(s.doc.nodes).find((n) => n.instanceOf);
    s.resetOverrides(inst.id);
    const i = s.doc.nodes[inst.id];
    return { text: i.text.content, overrides: Object.keys(i.overrides || {}).length };
  })()`);

  const detached = await js(`(() => {
    const s = window.__asor.store;
    const inst = Object.values(s.doc.nodes).find((n) => n.instanceOf);
    s.detachInstance(inst.id);
    const master = Object.values(s.doc.nodes).find((n) => n.isComponent);
    s.updateText(master.id, { content: '脱离后主组件再改' });
    const i = s.doc.nodes[inst.id];
    return {
      instanceOf: i.instanceOf || null,
      text: i.text.content,
      stillFollows: i.text.content === '脱离后主组件再改',
    };
  })()`);

  /* 5) 组件库 Tab 列表 */
  const clickedCompTab = await clickText('组件', false);
  await sleep(300);
  const compTab = await js(`(() => ({
    rows: document.querySelectorAll('.comp-row').length,
    tags: document.querySelectorAll('.cmp-tag').length,
  }))()`);

  /* 6) 导出：两页共 4 帧 */
  const exported = await js(`(() => {
    const s = window.__asor.store;
    const html = window.__asor.exportHtml();
    const frames = (html.match(/class="asr-frame[ "]/g) || []).length;
    const p2 = s.doc.pages[1];
    const p2FrameId = p2 && p2.frameIds[0];
    return {
      bytes: new TextEncoder().encode(html).length,
      frames,
      hasPage2Frame: !!(p2FrameId && html.includes(p2FrameId)),
      hasRemote: /https?:\\/\\//i.test(html),
    };
  })()`);

  /* 7) 删除第 2 页 → 撤销恢复 */
  const deleted = await js(`(() => {
    const s = window.__asor.store;
    const p2 = s.doc.pages[1];
    const before = Object.keys(s.doc.nodes).length;
    s.deletePage(p2.id);
    return { pages: s.doc.pages.length, nodesBefore: before, nodesAfter: Object.keys(s.doc.nodes).length };
  })()`);
  const undone = await js(`(() => {
    const s = window.__asor.store;
    s.undo();
    return { pages: s.doc.pages.length, framesPage2: s.doc.pages[1] ? s.doc.pages[1].frameIds.length : 0 };
  })()`);

  const png = await win.webContents.capturePage();
  fs.mkdirSync(path.join(ROOT, '.verify'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, '.verify', 'features-editor.png'), png.toPNG());

  const errs = await js('window.__errs || []');
  const result = {
    ok:
      created1 && picked && created2 &&
      baseline.pages === 1 && baseline.frames === 3 && baseline.boxes === 3 && baseline.pageRows === 1 &&
      clickedNewPage && pageAdded.pages === 2 && pageAdded.frames === 0 && pageAdded.boxes === 0 && pageAdded.pageRows === 2 &&
      addedFrame && page2Frame.frames === 1 && page2Frame.boxes === 1 &&
      switchedBack && backPage1.frames === 3 && backPage1.boxes === 3 && backPage1.pageRows === 2 &&
      renamed === '启动页' &&
      masterInfo && clickedCreateComponent && compState.ok && compState.components === 1 &&
      clickedInsert && instanceInfo && instanceInfo.sameMaster && instanceInfo.text === masterInfo.text &&
      synced.synced &&
      overridden.text === '实例覆盖' && overridden.overrides === 1 &&
      reset.text === '主组件改动' && reset.overrides === 0 &&
      detached.instanceOf === null && detached.stillFollows === false &&
      compTab.rows === 1 &&
      exported.frames === 4 && exported.hasPage2Frame && !exported.hasRemote &&
      deleted.pages === 1 && deleted.nodesAfter < deleted.nodesBefore &&
      undone.pages === 2 && undone.framesPage2 === 1 &&
      errs.length === 0,
    baseline,
    pages: { clickedNewPage, pageAdded, addedFrame, page2Frame, switchedBack, backPage1, renamed, deleted, undone },
    components: { masterInfo, clickedCreateComponent, compState, clickedInsert, instanceInfo, synced, overridden, reset, detached, compTab },
    export: exported,
    errors: errs,
    shot: 'features-editor.png',
  };
  console.log(JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(ROOT, '.verify', 'features-verify.json'), JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
