/**
 * 第二十五轮验收（二）：真实 Chromium（Electron）里跑运行时断言
 * 覆盖 R1–R9。探针由 scripts/verify-r25.mjs 生成在 .verify/r25/exp/。
 *
 * 运行：node scripts/start-electron.mjs --app scripts/verify-r25-run.cjs --no-sandbox
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

app.disableHardwareAcceleration();
const DIR = path.join(process.cwd(), '.verify', 'r25', 'exp');
const M = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('ok   ' + msg); }
  else { fail++; console.log('FAIL ' + msg + (extra !== undefined ? '  :: ' + JSON.stringify(extra) : '')); }
}

let win;
const js = (code) => win.webContents.executeJavaScript(code, true);
const load = async (name, waitMs = 550) => { await win.loadFile(path.join(DIR, name)); await sleep(waitMs); };
const q = (nid) => `document.querySelector('[data-nid="${nid}"]')`;
const visOf = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; return el.checkVisibility ? el.checkVisibility() : (getComputedStyle(el).display !== 'none'); })()`);
async function clickExpr(expr) {
  return js(`(() => {
    const el = ${expr};
    if (!el) return { ok: false, why: 'no-el' };
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return { ok: false, why: 'zero-rect' };
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, view: window }));
    return { ok: true, cx: Math.round(cx), cy: Math.round(cy) };
  })()`);
}
const clickNid = (nid) => clickExpr(q(nid));

/* ============================ R1 / R2 / R3 ============================ */
async function caseCascade() {
  const C = M.cascade;
  await load('cascade.html');
  const all = [...C.leaves, C.ctl];
  const visAll = async () => Promise.all(all.map((id) => visOf(`[data-nid="${id}"]`)));
  const phOk = () => js(`Array.from(document.querySelectorAll('[data-ctl-ph]')).every(e => getComputedStyle(e).display === 'none')`);

  ok((await visAll()).every((v) => v === true), 'R1 初始：组 G 的 4 个叶子 + 控件根都可见');
  ok(await phOk(), 'R2 初始：控件占位层 [data-ctl-ph] 保持隐藏');

  await clickNid(C.b_hide);
  ok((await visAll()).every((v) => v === false), 'R1 对组根 hide → 4 个叶子 + 控件根全部隐藏（级联）', await visAll());
  ok(await phOk(), 'R2 hide 组根不会把控件占位层泄漏出来');

  await clickNid(C.b_show);
  ok((await visAll()).every((v) => v === true), 'R1 对组根 show → 全部恢复可见', await visAll());
  ok(await phOk(), 'R2 show 组根后占位层仍隐藏');

  await clickNid(C.b_toggle);
  ok((await visAll()).every((v) => v === false), 'R1 对组根 toggle（1）→ 全隐藏', await visAll());
  await clickNid(C.b_toggle);
  ok((await visAll()).every((v) => v === true), 'R1 对组根 toggle（2）→ 全恢复', await visAll());

  // 面板根（R1/R2：data-nid 在 .asr-panel 上）
  const psel = `.asr-panel[data-nid="${C.panel}"]`;
  ok((await visOf(psel)) === true, 'R1/R2 面板根初始可见');
  await clickNid(C.b_phide);
  ok((await visOf(psel)) === false, 'R1 hide 面板根 → 整个面板隐藏');
  await clickNid(C.b_pshow);
  ok((await visOf(psel)) === true, 'R1 show 面板根 → 恢复');

  // 直接 hide 控件根（R2）
  const csel = `.asr-ctl[data-nid="${C.ctl}"]`;
  ok((await visOf(csel)) === true, 'R2 控件根 .asr-ctl 初始可见');
  await clickNid(C.b_chide);
  ok((await visOf(csel)) === false, 'R2 hide 控件根 → .asr-ctl 隐藏');
  ok(await phOk(), 'R2 hide 控件根后占位层不泄漏');
  await clickNid(C.b_cshow);
  ok((await visOf(csel)) === true, 'R2 show 控件根 → 恢复');

  // R3：层序（DOM 顺序静态已验，这里用真实命中再验一次）
  const hitMask = await js(`(() => { const el = ${q(C.mask)}; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const n = h && h.closest ? h.closest('[data-nid]') : null; return n ? n.getAttribute('data-nid') : (h ? h.tagName : null); })()`);
  ok(hitMask === C.mask, 'R3 后画的遮罩 M 压在先画的控件 C2 之上（命中的是 M）', hitMask);
  const hitOver = await js(`(() => { const el = ${q(C.overCtl)}; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const a = h && h.closest ? h.closest('.asr-ctl') : null; return a ? a.getAttribute('data-nid') : (h ? h.tagName : null); })()`);
  ok(hitOver === C.overCtl, 'R3 后画的控件 C3 压在先画的遮罩 M2 之上（命中的是 C3 控件层）', hitOver);
}

