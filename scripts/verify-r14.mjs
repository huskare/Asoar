/**
 * 第十四轮验收探针：命中穿透 / 整画板热区 / 整卡热区 / 动作队列 /
 * 显隐 / 变换 / 列表数据集 / 键盘触发。
 *
 * 每份 HTML 只测一件事，运行时状态由 scripts/verify-r14-run.cjs 在真实 Chromium 里点出来。
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, '.verify', 'r14-nav');
await mkdir(outDir, { recursive: true });

const entry = `
import { createBlankDoc, createNode } from './src/model/doc';
import { exportHtml } from './src/export/exporter';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const TXT = (content) => ({
  content, fontSize: 13, fontWeight: 500, lineHeight: 1.3, letterSpacing: 0, color: '#141A26', align: 'left',
});

function baseDoc() {
  const doc = createBlankDoc('第十四轮');
  const f1 = Object.values(doc.nodes).find((n) => n.type === 'frame');
  f1.name = '首页';
  f1.children = [];
  const f2 = createNode({ id: 'f2', type: 'frame', name: '页面 2', parentId: null, x: 460, y: 0, w: 390, h: 844, fill: '#FFFFFF', radius: 0 });
  f2.children = [];
  doc.nodes.f2 = f2;
  doc.pages[0].frameIds.push('f2');
  // 跨页面分组：把第二帧放进「页面 2」
  doc.pages.push({ id: 'p2', name: '页面 2', frameIds: ['f2'] });
  doc.pages[0].frameIds = doc.pages[0].frameIds.filter((id) => id !== 'f2');
  doc.prototype.startFrameId = f1.id;
  doc.prototype.links = [];
  doc.datasets = [{
    id: 'ds1', name: '流水', fields: [
      { key: 'name', label: '名称', type: 'text' },
      { key: 'amount', label: '金额', type: 'money' },
    ],
    rows: [['B 商户', '20'], ['A 商户', '10'], ['C 商户', '30']],
    source: 'manual', updatedAt: '',
  }];

  const put = (node) => { doc.nodes[node.id] = node; f1.children.push(node.id); };

  put(createNode({ id: 'card', type: 'rect', name: '卡片底框', parentId: f1.id, x: 20, y: 100, w: 350, h: 120, fill: '#EEF2FB', radius: 14 }));
  put(createNode({ id: 'cardText', type: 'text', name: '卡内文案', parentId: f1.id, x: 40, y: 120, w: 220, h: 20, text: TXT('累计收益 +86,240.55') }));
  put(createNode({ id: 'statusText', type: 'text', name: '状态文案', parentId: f1.id, x: 20, y: 240, w: 200, h: 18, text: TXT('待触发') }));
  put(createNode({ id: 'panelNode', type: 'rect', name: '可显隐面板', parentId: f1.id, x: 20, y: 270, w: 350, h: 60, fill: '#F7F9FF', radius: 10 }));
  put(createNode({ id: 'btnQueue', type: 'rect', name: '按钮-队列', parentId: f1.id, x: 20, y: 350, w: 160, h: 40, fill: '#3E6BE0', radius: 10 }));
  put(createNode({ id: 'btnToggle', type: 'rect', name: '按钮-显隐', parentId: f1.id, x: 200, y: 350, w: 160, h: 40, fill: '#E8EEFB', radius: 10 }));
  put(createNode({ id: 'btnMove', type: 'rect', name: '按钮-变换', parentId: f1.id, x: 20, y: 420, w: 160, h: 40, fill: '#E8EEFB', radius: 10 }));
  put(createNode({ id: 'moveBox', type: 'rect', name: '要变换的盒子', parentId: f1.id, x: 220, y: 420, w: 120, h: 40, fill: '#FFE9C7', radius: 10 }));
  put(createNode({ id: 'btnList', type: 'rect', name: '按钮-排序', parentId: f1.id, x: 20, y: 500, w: 160, h: 40, fill: '#E8EEFB', radius: 10 }));
  put(createNode({ id: 'btnKey', type: 'rect', name: '键盘热区', parentId: f1.id, x: 200, y: 500, w: 160, h: 40, fill: '#E8EEFB', radius: 10 }));

  // 整卡热区：组 + 子层比组窄，组空白处也要能点
  const g3 = createNode({ id: 'g3', type: 'group', name: '整卡组', parentId: f1.id, x: 20, y: 570, w: 350, h: 90 });
  g3.children = ['g3box', 'g3text'];
  doc.nodes.g3 = g3;
  doc.nodes.g3box = createNode({ id: 'g3box', type: 'rect', name: '组底框', parentId: 'g3', x: 20, y: 570, w: 350, h: 40, fill: '#E8EEFB', radius: 10 });
  doc.nodes.g3text = createNode({ id: 'g3text', type: 'text', name: '组文案', parentId: 'g3', x: 30, y: 578, w: 200, h: 18, text: TXT('整卡热区') });
  f1.children.push('g3');

  // 列表数据集：模板一行 = 名称 + 金额 + 底色
  const list = createNode({ id: 'list1', type: 'group', name: '流水列表', parentId: f1.id, x: 20, y: 700, w: 350, h: 60 });
  list.children = ['row1'];
  list.list = { datasetId: 'ds1', templateId: 'row1', rowGap: 6, pageSize: 0, sortDir: 'asc' };
  const row = createNode({ id: 'row1', type: 'group', name: '行模板', parentId: 'list1', x: 20, y: 700, w: 350, h: 50 });
  row.children = ['rowBg', 'rowName', 'rowAmount'];
  doc.nodes.list1 = list;
  doc.nodes.row1 = row;
  doc.nodes.rowBg = createNode({ id: 'rowBg', type: 'rect', name: '行底', parentId: 'row1', x: 20, y: 700, w: 350, h: 50, fill: '#F8FAFF', radius: 8 });
  doc.nodes.rowName = createNode({ id: 'rowName', type: 'text', name: '行名称', parentId: 'row1', x: 32, y: 712, w: 240, h: 18, text: TXT('{{name}}') });
  doc.nodes.rowAmount = createNode({ id: 'rowAmount', type: 'text', name: '行金额', parentId: 'row1', x: 280, y: 712, w: 70, h: 18, text: TXT('{{amount}}') });
  f1.children.push('list1');
  return doc;
}

function link(id, source, action, extra) {
  return { id, sourceNodeId: source, trigger: 'click', action, transition: { type: 'none', duration: 0 }, ...(extra || {}) };
}

const cases = {};

// 1) 命中穿透：底框挂跳转，文案盖在上面，点文案中心
{
  const d = baseDoc();
  d.prototype.links.push(link('l1', 'card', 'navigate', { targetFrameId: 'f2' }));
  cases.passthrough = d;
}
// 2) 整画板热区：点画板空白处
{
  const d = baseDoc();
  d.prototype.links.push(link('l2', d.pages[0].frameIds[0], 'navigate', { targetFrameId: 'f2' }));
  cases.frameLink = d;
}
// 3) 整卡热区：组空白处（子层只有 40px 高，组是 90px）
{
  const d = baseDoc();
  d.prototype.links.push(link('l3', 'g3', 'navigate', { targetFrameId: 'f2', coverBox: true }));
  cases.coverBox = d;
}
// 4) 动作队列：先改文案再跳转
{
  const d = baseDoc();
  d.prototype.links.push(
    link('l4', 'btnQueue', 'settext', {
      settext: { nodeId: 'statusText', text: '已点击 {{v}}' },
      then: [{ action: 'navigate', targetFrameId: 'f2' }],
    }),
  );
  d.prototype.variables = [{ name: 'v', value: '1' }];
  cases.queue = d;
}
// 5) 显隐：点一下把面板隐藏
{
  const d = baseDoc();
  d.prototype.links.push(link('l5', 'btnToggle', 'toggle', { showhide: { nodeId: 'panelNode', effect: 'none', duration: 0 } }));
  cases.showhide = d;
}
// 6) 变换：位移 + 透明度
{
  const d = baseDoc();
  d.prototype.links.push(
    link('l6', 'btnMove', 'transform', { transform: { nodeId: 'moveBox', dx: 30, dy: 10, opacity: 40, z: 'front' } }),
  );
  cases.transform = d;
}
// 7) 列表排序：按金额升序
{
  const d = baseDoc();
  d.prototype.links.push(link('l7', 'btnList', 'list', { list: { listId: 'list1', op: 'sort', key: 'amount', dir: 'asc' } }));
  cases.list = d;
}
// 8) 键盘：按 a 跳转
{
  const d = baseDoc();
  d.prototype.links.push(link('l8', 'btnKey', 'navigate', { trigger: 'keydown', key: 'a', targetFrameId: 'f2' }));
  cases.key = d;
}

const probe = {};
for (const [k, doc] of Object.entries(cases)) {
  const html = exportHtml(doc, { shell: false, hotspots: false, watermark: false });
  writeFileSync(path.join(process.cwd(), '.verify', 'r14-nav', 'c-' + k + '.html'), html, 'utf8');
  probe[k] = { frame: doc.pages[0].frameIds[0], target: 'f2' };
}
writeFileSync(path.join(process.cwd(), '.verify', 'r14-nav', 'probe14.json'), JSON.stringify(probe, null, 2), 'utf8');
console.log(JSON.stringify(Object.keys(cases)));
`;

await mkdir(outDir, { recursive: true });
const outfile = path.join(outDir, 'gen14.bundle.mjs');
await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  logLevel: 'silent',
  external: ['electron'],
});
await import('file://' + outfile);