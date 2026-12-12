/**
 * 第七轮 UI 复验（Electron + 生产构建）：
 * 新建空白项目 → 插入「输入框」预设 → 断言自动转成控件、右栏出现控件面板 →
 * 改字段名/必填 → 预览 iframe 里确实长出 input。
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
  await js(`(() => { window.__errs=[]; window.addEventListener('error',(e)=>window.__errs.push(((e.error&&e.error.stack)||e.message))); window.addEventListener('unhandledrejection',(e)=>window.__errs.push('rej:'+String(e.reason))); return true; })()`);
  const shot = async (name) => {
    const png = await win.webContents.capturePage();
    fs.writeFileSync(path.join(ROOT, '.verify', name), png.toPNG());
    return name;
  };
  const clickText = (text) =>
    js(`(() => { const b=[...document.querySelectorAll('button')].find((el)=>el.textContent.trim()===${JSON.stringify(text)}); if(!b)return false; b.click(); return true; })()`);

  await sleep(2500);
  await clickText('新建原型');
  await sleep(600);
  const picked = await js(
    `(() => { const b=[...document.querySelectorAll('button')].find((el)=>el.textContent.includes('空白')); if(!b)return false; b.click(); return true; })()`,
  );
  await sleep(400);
  await js(`(() => { const i=document.querySelector('input[placeholder="未命名原型"]'); if(!i)return false; const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(i,'控件验收'); i.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
  const created = await clickText('创建原型');
  await sleep(2200);

  const inserted = await js(`(() => {
    const s = window.__asor.store;
    const preset = window.__asor.presets.find((p) => p.name === '输入框');
    const n = s.insertPreset(preset);
    if (!n) return { ok: false, hint: 'insertPreset 返回 null' };
    const sel = s.singleSelected();
    return { ok: true, id: n.id, control: sel && sel.control ? sel.control : null, name: n.name };
  })()`);
  await sleep(700);

  const panel = await js(`(() => {
    const nameInput = document.querySelector('[data-ctl-name]');
    const remove = document.querySelector('[data-ctl-remove]');
    const sec = [...document.querySelectorAll('.prop-sec')].map((s) => s.getAttribute('data-sec'));
    return { hasName: !!nameInput, hasRemove: !!remove, sections: sec, errs: window.__errs.slice(0, 3) };
  })()`);

  const edited = await js(`(() => {
    const s = window.__asor.store;
    const node = s.singleSelected();
    s.updateControl(node.id, { name: 'phone', label: '手机号', required: true, pattern: '^1\\\\d{10}$' });
    return { name: s.doc.nodes[node.id].control.name, required: !!s.doc.nodes[node.id].control.required };
  })()`);
  await sleep(400);

  const previewOpened = await clickText('预览');
  await sleep(1500);
  const preview = await js(`(() => {
    const f = document.querySelector('iframe.pv-frame');
    const html = f ? (f.getAttribute('srcdoc') || '') : '';
    return { ok: !!f, len: html.length, hasCtl: html.indexOf('data-ctl="phone"') >= 0, hasInput: html.indexOf('class="asr-in"') >= 0, hasPattern: html.indexOf('asr-err') >= 0 };
  })()`);
  const shotPreview = await shot('form-preview.png');
  await js(`(() => { const b=document.querySelector('button[title^="关闭预览"]'); if(b)b.click(); return true; })()`);
  await sleep(500);
  // 回到编辑器并保持控件节点选中，右栏应停在「控件」面板。
  await js(`(() => { const s=window.__asor.store; const n=Object.values(s.doc.nodes).find((x)=>x.control); s.setSelection([n.id]); return true; })()`);
  await sleep(500);
  const shotEditor = await shot('form-inspector.png');

  const result = {
    ok:
      picked && created && inserted.ok && inserted.control && inserted.control.kind === 'input' &&
      panel.hasName && panel.hasRemove && edited.name === 'phone' && edited.required &&
      previewOpened && preview.ok && preview.hasCtl && preview.hasInput && panel.errs.length === 0,
    inserted,
    panel,
    edited,
    preview,
    shots: [shotPreview, shotEditor],
    errs: await js('window.__errs.slice(0,5)'),
  };
  console.log(JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(ROOT, '.verify', 'form-ui.json'), JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
