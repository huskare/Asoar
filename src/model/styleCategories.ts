/**
 * 组件样式分类注册表（StyleCategorySpec）。
 *
 * 一站式描述「某一类组件怎么认、样式表单长什么样、外观怎么抽、怎么写回」：
 * - UI（右栏「样式」卡、管理面板）只读 slotFields 自动生成表单，不为每类组件写 JSX；
 * - store 的绑定/新建/同步/删除迁移只调 extract / apply / resolveCategory；
 * - 后续新增预设或组件，只需注册一个 spec（或在预设映射表里补一行），下拉、新建样式、
 *   删除保护、撤销、跨页同步、导出前兜底与门禁立即全部获得。
 *
 * 注意：本模块不 import store / control / presets，避免运行时循环依赖；
 * 需要的控件外观一律直接读 SceneNode.control 的精确图层指针（boxNodeId 等）。
 */
import type { AsoarDoc, SceneNode, ShadowValue } from './types';
import {
  resolveColorValue,
  resolveComponentStyles,
  type StyleDef,
  type StyleFieldValue,
  type StyleSlots,
} from './styles';
import { DEFAULT_TABLE_THEME, resolveTableTheme, tableThemeById, type TableTheme } from './tableThemes';

/* ------------------------------------------------------------------------ */
/* 字段描述（UI 自动表单 + 校验）                                            */
/* ------------------------------------------------------------------------ */

export type StyleFieldKind = 'color' | 'number' | 'shadow' | 'bool' | 'select';

export interface StyleFieldSpec {
  key: string;
  label: string;
  kind: StyleFieldKind;
  /** 数值范围 / 步长（kind=number）。 */
  min?: number;
  max?: number;
  step?: number;
  /** 可空（允许“不设置/透明”）——颜色与数值字段为空时不写该字段。 */
  nullable?: boolean;
  options?: { value: string; label: string }[];
  /** 颜色字段是否允许“引用全局令牌”。 */
  allowToken?: boolean;
  hint?: string;
}

export interface StyleSlotSpec {
  slot: string;
  label: string;
  /** 折叠面板默认展开。 */
  open?: boolean;
  fields: StyleFieldSpec[];
}

export interface StyleCategorySpec {
  category: string;
  /** 界面名，如 “按钮样式”。 */
  label: string;
  /** 管理面板一级分组。 */
  group: 'control' | 'table' | 'preset' | 'shape';
  slots: StyleSlotSpec[];
  /** 该分类没有内置种子时的兜底新建初始外观（空对象 = 从当前组件抽取）。 */
  apply(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void;
  extract(doc: AsoarDoc, root: SceneNode): StyleSlots;
}

/* ------------------------------------------------------------------------ */
/* 颜色 / 数值 / 图层小工具                                                  */
/* ------------------------------------------------------------------------ */

const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
const CLEAR = '#FFFFFF00';

function isTokenRef(v: StyleFieldValue | undefined): v is { token: string } {
  return !!v && typeof v === 'object' && 'token' in (v as Record<string, unknown>);
}

/** 颜色：允许 hex 或 {token}；空/非法返回 null（调用方跳过不改）。 */
function colorOf(doc: AsoarDoc, v: StyleFieldValue | undefined): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (isTokenRef(v)) {
    const resolved = resolveColorValue(doc, v, '');
    return resolved && (HEX_RE.test(resolved) || resolved.startsWith('rgb')) ? resolved : null;
  }
  if (typeof v !== 'string') return null;
  if (v === 'transparent' || v === 'none') return CLEAR;
  return HEX_RE.test(v) || v.startsWith('rgb') || v.startsWith('linear-gradient') ? v : null;
}

function numOf(v: StyleFieldValue | undefined): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function boolOf(v: StyleFieldValue | undefined): boolean | null {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return null;
}

function shadowOf(v: StyleFieldValue | undefined): ShadowValue | null {
  if (typeof v !== 'string') return null;
  const ok = ['none', 'sm', 'md', 'lg'];
  return ok.includes(v) ? (v as ShadowValue) : null;
}

function childrenOf(doc: AsoarDoc, root: SceneNode): SceneNode[] {
  return (root.children ?? []).map((id) => doc.nodes[id]).filter(Boolean);
}

function childBy(doc: AsoarDoc, root: SceneNode, pred: (n: SceneNode) => boolean): SceneNode | null {
  return childrenOf(doc, root).find(pred) ?? null;
}

function childNamed(doc: AsoarDoc, root: SceneNode, name: string): SceneNode | null {
  return childBy(doc, root, (n) => n.name === name);
}

function nodeById(doc: AsoarDoc, id: string | undefined | null): SceneNode | null {
  return id ? doc.nodes[id] ?? null : null;
}

/** 写底框（矩形）外观：填充 / 描边 / 圆角 / 阴影 / 不透明度。只写传入的字段。 */
function applyBox(doc: AsoarDoc, node: SceneNode | null, box: Record<string, StyleFieldValue> | undefined): void {
  if (!node || !box) return;
  const fill = colorOf(doc, box.fill);
  if (fill !== null) node.fill = fill;
  if ('strokeColor' in box || 'strokeWidth' in box) {
    const width = numOf(box.strokeWidth);
    const curW = width ?? node.stroke?.width ?? 0;
    if (curW <= 0) {
      node.stroke = null;
    } else {
      const color = colorOf(doc, box.strokeColor) ?? node.stroke?.color ?? '#DDE4EE';
      node.stroke = { color, width: curW };
    }
  }
  const radius = numOf(box.radius);
  if (radius !== null) node.radius = Math.max(0, radius);
  const shadow = shadowOf(box.shadow);
  if (shadow !== null) node.shadow = shadow;
  const opacity = numOf(box.opacity);
  if (opacity !== null) node.opacity = Math.max(0, Math.min(1, opacity));
}

/** 写文字外观：颜色 / 字号 / 字重 / 字体 / 行高 / 字间距。绝不改 content 与 align。 */
function applyTextRun(
  doc: AsoarDoc,
  node: SceneNode | null,
  slot: Record<string, StyleFieldValue> | undefined,
  opts: { allowContent?: boolean } = {},
): void {
  if (!node?.text || !slot) return;
  const color = colorOf(doc, slot.color);
  if (color !== null) node.text.color = color;
  const fontSize = numOf(slot.fontSize);
  if (fontSize !== null) node.text.fontSize = Math.max(4, fontSize);
  const weight = numOf(slot.fontWeight);
  if (weight !== null) node.text.fontWeight = Math.max(100, Math.min(900, Math.round(weight)));
  if (typeof slot.fontFamily === 'string' && slot.fontFamily) node.text.fontFamily = slot.fontFamily;
  const lh = numOf(slot.lineHeight);
  if (lh !== null) node.text.lineHeight = Math.max(0.8, lh);
  const ls = numOf(slot.letterSpacing);
  if (ls !== null) node.text.letterSpacing = ls;
  if (opts.allowContent && typeof slot.content === 'string') node.text.content = slot.content;
}

/** 行内控件：改底框高度时把控件文字垂直居中（保持中心不变）。 */
function recenterText(box: SceneNode, txt: SceneNode | null, h: number): void {
  if (!txt?.text) return;
  const lineH = txt.text.fontSize * (txt.text.lineHeight || 1.35);
  txt.y = Math.round(box.y + (h - lineH) / 2);
  txt.h = Math.max(12, Math.round(lineH));
}

/** 通用 extract：把当前节点的底框 / 文字外观读成 box / text 槽位。 */
function extractBoxText(root: SceneNode, textNode?: SceneNode | null): StyleSlots {
  const slots: StyleSlots = {};
  const box: Record<string, StyleFieldValue> = {};
  if (typeof root.fill === 'string') box.fill = root.fill;
  if (root.stroke) {
    box.strokeColor = root.stroke.color;
    box.strokeWidth = root.stroke.width;
  } else {
    box.strokeWidth = 0;
  }
  box.radius = root.radius;
  if (typeof root.shadow === 'string') box.shadow = root.shadow;
  slots.box = box;
  if (textNode?.text) {
    slots.text = {
      color: textNode.text.color,
      fontSize: textNode.text.fontSize,
      fontWeight: textNode.text.fontWeight,
    };
  }
  return slots;
}

/* ------------------------------------------------------------------------ */
/* 预设 → 样式分类 / 推荐样式映射（54 个预设全覆盖）                          */
/* ------------------------------------------------------------------------ */

export const PRESET_CATEGORY_MAP: Record<string, string> = {
  // 基础（12）
  'btn-primary': 'button',
  'btn-secondary': 'button',
  'btn-text': 'button',
  'btn-danger': 'button',
  'btn-icon': 'button',
  'btn-with-icon': 'button',
  'btn-seg': 'button',
  'btn-page': 'button',
  'image-placeholder': 'preset-image',
  table: 'table',
  mask: 'preset-mask',
  hotspot: 'preset-hotspot',
  // 信息录入（16 个预设；控件 kind 优先，这里兜底）
  input: 'input',
  'input-row': 'input',
  'select-row': 'select',
  select: 'select',
  radio: 'radio',
  'radio-row': 'radio',
  'checkbox-row': 'checkbox',
  checkbox: 'checkbox',
  switch: 'switch',
  'switch-row': 'switch',
  stepper: 'stepper',
  'stepper-row': 'stepper',
  rating: 'rating',
  'rating-row': 'rating',
  slider: 'slider',
  'slider-row': 'slider',
  // 导航菜单（7）
  'nav-top': 'nav-top',
  'nav-side': 'nav-side',
  'dropdown-menu': 'menu',
  tree: 'tree',
  breadcrumb: 'breadcrumb',
  tabs: 'tabs',
  pagination: 'pagination',
  // 信息展示（9）
  tooltip: 'tooltip',
  avatar: 'avatar',
  tag: 'tag',
  'chart-bar': 'chart',
  'chart-hbar': 'chart',
  'chart-line': 'chart',
  'chart-combo': 'chart',
  'chart-donut': 'chart',
  'chart-radar': 'chart',
  // 移动模板（10）
  'toast-default': 'toast',
  'toast-success': 'toast',
  'toast-warning': 'toast',
  'toast-danger': 'toast',
  'dialog-single': 'dialog',
  'dialog-double': 'dialog',
  'float-window': 'float',
  'list-message': 'list-item',
  'list-settings': 'list-item',
  'grid-nav': 'grid-nav',
};

