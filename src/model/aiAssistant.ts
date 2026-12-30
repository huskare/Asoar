/**
 * 第二十四轮：编辑器内 AI 助手——作用范围、上下文、提示词、回包解析与会话状态。
 *
 * 面板（AIPanel）只管渲染；真正的「把一句话变成变更计划」在这里：
 * 收集范围内节点摘要 → 拼系统提示词 → 调模型 → 解析 JSON → 交给 aiPlan 沙箱预演。
 */
import type { AsoarDoc, NodeId, SceneNode } from './types';
import type { EditorStore } from './store';
import { descendantsOf, frameOf, type Bounds } from './geometry';
import { PRESETS } from './presets';
import { TABLE_THEMES } from './tableThemes';
import { aiChat, aiConfigured, type ChatMessage } from './aiClient';
import type { AIConfig } from './settings';
import type { Op } from '../cli/core/ops';
import {
  applyPlanToStore,
  glyphOf,
  nodeNameOf,
  nodeTitleOf,
  planFromOps,
  typeLabelOf,
  undoPlanOnStore,
  type AIPlan,
} from './aiPlan';

/* ------------------------------------------------------------------ */
/* 作用范围                                                             */
/* ------------------------------------------------------------------ */

export type AIScopeKind = 'selection' | 'region' | 'frame' | 'page';

export interface AIScope {
  kind: AIScopeKind;
  /** region：画布世界坐标里的框（虚线框位置） */
  rect?: Bounds;
  /** region：框内顶层对象 id */
  ids?: NodeId[];
  /** frame：指定画板 id；省略 = 当前画板 */
  frameId?: NodeId;
  /** page：指定页面 id；省略 = 当前页面 */
  pageId?: string;
}

export interface ResolvedScope {
  kind: AIScopeKind;
  /** true = 用户没显式指定，按当前选区/画板/页面自动推断 */
  auto: boolean;
  /** chip 标题，如「表格 · 持仓列表」 */
  label: string;
  /** chip 前缀小图标字形 */
  glyph: string;
  /** chip 下方一行说明 */
  sub: string;
  /** 范围内顶层对象 id（已去重、过滤不存在） */
  roots: NodeId[];
  /** 主画板 id（区域/多选跨画板时为第一个） */
  frameId: NodeId | null;
  /** 范围内全部节点（含子孙） */
  nodes: SceneNode[];
  /** 画板数量（区域/选区跨画板时 > 1） */
  frameCount: number;
}

const clipText = (s: string, n = 20): string => (s.length > n ? `${s.slice(0, n)}…` : s);

