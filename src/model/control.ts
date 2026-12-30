import type {
  AsoarDoc,
  ButtonSize,
  ButtonVariant,
  ControlKind,
  ControlOption,
  ControlSpec,
  FillValue,
  InputType,
  SceneNode,
} from './types';
import { resolveTokens, type StyleSlots } from './styles';

/**
 * 第七轮 T0：控件模型。
 *
 * 原则：不新增节点类型、不复制几何。控件只是 group 根上的一个声明，
 * 它引用的仍是预设里已有的图层（底框 / 占位文案 / 轨道 / 滑块 / 选项圆）。
 * 画布因此保持“静态外观 + 右栏属性”，只有预览/导出才长出原生控件。
 */

export interface ControlKindSpec {
  kind: ControlKind;
  label: string;
  hint: string;
  /** 预设名，用于把组还原成控件时识别类型。 */
  preset?: string;
}

export const CONTROL_KINDS: ControlKindSpec[] = [
  { kind: 'input', label: '单行输入', hint: '文本输入框，支持必填 / 长度 / 正则', preset: '输入框' },
  { kind: 'textarea', label: '多行输入', hint: '多行文本，Enter 换行', preset: '输入框' },
  { kind: 'select', label: '下拉选择', hint: '选项来自右栏，值参与校验与提交', preset: '下拉框' },
  { kind: 'switch', label: '开关', hint: '布尔值，提交为 true / false', preset: '开关' },
  { kind: 'stepper', label: '数字步进', hint: '整数，带上下限与步长', preset: '数字步进器' },
  { kind: 'rating', label: '星级评分', hint: '1–5 星，点击选分', preset: '星级评分' },
  { kind: 'slider', label: '滑动条', hint: '区间取值，拖动时进度跟着走', preset: '滑动条' },
  { kind: 'radio', label: '单选组', hint: '互斥选项，提交选中项', preset: '单选组' },
  { kind: 'checkbox', label: '复选组', hint: '多选，提交逗号分隔值', preset: '复选组' },
  { kind: 'button', label: '按钮', hint: '点击触发交互；变体 / 尺寸 / 图标 / 状态 / 按钮组可配', preset: '按钮' },
];

export const controlKindLabel = (kind: ControlKind): string =>
  CONTROL_KINDS.find((k) => k.kind === kind)?.label ?? kind;

/** 输入框组件（kind = input）可选的输入类型。 */
export const INPUT_TYPES: Array<{ type: InputType; label: string }> = [
  { type: 'text', label: '文本' },
  { type: 'date', label: '日期' },
  { type: 'datetime', label: '日期时间' },
  { type: 'time', label: '时间' },
  { type: 'number', label: '数字' },
  { type: 'select', label: '选项（下拉）' },
  { type: 'textarea', label: '多行文本' },
  { type: 'password', label: '密码' },
  { type: 'email', label: '邮箱' },
  { type: 'tel', label: '电话' },
  { type: 'url', label: '网址' },
];

export const inputTypeLabel = (type?: InputType): string =>
  INPUT_TYPES.find((t) => t.type === (type ?? 'text'))?.label ?? '文本';

/** 只读 / 常规态配色：切换「只读」时底框与文字层跟着换色，画布与导出一致。 */
export const READONLY_FILL = '#F5F7FA';
export const READONLY_TEXT = '#666666';
export const NORMAL_FILL = '#FFFFFF';
export const NORMAL_TEXT = '#333333';

/**
 * 行内输入框（标签与输入框同一行）的几何信息；不是行内布局返回 null。
 * gap 优先用声明的 labelGap，缺省按当前几何反推（老文档迁移后也能显示正确值）。
 */
export function rowFieldOf(
  doc: AsoarDoc,
  ctl: ControlSpec,
): { label: SceneNode; box: SceneNode; gap: number } | null {
  if (!ctl.labelNodeId || !ctl.boxNodeId) return null;
  const label = doc.nodes[ctl.labelNodeId];
  const box = doc.nodes[ctl.boxNodeId];
  if (!label || !box) return null;
  const sameRow = label.y < box.y + box.h && label.y + label.h > box.y && label.x + label.w <= box.x + 1;
  if (!sameRow) return null;
  const gap =
    typeof ctl.labelGap === 'number' ? ctl.labelGap : Math.max(0, Math.round(box.x - (label.x + label.w)));
  return { label, box, gap };
}

