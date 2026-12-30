// 第二十四轮验收（界面）：启动自动同步 AI 工作目录 README + 设置页状态行 / 重新生成按钮。
// 运行：node scripts/start-electron.mjs --app scripts/verify-readme-ui.cjs --no-sandbox
const { app, BrowserWindow, ipcMain, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';
const OUT = path.join(ROOT, '.verify', 'r24-ui');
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

// 与 electron/main.ts 同一个落盘函数（现场打包，避免依赖 verify 脚本先跑）。
function loadSync() {
  const tmp = path.join(OUT, 'workspaceReadme.cjs');
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'electron', 'workspaceReadme.ts')],
    outfile: tmp,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    logLevel: 'silent',
  });
  return require(tmp).syncWorkspaceReadme;
}

app.whenReady().then(async () => {
  protocol.handle(APP_SCHEME, serve);
  const syncWorkspaceReadme = loadSync();
  const VERSION = require(path.join(ROOT, 'package.json')).version;

  // 与 electron/main.ts 同名的通道（只把版本换成源码目录的 package 版本）。
  ipcMain.handle('workspace:syncReadme', async (_event, payload) => {
    try {
      return await syncWorkspaceReadme({
        dir: typeof payload?.dir === 'string' ? payload.dir : '',
        version: VERSION,
        force: payload?.force === true,
      });
    } catch (err) {
      return { ok: false, action: 'error', dir: payload?.dir ?? '', reason: err.message };
    }
  });

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#F4F6FA',
    show: false,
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
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  → ${detail ?? ''}`}`);
  };

  // 准备：
  // A. 手写 README 的目录（要迁移）
  // B. 空目录（要直接生成）
  const dirManual = fs.mkdtempSync(path.join(os.tmpdir(), 'asoar-r24-manual-'));
  const manualText = '# 手写项目登记\n\n自己写的业务内容。\n';
  fs.writeFileSync(path.join(dirManual, 'README.md'), manualText, 'utf8');
  const dirEmpty = fs.mkdtempSync(path.join(os.tmpdir(), 'asoar-r24-empty-'));

  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  await sleep(400);

  // 写设置（localStorage）→ 重载 → App 启动时自动同步（与真实使用一致）。
  await js(`(() => {
    localStorage.setItem('asoar.settings.v1', JSON.stringify({
      displayName: '验证', defaultTemplate: 'mobile', reduceMotion: false,
      aiWorkspace: ${JSON.stringify(dirManual)}, autoSyncReadme: true,
    }));
    localStorage.removeItem('asoar.workspace-readme.v1');
    return true;
  })()`);
  await win.loadURL(`${APP_SCHEME}://app/index.html`);

  // 等 README.md 被替换成 Asoar 版（最多 5s）
  let readme = '';
  for (let i = 0; i < 50; i += 1) {
    if (fs.existsSync(path.join(dirManual, 'README.md'))) {
      readme = fs.readFileSync(path.join(dirManual, 'README.md'), 'utf8');
      if (readme.startsWith('<!-- asoar:readme ')) break;
    }
    await sleep(100);
  }
  const agents = fs.existsSync(path.join(dirManual, 'AGENTS.md'))
    ? fs.readFileSync(path.join(dirManual, 'AGENTS.md'), 'utf8')
    : '';
  const bak = fs.existsSync(path.join(dirManual, 'README.md.bak'))
    ? fs.readFileSync(path.join(dirManual, 'README.md.bak'), 'utf8')
    : '';
  check(
    '1. 启动即自动迁移手写 README（原文进 AGENTS.md + .bak，新 README 带标记）',
    readme.startsWith(`<!-- asoar:readme v=${VERSION} t=`) && agents === manualText && bak === manualText,
    JSON.stringify({ head: readme.slice(0, 40), agents: agents.slice(0, 30) }),
  );

  // 设置页状态行
  await js(`(() => { const b = document.querySelector('button[title="偏好设置"]'); if (b) b.click(); return !!b; })()`);
  let status = '';
  for (let i = 0; i < 30; i += 1) {
    status = await js(`(document.querySelector('[data-readme-status]')?.textContent || '')`);
    if (status) break;
    await sleep(100);
  }
  check(
    '2. 设置页显示 README 同步状态行（含「AGENTS.md」迁移说明）',
    status.includes('AGENTS.md'),
    JSON.stringify({ status }),
  );

  // 点「重新生成 README」→ 同版本也刷新，状态时间更新
  const before = fs.statSync(path.join(dirManual, 'README.md')).mtimeMs;
  await sleep(60);
  const clicked = await js(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const b = btns.find((x) => (x.textContent || '').includes('重新生成 README'));
    if (b) b.click();
    return !!b;
  })()`);
  await sleep(900);
  const after = fs.statSync(path.join(dirManual, 'README.md')).mtimeMs;
  const status2 = await js(`(document.querySelector('[data-readme-status]')?.textContent || '')`);
  check(
    '3. 设置页「重新生成 README」按钮生效（写入时间更新、状态行刷新）',
    clicked && after > before && status2.includes('README 已生成/更新到'),
    JSON.stringify({ clicked, before, after, status2 }),
  );

  // 改工作目录 → 保存 → 立刻同步新目录（空目录生成 README + AGENTS）
  await js(`(() => {
    const inp = document.querySelector('.ws-set-body input.inp.set-inp');
    const inputs = Array.from(document.querySelectorAll('input.inp.set-inp'));
    const dirInput = inputs.find((i) => (i.value || '').includes('asoar-r24-') || i.placeholder === 'D:/Asoar/prototypes');
    if (!dirInput) return 'no-input';
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(dirInput, ${JSON.stringify(dirEmpty)});
    dirInput.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  await sleep(200);
  await js(`(() => {
    const b = document.querySelector('button[data-settings-save]');
    if (b) b.click();
    return !!b;
  })()`);
  let generated = false;
  for (let i = 0; i < 40; i += 1) {
    if (fs.existsSync(path.join(dirEmpty, 'README.md'))) {
      generated = true;
      break;
    }
    await sleep(100);
  }
  check(
    '4. 设置里改工作目录并保存 → 新目录立即生成 README.md 与 AGENTS.md',
    generated && fs.existsSync(path.join(dirEmpty, 'AGENTS.md')),
    JSON.stringify({ dirEmpty, generated }),
  );

  check('5. 全程无渲染层报错（console.error）', errors.length === 0, errors.join(' | ').slice(0, 400));

  // 收尾
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok);
  log(`\n${results.length - failed.length}/${results.length} 通过`);
  app.exit(failed.length ? 1 : 0);
});