import type { ControlSpec, FloatSpec, PrototypeLink, PrototypeStep, NodeType, SceneNode, ShowHideEffect, TableColumn, TableModel } from '../../model/types';
import { findPreset } from '../../model/presets';
import { isFloat, resolveFloatSpec } from '../../model/float';
import { datasetById } from '../../model/dataset';
import { TABLE_THEMES } from '../../model/tableThemes';
import type { Session } from './session';
import { AsrError } from './errors';
import { findNodes, type FindQuery } from './query';
import { OP_SPECS } from '../../mcp/authoring';

export type Op = Record<string, unknown>;

/* ------------------------------------------------------------------ */
/* N-03：op 必填参数校验                                                */
/* ------------------------------------------------------------------ */

/** 必填参数的别名（与 ops.ts 里 `op.a ?? op.b` 的写法一一对应；只列代码真的认的）。 */
const REQUIRED_ALIASES: Record<string, Record<string, string[]>> = {
  'frame.clone': { from: ['frame'] },
  'control.set': { node: ['control'] },
  'control.convert': { node: ['control', 'box'] },
  'preset.insert': { frame: ['node'] },
  'float.config': { node: ['float', 'target'] },
  'dataset.import': { tsv: ['text'] },
  'table.column': { table: ['node'] },
  'table.move': { table: ['node'] },
  'table.autofit': { table: ['node'] },
  'table.option': { table: ['node'] },
  'table.theme': { table: ['node'] },
  'table.coladd': { table: ['node'] },
  'table.coldel': { table: ['node'], index: ['col'] },
  'style.update': { style: ['id', 'styleId'] },
  'style.rename': { style: ['id', 'styleId'] },
  'style.duplicate': { style: ['id', 'styleId'] },
  'style.bind': { style: ['id', 'styleId'] },
  'style.delete': { style: ['id', 'styleId'] },
  'link.add': { node: ['source'] },
};

/** 规范里标了 required、但代码自带默认值 / 支持平铺写法（`op.patch ?? op`）的参数（不强制）。 */
const REQUIRED_OPTIONAL = new Set([
  'link.add.action',
  'control.set.patch',
  'node.batchUpdate.patch',
  'node.restyle.filter',
  'node.batchUpdate.filter',
]);

const hasValue = (v: unknown): boolean =>
  v !== undefined && v !== null && !(typeof v === 'string' && !v.trim()) && !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0);

/** 简单的编辑距离（仅用于「是不是想写 X」的提示；不引入依赖）。 */
function near(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[n];
}

/**
 * N-03：执行前校验必填参数。
 * 以前 `node.update` 把 node 写成 id → 去查 id="" 的节点 → 报「节点不存在：(空)」+ 三个画板候选，把人带偏。
 * 现在直接说「node.update 缺少必填参数 node，你写的是 id」。
 */
function validateOpInput(op: Op): void {
  const kind = str(op.op);
  const spec = OP_SPECS.find((s) => s.name === kind);
  if (!spec) return; // 未知 op 由 default 分支报（带 asoard ops 提示）
  const aliases = REQUIRED_ALIASES[kind] ?? {};
  const missing: string[] = [];
  for (const [param, ps] of Object.entries(spec.params)) {
    if (!ps.required) continue;
    if (REQUIRED_OPTIONAL.has(`${kind}.${param}`)) continue;
    if (hasValue(op[param])) continue;
    const alt = aliases[param] ?? [];
    if (alt.some((k) => hasValue(op[k]))) continue;
    missing.push(param);
  }
  if (!missing.length) return;
  const known = new Set<string>(['op', 'dryRun', 'label', ...Object.keys(spec.params), ...Object.values(aliases).flat()]);
  const unknown = Object.keys(op).filter((k) => !known.has(k));
  const tip: string[] = [];
  for (const k of unknown) {
    const kl = k.toLowerCase();
    const scored = missing
      .map((m) => ({
        m,
        d: near(kl, m.toLowerCase()),
        // 参数说明里就提到这个字段名（如 node 的说明是「节点 id（或句柄）」→ 写了 id 大概率是想写 node）
        inDesc: (spec.params[m]?.desc ?? '').toLowerCase().includes(kl),
      }))
      .sort((a, b) => a.d - b.d);
    const best = scored[0];
    if (best && (best.d <= Math.max(2, Math.floor(best.m.length / 2)) || (best.inDesc && kl.length >= 2))) {
      tip.push(`${k} → ${best.m}`);
    }
  }
  const req = Object.entries(spec.params).filter(([, p]) => p.required).map(([k]) => k);
  const detail: Record<string, unknown> = {
    op: kind,
    missing,
    required: req,
    hint: `例：${JSON.stringify(spec.example ?? { op: kind })}；全部字段：asoard ops ${kind}`,
  };
  if (unknown.length) {
    detail.unknown = unknown;
    if (tip.length) detail.hint = `你是不是想写：${tip.join('、')}？ ` + detail.hint;
  }
  throw new AsrError('E_ARGS', `${kind} 缺少必填参数 ${missing.join('、')}${unknown.length ? `（收到未知字段 ${unknown.join('、')}）` : ''}`, detail);
}

