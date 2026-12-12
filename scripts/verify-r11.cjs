/**
 * 第十一轮验收 v2 —— 动态面板 P0 + P1
 *
 * 真机 Electron + CDP 真实鼠标；断言全部在真实渲染进程里跑。
 *   A. 模型/store：创建 / 状态增删改 / 隔离 / Fit / 复制重映射
 *   B. 编辑器 UI：画布胶囊 / 图层徽标 / 右栏面板段 / 原型动作
 *   C. 导出运行时：点击切状态 / wrap / 轮播 / 滑动 / Fit / 固定
 *   D. 旧文档零迁移
 *
 * 运行：node scripts/start-electron.mjs --app scripts/verify-r11.cjs --no-sandbox
 */
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.verify', 'r11');
const SHOTS = path.join(OUT, 'shots');
const APP_SCHEME = 'asr';
fs.mkdirSync(SHOTS, { recursive: true });

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  protocol.handle(APP_SCHEME, async (req) => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (p === '/') p = '/index.html';
    try {
      const d = await fs.promises.readFile(path.join(RENDERER_DIR, p));
      return new Response(new Uint8Array(d), { status: 200, headers: { 'content-type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });

  const win = new BrowserWindow({
    width: 1512, height: 980, show: true, skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const js = (code) => win.webContents.executeJavaScript(code);
  const results = [];
  const consoleErrors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2 && !/Autofill|devtools|GPU state/i.test(message)) consoleErrors.push(message);
  });

  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  await sleep(2600);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.includes('新建原型')); if(b) b.click(); })()`);
  await sleep(600);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>/空白/.test(e.textContent)); if(b) b.click(); })()`);
  await sleep(300);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='创建原型'); if(b) b.click(); })()`);
  await sleep(3200);
  while (win.webContents.debugger.isAttached()) win.webContents.debugger.detach();
  win.webContents.debugger.attach('1.3');

  const shot = async (name) => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SHOTS, name), img.toPNG());
    return `.verify/r11/shots/${name}`;
  };
  const click1 = async (p) => {
    const d = (m, x) => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', x);
    await d('mouseMoved', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none' });
    await d('mousePressed', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
    await d('mouseReleased', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(220);
  };

  const rec = (id, name, ok, detail = '', shotPath = '') => {
    results.push({ id, name, ok: !!ok, detail: String(detail).slice(0, 600), shot: shotPath });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name} :: ${detail}`);
  };
  const guard = async (id, name, fn) => {
    try { await fn(); } catch (e) { rec(id, name, false, `异常：${e && e.message}`); }
  };

  /* ============================ A. 模型 / store ============================ */
  await guard('P01', '创建动态面板：包住选区、坐标不变、1 个状态', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const f = s.addFrame({ x: 0, y: 0, w: 390, h: 844 }, '面板测试帧');
      s.setStartFrame(f.id);
      const a = s.addShape('rect', { x: 24, y: 60, w: 140, h: 80 });
      const b = s.addShape('rect', { x: 180, y: 60, w: 140, h: 80 });
      const before = JSON.stringify([a, b].map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h })));
      s.setSelection([a.id, b.id]);
      const pid = s.createPanelFromSelection();
      const p = s.doc.nodes[pid];
      const st = s.doc.nodes[p.panel.states[0].id];
      const after = JSON.stringify([a, b].map(n => ({ x: s.doc.nodes[n.id].x, y: s.doc.nodes[n.id].y, w: s.doc.nodes[n.id].w, h: s.doc.nodes[n.id].h })));
      return {
        pid, states: p.panel.states.length, kids: st.children.length,
        parentOk: p.parentId === f.id, stParentOk: st.parentId === p.id,
        typeOk: p.type === 'group' && !!p.panel,
        geoOk: before === after,
        inFrame: (s.doc.nodes[f.id].children || []).includes(pid),
        selOk: s.selection.length === 1 && s.selection[0] === pid,
      };
    })()`);
    rec('P01', '创建动态面板：包住选区、坐标不变、1 个状态', out.states === 1 && out.kids === 2 && out.parentOk && out.stParentOk && out.typeOk && out.geoOk && out.inFrame && out.selOk, JSON.stringify(out));
  });

  const pid = await js(`(() => { const s=window.__asor.store; return Object.values(s.doc.nodes).find(n=>n.panel)?.id || null; })()`);
  /** P11 生成的 setstate 连线 id：运行时用例靠它精确定位热区。 */
  let lidVar = '';

  await guard('P02', '双击面板进入当前状态（隔离根 = 状态节点）', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const p = s.doc.nodes[${JSON.stringify(pid)}];
      s.enterIsolation(p.id);
      const r = { iso: s.isolationRootId, state: p.panel.states[0].id };
      s.exitIsolation();
      return r;
    })()`);
    rec('P02', '双击面板进入当前状态（隔离根 = 状态节点）', out.iso === out.state, JSON.stringify(out));
  });

  await guard('P03', '新增状态：复制当前内容、状态数 +1、新 id 不复用', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const p = s.doc.nodes[${JSON.stringify(pid)}];
      const s1 = p.panel.states[0].id;
      const nid = s.addPanelState(p.id);
      const st1 = s.doc.nodes[s1], st2 = s.doc.nodes[nid];
      // 让状态 2 视觉上可区分（截图证据里能一眼看出切过去了）。
      if (st2.children && st2.children[0]) {
        s.patchNode(st2.children[0], { fill: '#F25C54' });
        if (st2.children[1]) s.patchNode(st2.children[1], { fill: '#F2B84B' });
      }
      return {
        count: p.panel.states.length, distinct: nid !== s1,
        kids: (st2.children || []).length,
        shared: (st2.children || []).some((c) => (st1.children || []).includes(c)),
        name: st2.name, active: p.panel.activeIndex,
      };
    })()`);
    rec('P03', '新增状态：复制当前内容、状态数 +1、新 id 不复用', out.count === 2 && out.distinct && out.kids === 2 && !out.shared, JSON.stringify(out));
  });

  await guard('P04', '切状态后：非激活状态的子层不参与命中', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const p = s.doc.nodes[${JSON.stringify(pid)}];
      s.setSelection([p.id]);
      s.setPanelStateIndex(p.id, 1);
      const hiddenId = s.doc.nodes[p.panel.states[0].id].children[0];
      const h = s.doc.nodes[hiddenId];
      const hit = s.hitTest(h.x + h.w / 2, h.y + h.h / 2);
      return { idx: p.panel.activeIndex, hit: hit ? hit.id : null, hiddenId };
    })()`);
    rec('P04', '切状态后：非激活状态的子层不参与命中', out.idx === 1 && out.hit !== out.hiddenId, JSON.stringify(out));
  });

  await guard('P05', '复制状态 / 上移下移 / 删除状态 / 最后一个不许删', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const p = s.doc.nodes[${JSON.stringify(pid)}];
      const s1 = p.panel.states[0].id;
      const dup = s.duplicatePanelState(p.id, s1);
      const afterDup = p.panel.states.length;
      const activeIsDup = p.panel.states[p.panel.activeIndex].id === dup;
      s.movePanelState(p.id, dup, -1);
      const moved = p.panel.states[0].id === dup;
      s.deletePanelState(p.id, p.panel.states[0].id);
      const afterDel = p.panel.states.length;
      s.deletePanelState(p.id, p.panel.states[0].id);
      const guardLast = p.panel.states.length;
      return { afterDup, activeIsDup, moved, afterDel, guardLast };
    })()`);
    rec('P05', '复制状态 / 上移下移 / 删除状态 / 最后一个不许删', out.afterDup === 3 && out.activeIsDup && out.moved && out.afterDel === 2 && out.guardLast === 1, JSON.stringify(out));
  });

  await guard('P06', '复制整个面板：states id 全部重映射（不指向原件）', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const p = s.doc.nodes[${JSON.stringify(pid)}];
      if (p.panel.states.length < 2) s.addPanelState(p.id);
      s.setSelection([p.id]);
      s.duplicateSelection();
      const copy = s.doc.nodes[s.selection[0]];
      const srcIds = p.panel.states.map((x) => x.id);
      const copyIds = copy.panel ? copy.panel.states.map((x) => x.id) : [];
      const r = {
        copied: !!copy.panel, count: copyIds.length,
        distinct: copyIds.every((x) => !srcIds.includes(x)),
        nodesExist: copyIds.every((x) => !!s.doc.nodes[x]),
        parentIsCopy: copyIds.every((x) => s.doc.nodes[x].parentId === copy.id),
        srcIntact: p.panel.states.every((x) => !!s.doc.nodes[x.id]),
      };
      // 删掉副本，后面的 UI/导出只用原件
      s.setSelection([copy.id]);
      s.deleteSelection();
      return r;
    })()`);
    rec('P06', '复制整个面板：states id 全部重映射（不指向原件）', out.copied && out.count === 2 && out.distinct && out.nodesExist && out.parentIsCopy && out.srcIntact, JSON.stringify(out));
  });

  await guard('P07', 'Fit=content：面板尺寸跟随当前状态', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const p = s.doc.nodes[${JSON.stringify(pid)}];
      const st = s.doc.nodes[p.panel.states[p.panel.activeIndex].id];
      s.patchNode(st.id, { w: 220, h: 140 });
      s.setPanelProps(p.id, { fit: 'content' });
      const fitOk = p.w === 220 && p.h === 140;
      s.setPanelProps(p.id, { fit: 'fixed' });
      const fixedOk = p.panel.fit === 'fixed';
      return { fitOk, fixedOk, w: p.w, h: p.h };
    })()`);
    rec('P07', 'Fit=content：面板尺寸跟随当前状态', out.fitOk && out.fixedOk, JSON.stringify(out));
  });

  await guard('P07b', '快捷键 Ctrl+Alt+P 也能创建动态面板', async () => {
    const ids = await js(`(() => {
      const s=window.__asor.store;
      const a=s.addShape('rect',{x:24,y:300,w:100,h:40});
      const b=s.addShape('rect',{x:140,y:300,w:100,h:40});
      s.setSelection([a.id,b.id]);
      return [a.id,b.id];
    })()`);
    await js(`(() => { const s=window.__asor.store; s.fitTo(s.stageSize.w, s.stageSize.h); })()`);
    await sleep(300);
    // Alt=1, Ctrl=2 → modifiers=3
    const send = (type) => win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
      type, key: 'P', code: 'KeyP', windowsVirtualKeyCode: 80, nativeVirtualKeyCode: 80, modifiers: 3,
    });
    await send('rawKeyDown');
    await send('keyUp');
    await sleep(400);
    const out = await js(`(() => {
      const s=window.__asor.store;
      const sel=s.doc.nodes[s.selection[0]];
      const ok=!!(sel && sel.panel && s.doc.nodes[${JSON.stringify(ids[0])}].parentId === sel.panel.states[0].id);
      if (ok) { s.deleteSelection(); }
      return { ok, sel: s.selection.length, panel: !!(sel&&sel.panel) };
    })()`);
    rec('P07b', '快捷键 Ctrl+Alt+P 也能创建动态面板', out.ok, JSON.stringify(out));
  });

  /* ============================ B. 编辑器 UI ============================ */
  await guard('P09', '画布胶囊：显示状态计数，点击「›」切到下一个状态', async () => {
    await js(`(() => { const s=window.__asor.store; const p=s.doc.nodes[${JSON.stringify(pid)}]; while(p.panel.states.length>2){ s.deletePanelState(p.id, p.panel.states[p.panel.states.length-1].id); } s.setSelection([p.id]); s.setPanelStateIndex(p.id,0); s.fitTo(s.stageSize.w, s.stageSize.h); })()`);
    await sleep(500);
    const has = await js(`!!document.querySelector('.as-panel-capsule')`);
    const before = await js(`window.__asor.store.doc.nodes[${JSON.stringify(pid)}].panel.activeIndex`);
    const nb = await js(`(() => { const b=[...document.querySelectorAll('.as-panel-capsule .pc-btn')].find(e=>e.title==='下一个状态'); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    if (nb) await click1(nb);
    const after = await js(`window.__asor.store.doc.nodes[${JSON.stringify(pid)}].panel.activeIndex`);
    const s = await shot('01-panel-capsule.png');
    rec('P08', '画布胶囊：显示状态计数，点击「›」切到下一个状态', has && !!nb && after === before + 1, `has=${has} ${before}→${after}`, s);
  });

  await guard('P09', '右栏「动态面板」段：状态列表和四个开关都在', async () => {
    await js(`window.__asor.store.setSelection([${JSON.stringify(pid)}])`);
    await sleep(350);
    const out = await js(`(() => ({
      section: !!document.querySelector('[data-panel-states]'),
      rows: document.querySelectorAll('[data-panel-states] .state-row').length,
      fit: !!document.querySelector('[data-panel-fit]'),
      scroll: !!document.querySelector('[data-panel-scroll]'),
      pin: !!document.querySelector('[data-panel-pin]'),
      trans: !!document.querySelector('[data-panel-trans]'),
      addBtn: !!document.querySelector('.state-add'),
    }))()`);
    const s = await shot('02-inspector-panel.png');
    rec('P09', '右栏「动态面板」段：状态列表和四个开关都在', out.section && out.rows === 2 && out.fit && out.scroll && out.pin && out.trans && out.addBtn, JSON.stringify(out), s);
  });

  await guard('P10', '图层面板：面板徽标 + 状态行圆点', async () => {
    const out = await js(`(() => ({
      badge: [...document.querySelectorAll('.lay .cmp-tag.panel')].map(e=>e.textContent),
      states: document.querySelectorAll('.lay.state-node').length,
      dotOn: document.querySelectorAll('.lay.state-node .state-dot.on').length,
    }))()`);
    const s = await shot('03-layers-panel.png');
    rec('P10', '图层面板：面板徽标 + 状态行圆点', out.badge.length >= 1 && /面板/.test(out.badge[0] || '') && out.states >= 2 && out.dotOn === 1, JSON.stringify(out), s);
  });

  await guard('P11', '原型动作「设置面板状态」：下拉列出面板、四个切换模式', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const p = s.doc.nodes[${JSON.stringify(pid)}];
      const hot = s.addShape('rect', { x: 24, y: 640, w: 300, h: 56 });
      const lid = s.addBlankLink(hot.id);
      s.updateLink(lid, {
        action: 'setstate',
        panelState: { panelId: p.id, to: 'next', wrap: true, repeatMs: 0 },
        transition: { type: 'fade', duration: 240, direction: 'left', easing: 'ease-out' },
      });
      s.setMode('prototype');
      s.setSelectedLink(lid);
      const l = s.doc.prototype.links.find(x=>x.id===lid);
      return { lid, hot: hot.id, action: l.action, panelId: l.panelState.panelId };
    })()`);
    lidVar = out.lid;
    await sleep(500);
    const ui = await js(`(() => ({
      actionOpt: [...document.querySelectorAll('.prop-sec select option')].some(o=>o.value==='setstate'),
      panelOpts: [...document.querySelectorAll('.prop-sec select option')].filter(o=>/状态）/.test(o.textContent)).length,
      tabs: [...document.querySelectorAll('.prop-sec .mini-tabs button')].map(b=>b.textContent).filter(t=>/下一个|上一个|指定|停止/.test(t)),
    }))()`);
    const s = await shot('04-proto-setstate.png');
    rec('P11', '原型动作「设置面板状态」：下拉列出面板、四个切换模式', out.action === 'setstate' && ui.actionOpt && ui.panelOpts >= 1 && ui.tabs.length === 4, JSON.stringify({ out, ui }), s);
  });

  await guard('P12', '体检：面板被删时交互体检 block 导出', async () => {    const d = await js(`(() => {
      const s = window.__asor.store;
      const lid = s.doc.prototype.links.find(l=>l.action==='setstate').id;
      const p = s.doc.nodes[${JSON.stringify(pid)}];
      s.updateLink(lid, { panelState: { panelId: 'n-not-exist', to: 'next' } });
      const badHtml = window.__asor.exportHtml();
      const bad = window.__asor.api.runGate(s.doc, badHtml, { shell: true }).find(g=>g.id==='interactions');
      s.updateLink(lid, { panelState: { panelId: p.id, to: 'next', wrap: true } });
      const okHtml = window.__asor.exportHtml();
      const ok = window.__asor.api.runGate(s.doc, okHtml, { shell: true }).find(g=>g.id==='interactions');
      return { badPass: bad.pass, badDetail: bad.detail, okPass: ok.pass, okDetail: ok.detail };
    })()`);
    rec('P12', '体检：面板被删时交互体检 block 导出', d.badPass === false && /面板/.test(d.badDetail || '') && d.okPass === true, JSON.stringify(d));
  });

  /* ============================ C. 导出运行时 ============================ */
  let pvPath = path.join(OUT, 'panel-runtime.html');
  const exportNow = async (prep) => {
    const html = await js(`(() => {
      const s = window.__asor.store;
      ${prep || ''}
      return window.__asor.api.exportHtml(s.doc, { shell: true, hotspots: true, watermark: false, presenter: true });
    })()`);
    fs.writeFileSync(pvPath, html, 'utf8');
    await win2.loadURL(`file://${pvPath.replace(/\\/g, '/')}`);
    await sleep(800);
    return html;
  };

  const win2 = new BrowserWindow({
    width: 900, height: 1000, show: true, skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const js2 = (code) => win2.webContents.executeJavaScript(code);
  const shot2 = async (name) => {
    const img = await win2.webContents.capturePage();
    fs.writeFileSync(path.join(SHOTS, name), img.toPNG());
    return `.verify/r11/shots/${name}`;
  };
  const runtimeErrors = [];
  win2.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2 && !/GPU state|Autofill/i.test(message)) runtimeErrors.push(message);
  });
  win2.webContents.debugger.attach('1.3');
  const d2 = (type, p) => win2.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...p });
  const click2 = async (p) => {
    await d2('mouseMoved', { x: p.x, y: p.y, button: 'none' });
    await d2('mousePressed', { x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
    await d2('mouseReleased', { x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(420);
  };
  const hotspot2 = () => js2(`(() => { const h=document.querySelector('[data-link-id~="${lidVar}"]'); if(!h) return null; const r=h.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
  const rState = () => js2(`(() => {
    const p = document.querySelector('.asr-panel');
    const sts = p ? [...p.querySelectorAll('.asr-state')] : [];
    return {
      idx: p ? Number(p.getAttribute('data-idx')) : -1,
      on: sts.filter(s=>s.classList.contains('on')).map(s=>s.getAttribute('data-sid')),
      total: sts.length,
      w: p ? p.style.width : '', h: p ? p.style.height : '',
      pos: p ? getComputedStyle(p).position : '',
      top: p ? getComputedStyle(p).top : '',
    };
  })()`);

  await guard('P13', '导出产物：1 个面板 / 2 个状态 / 只有 active 带 on / 注入运行时', async () => {
      const html = await exportNow(`const p=s.doc.nodes[${JSON.stringify(pid)}]; s.setPanelStateIndex(p.id,0); s.setPanelProps(p.id,{swipe:true,fit:'fixed',scroll:'none'});`);
      const out = {
        panelTag: (html.match(/class="asr-panel"/g) || []).length,
        states: (html.match(/class="asr-state/g) || []).length,
        onStates: (html.match(/class="asr-state on"/g) || []).length,
        panelJs: html.includes('function applyPanelState'),
        panelCss: html.includes('.asr-state{'),
        data: /"panels":\{/.test(html),
      };
      rec('P13', '导出产物：1 个面板 / 2 个状态 / 只有 active 带 on / 注入运行时', out.panelTag === 1 && out.states === 2 && out.onStates === 1 && out.panelJs && out.panelCss && out.data, JSON.stringify(out));
    });

    await guard('P14', '运行时：点击热区切到状态 2（fade），状态 DOM 不重建', async () => {
      const before = await rState();
      const sids0 = await js2(`[...document.querySelectorAll('.asr-state')].map(s=>s.getAttribute('data-sid')).join(',')`);
      const hit = await hotspot2();
      if (hit) await click2(hit);
      const after = await rState();
      const sids1 = await js2(`[...document.querySelectorAll('.asr-state')].map(s=>s.getAttribute('data-sid')).join(',')`);
      const s = await shot2('05-runtime-state2.png');
      rec('P14', '运行时：点击热区切到状态 2（fade），状态 DOM 不重建', before.idx === 0 && after.idx === 1 && after.on.length === 1 && sids0 === sids1, `idx ${before.idx}→${after.idx} on=${after.on}`, s);
    });

    await guard('P15', '运行时：再点一次（wrap）回到状态 1', async () => {
      const hit = await hotspot2();
      if (hit) await click2(hit);
      const after = await rState();
      const s = await shot2('06-runtime-wrap.png');
      rec('P15', '运行时：再点一次（wrap）回到状态 1', after.idx === 0 && after.on.length === 1, `idx=${after.idx}`, s);
    });

    await guard('P16', '运行时：自动轮播（repeatMs=300）自己往前走', async () => {
      await exportNow(`const p=s.doc.nodes[${JSON.stringify(pid)}]; const lid=s.doc.prototype.links.find(l=>l.action==='setstate').id; s.updateLink(lid,{panelState:{panelId:p.id,to:'next',wrap:true,repeatMs:300}});`);
      // 轮播由一次触发启动：先点一下热区，再等两个周期。
      const hit0 = await hotspot2();
      if (hit0) await click2(hit0);
      const a = await rState();
      await sleep(900);
      const b = await rState();
      const s = await shot2('07-runtime-autoplay.png');
      rec('P16', '运行时：自动轮播（repeatMs=300）自己往前走', b.idx !== a.idx, `${a.idx}→${b.idx}`, s);
    });

    await guard('P17', '运行时：面板滑动切换（左滑 → 下一状态）', async () => {
      await exportNow(`const p=s.doc.nodes[${JSON.stringify(pid)}]; const lid=s.doc.prototype.links.find(l=>l.action==='setstate').id; s.updateLink(lid,{panelState:{panelId:p.id,to:'next',wrap:true,repeatMs:0}}); s.setPanelProps(p.id,{swipe:true});`);
      const before = await rState();
      const pb = await js2(`(() => { const p=document.querySelector('.asr-panel'); const r=p.getBoundingClientRect(); return {x:Math.round(r.x+r.width*0.75), y:Math.round(r.y+r.height/2), x2:Math.round(r.x+r.width*0.25)}; })()`);
      await d2('mouseMoved', { x: pb.x, y: pb.y, button: 'none' });
      await d2('mousePressed', { x: pb.x, y: pb.y, button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 5; i++) {
        await d2('mouseMoved', { x: Math.round(pb.x + (pb.x2 - pb.x) * i / 5), y: pb.y, button: 'left', buttons: 1 });
        await sleep(20);
      }
      await d2('mouseReleased', { x: pb.x2, y: pb.y, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(500);
      const after = await rState();
      const s = await shot2('08-runtime-swipe.png');
      rec('P17', '运行时：面板滑动切换（左滑 → 下一状态）', after.idx !== before.idx, `${before.idx}→${after.idx}`, s);
    });

    await guard('P18', '运行时：Fit=content 切状态后面板尺寸跟着变', async () => {
      const sizes = await js(`(() => { try {
        const s=window.__asor.store; const p=s.doc.nodes[${JSON.stringify(pid)}];
        const sts=(p.panel.states||[]).map(r=>s.doc.nodes[r.id]).filter(Boolean);
        if (sts.length < 2) return { err: 'states<2: ' + sts.length, states: p.panel.states };
        sts[1].w = 260; sts[1].h = 180;
        s.setPanelProps(p.id,{fit:'content'});
        s.setPanelStateIndex(p.id,0);
        return { w0: sts[0].w, w1: sts[1].w };
      } catch (e) { return { err: String(e && e.stack || e) }; } })()`);
      if (sizes.err) { rec('P18', '运行时：Fit=content 切状态后面板尺寸跟着变', false, sizes.err); return; }
      await exportNow();
      const a = await rState();
      const hit = await hotspot2();
      if (hit) await click2(hit);
      const b = await rState();
      const s = await shot2('09-runtime-fit.png');
      rec('P18', '运行时：Fit=content 切状态后面板尺寸跟着变', b.idx === 1 && b.w === sizes.w1 + 'px', `${a.w}→${b.w} (state1=${sizes.w1}px)`, s);
    });

    await guard('P19', '运行时：固定到浏览器视口（position:fixed + 贴顶）', async () => {
      await exportNow(`const p=s.doc.nodes[${JSON.stringify(pid)}]; s.setPanelProps(p.id,{pinViewport:{side:'top',margin:0,front:true}});`);
      const st = await rState();
      const s = await shot2('10-runtime-pin.png');
      rec('P19', '运行时：固定到浏览器视口（position:fixed + 贴顶）', st.pos === 'fixed' && st.top === '0px', JSON.stringify(st), s);
    });

    await guard('P20', '运行时：指定状态（to=index）与面板内纵向滚动', async () => {
      await exportNow(`const p=s.doc.nodes[${JSON.stringify(pid)}]; const lid=s.doc.prototype.links.find(l=>l.action==='setstate').id;
        s.setPanelProps(p.id,{fit:'fixed',pinViewport:undefined,scroll:'y'});
        p.h=60; const st=s.doc.nodes[p.panel.states[p.panel.activeIndex].id]; st.h=60;
        s.updateLink(lid,{panelState:{panelId:p.id,to:'index',index:1,wrap:false}});
        s.setPanelStateIndex(p.id,0);`);
      const hit = await hotspot2();
      if (hit) await click2(hit);
      const st = await rState();
      const scroll = await js2(`(() => { const p=document.querySelector('.asr-panel'); return { ov: getComputedStyle(p).overflowY, sh: p.scrollHeight, ch: p.clientHeight, top: (p.scrollTop=40, p.scrollTop) }; })()`);
      const s = await shot2('11-runtime-index-scroll.png');
      rec('P20', '运行时：指定状态（to=index）与面板内纵向滚动', st.idx === 1 && scroll.ov === 'auto' && scroll.sh > scroll.ch && scroll.top > 0, JSON.stringify({ st, scroll }), s);
    });

  /* ============================ D. 旧文档零迁移 ============================ */
  await guard('P21', '旧文档零迁移：无 panel 的导出不含面板运行时/样式/数据', async () => {
    const out = await js(`(() => {
      const s = window.__asor.store;
      const clone = JSON.parse(JSON.stringify(s.doc));
      for (const n of Object.values(clone.nodes)) delete n.panel;
      const html = window.__asor.api.exportHtml(clone, { shell: true, hotspots: false, watermark: false });
      return { panelTag: html.includes('asr-panel'), panelJs: html.includes('applyPanelState'), panelCss: html.includes('.asr-state{'), data: html.includes('"panels"') };
    })()`);
    rec('P21', '旧文档零迁移：无 panel 的导出不含面板运行时/样式/数据', !out.panelTag && !out.panelJs && !out.panelCss && !out.data, JSON.stringify(out));
  });

  const summary = {
    ok: results.every((r) => r.ok),
    total: results.length,
    passed: results.filter((r) => r.ok).length,
    fails: results.filter((r) => !r.ok).map((r) => `${r.id} ${r.name} :: ${r.detail}`),
    consoleErrors: [...consoleErrors, ...runtimeErrors].slice(0, 10),
    results,
  };
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  app.exit(summary.ok ? 0 : 1);
});
