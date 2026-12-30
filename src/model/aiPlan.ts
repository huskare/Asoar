/**
 * 第二十四轮：编辑器内 AI 助手的「变更计划」引擎。
 *
 * 安全口径（确认页里承诺的「怎么保证不乱改」）：
 * 1. 在文档**副本**（structuredClone + 独立 EditorStore）上试跑模型给的 ops；
 * 2. 对比副本前后得到「字段级」差异（改前 → 改后），生成可核对的变更计划卡；
 * 3. 顺带跑一遍导出体检（runGate）；有阻断项就不允许应用；
 * 4. 用户点「应用到画布」才在真实 store 上以**一条事务 / 一条撤销记录**执行。
 */
import type { AsoarDoc, ControlSpec, NodeId, SceneNode, TableModel, PrototypeLink } from './types';
import { EditorStore } from './store';
import type { Session } from '../cli/core/session';
import { runOps, type Op, type OpResult } from '../cli/core/ops';
import { AsrError } from '../cli/core/errors';
import { exportHtml, runGate } from '../export/exporter';
import { TABLE_THEMES, tableThemeById } from './tableThemes';

export interface PlanItem {
  field: string;
  before: string;
  after: string;
  /** 改前 / 改后是颜色时的色块 */
  colorBefore?: string;
  colorAfter?: string;
}

export interface PlanGroup {
  title: string;
  glyph: string;
  items: PlanItem[];
}

export interface AIPlan {
  id: string;
  createdAt: number;
  reply: string;
  ops: Op[];
  groups: PlanGroup[];
  notes: string[];
  /** 改动条数（= 所有 group 的 items 数） */
  count: number;
  /** 干跑 ops + 体检 */
  gatePass: boolean;
  gateBlocked: string[];
  gateNotes: string[];
  /** 影响到的顶层对象（用于「只改这 N 个对象」） */
  targets: string[];
  status: 'pending' | 'invalid' | 'applied' | 'undone' | 'discarded';
  error?: string;
  /** 应用时写进撤销栈的标签；撤销前核对栈顶就是它 */
  label?: string;
  appliedAt?: number;
}

const rid = (p: string): string => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* ------------------------------------------------------------------ */
/* 小工具：标签 / 颜色 / 截断                                            */
/* ------------------------------------------------------------------ */

const r1 = (v: number): string => String(Math.round(v * 10) / 10);
const clip = (s: string, n = 24): string => (s.length > n ? `${s.slice(0, n)}…` : s);

const COLOR_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
const colorOf = (v: unknown): string | undefined => (typeof v === 'string' && COLOR_RE.test(v) ? v : undefined);

const ALIGN_LABEL: Record<string, string> = { left: '左对齐', center: '居中', right: '右对齐' };
const FORMAT_LABEL: Record<string, string> = { text: '文本', status: '状态标签', action: '操作链接', amount: '金额', date: '日期', checkbox: '多选框' };
const LOCK_LABEL: Record<string, string> = { none: '不锁定', left: '锁左', right: '锁右' };
const VARIANT_LABEL: Record<string, string> = {
  primary: '主按钮',
  secondary: '次按钮',
  ghost: '幽灵按钮',
  text: '文字按钮',
  danger: '危险按钮',
  link: '链接按钮',
};
const SIZE_LABEL: Record<string, string> = { xs: 'xs 22', sm: 'sm 28', md: 'md 36', lg: 'lg 44' };
const WIDTH_LABEL: Record<string, string> = { fixed: '固定', auto: '随文字', block: '撑满' };
const KIND_LABEL: Record<string, string> = {
  input: '输入框',
  textarea: '多行文本',
  select: '下拉',
  switch: '开关',
  stepper: '步进器',
  rating: '星级',
  slider: '滑条',
  radio: '单选',
  checkbox: '复选',
  button: '按钮',
};
const TYPE_LABEL: Record<string, string> = {
  frame: '画板',
  group: '组',
  rect: '矩形',
  ellipse: '椭圆',
  line: '线',
  text: '文字',
  image: '图片',
};

export function typeLabelOf(_doc: AsoarDoc, n: SceneNode): string {
  if (n.table) return '表格';
  if (n.control) return KIND_LABEL[n.control.kind] ?? '控件';
  return TYPE_LABEL[n.type] ?? n.type;
}

