/**
 * 吸附与智能参考线（S1）
 *
 * 纯函数模块：只算「该不该吸、吸到哪、线画在哪里」，不碰 store 与渲染。
 * 这样拖动（move）与缩放（resize）能共用同一套候选线与阈值，
 * 验证脚本也可以直接 import 这些函数做断言，不必依赖鼠标轨迹。
 */
import type { AsoarDoc, NodeId, SceneNode } from './types';
import type { Bounds } from './geometry';

export type Axis = 'x' | 'y';

export interface SnapLine {
  axis: Axis;
  /** 世界坐标里的这条线的位置（x 或 y）。 */
  pos: number;
  /** 线的起点（另一轴的世界坐标），让参考线只画在相关对象附近。 */
  from: number;
  to: number;
  kind: 'edge' | 'center';
}

export interface SnapGuide {
  axis: Axis;
  pos: number;
  a: number;
  b: number;
  kind: 'edge' | 'center';
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
}

/** 拖拽时显示的到画板四边的距离（设计工具里最常用的“测距”）。 */
export interface SnapMeasure {
  frame: Bounds;
  b: Bounds;
}

const isAlive = (n: SceneNode | undefined): n is SceneNode => !!n && n.visible && !n.locked;

/**
 * 收集吸附候选线。
 *
 * 口径：
 * - 画板自身的左/中/右、上/中/下（画板是“舞台”，任何对象都该能对齐它）；
 * - 画板内每个可见图层的边与中线（这是卡片列、列表行对齐的主要来源）；
 * - 正在被拖动的对象及其后代整体排除，否则会自己吸自己。
 */
export function buildSnapLines(
  doc: AsoarDoc,
  frames: SceneNode[],
  excluded: Set<NodeId>,
  limit = 900,
): SnapLine[] {
  const lines: SnapLine[] = [];
  const push = (axis: Axis, pos: number, from: number, to: number, kind: 'edge' | 'center') => {
    if (lines.length >= limit) return;
    lines.push({ axis, pos, from, to, kind });
  };

  for (const frame of frames) {
    if (!frame.visible) continue;
    const fx = frame.x;
    const fy = frame.y;
    const fr = frame.x + frame.w;
    const fb = frame.y + frame.h;
    push('x', fx, fy, fb, 'edge');
    push('x', fx + frame.w / 2, fy, fb, 'center');
    push('x', fr, fy, fb, 'edge');
    push('y', fy, fx, fr, 'edge');
    push('y', fy + frame.h / 2, fx, fr, 'center');
    push('y', fb, fx, fr, 'edge');
  }

  const walk = (id: NodeId): void => {
    const node = doc.nodes[id];
    if (!node) return;
    if (excluded.has(id)) return; // 连同整棵子树一起跳过
    if (isAlive(node)) {
      const r = node.x + node.w;
      const b = node.y + node.h;
      push('x', node.x, node.y, b, 'edge');
      push('x', node.x + node.w / 2, node.y, b, 'center');
      push('x', r, node.y, b, 'edge');
      push('y', node.y, node.x, r, 'edge');
      push('y', node.y + node.h / 2, node.x, r, 'center');
      push('y', b, node.x, r, 'edge');
    }
    for (const child of node.children ?? []) walk(child);
  };
  for (const frame of frames) {
    for (const child of frame.children ?? []) walk(child);
  }

  return lines;
}

/** 单值吸附：返回最近的位移与命中的线。tol 是世界坐标单位（调用方用 6 / zoom 换算）。 */
export function snapValue(
  value: number,
  lines: SnapLine[],
  axis: Axis,
): { delta: number; hits: SnapLine[] } | null {
  let best: number | null = null;
  let bestHits: SnapLine[] = [];
  for (const line of lines) {
    if (line.axis !== axis) continue;
    const d = line.pos - value;
    const ad = Math.abs(d);
    if (best === null || ad < Math.abs(best) - 0.001) {
      best = d;
      bestHits = [line];
    } else if (Math.abs(ad - Math.abs(best)) < 0.001) {
      // 同一位置的多条线（例如相邻两个卡片的左边）合并成一条参考线。
      bestHits.push(line);
    }
  }
  if (best === null) return null;
  return { delta: best, hits: bestHits };
}