const PRESET_TO_KIND: Record<string, ControlKind> = {
  // 第二十三轮：按钮预设家族插入即按钮控件。
  主要按钮: 'button',
  次要按钮: 'button',
  文字按钮: 'button',
  危险按钮: 'button',
  图标按钮: 'button',
  带图标按钮: 'button',
  分段按钮: 'button',
  页码按钮: 'button',
  输入框: 'input',
  '行内输入框': 'input',
  行内下拉: 'input',
  下拉框: 'select',
  开关: 'switch',
  行内开关: 'switch',
  数字步进器: 'stepper',
  行内步进器: 'stepper',
  星级评分: 'rating',
  行内评分: 'rating',
  滑动条: 'slider',
  行内滑条: 'slider',
  单选组: 'radio',
  行内单选: 'radio',
  复选组: 'checkbox',
  行内复选: 'checkbox',
};

/** 这个组名是否对应一种控件预设（右栏「转为控件」与插入即控件的判据）。 */
export function isControlPresetName(name: string): boolean {
  return !!PRESET_TO_KIND[name] || name.startsWith('行内输入框');
}

/** 行内版式：标签与控件同一行（可以调 labelGap，框后带必填标识）。 */
export const ROW_PRESET_NAMES = new Set([
  '行内输入框',
  '行内下拉',
  '行内单选',
  '行内复选',
  '行内开关',
  '行内步进器',
  '行内评分',
  '行内滑条',
]);

/** 切换只读 / 禁用时的灰化配色。 */
export const DISABLED_FILL = '#F1F4F9';
export const DISABLED_TEXT = '#9AA5B8';

const directChildren = (doc: AsoarDoc, node: SceneNode): SceneNode[] =>
  (node.children ?? []).map((id) => doc.nodes[id]).filter(Boolean);

const childByName = (doc: AsoarDoc, node: SceneNode, name: string): SceneNode | undefined =>
  directChildren(doc, node).find((c) => c.name === name);

const textOf = (node?: SceneNode): string => node?.text?.content ?? '';

/** 生成不与现有控件/变量冲突的字段名。 */
export function nextControlName(doc: AsoarDoc): string {
  const used = new Set<string>();
  for (const n of Object.values(doc.nodes)) if (n.control?.name) used.add(n.control.name);
  for (const v of doc.prototype.variables ?? []) used.add(v.name);
  let i = 1;
  while (used.has(`field${i}`)) i += 1;
  return `field${i}`;
}

const trimLabel = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 24);

/** 两个图层是否在同一行（标签在左、控件在右）。 */
const sameRowOf = (a: SceneNode, b: SceneNode): boolean =>
  a.y < b.y + Math.max(b.h, 1) && a.y + Math.max(a.h, 1) > b.y && a.x + a.w <= b.x + 1;

/**
 * 从一个组还原控件声明。识别靠组名（预设名）与子图层名，
 * 两者都来自 presets.ts 的固定结构；识别不了就返回 null，组保持纯静态。
 */

/* ------------------------------------------------------------------ */
/* 第二十三轮：按钮控件                                                */
/* ------------------------------------------------------------------ */

export interface ButtonVariantSpec {
  variant: ButtonVariant;
  label: string;
}

/** 按钮变体（主 / 次 / 幽灵 / 文字 / 危险 / 链接）。 */
export const BUTTON_VARIANTS: ButtonVariantSpec[] = [
  { variant: 'primary', label: '主要（实心）' },
  { variant: 'secondary', label: '次要（描边）' },
  { variant: 'ghost', label: '幽灵（浅底）' },
  { variant: 'text', label: '文字（无底）' },
  { variant: 'danger', label: '危险（红底）' },
  { variant: 'link', label: '链接（蓝字）' },
];

export interface ButtonSizeSpec {
  size: ButtonSize;
  label: string;
  h: number;
  fontSize: number;
  padX: number;
  radius: number;
}

