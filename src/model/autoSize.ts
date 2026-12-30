/**
 * 统一尺寸求解器：组件内容度量 → 目标宽高。
 *
 * 设计约定：
 * - 规范配置在 SceneNode.sizing；旧字段 text.autoH / 按钮 ctl.widthMode='auto' 只读兼容。
 * - 只改组件自身几何，不挪动同级节点；表格由 table.ts 的 layoutTable 调用表格分支。
 * - 文本的 autoW 默认单行不换行；只有显式 maxW 封顶且内容更宽时才会折行。
 * - 所有写入直接落到节点上，不经过 applyPatch，避免与 store 的 autoGrow 递归。
 */
import type { AsoarDoc, NodeSizing, SceneNode, TextStyle } from './types';
import { measureTextHeight, measureTextWidth } from './textMetrics';
import { buttonLookOf, buttonTextOf } from './control';
import { resolvedStyleSlots } from './styleCategories';

export interface EffectiveSizing {
  autoW: boolean;
  autoH: boolean;
  maxW?: number;
  maxH?: number;
}

export interface AutoSizeSupport {
  w: boolean;
  h: boolean;
  /** 不支持的原因；支持但按固有尺寸计算时也可能带说明。 */
  reason?: string;
  intrinsic?: boolean;
}

const DEFAULT_TEXT: Pick<TextStyle, 'fontSize' | 'fontWeight' | 'lineHeight' | 'letterSpacing'> = {
  fontSize: 13,
  fontWeight: 400,
  lineHeight: 1.35,
  letterSpacing: 0,
};

const metricsOf = (node: SceneNode | null | undefined): Pick<TextStyle, 'fontFamily' | 'fontSize' | 'fontWeight' | 'italic' | 'lineHeight' | 'letterSpacing'> => {
  const t = node?.text;
  if (!t) return { ...DEFAULT_TEXT };
  return {
    fontFamily: t.fontFamily,
    fontSize: t.fontSize,
    fontWeight: t.fontWeight,
    italic: t.italic,
    lineHeight: t.lineHeight,
    letterSpacing: t.letterSpacing,
  };
};

export function effectiveSizing(node: SceneNode | null | undefined): EffectiveSizing {
  if (!node) return { autoW: false, autoH: false };
  const s = node.sizing;
  let autoW = s?.autoW === true;
  let autoH = s?.autoH === true;
  // 旧字段兼容：仅有 sizing 缺省时才读旧值，避免用户关掉后又被旧值拉回开启。
  if (!s && node.control?.kind === 'button' && node.control.widthMode === 'auto') autoW = true;
  if (!s && node.text?.autoH === true) autoH = true;
  return {
    autoW,
    autoH,
    maxW: typeof s?.maxW === 'number' && s.maxW > 0 ? s.maxW : undefined,
    maxH: typeof s?.maxH === 'number' && s.maxH > 0 ? s.maxH : undefined,
  };
}

export function autoSizeSupport(node: SceneNode | null | undefined): AutoSizeSupport {
  if (!node) return { w: false, h: false, reason: '没有选中对象' };
  if (node.table) return { w: true, h: true };
  if (node.control) {
    const kind = node.control.kind;
    if (kind === 'button' || kind === 'input' || kind === 'textarea' || kind === 'select') {
      return { w: true, h: true };
    }
    if (kind === 'radio' || kind === 'checkbox') return { w: true, h: true };
    if (kind === 'stepper' || kind === 'switch' || kind === 'slider' || kind === 'rating') {
      return { w: true, h: true, intrinsic: true, reason: '按控件固有尺寸计算，随字号与样式变化' };
    }
    return { w: true, h: true, intrinsic: true };
  }
  if (node.text) return { w: true, h: true };
  return { w: false, h: false, reason: '该组件没有可度量的文字内容' };
}