export interface OpResult {
  id?: string;
  ids?: string[];
  note: string;
  /** 机器可读的附加结果（control.list 等查询类 op 用）。 */
  data?: unknown;
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

type Handles = Map<string, OpResult>;

function deref(handles: Handles, v: unknown): string {
  const raw = str(v);
  if (!raw) return '';
  const m = /^\$(\d+)(?:\.(id|ids\.(\d+)))?$/.exec(raw);
  if (!m) return raw;
  const hit = handles.get(`$${m[1]}`);
  if (!hit) throw new AsrError('E_NOT_FOUND', `引用的句柄不存在：${raw}`, { hint: '句柄只能指向本批更早的 op' });
  if (m[2] === 'id') return hit.id ?? '';
  if (m[2]?.startsWith('ids')) return hit.ids?.[Number(m[3])] ?? '';
  return hit.id ?? hit.ids?.[0] ?? '';
}

function nodeOf(s: Session, r: string, expect?: NodeType): SceneNode {
  const n = s.doc.nodes[r];
  if (!n) {
    const near = Object.values(s.doc.nodes)
      .filter((x) => x.name?.includes(r))
      .slice(0, 3)
      .map((x) => `${x.id}(${x.name})`);
    throw new AsrError('E_NOT_FOUND', `节点不存在：${r || '(空)'}`, { candidates: near, hint: '先用 asr_inspect 看大纲拿 id' });
  }
  if (expect && n.type !== expect) {
    throw new AsrError('E_VALIDATE', `节点 ${r} 是 ${n.type}，这里需要 ${expect}`, { hint: '检查是否拿组 id 当帧用' });
  }
  return n;
}

function bounds(op: Op, base?: { x: number; y: number }): { x: number; y: number; w: number; h: number } {
  const w = num(op.w, 120);
  const h = num(op.h, 44);
  if (w <= 0 || h <= 0 || w > 4000 || h > 4000) {
    throw new AsrError('E_BAD_BOUNDS', `尺寸不合法：${w}×${h}`, { hint: '合法区间 1–4000' });
  }
  return { x: num(op.x, 0) + (base?.x ?? 0), y: num(op.y, 0) + (base?.y ?? 0), w, h };
}

function firstText(s: Session, root: SceneNode): SceneNode | null {
  const stack: SceneNode[] = [root];
  while (stack.length) {
    const n = stack.shift()!;
    if (n.type === 'text') return n;
    for (const c of n.children ?? []) {
      const cn = s.doc.nodes[c];
      if (cn) stack.push(cn);
    }
  }
  return null;
}

function applyPresetPatch(s: Session, root: SceneNode, patch: Op | undefined): void {
  if (!patch) return;
  if (typeof patch.text === 'string') {
    const t = firstText(s, root);
    if (t) s.store.updateText(t.id, { content: patch.text });
  }
  if (typeof patch.fill === 'string') s.store.updateNode(root.id, { fill: patch.fill }, '改预设底色');
  if (typeof patch.name === 'string') s.store.renameNode(root.id, patch.name);
}

function applyBind(s: Session, nodeId: string, spec: unknown, handles: Handles): void {
  if (!spec || typeof spec !== 'object') return;
  const b = spec as { dataset?: string; datasetId?: string; row?: number; field?: string };
  const raw = deref(handles, str(b.dataset ?? b.datasetId));
  let dsId = '';
  if (raw) {
    const ds = datasetById(s.doc, raw) ?? (s.doc.datasets ?? []).find((d) => d.name === raw) ?? null;
    if (!ds) throw new AsrError('E_NOT_FOUND', `数据集不存在：${raw}`, { hint: 'asr_dataset list 看已有数据集' });
    dsId = ds.id;
  }
  s.store.updateNode(
    nodeId,
    { bind: { ...(dsId ? { datasetId: dsId } : {}), row: num(b.row, 0), ...(b.field ? { field: String(b.field) } : {}) } },
    '绑定数据',
  );
}

function inFrameOf(s: Session, nodeId: string, rootId: string): boolean {
  let cur: SceneNode | undefined = s.doc.nodes[nodeId];
  let guard = 0;
  while (cur && guard++ < 64) {
    if (cur.id === rootId) return true;
    cur = cur.parentId ? s.doc.nodes[cur.parentId] : undefined;
  }
  return false;
}

/** control.set / control.batch 共用的字段白名单与选项归一。 */
const CONTROL_PATCH_KEYS = [
  'name', 'label', 'placeholder', 'required', 'readonly', 'disabled', 'inputType', 'minLen', 'maxLen',
  'min', 'max', 'step', 'decimals', 'minDate', 'maxDate', 'pattern', 'patternHint', 'value', 'options',
  'direction', 'labelGap', 'requiredMessage', 'validateOn', 'errorPos', 'showSuccess', 'onLabel',
  'offLabel', 'showValue', 'onChange',
  // 第二十三轮：按钮控件字段（control.set / control.batch 共用）
  'variant', 'size', 'radius', 'pill', 'widthMode', 'icon', 'iconPos', 'iconOnly', 'loading',
  'selected', 'btnSel', 'submit', 'btnGroup',
  // 第二十五轮 R8：下拉多选 / 可搜索（control.set / control.batch 共用）
  'multiple', 'filterable',
  // 第三十二轮：多选下拉展开层的「全选」行开关（false = 不要全选行）
  'selectAll',
];

function controlPatchOf(prev: ControlSpec | undefined, src: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const k of CONTROL_PATCH_KEYS) if (Object.prototype.hasOwnProperty.call(src, k)) patch[k] = src[k];
  if (Array.isArray(patch.options)) {
    const prevOpts = prev?.options ?? [];
    patch.options = patch.options.map((raw: unknown, i: number) => {
      const o = (raw && typeof raw === 'object' ? raw : { value: String(raw), label: String(raw) }) as Record<string, unknown>;
      return {
        ...o,
        nodeId: o.nodeId ?? prevOpts[i]?.nodeId,
        textNodeId: o.textNodeId ?? prevOpts[i]?.textNodeId,
      };
    });
  }
  return patch;
}

/** 把 op 里的节点引用解析成表格根（节点本身是表格、或落在表格子树里都认）。 */
function tableRootOf(s: Session, ref: unknown, handles: Handles): SceneNode & { table: TableModel } {
  const node = nodeOf(s, deref(handles, ref));
  const root = node.table ? node : s.store.tableRootOf(node.id);
  if (!root || !root.table) throw new AsrError('E_VALIDATE', '这里没有表格', { hint: '先用 preset.insert(table)' });
  return root as SceneNode & { table: TableModel };
}

/** 按 id / 名称找样式；同名跨分类时用 category 消歧。 */
function findStyle(s: Session, ref: string, category?: string): import('../../model/styles').ComponentStyle | undefined {
  const all = s.store.componentStyles();
  const byId = all.find((x) => x.id === ref);
  if (byId) return byId;
  const same = all.filter((x) => x.name === ref);
  if (category) return same.find((x) => x.category === category);
  return same[0];
}

/** style.bind / unbind / migrate 的节点目标：node 单个 或 nodes 数组；支持句柄。 */
function styleTargetIds(s: Session, op: Op, handles: Handles): string[] {
  const ids: string[] = [];
  if (Array.isArray(op.nodes)) {
    for (const x of op.nodes) {
      const id = deref(handles, x);
      if (id) ids.push(nodeOf(s, id).id);
    }
  }
  const ref = op.node ?? op.nodes;
  if (!Array.isArray(op.nodes) && typeof ref === 'string' && ref) ids.push(nodeOf(s, deref(handles, ref)).id);
  return [...new Set(ids)];
}

/** 解析浮窗动作的目标：支持 float:{nodeId}、float:"$n"、targetNode、node2 三种写法。 */
function floatTargetOf(raw: Op, handles: Handles): string {
  const f = raw.float;
  let id = '';
  if (f && typeof f === 'object') id = deref(handles, (f as Op).nodeId ?? (f as Op).id);
  else id = deref(handles, f);
  if (!id) id = deref(handles, raw.targetNode ?? raw.node2 ?? raw.node);
  if (!id) throw new AsrError('E_VALIDATE', '浮窗动作需要目标浮窗节点', { hint: 'float: {nodeId:"<浮窗根 id>"}' });
  return id;
}

/** 动作队列（link.add 的 then）里的一步：把简写字段翻成 PrototypeStep。 */
function stepOf(raw: Op, handles: Handles): PrototypeStep {
  const action = str(raw.action) || 'navigate';
  const step: PrototypeStep = { action: action as PrototypeStep['action'] };
  if (action === 'navigate') {
    const to = deref(handles, raw.to ?? raw.target);
    if (!to) throw new AsrError('E_VALIDATE', 'then.navigate 需要 to', { hint: '目标帧 id' });
    step.targetFrameId = to;
  } else if (action === 'show' || action === 'hide' || action === 'toggle') {
    const nid = deref(handles, raw.targetNode ?? raw.node ?? raw.show);
    if (!nid) throw new AsrError('E_VALIDATE', `then.${action} 需要 targetNode`, { hint: '要显示/隐藏的图层 id' });
    step.showhide = { nodeId: nid, effect: (str(raw.effect) || 'none') as ShowHideEffect, duration: num(raw.effectMs ?? raw.duration, 220) };
  } else if (action === 'settext') {
    const nid = deref(handles, raw.targetNode ?? raw.node);
    if (!nid) throw new AsrError('E_VALIDATE', 'then.settext 需要 targetNode');
    step.settext = { nodeId: nid, text: String(raw.text ?? '') };
  } else if (action === 'setvar') {
    step.setvar = {
      name: str(raw.varName ?? raw.name),
      value: String(raw.value ?? ''),
      op: (str(raw.mode) || 'set') as 'set' | 'toggle' | 'inc',
    };
  } else if (action === 'float.open' || action === 'float.close' || action === 'float.toggle') {
    step.float = { nodeId: floatTargetOf(raw, handles) };
  }
  return step;
}

