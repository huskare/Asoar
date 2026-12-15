import type { AsoarDoc, NodeId, Page, SceneNode } from './types';

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const nodeBounds = (n: SceneNode): Bounds => ({ x: n.x, y: n.y, w: n.w, h: n.h });

export const nodesBounds = (nodes: SceneNode[]): Bounds | null => {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
};

export const rectIntersects = (a: Bounds, b: Bounds): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export const pointInBounds = (b: Bounds, x: number, y: number): boolean =>
  x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/** 命中测试：椭圆用椭圆方程，折线用点到线段距离，其余用包围盒。 */
export function pointInNode(n: SceneNode, x: number, y: number, tolerance = 0): boolean {
  if (n.type === 'ellipse') {
    const cx = n.x + n.w / 2;
    const cy = n.y + n.h / 2;
    const rx = n.w / 2 + tolerance;
    const ry = n.h / 2 + tolerance;
    if (rx <= 0 || ry <= 0) return false;
    return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  }
  if (n.type === 'line' && n.points && n.points.length >= 4) {
    for (let i = 0; i < n.points.length - 2; i += 2) {
      const x1 = n.x + n.points[i];
      const y1 = n.y + n.points[i + 1];
      const x2 = n.x + n.points[i + 2];
      const y2 = n.y + n.points[i + 3];
      if (distanceToSegment(x, y, x1, y1, x2, y2) <= Math.max(6, tolerance)) return true;
    }
    return false;
  }
  return pointInBounds(
    { x: n.x - tolerance, y: n.y - tolerance, w: n.w + tolerance * 2, h: n.h + tolerance * 2 },
    x,
    y,
  );
}

export function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** 某节点所属的帧（向上找到 type === 'frame'）。 */
export function frameOf(doc: AsoarDoc, nodeId: NodeId): SceneNode | null {
  let cur = doc.nodes[nodeId];
  let guard = 0;
  while (cur && guard++ < 64) {
    if (cur.type === 'frame') return cur;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined!;
    if (!cur) return null;
  }
  return null;
}

/** 从节点自身开始向上收集祖先（不含自身）。 */
export function ancestorsOf(doc: AsoarDoc, nodeId: NodeId): SceneNode[] {
  const out: SceneNode[] = [];
  let cur = doc.nodes[nodeId];
  let guard = 0;
  while (cur?.parentId && guard++ < 64) {
    const parent = doc.nodes[cur.parentId];
    if (!parent) break;
    out.push(parent);
    cur = parent;
  }
  return out;
}

/** 深度优先展开某节点的后代，顺序即绘制顺序。 */
export function descendantsOf(doc: AsoarDoc, nodeId: NodeId, includeSelf = false): SceneNode[] {
  const out: SceneNode[] = [];
  const node = doc.nodes[nodeId];
  if (!node) return out;
  if (includeSelf) out.push(node);
  for (const childId of node.children ?? []) {
    out.push(...descendantsOf(doc, childId, true));
  }
  return out;
}

/** 帧内所有可见内容（递归展开），用于画布绘制与导出。 */
export function frameContent(doc: AsoarDoc, frameId: NodeId, includeHidden = false): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (id: NodeId) => {
    const node = doc.nodes[id];
    if (!node) return;
    if (!includeHidden && !node.visible) return;
    for (const childId of node.children ?? []) {
      const child = doc.nodes[childId];
      if (!child) continue;
      if (!includeHidden && !child.visible) continue;
      out.push(child);
      walk(childId);
    }
  };
  walk(frameId);
  return out;
}

/** 画布上的帧顺序（全部页面，按页面顺序拼接），导出与预览使用这一份。 */
export function framesOf(doc: AsoarDoc): SceneNode[] {
  return doc.pages.flatMap((p) => p.frameIds.map((id) => doc.nodes[id]).filter(Boolean));
}

/** 当前编辑页：优先 doc.activePageId，失效时退回第一页。 */
export function activePageOf(doc: AsoarDoc): Page {
  return doc.pages.find((p) => p.id === doc.activePageId) ?? doc.pages[0];
}

/** 某一页的帧（画布只显示当前页，避免多页内容混在同一张画布上）。 */
export function pageFrames(doc: AsoarDoc, pageId?: string): SceneNode[] {
  const page = pageId ? doc.pages.find((p) => p.id === pageId) : activePageOf(doc);
  if (!page) return [];
  return page.frameIds.map((id) => doc.nodes[id]).filter(Boolean);
}

/** 帧所属页面（删除/复制帧时用来放回正确的页面）。 */
export function pageOfFrame(doc: AsoarDoc, frameId: NodeId): Page | null {
  return doc.pages.find((p) => p.frameIds.includes(frameId)) ?? null;
}

/** 节点是否位于某个实例内部（沿 parentId 向上找 instanceOf）。 */
export function instanceRootOfNode(doc: AsoarDoc, nodeId: NodeId): SceneNode | null {
  let cur = doc.nodes[nodeId];
  let guard = 0;
  while (cur && guard++ < 64) {
    if (cur.instanceOf) return cur;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined!;
    if (!cur) return null;
  }
  return null;
}

/** 顶层层级路径：用于图层面板缩进与排序。 */
export function topLevelSelection(doc: AsoarDoc, ids: NodeId[]): NodeId[] {
  const set = new Set(ids);
  return ids.filter((id) => {
    let parent = doc.nodes[id]?.parentId;
    let guard = 0;
    while (parent && guard++ < 64) {
      if (set.has(parent)) return false;
      parent = doc.nodes[parent]?.parentId ?? null;
    }
    return true;
  });
}

/* ---------------- 第十五轮：网页页面模式 ---------------- */

/** 这帧是不是「网页页面」（宽高随内容无限延伸）。 */
export const isPageFrame = (n: SceneNode | null | undefined): boolean => n?.page?.mode === 'page';

/** 页面内容的外包框（相对帧原点）。没有任何可见子层时为 0×0。 */
export function pageContentSize(
  doc: AsoarDoc,
  frame: SceneNode,
): { w: number; h: number } {
  let right = 0;
  let bottom = 0;
  for (const n of frameContent(doc, frame.id)) {
    if (n.visible === false) continue;
    right = Math.max(right, n.x - frame.x + n.w);
    bottom = Math.max(bottom, n.y - frame.y + n.h);
  }
  return { w: Math.max(0, Math.round(right)), h: Math.max(0, Math.round(bottom)) };
}

/**
 * 页面帧的目标尺寸：内容包围盒与「设计参考尺寸」取大。
 *
 * 为什么保留参考尺寸：页面是无限画布，但设计时总需要一个可见的起点
 * （新建时 1440×900）。内容长出边界后画板跟着长，缩回去时不缩——
 * 否则删掉一行字，整页会突然塌陷，画布上很难继续对齐。
 */
export function pageTargetSize(doc: AsoarDoc, frame: SceneNode): { w: number; h: number } {
  const c = pageContentSize(doc, frame);
  return { w: Math.max(frame.w, c.w), h: Math.max(frame.h, c.h) };
}
