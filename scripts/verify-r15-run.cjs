/**
 * 第十五轮验收：在真实 Chromium 里按两档视口量页面模式。
 *   1920×1200（宽）：验「铺满 + 居中/左对齐 + 不缩放」
 *   1280×720 （窄）：验「超出视口时出现滚动条」
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const DIR = path.join(process.cwd(), '.verify', 'r15-page');
const LOG = path.join(DIR, 'run.log');
const log = (...m) => fs.appendFileSync(LOG, m.join(' ') + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();

const CASES = {
  // contentW/contentH 是页面内容尺寸，用于算预期
  'page-center': { align: 'center', contentW: 1440, contentH: 1122 },
  'page-left': { align: 'left', contentW: 1440, contentH: 1122 },
  'page-wide': { align: 'center', contentW: 2300, contentH: 1122 },
  'page-small': { align: 'center', contentW: 1440, contentH: 900 },
};

async function measure(win, js) {
  return js(`(() => {
    const stage = document.querySelector('.asr-stage');
    const frame = document.querySelector('.asr-frame.on');
    const body = frame && frame.querySelector('.asr-page-body');
    const de = document.documentElement;
    const fr = frame ? frame.getBoundingClientRect() : null;
    const br = body ? body.getBoundingClientRect() : null;
    const cs = getComputedStyle(document.body);
    return {
      stageMode: stage && stage.getAttribute('data-mode'),
      bodyBgImage: cs.backgroundImage,
      bodyOverflow: cs.overflow,
      padding: getComputedStyle(stage).padding,
      shellShadow: getComputedStyle(document.querySelector('.asr-shell')).boxShadow,
      frameW: fr ? Math.round(fr.width) : 0,
      frameH: fr ? Math.round(fr.height) : 0,
      bodyLeft: br ? Math.round(br.left) : 0,
      bodyW: br ? Math.round(br.width) : 0,
      vw: de.clientWidth,
      vh: de.clientHeight,
      scrollW: de.scrollWidth,
      scrollH: de.scrollHeight,
    };
  })()`);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1920,
    height: 1200,
    show: false,
    webPreferences: { contextIsolation: true, backgroundThrottling: false },
  });
  const js = (code) => win.webContents.executeJavaScript(code);
  const results = [];

  for (const [name, want] of Object.entries(CASES)) {
    await win.loadFile(path.join(DIR, name + '.html'));
    await sleep(700);

    // ---- 宽视口：铺满 + 对齐 ----
    win.setContentSize(1920, 1200);
    await sleep(450);
    const wide = await measure(win, js);
    const checks = [];
    checks.push(['舞台进入 page 模式', wide.stageMode === 'page']);
    checks.push(['body 不再是点阵底', wide.bodyBgImage === 'none']);
    checks.push(['舞台没有 padding', wide.padding === '0px']);
    checks.push(['外壳没有阴影', wide.shellShadow === 'none']);
    // 内容比视口宽时按内容宽铺（于是出现横向滚动），否则铺满视口
    const expectFrameW = Math.max(wide.vw, want.contentW);
    checks.push(['页面宽度 = max(内容, 视口)', Math.abs(wide.frameW - expectFrameW) <= 2]);
    checks.push(['页面至少铺满一屏高', wide.frameH >= wide.vh]);
    if (want.align === 'center') {
      const expectLeft = Math.max(0, Math.round((wide.vw - want.contentW) / 2));
      checks.push(['内容水平居中', Math.abs(wide.bodyLeft - expectLeft) <= 2]);
    } else {
      checks.push(['内容左对齐', Math.abs(wide.bodyLeft) <= 2]);
    }
    // 宽视口 1920/1200：只有 wide 会横向滚动；center/left/small 的 1440×H 都放得下宽度
    checks.push(['横向滚动与内容宽度一致', want.contentW > wide.vw ? wide.scrollW > wide.vw : wide.scrollW <= wide.vw + 1]);
    checks.push(['纵向滚动与内容高度一致', want.contentH > wide.vh ? wide.scrollH > wide.vh : wide.scrollH <= wide.vh + 1]);

    // ---- 窄视口：溢出滚动 ----
    win.setContentSize(1280, 720);
    await sleep(450);
    const narrow = await measure(win, js);
    checks.push(['窄屏内容不缩放（1:1）', Math.abs(narrow.bodyW - want.contentW) <= 2]);
    checks.push(['窄屏横向可滚动', want.contentW > narrow.vw ? narrow.scrollW > narrow.vw : true]);
    checks.push(['窄屏纵向可滚动', want.contentH > narrow.vh ? narrow.scrollH > narrow.vh : true]);
    checks.push(['窄屏页面仍铺满', narrow.frameW >= narrow.vw && narrow.frameH >= narrow.vh]);

    const fails = checks.filter(([, ok]) => !ok).map(([label]) => label);
    results.push({ name, ok: fails.length === 0, fails, wide, narrow, checks: checks.map(([label, ok]) => ({ label, ok })) });
    log(JSON.stringify({ name, ok: fails.length === 0, fails, wide, narrow }));
  }

  // 背景图：静态检查导出产物（不需要进浏览器）
  {
    const bgHtml = fs.readFileSync(path.join(DIR, 'page-bg.html'), 'utf8');
    const checks = [
      ['背景图内联到页面', bgHtml.includes("background-image:url('data:image/png;base64,")],
      ['背景图铺法 cover', bgHtml.includes('background-size:cover')],
      ['背景图不重复', bgHtml.includes('background-repeat:no-repeat')],
    ];
    const fails = checks.filter(([, ok]) => !ok).map(([label]) => label);
    results.push({ name: 'page-bg', ok: fails.length === 0, fails, checks: checks.map(([label, ok]) => ({ label, ok })) });
    log(JSON.stringify({ name: 'page-bg', ok: fails.length === 0, fails }));
  }

  fs.writeFileSync(path.join(DIR, 'result.json'), JSON.stringify(results, null, 2), 'utf8');
  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, passed: results.length - failed.length, total: results.length, failed: failed.map((r) => ({ name: r.name, fails: r.fails })) }, null, 2));
  setTimeout(() => app.quit(), 250);
});