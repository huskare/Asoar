/**
 * 第二十五轮验收（一）：运行时探针生成 + CLI 侧检查
 *
 * 产物（.verify/r25/exp/）：
 *   cascade.html / transition.html / pin.html / table.html / select.html / scroll.html  —— 供 verify-r25-run.cjs 在真实 Chromium 里断言
 *   manifest.json —— 探针里各节点的 id 与期望值
 *   masters.as / fixme.as —— 供下面的 CLI 检查（component.clear / fix --prune）
 *
 * 运行：node scripts/verify-r25.mjs
 */
import { build } from 'esbuild';
import { mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const outDir = path.join(root, '.verify', 'r25', 'exp');
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

/* ------------------------------------------------------------------ */
/* 探针生成（用仓库真实模型 / 导出器，等同于 asoard 导出的那份代码）        */
/* ------------------------------------------------------------------ */
const entry = `
import { installHeadlessShim } from './src/cli/core/shim';
installHeadlessShim();
import { createBlankDoc, createNode } from './src/model/doc';
import { exportHtml } from './src/export/exporter';
import { PRESETS, materializePreset } from './src/model/presets';
import { makePanelSpec } from './src/model/panel';
import { resolveFloatSpec } from './src/model/float';
import { EditorStore } from './src/model/store';
import { Session } from './src/cli/core/session';
import { runOps } from './src/cli/core/ops';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.cwd(), '.verify', 'r25', 'exp');
mkdirSync(OUT, { recursive: true });
const OPT = { shell: true, hotspots: false, watermark: false };
const manifest = {};

function leaf(doc, parentId, o) {
  const init = Object.assign({ type: 'rect', radius: 0 }, o, { parentId: parentId });
  const n = createNode(init);
  doc.nodes[n.id] = n;
  doc.nodes[parentId].children.push(n.id);
  return n;
}
function txt(doc, parentId, name, content, x, y, w, h, color) {
  return leaf(doc, parentId, {
    type: 'text', name: name, x: x, y: y, w: w, h: h, fill: null,
    text: { content: content, fontSize: 14, fontWeight: 400, lineHeight: 1.35, letterSpacing: 0, color: color || '#141A26', align: 'left' },
  });
}
function grp(doc, parentId, name, x, y, w, h) {
  return leaf(doc, parentId, { type: 'group', name: name, x: x, y: y, w: w, h: h, fill: null, children: [] });
}
function mkLink(doc, o) {
  doc.prototype.links.push(Object.assign({ trigger: 'click', transition: { type: 'none', duration: 0 } }, o));
}
function btn(doc, parentId, name, x, y, label) {
  const b = leaf(doc, parentId, { name: name, x: x, y: y, w: 110, h: 34, fill: '#3E6BE0', radius: 8 });
  txt(doc, parentId, name + '_t', label, x + 12, y + 8, 90, 18, '#FFFFFF');
  return b;
}
const P = (id) => PRESETS.find((p) => p.id === id);
function addPreset(st, parentId, presetId, x, y) {
  return st.insertPreset(P(presetId), { x: x, y: y }, parentId);
}
function newStore(doc) { return new EditorStore(doc); }

/* ============ R1 级联显隐 + R2 控件根 data-nid + R3 控件层序 ============ */
{
  const doc = createBlankDoc('级联显隐');
  const st = newStore(doc);
  const f = doc.nodes[doc.prototype.startFrameId];
  f.w = 900; f.h = 680; f.fill = '#FFFFFF'; f.children = [];

  const G = grp(doc, f.id, '组G', 40, 40, 320, 200);
  const t1 = txt(doc, G.id, 't1', '文本1', 60, 56, 100, 20);
  const G1 = grp(doc, G.id, '子组1', 60, 90, 140, 56);
  const r1 = leaf(doc, G1.id, { name: 'r1', x: 60, y: 90, w: 50, h: 24, fill: '#F0F0F0' });
  const t2 = txt(doc, G1.id, 't2', '文本2', 118, 94, 80, 20);
  const G2 = grp(doc, G.id, '子组2', 220, 90, 120, 56);
  const e1 = leaf(doc, G2.id, { type: 'ellipse', name: 'e1', x: 230, y: 100, w: 28, h: 28, fill: '#E5484D' });
  const C = addPreset(st, G.id, 'input', 60, 160);
  C.control.name = 'cf_in';

  const Pn = grp(doc, f.id, '面板P', 420, 40, 260, 120);
  const s1 = grp(doc, Pn.id, '状态1', 420, 40, 260, 120);
  txt(doc, s1.id, 'a1', '状态一文本', 440, 60, 120, 20);
  txt(doc, s1.id, 'a2', '状态一第二行', 440, 90, 140, 20);
  const s2 = grp(doc, Pn.id, '状态2', 420, 40, 260, 120);
  txt(doc, s2.id, 'b1', '状态二文本', 440, 60, 120, 20);
  Pn.panel = makePanelSpec([{ id: s1.id, name: '状态1' }, { id: s2.id, name: '状态2' }]);

  /* R3：C2 先画、遮罩 M 后画 → M 应压在 C2 的控件层上面；M2 先画、C3 后画 → C3 的控件层应压过 M2 */
  const C2 = addPreset(st, f.id, 'input', 420, 200);
  C2.control.name = 'cf_under';
  const M = leaf(doc, f.id, { name: '遮罩M', x: 420, y: 200, w: 320, h: 72, fill: '#00000033' });
  const M2 = leaf(doc, f.id, { name: '遮罩M2', x: 420, y: 300, w: 320, h: 72, fill: '#00000033' });
  const C3 = addPreset(st, f.id, 'input', 420, 300);
  C3.control.name = 'cf_over';

  const b_show = btn(doc, f.id, 'btn_show', 40, 540, 'showG');
  const b_hide = btn(doc, f.id, 'btn_hide', 170, 540, 'hideG');
  const b_tog = btn(doc, f.id, 'btn_toggle', 300, 540, 'toggleG');
  const b_pshow = btn(doc, f.id, 'btn_pshow', 430, 540, 'showP');
  const b_phide = btn(doc, f.id, 'btn_phide', 560, 540, 'hideP');
  const b_chide = btn(doc, f.id, 'btn_chide', 40, 600, 'hideC');
  const b_cshow = btn(doc, f.id, 'btn_cshow', 170, 600, 'showC');

  mkLink(doc, { id: 'l_show', sourceNodeId: b_show.id, action: 'show', showhide: { nodeId: G.id, effect: 'none', duration: 0 } });
  mkLink(doc, { id: 'l_hide', sourceNodeId: b_hide.id, action: 'hide', showhide: { nodeId: G.id, effect: 'none', duration: 0 } });
  mkLink(doc, { id: 'l_tog', sourceNodeId: b_tog.id, action: 'toggle', showhide: { nodeId: G.id, effect: 'none', duration: 0 } });
  mkLink(doc, { id: 'l_pshow', sourceNodeId: b_pshow.id, action: 'show', showhide: { nodeId: Pn.id, effect: 'none', duration: 0 } });
  mkLink(doc, { id: 'l_phide', sourceNodeId: b_phide.id, action: 'hide', showhide: { nodeId: Pn.id, effect: 'none', duration: 0 } });
  mkLink(doc, { id: 'l_chide', sourceNodeId: b_chide.id, action: 'hide', showhide: { nodeId: C.id, effect: 'none', duration: 0 } });
  mkLink(doc, { id: 'l_cshow', sourceNodeId: b_cshow.id, action: 'show', showhide: { nodeId: C.id, effect: 'none', duration: 0 } });

  manifest.cascade = {
    frame: f.id, G: G.id, scope: [t1.id, r1.id, t2.id, e1.id, C.id],
    leaves: [t1.id, r1.id, t2.id, e1.id], ctl: C.id, panel: Pn.id, states: [s1.id, s2.id],
    underCtl: C2.id, mask: M.id, mask2: M2.id, overCtl: C3.id,
    b_show: b_show.id, b_hide: b_hide.id, b_toggle: b_tog.id, b_pshow: b_pshow.id, b_phide: b_phide.id, b_chide: b_chide.id, b_cshow: b_cshow.id,
  };
  writeFileSync(path.join(OUT, 'cascade.html'), exportHtml(doc, OPT), 'utf8');
}

/* ============ R4 转场 + fixed 层 ============ */
{
  const doc = createBlankDoc('转场固定层');
  const st = newStore(doc);
  const f1 = doc.nodes[doc.prototype.startFrameId];
  f1.w = 900; f1.h = 600; f1.fill = '#FFFFFF'; f1.children = [];
  f1.page = { mode: 'page', align: 'center', fill: '#FFFFFF' };
  txt(doc, f1.id, 'f1t', '第一页', 40, 40, 120, 24);
  const b_go = btn(doc, f1.id, 'btn_go', 40, 380, '去第二页');

  const f2 = createNode({ type: 'frame', name: '第二页', parentId: null, x: 1200, y: 0, w: 900, h: 600, fill: '#FFFFFF', radius: 0 });
  f2.page = { mode: 'page', align: 'center', fill: '#FFFFFF' };
  f2.children = [];
  doc.nodes[f2.id] = f2;
  doc.pages[0].frameIds.push(f2.id);
  txt(doc, f2.id, 'f2t', '第二页', 40, 60, 120, 24);
  const fl = addPreset(st, f2.id, 'float-window', 160, 140);
  fl.float = Object.assign({}, resolveFloatSpec(P('float-window').float), { defaultOpen: true, placement: 'center', mask: false, lockScroll: false });
  const b_back = btn(doc, f2.id, 'btn_back', 40, 380, '返回');

  mkLink(doc, { id: 'l_go', sourceNodeId: b_go.id, action: 'navigate', targetFrameId: f2.id, transition: { type: 'slide', duration: 260, direction: 'left', easing: 'ease-out' } });
  mkLink(doc, { id: 'l_back', sourceNodeId: b_back.id, action: 'navigate', targetFrameId: f1.id, transition: { type: 'slide-out', duration: 300, direction: 'left', easing: 'ease-out' } });

  manifest.transition = { f1: f1.id, f2: f2.id, float: fl.id, b_go: b_go.id, b_back: b_back.id };
  writeFileSync(path.join(OUT, 'transition.html'), exportHtml(doc, OPT), 'utf8');
}

/* ============ R5 页面模式视口悬浮面板横向对齐内容块 ============ */
{
  const doc = createBlankDoc('悬浮面板对齐');
  const st = newStore(doc);
  const f = doc.nodes[doc.prototype.startFrameId];
  f.x = 0; f.y = 0; f.w = 1200; f.h = 2200; f.fill = '#FFFFFF';
  f.page = { mode: 'page', align: 'center', fill: '#FFFFFF' };
  f.children = [];
  leaf(doc, f.id, { name: '内容1', x: 120, y: 120, w: 320, h: 160, fill: '#EEF3FB' });
  leaf(doc, f.id, { name: '内容2', x: 120, y: 1800, w: 320, h: 160, fill: '#EEF3FB' });
  const Pn = grp(doc, f.id, '悬浮面板', 220, 0, 760, 56);
  Pn.fill = '#FFFFFF';
  const s1 = grp(doc, Pn.id, '状态1', 220, 0, 760, 56);
  txt(doc, s1.id, 'pt', '底部悬浮条', 240, 18, 200, 20);
  Pn.panel = Object.assign(makePanelSpec([{ id: s1.id, name: '状态1' }]), { pinViewport: { side: 'bottom', margin: 12, front: false } });

  manifest.pin = { frame: f.id, panel: Pn.id, expectLeft: 220, margin: 12 };
  writeFileSync(path.join(OUT, 'pin.html'), exportHtml(doc, OPT), 'utf8');
}

/* ============ R6 表格自带翻页 / 表头排序 + R7 行内动作带当前行上下文 ============ */
{
  const s = Session.create(OUT, 'table.as', { name: '表格翻页排序', w: 760, h: 760 });
  const frameId = s.doc.prototype.startFrameId;
  const amounts = [];
  const rows = [];
  for (let i = 1; i <= 24; i++) {
    const amt = ((i * 17) % 97) + 1;
    amounts.push(amt);
    rows.push('N-' + i + '\\t产品' + i + '\\t' + (i % 2 ? '进行中' : '已完成') + '\\t' + amt.toFixed(2));
  }
  const tsv = 'id\\t名称\\t状态\\t金额\\n' + rows.join('\\n');
  const ops = [
    { op: 'dataset.import', name: '数据', tsv: tsv },
    { op: 'preset.insert', preset: 'table', frame: frameId, at: [24, 24] },
    { op: 'table.bind', table: '$1', dataset: '$0', pageSize: 10, cols: 5 },
    { op: 'table.option', table: '$1', pager: true },
    { op: 'table.column', table: '$1', columns: [
      { col: 2, format: 'status', rules: [{ value: '进行中', color: '#2D87F8' }, { value: '已完成', color: '#0F9D67' }] },
      { col: 4, format: 'action', actions: [{ name: '删除', color: '#E5484D' }] },
    ] },
    { op: 'text.set', frame: frameId, x: 24, y: 660, w: 420, h: 24, text: '提示', size: 14, color: '#141A26' },
    { op: 'link.add', node: '$1', tableAction: '删除', action: 'settext', targetNode: '$5', text: '删除「{{名称}}」？' },
  ];
  const r = runOps(s, ops, '第二十五轮表格探针');
  const tableId = r.results[1].id;
  const textId = r.results[5].id;
  manifest.table = { frame: frameId, table: tableId, datasetId: r.results[0].id, textNode: textId, amounts: amounts, total: 24, pageSize: 10 };
  writeFileSync(path.join(OUT, 'table.html'), exportHtml(s.store.doc, OPT), 'utf8');
}

/* ============ R8 下拉多选 + 可搜索 ============ */
{
  const s = Session.create(OUT, 'select.as', { name: '下拉多选可搜索', w: 640, h: 360 });
  const frameId = s.doc.prototype.startFrameId;
  const ops = [
    { op: 'preset.insert', preset: 'select-row', frame: frameId, at: [24, 40] },
    { op: 'control.set', node: '$0', multiple: true, filterable: true, value: 'a,b', options: [
      { value: 'a', label: '创设说明书' }, { value: 'b', label: '投资风险说明书' },
      { value: 'c', label: '存续公告' }, { value: 'd', label: '风险揭示书' },
    ] },
  ];
  const r = runOps(s, ops, '第二十五轮多选探针');
  const rootId = r.results[0].id;
  const root = s.doc.nodes[rootId];
  manifest.select = { control: root.control.name, root: rootId };
  writeFileSync(path.join(OUT, 'select.html'), exportHtml(s.store.doc, OPT), 'utf8');
}

/* ============ R9 容器独立滚动 ============ */
{
  const doc = createBlankDoc('容器滚动');
  const f = doc.nodes[doc.prototype.startFrameId];
  f.w = 480; f.h = 420; f.fill = '#FFFFFF'; f.children = [];
  const S = grp(doc, f.id, '滚动容器', 40, 40, 360, 200);
  S.scroll = 'y';
  S.fill = '#FFFFFF';
  for (let i = 0; i < 8; i++) leaf(doc, S.id, { name: '行' + i, x: 50, y: 50 + i * 44, w: 320, h: 36, fill: i % 2 ? '#EEF3FB' : '#DCE7FB' });
  manifest.scroll = { frame: f.id, box: S.id, rows: 8 };
  writeFileSync(path.join(OUT, 'scroll.html'), exportHtml(doc, OPT), 'utf8');
}

/* ============ CLI 夹具：伪母版（R11）与悬空引用（R15） ============ */
{
  const doc = createBlankDoc('伪母版');
  const st = newStore(doc);
  const f = doc.nodes[doc.prototype.startFrameId];
  f.children = [];
  const MB = addPreset(st, f.id, 'input', 40, 40);
  MB.isComponent = true;
  const MP = grp(doc, f.id, '普通组', 40, 160, 200, 100);
  leaf(doc, MP.id, { name: 'a', x: 40, y: 160, w: 100, h: 40, fill: '#DCE7FB' });
  MP.isComponent = true;
  manifest.masters = { blockMaster: MB.id, plainMaster: MP.id };
  writeFileSync(path.join(OUT, 'masters.as'), JSON.stringify(doc, null, 2) + '\\n', 'utf8');
}
{
  const doc = createBlankDoc('悬空引用');
  const f = doc.nodes[doc.prototype.startFrameId];
  f.children = [];
  const A = leaf(doc, f.id, { name: '按钮A', x: 20, y: 20, w: 100, h: 36, fill: '#3E6BE0' });
  const T = txt(doc, f.id, '文案', '原文', 20, 80, 200, 20);
  mkLink(doc, { id: 'l_dead_src', sourceNodeId: 'n_dead_src', action: 'navigate', targetFrameId: f.id });
  mkLink(doc, { id: 'l_dead_tgt', sourceNodeId: A.id, action: 'settext', settext: { nodeId: 'n_dead_tgt', text: 'x' } });
  doc.prototype.links.push({
    id: 'l_dead_step', sourceNodeId: A.id, trigger: 'click', action: 'hide',
    showhide: { nodeId: T.id, effect: 'none', duration: 0 },
    then: [{ action: 'show', showhide: { nodeId: 'n_dead_step', effect: 'none', duration: 0 } }],
    transition: { type: 'none', duration: 0 },
  });
  manifest.fixme = { links: 3, expectLinks: 2, expectSteps: 1 };
  writeFileSync(path.join(OUT, 'fixme.as'), JSON.stringify(doc, null, 2) + '\\n', 'utf8');
}

writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1), 'utf8');
console.log('GEN_OK');
`;

await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(outDir, 'gen.bundle.mjs'),
  logLevel: 'error',
});
await import('file:///' + path.join(outDir, 'gen.bundle.mjs').replace(/\\/g, '/'));
const manifest = JSON.parse(await readFile(path.join(outDir, 'manifest.json'), 'utf8'));

