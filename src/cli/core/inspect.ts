import type { SceneNode } from '../../model/types';
import type { Session } from './session';

export interface NodeBrief {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  children?: NodeBrief[];
}

export interface Outline {
  doc: { id: string; name: string; appVersion: string; pages: number; frames: number; nodes: number; links: number; datasets: number };
  pages: Array<{ id: string; name: string; frames: Array<{ id: string; name: string; w: number; h: number; nodes: number }> }>;
  startFrameId: string | null;
  states: number;
  problems: string[];
}

function walk(s: Session, id: string, depth: number): NodeBrief | null {
  const n = s.doc.nodes[id];
  if (!n) return null;
  const brief: NodeBrief = { id: n.id, type: n.type, name: n.name, x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h) };
  if (n.type === 'text') brief.text = (n.text?.content ?? '').slice(0, 40);
  if (depth > 0 && n.children?.length) {
    brief.children = n.children
      .slice(0, 40)
      .map((c) => walk(s, c, depth - 1))
      .filter((x): x is NodeBrief => !!x);
  }
  return brief;
}

function countSubtree(s: Session, id: string): number {
  const n = s.doc.nodes[id];
  if (!n) return 0;
  let total = 1;
  for (const c of n.children ?? []) total += countSubtree(s, c);
  return total;
}

/** 大纲：默认只给“页面 → 画板 → 节点数”，token 控制在 4KB 内。 */
export function outline(s: Session): Outline {
  const pages = s.doc.pages.map((p) => ({
    id: p.id,
    name: p.name,
    frames: p.frameIds
      .map((fid) => s.doc.nodes[fid])
      .filter((f): f is SceneNode => !!f)
      .map((f) => ({ id: f.id, name: f.name, w: Math.round(f.w), h: Math.round(f.h), nodes: countSubtree(s, f.id) })),
  }));
  const problems: string[] = [];
  for (const l of s.doc.prototype.links) {
    if (!s.doc.nodes[l.sourceNodeId]) problems.push(`悬空连线：源节点 ${l.sourceNodeId} 已删除`);
    if (l.action === 'navigate' && (!l.targetFrameId || !s.doc.nodes[l.targetFrameId])) {
      problems.push(`失效跳转：${s.doc.nodes[l.sourceNodeId]?.name ?? l.sourceNodeId} 没有目标帧`);
    }
  }
  return {
    doc: {
      id: s.doc.id,
      name: s.doc.name,
      appVersion: s.doc.meta?.appVersion ?? '?',
      pages: pages.length,
      frames: pages.reduce((n, p) => n + p.frames.length, 0),
      nodes: Object.keys(s.doc.nodes).length,
      links: s.doc.prototype.links.length,
      datasets: (s.doc.datasets ?? []).length,
    },
    pages,
    startFrameId: s.doc.prototype.startFrameId ?? pages[0]?.frames[0]?.id ?? null,
    states: Object.values(s.doc.nodes).filter((n) => n.stateKind === 'base').length,
    problems: problems.slice(0, 8),
  };
}

/** 单帧详情：给模型看图层的 id/类型/尺寸，默认两层。 */
export function frameDetail(s: Session, frameId: string, depth = 2): NodeBrief {
  const n = s.doc.nodes[frameId];
  if (!n) throw new Error(`帧不存在：${frameId}`);
  return walk(s, frameId, Math.max(0, Math.min(4, depth)))!;
}
