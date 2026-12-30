import type { AsoarDoc, SceneNode } from '../../model/types';
import { linkSummary, pathOf, shortPath, treeIndex } from './query';

/**
 * O5：语义 diff（`asoard diff a.as b.as`）。
 *
 * 以前 AI 自检只能写 python / node 脚本逐字段比对整份 JSON（`.build/round4/analyze.cjs` 就是这么来的）——
 * 输出是一堆 id，看不出「改的是哪个标签」。这里按「祖先路径」报告：新增 / 删除 / 改动的节点（给出改的字段与前后值）、
 * 连线的增删改、数据集与样式的变动。
 */

export interface FieldChange {
  field: string;
  from: string;
  to: string;
}

export interface NodeDiff {
  id: string;
  type: string;
  name: string;
  path: string;
  changes?: FieldChange[];
}

export interface LinkDiff {
  id: string;
  summary: string;
  changes?: FieldChange[];
}

export interface DatasetDiff {
  name: string;
  rows?: [number, number];
  cols?: [number, number];
  kind: 'added' | 'removed' | 'changed';
}

export interface StyleDiff {
  name: string;
  kind: 'added' | 'removed' | 'changed';
}

export interface DiffResult {
  a: { name: string; nodes: number; links: number };
  b: { name: string; nodes: number; links: number };
  nodes: { added: NodeDiff[]; removed: NodeDiff[]; changed: NodeDiff[] };
  links: { added: LinkDiff[]; removed: LinkDiff[]; changed: LinkDiff[] };
  datasets: DatasetDiff[];
  styles: StyleDiff[];
  /** 其它顶层字段（pages 结构 / prototype.startFrameId / variables …）的变动。 */
  meta: FieldChange[];
  same: boolean;
}

const clip = (s: string, max = 60): string => (s.length > max ? `${s.slice(0, max)}…` : s);
const j = (v: unknown): string => {
  if (v === undefined) return '(无)';
  if (typeof v === 'string') return clip(v);
  try {
    return clip(JSON.stringify(v));
  } catch {
    return String(v);
  }
};

/** 把一个节点投影成「可比较的字段表」：只比有语义的字段，坐标取整。 */
function projectNode(n: SceneNode): Record<string, string> {
  const out: Record<string, string> = {};
  out.type = n.type;
  out.name = n.name ?? '';
  out.parent = n.parentId ?? '';
  out.x = String(Math.round(n.x));
  out.y = String(Math.round(n.y));
  out.w = String(Math.round(n.w));
  out.h = String(Math.round(n.h));
  if (n.rotation) out.rotation = String(n.rotation);
  if (n.visible === false) out.visible = 'false';
  if (n.locked) out.locked = 'true';
  if (n.opacity !== 1) out.opacity = String(n.opacity);
  out.fill = j(n.fill);
  out.stroke = j(n.stroke);
  if (n.radius) out.radius = String(n.radius);
  out.shadow = j(n.shadow);
  if (n.styleId) out.styleId = n.styleId;
  if (n.presetId) out.presetId = n.presetId;
  if (n.text) {
    out['text.content'] = clip(n.text.content ?? '', 200);
    out['text.style'] = `${n.text.fontSize}/${n.text.fontWeight}/${n.text.color}/${n.text.align}${n.text.lineHeight !== 1.35 ? `/lh${n.text.lineHeight}` : ''}`;
  }
  if (n.points?.length) out.points = j(n.points);
  if (n.children?.length) out.children = `${n.children.length} 个`;
  if (n.control) out.control = j(n.control);
  if (n.table) {
    out['table.cols'] = j(n.table.cols.map((c) => `${c.w}${c.format ? `/${c.format}` : ''}`));
    out['table.rows'] = String(n.table.cells.length);
    out['table.dataset'] = n.table.datasetId ?? '';
    out['table.opts'] = `${n.table.rowh}/${n.table.pageSize ?? 0}/${n.table.pager ? 'pager' : ''}/${n.table.themeId}`;
  }
  if (n.float) out.float = j(n.float);
  if (n.panel) out.panel = j(n.panel);
  if (n.list) out.list = j(n.list);
  if (n.sizing) out.sizing = j(n.sizing);
  if (n.bind) out.bind = j(n.bind);
  if (n.isComponent) out.isComponent = 'true';
  if (n.instanceOf) out.instanceOf = n.instanceOf;
  if (n.overrides) out.overrides = j(n.overrides);
  if (n.stateKind) out.stateKind = n.stateKind;
  if (n.scroll) out.scroll = n.scroll;
  if (n.pin) out.pin = n.pin;
  return out;
}

