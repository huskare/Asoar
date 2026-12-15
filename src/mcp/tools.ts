import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PRESETS } from '../model/presets';
import { Session } from '../cli/core/session';
import { runOp, runOps, type Op } from '../cli/core/ops';
import { outline, frameDetail } from '../cli/core/inspect';
import { listDocs } from '../cli/core/io';
import { AsrError } from '../cli/core/errors';
import { electronBinary } from '../cli/core/electron';

export interface McpCtx {
  workspace: string;
  doc: string | null;
  readOnly: boolean;
  session: Session | null;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

const S = { type: 'string' } as const;
const obj = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
  type: 'object',
  properties,
  required,
  additionalProperties: true,
});

const RESULT_SCHEMA = obj({ ok: { type: 'boolean' }, note: S, id: S }, ['ok']);

export function toolList(): ToolDef[] {
  const tools: ToolDef[] = [
    {
      name: 'asr_doc',
      title: '文档',
      description: '列出/打开/新建/保存原型文档。会话开始先 open，后续工具都作用在它上面。',
      inputSchema: obj(
        {
          action: { type: 'string', enum: ['list', 'open', 'new', 'save', 'status', 'close'] },
          path: { type: 'string', description: '相对工作区的 .as 路径（兼容旧 .asr.json）' },
          name: S,
          size: { type: 'string', description: '390x844' },
        },
        ['action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_inspect',
      title: '看结构',
      description: '返回页面/画板/节点大纲（≤4KB）或某一帧的图层树。改之前先看，省 token。',
      inputSchema: obj({ frame: S, depth: { type: 'number' } }),
      outputSchema: obj({ ok: { type: 'boolean' }, doc: { type: 'object' }, pages: { type: 'array' }, problems: { type: 'array' } }),
    },
    {
      name: 'asr_frame',
      title: '画板',
      description: '新建/复制/改尺寸/改名画板。坐标由引擎自动排布，不需要算。',
      inputSchema: obj(
        { action: { type: 'string', enum: ['add', 'clone', 'resize', 'rename'] }, frame: S, name: S, w: { type: 'number' }, h: { type: 'number' }, bg: S, x: { type: 'number' }, y: { type: 'number' } },
        ['action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_node',
      title: '图元',
      description: '增/改/删/调层级：rect、ellipse、line、text。坐标相对所属画板。',
      inputSchema: obj(
        { action: { type: 'string', enum: ['add', 'update', 'delete', 'move'] }, frame: S, node: S, type: S, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, fill: S, radius: { type: 'number' }, dir: S, patch: { type: 'object' } },
        ['action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_text',
      title: '文字',
      description: '写文案/调字号/颜色/对齐，支持 {{字段}} 插值；autoH 自动撑高。',
      inputSchema: obj({ node: S, frame: S, text: S, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, size: { type: 'number' }, color: S, align: S, lineHeight: { type: 'number' }, autoH: { type: 'boolean' } }),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_preset',
      title: '预设组件',
      description: '列预设 / 插入预设（按钮、输入框、表格、导航、图表…），一次成型整棵子树。',
      inputSchema: obj({ action: { type: 'string', enum: ['list', 'insert'] }, preset: S, frame: S, at: { type: 'array', items: { type: 'number' } }, patch: { type: 'object' } }, ['action']),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_component',
      title: '主组件',
      description: '把选中节点转主组件、插入实例。',
      inputSchema: obj({ action: { type: 'string', enum: ['make', 'instance'] }, node: S, component: S }, ['action']),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_link',
      title: '交互',
      description: '连线：navigate/back/url/setvar/openmodal/cond/submit 等 15 种动作。',
      inputSchema: obj({ node: S, action: S, to: S, transition: S, url: S, varName: S, value: S, modal: S, when: { type: 'object' } }, ['node', 'action']),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_table',
      title: '表格',
      description: '把数据集绑到表格并重新灌数据（列宽/主题不变）。',
      inputSchema: obj({ table: S, dataset: S, pageSize: { type: 'number' } }, ['table', 'dataset']),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_dataset',
      title: '数据集',
      description: '导入 TSV/CSV、查列表、改单元格。',
      inputSchema: obj({ action: { type: 'string', enum: ['import', 'list', 'update_cell'] }, name: S, tsv: S, dataset: S, row: { type: 'number' }, col: { type: 'number' }, value: S }, ['action']),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_state',
      title: '状态组',
      description: '按基准帧生成 空态/加载/异常 三帧（含占位块与重试连线）。',
      inputSchema: obj({ frame: S }, ['frame']),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_export',
      title: '导出',
      description: '导出单文件 HTML，可选离屏 PNG 截图（AI 自查）。',
      inputSchema: obj({ html: S, png: S, presenter: { type: 'boolean' }, w: { type: 'number' }, h: { type: 'number' } }),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_gate',
      title: '门禁',
      description: '导出前体检：结构/资源/连线/字段/体积，返回阻断项与建议。',
      inputSchema: obj({}),
      outputSchema: obj({ ok: { type: 'boolean' }, blocked: { type: 'array' }, warn: { type: 'array' } }),
    },
    {
      name: 'asr_batch',
      title: '批量',
      description: '一次提交多条 op（原子事务，一条撤销）。op 见 asr://schema/op。',
      inputSchema: obj({ ops: { type: 'array', items: { type: 'object' } }, label: S }, ['ops']),
      outputSchema: obj({ ok: { type: 'boolean' }, results: { type: 'array' } }),
    },
  ];
  return tools;
}

function ensure(ctx: McpCtx): Session {
  if (!ctx.session) throw new AsrError('E_ARGS', '还没有打开文档', { hint: '先调用 asr_doc {action:"open", path:"..."} 或 new' });
  return ctx.session;
}

function shot(workspace: string, html: string, png: string, w: number, h: number): void {
  const root = process.env.ASOAR_ROOT || path.resolve(__dirname, '..');
  const bin = electronBinary(root);
  if (!bin) throw new AsrError('E_INTERNAL', '找不到 Electron，无法截图', { hint: '设置 ASOAR_ELECTRON' });
  const r = spawnSync(bin, [path.join(root, 'scripts', 'shot-page.cjs'), path.resolve(workspace, html), path.resolve(workspace, png), String(w), String(h), '2', '800'], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) throw new AsrError('E_INTERNAL', `截图失败：${(r.stderr || '').slice(-200)}`);
}

function applyOne(s: Session, op: Op): { id?: string; note: string } {
  const res = runOp(s, op, new Map());
  return { id: res.id, note: res.note };
}

function transactOne(s: Session, op: Op, label: string): { id?: string; note: string } {
  let out: { id?: string; note: string } = { note: '' };
  s.transact(label, () => {
    out = applyOne(s, op);
  });
  return out;
}

export function callTool(ctx: McpCtx, name: string, args: Record<string, unknown>): { text: string; structured: Record<string, unknown>; isError?: boolean } {
  const a = args ?? {};
  const str = (k: string): string => (typeof a[k] === 'string' ? (a[k] as string) : '');
  switch (name) {
    case 'asr_doc': {
      const action = str('action');
      if (action === 'list') {
        const items = listDocs(ctx.workspace);
        return { structured: { ok: true, docs: items }, text: items.length ? items.map((d) => `${d.file} · ${d.name} · ${d.frames} 帧`).join('\n') : '工作区里还没有 .as 工程' };
      }
      if (action === 'open') {
        const p = str('path');
        if (!p) throw new AsrError('E_ARGS', 'open 需要 path');
        ctx.session = Session.open(ctx.workspace, p, ctx.readOnly);
        ctx.doc = p;
        const o = outline(ctx.session);
        return { structured: { ok: true, doc: p, frames: o.doc.frames, nodes: o.doc.nodes }, text: `已打开 ${p}：${o.doc.pages} 页 / ${o.doc.frames} 帧 / ${o.doc.nodes} 节点` };
      }
      if (action === 'new') {
        const p = str('path');
        if (!p) throw new AsrError('E_ARGS', 'new 需要 path');
        if (ctx.readOnly) throw new AsrError('E_READONLY', '只读模式不能新建');
        const m = /^(\d+)[x×](\d+)$/.exec(str('size') || '390x844');
        ctx.session = Session.create(ctx.workspace, p, { name: str('name') || undefined, w: Number(m?.[1] ?? 390), h: Number(m?.[2] ?? 844) });
        ctx.doc = p;
        return { structured: { ok: true, doc: p, id: ctx.session.doc.id }, text: `新建 ${p}（${m?.[1] ?? 390}×${m?.[2] ?? 844}）` };
      }
      if (action === 'save') {
        const s = ensure(ctx);
        const r = s.save();
        return { structured: { ok: true, bytes: r.bytes }, text: `已保存 ${ctx.doc}（${(r.bytes / 1024).toFixed(1)}KB）` };
      }
      if (action === 'status') {
        const s = ensure(ctx);
        const o = outline(s);
        return { structured: { ok: true, doc: ctx.doc, ...o.doc, problems: o.problems }, text: `${ctx.doc}：${o.doc.frames} 帧 / ${o.doc.nodes} 节点 / ${o.problems.length} 个问题` };
      }
      ctx.session = null;
      ctx.doc = null;
      return { structured: { ok: true }, text: '已关闭文档' };
    }
    case 'asr_inspect': {
      const s = ensure(ctx);
      if (str('frame')) {
        const d = frameDetail(s, str('frame'), typeof a.depth === 'number' ? a.depth : 2);
        return { structured: { ok: true, frame: d }, text: `帧 ${d.name}：${d.children?.length ?? 0} 个直接子层` };
      }
      const o = outline(s);
      return { structured: { ok: true, ...o }, text: o.pages.map((p) => `${p.name}: ${p.frames.map((f) => `${f.name}(${f.w}×${f.h},${f.nodes})`).join(' / ')}`).join('\n') };
    }
    case 'asr_frame': {
      const s = ensure(ctx);
      const action = str('action');
      const op: Op = { op: `frame.${action}`, frame: str('frame'), name: str('name'), w: a.w, h: a.h, bg: str('bg'), x: a.x, y: a.y };
      if (action === 'add') {
        let out = { id: '', note: '' };
        s.transact('新建画板', () => {
          const r = runOp(s, op, new Map());
          out = { id: r.id ?? '', note: r.note };
        });
        return { structured: { ok: true, id: out.id, note: out.note }, text: out.note };
      }
      const r = transactOne(s, op, '调整画板');
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_node': {
      const s = ensure(ctx);
      const action = str('action');
      const r = transactOne(
        s,
        {
          op: `node.${action}`,
          frame: str('frame'),
          node: str('node'),
          type: str('type'),
          x: a.x,
          y: a.y,
          w: a.w,
          h: a.h,
          fill: str('fill'),
          radius: a.radius,
          dir: str('dir'),
          patch: a.patch,
        },
        '编辑图元',
      );
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_text': {
      const s = ensure(ctx);
      const r = transactOne(s, { op: 'text.set', ...a } as Op, '改文案');
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_preset': {
      const s = ensure(ctx);
      if (str('action') === 'list') {
        return { structured: { ok: true, presets: PRESETS.map((p) => ({ id: p.id, name: p.name, category: p.category, w: p.w, h: p.h })) }, text: PRESETS.map((p) => `${p.id} ${p.name}`).join('\n') };
      }
      const r = transactOne(s, { op: 'preset.insert', preset: str('preset'), frame: str('frame'), at: a.at, patch: a.patch } as Op, '插入预设');
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_component': {
      const s = ensure(ctx);
      const action = str('action');
      const r = transactOne(s, { op: `component.${action}`, node: str('node'), component: str('component') }, '组件操作');
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_link': {
      const s = ensure(ctx);
      const r = transactOne(s, { op: 'link.add', ...a } as Op, '新建交互');
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_table': {
      const s = ensure(ctx);
      const r = transactOne(s, { op: 'table.bind', table: str('table'), dataset: str('dataset'), pageSize: a.pageSize }, '绑定表格');
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_dataset': {
      const s = ensure(ctx);
      const action = str('action');
      if (action === 'list') {
        const ds = s.doc.datasets ?? [];
        return { structured: { ok: true, datasets: ds.map((d) => ({ id: d.id, name: d.name, rows: d.rows.length, fields: d.fields.length })) }, text: ds.map((d) => `${d.id} ${d.name} ${d.rows.length}×${d.fields.length}`).join('\n') || '（没有数据集）' };
      }
      if (action === 'update_cell') {
        const ds = (s.doc.datasets ?? []).find((d) => d.id === str('dataset') || d.name === str('dataset'));
        if (!ds) throw new AsrError('E_NOT_FOUND', '数据集不存在');
        const row = Number(a.row ?? -1);
        const col = Number(a.col ?? -1);
        s.transact('改单元格', () => {
          s.store.updateDatasetCell(ds.id, row, col, String(a.value ?? ''));
        });
        return { structured: { ok: true, id: ds.id }, text: `已改 ${ds.name} 第 ${row + 1} 行第 ${col + 1} 列` };
      }
      const r = transactOne(s, { op: 'dataset.import', name: str('name'), tsv: str('tsv') }, '导入数据集');
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_state': {
      const s = ensure(ctx);
      const r = transactOne(s, { op: 'states.make', frame: str('frame') }, '生成状态组');
      return { structured: { ok: true, id: r.id, note: r.note }, text: r.note };
    }
    case 'asr_export': {
      const s = ensure(ctx);
      const html = str('html');
      if (!html) throw new AsrError('E_ARGS', 'export 需要 html 路径', { hint: '例如 out/settle.html' });
      const r = s.exportHtml(html, { presenter: a.presenter === true });
      const out: Record<string, unknown> = { ok: true, html: r.file, bytes: r.bytes };
      let text = `已导出 ${r.file}（${(r.bytes / 1024).toFixed(0)}KB）`;
      if (str('png')) {
        shot(ctx.workspace, r.file, str('png'), Number(a.w ?? 390), Number(a.h ?? 844));
        out.png = str('png');
        text += `；截图 ${str('png')}`;
      }
      return { structured: out, text };
    }
    case 'asr_gate': {
      const s = ensure(ctx);
      const items = s.gate();
      const blocked = items.filter((i) => !i.pass && i.severity !== 'warn');
      const warn = items.filter((i) => !i.pass && i.severity === 'warn');
      return {
        structured: { ok: blocked.length === 0, blocked, warn, total: items.length },
        text: blocked.length ? `有 ${blocked.length} 个阻断项：${blocked.map((b) => `${b.label}（${b.detail}）`).join('；')}` : `门禁通过（${items.length} 项）${warn.length ? `，${warn.length} 条提示` : ''}`,
      };
    }
    case 'asr_batch': {
      const s = ensure(ctx);
      const ops = Array.isArray(a.ops) ? (a.ops as Op[]) : [];
      if (!ops.length) throw new AsrError('E_ARGS', 'ops 不能为空');
      if (ops.length > 200) throw new AsrError('E_VALIDATE', `一次最多 200 条 op，收到 ${ops.length}`);
      if (ctx.readOnly) throw new AsrError('E_READONLY', '只读模式不能写入');
      const { results } = runOps(s, ops, str('label') || '批量编辑');
      return { structured: { ok: true, results }, text: results.map((r, i) => `${i + 1}. ${r.note}`).join('\n') };
    }
    default:
      throw new AsrError('E_ARGS', `未知工具：${name}`);
  }
}

export function resourceList(ctx: McpCtx): Array<{ uri: string; name: string; mimeType: string }> {
  const docId = ctx.doc ?? 'current';
  return [
    { uri: `asr://doc/${docId}/outline`, name: '文档大纲', mimeType: 'application/json' },
    { uri: `asr://doc/${docId}/json`, name: '完整文档', mimeType: 'application/json' },
    { uri: 'asr://presets', name: '预设目录', mimeType: 'application/json' },
    { uri: 'asr://schema/op', name: 'op 规范', mimeType: 'application/json' },
  ];
}

export function readResource(ctx: McpCtx, uri: string): { uri: string; mimeType: string; text: string } {
  if (uri.endsWith('/outline')) {
    if (!ctx.session) throw new AsrError('E_ARGS', '还没有打开文档');
    return { uri, mimeType: 'application/json', text: JSON.stringify(outline(ctx.session)) };
  }
  if (uri.endsWith('/json')) {
    if (!ctx.session) throw new AsrError('E_ARGS', '还没有打开文档');
    return { uri, mimeType: 'application/json', text: JSON.stringify(ctx.session.doc) };
  }
  if (uri === 'asr://presets') {
    return { uri, mimeType: 'application/json', text: JSON.stringify(PRESETS.map((p) => ({ id: p.id, name: p.name, w: p.w, h: p.h }))) };
  }
  if (uri === 'asr://schema/op') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify({
        ops: ['frame.add', 'frame.clone', 'frame.resize', 'frame.rename', 'node.add', 'node.update', 'node.delete', 'node.move', 'text.set', 'preset.insert', 'dataset.import', 'table.bind', 'states.make', 'link.add', 'component.make', 'component.instance'],
        handles: '用 $0 / $3 引用本批第 n 个 op 的产出 id',
        note: '坐标一律是画布绝对坐标；node.add 给 frame 时 x/y 可写相对帧的偏移',
      }),
    };
  }
  throw new AsrError('E_NOT_FOUND', `未知资源：${uri}`);
}

export function promptList(): Array<{ name: string; title: string; description: string; arguments?: unknown[] }> {
  return [
    { name: 'build-flow', title: '搭一条流程', description: '从一句需求到 3–4 帧可点原型', arguments: [{ name: '需求', required: true }] },
    { name: 'audit-prototype', title: '体检原型', description: '跑门禁并给出人话修复清单', arguments: [] },
    { name: 'restyle', title: '只改视觉', description: '不动结构，只调颜色/字阶/间距', arguments: [{ name: '风格', required: true }] },
  ];
}

export function promptGet(name: string, args: Record<string, unknown>): { description: string; messages: Array<{ role: string; content: { type: string; text: string } }> } {
  const need = String(args?.['需求'] ?? args?.topic ?? '一个登录流程');
  const style = String(args?.['风格'] ?? args?.style ?? '克制、浅色、卡片化');
  const text =
    name === 'audit-prototype'
      ? '请对当前 Asoar 文档依次调用 asr_inspect、asr_gate，把阻断项按“问题→位置→怎么改”列出来，改完再跑一次 gate。'
      : name === 'restyle'
        ? `只调整视觉，不改结构：先 asr_inspect 拿到节点 id，再用 asr_node/asr_text 调整颜色、字号、间距。风格要求：${style}。`
        : `请用 Asoar 把「${need}」做成可点原型：asr_doc new → asr_frame 铺 3 帧 → asr_preset 插入导航/表单/表格 → asr_link 连线 → asr_gate → asr_export，并给出 3 条可继续迭代的建议。`;
  return { description: name, messages: [{ role: 'user', content: { type: 'text', text } }] };
}






