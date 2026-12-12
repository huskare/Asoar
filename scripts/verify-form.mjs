/**
 * 第七轮 T0–T4 验收（无需启动界面）：
 * 1) 用预设 + controlFromGroup 造一份 8 种控件齐全的文档；
 * 2) 断言导出物里每种控件都渲染成正确的原生元素，占位层被隐藏；
 * 3) 断言运行时脚本语法可解析、值总线/校验/提交都在；
 * 4) 旧文档（0.1.6 且无控件）导出与基线逐字节一致；
 * 5) 100 个控件的导出耗时与门禁。
 *
 * 产物写到 .verify/verify-form.html，供 Electron 里复验交互。
 */
import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const root = process.cwd();

const entry = `
import { createDoc, createBlankDoc, createNode } from './src/model/doc';
import { PRESETS, materializePreset } from './src/model/presets';
import { controlFromGroup } from './src/model/control';
import { exportHtml, runGate } from './src/export/exporter';

const OPTS = { shell: false, hotspots: false, watermark: true };

/* ---------------- 1. 八种控件齐活的表单页 ---------------- */
const doc = createBlankDoc('第七轮控件验收');
const page = doc.pages[0];
const form = doc.nodes[page.frameIds[0]];
form.h = 1180;
form.name = '资料填写';

const WANT = [
  ['input', '输入框'],
  ['select', '下拉框'],
  ['switch', '开关'],
  ['stepper', '数字步进器'],
  ['rating', '星级评分'],
  ['slider', '滑动条'],
  ['radio', '单选组'],
  ['checkbox', '复选组'],
];

const made = [];
let y = 32;
for (const [kind, name] of WANT) {
  const preset = PRESETS.find((p) => p.name === name);
  const node = materializePreset(doc, preset, 24, y, form.id);
  node.name = preset.name;
  form.children = [...(form.children || []), node.id];
  const spec = controlFromGroup(doc, node);
  node.control = spec;
  made.push({ kind, name, id: node.id, spec });
  y += preset.h + 20;
}

/* 提交按钮：交互落在按钮上，而不是输入框自己（否则点输入框就提交）。 */
const btnPreset = PRESETS.find((p) => p.name === '主要按钮');
const submitBtn = materializePreset(doc, btnPreset, 24, y + 8, form.id);
submitBtn.name = '提交按钮';
form.children = [...(form.children || []), submitBtn.id];

/* 必填 + 手机号正则：验证 T2 的四类规则真的写进了导出物 */
made[0].spec.required = true;
made[0].spec.minLen = 2;
made[0].spec.maxLen = 12;
made[0].spec.pattern = '^1\\\\d{10}$';
made[0].spec.patternHint = '请填写 11 位手机号';
made[3].spec.min = 1;
made[3].spec.max = 9;

/* ---------------- 2. 提交动作 + 结果帧 ---------------- */
const done = createNode({ type: 'frame', name: '提交成功', x: 480, y: 0, w: 390, h: 844 });
doc.nodes[done.id] = done;
doc.nodes[form.id] = form;
if (!doc.nodes[done.id].parentId) doc.nodes[done.id].parentId = null;
page.frameIds = [...page.frameIds, done.id];

doc.prototype.links.push({
  id: 'lk-submit',
  sourceNodeId: submitBtn.id,
  trigger: 'click',
  action: 'submit',
  targetFrameId: done.id,
  submit: { format: 'json' },
  transition: { type: 'fade', duration: 220 },
});

const html = exportHtml(doc, OPTS);
const gate = runGate(doc, html, OPTS);
const dataRaw = /<script type="application\\/json" id="asr-data">([\\s\\S]*?)<\\/script>/.exec(html);
const runtimeSrc = [...html.matchAll(/<script>([\\s\\S]*?)<\\/script>/g)].map((m) => m[1]).join('\\n');

/* ---------------- 3. 旧文档：0.1.6 且无控件，必须逐字节同基线 ---------------- */
const legacy = createDoc('离线验证原型', 'mobile');
legacy.meta.appVersion = '0.1.6';
const legacyHtml = exportHtml(legacy, OPTS);
const legacyGate = runGate(legacy, legacyHtml, OPTS);

/* ---------------- 4. 100 控件导出耗时 ---------------- */
const big = createBlankDoc('百控件压力');
const bigFrame = big.nodes[big.pages[0].frameIds[0]];
bigFrame.h = 12000;
bigFrame.children = [];
const inputPreset = PRESETS.find((p) => p.name === '输入框');
for (let i = 0; i < 100; i++) {
  const n = materializePreset(big, inputPreset, 24, 24 + i * 76, bigFrame.id);
  n.name = inputPreset.name;
  bigFrame.children.push(n.id);
  n.control = controlFromGroup(big, n);
  n.control.name = 'f' + i;
  n.control.required = true;
}
const t0 = Date.now();
const bigHtml = exportHtml(big, OPTS);
const bigMs = Date.now() - t0;
const bigGate = runGate(big, bigHtml, OPTS);

globalThis.__result = {
  made: made.map((m) => ({ kind: m.kind, name: m.name, field: m.spec.name, options: (m.spec.options || []).length })),
  html,
  runtimeSrc,
  dataOk: !!dataRaw,
  data: dataRaw ? JSON.parse(dataRaw[1]) : null,
  gate,
  legacyHtml,
  legacyGate,
  legacyBytes: new TextEncoder().encode(legacyHtml).length,
  bigBytes: new TextEncoder().encode(bigHtml).length,
  bigMs,
  bigGate,
  bytes: new TextEncoder().encode(html).length,
};
`;

