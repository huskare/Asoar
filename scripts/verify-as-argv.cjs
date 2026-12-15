/**
 * 启动参数打开 `.as` 验收：模拟双击文件 / `Asoar.exe 工程.as`。
 * 需要先跑 `npm run verify:as` 生成 `.verify/as/工程测试.as`。
 *
 * 运行：node scripts/start-electron.mjs --app scripts/verify-as-argv.cjs --no-sandbox .verify/as/工程测试.as
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const TARGET = path.resolve(ROOT, '.verify', 'as', '工程测试.as');
if (!fs.existsSync(TARGET)) {
  console.error(`缺少测试工程：${TARGET}，先运行 npm run verify:as`);
  app.exit(1);
}

require(path.join(ROOT, 'dist-electron', 'main.cjs'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const start = Date.now();
  let state = null;
  while (Date.now() - start < 20000) {
    try {
      state = await js(`({ path: window.__asor?.store?.filePath ?? null, title: document.title })`);
      if (state.path === TARGET) break;
    } catch {
      /* 页面还没就绪 */
    }
    await sleep(200);
  }
  const ok = state?.path === TARGET && state.title.includes('工程测试.as');
  console.log(`${ok ? 'PASS' : 'FAIL'} 启动参数打开 .as :: ${JSON.stringify(state)}`);
  app.exit(ok ? 0 : 1);
});
