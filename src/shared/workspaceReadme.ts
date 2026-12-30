/**
 * AI 工作目录的 README / AGENTS 约定（纯函数，不碰 fs，渲染层与主进程共用）。
 *
 * 分工（2026-12-22 第二十四轮确认；2026-12-24 第二十八轮补全内容与刷新判定）：
 * - `README.md`：Asoar 独占，只讲 CLI / MCP 工具用法；文件头一行标记 `<!-- asoar:readme v=<版本> t=<模板 rev> -->`。
 * - `AGENTS.md`：本目录的项目登记（定位 / 目录结构 / 产出 / 关键路径）；Asoar 只在文件不存在时种一次骨架，之后永不读写。
 *
 * 刷新判定（第二十八轮改）：不再「同版本就跳过」，而是把生成结果与现有文件**逐字节比对**
 * （只把生成时间戳归一化）。原因：未发布轮次不改 package.json 版本号，旧判定会让模板 /
 * 能力计数的更新永远不落地（README 曾停在 29 op，源码已是 41）。
 */

export const README_FILE = 'README.md';
export const AGENTS_FILE = 'AGENTS.md';
export const README_BACKUP_FILE = 'README.md.bak';

/** 模板修订号：模板内容一改就调大；写进文件头 `t=`，一眼看出 README 是哪版模板生成的。 */
export const README_TEMPLATE_REV = '20261229-1';

/** 文件头标记：`<!-- asoar:readme v=0.3.1 t=20261224-1 -->`（老版本只有 `v=`）。 */
export const README_MARKER_RE = /^<!--\s*asoar:readme\s+v=([0-9A-Za-z._-]+)(?:\s+t=([0-9A-Za-z._-]+))?\s*-->$/m;

/** 本地时间戳 `YYYY-MM-DD HH:mm`（不用 toISOString，避免把 UTC 写给人看）。 */
export function formatStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** op 前缀分组（如 `frame.*` 4）。 */
export interface OpFamily {
  label: string;
  count: number;
}

/** 能力计数：由主进程从源码注册表实时统计（`electron/workspaceReadme.ts`），不再手写常量。 */
export interface ReadmeCapabilities {
  ops: number;
  presets: number;
  actions: number;
  triggers: number;
  /** op 按前缀分组；缺省时不列「op 分组」这一行。 */
  opFamilies?: OpFamily[];
}

/** 把 op 名列表压成前缀分组：只出现一个的写全名（`text.set`），多个的写 `前缀.*`，保持注册表先后顺序。 */
export function summarizeOps(names: string[]): OpFamily[] {
  const order: string[] = [];
  const map = new Map<string, string[]>();
  for (const name of names) {
    const dot = name.indexOf('.');
    const key = dot > 0 ? name.slice(0, dot) : name;
    const list = map.get(key);
    if (list) {
      list.push(name);
    } else {
      order.push(key);
      map.set(key, [name]);
    }
  }
  return order.map((key) => {
    const list = map.get(key) as string[];
    return { label: list.length === 1 ? list[0] : `${key}.*`, count: list.length };
  });
}

export interface ReadmeMarker {
  version: string;
  /** 模板修订号；老版本 README（只有 `v=`）为 null。 */
  template: string | null;
}

/** 读文件头标记；不是 Asoar 生成的 README 返回 null。 */
export function readmeMarker(text: string): ReadmeMarker | null {
  const m = README_MARKER_RE.exec(text);
  if (!m) return null;
  return { version: m[1], template: m[2] ?? null };
}

/** 读文件头版本标记；不是 Asoar 生成的 README 返回 null。 */
export function readmeMarkerVersion(text: string): string | null {
  return readmeMarker(text)?.version ?? null;
}

const STAMP_RE = /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/g;

/** 比对指纹：生成时间戳归一化（时间变了不算内容变了）+ 统一换行。 */
export function readmeFingerprint(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(STAMP_RE, '<AT>');
}