export function glyphOf(n: SceneNode): string {
  if (n.table) return '▦';
  if (n.control) return n.control.kind === 'button' ? '▭' : '▤';
  switch (n.type) {
    case 'frame':
      return '▣';
    case 'text':
      return 'T';
    case 'group':
      return '▤';
    case 'rect':
      return '▢';
    case 'ellipse':
      return '◯';
    case 'line':
      return '／';
    case 'image':
      return '▧';
    default:
      return '◇';
  }
}

export function nodeNameOf(doc: AsoarDoc, n: SceneNode): string {
  const nm = (n.name ?? '').trim();
  if (n.type === 'text') {
    const t = (n.text?.content ?? '').trim();
    if (t && (!nm || nm === '文字' || /^文本/.test(nm))) return t;
  }
  if (n.control && n.control.kind === 'button') {
    const lb = (n.control.label ?? '').trim();
    if (lb && (!nm || /^按钮/.test(nm) || /^btn/i.test(nm))) return lb;
  }
  return nm || typeLabelOf(doc, n);
}

/** 计划卡里的对象标题，如「表格 · 持仓列表」 */
export function nodeTitleOf(doc: AsoarDoc, n: SceneNode): string {
  return `${typeLabelOf(doc, n)} · ${clip(nodeNameOf(doc, n), 14)}`;
}

function fmtColor(v: unknown): string {
  if (typeof v === 'string') return COLOR_RE.test(v) ? v.toUpperCase() : v || '无';
  if (v === null || v === undefined) return '无';
  return '渐变';
}
function fmtStroke(v: SceneNode['stroke']): string {
  if (!v) return '无';
  return `${fmtColor(v.color)} · ${r1(v.width)}px`;
}
function fmtShadow(v: SceneNode['shadow']): string {
  if (!v || v === 'none') return '无';
  if (typeof v === 'string') return v;
  return `自定义 (${r1(v.x)}, ${r1(v.y)}, ${r1(v.blur)})`;
}
function fmtText(v: unknown): string {
  if (v === true) return '开';
  if (v === false) return '关';
  if (v === null || v === undefined || v === '') return '—';
  return String(v);
}

/* ------------------------------------------------------------------ */
/* 差异 → 计划分组                                                       */
/* ------------------------------------------------------------------ */

function descendantsOfId(doc: AsoarDoc, id: NodeId): NodeId[] {
  const out: NodeId[] = [];
  const stack = [...(doc.nodes[id]?.children ?? [])];
  const seen = new Set<string>();
  while (stack.length) {
    const c = stack.pop()!;
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(c);
    const n = doc.nodes[c];
    if (n?.children?.length) stack.push(...n.children);
  }
  return out;
}

const CTRL_FIELDS: Array<{ k: keyof ControlSpec; label: string; map?: Record<string, string> }> = [
  { k: 'name', label: '字段名' },
  { k: 'label', label: '标签' },
  { k: 'placeholder', label: '占位文案' },
  { k: 'required', label: '必填' },
  { k: 'disabled', label: '禁用' },
  { k: 'readonly', label: '只读' },
  { k: 'value', label: '默认值' },
  { k: 'inputType', label: '输入类型' },
  { k: 'variant', label: '按钮变体', map: VARIANT_LABEL },
  { k: 'size', label: '按钮尺寸', map: SIZE_LABEL },
  { k: 'radius', label: '圆角' },
  { k: 'pill', label: '胶囊圆角' },
  { k: 'widthMode', label: '宽度模式', map: WIDTH_LABEL },
  { k: 'icon', label: '图标' },
  { k: 'iconPos', label: '图标位置', map: { left: '左', right: '右' } },
  { k: 'iconOnly', label: '纯图标' },
  { k: 'loading', label: '加载中' },
  { k: 'selected', label: '选中态' },
  { k: 'submit', label: '点击提交' },
  { k: 'btnGroup', label: '按钮组' },
  { k: 'labelGap', label: '标签间距' },
  { k: 'direction', label: '排列方向', map: { row: '横排', wrap: '自动换行', column: '竖排' } },
  { k: 'min', label: '最小值' },
  { k: 'max', label: '最大值' },
  { k: 'step', label: '步进' },
  { k: 'minLen', label: '最小长度' },
  { k: 'maxLen', label: '最大长度' },
  { k: 'decimals', label: '小数位' },
  { k: 'onLabel', label: '开文案' },
  { k: 'offLabel', label: '关文案' },
  { k: 'showValue', label: '显示数值' },
  { k: 'requiredMessage', label: '必填提示' },
  { k: 'validateOn', label: '校验时机' },
  { k: 'errorPos', label: '错误位置' },
  { k: 'showSuccess', label: '通过样式' },
  { k: 'patternHint', label: '校验提示' },
  { k: 'pattern', label: '正则' },
  { k: 'minDate', label: '最早日期' },
  { k: 'maxDate', label: '最晚日期' },
];