/** 按钮尺寸档：高 / 字号 / 左右内距 / 圆角联动。 */
export const BUTTON_SIZES: ButtonSizeSpec[] = [
  { size: 'xs', label: '迷你 · 22', h: 22, fontSize: 12, padX: 8, radius: 4 },
  { size: 'sm', label: '小 · 28', h: 28, fontSize: 12, padX: 10, radius: 4 },
  { size: 'md', label: '中 · 36', h: 36, fontSize: 14, padX: 14, radius: 6 },
  { size: 'lg', label: '大 · 44', h: 44, fontSize: 16, padX: 18, radius: 8 },
];

export const buttonSizeLabel = (s?: ButtonSize): string =>
  BUTTON_SIZES.find((x) => x.size === (s ?? 'md'))?.label ?? '中 · 36';

export const buttonVariantLabel = (v?: ButtonVariant): string =>
  BUTTON_VARIANTS.find((x) => x.variant === (v ?? 'primary'))?.label ?? '主要（实心）';

const tokenColorOf = (doc: AsoarDoc, id: string, fallback: string): string => {
  const t = resolveTokens(doc).find((x) => x.id === id);
  return typeof t?.value === 'string' ? t.value : fallback;
};

export interface ButtonPalette {
  fill: FillValue;
  stroke: { color: string; width: number } | null;
  color: string;
  fontWeight: number;
}

/** 变体的默认配色（读令牌：改一次品牌色，主按钮跟着变；B9）。 */
export function buttonPalette(doc: AsoarDoc, variant: ButtonVariant): ButtonPalette {
  const brand = tokenColorOf(doc, 'brand', '#3E6BE0');
  const danger = tokenColorOf(doc, 'danger', '#E5484D');
  const surface = tokenColorOf(doc, 'surface', '#F4F6FA');
  const ink = tokenColorOf(doc, 'ink', '#141A26');
  switch (variant) {
    case 'primary':
      return { fill: brand, stroke: null, color: '#FFFFFF', fontWeight: 600 };
    case 'secondary':
      return { fill: '#FFFFFF', stroke: { color: brand, width: 1 }, color: brand, fontWeight: 600 };
    case 'ghost':
      return { fill: surface, stroke: null, color: brand, fontWeight: 600 };
    case 'text':
      return { fill: '#FFFFFF00', stroke: null, color: ink, fontWeight: 500 };
    case 'danger':
      return { fill: danger, stroke: null, color: '#FFFFFF', fontWeight: 600 };
    case 'link':
    default:
      return { fill: '#FFFFFF00', stroke: null, color: brand, fontWeight: 500 };
  }
}

export interface ButtonLook {
  fill: FillValue;
  stroke: { color: string; width: number } | null;
  color: string;
  fontSize: number;
  fontWeight: number;
  h: number;
  radius: number;
  padX: number;
}

/**
 * 按钮最终视觉。
 * 优先级：样式表槽位（绑定 category=button 的样式时）→ 变体配色 → 转换时捕获的原始皮肤 →
 * 尺寸档 → 圆角覆盖 → 状态（选中 / 禁用）。
 * 样式表绑定后由样式接管 fill/stroke/color/fontSize/fontWeight/h/radius 与状态色；
 * 实例自身的 pill（胶囊）、selected、disabled、图标等仍生效。
 */
