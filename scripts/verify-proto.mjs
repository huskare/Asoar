/**
 * 第四轮 · 原型交互验收（18 条断言，不需要启动界面）。
 *
 * 做法和 verify-export 一样：用 esbuild 把纯 TS 的模型 + 导出器打成一个模块，
 * 在 Node 里生成 HTML，再对“产物本身”做断言 —— 检查的是用户真正拿到的那份文件，
 * 而不是我们心里的设计。浏览器里的点击行为由 verify:ui2 / verify:ui3 兜底。
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();

const entry = `
import { createDoc } from './src/model/doc';
import { exportHtml, runGate } from './src/export/exporter';
import { resolveTransition, diagnoseLinks, unreachableFrames, triggerMs } from './src/model/prototype';
import { framesOf } from './src/model/geometry';

const doc = createDoc('交互验收', 'mobile');
const frames = framesOf(doc);
// 在第一个帧里挑一个文本节点当热区。
const hotspot = Object.values(doc.nodes).find((n) => n.type === 'text' && n.parentId === frames[0].id);

// S1：同一个热区挂三条交互（单击跳转 / 悬停跳转 / 延时打开链接）。
doc.prototype.links.length = 0;
doc.prototype.startFrameId = frames[0].id;
doc.prototype.links.push({
  id: 'l1', sourceNodeId: hotspot.id, trigger: 'click', action: 'navigate', targetFrameId: frames[1].id,
  transition: { type: 'slide', duration: 320, direction: 'up', easing: 'spring' },
});
doc.prototype.links.push({
  id: 'l2', sourceNodeId: hotspot.id, trigger: 'hover', action: 'navigate', targetFrameId: frames[2].id,
  transition: { type: 'dissolve', duration: 200, easing: 'soft' },
});
doc.prototype.links.push({
  id: 'l3', sourceNodeId: hotspot.id, trigger: 'delay', triggerMs: 1200, action: 'url', url: 'https://example.com/x',
  transition: { type: 'none', duration: 260 },
});

const html = exportHtml(doc, { shell: true, hotspots: true, watermark: false });
const gate = runGate(doc, html, { shell: true, hotspots: true, watermark: false });

// 旧文档兼容：V0.1.3 的 slide-left + click 必须仍然可用。
const legacy = { ...doc.prototype.links[0], transition: { type: 'slide-left', duration: 260 }, trigger: 'click' };
const legacyResolved = resolveTransition(legacy);

// 体检：重复 + 自跳 + 不可达
const dupDoc = JSON.parse(JSON.stringify(doc));
dupDoc.prototype.links.push({ ...dupDoc.prototype.links[0], id: 'l4' });
const dupIssues = diagnoseLinks(dupDoc);
const selfDoc = JSON.parse(JSON.stringify(doc));
selfDoc.prototype.links[0].targetFrameId = frames[0].id;
const selfIssues = diagnoseLinks(selfDoc);
const orphanFrame = { ...frames[0], id: 'f9', name: '孤儿帧', children: [] };
const orphanDoc = JSON.parse(JSON.stringify(doc));
orphanDoc.nodes.f9 = orphanFrame;
orphanDoc.pages = doc.pages.map((p) => ({ ...p }));
const orphans = unreachableFrames(orphanDoc);
const orphanGate = runGate(orphanDoc, html, { shell: true, hotspots: true, watermark: false });

const payload = JSON.parse(html.split('id="asr-data">')[1].split('</script>')[0]);

/* ---------------- 第五轮 P2：变量 / 条件 / 弹窗 / 变体 / 滚动 / 新触发 ---------------- */
const p2 = createDoc('P2 验收', 'mobile');
const pf = framesOf(p2);
p2.prototype.links.length = 0;
p2.prototype.startFrameId = pf[0].id;
p2.prototype.variables = [{ name: 'logged', value: 'false' }, { name: 'step', value: '0' }];
const pbase = Object.values(p2.nodes).find((n) => n.type === 'text' && n.parentId === pf[0].id);
const mk = (id, name, parent, type, x, y, w, h) => ({
  ...pbase, id, name, parentId: parent, type, x, y, w, h, children: undefined,
  text: type === 'text' ? { ...pbase.text } : undefined,
});
const pg = mk('pg', '状态组', pf[0].id, 'group', 10, 300, 220, 90);
pg.children = ['ps1', 'ps2'];
p2.nodes.pg = pg;
p2.nodes.ps1 = mk('ps1', '未选中', 'pg', 'rect', 10, 300, 96, 32);
p2.nodes.ps2 = mk('ps2', '已选中', 'pg', 'rect', 10, 300, 96, 32);
// 每个动作一个独立热区，UI 验收里可以分别点，不互相串扰。
const hits = ['av', 'am', 'ac', 'as', 'ad', 'al'];
hits.forEach((id, i) => {
  p2.nodes[id] = mk(id, '热区' + id, pf[0].id, 'rect', 10 + (i % 2) * 120, 420 + Math.floor(i / 2) * 56, 100, 40);
});
pf[0].children = [...(pf[0].children || []), 'pg', ...hits];