function diffRecords(a: Record<string, string>, b: Record<string, string>): FieldChange[] {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const out: FieldChange[] = [];
  for (const k of keys) {
    if (a[k] !== b[k]) out.push({ field: k, from: a[k] ?? '(无)', to: b[k] ?? '(无)' });
  }
  return out;
}

export function diffDocs(a: AsoarDoc, b: AsoarDoc): DiffResult {
  // PERF-01：两边的树索引各建一次透传（以前每个增/删/改节点都重建一次全文档索引，507 处改动 = 6.95 s）。
  const idxA = treeIndex(a);
  const idxB = treeIndex(b);
  const idsA = Object.keys(a.nodes);
  const idsB = Object.keys(b.nodes);
  const added: NodeDiff[] = [];
  const removed: NodeDiff[] = [];
  const changed: NodeDiff[] = [];
  for (const id of idsB) {
    if (!(id in a.nodes)) {
      const n = b.nodes[id];
      added.push({ id, type: n.type, name: n.name, path: pathOf(b, id, idxB) });
    }
  }
  for (const id of idsA) {
    if (!(id in b.nodes)) {
      const n = a.nodes[id];
      removed.push({ id, type: n.type, name: n.name, path: pathOf(a, id, idxA) });
    }
  }
  for (const id of idsA) {
    if (!(id in b.nodes)) continue;
    const pa = projectNode(a.nodes[id]);
    const pb = projectNode(b.nodes[id]);
    const changes = diffRecords(pa, pb);
    if (changes.length) changed.push({ id, type: b.nodes[id].type, name: b.nodes[id].name, path: pathOf(b, id, idxB), changes });
  }

  // 连线：按 id 比对（新增 id 的全部字段）。
  const linksA = new Map((a.prototype.links ?? []).map((l) => [l.id, l]));
  const linksB = new Map((b.prototype.links ?? []).map((l) => [l.id, l]));
  const lAdded: LinkDiff[] = [];
  const lRemoved: LinkDiff[] = [];
  const lChanged: LinkDiff[] = [];
  const linkProj = (doc: AsoarDoc, l: NonNullable<ReturnType<typeof linksA.get>>): Record<string, string> => {
    const { id: _id, ...rest } = l as unknown as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(rest)) out[k] = j(v);
    out.source = doc.nodes[l.sourceNodeId]?.name ?? l.sourceNodeId;
    return out;
  };
  for (const [id, l] of linksB) {
    if (!linksA.has(id)) lAdded.push({ id, summary: linkSummary(b, l) });
  }
  for (const [id, l] of linksA) {
    if (!linksB.has(id)) lRemoved.push({ id, summary: linkSummary(a, l) });
  }
  for (const [id, l] of linksA) {
    const lb = linksB.get(id);
    if (!lb) continue;
    const ch = diffRecords(linkProj(a, l), linkProj(b, lb));
    if (ch.length) lChanged.push({ id, summary: linkSummary(b, lb), changes: ch });
  }

  // 数据集 / 样式
  const dsDiff: DatasetDiff[] = [];
  const dsA = new Map((a.datasets ?? []).map((d) => [d.id, d]));
  const dsB = new Map((b.datasets ?? []).map((d) => [d.id, d]));
  for (const [id, d] of dsB) {
    const old = dsA.get(id);
    if (!old) dsDiff.push({ name: d.name, kind: 'added', rows: [0, d.rows.length], cols: [0, d.fields.length] });
    else {
      const ra = old.rows.length;
      const rb = d.rows.length;
      const ca = old.fields.length;
      const cb = d.fields.length;
      const sameCells = JSON.stringify(old.rows) === JSON.stringify(d.rows) && JSON.stringify(old.fields) === JSON.stringify(d.fields);
      if (!sameCells) dsDiff.push({ name: d.name, kind: 'changed', rows: [ra, rb], cols: [ca, cb] });
    }
  }
  for (const [id, d] of dsA) if (!dsB.has(id)) dsDiff.push({ name: d.name, kind: 'removed', rows: [d.rows.length, 0], cols: [d.fields.length, 0] });

  const stDiff: StyleDiff[] = [];
  const stA = new Map((a.componentStyles ?? []).map((s) => [s.id, s]));
  const stB = new Map((b.componentStyles ?? []).map((s) => [s.id, s]));
  for (const [id, s] of stB) {
    const old = stA.get(id);
    if (!old) stDiff.push({ name: `${s.name}（${s.category}）`, kind: 'added' });
    else if (JSON.stringify(old) !== JSON.stringify(s)) stDiff.push({ name: `${s.name}（${s.category}）`, kind: 'changed' });
  }
  for (const [id, s] of stA) if (!stB.has(id)) stDiff.push({ name: `${s.name}（${s.category}）`, kind: 'removed' });

  // 其它顶层
  const meta: FieldChange[] = [];
  const topProj = (d: AsoarDoc): Record<string, string> => ({
    name: d.name ?? '',
    pages: j((d.pages ?? []).map((p) => `${p.name}:${p.frameIds.length}`)),
    startFrame: d.prototype.startFrameId ?? '',
    variables: j(d.prototype.variables ?? []),
    varModes: j(d.prototype.varModes ?? []),
    tokens: j(d.styles ?? {}),
    assets: String(Object.keys(d.assets ?? {}).length),
  });
  meta.push(...diffRecords(topProj(a), topProj(b)));

  return {
    a: { name: a.name, nodes: idsA.length, links: (a.prototype.links ?? []).length },
    b: { name: b.name, nodes: idsB.length, links: (b.prototype.links ?? []).length },
    nodes: { added, removed, changed },
    links: { added: lAdded, removed: lRemoved, changed: lChanged },
    datasets: dsDiff,
    styles: stDiff,
    meta,
    same: !added.length && !removed.length && !changed.length && !lAdded.length && !lRemoved.length && !lChanged.length && !dsDiff.length && !stDiff.length && !meta.length,
  };
}

