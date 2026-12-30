import type { SceneNode } from '../../model/types';
import { resolveFloatSpec, isFloat } from '../../model/float';
import type { Session } from './session';
import { AsrError } from './errors';
import { countSubtree, docProblems, nodeTags, pathOf, treeIndex, treeLint, type LooseNode } from './query';
import { describeExportOptions, formatExportedAt, readExportRecord, type ExportOptionsSnapshot } from '../../model/exportRecord';

/**
 * 结构大纲（O2 改造）：
 *
 * 旧版 3 处静默截断（children 取前 40 / depth 钳在 0–4 / 文案只给 40 字）+ 2 处盲区
 * （不给样式 / 不给控件表格浮窗摘要、不列游离节点）——AI 只能回原始 JSON 里 grep。
 * 现在：
 * - 子节点默认**全部**列出；用 `--limit N` 才截断，且会带 `more: N` 明确告诉你还差几个；
 * - `--depth` 放开到 8（`--all` = 不限）；默认 2，树太深时用 `more` 提示；
 * - 文案给全文；fill / styleId / fontSize / control / table / float / panel / list 摘要随节点输出；
 * - 顶层单列 `loose`（不在任何画板子树里的节点）与全量 `problems`（不再截前 8 条）；
 * - 动态面板：状态节点是一个 group（在面板 children 里），整棵树照常展开，不会漏状态。
 */

export interface NodeBrief {
  id: string;
  type: string;
  name: string;
  /** `--brief` 时不输出 x/y/w/h（省 ~70% 体积）。 */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  /** text 节点：完整文案（不截断）。 */
  text?: string;
  /** 纯色 hex / 渐变标记（linear）。 */
  fill?: string;
  styleId?: string;
  fontSize?: number;
  /** 控件摘要：`input:产品代码`。 */
  control?: string;
  /** 表格摘要：`5 列 × 4 行 · 数据集 CLN产品列表`。 */
  table?: string;
  /** 浮窗摘要：`center · 遮罩 · 默认打开`。 */
  float?: string;
  /** 面板摘要：`3 状态 · 当前 0 · 固定尺寸`。 */
  panel?: string;
  /** 列表摘要：`行 34px · 每页 5 · 数据集 xxx`。 */
  list?: string;
  hidden?: true;
  locked?: true;
  /** 有子节点但没展开时（depth=0 / 到深度上限）给出子节点总数。 */
  kids?: number;
  children?: NodeBrief[];
  /** 子节点被 `--limit` 截掉了几个。 */
  more?: number;
}

export interface FrameDetail {
  frame: NodeBrief;
  /** 不在任何画板子树里的节点（导出不渲染，但也可能出现在数据里）。 */
  loose: LooseNode[];
  problems: string[];
  totals: { nodes: number; shown: number };
}

export interface ContainerDetail {
  node: NodeBrief;
  path: string;
  parent: { id: string; name: string } | null;
  hidden?: true;
  tags?: string[];
  totals: { nodes: number; shown: number };
}

export interface Outline {
  doc: { id: string; name: string; appVersion: string; pages: number; frames: number; nodes: number; links: number; datasets: number };
  pages: Array<{ id: string; name: string; frames: Array<{ id: string; name: string; w: number; h: number; nodes: number }> }>;
  startFrameId: string | null;
  states: number;
  floats: number;
  panels: number;
  hidden: number;
  loose: LooseNode[];
  problems: string[];
}

function summaryFields(n: SceneNode): Partial<NodeBrief> {
  const out: Partial<NodeBrief> = {};
  if (n.type === 'text' && n.text) {
    out.text = n.text.content ?? '';
    out.fontSize = n.text.fontSize;
  }
  if (typeof n.fill === 'string') out.fill = n.fill;
  else if (n.fill && typeof n.fill === 'object') out.fill = 'linear';
  if (n.styleId) out.styleId = n.styleId;
  if (n.control) out.control = `${n.control.kind}${n.control.name ? `:${n.control.name}` : ''}`;
  if (n.table) {
    const rows = n.table.header ? n.table.cells.length - 1 : n.table.cells.length;
    out.table = `${n.table.cols.length} 列 × ${rows} 行${n.table.datasetId ? ' · 数据集' : ''}`;
  }
  if (isFloat(n)) {
    const f = resolveFloatSpec(n.float);
    out.float = `${f.placement}${f.mask ? ' · 遮罩' : ''}${f.defaultOpen ? ' · 默认打开' : ''}`;
  }
  if (n.panel) {
    out.panel = `${n.panel.states.length} 状态 · 当前 ${n.panel.activeIndex} · ${n.panel.fit === 'content' ? '随内容' : '固定尺寸'}`;
  }
  if (n.list) {
    out.list = `行距 ${n.list.rowGap}${n.list.pageSize ? ` · 每页 ${n.list.pageSize}` : ''}`;
  }
  if (n.visible === false) out.hidden = true;
  if (n.locked) out.locked = true;
  return out;
}