const p2link = (id, source, trigger, action, extra = {}) => ({
  id, sourceNodeId: source, trigger, action,
  transition: { type: 'fade', duration: 240, easing: 'ease-out' }, ...extra,
});
p2.prototype.links.push(
  p2link('lv', 'av', 'hovering', 'variant', { variant: { groupId: 'pg', stateId: 'ps2' } }),
  p2link('lm', 'am', 'click', 'openmodal', { modal: { frameId: pf[1].id, position: 'bottom', dim: true, closeOnDim: false } }),
  p2link('lx', 'ac', 'click', 'closemodal'),
  p2link('ls', 'as', 'drag', 'setvar', { setvar: { name: 'step', op: 'inc', value: '' } }),
  p2link('lw', 'as', 'up', 'setvar', { setvar: { name: 'logged', op: 'set', value: 'true' } }),
  p2link('lcond', 'ad', 'down', 'cond', {
    targetFrameId: pf[1].id,
    when: { varName: 'step', op: 'gt', value: '1', otherwiseFrameId: pf[2].id },
  }),
  p2link('lsc', 'al', 'leave', 'scrollin', { scrollin: { to: 'node', nodeId: pbase.id } }),
);
const p2Html = exportHtml(p2, { shell: true, hotspots: false, watermark: false });
const p2Payload = JSON.parse(p2Html.split('id="asr-data">')[1].split('</script>')[0]);
const p2Gate = runGate(p2, p2Html, { shell: true, hotspots: false, watermark: false });
// 缺参数：打开弹窗但没选画板 → 必须被门禁拦住
const badModal = JSON.parse(JSON.stringify(p2));
badModal.prototype.links.find((l) => l.id === 'lm').modal = { position: 'center' };
const badModalGate = runGate(badModal, p2Html, { shell: true, hotspots: false, watermark: false });
// 未定义变量
const badVar = JSON.parse(JSON.stringify(p2));
badVar.prototype.links.find((l) => l.id === 'ls').setvar.name = 'nope';
const badVarIssues = diagnoseLinks(badVar);
// 弹窗帧不该被算作“走不到”
const p2Orphans = unreachableFrames(p2);