function maxLineWidth(content: string, m: Pick<TextStyle, 'fontFamily' | 'fontSize' | 'fontWeight' | 'italic' | 'lineHeight' | 'letterSpacing'>): number {
  let max = 0;
  for (const line of content.split('\n')) max = Math.max(max, measureTextWidth(line, m));
  return max;
}

/** 文本节点是否处于「单行不换行」模式（autoW 开启且未被 maxW 封顶）。 */
export function isAutoSingleLineText(node: SceneNode | null | undefined): boolean {
  if (!node?.text) return false;
  const s = effectiveSizing(node);
  if (!s.autoW) return false;
  const natural = maxLineWidth(node.text.content ?? '', metricsOf(node));
  return !(s.maxW && natural > s.maxW + 0.5);
}

/** 文本节点：按 sizing 写回 w / h。 */
export function applyTextAutoSize(node: SceneNode): boolean {
  if (!node.text) return false;
  const s = effectiveSizing(node);
  if (!s.autoW && !s.autoH) return false;
  const m = metricsOf(node);
  let changed = false;
  if (s.autoW) {
    const natural = Math.ceil(maxLineWidth(node.text.content ?? '', m) + 0.5);
    let w = Math.max(8, natural);
    if (s.maxW) w = Math.min(w, Math.max(8, Math.round(s.maxW)));
    if (Math.abs(node.w - w) >= 0.5) {
      node.w = w;
      changed = true;
    }
  }
  if (s.autoH) {
    let h = Math.max(8, Math.ceil(measureTextHeight(node.text.content ?? '', node.w, node.text) * 2) / 2);
    if (s.maxH) h = Math.min(h, Math.max(8, Math.round(s.maxH)));
    if (Math.abs(node.h - h) >= 0.5) {
      node.h = h;
      changed = true;
    }
  }
  return changed;
}

function sameRow(a: SceneNode, b: SceneNode): boolean {
  return a.y < b.y + b.h && a.y + a.h > b.y;
}

function isTextArea(ctl: NonNullable<SceneNode['control']>): boolean {
  return ctl.kind === 'textarea' || (ctl.kind === 'input' && ctl.inputType === 'textarea');
}

function isSelectControl(ctl: NonNullable<SceneNode['control']>): boolean {
  return ctl.kind === 'select' || (ctl.kind === 'input' && ctl.inputType === 'select');
}

/**
 * 输入框 / 下拉 / 多行文本域的几何求解。
 * 复合组件（带行内字段标签）保持标签起点不动，只扩底框与根右边界。
 */
