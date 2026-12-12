// 第九轮：在真实 Chromium 里验证智能动画 / 出场 / 滚动固定 / 条件树 / 变量模式 / 弹窗替换 / 返回容器。
// 注意：运行时对单击有“单双击判定”的等待窗，所以不用固定 sleep 卡点，
// 而是在页面里开一个 16ms 采样器，记录整段过程里出现过的状态再断言。
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, '.verify', 'r9', 'sample.html');
const MANIFEST = path.join(ROOT, '.verify', 'r9', 'manifest.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  if (!fs.existsSync(FILE) || !fs.existsSync(MANIFEST)) {
    console.log(JSON.stringify({ ok: false, reason: '先跑 npm run verify:r9 生成产物' }));
    app.quit();
    return;
  }
  const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const win = new BrowserWindow({
    width: 1000,
    height: 900,
    show: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const js = (c) => win.webContents.executeJavaScript(c);
  const install = `
    window.__vars=null; window.__vmode=null;
    window.addEventListener('message',function(e){
      if(!e.data) return;
      if(e.data.asr==='vars'||e.data.asr==='vmode'){ window.__vars=e.data.vars; window.__vmode=e.data.id; }
    });
    window.__samp={tf:0,out:0,ox:'',maxScroll:0};
    window.__timer=setInterval(function(){
      var n=document.querySelectorAll('.asr-frame [data-nname],.asr-overlay [data-nname]');
      var c=0;
      for(var i=0;i<n.length;i++){ if(getComputedStyle(n[i]).transform !== 'none') c++; }
      if(c>window.__samp.tf) window.__samp.tf=c;
      var o=document.querySelectorAll('.asr-frame.t-out');
      if(o.length){ window.__samp.out=1; window.__samp.ox=o[0].style.getPropertyValue('--ox')||''; }
    },16);
  `;
  const fresh = async () => {
    await win.loadFile(FILE);
    await sleep(600);
    await js(install);
  };
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  const activeId = () => js(`(document.querySelector('.asr-frame.on')||{getAttribute:function(){return null}}).getAttribute('data-id')`);

  await fresh();
  check('首帧已上屏', (await activeId()) === m.frames[0], await activeId());

  // S1：智能动画——同名层先被摆回旧位置再归位。
  await js(`document.querySelector('[data-link-id*="${m.smart}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  await sleep(1400);
  const smart = await js(`({ tf: window.__samp.tf, id: (document.querySelector('.asr-frame.on')||{}).getAttribute('data-id'),
    left: [...document.querySelectorAll('.asr-frame.on [data-nname]')].filter(function(e){
      var t = getComputedStyle(e).transform;
      return t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)';
    }).length })`);
  check('智能动画：切帧途中同名层被插值', smart.tf > 0, smart.tf);
  check('智能动画：切帧落到目标帧', smart.id === m.frames[1], smart.id);
  check('智能动画：动画结束后 transform 归零', smart.left === 0, smart.left);

  // S2：出场动画——长按后旧帧带 t-out 并朝反方向位移。
  await fresh();
  await js(`document.querySelector('[data-link-id*="l-out"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:30,clientY:30}))`);
  await sleep(1400);
  const out = await js(`({ out: window.__samp.out, ox: window.__samp.ox, id: (document.querySelector('.asr-frame.on')||{}).getAttribute('data-id') })`);
  check('出场动画：旧帧带 t-out', out.out === 1, out.out);
  check('出场动画：旧帧朝反方向位移', /^-/.test(out.ox), out.ox);
  check('出场动画：落到目标帧', out.id === m.frames[1], out.id);

  // S4 + A4：滚动容器 + 固定层。
  await fresh();
  const scrollable = await js(`document.querySelector('.asr-frame[data-id="${m.frames[0]}"]').getAttribute('data-scroll')`);
  const metrics = await js(`(function(){var f=document.querySelector('.asr-frame[data-id="${m.frames[0]}"]');return f.scrollHeight+'/'+f.clientHeight})()`);
  await js(`
    (function(){
      var f = document.querySelector('.asr-frame[data-id="${m.frames[0]}"]');
      f.scrollTop = 48;
      f.dispatchEvent(new Event('scroll'));
    })()
  `);
  await sleep(200);
  const pinTranslate = await js(`document.querySelector('[data-nid="${m.pin}"]').style.translate`);
  const pinY = Number((pinTranslate.split(' ')[1] || '0').replace('px', ''));
  check('帧声明为可滚动', scrollable === 'y', scrollable);
  check('首帧内容确实溢出', Number(metrics.split('/')[0]) > Number(metrics.split('/')[1]), metrics);
  check('固定层随滚动反向补偿', pinTranslate.indexOf('0px ') === 0 && Math.abs(pinY - 48) <= 1, pinTranslate);

  // A1 + A3：条件树走“否则”开弹窗；返回先关窗不退帧。
  await fresh();
  await js(`document.querySelector('[data-link-id*="${m.cond}"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  await sleep(500);
  const condOverlay = await js(`document.querySelectorAll('.asr-overlay').length`);
  await js(`window.postMessage({asr:'back'},'*')`);
  await sleep(360);
  const afterBack = await js(`({ o: document.querySelectorAll('.asr-overlay').length, id: (document.querySelector('.asr-frame.on')||{}).getAttribute('data-id') })`);
  check('条件树：不成立时执行否则动作（开弹窗）', condOverlay === 1, condOverlay);
  check('返回容器：栈顶是弹窗时只关窗', afterBack.o === 0 && afterBack.id === m.frames[0], JSON.stringify(afterBack));

  // A2：切换变量模式 → 变量整组换值，并广播给预览壳。
  await fresh();
  await js(`document.querySelector('[data-link-id*="${m.mode}"]').dispatchEvent(new MouseEvent('mouseenter'))`);
  await sleep(600);
  const vars = await js(`({ vm: window.__vmode, v: window.__vars })`);
  check('设置变量模式：整组切到「已登录」', vars.vm === 'm-login' && vars.v && vars.v.login === 'true' && vars.v.step === '3', JSON.stringify(vars));

  // A3：切换到弹窗（替换，不叠加）。
  await fresh();
  await js(`document.querySelector('[data-link-id*="${m.swap}"]').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))`);
  await sleep(520);
  const swap = await js(`({ n: document.querySelectorAll('.asr-overlay').length, id: (document.querySelector('.asr-overlay .asr-frame')||{getAttribute:function(){return null}}).getAttribute('data-id') })`);
  check('切换到弹窗：只保留一层且换成目标画板', swap.n === 1 && swap.id === m.frames[1], JSON.stringify(swap));

  // B4：滚到元素的偏移确实进了运行时数据。
  const offset = await js(`JSON.parse(document.getElementById('asr-data').textContent).links['l-scroll'].scrollin.offset`);
  check('滚到元素偏移写进运行时', offset === 24, offset);

  console.log(JSON.stringify({ ok: results.every((r) => r.ok), passed: results.filter((r) => r.ok).length, total: results.length, results }, null, 2));
  app.quit();
});
