const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

/** 离屏截图：给 AI 一个“自己看结果”的眼睛。参数：html png w h scale waitMs */
const [html, png, wArg, hArg, scaleArg, waitArg] = process.argv.slice(2);
const w = Number(wArg || 390);
const h = Number(hArg || 844);
const scale = Math.max(1, Math.min(3, Number(scaleArg || 2)));
const wait = Math.max(100, Number(waitArg || 700));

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
