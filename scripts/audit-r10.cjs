/**
 * 第十轮实机审计 v5 —— 真实 Electron 窗口 + CDP 真实鼠标/键盘
 * 按“阶段”重置文档，避免前面的拖动/编组污染后面的用例。
 * 运行：node scripts/start-electron.mjs --app scripts/audit-r10.cjs --no-sandbox
 */
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.verify', 'r10');
const SHOTS = path.join(OUT, 'shots2');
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
    if (level >= 2 && !/Autofill|devtools/i.test(message)) consoleErrors.push(message);
  });

  const boot = async () => {
    await win.loadURL(`${APP_SCHEME}://app/index.html`);
    await sleep(2600);
    await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.includes('新建原型')); if(b) b.click(); })()`);
    await sleep(600);
    await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.includes('含持仓总览')); if(b) b.click(); })()`);
    await sleep(300);
    await js(`(() => { const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='创建原型'); if(b) b.click(); })()`);
    await sleep(3800);
    while (win.webContents.debugger.isAttached()) win.webContents.debugger.detach();
    win.webContents.debugger.attach('1.3');
  };

  const dbg = (m, p) => win.webContents.debugger.sendCommand(m, p);
  const mouse = (type, x, y, extra = {}) => dbg('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 0, clickCount: 1, ...extra });
  const clickAt = async (p, modifiers = 0) => {
    await mouse('mouseMoved', p.x, p.y, { button: 'none' });
    await mouse('mousePressed', p.x, p.y, { buttons: 1, modifiers });
    await mouse('mouseReleased', p.x, p.y, { buttons: 0, modifiers });
    await sleep(180);
  };
  const dblAt = async (p) => {
    await mouse('mousePressed', p.x, p.y, { buttons: 1, clickCount: 1 });
    await mouse('mouseReleased', p.x, p.y, { buttons: 0, clickCount: 1 });
    await sleep(60);
    await mouse('mousePressed', p.x, p.y, { buttons: 1, clickCount: 2 });
    await mouse('mouseReleased', p.x, p.y, { buttons: 0, clickCount: 2 });
    await sleep(260);
  };
  const rightAt = async (p) => {
    await dbg('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'right', buttons: 2, clickCount: 1 });
    await dbg('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(280);
  };
  const drag = async (from, to, steps = 8, modifiers = 0) => {
    await mouse('mouseMoved', from.x, from.y, { button: 'none' });
    await mouse('mousePressed', from.x, from.y, { buttons: 1, modifiers });
    await sleep(60);
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', Math.round(from.x + ((to.x - from.x) * i) / steps), Math.round(from.y + ((to.y - from.y) * i) / steps), { buttons: 1, modifiers });
      await sleep(18);
    }
    await mouse('mouseReleased', to.x, to.y, { buttons: 0, modifiers });
    await sleep(260);
  };
  const VK = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Escape: 27, Enter: 13, Delete: 46, Tab: 9 };
  const key = async (k, code, modifiers = 0) => {
    const vk = VK[code] ?? (code.startsWith('Key') ? code.charCodeAt(3) : code.startsWith('Digit') ? Number(code.slice(5)) : 0);
    await dbg('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
    await dbg('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
    await sleep(220);
  };
  const combo = (k, code) => key(k, code, 2);
  const typeText = async (text) => { await dbg('Input.insertText', { text }); await sleep(200); };

  const state = () => js(`(() => { const s=window.__asor.store; return {
    sel:[...s.selection], tool:s.tool, mode:s.mode, zoom:s.viewport.zoom, editing:s.editingTextId, iso:s.isolationRootId,
    link:s.selectedLinkId, dirty:s.dirty, docName:s.doc.name, links:s.doc.prototype.links.length,
    nodes:Object.fromEntries(Object.entries(s.doc.nodes).map(([k,n])=>[k,{x:n.x,y:n.y,w:n.w,h:n.h,visible:n.visible,locked:n.locked,name:n.name,type:n.type,children:(n.children||[]).length,text:n.text&&n.text.content}]))
  }; })()`);
  const shot = async (name) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(SHOTS, name), img.toPNG()); return `.verify/r10/shots2/${name}`; };
  const box = (selector) => js(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return null; const r=e.getBoundingClientRect(); if(r.width<1||r.height<1) return null; return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  const nodeId = (name) => js(`(() => { const s=window.__asor.store; const n=Object.values(s.doc.nodes).find(x=>x.name===${JSON.stringify(name)}); return n? n.id : null; })()`);
  const nodeOf = async (name) => { const id = await nodeId(name); if (!id) return null; const st = await state(); return { id, ...st.nodes[id] }; };
  const stage = () => js(`(() => { const r=document.querySelector('.as-stage').getBoundingClientRect(); const s=window.__asor.store; return {left:r.left,top:r.top,vp:{x:s.viewport.x,y:s.viewport.y,z:s.viewport.zoom}}; })()`);
  const toClient = (s, x, y) => ({ x: Math.round(s.left + (x - s.vp.x) * s.vp.z), y: Math.round(s.top + (y - s.vp.y) * s.vp.z) });
  const pointFor = (id, mode = 'select') => js(`(() => {
    const s=window.__asor.store; const n=s.doc.nodes[${JSON.stringify(id)}]; if(!n) return null;
    const probe = ${JSON.stringify(mode)} === 'hit' ? (x,y)=>s.hitTest(x,y) : (x,y)=>s.selectableAt(x,y);
    for (let y=n.y+3; y<n.y+n.h-3; y+=5) for (let x=n.x+3; x<n.x+n.w-3; x+=5) {
      const h=probe(x,y); if (h && h.id===${JSON.stringify(id)}) return {x,y};
    }
    return null; })()`);

  const rec = (id, name, ok, detail = '', shotPath = '') => {
    results.push({ id, name, ok: !!ok, detail: String(detail).slice(0, 400), shot: shotPath });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name} :: ${detail}`);
  };
  const guard = async (id, name, fn) => {
    try { await fn(); } catch (e) {
      const s = await shot(`err-${id}.png`).catch(() => '');
      rec(id, name, false, `脚本异常：${e && e.message ? e.message : e}`, s);
    }
  };
  const layerBox = (name, part = 'nm') => js(`(() => { const rows=[...document.querySelectorAll('.lay')].filter(e=>e.getAttribute('title')===${JSON.stringify(name)}); const r=rows[0]; if(!r) return null; const el=${part === 'row' ? 'r' : "r.querySelector('.nm')"}; if(!el) return null; const q=el.getBoundingClientRect(); if(q.width<1) return null; return {x:q.x+q.width/2,y:q.y+q.height/2}; })()`);

  /* ==================== 阶段 A：选择 / 拖动 / 撤销 / 微移 / 多选 ==================== */
  await boot();
  const frame0 = await js(`(() => { const f=window.__asor.store.pageFrames()[0]; return {x:f.x,y:f.y,w:f.w,h:f.h}; })()`);
  const st0 = await stage();
  const list = await nodeOf('持仓列表');
  const hit = await pointFor(list.id);
  const listPt = toClient(st0, hit.x, hit.y);
  const blankPt = toClient(st0, frame0.x - 150, frame0.y + 60);
  await shot('00-editor.png');

  await guard('A01', '单击图层选中该图层', async () => {
    await clickAt(listPt);
    const s = await state();
    const ok = s.sel.length === 1 && s.sel[0] === list.id;
    rec('A01', '单击图层选中该图层', ok, `sel=${JSON.stringify(s.sel)}`, ok ? '' : await shot('fail-A01.png'));
  });
  await guard('A02', '点画板外空白清空选区', async () => {
    await clickAt(blankPt);
    const s = await state();
    rec('A02', '点画板外空白清空选区', s.sel.length === 0, `sel=${JSON.stringify(s.sel)}`, s.sel.length ? await shot('fail-A02.png') : '');
  });
  const base = (await state()).nodes[list.id];
  await guard('A03', '拖动图层跟随鼠标（Alt 关吸附）', async () => {
    await clickAt(listPt);
    await drag(listPt, { x: listPt.x + 40, y: listPt.y + 24 }, 6, 1);
    const s = await state();
    const z = st0.vp.z;
    const dx = s.nodes[list.id].x - base.x, dy = s.nodes[list.id].y - base.y;
    const ok = Math.abs(dx - 40 / z) <= 4 && Math.abs(dy - 24 / z) <= 4;
    rec('A03', '拖动图层跟随鼠标', ok, `dx=${dx.toFixed(1)} dy=${dy.toFixed(1)}（屏幕 40×24px，zoom=${z.toFixed(2)}）`, ok ? '' : await shot('fail-A03.png'));
  });
  await guard('A04', 'Ctrl+Z 撤销移动', async () => {
    await combo('z', 'KeyZ');
    const s = await state();
    rec('A04', 'Ctrl+Z 撤销移动', Math.abs(s.nodes[list.id].x - base.x) <= 1, `x=${s.nodes[list.id].x}`, Math.abs(s.nodes[list.id].x - base.x) > 1 ? await shot('fail-A04.png') : '');
  });
  await guard('A05', 'Ctrl+Y 重做移动', async () => {
    await combo('y', 'KeyY');
    const s = await state();
    rec('A05', 'Ctrl+Y 重做移动', s.nodes[list.id].x > base.x + 20, `x=${s.nodes[list.id].x}`);
  });
  const nx0 = (await state()).nodes[list.id].x;
  await guard('A06', '方向键微移 1px', async () => {
    await key('ArrowRight', 'ArrowRight');
    const s = await state();
    rec('A06', '方向键微移 1px', Math.abs(s.nodes[list.id].x - nx0 - 1) <= 0.6, `dx=${(s.nodes[list.id].x - nx0).toFixed(2)}`);
  });
  await guard('A07', 'Shift+→ 微移 10px', async () => {
    await key('ArrowRight', 'ArrowRight', 8);
    const s = await state();
    const dx = s.nodes[list.id].x - nx0;
    rec('A07', 'Shift+→ 微移 10px', Math.abs(dx - 11) <= 1, `累计 dx=${dx.toFixed(2)}（期望 11）`, Math.abs(dx - 11) > 1 ? await shot('fail-A07.png') : '');
  });
  await guard('A08', 'Shift+↓ 微移 10px', async () => {
    const y0 = (await state()).nodes[list.id].y;
    await key('ArrowDown', 'ArrowDown', 8);
    const s = await state();
    rec('A08', 'Shift+↓ 微移 10px', Math.abs(s.nodes[list.id].y - y0 - 10) <= 1, `dy=${(s.nodes[list.id].y - y0).toFixed(2)}`, Math.abs(s.nodes[list.id].y - y0 - 10) > 1 ? await shot('fail-A08.png') : '');
  });
  await guard('A09', 'Shift 点选追加', async () => {
    const picks = [];
    for (const name of ['顶部渐变', '底部导航', '持仓列表', '收益胶囊', '持仓收益标题']) {
      const n = await nodeOf(name);
      if (!n) continue;
      const p = await pointFor(n.id);
      if (!p) continue;
      if (picks.some((q) => q.id === n.id)) continue;
      picks.push({ id: n.id, x: p.x, y: p.y });
      if (picks.length === 2) break;
    }
    if (picks.length < 2) { rec('A09', 'Shift 点选追加', false, `只找到 ${picks.length} 个可点对象`, await shot('fail-A09.png')); return; }
    await clickAt(toClient(st0, picks[0].x, picks[0].y));
    await clickAt(toClient(st0, picks[1].x, picks[1].y), 8);
    const s = await state();
    const ok = s.sel.length === 2 && s.sel.includes(picks[0].id);
    rec('A09', 'Shift 点选追加', ok, `sel=${JSON.stringify(s.sel)} 期望含 ${picks[0].id}`, ok ? '' : await shot('fail-A09.png'));
  });
  await guard('A10', '框选选中覆盖到的多个对象', async () => {
    await clickAt(blankPt);
    await drag(toClient(st0, frame0.x - 20, frame0.y - 10), toClient(st0, frame0.x + 380, frame0.y + 250), 10);
    const s = await state();
    rec('A10', '框选选中覆盖到的多个对象', s.sel.length >= 3, `n=${s.sel.length}`, s.sel.length >= 3 ? '' : await shot('fail-A10.png'));
  });
  await guard('A11', 'Ctrl+G 编组', async () => {
    const n0 = Object.keys((await state()).nodes).length;
    await combo('g', 'KeyG');
    const s = await state();
    const group = Object.values(s.nodes).find((n) => n.type === 'group');
    rec('A11', 'Ctrl+G 编组', !!group && Object.keys(s.nodes).length === n0 + 1, `group=${group ? group.name : '无'} 节点 ${n0}->${Object.keys(s.nodes).length}`, group ? '' : await shot('fail-A11.png'));
    if (group) fs.writeFileSync(path.join(OUT, 'group-id.txt'), group.name);
  });
  await guard('A12', '双击编组进入隔离 + Esc 退出', async () => {
    const g = await js(`(() => { const s=window.__asor.store; const n=Object.values(s.doc.nodes).find(x=>x.type==='group'); return n? {id:n.id,name:n.name} : null; })()`);
    if (!g) { rec('A12', '双击编组进入隔离', false, '没有编组', await shot('fail-A12.png')); return; }
    const hp = await pointFor(g.id, 'hit');
    if (!hp) { rec('A12', '双击编组进入隔离', false, '编组找不到命中点', await shot('fail-A12.png')); return; }
    await dblAt(toClient(st0, hp.x, hp.y));
    const s1 = await state();
    await key('Escape', 'Escape');
    const s2 = await state();
    const ok = s1.iso === g.id && !s2.iso;
    rec('A12', '双击编组进入隔离，Esc 退出', ok, `iso=${s1.iso} 期望=${g.id}；Esc 后=${s2.iso}`, ok ? '' : await shot('fail-A12.png'));
  });

  /* ==================== 阶段 B：缩放 / 锁定 / 隐藏 / 文字 / 右键 ==================== */
  await boot();
  const stb = await stage();
  const l2 = await nodeOf('持仓列表');
  const h2 = await pointFor(l2.id);
  const l2Pt = toClient(stb, h2.x, h2.y);
  const blank2 = toClient(stb, frame0.x - 150, frame0.y + 60);
  const selectLayer = async (name) => { const b = await layerBox(name); if (!b) return false; await clickAt(b); return true; };

  await guard('B01', '右下角手柄缩放宽高', async () => {
    if (!(await selectLayer('持仓列表'))) throw new Error('图层面板找不到「持仓列表」');
    const n = (await state()).nodes[l2.id];
    const se = toClient(stb, n.x + n.w, n.y + n.h);
    await drag({ x: se.x - 2, y: se.y - 2 }, { x: se.x + 40, y: se.y + 30 }, 8);
    const n2 = (await state()).nodes[l2.id];
    const ok = n2.w > n.w + 20 && n2.h > n.h + 14;
    rec('B01', '右下角手柄缩放宽高', ok, `w ${n.w}->${n2.w} h ${n.h}->${n2.h}`, ok ? '' : await shot('fail-B01.png'));
  });
  const layerBtn = async (name, titles) => {
    const b = await js(`(() => { const rows=[...document.querySelectorAll('.lay')].filter(e=>e.getAttribute('title')===${JSON.stringify(name)}); const r=rows[0]; if(!r) return null; const btn=[...r.querySelectorAll('button')].find(b=>${JSON.stringify(titles)}.some(t=>b.title===t)); if(!btn) return null; const q=btn.getBoundingClientRect(); return {x:q.x+q.width/2,y:q.y+q.height/2,title:btn.title}; })()`);
    if (!b) return null;
    await clickAt(b);
    return b.title;
  };
  await guard('B02', '图层锁定后画布点不中', async () => {
    await clickAt(blank2);
    const t = await layerBtn('持仓列表', ['锁定']);
    await sleep(220);
    await clickAt(l2Pt);
    const s = await state();
    const ok = !!t && s.nodes[l2.id].locked === true && !s.sel.includes(l2.id);
    rec('B02', '图层锁定后画布点不中', ok, `btn=${t} locked=${s.nodes[l2.id].locked} sel=${JSON.stringify(s.sel)}`, ok ? '' : await shot('fail-B02.png'));
    await layerBtn('持仓列表', ['解锁']);
    await sleep(150);
  });
  await guard('B03', '图层隐藏后不可见且点不中', async () => {
    await clickAt(blank2);
    const t = await layerBtn('持仓列表', ['隐藏']);
    await sleep(220);
    await clickAt(l2Pt);
    const s = await state();
    const ok = !!t && s.nodes[l2.id].visible === false && !s.sel.includes(l2.id);
    rec('B03', '图层隐藏后不可见且点不中', ok, `btn=${t} visible=${s.nodes[l2.id].visible} sel=${JSON.stringify(s.sel)}`, ok ? '' : await shot('fail-B03.png'));
    await layerBtn('持仓列表', ['显示']);
    await sleep(150);
  });
  await guard('B04', '双击文字进入编辑，点“完成”写入', async () => {
    const txt = await nodeOf('问候');
    const hp = await pointFor(txt.id, 'hit');
    await dblAt(toClient(stb, hp.x, hp.y));
    let s = await state();
    if (s.editing !== txt.id) { rec('B04', '双击文字进入编辑并写入', false, `editing=${s.editing}`, await shot('fail-B04.png')); return; }
    await combo('a', 'KeyA');
    await typeText('审计写入');
    const done = await box('.te-bar [data-te="done"]');
    if (done) await clickAt(done); else await key('Escape', 'Escape');
    await sleep(300);
    s = await state();
    const content = (s.nodes[txt.id].text || '').replace(/\s/g, '');
    const ok = !s.editing && content.includes('审计写入');
    rec('B04', '双击文字进入编辑，点“完成”写入', ok, `editing=${s.editing} text=${content.slice(0, 20)}`, ok ? '' : await shot('fail-B04.png'));
  });
  await guard('B05', '右键菜单出现', async () => {
    await clickAt(l2Pt);
    await rightAt(l2Pt);
    const info = await js(`(() => { const m=document.querySelector('.ctx-menu'); if(!m) return null; return {n:m.querySelectorAll('.ctx-item').length, items:[...m.querySelectorAll('.ctx-item')].map(i=>i.textContent.trim().split('Ctrl')[0])}; })()`);
    rec('B05', '右键菜单出现且项数完整', !!info && info.n >= 12, info ? `${info.n} 项：${info.items.join('/')}` : '未出现', info ? '' : await shot('fail-B05.png'));
  });
  await guard('B06', '右键“复制”+ Ctrl+V 粘贴', async () => {
    const s0 = await state();
    const before = Object.keys(s0.nodes).length;
    const b = await js(`(() => { const it=[...document.querySelectorAll('.ctx-item')].find(e=>e.textContent.trim().startsWith('复制')); if(!it) return null; const r=it.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    if (!b) { rec('B06', '右键复制后粘贴', false, '菜单里没有「复制」', await shot('fail-B06.png')); return; }
    await clickAt(b);
    await sleep(200);
    await clickAt(blank2);
    await clickAt(l2Pt);
    await combo('v', 'KeyV');
    await sleep(400);
    const s1 = await state();
    const after = Object.keys(s1.nodes).length;
    const ok = after > before && s1.sel.length === 1 && !s0.nodes[s1.sel[0]];
    rec('B06', '右键复制后 Ctrl+V 粘贴出新对象', ok, `节点 ${before}->${after} 新选中=${JSON.stringify(s1.sel)}`, ok ? '' : await shot('fail-B06.png'));
  });

  /* ==================== 阶段 C：工具 / 快捷键 / 图层 / 属性 / 原型 ==================== */
  await boot();
  const stc = await stage();
  const l3 = await nodeOf('持仓列表');
  const h3 = await pointFor(l3.id);
  const l3Pt = toClient(stc, h3.x, h3.y);

  await guard('C01', '工具胶囊切换工具', async () => {
    const map = [['选择（V）', 'select'], ['矩形（R）', 'rect'], ['文本（T）', 'text'], ['抓手（H）', 'hand'], ['选择（V）', 'select']];
    const bad = [];
    for (const [title, expect] of map) {
      const b = await js(`(() => { const e=[...document.querySelectorAll('.tool-pill button')].find(x=>x.title===${JSON.stringify(title)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
      if (!b) { bad.push(`${title}:未找到`); continue; }
      await clickAt(b);
      const s = await state();
      if (s.tool !== expect) bad.push(`${title}:${s.tool}`);
    }
    rec('C01', '工具胶囊切换工具', bad.length === 0, bad.join(';') || '5 项全部通过', bad.length ? await shot('fail-C01.png') : '');
  });
  await guard('C02', '按住空格临时抓手', async () => {
    await dbg('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await sleep(200);
    const mid = (await state()).tool;
    await dbg('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await sleep(200);
    const after = (await state()).tool;
    rec('C02', '空格临时抓手（按住 hand / 松开 select）', mid === 'hand' && after === 'select', `按住=${mid} 松开=${after}`, mid === 'hand' ? '' : await shot('fail-C02.png'));
  });
  await guard('C03', 'Ctrl+滚轮缩放画布', async () => {
    const z0 = (await state()).zoom;
    const c = toClient(stc, frame0.x + 100, frame0.y + 300);
    await dbg('Input.dispatchMouseEvent', { type: 'mouseWheel', x: c.x, y: c.y, deltaX: 0, deltaY: -120, modifiers: 2 });
    await sleep(320);
    const z1 = (await state()).zoom;
    rec('C03', 'Ctrl+滚轮缩放画布', Math.abs(z1 - z0) > 0.001, `zoom ${z0.toFixed(3)} -> ${z1.toFixed(3)}`, Math.abs(z1 - z0) > 0.001 ? '' : await shot('fail-C03.png'));
    await combo('0', 'Digit0');
  });
  await guard('C04', '图层双击重命名', async () => {
    const b = await js(`(() => { const rows=[...document.querySelectorAll('.lay')].filter(e=>e.getAttribute('title')==='问候'); const r=rows[0]; if(!r) return null; const nb=r.querySelector('.nm'); const q=nb.getBoundingClientRect(); return {x:q.x+q.width/2,y:q.y+q.height/2}; })()`);
    if (!b) throw new Error('找不到「问候」行');
    await dblAt(b);
    await sleep(200);
    const hasInput = await js(`!!document.querySelector('.lay input')`);
    if (!hasInput) { rec('C04', '图层双击重命名', false, '双击未进入输入态', await shot('fail-C04.png')); return; }
    await combo('a', 'KeyA');
    await typeText('问候改名');
    await key('Enter', 'Enter');
    await sleep(260);
    const id = await nodeId('问候改名');
    rec('C04', '图层双击重命名', !!id, id ? '已改名' : '名称未更新', id ? '' : await shot('fail-C04.png'));
    if (id) await js(`window.__asor.store.renameNode(${JSON.stringify(id)}, '问候')`);
  });
  await guard('C05', '图层拖拽排序', async () => {
    const o0 = await js(`window.__asor.store.pageFrames()[0].children.slice()`);
    const b = await js(`(() => { const rows=[...document.querySelectorAll('.lay')].filter(e=>e.getAttribute('title')==='持仓列表'); const r=rows[0]; if(!r) return null; const q=r.getBoundingClientRect(); return {x:q.x+180,y:q.y+q.height/2}; })()`);
    if (!b) throw new Error('找不到「持仓列表」行');
    await drag({ x: b.x, y: b.y }, { x: b.x, y: b.y - 60 }, 8);
    const o1 = await js(`window.__asor.store.pageFrames()[0].children.slice()`);
    const ok = JSON.stringify(o0) !== JSON.stringify(o1);
    rec('C05', '图层拖拽排序', ok, `顺序${ok ? '已变' : '未变'}（${o0.length} 个子层）`, ok ? '' : await shot('fail-C05.png'));
    if (ok) await combo('z', 'KeyZ');
  });
  await guard('C06', '属性面板 X 输入', async () => {
    const b0 = await layerBox('持仓列表');
    if (b0) await clickAt(b0);
    const b = await js(`(() => { const s=document.querySelector('[data-sec="geometry"]'); const i=s && s.querySelector('input'); if(!i) return null; const q=i.getBoundingClientRect(); return {x:q.x+q.width/2,y:q.y+q.height/2}; })()`);
    if (!b) throw new Error('几何输入框未找到');
    await clickAt(b);
    await combo('a', 'KeyA');
    await typeText('48');
    await key('Enter', 'Enter');
    await sleep(300);
    const s = await state();
    rec('C06', '属性面板 X 输入生效', Math.abs(s.nodes[l3.id].x - 48) <= 1, `x=${s.nodes[l3.id].x}`, Math.abs(s.nodes[l3.id].x - 48) <= 1 ? '' : await shot('fail-C06.png'));
  });
  await guard('C07', '属性面板 W 输入', async () => {
    const b = await js(`(() => { const s=document.querySelector('[data-sec="geometry"]'); const i=s && s.querySelectorAll('input')[2]; if(!i) return null; const q=i.getBoundingClientRect(); return {x:q.x+q.width/2,y:q.y+q.height/2}; })()`);
    if (!b) throw new Error('W 输入框未找到');
    await clickAt(b);
    await combo('a', 'KeyA');
    await typeText('320');
    await key('Enter', 'Enter');
    await sleep(300);
    const s = await state();
    rec('C07', '属性面板 W 输入生效', Math.abs(s.nodes[l3.id].w - 320) <= 1, `w=${s.nodes[l3.id].w}`, Math.abs(s.nodes[l3.id].w - 320) <= 1 ? '' : await shot('fail-C07.png'));
  });
  await guard('C08', '不透明度滑杆存在', async () => {
    const has = await js(`!!document.querySelector('[data-sec="opacity"] input[type="range"]')`);
    rec('C08', '不透明度区块存在滑杆', has, has ? 'range 存在' : '未找到 range', has ? '' : await shot('fail-C08.png'));
  });
  await guard('C09', '原型「添加跳转」新建连线', async () => {
    const modeBox = await js(`(() => { const e=[...document.querySelectorAll('.mode-tabs button')].find(x=>x.textContent.trim()==='原型'); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await clickAt(modeBox);
    await sleep(300);
    // 找一个“零连线”的可见元素当热区
    const cand = await js(`(() => { const s=window.__asor.store; const ls=s.doc.prototype.links; return Object.values(s.doc.nodes).filter(n=>n.type!=='frame' && n.visible && s.linksOf(n.id).length===0).map(n=>({id:n.id,name:n.name}))[0] || null; })()`);
    if (!cand) { rec('C09', '原型添加跳转', false, '没有可用热区', await shot('fail-C09.png')); return; }
    const hp = await pointFor(cand.id);
    const s1 = await state();
    await clickAt(toClient(stc, hp.x, hp.y));
    await sleep(250);
    const b = await js(`(() => { const btn=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('添加跳转')); if(!btn) return null; const r=btn.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:btn.disabled}; })()`);
    if (!b) { rec('C09', '原型添加跳转', false, '按钮未出现（选中可能不是元素）', await shot('fail-C09.png')); return; }
    await clickAt(b);
    await sleep(350);
    const s2 = await state();
    rec('C09', '原型「添加跳转」新建连线', s2.links === s1.links + 1, `热区=${cand.name} 按钮disabled=${b.disabled} links ${s1.links}->${s2.links}`, s2.links === s1.links + 1 ? '' : await shot('fail-C09.png'));
  });
  await guard('C10', '交互行可点选', async () => {
    const b = await js(`(() => { const r=document.querySelector('.ix-row'); if(!r) return null; const q=r.getBoundingClientRect(); return {x:q.x+q.width/2,y:q.y+q.height/2}; })()`);
    if (!b) { rec('C10', '交互行可点选', false, '没有 .ix-row', await shot('fail-C10.png')); return; }
    await clickAt(b);
    const s = await state();
    rec('C10', '交互行可点选（选中连线）', !!s.link, `selectedLinkId=${s.link}`, s.link ? '' : await shot('fail-C10.png'));
  });

  /* ==================== 阶段 D：预览 / 导出 / 标题 / Ctrl+N ==================== */
  await boot();
  await guard('D01', '预览打开 + 帧导航 + 重播', async () => {
    const btn = await js(`(() => { const b=[...document.querySelectorAll('.ed-top button')].find(x=>x.textContent.includes('预览')); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await clickAt(btn);
    await sleep(2200);
    const opened = await js(`!!document.querySelector('.pv')`);
    if (!opened) { rec('D01', '预览打开', false, '未出现 .pv', await shot('fail-D01.png')); return; }
    const c0 = await js(`(document.querySelector('.pv-count')||{}).textContent`);
    await clickAt(await box('.pv-nav[title^="下一帧"]'));
    await sleep(600);
    const c1 = await js(`(document.querySelector('.pv-count')||{}).textContent`);
    const rb = await box('[data-pv-replay]');
    if (rb) await clickAt(rb);
    await sleep(400);
    rec('D01', '预览打开 + 帧导航 + 重播', c0 !== c1, `${c0} -> ${c1}`, c0 !== c1 ? '' : await shot('fail-D01.png'));
  });
  await guard('D02', '预览机型与热区清单', async () => {
    const more = await box('[data-pv-more]');
    if (more) await clickAt(more);
    await sleep(300);
    const opts = await js(`(() => { const s=document.querySelector('[data-pv-model]'); return s? s.options.length : 0; })()`);
    const hot = await box('[data-pv-hot]');
    if (hot) await clickAt(hot);
    await sleep(350);
    const list = await js(`!!document.querySelector('[data-pv-hotlist]')`);
    rec('D02', '预览机型（17 项）+ 热区清单', opts >= 15 && list, `机型=${opts} 热区清单=${list}`, opts >= 15 && list ? '' : await shot('fail-D02.png'));
    await shot('pv-open.png');
  });
  await guard('D03', 'Esc 关闭预览', async () => {
    await key('Escape', 'Escape');
    await sleep(450);
    const opened = await js(`!!document.querySelector('.pv')`);
    rec('D03', 'Esc 关闭预览', !opened, opened ? '仍然打开' : '已关闭', opened ? await shot('fail-D03.png') : '');
  });
  await guard('D04', '导出对话框', async () => {
    const btn = await js(`(() => { const b=[...document.querySelectorAll('.ed-top button')].find(x=>x.textContent.includes('导出')); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await clickAt(btn);
    await sleep(1000);
    const info = await js(`(() => { const d=document.querySelector('.modal-mask .modal, .modal[role="dialog"]'); if(!d) return null; const t=d.innerText||''; return {len:t.length, pass:t.includes('比对通过'), links:t.includes('条连线'), go:[...d.querySelectorAll('button')].some(b=>b.textContent.includes('立即导出'))}; })()`);
    rec('D04', '导出对话框含自检与产物信息', !!info && info.pass && info.go, info ? `文本${info.len}字 比对通过=${info.pass} 连线=${info.links} 立即导出=${info.go}` : '未出现对话框', info && info.pass ? '' : await shot('fail-D04.png'));
    if (info) await shot('export-dialog.png');
    await key('Escape', 'Escape');
    await sleep(300);
  });
  await guard('D05', '标题栏重命名文档', async () => {
    const b = await box('.file-name .nm');
    if (!b) throw new Error('标题元素未找到');
    await clickAt(b);
    await sleep(220);
    await combo('a', 'KeyA');
    await typeText('审计文档');
    await key('Enter', 'Enter');
    await sleep(300);
    const s = await state();
    rec('D05', '标题栏重命名文档', s.docName.includes('审计文档'), `name=${s.docName}`, s.docName.includes('审计文档') ? '' : await shot('fail-D05.png'));
  });
  await guard('D06', '自动保存状态可见', async () => {
    const txt = await js(`(document.querySelector('.save-state')||{}).textContent || ''`);
    rec('D06', '自动保存状态可见', /已自动保存|保存中/.test(txt), txt, /已自动保存/.test(txt) ? '' : await shot('fail-D06.png'));
  });
  await guard('D07', 'Ctrl+N 打开覆盖式新建对话框，Esc 回到画布', async () => {
    const before = await js(`!!window.__asor`);
    await combo('n', 'KeyN');
    await sleep(900);
    const open = await js(`(() => { const d=document.querySelector('.modal[role="dialog"]'); return { hasStore: !!window.__asor, dlg: !!d, title: d? (d.innerText||'').slice(0,24) : '' }; })()`);
    await shot('probe-ctrl-n.png');
    await key('Escape', 'Escape');
    await sleep(600);
    const after = await js(`(() => ({ hasStore: !!window.__asor, dlg: !!document.querySelector('.modal[role="dialog"]') }))()`);
    const ok = before && open.hasStore && open.dlg && /新建原型/.test(open.title) && after.hasStore && !after.dlg;
    rec('D07', 'Ctrl+N 覆盖式新建，Esc 返回画布', ok, `弹窗=${open.dlg} 标题=${open.title.replace(/\s/g, ' ')} Esc后仍在编辑器=${after.hasStore} 弹窗关闭=${!after.dlg}`, ok ? '' : await shot('fail-D07.png'));
  });

  await shot('99-final.png');
  fs.writeFileSync(path.join(OUT, 'result-final.json'), JSON.stringify({ results, consoleErrors }, null, 2));
  const pass = results.filter((r) => r.ok).length;
  console.log(`\n=== 汇总 ${pass}/${results.length} 通过 ===`);
  console.log('控制台报错：', JSON.stringify(consoleErrors.slice(0, 12), null, 1));
  app.quit();
});
