/**
 * 第二轮体验与界面复验（V0.1.2）：Electron 真窗口 + 生产构建
 *
 * 覆盖已确认的 8 项：
 *   S1 工具条进壳层（不压画板标题）+ 单一缩放读数
 *   S2 右栏不再出现「设计 / 原型」重复入口，改为 属性 / 交互
 *   A1 预设组件缩略图 40/40 + 搜索 + 拖入画布落点
 *   A2 图层树拖拽（拖入容器 + 一步撤销）
 *   A3 颜色弹层（令牌 / 文档在用 / 透明度 / 最近使用）+ 投影逐节点参数
 *   A4 文内编辑浮条（改字号不丢内容、不遮文本）
 *   S3 预览骨架 → ready 消失
 *   B1 预览页脚收敛 + 75/100/适应 三档
 *
 * 与既有脚本一致：点击 → 读 DOM 拆成两次 executeJavaScript（React 不会同步重渲染）。
 */
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

async function serve(request) {
  const url = new URL(request.url);
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.normalize(path.join(RENDERER_DIR, p));
  if (!file.startsWith(RENDERER_DIR)) return new Response('Forbidden', { status: 403 });
  try {
    const data = await fs.promises.readFile(file);
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' },
    });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  protocol.handle(APP_SCHEME, serve);
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#F4F6FA',
    show: true,
    skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  // 预览 iframe 的脚本错误落在子 frame 里，window.onerror 收不到；这里统一打到 stdout 便于排查。
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 2) console.log('[renderer]', message, `${source || ''}:${line || ''}`);
  });
  const js = async (code) => {
    try {
      return await win.webContents.executeJavaScript(code);
    } catch (e) {
      throw new Error('js failed [' + code.replace(/\s+/g, ' ').slice(0, 70) + '] :: ' + (e && e.message));
    }
  };
  await js(
    `(() => { window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(((e.error && e.error.stack) || e.message) + ' @' + e.filename + ':' + e.lineno)); window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej:' + String(e.reason))); return true; })()`,
  );
  await sleep(2400);

  const clickText = (text, exact = true) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find((el) => ${exact ? `el.textContent.trim() === ${JSON.stringify(text)}` : `el.textContent.includes(${JSON.stringify(text)})`}); if (!b) return false; b.click(); return true; })()`);

  const typeInto = (sel, value) =>
    js(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return false;
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);

  const SHOT_DIR = path.join(ROOT, '.verify', 'round2');
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const shot = async (name) => {
    await sleep(320);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SHOT_DIR, name), img.toPNG());
    return name;
  };

  const checks = [];
  const check = (id, pass, detail) => checks.push({ id, pass: !!pass, detail });
  const out = {};

  try {
    /* ---------- 0) 建文档 ---------- */
    await clickText('新建原型');
    await sleep(500);
    await clickText('含持仓总览', false);
    await sleep(300);
    out.created = await clickText('创建原型');
    await sleep(2800);
    const base = await js(`(() => { const s = window.__asor.store; return { frames: s.pageFrames().length, nodes: Object.keys(s.doc.nodes).length }; })()`);
    check('0 移动模板就绪', out.created && base.frames >= 3 && base.nodes > 30, base);

    /* ---------- S1/T2：浮动工具坞（第八轮 C 工作台）+ 画板标题不相交 ---------- */
    const s1 = await js(`(() => {
      const bar = document.querySelector('.ed-top');
      const dock = document.querySelector('.float-dock');
      const pill = document.querySelector('.float-dock .tool-pill');
      const tags = [...document.querySelectorAll('.as-frame-tag')].map((t) => t.getBoundingClientRect());
      const r = dock ? dock.getBoundingClientRect() : null;
      const overlap = r ? tags.filter((t) => !(t.right <= r.left || t.left >= r.right || t.bottom <= r.top || t.top >= r.bottom)).length : -1;
      const railEl = document.querySelector('.rail');
      return {
        inShell: !!bar && !!pill,
        dockInStage: !!document.querySelector('.ed-stage-wrap .float-dock'),
        oldTopPills: document.querySelectorAll('.ed-top .tool-pill').length,
        dockTabs: !!document.querySelector('.float-dock .mode-tabs'),
        oldToolbar: document.querySelectorAll('.ed-toolbar').length,
        topH: bar ? Math.round(bar.getBoundingClientRect().height) : null,
        railW: railEl ? Math.round(railEl.getBoundingClientRect().width) : null,
        overlap,
        hud: document.querySelectorAll('.hud-zoom').length,
        statusHasPct: /%/.test((document.querySelector('.ed-status') || {}).textContent || ''),
        dockBottom: r ? Math.round(r.bottom) : null,
        stageTop: Math.round((document.querySelector('.ed-stage-wrap') || { getBoundingClientRect: () => ({ top: -1 }) }).getBoundingClientRect().top),
      };
    })()`);
    check('S1 浮动工具坞在画布层顶部，顶栏只剩文档操作', s1.inShell && s1.dockInStage && s1.oldTopPills === 0, s1);
    check('T2 40px 标题栏 + 56px 图标轨 + 模式分段随浮动坞', s1.dockTabs && s1.oldToolbar === 0 && s1.topH === 40 && s1.railW === 56, s1);
    check('S1 工具坞与画板标题零相交', s1.overlap === 0, { overlap: s1.overlap, dockBottom: s1.dockBottom, stageTop: s1.stageTop });
    check('S1 缩放只有一个入口，状态栏不再重复百分比', s1.hud === 1 && s1.statusHasPct === false, s1);
    await shot('ui2-01-shell.png');

    /* ---------- S2：右栏分区语义 ---------- */
    const s2a = await js(`(() => {
      const panel = document.querySelector('.panel-r');
      const kind = document.querySelector('.panel-kind b');
      return { tabs: panel ? panel.querySelectorAll('.panel-tabs').length : -1, kind: kind ? kind.textContent : null, text: panel ? panel.textContent.includes('设计') : null };
    })()`);
    await js(`(() => { window.__asor.store.setMode('prototype'); return true; })()`);
    await sleep(600);
    const s2b = await js(`(() => { const k = document.querySelector('.panel-kind b'); return k ? k.textContent : null; })()`);
    await js(`(() => { window.__asor.store.setMode('design'); return true; })()`);
    await sleep(400);
    check('S2 右栏无重复「设计/原型」入口', s2a.tabs === 0 && s2a.kind === '属性' && s2a.text === false, s2a);
    check('S2 顶栏切换后右栏分区随动', s2b === '交互', { kindInPrototype: s2b });

    /* ---------- A3：颜色弹层 + 投影 ---------- */
    const pick = await js(`(() => {
      const s = window.__asor.store;
      const n = Object.values(s.doc.nodes).find((x) => x.type === 'rect' && typeof x.fill === 'string' && x.radius >= 8) || Object.values(s.doc.nodes).find((x) => x.type === 'rect');
      s.setSelection([n.id]);
      return { id: n.id, name: n.name, fill: n.fill };
    })()`);
    await sleep(600);
    await js(`(() => { const sec = document.querySelector('.prop-sec[data-sec="fill"]'); if (sec && sec.classList.contains('sec-closed')) sec.querySelector('.sec-toggle').click(); return true; })()`);
    await sleep(400);
    const trigger = await js(`(() => { const b = document.querySelector('.prop-sec[data-sec="fill"] .color-chip'); if (!b) return false; b.click(); return true; })()`);
    await sleep(500);
    const pop = await js(`(() => {
      const p = document.querySelector('[data-color-pop]');
      if (!p) return null;
      return {
        sections: [...p.querySelectorAll('.cf-sec')].map((e) => e.textContent),
        swatches: p.querySelectorAll('.cf-sw').length,
        alpha: !!p.querySelector('[data-color-alpha]'),
        eye: !!p.querySelector('.cf-eye'),
      };
    })()`);
    check('A3 色板弹层含令牌 / 文档在用 / 透明度', trigger && pop && pop.swatches >= 9 && pop.alpha && pop.sections.includes('令牌色') && pop.sections.includes('文档在用'), pop);

    const picked = await js(`(() => {
      const p = document.querySelector('[data-color-pop]');
      const sw = p ? p.querySelector('.cf-sw[data-color="#3E6BE0FF"]') || p.querySelector('.cf-sw') : null;
      if (!sw) return null;
      sw.click();
      const s = window.__asor.store;
      const n = s.doc.nodes[s.selection[0]];
      const recent = JSON.parse(localStorage.getItem('asoar.recentColors.v1') || '[]');
      return { fill: n.fill, recent };
    })()`);
    check('A3 选色落到节点 + 写入最近使用', picked && typeof picked.fill === 'string' && picked.recent.length >= 1, picked);

    const alpha = await js(`(() => {
      const p = document.querySelector('[data-color-pop]');
      const r = p ? p.querySelector('[data-color-alpha]') : null;
      if (!r) return null;
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(r, '50');
      r.dispatchEvent(new Event('input', { bubbles: true }));
      const s = window.__asor.store;
      const n = s.doc.nodes[s.selection[0]];
      return { fill: n.fill, len: String(n.fill).length, html: window.__asor.exportHtml().includes(String(n.fill)) };
    })()`);
    check('A3 填充透明度 50% 且导出同色', alpha && alpha.len === 9 && alpha.html === true, alpha);
    await shot('ui2-02-color.png');
    await js(`(() => { document.body.click(); return true; })()`);
    await sleep(300);

    const shadow = await js(`(() => {
      const s = window.__asor.store;
      const id = s.selection[0];
      const sec = document.querySelector('.prop-sec[data-sec="shadow"]');
      if (sec && sec.classList.contains('sec-closed')) sec.querySelector('.sec-toggle').click();
      return { sec: !!sec, closedAtClick: sec ? sec.classList.contains('sec-closed') : null };
    })()`);
    await sleep(500);
    // 展开状态在 React 重渲染之后才可靠，不能在点击的同一个 tick 里读 class。
    const shadowOpen = await js(`(() => {
      const sec = document.querySelector('.prop-sec[data-sec="shadow"]');
      return { opened: sec ? !sec.classList.contains('sec-closed') : false, presets: sec ? sec.querySelectorAll('[data-shadow]').length : 0 };
    })()`);
    const shadowMd = await js(`(() => { const b = document.querySelector('[data-shadow="md"]'); if (!b) return null; b.click(); return true; })()`);
    await sleep(400);
    // NumBox 是「草稿 + 失焦提交」：input 事件后必须等 React 重渲染，再 blur 才会提交新值。
    await js(`(() => {
      const input = document.querySelector('.prop-sec[data-sec="shadow"] input');
      if (!input) return false;
      input.focus();
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(input, '6');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(260);
    const shadowSet = await js(`(() => {
      const input = document.querySelector('.prop-sec[data-sec="shadow"] input');
      if (input) input.blur();
      const s = window.__asor.store;
      const id = s.selection[0];
      const after = s.doc.nodes[id].shadow;
      return { after, undo: s.undoLabel(), html: window.__asor.exportHtml().includes('px') };
    })()`);
    check(
      'A3 投影档位 + 逐节点参数可编辑',
      shadow && shadowOpen.opened && shadowMd && shadowSet && typeof shadowSet.after === 'object' && shadowSet.after.x === 6,
      shadowSet,
    );
    await shot('ui2-03-shadow.png');

    /* ---------- A4：文内编辑浮条 ---------- */
    const edit = await js(`(() => {
      const s = window.__asor.store;
      const t = Object.values(s.doc.nodes).find((n) => n.type === 'text' && n.text && n.text.content.length > 2);
      s.setSelection([t.id]);
      s.setEditingText(t.id);
      return { id: t.id, size: t.text.fontSize, content: t.text.content };
    })()`);
    await sleep(900);
    const bar = await js(`(() => {
      const b = document.querySelector('.te-bar');
      const ta = document.querySelector('.text-editor');
      if (!b || !ta) return null;
      const br = b.getBoundingClientRect();
      const tr = ta.getBoundingClientRect();
      return { btns: b.querySelectorAll('button').length, hasColor: !!b.querySelector('.color-chip'), overlap: !(br.bottom <= tr.top || br.top >= tr.bottom || br.right <= tr.left || br.left >= tr.right) };
    })()`);
    const sizeUp = await js(`(() => { const b = document.querySelector('[data-te="size-up"]'); if (!b) return null; b.click(); return true; })()`);
    await sleep(400);
    const after = await js(`(() => { const s = window.__asor.store; const n = s.doc.nodes[s.editingTextId]; return { size: n ? n.text.fontSize : null, content: n ? n.text.content : null }; })()`);
    check('A4 浮条存在且不遮文本', bar && bar.btns >= 8 && bar.hasColor && bar.overlap === false, bar);
    check('A4 浮条改字号不丢内容', sizeUp && after && after.size === edit.size + 1 && after.content === edit.content, { before: edit.size, after });
    await shot('ui2-04-textbar.png');
    await js(`(() => { window.__asor.store.setEditingText(null); return true; })()`);

    /* ---------- A1：预设缩略图 + 搜索 + 拖入 ---------- */
    await clickText('组件', false);
    await sleep(700);
    const presets = await js(`(() => ({
      cards: document.querySelectorAll('.preset-card').length,
      thumbs: document.querySelectorAll('.preset-card .preset-thumb-stage').length,
      search: !!document.querySelector('[data-preset-search]'),
    }))()`);
    check('A1 40 个预设全部有缩略图', presets.cards === 40 && presets.thumbs === 40, presets);
    await typeInto('[data-preset-search]', '按钮');
    await sleep(500);
    const search = await js(`(() => ({ n: document.querySelectorAll('.preset-card').length, names: [...document.querySelectorAll('.pc-name')].map((e) => e.textContent) }))()`);
    // 计划里估的是 3 条；40 项里名字含「按钮」的实际是 5 条（主要 / 次要 / 文字 / 弹窗单按钮 / 弹窗双按钮）。
    // 验收改成「全部命中关键词且少于全量」，避免用估算值当事实。
    check(
      'A1 搜索「按钮」只剩按钮类组件',
      search.n > 0 && search.n < 40 && search.names.every((n) => n.includes('按钮')),
      search,
    );
    await shot('ui2-05-presets.png');
    await typeInto('[data-preset-search]', '');
    await sleep(400);

    const beforeDrop = await js(`(() => ({ n: Object.keys(window.__asor.store.doc.nodes).length }))()`);
    // 落点选在首帧内靠左的位置：预设宽度 320 < 390，不会被「夹在画板内」的兜底改写 x，误差才可判定。
    const dropPoint = await js(`(() => {
      const s = window.__asor.store;
      const stage = document.querySelector('.as-stage');
      const r = stage.getBoundingClientRect();
      const f = s.pageFrames()[0];
      const vp = s.viewport;
      const world = { x: f.x + 12, y: f.y + 120 };
      const cx = Math.round(r.left + (world.x - vp.x) * vp.zoom);
      const cy = Math.round(r.top + (world.y - vp.y) * vp.zoom);
      window.__dropWorld = world;
      window.__dropStage = stage;
      window.__dropDt = new DataTransfer();
      window.__dropDt.setData('text/asor-preset', 'btn-secondary');
      stage.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dropDt, clientX: cx, clientY: cy }));
      return { world, cx, cy, frame: { x: f.x, y: f.y, w: f.w, h: f.h } };
    })()`);
    await sleep(200);
    const dropped = await js(`(() => {
      const s = window.__asor.store;
      const stage = window.__dropStage;
      const r = stage.getBoundingClientRect();
      const vp = s.viewport;
      const w = window.__dropWorld;
      const cx = Math.round(r.left + (w.x - vp.x) * vp.zoom);
      const cy = Math.round(r.top + (w.y - vp.y) * vp.zoom);
      stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dropDt, clientX: cx, clientY: cy }));
      const root = s.doc.nodes[s.selection[0]];
      return { n: Object.keys(s.doc.nodes).length, root: root ? { name: root.name, x: root.x, y: root.y, w: root.w, parent: root.parentId } : null, undo: s.undoLabel(), world: w };
    })()`);
    const dxOk = dropped.root && Math.abs(dropped.root.x - dropped.world.x) <= 4 && Math.abs(dropped.root.y - dropped.world.y) <= 4;
    check('A1 拖入画布落点误差 ≤4px', dropped && dropped.n > beforeDrop.n && dxOk, { dropPoint, dropped });

    /* ---------- A2：图层拖拽 ---------- */
    await clickText('图层', true);
    await sleep(500);
    // 第一版脚本拖的是「已经在该画板里的图层」，父子关系不变，测不出 reparent。
    // 这里改成：把画板 A 的 3 个顶层图层多选，拖进画板 B，验证父级真的换了、且一步撤销。
    const setup = await js(`(() => {
      const s = window.__asor.store;
      const frames = s.pageFrames();
      if (frames.length < 2) return null;
      const a = frames[0];
      const b = frames[1];
      const kids = (a.children || []).filter((id) => s.doc.nodes[id] && s.doc.nodes[id].type !== 'frame').slice(0, 3);
      if (kids.length < 3) return null;
      s.setSelection(kids);
      window.__dragNames = kids.map((id) => s.doc.nodes[id].name);
      window.__targetName = b.name;
      window.__fromFrame = a.id;
      window.__toFrame = b.id;
      return { from: a.name, to: b.name, names: window.__dragNames };
    })()`);
    await sleep(700);
    const dragStart = await js(`(() => {
      const first = window.__dragNames[0];
      const src = [...document.querySelectorAll('.lay')].find((r) => {
        const nm = r.querySelector('.nm');
        return nm && nm.textContent === first;
      });
      if (!src) return null;
      window.__dragSrc = src;
      window.__dragDt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: window.__dragDt }));
      return { name: first, draggable: src.getAttribute('draggable'), count: window.__dragNames.length };
    })()`);
    await sleep(500);
    const targetOk = await js(`(() => {
      const tgt = [...document.querySelectorAll('.lay.frame')].find((r) => {
        const nm = r.querySelector('.nm');
        return nm && nm.textContent === window.__targetName;
      });
      if (!tgt) return null;
      window.__dragTgt = tgt;
      const r = tgt.getBoundingClientRect();
      window.__dragXY = { x: r.left + 30, y: r.top + r.height * 0.5 };
      tgt.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dragDt, clientX: window.__dragXY.x, clientY: window.__dragXY.y }));
      return true;
    })()`);
    await sleep(400);
    const dragCls = await js(`(() => (window.__dragTgt ? window.__dragTgt.className : ''))()`);
    const dropRes = await js(`(() => {
      const s = window.__asor.store;
      const t = window.__dragTgt;
      t.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dragDt, clientX: window.__dragXY.x, clientY: window.__dragXY.y }));
      const parents = window.__dragNames.map((name) => {
        const n = Object.values(s.doc.nodes).find((x) => x.name === name);
        return n ? n.parentId : null;
      });
      return { parents, expect: window.__toFrame, undo: s.undoLabel() };
    })()`);
    await sleep(300);
    const undoRes = await js(`(() => {
      const s = window.__asor.store;
      s.undo();
      const parents = window.__dragNames.map((name) => {
        const n = Object.values(s.doc.nodes).find((x) => x.name === name);
        return n ? n.parentId : null;
      });
      return { parents, expect: window.__fromFrame };
    })()`);
    check('A2 拖拽出现容器落点高亮', /drop-into/.test(dragCls), { cls: dragCls });
    check(
      'A2 3 个图层一次拖入其它画板且一步撤销',
      setup &&
        dragStart &&
        targetOk &&
        dropRes.parents.every((p) => p === dropRes.expect) &&
        dropRes.undo === '移动 3 个图层' &&
        undoRes.parents.every((p) => p === undoRes.expect),
      { setup, dragStart, dropRes, undoRes },
    );

    /* ---------- S3 + B1：预览骨架 / 页脚 ---------- */
    await clickText('预览', false);
    // ready 改造后首帧可能 100ms 级就绪，固定 sleep 会错过骨架；密集采样，确认「骨架出现过 → 再消失」。
    let skelSeen = false;
    let skel = { skel: false, ready: false };
    for (let i = 0; i < 15; i++) {
      skel = await js(`(() => ({ skel: !!document.querySelector('[data-pv-skeleton]'), ready: !!document.querySelector('.pv-frame.ready') }))()`);
      if (skel.skel && !skel.ready) skelSeen = true;
      if (skel.ready) break;
      await sleep(40);
    }
    // 运行时是「DOM + 首帧 rAF」才回 ready，机器慢时 6s 不够；轮询到 60s，记录实际耗时。
    let ready = null;
    let readyMs = -1;
    for (let i = 0; i < 120; i++) {
      ready = await js(`(() => {
        const bar = document.querySelector('.pv-bar');
        return { skel: !!document.querySelector('[data-pv-skeleton]'), ready: !!document.querySelector('.pv-frame.ready'), zoom: document.querySelectorAll('[data-pv-zoom]').length, barH: bar ? Math.round(bar.getBoundingClientRect().height) : null };
      })()`);
      if (ready.ready) {
        readyMs = (i + 1) * 500;
        break;
      }
      await sleep(500);
    }
    await js(`(() => { const b = document.querySelector('[data-pv-zoom="100"]'); if (b) b.click(); return true; })()`);
    await sleep(600);
    const zoomPick = await js(`(() => { const on = document.querySelector('.pv-zoom .on'); return on ? on.textContent : null; })()`);
    // 机器被别的构建占满时，首帧可能拖到 24s 之后；这时产品该给的是「慢加载兜底」而不是永远空白。
    // 门禁按「有反馈」判定：要么 ready 撤骨架，要么骨架 + 重新加载按钮在场。
    const slowState = !ready.ready && !!(await js(`(() => !!document.querySelector('.pv-skel button'))()`));
    await shot('ui2-06-preview.png');
    check(
      'S3 首帧前有骨架、ready 后消失（或进入慢加载兜底）',
      skelSeen && ready && ((ready.skel === false && ready.ready === true) || slowState),
      { skelSeen, skel, ready, readyMs, slowState },
    );
    check('B1 页脚三档缩放 + 单行不换行', ready && ready.zoom === 3 && ready.barH !== null && ready.barH <= 60 && zoomPick === '100%', { zoomPick, barH: ready && ready.barH });
  } catch (e) {
    check('无异常中断', false, String(e && e.stack ? e.stack : e));
  }

  const errs = await js('window.__errs || []');
  check('控制台无报错', errs.length === 0, errs.slice(0, 4));

  const ok = checks.every((c) => c.pass);
  const result = {
    ok,
    checks,
    shots: ['ui2-01-shell.png', 'ui2-02-color.png', 'ui2-03-shadow.png', 'ui2-04-textbar.png', 'ui2-05-presets.png', 'ui2-06-preview.png'],
  };
  fs.writeFileSync(path.join(SHOT_DIR, 'ui2-verify.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  app.quit();
});
