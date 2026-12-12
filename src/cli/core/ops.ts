import type { PrototypeLink, NodeType, SceneNode } from '../../model/types';
import { findPreset } from '../../model/presets';
import { datasetById } from '../../model/dataset';
import type { Session } from './session';
import { AsrError } from './errors';

export type Op = Record<string, unknown>;

export interface OpResult {
  id?: string;
  ids?: string[];
  note: string;
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

type Handles = Map<string, OpResult>;

function deref(handles: Handles, v: unknown): string {
  const raw = str(v);
  if (!raw) return '';
  const m = /^\$(\d+)(?:\.(id|ids\.(\d+)))?$/.exec(raw);
  if (!m) return raw;
  const hit = handles.get(`$${m[1]}`);
  if (!hit) throw new AsrError('E_NOT_FOUND', `引用的句柄不存在：${raw}`, { hint: '句柄只能指向本批更早的 op' });
  if (m[2] === 'id') return hit.id ?? '';
  if (m[2]?.startsWith('ids')) return hit.ids?.[Number(m[3])] ?? '';
  return hit.id ?? hit.ids?.[0] ?? '';
}

function nodeOf(s: Session, r: string, expect?: NodeType): SceneNode {
  const n = s.doc.nodes[r];
  if (!n) {
    const near = Object.values(s.doc.nodes)
      .filter((x) => x.name?.includes(r))
      .slice(0, 3)
      .map((x) => `${x.id}(${x.name})`);
    throw new AsrError('E_NOT_FOUND', `节点不存在：${r || '(空)'}`, { candidates: near, hint: '先用 asr_inspect 看大纲拿 id' });
  }
  if (expect && n.type !== expect) {
    throw new AsrError('E_VALIDATE', `节点 ${r} 是 ${n.type}，这里需要 ${expect}`, { hint: '检查是否拿组 id 当帧用' });
  }
  return n;
}

function bounds(op: Op, base?: { x: number; y: number }): { x: number; y: number; w: number; h: number } {
  const w = num(op.w, 120);
  const h = num(op.h, 44);
  if (w <= 0 || h <= 0 || w > 4000 || h > 4000) {
    throw new AsrError('E_BAD_BOUNDS', `尺寸不合法：${w}×${h}`, { hint: '合法区间 1–4000' });
  }
  return { x: num(op.x, 0) + (base?.x ?? 0), y: num(op.y, 0) + (base?.y ?? 0), w, h };
}

function firstText(s: Session, root: SceneNode): SceneNode | null {
  const stack: SceneNode[] = [root];
  while (stack.length) {
    const n = stack.shift()!;
    if (n.type === 'text') return n;
    for (const c of n.children ?? []) {
      const cn = s.doc.nodes[c];
      if (cn) stack.push(cn);
    }
  }
  return null;
}

function applyPresetPatch(s: Session, root: SceneNode, patch: Op | undefined): void {
  if (!patch) return;
  if (typeof patch.text === 'string') {
    const t = firstText(s, root);
    if (t) s.store.updateText(t.id, { content: patch.text });
  }
  if (typeof patch.fill === 'string') s.store.updateNode(root.id, { fill: patch.fill }, '改预设底色');
  if (typeof patch.name === 'string') s.store.renameNode(root.id, patch.name);
}

function applyBind(s: Session, nodeId: string, spec: unknown, handles: Handles): void {
  if (!spec || typeof spec !== 'object') return;
  const b = spec as { dataset?: string; datasetId?: string; row?: number; field?: string };
  const raw = deref(handles, str(b.dataset ?? b.datasetId));
  let dsId = '';
  if (raw) {
    const ds = datasetById(s.doc, raw) ?? (s.doc.datasets ?? []).find((d) => d.name === raw) ?? null;
    if (!ds) throw new AsrError('E_NOT_FOUND', `数据集不存在：${raw}`, { hint: 'asr_dataset list 看已有数据集' });
    dsId = ds.id;
  }
  s.store.updateNode(
    nodeId,
    { bind: { ...(dsId ? { datasetId: dsId } : {}), row: num(b.row, 0), ...(b.field ? { field: String(b.field) } : {}) } },
    '绑定数据',
  );
}

export function runOp(s: Session, op: Op, handles: Handles): OpResult {
  const kind = str(op.op);
  const store = s.store;
  switch (kind) {
    case 'frame.add': {
      let frames = store.pageFrames();
      // 新建的空白文档自带一个空「画板 1」：第一次加画板时把它清掉，避免导出停在一张白板上。
      if (frames.length === 1 && frames[0].name === '画板 1' && (frames[0].children?.length ?? 0) === 0) {
        store.setSelection([frames[0].id]);
        store.deleteSelection();
        frames = store.pageFrames();
      }
      const w = num(op.w, 390);
      const h = num(op.h, 844);
      const x = num(op.x, frames.length ? Math.max(...frames.map((f) => f.x + f.w)) + 48 : 0);
      const y = num(op.y, 0);
      const f = store.addFrame({ x, y, w, h }, str(op.name) || `画板 ${frames.length + 1}`);
      if (typeof op.bg === 'string') store.updateNode(f.id, { fill: op.bg }, '设置画板底色');
      if (!s.doc.prototype.startFrameId || !s.doc.nodes[s.doc.prototype.startFrameId]) {
        s.doc.prototype.startFrameId = f.id;
      }
      return { id: f.id, note: `新建画板「${f.name}」${w}×${h}` };
    }
    case 'frame.clone': {
      const src = nodeOf(s, deref(handles, op.from ?? op.frame), 'frame');
      store.setSelection([src.id]);
      store.duplicateSelection();
      const created = store.selection.map((id) => store.doc.nodes[id]).filter((n): n is SceneNode => !!n && n.type === 'frame');
      const f = created[0];
      if (!f) throw new AsrError('E_INTERNAL', '复制画板失败');
      store.updateNode(f.id, { x: src.x + src.w + 48, y: src.y }, '摆放副本');
      if (str(op.name)) store.renameNode(f.id, str(op.name));
      return { id: f.id, note: `复制为「${f.name}」` };
    }
    case 'frame.resize': {
      const f = nodeOf(s, deref(handles, op.frame), 'frame');
      store.setFrameSize(f.id, num(op.w, f.w), num(op.h, f.h));
      return { id: f.id, note: `画板改为 ${num(op.w, f.w)}×${num(op.h, f.h)}` };
    }
    case 'frame.rename': {
      const f = nodeOf(s, deref(handles, op.frame), 'frame');
      store.renameNode(f.id, String(op.name ?? '').trim() || f.name);
      return { id: f.id, note: `改名为「${String(op.name ?? '').trim()}」` };
    }
    case 'node.add': {
      const type = str(op.type) || 'rect';
      const allowed: NodeType[] = ['rect', 'ellipse', 'line', 'text'];
      if (!allowed.includes(type as NodeType)) {
        throw new AsrError('E_VALIDATE', `不支持的图元：${type}`, { hint: 'rect / ellipse / line / text；图片请用 preset（占位图）' });
      }
      const base = str(op.frame) ? nodeOf(s, deref(handles, op.frame), 'frame') : undefined;
      const b = bounds(op, base ? { x: base.x, y: base.y } : undefined);
      const n = store.addShape(type as 'rect' | 'ellipse' | 'line' | 'text', b);
      if (!n) throw new AsrError('E_VALIDATE', '图元落在画板外', { hint: '先 frame.add，或把 at 放在帧内' });
      if (typeof op.fill === 'string') store.updateNode(n.id, { fill: op.fill }, '设置填充');
      if (typeof op.radius === 'number') store.updateNode(n.id, { radius: op.radius }, '设置圆角');
      if (typeof op.name === 'string') store.renameNode(n.id, op.name);
      if (type === 'text' && typeof op.text === 'string') {
        store.updateText(n.id, { content: op.text, ...(typeof op.size === 'number' ? { fontSize: op.size } : {}) });
      }
      return { id: n.id, note: `新建 ${type}` };
    }
    case 'node.update': {
      const n = nodeOf(s, deref(handles, op.node));
      const patch = (op.patch ?? {}) as Partial<SceneNode>;
      store.updateNode(n.id, patch, '批量改属性');
      return { id: n.id, note: `更新 ${n.type}` };
    }
    case 'node.delete': {
      const n = nodeOf(s, deref(handles, op.node));
      store.setSelection([n.id]);
      store.deleteSelection();
      return { id: n.id, note: `删除「${n.name}」` };
    }
    case 'node.move': {
      const n = nodeOf(s, deref(handles, op.node));
      const dir = str(op.dir);
      if (!['front', 'back', 'forward', 'backward'].includes(dir)) {
        throw new AsrError('E_VALIDATE', `dir 不合法：${dir}`, { hint: 'front/back/forward/backward' });
      }
      store.setSelection([n.id]);
      store.reorderSelection(dir as 'front' | 'back' | 'forward' | 'backward');
      return { id: n.id, note: `层级调整为 ${dir}` };
    }
    case 'text.set': {
      let id = str(op.node) ? deref(handles, op.node) : '';
      if (id) {
        const n = nodeOf(s, id, 'text');
        store.updateText(n.id, {
          content: String(op.text ?? n.text?.content ?? ''),
          ...(typeof op.size === 'number' ? { fontSize: op.size } : {}),
          ...(typeof op.color === 'string' ? { color: op.color } : {}),
          ...(typeof op.lineHeight === 'number' ? { lineHeight: op.lineHeight } : {}),
          ...(typeof op.align === 'string' ? { align: op.align as 'left' | 'center' | 'right' } : {}),
          ...(typeof op.autoH === 'boolean' ? { autoH: op.autoH } : {}),
        });
        applyBind(s, n.id, op.bind, handles);
        return { id: n.id, note: '改文案' };
      }
      const base = str(op.frame) ? nodeOf(s, deref(handles, op.frame), 'frame') : undefined;
      if (!base) throw new AsrError('E_VALIDATE', 'text.set 需要 node 或 frame', { hint: '给一个已存在的文本 id，或用 frame + at 新建' });
      const b = bounds({ w: num(op.w, 320), h: num(op.h, 24), x: num(op.x, 24), y: num(op.y, 24) }, { x: base.x, y: base.y });
      const n = store.addShape('text', b);
      if (!n) throw new AsrError('E_BAD_BOUNDS', '文本落在画板外');
      store.updateText(n.id, {
        content: String(op.text ?? ''),
        fontSize: num(op.size, 15),
        ...(typeof op.color === 'string' ? { color: op.color } : {}),
        ...(typeof op.autoH === 'boolean' ? { autoH: op.autoH } : {}),
      });
      applyBind(s, n.id, op.bind, handles);
      return { id: n.id, note: '新建文本' };
    }
    case 'preset.insert': {
      const preset = findPreset(str(op.preset));
      if (!preset) throw new AsrError('E_NOT_FOUND', `没有这个预设：${str(op.preset)}`, { hint: 'asr_preset list 看可用 id' });
      const base = nodeOf(s, deref(handles, op.frame ?? op.node), 'frame');
      const at = (op.at as [number, number] | undefined) ?? [24, 96];
      const root = store.insertPreset(preset, { x: base.x + num(at[0], 0), y: base.y + num(at[1], 0) });
      if (!root) throw new AsrError('E_VALIDATE', '预设插入失败', { hint: '确认 at 落在画板内' });
      applyPresetPatch(s, root, (op.patch ?? undefined) as Op | undefined);
      return { id: root.id, note: `插入预设 ${preset.name}` };
    }
    case 'dataset.import': {
      const ds = store.importDataset(String(op.tsv ?? op.text ?? ''), {
        name: str(op.name) || undefined,
        header: op.header === false ? false : true,
        source: 'paste',
      });
      if (!ds) throw new AsrError('E_PARSE', '没有解析到数据', { hint: '用 TSV（Excel 复制）或 CSV' });
      return { id: ds.id, note: `导入数据集「${ds.name}」${ds.rows.length} 行 × ${ds.fields.length} 列` };
    }
    case 'table.bind': {
      const ref = deref(handles, op.table);
      const node = nodeOf(s, ref);
      const root = node.table ? node : store.tableRootOf(node.id);
      if (!root) throw new AsrError('E_VALIDATE', '这里没有表格', { hint: '先用 preset.insert(table)' });
      const dsId = deref(handles, op.dataset);
      const ds = datasetById(s.doc, dsId) ?? (s.doc.datasets ?? []).find((d) => d.name === dsId) ?? null;
      if (!ds) throw new AsrError('E_NOT_FOUND', `数据集不存在：${dsId}`, { hint: 'asr_dataset list' });
      store.setTableDataset(root.id, ds.id);
      if (typeof op.pageSize === 'number') store.setTablePageSize(root.id, op.pageSize);
      const applied = store.applyTableDataset(root.id);
      return {
        id: root.id,
        note: `绑定「${ds.name}」${applied ? `→ ${applied.rows} 行 / ${applied.cols} 列` : ''}`,
      };
    }
    case 'states.make': {
      const f = nodeOf(s, deref(handles, op.frame), 'frame');
      const ids = store.generateStateGroup(f.id);
      return { id: ids[0], ids, note: `生成状态组 ${ids.length} 帧` };
    }
    case 'link.add': {
      const src = nodeOf(s, deref(handles, op.node ?? op.source));
      const action = str(op.action) || 'navigate';
      if (action === 'navigate') {
        const to = deref(handles, op.to ?? op.target);
        if (!to) throw new AsrError('E_VALIDATE', 'navigate 需要 to', { hint: '目标帧 id' });
        const transition = (str(op.transition) || 'slide') as PrototypeLink['transition']['type'];
        const id = store.addLink(src.id, to, transition);
        if (!id) throw new AsrError('E_VALIDATE', '连线被拒绝（重复或指向自身）', { hint: '换目标或先删旧线' });
        return { id, note: `连线 ${src.name} → 目标帧` };
      }
      const id = `l_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const link = {
        id,
        sourceNodeId: src.id,
        trigger: str(op.trigger) || 'click',
        action,
        transition: { type: (str(op.transition) || 'fade') as PrototypeLink['transition']['type'], duration: num(op.duration, 220), easing: 'ease-out' },
        ...(typeof op.to === 'string' ? { targetFrameId: deref(handles, op.to) } : {}),
        ...(typeof op.url === 'string' ? { url: op.url } : {}),
        ...(typeof op.varName === 'string' ? { setvar: { name: op.varName, value: String(op.value ?? '') } } : {}),
        ...(typeof op.modal === 'string' ? { modal: { frameId: deref(handles, op.modal) } } : {}),
        ...(typeof op.when === 'object' && op.when ? { when: op.when } : {}),
        ...(typeof op.scroll === 'object' && op.scroll ? { scroll: op.scroll } : {}),
      } as unknown as PrototypeLink;
      store.run(`新建交互 · ${action}`, () => {
        store.doc.prototype.links.push(link);
      });
      return { id, note: `新增 ${action} 交互` };
    }
    case 'component.make': {
      const ref = deref(handles, op.node);
      store.setSelection([nodeOf(s, ref).id]);
      store.createComponentFromSelection();
      return { note: '已转为主组件' };
    }
    case 'component.instance': {
      const ref = deref(handles, op.component);
      const node = nodeOf(s, ref);
      const inst = store.insertInstance(node.id);
      if (!inst) throw new AsrError('E_VALIDATE', '实例化失败', { hint: '确认这是主组件' });
      return { id: inst.id, note: '插入实例' };
    }
    default:
      throw new AsrError('E_VALIDATE', `未知 op：${kind || '(空)'}`, {
        hint: 'frame.add/clone/resize/rename、node.add/update/delete/move、text.set、preset.insert、dataset.import、table.bind、states.make、link.add',
      });
  }
}

export function runOps(s: Session, ops: Op[], label = '批量编辑'): { results: OpResult[]; handles: Record<string, OpResult> } {
  const handles: Handles = new Map();
  const results: OpResult[] = [];
  s.transact(label, () => {
    ops.forEach((op, i) => {
      const res = runOp(s, op, handles);
      handles.set(`$${i}`, res);
      results.push(res);
    });
  });
  return { results, handles: Object.fromEntries(handles) };
}