interface WalkOpts {
  depth: number;
  limit: number;
  /** PERF-02：`--brief` 只留 id/type/name/文案/摘要/显隐，省掉 x/y/w/h/fill/styleId/fontSize（约 −70% 输出）。 */
  brief?: boolean;
}

function walk(s: Session, id: string, opts: WalkOpts): NodeBrief | null {
  const n = s.doc.nodes[id];
  if (!n) return null;
  const brief: NodeBrief = opts.brief
    ? { id: n.id, type: n.type, name: n.name, ...summaryFields(n) }
    : { id: n.id, type: n.type, name: n.name, x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h), ...summaryFields(n) };
  if (opts.brief) {
    delete brief.fill;
    delete brief.styleId;
    delete brief.fontSize;
  }
  const kids = n.children ?? [];
  if (!kids.length) return brief;
  if (opts.depth <= 0) {
    brief.kids = kids.length;
    return brief;
  }
  const take = opts.limit > 0 && kids.length > opts.limit ? opts.limit : kids.length;
  const list: NodeBrief[] = [];
  for (let i = 0; i < take; i += 1) {
    const c = walk(s, kids[i], { depth: opts.depth - 1, limit: opts.limit, brief: opts.brief });
    if (c) list.push(c);
  }
  brief.children = list;
  if (take < kids.length) brief.more = kids.length - take;
  return brief;
}

/** 大纲：页面 → 画板 → 节点数（token 轻量）；问题清单全量，不再截前 8 条。 */
export function outline(s: Session): Outline {
  const doc = s.doc;
  const pages = doc.pages.map((p) => ({
    id: p.id,
    name: p.name,
    frames: p.frameIds
      .map((fid) => doc.nodes[fid])
      .filter((f): f is SceneNode => !!f)
      .map((f) => ({ id: f.id, name: f.name, w: Math.round(f.w), h: Math.round(f.h), nodes: countSubtree(doc, f.id) })),
  }));
  const all = Object.values(doc.nodes);
  const lint = treeLint(doc);
  return {
    doc: {
      id: doc.id,
      name: doc.name,
      appVersion: doc.meta?.appVersion ?? '?',
      pages: pages.length,
      frames: pages.reduce((n, p) => n + p.frames.length, 0),
      nodes: all.length,
      links: doc.prototype.links.length,
      datasets: (doc.datasets ?? []).length,
    },
    pages,
    startFrameId: doc.prototype.startFrameId ?? pages[0]?.frames[0]?.id ?? null,
    states: all.filter((n) => n.stateKind === 'base').length,
    floats: all.filter((n) => isFloat(n)).length,
    panels: all.filter((n) => !!n.panel).length,
    hidden: all.filter((n) => n.visible === false).length,
    loose: lint.loose,
    problems: docProblems(doc),
  };
}

/** 顶层统计（frameDetail 里 shown 用得到）。 */
export function countShown(brief: NodeBrief): number {
  let n = 1;
  for (const c of brief.children ?? []) n += countShown(c);
  return n;
}

/** 单帧详情：默认两层、子节点全量；`limit` 才截断（并给 more）；`brief` 省掉坐标与外观。 */
export function frameDetail(s: Session, frameId: string, depth = 2, limit = 0, brief = false): FrameDetail {
  const n = s.doc.nodes[frameId];
  if (!n) {
    // BUG-02：以前是普通 Error → E_INTERNAL；改为 E_NOT_FOUND 并给候选。
    throw new AsrError('E_NOT_FOUND', `画板 / 节点不存在：${frameId}`, {
      candidates: s.store.pageFrames().slice(0, 8).map((f) => `${f.id}(${f.name})`),
      hint: '先用 asoard inspect <file>（大纲）拿画板 id',
    });
  }
  const d = Math.max(0, Math.min(12, Number.isFinite(depth) ? depth : 2));
  const frame = walk(s, frameId, { depth: d, limit: Math.max(0, limit), brief })!;
  return {
    frame,
    loose: treeLint(s.doc).loose,
    problems: docProblems(s.doc),
    totals: { nodes: countSubtree(s.doc, frameId), shown: countShown(frame) },
  };
}

