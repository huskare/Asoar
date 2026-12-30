import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PRESETS } from '../model/presets';
import { Session } from '../cli/core/session';
import { runOp, runOps, type Op } from '../cli/core/ops';
import { outline, frameDetail, containerDetail } from '../cli/core/inspect';
import { findNodes, nodeDetail, type FindQuery } from '../cli/core/query';
import { diffDocs, formatDiff } from '../cli/core/diff';
import { listDocs, lastSnapshot, readDocLoose, restoreLastSnapshot } from '../cli/core/io';
import { shortGuide } from '../cli/core/guide';
import { AsrError } from '../cli/core/errors';
import { electronBinary } from '../cli/core/electron';
import authoringGuide from '../../docs/ai-authoring.md';
import asSchema from '../../docs/as.schema.json';
import { OP_SPECS, OP_HANDLES, QUICK_REF, SERVER_INSTRUCTIONS } from './authoring';
import { APP_VERSION } from '../shared/version';
import { normalizeExportOptions, type ExportOptionsSnapshot } from '../model/exportRecord';

const PRESET_IDS = PRESETS.map((p) => p.id);
const ACTION_IDS = QUICK_REF.actions;
const TRIGGER_IDS = QUICK_REF.triggers;
const GUIDE_URI = 'asr://guide/authoring';
const SHORT_GUIDE_URI = 'asr://guide/short';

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
      description:
        '列出/打开/新建/保存/关闭原型文档。会话开始先 open 或 new；之后所有工具都作用在当前文档上。新建后请先读资源 asr://guide/authoring（AI 作者规范：坐标、预设、表格、控件、交互与验收流程）。',
      inputSchema: obj(
        {
          action: { type: 'string', enum: ['list', 'open', 'new', 'save', 'status', 'close'] },
          path: { type: 'string', description: '相对工作区的 .as 路径（兼容旧 .asr.json）' },
          name: { type: 'string', description: 'new：工程名' },
          size: { type: 'string', description: 'new：画板尺寸，如 390x844 / 1440x1024' },
        },
        ['action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_inspect',
      title: '看结构',
      description:
        '返回页面/画板/节点大纲，或某一帧 / 任意容器（node=id）的图层树。节点带 id/type/name/坐标/文案 + 摘要（fill / styleId / fontSize / control / table / float / panel / list），子节点默认全量（--limit 才截断并给 more），depth 0–12（all=true 不限）；顶层另给 loose（不在画板子树的游离节点）与 problems（全量）。改之前先看，节点 id 绝不要猜；找重名节点用 asr_find；只看结构用 brief=true（省掉坐标与外观，约 −70%）。',
      inputSchema: obj({
        frame: { type: 'string', description: '画板 / 容器 id；给了就返回该子树' },
        node: { type: 'string', description: '任意节点 id（浮窗根 / 面板 / 表格…）；只看这棵子树' },
        depth: { type: 'number', description: '图层树深度 0–12，默认 2' },
        limit: { type: 'number', description: '每层最多展开多少个子节点；缺省 0 = 全部' },
        all: { type: 'boolean', description: 'true = 不限深度（等于 depth 12）' },
        brief: { type: 'boolean', description: 'true = 只给 id/type/name/文案/摘要，不带 x/y/w/h/fill/styleId/fontSize' },
      }),
      outputSchema: obj({ ok: { type: 'boolean' }, doc: { type: 'object' }, pages: { type: 'array' }, problems: { type: 'array' } }),
    },
    {
      name: 'asr_find',
      title: '语义查找 / 节点详情',
      description:
        'action=find：按 text（文案包含）/ name（名字包含）/ namePrefix / type / style（样式 id 或名字，none=未绑定）/ has（control / table / float / panel / list / bind / link）/ frame（限定子树）找节点，命中一律带祖先路径（重名也能唯一指认）。action=node：按 id（或唯一名字）看单节点全貌：解析后样式、控件 / 表格 / 浮窗 / 面板 / 列表声明、连线入/出、父链、所在页与画板。比 grep 整份 .as 快得多。',
      inputSchema: obj(
        {
          action: { type: 'string', enum: ['find', 'node'], description: 'find = 查找（默认）；node = 单节点详情' },
          text: { type: 'string', description: 'find：文案包含（大小写不敏感）' },
          name: { type: 'string', description: 'find：名字包含' },
          namePrefix: { type: 'string', description: 'find：名字前缀（如 G.dlg.）' },
          type: { type: 'string', description: 'find：类型，可逗号分隔：text,rect,group,line…' },
          style: { type: 'string', description: 'find：styleId 或样式名；none = 未绑定样式' },
          has: { type: 'string', description: 'find：带某种声明：control / table / float / panel / list / bind / link' },
          frame: { type: 'string', description: 'find：只在这个画板 / 容器子树里找' },
          limit: { type: 'number', description: 'find：最多返回多少条，缺省 50，0 = 全部' },
          id: { type: 'string', description: 'node：节点 id（或唯一名字）' },
        },
        ['action'],
      ),
      outputSchema: obj({ ok: { type: 'boolean' }, hits: { type: 'array' }, node: { type: 'object' } }),
    },
    {
      name: 'asr_frame',
      title: '画板',
      description: '新建/复制/改尺寸/改名画板。frame.add 的 x/y 是画布坐标，自动排布可省略；首次 add 会替换新建文档自带的空白画板。移动端 390x844，桌面后台 1440x1024。',
      inputSchema: obj(
        {
          action: { type: 'string', enum: ['add', 'clone', 'resize', 'rename'] },
          frame: { type: 'string', description: '目标画板 id（clone 的源也可用 from）' },
          from: { type: 'string', description: 'clone：源画板 id' },
          name: { type: 'string' },
          w: { type: 'number' },
          h: { type: 'number' },
          bg: { type: 'string', description: '底色，#RRGGBB' },
          x: { type: 'number' },
          y: { type: 'number' },
        },
        ['action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_node',
      title: '图元',
      description:
        '增/改/删/调层级：rect、ellipse、line、text。add 的 x/y 是相对所属画板左上角的偏移（不是绝对坐标）；update 的 patch 是浅合并（patch.text 会整块覆盖 TextStyle，改文字优先用 asr_text）。move 的 dir=front/back/forward/backward 影响绘制顺序（越靠后越在上），不要用底块盖住已有内容。',
      inputSchema: obj(
        {
          action: { type: 'string', enum: ['add', 'update', 'delete', 'move'] },
          frame: { type: 'string', description: 'add：所属画板 id' },
          node: { type: 'string', description: 'update/delete/move：目标节点 id' },
          type: { type: 'string', enum: ['rect', 'ellipse', 'line', 'text'], description: 'add：图元类型' },
          name: { type: 'string', description: 'add：图层名' },
          x: { type: 'number', description: 'add：相对画板 x，默认 0' },
          y: { type: 'number', description: 'add：相对画板 y，默认 0' },
          w: { type: 'number', description: '宽，默认 120' },
          h: { type: 'number', description: '高，默认 44' },
          fill: { type: 'string', description: '填充色 #RRGGBB；透明用 #FFFFFF00' },
          radius: { type: 'number', description: '圆角' },
          text: { type: 'string', description: 'add text：文案' },
          size: { type: 'number', description: 'add text：字号' },
          dir: { type: 'string', enum: ['front', 'back', 'forward', 'backward'], description: 'move：层级方向' },
          patch: { type: 'object', description: 'update：Partial<SceneNode>，如 {stroke:{color,width}, shadow, opacity, text:{完整 TextStyle}}' },
        },
        ['action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_text',
      title: '文字',
      description:
        '改已有文本的文案/字号/颜色/对齐/行高/autoH（传 node），或在画板内新建文本（只传 frame + x/y/w/h，新建分支不支持 align，需居中请新建后用 asr_node update 或改用预设）。支持 {{字段}} 插值；宽高要按 中文≈字号×字数、英文≈0.6×字号×字数 给足。',
      inputSchema: obj({
        node: { type: 'string', description: '已有文本节点 id（优先）' },
        frame: { type: 'string', description: '新建文本时所属画板 id' },
        text: { type: 'string', description: '文案内容' },
        x: { type: 'number', description: '新建：相对画板 x，默认 24' },
        y: { type: 'number', description: '新建：相对画板 y，默认 24' },
        w: { type: 'number', description: '新建：默认 320' },
        h: { type: 'number', description: '新建：默认 24' },
        size: { type: 'number', description: '字号（新建默认 15）' },
        color: { type: 'string', description: '文字色 #RRGGBB' },
        align: { type: 'string', enum: ['left', 'center', 'right'], description: '仅已有文本生效' },
        lineHeight: { type: 'number', description: '行高倍数，仅已有文本生效' },
        autoH: { type: 'boolean', description: '自动高度' },
        bind: { type: 'object', description: '绑定数据集行：{dataset:"ds_id或名称", row:0, field:"key"}' },
      }),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_preset',
      title: '预设组件',
      description:
        '列预设 / 插入预设（54 个：按钮、输入框、下拉、表格、导航、图表、弹窗…），一次生成整棵子树并自动应用主题。表格与表单控件必须用预设：table 插入后必须再用 asr_table bind 灌数据；input/select/radio/checkbox/switch/stepper/rating/slider 插入即自动带 control。at 是相对画板左上角的 [x,y]；patch 仅支持 {text:第一个文本, fill:根填充, name:重命名}。预设根是 group，不能直接挂 asr_link，要挂到其内部叶子节点（先 asr_inspect 拿 id）。',
      inputSchema: obj(
        {
          action: { type: 'string', enum: ['list', 'insert'] },
          preset: { type: 'string', enum: PRESET_IDS, description: '预设 id（table/input/select/btn-primary/nav-side…）' },
          frame: { type: 'string', description: 'insert：目标画板 id' },
          at: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'insert：相对画板 [x,y] 偏移' },
          patch: {
            type: 'object',
            description: 'insert：只支持 text/fill/name 三个键',
            properties: { text: { type: 'string' }, fill: { type: 'string' }, name: { type: 'string' } },
          },
        },
        ['action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_component',
      title: '主组件',
      description: '把选中节点转主组件、插入实例（实例是物化副本，普通节点仍可编辑）。',
      inputSchema: obj({ action: { type: 'string', enum: ['make', 'instance'] }, node: { type: 'string', description: 'make：节点 id' }, component: { type: 'string', description: 'instance：主组件根 id' } }, ['action']),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_link',
      title: '交互',
      description:
        '给叶子图元（rect/ellipse/text/line/image 或 frame）添加交互连线；绝不能挂在普通 group 根（导出不生成 group 元素，连线失效）；唯一例外是 button 控件根，它的连线由导出后的原生 <button> 接管（control.convert 会自动迁移）。支持 25 种动作与 12 种触发器，本工具透传：node/action/trigger/to/transition/duration/url/varName/value/modal/when/scroll；高级参数（cond 条件树、then 多步、showhide/settext/setimage/transform/list/panelState/submit/coverBox/passthrough/key/triggerMs）需按 asr://guide/authoring §9.4 直接给 prototype.links 补完整对象。上层无连线图层默认命中穿透。重复同源同目标会被拒绝，源与目标不可同帧。',
      inputSchema: obj(
        {
          node: { type: 'string', description: '源节点 id（必须叶子图元，不能是 group）' },
          action: { type: 'string', enum: ACTION_IDS, description: '动作 id；navigate 必填 to' },
          trigger: { type: 'string', enum: TRIGGER_IDS, description: '触发器，默认 click' },
          to: { type: 'string', description: 'navigate：目标画板 id' },
          transition: { type: 'string', enum: ['none', 'dissolve', 'fade', 'slide', 'push', 'move', 'smart', 'move-out', 'slide-out'], description: '转场类型；navigate 默认 slide' },
          duration: { type: 'number', description: '转场时长 ms，默认 220' },
          url: { type: 'string', description: 'url 动作的外部地址' },
          varName: { type: 'string', description: 'setvar 变量名' },
          value: { type: 'string', description: 'setvar 写入值' },
          modal: { type: 'string', description: 'openmodal 弹窗画板 id' },
          when: { type: 'object', description: 'cond 旧式条件 {varName, op, value, otherwiseFrameId}' },
          scroll: { type: 'object', description: 'scroll 动作 {to:"top"|"bottom"}' },
        },
        ['node', 'action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_table',
      title: '表格',
      description:
        '把数据集绑定到 preset.insert(table) 生成的表格根节点，按主题/列宽重排并重灌数据。默认 4 列表格只展示数据集前 4 个字段；状态列也必须是数据集字段，禁止在表格外浮散件或写假分页。pageSize 设置后只显示第 1 页（真实分页请多画板或省略 pageSize）。',
      inputSchema: obj(
        {
          table: { type: 'string', description: '表格根节点 id（preset.insert table 的产出）' },
          dataset: { type: 'string', description: '数据集 id 或名称' },
          pageSize: { type: 'number', description: '每页数据行数；0/省略 = 不分页' },
        },
        ['table', 'dataset'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_dataset',
      title: '数据集',
      description:
        '导入 TSV/CSV 数据集（首行默认表头，最多 500 行×40 列；TSV 优先）、查看列表、改单元格。字段类型自动推断 text/number/money/date/status；key 自动生成。数据必须真实多样，禁止重复占位值。',
      inputSchema: obj(
        {
          action: { type: 'string', enum: ['import', 'list', 'update_cell'] },
          name: { type: 'string', description: 'import：数据集名称' },
          tsv: { type: 'string', description: 'import：制表符/逗号分隔文本，首行表头' },
          dataset: { type: 'string', description: 'update_cell：数据集 id 或名称' },
          row: { type: 'number', description: 'update_cell：行号（从 0 起）' },
          col: { type: 'number', description: 'update_cell：列号（从 0 起）' },
          value: { type: 'string', description: 'update_cell：新值' },
        },
        ['action'],
      ),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_state',
      title: '状态组',
      description: '按基准画板生成 默认/空态/加载/异常 状态组（含占位块与重试连线）。',
      inputSchema: obj({ frame: { type: 'string', description: '基准画板 id' } }, ['frame']),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_export',
      title: '导出',
      description:
        '导出单文件离线 HTML，可选离屏 PNG 截图（AI 自查用）。w/h 必须传目标画板尺寸；截图固定 2x，桌面大画板建议改用 CLI asoard export --scale 1。导出后必须亲自读 PNG 对照 asr://guide/authoring §10 清单检查（gate 通过不等于完成）。导出成功会把「上次导出的绝对路径 + 实际生效选项」写进 .as 的 export.lastHtml 并保存（record:false 可关）；下次改完只传 {last:true} 即可一键覆盖上次位置，不必再给 html、也不必走工作区限制。',
      inputSchema: obj({
        html: { type: 'string', description: '相对工作区的输出 HTML 路径，如 out/demo.html（与 last:true 二选一）' },
        last: { type: 'boolean', description: '覆盖导出：直接写回 .as 记录的上次导出位置（export.lastHtml.path）；无记录 / 目录不存在会报错' },
        record: { type: 'boolean', description: '缺省 true：导出成功后把位置写回 .as；传 false 不记账' },
        png: { type: 'string', description: '可选：输出 PNG 路径' },
        w: { type: 'number', description: '画板宽（截图用），默认 390' },
        h: { type: 'number', description: '画板高（截图用），默认 844' },
        presenter: { type: 'boolean', description: '是否带演示外壳（last:true 时覆盖记录里的同名选项）' },
      }),
      outputSchema: RESULT_SCHEMA,
    },
    {
      name: 'asr_gate',
      title: '门禁',
      description:
        '导出前体检 14 项：links / interactions / reachability / floats / structure / assets / unknown-field / stray-style / datasets / style-ref-missing / style-cat-mismatch / style-orphan / size / parity。注意：不检查表格几何、group bbox、控件完整性、文字遮挡、假数据、假分页、缺字形、布局空白——这些必须导出 PNG 看图并按 asr://guide/authoring §10 自查。',
      inputSchema: obj({}),
      outputSchema: obj({ ok: { type: 'boolean' }, blocked: { type: 'array' }, warn: { type: 'array' } }),
    },
    {
      name: 'asr_diff',
      title: '看差异',
      description:
        '把当前文档和「上一版」做语义 diff：按祖先路径列新增/删除/改动的节点（逐字段 from → to）、连线、数据集、样式。against 缺省 last = 最近一份留档（.asoard/snapshots，每次保存自动留）；也可传另一个 .as / .asr.json / 快照路径。改完自检必备（代替手写脚本比 JSON）。',
      inputSchema: obj({
        against: { type: 'string', description: '与谁比：last（缺省，最近一份留档）或另一份文件的相对路径' },
        limit: { type: 'number', description: '每类最多列多少条，缺省 40' },
      }),
      outputSchema: obj({ ok: { type: 'boolean' }, nodes: { type: 'object' }, links: { type: 'object' }, same: { type: 'boolean' } }),
    },
    {
      name: 'asr_undo',
      title: '回退',
      description: '回到上一份留档（.asoard/snapshots 里最近一份），并把当前打开的会话重新加载。每次保存前会自动留档，可连续调用逐级回退；第一次保存前没有留档时返回 undone:0。',
      inputSchema: obj({}),
      outputSchema: obj({ ok: { type: 'boolean' }, undone: { type: 'number' } }),
    },
    {
      name: 'asr_batch',
      title: '批量',
      description:
        '一次提交多条 op（原子事务，一条撤销，最多 200 条），等价于 asoard run plan.json。op 完整字段/必填/示例见资源 asr://schema/op，句柄用 $0 / $3（含 $n.ids.0）引用第 n 个 op 的产出。典型顺序：frame.add → node.add/text.set/preset.insert → dataset.import → table.bind → link.add。',
      inputSchema: obj({ ops: { type: 'array', items: { type: 'object' }, description: 'Op 数组，字段见 asr://schema/op' }, label: { type: 'string', description: '事务名称' } }, ['ops']),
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
        return { structured: { ok: true, doc: p, frames: o.doc.frames, nodes: o.doc.nodes, guide: GUIDE_URI }, text: `已打开 ${p}：${o.doc.pages} 页 / ${o.doc.frames} 帧 / ${o.doc.nodes} 节点。请先阅读资源 ${GUIDE_URI}（AI 作者规范）再编辑。` };
      }
      if (action === 'new') {
        const p = str('path');
        if (!p) throw new AsrError('E_ARGS', 'new 需要 path');
        if (ctx.readOnly) throw new AsrError('E_READONLY', '只读模式不能新建');
        const m = /^(\d+)[x×](\d+)$/.exec(str('size') || '390x844');
        ctx.session = Session.create(ctx.workspace, p, { name: str('name') || undefined, w: Number(m?.[1] ?? 390), h: Number(m?.[2] ?? 844) });
        ctx.doc = p;
        return { structured: { ok: true, doc: p, id: ctx.session.doc.id, guide: GUIDE_URI }, text: `新建 ${p}（${m?.[1] ?? 390}×${m?.[2] ?? 844}）。开始生成前请阅读资源 ${GUIDE_URI}（AI 作者规范：坐标/预设/表格/控件/交互/验收）。` };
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
      const brief = a.brief === true;
      if (str('node')) {
        const depth = a.all === true ? 12 : typeof a.depth === 'number' ? a.depth : 2;
        const limit = typeof a.limit === 'number' ? a.limit : 0;
        const d = containerDetail(s, str('node'), depth, limit, brief);
        return {
          structured: { ok: true, ...d },
          text: `节点 ${d.node.name}（${d.node.type}）@ ${d.path}：${d.totals.nodes} 个节点（子树），展示 ${d.totals.shown} 个`,
        };
      }
      if (str('frame')) {
        const depth = a.all === true ? 12 : typeof a.depth === 'number' ? a.depth : 2;
        const limit = typeof a.limit === 'number' ? a.limit : 0;
        const d = frameDetail(s, str('frame'), depth, limit, brief);
        return {
          structured: { ok: true, frame: d.frame, loose: d.loose, problems: d.problems, totals: d.totals },
          text: `帧 ${d.frame.name}：${d.frame.children?.length ?? 0} 个直接子层，展示 ${d.totals.shown}/${d.totals.nodes} 个节点${d.problems.length ? `；${d.problems.length} 个问题` : ''}`,
        };
      }
      const o = outline(s);
      return { structured: { ok: true, ...o }, text: o.pages.map((p) => `${p.name}: ${p.frames.map((f) => `${f.name}(${f.w}×${f.h},${f.nodes})`).join(' / ')}`).join('\n') };
    }
    case 'asr_find': {
      const s = ensure(ctx);
      if (str('action') === 'node') {
        const id = str('id');
        if (!id) throw new AsrError('E_ARGS', 'action=node 需要 id（节点 id 或唯一名字）');
        const d = nodeDetail(s.doc, id);
        return { structured: { ok: true, node: d }, text: `${d.type} 「${d.name}」 ${d.id} @ ${d.path}` };
      }
      const q: FindQuery = {
        text: str('text') || undefined,
        name: str('name') || undefined,
        namePrefix: str('namePrefix') || undefined,
        type: str('type') || undefined,
        style: str('style') || undefined,
        has: str('has') || undefined,
        frame: str('frame') || undefined,
        limit: typeof a.limit === 'number' ? a.limit : undefined,
      };
      const hits = findNodes(s.doc, q);
      return {
        structured: { ok: true, count: hits.length, hits },
        text: hits.length
          ? hits
              .slice(0, 12)
              .map((h) => `${h.id} ${h.type} 「${h.name}」 @ ${h.path}${h.text !== undefined ? ` “${String(h.text).slice(0, 24)}”` : ''}`)
              .join('\n') + (hits.length > 12 ? `\n…共 ${hits.length} 条` : '')
          : '没有命中（放宽条件：--text 改成短词、name 用包含、或先 asr_inspect 看大纲）',
      };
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
      const wantLast = a.last === true;
      const html = str('html');
      if (wantLast && html) throw new AsrError('E_ARGS', 'last 与 html 不能同时给（二选一）', { hint: '覆盖上次位置用 last:true；导出到新位置用 html' });
      if (!wantLast && !html) throw new AsrError('E_ARGS', 'export 需要 html 路径（或用 last:true 覆盖上次位置）', { hint: '例如 out/settle.html；覆盖上次位置传 {last:true}' });
      let r: { file: string; bytes: number };
      let absPath: string;
      let opts: ExportOptionsSnapshot;
      if (wantLast) {
        // 第三十三轮：覆盖导出 —— 读 .as 里的 export.lastHtml，路径与选项原样复用（唯一允许写到工作区外的出口）。
        const rec = s.lastExport();
        if (!rec) throw new AsrError('E_NOT_FOUND', '还没有导出记录（.as 里没有 export.lastHtml）', { hint: '先用 asr_export 带 html 导出一次，或直接用 html 指定路径' });
        const fromRec = normalizeExportOptions(rec.options);
        const startId = str('start') || fromRec.startFrameId || undefined;
        opts = {
          shell: a.shell === false ? false : fromRec.shell,
          hotspots: a.hotspots === false ? false : fromRec.hotspots,
          watermark: fromRec.watermark,
          ...(a.presenter === true || fromRec.presenter ? { presenter: true } : {}),
          ...(startId ? { startFrameId: startId } : {}),
        };
        r = s.exportHtmlAbs(rec.path, opts);
        absPath = rec.path;
      } else {
        const startId = str('start') || undefined;
        opts = {
          shell: a.shell === false ? false : true,
          hotspots: a.hotspots === false ? false : true,
          watermark: false,
          ...(a.presenter === true ? { presenter: true } : {}),
          ...(startId ? { startFrameId: startId } : {}),
        };
        r = s.exportHtml(html, opts);
        absPath = path.resolve(ctx.workspace, html);
      }
      const out: Record<string, unknown> = { ok: true, html: r.file, bytes: r.bytes };
      if (wantLast) out.overwritten = true;
      let text = `${wantLast ? '已覆盖导出' : '已导出'} ${r.file}（${(r.bytes / 1024).toFixed(0)}KB）`;
      // 第三十三轮：记账（写回 export.lastHtml 并保存 .as）；record:false / 只读 / 旧 .asr.json 不记。
      const legacy = /\.asr\.json$/i.test(ctx.doc ?? '');
      if (a.record === false || ctx.readOnly || legacy) {
        if (a.record === false) out.recorded = null;
      } else {
        const rr = s.recordExport({ path: absPath, options: opts, bytes: r.bytes });
        if (rr) {
          try {
            s.save();
            out.recorded = { path: rr.path, exportedAt: rr.exportedAt };
            text += '；已记录到 .as';
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            out.recordError = `HTML 已导出，但导出记录未能写回 .as：${msg}`;
            text += `；但记录未写入 .as（${msg}）`;
          }
        }
      }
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
    case 'asr_diff': {
      const s = ensure(ctx);
      if (!ctx.doc) throw new AsrError('E_ARGS', '还没有打开文档');
      const against = str('against') || 'last';
      const old = against === 'last' ? lastSnapshot(ctx.workspace, ctx.doc) : against;
      if (!old) {
        throw new AsrError('E_NOT_FOUND', `没有 ${ctx.doc} 的留档可对比（.asoard/snapshots/ 里没有）`, { hint: '保存过一次就会自动留档；也可以传 against:<旧.as 路径>' });
      }
      const A = readDocLoose(ctx.workspace, old).doc;
      const d = diffDocs(A, s.doc);
      const limit = typeof a.limit === 'number' ? a.limit : 40;
      return { structured: { ok: true, against: old, ...d }, text: formatDiff(d, A, s.doc, limit) };
    }
    case 'asr_undo': {
      if (ctx.readOnly) throw new AsrError('E_READONLY', '只读模式不能回退');
      if (!ctx.doc) throw new AsrError('E_ARGS', '还没有打开文档');
      const r = restoreLastSnapshot(ctx.workspace, ctx.doc);
      if (!r.restored) return { structured: { ok: true, undone: 0 }, text: '没有留档可回退（第一次保存前没有旧版本）' };
      ctx.session = Session.open(ctx.workspace, ctx.doc, ctx.readOnly);
      const o = outline(ctx.session);
      return { structured: { ok: true, undone: 1, at: r.at, nodes: o.doc.nodes }, text: `已回到上一份留档（${r.at}）：${o.doc.frames} 帧 / ${o.doc.nodes} 节点` };
    }
    case 'asr_batch': {
      const s = ensure(ctx);
      const ops = Array.isArray(a.ops) ? (a.ops as Op[]) : [];
      if (!ops.length) throw new AsrError('E_ARGS', 'ops 不能为空');
      if (ops.length > 200) throw new AsrError('E_VALIDATE', `一次最多 200 条 op，收到 ${ops.length}`);
      if (ctx.readOnly) throw new AsrError('E_READONLY', '只读模式不能写入');
      const { results } = runOps(s, ops, str('label') || '批量编辑');
      return { structured: { ok: true, results }, text: results.map((r, i) => `${i + 1}. ${r.note}${r.data !== undefined ? '\n' + JSON.stringify(r.data) : ''}`).join('\n') };
    }
    default:
      throw new AsrError('E_ARGS', `未知工具：${name}`);
  }
}

export function resourceList(ctx: McpCtx): Array<{ uri: string; name: string; mimeType: string; description?: string }> {
  const docId = ctx.doc ?? 'current';
  return [
    { uri: GUIDE_URI, name: 'AI 作者规范（生成 .as 前必读）', mimeType: 'text/markdown', description: '自包含规范：铁律、坐标系、预设、表格、控件、数据集、交互、布局令牌、门禁与验收清单、事故黑名单' },
    { uri: SHORT_GUIDE_URI, name: 'AI 作者规范 · 短版', mimeType: 'text/markdown', description: '只含 §0 铁律 + §1 工作流 + §10 门禁与交付前清单（约全文 1/5，上下文紧张时先读这个）' },
    { uri: `asr://schema/op`, name: 'op 规范（字段/必填/示例）', mimeType: 'application/json', description: 'asoard run plan.json / asr_batch 使用的全部 op 定义与句柄规则' },
    { uri: `asr://schema/doc`, name: '.as 文档结构 Schema', mimeType: 'application/json', description: 'JSON Schema + 速查表（节点字段、表格不变量、控件、触发器/动作、令牌）' },
    { uri: 'asr://presets', name: '预设目录（54 个）', mimeType: 'application/json', description: 'id/名称/分类/尺寸/说明/表格规格' },
    { uri: `asr://doc/${docId}/outline`, name: '文档大纲', mimeType: 'application/json' },
    { uri: `asr://doc/${docId}/json`, name: '完整文档', mimeType: 'application/json' },
  ];
}

export function readResource(ctx: McpCtx, uri: string): { uri: string; mimeType: string; text: string } {
  if (uri === GUIDE_URI || uri === 'asr://guide/authoring/' || uri === 'asr://authoring') {
    return { uri, mimeType: 'text/markdown', text: authoringGuide };
  }
  if (uri === SHORT_GUIDE_URI || uri === 'asr://guide/short/') {
    return { uri, mimeType: 'text/markdown', text: shortGuide() };
  }
  if (uri.endsWith('/outline')) {
    if (!ctx.session) throw new AsrError('E_ARGS', '还没有打开文档');
    return { uri, mimeType: 'application/json', text: JSON.stringify(outline(ctx.session)) };
  }
  if (uri.endsWith('/json')) {
    if (!ctx.session) throw new AsrError('E_ARGS', '还没有打开文档');
    return { uri, mimeType: 'application/json', text: JSON.stringify(ctx.session.doc) };
  }
  if (uri === 'asr://presets') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(
        PRESETS.map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category,
          w: p.w,
          h: p.h,
          desc: p.desc,
          table: p.table ?? null,
          rootType: p.root.type,
          childNames: (p.root.children ?? []).slice(0, 40).map((c) => c.name),
          isControl: p.category === 'input',
        })),
      ),
    };
  }
  if (uri === 'asr://schema/op') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify({
        version: APP_VERSION,
        handles: OP_HANDLES,
        guidance: '坐标一律是画布绝对坐标；node.add 的 x/y 与 preset.insert 的 at 相对目标画板左上角。表格只走 preset.insert(table)→dataset.import→table.bind；表单与按钮控件走 preset.insert（静态按钮也可 control.convert）；link 必须挂在叶子图元上（不能挂普通 group，button 控件根除外）。完整规则见 asr://guide/authoring。',
        ops: OP_SPECS,
      }),
    };
  }
  if (uri === 'asr://schema/doc') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify({ schema: asSchema, quickRef: QUICK_REF }, null, 0),
    };
  }
  throw new AsrError('E_NOT_FOUND', `未知资源：${uri}`, { hint: `可用资源：${resourceList(ctx).map((r) => r.uri).join('、')}` });
}