function controlItems(b: ControlSpec, a: ControlSpec): PlanItem[] {
  const out: PlanItem[] = [];
  for (const f of CTRL_FIELDS) {
    const v1 = b[f.k] as unknown;
    const v2 = a[f.k] as unknown;
    if (JSON.stringify(v1) === JSON.stringify(v2)) continue;
    const fmt = (v: unknown): string => {
      if (typeof v === 'boolean') return v ? '开' : '关';
      if (v === undefined || v === null || v === '') return '—';
      if (f.map && typeof v === 'string') return f.map[v] ?? v;
      return String(v);
    };
    out.push({ field: f.label, before: fmt(v1), after: fmt(v2) });
  }
  const opts1 = (b.options ?? []).map((o) => o.label).join(' / ');
  const opts2 = (a.options ?? []).map((o) => o.label).join(' / ');
  if (opts1 !== opts2) out.push({ field: '选项', before: opts1 || '—', after: opts2 || '—' });
  return out;
}

function tableHeaderLabel(doc: AsoarDoc, model: TableModel, col: number): string {
  if (!model.header || !model.cells?.[0]) return '';
  const cid = model.cells[0][col];
  const cell = cid ? doc.nodes[cid] : undefined;
  return (cell?.text?.content ?? '').trim();
}

function rulesText(rules: TableModel['cols'][number]['rules']): string {
  const rs = rules ?? [];
  if (!rs.length) return '无';
  return rs
    .map((r) => `${r.values?.length ? r.values.join('/') : '其余'}→${r.color}`)
    .join('；');
}
function actionsText(actions: TableModel['cols'][number]['actions']): string {
  const as = actions ?? [];
  return as.length ? as.map((x) => x.name).join(' / ') : '无';
}