/**
 * N-01：任意容器的子树视角（`asoard inspect <file> --node <id>`）。
 * 以前要看一个 204 节点的弹框（浮窗根），只能 `--frame` 拉整帧 713 节点（53 KB）；
 * 现在以任意节点为根，按 `--depth` 展开，带着约定与统计。
 */
export function containerDetail(s: Session, nodeId: string, depth = 2, limit = 0, brief = false): ContainerDetail {
  const n = s.doc.nodes[nodeId];
  if (!n) {
    throw new AsrError('E_NOT_FOUND', `节点不存在：${nodeId}`, {
      candidates: Object.values(s.doc.nodes)
        .filter((x) => (x.name ?? '').includes(nodeId))
        .slice(0, 5)
        .map((x) => `${x.id}(${x.name})`),
      hint: '用 asoard find 找 id',
    });
  }
  const d = Math.max(0, Math.min(12, Number.isFinite(depth) ? depth : 2));
  const idx = treeIndex(s.doc);
  const parentId = idx.parentViaChildren.get(nodeId)?.[0] ?? idx.parentViaField.get(nodeId) ?? null;
  const parent = parentId ? s.doc.nodes[parentId] : null;
  const node = walk(s, nodeId, { depth: d, limit: Math.max(0, limit), brief })!;
  const out: ContainerDetail = {
    node,
    path: pathOf(s.doc, nodeId, idx),
    parent: parent ? { id: parent.id, name: parent.name } : null,
    totals: { nodes: countSubtree(s.doc, nodeId), shown: countShown(node) },
  };
  if (n.visible === false) out.hidden = true;
  const tags = nodeTags(n);
  if (tags.length) out.tags = tags;
  return out;
}
/* ------------------------------------------------------------------ */
/* N-05 工程地图：asoard map                                          */
/* ------------------------------------------------------------------ */

export interface MapRow {
  id: string;
  name: string;
  path: string;
  note?: string;
}

export interface DocMap {
  doc: { name: string; appVersion: string; pages: number; frames: number; nodes: number; links: number; datasets: number; styles: number };
  frames: Array<{ id: string; name: string; page: string; w: number; h: number; nodes: number }>;
  floats: MapRow[];
  panels: MapRow[];
  tables: MapRow[];
  datasets: Array<{ id: string; name: string; rows: number; cols: number; usedBy: number }>;
  controls: { total: number; byKind: Record<string, number> };
  links: { total: number; byAction: Record<string, number> };
  /** 第三十三轮：.as 里记录的「上次导出 HTML」位置（export.lastHtml）；null = 未记录。 */
  lastExport: { path: string; exportedAt: string; options: ExportOptionsSnapshot } | null;
}

/**
 * 一屏看懂工程的索引：帧 / 浮窗 / 面板 / 表格 / 数据集 / 控件 / 连线 的 id + 名字 + 路径。
 * 以前每轮起手要 outline + 几次 find + 读 AGENTS 才能建立心智模型；map 一次给全（≈3 KB）。
 */