/** 把 op.filter 翻成 find 的查询条件（字段与 asoard find 一致，支持句柄）。 */
function filterOf(h: Op, handles: Handles): FindQuery {
  const keys = ['frame', 'type', 'text', 'name', 'namePrefix', 'style', 'has', 'visible', 'id', 'limit'] as const;
  const src = (h.filter && typeof h.filter === 'object' ? h.filter : {}) as Record<string, unknown>;
  const q: FindQuery = {};
  let n = 0;
  for (const k of keys) {
    const raw = src[k] ?? h[k];
    if (raw === undefined) continue;
    if (k === 'visible') {
      if (typeof raw === 'boolean') {
        q.visible = raw;
        n += 1;
      }
      continue;
    }
    if (k === 'limit') {
      const v = num(raw, 0);
      if (v > 0) {
        q.limit = v;
        n += 1;
      }
      continue;
    }
    if (typeof raw === 'string' && raw.trim()) {
      (q as Record<string, unknown>)[k] = k === 'frame' || k === 'id' ? deref(handles, raw) || raw : raw.trim();
      n += 1;
    }
  }
  if (!n) {
    throw new AsrError('E_VALIDATE', 'filter 不能为空', {
      hint: '至少给一个条件：frame / type / text / name / namePrefix / style / has / visible / id',
    });
  }
  return q;
}

/** 批量改外观时允许写的字段：只收不会弄坏结构的那些（结构字段请用对应 op）。 */
const RESTYLE_PATCH_KEYS = ['fill', 'stroke', 'radius', 'shadow', 'opacity', 'visible', 'locked', 'text'] as const;

function restylePatchOf(src: Op): Partial<SceneNode> {
  const out: Partial<SceneNode> = {};
  for (const k of RESTYLE_PATCH_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
    if (k === 'text') {
      if (src.text && typeof src.text === 'object') out.text = src.text as SceneNode['text'];
      continue;
    }
    (out as Record<string, unknown>)[k] = src[k];
  }
  return out;
}

/** 把一批节点改成同一个外观：text 是**合并**（只改给的字段），其余浅合并。返回实际改到的条数。 */
function applyRestylePatch(s: Session, ids: string[], patch: Partial<SceneNode>, label: string): number {
  if (!Object.keys(patch).length) return 0;
  let n = 0;
  for (const id of ids) {
    const cur = s.doc.nodes[id];
    if (!cur) continue;
    const one: Partial<SceneNode> = { ...patch };
    if (patch.text !== undefined) {
      if (!cur.text) delete one.text;
      else one.text = { ...cur.text, ...patch.text };
    }
    if (!Object.keys(one).length) continue;
    s.store.updateNode(id, one, label);
    n += 1;
  }
  return n;
}

function hitBrief(hits: ReturnType<typeof findNodes>): Array<{ id: string; type: string; name: string; path: string }> {
  return hits.slice(0, 20).map((h) => ({ id: h.id, type: h.type, name: h.name, path: h.path }));
}