/* ============================ R4 转场 + fixed 层 ============================ */
async function caseTransition() {
  const T = M.transition;
  await load('transition.html', 700);
  const onFrames = () => js(`Array.from(document.querySelectorAll('.asr-frame.on')).map(f => ({ id: f.getAttribute('data-id'), cls: f.className }))`);
  let st = await js(`(() => { const f = document.querySelector('.asr-frame.on'); return f ? f.getAttribute('data-id') : null; })()`);
  ok(st === T.f1, 'R4 起始在场帧 = f1', st);

  await clickNid(T.b_go);
  await sleep(90);
  const mid = await onFrames();
  ok(mid.some((f) => f.id === T.f2 && /(^|\s)t-in-flat(\s|$)/.test(f.cls)), 'R4 目标帧含固定层 → 以 t-in-flat 播出入场动画', mid);
  await sleep(700);
  const after = await js(`(() => {
    const on = Array.from(document.querySelectorAll('.asr-frame.on')).map(f => ({ id: f.getAttribute('data-id'), cls: f.className }));
    const fl = document.querySelector('.asr-float[data-fid="${T.float}"]');
    if (!fl) return { on, missingFloat: true };
    const r = fl.getBoundingClientRect(); const cs = getComputedStyle(fl);
    const de = document.documentElement; return { on, pos: cs.position, vis: fl.checkVisibility ? fl.checkVisibility() : null, cx: r.left + r.width / 2, cy: r.top + r.height / 2, vw: de.clientWidth, vh: de.clientHeight };
  })()`);
  ok(after.on.length === 1 && after.on[0].id === T.f2, 'R4 转场结束后只剩 f2 在场', after.on);
  ok(!/(^|\s)t-in(\s|$)|(^|\s)t-in-flat(\s|$)|(^|\s)t-out(\s|$)/.test(after.on[0].cls || ''), 'R4 动画结束摘掉 t-in / t-in-flat（不再留 identity transform）', after.on[0].cls);
  ok(after.pos === 'fixed' && after.vis === true, 'R4 固定浮层 position:fixed 且可见', { pos: after.pos, vis: after.vis });
  ok(Math.abs(after.cx - after.vw / 2) <= 2 && Math.abs(after.cy - after.vh / 2) <= 2,
    `R4 固定浮层转场后仍视口居中（${Math.round(after.cx)},${Math.round(after.cy)} vs ${after.vw / 2},${after.vh / 2}）`);

  // 返回：旧帧含 fixed 层 → 不做位移出场（保持 on、无 t-out），到点再收
  await clickNid(T.b_back);
  await sleep(100);
  const leaving = await js(`(() => { const f2 = document.querySelector('.asr-frame[data-id="${T.f2}"]'); return { on: f2.classList.contains('on'), tout: f2.classList.contains('t-out'), cls: f2.className }; })()`);
  ok(leaving.on && !leaving.tout, 'R4 旧帧含 fixed 层：slide-out 时不做位移出场（保持 on、无 t-out）', leaving);
  await sleep(650);
  const back = await onFrames();
  ok(back.length === 1 && back[0].id === T.f1, 'R4 返回第一页后 f2 已收场', back);
}

