import type { AsoarDoc, Dataset, SceneNode } from './types';

/**
 * 历史栈增量化（第六轮 T1）
 *
 * 旧口径：begin 克隆整份文档、commit 再克隆一份，100 条 ≈ 200 × 文档大小。
 * 一张 373 节点的表 ≈ 0.5MB，于是光历史就吃掉 100MB。
 *
 * 新口径：begin 只做一份「浅索引」（每个节点浅拷贝一层、字符串共享），
 * commit 与索引逐字段比对，产出一份 delta：
 * - 字段级补丁：{ id, before, after }，只含真正改过的字段（值仍是浅拷贝/克隆）；
 * - 增删节点：before/after 一侧为 null，另一侧带整棵节点的当前值；
 * - 文档级字段（名称、页、原型、样式、数据集…）按需记录。
 * 撤销时把 delta 反着写回；重做正着写回。
 *
 * 正确性兜底：
 * - `ASOAR_LEGACY_HISTORY=1` 时 store 完全走旧的全量快照路径；
 * - 回放时遇到节点已不存在等异常，返回 missing 计数，store 记一条诊断日志，
 *   宁可少回一步也不静默错位（见 store.undo 的 fallback 注释）。
 */

export type AnyRecord = Record<string, unknown>;

export interface DocSnap {
  id: string;
  name: string;
  schemaVersion: string;
  activePageId?: string;
  pages: AsoarDoc['pages'];
  prototype: AsoarDoc['prototype'];
  styles?: AsoarDoc['styles'];
  componentStyles?: AsoarDoc['componentStyles'];
  /** 所属平台标识（样式表平台升级用）必须进快照，否则撤销会丢平台归属。 */
  platform?: AsoarDoc['platform'];
  meta: AsoarDoc['meta'];
  assets: AsoarDoc['assets'];
  /** 数据集：读取方一律不可变替换，因此按引用比较即可，不做深拷贝。 */
  datasets?: Dataset[];
  nodes: Map<string, SceneNode>;
}

export interface NodeDiff {
  id: string;
  before: SceneNode | null;
  after: SceneNode | null;
}

export interface DocFieldDiff {
  field: string;
  before: unknown;
  after: unknown;
}

export interface Delta {
  nodes: NodeDiff[];
  doc: DocFieldDiff[];
  bytes: number;
}

/** 单节点浅拷贝：只复制会被就地修改的容器，字符串与资源仍共享。 */
export function cloneNodeShallow(n: SceneNode): SceneNode {
  const copy: SceneNode = { ...n };
  if (n.children) copy.children = n.children.slice();
  if (n.text) copy.text = { ...n.text };
  if (n.image) copy.image = { ...n.image };
  if (n.stroke) copy.stroke = { ...n.stroke };
  if (n.points) copy.points = n.points.slice();
  if (n.bind) copy.bind = { ...n.bind };
  // 表格模型内部有 cells/rules/rowFills 三层数组，结构重建会就地改它，必须深拷贝。
  if (n.table) copy.table = structuredClone(n.table);
  if (n.overrides) copy.overrides = structuredClone(n.overrides);
  // 控件 / 动态面板 / 列表 / 页面样式同样会被就地修改（占位符回写、状态增删改名等），
  // 不克隆的话快照与现文档共享同一对象，diff 看不出变化，撤销就会丢改动。
  if (n.control) copy.control = structuredClone(n.control);
  if (n.panel) copy.panel = structuredClone(n.panel);
  if (n.list) copy.list = structuredClone(n.list);
  if (n.page) copy.page = structuredClone(n.page);
  return copy;
}

export function snapshotDoc(doc: AsoarDoc): DocSnap {
  const nodes = new Map<string, SceneNode>();
  for (const id of Object.keys(doc.nodes)) nodes.set(id, cloneNodeShallow(doc.nodes[id]));
  return {
    id: doc.id,
    name: doc.name,
    schemaVersion: doc.schemaVersion,
    activePageId: doc.activePageId,
    pages: structuredClone(doc.pages),
    prototype: structuredClone(doc.prototype),
    styles: doc.styles ? structuredClone(doc.styles) : undefined,
    componentStyles: doc.componentStyles ? structuredClone(doc.componentStyles) : undefined,
    platform: doc.platform ? { ...doc.platform } : undefined,
    meta: { ...doc.meta },
    assets: { ...doc.assets },
    datasets: doc.datasets,
    nodes,
  };
}

const eq = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
};

/** 取节点上出现过的全部字段名（含可选扩展字段）。 */
function keysOf(a: SceneNode | null, b: SceneNode | null): string[] {
  const out = new Set<string>();
  if (a) for (const k of Object.keys(a)) out.add(k);
  if (b) for (const k of Object.keys(b)) out.add(k);
  return [...out];
}

/** 两节点差异；无差异返回 null。 */
function diffNode(before: SceneNode | null, after: SceneNode | null): SceneNode | null {
  const target: SceneNode = {} as SceneNode;
  let changed = false;
  for (const k of keysOf(before, after)) {
    const b = (before as unknown as AnyRecord)?.[k];
    const a = (after as unknown as AnyRecord)?.[k];
    if (eq(b, a)) continue;
    changed = true;
    (target as unknown as AnyRecord)[k] = after ? (a as unknown) : undefined;
  }
  return changed ? target : null;
}