/* ------------------------------------------------------------------ */
/* 静态断言：导出的 HTML 里该有的标记 / 数据都在                          */
/* ------------------------------------------------------------------ */
let fails = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'}  ${msg}`);
  if (!cond) fails++;
};
const htmlOf = async (name) => readFile(path.join(outDir, name), 'utf8');
const dataOf = (html) => JSON.parse(html.match(/<script[^>]*id="asr-data"[^>]*>([\s\S]*?)<\/script>/)[1]);

{
  const html = await htmlOf('cascade.html');
  const data = dataOf(html);
  const scope = data.scopes ? data.scopes[manifest.cascade.G] : null;
  ok(Array.isArray(scope) && scope.length === manifest.cascade.scope.length && manifest.cascade.scope.every((id) => scope.includes(id)),
    `R1 组根 scopes[G] = 5 个叶子（含控件根、不含控件内部文字）：${scope ? scope.length : 'none'}`);
  ok(!scope || !scope.includes(data.nodes?.[manifest.cascade.ctl]?.children?.[0]),
    'R1 组根 scope 走到控件根就停（不深入控件内部图层）');
  ok(new RegExp(`class="asr-panel"[^>]*data-nid="${manifest.cascade.panel}"`).test(html), 'R1/R2 面板根带 data-nid');
  ok(new RegExp(`class="asr-ctl[^"]*"[^>]*data-nid="${manifest.cascade.ctl}"`).test(html), 'R2 控件根带 data-nid');
  // R3：控件层在 DOM 里紧跟自己的子树之后（在 M 之前、在 M2 之后）
  const iUnder = html.indexOf(`data-nid="${manifest.cascade.underCtl}"`);
  const iMask = html.indexOf(`data-nid="${manifest.cascade.mask}"`);
  const iMask2 = html.indexOf(`data-nid="${manifest.cascade.mask2}"`);
  const iOver = html.indexOf(`data-nid="${manifest.cascade.overCtl}"`);
  ok(iUnder > 0 && iMask > iUnder, 'R3 C2 的控件层排在更晚绘制的遮罩 M 前面（M 压住控件层）');
  ok(iOver > iMask2 && iMask2 > 0, 'R3 后绘制的 C3 控件层排在遮罩 M2 之后（控件层压住 M2）');
}
{
  const html = await htmlOf('transition.html');
  ok(/data-fix="1"/.test(html) || /data-pinpanel="1"/.test(html), 'R4 浮窗导出为 fixed 层（data-fix）');
}
{
  const html = await htmlOf('pin.html');
  ok(html.includes(`data-pinpanel="1"`) && html.includes(`data-pl="${manifest.pin.expectLeft}"`), 'R5 页面模式悬浮面板输出 data-pinpanel + data-pl');
  ok(/class="asr-frame[^"]*"[^>]*data-page="center"/.test(html), 'R5 页面帧按 data-page="center" 导出');
}
{
  const html = await htmlOf('table.html');
  ok(/class="asr-tbl[^"]*"[^>]*data-pgc="3"[^>]*data-ps="10"/.test(html), 'R6 表格根带 data-pgc=3 / data-ps=10（24 条 ÷ 每页 10）');
  ok(html.includes('class="asr-pgb"') && html.includes('data-pp="prev"') && html.includes('data-pp="next"'), 'R6 表格 HTML 带翻页条按钮（上一页 / 下一页）');
  ok(/<th[^>]*data-sort="3"/.test(html), 'R6 表头带 data-sort（可点排序）');
  ok(/asr-tact/.test(html), 'R7 行内动作以 asr-tact 链接渲染');
}
{
  const html = await htmlOf('select.html');
  ok(html.includes('data-mc="1"') && html.includes('data-mc-multi="1"'), 'R8 多选下拉导出为自绘 .asr-mc');
  ok(html.includes('data-mc-q'), 'R8 可搜索下拉带关键字输入框');
}
{
  const html = await htmlOf('scroll.html');
  ok(html.includes('data-scrollbox="1"'), 'R9 带 scroll 的容器导出为 data-scrollbox 盒子');
}

