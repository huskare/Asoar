import type { AsoarDoc, ControlKind, ControlOption, ControlSpec, SceneNode } from './types';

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
];

export const controlKindLabel = (kind: ControlKind): string =>
  CONTROL_KINDS.find((k) => k.kind === kind)?.label ?? kind;

const PRESET_TO_KIND: Record<string, ControlKind> = {
  输入框: 'input',
  下拉框: 'select',
  开关: 'switch',
  数字步进器: 'stepper',
  星级评分: 'rating',
  滑动条: 'slider',
  单选组: 'radio',
  复选组: 'checkbox',
};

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

/**
 * 从一个组还原控件声明。识别靠组名（预设名）与子图层名，
 * 两者都来自 presets.ts 的固定结构；识别不了就返回 null，组保持纯静态。
 */
export function controlFromGroup(doc: AsoarDoc, root: SceneNode, kindHint?: ControlKind): ControlSpec | null {
  if (root.type !== 'group') return null;
  const kind = kindHint ?? PRESET_TO_KIND[root.name];
  if (!kind) return null;

  const base: ControlSpec = { kind, name: nextControlName(doc) };
  const labelNode = childByName(doc, root, '字段标签');
  if (labelNode) base.label = trimLabel(textOf(labelNode));

  if (kind === 'input' || kind === 'textarea') {
    const box = childByName(doc, root, '输入框底');
    const ph = childByName(doc, root, '占位文案');
    base.boxNodeId = box?.id;
    base.textNodeId = ph?.id;
    base.placeholder = textOf(ph) || '请输入内容';
    base.label = base.label || trimLabel(textOf(labelNode)) || '输入项';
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
    return base;
  }

  if (kind === 'switch') {
    base.boxNodeId = childByName(doc, root, '轨道')?.id;
    base.knobNodeId = childByName(doc, root, '滑块')?.id;
    base.label = base.label || trimLabel(textOf(childByName(doc, root, '开关说明'))) || '开关';
    base.value = 'true';
    return base;
  }

  if (kind === 'stepper') {
    base.boxNodeId = childByName(doc, root, '步进器底')?.id;
    const num = childByName(doc, root, '数值');
    base.textNodeId = num?.id;
    base.label = base.label || '数量';
    base.value = textOf(num) || '1';
    base.min = 0;
    base.max = 99;
    base.step = 1;
    return base;
  }

  if (kind === 'rating') {
    const stars = childByName(doc, root, '星标');
    base.textNodeId = stars?.id;
    base.scoreNodeId = childByName(doc, root, '分数')?.id;
    base.label = base.label || '评分';
    base.value = '4';
    base.min = 1;
    base.max = 5;
    base.step = 1;
    return base;
  }

  if (kind === 'slider') {
    base.boxNodeId = childByName(doc, root, '轨道')?.id;
    base.progressNodeId = childByName(doc, root, '已选进度')?.id;
    base.knobNodeId = childByName(doc, root, '滑块')?.id;
    base.label = base.label || '取值';
    base.value = '60';
    base.min = 0;
    base.max = 100;
    base.step = 1;
    return base;
  }

  // radio / checkbox：选项 = 选项N圆/框 + 选项N文字，按 y 排序。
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
  options.sort((a, b) => {
    const na = a.nodeId ? doc.nodes[a.nodeId] : null;
    const nb = b.nodeId ? doc.nodes[b.nodeId] : null;
    return (na?.y ?? 0) - (nb?.y ?? 0);
  });
  if (!options.length) return null;
  base.options = options;
  base.value = options[0].value;
  base.label = base.label || (kind === 'radio' ? '单选' : '多选');
  return base;
}

export const controlOf = (node: SceneNode | null | undefined): ControlSpec | null => node?.control ?? null;

/** 控件根：带 control 的节点（目前只会是 group）。 */
export const isControlRoot = (node: SceneNode | null | undefined): boolean => !!node?.control;

/** 该节点是否是某个控件的“静态文案层”（导出后要隐藏，交给原生控件显示）。 */
export function isControlText(nodeId: string, controls: ControlSpec[]): boolean {
  return controls.some((c) => c.textNodeId === nodeId);
}