export function promptList(): Array<{ name: string; title: string; description: string; arguments?: unknown[] }> {
  return [
    { name: 'authoring-guide', title: 'AI 作者规范', description: '把完整的 Asoar AI 作者规范（docs/ai-authoring.md）作为上下文载入', arguments: [] },
    { name: 'build-flow', title: '搭一条流程', description: '从一句需求到 3–4 帧可点原型（强制遵守作者规范）', arguments: [{ name: '需求', required: true }] },
    { name: 'audit-prototype', title: '体检原型', description: '跑门禁、导出 PNG 并给出人话修复清单', arguments: [] },
    { name: 'restyle', title: '只改视觉', description: '不动结构，只调颜色/字阶/间距', arguments: [{ name: '风格', required: true }] },
  ];
}

export function promptGet(name: string, args: Record<string, unknown>): { description: string; messages: Array<{ role: string; content: { type: string; text: string } }> } {
  const need = String(args?.['需求'] ?? args?.topic ?? '一个登录流程');
  const style = String(args?.['风格'] ?? args?.style ?? '克制、浅色、卡片化');
  const buildRules = [
    '开始前必须读取资源 asr://guide/authoring（Asoar AI 作者规范），并严格遵守：',
    '- 只用 asr_* 工具修改；改前先 asr_inspect 拿真实 id；坐标是画布绝对坐标（node.add 的 x/y 与 preset.insert 的 at 相对画板左上角）。',
    '- 画板：移动端 390x844，桌面后台 1440x1024；同一页所有区块共用同一内容宽度与左右边线，帧尺寸贴近内容范围。',
    '- 表格：preset.insert("table") → asr_dataset import（首行表头 TSV）→ asr_table bind；禁止手写 table、表外浮状态列、假分页；数据要真实多样。',
    '- 表单：只用 preset.insert(input/select/...) 自动生成控件，禁止用静态 rect 冒充输入框；标签与输入框不重叠，占位文案语义正确。',
    '- 交互：asr_link 只能挂叶子图元（rect/ellipse/text/line/image），不能挂 group 根；所有按钮/页签/行操作/返回都要有真实连线；源与目标不可同帧。',
    '- 视觉：用 Asoar 令牌色（brand #3E6BE0 / ink #141A26 / mute #6B7789 / line #E3E8F0 / surface #F4F6FA）；不要留残影底块、缺字形方框、大片空白。',
    '- 收尾：asr_gate 无阻断 → asr_export 导出 HTML+PNG（w/h 传画板真实尺寸）→ 亲自读图对照规范 §10 清单修正；gate 通过不等于完成。',
  ].join('\n');
  const text =
    name === 'authoring-guide'
      ? authoringGuide
      : name === 'audit-prototype'
        ? `请对当前 Asoar 文档按 asr://guide/authoring 的标准体检：
1) 依次调用 asr_inspect、asr_gate，汇总阻断项与警告；
2) 按 asr_export 导出 PNG（w/h 用画板尺寸）并读图，检查 gate 不覆盖的项：表头是否被遮挡、表格列宽/对齐/行文字是否居中、是否有 null 单元格或错列、控件是否是真控件且标签不压框、数据是否真实不重复、分页数字是否真实、是否 0 交互或连线挂在 group 上、是否有残影/缺字形/大片空白；
3) 按“问题→位置(节点名/id)→怎么改(具体工具/参数)”列出清单并修复，最后重跑 gate + 重新截图确认。`
        : name === 'restyle'
          ? `只调整视觉，不改结构与交互。开始前先读 asr://guide/authoring 的 §6 视觉规范：
先 asr_inspect 拿到节点 id，再用 asr_text / asr_node(asr_node action=update) 调整颜色、字号、间距、圆角；颜色只用令牌（brand #3E6BE0 / ink #141A26 / mute #6B7789 / faint #9AA5B8 / line #E3E8F0 / surface #F4F6FA 等）。风格要求：${style}。改完跑 asr_gate 并导出 PNG 自查，最后列出改动清单。`
          : `${buildRules}\n\n任务：请用 Asoar 把「${need}」做成可点原型：\n1) asr_doc new 建文档（尺寸按场景：移动端 390x844 / 桌面 1440x1024）→ asr_inspect 确认画板 id；\n2) asr_frame 铺 3–4 帧（列表/详情/结果…）→ 先排骨架再插预设（asr_preset）→ asr_dataset/asr_table 灌数据 → asr_link 连线（叶子图元）→ asr_gate 无阻断 → asr_export 导出 HTML+PNG 并读图检查；\n3) 最后给出 3 条可继续迭代的建议。`;
  return { description: name, messages: [{ role: 'user', content: { type: 'text', text } }] };
}

export { SERVER_INSTRUCTIONS };