export function runOp(s: Session, op: Op, handles: Handles): OpResult {
  const kind = str(op.op);
  validateOpInput(op);
  const store = s.store;
  switch (kind) {
    case 'frame.add': {
      let frames = store.pageFrames();
      // 新建的空白文档自带一个空「画板 1」：第一次加画板时把它清掉，避免导出停在一张白板上。
      if (frames.length === 1 && frames[0].name === '画板 1' && (frames[0].children?.length ?? 0) === 0) {
        store.setSelection([frames[0].id]);
        store.deleteSelection();
        frames = store.pageFrames();
      }
      const w = num(op.w, 390);
      const h = num(op.h, 844);
      const x = num(op.x, frames.length ? Math.max(...frames.map((f) => f.x + f.w)) + 48 : 0);
      const y = num(op.y, 0);
      const f = store.addFrame({ x, y, w, h }, str(op.name) || `画板 ${frames.length + 1}`);
      if (typeof op.bg === 'string') store.updateNode(f.id, { fill: op.bg }, '设置画板底色');
      if (!s.doc.prototype.startFrameId || !s.doc.nodes[s.doc.prototype.startFrameId]) {
        s.doc.prototype.startFrameId = f.id;
      }
      return { id: f.id, note: `新建画板「${f.name}」${w}×${h}` };
    }
    case 'frame.clone': {
      const src = nodeOf(s, deref(handles, op.from ?? op.frame), 'frame');
      store.setSelection([src.id]);
      store.duplicateSelection();
      const created = store.selection.map((id) => store.doc.nodes[id]).filter((n): n is SceneNode => !!n && n.type === 'frame');
      const f = created[0];
      if (!f) throw new AsrError('E_INTERNAL', '复制画板失败');
      store.updateNode(f.id, { x: src.x + src.w + 48, y: src.y }, '摆放副本');
      if (str(op.name)) store.renameNode(f.id, str(op.name));
      return { id: f.id, note: `复制为「${f.name}」` };
    }
    case 'frame.resize': {
      const f = nodeOf(s, deref(handles, op.frame), 'frame');
      store.setFrameSize(f.id, num(op.w, f.w), num(op.h, f.h));
      return { id: f.id, note: `画板改为 ${num(op.w, f.w)}×${num(op.h, f.h)}` };
    }
    case 'frame.rename': {
      const f = nodeOf(s, deref(handles, op.frame), 'frame');
      store.renameNode(f.id, String(op.name ?? '').trim() || f.name);
      return { id: f.id, note: `改名为「${String(op.name ?? '').trim()}」` };
    }
    case 'node.add': {
      const type = str(op.type) || 'rect';
      const allowed: NodeType[] = ['rect', 'ellipse', 'line', 'text'];
      if (!allowed.includes(type as NodeType)) {
        throw new AsrError('E_VALIDATE', `不支持的图元：${type}`, { hint: 'rect / ellipse / line / text；图片请用 preset（占位图）' });
      }
      const base = str(op.frame) ? nodeOf(s, deref(handles, op.frame), 'frame') : undefined;
      const b = bounds(op, base ? { x: base.x, y: base.y } : undefined);
      const n = store.addShape(type as 'rect' | 'ellipse' | 'line' | 'text', b);
      if (!n) throw new AsrError('E_VALIDATE', '图元落在画板外', { hint: '先 frame.add，或把 at 放在帧内' });
      if (typeof op.fill === 'string') store.updateNode(n.id, { fill: op.fill }, '设置填充');
      if (typeof op.radius === 'number') store.updateNode(n.id, { radius: op.radius }, '设置圆角');
      if (typeof op.name === 'string') store.renameNode(n.id, op.name);
      if (type === 'text' && typeof op.text === 'string') {
        store.updateText(n.id, { content: op.text, ...(typeof op.size === 'number' ? { fontSize: op.size } : {}) });
      }
      return { id: n.id, note: `新建 ${type}` };
    }
    case 'node.update': {
      const n = nodeOf(s, deref(handles, op.node));
      const patch = (op.patch ?? {}) as Partial<SceneNode>;
      store.updateNode(n.id, patch, '批量改属性');
      return { id: n.id, note: `更新 ${n.type}` };
    }
    case 'node.autosize': {
      const n = nodeOf(s, deref(handles, op.node));
      const src = (op.patch ?? op) as Record<string, unknown>;
      if (typeof src.autoW === 'boolean') store.setAutoWidth(n.id, src.autoW);
      if (typeof src.autoH === 'boolean') store.setAutoHeight(n.id, src.autoH);
      if (src.maxW !== undefined) store.setAutoSizeMax(n.id, 'w', typeof src.maxW === 'number' && src.maxW > 0 ? src.maxW : undefined);
      if (src.maxH !== undefined) store.setAutoSizeMax(n.id, 'h', typeof src.maxH === 'number' && src.maxH > 0 ? src.maxH : undefined);
      const cur = s.doc.nodes[n.id];
      return {
        id: n.id,
        note: `尺寸自适应：W ${Math.round(cur.w)}px / H ${Math.round(cur.h)}px`,
        data: { w: Math.round(cur.w), h: Math.round(cur.h), sizing: cur.sizing ?? {} },
      };
    }
    case 'control.set': {
      const n = nodeOf(s, deref(handles, op.node ?? op.control));
      if (!n.control) throw new AsrError('E_VALIDATE', `节点 ${n.name} 不是控件`, { hint: '先 preset.insert（input-row/radio-row 等插入即带 control）' });
      const src = (op.patch ?? op) as Record<string, unknown>;
      const patch = controlPatchOf(n.control, src);
      // 单选 / 复选的选项增删要连静态图层一起处理；其它控件直接 updateControl。
      if (Array.isArray(patch.options) && (n.control.kind === 'radio' || n.control.kind === 'checkbox')) {
        s.store.setControlOptions(n.id, patch.options as Array<{ value: string; label: string; nodeId?: string; textNodeId?: string }>, str(op.label) || '修改选项');
        delete patch.options;
      }
      if (Object.keys(patch).length) {
        store.updateControl(n.id, patch as Parameters<typeof store.updateControl>[1], str(op.label) || '批量修改控件');
      }
      return { id: n.id, note: `更新控件 ${n.control.name}` };
    }
    case 'control.list': {
      const rootId = op.frame ? deref(handles, op.frame) : '';
      if (rootId) {
        const root = nodeOf(s, rootId);
        void root;
      }
      let list = Object.values(s.doc.nodes).filter((n) => !!n.control);
      if (rootId) list = list.filter((n) => inFrameOf(s, n.id, rootId));
      if (typeof op.kind === 'string' && op.kind) list = list.filter((n) => n.control!.kind === op.kind);
      const data = list.map((n) => {
        const c = n.control!;
        return {
          id: n.id,
          name: c.name,
          kind: c.kind,
          inputType: c.inputType ?? '',
          label: c.label ?? '',
          required: !!c.required,
          readonly: !!c.readonly,
          disabled: !!c.disabled,
          value: c.value ?? '',
          options: (c.options ?? []).map((o) => ({ value: o.value, label: o.label })),
          ...(c.onChange?.length ? { onChange: c.onChange } : {}),
        };
      });
      return { note: `共 ${data.length} 个控件`, data };
    }
    case 'control.batch': {
      const src = (op.patch ?? {}) as Record<string, unknown>;
      let targets: SceneNode[] = [];
      if (op.frame) {
        const rootId = deref(handles, op.frame);
        nodeOf(s, rootId);
        targets = Object.values(s.doc.nodes).filter((n) => !!n.control && inFrameOf(s, n.id, rootId));
      } else if (Array.isArray(op.nodes)) {
        targets = op.nodes.map((x) => nodeOf(s, deref(handles, x)));
      } else {
        throw new AsrError('E_VALIDATE', 'control.batch 需要 frame 或 nodes', { hint: '给一个画板 id，批量改它下面全部控件' });
      }
      if (typeof op.kind === 'string' && op.kind) targets = targets.filter((n) => n.control!.kind === op.kind);
      if (typeof op.required === 'boolean') targets = targets.filter((n) => !!n.control!.required === op.required);
      if (typeof op.readonly === 'boolean') targets = targets.filter((n) => !!n.control!.readonly === op.readonly);
      if (!targets.length) throw new AsrError('E_NOT_FOUND', '没有符合条件的控件', { hint: '用 control.list 先看看有哪些控件' });
      const patch = controlPatchOf(targets[0].control, src);
      delete patch.options; // 批量不改选项（选项有图层依赖，挨个改）
      store.updateControls(targets.map((t) => t.id), patch as Parameters<typeof store.updateControls>[1], str(op.label) || '批量修改控件');
      return { ids: targets.map((t) => t.id), note: `批量更新 ${targets.length} 个控件` };
    }
    case 'control.convert': {
      const n = nodeOf(s, deref(handles, op.node ?? op.control ?? op.box));
      if (n.control) return { id: n.id, note: `${n.name} 已经是控件` };
      // 散装按钮：底框 rect + 文字 text 成对，包组并转 button 控件（B13）。
      if (n.type === 'rect' && op.text !== undefined) {
        const txt = nodeOf(s, deref(handles, op.text), 'text');
        const gid = store.convertLooseButton(n.id, txt.id, str(op.name) || undefined);
        if (!gid) {
          throw new AsrError('E_VALIDATE', '这对图层不能转为按钮控件', { hint: '底框与文字必须同父级，且分别为 rect / text' });
        }
        return { id: gid, note: `已转为按钮控件「${(txt.text?.content ?? '').trim() || txt.name}」` };
      }
      if (n.type === 'group') {
        store.convertToControl(n.id);
        const ctl = s.doc.nodes[n.id].control;
        if (!ctl) {
          throw new AsrError('E_VALIDATE', `组「${n.name}」无法识别为控件`, { hint: '组名需对应控件预设，或按约定命名子层（按钮底/按钮文字）' });
        }
        return { id: n.id, note: `已转为控件 ${ctl.name}` };
      }
      throw new AsrError('E_VALIDATE', `节点 ${n.name} 不能转为控件`, { hint: '传控件组 id，或散装按钮的底框 + text 字段' });
    }
    case 'node.delete': {
      const n = nodeOf(s, deref(handles, op.node));
      store.setSelection([n.id]);
      store.deleteSelection();
      return { id: n.id, note: `删除「${n.name}」` };
    }
    case 'node.move': {
      const n = nodeOf(s, deref(handles, op.node));
      const dir = str(op.dir);
      if (!['front', 'back', 'forward', 'backward'].includes(dir)) {
        throw new AsrError('E_VALIDATE', `dir 不合法：${dir}`, { hint: 'front/back/forward/backward' });
      }
      store.setSelection([n.id]);
      store.reorderSelection(dir as 'front' | 'back' | 'forward' | 'backward');
      return { id: n.id, note: `层级调整为 ${dir}` };
    }
    case 'text.set': {
      let id = str(op.node) ? deref(handles, op.node) : '';
      if (id) {
        const n = nodeOf(s, id, 'text');
        store.updateText(n.id, {
          content: String(op.text ?? n.text?.content ?? ''),
          ...(typeof op.size === 'number' ? { fontSize: op.size } : {}),
          ...(typeof op.color === 'string' ? { color: op.color } : {}),
          ...(typeof op.lineHeight === 'number' ? { lineHeight: op.lineHeight } : {}),
          ...(typeof op.align === 'string' ? { align: op.align as 'left' | 'center' | 'right' } : {}),
        });
        if (typeof op.autoW === 'boolean') store.setAutoWidth(n.id, op.autoW);
        if (typeof op.autoH === 'boolean') store.setAutoHeight(n.id, op.autoH);
        applyBind(s, n.id, op.bind, handles);
        return { id: n.id, note: '改文案' };
      }
      const base = str(op.frame) ? nodeOf(s, deref(handles, op.frame), 'frame') : undefined;
      if (!base) throw new AsrError('E_VALIDATE', 'text.set 需要 node 或 frame', { hint: '给一个已存在的文本 id，或用 frame + at 新建' });
      const b = bounds({ w: num(op.w, 320), h: num(op.h, 24), x: num(op.x, 24), y: num(op.y, 24) }, { x: base.x, y: base.y });
      const n = store.addShape('text', b);
      if (!n) throw new AsrError('E_BAD_BOUNDS', '文本落在画板外');
      store.updateText(n.id, {
        content: String(op.text ?? ''),
        fontSize: num(op.size, 15),
        ...(typeof op.color === 'string' ? { color: op.color } : {}),
      });
      if (typeof op.autoW === 'boolean') store.setAutoWidth(n.id, op.autoW);
      if (typeof op.autoH === 'boolean') store.setAutoHeight(n.id, op.autoH);
      applyBind(s, n.id, op.bind, handles);
      return { id: n.id, note: '新建文本' };
    }
    case 'preset.insert': {
      const preset = findPreset(str(op.preset));
      if (!preset) throw new AsrError('E_NOT_FOUND', `没有这个预设：${str(op.preset)}`, { hint: 'asr_preset list 看可用 id' });
      const base = nodeOf(s, deref(handles, op.frame ?? op.node));
      // frame 字段既接受画板，也接受浮窗根：at 相对容器左上角，坐标仍写绝对路径。
      if (base.type !== 'frame' && base.type !== 'group' && !isFloat(base)) {
        throw new AsrError('E_VALIDATE', `预设的容器必须是画板、组或浮窗，收到 ${base.type}`, {
          hint: 'preset.insert {frame:"<画板 / 组 / 浮窗根 id>"}',
        });
      }
      const at = (op.at as [number, number] | undefined) ?? [24, 96];
      const root = store.insertPreset(
        preset,
        { x: base.x + num(at[0], 0), y: base.y + num(at[1], 0) },
        isFloat(base) || base.type === 'group' ? base.id : undefined,
        str(op.styleId) || str(op.styleName)
          ? { styleId: str(op.styleId) || undefined, styleName: str(op.styleName) || undefined }
          : undefined,
      );
      if (!root) throw new AsrError('E_VALIDATE', '预设插入失败', { hint: '确认 at 落在画板内' });
      applyPresetPatch(s, root, (op.patch ?? undefined) as Op | undefined);
      return { id: root.id, note: `插入预设 ${preset.name}` };
    }
    case 'float.config': {
      const n = nodeOf(s, deref(handles, op.node ?? op.float ?? op.target));
      if (!isFloat(n)) throw new AsrError('E_VALIDATE', `节点 ${n.name} 不是浮窗`, { hint: '先 preset.insert {preset:"float-window"}' });
      const src = (op.patch && typeof op.patch === 'object' ? op.patch : op) as Op;
      const patch: FloatSpec = {};
      const PLACEMENTS = ['center', 'top', 'bottom', 'left', 'right', 'custom'];
      const ANIMATIONS = ['none', 'fade', 'scale', 'slide-up', 'slide-right'];
      if (typeof src.defaultOpen === 'boolean') patch.defaultOpen = src.defaultOpen;
      if (typeof src.placement === 'string') {
        if (!PLACEMENTS.includes(src.placement)) {
          throw new AsrError('E_VALIDATE', `placement 不合法：${src.placement}`, { hint: PLACEMENTS.join(' | ') });
        }
        patch.placement = src.placement as FloatSpec['placement'];
      }
      if (src.offset && typeof src.offset === 'object') {
        const o = src.offset as Op;
        patch.offset = { x: num(o.x, 0), y: num(o.y, 0) };
      }
      if (typeof src.mask === 'boolean') patch.mask = src.mask;
      if (typeof src.maskColor === 'string') patch.maskColor = src.maskColor;
      if (typeof src.maskOpacity === 'number') patch.maskOpacity = src.maskOpacity;
      if (typeof src.closeOnMask === 'boolean') patch.closeOnMask = src.closeOnMask;
      if (typeof src.closeOnEsc === 'boolean') patch.closeOnEsc = src.closeOnEsc;
      if (typeof src.zIndex === 'number') patch.zIndex = src.zIndex;
      if (typeof src.topmost === 'boolean') patch.topmost = src.topmost;
      if (typeof src.animation === 'string') {
        if (!ANIMATIONS.includes(src.animation)) {
          throw new AsrError('E_VALIDATE', `animation 不合法：${src.animation}`, { hint: ANIMATIONS.join(' | ') });
        }
        patch.animation = src.animation as FloatSpec['animation'];
      }
      if (typeof src.duration === 'number') patch.duration = src.duration;
      if (typeof src.lockScroll === 'boolean') patch.lockScroll = src.lockScroll;
      if (typeof src.exclusiveGroup === 'string') patch.exclusiveGroup = src.exclusiveGroup;
      if (typeof src.closeButtonId === 'string') patch.closeButtonId = deref(handles, src.closeButtonId);
      store.updateFloat(n.id, patch);
      const applied = resolveFloatSpec(patch, n.float);
      return {
        id: n.id,
        note: `浮窗配置：${applied.placement} / ${applied.mask ? '遮罩' : '无遮罩'} / ${applied.topmost ? '置顶' : '普通层'}`,
      };
    }
    case 'dataset.import': {
      const ds = store.importDataset(String(op.tsv ?? op.text ?? ''), {
        name: str(op.name) || undefined,
        header: op.header === false ? false : true,
        source: 'paste',
      });
      if (!ds) throw new AsrError('E_PARSE', '没有解析到数据', { hint: '用 TSV（Excel 复制）或 CSV' });
      return { id: ds.id, note: `导入数据集「${ds.name}」${ds.rows.length} 行 × ${ds.fields.length} 列` };
    }
    case 'table.bind': {
      const ref = deref(handles, op.table);
      const node = nodeOf(s, ref);
      const root = node.table ? node : store.tableRootOf(node.id);
      if (!root) throw new AsrError('E_VALIDATE', '这里没有表格', { hint: '先用 preset.insert(table)' });
      const dsId = deref(handles, op.dataset);
      const ds = datasetById(s.doc, dsId) ?? (s.doc.datasets ?? []).find((d) => d.name === dsId) ?? null;
      if (!ds) throw new AsrError('E_NOT_FOUND', `数据集不存在：${dsId}`, { hint: 'asr_dataset list' });
      // cols：绑定前先把列数扩/缩到目标值（预设默认 4 列，字段更多时不用手工加列）。
      if (typeof op.cols === 'number') store.setTableColumnCount(root.id, op.cols);
      store.setTableDataset(root.id, ds.id);
      // fields：自定义列 → 字段映射（顺序即列顺序；null = 空列）。省略 = 数据集前 N 个字段。
      if (Array.isArray(op.fields)) {
        store.setTableFieldMap(
          root.id,
          (op.fields as (string | null)[]).map((k) => (k === null || k === undefined ? null : String(k))),
        );
      }
      if (typeof op.pageSize === 'number') store.setTablePageSize(root.id, op.pageSize);
      const applied = store.applyTableDataset(root.id);
      return {
        id: root.id,
        note: `绑定「${ds.name}」${applied ? `→ ${applied.rows} 行 / ${applied.cols} 列` : ''}`,
      };
    }
    case 'table.column': {
      // 列配置：格式（状态/操作/金额/日期/多选框）/ 锁定列 / 宽度 / 颜色 / 规则 / 动作。
      // 支持 columns: [...] 批量，或直接顶层字段配单列（col / index 从 0 起）。
      const root = tableRootOf(s, op.table ?? op.node, handles);
      const list = Array.isArray(op.columns) ? (op.columns as Op[]) : [op];
      const total = root.table.cols.length;
      const applyOne = (c: Op): void => {
        const idx = num(c.col ?? c.index, -1);
        if (idx < 0 || idx >= total) {
          throw new AsrError('E_VALIDATE', `列序号不合法：${idx}`, { hint: `0–${total - 1}（C1 对应 0）` });
        }
        const patch: Partial<TableColumn> = {};
        if (typeof c.w === 'number') patch.w = c.w;
        if (typeof c.align === 'string') patch.align = c.align as TableColumn['align'];
        if (typeof c.numeric === 'boolean') patch.numeric = c.numeric;
        if (typeof c.format === 'string') patch.format = c.format as TableColumn['format'];
        if (typeof c.color === 'string') patch.color = c.color;
        if (typeof c.bold === 'boolean') patch.bold = c.bold;
        if (typeof c.bg === 'string') patch.bg = c.bg;
        if (typeof c.lock === 'string') patch.lock = c.lock as TableColumn['lock'];
        if (typeof c.dot === 'boolean') patch.dot = c.dot;
        if (typeof c.gap === 'number') patch.gap = c.gap;
        if (Array.isArray(c.rules)) patch.rules = c.rules as TableColumn['rules'];
        if (Array.isArray(c.actions)) patch.actions = c.actions as TableColumn['actions'];
        if (c.amount && typeof c.amount === 'object') patch.amount = c.amount as TableColumn['amount'];
        if (typeof c.dateFormat === 'string') patch.dateFormat = c.dateFormat;
        if (c.checkbox && typeof c.checkbox === 'object') patch.checkbox = c.checkbox as TableColumn['checkbox'];
        store.setTableColumn(root.id, idx, patch);
      };
      list.forEach(applyOne);
      return { id: root.id, note: `配置 ${list.length} 列（格式 / 锁定 / 宽度 / 规则）` };
    }
    case 'table.move': {
      const root = tableRootOf(s, op.table ?? op.node, handles);
      const from = num(op.from ?? op.col, -1);
      let to = num(op.to, from);
      if (typeof op.dir === 'string') to = from + (op.dir === 'left' ? -1 : 1);
      const ok = store.moveTableColumn(root.id, from, to);
      if (!ok) throw new AsrError('E_VALIDATE', `移动列失败：${from} → ${to}`, { hint: 'from/to 从 0 起，to 需在列范围内' });
      return { id: root.id, note: `列 C${from + 1} 移到 C${to + 1}` };
    }
    case 'table.autofit': {
      // 一键智能匹配列宽：按「表头 + 全部数据」的文字长度算；传 col 则只算该列。
      const root = tableRootOf(s, op.table ?? op.node, handles);
      if (typeof op.col === 'number') {
        const w = store.autoFitTableColumn(root.id, op.col);
        if (w === null) throw new AsrError('E_VALIDATE', `列序号不合法：${op.col}`);
        return { id: root.id, note: `C${op.col + 1} 智能宽度 ${w}px` };
      }
      const widths = store.autoFitTableColumns(root.id);
      return { id: root.id, note: `智能匹配 ${widths.length} 列宽度（总宽 ${widths.reduce((a, b) => a + b, 0)}px）` };
    }
    case 'table.option': {
      // 表格整体选项：行高 / 正文字号 / 表头字号 / 表头行 / 斑马纹 / 首列加粗。
      const root = tableRootOf(s, op.table ?? op.node, handles);
      const patch: Partial<Pick<TableModel, 'header' | 'zebra' | 'rowh' | 'headerCol' | 'fontSize' | 'headerFontSize' | 'pager'>> = {};
      if (typeof op.header === 'boolean') patch.header = op.header;
      if (typeof op.zebra === 'boolean') patch.zebra = op.zebra;
      if (typeof op.rowh === 'number') patch.rowh = op.rowh;
      if (typeof op.headerCol === 'boolean') patch.headerCol = op.headerCol;
      if (typeof op.fontSize === 'number') patch.fontSize = op.fontSize;
      if (typeof op.headerFontSize === 'number') patch.headerFontSize = op.headerFontSize;
      if (typeof op.pager === 'boolean') patch.pager = op.pager;
      if (!Object.keys(patch).length) {
        throw new AsrError('E_VALIDATE', 'table.option 没有可设置的字段', { hint: 'rowh / fontSize / headerFontSize / header / zebra / headerCol / pager' });
      }
      store.setTableOption(root.id, patch);
      return {
        id: root.id,
        note: `表格选项：行高 ${root.table.rowh}，正文 ${root.table.fontSize ?? '主题'}，表头 ${root.table.headerFontSize ?? '主题'}`,
      };
    }
    case 'table.theme': {
      // 第二十四轮：换整表主题（只改外观与主题自带行高/斑马纹，不动单元格文案/数据）。
      const root = tableRootOf(s, op.table ?? op.node, handles);
      const themeId = str(op.theme ?? op.themeId);
      const hit = TABLE_THEMES.find((t) => t.id === themeId);
      if (!hit) {
        throw new AsrError('E_VALIDATE', `没有这个表格主题：${themeId || '(空)'}`, {
          hint: `可选：${TABLE_THEMES.map((t) => t.id).join(' | ')}`,
          candidates: TABLE_THEMES.map((t) => t.id),
        });
      }
      const touched = store.setTableTheme(root.id, hit.id);
      return { id: root.id, note: touched ? `表格主题 → 「${hit.name}」（${touched} 个单元格）` : `主题已是「${hit.name}」` };
    }
    case 'style.list': {
      const cat = str(op.category);
      let list = store.componentStyles();
      if (cat) list = list.filter((x) => x.category === cat);
      const data = list.map((x) => ({
        id: x.id,
        name: x.name,
        category: x.category,
        groupTag: x.groupTag ?? '',
        origin: x.origin ?? 'local',
        sourceKey: x.sourceKey ?? '',
        refs: store.styleRefCount(x.id),
        slots: x.slots,
      }));
      return { note: `共 ${data.length} 条样式${cat ? `（${cat}）` : ''}`, data };
    }
    case 'style.create': {
      const nodeRef = str(op.node);
      if (nodeRef) {
        const n = nodeOf(s, deref(handles, nodeRef));
        const id = store.createStyleFromNode(n.id, str(op.name) || undefined);
        if (!id) throw new AsrError('E_VALIDATE', `节点「${n.name}」不支持新建样式`);
        return { id, note: `已从「${n.name}」外观新建样式并绑定` };
      }
      const category = str(op.category);
      if (!category) throw new AsrError('E_VALIDATE', 'style.create 需要 node 或 category', { hint: 'node 从现有组件抽取；或 category + slots 直接建' });
      const slots = (op.slots && typeof op.slots === 'object' ? op.slots : {}) as Record<string, Record<string, never>>;
      const id = store.createStyleFromSlots(category, str(op.name) || undefined, slots);
      if (!id) throw new AsrError('E_VALIDATE', `无法新建 ${category} 样式`);
      return { id, note: `新建样式 ${str(op.name) || ''}（${category}）` };
    }
    case 'style.update': {
      const styleId = deref(handles, op.style ?? op.id);
      const hit = findStyle(s, styleId, str(op.category));
      if (!hit) throw new AsrError('E_NOT_FOUND', `样式不存在：${styleId || '(空)'}`, { hint: 'style.list 看可用样式 id / name（同名跨分类时传 category）' });
      if (str(op.name) || str(op.groupTag)) store.renameStyle(hit.id, str(op.name) || hit.name, str(op.groupTag) || hit.groupTag || '');
      let refs = store.styleRefCount(hit.id);
      if (op.slots && typeof op.slots === 'object') {
        refs = store.updateStyleSlots(hit.id, op.slots as Record<string, Record<string, never>>);
      } else {
        const slot = str(op.slot);
        const field = str(op.field);
        if (!slot || !field) {
          throw new AsrError('E_VALIDATE', 'style.update 需要 (slot + field + value) 或 slots', { hint: '例：{"op":"style.update","style":"样式1","slot":"box","field":"fill","value":"#E54D42"}' });
        }
        const value = op.clear === true ? undefined : (op.value as never);
        refs = store.updateStyleField(hit.id, slot, field, value);
      }
      return { id: hit.id, note: `样式「${hit.name}」已更新，${refs} 处引用联动` };
    }
    case 'style.rename': {
      const styleId = deref(handles, op.style ?? op.id);
      const hit = findStyle(s, styleId, str(op.category));
      if (!hit) throw new AsrError('E_NOT_FOUND', `样式不存在：${styleId || '(空)'}`);
      const name = str(op.name).trim();
      if (!name) throw new AsrError('E_VALIDATE', 'style.rename 需要 name');
      store.renameStyle(hit.id, name, typeof op.groupTag === 'string' ? op.groupTag : undefined);
      return { id: hit.id, note: `样式改名为「${name}」` };
    }
    case 'style.duplicate': {
      const styleId = deref(handles, op.style ?? op.id);
      const hit = findStyle(s, styleId, str(op.category));
      if (!hit) throw new AsrError('E_NOT_FOUND', `样式不存在：${styleId || '(空)'}`);
      const id = store.duplicateStyle(hit.id);
      if (!id) throw new AsrError('E_INTERNAL', '复制样式失败');
      const copy = store.componentStyles().find((x) => x.id === id);
      return { id, note: `已复制为「${copy?.name ?? ''}」` };
    }
    case 'style.delete': {
      const styleId = deref(handles, op.style ?? op.id);
      const hit = findStyle(s, styleId, str(op.category));
      if (!hit) throw new AsrError('E_NOT_FOUND', `样式不存在：${styleId || '(空)'}`);
      const mode = str(op.onReferenced);
      if (mode && mode !== 'unbind' && mode !== 'rebind') {
        throw new AsrError('E_VALIDATE', `onReferenced 不合法：${mode}`, { hint: 'unbind | rebind' });
      }
      const res = store.deleteStyle(hit.id, mode ? (mode as 'unbind' | 'rebind') : undefined);
      if (!res.ok) {
        throw new AsrError('E_VALIDATE', `样式「${hit.name}」仍被 ${res.refs} 个组件引用`, {
          hint: '传 onReferenced:"rebind"（改绑同类样式）或 "unbind"（解除绑定保留外观）后重试',
        });
      }
      return { id: hit.id, note: `已删除样式「${hit.name}」${res.refs ? `，处理 ${res.refs} 处引用` : ''}` };
    }
    case 'style.bind': {
      const styleRef = op.style ?? op.styleId;
      const rawStyle = deref(handles, styleRef);
      const style = findStyle(s, rawStyle, str(op.category));
      if (!style) throw new AsrError('E_NOT_FOUND', `样式不存在：${rawStyle || '(空)'}`, { hint: 'style.list 看可用样式（同名跨分类时传 category）' });
      const ids = styleTargetIds(s, op, handles);
      if (!ids.length) throw new AsrError('E_VALIDATE', 'style.bind 需要 node 或 nodes', { hint: 'node:"<组件根 id>" 或 nodes:[...]' });
      const count = store.bindStyle(ids, style.id, op.sync !== false);
      return { ids, note: `已把 ${count} 个组件绑定到「${style.name}」` };
    }
    case 'style.unbind': {
      const ids = styleTargetIds(s, op, handles);
      if (!ids.length) throw new AsrError('E_VALIDATE', 'style.unbind 需要 node 或 nodes');
      const count = store.bindStyle(ids, null);
      return { ids, note: `已解除 ${count} 个组件的样式绑定（外观保持不变）` };
    }
    case 'style.importTemplate': {
      const r = store.applyStyleTemplate(op.template);
      if (!r.ok) throw new AsrError('E_VALIDATE', r.error || '样式模板格式不正确', { hint: '需要 { name, version, tokens, styles:[{id,name,category,slots,...}] }' });
      return { note: `已导入平台样式模板：新增 ${r.added} 条、更新 ${r.updated} 条` };
    }
    case 'style.migrate': {
      const ids = styleTargetIds(s, op, handles);
      const r = store.autoBindMatchingStyles(ids.length ? ids : undefined);
      return { note: `样式迁移：自动匹配绑定 ${r.bound} 个组件，未匹配 ${r.skipped} 个` };
    }
    case 'table.coladd': {
      const root = tableRootOf(s, op.table ?? op.node, handles);
      const before = root.table.cols.length;
      const index = typeof op.index === 'number' ? op.index : undefined;
      store.addTableColumn(root.id, index);
      const now = (s.doc.nodes[root.id] as SceneNode & { table: TableModel }).table.cols.length;
      if (now <= before) {
        throw new AsrError('E_VALIDATE', `未能新增列（当前 ${before} 列）`, { hint: `最多 20 列（TABLE_MAX_COLS）` });
      }
      return { id: root.id, note: `新增一列 → 共 ${now} 列` };
    }
    case 'table.coldel': {
      const root = tableRootOf(s, op.table ?? op.node, handles);
      const before = root.table.cols.length;
      const index = num(op.index ?? op.col, before - 1);
      if (index < 0 || index >= before) {
        throw new AsrError('E_VALIDATE', `列序号不合法：${index}`, { hint: `0–${before - 1}（C1 对应 0）` });
      }
      if (before <= 1) throw new AsrError('E_VALIDATE', '表格至少要保留 1 列');
      store.removeTableColumn(root.id, index);
      const now = (s.doc.nodes[root.id] as SceneNode & { table: TableModel }).table.cols.length;
      return { id: root.id, note: `删除 C${index + 1} → 剩 ${now} 列` };
    }
    case 'states.make': {
      const f = nodeOf(s, deref(handles, op.frame), 'frame');
      const ids = store.generateStateGroup(f.id);
      return { id: ids[0], ids, note: `生成状态组 ${ids.length} 帧` };
    }
    case 'link.add': {
      const src = nodeOf(s, deref(handles, op.node ?? op.source));
      const action = str(op.action) || 'navigate';
      const tableAction = str(op.tableAction) || undefined;
      const trigger = str(op.trigger) || 'click';
      const isFloatAction = action === 'float.open' || action === 'float.close' || action === 'float.toggle';
      const floatId = isFloatAction ? floatTargetOf(op, handles) : '';
      if (floatId && !isFloat(nodeOf(s, floatId))) {
        throw new AsrError('E_VALIDATE', `目标 ${floatId} 不是浮窗`, { hint: '先 preset.insert {preset:"float-window"}' });
      }
      const thenSteps = Array.isArray(op.then) ? (op.then as Op[]).map((x) => stepOf(x, handles)) : undefined;
      if (action === 'navigate' && !tableAction) {
        const to = deref(handles, op.to ?? op.target);
        if (!to) throw new AsrError('E_VALIDATE', 'navigate 需要 to', { hint: '目标帧 id' });
        const transition = (str(op.transition) || 'slide') as PrototypeLink['transition']['type'];
        const id = store.addLink(src.id, to, transition);
        if (!id) throw new AsrError('E_VALIDATE', '连线被拒绝（重复或指向自身）', { hint: '换目标或先删旧线' });
        return { id, note: `连线 ${src.name} → 目标帧` };
      }
      const id = `l_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const link = {
        id,
        sourceNodeId: src.id,
        trigger,
        action,
        transition: {
          type: (str(op.transition) || (action === 'navigate' ? 'slide' : 'fade')) as PrototypeLink['transition']['type'],
          duration: num(op.duration, 220),
          easing: 'ease-out',
        },
        ...(typeof op.to === 'string' ? { targetFrameId: deref(handles, op.to) } : {}),
        ...(typeof op.url === 'string' ? { url: op.url } : {}),
        ...(typeof op.varName === 'string' ? { setvar: { name: op.varName, value: String(op.value ?? '') } } : {}),
        ...(typeof op.modal === 'string' ? { modal: { frameId: deref(handles, op.modal) } } : {}),
        ...(floatId ? { float: { nodeId: floatId } } : {}),
        ...(typeof op.when === 'object' && op.when ? { when: op.when } : {}),
        ...(typeof op.scroll === 'object' && op.scroll ? { scroll: op.scroll } : {}),
        ...(action === 'show' || action === 'hide' || action === 'toggle'
          ? {
              showhide: {
                nodeId: deref(handles, op.targetNode ?? op.showNode ?? op.show),
                effect: (str(op.effect) || 'none') as ShowHideEffect,
                duration: num(op.effectMs ?? op.duration, 220),
              },
            }
          : {}),
        ...(action === 'settext'
          ? { settext: { nodeId: deref(handles, op.targetNode ?? op.node2), text: String(op.text ?? '') } }
          : {}),
        ...(tableAction ? { tableAction } : {}),
        ...(thenSteps && thenSteps.length ? { then: thenSteps } : {}),
      } as unknown as PrototypeLink;
      store.run(`新建交互 · ${action}`, () => {
        store.doc.prototype.links.push(link);
      });
      return {
        id,
        note: `新增 ${action} 交互${tableAction ? `（表格动作「${tableAction}」）` : ''}${thenSteps?.length ? ` + ${thenSteps.length} 步后续` : ''}`,
      };
    }
    case 'link.remove': {
      // 删交互：按 id、或按来源节点（可再加 tableAction 精确定位某个表格动作）。
      const id = str(op.id);
      const srcRef = str(op.node ?? op.source);
      const srcId = srcRef ? deref(handles, srcRef) : '';
      const tableAction = str(op.tableAction);
      if (!id && !srcId) throw new AsrError('E_VALIDATE', 'link.remove 需要 id 或 node', { hint: '按 id 或来源节点删除交互' });
      const before = store.doc.prototype.links.length;
      store.run('删除交互', () => {
        store.doc.prototype.links = store.doc.prototype.links.filter((l) => {
          if (id) return l.id !== id;
          if (srcId && l.sourceNodeId !== srcId) return true;
          if (tableAction && l.tableAction !== tableAction) return true;
          return false;
        });
      });
      const removed = before - store.doc.prototype.links.length;
      if (!removed) throw new AsrError('E_NOT_FOUND', '没有匹配的交互可删', { hint: '用 id / node / tableAction 定位' });
      return { note: `删除 ${removed} 条交互` };
    }
    case 'component.make': {
      const ref = deref(handles, op.node);
      store.setSelection([nodeOf(s, ref).id]);
      store.createComponentFromSelection();
      return { note: '已转为主组件' };
    }
    case 'component.instance': {
      const ref = deref(handles, op.component);
      const node = nodeOf(s, ref);
      const inst = store.insertInstance(node.id);
      if (!inst) throw new AsrError('E_VALIDATE', '实例化失败', { hint: '确认这是主组件' });
      return { id: inst.id, note: '插入实例' };
    }
    case 'component.clear': {
      // 第二十五轮 R11：清理「伪母版」——控件 / 表格 / 列表 / 面板 / 浮窗 不该再打 isComponent。
      const blockOnly = op.blockOnly !== false;
      const n = store.clearMasterFlags(blockOnly);
      return { note: `清掉 ${n} 个母版标（${blockOnly ? '仅块级' : '全部'}）`, data: { cleared: n } };
    }
    case 'node.restyle': {
      // O4（第二十九轮）：按 filter 批量换外观 / 换样式——堵住「整批改样式只能手写脚本改 JSON」的口子。
      // filter 复用 asoard find 的查询语义；dryRun 先告诉你将影响哪些节点，再执行。
      const q = filterOf(op, handles);
      const hits = findNodes(s.doc, q);
      const to = (op.to && typeof op.to === 'object' ? op.to : {}) as Op;
      const styleRef = str(to.styleId) || str(to.styleName) || str(to.style);
      const patch = restylePatchOf(to.patch && typeof to.patch === 'object' ? (to.patch as Op) : to);
      if (!styleRef && !Object.keys(patch).length) {
        throw new AsrError('E_VALIDATE', 'node.restyle 需要 to.styleId/styleName 或 to 里的外观字段（fill/stroke/radius/shadow/opacity/text）', {
          hint: '例：{"op":"node.restyle","filter":{"frame":"<帧>","namePrefix":"G.dlg."},"to":{"styleId":"cs_xxx"}}',
        });
      }
      if (op.dryRun === true) {
        return {
          note: `dryRun：将影响 ${hits.length} 个节点` + (styleRef ? `（样式 ${styleRef}）` : '') + (Object.keys(patch).length ? `（改 ${Object.keys(patch).join('/')}）` : ''),
          data: { count: hits.length, sample: hitBrief(hits) },
        };
      }
      if (!hits.length) throw new AsrError('E_NOT_FOUND', '没有符合条件的节点', { hint: '把 filter 放宽，或用 asoard find 先试一下' });
      let styled = 0;
      if (styleRef) {
        const st = findStyle(s, deref(handles, styleRef) || styleRef, str(to.category) || undefined);
        if (!st) throw new AsrError('E_NOT_FOUND', `样式不存在：${styleRef}`, { hint: 'style.list 看可用样式 id / name' });
        styled = s.store.bindStyle(hits.map((h) => h.id), st.id, to.sync !== false);
      }
      const patched = applyRestylePatch(s, hits.map((h) => h.id), patch, str(op.label) || '批量改外观');
      return {
        ids: hits.map((h) => h.id),
        note: `批量改外观：命中 ${hits.length} 个节点` + (styleRef ? `，套样式 ${styled} 个` : '') + (patched ? `，改属性 ${patched} 个` : ''),
        data: { count: hits.length, styled, patched },
      };
    }
    case 'node.batchUpdate': {
      // O4：带 filter 的批量更新（任意外观 patch，text 合并语义）——比手写脚本少一次踩坑。
      const q = filterOf(op, handles);
      const hits = findNodes(s.doc, q);
      const patch = restylePatchOf((op.patch && typeof op.patch === 'object' ? op.patch : op) as Op);
      if (!Object.keys(patch).length) {
        throw new AsrError('E_VALIDATE', 'node.batchUpdate 需要 patch（fill/stroke/radius/shadow/opacity/visible/locked/text）');
      }
      if (op.dryRun === true) {
        return { note: `dryRun：将影响 ${hits.length} 个节点（改 ${Object.keys(patch).join('/')}）`, data: { count: hits.length, sample: hitBrief(hits) } };
      }
      if (!hits.length) throw new AsrError('E_NOT_FOUND', '没有符合条件的节点', { hint: '把 filter 放宽，或用 asoard find 先试一下' });
      const patched = applyRestylePatch(s, hits.map((h) => h.id), patch, str(op.label) || '批量改属性');
      return { ids: hits.map((h) => h.id), note: `批量更新：命中 ${hits.length} 个节点，改属性 ${patched} 个`, data: { count: hits.length, patched } };
    }
    default:
      throw new AsrError('E_VALIDATE', `未知 op：${kind || '(空)'}`, {
        hint: '用 asoard ops（或 MCP 资源 asr://schema/op）查看全部 op 字段与示例；生成规范见 asoard guide',
      });
  }
}

export function runOps(s: Session, ops: Op[], label = '批量编辑'): { results: OpResult[]; handles: Record<string, OpResult> } {
  const handles: Handles = new Map();
  const results: OpResult[] = [];
  s.transact(label, () => {
    ops.forEach((op, i) => {
      const res = runOp(s, op, handles);
      handles.set(`$${i}`, res);
      results.push(res);
    });
  });
  return { results, handles: Object.fromEntries(handles) };
}