function tableItems(doc: AsoarDoc, b: TableModel, a: TableModel): PlanItem[] {
  const out: PlanItem[] = [];
  const push = (field: string, before: string, after: string): void => {
    out.push({ field, before, after });
  };
  if (b.themeId !== a.themeId) push('主题', tableThemeById(b.themeId).name, tableThemeById(a.themeId).name);
  if (b.rowh !== a.rowh) push('行高', `${b.rowh}px`, `${a.rowh}px`);
  if ((b.fontSize ?? 0) !== (a.fontSize ?? 0)) push('正文字号', fmtText(b.fontSize), fmtText(a.fontSize));
  if ((b.headerFontSize ?? 0) !== (a.headerFontSize ?? 0)) {
    push('表头字号', fmtText(b.headerFontSize), fmtText(a.headerFontSize));
  }
  if (b.header !== a.header) push('表头行', b.header ? '显示' : '隐藏', a.header ? '显示' : '隐藏');
  if (b.zebra !== a.zebra) push('斑马纹', b.zebra ? '开' : '关', a.zebra ? '开' : '关');
  if (b.headerCol !== a.headerCol) push('首列加粗', b.headerCol ? '开' : '关', a.headerCol ? '开' : '关');
  if ((b.pageSize ?? 0) !== (a.pageSize ?? 0)) push('每页行数', fmtText(b.pageSize), fmtText(a.pageSize));

  const max = Math.max(b.cols.length, a.cols.length);
  for (let i = 0; i < max; i += 1) {
    const name = clip(tableHeaderLabel(doc, a, i) || tableHeaderLabel(doc, b, i) || '', 8);
    const base = `列 C${i + 1}${name ? `「${name}」` : ''}`;
    if (i >= b.cols.length) {
      const c = a.cols[i];
      push(base, '—', `新增 · ${Math.round(c.w)}px · ${ALIGN_LABEL[c.align] ?? c.align}`);
      continue;
    }
    if (i >= a.cols.length) {
      const c = b.cols[i];
      push(base, `删除 · ${Math.round(c.w)}px`, '—');
      continue;
    }
    const cb = b.cols[i];
    const ca = a.cols[i];
    if (cb.w !== ca.w) push(`${base} 宽度`, `${Math.round(cb.w)}px`, `${Math.round(ca.w)}px`);
    if (cb.align !== ca.align) push(`${base} 对齐`, ALIGN_LABEL[cb.align] ?? cb.align, ALIGN_LABEL[ca.align] ?? ca.align);
    if ((cb.format ?? 'text') !== (ca.format ?? 'text')) {
      push(`${base} 格式`, FORMAT_LABEL[cb.format ?? 'text'] ?? '文本', FORMAT_LABEL[ca.format ?? 'text'] ?? '文本');
    }
    if ((cb.color ?? '') !== (ca.color ?? '')) {
      out.push({
        field: `${base} 文字色`,
        before: fmtColor(cb.color),
        after: fmtColor(ca.color),
        colorBefore: colorOf(cb.color),
        colorAfter: colorOf(ca.color),
      });
    }
    if ((cb.bg ?? '') !== (ca.bg ?? '')) {
      out.push({
        field: `${base} 底色`,
        before: fmtColor(cb.bg),
        after: fmtColor(ca.bg),
        colorBefore: colorOf(cb.bg),
        colorAfter: colorOf(ca.bg),
      });
    }
    if (!!cb.bold !== !!ca.bold) push(`${base} 加粗`, cb.bold ? '开' : '关', ca.bold ? '开' : '关');
    if (!!cb.numeric !== !!ca.numeric) push(`${base} 数字列`, cb.numeric ? '开' : '关', ca.numeric ? '开' : '关');
    if ((cb.lock ?? 'none') !== (ca.lock ?? 'none')) {
      push(`${base} 锁定`, LOCK_LABEL[cb.lock ?? 'none'] ?? '不锁定', LOCK_LABEL[ca.lock ?? 'none'] ?? '不锁定');
    }
    if (JSON.stringify(cb.rules ?? []) !== JSON.stringify(ca.rules ?? [])) {
      push(`${base} 状态规则`, rulesText(cb.rules), rulesText(ca.rules));
    }
    if (JSON.stringify(cb.actions ?? []) !== JSON.stringify(ca.actions ?? [])) {
      push(`${base} 操作动作`, actionsText(cb.actions), actionsText(ca.actions));
    }
    if (JSON.stringify(cb.amount ?? null) !== JSON.stringify(ca.amount ?? null)) {
      push(`${base} 金额格式`, cb.amount ? '已设' : '无', ca.amount ? '已设' : '无');
    }
    if ((cb.dateFormat ?? '') !== (ca.dateFormat ?? '')) {
      push(`${base} 日期格式`, cb.dateFormat || '默认', ca.dateFormat || '默认');
    }
  }
  const dsName = (id: string | undefined): string => (id ? (doc.datasets ?? []).find((d) => d.id === id)?.name ?? id : '未绑定');
  if ((b.datasetId ?? '') !== (a.datasetId ?? '')) push('数据源', dsName(b.datasetId), dsName(a.datasetId));
  if (JSON.stringify(b.fieldMap ?? null) !== JSON.stringify(a.fieldMap ?? null)) {
    push('字段映射', (b.fieldMap ?? []).map((x) => x ?? '—').join(',') || '默认', (a.fieldMap ?? []).map((x) => x ?? '—').join(',') || '默认');
  }
  return out;
}