export function buttonLookOf(doc: AsoarDoc, ctl: ControlSpec, slots?: StyleSlots | null): ButtonLook {
  const variant = ctl.variant ?? 'primary';
  const sz = BUTTON_SIZES.find((x) => x.size === (ctl.size ?? 'md')) ?? BUTTON_SIZES[2];
  const pal = buttonPalette(doc, variant);
  const base = ctl.btnBase ?? {};
  const look: ButtonLook = {
    fill: base.fill !== undefined ? base.fill : pal.fill,
    stroke: base.stroke !== undefined ? base.stroke : pal.stroke,
    color: base.color ?? pal.color,
    fontWeight: base.fontWeight ?? pal.fontWeight,
    fontSize: base.fontSize ?? sz.fontSize,
    h: base.h ?? sz.h,
    radius: base.radius ?? sz.radius,
    padX: sz.padX,
  };
  const styleOn = !!slots;
  const box = slots?.box ?? {};
  const text = slots?.text ?? {};
  const state = slots?.state ?? {};
  if (styleOn) {
    if (typeof box.fill === 'string') look.fill = box.fill;
    if ('strokeWidth' in box || 'strokeColor' in box) {
      const w = typeof box.strokeWidth === 'number' ? box.strokeWidth : look.stroke?.width ?? 0;
      look.stroke = w > 0 ? { color: typeof box.strokeColor === 'string' ? box.strokeColor : look.stroke?.color ?? '#3E6BE0', width: w } : null;
    }
    if (typeof box.radius === 'number') look.radius = box.radius;
    if (typeof box.h === 'number') look.h = box.h;
    if (typeof box.padX === 'number') look.padX = box.padX;
    if (typeof text.color === 'string') look.color = text.color;
    if (typeof text.fontSize === 'number') look.fontSize = text.fontSize;
    if (typeof text.fontWeight === 'number') look.fontWeight = text.fontWeight;
  }
  if (typeof ctl.radius === 'number' && !styleOn) look.radius = Math.max(0, Math.round(ctl.radius));
  if (ctl.pill) look.radius = Math.round(look.h / 2);
  if (ctl.selected) {
    const selFill = styleOn
      ? typeof state.selectedFill === 'string' ? state.selectedFill : look.fill
      : ctl.btnSel?.fill !== undefined ? ctl.btnSel.fill : tokenColorOf(doc, 'brand', '#3E6BE0');
    const selColor = styleOn
      ? typeof state.selectedColor === 'string' ? state.selectedColor : look.color
      : ctl.btnSel?.color ?? '#FFFFFF';
    look.fill = selFill;
    look.color = selColor;
    look.stroke = null;
  }
  if (ctl.disabled) {
    if (styleOn) {
      if (typeof state.disabledFill === 'string') look.fill = state.disabledFill;
      if (typeof state.disabledColor === 'string') look.color = state.disabledColor;
      look.stroke = null;
    } else {
      look.fill = DISABLED_FILL;
      look.color = DISABLED_TEXT;
      look.stroke = null;
    }
  }
  return look;
}

/** 按钮在画布/导出上的显示文字（含图标前缀 / 纯图标）。 */
export function buttonTextOf(ctl: ControlSpec): string {
  const label = ctl.label ?? '';
  if (ctl.iconOnly) return ctl.icon ?? label;
  if (ctl.icon) return ctl.iconPos === 'right' ? `${label} ${ctl.icon}` : `${ctl.icon} ${label}`;
  return label;
}

/* ---- 状态预览（B12）：hover / pressed / focus / selected / disabled ---- */

export type ButtonStateName = 'hover' | 'pressed' | 'focus' | 'selected' | 'disabled' | 'loading';

const shadeHex = (hex: string, k: number): string => {
  // 把 #RRGGBB 按系数 k 变深（k 为负）或变浅（为正），k 取值 -1..1。
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const t = k < 0 ? v * (1 + k) : v + (255 - v) * k;
    return Math.max(0, Math.min(255, Math.round(t)));
  });
  return '#' + ch.map((v) => v.toString(16).padStart(2, '0')).join('');
};

export interface ButtonStateLook {
  fill: FillValue;
  stroke: { color: string; width: number } | null;
  color: string;
}