/** 命令速查：按用途分组；`as` 列是「`asoard xxx`」整段写法，`why` 列是作用。 */
const CMD_GROUPS: Array<{ title: string; rows: Array<[string, string]> }> = [
  {
    title: '入门（先看再动手）',
    rows: [
      ['`asoard guide [--short] [--json]`', '**必读**：AI 作者规范全文（生成 / 修改 `.as` 前先看）；`--short` 只取 §0 铁律 + §1 工作流 + §10 交付清单（约全文 1/5）；`--json` 输出 `{version, bytes, guide}`'],
      ['`asoard ops [<名字或前缀>] [--json]`', '列出全部 op 的字段 / 必填 / 示例（另含 `quickRef` 与句柄规则）；给名字或前缀（如 `asoard ops table`）只看这一类'],
      ['`asoard new <file.as> [--name 名称] [--size 390x844] [--frames 3]`', '新建工程（默认 1 个画板；`--frames N` 自动补到 N 个）'],
      ['`asoard migrate <old.asr.json> [out.as] [--force]`', '迁移旧版 `.asr.json` 到 `.as`（目标已存在要加 `--force`）'],
    ],
  },
  {
    title: '读',
    rows: [
      ['`asoard list [--json]`', '列出工作目录里的工程（名称 / 帧数 / 大小 / 版本）'],
      ['`asoard map <file.as> [--json]`', '**改前第一眼看**：一屏工程地图——帧 / 浮窗 / 面板 / 表格 / 数据集 / 控件分型 / 连线分动作（id + 名字 + 路径，≈3 KB）'],
      ['`asoard inspect <file.as> [--frame id \| --node id] [--depth 2] [--limit N] [--all] [--brief]`', '看画板（`--frame`）或任意容器（`--node`，如浮窗根 / 面板）的节点树（节点带样式 / 控件 / 表格 / 浮窗 / 面板摘要；子节点默认全量，`--limit` 才截断并给 `more`）；`--brief` 省掉坐标与外观（约 −70%）'],
      ['`asoard find <file.as> --text 文案 \| --name 名字 \| --namePrefix 前缀 \| --type 类型 \| --style 样式 \| --has control\|table\|float\|panel\|list [--frame id] [--limit N]`', '按语义找节点（命中一律带**祖先路径**，重名也能唯一指认）；`--json` 机器可读'],
      ['`asoard node <file.as> <id 或唯一名字>`', '单节点全貌：解析后样式 / 控件 / 表格 / 浮窗 / 面板 / 列表 / 连线（入·出）/ 父链'],
      ['`asoard diff <旧.as> <新.as> [--limit N]`', '语义差异：新增 / 删除 / 改动的节点（逐字段 from → to）、连线、数据集、样式（按祖先路径）'],
      ['`asoard diff <新.as> --against last`', '与最近一份留档（`.asoard/snapshots/`）比；也接受旧 `.as` / 快照 `.json` 路径。改完自检最常用'],
    ],
  },
  {
    title: '写',
    rows: [
      ['`asoard run <plan.json> [--json]`', '原子批量执行 ops（一条撤销；plan 格式见 §1）'],
      ['`asoard fix <file.as> [--prune] [--repair] [--drop-loose] [--repack] [--dry]`', '`--prune` 清悬空引用（缺参 / 指向已删节点的连线与步骤）；`--repair` 对齐 parentId 与 children，并清掉悬空的子引用（没东西可修时不写盘）；`--drop-loose` 删游离节点；`--repack` 不动语义、按当前紧凑规则重写文件（给被存肿的旧文件瘦身）；默认只体检，`--dry` 看将改多少'],
      ['`asoard undo <file.as>`', '回到上一份留档（第一次保存前没有旧版可回退）'],
    ],
  },
  {
    title: '交付',
    rows: [
      ['`asoard export <file.as> --html out.html | --last [--png out.png --w 宽 --h 高 --scale 2 --no-shell] [--start 帧id] [--gate] [--no-record]`', '导出单文件 HTML / PNG 截图；`--start` 指定从哪一帧开始（看弹框 / 后几帧）；`--gate` 顺带体检，输出给 `blocked`，有阻断项时**退出码 2**。导出成功会把位置记进 `.as` 的 `export.lastHtml`（`--no-record` 关掉）；之后 `asoard export <file.as> --last` 直接覆盖上次位置（不弹保存框、可写工作区外）'],
      ['`asoard gate <file.as>`', '导出前体检（**退出码 2 = 有阻断项**；输出 `{id, label, pass, detail, severity}` 数组）'],
      ['`asoard shot <page.html> --png out.png [--w 390 --h 844 --scale 2] [--states "a,b+c,标签=步骤+步骤"] [--cols 2]`', '给已导出的 HTML 页面截图；`--states` 依次点出多个交互态并拼成**一张对比图**（每格上方是标签；`标签=步骤+步骤` 给态起名）'],
    ],
  },
  {
    title: '服务',
    rows: [
      ['`asoard mcp [--doc file.as] [--read-only] [--workspace 目录]`', '启动 MCP 服务（stdio）；`--read-only` 禁写工具，`--doc` 预打开指定文档'],
    ],
  },
];