function uniqueExisting(doc: AsoarDoc, ids: Array<NodeId | null | undefined>): NodeId[] {
  const out: NodeId[] = [];
  for (const id of ids) {
    if (!id || !doc.nodes[id] || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/** 把 store 上的选区 / 显式范围 / 框选区域归一成「这次要改哪些对象」。 */
export function resolveAIScope(store: EditorStore): ResolvedScope {
  const doc = store.doc;
  const explicit = store.aiScope;
  const auto = !explicit;
  let kind: AIScopeKind;
  if (explicit) kind = explicit.kind;
  else if (store.selection.length) kind = 'selection';
  else if (store.activeFrame()) kind = 'frame';
  else kind = 'page';

  // 选区空了就自动回落到当前画板 / 页面
  if (kind === 'selection' && store.selection.length === 0) {
    kind = store.activeFrame() ? 'frame' : 'page';
  }

  let roots: NodeId[] = [];
  let rect: Bounds | undefined;

  if (kind === 'selection' && store.selection.length) {
    roots = uniqueExisting(doc, store.selection.map((id) => store.outermostId(id)));
  } else if (kind === 'region') {
    rect = explicit?.rect ?? store.aiRegion?.rect;
    roots = uniqueExisting(doc, explicit?.ids ?? store.aiRegion?.ids ?? []);
  } else if (kind === 'frame') {
    const fid = explicit?.kind === 'frame' && explicit.frameId ? explicit.frameId : store.activeFrame()?.id;
    const f = fid ? doc.nodes[fid] : undefined;
    if (f && f.type === 'frame') roots = [f.id];
    else kind = 'page';
  }
  if (kind === 'page') {
    const pid = explicit?.kind === 'page' && explicit.pageId ? explicit.pageId : store.activePage().id;
    const page = doc.pages.find((p) => p.id === pid) ?? store.activePage();
    roots = uniqueExisting(doc, page.frameIds);
  }
  if ((kind === 'selection' || kind === 'region') && roots.length === 0) {
    // 兜底：范围里没东西了 → 用当前画板
    const f = store.activeFrame();
    if (f) {
      kind = 'frame';
      roots = [f.id];
      rect = undefined;
    } else {
      kind = 'page';
      roots = uniqueExisting(doc, store.activePage().frameIds);
      rect = undefined;
    }
  }

  const nodes: SceneNode[] = [];
  for (const r of roots) {
    const n = doc.nodes[r];
    if (!n) continue;
    nodes.push(n, ...descendantsOf(doc, r));
  }

  const frames = new Set<NodeId>();
  for (const id of roots) {
    const f = frameOf(doc, id);
    if (f) frames.add(f.id);
  }
  const frameId = [...frames][0] ?? store.activeFrame()?.id ?? null;
  const first = roots[0] ? doc.nodes[roots[0]] : undefined;

  let glyph = '◇';
  let label = '';
  let sub = '';

  if (kind === 'selection') {
    if (roots.length === 1 && first) {
      glyph = glyphOf(first);
      label = `${typeLabelOf(doc, first)} · ${clipText(nodeNameOf(doc, first), 14)}`;
    } else {
      glyph = first ? glyphOf(first) : '◇';
      label = `${roots.length} 个对象`;
    }
    const fname = frameId ? doc.nodes[frameId]?.name ?? '' : '';
    sub = `选区 · ${nodes.length} 个节点${fname ? ` · 画板「${fname}」` : ''}`;
  } else if (kind === 'region') {
    glyph = '✦';
    const fm = frames.size ? doc.nodes[[...frames][0]]?.name ?? '' : '';
    label = `区域 · ${roots.length} 个对象`;
    sub = `框选范围 ${rect ? `${Math.round(rect.w)}×${Math.round(rect.h)}` : ''}${fm ? ` · 画板「${fm}」` : ''}`;
  } else if (kind === 'frame') {
    const f = frameId ? doc.nodes[frameId] : undefined;
    glyph = '▣';
    label = `画板 · ${clipText(f?.name ?? '未命名', 14)}`;
    sub = f ? `${Math.round(f.w)}×${Math.round(f.h)} · ${descendantsOf(doc, f.id).length} 个对象` : '当前没有画板';
  } else {
    const page = store.activePage();
    glyph = '▤';
    label = `页面 · ${clipText(page.name, 14)}`;
    sub = `${roots.length} 个画板 · ${nodes.length} 个对象`;
  }

  return { kind, auto, label, glyph, sub, roots, frameId, nodes, frameCount: frames.size };
}

/* ------------------------------------------------------------------ */
/* 上下文：只发范围内的节点摘要（不整份工程）                              */
/* ------------------------------------------------------------------ */

function nodeBrief(doc: AsoarDoc, n: SceneNode): string {
  const bits: string[] = [
    `[${n.type}]「${clipText(nodeNameOf(doc, n), 24)}」 id=${n.id}`,
    `${Math.round(n.x)},${Math.round(n.y)} ${Math.round(n.w)}×${Math.round(n.h)}`,
  ];
  if (typeof n.fill === 'string' && n.fill !== '#FFFFFF' && n.fill !== '#FFFFFF00') bits.push(`fill=${n.fill}`);
  if (n.type === 'text' && n.text) {
    bits.push(
      `文案=「${clipText(n.text.content, 48)}」 字号=${n.text.fontSize} 色=${n.text.color} 对齐=${n.text.align}` +
        (n.text.fontWeight >= 600 ? ` 字重=${n.text.fontWeight}` : '') +
        (n.text.italic ? ' 斜体' : ''),
    );
  }
  if (n.control) {
    const c = n.control as unknown as Record<string, unknown>;
    const parts: string[] = [`kind=${String(c.kind ?? '')}`, `name=${String(c.name ?? '')}`];
    for (const k of [
      'label', 'placeholder', 'value', 'variant', 'size', 'widthMode', 'pill', 'radius', 'icon', 'iconPos', 'iconOnly',
      'loading', 'selected', 'disabled', 'required', 'readonly', 'submit', 'btnGroup', 'direction', 'labelGap',
      'min', 'max', 'step', 'minLen', 'maxLen', 'decimals', 'onLabel', 'offLabel', 'showValue', 'inputType',
    ]) {
      const v = c[k];
      if (v === undefined || v === null || v === '' || v === false) continue;
      parts.push(`${k}=${String(v)}`);
    }
    if (Array.isArray(c.options) && c.options.length) {
      const opts = (c.options as Array<{ value: string; label: string }>).map((o) => `${o.value}:${o.label}`).join('|');
      parts.push(`options=[${opts}]`);
    }
    bits.push(`控件{${parts.join(' ')}}`);
  }
  if (n.table) {
    const t = n.table;
    const rows = Math.max(0, t.cells.length - (t.header ? 1 : 0));
    const cols = t.cols
      .map((c, i) => {
        const flags: string[] = [`w=${Math.round(c.w)}`];
        if (c.format && c.format !== 'text') flags.push(`fmt=${c.format}`);
        if (c.lock && c.lock !== 'none') flags.push(`lock=${c.lock}`);
        if (c.align !== 'left') flags.push(`align=${c.align}`);
        if (c.bold) flags.push('bold');
        if (c.numeric) flags.push('numeric');
        return `C${i + 1}(${flags.join(',')})`;
      })
      .join(' ');
    const headers = t.header
      ? (t.cells[0] ?? []).map((cid) => `「${doc.nodes[cid]?.text?.content ?? ''}」id=${cid}`).join(' ')
      : '无表头';
    bits.push(
      `表格{cols=${t.cols.length} rows=${rows} rowh=${t.rowh} theme=${t.themeId} zebra=${t.zebra}` +
        (t.datasetId ? ` dataset=${t.datasetId}` : '') +
        ` 表头=${headers} 列=${cols}}`,
    );
  }
  if (n.type === 'frame' && n.page) bits.push('网页页面模式');
  return bits.join(' ');
}

function outlineOf(doc: AsoarDoc, roots: NodeId[], maxDepth = 3, maxLines = 110): string {
  const lines: string[] = [];
  let hidden = 0;
  const walk = (id: NodeId, depth: number): void => {
    const n = doc.nodes[id];
    if (!n) return;
    if (lines.length >= maxLines) {
      hidden += 1;
      return;
    }
    lines.push(`${'  '.repeat(depth)}- ${nodeBrief(doc, n)}`);
    // 表格内部几十个单元格不逐个列出（表头 text id 已在表格摘要里）；控件组内部层要列（改文案/子层要用 id）。
    if (n.table) return;
    if (depth >= maxDepth) {
      hidden += (n.children?.length ?? 0);
      return;
    }
    for (const cid of n.children ?? []) walk(cid, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  if (!lines.length) return '（无对象）';
  if (hidden > 0) lines.push(`…（还有约 ${hidden} 个更深的子层未列出；可框选局部缩小范围）`);
  return lines.join('\n');
}

function datasetLines(doc: AsoarDoc): string {
  const dss = doc.datasets ?? [];
  if (!dss.length) return '【数据集】无';
  return (
    '【数据集】' +
    dss
      .slice(0, 8)
      .map((d) => {
        const sample = d.rows
          .slice(0, 2)
          .map((r) => r.join('|'))
          .join(' ; ');
        return `${d.name} id=${d.id} 字段=[${d.fields.map((f) => `${f.label}(${f.key})`).join(', ')}] ${d.rows.length} 行${sample ? ` 例: ${clipText(sample, 90)}` : ''}`;
      })
      .join('；')
  );
}

/** 发给模型的「本次上下文」：只含范围 / 画板清单 / 范围内对象树 / 数据集清单。 */
export function buildScopeContext(store: EditorStore, scope: ResolvedScope): string {
  const doc = store.doc;
  const page = store.activePage();
  const pf = store.pageFrames();
  const frame = scope.frameId ? doc.nodes[scope.frameId] : store.activeFrame();
  const frameInfo = frame ? `${frame.name}（${Math.round(frame.w)}×${Math.round(frame.h)}，id=${frame.id}）` : '无';
  const kindZh =
    scope.kind === 'selection' ? '选区' : scope.kind === 'region' ? '框选区域' : scope.kind === 'frame' ? '画板' : '页面';
  const lines: string[] = [
    `【文档】${doc.name}`,
    `【页面】${page.name}（id=${page.id}）｜当前画板：${frameInfo}`,
    `【画板一览】${pf.length ? pf.map((f) => `${f.name}[id=${f.id}] ${Math.round(f.w)}×${Math.round(f.h)}`).join('；') : '（无）'}`,
    `【范围】${scope.label}（${kindZh}${scope.auto ? '，自动推断' : ''}；${scope.roots.length} 个顶层对象 / ${scope.nodes.length} 个节点）`,
    '【范围内对象树】（缩进=父子；id 就是 op 里的 node / table 参数；坐标是画布绝对坐标）',
    outlineOf(doc, scope.roots),
    datasetLines(doc),
  ];
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* 系统提示词                                                           */
/* ------------------------------------------------------------------ */

export function buildAiSystemPrompt(): string {
  const presetIds = PRESETS.map((p) => `${p.id}=${p.name}`).join('、');
  const themeIds = TABLE_THEMES.map((t) => `${t.id}=${t.name}`).join('、');
  return [
    '你是 Asoar 原型编辑器里的 AI 修改助手。用户已选定一块内容并说一句话，你要把它翻译成 Asoar 的 op 列表；',
    '系统会在文档副本上预演这些 ops 并生成变更计划，用户点「应用」后才生效。',
    '',
    '## 输出格式（必须严格）',
    '只输出一个 JSON 对象，不要 Markdown 代码块、不要任何多余文字：',
    '{"reply":"给用户看的中文说明，60 字以内","ops":[{...}]}',
    '- reply 说清你打算改什么；无法完成时 ops 给 [] 并在 reply 说明原因。',
    '- ops 按顺序执行；每条是对象，op 字段是操作名。',
    '- 句柄：$0 / $3 引用本批第 n 个 op（从 0 起）的产出 id；$n.ids.0 取多产出的第 0 个。只能引用更早的 op。',
    '',
    '## 可用 ops（本轮范围：表格 / 按钮 / 表单控件 / 文字图元 / 画板页面）',
    '- node.update {node, patch:{name?,x?,y?,w?,h?,fill?,radius?,opacity?,visible?,stroke?:{color,width},shadow?,locked?}} —— 改图元属性；patch 浅合并（不要用它改 text/control/table）。',
    '- text.set {node, text?, size?, color?, align?:left|center|right, lineHeight?, autoH?} —— 改已有文本的文案/字号/颜色/对齐。',
    '- node.add {frame, type:rect|ellipse|line|text, x,y,w,h, fill?, radius?, name?, text?, size?} —— 新建图元；x/y 相对画板左上角。',
    '- node.delete {node}；node.move {node, dir:front|back|forward|backward}。',
    '- frame.add {name,w,h,bg?}；frame.resize {frame,w,h}；frame.rename {frame,name}；frame.clone {from,name?}。',
    '- preset.insert {preset, frame, at:[x,y], patch?:{text?,name?}} —— 插入预设组件；常用 preset：' + presetIds + '。',
    '- control.set {node, patch:{label?,placeholder?,required?,disabled?,readonly?,value?,inputType?,options?:[{value,label}],variant?,size?,radius?,pill?,widthMode?,icon?,iconPos?,iconOnly?,loading?,selected?,submit?,btnGroup?,labelGap?,onLabel?,offLabel?,min?,max?,step?,minLen?,maxLen?,decimals?}} —— 改单个控件 / 按钮。',
    '- control.batch {frame, kind?, patch:{…同上字段（不含 options）}} —— 批量改同一画板里的控件。',
    '- table.theme {table, theme} —— 换整表主题（只改外观）。可选：' + themeIds + '。',
    '- table.option {table, rowh?, fontSize?, headerFontSize?, header?, zebra?, headerCol?}。',
    '- table.column {table, columns:[{col, w?, align?, format?:text|status|action|amount|date, color?, bg?, bold?, numeric?, lock?:none|left|right, rules?:[{values:[…],color,bold?,dot?}], actions?:[{name,color}], amount?:{thousand?,decimals?}, dateFormat?}]} —— col 从 0 起（C1 = 第 0 列）；可只配一行，也可 columns 批量。',
    '- table.coladd {table, index?}；table.coldel {table, index}；table.move {table, from, to}；table.autofit {table}。',
    '- dataset.import {name, tsv} + table.bind {table, dataset, cols?, fields?, pageSize?} —— 仅用于「新增一张带数据的表格」（必须 preset.insert(table) → dataset.import → table.bind）。',
    '',
    '## 硬性规则',
    '1. 只能用【上下文】里出现过的节点 id，禁止编造 id；改哪个对象就改它的 id。',
    '2. 坐标系：node.update / text.set 的 x/y 是画布绝对坐标；node.add 的 x/y 与 preset.insert 的 at 相对画板左上角。',
    '3. 表格只能走 table.* 或 preset.insert(table)+dataset.import+table.bind；禁止手写表格字段、禁止在表格外补假列。',
    '4. 按钮/控件外观用 control.set / control.batch（variant/size/pill/radius/widthMode/icon/label 等）；不要用 rect 冒充控件。',
    '5. 本轮不要加交互（link.*）、不要改已有数据集单元格、不要动作用范围以外的对象、不要删除画板。',
    '6. 颜色用 #RRGGBB；尺寸/位置给具体数值（像素），值取 4 的倍数更好看。',
    '7. 只改变用户要求的部分，保留其它字段；不要顺手重排或重命名无关对象。',
    '8. 用户说「这个 / 它 / 选中的」指【范围】里的对象；范围是区域时指区域里的所有对象。',
    '9. 保持对象标题/名称不变，除非用户明确要改名。',
    '10. 语气简洁；不要输出解释性前缀。',
  ].join('\n');
}

/* ------------------------------------------------------------------ */
/* 回包解析                                                             */
/* ------------------------------------------------------------------ */

export interface ParsedAiReply {
  reply: string;
  ops: Op[];
}

/** 从模型回包里挖出 {"reply","ops"}；不是 JSON 就把整段当普通回复（ops 为空）。 */
export function parseAiOutput(raw: string): ParsedAiReply {
  const text = raw.trim();
  const tryJson = (s: string): ParsedAiReply | null => {
    try {
      const j = JSON.parse(s) as { reply?: unknown; ops?: unknown; message?: unknown };
      if (!j || typeof j !== 'object') return null;
      const hasOps = Array.isArray(j.ops);
      const hasReply = typeof j.reply === 'string' || typeof j.message === 'string';
      if (!hasOps && !hasReply) return null;
      const ops = hasOps ? ((j.ops as unknown[]).filter((o) => o && typeof o === 'object') as Op[]) : [];
      const reply =
        typeof j.reply === 'string' ? j.reply : typeof j.message === 'string' ? j.message : '';
      return { reply, ops };
    } catch {
      return null;
    }
  };
  const direct = tryJson(text);
  if (direct) return direct;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced) {
    const p = tryJson(fenced[1].trim());
    if (p) return p;
  }
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s >= 0 && e > s) {
    const p = tryJson(text.slice(s, e + 1));
    if (p) return p;
  }
  return { reply: text.slice(0, 600), ops: [] };
}

/* ------------------------------------------------------------------ */
/* 会话状态（模块级，不依赖 React；面板卸载/切页签后仍在）                    */
/* ------------------------------------------------------------------ */

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  plan?: AIPlan | null;
  error?: string;
  at: number;
}

export interface AiSessionState {
  docId: string;
  messages: AiMessage[];
  busy: boolean;
}

let aiState: AiSessionState = { docId: '', messages: [], busy: false };
const aiListeners = new Set<() => void>();

function emitAi(): void {
  for (const l of aiListeners) l();
}

export function subscribeAi(fn: () => void): () => void {
  aiListeners.add(fn);
  return () => aiListeners.delete(fn);
}

export function getAiState(): AiSessionState {
  return aiState;
}

function setAiState(patch: Partial<AiSessionState>): void {
  aiState = { ...aiState, ...patch };
  emitAi();
}

/** 换文档时清空对话（同一个 docId 不清）。 */
export function bindAiDoc(docId: string): void {
  if (aiState.docId === docId) return;
  aiState = { docId, messages: [], busy: false };
  emitAi();
}

/** 清空当前对话（面板「新对话」）。 */
export function resetAiChat(): void {
  aiState = { ...aiState, messages: [], busy: false };
  emitAi();
}

const mid = (): string => `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function updatePlan(msgId: string, patch: Partial<AIPlan>): void {
  setAiState({
    messages: aiState.messages.map((m) => (m.id === msgId && m.plan ? { ...m, plan: { ...m.plan, ...patch } } : m)),
  });
}

/** 发一句话：收范围 → 拼上下文 → 调模型 → 解析 → 生成变更计划（不写文档）。 */
export async function aiSend(store: EditorStore, input: string, cfg: AIConfig): Promise<void> {
  const text = input.trim();
  if (!text || aiState.busy) return;
  if (!aiConfigured(cfg)) {
    setAiState({
      messages: [
        ...aiState.messages,
        { id: mid(), role: 'assistant', text: '', error: '还没连接模型：先到「设置 → AI 服务」填 Base URL / API Key / 模型名', at: Date.now() },
      ],
    });
    return;
  }
  bindAiDoc(store.doc.id);
  const userMsg: AiMessage = { id: mid(), role: 'user', text, at: Date.now() };
  setAiState({ messages: [...aiState.messages, userMsg], busy: true });
  try {
    const scope = resolveAIScope(store);
    const context = buildScopeContext(store, scope);
    const history = aiState.messages
      .slice(-8)
      .filter((m) => m.id !== userMsg.id && (m.role === 'user' || m.role === 'assistant') && (m.text || m.error))
      .slice(-6)
      .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${clipText(m.text || m.error || '', 200)}`);
    const prompt = [
      context,
      '',
      '【历史对话】',
      history.length ? history.join('\n') : '（无）',
      '',
      '【本次指令】',
      text,
    ].join('\n');
    const messages: ChatMessage[] = [
      { role: 'system', content: buildAiSystemPrompt() },
      { role: 'user', content: prompt },
    ];
    const res = await aiChat(cfg, messages, { timeoutMs: 90_000 });
    if (!res.ok) {
      setAiState({
        busy: false,
        messages: [...aiState.messages, { id: mid(), role: 'assistant', text: '', error: res.error, at: Date.now() }],
      });
      return;
    }
    const parsed = parseAiOutput(res.content);
    if (!parsed.ops.length) {
      setAiState({
        busy: false,
        messages: [
          ...aiState.messages,
          {
            id: mid(),
            role: 'assistant',
            text: parsed.reply || '（模型没有返回内容，换个说法再试试）',
            at: Date.now(),
          },
        ],
      });
      return;
    }
    const plan = planFromOps(store.doc, parsed.ops, parsed.reply);
    const msg: AiMessage = {
      id: mid(),
      role: 'assistant',
      text: plan.reply || (plan.status === 'invalid' ? '这个改法没通过校验' : `已生成 ${plan.count || plan.ops.length} 处改动`),
      plan,
      at: Date.now(),
    };
    setAiState({ busy: false, messages: [...aiState.messages, msg] });
  } catch (err) {
    setAiState({
      busy: false,
      messages: [
        ...aiState.messages,
        { id: mid(), role: 'assistant', text: '', error: err instanceof Error ? err.message : String(err), at: Date.now() },
      ],
    });
  }
}

