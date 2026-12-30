const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

/**
 * 离屏截图：给 AI 一个“自己看结果”的眼睛。参数：html png w h scale waitMs
 *
 * 参数按“扩展名定位”而不是按位置取：
 * 以 `electron x.cjs --no-sandbox a.html b.png ...` 启动时，--no-sandbox 也会留在 argv 里，
 * 按位置 slice(2) 会整体错一位——曾把截图写进被截图的 HTML 文件，覆盖掉源文件。
 *
 * 第二十九轮 O9：多了一个可选参数 `{...}`（JSON，以 { 开头躲开上面的过滤）——
 * `--states "a,b+c,d=label+id"` 由 CLI 翻成 { states:[{label, steps:[...]}], cols }：
 * 每个态重新载入页面 → 按 steps 依次「点一下」（节点 id / data-nname / CSS 选择器）→ 截图，
 * 最后把所有态拼成一张对比图（contact sheet），AI 一次读图看完，不用导 8 份 HTML 截 8 次。
 */
const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const html = args.find((a) => /\.html?$/i.test(a));
const png = args.find((a) => /\.png$/i.test(a));
if (!html || !png) {
  process.stderr.write('[shot] usage: shot-page.cjs <input.html> <out.png> [w h scale waitMs] [stateJson]\n');
  process.exit(2);
}
const nums = args.filter((a) => /^\d+(\.\d+)?$/.test(a)).map(Number);
const w = nums[0] || 390;
const h = nums[1] || 844;
const scale = Math.max(1, Math.min(3, nums[2] || 2));
const wait = Math.max(100, nums[3] || 700);
const cfgRaw = args.find((a) => a.startsWith('{'));