export function docMap(s: Session): DocMap {
  const doc = s.doc;
  const idx = treeIndex(doc);
  const all = Object.values(doc.nodes);
  const frames = (doc.pages ?? []).flatMap((p) =>
    p.frameIds.map((fid) => doc.nodes[fid]).filter((f): f is SceneNode => !!f).map((f) => ({
      id: f.id, name: f.name, page: p.name, w: Math.round(f.w), h: Math.round(f.h), nodes: countSubtree(doc, f.id),
    })),
  );
  const floats: MapRow[] = all.filter((n) => isFloat(n)).map((n) => {
    const spec = resolveFloatSpec(n.float);
    return { id: n.id, name: n.name, path: pathOf(doc, n.id, idx), note: `${spec.placement}${spec.mask ? ' · 遮罩' : ''}${spec.defaultOpen ? ' · 默认打开' : ' · 默认隐藏'}` };
  });
  const panels: MapRow[] = all.filter((n) => !!n.panel).map((n) => ({
    id: n.id, name: n.name, path: pathOf(doc, n.id, idx), note: `${n.panel?.states.length ?? 0} 状态 · 当前 ${n.panel?.activeIndex ?? 0}`,
  }));
  const tables: MapRow[] = all.filter((n) => !!n.table).map((n) => {
    const t = n.table!;
    const rows = t.header ? t.cells.length - 1 : t.cells.length;
    const ds = t.datasetId ? (doc.datasets ?? []).find((d) => d.id === t.datasetId)?.name : null;
    return { id: n.id, name: n.name, path: pathOf(doc, n.id, idx), note: `${t.cols.length} 列 × ${rows} 行${ds ? ` · 数据集 ${ds}` : ''}` };
  });
  const usedBy = new Map<string, number>();
  for (const n of all) {
    if (n.table?.datasetId) usedBy.set(n.table.datasetId, (usedBy.get(n.table.datasetId) ?? 0) + 1);
    const b = n.bind?.datasetId;
    if (b) usedBy.set(b, (usedBy.get(b) ?? 0) + 1);
    if (n.list?.datasetId) usedBy.set(n.list.datasetId, (usedBy.get(n.list.datasetId) ?? 0) + 1);
  }
  const datasets = (doc.datasets ?? []).map((d) => ({
    id: d.id, name: d.name, rows: d.rows.length, cols: d.fields.length, usedBy: usedBy.get(d.id) ?? 0,
  }));
  const byKind: Record<string, number> = {};
  for (const n of all) if (n.control) byKind[n.control.kind] = (byKind[n.control.kind] ?? 0) + 1;
  const byAction: Record<string, number> = {};
  for (const l of doc.prototype.links ?? []) byAction[l.action] = (byAction[l.action] ?? 0) + 1;
  const rec = readExportRecord(doc);
  return {
    doc: {
      name: doc.name, appVersion: doc.meta?.appVersion ?? '?', pages: (doc.pages ?? []).length, frames: frames.length,
      nodes: all.length, links: (doc.prototype.links ?? []).length, datasets: datasets.length, styles: (doc.componentStyles ?? []).length,
    },
    frames, floats, panels, tables, datasets,
    controls: { total: Object.values(byKind).reduce((a, b) => a + b, 0), byKind },
    links: { total: (doc.prototype.links ?? []).length, byAction },
    lastExport: rec ? { path: rec.path, exportedAt: rec.exportedAt, options: rec.options } : null,
  };
}

const kvLine = (kv: Record<string, number>): string =>
  Object.entries(kv).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ');

/** 人读版（≈3 KB）：给 AI 起手建立心智模型用；完整细节靠 find / node / inspect。 */
export function formatMap(m: DocMap): string {
  const L: string[] = [];
  const d = m.doc;
  L.push(`${d.name}（v${d.appVersion}）· ${d.pages} 页 / ${d.frames} 帧 / ${d.nodes} 节点 / ${d.links} 连线 / ${d.datasets} 数据集 / ${m.floats.length} 浮窗 / ${m.panels.length} 面板 / ${m.tables.length} 表格 / ${m.controls.total} 控件`);
  L.push('', `帧（${m.frames.length}）`);
  for (const f of m.frames) L.push(`  ${f.id}  ${f.name}  ${f.w}×${f.h}  ${f.nodes} 节点  [${f.page}]`);
  const sec = (title: string, rows: MapRow[]): void => {
    if (!rows.length) return;
    L.push('', `${title}（${rows.length}）`);
    for (const r of rows) L.push(`  ${r.id}  ${r.name}  @ ${r.path}${r.note ? `  [${r.note}]` : ''}`);
  };
  sec('浮窗', m.floats);
  sec('面板', m.panels);
  sec('表格', m.tables);
  if (m.datasets.length) {
    L.push('', `数据集（${m.datasets.length}）`);
    for (const x of m.datasets) L.push(`  ${x.id}  ${x.name}  ${x.rows} 行 × ${x.cols} 列${x.usedBy ? '' : '  （没人引用）'}`);
  }
  L.push('', `控件 ${m.controls.total}：${kvLine(m.controls.byKind) || '（无）'}`);
  L.push(`连线 ${m.links.total}：${kvLine(m.links.byAction) || '（无）'}`);
  L.push(`样式 ${d.styles} 条 · 详细看：asoard find / asoard node / asoard inspect --frame <id> 或 --node <id> --brief`);
  L.push(
    `最近导出：${
      m.lastExport
        ? `${m.lastExport.path}（${formatExportedAt(m.lastExport.exportedAt)} · ${describeExportOptions(m.lastExport.options)}）· 覆盖：asoard export <file.as> --last`
        : '（未记录）· 先 asoard export <file.as> --html out/xxx.html 导出一次，之后 --last 可一键覆盖'
    }`,
  );
  return L.join('\n');
}