/** 预设插入时推荐自动绑定的样式（按 sourceKey 匹配；没有就不自动绑）。 */
export const PRESET_DEFAULT_STYLE_MAP: Record<string, string> = {
  'btn-primary': 'seed.btn.1',
  'btn-secondary': 'seed.btn.2',
  'btn-text': 'seed.btn.3',
  'btn-danger': 'seed.btn.4',
  'btn-icon': 'seed.btn.3',
  'btn-with-icon': 'seed.btn.3',
  'btn-seg': 'seed.btn.2',
  'btn-page': 'seed.btn.2',
  input: 'seed.input.1',
  'input-row': 'seed.input.1',
  table: 'seed.table.1',
};

/* ------------------------------------------------------------------------ */
/* 分类推导（优先级从高到低，唯一真源）                                      */
/* ------------------------------------------------------------------------ */

const CONTROL_CATEGORY: Record<string, string> = {
  button: 'button',
  input: 'input',
  textarea: 'input',
  select: 'select',
  radio: 'radio',
  checkbox: 'checkbox',
  switch: 'switch',
  stepper: 'stepper',
  rating: 'rating',
  slider: 'slider',
};

/** 节点没有显式来源但能凭结构判断时，返回兜底分类（例如手画的普通矩形）。 */
export function resolveStyleCategory(node: SceneNode | null | undefined): string | null {
  if (!node) return null;
  if (node.styleCat) return node.styleCat;
  if (node.table) return 'table';
  if (node.control) return CONTROL_CATEGORY[node.control.kind] ?? 'button';
  if (node.presetId && PRESET_CATEGORY_MAP[node.presetId]) return PRESET_CATEGORY_MAP[node.presetId];
  switch (node.type) {
    case 'rect':
      return 'shape-rect';
    case 'ellipse':
      return 'shape-ellipse';
    case 'line':
      return 'shape-line';
    case 'text':
      return 'shape-text';
    case 'image':
      return 'shape-image';
    case 'frame':
      return 'shape-frame';
    default:
      return null;
  }
}

/** 普通分组 / 无来源 group 不能作为样式载体。 */
export function isStylableNode(node: SceneNode | null | undefined): boolean {
  if (!node) return false;
  if (node.type === 'group' && !node.control && !node.table && !node.presetId && !node.styleCat) return false;
  return resolveStyleCategory(node) !== null;
}

/* ------------------------------------------------------------------------ */
/* 样式库查询                                                                 */
/* ------------------------------------------------------------------------ */

/** 找到节点当前绑定的样式条目（分类不符也返回，由门禁与 UI 提示处理）。 */
export function styleOfNode(doc: AsoarDoc, node: SceneNode | null | undefined): StyleDef | null {
  if (!node?.styleId) return null;
  return resolveComponentStyles(doc).find((s) => s.id === node.styleId) ?? null;
}

/** 解析后的槽位表（令牌已换成具体色值）。样式不存在 / 分类不符返回 null。 */
export function resolvedStyleSlots(doc: AsoarDoc, node: SceneNode | null | undefined): StyleSlots | null {
  const style = styleOfNode(doc, node);
  if (!style) return null;
  const cat = resolveStyleCategory(node);
  if (cat && style.category !== cat) return null;
  return resolveSlots(doc, style.slots);
}

/** 把 StyleSlots 里的令牌引用统一换成具体值（不改原对象）。 */
export function resolveSlots(doc: AsoarDoc, slots: StyleSlots): StyleSlots {
  const out: StyleSlots = {};
  for (const [slotName, fields] of Object.entries(slots)) {
    const next: Record<string, StyleFieldValue> = {};
    for (const [key, value] of Object.entries(fields)) {
      next[key] = isTokenRef(value) ? (colorOf(doc, value) ?? '#000000') : value;
    }
    out[slotName] = next;
  }
  return out;
}

/** 当前文档中引用某样式的所有节点根。 */
export function styleRefNodes(doc: AsoarDoc, styleId: string): SceneNode[] {
  return Object.values(doc.nodes).filter((n) => n.styleId === styleId);
}

export function countStyleRefs(doc: AsoarDoc, styleId: string): number {
  return styleRefNodes(doc, styleId).length;
}