/* ------------------------------------------------------------------ */
/* CLI 检查：R11 component.clear（仅块级 / 全部）、R15 asoard fix --prune */
/* ------------------------------------------------------------------ */
const ASOARD = path.join(root, 'dist-electron', 'asoard.cjs');
const runCli = (...args) => JSON.parse(execFileSync(process.execPath, [ASOARD, ...args], { encoding: 'utf8', cwd: outDir }));
const readAs = async (name) => JSON.parse(await readFile(path.join(outDir, name), 'utf8'));

{
  const planA = path.join(outDir, 'plan-clear-block.json');
  await writeFile(planA, JSON.stringify({ doc: 'masters.as', ops: [{ op: 'component.clear', blockOnly: true }] }), 'utf8');
  const outA = runCli('run', 'plan-clear-block.json', '--workspace', '.', '--json');
  const docA = await readAs('masters.as');
  ok(!docA.nodes[manifest.masters.blockMaster].isComponent, 'R11 component.clear(blockOnly) 清掉块级母版（控件）');
  ok(!!docA.nodes[manifest.masters.plainMaster].isComponent, 'R11 component.clear(blockOnly) 保留普通图层母版');

  const planB = path.join(outDir, 'plan-clear-all.json');
  await writeFile(planB, JSON.stringify({ doc: 'masters.as', ops: [{ op: 'component.clear', blockOnly: false }] }), 'utf8');
  runCli('run', 'plan-clear-all.json', '--workspace', '.', '--json');
  const docB = await readAs('masters.as');
  ok(!docB.nodes[manifest.masters.plainMaster].isComponent, 'R11 component.clear(全部) 清掉普通母版');
  void outA;
}
{
  const dry = runCli('fix', 'fixme.as', '--dry', '--workspace', '.', '--json');
  ok(dry.dangling === 3, `R15 fix --dry 报 3 处悬空引用（实际 ${dry.dangling}）`);
  const docBefore = await readAs('fixme.as');
  ok(docBefore.prototype.links.length === 3, 'R15 --dry 不改文件');
  const pruned = runCli('fix', 'fixme.as', '--prune', '--workspace', '.', '--json');
  ok(pruned.pruned && pruned.pruned.links === 2 && pruned.pruned.steps === 1 && pruned.left === 0,
    `R15 fix --prune 删 2 条整链 + 1 个悬空步骤，剩 0（实际 ${JSON.stringify(pruned)}）`);
  const docAfter = await readAs('fixme.as');
  ok(docAfter.prototype.links.length === 1 && docAfter.prototype.links[0].id === 'l_dead_step' && (docAfter.prototype.links[0].then || []).length === 0,
    'R15 修完后：主线好的整链保留，坏步骤只删那一步');
}

console.log(`\nverify-r25 探针/CLI：${fails ? `FAIL ${fails} 项` : '全部通过'}`);
if (fails) process.exit(1);