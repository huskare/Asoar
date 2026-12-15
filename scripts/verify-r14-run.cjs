const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const dir = path.join(process.cwd(), '.verify', 'r14-nav');
fs.mkdirSync(dir, { recursive: true });
const logFile = path.join(dir, 'run14.log');
const LOG = (...m) => fs.appendFileSync(logFile, m.join(' ') + '\n');

app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const script = `
  (function () {
    var mode = window.__MODE;
    var out = { mode: mode };
    function frameRect() {
      var f = document.querySelector('.asr-frame.on');
      return f ? f.getBoundingClientRect() : null;
    }
    function center(sel) {
      var el = document.querySelector(sel);
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    function fire(el, x, y) {
      var opts = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
      var ev = null;
      try { ev = new MouseEvent('click', opts); } catch (e) { ev = document.createEvent('MouseEvents'); ev.initMouseEvent('click', true, true, window, 1, 0, 0, x, y, false, false, false, false, 0, null); }
      el.dispatchEvent(ev);
    }
    function bodyClick(x, y) {
      var target = document.elementFromPoint(x, y) || document.body;
      fire(target, x, y);
    }
    function curFrame() {
      var f = document.querySelector('.asr-frame.on');
      return f ? f.getAttribute('data-id') : '';
    }
    var fr = frameRect();
    var fEl = document.querySelector('.asr-frame.on');
    var k = fr && fEl ? fr.width / (Number(fEl.getAttribute('data-w')) || fr.width || 1) : 1;
    function screen(cx, cy) {
      return { x: fr.left + cx * k, y: fr.top + cy * k };
    }
    if (mode === 'passthrough') {
      var p = center('[data-nid="cardText"]');
      out.hit = !!document.elementFromPoint(p.x, p.y);
      bodyClick(p.x, p.y);
      out.frame = curFrame();
    } else if (mode === 'frameLink') {
      var fp = screen(60, 800);
      out.target = document.elementFromPoint(fp.x, fp.y) ? document.elementFromPoint(fp.x, fp.y).className : '';
      bodyClick(fp.x, fp.y);
      out.frame = curFrame();
    } else if (mode === 'coverBox') {
      var cp = screen(60, 640);
      out.target = document.elementFromPoint(cp.x, cp.y) ? document.elementFromPoint(cp.x, cp.y).className : '';
      bodyClick(cp.x, cp.y);
      out.frame = curFrame();
    } else if (mode === 'queue') {
      var q = center('[data-nid="btnQueue"]');
      bodyClick(q.x, q.y);
      var st = document.querySelector('[data-nid="statusText"]');
      out.text = st ? st.textContent : '';
      out.frame = curFrame();
    } else if (mode === 'showhide') {
      var t = center('[data-nid="btnToggle"]');
      bodyClick(t.x, t.y);
      var panel = document.querySelector('[data-nid="panelNode"]');
      out.display = panel ? panel.style.display : 'missing';
    } else if (mode === 'transform') {
      var m = center('[data-nid="btnMove"]');
      bodyClick(m.x, m.y);
      var box = document.querySelector('[data-nid="moveBox"]');
      out.transform = box ? box.style.transform : '';
      out.opacity = box ? box.style.opacity : '';
    } else if (mode === 'list') {
      var rowsBefore = Array.prototype.map.call(document.querySelectorAll('[data-list="list1"] .asr-lrow [data-nid="rowName"]'), function (el) { return el.textContent; });
      var b = center('[data-nid="btnList"]');
      bodyClick(b.x, b.y);
      var rowsAfter = Array.prototype.map.call(document.querySelectorAll('[data-list="list1"] .asr-lrow [data-nid="rowName"]'), function (el) { return el.textContent; });
      out.before = rowsBefore;
      out.after = rowsAfter;
    } else if (mode === 'key') {
      var ev = new KeyboardEvent('keydown', { key: 'a', bubbles: true });
      window.dispatchEvent(ev);
      out.frame = curFrame();
    }
    return out;
  })();
`;

async function runCase(win, key) {
  const file = path.join(dir, 'c-' + key + '.html');
  await win.loadFile(file);
  await sleep(400);
  await win.webContents.executeJavaScript('window.__MODE = ' + JSON.stringify(key) + ';');
  const res = await win.webContents.executeJavaScript(script);
  LOG(JSON.stringify(res));
  return res;
}

app.whenReady().then(async () => {
  fs.writeFileSync(logFile, '');
  const win = new BrowserWindow({
    width: 420,
    height: 900,
    show: false,
    webPreferences: { contextIsolation: true, offscreen: false, backgroundThrottling: false },
  });
  const keys = ['passthrough', 'frameLink', 'coverBox', 'queue', 'showhide', 'transform', 'list', 'key'];
  for (const k of keys) {
    try {
      await runCase(win, k);
    } catch (e) {
      LOG('ERR ' + k + ' ' + (e && e.message));
    }
  }
  LOG('done');
  app.quit();
});