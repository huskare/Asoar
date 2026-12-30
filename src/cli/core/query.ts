import type { AsoarDoc, PrototypeLink, PrototypeStep, SceneNode } from '../../model/types';
import { resolveFloatSpec, isFloat } from '../../model/float';
import { AsrError } from './errors';

/**
 * 语义查询（O1）：给 AI 一个「按语义找节点」的入口，不用 grep 整份 .as 猜 id。
 *
 * 两个查询：
 * - findNodes(doc, query)：按 text / name / type / style / frame / has 找节点，命中一律带「祖先路径」，
 *   重名（字段标签 83 个、下拉箭头 79 个…）也能靠路径唯一指认；
 * - nodeDetail(doc, ref)：按 id（或唯一名字）看全貌：解析后的样式、控件 / 表格 / 浮窗 / 面板 / 列表绑定、
 *   连线（出 / 入）、父链、所在页与画板。
 *
 * 口径：
 * - 「树」以 children 数组为准（导出 / 画布同源）；parentId 只作兜底——外部脚本删了 children 却留了
 *   parentId（或相反）时仍能尽量还原路径，并在 problemsOf() 里如实报告不一致。
 * - 动态面板的每个状态也是一个 group（在面板的 children 里），因此 find / path 天然覆盖全部状态；
 *   不支持「只看当前状态」，避免漏掉隐藏状态里的节点。
 * - 浮窗 / 控件 / 表格 / 列表 都是普通 group + 一份声明字段，查询不需要特殊照顾，只在 has 里标注。
 */

export interface FindQuery {
  /** 只在这个子树里找（画板 / 浮窗根 / 面板 / 任意容器 id）。 */
  frame?: string;
  /** 逗号分隔的类型：text,rect,group… */
  type?: string;
  /** 文本内容包含（text 节点，大小写不敏感）。 */
  text?: string;
  /** 名字包含（大小写不敏感）。 */
  name?: string;
  /** 名字前缀（区分区块：G.dlg. / L.side. …）。 */
  namePrefix?: string;
  /** styleId 或样式名；`none` = 未绑定样式。 */
  style?: string;
  /** 带某种声明：control / table / float / panel / list / bind / link / component。可逗号分隔（AND）。 */
  has?: string;
  /** 只要隐藏节点（visible=false）/ 只要可见节点（true）；缺省都算。 */
  visible?: boolean;
  /** 精确 id（逗号分隔）。 */
  id?: string;
  /** 最多返回多少条，缺省 50；0 = 全部。 */
  limit?: number;
}

export interface FindHit {
  id: string;
  type: string;
  name: string;
  /** 从画板（或游离根）到本节点的名字路径，` / ` 分隔。 */
  path: string;
  frameId: string | null;
  frameName: string | null;
  page: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  styleId?: string;
  styleName?: string;
  /** 节点身上的声明标记：control:input / table / float / panel / list / bind / link。 */
  tags?: string[];
  /** 该节点身上的连线（含表格动作）条数。 */
  links?: number;
  /** 仅当 visible=false 时出现。 */
  hidden?: true;
  childrenCount?: number;
}

export interface LooseNode {
  id: string;
  type: string;
  name: string;
  parentId: string | null;
  children: number;
}

export interface LotusInfo {
  nodes: number;
  reachable: number;
  /** 不在任何画板子树里的节点（children 链走不到；导出不渲染）。 */
  loose: LooseNode[];
  /** parentId 与 children 不一致的节点数。 */
  parentMismatch: Array<{ id: string; name: string; parentId: string | null; listedBy: string[] }>;
  /** children 里引用了不存在节点的位置数。 */
  danglingChildren: Array<{ owner: string; ownerName: string; childId: string }>;
}

/* ------------------------------------------------------------------ */
/* 树与路径                                                            */
/* ------------------------------------------------------------------ */

export interface TreeIndex {
  /** child → parent（以 children 数组为准） */
  parentViaChildren: Map<string, string[]>;
  /** child → parent（parentId 字段，兜底） */
  parentViaField: Map<string, string>;
  /** 从画板出发按深度优先走一遍的顺序（画布/导出的遍历顺序） */
  order: string[];
  /** order 中每个节点所在的画板 id */
  frameOf: Map<string, string>;
  /** 不在任何画板子树里的节点 id */
  looseIds: string[];
}