/** 某个状态下的按钮配色（画布状态预览与导出 CSS 的口径来源）。 */
export function buttonStateLook(doc: AsoarDoc, ctl: ControlSpec, state: ButtonStateName, slots?: StyleSlots | null): ButtonStateLook {
  const look = buttonLookOf(doc, ctl, slots);
  const stateSlot = slots?.state ?? {};
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  if (state === 'disabled') {
    if (slots) return { fill: str(stateSlot.disabledFill) ?? look.fill, stroke: null, color: str(stateSlot.disabledColor) ?? look.color };
    return { fill: DISABLED_FILL, stroke: null, color: DISABLED_TEXT };
  }
  if (state === 'selected') {
    if (slots) return { fill: str(stateSlot.selectedFill) ?? look.fill, stroke: null, color: str(stateSlot.selectedColor) ?? look.color };
    return {
      fill: ctl.btnSel?.fill !== undefined ? ctl.btnSel.fill : tokenColorOf(doc, 'brand', '#3E6BE0'),
      stroke: null,
      color: ctl.btnSel?.color ?? '#FFFFFF',
    };
  }
  if (state === 'focus') {
    const brand = tokenColorOf(doc, 'brand', '#3E6BE0');
    return { fill: look.fill, stroke: { color: brand, width: 2 }, color: look.color };
  }
  if (state === 'hover' && slots) {
    return {
      fill: str(stateSlot.hoverFill) ?? look.fill,
      stroke: look.stroke,
      color: str(stateSlot.hoverColor) ?? look.color,
    };
  }
  const k = state === 'hover' ? -0.08 : state === 'pressed' ? -0.16 : 0;
  if (k !== 0) {
    return { fill: typeof look.fill === 'string' ? shadeHex(look.fill, k) : look.fill, stroke: look.stroke, color: look.color };
  }
  return { fill: look.fill, stroke: look.stroke, color: look.color };
}

/** 按钮预设默认配置（插入即控件时的初始值）。 */
const BUTTON_PRESET_DEFAULTS: Record<string, Partial<ControlSpec>> = {
  主要按钮: { variant: 'primary' },
  次要按钮: { variant: 'secondary' },
  文字按钮: { variant: 'text' },
  危险按钮: { variant: 'danger' },
  图标按钮: { variant: 'ghost', iconOnly: true, icon: '×', label: '关闭' },
  带图标按钮: { variant: 'secondary', icon: '＋', iconPos: 'left' },
  分段按钮: { variant: 'ghost' },
  页码按钮: { variant: 'ghost' },
};

const inferButtonVariant = (box: SceneNode | undefined, txt: SceneNode | undefined): ButtonVariant => {
  const fill = typeof box?.fill === 'string' ? box.fill.toUpperCase() : '';
  const color = (txt?.text?.color ?? '').toUpperCase();
  if (fill === '#E5484D' || fill === '#DC4646') return 'danger';
  if (fill === '#FFFFFF00' || fill === '') return color === '#FFFFFF' ? 'primary' : 'text';
  if (fill === '#FFFFFF' && box?.stroke) return 'secondary';
  if (color === '#FFFFFF') return 'primary';
  return 'ghost';
};

const inferButtonSize = (h: number): ButtonSize => (h <= 24 ? 'xs' : h <= 30 ? 'sm' : h <= 40 ? 'md' : 'lg');

/** 历史工程里的按钮组（组名如 L.btn.query / G.btn.query）：认「按钮底/按钮文字」或组名含 btn/按钮 且恰一底一文字。 */
const looksLikeButtonGroup = (doc: AsoarDoc, root: SceneNode): boolean => {
  const kids = (root.children ?? []).map((id) => doc.nodes[id]).filter((n): n is SceneNode => !!n);
  if (childByName(doc, root, '按钮底') && childByName(doc, root, '按钮文字')) return true;
  if (!/btn|按钮/i.test(root.name)) return false;
  return kids.filter((n) => n.type === 'rect').length === 1 && kids.filter((n) => n.type === 'text').length === 1;
};