app.disableHardwareAcceleration();
// 拼图阶段会先 destroy 预览窗口再开拼图窗口；Electron 默认「所有窗口关闭即退出」，会在这儿把进程带走。
app.on('window-all-closed', () => {});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 在页面里点一下：按 节点 id（data-nid / data-fid）→ data-nname 全等 → data-nname 包含 → 文本全等 → CSS 选择器。 */
function clickScript(step) {
  return `(function(step){
  function q(sel){ try { return document.querySelector(sel); } catch (e) { return null; } }
  var s = String(step);
  var el = null;
  if (/^[.#\\[]/.test(s)) el = q(s);
  if (!el) el = q('[data-nid="' + s.replace(/"/g, '') + '"]') || q('.asr-float[data-fid="' + s.replace(/"/g, '') + '"]');
  if (!el) {
    var all = document.querySelectorAll('[data-nname]');
    for (var i = 0; i < all.length; i++) if (all[i].getAttribute('data-nname') === s) { el = all[i]; break; }
    if (!el) for (var j = 0; j < all.length; j++) { if ((all[j].getAttribute('data-nname') || '').indexOf(s) >= 0) { el = all[j]; break; } }
  }
  if (!el) {
    var cands = document.querySelectorAll('button, a, label, input, [data-ctl-btn], .asr-n, .asr-ctl');
    for (var k = 0; k < cands.length; k++) {
      var tx = (cands[k].textContent || '').trim();
      if (tx && tx === s) { el = cands[k]; break; }
    }
  }
  if (!el) return 'miss:' + s;
  var target = el;
  if (!el.hasAttribute('data-link-id') && !el.hasAttribute('data-ctl-btn') && el.tagName !== 'INPUT' && el.tagName !== 'SELECT') {
    var inner = el.querySelector('[data-link-id], [data-ctl-btn], button, input, select');
    if (inner) target = inner;
  }
  try { target.click(); } catch (e) { return 'err:' + e.message; }
  return 'ok:' + s;
})(${JSON.stringify(step)})`;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function runStates(cfg) {
  const states = Array.isArray(cfg.states) ? cfg.states : [];
  const cols = Math.max(1, Math.min(4, Number(cfg.cols) || 2));
  const tiles = [];
  const logs = [];
  const win = new BrowserWindow({
    width: w,
    height: h,
    show: false,
    backgroundColor: '#FFFFFF',
    webPreferences: { contextIsolation: true, offscreen: false, backgroundThrottling: false },
  });
  win.webContents.setZoomFactor(scale);
  try {
    for (const st of states) {
      await win.loadFile(path.resolve(html));
      await sleep(wait);
      const steps = Array.isArray(st.steps) ? st.steps : [];
      const log = [];
      for (const step of steps) {
        try {
          log.push(await win.webContents.executeJavaScript(clickScript(String(step)), true));
        } catch (err) {
          log.push(`err:${err && err.message ? err.message : String(err)}`);
        }
        await sleep(Math.max(300, Math.min(1200, wait / 2)));
      }
      const img = await win.webContents.capturePage();
      const size = img.getSize();
      tiles.push({ label: st.label || st.steps.join('+'), dataUrl: img.toDataURL(), w: size.width, h: size.height });
      logs.push({ label: st.label || st.steps.join('+'), steps, log, px: [size.width, size.height] });
    }
  } finally {
    // destroy 会触发 window-all-closed（已用空监听拦住）；先建拼图窗口再关旧的更稳。
  }

  // 拼图不能用大窗口：Windows 会把窗口夹到屏幕尺寸（实测 4000x2000 → 2138x1154），
  // 截出来的 sheet 会只剩一角。改成“小窗口 + 画布”：把各态图摆进 <canvas>，再 toDataURL 拿回来写盘。
  const sheet = await composeSheet(tiles, cols);
  fs.mkdirSync(path.dirname(path.resolve(png)), { recursive: true });
  fs.writeFileSync(path.resolve(png), Buffer.from(sheet.dataUrl.split(',')[1], 'base64'));
  try { win.destroy(); } catch (e) {}
  sheet.win.destroy();
  return { sheet: [sheet.w, sheet.h], logs };
}

async function composeSheet(tiles, cols) {
  const gap = 16;
  const capH = 30;
  const colW = Math.max(1, ...tiles.map((t) => t.w));
  const rows = Math.ceil(tiles.length / cols);
  const rowH = Math.max(1, ...tiles.map((t) => t.h)) + capH;
  let sw = cols * colW + (cols + 1) * gap;
  let sh = rows * rowH + (rows + 1) * gap;
  // Chromium 画布单边上限 16384：超了就整体缩一点（缩略图看关系，细节另截单态）。
  const k = Math.min(1, 16000 / sw, 16000 / sh);
  sw = Math.round(sw * k);
  sh = Math.round(sh * k);
  const win = new BrowserWindow({ width: 420, height: 320, show: false, webPreferences: { contextIsolation: true } });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html><body></body></html>'));
  const script = `(async function (tiles, cols, gap, capH, k, sw, sh) {
    var colW = Math.max.apply(null, tiles.map(function (t) { return t.w; }).concat([1]));
    var rowH = Math.max.apply(null, tiles.map(function (t) { return t.h; }).concat([1])) + capH;
    var c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    var g = c.getContext('2d');
    g.fillStyle = '#EEF1F6'; g.fillRect(0, 0, sw, sh);
    g.scale(k, k);
    g.font = '600 15px "Segoe UI","Microsoft YaHei",sans-serif';
    g.textBaseline = 'middle';
    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      var x = gap + (i % cols) * (colW + gap);
      var y = gap + Math.floor(i / cols) * (rowH + gap);
      var img = new Image();
      img.src = t.dataUrl;
      await img.decode();
      g.fillStyle = '#1F2937';
      g.fillText(String(t.label).slice(0, 80), x, y + capH / 2);
      g.drawImage(img, x, y + capH, t.w, t.h);
      g.strokeStyle = '#CBD5E1'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + capH + 0.5, t.w - 1, t.h - 1);
    }
    return c.toDataURL('image/png');
  })(${JSON.stringify(tiles)}, ${cols}, ${gap}, ${capH}, ${k}, ${sw}, ${sh})`;
  const dataUrl = await win.webContents.executeJavaScript(script, true);
  return { dataUrl, win, w: sw, h: sh };
}

app.whenReady().then(async () => {
  try {
    if (cfgRaw) {
      const out = await runStates(JSON.parse(cfgRaw));
      process.stdout.write(`${JSON.stringify({ ok: true, png: path.resolve(png), sheet: out.sheet, states: out.logs })}
`);
      app.exit(0);
      return;
    }
    const win = new BrowserWindow({
      width: w,
      height: h,
      show: false,
      backgroundColor: '#FFFFFF',
      webPreferences: { contextIsolation: true, offscreen: false, backgroundThrottling: false },
    });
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