export function buildReadme(c: {
  version: string;
  at: string;
  workspace: string;
  capabilities: ReadmeCapabilities;
}): string {
  const cap = c.capabilities;
  const cmdCount = CMD_GROUPS.reduce((n, g) => n + g.rows.length, 0);
  const families = cap.opFamilies ?? [];
  const familyLine = families
    .map((f) => (f.count === 1 ? `\`${f.label}\`` : `\`${f.label}\` ${f.count}`))
    .join(' · ');

  const lines: string[] = [
    `<!-- asoar:readme v=${c.version} t=${README_TEMPLATE_REV} -->`,
    '<a id="top"></a>',
    '# Asoar 工作目录 · CLI 与 MCP 使用说明',
    '',
    '> 本文件由 **Asoar 自动生成并整份刷新**（请勿手改）：模板或能力计数变了就整份覆盖，内容一致才跳过。',
    '> 本目录的**项目登记**（定位 / 目录结构 / 产出清单 / 关键路径）见 [AGENTS.md](./AGENTS.md)。',
    '> **AI 作者规范全文**不在这里：`asoard guide`，或 MCP 资源 `asr://guide/authoring`。',
    '',
    `- 当前工作目录：\`${c.workspace}\``,
    `- 生成：Asoar ${c.version} · 模板 t=${README_TEMPLATE_REV} · ${c.at}`,
    `- 能力快照：${cap.ops} 个 op · ${cap.presets} 个预设 · ${cap.actions} 种动作 · ${cap.triggers} 种触发器`,
    '',
    '**目录** · [1. 快速上手](#quick) · [2. 接入方式](#connect) · [3. 命令速查](#cmds) · [4. 参数与退出码](#params) · [5. 能力速览](#cap) · [6. 文档索引](#docs) · [7. 组件样式与主题](#style) · [8. 常见坑 FAQ](#faq) · [9. 动手前 & 交付前](#rules) · [生成记录](#gen)',
    '',
    '---',
    '',
    '<a id="quick"></a>',
    '## 1. 快速上手',
    '',
    '```bash',
    '# ① 先读规范（必读，规范全文）',
    'asoard guide',
    '',
    '# ② 新建工程（默认 1 个画板，390×844）',
    'asoard new demo.as --name "订单原型" --size 390x844',
    '',
    '# ③ 看画板与节点树，拿到真实节点 id',
    'asoard inspect demo.as --depth 2',
    '',
    '# ④ 批量执行 plan.json（整批原子生效 = 一条撤销）—— 样例见下',
    'asoard run plan.json --workspace . --json',
    '',
    '# ⑤ 导出前体检（退出码 2 = 有阻断项）',
    'asoard gate demo.as',
    '',
    '# ⑥ 导出单文件 HTML + PNG，然后亲自读图（--w/--h 必须是画板尺寸）',
    'asoard export demo.as --html demo.html --png demo.png --w 390 --h 844 --scale 2 --no-shell',
    '',
    '# 需要回退时：回到上一份留档',
    'asoard undo demo.as',
    '```',
    '',
    '**最小 `plan.json`**（与 `demo.as` 放同目录，`asoard run plan.json` 即可跑通）：',
    '',
    '```json',
    '{',
    '  "doc": "demo.as",',
    '  "name": "订单原型",',
    '  "size": "390x844",',
    '  "create": true,',
    '  "ops": [',
    '    { "op": "frame.add", "name": "订单列表", "w": 390, "h": 844, "bg": "#F4F6FA" },',
    '    { "op": "text.set", "frame": "$0", "x": 24, "y": 56, "w": 320, "h": 32, "text": "订单列表", "size": 22 },',
    '    { "op": "dataset.import", "name": "订单数据", "tsv": "订单号\\t项目名称\\t状态\\t金额\\nDD-001\\t稳健增利债券 A\\t进行中\\t320000.00\\nDD-002\\t科创 50ETF\\t已完成\\t512380.00" },',
    '    { "op": "preset.insert", "preset": "table", "frame": "$0", "at": [16, 160] },',
    '    { "op": "table.bind", "table": "$3", "dataset": "$2", "pageSize": 5 },',
    '    { "op": "preset.insert", "preset": "btn-primary", "frame": "$0", "at": [35, 760], "patch": { "text": "新建订单" } }',
    '  ],',
    '  "gate": true,',
    '  "export": { "html": "demo.html", "png": "demo.png", "w": 390, "h": 844 }',
    '}',
    '```',
    '',
    '- 句柄 `$n`：引用本批第 n 个 op（从 0 起）的产出 id；`$n.ids.0` 取多产出（如 `states.make`）；只能引用更早的 op。',
    '- `"gate": true`：run 结束时体检，有阻断项 → 退出码 2，`gate.blocked` 列出阻断项 id。',
    '- `"export": { html, png, w, h }`：run 结束时顺带导出 HTML / PNG 截图。',
    '- 一次最多 200 条 op；整批原子执行（一起成功或一起失败）。',
    '',
    '<a id="connect"></a>',
    '## 2. 接入方式',
    '',
    '**MCP（推荐）** —— 在 AI 客户端的 MCP 配置里加上（Asoar 首页「复制 MCP 配置」会自动填好下面两处占位的真实值）：',
    '',
    '```json',
    '{',
    '  "mcpServers": {',
    '    "asoar": {',
    '      "command": "node",',
    '      "args": ["<asoard.cjs 的完整路径>", "mcp", "--workspace", "<本工作目录>"]',
    '    }',
    '  }',
    '}',
    '```',
    '',
    '**CLI** —— `asoard <命令>`（打包在 Asoar 的 `dist-electron/asoard.cjs`，也可 `node asoard.cjs <命令>`）',
    '',
    '- 公共参数：`--workspace <目录>`（默认当前目录）、`--json`（机器可读输出）',
    '',
    `<a id="cmds"></a>`,
    `## 3. 命令速查（${cmdCount} 条）`,
    '',
  ];

  for (const g of CMD_GROUPS) {
    lines.push(`### ${g.title}`, '', '| 命令 | 作用 |', '| --- | --- |');
    for (const [cmd, why] of g.rows) lines.push(`| ${cmd} | ${why} |`);
    lines.push('');
  }

  lines.push(
    '<a id="params"></a>',
    '## 4. 参数与退出码',
    '',
    '| 项 | 说明 |',
    '| --- | --- |',
    '| `--workspace <目录>` | 公共参数：工作目录（缺省 = 当前目录；文件参数在别的目录时**自动切到该目录**，并在 stderr 提示一行） |',
    '| `--json` | 公共参数：机器可读输出（`inspect` / `gate` 本身就输出 JSON） |',
    '| `--w` / `--h` | `export` / `shot` 的视口尺寸，**必须等于目标画板尺寸**（移动端 390×844；桌面大画板建议 `--scale 1` 或 `2`） |',
    '| `--scale` | PNG 截图倍率，默认 2 |',
    '| `--no-shell` | 导出 / 截图去掉演示外壳（看图时优先用） |',
    '| `--gate` | `export` 的参数：导出时顺带体检，输出里带 `blocked` |',
    '| `--depth` / `--all` | `inspect` 的图层树深度（0–12，默认 2）；`--all` 等于 12 |',
    '| `--node` / `--brief` | `inspect`：`--node <id>` 看任意容器子树（浮窗根 / 面板 / 表格）；`--brief` 省掉坐标与外观（约 −70%）|',
    '| `--against` | `diff`：`--against last` 与最近一份留档比；也可传旧 `.as` / 快照 `.json` 路径 |',
    '| `--limit` | `inspect` 每层最多展开几个子节点（缺省 0 = 全部，截断时给 `more`）；`find` 最多返回几条（缺省 50，0 = 全部） |',
    '| `--start` | `export`：从哪一帧开始（帧 id）；不改文档的 `startFrameId` |',
    '| `--last` / `--no-record` | `export`：`--last` 直接覆盖 `.as` 里 `export.lastHtml` 记录的上次位置（与 `--html` 二选一，是唯一允许写到工作区外的出口）；`--no-record` 导出后不写回记录 |',
    '| `--states` / `--cols` | `shot`：多态对比图（态用逗号分隔，步骤用 `+` 连接：节点 id / 图层名 / 文本 / CSS 选择器）；`--cols` 列数默认 2 |',
    '| `--dry` / `--prune` / `--repair` / `--drop-loose` / `--repack` | `fix`：`--dry` 只报告；`--prune` 清悬空引用；`--repair` 对齐 parentId + 清悬空子引用；`--drop-loose` 删游离节点；`--repack` 按当前紧凑规则重写（语义不变） |',
    '| `--read-only` | `mcp` 只读模式：不注册写工具，不写文件 |',
    '| `--force` | `migrate`：覆盖已存在的目标（`new` 遇到同名文件会直接报错 → 换路径或先删旧文件） |',
    '',
    '| 退出码 | 含义 |',
    '| --- | --- |',
    '| `0` | 成功 |',
    '| `1` | 参数错误 / 文件不存在 / 校验失败等执行错误 |',
    '| `2` | 有阻断项：`asoard gate`、`asoard export --gate` 查出阻断，或 `asoard run` 且 plan 里 `"gate": true` 时出现阻断 |',
    '',
    '<a id="cap"></a>',
    '## 5. 能力速览（随版本自动更新）',
    '',
    `- ${cap.ops} 个 op · ${cap.presets} 个预设 · ${cap.actions} 种动作 · ${cap.triggers} 种触发器 —— 由源码注册表实时统计，不是手填数字`,
    '- 批量改：`node.restyle`（套样式）与 `node.batchUpdate`（改外观）都按 `filter`（与 `asoard find` 同语义）批量命中，`dryRun:true` 先看清单；`asoard find` / `asoard node` / `asoard diff` 是「按语义找 / 看全貌 / 看差异」的三条只读命令',
  );
  if (familyLine) lines.push(`- op 分组：${familyLine}`);
  lines.push(
    '- 规范全文：`asoard guide`；机器可读：`asoard ops --json`；MCP 资源：`asr://guide/authoring`、`asr://schema/op`、`asr://schema/doc`、`asr://presets`',
    '',
    '<a id="docs"></a>',
    '## 6. 文档索引',
    '',
    '| 入口 | 内容 |',
    '| --- | --- |',
    '| `asoard guide` · MCP `asr://guide/authoring` | AI 作者规范全文：铁律 / 工作流 / 坐标 / 预设 / 表格 / 控件 / 交互 / 门禁（§10）/ 事故黑名单（§11）/ 组件样式表（§16）/ 自适应（§17）/ 语义查找·diff·fix（§18） |',
    '| `asoard guide --short` · MCP `asr://guide/short` | 短版规范：§0 铁律 + §1 工作流 + §10 交付清单（约全文 1/5） |',
    '| `asoard ops --json` · MCP `asr://schema/op` | 全部 op 的字段 / 必填 / 示例 + 句柄规则 |',
    '| MCP `asr://schema/doc` | `.as` 文档结构 Schema + 速查表（节点字段、表格不变量、控件、触发器 / 动作、令牌） |',
    '| MCP `asr://presets` | 预设目录（id / 名称 / 分类 / 尺寸 / 表格规格） |',
    '| MCP `asr://doc/<id>/outline` · `asr://doc/<id>/json` | 当前文档的大纲 / 完整 JSON |',
    '| 示例工程 `examples/orders/plan.json` | 带表格、数据集、连线、导出的完整示例（相对 Asoar 仓库根） |',
    '',
    '**MCP 工具（17 个）**：`asr_doc` `asr_inspect` `asr_find` `asr_frame` `asr_node` `asr_text` `asr_preset` `asr_component` `asr_link` `asr_table` `asr_dataset` `asr_state` `asr_export` `asr_gate` `asr_diff` `asr_undo` `asr_batch`',
    '',
    '<a id="style"></a>',
    '## 7. 组件样式与主题（`style.*`）',
    '',
    '- `.as` 内置 `componentStyles`（离线自包含）：节点用 `styleId` **显式引用**同分类样式，`presetId` 只记来源预设。',
    '- 改一条样式 = 改所有引用它的组件（一条撤销）；只想自己不一样 → `style.create {node}` 新建同分类样式并自动切绑；手改子图层不会自动脱钩，需 `style.unbind`。',
    '- 删除有引用的样式要显式写 `onReferenced: "rebind"`（改绑同类）或 `"unbind"`（解绑保留外观）。',
    '- 表格绑定样式后外观写 `model.styleTheme`，内置 `table.theme` 让位；列级颜色、状态规则色、操作列颜色受保护。',
    '- 平台批量：`style.importTemplate {template:{name,version,tokens,styles}}` 导入平台样式模板并写 `doc.platform`；平台模式下 `preset.insert` 按推荐默认样式自动绑定（按钮 → `seed.btn.N` 等）；`style.migrate` 按外观指纹给旧文件自动补绑。',
    '- 自适应属于组件实例：`sizing {autoW, autoH, maxW, maxH}`，用 `node.autosize`（或 `text.set` 的 `autoW/autoH`）开关；只改颜色 / 圆角不触发几何重算，改字号 / 内边距 / 字重会批量重算引用组件的自适应尺寸。',
    '- 门禁新增：`style-ref-missing`、`style-cat-mismatch`（阻断）、`style-orphan`（提示）。',
    '- 全文：规范 §16 组件样式表、§17 组件自适应宽度 / 高度。',
    '',
    '<a id="faq"></a>',
    '## 8. 常见坑（FAQ）',
    '',
    '1. **`link` 挂不上**：连线源必须是叶子图元（rect / ellipse / text / line / image）或 frame；唯一例外是 button 控件根。普通 group 不能当源。',
    '2. **别手写 `table` / `control` 字段**：表格、表单控件、按钮一律 `preset.insert` 插入，再用 `table.bind` / `control.set` 改。',
    '3. **别猜节点 id、别 grep 整份 .as**：先 `asoard inspect <file.as> --frame <id>` 看树，或 `asoard find <file.as> --text/--name/--namePrefix/--has` 按语义找（命中带祖先路径）；plan 里用句柄 `$n`；单节点看 `asoard node <file> <id>`。',
    '4. **Windows 路径有空格 / 中文**：整条参数加引号，如 `--workspace "X:\\我的项目\\原型"`。',
    '5. **`gate` 通过 ≠ 能交付**：gate 只查连线参数 / 结构引用 / 资源 / 体积 / 未知字段 / 游离色 / 孤儿数据集；表格几何、遮挡、假数据、缺字形要 `export --png` 亲自读图对照规范 §10 清单。',
    '6. **`--w/--h` 不是画板尺寸**：截出来的图会裁切或留白；按目标画板宽高写。',
    '7. **改完 `.as` 忘了重新导出**：交付前重新 `export`，别拿旧 HTML 交差。',
    '',
    '<a id="rules"></a>',
    '## 9. 动手前 & 交付前（铁律）',
    '',
    '1. 先 `asoard guide` / `inspect` 拿真实 id，不猜 id；表格 / 表单控件 / 按钮一律走 `preset.insert`',
    '2. 不手写整份 `.as` JSON，只用 MCP 工具或 `asoard run plan.json`',
    '3. 交付前：`gate` 无阻断 → `export --png` → 亲自读图对照规范 §10 清单 → 修 → 复跑',
    '4. `link` 只挂叶子图元（button 控件根除外）；不手写 `table` / `control` 字段',
    '',
    '<a id="gen"></a>',
    '## 生成记录',
    '',
    '| 项 | 值 |',
    '| --- | --- |',
    `| 生成程序 | Asoar ${c.version} |`,
    `| README 模板 | t=${README_TEMPLATE_REV} |`,
    `| 能力快照 | ${cap.ops} op · ${cap.presets} 预设 · ${cap.actions} 动作 · ${cap.triggers} 触发器 |`,
    `| 生成时间 | ${c.at} |`,
    `| 本工作目录 | \`${c.workspace}\` |`,
    '',
    '> 刷新规则：启动 / 改工作目录时把本文件与「当前模板 + 当前能力计数 + 当前目录」生成的结果比对（时间戳不计），不同就整份覆盖，相同则跳过不改 mtime。',
    '',
  );
  return lines.join('\n');
}