export function treeIndex(doc: AsoarDoc): TreeIndex {
  // 不缓存：文档是就地修改的（store 的 updateNode / deleteSelection 直接改 doc.nodes），
  // 缓存只会拿到过期结构；1,675 个节点重建一次 < 1ms，不值得。
  const parentViaChildren = new Map<string, string[]>();
  const parentViaField = new Map<string, string>();
  for (const n of Object.values(doc.nodes)) {
    if (n.parentId) parentViaField.set(n.id, n.parentId);
    for (const c of n.children ?? []) {
      const arr = parentViaChildren.get(c);
      if (arr) arr.push(n.id);
      else parentViaChildren.set(c, [n.id]);
    }
  }
  const frameIds: string[] = [];
  for (const p of doc.pages ?? []) {
    for (const f of p.frameIds ?? []) if (doc.nodes[f]) frameIds.push(f);
  }
  // 画板没有被任何 children 引用（正常情况）；也允许画板被挂进别的容器（异常兜底：照样当根走）。
  const order: string[] = [];
  const frameOf = new Map<string, string>();
  const seen = new Set<string>();
  const walk = (id: string, frameId: string): void => {
    if (seen.has(id)) return;
    const n = doc.nodes[id];
    if (!n) return;
    seen.add(id);
    order.push(id);
    frameOf.set(id, frameId);
    for (const c of n.children ?? []) walk(c, frameId);
  };
  for (const f of frameIds) walk(f, f);
  const looseIds: string[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (!seen.has(n.id)) {
      looseIds.push(n.id);
      walk(n.id, '');
    }
  }
  return { parentViaChildren, parentViaField, order, frameOf, looseIds };
}

/**
 * 某节点的父节点 id：以 children 为准（第一个列出它的容器），再用 parentId 兜底。
 *
 * PERF-01：`idx` 可选传入已建好的全文档索引。以前每次调用都 treeIndex(doc) 重建一次（1,600 节点 ≈ 1.8 ms），
 * findNodes 对每个命中、diffDocs 对每个变更节点都各调一次 → 「1,612 条命中 7.8 秒」的根因。
 * 批量路径（find / diff / nodeDetail）自己建一次 idx 透传，单点查询不传也行。
 */
export function parentOf(doc: AsoarDoc, id: string, idx?: TreeIndex): string | null {
  const ix = idx ?? treeIndex(doc);
  const via = ix.parentViaChildren.get(id);
  if (via && via.length) return via[0];
  return ix.parentViaField.get(id) ?? null;
}

/** 祖先链（从直接父级往上，不含自己）。 */
export function ancestorsOfNode(doc: AsoarDoc, id: string, idx?: TreeIndex): SceneNode[] {
  const ix = idx ?? treeIndex(doc);
  const out: SceneNode[] = [];
  const seen = new Set<string>([id]);
  let cur = parentOf(doc, id, ix);
  let guard = 0;
  while (cur && guard++ < 128 && !seen.has(cur)) {
    const n = doc.nodes[cur];
    if (!n) break;
    out.push(n);
    seen.add(cur);
    cur = parentOf(doc, cur, ix);
  }
  return out;
}

/** 所在画板（含状态帧 / 嵌套容器上溯到 type=frame 的第一个）。 */
export function frameOfNode(doc: AsoarDoc, id: string, idx?: TreeIndex): SceneNode | null {
  const ix = idx ?? treeIndex(doc);
  const fid = ix.frameOf.get(id);
  if (fid && doc.nodes[fid]) return doc.nodes[fid];
  for (const a of ancestorsOfNode(doc, id, ix)) if (a.type === 'frame') return a;
  return null;
}

export function pageNameOfFrame(doc: AsoarDoc, frameId: string | null): string | null {
  if (!frameId) return null;
  for (const p of doc.pages ?? []) if ((p.frameIds ?? []).includes(frameId)) return p.name;
  return null;
}

/** 祖先路径（名字，根在前）；游离节点以 `·游离` 开头。批量路径请传 idx（见 parentOf 注释）。 */
export function pathOf(doc: AsoarDoc, id: string, idx?: TreeIndex): string {
  const n = doc.nodes[id];
  if (!n) return '';
  const ix = idx ?? treeIndex(doc);
  const chain = ancestorsOfNode(doc, id, ix).reverse();
  const names = [...chain.map((x) => x.name || x.id), n.name || n.id];
  const tag = !ix.frameOf.get(id) ? '·游离 / ' : '';
  return tag + names.join(' / ');
}