const bundled = await build({
  stdin: { contents: entry, resolveDir: root, sourcefile: 'verify-form-entry.ts', loader: 'ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});
const mod = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const r = globalThis.__result;

const problems = [];
const has = (re, why) => {
  if (!re.test(r.html)) problems.push(why);
};

/* 8 种控件 → 原生元素 */
has(/<input class="asr-in" data-ctl-in type="text"/, '单行输入没有渲染成 <input type=text>');
has(/<select class="asr-in asr-sel" data-ctl-in/, '下拉没有渲染成 <select>');
has(/<input class="asr-sw" data-ctl-in type="checkbox"/, '开关没有渲染成 <input type=checkbox>');
has(/<input class="asr-num" data-ctl-in type="number"/, '步进器没有渲染成 <input type=number>');
has(/data-rate="5"/, '星级没有 5 个点击区');
has(/<input class="asr-rg" data-ctl-in type="range"/, '滑条没有渲染成 <input type=range>');
has(/type="radio" name="ctl-/, '单选组没有渲染成 <input type=radio>');
has(/data-opt="2" type="checkbox"/, '复选组没有渲染成多个 <input type=checkbox>');

/* 静态文案层隐藏（占位 / 选中值 / 数值） */
const hidden = (r.html.match(/data-ctl-ph="1"/g) || []).length;
if (hidden !== 3) problems.push(`应隐藏 3 个被接管的文案层，实际 ${hidden}`);

/* 运行时：语法、值总线、校验、提交 */
try {
  new Function(r.runtimeSrc);
} catch (e) {
  problems.push(`运行时脚本语法错误：${e.message}`);
}
if (!/function readValue\(n\)/.test(r.runtimeSrc)) problems.push('运行时缺少值总线 readValue');
if (!/function ctlCheck\(name,quiet\)/.test(r.runtimeSrc)) problems.push('运行时缺少校验 ctlCheck');
if (!/function submitForm\(link\)/.test(r.runtimeSrc)) problems.push('运行时缺少提交 submitForm');
if (!/submittedAt:new Date\(\)\.toISOString\(\)/.test(r.runtimeSrc)) problems.push('提交载荷缺少 submittedAt');
if (!/asr-submit\.json/.test(r.runtimeSrc)) problems.push('提交没有生成 asr-submit.json');
if (!/function ctlCsv\(values\)/.test(r.runtimeSrc)) problems.push('提交缺少 CSV 序列化');
if (!/condOk=function\(link\)/.test(r.runtimeSrc)) problems.push('条件判断没有接值总线');

/* 值总线优先级顺序：控件 > URL > 数据行 > 变量 */
const rvBody = r.runtimeSrc.slice(r.runtimeSrc.indexOf('function readValue(n)'));
const order = ['ctlVal(n)', 'urlQ', 'data.row', 'vars'].map((k) => rvBody.indexOf(k));
if (order.some((i) => i < 0) || !(order[0] < order[1] && order[1] < order[2] && order[2] < order[3])) {
  problems.push('值总线优先级顺序不对（应为 控件 > URL > 数据行 > 变量）');
}

/* 数据块 */
if (!r.dataOk) problems.push('导出物缺少 asr-data');
else {
  const ctls = r.data.ctls || {};
  if (Object.keys(ctls).length !== 8) problems.push(`asr-data.ctls 应有 8 项，实际 ${Object.keys(ctls).length}`);
  for (const m of r.made) {
    const c = ctls[m.field];
    if (!c) problems.push(`缺少控件 ${m.field}`);
    else if (!c.geo || !c.geo.box) problems.push(`控件 ${m.field} 缺少底框几何`);
  }
  const submitLink = (r.data.links || {})['lk-submit'];
  if (!submitLink || submitLink.action !== 'submit' || submitLink.submit.format !== 'json') {
    problems.push('提交动作没有进 asr-data.links');
  }
}

/* 门禁 + 体积 + 旧文档 */
if (!r.gate.every((g) => g.pass)) problems.push('控件文档一致性门禁未全过');
if (!r.legacyGate.every((g) => g.pass)) problems.push('旧文档门禁未全过');
if (r.bytes > 70 * 1024) problems.push(`控件文档 ${(r.bytes / 1024).toFixed(1)}KB 超过 70KB 预算`);

const BASE_FILE = path.join(root, '.verify', 'legacy-baseline-016.html');
const norm = (s) => s.replace(/\b[a-z]_[a-z0-9]{6,}\b/g, 'XID');
let baseHtml = '';
try {
  baseHtml = await readFile(BASE_FILE, 'utf8');
} catch {
  problems.push('缺少旧文档基线 .verify/legacy-baseline-016.html');
}
const legacySha = createHash('sha256').update(norm(r.legacyHtml), 'utf8').digest('hex').toUpperCase().slice(0, 12);
if (baseHtml) {
  const a = norm(baseHtml);
  const b = norm(r.legacyHtml);
  if (a !== b) {
    let i = 0;
    while (i < Math.min(a.length, b.length) && a[i] === b[i]) i += 1;
    problems.push(
      `旧文档导出字节变了（首个差异 @${i}）：基线「${a.slice(Math.max(0, i - 40), i + 60)}」/ 现在「${b.slice(
        Math.max(0, i - 40),
        i + 60,
      )}」`,
    );
  }
}
if (/data-ctl|ctlCheck|asr-submit|__asrReadValue/.test(r.legacyHtml)) {
  problems.push('旧文档里混进了控件运行时');
}

if (r.bigMs > 1500) problems.push(`100 控件导出 ${r.bigMs}ms 超过 1500ms`);
if (!r.bigGate.every((g) => g.pass)) problems.push('100 控件文档门禁未全过');

await mkdir(path.join(root, '.verify'), { recursive: true });
const out = path.join(root, '.verify', 'verify-form.html');
await writeFile(out, r.html, 'utf8');
await writeFile(out.replace(/\.html$/, '.runtime.js'), r.runtimeSrc, 'utf8');
// 旧文档产物单独落一份，字节对不上时能直接 diff（不参与交付）。
await writeFile(out.replace(/\.html$/, '.legacy.html'), r.legacyHtml, 'utf8');

const human = (b) => (b < 1024 ? `${b} B` : `${(b / 1024).toFixed(1)} KB`);
console.log(
  JSON.stringify(
    {
      ok: problems.length === 0,
      controls: r.made,
      size: human(r.bytes),
      legacy: `${human(r.legacyBytes)} · ${legacySha.slice(0, 12)}`,
      big: `${human(r.bigBytes)} · ${r.bigMs}ms`,
      gate: r.gate.map((g) => `${g.pass ? 'PASS' : 'FAIL'} ${g.label}: ${g.detail}`),
      file: out,
      problems,
    },
    null,
    2,
  ),
);
if (problems.length) process.exit(1);
