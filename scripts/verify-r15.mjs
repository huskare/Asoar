/**
 * 第十五轮验收探针：网页页面模式（导出铺满 / 对齐 / 溢出滚动 / 多帧整页切换）。
 *
 * 生成 4 份 HTML：
 *   page-center  1440 宽内容 + 居中（内容高于一屏 → 纵向滚动）
 *   page-left    同一份内容改左对齐
 *   page-wide    内容 2200 宽 → 横向滚动
 *   page-small   小内容（只有一块 400×240 的卡）→ 仍占满一屏
 * 断言由 scripts/verify-r15-run.cjs 在真实 Chromium 里按 1280×720 视口量。
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, '.verify', 'r15-page');
await mkdir(outDir, { recursive: true });

const entry = `
import { createDoc, createBlankDoc } from './src/model/doc';
import { createNode as mk } from './src/model/doc';
import { exportHtml } from './src/export/exporter';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.cwd(), '.verify', 'r15-page');

function pageDoc(name) {
  const doc = createDoc(name, 'page');
  const f = Object.values(doc.nodes).find((n) => n.type === 'frame');
  return { doc, f };
}

const cases = {};

// A：模板原样（1440 宽，内容约 1120 高）+ 居中
{
  const { doc, f } = pageDoc('居中页面');
  cases['page-center'] = exportHtml(doc, { shell: true, hotspots: false, watermark: false });
}

// B：左对齐
{
  const { doc, f } = pageDoc('左对齐页面');
  f.page = { ...f.page, align: 'left' };
  cases['page-left'] = exportHtml(doc, { shell: true, hotspots: false, watermark: false });
}

// C：超宽内容 → 横向滚动
{
  const { doc, f } = pageDoc('超宽页面');
  const wide = mk({ type: 'rect', name: '超宽条', parentId: f.id, x: f.x + 2000, y: f.y + 200, w: 300, h: 80, fill: '#3E6BE0', radius: 8 });
  f.children.push(wide.id);
  doc.nodes[wide.id] = wide;
  // 手动同步页面尺寸（正常由 store 在提交时做）
  f.w = Math.max(f.w, 2300);
  cases['page-wide'] = exportHtml(doc, { shell: true, hotspots: false, watermark: false });
}

// D：小内容 → 仍占满一屏
{
  const { doc } = pageDoc('小页面');
  const blank = createBlankDoc('小页面');
  const bf = Object.values(blank.nodes).find((n) => n.type === 'frame');
  bf.name = '小页面';
  bf.w = 1440;
  bf.h = 900;
  bf.fill = '#FFFFFF';
  bf.page = { mode: 'page', align: 'center', fill: '#EEF3FB' };
  bf.children = [];
  const card = mk({ type: 'rect', name: '小卡', parentId: bf.id, x: 40, y: 40, w: 400, h: 240, fill: '#FFFFFF', radius: 12 });
  bf.children.push(card.id);
  blank.nodes[card.id] = card;
  blank.prototype.startFrameId = bf.id;
  cases['page-small'] = exportHtml(blank, { shell: true, hotspots: false, watermark: false });
}

// E：页面背景图（cover）→ 导出必须有内联 background-image
{
  const { doc, f } = pageDoc('背景图页面');
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  doc.assets['a_bg'] = { id: 'a_bg', kind: 'image', mime: 'image/png', dataUrl: png, name: 'bg.png' };
  f.page = { ...f.page, image: { assetId: 'a_bg', fit: 'cover' } };
  cases['page-bg'] = exportHtml(doc, { shell: true, hotspots: false, watermark: false });
}

for (const k of Object.keys(cases)) {
  writeFileSync(path.join(OUT, k + '.html'), cases[k], 'utf8');
}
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