/** 名字短标签（同名消歧用）：`祖先名 › 本名`；给孩子补齐同级序号也行，这里只保留 2 层上下文。 */
export function shortPath(doc: AsoarDoc, id: string, depth = 1, idx?: TreeIndex): string {
  const n = doc.nodes[id];
  if (!n) return id;
  const chain = ancestorsOfNode(doc, id, idx).slice(0, depth).reverse();
  return [...chain.map((x) => x.name || x.id), n.name || n.id].join(' › ');
}

/* ------------------------------------------------------------------ */
/* 标签 / 样式解析                                                     */
/* ------------------------------------------------------------------ */

function styleNameOf(doc: AsoarDoc, styleId: string | undefined): string | undefined {
  if (!styleId) return undefined;
  const s = (doc.componentStyles ?? []).find((x) => x.id === styleId);
  return s ? s.name : undefined;
}

export function nodeTags(n: SceneNode): string[] {
  const tags: string[] = [];
  if (n.control) tags.push(`control:${n.control.kind}`);
  if (n.table) tags.push('table');
  if (n.float) tags.push('float');
  if (n.panel) tags.push('panel');
  if (n.list) tags.push('list');
  if (n.bind && n.bind.datasetId) tags.push('bind');
  if (n.isComponent) tags.push('component');
  if (n.styleId) tags.push('style');
  return tags;
}

function textSnippet(n: SceneNode, max = 80): string | undefined {
  const c = n.text?.content;
  if (c === undefined || c === null) return undefined;
  return c.length > max ? `${c.slice(0, max)}…` : c;
}

/* ------------------------------------------------------------------ */
/* find                                                                */
/* ------------------------------------------------------------------ */

