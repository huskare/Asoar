/**
 * 第十一轮：动态面板（Dynamic Panel）的纯函数工具。
 *
 * 设计定调（见 docs/2026-12-12-第十一轮-动态面板需求分析.html §04）：
 * - 面板本身是 group 容器（不引入第二套容器体系，命中/层级/撤销全部复用）；
 * - panel.states 指向的每个状态节点也是 group，是面板的直接子层；
 * - 同一时刻只有 activeIndex 指向的状态参与画布渲染，其余状态保留在文档里，
 *   导出时写成 display:none 的兄弟节点，由运行时切换。
 *
 * 这里只放不依赖 store 的查询/计算，避免和 store 的写操作相互 import。
 */
import type { AsoarDoc, NodeId, PanelSpec, PanelState, SceneNode } from './types';

/** 是否是动态面板（有 panel 描述且至少一个状态）。 */
export function isPanel(node: SceneNode | undefined | null): node is SceneNode & { panel: PanelSpec } {
  return !!node && !!node.panel && Array.isArray(node.panel.states) && node.panel.states.length > 0;
}

/** 向上找最近的面板（含自身）。 */
export function panelOf(doc: AsoarDoc, id: NodeId): SceneNode | null {
  let cur: SceneNode | undefined = doc.nodes[id];
  let guard = 0;
  while (cur && guard++ < 512) {
    if (isPanel(cur)) return cur;
    if (!cur.parentId) return null;
    cur = doc.nodes[cur.parentId];
  }
  return null;
}

/** 面板的状态节点列表（按 panel.states 顺序，过滤掉已删除的）。 */
export function panelStateNodes(doc: AsoarDoc, panel: SceneNode): SceneNode[] {
  const out: SceneNode[] = [];
  for (const s of panel.panel?.states ?? []) {
    const n = doc.nodes[s.id];
    if (n) out.push(n);
  }
  return out;
}

/** 当前激活状态节点（找不到就退回第一个）。 */
export function activeStateOf(doc: AsoarDoc, panel: SceneNode): SceneNode | null {
  const states = panelStateNodes(doc, panel);
  if (!states.length) return null;
  const idx = clampIndex(panel.panel?.activeIndex ?? 0, states.length);
  return states[idx];
}

export function clampIndex(i: number, len: number): number {
  if (!len) return 0;
  if (!Number.isFinite(i)) return 0;
  return Math.min(len - 1, Math.max(0, Math.round(i)));
}

/**
 * 节点所在的状态节点（如果它在某个面板里）。
 * 注意：只认「面板的直接子层是状态」这一层，不处理嵌套面板的歧义——
 * 嵌套时返回最内层面板的状态。
 */
export function stateOf(doc: AsoarDoc, id: NodeId): SceneNode | null {
  let cur: SceneNode | undefined = doc.nodes[id];
  let guard = 0;
  while (cur && guard++ < 512) {
    const parent: SceneNode | undefined = cur.parentId ? doc.nodes[cur.parentId] : undefined;
    if (parent && isPanel(parent)) return cur;
    if (!cur.parentId) return null;
    cur = parent;
  }
  return null;
}

/**
 * 画布/命中用的可见性判断：在面板里、但不在当前状态 → 不显示。
 * 状态节点自身在激活时可见。
 */
export function hiddenByPanel(doc: AsoarDoc, id: NodeId): boolean {
  const panel = panelOf(doc, id);
  if (!panel) return false;
  const st = stateOf(doc, id);
  if (!st) return false;
  const active = activeStateOf(doc, panel);
  return !!active && active.id !== st.id;
}

/** 文档里所有面板 id（按层级顺序）。 */
export function panelIds(doc: AsoarDoc): NodeId[] {
  return Object.values(doc.nodes)
    .filter((n) => isPanel(n))
    .map((n) => n.id);
}

/** Fit to content 时的实际尺寸：跟随当前状态节点的宽高。 */
export function panelBox(doc: AsoarDoc, panel: SceneNode): { w: number; h: number } {
  const st = activeStateOf(doc, panel);
  if (panel.panel?.fit === 'content' && st) return { w: st.w, h: st.h };
  return { w: panel.w, h: panel.h };
}

/** 生成一份默认面板描述。 */
export function makePanelSpec(stateIds: PanelState[]): PanelSpec {
  return {
    states: stateIds,
    activeIndex: 0,
    fit: 'fixed',
    scroll: 'none',
    clip: true,
    swipe: false,
  };
}

/** next/prev 的下标推进（含 wrap）。 */
export function stepIndex(cur: number, len: number, dir: 1 | -1, wrap: boolean): number {
  if (!len) return 0;
  const next = cur + dir;
  if (next >= len) return wrap ? 0 : len - 1;
  if (next < 0) return wrap ? len - 1 : 0;
  return next;
}