const DOC_FIELDS = ['name', 'schemaVersion', 'activePageId', 'pages', 'prototype', 'styles', 'componentStyles', 'platform', 'meta', 'assets', 'datasets'] as const;

export function diffDocs(before: DocSnap, doc: AsoarDoc): Delta {
  const nodes: NodeDiff[] = [];
  for (const [id, old] of before.nodes) {
    const now = doc.nodes[id];
    if (!now) {
      nodes.push({ id, before: old, after: null });
      continue;
    }
    const patch = diffNode(old, cloneNodeShallow(now));
    if (patch) nodes.push({ id, before: old, after: patch });
  }
  for (const id of Object.keys(doc.nodes)) {
    if (!before.nodes.has(id)) nodes.push({ id, before: null, after: cloneNodeShallow(doc.nodes[id]) });
  }

  const docDiff: DocFieldDiff[] = [];
  for (const field of DOC_FIELDS) {
    const b = (before as unknown as AnyRecord)[field];
    const a = (doc as unknown as AnyRecord)[field];
    if (eq(b, a)) continue;
    docDiff.push({ field, before: b ?? null, after: a ?? null });
  }

  // 体积估算只用于配额与验收统计，不做精确序列化（批次里可能含大字符串）。
  const bytes = JSON.stringify({ n: nodes, d: docDiff.map((d) => [d.field, d.before, d.after]) }).length;
  return { nodes, doc: docDiff, bytes };
}

export interface ApplyResult {
  missing: number;
  applied: number;
}

/**
 * 第十轮 D4：脏节点自愈。
 * 补丁里被置为 undefined 的字段在结构化克隆后会被丢弃，若这类补丁被当成
 * “整节点”重建，就会留下只有 children 残片的节点；它会让全选 / 导出这类
 * 遍历整表的动作抛错（表现为“点了没反应”）。这里统一剔除并断开引用。
 */
function purgeBrokenNodes(doc: AsoarDoc): number {
  let removed = 0;
  for (const id of Object.keys(doc.nodes)) {
    const n = doc.nodes[id] as unknown as AnyRecord | undefined;
    if (!n || typeof n.type !== 'string' || typeof n.id !== 'string') {
      delete doc.nodes[id];
      removed += 1;
      continue;
    }
    if (Array.isArray(n.children)) {
      const kids = (n.children as string[]).filter((cid) => Boolean(doc.nodes[cid]));
      if (kids.length !== (n.children as string[]).length) n.children = kids;
    }
  }
  if (removed > 0) {
    for (const page of doc.pages ?? []) {
      if (Array.isArray(page.frameIds)) page.frameIds = page.frameIds.filter((fid) => Boolean(doc.nodes[fid]));
    }
  }
  return removed;
}

/**
 * 把 delta 写回文档。
 * dir = 'undo' 取 before 一侧，'redo' 取 after 一侧。
 * 节点值为「整节点」或「字段补丁」，因此写回是合并而不是替换。
 */
export function applyDelta(doc: AsoarDoc, delta: Delta, dir: 'undo' | 'redo'): ApplyResult {
  let missing = 0;
  let applied = 0;
  // 文档级字段先落：pages.frameIds 等引用要在节点增删前就位，视图才不会闪一下空页。
  for (const d of delta.doc) {
    const value = dir === 'undo' ? d.before : d.after;
    const rec = doc as unknown as AnyRecord;
    if (value === null || value === undefined) delete rec[d.field];
    else rec[d.field] = structuredClone(value);
    applied += 1;
  }
  for (const n of delta.nodes) {
    const value = dir === 'undo' ? n.before : n.after;
    if (!value) {
      if (!doc.nodes[n.id]) {
        missing += 1;
        continue;
      }
      delete doc.nodes[n.id];
      applied += 1;
      continue;
    }
    const cur = doc.nodes[n.id];
    if (!cur) {
      // 目标节点已不存在（跨结构撤销）：只有带 type/id 的整节点才能重建；
      // 字段补丁重建会留下残片节点（第十轮 D4）。
      const rec = value as unknown as AnyRecord;
      const isWholeNode = typeof rec.type === 'string' && typeof rec.id === 'string';
      if (!isWholeNode) {
        missing += 1;
        continue;
      }
      doc.nodes[n.id] = structuredClone(value);
      applied += 1;
      continue;
    }
    // 两侧字段取并集：只要该侧补丁里明确出现了这个字段就写回（值为 undefined 表示删除）；
    // 该侧没有出现的字段一律保持现状。第十轮 D4：旧实现会把“另一侧的整节点字段”
    // 当成“本侧删除”，重做粘贴时把父画板精简成只剩 children，导致内容凭空消失。
    const patch = value as unknown as AnyRecord;
    const keys = new Set<string>([...Object.keys(n.before ?? {}), ...Object.keys(n.after ?? {})]);
    for (const k of keys) {
      if (!(k in patch)) continue;
      const v = patch[k];
      if (v === undefined) delete (cur as unknown as AnyRecord)[k];
      else (cur as unknown as AnyRecord)[k] = structuredClone(v);
      applied += 1;
    }
  }
  purgeBrokenNodes(doc);
  return { missing, applied };
}
