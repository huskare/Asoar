/**
 * 第十七轮验收（真实 Chromium）：网页页面浮窗的「视口固定居中」。
 * 运行：node scripts/start-electron.mjs --app scripts/verify-r17-run.cjs --no-sandbox
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const DIR = path.join(process.cwd(), '.verify', 'r17-float');
fs.mkdirSync(DIR, { recursive: true });
const LOG = path.join(DIR, 'run.log');
if (fs.existsSync(LOG)) fs.unlinkSync(LOG);
const log = (...m) => fs.appendFileSync(LOG, m.join(' ') + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' ' + JSON.stringify(detail)}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' ' + JSON.stringify(detail)}`);
};

const MEASURE = `(() => {
  const de = document.documentElement;
  const fl = document.querySelector('.asr-float');
  const fs = fl ? getComputedStyle(fl) : null;
  const fr = fl ? fl.getBoundingClientRect() : null;
  const mask = document.querySelector('.asr-fmask');
  const mr = mask ? mask.getBoundingClientRect() : null;
  const frame = document.querySelector('.asr-frame.on');
  const rr = frame ? frame.getBoundingClientRect() : null;
  return {
    vw: de.clientWidth, vh: de.clientHeight,
    innerW: window.innerWidth, innerH: window.innerHeight,
    float: fr ? { l: Math.round(fr.left), t: Math.round(fr.top), w: Math.round(fr.width), h: Math.round(fr.height),
      cx: Math.round(fr.left + fr.width / 2), cy: Math.round(fr.top + fr.height / 2) } : null,
    pos: fs ? fs.position : '', overflow: fs ? fs.overflow : '',
    display: fl ? fs.display : '',
    fix: fl ? fl.getAttribute('data-fix') : null,
    open: fl ? fl.getAttribute('data-open') : null,
    mask: mr ? { l: Math.round(mr.left), t: Math.round(mr.top), w: Math.round(mr.width), h: Math.round(mr.height) } : null,
    maskDisplay: mask ? getComputedStyle(mask).display : '',
    htmlOverflow: getComputedStyle(de).overflowY,
    frame: rr ? { cx: Math.round(rr.left + rr.width / 2), cy: Math.round(rr.top + rr.height / 2) } : null,
    frameOn: frame ? frame.getAttribute('data-id') : null,
    frameCls: frame ? frame.className : '',
    scrollY: Math.round(window.scrollY || 0)
  };
})()`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { contextIsolation: true, backgroundThrottling: false } });
  const js = (code) => win.webContents.executeJavaScript(code);
  const load = async (name) => { await win.loadFile(path.join(DIR, name + '.html')); await sleep(500); };

  // ---------- A：长页面 + 居中浮窗 ----------
  win.setContentSize(1280, 720);
  await load('page-center');
  let m = await js(MEASURE);
  check('A1 页面模式浮窗用 fixed 且带 data-fix', m.pos === 'fixed' && m.fix === '1', { pos: m.pos, fix: m.fix });
  check('A2 首屏：浮窗在视口正中（垂直）', Math.abs(m.float.cy - m.vh / 2) <= 2, { cy: m.float.cy, vh: m.vh });
  check('A3 首屏：浮窗在视口正中（水平）', Math.abs(m.float.cx - m.vw / 2) <= 2, { cx: m.float.cx, vw: m.vw });
  check('A4 长页面（可滚动）还在首屏里', m.vh < 2310, { vh: m.vh });
  check('A5 遮罩 fixed 铺满视口', m.mask && m.mask.l === 0 && m.mask.t === 0 && Math.abs(m.mask.w - m.vw) <= 1 && Math.abs(m.mask.h - m.vh) <= 1, m.mask);
  check('A6 打开后锁住页面滚动', m.htmlOverflow === 'hidden', { htmlOverflow: m.htmlOverflow });

  // 滚到页面中部：浮窗仍在视口正中、遮罩仍在视口
  await js(`window.scrollTo(0, 700)`);
  await sleep(250);
  m = await js(MEASURE);
  check('A7 滚动 700px 后浮窗仍在视口正中', Math.abs(m.float.cy - m.vh / 2) <= 2 && Math.abs(m.float.cx - m.vw / 2) <= 2, { cy: m.float.cy, cx: m.float.cx, vh: m.vh, vw: m.vw });
  check('A8 滚动后遮罩仍从视口 0 开始铺满', m.mask && m.mask.t === 0 && m.mask.l === 0 && Math.abs(m.mask.h - m.vh) <= 1, m.mask);

  // 窗口变小 → resize 重新居中
  win.setContentSize(1000, 700);
  await sleep(600);
  m = await js(MEASURE);
  check('A9 resize 后按新视口正中', Math.abs(m.float.cy - m.vh / 2) <= 2 && Math.abs(m.float.cx - m.vw / 2) <= 2, { cx: m.float.cx, cy: m.float.cy, vw: m.vw, vh: m.vh });

  // Esc 关闭 → 恢复滚动
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(200);
  m = await js(MEASURE);
  check('A10 Esc 关闭浮窗与遮罩', m.display === 'none' && m.maskDisplay === 'none', { display: m.display, mask: m.maskDisplay });
  check('A11 关闭后解除滚动锁', m.htmlOverflow !== 'hidden', { htmlOverflow: m.htmlOverflow });

  // 点按钮打开 → 又回到视口正中
  await js(`window.scrollTo(0, 0)`);
  await sleep(200);
  await js(`(() => { const el = document.querySelector('[data-nid="btn_open"]'); if (!el) return false; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); return true; })()`);
  await sleep(400);
  m = await js(MEASURE);
  check('A12 点按钮后浮窗打开且在视口正中', m.display === 'block' && Math.abs(m.float.cy - m.vh / 2) <= 2 && Math.abs(m.float.cx - m.vw / 2) <= 2, { display: m.display, cx: m.float.cx, cy: m.float.cy, vw: m.vw, vh: m.vh });

  // ---------- B：浮窗比视口大 ----------
  win.setContentSize(1280, 720);
  await load('page-oversize');
  m = await js(MEASURE);
  check('B1 超大浮窗贴左上留 16px', m.float.l === 16 && m.float.t === 16, { l: m.float.l, t: m.float.t });
  check('B2 宽高限到视口内（vw-32 / vh-32）', Math.abs(m.float.w - (m.vw - 32)) <= 1 && Math.abs(m.float.h - (m.vh - 32)) <= 1, { w: m.float.w, h: m.float.h, vw: m.vw, vh: m.vh });
  check('B3 超大浮窗自身可滚动', m.overflow === 'auto', { overflow: m.overflow });

  // ---------- C：页面转场后仍视口居中 ----------
  win.setContentSize(1280, 720);
  await load('page-transition');
  const before = await js(MEASURE);
  await js(`(() => { const el = document.querySelector('[data-nid="btn_go"]'); if (!el) return false; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); return true; })()`);
  await sleep(800);
  const m2 = await js(MEASURE);
  check('C1 已切到第二页', !!m2.frameOn && m2.frameOn !== before.frameOn, { from: before.frameOn, to: m2.frameOn });
  check('C2 转场结束后帧上不残留 t-in（identity transform）', !/t-in|t-out/.test(m2.frameCls), { cls: m2.frameCls });
  check('C3 转场后浮窗仍在视口正中', Math.abs(m2.float.cy - m2.vh / 2) <= 2 && Math.abs(m2.float.cx - m2.vw / 2) <= 2, { cx: m2.float.cx, cy: m2.float.cy, vw: m2.vw, vh: m2.vh });

  // ---------- D：设备画板保持原样 ----------
  win.setContentSize(1280, 720);
  await load('device-float');
  m = await js(MEASURE);
  check('D1 设备画板浮窗不加 data-fix、仍是 absolute', m.fix === null && m.pos === 'absolute', { fix: m.fix, pos: m.pos });
  check('D2 设备画板浮窗仍相对画板居中', m.float && m.frame && Math.abs(m.float.cx - m.frame.cx) <= 2 && Math.abs(m.float.cy - m.frame.cy) <= 2, { fc: m.float, fr: m.frame });

  const failed = results.filter((r) => !r.ok);
  log(`\n${results.length - failed.length}/${results.length} PASS`);
  log(`RESULT ${failed.length ? 'FAIL' : 'PASS'}`);
  console.log(`RESULT ${failed.length ? 'FAIL' : 'PASS'} (${results.length - failed.length}/${results.length})`);
  app.exit(failed.length ? 1 : 0);
}).catch((e) => { console.error(e); log('ERROR ' + (e && e.stack || e)); app.exit(1); });