/* ============================ R5 页面模式悬浮面板对齐 ============================ */
async function casePin() {
  const P = M.pin;
  await load('pin.html', 750);
  const measure = () => js(`(() => {
    const f = document.querySelector('.asr-frame.on');
    const body = f ? f.querySelector('.asr-page-body') : null;
    const p = document.querySelector('.asr-panel[data-pinpanel="1"]');
    if (!body || !p) return null;
    const b = body.getBoundingClientRect(), r = p.getBoundingClientRect();
    const de = document.documentElement; return { bodyLeft: Math.round(b.left * 10) / 10, panelLeft: Math.round(r.left * 10) / 10, leftStyle: p.style.left, bottom: Math.round(r.bottom * 10) / 10, vh: de.clientHeight, vw: de.clientWidth };
  })()`);
  const m1 = await measure();
  ok(!!m1 && Math.abs(m1.panelLeft - (m1.bodyLeft + P.expectLeft)) <= 1, `R5 视口 1680：面板横向对齐内容块（body.left ${m1 && m1.bodyLeft} + ${P.expectLeft} = ${m1 && m1.bodyLeft + P.expectLeft}，实际 ${m1 && m1.panelLeft}）`, m1);
  ok(!!m1 && Math.abs(m1.bottom - (m1.vh - P.margin)) <= 1, `R5 面板贴底（vh ${m1 && m1.vh} - ${P.margin} = ${m1 && m1.vh - P.margin}，实际 bottom ${m1 && m1.bottom}）`, m1);

  await js(`window.scrollTo(0, 500); true`);
  await sleep(220);
  const m2 = await measure();
  ok(!!m2 && Math.abs(m2.panelLeft - (m2.bodyLeft + P.expectLeft)) <= 1, 'R5 页面滚动后仍对齐内容块', m2);

  win.setContentSize(1000, 800);
  await sleep(400);
  const m3 = await measure();
  ok(!!m3 && Math.abs(m3.panelLeft - (m3.bodyLeft + P.expectLeft)) <= 1, `R5 视口变窄到 1000（内容块居中左移）后仍对齐（body.left ${m3 && m3.bodyLeft}，面板 left ${m3 && m3.panelLeft}）`, m3);
  win.setContentSize(1680, 1000);
  await sleep(250);
}

/* ============================ R6 表格翻页 + 排序，R7 行内动作上下文 ============================ */
async function caseTable() {
  const T = M.table;
  await load('table.html', 750);
  const info = () => js(`(() => {
    const tbl = document.querySelector('.asr-tbl');
    if (!tbl) return null;
    const trs = Array.from(tbl.querySelectorAll('tbody tr')).filter(r => r.getAttribute('data-empty') !== '1');
    const vis = trs.filter(r => getComputedStyle(r).display !== 'none');
    const cells = (r) => Array.from(r.querySelectorAll('td')).map(td => td.textContent.trim());
    const nx = tbl.querySelector('.asr-pgb[data-pp="next"]');
    return { pg: tbl.getAttribute('data-pg'), pgc: tbl.getAttribute('data-pgc'), total: trs.length, visible: vis.map(cells), vn: vis.length, nextDis: nx ? nx.disabled : null, pgb: tbl.querySelectorAll('.asr-pgb').length };
  })()`);
  const r0 = await info();
  ok(!!r0 && r0.total === 24 && r0.vn === 10 && r0.pg === '0' && r0.pgc === '3', 'R6 首屏：24 行分 3 页，只显示第 1 页 10 行', r0 && { total: r0.total, vn: r0.vn, pg: r0.pg, pgc: r0.pgc });
  ok(!!r0 && r0.visible[0][1] === '产品1' && r0.visible[9][1] === '产品10', 'R6 第 1 页 = 产品1..产品10', r0 && r0.visible[0]);

  ok((await clickExpr(`document.querySelector('.asr-tbl .asr-pgb[data-pp="next"]')`)).ok, 'R6 点「下一页」可命中');
  await sleep(120);
  const r1 = await info();
  ok(r1.pg === '1' && r1.visible[0][1] === '产品11' && r1.visible[9][1] === '产品20', 'R6 下一页 → 第 2 页 = 产品11..产品20', { pg: r1.pg, first: r1.visible[0] });

  await clickExpr(`document.querySelector('.asr-tbl .asr-pgb[data-pp="2"]')`);
  await sleep(120);
  const r2 = await info();
  ok(r2.pg === '2' && r2.vn === 4 && r2.visible[0][1] === '产品21' && r2.visible[3][1] === '产品24' && r2.nextDis === true,
    'R6 点页码 3 → 末页 4 行（产品21..24）且「下一页」禁用', { pg: r2.pg, vn: r2.vn, nextDis: r2.nextDis });

  await clickExpr(`document.querySelector('.asr-tbl .asr-pgb[data-pp="prev"]')`);
  await sleep(120);
  const r3 = await info();
  ok(r3.pg === '1' && r3.visible[0][1] === '产品11', 'R6 点「上一页」→ 回到第 2 页', { pg: r3.pg });

  // 排序：金额列（col 3）升序 / 降序
  const minAmt = Math.min(...T.amounts), maxAmt = Math.max(...T.amounts);
  const nums = () => js(`(() => { const tbl = document.querySelector('.asr-tbl'); const rs = Array.from(tbl.querySelectorAll('tbody tr')).filter(r => r.getAttribute('data-empty') !== '1'); const amt = (r) => Number(r.querySelectorAll('td')[3].textContent.replace(/[,\\s¥￥]/g, '')); return { all: rs.map(amt), vis: rs.filter(r => getComputedStyle(r).display !== 'none').map(amt), sortd: tbl.getAttribute('data-sortd'), sortc: tbl.getAttribute('data-sortc'), pg: tbl.getAttribute('data-pg'), sd: (tbl.querySelector('th[data-sort="3"]') || { getAttribute: () => null }).getAttribute('data-sd') }; })()`);
  await clickExpr(`document.querySelector('.asr-tbl th[data-sort="3"]')`);
  await sleep(150);
  const s1 = await nums();
  ok(s1.sortc === '3' && s1.sortd === 'asc' && s1.pg === '0' && s1.sd === 'asc' && s1.all.every((v, i) => i === 0 || s1.all[i - 1] <= v),
    'R6 点表头金额列 → 全 24 行升序、回到第 1 页、表头标记 asc', { sortc: s1.sortc, sortd: s1.sortd, pg: s1.pg, sd: s1.sd, head: s1.all.slice(0, 4) });
  ok(s1.vis[0] === minAmt && s1.vis.length === 10, `R6 升序第 1 页首行 = 最小金额 ${minAmt}，仍 10 行`, s1.vis[0]);

  await clickExpr(`document.querySelector('.asr-tbl th[data-sort="3"]')`);
  await sleep(150);
  const s2 = await nums();
  ok(s2.sortd === 'desc' && s2.vis[0] === maxAmt && s2.all.every((v, i) => i === 0 || s2.all[i - 1] >= v), `R6 再点一次 → 降序，首行 = 最大金额 ${maxAmt}`, { sortd: s2.sortd, first: s2.vis[0] });

  // R7：点当前可见首行的「删除」动作
  const rowCtx = await js(`(() => { const tbl = document.querySelector('.asr-tbl'); const r = Array.from(tbl.querySelectorAll('tbody tr')).find(r => r.getAttribute('data-empty') !== '1' && getComputedStyle(r).display !== 'none'); if (!r) return null; const a = r.querySelector('.asr-tact'); if (!a) return null; const rr = a.getBoundingClientRect(); return { name: r.querySelectorAll('td')[1].textContent.trim(), w: rr.width, h: rr.height }; })()`);
  ok(!!rowCtx && rowCtx.w > 0, 'R7 行内动作「删除」链接可见', rowCtx);
  await clickExpr(`(() => { const tbl = document.querySelector('.asr-tbl'); const r = Array.from(tbl.querySelectorAll('tbody tr')).find(r => r.getAttribute('data-empty') !== '1' && getComputedStyle(r).display !== 'none'); return r.querySelector('.asr-tact'); })()`);
  await sleep(220);
  const prompt = await js(`(() => { const el = document.querySelector('[data-nid="${T.textNode}"]'); return el ? el.textContent : null; })()`);
  ok(rowCtx && prompt === '删除「' + rowCtx.name + '」？', `R7 行内动作带当前行上下文：提示 =「${rowCtx && rowCtx.name}」`, prompt);
}

