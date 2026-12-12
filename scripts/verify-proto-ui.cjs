// 第四轮 + 第五轮：导出的原型在真实 Chromium 里点一下，验证触发器和 P2 动作真的生效。
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, '.verify', 'verify-interactions.html');
const P2_FILE = path.join(ROOT, '.verify', 'verify-p2.html');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  if (!fs.existsSync(FILE) || !fs.existsSync(P2_FILE)) {
    console.log(JSON.stringify({ ok: false, reason: '先跑 npm run verify:proto 生成产物' }));
    app.quit();
    return;
  }
  const win = new BrowserWindow({
    width: 900,
    height: 900,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const js = (c) => win.webContents.executeJavaScript(c);
  const fresh = async (file = FILE) => {
    await win.loadFile(file);
    await sleep(700);
  };
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
  const activeId = () => js(`(document.querySelector('.asr-frame.on')||{}).getAttribute ? document.querySelector('.asr-frame.on').getAttribute('data-id') : null`);

  await fresh();
  const ids = await js(`[...document.querySelectorAll('.asr-frame')].map((f) => f.getAttribute('data-id'))`);
  const hotspotIds = await js(`document.querySelector('[data-link-id]').getAttribute('data-link-id')`);

  check('导出物里存在多交互热区', hotspotIds.split(' ').length >= 3, hotspotIds);
  check('首帧已上屏', (await activeId()) === ids[0], await activeId());

  // 单击 → 第 2 帧。
  await js(`document.querySelector('[data-link-id]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await sleep(560);
  check('单击触发了跳转', (await activeId()) === ids[1], await activeId());

  // 重播回到起点。
  await js(`window.postMessage({ asr: 'replay' }, '*')`);
  await sleep(500);
  check('replay 回到起始帧', (await activeId()) === ids[0], await activeId());

  // 悬停 → 第 3 帧（换一次干净加载，排除上一步残留状态干扰）。
  await fresh();
  await js(`document.querySelector('[data-link-id]').dispatchEvent(new MouseEvent('mouseenter'))`);
  await sleep(700);
  check('悬停触发了跳转', (await activeId()) === ids[2], await activeId());

  // 数据完整性：三条交互都在产物里。
  const payloadCount = await js(`Object.keys(JSON.parse(document.getElementById('asr-data').textContent).links).length`);
  check('三条交互都写进产物', payloadCount === 3, payloadCount);

  /* ---------------- 第五轮 P2 ---------------- */
  const p2ids = await (async () => {
    await fresh(P2_FILE);
    return js(`[...document.querySelectorAll('.asr-frame')].map((f) => f.getAttribute('data-id'))`);
  })();
  // 变量变化会被运行时 postMessage 出来，测试里先挂个监听。
  await js(`window.__vars=null; window.addEventListener('message', function(e){ if(e.data && e.data.asr==='vars') window.__vars=e.data.vars; });`);

  // 1) 打开弹窗
  await js(`document.querySelector('[data-nid="am"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  await sleep(420);
  const overlayCount = await js(`document.querySelectorAll('.asr-overlay').length`);
  const overlayHasFrame = await js(`!!document.querySelector('.asr-overlay .asr-frame.on')`);
  check('打开弹窗：覆盖层出现且带着弹窗画板', overlayCount === 1 && overlayHasFrame, `${overlayCount}/${overlayHasFrame}`);

  // 2) Esc 先关弹窗（不返回上一帧）
  await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
  await sleep(320);
  check('Esc 先关弹窗', (await js(`document.querySelectorAll('.asr-overlay').length`)) === 0);

  // 3) 变体：悬停进入切到「已选中」，移出复原
  await js(`document.querySelector('[data-nid="av"]').dispatchEvent(new MouseEvent('mouseenter'))`);
  await sleep(260);
  const st1 = await js(`[getComputedStyle(document.querySelector('[data-nid="ps1"]')).display, getComputedStyle(document.querySelector('[data-nid="ps2"]')).display]`);
  await js(`document.querySelector('[data-nid="av"]').dispatchEvent(new MouseEvent('mouseleave'))`);
  await sleep(260);
  const st2 = await js(`[getComputedStyle(document.querySelector('[data-nid="ps1"]')).display, getComputedStyle(document.querySelector('[data-nid="ps2"]')).display]`);
  check('变体切换：悬停显示目标状态、移出复原', st1[0] === 'none' && st1[1] !== 'none' && st2[0] !== 'none' && st2[1] === 'none', JSON.stringify({ st1, st2 }));

  // 4) 拖拽 → 设置变量（step 0 → 1）
  await js(`
    (() => {
      const el = document.querySelector('[data-nid="as"]');
      el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:40,clientY:460}));
      el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:70,clientY:470}));
      el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:70,clientY:470}));
    })()
  `);
  await sleep(240);
  const step1 = await js(`window.__vars && window.__vars.step`);
  check('拖拽触发了设置变量（step=1）', step1 === '1', String(step1));

  // 5) 条件判断：step=1 不满足 >1 → 走「否则」帧
  await js(`document.querySelector('[data-nid="ad"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  await sleep(520);
  const condElse = await activeId();
  check('条件不成立时走“否则”帧', condElse === p2ids[2], `${condElse} vs ${p2ids[2]}`);

  // 6) 再拖一次到 step=2，条件成立 → 跳目标帧
  await fresh(P2_FILE);
  await js(`
    (() => {
      const el = document.querySelector('[data-nid="as"]');
      for (let i = 0; i < 2; i++) {
        el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:40,clientY:460}));
        el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:70,clientY:470}));
        el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:70,clientY:470}));
      }
      document.querySelector('[data-nid="ad"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    })()
  `);
  await sleep(560);
  const condThen = await activeId();
  check('条件成立时跳目标帧', condThen === p2ids[1], `${condThen} vs ${p2ids[1]}`);

  // 7) 关闭弹窗动作：开一次再点“关闭弹窗”热区
  await fresh(P2_FILE);
  await js(`document.querySelector('[data-nid="am"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  await sleep(380);
  await js(`document.querySelector('[data-nid="ac"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  await sleep(380);
  check('关闭弹窗动作能收掉覆盖层', (await js(`document.querySelectorAll('.asr-overlay').length`)) === 0);

  console.log(JSON.stringify({ ok: results.every((r) => r.ok), passed: results.filter((r) => r.ok).length, total: results.length, results }, null, 2));
  app.quit();
});