function baseNodeItems(b: SceneNode, a: SceneNode): PlanItem[] {
  const out: PlanItem[] = [];
  const push = (field: string, before: string, after: string, colorBefore?: string, colorAfter?: string): void => {
    out.push({ field, before, after, colorBefore, colorAfter });
  };
  if (b.name !== a.name) push('名称', b.name || '—', a.name || '—');
  if (b.x !== a.x || b.y !== a.y) push('位置', `(${Math.round(b.x)}, ${Math.round(b.y)})`, `(${Math.round(a.x)}, ${Math.round(a.y)})`);
  if (b.w !== a.w || b.h !== a.h) push('尺寸', `${r1(b.w)}×${r1(b.h)}`, `${r1(a.w)}×${r1(a.h)}`);
  if (JSON.stringify(b.fill) !== JSON.stringify(a.fill)) {
    push('填充', fmtColor(b.fill), fmtColor(a.fill), colorOf(b.fill), colorOf(a.fill));
  }
  if (b.radius !== a.radius) push('圆角', `${b.radius}`, `${a.radius}`);
  if (b.opacity !== a.opacity) push('不透明度', r1(b.opacity), r1(a.opacity));
  if (b.rotation !== a.rotation) push('旋转', `${b.rotation}°`, `${a.rotation}°`);
  if (b.visible !== a.visible) push('可见', b.visible ? '显示' : '隐藏', a.visible ? '显示' : '隐藏');
  if (b.locked !== a.locked) push('锁定', b.locked ? '锁定' : '解锁', a.locked ? '锁定' : '解锁');
  if (JSON.stringify(b.stroke) !== JSON.stringify(a.stroke)) push('描边', fmtStroke(b.stroke), fmtStroke(a.stroke));
  if (JSON.stringify(b.shadow) !== JSON.stringify(a.shadow)) push('阴影', fmtShadow(b.shadow), fmtShadow(a.shadow));

  if (b.text && a.text) {
    const t1 = b.text;
    const t2 = a.text;
    if (t1.content !== t2.content) push('文案', `「${clip(t1.content, 20)}」`, `「${clip(t2.content, 20)}」`);
    if (t1.fontSize !== t2.fontSize) push('字号', `${t1.fontSize}`, `${t2.fontSize}`);
    if (t1.color !== t2.color) push('文字色', fmtColor(t1.color), fmtColor(t2.color), colorOf(t1.color), colorOf(t2.color));
    if (t1.align !== t2.align) push('对齐', ALIGN_LABEL[t1.align] ?? t1.align, ALIGN_LABEL[t2.align] ?? t2.align);
    if (t1.fontWeight !== t2.fontWeight) push('字重', `${t1.fontWeight}`, `${t2.fontWeight}`);
    if (t1.lineHeight !== t2.lineHeight) push('行高', `${t1.lineHeight}`, `${t2.lineHeight}`);
    if (t1.letterSpacing !== t2.letterSpacing) push('字间距', `${t1.letterSpacing}`, `${t2.letterSpacing}`);
    if (!!t1.italic !== !!t2.italic) push('斜体', t1.italic ? '开' : '关', t2.italic ? '开' : '关');
  }
  return out;
}

function describeNewNode(doc: AsoarDoc, n: SceneNode, model?: { table?: TableModel }): string {
  if (n.table || model?.table) {
    const t = n.table ?? model!.table!;
    const rows = Math.max(0, t.cells.length - (t.header ? 1 : 0));
    return `表格 · ${t.cols.length} 列 × ${rows} 行`;
  }
  if (n.control) return `${KIND_LABEL[n.control.kind] ?? '控件'}「${clip(nodeNameOf(doc, n), 12)}」`;
  if (n.type === 'frame') return `画板 ${Math.round(n.w)}×${Math.round(n.h)}`;
  if (n.type === 'text') return `文字「${clip((n.text?.content ?? '').trim(), 16)}」 · ${n.text?.fontSize ?? 0}px`;
  const kids = n.children?.length ?? 0;
  if (n.type === 'group') return `组（${kids} 个直接子层）`;
  return `${TYPE_LABEL[n.type] ?? n.type} ${Math.round(n.w)}×${Math.round(n.h)}`;
}

function linkSummary(doc: AsoarDoc, l: PrototypeLink): string {
  const src = doc.nodes[l.sourceNodeId];
  const srcName = src ? nodeNameOf(doc, src) : l.sourceNodeId;
  const target = l.targetFrameId ? doc.nodes[l.targetFrameId] : undefined;
  const action = l.action === 'navigate' ? '跳转' : l.action === 'float.open' ? '打开浮窗' : l.action;
  return `${action} · ${clip(srcName, 10)}${l.tableAction ? `「${l.tableAction}」` : ''}${target ? ` → ${clip(target.name, 10)}` : ''}`;
}