const splitList = (s: string | undefined): string[] =>
  (s ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

export function findNodes(doc: AsoarDoc, q: FindQuery): FindHit[] {
  const idx = treeIndex(doc);
  const types = splitList(q.type);
  const wants = splitList(q.has);
  const ids = splitList(q.id);
  const style = (q.style ?? '').trim();
  const name = (q.name ?? '').toLowerCase();
  const prefix = (q.namePrefix ?? '').toLowerCase();
  const text = (q.text ?? '').toLowerCase();

  // frame 过滤：子树成员集合
  let scope: Set<string> | null = null;
  if (q.frame) {
    const root = doc.nodes[q.frame];
    if (!root) throw new AsrError('E_NOT_FOUND', `frame 不存在：${q.frame}`, { hint: '用 asoard inspect 拿画板 id' });
    scope = new Set<string>();
    const stack = [root.id];
    while (stack.length) {
      const id = stack.pop() as string;
      if (scope.has(id)) continue;
      scope.add(id);
      for (const c of doc.nodes[id]?.children ?? []) stack.push(c);
    }
  }

  const styleIdByName = new Map<string, string[]>();
  for (const st of doc.componentStyles ?? []) {
    const k = (st.name ?? '').toLowerCase();
    const arr = styleIdByName.get(k);
    if (arr) arr.push(st.id);
    else styleIdByName.set(k, [st.id]);
  }

  const linkCount = new Map<string, number>();
  for (const l of doc.prototype.links ?? []) {
    if (!l.sourceNodeId) continue;
    linkCount.set(l.sourceNodeId, (linkCount.get(l.sourceNodeId) ?? 0) + 1);
  }

  const hits: FindHit[] = [];
  for (const id of ids.length ? [...ids] : idx.order) {
    const n = doc.nodes[id];
    if (!n) continue;
    if (scope && !scope.has(id)) continue;
    if (types.length && !types.includes(n.type.toLowerCase())) continue;
    if (ids.length && q.id !== undefined && !ids.includes(n.id.toLowerCase())) continue;
    if (name && !(n.name ?? '').toLowerCase().includes(name)) continue;
    if (prefix && !(n.name ?? '').toLowerCase().startsWith(prefix)) continue;
    if (text) {
      const c = (n.text?.content ?? '').toLowerCase();
      if (!c.includes(text)) continue;
    }
    if (style) {
      if (style === 'none' || style === '未绑定') {
        if (n.styleId) continue;
      } else if (style.startsWith('cs_')) {
        if (n.styleId !== style) continue;
      } else {
        const byName = styleIdByName.get(style.toLowerCase());
        if (n.styleId !== style && !(byName ?? []).includes(n.styleId ?? '')) continue;
      }
    }
    if (wants.length) {
      const tags = nodeTags(n).map((t) => t.toLowerCase());
      const ok = wants.every((w) => {
        if (w === 'link' || w === 'links') return (linkCount.get(n.id) ?? 0) > 0;
        return tags.includes(w) || tags.some((t) => t.startsWith(`${w}:`));
      });
      if (!ok) continue;
    }
    if (typeof q.visible === 'boolean' && (n.visible !== false) !== q.visible) continue;

    const fid = idx.frameOf.get(id) ?? null;
    const frame = fid ? doc.nodes[fid] : null;
    const hit: FindHit = {
      id: n.id,
      type: n.type,
      name: n.name,
      path: pathOf(doc, n.id, idx),
      frameId: fid || null,
      frameName: frame?.name ?? null,
      page: pageNameOfFrame(doc, fid || null),
      x: Math.round(n.x),
      y: Math.round(n.y),
      w: Math.round(n.w),
      h: Math.round(n.h),
    };
    const snip = textSnippet(n);
    if (snip !== undefined) hit.text = snip;
    if (n.styleId) {
      hit.styleId = n.styleId;
      hit.styleName = styleNameOf(doc, n.styleId);
    }
    const tags = nodeTags(n).filter((t) => t !== 'style');
    if (tags.length) hit.tags = tags;
    const lc = linkCount.get(n.id) ?? 0;
    if (lc) hit.links = lc;
    if (n.visible === false) hit.hidden = true;
    if (n.children?.length) hit.childrenCount = n.children.length;
    hits.push(hit);
    if (q.limit === undefined && hits.length >= 50) break;
    if (q.limit && q.limit > 0 && hits.length >= q.limit) break;
  }
  return hits;
}

/* ------------------------------------------------------------------ */
/* problems / 游离节点                                                 */
/* ------------------------------------------------------------------ */

/** 全量问题清单（不再截前 8 条）：悬空连线、parentId 不一致、游离节点、悬空子引用。 */
export function docProblems(doc: AsoarDoc): string[] {
  const out: string[] = [];
  for (const l of doc.prototype.links ?? []) {
    if (!doc.nodes[l.sourceNodeId]) out.push(`悬空连线：源节点 ${l.sourceNodeId} 已删除（link ${l.id}）`);
    if (l.action === 'navigate' && (!l.targetFrameId || !doc.nodes[l.targetFrameId])) {
      out.push(`失效跳转：${doc.nodes[l.sourceNodeId]?.name ?? l.sourceNodeId} 没有目标帧（link ${l.id}）`);
    }
  }
  const info = treeLint(doc);
  if (info.parentMismatch.length) {
    const sample = info.parentMismatch.slice(0, 3).map((m) => m.name || m.id).join('、');
        out.push(`parentId 与 children 不一致：${info.parentMismatch.length} 个节点（例：${sample}）—— 以 children 为准，用 asoard fix <file> --repair 对齐`);
  }
  if (info.loose.length) {
    const sample = info.loose.slice(0, 3).map((m) => m.name || m.id).join('、');
    out.push(`游离节点：${info.loose.length} 个不在任何画板子树里（导出不渲染）：${sample}`);
  }
  for (const d of info.danglingChildren.slice(0, 3)) out.push(`悬空子引用：${d.ownerName}（${d.owner}）指向已删除的 ${d.childId}`);
  if (info.danglingChildren.length > 3) out.push(`…另有 ${info.danglingChildren.length - 3} 处悬空子引用`);
  return out;
}

export function treeLint(doc: AsoarDoc): LotusInfo {
  const idx = treeIndex(doc);
  const nodes = Object.values(doc.nodes);
  const parentMismatch: LotusInfo['parentMismatch'] = [];
  for (const n of nodes) {
    const listedBy = idx.parentViaChildren.get(n.id) ?? [];
    if (!n.parentId) {
      if (listedBy.length) parentMismatch.push({ id: n.id, name: n.name, parentId: null, listedBy });
    } else if (!listedBy.includes(n.parentId)) {
      parentMismatch.push({ id: n.id, name: n.name, parentId: n.parentId, listedBy });
    }
  }
  const danglingChildren: LotusInfo['danglingChildren'] = [];
  for (const n of nodes) {
    for (const c of n.children ?? []) if (!doc.nodes[c]) danglingChildren.push({ owner: n.id, ownerName: n.name, childId: c });
  }
  const loose: LooseNode[] = idx.looseIds.map((id) => {
    const n = doc.nodes[id];
    return { id, type: n.type, name: n.name, parentId: n.parentId ?? null, children: (n.children ?? []).length };
  });
  return {
    nodes: nodes.length,
    reachable: nodes.length - loose.length,
    loose,
    parentMismatch,
    danglingChildren,
  };
}

/* ------------------------------------------------------------------ */
/* node detail                                                         */
/* ------------------------------------------------------------------ */

export function linkSummary(doc: AsoarDoc, l: PrototypeLink): string {
  const nm = (id: string | undefined): string => (id ? doc.nodes[id]?.name ?? id : '—');
  const parts: string[] = [l.trigger ?? 'click', l.action];
  if (l.action === 'navigate') parts.push(`→ ${nm(l.targetFrameId)}`);
  if (l.action === 'openmodal' || l.action === 'switchmodal') parts.push(`→ ${nm(l.modal?.frameId)}`);
  if (l.action === 'float.open' || l.action === 'float.close' || l.action === 'float.toggle') parts.push(`→ ${nm(l.float?.nodeId)}`);
  if (l.action === 'show' || l.action === 'hide' || l.action === 'toggle') parts.push(`→ ${nm(l.showhide?.nodeId)}`);
  if (l.action === 'settext') parts.push(`→ ${nm(l.settext?.nodeId)}「${(l.settext?.text ?? '').slice(0, 20)}」`);
  if (l.action === 'setstate') parts.push(`→ 面板 ${nm(l.panelState?.panelId)}`);
  if (l.action === 'setvar') parts.push(`${l.setvar?.name} = ${l.setvar?.value}`);
  if (l.action === 'url') parts.push(l.url ?? '');
  if (l.tableAction) parts.push(`表格动作「${l.tableAction}」`);
  if (l.then?.length) parts.push(`然后 ${l.then.map((s) => s.action).join('→')}`);
  return parts.join(' ');
}

/** 一步动作点名的节点（目标类字段）。 */
function stepTarget(s: PrototypeStep): string {
  return (
    s.showhide?.nodeId ??
    s.settext?.nodeId ??
    s.float?.nodeId ??
    s.transform?.nodeId ??
    s.list?.listId ??
    s.panelState?.panelId ??
    s.variant?.groupId ??
    s.targetFrameId ??
    ''
  );
}

/** 连线里「点到这个节点」的地方（目标类字段）。 */
function linksTouching(doc: AsoarDoc, id: string): Array<{ id: string; summary: string }> {
  const out: Array<{ id: string; summary: string }> = [];
  for (const l of doc.prototype.links ?? []) {
    const steps: PrototypeStep[] = [l, ...(l.then ?? [])];
    let touch = false;
    for (const s of steps) if (stepTarget(s) === id) touch = true;
    if (l.modal?.frameId === id) touch = true;
    if (touch && l.sourceNodeId !== id) out.push({ id: l.id, summary: `被 ${doc.nodes[l.sourceNodeId]?.name ?? l.sourceNodeId} 的 ${l.action} 引用` });
  }
  return out;
}

export function nodeDetail(doc: AsoarDoc, ref: string): Record<string, unknown> {
  let n = doc.nodes[ref];
  const idx0 = treeIndex(doc);
  if (!n) {
    const key = ref.trim().toLowerCase();
    const cands = Object.values(doc.nodes).filter((x) => (x.name ?? '').toLowerCase() === key);
    if (cands.length === 1) n = cands[0];
    else if (cands.length > 1) {
      throw new AsrError('E_VALIDATE', `名字「${ref}」对应 ${cands.length} 个节点，请用 id`, {
        candidates: cands.slice(0, 8).map((c) => `${c.id}（${pathOf(doc, c.id, idx0)}）`),
      });
    } else {
      const near = Object.values(doc.nodes)
        .filter((x) => (x.name ?? '').toLowerCase().includes(key) && key.length >= 2)
        .slice(0, 5)
        .map((x) => `${x.id}（${x.name}）`);
      throw new AsrError('E_NOT_FOUND', `节点不存在：${ref || '(空)'}`, { candidates: near, hint: '用 asoard find 找 id' });
    }
  }
  const id = n.id;
  const idx = idx0;
  const fid = idx.frameOf.get(id) ?? null;
  const out: Record<string, unknown> = {
    id,
    type: n.type,
    name: n.name,
    path: pathOf(doc, id, idx),
    page: pageNameOfFrame(doc, fid || null),
    frame: fid ? { id: fid, name: doc.nodes[fid]?.name } : null,
    x: Math.round(n.x),
    y: Math.round(n.y),
    w: Math.round(n.w),
    h: Math.round(n.h),
  };
  if (n.rotation) out.rotation = n.rotation;
  if (n.opacity !== 1) out.opacity = n.opacity;
  if (n.visible === false) out.visible = false;
  if (n.locked) out.locked = true;
  if (n.radius) out.radius = n.radius;
  if (n.shadow && n.shadow !== 'none') out.shadow = n.shadow;
  if (n.fill !== null && n.fill !== undefined) out.fill = n.fill;
  if (n.stroke) out.stroke = n.stroke;
  if (n.points?.length) out.points = n.points;
  if (n.styleId) {
    const st = (doc.componentStyles ?? []).find((s) => s.id === n.styleId);
    out.style = { id: n.styleId, name: st?.name ?? null, category: st?.category ?? null };
  }
  if (n.presetId) out.presetId = n.presetId;
  if (n.styleCat) out.styleCat = n.styleCat;
  if (n.isComponent) out.isComponent = true;
  if (n.instanceOf) out.instanceOf = n.instanceOf;
  if (n.sizing && Object.keys(n.sizing).length) out.sizing = n.sizing;
  if (n.text) out.text = n.text;
  if (n.image) out.image = n.image;
  if (n.control) out.control = n.control;
  if (n.table) {
    const t = n.table;
    const rows = t.cells.length;
    out.table = {
      cols: t.cols.length,
      rows: t.header ? rows - 1 : rows,
      header: t.header,
      rowh: t.rowh,
      zebra: t.zebra,
      themeId: t.themeId,
      datasetId: t.datasetId ?? null,
      fields: t.fieldMap ?? null,
      pageSize: t.pageSize ?? 0,
      pager: !!t.pager,
      styled: !!t.styleTheme,
      colDefs: t.cols.map((c, i) => ({
        c: i,
        w: c.w,
        fmt: c.format ?? 'text',
        ...(c.align !== 'left' ? { align: c.align } : {}),
        ...(c.lock && c.lock !== 'none' ? { lock: c.lock } : {}),
        ...(c.rules?.length ? { rules: c.rules.length } : {}),
        ...(c.actions?.length ? { actions: c.actions.map((a) => a.name) } : {}),
      })),
    };
  }
  if (isFloat(n)) out.float = resolveFloatSpec(n.float);
  if (n.panel) {
    out.panel = {
      states: n.panel.states.map((s, i) => ({ id: s.id, name: s.name, active: i === n.panel?.activeIndex })),
      activeIndex: n.panel.activeIndex,
      fit: n.panel.fit,
      scroll: n.panel.scroll,
    };
  }
  if (n.list) out.list = n.list;
  if (n.bind) out.bind = n.bind;
  if (n.stateKind) out.stateKind = n.stateKind;
  if (n.stateOf) out.stateOf = n.stateOf;
  if (n.scroll) out.scroll = n.scroll;
  if (n.pin) out.pin = n.pin;
  if (n.children?.length) {
    out.children = n.children.map((c) => doc.nodes[c]?.name ?? c);
    out.childrenIds = n.children;
  }
  out.chain = ancestorsOfNode(doc, id, idx)
    .reverse()
    .map((a) => ({ id: a.id, name: a.name, type: a.type }));
  const linksOut = (doc.prototype.links ?? []).filter((l) => l.sourceNodeId === id);
  if (linksOut.length) out.linksOut = linksOut.map((l) => ({ id: l.id, summary: linkSummary(doc, l) }));
  const linksIn = linksTouching(doc, id);
  if (linksIn.length) out.linksIn = linksIn;
  out.subtree = countSubtree(doc, id);
  return out;
}

export function countSubtree(doc: AsoarDoc, id: string): number {
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop() as string;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const c of doc.nodes[cur]?.children ?? []) stack.push(c);
  }
  return seen.size;
}