function applyInputLikeAutoSize(doc: AsoarDoc, root: SceneNode): boolean {
  const ctl = root.control;
  if (!ctl) return false;
  const s = effectiveSizing(root);
  if (!s.autoW && !s.autoH) return false;
  const box = ctl.boxNodeId ? doc.nodes[ctl.boxNodeId] : null;
  if (!box) return false;
  const txt = ctl.textNodeId ? doc.nodes[ctl.textNodeId] : null;
  const label = ctl.labelNodeId ? doc.nodes[ctl.labelNodeId] : null;
  const arrow = ctl.arrowNodeId ? doc.nodes[ctl.arrowNodeId] : null;
  const req = ctl.requiredNodeId ? doc.nodes[ctl.requiredNodeId] : null;

  const m = metricsOf(txt);
  const textarea = isTextArea(ctl);
  const selectLike = isSelectControl(ctl);
  const hasVal = (ctl.value ?? '') !== '';
  const fallback = selectLike ? '请选择' : '';
  const content = hasVal ? ctl.value ?? '' : ctl.placeholder || fallback;

  // 左内边距与右内边距尽量从现有图层反推，保证和预设口径一致。
  let leftPad = txt && txt.x >= box.x && txt.x < box.x + box.w ? Math.round(txt.x - box.x) : 12;
  if (leftPad < 4 || leftPad > 48) leftPad = textarea ? 10 : 12;
  let rightPad = 13;
  if (selectLike || (arrow && arrow.visible !== false)) rightPad = 30;
  else if (ctl.inputType === 'date' || ctl.inputType === 'time' || ctl.inputType === 'datetime') rightPad = 30;
  else if (ctl.inputType === 'number') rightPad = 20;
  if (textarea) rightPad = 13;

  // 宽度：单行取最长硬换行行宽 + padding；多行文本域同样先按最长行量宽。
  let boxW = box.w;
  if (s.autoW) {
    let contentW = maxLineWidth(content, m);
    if (selectLike && ctl.options?.length) {
      for (const o of ctl.options) contentW = Math.max(contentW, measureTextWidth(o.label, m));
    }
    boxW = Math.max(72, Math.ceil(contentW + leftPad + rightPad + 4));
    if (s.maxW) boxW = Math.max(48, Math.min(boxW, Math.round(s.maxW)));
  }

  // 行内字段标签：只增不减，长标签把输入框往右推，标签起点不动。
  let labelDelta = 0;
  const inlineLabel = !!label && sameRow(label, box);
  if (s.autoW && label && inlineLabel && label.text) {
    const wantLabelW = Math.max(label.w, Math.ceil(measureTextWidth(label.text.content ?? '', metricsOf(label)) + 2));
    if (wantLabelW > label.w + 0.5) {
      labelDelta = Math.round(wantLabelW - label.w);
      label.w = wantLabelW;
    }
  }

  const oldBoxRight = box.x + box.w;
  const boxX = box.x + labelDelta;
  const newBoxRight = boxX + boxW;
  const childShift = newBoxRight - oldBoxRight;

  // 高度：单行控件跟随行高但不低于当前高度；多行文本域按折行精确撑高/收缩。
  let boxH = box.h;
  if (s.autoH) {
    if (textarea) {
      const innerW = Math.max(20, boxW - leftPad - 13);
      const need = measureTextHeight(content || ' ', innerW, {
        ...m,
        lineHeight: Math.max(1.35, m.lineHeight ?? 1.35),
      });
      boxH = Math.max(56, Math.ceil(need + 16));
      if (s.maxH) boxH = Math.min(boxH, Math.max(28, Math.round(s.maxH)));
    } else {
      const wantH = Math.max(28, Math.ceil((m.fontSize ?? 13) * 1.35 + 16));
      boxH = Math.max(box.h, wantH);
      if (s.maxH) boxH = Math.min(boxH, Math.max(24, Math.round(s.maxH)));
    }
  }

  let changed = false;
  const setNum = (obj: SceneNode, key: 'x' | 'y' | 'w' | 'h', value: number): void => {
    const next = Math.round(value);
    if (Math.abs((obj[key] as number) - next) >= 0.5) {
      (obj[key] as number) = next;
      changed = true;
    }
  };

  setNum(box, 'x', boxX);
  setNum(box, 'w', boxW);
  setNum(box, 'h', boxH);

  if (txt?.text) {
    const txtH = textarea
      ? Math.max(10, boxH - 16)
      : Math.max(10, Math.ceil((m.fontSize ?? 13) * (m.lineHeight ?? 1.35)));
    setNum(txt, 'x', box.x + leftPad);
    setNum(txt, 'w', Math.max(8, boxW - leftPad - rightPad));
    setNum(txt, 'y', textarea ? box.y + 8 : box.y + Math.max(0, Math.round((boxH - txtH) / 2)));
    setNum(txt, 'h', txtH);
  }
  // 右侧箭头（在框内靠右）与必填星号（框外右侧）跟着右边界平移。
  if (arrow && Math.abs(childShift) >= 0.5) setNum(arrow, 'x', arrow.x + childShift);
  if (req && Math.abs(childShift) >= 0.5) setNum(req, 'x', req.x + childShift);

  if (s.autoW) {
    let right = box.x + box.w;
    if (label) right = Math.max(right, label.x + label.w);
    if (req) right = Math.max(right, req.x + req.w);
    if (arrow) right = Math.max(right, arrow.x + arrow.w);
    setNum(root, 'w', Math.max(24, right - root.x));
  }
  if (s.autoH) {
    const labelBottom = label && !inlineLabel ? label.y + label.h : 0;
    const bottom = Math.max(box.y + box.h, labelBottom, req ? req.y + req.h : 0);
    const wantRootH = Math.max(root.h, Math.round(bottom - root.y));
    setNum(root, 'h', wantRootH);
  }
  return changed;
}