/** 对比副本前后，产出计划分组（节点级 + 文档级）。 */
export function diffPlanGroups(before: AsoarDoc, after: AsoarDoc): PlanGroup[] {
  const groups: PlanGroup[] = [];
  const byTitle = new Map<string, PlanGroup>();
  const pushGroup = (title: string, glyph: string, items: PlanItem[]): void => {
    if (!items.length) return;
    const hit = byTitle.get(title);
    if (hit) {
      hit.items.push(...items);
      return;
    }
    const g: PlanGroup = { title, glyph, items };
    byTitle.set(title, g);
    groups.push(g);
  };

  // 预扫：表格 / 控件根发生实质变化时，它们内部子层的连带变化交给上层条目概括
  const suppress = new Set<NodeId>();
  const markInside = (doc: AsoarDoc, rootId: NodeId): void => {
    for (const id of descendantsOfId(doc, rootId)) suppress.add(id);
  };
  for (const id of Object.keys(after.nodes)) {
    const b = before.nodes[id];
    const a = after.nodes[id];
    if (!b) continue;
    const tableChanged = !!(b.table && a.table && JSON.stringify(b.table) !== JSON.stringify(a.table));
    const ctrlChanged = !!(b.control && a.control && JSON.stringify(b.control) !== JSON.stringify(a.control));
    if (tableChanged || ctrlChanged) markInside(after, id);
  }

  // 1) 新增 / 删除（只报“顶层新增 / 顶层删除”）
  for (const id of Object.keys(after.nodes)) {
    const a = after.nodes[id];
    if (before.nodes[id]) continue;
    const parent = a.parentId ? before.nodes[a.parentId] : undefined;
    if (a.parentId && !parent) continue; // 父节点也是新的 → 由父节点那条概括
    pushGroup(nodeTitleOf(after, a), glyphOf(a), [{ field: '新增', before: '—', after: describeNewNode(after, a) }]);
    if (a.table || a.control) markInside(after, id);
  }
  for (const id of Object.keys(before.nodes)) {
    const b = before.nodes[id];
    if (after.nodes[id]) continue;
    const parent = b.parentId ? after.nodes[b.parentId] : undefined;
    if (b.parentId && !parent) continue;
    pushGroup(nodeTitleOf(before, b), glyphOf(b), [{ field: '删除', before: describeNewNode(before, b), after: '—' }]);
  }

  // 2) 修改
  for (const id of Object.keys(after.nodes)) {
    const b = before.nodes[id];
    const a = after.nodes[id];
    if (!b) continue;
    if (suppress.has(id)) continue;
    const title = nodeTitleOf(after, a);
    const glyph = glyphOf(a);
    const base = baseNodeItems(b, a);
    if (b.table || a.table) {
      if (b.table && a.table) {
        pushGroup(title, glyph, [...base, ...tableItems(after, b.table, a.table)]);
      } else {
        pushGroup(title, glyph, [...base, { field: '表格', before: b.table ? '是表格' : '普通组', after: a.table ? '是表格' : '普通组' }]);
      }
      continue;
    }
    if (b.control || a.control) {
      if (b.control && a.control) {
        pushGroup(title, glyph, [...base, ...controlItems(b.control, a.control)]);
      } else {
        pushGroup(title, glyph, [
          ...base,
          {
            field: '控件',
            before: b.control ? '有' : '无',
            after: a.control ? `有（${KIND_LABEL[a.control.kind] ?? a.control.kind}）` : '无',
          },
        ]);
      }
      continue;
    }
    pushGroup(title, glyph, base);
  }

  // 3) 文档级：数据集 / 交互 / 变量
  const bd = before.datasets ?? [];
  const ad = after.datasets ?? [];
  for (const d of ad) {
    const old = bd.find((x) => x.id === d.id);
    if (!old) {
      pushGroup(`数据集 · ${d.name}`, '▤', [{ field: '新增', before: '—', after: `${d.rows.length} 行 × ${d.fields.length} 列` }]);
      continue;
    }
    const items: PlanItem[] = [];
    if (old.fields.length !== d.fields.length) items.push({ field: '字段数', before: `${old.fields.length}`, after: `${d.fields.length}` });
    if (old.rows.length !== d.rows.length) items.push({ field: '行数', before: `${old.rows.length}`, after: `${d.rows.length}` });
    let changed = 0;
    const rows = Math.min(old.rows.length, d.rows.length);
    for (let i = 0; i < rows; i += 1) {
      if (JSON.stringify(old.rows[i]) !== JSON.stringify(d.rows[i])) changed += 1;
    }
    if (changed) items.push({ field: '数据', before: `${old.rows.length} 行`, after: `改 ${changed} 行` });
    pushGroup(`数据集 · ${d.name}`, '▤', items);
  }
  for (const old of bd) if (!ad.find((x) => x.id === old.id)) pushGroup(`数据集 · ${old.name}`, '▤', [{ field: '删除', before: '存在', after: '—' }]);

  const bl = before.prototype.links;
  const al = after.prototype.links;
  const added = al.filter((l) => !bl.some((x) => x.id === l.id));
  const removed = bl.filter((l) => !al.some((x) => x.id === l.id));
  if (added.length) pushGroup('交互', '⚡', added.map((l) => ({ field: '新增', before: '—', after: linkSummary(after, l) })));
  if (removed.length) pushGroup('交互', '⚡', removed.map((l) => ({ field: '删除', before: linkSummary(before, l), after: '—' })));

  const bv = before.prototype.variables ?? [];
  const av = after.prototype.variables ?? [];
  for (const v of av) {
    const old = bv.find((x) => x.name === v.name);
    if (!old) pushGroup('变量', '◇', [{ field: '新增', before: '—', after: `${v.name} = ${v.value}` }]);
    else if (old.value !== v.value) pushGroup('变量', '◇', [{ field: v.name, before: old.value || '—', after: v.value || '—' }]);
  }

  return groups;
}

