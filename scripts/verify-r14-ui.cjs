// 第十四轮 · 交互命中与动作队列的右栏门禁（verify:r14:ui）
// 覆盖：整画板热区入口 / 命中开关 / 动作队列 / 键盘触发 / 目标帧分组 / 列表数据集区。
// 运行：node_modules/.bin/electron scripts/verify-r14-ui.cjs --no-sandbox
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'r14-nav');
fs.mkdirSync(OUT, { recursive: true });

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
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  await win.loadURL(`${APP_SCHEME}://app/index.html`);

  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    const text = String(message);
    if (text.includes('Electron Security Warning')) return;
    if (level >= 2) errors.push(text.slice(0, 300));
  });

  const js = (code) => win.webContents.executeJavaScript(code);
  const clickText = (t, exact) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find(el => ${exact ? `el.textContent.trim() === ${JSON.stringify(t)}` : `el.textContent.includes(${JSON.stringify(t)})`}); if (!b) return false; b.click(); return true; })()`);

  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail === undefined ? '' : JSON.stringify(detail)}`);
  };

  await sleep(2600);
  await clickText('新建原型', true);
  await sleep(500);
  await clickText('含持仓总览', false);
  await sleep(300);
  await clickText('创建原型', true);
  await sleep(3000);

  // 切到原型模式，选中帧里一个文字层
  const picked = await js(`(() => {
    const s = window.__asor.store;
    s.setMode('prototype');
    const f = s.pageFrames()[0];
    const kids = (f.children ?? []).map((id) => s.doc.nodes[id]).filter(Boolean);
    const node = kids.find((n) => n.type === 'text') || kids[0];
    s.setSelection([node.id]);
    return { frame: f.id, node: node.id, name: node.name };
  })()`);
  await sleep(500);

  await clickText('＋ 其它交互', true);
  await sleep(400);
  const afterAdd = await js(`(() => {
    const s = window.__asor.store;
    const l = s.doc.prototype.links.find((x) => x.id === s.selectedLinkId) || s.doc.prototype.links[s.doc.prototype.links.length - 1];
    return { id: l && l.id, action: l && l.action, sections: {
      hit: !!document.body.textContent.includes('整卡热区'),
      queue: !!document.body.textContent.includes('动作队列'),
    } };
  })()`);
  check('新增交互后出现「命中」与「动作队列」两段', afterAdd.sections.hit && afterAdd.sections.queue, afterAdd);

  await clickText('＋ 后续动作', true);
  await sleep(300);
  const afterStep = await js(`(() => {
    const s = window.__asor.store;
    const l = s.doc.prototype.links.find((x) => x.id === ${JSON.stringify(afterAdd.id)});
    return { steps: (l && l.then || []).length, dom: document.querySelectorAll('.qstep').length };
  })()`);
  check('＋ 后续动作追加了一步（模型 + DOM）', afterStep.steps === 1 && afterStep.dom >= 1, afterStep);

  // 点「整卡热区」开关
  const coverToggled = await js(`(() => {
    const line = [...document.querySelectorAll('.start-line')].find((el) => el.textContent.includes('整卡热区'));
    if (!line) return { ok: false };
    const sw = line.querySelector('.switch');
    if (!sw) return { ok: false };
    sw.click();
    const s = window.__asor.store;
    const l = s.doc.prototype.links.find((x) => x.id === ${JSON.stringify(afterAdd.id)});
    return { ok: true, cover: !!(l && l.coverBox) };
  })()`);
  check('整卡热区开关写进连线（coverBox）', coverToggled.ok && coverToggled.cover, coverToggled);

  // 键盘触发：切到 keydown 后出现「按键」输入
  const keyUi = await js(`(() => {
    const s = window.__asor.store;
    s.updateLink(${JSON.stringify(afterAdd.id)}, { trigger: 'keydown' });
    return true;
  })()`);
  await sleep(400);
  const keyInput = await js(`(() => {
    const labels = [...document.querySelectorAll('.prop-sec label')].map((l) => l.textContent.trim());
    return { hasKey: labels.includes('按键'), labels: labels.slice(0, 12) };
  })()`);
  check('触发切到「按键按下时」后出现按键输入', keyUi && keyInput.hasKey, keyInput);

  // 目标帧分组：选中画板，检查「画板热区」入口与「点画板就跳」
  const frameUi = await js(`(() => {
    const s = window.__asor.store;
    s.setSelectedLink(null);
    s.setSelection([${JSON.stringify(picked.frame)}]);
    return true;
  })()`);
  await sleep(400);
  const framePanel = await js(`(() => {
    const text = document.body.textContent;
    return {
      hot: text.includes('画板热区'),
      jump: text.includes('点画板就跳'),
      list: text.includes('列表数据集'),
    };
  })()`);
  check('选中画板出现整画板热区入口', frameUi && framePanel.hot && framePanel.jump, framePanel);
  check('右栏出现「列表数据集」区', framePanel.list, framePanel);

  // 列表数据集：选中画板 → 设为列表（模板取第一个子层），再确认右栏出现配置项
  const listBind = await js(`(() => {
    try {
      const s = window.__asor.store;
      const f = s.pageFrames()[0];
      s.setSelectedLink(null);
      s.setSelection([f.id]);
      const ok = s.bindList(f.id);
      const n = s.doc.nodes[f.id];
      return { ok: ok && !!(n && n.list), dataset: n && n.list ? n.list.datasetId : '', panel: document.body.textContent.includes('行模板') };
    } catch (err) {
      return { ok: false, reason: String((err && err.message) || err) };
    }
  })()`);
  check('「设为列表」把容器标记成列表数据集', listBind.ok, listBind);
  await sleep(300);
  const listPanel = await js(`(() => document.body.textContent.includes('行模板') || document.body.textContent.includes('每页条数'))()`);
  check('列表配置在右栏可见（行模板 / 每页条数）', listPanel, listPanel);

  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, 'panel-r14.png'), img.toPNG());

  const fatal = errors.filter((e) => !/ResizeObserver|favicon/.test(e));
  check('右栏无控制台报错', fatal.length === 0, fatal.slice(0, 3));

  const summary = { ok: results.every((r) => r.ok), passed: results.filter((r) => r.ok).length, total: results.length, results };
  fs.writeFileSync(path.join(OUT, 'panel-r14.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ok: summary.ok, passed: summary.passed, total: summary.total }, null, 2));
  app.quit();
});