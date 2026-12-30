// 第二十四轮验收（界面）：编辑器内 AI 助手 —— 入口 / 范围 / 变更计划 / 应用撤销 / 框选 / 设置。
// 运行：node scripts/start-electron.mjs --app scripts/verify-ai-ui.cjs --no-sandbox
// 模型请求走本地 mock HTTP 服务（注册同名的 ai:chat 通道，走 preload → IPC → fetch 的真实链路）。
const { app, BrowserWindow, ipcMain, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'r24-ai');
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, 'run.log');
if (fs.existsSync(LOG)) fs.unlinkSync(LOG);
const log = (...m) => fs.appendFileSync(LOG, m.join(' ') + '\n');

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

// ---------- 本地 mock 模型服务 ----------
let serverReply = '（mock 未设置）';
const received = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    received.push({ url: req.url, auth: req.headers.authorization || '', body });
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url.endsWith('/chat/completions')) {
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: serverReply } }] }));
    } else {
      res.end(JSON.stringify({ ok: true }));
    }
  });
});

setTimeout(() => { console.error('FATAL: verify-ai timeout'); app.exit(4); }, 180000);

app.whenReady().then(async () => {
  protocol.handle(APP_SCHEME, serve);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const MOCK_PORT = server.address().port;

  ipcMain.handle('app:info', () => ({ version: require(path.join(__dirname, '..', 'package.json')).version, platform: 'win32', electron: 'mock', chrome: 'mock', userData: OUT }));
  ipcMain.handle('workspace:syncReadme', async () => ({ ok: true, action: 'skip', dir: '', version: require(path.join(__dirname, '..', 'package.json')).version, at: new Date().toISOString() }));
  // 与 electron/main.ts 的 ai:chat 同口径：主进程代发 + 超时。
  ipcMain.handle('ai:chat', async (_event, payload) => {
    try {
      const res = await fetch(payload.url, { method: 'POST', headers: payload.headers || {}, body: payload.body || '' });
      return { ok: true, status: res.status, text: await res.text() };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#F4F6FA',
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      preload: path.join(ROOT, 'dist-electron', 'preload.cjs'),
    },
  });
  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    const text = String(message);
    if (text.includes('Electron Security Warning')) return;
    if (level >= 2) errors.push(text.slice(0, 300));
  });
  const js = (code) => win.webContents.executeJavaScript(code);
  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail: detail ?? '' });
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  → ${JSON.stringify(detail ?? '')}`}`);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  };
  const shot = async (name) => {
    await js(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80))))`);
    await sleep(120);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
  };
  const until = async (expr, timeout = 12000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try {
        if (await js(`(() => { try { return !!(${expr}); } catch { return false; } })()`)) return true;
      } catch {}
      await sleep(120);
    }
    return false;
  };

  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  await sleep(2600);

  const clickText = (t, exact) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find(el => ${exact ? `el.textContent.trim() === ${JSON.stringify(t)}` : `el.textContent.includes(${JSON.stringify(t)})`}); if (!b) return false; b.click(); return true; })()`);
  await clickText('新建原型', true);
  await sleep(500);
  await clickText('含持仓总览', false);
  await sleep(300);
  await clickText('创建原型', true);
  await until(`window.__asor && window.__asor.store`, 15000);
  await sleep(1200);

  // ---------- T1：入口存在 + 选表格 → 作用范围自动带上 + 浮条 ----------
  const t1 = await js(`(async () => {
    const s = window.__asor.store;
    const frame = s.pageFrames()[0];
    // 模板里只有骨架，这里用预设插一张表 + 一个按钮来当“被选中的对象”
    const tp = window.__asor.presets.find((p) => p.id === 'table');
    const bp = window.__asor.presets.find((p) => p.id === 'btn-primary');
    const tblRoot = s.insertPreset(tp, { x: frame.x + 24, y: frame.y + 220 }, frame.id);
    const btnRoot = s.insertPreset(bp, { x: frame.x + 24, y: frame.y + 620 }, frame.id);
    const tbl = s.doc.nodes[tblRoot.id];
    window.__tbl = tbl.id; window.__btn = btnRoot.id;
    window.__tblTheme0 = tbl.table.themeId; window.__tblRowh0 = tbl.table.rowh;
    s.setAiPanel(false);
    s.setSelection([tbl.id]);
    return { tbl: tbl.id, btn: btnRoot.id, theme: tbl.table.themeId, rowh0: tbl.table.rowh, rows: tbl.table.cells.length, cols: tbl.table.cols.length };
  })()`);
  await sleep(400);
  const t1b = await js(`(() => {
    const aiBtn = document.querySelector('[data-ai-toggle]');
    const pill = document.querySelector('[data-ai-pill]');
    return { aiBtn: !!aiBtn, aiBtnText: aiBtn ? aiBtn.textContent.trim() : '', pill: !!pill, pillText: pill ? pill.textContent.trim() : '', panelOpen: !!document.querySelector('.ai-panel') };
  })()`);
  check('T1 顶栏出现 ✦ AI 按钮', t1b.aiBtn && t1b.aiBtnText.includes('AI'), t1b);
  check('T1 未开面板时不显示 AI 面板', !t1b.panelOpen, t1b);
  check('T1 选中表格出现「✦ 让 AI 改它」浮条', t1b.pill && t1b.pillText.includes('让 AI 改它'), t1b);
  // 清掉上次验证可能留在 localStorage 的 AI 配置，保证“未连接模型”初始态可测
  await js(`localStorage.removeItem('asoar.settings.v1'); true`);
  await js(`document.querySelector('[data-ai-pill]').click(); true`);
  await sleep(500);
  const t1c = await js(`(() => {
    const chip = document.querySelector('.ai-chip');
    const scope = window.__asor.store.aiScope;
    const ta = document.querySelector('.ai-ta');
    const send = document.querySelector('[data-ai-send]');
    const model = document.querySelector('.ai-model');
    return {
      open: !!document.querySelector('.ai-panel'),
      chip: chip ? chip.textContent.trim() : '',
      scopeKind: scope && scope.kind,
      modelText: model ? model.textContent.trim() : '',
      taDisabled: ta ? ta.disabled : null,
      sendDisabled: send ? send.disabled : null,
      focused: document.activeElement && document.activeElement.className,
    };
  })()`);
  check('T1 点浮条：右栏切到 AI 页签', t1c.open, t1c);
  check('T1 作用范围 chip 自动带上「表格 · …」', /表格 · /.test(t1c.chip) && t1c.scopeKind === 'selection', t1c);
  check('T1 未连接模型：面板照常打开、显示未连接、输入/发送禁用', /未连接模型/.test(t1c.modelText || '') && t1c.taDisabled === true && t1c.sendDisabled === true, t1c);
  const t1d = await js(`(() => ({ tabs: [...document.querySelectorAll('.rp-tabs button')].map((b) => b.textContent.trim()), sugg: [...document.querySelectorAll('.ai-sug b')].map((b) => b.textContent) }))()`);
  check('T1 右栏页签 = 属性 | ✦ AI', t1d.tabs.length === 2 && t1d.tabs[1].includes('AI'), t1d.tabs);
  check('T1 表格范围给出表格建议（深色主题等）', t1d.sugg.some((x) => x.includes('深色')), t1d.sugg);
  await shot('01-selected-table.png');

  // ---------- T2：设置 → AI 服务（Base URL / Key / 模型 / 测试连接） ----------
  await js(`window.dispatchEvent(new Event('asoar:open-settings')); true`);
  await sleep(400);
  const t2a = await js(`(() => {
    const base = document.querySelector('[data-ai-base]'), key = document.querySelector('[data-ai-key]'), model = document.querySelector('[data-ai-model]');
    return { hasBase: !!base, hasKey: !!key, hasModel: !!model, keyType: key ? key.type : '' };
  })()`);
  check('T2 设置里新增 AI 服务三项（Base URL / API Key / 模型）', t2a.hasBase && t2a.hasKey && t2a.hasModel && t2a.keyType === 'password', t2a);
  const setInput = (sel, v) => js(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(v)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  })()`);
  await setInput('[data-ai-base]', `http://127.0.0.1:${MOCK_PORT}/v1`);
  await setInput('[data-ai-key]', 'sk-test-123');
  await setInput('[data-ai-model]', 'mock-model');
  await sleep(200);
  await clickText('测试连接', true);
  await until(`document.querySelector('[data-ai-test]') && document.querySelector('[data-ai-test]').getAttribute('data-ai-test') !== 'idle' && document.querySelector('[data-ai-test]').getAttribute('data-ai-test') !== 'busy'`, 8000);
  const t2b = await js(`(() => { const el = document.querySelector('[data-ai-test]'); return { state: el.getAttribute('data-ai-test'), text: el.textContent.trim() }; })()`);
  const t2ping = received[received.length - 1] || {};
  check('T2 测试连接成功（mock 回 OK）', t2b.state === 'ok', t2b);
  check('T2 请求带 Bearer Key 且打到 /v1/chat/completions', /Bearer sk-test-123/.test(t2ping.auth || '') && /\/v1\/chat\/completions$/.test(t2ping.url || ''), { url: t2ping.url, auth: t2ping.auth });
  await clickText('保存设置', false);
  await sleep(500);
  const t2c = await js(`(() => {
    const saved = JSON.parse(localStorage.getItem('asoar.settings.v1') || '{}');
    const model = document.querySelector('.ai-model');
    return { savedAi: saved.ai || null, modelText: model ? model.textContent.trim() : '', on: model ? model.classList.contains('on') : false };
  })()`);
  check('T2 保存后 Key/地址/模型写进本机设置（不写工程）', t2c.savedAi && t2c.savedAi.apiKey === 'sk-test-123' && t2c.savedAi.model === 'mock-model', t2c.savedAi);
  check('T2 AI 面板立即显示「已连接 · mock-model」', t2c.on && t2c.modelText.includes('已连接 · mock-model'), t2c);
  const t2d = await js(`(async () => {
    const s = window.__asor.store;
    s.openAi();
    await new Promise((r) => setTimeout(r, 120));
    const el = document.activeElement;
    return { cls: el ? el.className : '', data: el ? el.getAttribute('data-ai-input') : null };
  })()`);
  check('T2 配置好模型后，入口可把焦点移到 AI 输入框', /ai-ta/.test(t2d.cls || '') && t2d.data === '1', t2d);
  await shot('02-settings-ai.png');

  // ---------- T3：发一句话 → 变更计划卡（不先改文档） ----------
  serverReply = JSON.stringify({
    reply: '把表格换成深色表头主题，行高改成 40',
    ops: [
      { op: 'table.theme', table: t1.tbl, theme: 'table-dark' },
      { op: 'table.option', table: t1.tbl, rowh: 40 },
    ],
  });
  const typeAndSend = async (text) => {
    await js(`(() => {
      const ta = document.querySelector('.ai-ta');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(text)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(150);
    await js(`document.querySelector('[data-ai-send]').click(); true`);
  };
  await typeAndSend('把这张表换成深色主题，行高改成 40');
  const gotPending = await until(`document.querySelector('.ai-plan[data-ai-plan="pending"]')`, 15000);
  const t3 = await js(`(() => {
    const s = window.__asor.store;
    const tbl = s.doc.nodes[window.__tbl];
    const card = document.querySelector('.ai-plan[data-ai-plan="pending"]');
    const rows = card ? [...card.querySelectorAll('.ai-plrow')].map((r) => r.textContent.replace(/\\s+/g, ' ').trim()) : [];
    const groups = card ? [...card.querySelectorAll('.ai-plgh')].map((g) => g.textContent.trim()) : [];
    return {
      theme: tbl.table.themeId, rowh: tbl.table.rowh,
      cardText: card ? card.textContent.replace(/\\s+/g, ' ').trim() : '',
      rows, groups,
      hasApply: !!document.querySelector('[data-ai-apply]'),
      sendBody: null,
    };
  })()`);
  await js(`window.__hist0 = window.__asor.store.historyStats().total; true`);
  const t3req = received[received.length - 1] || {};
  check('T3 模型请求带着范围内对象树（表格 id + 名称）', (t3req.body || '').includes(t1.tbl), { bodyLen: (t3req.body || '').length });
  check('T3 生成「变更计划」卡（处改动 + 体检通过）', gotPending && /变更计划/.test(t3.cardText) && /处改动/.test(t3.cardText) && /体检通过/.test(t3.cardText), t3.cardText.slice(0, 160));
  check('T3 计划按 改前 → 改后 列出（主题 / 行高）', t3.rows.some((r) => r.includes('主题') && r.includes('深色表头')) && t3.rows.some((r) => r.includes('行高') && r.includes('40px')), t3.rows);
  check('T3 应用前文档没被改（主题/行高保持原样）', t3.theme === t1.theme && t3.rowh === t1.rowh0, { theme: t3.theme, rowh: t3.rowh, row0: t1.rowh0 });
  check('T3 计划卡有「应用到画布」按钮', t3.hasApply, t3);
  await shot('03-plan-card.png');

  // ---------- T4：应用到画布 → 单条撤销；撤销本次 → 回滚 ----------
  await js(`document.querySelector('[data-ai-apply]').click(); true`);
  await until(`document.querySelector('.ai-plan[data-ai-plan="applied"]')`, 8000);
  const t4a = await js(`(() => {
    const s = window.__asor.store;
    const tbl = s.doc.nodes[window.__tbl];
    const card = document.querySelector('.ai-plan[data-ai-plan="applied"]');
    return { theme: tbl.table.themeId, rowh: tbl.table.rowh, card: card ? card.textContent.replace(/\\s+/g, ' ').trim() : '', undoLabel: s.undoLabel(), undoCount: s.historyStats().total, hist0: window.__hist0 };
  })()`);
  check('T4 应用后表格真的换了主题 + 行高 40', t4a.theme === 'table-dark' && t4a.rowh === 40, t4a);
  check('T4 只占一条撤销记录（标签含 AI 修改）', /AI 修改 · \d+ 处/.test(t4a.undoLabel) && t4a.undoCount === t4a.hist0 + 1, { label: t4a.undoLabel, total: t4a.undoCount, base: t4a.hist0 });
  check('T4 卡片折叠成「✓ 已应用 · N 处改动」+ 撤销本次', /已应用 · \d+ 处改动/.test(t4a.card) && /撤销本次/.test(t4a.card), t4a.card);
  await shot('04-applied.png');
  await js(`document.querySelector('.ai-plan[data-ai-plan="applied"] .ai-lnk').click(); true`);
  await sleep(500);
  const t4b = await js(`(() => {
    const s = window.__asor.store;
    const tbl = s.doc.nodes[window.__tbl];
    const card = document.querySelector('.ai-plan[data-ai-plan="undone"]');
    return { theme: tbl.table.themeId, rowh: tbl.table.rowh, undone: !!card, text: card ? card.textContent.replace(/\\s+/g, ' ').trim() : '' };
  })()`);
  check('T4 点「撤销本次」→ 表格恢复原主题/行高', t4b.theme === t1.theme && t4b.rowh === t1.rowh0, t4b);
  check('T4 卡片显示已撤销', t4b.undone && /已撤销/.test(t4b.text), t4b);

  // ---------- T5：无效计划 → 不给应用，显示原因 ----------
  serverReply = JSON.stringify({
    reply: '试试改个不存在的节点',
    ops: [{ op: 'node.update', node: 'n_does_not_exist', patch: { fill: '#FF0000' } }],
  });
  await typeAndSend('把某个块改成红色');
  const gotInvalid = await until(`document.querySelector('.ai-plan[data-ai-plan="invalid"]')`, 12000);
  const t5 = await js(`(() => {
    const card = document.querySelector('.ai-plan[data-ai-plan="invalid"]');
    const s = window.__asor.store;
    return { invalid: !!card, text: card ? card.textContent.replace(/\\s+/g, ' ').trim() : '', hasApply: !!card && !!card.querySelector('[data-ai-apply]'), undo: s.historyStats().total, hist0: window.__hist0 };
  })()`);
  check('T5 校验失败 → 显示「未通过校验」+ 原因（节点不存在）', gotInvalid && /未通过校验/.test(t5.text) && /节点不存在/.test(t5.text), t5.text.slice(0, 200));
  check('T5 无效计划没有「应用到画布」按钮，历史条数不变', !t5.hasApply && t5.undo === t5.hist0, { hasApply: t5.hasApply, undo: t5.undo, hist0: t5.hist0 });

  // ---------- T6：纯文字回复（无 ops）→ 只显示说明 ----------
  serverReply = '这块里没有能改的按钮，先选中按钮再说吧。';
  await typeAndSend('把按钮都改主按钮');
  await until(`[...document.querySelectorAll('.ai-bubble')].some((b) => b.textContent.includes('没有能改的按钮'))`, 8000);
  const t6 = await js(`(() => ({ texts: [...document.querySelectorAll('.ai-bubble')].map((b) => b.textContent.trim()), pending: document.querySelectorAll('[data-ai-plan=\"pending\"]').length }))()`);
  check('T6 模型只回文字 → 显示在气泡里，不再生成计划卡', t6.texts.some((x) => x.includes('没有能改的按钮')) && t6.pending === 0, t6.texts.slice(-2));

  // ---------- T7：工具坞「AI 框选」+ 真实拖拽框选 ----------
  await js(`window.__asor.store.setSelection([]); window.__asor.store.setAiScope(null); window.__asor.store.setAiPanel(false); true`);
  await sleep(250);
  const t7a = await js(`(() => { const btn = [...document.querySelectorAll('.tool-pill button')].find((b) => b.title.includes('AI 框选')); if (!btn) return { found: false }; btn.click(); return { found: true }; })()`);
  await sleep(350);
  const t7b = await js(`(() => { const s = window.__asor.store; const sub = document.querySelector('.ai-scope-sub'); return { tool: s.tool, panel: s.aiPanelOpen, sub: sub ? sub.textContent.trim() : '' }; })()`);
  check('T7 工具坞有「AI 框选」按钮，点开进入框选并带出面板', t7a.found && t7b.tool === 'ai-region' && t7b.panel && /拖一个虚线框/.test(t7b.sub), t7b);

  // 用 CDP 发真实鼠标拖拽：从表格左上方向右下拖一个框
  win.webContents.debugger.attach('1.3');
  const dbg = (m, p) => win.webContents.debugger.sendCommand(m, p);
  const p7 = await js(`(() => {
    const s = window.__asor.store; const tbl = s.doc.nodes[window.__tbl]; const vp = s.viewport;
    const r = document.querySelector('.as-stage').getBoundingClientRect();
    const pt = (wx, wy) => ({ x: r.left + (wx - vp.x) * vp.zoom, y: r.top + (wy - vp.y) * vp.zoom });
    return { a: pt(tbl.x + 4, tbl.y + 4), b: pt(tbl.x + tbl.w - 4, tbl.y + Math.min(tbl.h, 120) - 4) };
  })()`);
  await dbg('Input.dispatchMouseEvent', { type: 'mousePressed', x: p7.a.x, y: p7.a.y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(80);
  await dbg('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (p7.a.x + p7.b.x) / 2, y: (p7.a.y + p7.b.y) / 2, button: 'left', buttons: 1 });
  await sleep(80);
  await dbg('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p7.b.x, y: p7.b.y, button: 'left', buttons: 1 });
  await sleep(80);
  await dbg('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p7.b.x, y: p7.b.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(600);
  const t7c = await js(`(() => {
    const s = window.__asor.store;
    const overlay = document.querySelector('.as-ai-region');
    const chip = document.querySelector('.ai-chip');
    return {
      region: s.aiRegion ? { ids: s.aiRegion.ids.slice(), w: Math.round(s.aiRegion.rect.w) } : null,
      scopeKind: s.aiScope && s.aiScope.kind,
      tool: s.tool,
      overlay: overlay ? overlay.getAttribute('data-ai-region') : null,
      overlayLbl: overlay ? overlay.querySelector('.as-ai-region-lbl').textContent.trim() : '',
      chip: chip ? chip.textContent.replace(/\\s+/g, ' ').trim() : '',
    };
  })()`);
  check('T7 拖拽松手 → 区域范围（含表格，工具回到选择）', t7c.region && t7c.region.ids.includes(t1.tbl) && t7c.scopeKind === 'region' && t7c.tool === 'select', t7c);
  check('T7 画布出现虚线框 + 标注「AI 区域 · N 个对象」', t7c.overlay && /AI 区域 · \d+ 个对象/.test(t7c.overlayLbl), { overlay: t7c.overlay, lbl: t7c.overlayLbl });
  check('T7 作用范围 chip 变成「区域 · N 个对象」', /区域 · \d+ 个对象/.test(t7c.chip), t7c.chip);
  await shot('05-region-scope.png');

  // 区域建议 + 改范围菜单
  await js(`(() => { const nb = document.querySelector('.ai-new'); if (nb) nb.click(); return true; })()`);
  await sleep(300);
  const t7d = await js(`(() => {
    const pick = [...document.querySelectorAll('.ai-scope-acts button')].find((b) => b.textContent.includes('改范围'));
    if (pick) pick.click();
    return { sugg: [...document.querySelectorAll('.ai-sug b')].map((b) => b.textContent), pickClicked: !!pick };
  })()`);
  await sleep(250);
  const t7e = await js(`(() => {
    const btns = [...document.querySelectorAll('.ai-pick button')].map((b) => b.textContent.trim());
    const s = window.__asor.store;
    const frameBtn = [...document.querySelectorAll('.ai-pick button')].find((b) => b.textContent.includes('当前画板'));
    if (frameBtn) frameBtn.click();
    return { btns, scopeKind: s.aiScope && s.aiScope.kind, regionCleared: s.aiRegion === null };
  })()`);
  check('T7 区域范围给出区域建议', t7d.sugg.length > 0 && t7d.sugg.some((x) => x.includes('这几个对象') || x.includes('文字')), t7d.sugg);
  check('T7 「改范围」可切到当前画板并清掉区域框', t7d.pickClicked && t7e.btns.length === 3 && t7e.scopeKind === 'frame' && t7e.regionCleared, t7e);

  // ---------- T8：快捷键 Ctrl+K / A ----------
  const t8 = await js(`(() => {
    const s = window.__asor.store;
    s.setAiPanel(false);
    s.setSelection([]);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }));
    const afterK = { open: s.aiPanelOpen, panel: !!document.querySelector('.ai-panel') };
    // 再按一次收起
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }));
    const afterK2 = { open: s.aiPanelOpen };
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true }));
    const afterA = { tool: s.tool };
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    const afterEsc = { tool: s.tool };
    return { afterK, afterK2, afterA, afterEsc };
  })()`);
  check('T8 Ctrl+K 开关 AI 面板；A 进入 AI 框选；Esc 退回选择', t8.afterK.open && t8.afterK.panel && !t8.afterK2.open && t8.afterA.tool === 'ai-region' && t8.afterEsc.tool === 'select', t8);

  // ---------- T9：右键菜单入口 ----------
  await js(`window.__asor.store.setSelection([window.__tbl]); true`);
  await sleep(200);
  const t9 = await js(`(() => {
    const s = window.__asor.store; const tbl = s.doc.nodes[window.__tbl]; const vp = s.viewport;
    const r = document.querySelector('.as-stage').getBoundingClientRect();
    const x = r.left + (tbl.x + 40 - vp.x) * vp.zoom, y = r.top + (tbl.y + 30 - vp.y) * vp.zoom;
    const stage = document.querySelector('.as-stage');
    stage.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    return { x, y };
  })()`);
  await sleep(300);
  const t9b = await js(`(() => {
    const menu = document.querySelector('.ctx-menu');
    return { menu: !!menu, labels: menu ? [...menu.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent.trim()).slice(0, 8) : [] };
  })()`);
  check('T9 画布右键菜单出现「✦ 让 AI 改这个」', t9b.menu && t9b.labels.some((x) => x.includes('让 AI 改这个')), t9b);

  // ---------- 收尾 ----------
  check('全程无 console 报错', errors.length === 0, errors.slice(0, 3));
  await shot('06-final.png');
  const out = { ok: results.every((r) => r.ok), checks: results, requests: received.length, errors };
  fs.writeFileSync(path.join(OUT, 'verify-ai.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ ok: out.ok, failed: results.filter((r) => !r.ok) }));
  try {
    win.webContents.debugger.detach();
  } catch {}
  server.close();
  app.exit(out.ok ? 0 : 1);
}).catch((err) => { console.error('FATAL', err); app.exit(3); });