export function controlFromGroup(doc: AsoarDoc, root: SceneNode, kindHint?: ControlKind): ControlSpec | null {
  if (root.type !== 'group') return null;
  const kind =
    kindHint ?? PRESET_TO_KIND[root.name] ??
    (root.name.startsWith('行内输入框') ? 'input' : undefined) ??
    (looksLikeButtonGroup(doc, root) ? 'button' : undefined);
  if (!kind) return null;

  const base: ControlSpec = { kind, name: nextControlName(doc) };
  const labelNode = childByName(doc, root, '字段标签');
  if (labelNode) base.label = trimLabel(textOf(labelNode));


  if (kind === 'button') {
    // 预设按钮子层叫「按钮底 / 按钮文字」；CLN 等历史工程里有各种命名，
    // 按类型回退（组里唯一的 rect + 唯一的 text），避免转换时强行改名破坏图层。
    const kids = (root.children ?? []).map((id) => doc.nodes[id]).filter((n): n is SceneNode => !!n);
    const box =
      childByName(doc, root, '按钮底') ?? kids.find((n) => n.type === 'rect');
    const txt =
      childByName(doc, root, '按钮文字') ?? kids.find((n) => n.type === 'text');
    const preset = BUTTON_PRESET_DEFAULTS[root.name] ?? {};
    base.boxNodeId = box?.id;
    base.textNodeId = txt?.id;
    base.label = trimLabel(textOf(txt)) || '按钮';
    base.variant = preset.variant ?? inferButtonVariant(box, txt);
    base.size = inferButtonSize(root.h);
    base.widthMode = 'fixed';
    base.disabled = false;
    base.loading = false;
    base.selected = false;
    if (preset.iconOnly) {
      base.iconOnly = true;
      base.icon = preset.icon ?? textOf(txt) ?? '×';
      base.label = preset.label ?? '按钮';
    } else if (preset.icon) {
      base.icon = preset.icon;
      base.iconPos = preset.iconPos ?? 'left';
    }
    // 捕获原始皮肤：不改变体时保持当前外观（CLN V4 的原色直角都能原样保住）。
    base.btnBase = {
      fill: box?.fill ?? '#FFFFFF00',
      stroke: box?.stroke ?? null,
      color: txt?.text?.color ?? '#141A26',
      fontSize: txt?.text?.fontSize ?? 14,
      fontWeight: txt?.text?.fontWeight ?? 500,
      h: Math.round(root.h),
      radius: box?.radius ?? 0,
    };
    return base;
  }

  if (kind === 'input' || kind === 'textarea') {
    const box = childByName(doc, root, '输入框底');
    const ph = childByName(doc, root, '占位文案');
    const req = childByName(doc, root, '必填标识');
    const arrow = childByName(doc, root, '下拉箭头');
    base.boxNodeId = box?.id;
    base.textNodeId = ph?.id;
    base.labelNodeId = labelNode?.id;
    base.requiredNodeId = req?.id;
    base.arrowNodeId = arrow?.id;
    base.placeholder = textOf(ph) || '请输入内容';
    base.label = base.label || trimLabel(textOf(labelNode)) || '输入项';
    if (root.name === '行内下拉') {
      base.inputType = 'select';
      base.options = [
        { value: '选项一', label: '选项一' },
        { value: '选项二', label: '选项二' },
      ];
      base.value = '选项一';
      base.placeholder = '请选择';
    } else if (kind === 'textarea') base.inputType = 'textarea';
    else base.inputType = 'text';
    base.required = !!req && req.visible !== false;
    base.readonly = false;
    base.disabled = false;
    // 行内输入框：记下标签与输入框的间距（缺省值按预设几何反推，方便右栏直接改）。
    if (labelNode && box && sameRowOf(labelNode, box)) {
      base.labelGap = Math.max(0, Math.round(box.x - (labelNode.x + labelNode.w)));
    }
    return base;
  }

  if (kind === 'select') {
    const box = childByName(doc, root, '选择框底');
    const txt = childByName(doc, root, '选中值');
    base.boxNodeId = box?.id;
    base.textNodeId = txt?.id;
    base.label = base.label || '下拉选择';
    base.options = ['选项一', '选项二', '选项三'].map((v) => ({ value: v, label: v }));
    base.value = base.options[0].value;
    base.labelNodeId = labelNode?.id;
    base.readonly = false;
    base.disabled = false;
    if (labelNode && box && sameRowOf(labelNode, box)) {
      base.labelGap = Math.max(0, Math.round(box.x - (labelNode.x + labelNode.w)));
    }
    return base;
  }

  if (kind === 'switch') {
    const box = childByName(doc, root, '轨道') ?? null;
    base.boxNodeId = box?.id;
    base.knobNodeId = childByName(doc, root, '滑块')?.id;
    base.label = base.label || trimLabel(textOf(childByName(doc, root, '开关说明'))) || '开关';
    base.value = 'true';
    base.readonly = false;
    base.disabled = false;
    base.labelNodeId = labelNode?.id;
    base.requiredNodeId = childByName(doc, root, '必填标识')?.id;
    base.required = !!base.requiredNodeId;
    if (labelNode && box && sameRowOf(labelNode, box)) {
      base.labelGap = Math.max(0, Math.round(box.x - (labelNode.x + labelNode.w)));
    }
    return base;
  }

  if (kind === 'stepper') {
    const box = childByName(doc, root, '步进器底') ?? null;
    base.boxNodeId = box?.id;
    const num = childByName(doc, root, '数值');
    base.textNodeId = num?.id;
    base.label = base.label || '数量';
    base.value = textOf(num) || '1';
    base.min = 0;
    base.max = 99;
    base.step = 1;
    base.readonly = false;
    base.disabled = false;
    base.labelNodeId = labelNode?.id;
    base.requiredNodeId = childByName(doc, root, '必填标识')?.id;
    base.required = !!base.requiredNodeId;
    if (labelNode && box && sameRowOf(labelNode, box)) {
      base.labelGap = Math.max(0, Math.round(box.x - (labelNode.x + labelNode.w)));
    }
    return base;
  }

  if (kind === 'rating') {
    const stars = childByName(doc, root, '星标');
    base.textNodeId = stars?.id;
    base.scoreNodeId = childByName(doc, root, '分数')?.id;
    base.label = base.label || '评分';
    const nStars = textOf(stars).split('★').length - 1;
    base.value = String(nStars || 4);
    base.min = 1;
    base.max = 5;
    base.step = 1;
    base.readonly = false;
    base.disabled = false;
    base.labelNodeId = labelNode?.id;
    base.requiredNodeId = childByName(doc, root, '必填标识')?.id;
    base.required = !!base.requiredNodeId;
    if (labelNode && stars && sameRowOf(labelNode, stars)) {
      base.labelGap = Math.max(0, Math.round(stars.x - (labelNode.x + labelNode.w)));
    }
    return base;
  }

  if (kind === 'slider') {
    const box = childByName(doc, root, '轨道') ?? null;
    base.boxNodeId = box?.id;
    base.progressNodeId = childByName(doc, root, '已选进度')?.id;
    base.knobNodeId = childByName(doc, root, '滑块')?.id;
    base.label = base.label || '取值';
    base.value = '60';
    base.min = 0;
    base.max = 100;
    base.step = 1;
    base.readonly = false;
    base.disabled = false;
    base.labelNodeId = labelNode?.id;
    base.requiredNodeId = childByName(doc, root, '必填标识')?.id;
    base.required = !!base.requiredNodeId;
    if (labelNode && box && sameRowOf(labelNode, box)) {
      base.labelGap = Math.max(0, Math.round(box.x - (labelNode.x + labelNode.w)));
    }
    return base;
  }

  // radio / checkbox：选项 = 选项N圆/框 + 选项N文字。
  // 排序按阅读顺序：行内布局按 x，竖排/普通组按 y（同一 y 再按 x）。
  const options: ControlOption[] = [];
  for (const c of directChildren(doc, root)) {
    const m = /^选项(\d+)(圆|框)$/.exec(c.name);
    if (!m) continue;
    const idx = m[1];
    const textNode = childByName(doc, root, `选项${idx}文字`);
    const label = textOf(textNode);
    if (!label) continue;
    options.push({ value: label, label, nodeId: c.id, textNodeId: textNode?.id });
  }
  const geoOfOpt = (o: ControlOption) => (o.nodeId ? doc.nodes[o.nodeId] : null);
  const ys = options.map((o) => geoOfOpt(o)?.y ?? 0);
  const sameRow = ys.length > 0 && Math.max(...ys) - Math.min(...ys) <= 8;
  options.sort((a, b) => {
    const na = geoOfOpt(a);
    const nb = geoOfOpt(b);
    if (sameRow) return (na?.x ?? 0) - (nb?.x ?? 0);
    return (na?.y ?? 0) - (nb?.y ?? 0) || (na?.x ?? 0) - (nb?.x ?? 0);
  });
  if (!options.length) return null;
  // 行内单选：认领标签 / 必填标识图层，默认横排一行。
  const req = childByName(doc, root, '必填标识');
  base.labelNodeId = labelNode?.id;
  base.requiredNodeId = req?.id;
  base.required = !!req && req.visible !== false;
  base.direction = 'row';
  base.options = options;
  base.value = options[0].value;
  base.label = base.label || (kind === 'radio' ? '单选' : '多选');
  base.readonly = false;
  base.disabled = false;
  if (labelNode) {
    const first = geoOfOpt(options[0]);
    if (first && sameRowOf(labelNode, first)) {
      base.labelGap = Math.max(0, Math.round(first.x - (labelNode.x + labelNode.w)));
    }
  }
  return base;
}