/* ============================ R8 下拉多选 + 可搜索 ============================ */
async function caseSelect() {
  const S = M.select;
  const read = () => js(`window.__asrReadValue(${JSON.stringify(S.control)})`);
  const setInput = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await load('select.html', 650);
  ok(await js(`document.querySelectorAll('[data-mc="1"]').length === 1 && !!document.querySelector('[data-mc="1"] [data-mc-trig]')`), 'R8 多选下拉导出为 .asr-mc（含 data-mc-trig）');
  const v0 = await js(`(() => ({ read: window.__asrReadValue(${JSON.stringify(S.control)}), trig: document.querySelector('[data-mc-trig]').value }))()`);
  ok(v0.read === 'a,b', `R8 初值 = "a,b"（读值总线读到 "${v0.read}"）`, v0);
  ok(/创设说明书/.test(v0.trig) && /投资风险说明书/.test(v0.trig), 'R8 触发器回显已选标签', v0.trig);

  await clickExpr(`document.querySelector('[data-mc-trig]')`);
  await sleep(100);
  const pop = await js(`(() => { const p = document.querySelector('[data-mc-pop]'); return { display: getComputedStyle(p).display, opts: p.querySelectorAll('.asr-mc-opt').length }; })()`);
  ok(pop.display !== 'none' && pop.opts === 4, 'R8 点触发器展开 4 个选项', pop);

  await setInput('[data-mc-q]', '风险');
  await sleep(90);
  const filt = await js(`Array.from(document.querySelectorAll('[data-mc-pop] .asr-mc-opt')).map(o => ({ lab: o.textContent.trim(), vis: getComputedStyle(o).display !== 'none' }))`);
  ok(filt.filter((o) => o.vis).length === 2 && filt.filter((o) => o.vis).every((o) => /风险/.test(o.lab)), 'R8 搜索「风险」只剩 2 项（投资风险说明书 / 风险揭示书）', filt);

  await setInput('[data-mc-q]', '');
  await sleep(80);
  const visAfterClear = await js(`Array.from(document.querySelectorAll('[data-mc-pop] .asr-mc-opt')).filter(o => getComputedStyle(o).display !== 'none').length`);
  ok(visAfterClear === 4, 'R8 清空关键字恢复 4 项', visAfterClear);

  // 勾选 c（存续公告）
  await js(`(() => { const chk = document.querySelector('[data-mc-chk][value="c"]'); chk.checked = true; chk.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(90);
  const v1 = await js(`(() => ({ read: window.__asrReadValue(${JSON.stringify(S.control)}), trig: document.querySelector('[data-mc-trig]').value }))()`);
  ok(v1.read === 'a,b,c', `R8 勾选「存续公告」→ 值 "a,b,c"（实际 "${v1.read}"）`, v1);
  ok(/存续公告/.test(v1.trig) && /创设说明书/.test(v1.trig), 'R8 触发器回显同步更新', v1.trig);

  // 取消 a（创设说明书）
  await js(`(() => { const chk = document.querySelector('[data-mc-chk][value="a"]'); chk.checked = false; chk.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(90);
  const v2 = await read();
  ok(v2 === 'b,c', `R8 取消「创设说明书」→ 值 "b,c"（实际 "${v2}"）`);

  await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true })); true`);
  await sleep(90);
  const closed = await js(`getComputedStyle(document.querySelector('[data-mc-pop]')).display`);
  ok(closed === 'none', 'R8 Esc 收起展开层', closed);
}

/* ============================ R9 容器独立滚动 ============================ */
async function caseScroll() {
  const S = M.scroll;
  await load('scroll.html', 600);
  const sc0 = await js(`(() => { const b = document.querySelector('[data-scrollbox="1"]'); if (!b) return null; const cs = getComputedStyle(b); return { nid: b.getAttribute('data-nid'), ovY: cs.overflowY, sh: b.scrollHeight, ch: b.clientHeight }; })()`);
  ok(!!sc0 && sc0.nid === S.box && (sc0.ovY === 'auto' || sc0.ovY === 'scroll'), 'R9 带 scroll 的组导出为独立滚动盒（overflow-y:auto）', sc0);
  ok(!!sc0 && sc0.sh > sc0.ch + 80, `R9 内容溢出可滚（scrollHeight ${sc0 && sc0.sh} > clientHeight ${sc0 && sc0.ch}）`, sc0);
  const sc1 = await js(`(() => {
    const b = document.querySelector('[data-scrollbox="1"]');
    const kid = b.querySelector('[data-nid]');
    const top0 = kid.getBoundingClientRect().top;
    b.scrollTop = 100;
    return { st: b.scrollTop, top0, top1: kid.getBoundingClientRect().top };
  })()`);
  await sleep(100);
  const stAfter = await js(`document.querySelector('[data-scrollbox="1"]').scrollTop`);
  ok(Math.abs(sc1.st - 100) <= 1 && Math.abs(stAfter - 100) <= 1 && Math.abs((sc1.top0 - sc1.top1) - 100) <= 2, 'R9 容器内滚动生效（scrollTop=100，子层跟着上移 100px，页面不动）', { top0: sc1.top0, top1: sc1.top1, st: stAfter, pageY: await js('window.scrollY') });
}

app.whenReady().then(async () => {
  win = new BrowserWindow({ width: 1680, height: 1000, show: false, useContentSize: true, webPreferences: { contextIsolation: true, backgroundThrottling: false } });
  try {
    await caseCascade();
    await caseTransition();
    await casePin();
    await caseTable();
    await caseSelect();
    await caseScroll();
  } catch (e) {
    fail++;
    console.log('FAIL 运行异常 :: ' + (e && e.stack || e));
  }
  console.log(`\nverify-r25 运行时：${fail ? `FAIL ${fail} 项` : '全部通过'}（ok ${pass}）`);
  app.exit(fail ? 1 : 0);
});