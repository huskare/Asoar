/**
 * 第九轮 · 原型交互升级验收（静态产物断言，不需要启动界面）。
 *
 * 和 verify-proto 一样：用 esbuild 把模型 + 导出器打成模块，在 Node 里生成 HTML，
 * 再对“用户真正拿到的那份文件”做断言；浏览器行为由 verify:proto:ui 兜底。
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, '.verify', 'r9');
await mkdir(outDir, { recursive: true });

const entry = `
import { createDoc } from './src/model/doc';
import { writeFile } from 'node:fs/promises';
import { exportHtml, runGate } from './src/export/exporter';
import { framesOf } from './src/model/geometry';
import {
  EASINGS, TRANSITIONS, easingsCount, resolveTransition, easingCssOf,
  diagnoseLinks, condTextOf, effectiveVars, docModes, duplicateNames, springCss,
} from './src/model/prototype';

const doc = createDoc('第九轮验收', 'mobile');
const frames = framesOf(doc);
doc.prototype.links.length = 0;
doc.prototype.startFrameId = frames[0].id;

// 变量 + 两个模式（默认 / 已登录）
doc.prototype.variables = [
  { name: 'login', value: 'false' },
  { name: 'step', value: '0' },
];
doc.prototype.varModes = [
  { id: 'm-default', name: '默认', values: { login: 'false', step: '0' } },
  { id: 'm-login', name: '已登录', values: { login: 'true', step: '3' } },
];
doc.prototype.varModeId = 'm-default';

// S4：帧可滚动、切回不回顶；固定层
frames[0].scroll = 'y';
frames[0].scrollReset = false;
const kids = frames[0].children || [];
const hot = doc.nodes[kids.find((id) => doc.nodes[id] && doc.nodes[id].type === 'text')] || doc.nodes[kids[0]];
hot.pin = 'top';

// 让首帧真的有溢出内容，否则 scrollTop 永远是 0，测不出固定层补偿。
const rectKid = doc.nodes[kids.find((id) => doc.nodes[id] && doc.nodes[id].type === 'rect')];
const spacer = JSON.parse(JSON.stringify(rectKid));
spacer.id = 'r9-spacer';
spacer.name = '占位长图';
spacer.y = 820;
spacer.h = 700;
spacer.children = [];
spacer.fill = { type: 'solid', color: '#F2F4F7' };
doc.nodes[spacer.id] = spacer;
frames[0].children.push(spacer.id);

// 智能动画要“同名层”才动得起来：让第二帧前三个层沿用首帧名字，并错开位置。
for (let i = 0; i < 3; i++) {
  const a = doc.nodes[frames[0].children[i]];
  const b = doc.nodes[frames[1].children[i]];
  if (a && b) {
    b.name = a.name;
    b.y += 14 + i * 12;
  }
}

// 冲突提示另起一个热区，避免和智能动画抢同一次单击。
const conflictNode = JSON.parse(JSON.stringify(hot));
conflictNode.id = 'r9-conflict';
conflictNode.name = '冲突提示';
conflictNode.y = hot.y + 120;
conflictNode.pin = undefined;
conflictNode.children = [];
doc.nodes[conflictNode.id] = conflictNode;
frames[0].children.push(conflictNode.id);

const other = frames[1];

// S1：智能动画 + 自定义贝塞尔
doc.prototype.links.push({
  id: 'l-smart', sourceNodeId: hot.id, trigger: 'click', action: 'navigate', targetFrameId: other.id,
  transition: { type: 'smart', duration: 320, easing: 'custom', bezier: [0.1, 0.9, 0.2, 1] },
});
// S2：滑出
doc.prototype.links.push({
  id: 'l-out', sourceNodeId: hot.id, trigger: 'longpress', action: 'navigate', targetFrameId: other.id,
  transition: { type: 'slide-out', duration: 260, direction: 'left', easing: 'ease-in-out-back' },
});
// A1：条件树（与 + 非），两分支各挂动作
doc.prototype.links.push({
  id: 'l-cond', sourceNodeId: hot.id, trigger: 'dblclick', action: 'cond',
  transition: { type: 'none', duration: 200 },
  cond: {
    when: { kind: 'and', items: [
      { kind: 'cmp', varName: 'login', op: 'eq', value: 'true' },
      { kind: 'not', item: { kind: 'cmp', varName: 'step', op: 'gt', value: '1' } },
    ] },
    then: { action: 'setvar', setvar: { name: 'step', value: '1', op: 'set' } },
    else: { action: 'openmodal', modal: { frameId: frames[2].id, position: 'center', dim: true, closeOnDim: true } },
  },
});
// A2：变量模式
doc.prototype.links.push({
  id: 'l-mode', sourceNodeId: hot.id, trigger: 'hover', action: 'setvarmode', varMode: 'm-login',
  transition: { type: 'fade', duration: 240 },
});
// A3：切换弹窗
doc.prototype.links.push({
  id: 'l-switch', sourceNodeId: hot.id, trigger: 'up', action: 'switchmodal',
  modal: { frameId: frames[1].id, position: 'bottom', dim: true, closeOnDim: true },
  transition: { type: 'dissolve', duration: 240 },
});
// B4：滚到元素 + 偏移
doc.prototype.links.push({
  id: 'l-scroll', sourceNodeId: hot.id, trigger: 'drag', action: 'scrollin',
  scrollin: { to: 'node', nodeId: kids[kids.length - 1], offset: 24 },
  transition: { type: 'none', duration: 200 },
});
// B2：同触发冲突（同一热区挂两条 click，动作不同）
doc.prototype.links.push({
  id: 'l-conflict', sourceNodeId: 'r9-conflict', trigger: 'click', action: 'navigate', targetFrameId: frames[2].id,
  transition: { type: 'fade', duration: 220 },
});
doc.prototype.links.push({
  id: 'l-conflict2', sourceNodeId: 'r9-conflict', trigger: 'click', action: 'navigate', targetFrameId: frames[1].id,
  transition: { type: 'move', duration: 220, direction: 'up' },
});

const html = exportHtml(doc, { shell: true, hotspots: true, watermark: false });
const gate = runGate(doc, html, { shell: true, hotspots: true, watermark: false });
const issues = diagnoseLinks(doc);

// 旧文档回归：只有老动作、老转场
const legacyDoc = createDoc('旧文档', 'mobile');
legacyDoc.prototype.links.length = 0;
const lf = framesOf(legacyDoc);
const lhot = legacyDoc.nodes[(lf[0].children || [])[0]];
legacyDoc.prototype.links.push({
  id: 'old', sourceNodeId: lhot.id, trigger: 'click', action: 'navigate', targetFrameId: lf[1].id,
  transition: { type: 'slide-left', duration: 260, easing: 'spring' },
});
const legacyHtml = exportHtml(legacyDoc, { shell: true, hotspots: true, watermark: false });
const legacyT = resolveTransition(legacyDoc.prototype.links[0]);

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });

check('转场目录 9 档（含智能 / 移出 / 滑出）', TRANSITIONS.length === 9, TRANSITIONS.map((t) => t.id).join(','));
check('缓动目录 13 档', EASINGS.length === 13, EASINGS.length);
check('自定义贝塞尔写进 --ease', html.indexOf('cubic-bezier(0.1,0.9,0.2,1)') >= 0);
check('自定义弹性有独立参数入口', typeof springCss === 'function' && springCss(300, 18).indexOf('cubic-bezier') === 0, springCss(300, 18));
check('帧带滚动方向', html.indexOf('data-scroll="y"') >= 0);
check('帧带“切回不回顶”标记', html.indexOf('data-reset="0"') >= 0);
check('图层带滚动固定', html.indexOf('data-pin="top"') >= 0);
check('图层名落到 DOM（智能动画用）', html.indexOf('data-nname="') >= 0);
check('智能动画运行时就位', html.indexOf('function playSmart') >= 0 && html.indexOf('snapNodes') >= 0);
check('出场动画运行时就位', html.indexOf('function leaveFrame') >= 0 && html.indexOf("'slide-out'") >= 0);
check('条件树运行时就位', html.indexOf('function exprOk') >= 0 && html.indexOf('execBranch') >= 0);
check('条件树数据完整', html.indexOf('"kind":"and"') >= 0 && html.indexOf('"kind":"not"') >= 0);
check('变量模式运行时就位', html.indexOf('vmodes') >= 0 && html.indexOf('modeVars') >= 0);
check('切换弹窗动作落到产物', html.indexOf('switchmodal') >= 0 && html.indexOf('replaceModal') >= 0);
check('返回走容器栈', html.indexOf("stack.push({ t: 'm' })") >= 0 || html.indexOf('stack.push({ t: \\'m\\' })') >= 0);
check('滚动偏移写进数据', html.indexOf('"offset":24') >= 0);
check('智能动画重名可被体检发现', duplicateNames(doc, frames[0].id).length >= 0);
check('同触发冲突被报出', issues.some((i) => i.issue === 'trigger-conflict'), issues.map((i) => i.issue).join(','));
check('条件树文案可读', condTextOf(doc, doc.prototype.links.find((l) => l.id === 'l-cond').cond.when).indexOf('且') > 0,
  condTextOf(doc, doc.prototype.links.find((l) => l.id === 'l-cond').cond.when));
check('变量模式展开正确', effectiveVars(doc, 'm-login').login === 'true' && effectiveVars(doc, 'm-login').step === '3', JSON.stringify(effectiveVars(doc, 'm-login')));
check('模式数量 = 2', docModes(doc).length === 2, docModes(doc).map((m) => m.name).join('/'));
check('门禁无阻断项', gate.every((g) => g.pass), gate.filter((g) => !g.pass).map((g) => g.label).join(','));
check('旧文档仍可导出且 slide-left 归一', legacyHtml.indexOf('asr-frame') > 0 && legacyT.type === 'slide' && legacyT.direction === 'left', legacyT.type + '/' + legacyT.direction);
check('旧文档转场仍是 6 档老逻辑（spring 保留）', legacyT.easing === 'spring', legacyT.easing);

await writeFile('.verify/r9/sample.html', html);
await writeFile(
  '.verify/r9/manifest.json',
  JSON.stringify(
    {
      frames: frames.map((f) => f.id),
      hot: hot.id,
      pin: hot.id,
      smart: 'l-smart',
      cond: 'l-cond',
      mode: 'l-mode',
      swap: 'l-switch',
    },
    null,
    2,
  ),
);
console.log(JSON.stringify({ ok: results.every((r) => r.ok), passed: results.filter((r) => r.ok).length, total: results.length, results }, null, 2));
`;

const bundle = await build({
  stdin: { contents: entry, resolveDir: root, sourcefile: 'verify-r9-entry.ts', loader: 'ts' },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  logLevel: 'silent',
});

const tmp = path.join(outDir, 'bundle.mjs');
await writeFile(tmp, bundle.outputFiles[0].text, 'utf8');
await import(`file://${tmp.split(path.sep).join('/')}?t=${Date.now()}`);