/** 应用某个消息里的变更计划（单事务 / 单撤销记录）。 */
export function aiApply(store: EditorStore, msgId: string): { ok: boolean; error?: string } {
  const msg = aiState.messages.find((m) => m.id === msgId);
  const plan = msg?.plan;
  if (!plan) return { ok: false, error: '找不到这次变更' };
  if (plan.status !== 'pending') return { ok: false, error: '这次变更已经处理过了' };
  const out = applyPlanToStore(store, plan);
  updatePlan(msgId, out.plan);
  return { ok: out.ok, error: out.error };
}

/** 放弃变更计划（只改卡片状态，不动文档）。 */
export function aiDiscard(msgId: string): void {
  updatePlan(msgId, { status: 'discarded' });
}

/** 撤销已应用的变更（撤销栈顶就是这条 AI 事务时）。 */
export function aiUndo(store: EditorStore, msgId: string): { ok: boolean; error?: string } {
  const msg = aiState.messages.find((m) => m.id === msgId);
  const plan = msg?.plan;
  if (!plan) return { ok: false, error: '找不到这次变更' };
  const out = undoPlanOnStore(store, plan);
  if (out.ok) updatePlan(msgId, { status: 'undone' });
  return out;
}

/** 把对象标题列表压缩成「只改这 2 个对象」的说明。 */
export function targetsSummary(plan: AIPlan): string {
  const t = plan.targets;
  if (!t.length) return '';
  if (t.length <= 2) return `只改这 ${t.length} 个对象：${t.join('、')}`;
  return `只改这 ${t.length} 个对象：${t.slice(0, 2).join('、')} 等`;
}

/** 给计划卡做对象标题用（面板里按对象分组显示）。 */
export function planGroupTitle(title: string): string {
  return title;
}

export { nodeTitleOf };