/** radio / checkbox：自动宽度时先把各选项文字层宽度改为实测宽度，再交给 store 重排。 */
export function prepareRadioOptionWidths(doc: AsoarDoc, root: SceneNode): boolean {
  const ctl = root.control;
  if (!ctl || (ctl.kind !== 'radio' && ctl.kind !== 'checkbox')) return false;
  let changed = false;
  for (const o of ctl.options ?? []) {
    const t = o.textNodeId ? doc.nodes[o.textNodeId] : null;
    if (!t?.text) continue;
    const w = Math.max(24, Math.ceil(measureTextWidth(t.text.content ?? '', metricsOf(t)) + 2));
    if (Math.abs(t.w - w) >= 0.5) {
      t.w = w;
      changed = true;
    }
  }
  return changed;
}

/** 统一入口：对单个组件根 / 文本节点应用尺寸自适应。表格由 layoutTable 处理。 */
export function applyAutoSize(doc: AsoarDoc, node: SceneNode | null | undefined): boolean {
  if (!node) return false;
  if (node.table) return false;
  if (node.control) {
    const kind = node.control.kind;
    if (kind === 'button') {
      // 按钮宽度在 syncButtonVisual 内按 look + sizing 统一计算；这里不重复改几何。
      return false;
    }
    if (kind === 'input' || kind === 'textarea' || kind === 'select') {
      return applyInputLikeAutoSize(doc, node);
    }
    return false;
  }
  if (node.text) return applyTextAutoSize(node);
  return false;
}

/** 控件按钮的宽度是否由内容驱动（兼容旧 widthMode=auto）。 */
export function buttonAutoWidth(node: SceneNode): boolean {
  const ctl = node.control;
  if (!ctl || ctl.kind !== 'button') return false;
  if (ctl.widthMode === 'block') return false;
  return ctl.widthMode === 'auto' || effectiveSizing(node).autoW;
}

/** 按钮内容宽度（图标 + 间距 + 文字 + 左右内边距）。 */
export function buttonContentWidth(doc: AsoarDoc, node: SceneNode): number {
  const ctl = node.control;
  if (!ctl || ctl.kind !== 'button') return node.w;
  const look = buttonLookOf(doc, ctl, resolvedStyleSlots(doc, node));
  if (ctl.iconOnly) return Math.max(24, Math.round(look.h));
  const content = buttonTextOf(ctl);
  const tw = measureTextWidth(content, {
    fontSize: look.fontSize,
    fontWeight: look.fontWeight,
    lineHeight: 1.35,
    letterSpacing: 0,
  });
  const maxW = effectiveSizing(node).maxW;
  let w = Math.max(24, Math.round(tw + look.padX * 2));
  if (maxW) w = Math.min(w, Math.max(24, Math.round(maxW)));
  return w;
}

/** 读取当前节点的自适应配置（给 UI / CLI / 门禁共用）。 */
export function sizingOf(node: SceneNode): NodeSizing {
  const s = effectiveSizing(node);
  return {
    ...(s.autoW ? { autoW: true } : { autoW: false }),
    ...(s.autoH ? { autoH: true } : { autoH: false }),
    ...(s.maxW ? { maxW: s.maxW } : {}),
    ...(s.maxH ? { maxH: s.maxH } : {}),
  };
}