/** 该类分类下建议的新样式名：已有最大数字 + 1（样式1/2 之后是样式3；不回填空号）。 */
export function nextStyleName(doc: AsoarDoc, category: string): string {
  let max = 0;
  for (const s of resolveComponentStyles(doc)) {
    if (s.category !== category) continue;
    const m = /^样式(\d+)$/.exec(s.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `样式${max + 1}`;
}

/** 生成新的样式 id（不重复即可，纯前端离线）。 */
export function newStyleId(doc: AsoarDoc): string {
  const used = new Set(resolveComponentStyles(doc).map((s) => s.id));
  let id = '';
  do {
    id = `cs_${Math.random().toString(36).slice(2, 8)}`;
  } while (used.has(id));
  return id;
}

/** 分类中文名（下拉标题 / 徽标 / 管理面板用）。 */
export function categoryLabel(category: string | null | undefined): string {
  if (!category) return '未分类';
  return STYLE_CATEGORY_SPECS[category]?.label ?? category;
}

/* ------------------------------------------------------------------------ */
/* 各控件槽位写回                                                             */
/* ------------------------------------------------------------------------ */

function applyButton(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const ctl = root.control!;
  const box = nodeById(doc, ctl.boxNodeId);
  const txt = nodeById(doc, ctl.textNodeId);
  const prevBoxH = box?.h;
  applyBox(doc, box, slots.box);
  applyTextRun(doc, txt, slots.text);
  if (slots.icon && (ctl.iconOnly || !ctl.label)) {
    const icoColor = colorOf(doc, slots.icon.color);
    if (icoColor && txt?.text) txt.text.color = icoColor;
  }
  const h = numOf(slots.box?.h);
  // 只有底框高度真的变了才重新居中文字；高度没变时保持原文字 y/h，避免套用同样高度的样式产生 1px 漂移。
  if (h !== null && box && (prevBoxH === undefined || Math.abs(prevBoxH - h) > 0.01)) {
    root.h = Math.max(8, Math.round(h));
    box.h = Math.round(h);
    recenterText(box, txt, h);
  }
  // 选中态：分段按钮 / 页码按钮的选中项用 state.selectedFill / selectedColor。
  if (ctl.selected && slots.state) {
    const selFill = colorOf(doc, slots.state.selectedFill);
    const selColor = colorOf(doc, slots.state.selectedColor);
    if (selFill && box) box.fill = selFill;
    if (selColor && txt?.text) txt.text.color = selColor;
  }
}

function applyInputLike(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const ctl = root.control!;
  const box = nodeById(doc, ctl.boxNodeId);
  const txt = nodeById(doc, ctl.textNodeId);
  const label = nodeById(doc, ctl.labelNodeId);
  const req = nodeById(doc, ctl.requiredNodeId);
  const arrow = nodeById(doc, ctl.arrowNodeId);
  const isTextarea = ctl.kind === 'textarea' || ctl.inputType === 'textarea';
  const prevBoxH = box?.h;
  if (ctl.disabled || ctl.readonly) {
    // 禁用/只读态优先走 disabled 槽位，同时保留 box 的圆角/描边。
    applyBox(doc, box, { ...slots.box, ...(slots.disabled && 'fill' in slots.disabled ? { fill: slots.disabled.fill } : {}) });
    if (txt?.text) {
      const c = colorOf(doc, slots.disabled?.color);
      if (c) txt.text.color = c;
    }
  } else {
    applyBox(doc, box, slots.box);
    const hasVal = (ctl.value ?? '') !== '';
    if (slots.placeholder && !hasVal) applyTextRun(doc, txt, slots.placeholder);
    else applyTextRun(doc, txt, slots.text);
  }
  applyTextRun(doc, label, slots.label);
  if (req?.text) {
    const c = colorOf(doc, slots.required?.color);
    if (c) req.text.color = c;
  }
  if (arrow && slots.arrow) {
    const c = colorOf(doc, slots.arrow.color);
    if (c) {
      if (arrow.type === 'line') arrow.stroke = { color: c, width: arrow.stroke?.width ?? 1.6 };
      else arrow.fill = c;
    }
  }
  const h = numOf(slots.box?.h);
  // 高度没变时保持原文字/箭头位置，避免套用同高度样式造成 1px 漂移。
  if (h !== null && box && !isTextarea && (prevBoxH === undefined || Math.abs(prevBoxH - h) > 0.01)) {
    box.h = Math.round(h);
    const cy = box.y + Math.round(h / 2);
    if (txt?.text) {
      const lineH = txt.text.fontSize * (txt.text.lineHeight || 1.35);
      txt.y = Math.round(cy - lineH / 2);
    }
    if (arrow) arrow.y = Math.round(cy - arrow.h / 2);
  }
}

function applySelect(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const ctl = root.control!;
  const box = nodeById(doc, ctl.boxNodeId);
  const txt = nodeById(doc, ctl.textNodeId);
  const arrow = nodeById(doc, ctl.arrowNodeId);
  const label = nodeById(doc, ctl.labelNodeId);
  const prevBoxH = box?.h;
  if (ctl.disabled || ctl.readonly) {
    applyBox(doc, box, { ...slots.box, ...(slots.disabled && 'fill' in slots.disabled ? { fill: slots.disabled.fill } : {}) });
    if (txt?.text) {
      const c = colorOf(doc, slots.disabled?.color);
      if (c) txt.text.color = c;
    }
  } else {
    applyBox(doc, box, slots.box);
    const hasVal = (ctl.value ?? '') !== '';
    if (slots.placeholder && !hasVal) applyTextRun(doc, txt, slots.placeholder);
    else applyTextRun(doc, txt, slots.text);
  }
  applyTextRun(doc, label, slots.label);
  if (arrow && slots.arrow) {
    const c = colorOf(doc, slots.arrow.color);
    if (c) arrow.stroke = { color: c, width: arrow.stroke?.width ?? 1.6 };
  }
  const h = numOf(slots.box?.h);
  if (h !== null && box && (prevBoxH === undefined || Math.abs(prevBoxH - h) > 0.01)) {
    box.h = Math.round(h);
    if (txt?.text) recenterText(box, txt, h);
    if (arrow) arrow.y = Math.round(box.y + h / 2 - arrow.h / 2);
  }
}

function applySwitch(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const ctl = root.control!;
  const track = nodeById(doc, ctl.boxNodeId);
  const knob = nodeById(doc, ctl.knobNodeId);
  const on = (ctl.value ?? '') !== 'false';
  const trackSlot = on ? slots.trackOn : slots.trackOff;
  const fill = colorOf(doc, trackSlot?.fill) ?? colorOf(doc, slots.box?.fill);
  if (track && fill) track.fill = fill;
  const tr = numOf(slots.trackOn?.radius);
  if (track && tr !== null) track.radius = tr;
  if (knob) {
    const kc = colorOf(doc, slots.knob?.fill);
    if (kc) knob.fill = kc;
    const size = numOf(slots.knob?.size);
    if (size !== null) {
      const oldCx = knob.x + knob.w / 2;
      const oldCy = knob.y + knob.h / 2;
      knob.w = Math.round(size);
      knob.h = Math.round(size);
      knob.x = Math.round(oldCx - size / 2);
      knob.y = Math.round(oldCy - size / 2);
    }
  }
  // 右侧开关说明文字：根内除轨道/滑块/必填标识外的文字。
  const desc = childBy(doc, root, (n) => n.type === 'text' && n.id !== ctl.textNodeId && n.id !== ctl.requiredNodeId && n.id !== ctl.labelNodeId && /开关说明|文字/.test(n.name));
  applyTextRun(doc, desc, slots.text);
  const label = nodeById(doc, ctl.labelNodeId);
  applyTextRun(doc, label, slots.label);
  const req = nodeById(doc, ctl.requiredNodeId);
  if (req?.text) {
    const c = colorOf(doc, slots.required?.color);
    if (c) req.text.color = c;
  }
}

function applyStepper(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const ctl = root.control!;
  const box = nodeById(doc, ctl.boxNodeId);
  const txt = nodeById(doc, ctl.textNodeId);
  applyBox(doc, box, slots.box);
  applyTextRun(doc, txt, slots.text);
  const btnColor = colorOf(doc, slots.btn?.color);
  for (const n of childrenOf(doc, root)) {
    if (n.type !== 'text' || n.id === txt?.id) continue;
    if (n.name === '减号' || n.name === '加号') {
      if (btnColor) n.text!.color = btnColor;
    }
  }
  const divColor = colorOf(doc, slots.divider?.color);
  if (divColor) {
    for (const n of childrenOf(doc, root)) {
      if (n.type === 'line' && /分割线/.test(n.name)) n.stroke = { color: divColor, width: n.stroke?.width ?? 1 };
    }
  }
  const label = nodeById(doc, ctl.labelNodeId);
  applyTextRun(doc, label, slots.label);
  const req = nodeById(doc, ctl.requiredNodeId);
  if (req?.text) {
    const c = colorOf(doc, slots.required?.color);
    if (c) req.text.color = c;
  }
}

function applyRating(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const ctl = root.control!;
  const star = nodeById(doc, ctl.textNodeId);
  const score = nodeById(doc, ctl.scoreNodeId);
  applyTextRun(doc, star, slots.starOn);
  applyTextRun(doc, score, slots.score);
  const label = nodeById(doc, ctl.labelNodeId);
  applyTextRun(doc, label, slots.label);
  const req = nodeById(doc, ctl.requiredNodeId);
  if (req?.text) {
    const c = colorOf(doc, slots.required?.color);
    if (c) req.text.color = c;
  }
}

function applySlider(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const ctl = root.control!;
  const track = nodeById(doc, ctl.boxNodeId);
  const prog = nodeById(doc, ctl.progressNodeId);
  const knob = nodeById(doc, ctl.knobNodeId);
  if (track) {
    const fill = colorOf(doc, slots.track?.fill);
    if (fill) track.fill = fill;
    const th = numOf(slots.track?.h);
    if (th !== null) {
      const cy = track.y + track.h / 2;
      track.h = Math.max(2, Math.round(th));
      track.y = Math.round(cy - track.h / 2);
      if (prog) prog.y = track.y;
    }
    const tr = numOf(slots.track?.radius);
    if (tr !== null) track.radius = tr;
  }
  if (prog) {
    const pf = colorOf(doc, slots.progress?.fill);
    if (pf) prog.fill = pf;
    if (track) {
      prog.y = track.y;
      prog.h = track.h;
      prog.radius = track.radius;
    }
  }
  if (knob) {
    const kf = colorOf(doc, slots.knob?.fill);
    if (kf) knob.fill = kf;
    const kc = colorOf(doc, slots.knob?.strokeColor);
    if (kc) knob.stroke = { color: kc, width: knob.stroke?.width ?? 2 };
    const size = numOf(slots.knob?.size);
    if (size !== null) {
      const cx = knob.x + knob.w / 2;
      const cy = knob.y + knob.h / 2;
      knob.w = Math.round(size);
      knob.h = Math.round(size);
      knob.x = Math.round(cx - size / 2);
      knob.y = Math.round(cy - size / 2);
    }
  }
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text' && (n.name === '最小值' || n.name === '最大值')) applyTextRun(doc, n, slots.value);
  }
  const label = nodeById(doc, ctl.labelNodeId);
  applyTextRun(doc, label, slots.label);
  const req = nodeById(doc, ctl.requiredNodeId);
  if (req?.text) {
    const c = colorOf(doc, slots.required?.color);
    if (c) req.text.color = c;
  }
}

function applyChoice(doc: AsoarDoc, root: SceneNode, slots: StyleSlots, kind: 'radio' | 'checkbox'): void {
  const ctl = root.control!;
  const opts = ctl.options ?? [];
  const onColor = colorOf(doc, kind === 'checkbox' ? (slots.boxChecked?.fill ?? slots.box?.fill) : (slots.dot?.fill ?? slots.ring?.strokeColor));
  const offStroke = colorOf(doc, slots.ring?.strokeColor ?? slots.box?.strokeColor);
  const offFill = colorOf(doc, slots.box?.fill ?? slots.ring?.fill);
  const onStroke = colorOf(doc, slots.boxChecked?.strokeColor ?? slots.box?.strokeColor);
  const labelColor = colorOf(doc, slots.label?.color);
  const selLabelColor = colorOf(doc, slots.selectedLabel?.color);
  const labelSize = numOf(slots.label?.fontSize);
  const ringSize = numOf(slots.ring?.size ?? slots.box?.size);
  const boxRadius = numOf(slots.box?.radius);
  const markFill = colorOf(doc, slots.check?.color);
  opts.forEach((o) => {
    const mark = nodeById(doc, o.nodeId);
    if (mark) {
      if (ringSize !== null) {
        mark.w = Math.round(ringSize);
        mark.h = Math.round(ringSize);
      }
      if (boxRadius !== null && kind === 'checkbox') mark.radius = boxRadius;
    }
    const otxt = nodeById(doc, o.textNodeId);
    if (otxt?.text && labelSize !== null) otxt.text.fontSize = labelSize;
  });
  // 选中态/未选中态外观在 syncControlVisual 中按槽位统一着色；这里先写静态默认与对勾颜色。
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text' && /内点|勾/.test(n.name)) {
      const c = kind === 'checkbox' ? (markFill ?? '#FFFFFF') : '#FFFFFF';
      if (n.text) n.text.color = c;
    }
  }
  if (labelColor || selLabelColor) {
    // 具体选中态文字色在 syncControlVisual 处理；这里记录可读默认到 label 常规项。
    for (const n of childrenOf(doc, root)) {
      if (n.type === 'text' && /选项\d+文字/.test(n.name) && n.text && labelColor) {
        const idx = Number(/选项(\d+)文字/.exec(n.name)?.[1] ?? 0);
        const on = kind === 'radio' ? (ctl.value ?? '') === (opts[idx - 1]?.value ?? '') : (ctl.value ?? '').split(',').includes(opts[idx - 1]?.value ?? '');
        if (!on) n.text.color = labelColor;
        else if (selLabelColor) n.text.color = selLabelColor;
      }
    }
  }
  void onColor;
  void offStroke;
  void offFill;
  void onStroke;
  const label = nodeById(doc, ctl.labelNodeId);
  applyTextRun(doc, label, slots.label);
  const req = nodeById(doc, ctl.requiredNodeId);
  if (req?.text) {
    const c = colorOf(doc, slots.required?.color);
    if (c) req.text.color = c;
  }
}

/* ------------------------------------------------------------------------ */
/* 预设 / 基础图元 槽位写回                                                  */
/* ------------------------------------------------------------------------ */

function applyNamedRects(doc: AsoarDoc, root: SceneNode, matcher: (n: SceneNode) => boolean, box: Record<string, StyleFieldValue> | undefined): void {
  if (!box) return;
  for (const n of childrenOf(doc, root)) if (matcher(n)) applyBox(doc, n, box);
}

function applyPresetImage(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '占位底', slots.box);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'line' && n.name === '山形' && slots.icon) {
      const c = colorOf(doc, slots.icon.color);
      if (c) n.stroke = { color: c, width: numOf(slots.icon.width) ?? n.stroke?.width ?? 2 };
    }
    if (n.type === 'text' && n.name === '占位说明') applyTextRun(doc, n, slots.text);
  }
}

function applyPresetMask(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const bottom = childNamed(doc, root, '遮罩底') ?? childBy(doc, root, (n) => n.type === 'rect');
  if (bottom && slots.box) {
    const c = colorOf(doc, slots.box.color ?? slots.box.fill);
    if (c) bottom.fill = c;
    const opacity = numOf(slots.box.opacityPercent);
    if (opacity !== null) bottom.opacity = Math.max(0, Math.min(1, opacity / 100));
    const r = numOf(slots.box.radius);
    if (r !== null) bottom.radius = r;
  }
  const txt = childNamed(doc, root, '遮罩说明');
  if (txt?.text && slots.text) {
    const show = boolOf(slots.text.show);
    if (show === false) txt.visible = false;
    else if (show === true) txt.visible = true;
    applyTextRun(doc, txt, slots.text);
  }
}

