/**
 * 整页截图（HTML → PNG），给“自己看一眼”用。
 *
 * 与 shot-page.cjs 的区别：
 * - 按文档实际高度把窗口撑到整页，一次拍全，不用手工估算高度；
 * - 参数按扩展名定位，避免 `electron x.cjs --no-sandbox` 时 argv 错位；
 * - 用 app.quit() 正常退出（app.exit() 会把还没落盘的 PNG 截断）。
 *
 * 用法：electron scripts/shot-full.cjs <input.html> <out.png> [width=1200] [scale=1] [waitMs=900]
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const html = args.find((a) => /\.html?$/i.test(a));
const png = args.find((a) => /\.png$/i.test(a));
if (!html || !png) {
  process.stderr.write('[shot] usage: shot-full.cjs <input.html> <out.png> [width] [scale] [waitMs]\n');
  process.exit(2);
}
const nums = args.filter((a) => /^\d+(\.\d+)?$/.test(a)).map(Number);
const width = nums[0] || 1200;
const scale = Math.max(0.5, Math.min(3, nums[1] || 1));
const wait = Math.max(200, nums[2] || 900);

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width,
    height: 900,
    show: false,
    backgroundColor: '#FFFFFF',
    webPreferences: { contextIsolation: true, backgroundThrottling: false },
  });
  try {
    if (scale !== 1) win.webContents.setZoomFactor(scale);
    await win.loadFile(path.resolve(html));
    await new Promise((r) => setTimeout(r, wait));
    const h = await win.webContents.executeJavaScript('document.documentElement.scrollHeight');
    const limit = 6000;
    const targetH = Math.min(limit, Math.max(400, Math.round(h * (1 / scale))));
    win.setContentSize(width, targetH);
    await new Promise((r) => setTimeout(r, 700));
    const img = await win.webContents.capturePage();
    const out = path.resolve(png);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, img.toPNG());
    process.stdout.write(`[shot] ${path.basename(out)} ${img.getSize().width}x${img.getSize().height}\n`);
    setTimeout(() => app.quit(), 300);
  } catch (err) {
    process.stderr.write(`[shot] ${err && err.message ? err.message : String(err)}\n`);
    setTimeout(() => app.quit(), 200);
  }
});