/**
 * 第十七轮验收探针：网页页面浮窗「视口固定居中」+ 一直悬浮（不改旧设备画板）。
 *
 * 生成 4 份 HTML，断言由 scripts/verify-r17-run.cjs 在真实 Chromium 里量：
 *   page-center      长页面 1440×2310 + 居中浮窗（默认打开）→ 视口正中 / 滚动不动 / resize 重算 / Esc 关闭 / 按钮再打开
 *   page-oversize    浮窗 1400×1000 比 1280×720 视口大 → 贴左上 16px + 限到视口内 + 自身可滚
 *   page-transition  两页 + dissolve 转场 → 转场结束后浮窗仍在视口正中（不留 identity transform）
 *   device-float     设备画板（非页面模式）→ 仍按画板定位，不加 data-fix
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, '.verify', 'r17-float');
await mkdir(outDir, { recursive: true });

const entry = `
import { createBlankDoc, createNode } from './src/model/doc';
import { exportHtml } from './src/export/exporter';
import { PRESETS, materializePreset } from './src/model/presets';
import { resolveFloatSpec } from './src/model/float';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.cwd(), '.verify', 'r17-float');
const OPT = { shell: true, hotspots: false, watermark: false };
const FLOAT_PRESET = PRESETS.find((p) => p.id === 'float-window');

function pageDoc(name) {
  const doc = createBlankDoc(name);
  const f = Object.values(doc.nodes).find((n) => n.type === 'frame');
  f.name = '长页面';
  f.w = 1440;
  f.h = 2310;
  f.fill = '#FFFFFF';
  f.page = { mode: 'page', align: 'left', fill: '#FFFFFF' };
  f.children = [];
  const filler = createNode({ type: 'rect', name: '长页底', parentId: f.id, x: 40, y: 2200, w: 400, h: 60, fill: '#EEF3FB', radius: 8 });
  doc.nodes[filler.id] = filler;
  f.children.push(filler.id);
  doc.prototype.startFrameId = f.id;
  return { doc, f };
}

function floatInto(doc, frame, ox, oy, patch) {
  const root = materializePreset(doc, FLOAT_PRESET, ox, oy, frame.id);
  root.isComponent = true;
  root.float = { ...resolveFloatSpec(FLOAT_PRESET.float), ...(patch || {}) };
  frame.children = [...(frame.children || []), root.id];
  return root;
}

const cases = {};

// A：长页面 + 居中浮窗（默认打开）+ 一个「打开浮窗」按钮
{
  const { doc, f } = pageDoc('视口居中');
  const fl = floatInto(doc, f, 100, 300, { defaultOpen: true, placement: 'center', lockScroll: true });
  const btn = createNode({ id: 'btn_open', type: 'rect', name: '打开浮窗', parentId: f.id, x: 100, y: 100, w: 160, h: 48, fill: '#3E6BE0', radius: 10 });
  doc.nodes[btn.id] = btn;
  f.children.push(btn.id);
  doc.prototype.links.push({ id: 'l_open', sourceNodeId: btn.id, trigger: 'click', action: 'float.open', float: { nodeId: fl.id }, transition: { type: 'none', duration: 0 } });
  cases['page-center'] = exportHtml(doc, OPT);
}

// B：超视口浮窗 → 贴左上 16px + 限到视口内 + 自身可滚
{
  const { doc, f } = pageDoc('超视口浮窗');
  const fl = floatInto(doc, f, 100, 300, { defaultOpen: true, placement: 'center', lockScroll: true });
  fl.w = 1400;
  fl.h = 1000;
  cases['page-oversize'] = exportHtml(doc, OPT);
}

// C：两页 + dissolve 转场 → 转场后浮窗仍在视口正中
{
  const { doc, f } = pageDoc('转场后居中');
  const f2 = createNode({ type: 'frame', name: '第二页', parentId: null, x: 2000, y: 0, w: 1440, h: 2310, fill: '#FFFFFF', radius: 0 });
  f2.page = { mode: 'page', align: 'left', fill: '#FFFFFF' };
  f2.children = [];
  doc.nodes[f2.id] = f2;
  doc.pages[0].frameIds.push(f2.id);
  const filler2 = createNode({ type: 'rect', name: '第二页底', parentId: f2.id, x: 40, y: 2200, w: 400, h: 60, fill: '#EEF3FB', radius: 8 });
  doc.nodes[filler2.id] = filler2;
  f2.children.push(filler2.id);
  const fl = floatInto(doc, f2, 100, 300, { defaultOpen: true, placement: 'center', lockScroll: true });
  const btn = createNode({ id: 'btn_go', type: 'rect', name: '跳到第二页', parentId: f.id, x: 100, y: 100, w: 180, h: 48, fill: '#3E6BE0', radius: 10 });
  doc.nodes[btn.id] = btn;
  f.children.push(btn.id);
  doc.prototype.links.push({ id: 'l_go', sourceNodeId: btn.id, trigger: 'click', action: 'navigate', targetFrameId: f2.id, transition: { type: 'dissolve', duration: 160, easing: 'ease-out' } });
  cases['page-transition'] = exportHtml(doc, OPT);
}

// D：设备画板（非页面模式）→ 仍按画板居中（不加 data-fix）
{
  const doc = createBlankDoc('设备画板');
  const f = Object.values(doc.nodes).find((n) => n.type === 'frame');
  const fl = floatInto(doc, f, 10, 60, { defaultOpen: true, placement: 'center', lockScroll: false });
  cases['device-float'] = exportHtml(doc, OPT);
}

for (const k of Object.keys(cases)) writeFileSync(path.join(OUT, k + '.html'), cases[k], 'utf8');
console.log(JSON.stringify(Object.keys(cases)));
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
await writeFile(path.join(outDir, 'gen.log'), 'ok\n', 'utf8');