function applyPresetHotspot(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '热区底', slots.box);
  for (const n of childrenOf(doc, root)) if (n.type === 'text' && /热区文字/.test(n.name)) applyTextRun(doc, n, slots.text);
}

function applyNavTop(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '导航底', slots.bar);
  applyNamedRects(doc, root, (n) => n.name === '导航底', slots.box);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text') {
      if (n.name === '标题') applyTextRun(doc, n, slots.title);
      else if (n.name === '返回') applyTextRun(doc, n, slots.back);
      else if (n.name === '右侧操作') applyTextRun(doc, n, slots.action);
    }
    if (n.type === 'line' && n.name === '底部分割线' && slots.line) {
      const c = colorOf(doc, slots.line.color);
      if (c) n.stroke = { color: c, width: n.stroke?.width ?? 1 };
      const vis = boolOf(slots.line.show);
      if (vis !== null) n.visible = vis;
    }
  }
}

function applyNavSide(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '侧栏底', slots.bar);
  applyNamedRects(doc, root, (n) => n.name === 'Logo 底', slots.logoBox);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text') {
      if (n.name === 'Logo 字') applyTextRun(doc, n, slots.logoText);
      else if (n.name === '产品名') applyTextRun(doc, n, slots.product);
      else if (/^菜单\d+文字$/.test(n.name)) {
        applyTextRun(doc, n, slots.item);
        applyTextRun(doc, n, slots.itemActive);
      }
    }
    if (n.type === 'ellipse' && /^菜单\d+点$/.test(n.name)) {
      const c = colorOf(doc, slots.item?.dotColor);
      if (c) n.fill = c;
    }
    if (n.type === 'rect' && /^菜单\d+底$/.test(n.name)) applyBox(doc, n, slots.itemActive);
  }
}

function applyMenu(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '菜单底', slots.panel);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'rect' && /^菜单\d+底$/.test(n.name)) applyBox(doc, n, slots.itemHover);
    if (n.type === 'text' && /^菜单\d+文字$/.test(n.name)) {
      applyTextRun(doc, n, slots.item);
      applyTextRun(doc, n, slots.itemHover);
    }
  }
}

function applyTree(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '树底', slots.box);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text' && /^父节点/.test(n.name)) applyTextRun(doc, n, slots.parent);
    if (n.type === 'text' && /^子节点/.test(n.name)) applyTextRun(doc, n, slots.child);
  }
}

function applyBreadcrumb(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  for (const n of childrenOf(doc, root)) {
    if (n.type !== 'text') continue;
    if (/^分隔/.test(n.name)) applyTextRun(doc, n, slots.sep);
    else if (/^第[一二三四]级$/.test(n.name)) {
      applyTextRun(doc, n, slots.link);
      // 最后一级用 current 槽位（按 y 相同且 x 最大判断）
      const maxX = Math.max(...childrenOf(doc, root).filter((x) => /^第[一二三四]级$/.test(x.name)).map((x) => x.x));
      if (n.x === maxX) applyTextRun(doc, n, slots.current);
    }
  }
}

function applyTabs(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const underline = childBy(doc, root, (n) => /^页签\d+下划线/.test(n.name));
  const activeIdx = underline ? Number(/^页签(\d+)下划线/.exec(underline.name)?.[1] ?? 1) : 1;
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text' && /^页签\d+$/.test(n.name)) {
      const idx = Number(/^页签(\d+)$/.exec(n.name)?.[1] ?? 0);
      applyTextRun(doc, n, slots.tab);
      if (idx === activeIdx) applyTextRun(doc, n, slots.tabActive);
    }
    if (n.type === 'rect' && n.name === '底部分割线' && slots.line) {
      const c = colorOf(doc, slots.line.color);
      if (c) n.fill = c;
      const h = numOf(slots.line.height);
      if (h !== null) n.h = Math.max(0, h);
    }
    if (n.type === 'rect' && /^页签\d+下划线/.test(n.name) && slots.indicator) {
      const c = colorOf(doc, slots.indicator.fill);
      if (c) n.fill = c;
      const h = numOf(slots.indicator.h);
      if (h !== null) {
        const bottom = n.y + n.h;
        n.h = Math.max(0, h);
        n.y = Math.round(bottom - n.h);
      }
      const r = numOf(slots.indicator.radius);
      if (r !== null) n.radius = r;
    }
  }
}

function applyPagination(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const activeIdx = (() => {
    for (const n of childrenOf(doc, root)) {
      const m = /^页码(\d+)底$/.exec(n.name);
      if (m) return Number(m[1]);
    }
    return 1;
  })();
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'rect') {
      if (/^页码\d+底$/.test(n.name)) {
        applyBox(doc, n, slots.pageActive);
      } else if (/^页码\d+$/.test(n.name)) {
        applyBox(doc, n, slots.page);
      } else if (n.name === '上一页底' || n.name === '下一页底') {
        applyBox(doc, n, slots.navBtn);
      }
    }
    if (n.type === 'text') {
      const pm = /^页码(\d+)$/.exec(n.name);
      if (pm) {
        applyTextRun(doc, n, slots.page);
        if (Number(pm[1]) === activeIdx) applyTextRun(doc, n, slots.pageActive);
      } else if (n.name === '上一页' || n.name === '下一页') {
        applyTextRun(doc, n, slots.navBtn);
      }
    }
  }
}

function applyTooltip(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '气泡底', slots.box);
  for (const n of childrenOf(doc, root)) if (n.type === 'text' && n.name === '提示文字') applyTextRun(doc, n, slots.text);
}

function applyAvatar(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'ellipse' && n.name === '头像底') {
      const c = colorOf(doc, slots.circle?.fill);
      if (c) n.fill = c;
    }
    if (n.type === 'text' && n.name === '头像字') applyTextRun(doc, n, slots.text);
  }
}

function applyTag(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '标签底', slots.box);
  for (const n of childrenOf(doc, root)) if (n.type === 'text' && n.name === '标签文字') applyTextRun(doc, n, slots.text);
}

function applyChart(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const s1 = colorOf(doc, slots.series1?.fill ?? slots.series1?.color);
  const s2 = colorOf(doc, slots.series2?.fill ?? slots.series2?.color);
  const axis = colorOf(doc, slots.axis?.color);
  const grid = colorOf(doc, slots.axis?.gridColor);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text') {
      if (n.name === '图表标题') applyTextRun(doc, n, slots.title);
      else applyTextRun(doc, n, slots.label);
      continue;
    }
    if (n.type === 'line') {
      if (/^横轴$|^纵轴$/.test(n.name) && axis) n.stroke = { color: axis, width: numOf(slots.axis?.width) ?? n.stroke?.width ?? 1 };
      else if (/^网格|^轴线/.test(n.name) && grid) n.stroke = { color: grid, width: n.stroke?.width ?? 1 };
      else if (/^趋势线|^折线|^数据面/.test(n.name)) {
        if (s1) n.stroke = { color: s1, width: n.stroke?.width ?? 2.5 };
      } else if (/^网格外|^网格中/.test(n.name)) {
        if (grid) n.stroke = { color: grid, width: n.stroke?.width ?? 1 };
      }
      continue;
    }
    if (n.type === 'rect') {
      if (/^柱\d+$/.test(n.name)) {
        const idx = Number(/^柱(\d+)$/.exec(n.name)?.[1] ?? 1);
        if (s1) n.fill = idx % 2 === 0 && s2 ? s2 : s1;
      } else if (/^进度\d+$/.test(n.name)) {
        if (s1) n.fill = s1;
      } else if (/^轨道\d+$/.test(n.name)) {
        if (s2) n.fill = s2;
      }
      continue;
    }
    if (n.type === 'ellipse') {
      if (n.name === '末端点' && s1) n.fill = s1;
      if (n.name === '圆环' && s1) n.stroke = { color: s1, width: n.stroke?.width ?? 22 };
    }
  }
}

function applyToast(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '提示底', slots.box);
  applyNamedRects(doc, root, (n) => n.name === '状态图标底', slots.iconBg);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text' && n.name === '状态图标') applyTextRun(doc, n, slots.iconGlyph);
    else if (n.type === 'text' && n.name === '提示文案') applyTextRun(doc, n, slots.text);
  }
}

function applyDialog(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '弹窗底', slots.panel);
  applyNamedRects(doc, root, (n) => n.name === '确认按钮', slots.btnMain);
  applyNamedRects(doc, root, (n) => n.name === '取消按钮', slots.btnSub);
  for (const n of childrenOf(doc, root)) {
    if (n.type !== 'text') continue;
    if (n.name === '弹窗标题') applyTextRun(doc, n, slots.title);
    else if (n.name === '弹窗正文') applyTextRun(doc, n, slots.body);
    else if (n.name === '确认文字') applyTextRun(doc, n, slots.btnMain);
    else if (n.name === '取消文字') applyTextRun(doc, n, slots.btnSub);
  }
}

function applyFloat(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '浮窗底', slots.panel);
  applyNamedRects(doc, root, (n) => n.name === '标题栏底', slots.header);
  applyNamedRects(doc, root, (n) => n.name === '关闭按钮底', slots.close);
  applyNamedRects(doc, root, (n) => n.name === '内容区底', slots.body);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'text') {
      if (n.name === '浮窗标题') applyTextRun(doc, n, slots.header);
      else if (n.name === '关闭按钮') applyTextRun(doc, n, slots.close);
      else if (n.name === '内容区提示') applyTextRun(doc, n, slots.hint);
    }
    if (n.type === 'line' && n.name === '标题分割线' && slots.header) {
      const c = colorOf(doc, slots.header.lineColor);
      if (c) n.stroke = { color: c, width: n.stroke?.width ?? 1 };
    }
  }
}

function applyListItem(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '列表底', slots.rowBg);
  for (const n of childrenOf(doc, root)) {
    if (n.type === 'line' && /^分割线/.test(n.name) && slots.line) {
      const c = colorOf(doc, slots.line.color);
      if (c) n.stroke = { color: c, width: n.stroke?.width ?? 1 };
    }
    if (n.type === 'text') {
      if (/^标题\d+$|^设置项\d+$/.test(n.name)) applyTextRun(doc, n, slots.title);
      else if (/^摘要\d+$|^时间\d+$/.test(n.name)) applyTextRun(doc, n, slots.sub);
      else if (/^头像字\d+$/.test(n.name)) applyTextRun(doc, n, slots.meta);
    }
    if (n.type === 'line' && /^箭头\d+$/.test(n.name) && slots.meta) {
      const c = colorOf(doc, slots.meta.color);
      if (c) n.stroke = { color: c, width: n.stroke?.width ?? 1.6 };
    }
  }
}