export const controlOf = (node: SceneNode | null | undefined): ControlSpec | null => node?.control ?? null;

/** 控件根：带 control 的节点（目前只会是 group）。 */
export const isControlRoot = (node: SceneNode | null | undefined): boolean => !!node?.control;

/** 该节点是否是某个控件的“静态文案层”（导出后要隐藏，交给原生控件显示）。 */
export function isControlText(nodeId: string, controls: ControlSpec[]): boolean {
  return controls.some((c) => c.textNodeId === nodeId);
}

/**
 * 文案层归属的控件声明。
 * 占位文案同时存在于控件声明（右栏/导出）和静态文案层（画布），
 * 两边编辑都要回写另一方，否则右栏改了文案画布还显示旧值。
 */
export function controlByTextNode(doc: AsoarDoc, nodeId: string): ControlSpec | null {
  for (const node of Object.values(doc.nodes)) {
    if (node.control?.textNodeId === nodeId) return node.control;
  }
  return null;
}

/** 标签文案层归属的控件声明（行内输入框：画布上直接改标签要回写 control.label）。 */
export function controlByLabelNode(doc: AsoarDoc, nodeId: string): ControlSpec | null {
  for (const node of Object.values(doc.nodes)) {
    if (node.control?.labelNodeId === nodeId) return node.control;
  }
  return null;
}