const mergeGuides = (hits: SnapLine[], axis: Axis, bounds: Bounds, delta: number): SnapGuide[] => {
  const byPos = new Map<number, SnapLine[]>();
  for (const hit of hits) {
    const key = Math.round(hit.pos * 100) / 100;
    const list = byPos.get(key) ?? [];
    list.push(hit);
    byPos.set(key, list);
  }
  const out: SnapGuide[] = [];
  for (const [pos, list] of byPos) {
    if (axis === 'x') {
      const from = Math.min(...list.map((l) => l.from), bounds.y);
      const to = Math.max(...list.map((l) => l.to), bounds.y + bounds.h);
      out.push({ axis, pos, a: from, b: to, kind: list.some((l) => l.kind === 'center') ? 'center' : 'edge' });
    } else {
      const from = Math.min(...list.map((l) => l.from), bounds.x);
      const to = Math.max(...list.map((l) => l.to), bounds.x + bounds.w);
      out.push({ axis, pos, a: from, b: to, kind: list.some((l) => l.kind === 'center') ? 'center' : 'edge' });
    }
  }
  void delta;
  return out;
};

/**
 * 整块吸附：对包围盒的左/中/右与上/中/下各试一次，取位移最小的方向。
 * 两个轴独立决策，所以可以“左边吸住、纵向自由”。
 */
export function snapBounds(b: Bounds, lines: SnapLine[], tol: number): SnapResult {
  const result: SnapResult = { dx: 0, dy: 0, guides: [] };

  const xEdges = [b.x, b.x + b.w / 2, b.x + b.w];
  let bestX: { delta: number; hits: SnapLine[] } | null = null;
  for (const edge of xEdges) {
    const hit = snapValue(edge, lines, 'x');
    if (!hit) continue;
    if (Math.abs(hit.delta) > tol) continue;
    if (!bestX || Math.abs(hit.delta) < Math.abs(bestX.delta)) bestX = hit;
  }
  if (bestX) {
    result.dx = bestX.delta;
    result.guides.push(...mergeGuides(bestX.hits, 'x', b, bestX.delta));
  }

  const yEdges = [b.y, b.y + b.h / 2, b.y + b.h];
  let bestY: { delta: number; hits: SnapLine[] } | null = null;
  for (const edge of yEdges) {
    const hit = snapValue(edge, lines, 'y');
    if (!hit) continue;
    if (Math.abs(hit.delta) > tol) continue;
    if (!bestY || Math.abs(hit.delta) < Math.abs(bestY.delta)) bestY = hit;
  }
  if (bestY) {
    result.dy = bestY.delta;
    result.guides.push(...mergeGuides(bestY.hits, 'y', b, bestY.delta));
  }

  return result;
}

/**
 * 单边吸附（缩放时用）：只吸正在拖的那一条边/两条边。
 * 返回该边应落到的新坐标；没有命中就返回原值。
 */
export function snapEdge(
  value: number,
  lines: SnapLine[],
  axis: Axis,
  tol: number,
): { value: number; guide: SnapLine | null } {
  const hit = snapValue(value, lines, axis);
  if (!hit || Math.abs(hit.delta) > tol) return { value, guide: null };
  const preferred = hit.hits.find((l) => l.kind === 'edge') ?? hit.hits[0];
  return { value: value + hit.delta, guide: preferred };
}

/** 画板内的测距：只在与画板相交时返回，避免飞到画板外还显示四个 0。 */
export function measureInFrame(b: Bounds, frame: Bounds | null): SnapMeasure | null {
  if (!frame) return null;
  const inside =
    b.x >= frame.x - 1 && b.y >= frame.y - 1 && b.x + b.w <= frame.x + frame.w + 1 && b.y + b.h <= frame.y + frame.h + 1;
  if (!inside) return null;
  return { frame, b };
}