function applyGridNav(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyNamedRects(doc, root, (n) => n.name === '宫格底', slots.cellBg);
  applyNamedRects(doc, root, (n) => /^入口\d+底$/.test(n.name), slots.iconBox);
  for (const n of childrenOf(doc, root)) {
    if (n.type !== 'text') continue;
    if (/^入口\d+字$/.test(n.name)) applyTextRun(doc, n, slots.iconText);
    else if (/^入口\d+名称$/.test(n.name)) applyTextRun(doc, n, slots.label);
  }
}

/* ------------------------------------------------------------------------ */
/* 基础图元                                                                  */
/* ------------------------------------------------------------------------ */

function applyShapeRect(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyBox(doc, root, slots.box ?? slots);
}

function applyShapeText(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyTextRun(doc, root, slots.text ?? slots);
  const align = slots.text?.align;
  if (root.text && (align === 'left' || align === 'center' || align === 'right')) root.text.align = align;
}

function applyShapeImage(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  applyBox(doc, root, slots.box ?? slots);
}

function applyShapeLine(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const s = slots.line ?? slots;
  const c = colorOf(doc, s.color ?? s.fill);
  if (c) {
    if (root.type === 'line') root.stroke = { color: c, width: numOf(s.width) ?? root.stroke?.width ?? 1 };
    else root.fill = c;
  }
}

/* ------------------------------------------------------------------------ */
/* 表格样式 → TableTheme 映射（只写视觉，保护列级/状态/操作色）              */
/* ------------------------------------------------------------------------ */

/** 把表格样式槽位叠到基础主题上（base = 表格当前 themeId 对应主题或 DEFAULT_TABLE_THEME）。 */
export function tableThemeFromSlots(doc: AsoarDoc, slots: StyleSlots, base?: TableTheme): TableTheme {
  const b = structuredClone(base ?? resolveTableTheme(doc, tableThemeById(DEFAULT_TABLE_THEME)));
  const s = resolveSlots(doc, slots);
  const surface = s.surface ?? {};
  const header = s.header ?? {};
  const row = s.row ?? {};
  const divider = s.divider ?? {};
  const padding = s.padding ?? {};

  const sf = colorOf(doc, surface.fill);
  if (sf) b.surface.fill = sf;
  if (numOf(surface.radius) !== null) b.surface.radius = numOf(surface.radius)!;
  if ('strokeWidth' in surface) {
    const sw = numOf(surface.strokeWidth) ?? 0;
    b.surface.stroke = sw > 0 ? (colorOf(doc, surface.strokeColor) ?? b.surface.stroke ?? '#E3E8F0') : null;
  } else if (surface.strokeColor) {
    b.surface.stroke = colorOf(doc, surface.strokeColor) ?? b.surface.stroke ?? '#E3E8F0';
  }
  const sh = shadowOf(surface.shadow);
  if (sh !== null) b.surface.shadow = typeof sh === 'string' ? sh : 'sm';

  const hf = colorOf(doc, header.fill);
  if (hf) b.header.fill = hf;
  const hc = colorOf(doc, header.color);
  if (hc) b.header.color = hc;
  if (numOf(header.fontSize) !== null) b.header.size = numOf(header.fontSize)!;
  if (numOf(header.fontWeight) !== null) b.header.weight = numOf(header.fontWeight)!;
  if (numOf(header.letterSpacing) !== null) b.header.letterSpacing = numOf(header.letterSpacing)!;

  const rf = colorOf(doc, row.fill);
  // row.fill 显式 null = 透明（用容器底色）；undefined = 不改默认行底。
  if (rf) b.row.fill = rf;
  else if (row.fill === null) b.row.fill = CLEAR;
  const raf = colorOf(doc, row.altFill);
  if (raf) b.row.altFill = raf;
  else if (row.altFill === null) b.row.altFill = '';
  if (colorOf(doc, row.color)) b.row.color = colorOf(doc, row.color)!;
  if (numOf(row.fontSize) !== null) b.row.size = numOf(row.fontSize)!;
  if (numOf(row.fontWeight) !== null) b.row.weight = numOf(row.fontWeight)!;

  const dc = colorOf(doc, divider.color);
  if (dc) b.divider.color = dc;
  if (numOf(divider.width) !== null) b.divider.width = numOf(divider.width)!;
  if (boolOf(divider.show) !== null) b.divider.show = boolOf(divider.show)!;
  if (numOf(divider.inset) !== null) b.divider.inset = numOf(divider.inset)!;

  if (numOf(padding.x) !== null) b.padding.x = numOf(padding.x)!;
  if (numOf(padding.y) !== null) b.padding.y = numOf(padding.y)!;
  return b;
}

/** 表格样式修改后：同步节点 + 写 model.styleTheme + 重排（由 store 提供 layout 回调，避免循环依赖）。 */
export function tableStyleThemeFor(doc: AsoarDoc, slots: StyleSlots, base?: TableTheme): TableTheme {
  // 表格样式默认只同步「样式表负责的部分」；列级 color / rules / actions 由渲染层保护。
  const theme = tableThemeFromSlots(doc, slots, base);
  const resolved = theme;
  return resolved;
}

/* ------------------------------------------------------------------------ */
/* 分类 spec 定义（驱动 UI 表单 + apply/extract）                            */
/* ------------------------------------------------------------------------ */

const F = (key: string, label: string, kind: StyleFieldKind = 'color', extra: Partial<StyleFieldSpec> = {}): StyleFieldSpec => ({
  key,
  label,
  kind,
  allowToken: kind === 'color',
  ...extra,
});
const SHADOW_OPTIONS = [
  { value: 'none', label: '无' },
  { value: 'sm', label: '轻' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '重' },
];

const BOX_FIELDS: StyleFieldSpec[] = [
  F('fill', '底色', 'color', { nullable: true }),
  F('strokeColor', '描边色', 'color', { nullable: true }),
  F('strokeWidth', '描边宽', 'number', { min: 0, max: 8, step: 0.5 }),
  F('radius', '圆角', 'number', { min: 0, max: 48, step: 1 }),
  F('h', '高度', 'number', { min: 16, max: 120, step: 1 }),
];
const TEXT_FIELDS: StyleFieldSpec[] = [
  F('color', '文字色', 'color', { nullable: true }),
  F('fontSize', '字号', 'number', { min: 8, max: 40, step: 1 }),
  F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 }),
];

function extractControlBoxText(doc: AsoarDoc, root: SceneNode): StyleSlots {
  const ctl = root.control!;
  const box = nodeById(doc, ctl.boxNodeId);
  const txt = nodeById(doc, ctl.textNodeId);
  const slots: StyleSlots = {};
  if (box) {
    slots.box = {
      fill: box.fill,
      strokeWidth: box.stroke?.width ?? 0,
      ...(box.stroke ? { strokeColor: box.stroke.color } : {}),
      radius: box.radius,
      h: box.h,
    };
  }
  if (txt?.text) slots.text = { color: txt.text.color, fontSize: txt.text.fontSize, fontWeight: txt.text.fontWeight };
  return slots;
}