/** 人读版（CLI 非 --json 输出）。 */
export function formatDiff(d: DiffResult, docA: AsoarDoc, docB: AsoarDoc, limit = 40): string {
  const lines: string[] = [];
  lines.push(`A: ${d.a.name}（${d.a.nodes} 节点 / ${d.a.links} 连线）`);
  lines.push(`B: ${d.b.name}（${d.b.nodes} 节点 / ${d.b.links} 连线）`);
  if (d.same) {
    lines.push('语义无差异。');
    return lines.join('\n');
  }
  lines.push(`节点：+${d.nodes.added.length} / -${d.nodes.removed.length} / ~${d.nodes.changed.length} · 连线：+${d.links.added.length} / -${d.links.removed.length} / ~${d.links.changed.length}`);
  const push = (title: string, items: string[]): void => {
    if (!items.length) return;
    lines.push('', `${title}（${items.length}）`);
    for (const it of items.slice(0, limit)) lines.push(`  ${it}`);
    if (items.length > limit) lines.push(`  …另有 ${items.length - limit} 条（--limit N 调整，或 --json 看全部）`);
  };
  push(
    '新增节点',
    d.nodes.added.map((n) => `${n.type} 「${n.name}」 ${n.id}  @ ${n.path}`),
  );
  push(
    '删除节点',
    d.nodes.removed.map((n) => `${n.type} 「${n.name}」 ${n.id}  @ ${n.path}`),
  );
  const idxB = treeIndex(docB);
  push(
    '改动节点',
    d.nodes.changed.map(
      (n) => `${n.type} 「${n.name}」 ${n.id} @ ${shortPath(docB, n.id, 2, idxB)}\n      ${(n.changes ?? []).map((c) => `${c.field}: ${c.from} → ${c.to}`).join('；')}`,
    ),
  );
  push('新增连线', d.links.added.map((l) => `${l.id} ${l.summary}`));
  push('删除连线', d.links.removed.map((l) => `${l.id} ${l.summary}`));
  push('改动连线', d.links.changed.map((l) => `${l.id} ${l.summary} :: ${(l.changes ?? []).map((c) => `${c.field}: ${c.from} → ${c.to}`).join('；')}`));
  push('数据集', d.datasets.map((x) => `${x.kind} ${x.name}${x.rows ? ` 行 ${x.rows[0]}→${x.rows[1]}` : ''}${x.cols ? ` 列 ${x.cols[0]}→${x.cols[1]}` : ''}`));
  push('样式', d.styles.map((x) => `${x.kind} ${x.name}`));
  push('其它', d.meta.map((m) => `${m.field}: ${m.from} → ${m.to}`));
  void docA;
  return lines.join('\n');
}