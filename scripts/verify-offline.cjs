/**
 * Electron + file:// 离线复验：
 * - 加载导出的单文件 HTML（完全断网语义，仅允许 file: 请求）；
 * - 依序点击 3 个热区，断言帧切换与返回栈；
 * - 记录控制台错误并截图，作为“断网双击可打开”的证据。
 */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const file = path.join(root, '.verify', 'verify-prototype.html');
const requests = [];
const errors = [];

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    requests.push(details.url);
    cb({});
  });

  const win = new BrowserWindow({ width: 1280, height: 860, show: false, backgroundColor: '#EEF1F7' });
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) errors.push(message);
  });
  win.webContents.on('render-process-gone', (_e, d) => errors.push(`renderer gone: ${d.reason}`));

  await win.loadFile(file);
  await new Promise((r) => setTimeout(r, 900));

  const active = () =>
    win.webContents.executeJavaScript(
      "(() => { const f = document.querySelector('.asr-frame.on'); return f ? { id: f.dataset.id, name: f.querySelector('.asr-t') ? f.querySelector('.asr-t').textContent : '' } : null; })()",
    );

  const steps = [];
  const first = await active();
  steps.push({ step: '初始帧', active: first });

  const clickHot = async (label) => {
    const ok = await win.webContents.executeJavaScript(
      `(() => { const el = document.querySelector('.asr-frame.on [data-link-id]'); if (!el) return false; el.click(); return true; })()`,
    );
    await new Promise((r) => setTimeout(r, 550));
    steps.push({ step: label, clicked: ok, active: await active() });
  };

  await clickHot('点击卡片 → 收益趋势');
  await clickHot('点击按钮 → 交易确认');
  await clickHot('确认买入 → 返回');

  const shot = await win.capturePage();
  fs.mkdirSync(path.join(root, '.verify'), { recursive: true });
  fs.writeFileSync(path.join(root, '.verify', 'offline-preview.png'), shot.toPNG());

  const netUrls = requests.filter((u) => !u.startsWith('file:') && !u.startsWith('devtools:'));
  // 断言行为而不是文案：帧1 → 帧2 → 帧3 → 返回帧2。
  // （早期版本按帧标题文本断言，遇到“‹”这类返回按钮会误判，这里改为比较帧 id。）
  const ids = steps.map((s) => s.active?.id ?? null);
  const result = {
    ok:
      steps.length === 4 &&
      ids[1] !== null &&
      ids[1] !== ids[0] &&
      ids[2] !== null &&
      ids[2] !== ids[1] &&
      ids[3] === ids[1] &&
      netUrls.length === 0 &&
      errors.length === 0,
    steps,
    frameIds: ids,
    network: { total: requests.length, nonFile: netUrls },
    consoleErrors: errors,
  };
  console.log(JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