export function buildAgentsSkeleton(): string {
  return [
    '# 项目登记',
    '',
    '> 骨架由 Asoar 首次生成；之后由你 / AI 维护，Asoar 不会再改这个文件。',
    '> 工具用法（CLI / MCP、命令、验收）见 [README.md](./README.md)。',
    '',
    '## 项目定位',
    '',
    '（这个工作区做什么、只放什么）',
    '',
    '## 目录结构',
    '',
    '（根目录只放 README.md / AGENTS.md；每个需求在 `原型输出/` 下建一个子目录，放 `.as`、`.html`、`-说明.md`）',
    '',
    '## 当前产出',
    '',
    '| 文件 | 说明 |',
    '| --- | --- |',
    '|  |  |',
    '',
    '## 工作约定',
    '',
    '1. ',
    '',
    '## 关键路径',
    '',
    '| 用途 | 路径 |',
    '| --- | --- |',
    '| 需求文档 |  |',
    '| Asoar 源码 |  |',
    '',
  ].join('\n');
}

export type ReadmeAction = 'write-readme' | 'refresh-readme' | 'unchanged' | 'migrate' | 'skip';

export interface PlanInput {
  /** 现有 README.md 内容；文件不存在传 null。 */
  existingReadme: string | null;
  /** AGENTS.md 是否已存在。 */
  hasAgents: boolean;
  /** README.md.bak 是否已存在。 */
  hasBackup: boolean;
  version: string;
  at: string;
  workspace: string;
  /** 能力计数（主进程从源码注册表实时统计）。 */
  capabilities: ReadmeCapabilities;
  /** 手动「重新生成」：内容一致也刷新（更新时间戳）。 */
  force?: boolean;
}