const CONTROL_SPECS: StyleCategorySpec[] = [
  {
    category: 'button',
    label: '按钮样式',
    group: 'control',
    slots: [
      { slot: 'box', label: '按钮底框', open: true, fields: BOX_FIELDS },
      { slot: 'text', label: '按钮文字', open: true, fields: TEXT_FIELDS },
      { slot: 'icon', label: '图标', fields: [F('color', '图标色')] },
      {
        slot: 'state',
        label: '状态色（悬停 / 选中 / 禁用）',
        fields: [
          F('hoverFill', '悬停底色', 'color', { nullable: true }),
          F('hoverColor', '悬停字色', 'color', { nullable: true }),
          F('selectedFill', '选中底色', 'color', { nullable: true }),
          F('selectedColor', '选中字色', 'color', { nullable: true }),
          F('disabledFill', '禁用底色', 'color', { nullable: true }),
          F('disabledColor', '禁用字色', 'color', { nullable: true }),
        ],
      },
    ],
    apply: applyButton,
    extract: extractControlBoxText,
  },
  {
    category: 'input',
    label: '输入框样式',
    group: 'control',
    slots: [
      { slot: 'box', label: '输入框底框', open: true, fields: BOX_FIELDS },
      { slot: 'text', label: '输入文字', open: true, fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'placeholder', label: '占位文案', fields: [F('color', '占位字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'label', label: '行内标签', fields: [F('color', '标签字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'required', label: '必填星号', fields: [F('color', '星号色')] },
      { slot: 'disabled', label: '只读 / 禁用态', fields: [F('fill', '禁用底色', 'color', { nullable: true }), F('color', '禁用字色')] },
    ],
    apply: applyInputLike,
    extract: (doc, root) => {
      const slots = extractControlBoxText(doc, root);
      const ctl = root.control!;
      const label = nodeById(doc, ctl.labelNodeId);
      const req = nodeById(doc, ctl.requiredNodeId);
      const txt = nodeById(doc, ctl.textNodeId);
      if (label?.text) slots.label = { color: label.text.color, fontSize: label.text.fontSize };
      if (req?.text) slots.required = { color: req.text.color };
      if (txt?.text) slots.placeholder = { color: txt.text.color, fontSize: txt.text.fontSize };
      return slots;
    },
  },
  {
    category: 'select',
    label: '下拉框样式',
    group: 'control',
    slots: [
      { slot: 'box', label: '选择框底框', open: true, fields: BOX_FIELDS },
      { slot: 'text', label: '选中值文字', open: true, fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'placeholder', label: '未选占位文字', fields: [F('color', '占位字色')] },
      { slot: 'arrow', label: '下拉箭头', fields: [F('color', '箭头色')] },
      { slot: 'label', label: '行内标签', fields: [F('color', '标签字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'disabled', label: '只读 / 禁用态', fields: [F('fill', '禁用底色', 'color', { nullable: true }), F('color', '禁用字色')] },
    ],
    apply: applySelect,
    extract: extractControlBoxText,
  },
  {
    category: 'switch',
    label: '开关样式',
    group: 'control',
    slots: [
      { slot: 'trackOn', label: '开启轨道', open: true, fields: [F('fill', '轨道颜色'), F('radius', '圆角', 'number', { min: 0, max: 40, step: 1 })] },
      { slot: 'trackOff', label: '关闭轨道', fields: [F('fill', '轨道颜色')] },
      { slot: 'knob', label: '滑块', fields: [F('fill', '滑块颜色'), F('size', '直径', 'number', { min: 8, max: 48, step: 1 })] },
      { slot: 'text', label: '开关说明文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'label', label: '行内标签', fields: [F('color', '标签字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'required', label: '必填星号', fields: [F('color', '星号色')] },
    ],
    apply: applySwitch,
    extract: (doc, root) => extractControlBoxText(doc, root),
  },
  {
    category: 'stepper',
    label: '数字步进样式',
    group: 'control',
    slots: [
      { slot: 'box', label: '步进器底框', open: true, fields: BOX_FIELDS },
      { slot: 'text', label: '中间数值', open: true, fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'btn', label: '加减按钮', fields: [F('fill', '按钮底色', 'color', { nullable: true }), F('color', '符号颜色')] },
      { slot: 'divider', label: '分隔线', fields: [F('color', '线色')] },
      { slot: 'label', label: '行内标签', fields: [F('color', '标签字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
    ],
    apply: applyStepper,
    extract: extractControlBoxText,
  },
  {
    category: 'rating',
    label: '星级评分样式',
    group: 'control',
    slots: [
      { slot: 'starOn', label: '激活星星', open: true, fields: [F('color', '星星颜色'), F('fontSize', '星号大小', 'number', { min: 10, max: 48, step: 1 })] },
      { slot: 'starOff', label: '未激活星星', fields: [F('color', '星星颜色')] },
      { slot: 'score', label: '分数文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'label', label: '行内标签', fields: [F('color', '标签字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
    ],
    apply: applyRating,
    extract: (doc, root) => {
      const ctl = root.control!;
      const star = nodeById(doc, ctl.textNodeId);
      const score = nodeById(doc, ctl.scoreNodeId);
      const slots: StyleSlots = {};
      if (star?.text) slots.starOn = { color: star.text.color, fontSize: star.text.fontSize };
      if (score?.text) slots.score = { color: score.text.color, fontSize: score.text.fontSize };
      return slots;
    },
  },
  {
    category: 'slider',
    label: '滑动条样式',
    group: 'control',
    slots: [
      { slot: 'track', label: '底轨道', open: true, fields: [F('fill', '轨道颜色'), F('h', '轨道粗细', 'number', { min: 2, max: 20, step: 1 }), F('radius', '圆角', 'number', { min: 0, max: 20, step: 1 })] },
      { slot: 'progress', label: '已选进度', fields: [F('fill', '进度颜色')] },
      { slot: 'knob', label: '滑块', fields: [F('fill', '圆点底色'), F('strokeColor', '描边色'), F('size', '直径', 'number', { min: 8, max: 48, step: 1 })] },
      { slot: 'value', label: '数值说明文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'label', label: '行内标签', fields: [F('color', '标签字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
    ],
    apply: applySlider,
    extract: (doc, root) => {
      const ctl = root.control!;
      const track = nodeById(doc, ctl.boxNodeId);
      const prog = nodeById(doc, ctl.progressNodeId);
      const knob = nodeById(doc, ctl.knobNodeId);
      const slots: StyleSlots = {};
      if (track) slots.track = { fill: track.fill, h: track.h, radius: track.radius };
      if (prog) slots.progress = { fill: prog.fill };
      if (knob) slots.knob = { fill: knob.fill, strokeColor: knob.stroke?.color ?? null, size: knob.w };
      return slots;
    },
  },
  {
    category: 'radio',
    label: '单选组样式',
    group: 'control',
    slots: [
      { slot: 'ring', label: '未选中圆圈', open: true, fields: [F('strokeColor', '描边色'), F('size', '圈径', 'number', { min: 10, max: 32, step: 1 })] },
      { slot: 'dot', label: '选中颜色', open: true, fields: [F('fill', '选中填充色')] },
      { slot: 'label', label: '选项文字', fields: [F('color', '常规字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'selectedLabel', label: '选中项文字', fields: [F('color', '选中字色')] },
    ],
    apply: (doc, root, slots) => applyChoice(doc, root, slots, 'radio'),
    extract: (_doc, root) => {
      const ctl = root.control!;
      const first = nodeById(_doc, ctl.options?.[0]?.nodeId);
      const firstText = nodeById(_doc, ctl.options?.[0]?.textNodeId);
      const slots: StyleSlots = {};
      if (first) slots.ring = { strokeColor: first.stroke?.color ?? '#C9D2E2', size: first.w };
      slots.dot = { fill: first?.fill ?? '#3E6BE0' };
      if (firstText?.text) slots.label = { color: firstText.text.color, fontSize: firstText.text.fontSize };
      return slots;
    },
  },
  {
    category: 'checkbox',
    label: '复选组样式',
    group: 'control',
    slots: [
      { slot: 'box', label: '未选中方框', open: true, fields: [F('fill', '方框底色'), F('strokeColor', '描边色'), F('size', '边长', 'number', { min: 10, max: 32, step: 1 }), F('radius', '方框圆角', 'number', { min: 0, max: 12, step: 1 })] },
      { slot: 'boxChecked', label: '选中方框', open: true, fields: [F('fill', '选中底色'), F('strokeColor', '选中描边色')] },
      { slot: 'check', label: '对勾', fields: [F('color', '对勾颜色')] },
      { slot: 'label', label: '选项文字', fields: [F('color', '常规字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
      { slot: 'selectedLabel', label: '选中项文字', fields: [F('color', '选中字色')] },
    ],
    apply: (doc, root, slots) => applyChoice(doc, root, slots, 'checkbox'),
    extract: (_doc, root) => {
      const ctl = root.control!;
      const first = nodeById(_doc, ctl.options?.[0]?.nodeId);
      const firstText = nodeById(_doc, ctl.options?.[0]?.textNodeId);
      const slots: StyleSlots = {};
      if (first) {
        slots.box = { fill: first.fill ?? '#FFFFFF', strokeColor: first.stroke?.color ?? '#C9D2E2', size: first.w, radius: first.radius };
        slots.boxChecked = { fill: first.fill ?? '#3E6BE0', strokeColor: first.stroke?.color ?? '#3E6BE0' };
      }
      if (firstText?.text) slots.label = { color: firstText.text.color, fontSize: firstText.text.fontSize };
      return slots;
    },
  },
];

/* 预设 / 图元 / 表格 的分类 spec：字段按需列出，写回函数按角色图层名匹配。 */
function presetSpec(
  category: string,
  label: string,
  group: StyleCategorySpec['group'],
  slots: StyleSlotSpec[],
  apply: StyleCategorySpec['apply'],
): StyleCategorySpec {
  return {
    category,
    label,
    group,
    slots,
    apply,
    extract: (doc, root) => {
      // 通用抽取：取根内第一个矩形 + 第一个文字，放进 box / text 槽位；其余槽位缺省留给用户填。
      const rectNode = childBy(doc, root, (n) => n.type === 'rect');
      const textNode = childBy(doc, root, (n) => n.type === 'text');
      const slots: StyleSlots = {};
      if (rectNode) slots.box = { fill: rectNode.fill, strokeWidth: rectNode.stroke?.width ?? 0, ...(rectNode.stroke ? { strokeColor: rectNode.stroke.color } : {}), radius: rectNode.radius };
      if (textNode?.text) slots.text = { color: textNode.text.color, fontSize: textNode.text.fontSize, fontWeight: textNode.text.fontWeight };
      return slots;
    },
  };
}

const PRESET_SPECS: StyleCategorySpec[] = [
  presetSpec('preset-image', '图片占位样式', 'preset', [
    { slot: 'box', label: '占位底框', open: true, fields: BOX_FIELDS },
    { slot: 'icon', label: '山形图标', fields: [F('color', '线条色'), F('width', '线宽', 'number', { min: 0.5, max: 6, step: 0.5 })] },
    { slot: 'text', label: '占位说明文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 })] },
  ], applyPresetImage),
  presetSpec('preset-mask', '遮罩层样式', 'preset', [
    { slot: 'box', label: '遮罩底', open: true, fields: [F('color', '遮罩颜色'), F('opacityPercent', '不透明度 %', 'number', { min: 0, max: 100, step: 5 }), F('radius', '圆角', 'number', { min: 0, max: 48, step: 1 })] },
    { slot: 'text', label: '遮罩说明文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 }), F('show', '显示说明', 'bool')] },
  ], applyPresetMask),
  presetSpec('preset-hotspot', '热区样式', 'preset', [
    { slot: 'box', label: '热区底框', open: true, fields: BOX_FIELDS },
    { slot: 'text', label: '热区文字', fields: TEXT_FIELDS },
  ], applyPresetHotspot),
  presetSpec('nav-top', '顶部导航样式', 'preset', [
    { slot: 'bar', label: '导航底色', open: true, fields: [F('fill', '导航底色'), F('radius', '圆角', 'number', { min: 0, max: 32, step: 1 })] },
    { slot: 'title', label: '标题文字', fields: TEXT_FIELDS },
    { slot: 'back', label: '返回箭头文字', fields: [F('color', '颜色'), F('fontSize', '字号', 'number', { min: 8, max: 40, step: 1 })] },
    { slot: 'action', label: '右侧操作文字', fields: [F('color', '颜色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 }), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
    { slot: 'line', label: '底部分割线', fields: [F('color', '颜色'), F('show', '显示', 'bool')] },
  ], applyNavTop),
  presetSpec('nav-side', '侧边导航样式', 'preset', [
    { slot: 'bar', label: '侧栏底色', open: true, fields: [F('fill', '底色'), F('radius', '圆角', 'number', { min: 0, max: 32, step: 1 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] },
    { slot: 'logoBox', label: 'Logo 底', fields: [F('fill', 'Logo 底色'), F('radius', '圆角', 'number', { min: 0, max: 24, step: 1 })] },
    { slot: 'logoText', label: 'Logo 字', fields: TEXT_FIELDS },
    { slot: 'product', label: '产品名', fields: TEXT_FIELDS },
    { slot: 'item', label: '常规菜单项', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 }), F('dotColor', '圆点色')] },
    { slot: 'itemActive', label: '选中菜单项', fields: [F('fill', '选中底色'), F('radius', '圆角', 'number', { min: 0, max: 24, step: 1 }), F('color', '选中字色'), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
  ], applyNavSide),
  presetSpec('menu', '下拉菜单样式', 'preset', [
    { slot: 'panel', label: '菜单面板', open: true, fields: [F('fill', '底色'), F('radius', '圆角', 'number', { min: 0, max: 32, step: 1 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] },
    { slot: 'item', label: '普通菜单项文字', fields: TEXT_FIELDS },
    { slot: 'itemHover', label: '高亮菜单项', fields: [F('fill', '高亮底色'), F('radius', '圆角', 'number', { min: 0, max: 24, step: 1 }), F('color', '文字色'), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
  ], applyMenu),
  presetSpec('tree', '树形组件样式', 'preset', [
    { slot: 'box', label: '容器底框', open: true, fields: BOX_FIELDS },
    { slot: 'parent', label: '父节点文字', fields: TEXT_FIELDS },
    { slot: 'child', label: '子节点文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
  ], applyTree),
  presetSpec('breadcrumb', '面包屑样式', 'preset', [
    { slot: 'link', label: '上级路径', open: true, fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 })] },
    { slot: 'sep', label: '分隔符', fields: [F('color', '颜色')] },
    { slot: 'current', label: '当前页', fields: [F('color', '文字色'), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
  ], applyBreadcrumb),
  presetSpec('tabs', '标签页样式', 'preset', [
    { slot: 'tab', label: '未选中页签', open: true, fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 }), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
    { slot: 'tabActive', label: '选中页签', open: true, fields: [F('color', '文字色'), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
    { slot: 'indicator', label: '选中下划线', fields: [F('fill', '颜色'), F('h', '高度', 'number', { min: 0, max: 8, step: 1 }), F('radius', '圆角', 'number', { min: 0, max: 8, step: 1 })] },
    { slot: 'line', label: '底部分割线', fields: [F('color', '颜色'), F('height', '粗细', 'number', { min: 0, max: 4, step: 1 })] },
  ], applyTabs),
  presetSpec('pagination', '分页器样式', 'preset', [
    { slot: 'page', label: '常规页码', open: true, fields: [F('fill', '页码底色', 'color', { nullable: true }), F('strokeColor', '描边色', 'color', { nullable: true }), F('radius', '圆角', 'number', { min: 0, max: 24, step: 1 }), F('color', '页码字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 })] },
    { slot: 'pageActive', label: '当前页码', open: true, fields: [F('fill', '当前底色'), F('color', '当前字色'), F('radius', '圆角', 'number', { min: 0, max: 24, step: 1 }), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
    { slot: 'navBtn', label: '上一页 / 下一页', fields: [F('fill', '按钮底色', 'color', { nullable: true }), F('strokeColor', '描边色', 'color', { nullable: true }), F('color', '箭头颜色')] },
  ], applyPagination),
  presetSpec('tooltip', '气泡提示样式', 'preset', [
    { slot: 'box', label: '气泡底', open: true, fields: [F('fill', '底色'), F('radius', '圆角', 'number', { min: 0, max: 24, step: 1 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] },
    { slot: 'text', label: '提示文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 }), F('lineHeight', '行高', 'number', { min: 1, max: 2.4, step: 0.1 })] },
  ], applyTooltip),
  presetSpec('avatar', '头像样式', 'preset', [
    { slot: 'circle', label: '头像底', open: true, fields: [F('fill', '底色')] },
    { slot: 'text', label: '首字', open: true, fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 40, step: 1 }), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
  ], applyAvatar),
  presetSpec('tag', '标签样式', 'preset', [
    { slot: 'box', label: '标签底框', open: true, fields: [F('fill', '底色'), F('fillTint', '浅底色调', 'color', { nullable: true }), F('strokeColor', '描边色', 'color', { nullable: true }), F('strokeWidth', '描边宽', 'number', { min: 0, max: 4, step: 0.5 }), F('radius', '圆角', 'number', { min: 0, max: 40, step: 1 })] },
    { slot: 'text', label: '标签文字', open: true, fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 }), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
  ], applyTag),
  presetSpec('chart', '图表样式', 'preset', [
    { slot: 'title', label: '图表标题', open: true, fields: TEXT_FIELDS },
    { slot: 'axis', label: '坐标轴与网格', open: true, fields: [F('color', '坐标轴线色'), F('width', '轴线粗', 'number', { min: 0.5, max: 4, step: 0.5 }), F('gridColor', '网格线色')] },
    { slot: 'series1', label: '主系列色', fields: [F('fill', '主色'), F('color', '同主色（字体/文字）', 'color', { nullable: true })] },
    { slot: 'series2', label: '辅系列色（轨道/浅柱）', fields: [F('fill', '辅色')] },
    { slot: 'label', label: '分类与刻度文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 20, step: 1 })] },
  ], applyChart),
  presetSpec('toast', '全局提示样式', 'preset', [
    { slot: 'box', label: '提示底框', open: true, fields: [F('fill', '底色'), F('strokeColor', '描边色', 'color', { nullable: true }), F('strokeWidth', '描边宽', 'number', { min: 0, max: 4, step: 0.5 }), F('radius', '圆角', 'number', { min: 0, max: 32, step: 1 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] },
    { slot: 'iconBg', label: '状态图标底', open: true, fields: [F('fill', '圆底颜色')] },
    { slot: 'iconGlyph', label: '状态图标符号', fields: [F('color', '符号色')] },
    { slot: 'text', label: '提示文案', fields: TEXT_FIELDS },
  ], applyToast),
  presetSpec('dialog', '弹窗样式', 'preset', [
    { slot: 'panel', label: '弹窗底', open: true, fields: [F('fill', '底色'), F('radius', '圆角', 'number', { min: 0, max: 40, step: 1 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] },
    { slot: 'title', label: '弹窗标题', open: true, fields: TEXT_FIELDS },
    { slot: 'body', label: '正文', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 32, step: 1 })] },
    { slot: 'btnMain', label: '主按钮', fields: [F('fill', '底色'), F('radius', '圆角', 'number', { min: 0, max: 32, step: 1 }), F('color', '文字色'), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 })] },
    { slot: 'btnSub', label: '次按钮（取消）', fields: [F('fill', '底色'), F('radius', '圆角', 'number', { min: 0, max: 32, step: 1 }), F('color', '文字色')] },
  ], applyDialog),
  presetSpec('float', '浮窗容器样式', 'preset', [
    { slot: 'panel', label: '窗体', open: true, fields: [F('fill', '底色'), F('radius', '圆角', 'number', { min: 0, max: 40, step: 1 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] },
    { slot: 'header', label: '标题栏', open: true, fields: [F('fill', '标题栏底色'), F('color', '标题字色'), F('fontSize', '标题字号', 'number', { min: 10, max: 32, step: 1 }), F('lineColor', '标题分割线色')] },
    { slot: 'close', label: '关闭按钮', fields: [F('fill', '按钮底'), F('color', '× 字色')] },
    { slot: 'body', label: '内容区', fields: [F('fill', '内容区底')] },
    { slot: 'hint', label: '内容区提示文字', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 })] },
  ], applyFloat),
  presetSpec('list-item', '列表条目样式', 'preset', [
    { slot: 'rowBg', label: '列表底框', open: true, fields: [F('fill', '底色'), F('strokeColor', '描边色', 'color', { nullable: true }), F('strokeWidth', '描边宽', 'number', { min: 0, max: 4, step: 0.5 }), F('radius', '圆角', 'number', { min: 0, max: 32, step: 1 })] },
    { slot: 'line', label: '分割线', fields: [F('color', '线色')] },
    { slot: 'title', label: '主标题', open: true, fields: TEXT_FIELDS },
    { slot: 'sub', label: '副标题 / 时间 / 摘要', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 })] },
    { slot: 'meta', label: '头像字 / 箭头', fields: [F('color', '颜色')] },
  ], applyListItem),
  presetSpec('grid-nav', '宫格导航样式', 'preset', [
    { slot: 'cellBg', label: '宫格底框', open: true, fields: [F('fill', '底色'), F('radius', '圆角', 'number', { min: 0, max: 32, step: 1 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] },
    { slot: 'iconBox', label: '入口图标底', open: true, fields: [F('fill', '图标底色'), F('fillTint', '未高亮图标底色', 'color', { nullable: true }), F('radius', '圆角', 'number', { min: 0, max: 24, step: 1 })] },
    { slot: 'iconText', label: '图标符号', fields: [F('color', '符号颜色')] },
    { slot: 'label', label: '入口名称', fields: [F('color', '文字色'), F('fontSize', '字号', 'number', { min: 8, max: 24, step: 1 })] },
  ], applyGridNav),
];

const SHAPE_SPECS: StyleCategorySpec[] = [
  {
    category: 'shape-rect',
    label: '矩形 / 卡片样式',
    group: 'shape',
    slots: [
      { slot: 'box', label: '矩形外观', open: true, fields: [F('fill', '填充色', 'color', { nullable: true }), F('strokeColor', '描边色', 'color', { nullable: true }), F('strokeWidth', '描边宽', 'number', { min: 0, max: 8, step: 0.5 }), F('radius', '圆角', 'number', { min: 0, max: 48, step: 1 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS }), F('opacity', '不透明度', 'number', { min: 0, max: 1, step: 0.05 })] },
    ],
    apply: applyShapeRect,
    extract: (_doc, root) => extractBoxText(root),
  },
  {
    category: 'shape-ellipse',
    label: '圆形 / 椭圆样式',
    group: 'shape',
    slots: [
      { slot: 'box', label: '椭圆外观', open: true, fields: [F('fill', '填充色', 'color', { nullable: true }), F('strokeColor', '描边色', 'color', { nullable: true }), F('strokeWidth', '描边宽', 'number', { min: 0, max: 8, step: 0.5 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS }), F('opacity', '不透明度', 'number', { min: 0, max: 1, step: 0.05 })] },
    ],
    apply: applyShapeRect,
    extract: (_doc, root) => extractBoxText(root),
  },
  {
    category: 'shape-line',
    label: '线条样式',
    group: 'shape',
    slots: [{ slot: 'line', label: '线条外观', open: true, fields: [F('color', '线条颜色'), F('width', '线宽', 'number', { min: 0.5, max: 12, step: 0.5 })] }],
    apply: applyShapeLine,
    extract: (_doc, root) => ({ line: { color: root.stroke?.color ?? (typeof root.fill === 'string' ? root.fill : '#E3E8F0'), width: root.stroke?.width ?? 1 } }),
  },
  {
    category: 'shape-text',
    label: '文字样式',
    group: 'shape',
    slots: [{ slot: 'text', label: '文字外观', open: true, fields: [...TEXT_FIELDS, F('fontFamily', '字体', 'select', { options: [{ value: '', label: '默认字体' }, { value: 'PingFang SC', label: 'PingFang SC' }, { value: 'Microsoft YaHei', label: '微软雅黑' }, { value: 'SimSun', label: '宋体' }] }), F('lineHeight', '行高', 'number', { min: 0.9, max: 2.4, step: 0.1 }), F('letterSpacing', '字间距', 'number', { min: -2, max: 8, step: 0.5 }), F('align', '对齐', 'select', { options: [{ value: '', label: '不指定' }, { value: 'left', label: '左对齐' }, { value: 'center', label: '居中' }, { value: 'right', label: '右对齐' }] })] }],
    apply: applyShapeText,
    extract: (_doc, root) => ({ text: root.text ? { color: root.text.color, fontSize: root.text.fontSize, fontWeight: root.text.fontWeight, ...(root.text.fontFamily ? { fontFamily: root.text.fontFamily } : {}), lineHeight: root.text.lineHeight, letterSpacing: root.text.letterSpacing } : {} }),
  },
  {
    category: 'shape-image',
    label: '图片外观样式',
    group: 'shape',
    slots: [{ slot: 'box', label: '图片外观', open: true, fields: [F('radius', '圆角', 'number', { min: 0, max: 48, step: 1 }), F('strokeColor', '描边色', 'color', { nullable: true }), F('strokeWidth', '描边宽', 'number', { min: 0, max: 8, step: 0.5 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS }), F('opacity', '不透明度', 'number', { min: 0, max: 1, step: 0.05 })] }],
    apply: applyShapeImage,
    extract: (_doc, root) => ({ box: { radius: root.radius, strokeWidth: root.stroke?.width ?? 0, ...(root.stroke ? { strokeColor: root.stroke.color } : {}), shadow: typeof root.shadow === 'string' ? root.shadow : 'none', opacity: root.opacity ?? 1 } }),
  },
  {
    category: 'shape-frame',
    label: '画板背景样式',
    group: 'shape',
    slots: [{ slot: 'box', label: '画板背景', open: true, fields: [F('fill', '背景色', 'color', { nullable: true }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] }],
    apply: applyShapeRect,
    extract: (_doc, root) => ({ box: { fill: root.fill, shadow: typeof root.shadow === 'string' ? root.shadow : 'none' } }),
  },
];

/* 表格样式的 apply/extract：写 model.styleTheme 与节点由 store 调 applyTableStyle 完成；
   这里只负责把槽位叠成 TableTheme（纯函数，不直接改表结构）。 */
const TABLE_SPEC: StyleCategorySpec = {
  category: 'table',
  label: '表格样式',
  group: 'table',
  slots: [
    { slot: 'surface', label: '容器与外框', open: true, fields: [F('fill', '容器底色', 'color', { nullable: true }), F('radius', '外框圆角', 'number', { min: 0, max: 32, step: 1 }), F('strokeColor', '外框描边色', 'color', { nullable: true }), F('strokeWidth', '外框线宽', 'number', { min: 0, max: 4, step: 0.5 }), F('shadow', '阴影', 'select', { options: SHADOW_OPTIONS })] },
    { slot: 'header', label: '表头', open: true, fields: [F('fill', '表头底色', 'color', { nullable: true }), F('color', '表头字色'), F('fontSize', '表头字号', 'number', { min: 8, max: 24, step: 1 }), F('fontWeight', '表头字重', 'number', { min: 100, max: 900, step: 100 }), F('letterSpacing', '字间距', 'number', { min: -1, max: 4, step: 0.1 })] },
    { slot: 'row', label: '数据行与斑马纹', open: true, fields: [F('fill', '数据行底色（空=透明）', 'color', { nullable: true }), F('altFill', '斑马纹底色（空=关闭）', 'color', { nullable: true }), F('color', '正文默认字色'), F('fontSize', '正文字号', 'number', { min: 8, max: 24, step: 1 }), F('fontWeight', '字重', 'number', { min: 100, max: 900, step: 100 }), F('zebra', '启用斑马纹', 'bool')] },
    { slot: 'divider', label: '分割线', fields: [F('show', '显示分割线', 'bool'), F('color', '线色'), F('width', '线宽', 'number', { min: 0, max: 4, step: 0.5 }), F('inset', '左右内缩', 'number', { min: 0, max: 48, step: 1 })] },
    { slot: 'padding', label: '内边距（高级）', fields: [F('x', '左右内边距', 'number', { min: 4, max: 48, step: 1 })] },
    { slot: 'pager', label: '导出分页条（高级）', fields: [F('color', '页码字色'), F('activeFill', '当前页底色'), F('activeColor', '当前页字色'), F('borderColor', '页码边框色')] },
  ],
  apply: () => {
    /* 表格由 store.applyTableStyle 统一处理模型与重排；此处保留接口。 */
  },
  extract: (doc, root): StyleSlots => {
    const m = root.table;
    if (!m) return {};
    const rt: TableTheme = m.styleTheme ?? resolveTableTheme(doc, tableThemeById(m.themeId));
    const out: StyleSlots = {
      surface: { fill: rt.surface.fill, radius: rt.surface.radius ?? 0, strokeColor: rt.surface.stroke ?? null, strokeWidth: rt.surface.stroke ? 1 : 0, shadow: rt.surface.shadow ?? 'none' },
      header: { fill: rt.header.fill, color: rt.header.color, fontSize: rt.header.size, fontWeight: rt.header.weight, letterSpacing: rt.header.letterSpacing },
      row: { fill: rt.row.fill, altFill: rt.row.altFill, color: rt.row.color, fontSize: rt.row.size, fontWeight: rt.row.weight, zebra: m.zebra },
      divider: { show: rt.divider.show, color: rt.divider.color, width: rt.divider.width, inset: rt.divider.inset },
      padding: { x: rt.padding.x },
    };
    return out;
  },
};

/** 所有分类的注册表（id 唯一）。 */
export const ALL_CATEGORY_SPECS: StyleCategorySpec[] = [TABLE_SPEC, ...CONTROL_SPECS, ...PRESET_SPECS, ...SHAPE_SPECS];

export const STYLE_CATEGORY_SPECS: Record<string, StyleCategorySpec> = Object.fromEntries(
  ALL_CATEGORY_SPECS.map((s) => [s.category, s]),
);

/** 给 UI 用：按管理面板分组列出分类。 */
export function categoriesByGroup(group: StyleCategorySpec['group']): StyleCategorySpec[] {
  return ALL_CATEGORY_SPECS.filter((s) => s.group === group);
}

/* ------------------------------------------------------------------------ */
/* 绑定 / 写回对外入口                                                        */
/* ------------------------------------------------------------------------ */

/**
 * 把某条样式写回组件（只写样式声明过的槽位）。
 * 注意：表格样式的模型写入由 store 的 applyTableStyle 负责；这里对表格直接调用 spec 是空操作，
 * 调用方（store.syncStyleRefs / applyStyleToRoot）会识别 category === 'table'。
 */
export function applyStyleSlotsToNode(doc: AsoarDoc, root: SceneNode, slots: StyleSlots): void {
  const cat = resolveStyleCategory(root);
  if (!cat) return;
  const spec = STYLE_CATEGORY_SPECS[cat];
  if (!spec) return;
  spec.apply(doc, root, resolveSlots(doc, slots));
}

/** 从当前组件外观抽出 slots（用于「新建样式」复制、或“从当前组件新建样式”）。 */
export function extractSlotsFromNode(doc: AsoarDoc, root: SceneNode): { category: string; slots: StyleSlots } | null {
  const cat = resolveStyleCategory(root);
  if (!cat) return null;
  const spec = STYLE_CATEGORY_SPECS[cat];
  if (!spec) return null;
  return { category: cat, slots: spec.extract(doc, root) };
}

/** 合并槽位（part 覆盖 base，只合并声明过的字段，不删除 base 里未提到的槽位）。 */
export function mergeSlots(base: StyleSlots, part: StyleSlots): StyleSlots {
  const out: StyleSlots = structuredClone(base);
  for (const [slot, fields] of Object.entries(part)) {
    out[slot] = { ...(out[slot] ?? {}), ...fields };
  }
  return out;
}

/** 从已有表格主题生成表格样式 slots（“另存为表格样式”用）。 */
export function slotsFromTableTheme(doc: AsoarDoc, themeId: string): StyleSlots {
  const rt = resolveTableTheme(doc, tableThemeById(themeId));
  return {
    surface: {
      fill: rt.surface.fill,
      radius: rt.surface.radius ?? 0,
      strokeColor: rt.surface.stroke ?? null,
      strokeWidth: rt.surface.stroke ? 1 : 0,
      shadow: rt.surface.shadow ?? 'none',
    },
    header: {
      fill: rt.header.fill,
      color: rt.header.color,
      fontSize: rt.header.size,
      fontWeight: rt.header.weight,
      letterSpacing: rt.header.letterSpacing,
    },
    row: {
      fill: rt.row.fill,
      altFill: rt.row.altFill,
      color: rt.row.color,
      fontSize: rt.row.size,
      fontWeight: rt.row.weight,
      zebra: true,
    },
    divider: { show: rt.divider.show, color: rt.divider.color, width: rt.divider.width, inset: rt.divider.inset },
    padding: { x: rt.padding.x },
  };
}