globalThis.__proto = {
  hotspotId: hotspot.id,
  html,
  gate,
  payload,
  legacyResolved,
  dupIssues,
  selfIssues,
  orphans: orphans.map((f) => f.name),
  orphanGate,
  triggerMsDelay: triggerMs(doc.prototype.links[2]),
  p2Html,
  p2Payload,
  p2Gate,
  badModalGate,
  badVarIssues,
  p2Orphans: p2Orphans.map((f) => f.name),
  p2ModalFrameId: pf[1].id,
};
`;

const bundled = await build({
  stdin: { contents: entry, resolveDir: root, sourcefile: 'verify-proto-entry.ts', loader: 'ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});

const code = bundled.outputFiles[0].text;
await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const r = globalThis.__proto;
const html = r.html;

const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok: !!ok, detail });

// 1–4 多交互与热区绑定
check('同一热区的三条交互都绑在同一个元素上', new RegExp(`data-link-id="l1 l2 l3"`).test(html));
check('产物保留全部三条交互', Object.keys(r.payload.links).length === 3);
check('交互数据带触发器字段', r.payload.links.l2.trigger === 'hover');
check('延时触发保留自定义时长', r.triggerMsDelay === 1200 && r.payload.links.l3.triggerMs === 1200);

// 5–7 转场四项
check('转场类型进入产物', r.payload.links.l1.transition === 'slide');
check('方向进入产物', r.payload.links.l1.direction === 'up');
check('缓动进入产物', r.payload.links.l1.easing === 'spring');
check('旧值 slide-left 归一为 slide + left', r.legacyResolved.type === 'slide' && r.legacyResolved.direction === 'left');

// 8–11 运行时关键实现
check('CSS 用变量驱动入场动画', /--tx/.test(html) && /@keyframes asrIn/.test(html));
check('单击与双击共存有 220ms 判定窗', /220/.test(html));
check('长按用 pointerdown 计时', /pointerdown/.test(html) && /longpress|triggerMs/.test(html));
check('支持重播消息与 R 键', /asr === 'replay'/.test(html) && /'r' \|\| e.key === 'R'/.test(html));

// 12–15 门禁
check('门禁新增“交互完整性”项', r.gate.some((g) => g.id === 'interactions' && g.severity === 'block'));
check('门禁新增“可达性”提示项', r.gate.some((g) => g.id === 'reachability' && g.severity === 'warn'));
check('重复交互被判出问题', r.dupIssues.some((i) => i.issue === 'duplicate'));
check('自跳被判出问题', r.selfIssues.some((i) => i.issue === 'self-loop'));

// 16–18 可达性与体积
check('不可达帧被识别', r.orphans.includes('孤儿帧'));
check('可达性只提示、不阻断', r.orphanGate.find((g) => g.id === 'reachability').pass === false && r.orphanGate.find((g) => g.id === 'reachability').severity === 'warn');
check('产物仍然离线、且小于 5MB', !/(?:src|href)\s*=\s*["']https?:/i.test(html) && new TextEncoder().encode(html).length < 5 * 1024 * 1024);

/* ---------------- 第五轮 P2 ---------------- */
const P = r.p2Payload;
// 19–21 变量
check('变量初值进入产物', P.vars && P.vars.logged === 'false' && P.vars.step === '0');
check('设置变量带运算方式', P.links.ls.setvar && P.links.ls.setvar.op === 'inc' && P.links.lw.setvar.value === 'true');
check('未定义变量被判出问题', r.badVarIssues.some((i) => i.issue === 'unknown-var'));

// 22–24 条件
check('条件判断带比较与否则分支', P.links.lcond.when && P.links.lcond.when.op === 'gt' && P.links.lcond.when.otherwise.length > 0);
check('条件成立时跳目标帧', P.links.lcond.target.length > 0);
check('运行时实现条件比较', /function compare\(/.test(r.p2Html) && /condOk/.test(r.p2Html));

// 25–27 弹窗
check('弹窗配置进入产物（位置/遮罩/点遮罩关闭）',
  P.links.lm.modal && P.links.lm.modal.position === 'bottom' && P.links.lm.modal.dim === true && P.links.lm.modal.closeOnDim === false);
check('运行时能开窗、关窗、点遮罩关闭', /function openModal\(/.test(r.p2Html) && /function closeModal\(/.test(r.p2Html) && /e.target === layer/.test(r.p2Html));
check('缺弹窗画板被门禁拦住', r.badModalGate.find((g) => g.id === 'links').pass === false);
check('弹窗画板不算“走不到”', !r.p2Orphans.includes('弹窗'));

// 28–29 变体
check('变体切换带状态组与全部状态子树', P.links.lv.variant && P.links.lv.variant.states.length === 2 && P.links.lv.variant.states.some((s) => s.id === 'ps2' && s.ids.includes('ps2')));
check('运行时按状态子树显隐', /function applyVariant\(/.test(r.p2Html) && /querySelector\('\[data-nid=/.test(r.p2Html));

// 30–31 滚动与节点 id
check('容器内滚动带落点与目标元素', P.links.lsc.scrollin && P.links.lsc.scrollin.to === 'node' && P.links.lsc.scrollin.nodeId);
check('节点带上 data-nid（滚动/变体定位用）', new RegExp(`data-nid="${r.hotspotId}"`).test(html));

// 32–33 新触发器
check('五种 P2 触发器都能进产物', ['drag', 'leave', 'down', 'up', 'hovering'].every((t) => r.p2Html.includes(`'${t}'`)));
check('新触发器的监听都实现', /pointermove/.test(r.p2Html) && /mouseleave/.test(r.p2Html) && /mouseenter/.test(r.p2Html) && /'pointerup'|"pointerup"/.test(r.p2Html));

// 34 演示器可见新动作
check('画布标签能描述 P2 动作', r.p2Payload.links.lv.action === 'variant' && r.p2Html.includes('data-link-id'));

const failed = checks.filter((c) => !c.ok);

await mkdir(path.join(root, '.verify'), { recursive: true });
await writeFile(path.join(root, '.verify', 'verify-interactions.html'), html, 'utf8');
await writeFile(path.join(root, '.verify', 'verify-p2.html'), r.p2Html, 'utf8');
await writeFile(
  path.join(root, '.verify', 'verify-interactions.json'),
  JSON.stringify({ checks, passed: checks.length - failed.length, total: checks.length }, null, 2),
  'utf8',
);

console.log(
  JSON.stringify(
    {
      ok: failed.length === 0,
      passed: checks.length - failed.length,
      total: checks.length,
      fails: failed.map((f) => f.name),
    },
    null,
    2,
  ),
);

if (failed.length) process.exit(1);