export interface SyncPlan {
  action: ReadmeAction;
  /** 要写入 README.md 的新内容。 */
  readme?: string;
  /** 要写入 AGENTS.md 的内容：骨架或迁来的旧 README 原文。 */
  agents?: string;
  /** 是否写 README.md.bak（仅迁移时，且原来没有 .bak）。 */
  writeBackup?: boolean;
  reason?: string;
  /** 现有 README 里的标记版本（无标记为 null）。 */
  markerVersion?: string | null;
}

/**
 * 处置判定（纯函数，主进程只负责按结果落盘）：
 * - 没有 README → 生成（顺手补 AGENTS 骨架）
 * - 有标记（Asoar 版）→ **比对内容指纹**（时间戳归一化）：一致才 unchanged，不同 / force 就整份刷新
 * - 无标记（手写版）：AGENTS 不存在 → 原文迁成 AGENTS（+ .bak）再写新 README；
 *   AGENTS 已存在 → 不迁不覆盖，skip 交给人处理
 */
export function planWorkspaceReadme(i: PlanInput): SyncPlan {
  const readme = buildReadme({
    version: i.version,
    at: i.at,
    workspace: i.workspace,
    capabilities: i.capabilities,
  });
  const skeleton = i.hasAgents ? undefined : buildAgentsSkeleton();

  if (i.existingReadme === null) {
    return { action: 'write-readme', readme, agents: skeleton, markerVersion: null };
  }

  const marker = readmeMarker(i.existingReadme);
  if (marker !== null) {
    const same = readmeFingerprint(i.existingReadme) === readmeFingerprint(readme);
    if (same && !i.force) {
      return { action: 'unchanged', markerVersion: marker.version, agents: skeleton, reason: '内容已与当前模板一致' };
    }
    const why = i.force
      ? '手动重新生成'
      : same
        ? '内容一致但要求刷新时间戳'
        : !marker.template
          ? '旧版 README（无模板号），按新模板整份刷新'
          : '模板 / 能力计数 / 工作目录有变化，整份刷新';
    return { action: 'refresh-readme', readme, markerVersion: marker.version, agents: skeleton, reason: why };
  }

  // 手写版（无标记）：只在 AGENTS.md 还不存在时迁移，否则一律不碰。
  if (!i.hasAgents) {
    return {
      action: 'migrate',
      readme,
      agents: i.existingReadme,
      writeBackup: !i.hasBackup,
      markerVersion: null,
    };
  }
  return {
    action: 'skip',
    reason: 'README.md 是手写版（无 asoar:readme 标记），且 AGENTS.md 已存在：为避免覆盖，未改动任何文件',
    markerVersion: null,
  };
}