/* ------------------------------------------------------------------ */
/* 沙箱：副本试跑 / 真应用（一条事务 = 一条撤销）                           */
/* ------------------------------------------------------------------ */

/** 造一个像 Session 的东西给 runOps 用（ops 只用 doc / store / transact）。 */
function sessionLike(store: EditorStore): Session {
  return {
    doc: store.doc,
    store,
    workspace: '',
    file: '',
    readOnly: false,
    transact<T>(label: string, fn: () => T): T {
      const withRun = store as unknown as { run: (l: string, f: () => void) => void };
      const orig = withRun.run;
      withRun.run = (_l: string, f: () => void) => f();
      store.begin(label);
      try {
        const out = fn();
        store.markChanged();
        store.commit();
        return out;
      } catch (err) {
        store.cancel();
        throw err;
      } finally {
        withRun.run = orig;
      }
    },
  } as unknown as Session;
}

function errorNote(err: unknown): string {
  if (err instanceof AsrError) {
    const hint = (err.detail as { hint?: string } | undefined)?.hint;
    return hint ? `${err.message}（${hint}）` : err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

function clause(store: EditorStore): void {
  // 干跑的副本 store 绝不能把内容写回 localStorage（同 docId 会覆盖真实草稿）。
  const s = store as unknown as { scheduleSave?: () => void; saveTimer?: number };
  if (s.scheduleSave) s.scheduleSave = () => undefined;
  if (s.saveTimer) clearTimeout(s.saveTimer);
}

function makePlan(ops: Op[], reply: string): AIPlan {
  return {
    id: rid('plan'),
    createdAt: Date.now(),
    reply,
    ops,
    groups: [],
    notes: [],
    count: 0,
    gatePass: true,
    gateBlocked: [],
    gateNotes: [],
    targets: [],
    status: 'pending',
  };
}

/**
 * 在文档副本上试跑 ops → 差异 → 体检 → 计划。
 * 校验不通过时返回 status 'invalid' 的计划（带 error），调用方据此不给“应用”。
 */
export function planFromOps(doc: AsoarDoc, ops: Op[], reply: string): AIPlan {
  const plan = makePlan(ops, reply);
  if (!Array.isArray(ops) || ops.length === 0) {
    plan.status = 'invalid';
    plan.error = '没有可执行的操作';
    return plan;
  }
  if (ops.length > 200) {
    plan.status = 'invalid';
    plan.error = `一次最多 200 条操作（收到 ${ops.length} 条）`;
    return plan;
  }
  const before = structuredClone(doc);
  let sandbox: EditorStore;
  let results: OpResult[];
  try {
    sandbox = new EditorStore(structuredClone(doc));
    clause(sandbox);
    results = runOps(sessionLike(sandbox), ops, 'AI 预演').results;
  } catch (err) {
    plan.status = 'invalid';
    plan.error = errorNote(err);
    return plan;
  }

  // 体检：导出 + runGate（阻断项不允许应用，提示项照常显示）
  try {
    const opts = { shell: true, hotspots: false, watermark: false };
    const html = exportHtml(sandbox.doc, opts);
    const items = runGate(sandbox.doc, html, opts as unknown as Parameters<typeof runGate>[2]);
    const bad = items.filter((i) => !i.pass);
    plan.gateBlocked = bad.filter((i) => i.severity !== 'warn').map((i) => `${i.label}：${i.detail}`);
    plan.gateNotes = bad.filter((i) => i.severity === 'warn').map((i) => `${i.label}：${i.detail}`);
    plan.gatePass = plan.gateBlocked.length === 0;
  } catch (err) {
    plan.gatePass = false;
    plan.gateBlocked = [`体检未能完成：${errorNote(err)}`];
  }

  plan.groups = diffPlanGroups(before, sandbox.doc);
  plan.notes = results.map((x) => x.note).filter(Boolean);
  plan.count = plan.groups.reduce((n, g) => n + g.items.length, 0);
  if (plan.count === 0 && plan.notes.length) {
    // 差异里没有可展示字段（例如只调了层级/顺序）→ 用 op 结果说明兜底
    plan.groups = [{ title: '操作', glyph: '◇', items: plan.notes.map((note) => ({ field: '执行', before: '—', after: note })) }];
    plan.count = plan.groups[0].items.length;
  }
  plan.targets = plan.groups.map((g) => g.title).filter((t) => t !== '操作' && t !== '交互' && t !== '变量' && !t.startsWith('数据集'));
  return plan;
}

/** 把计划真正应用到当前 store：单事务 + 单条撤销记录。 */
export function applyPlanToStore(store: EditorStore, plan: AIPlan): { ok: boolean; error?: string; plan: AIPlan } {
  if (!plan.ops.length) return { ok: false, error: '计划里没有操作', plan };
  // 生成计划后用户可能又手动改过文档：在新的当前文档上重新校验一遍
  const check = planFromOps(store.doc, plan.ops, plan.reply);
  if (check.status === 'invalid') {
    return { ok: false, error: check.error ?? '当前文档上无法执行这些操作', plan: { ...plan, ...check, status: 'invalid' } };
  }
  if (!check.gatePass) {
    const why = check.gateBlocked.join('；');
    return { ok: false, error: `体检未通过：${why}`, plan: { ...plan, ...check, status: 'invalid', error: `体检未通过：${why}` } };
  }
  const label = `AI 修改 · ${check.count} 处`;
  try {
    const results = runOps(sessionLike(store), plan.ops, label);
    const next: AIPlan = {
      ...check,
      label,
      status: 'applied',
      appliedAt: Date.now(),
      notes: results.results.map((x) => x.note).filter(Boolean),
    };
    return { ok: true, plan: next };
  } catch (err) {
    return { ok: false, error: errorNote(err), plan: { ...plan, ...check, status: 'invalid', error: errorNote(err) } };
  }
}

/** 撤销本次：只有撤销栈顶就是这条 AI 事务时才动手，避免误撤用户之后的编辑。 */
export function undoPlanOnStore(store: EditorStore, plan: AIPlan): { ok: boolean; error?: string } {
  if (plan.status !== 'applied') return { ok: false, error: '这次变更当前不可撤销' };
  if (!plan.label || store.undoLabel() !== plan.label) {
    return { ok: false, error: '画布之后又有新的编辑，请按 Ctrl+Z 逐步撤销到「AI 修改」这一步' };
  }
  store.undo();
  return { ok: true };
}

/** 主题 id 清单（给 AI 提示词与设置说明用） */
export function tableThemeIds(): string[] {
  return TABLE_THEMES.map((t) => t.id);
}