/** 文本类控件的占位文案层（右栏文案 ↔ 画布文案双向同步的范围）。 */
export function isPlaceholderText(doc: AsoarDoc, nodeId: string): boolean {
  const kind = controlByTextNode(doc, nodeId)?.kind;
  return kind === 'input' || kind === 'textarea';
}

/** 一次扫描拿到所有单行输入的占位文案层，供画布逐帧排版复用。 */
export function inputPlaceholderIds(doc: AsoarDoc): Set<string> {
  const out = new Set<string>();
  for (const node of Object.values(doc.nodes)) {
    if (
      node.control?.kind === 'input' &&
      node.control.inputType !== 'textarea' &&
      node.control.textNodeId
    ) {
      out.add(node.control.textNodeId);
    }
  }
  return out;
}

/**
 * 任意行内控件的「标签 → 控件」间距（px）；不是行内布局返回 null。
 * 与 store.updateControl 的 labelGap 平移同一口径：取除标签外、与标签同一行且在最左的子层。
 */
export function rowGapOf(doc: AsoarDoc, ctl: ControlSpec): number | null {
  if (!ctl.labelNodeId) return null;
  const label = doc.nodes[ctl.labelNodeId];
  if (!label) return null;
  const root = Object.values(doc.nodes).find((n) => n.control === ctl);
  if (!root) return null;
  const others = (root.children ?? [])
    .map((id) => doc.nodes[id])
    .filter(
      (n): n is SceneNode =>
        !!n &&
        n.id !== label.id &&
        n.x >= label.x + label.w - 1 &&
        n.y < label.y + label.h &&
        n.y + n.h > label.y,
    );
  if (!others.length) return null;
  const firstX = Math.min(...others.map((n) => n.x));
  return typeof ctl.labelGap === 'number'
    ? ctl.labelGap
    : Math.max(0, Math.round(firstX - (label.x + label.w)));
}
