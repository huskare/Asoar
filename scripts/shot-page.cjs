const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

/**
 * 离屏截图：给 AI 一个“自己看结果”的眼睛。参数：html png w h scale waitMs
 *
 * 参数按“扩展名定位”而不是按位置取：
 * 以 `electron x.cjs --no-sandbox a.html b.png ...` 启动时，--no-sandbox 也会留在 argv 里，
 * 按位置 slice(2) 会整体错一位——曾把截图写进被截图的 HTML 文件，覆盖掉源文件。
 */
const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const html = args.find((a) => /\.html?$/i.test(a));
const png = args.find((a) => /\.png$/i.test(a));
if (!html || !png) {
  process.stderr.write('[shot] usage: shot-page.cjs <input.html> <out.png> [w h scale waitMs]\n');
  process.exit(2);
}
const nums = args.filter((a) => /^\d+(\.\d+)?$/.test(a)).map(Number);
const w = nums[0] || 390;
const h = nums[1] || 844;
const scale = Math.max(1, Math.min(3, nums[2] || 2));
const wait = Math.max(100, nums[3] || 700);

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: w,
    height: h,
    show: false,
    backgroundColor: '#FFFFFF',
    webPreferences: { contextIsolation: true, offscreen: false, backgroundThrottling: false },
  });
  try {
    win.webContents.setZoomFactor(scale);
    await win.loadFile(path.resolve(html));
    await new Promise((r) => setTimeout(r, wait));
    const img = await win.webContents.capturePage();
    fs.mkdirSync(path.dirname(path.resolve(png)), { recursive: true });
    fs.writeFileSync(path.resolve(png), img.toPNG());
    app.exit(0);
  } catch (err) {
    process.stderr.write(`[shot] ${err && err.message ? err.message : String(err)}\n`);
    app.exit(1);
  }
});
