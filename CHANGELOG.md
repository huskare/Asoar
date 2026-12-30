# 更新日志

本项目遵循语义化版本：`主版本.次版本.修订号`。

## 0.5.0 — 2026-12-30

> 本次发版合并 4 轮改动（各轮日期见小标题）。

### 第三十三轮 · 导出位置记忆 + 一键覆盖导出（2026-12-29）

> 方案确认：`docs/2026-12-29-第三十三轮-导出位置记忆与一键覆盖导出方案确认.html`（v2 已确认：顶栏不新增按钮；导出浮层第 1 节「导出位置」+ 页脚「覆盖导出」；浮层即确认面）。

- **`.as` 顶层新增可选 `export.lastHtml`**：最后一次导出单文件 HTML 的位置记忆 `{ path, dir, fileName, exportedAt, options, bytes?, appVersion? }`。`path` 为绝对路径（权威字段），`dir` / `fileName` 由 `path` 派生；`options` 为上次实际生效的选项（`shell` / `hotspots` / `watermark` + 可选 `presenter` / `startFrameId`）。缺省 / 不合法（相对路径、非 `.html` `.htm`）= 未记录；只记最后一条，不保留历史；**不改 `meta.updatedAt`**；旧 `.as` 零迁移。
- **新模块** `src/model/exportRecord.ts`（纯字符串路径工具，主进程 / 渲染器 / CLI 共用）：`makeExportRecord` / `readExportRecord` / `writeExportRecord` / `formatExportedAt` / `describeExportOptions` 等。
- **GUI 导出浮层（`ExportDialog.tsx`）**：新增第 1 节「导出位置」（文件名 + 目录 + 上次时间 + 字节数 + 选项摘要 + 状态徽标：可覆盖 / 文件已删 / 目录不存在 / 未记录），原 导出模式 / 页面范围 / 导出选项 / 门禁 顺延为 2–5 节。有记录时打开浮层先用记录里的 options 回填开关；页脚在「立即导出 .html」左侧多一枚「覆盖导出」（主按钮蓝色，立即导出降为描边次按钮）；无记录时保持只有「立即导出 .html」。顶栏不变（仍只有「导出 HTML」，Ctrl+Shift+E 不变）。
  - **覆盖导出**：`window.asr.writeHtml(html, record.path)` 直接写盘（不弹系统保存框）；**立即导出**：系统保存框 `defaultPath` 停在上次目录 + 文件名，另选位置后替换记录。
  - 分支：目录不存在 → 覆盖导出置灰并提示改用立即导出；目标文件被删 → 黄条「将新建同名文件」；有阻断项 → 按钮文案「仍要覆盖（未过体检）」/「仍要导出（未过体检）.html」。
- **写入链路**：导出成功（覆盖或新位置）→ `store.recordHtmlExport()` 写草稿并置 `fileDirty`（不 bump `updatedAt`）→ 若已绑定 `.as` 文件立刻 `onSave()`（`project:save` 原子写）把记录存进文件 → toast「已覆盖导出 … · 已记录到 .as」+「打开所在文件夹」；草稿（无 filePath）只提示「保存 .as 后才会写入文件」；取消 / 写失败不记账。
- **Electron 主进程**（`electron/main.ts` / `preload.ts` / `vite-env.d.ts`）：`export:saveHtml` 支持 `defaultPath`（绝对 `.html` 且父目录存在才采用）；新增 `export:writeHtml`（校验 html 非空、path 为绝对 `.html/.htm` 且父目录存在）与 `export:inspectTarget`（返回 `{dirExists, fileExists}`）。
- **CLI（`asoard export`）**：导出成功即把位置写回 `.as` 并保存（`--no-record` 关闭；旧 `.asr.json` 只读不记）。新增 `--last`：读 `export.lastHtml` 原路径 + 原选项覆盖导出并刷新 `exportedAt`；`--last` 与 `--html` 同给 → `E_ARGS`；无记录 → `E_NOT_FOUND` + hint；目录不存在 → `E_NOT_FOUND`（不自动建目录）；`--last` 时可显式传 `--no-shell/--no-hotspots/--presenter/--start` 覆盖并写回；`--last` 是唯一允许写工作区外绝对路径的出口（手写 `--html` 仍走 `ensureInside`）；JSON 输出带 `overwritten:true`、`recorded:{path,exportedAt}`。`asoard map` 末尾新增「最近导出：…」一行（JSON 带 `lastExport`）。
- **MCP**：`asr_export` 的 `html` 改为与 `last:true` 二选一；导出成功写回 `export.lastHtml` 并保存 `.as`（`record:false` 关闭）；`last:true` 覆盖上次位置（`png` / `w` / `h` 照旧）；`SERVER_INSTRUCTIONS` 补第 10 条。
- **文档 / 规范同步**：`docs/as.schema.json`（根 `export` + `$defs.ExportRecord`）、`docs/format-as.md`（顶层结构示例 + §1 说明 + 第七节可选字段表）、`docs/ai-authoring.md`（§1.1「导出位置记忆 + 一键覆盖」+ §2.1 说明）、工作区 README 模板 `t=20261229-1`（export 行与参数表补 `--last` / `--no-record`）。
- **验收**：新增 `scripts/verify-r33-export.cjs`（`npm run verify:r33`，19 项：无记录 / `--html` 记账字段齐全 / 不改 `updatedAt` / gate 14 项全过 / `--last` 覆盖刷新 / 显式选项写回 / `E_ARGS` / `--no-record` / 无记录 `E_NOT_FOUND` / `--html` 越界拦截 / `--last` 写工作区外 / 目录不存在不建目录 / `map` 最近导出 / MCP `last:true`、`html`、`record:false`、互斥、无记录）与 `scripts/verify-r33-ui.cjs`（`npm run verify:r33:ui`，真实 Electron 窗口 17 项：首次打开未记录 / 立即导出记账 / 回显记录与选项回填 / 覆盖导出写记录路径并刷新 `exportedAt` / 目录不存在置灰 / 文件已删可重建 / 立即导出默认停在上次路径 / 无控制台报错）。全部通过：r33 CLI 19/19、r33 UI 17/17、`verify:r12:mcp` 10/10、`verify:r12:cli` 15/15、`verify:readme` 15/15。
- **本机同步**：重新打包 `.verify/tmp/out-r33/win-unpacked` 并部署到 `%LOCALAPPDATA%\Asoar\current`（旧版备份为 `current.bak-20261229-1815`，`install-source.txt` 已更新）。

### 第三十二轮 · 多选下拉的「全选」行可以关掉（2026-12-28）

- **`control.selectAll`（缺省 true）**：`inputType:"select"` + `multiple:true` 的下拉，导出/预览展开层顶部默认带一行「全选」（勾选/取消作用于当前可见项）。业务原型不需要这个功能时，给控件写 `selectAll:false`，展开层只留纯复选列表 —— 不再靠导出后处理裁 `.asr-mc-top`，桌面端预览与导出 HTML 口径一致。
- 落点：`src/model/types.ts`（`ControlSpec.selectAll`）、`src/export/exporter.ts`（`allHtml` 判定 `c.multiple && c.selectAll !== false`）、`src/cli/core/ops.ts`（`CONTROL_PATCH_KEYS` 加 `selectAll`，`control.set` / `control.batch` 可改）、`src/ui/Inspector.tsx`（下拉多选时多一个「展开层全选」开关）、`docs/ai-authoring.md` §8.2/§15、`docs/as.schema.json`、`src/mcp/authoring.ts` 说明。
- 未设 `selectAll` 的历史工程行为不变（仍带全选行）。

### 第三十一轮 · AI 操作 .as 的难度与速度：A/B/C 三批全做（2026-12-28）

> 针对 `docs/2026-12-28-AI操作as文件-难度与速度复测及优化空间.html` 的实测与清单（PERF-01 / N-01…N-06 / 12-25 遗留 17 项），三批一起收。

### 批次 A（速度 + 定位 + 报错）
- **PERF-01 索引穿参**：`query.ts` 的 `parentOf` / `ancestorsOfNode` / `frameOfNode` / `pathOf` / `shortPath` 接受已建好的 `TreeIndex`；`findNodes` / `nodeDetail` / `diffDocs` / `formatDiff` 各建一次索引透传。实测 V5.as（1,612 节点）：`find --limit 0` **7.80 s → 0.23 s**，`find --type text --limit 0` 4.00 s → 0.24 s，`diff`（507 处改动）6.95 s → 0.27 s。
- **N-01 `inspect --node <id>`**：以任意容器（浮窗根 / 面板 / 表格）为根看子树（`containerDetail`，带 `path` / `parent` / `tags` / `totals`）。看 204 节点的 `G.dlg.genPick`：`--node n_gv_genYg --depth 4 --brief` 16 KB（`--frame` 拉整帧 53 KB）。`asr_inspect` 同步支持 `node`。
- **N-02 `diff --against last`**：与最近一份留档（`.asoard/snapshots/`）比；`readDocLoose` 允许直接读快照 `.json`（不再被扩展名拦下 `E_VALIDATE`）。MCP 新增 `asr_diff`（`against:"last"` 或路径）。
- **N-03 op 必填校验**：`runOp` 前按 `OP_SPECS` 校验必填参数（别名表与 `op.a ?? op.b` 一一对应），错误直说「`node.update` 缺少必填参数 node（收到未知字段 id）」并给「你是不是想写：id → node」与示例；不再退化成「节点不存在：(空)」。

### 批次 B（体积 + 门禁 + schema）
- **BUG-01 紧凑落盘统一**：共享 `shouldWriteCompact(doc, {existingCompact})`（`src/model/projectFile.ts`，阈值 `COMPACT_NODE_THRESHOLD = 200`）——桌面端 `App.tsx` 与 CLI `writeDoc` 同一判定；V5.as 950,548 B → **580,364 B（−39%）**。
- **DOC-03 schema 对齐**：`SceneNode.required` 去掉 8 个「缺省即默认」字段（只留 id/type/name/parentId/x/y/w/h）；`TextStyle` 只要求 `content`；表格列 `align` 不再必填；连线 `transition` 可省；w/h 上限 4000 → 20000；数据集 `source` 不再锁枚举（历史文件有「手工录入」）。V5 校验 **11,733 错 → 0**。
- **BUG-03 `export --gate` 退出码**：查出阻断项时退出码 **2**（以前算了 `blocked` 仍 return 0）。
- **BUG-04 `fix --repair` 也修悬空子引用**：children 里指向已删节点的 id 一并清掉（`repaired.danglingChildren`）。
- **PERF-03 `fix --repair` 空跑不写盘**：没东西可修时 `saved:false`，不动 mtime、不留档。
- **BUG-02**：`inspect --frame` 不存在 → `E_NOT_FOUND` + 候选画板 id（原 `E_INTERNAL`）。

### 批次 C（上下文 + 确认 + 口径）
- **AI-01 自动工作区**：没给 `--workspace` 且文件参数在别的目录时，自动把工作区切到那里（向上找 `.asoard` / `AGENTS.md`），stderr 提示一行 —— 不再动不动 `E_PATH`。
- **AI-03 上下文瘦身**：`asoard guide --short` / MCP 资源 `asr://guide/short`（§0 铁律 + §1 工作流 + §10 交付清单，≈ 全文 1/5，8.3k 字）；`asoard ops <名字或前缀>`（`ops table` 2.8 KB vs 全量 43 KB）。
- **PERF-02 `inspect --brief`**（CLI + `asr_inspect {brief:true}`）：只留 id/type/name/文案/摘要/显隐；整帧 53 KB → 32 KB、弹框子树 16 KB。
- **AI-04 MCP 补 `asr_diff` / `asr_undo`**（工具 15 → 17 个）；`asr_undo` 回退后自动重载会话。
- **N-05 `asoard map <file.as>`**：一屏工程地图（帧 / 浮窗 / 面板 / 表格 / 数据集 / 控件分型 / 连线分动作，2.8 KB）。
- **N-04 口径**：工作区 AGENTS.md 的规模数字改为「以 `asoard map` 为准」并刷新真实数字；工作区根放 `asoard.cmd`（不必进 PATH）。
- **DOC-01/02/04/05/06**：门禁 14 项（guide §10 列全 + tools.ts 说明）、预设 54（tools.ts / authoring.ts）、动作 25 种（guide §7.2 / asr_link）、`--states` 示例改为「标签=步骤+步骤」、guide 章节补齐 §16/§17/§18（原 18/19/20 跳号），并新增 §18.8 本轮新增速查。
- 同步：README 模板 `t=20261228-1`（18 条命令 / 17 个 MCP 工具）、`verify-workspace-readme.cjs` 与 `verify-r12-mcp.cjs` 断言、`docs/format-as.md` 的缩进口径、`docs/ai-authoring.md`。
- 同步修复：`X:\OTC-项目\原型-Asoar\原型输出\CLN产品档案\CLN产品档案V5.as` 重新紧凑落盘（580 KB）+ `fix --repair` 结构核对 + gate 14/14 + 重新导出 HTML。

### 第二十九轮 · 让 AI 改得动：语义查找 / 批量改 / 语义 diff / 文件治理 / 多态截图（2026-12-25）

> 针对「外部 AI 改一份 1,675 节点的 .as 要花很久」的实测分析（`docs/2026-12-25-AI改原型慢-可优化项确认.html`），方案 D 全做（O1–O9）。

### O1 语义查找：`asoard find` / `asoard node` + MCP `asr_find`
- `asoard find <file.as> --text/--name/--namePrefix/--type/--style/--has/--frame/--visible/--hidden/--id/--limit`：按语义找节点，**命中一律带祖先路径**（83 个「字段标签」也能唯一指认）；`--json` 机器可读（`{ok,count,hits}`）。
- `asoard node <file.as> <id 或唯一名字>`：单节点全貌 —— 解析后样式（id/name/category）、`control` / `table`（列定义摘要）/ `float`（归一后的 FloatSpec）/ `panel`（状态清单 + 当前态）/ `list` / `sizing` / `text`、连线 `linksOut` 摘要与 `linksIn`（被哪些连线点名）、`chain` 父链、`children` + `childrenIds`、`subtree` 节点数。
- 动态面板：每个状态是面板 children 里的 group，`find` 的路径天然带状态名，**不会只查当前状态**；浮窗内部图层照常是它的子树（`--has float` 先找浮窗根）。
- MCP：新增 `asr_find`（`action:"find"` | `action:"node"`）—— `asr_node` 已是增改删工具，故详情挂在 `asr_find` 下。新模块 `src/cli/core/query.ts`（`findNodes` / `nodeDetail` / `pathOf` / `treeIndex` / `treeLint` / `docProblems`，`node.restyle` 与 `diff` 共用）。

### O2 `inspect` 去截断 + 补盲区
- 子节点默认**全量**（旧版 `slice(0,40)`：三帧 78/60/78 个子节点全被截一半）；`--limit N` 才截断并带 `more: N`；`--depth` 放宽到 0–12（`--all` = 12），到顶未展开的容器带 `kids: N`。
- 文案给全文（旧版 40 字截断）；`NodeBrief` 增摘要字段：`fill`（hex / `linear`）、`styleId`、`fontSize`、`control`（`input:产品代码`）、`table`（`5 列 × 3 行`）、`float`、`panel`、`list`、`hidden`、`locked`。
- 顶层新增 `loose`（不在任何画板子树里的游离节点）与**全量** `problems`：悬空连线 / 失效跳转 / `parentId` 与 `children` 不一致 / 游离节点 / 悬空子引用；`outline` 另给 `floats` / `panels` / `hidden`。返回值改为 `{ frame, loose, problems, totals:{nodes,shown} }`（CLI 与 `asr_inspect` 同步）。

### O3 默认值不落盘（`-22%`）
- `src/model/projectFile.ts`：`NODE_DEFAULTS`（rotation 0 / visible true / locked false / opacity 1 / fill null / stroke null / radius 0 / shadow `none`）写盘时省掉、读取时补回（`decodeProject` → `withNodeDefaults`）；非默认值照旧写。内存文档形状不变。
- `encodeProject(doc, {compact, keepDefaults})`：`writeDoc` 沿用现有文件的缩进风格（原文件紧凑就继续紧凑）—— 不再因为一次 `asoard` 保存把 742 KB 紧凑文件改成 1.25 MB pretty。
- 实测：`CLN产品档案V5.as` 770,467 B → 601,093 B（−21.9%），三帧导出 PNG 与改前像素一致（差异仅来自同轮的颜色归并，见 O7）。

### O4 批量语义 op：`node.restyle` / `node.batchUpdate`
- `node.restyle { filter, to: {styleId|styleName, category?, sync?, fill/stroke/radius/shadow/opacity/visible/locked/text}, dryRun? }`：按 `filter`（与 `find` 同语义，至少一项）批量套样式 / 改外观；`text` 是**合并**语义（不必给齐 TextStyle）。
- `node.batchUpdate { filter, patch, dryRun? }`：同上字段的批量更新。
- `dryRun: true` 返回命中数 + 20 条样例（id/名字/路径）且**不落盘**（`asoard run` 整批都是 dryRun 时跳过 `save`）；整批一条撤销；`data` 带 `{count, styled, patched}`。

### O5 `asoard diff 旧.as 新.as`（语义差异）
- 新模块 `src/cli/core/diff.ts`：按祖先路径列 新增 / 删除 / 改动的节点（逐字段 `from → to`：坐标、文案、字号色、`styleId`、`parentId`、`children` 数量、control/table/float/panel/list 结构…）、连线的增删改、数据集（行列）、样式表条目、顶层（pages / startFrame / variables / tokens）；`--limit N` 截断、`--json` 机器可读。

### O6 工作区索引（零代码）
- `X:\OTC-项目\原型-Asoar\AGENTS.md` 新增「区块 → 根节点 id 索引（CLN产品档案V5）」表（三帧 / 6 浮窗 / 5 张表 / 动态面板 / 按钮与提示条 + 打开各弹框的控件），并记录本轮治理口径。

### O7 文件治理（V5.as）＋ `asoard fix --repair` / `--drop-loose`
- `asoard fix <file> --repair`：`parentId` 对齐 `children`（22 个）；`--drop-loose`：删不在任何画板子树的游离节点（12 个）并清掉指向它们的连线；`--dry` 报告将改数量。
- V5.as 治理结果：1,675 → 1,662 节点；`gate` 22 个游离色 → 0，**14/14 全 PASS**。
- 令牌表新增 6 个平台色（`src/model/styles.ts`）：`sideBg #2F393F`、`tagBg #EEF5FF`、`tagLine #BBD6FF`（原样保留，视觉零差）与中性灰字阶 `ink2 #303133`、`ink3 #606266`、`ink4 #909399`；其余 17 个散色归并到 line / surface / danger / brand / brandSoft（V5 共替换 536 处），并删掉无人引用的「热区底」样式与 1 个隐藏残留。逐帧截图比对：差异 0.14% / 1.22% / 0.21%（仅描边与底色细微灰阶，无位移）。
- 隐藏节点 225 个全部核实为合法隐藏态（224 个是 show/hide/toggle 的目标），**未删**。
- 交付流程固定 `asoard fix --prune`（规范 §0 铁律 12 / §20.5）。

### O8 命名约定写进规范
- `docs/ai-authoring.md`：新增 **§20 语义查找 / 批量改 / 差异 / 命名**（find/node/diff/restyle/fix/shot --states 用法与口径）；§0 铁律加两条（11 命名 `<区块前缀>.<用途>`，12 改前 find / 改后 diff / 交付前 fix --prune）；§1.1 CLI 清单、§1.4 MCP 表（`asr_find`）、§2.1（缺省即默认 + parentId 一致）同步。`docs/format-as.md` 写入规则补第 7 条（默认值不落盘、沿用缩进风格）。

### O9 `asoard shot --states`（多态对比图）＋ `export --start`
- `--states "初始,G.btn.generate,G.btn.groupMgr,选产品=G.btn.generate+G.genYg 全选"`：每个态重新载入页面、按 `+` 拆的步骤依次点一下（节点 id / `data-nname` 图层名 / 文案 / CSS 选择器；目标下有可点层自动点内层），全部态拼成一张 contact sheet（每格上方标签；`--cols` 列数默认 2）。
- 导出物：控制 / 表格 / 浮窗 / 面板 / 列表 的块根补 `data-nname`（按图层名点得到）；`asoard export --start <帧id>` 指定起始帧（看弹框时不必改文档 `startFrameId`）。
- 实现要点：Windows 会把窗口夹到屏幕尺寸（实测 4000×2000 → 2138×1154），拼图改用「小窗口 + `<canvas>`」合成 → `toDataURL` 回写，不受窗口限制；`shot-page.cjs` 加 `app.on('window-all-closed', noop)` 防拼图阶段被进程退出带走。

### 文档 / README / 验证
- `src/shared/workspaceReadme.ts`：`README_TEMPLATE_REV` → `20261225-1`；命令速查 13 → **16 条**（inspect 参数、find / node / diff、fix 新参数、export `--start`、shot `--states`）；参数表补 `--all` / `--limit` / `--start` / `--states` / `--cols` / `--repair` / `--drop-loose`；MCP 工具 14 → **15**（`asr_find`）；FAQ 改「别猜节点 id、别 grep 整份 .as」；能力速览加批量改提示。能力计数自动升到 43 个 op（41 + `node.restyle` + `node.batchUpdate`）。
- `scripts/verify-workspace-readme.cjs`：命令数断言 13 → 16、命令集合补 `find/node/diff`；**15/15 通过**。`npm run verify:version` 5/5。
- 已对真实工作区 `X:\OTC-项目\原型-Asoar` 执行 README 同步（refresh-readme，AGENTS.md 未动）；`CLN产品档案V5.as` 治理后重新导出 `CLN产品档案V5.html`（865,680 B，gate 无阻断），说明文档补第六节。

## 0.4.0 — 2026-12-24

> 本次发版合并 6 轮改动（各轮日期见小标题）。

### 第二十八轮 · 版本号单一来源 + 0.4.0 发版（2026-12-24）

- 版本号单一来源：新增 `src/shared/version.ts`（从 `package.json` 读 `APP_VERSION`，构建时内联），替换 5 处硬编码（CLI `--version`、MCP `SERVER_INFO`、`asr://schema/op`、CLI 新建文档 `meta.appVersion`、空白文档模板 `meta.appVersion`）与 verify 的 mock 版本号。
- 新增 `npm run bump -- <patch|minor|major|x.y.z>`（`scripts/bump-version.mjs`）：改 `package.json` 并把 `CHANGELOG.md` 顶部连续的「未发布」合并成 `## <新版本> — <日期>`（各轮改 `###` 小标题，正文原样保留）；支持 `--date` / `--dry` / `--no-changelog`。
- 新增 `npm run verify:version`（`scripts/verify-version.mjs`，5 条）：package.json ↔ CHANGELOG 发版标题 ↔ `asoard version` / `--version` / `-v` ↔ `asoard ops --json` ↔ 新建文档 `meta.appVersion` + `list` 返回；并扫描 `src/`、`electron/` 不得出现写死的当前版本号。
- 修 `asoard --version` / `-v` 之前落进 help（`parseArgs` 把 `--version` 当布尔开关、`-v` 进 `_` 但不在命令表）。
- 发版：**0.3.1 → 0.4.0**（把 12-21 ~ 12-24 累计的 6 轮未发布改动一次发出），同步重打 EXE + ZIP。
- 规范落点：`README.md`（发版命令）、`AGENTS.md`（版本号约定）、`package.json`（`bump` / `verify:version`）。

### 第二十八轮 · AI 工作目录 README 内容与刷新升级（2026-12-24）

- README 模板升级到方案 A（纯 Markdown 增强）· 全量内容：从 42 行 / 2.4 KB 扩到 215 行 / 12 KB，新增顶部锚点目录 + 9 个小节：1. 快速上手（6 步命令链路 + **可照抄的最小 `plan.json`**，实测 run → 导出 → gate 无阻断）· 2. 接入方式（可复制的 `mcpServers` JSON 样例）· 3. 命令速查按用途分组（入门 / 读 / 写 / 交付 / 服务）· 4. 参数与退出码（`--w/--h/--scale/--no-shell/--gate/--depth/--dry/--read-only/--force` + 0/1/2 退出码）· 5. 能力速览（自动计数 + op 前缀分组）· 6. 文档索引（guide / MCP 资源 / 14 个 MCP 工具 / `examples/orders/plan.json`）· 7. 组件样式与主题（`style.*`、`style.importTemplate`、`node.autosize`、§18/§19 指针）· 8. 常见坑 FAQ 7 条 · 9. 动手前 & 交付前铁律 + 文末生成记录（程序版本 / 模板号 / 能力快照 / 时间 / 工作目录）。
- 修正事实错误：命令表补上漏掉的 `asoard fix`（12 → **13 条**），`export` 补 `--gate`。
- 修「同版本不刷新」根因：判定从「文件头版本号 = app 版本就跳过」改为**逐字节比对内容指纹**（只把 `YYYY-MM-DD HH:mm` 时间戳归一化）：模板 / 能力计数 / 工作目录一变就自动整份刷新，内容一致才跳过（不碰 mtime）；`force` 仍可强制刷新。文件头标记扩为 `<!-- asoar:readme v=<版本> t=<模板 rev> -->`（`README_TEMPLATE_REV = 20261224-1`，旧版只有 `v=` 按新模板刷）。
- 能力计数不再手填：`CAPABILITIES` 常量移除，改由主进程 `capabilitiesFromSource()` 直接读注册表长度（`OP_SPECS` / `PRESETS` / `ACTIONS` / `TRIGGERS` + `summarizeOps` 前缀分组），README 的「41 个 op · 54 个预设 · 25 种动作 · 12 种触发器」永远跟当前源码一致。
- 验证：`verify:readme` 10 → **15 条**（新增：同版本 + 旧内容仍自动刷新 / 仅时间戳不同保持 unchanged / CLI 实际命令集合 ⊆ README 命令表（防 `fix` 这类漏项）/ 新章节齐全 / 最小 `plan.json` 实跑）；`verify:readme:ui` 5/5（标记断言同步 `t=`）全过；`npm run typecheck`、`build:electron`、`build:cli` 通过；已对真实工作区 `X:\OTC-项目\原型-Asoar` 执行一次同步（README 刷新，AGENTS.md 未动、未新增 .bak）。
- 落地：`src/shared/workspaceReadme.ts`（模板 / 标记 / 指纹 / `summarizeOps` / 判定）、`electron/workspaceReadme.ts`（`capabilitiesFromSource`）、`scripts/verify-workspace-readme.cjs`、`scripts/verify-readme-ui.cjs`。

### 第二十六轮 · 批次 A + B：缺陷止血 9 项 + 观感与无障碍 10 项（2026-12-23）

- **批次 A · 止血（P1）**
  - 预览「?」帮助按钮（`PreviewModal`）之前是死按钮：点开「预览操作」浮层（← → 切帧 / L 热区 / R 重播 / Esc 关闭），Esc 先收浮层、再按一次才关预览。
  - 左侧图标轨「收藏」之前可点但无响应：改为 `disabled` 标「规划中（P1）」，编辑器 `onRail` 也兜底提示。
  - 弹窗打开时全局快捷键让路：`Editor` 的 `useEditorShortcuts` enabled 补 `settingsOpen / tidyOpen`，`shortcuts.ts` 顶层再加一道「有 `.modal-mask` 就 return」；设置弹窗开着按 Delete 不再删掉背后选中的对象，整理与体检开着按 P 不再切模式。
  - 整理与体检（`TidyDialog`）改用公共 `Modal`：拿回 Esc 关闭 / 焦点管理 / 关闭后还焦点。
  - 输入框里按 Ctrl+S 现在先失焦提交当前输入，再走真正的 `actions.onSave()`；不再只落 localStorage 草稿却提示「已保存到本地」。
  - 复制 MCP 配置用真实 asoard 路径：主进程 `app:info` 新增 `asoardPath`（开发版 `dist-electron/asoard.cjs`；打包版按 resources 解析）；首页「复制 MCP 配置」与 AI 使用说明不再复制 `C:/path/to/...` 占位路径，拿不到时在说明里明确提示手动替换。
  - 切换页面不再变「未保存到文件」：切页只做草稿同步（`scheduleDraftOnly`）不置 `fileDirty`；草稿的文件态元数据（`fileDirty / savedAt`）单独持久化，打开 `.as` 后未写过文件不会假装「刚保存」。
  - 缩放 HUD 下拉：点外面 / 按 Esc 收起（捕获阶段监听；Esc 只关下拉，不顺手清选区）。
  - 本地草稿写失败不再静默：`storage.saveDoc` 返回成功与否，store 记 `storageError`；顶栏转「本地草稿写入失败 · 请保存到 .as 文件」并弹提示。
- **批次 B · 观感与无障碍（P2）**
  - 状态栏「展开滚动区 / 显示隐藏层 / 整理与体检」改用中性 `.st-tool` 胶囊（原来复用「游离对象」告警红，三个普通按钮常红像三条报错）；开启态有 `.on` 高亮 + `aria-pressed`。
  - 公共 `Modal` 增加焦点管理：打开时聚焦（优先输入框 / 主按钮）、Tab 在弹窗内循环、关闭后把焦点还给触发按钮；`Switch` 增加 `label`（aria-label），设置弹窗 / 导出弹窗的开关补上可读名称。
  - 工作台「从模板新建」改为浏览全部模板（默认预览移动端），与按默认模板的「新建原型」分工清楚。
  - 左侧用户徽标跟随设置里的显示称呼（`Rail userName`）；Rail 按钮补 aria-label。
  - 快捷键面板补齐 7 个已实现未列出的键位（Enter 编辑文字 / Esc 逐层退出 / 置于顶层·底层 / 垂直等距 / 对齐右·下），54 → 61 行；`verify:shortcuts` 同步。
  - 预览：Tab 不再被抢去切帧；← 与 → 都回绕对称；热区清单的非导航动作改静态行（不再 disabled 按钮，描述可见）；按 L / R 等提示不变。
  - 文字编辑浮条加提示「Enter 完成 · Shift+Enter 换行」。
  - 导出弹窗：系统保存框点取消后显示「已取消本次导出」；阻断项文案改「仍要导出（未过体检）」。
  - 图层搜索：命中总数单独统计，超过 120 条明示「仅显示前 120 条」；↑↓ 在命中列表里移动并同步选中，Enter 定位当前命中。
- 验证：`npm run typecheck`、`npm run build`（renderer / electron / cli）通过；真实 Electron 复跑 `verify:shortcuts` 18/18（61 行）、`verify:ux` 23/23、`verify:r25:ui` 30/30、`verify:ai:ui` 36/36、`verify:form:ui`、`verify:editor`、`verify:features`、`verify:paste:ui` 24/24、`verify:r15:ui` 16/16、`verify:r14:ui` 9/9、`verify:r17:ui` 13/13、`verify:r11` 22/22、`verify:ui2`、`verify:r9:ui`、`verify:r12:cli` 15/15、`verify:r12:mcp` 10/10；`verify:ui3` 18/20、`verify:table` 23/25 仍是批次 C 待同步的旧断言。新增实机探针复验 9 组（死按钮 / 缩放菜单 / Esc / 弹窗快捷键 / 焦点 / Switch 命名 / 切页脏标 / 预览帮助与 Esc / Ctrl+S）全部符合预期。
- 落地报告：`docs/2026-12-23-第二十六轮-批次AB落地报告.html`。

### 编辑器内 AI 助手（2026-12-22）

- 编辑器内新增「✦ AI」右栏页签：选中表格 / 按钮 / 文字 / 画板 / 页面，或用工具坞「AI 框选」(A) 在画布拖一个虚线框圈出区域，说一句话 → AI 把话翻成 Asoar op 列表 → 在**文档副本**上预演、算字段级差异、跑导出体检 → 生成「变更计划」卡；点「应用到画布」才真正落笔（单事务 = 一条 `AI 修改 · N 处` 撤销记录，可「撤销本次」或 Ctrl+Z）；校验不通过不给应用，直接写明原因。
- 入口：顶栏 ✦ AI（Ctrl+K）、选中对象旁的浮条「✦ 让 AI 改它」、画布右键「✦ 让 AI 改这个 / 改这个画板」、工具坞「AI 框选」（A，Esc 退出）。作用范围支持 选区 / 框选区域 / 当前画板 / 当前页面；面板 chip 可「改范围 / 自动 / 清除」，区域范围给区域专属建议。
- 模型接入：设置 → 新增「AI 服务」（OpenAI 兼容 Base URL / API Key / 模型名 + 测试连接）；Key 只存本机 localStorage，不写进 `.as`。生产壳 CSP `connect-src 'self'` 下由主进程 `ai:chat` 代发（preload `window.asr.aiChat`，限 http/https + 超时）；纯浏览器预览退回 fetch。没配 Key 时面板照常打开、显示未连接、发送置灰。
- 上下文最小化：只发「指令 + 作用范围内节点摘要（id / 类型 / 名称 / 几何 / 文字 / 控件字段 / 表格列与表头 cell id / 数据集字段）+ 可用 ops 说明」，不发整份工程、不发其它页面；模型只回 `{reply, ops}` JSON。可用 ops 覆盖：表格（主题 / 行高字号 / 列配置 / 列增删 / 移列 / 智能列宽 / 绑定）、按钮与表单控件（`control.set` / `control.batch`）、文字图元（`text.set` / `node.*`）、画板页面（`frame.*`）、`preset.insert`。
- 新增 ops：`table.theme`（换整表主题，9 套内置）、`table.coladd` / `table.coldel`（表格列增删）；`src/mcp/authoring.ts` 与 `docs/ai-authoring.md` 同步。
- 新文件：`src/model/aiAssistant.ts`（范围 / 上下文 / 提示词 / 回包解析 / 会话）、`src/model/aiPlan.ts`（副本预演 / 差异 → 计划分组 / 应用与撤销）、`src/model/aiClient.ts`（OpenAI 兼容客户端 + 测试连接）、`src/ui/AIPanel.tsx`（面板）；改 `store.ts`（AI 会话字段 + `ai-region` 工具）、`Inspector.tsx`（属性 | ✦ AI 页签、AI 时右栏加宽）、`EditorChrome.tsx`（顶栏按钮 / 工具坞）、`CanvasView.tsx`（框选拖拽 / 区域虚线框 / 选中浮条 / 右键入口）、`shortcuts.ts`（A / Ctrl+K / Esc）、`SettingsDialog.tsx`、`app.css`。
- 「AI 使用说明」新增「编辑器内 AI」页签（默认页）：三步说明 + 直达「设置 → AI 服务」。
- 验证：`npm run verify:ai:ui`（真实 Electron + 本地 mock 模型：入口 / 范围 chip / 设置与测试连接 / 计划卡改前改后 / 应用与单条撤销 / 无效计划 / 纯文字回复 / 真实拖拽框选 / 改范围 / 快捷键 / 右键菜单，36 项全过）；`verify:shortcuts` 快捷键表 52 → 54 行；`verify:ui2`（工具按钮收窄 4px 保持坞宽）与 `verify:readme`（能力计数 op 26 → 29）同步更新。

### 第二十四轮 · AI 工作目录 README 自动维护（2026-12-22）

- 新增 AI 工作目录同步：启动 / 改工作目录 / 换版本时自动维护 `<工作目录>/README.md`（只讲 CLI 与 MCP），文件头一行 `<!-- asoar:readme v=x -->`，版本不同整份刷新、同版本跳过（不碰 mtime）；失败静默，只在设置页显示结果。
- README 内容：接入方式、12 条 `asoard` 命令速查、能力计数（26 op · 54 预设 · 25 动作 · 12 触发器，随源码常量更新）、动手前与交付前、铁律；不再混写业务登记。
- 项目登记（定位 / 目录结构 / 产出清单 / 关键路径 / 约定）独立成 `AGENTS.md`：Asoar 只在文件不存在时种一次骨架，之后永不读写。
- 首次兼容：遇到无 `asoar:readme` 标记的手写 README——若 `AGENTS.md` 不存在，原文逐字节迁成 `AGENTS.md`、原文另留 `README.md.bak`，再写新 README；若 `AGENTS.md` 已存在则 skip 不覆盖。无标记 README 的 `.bak` 只在首次迁移时写一次。
- 落点：`src/shared/workspaceReadme.ts`（纯函数：模板 / 标记解析 / 处置判定）、`electron/workspaceReadme.ts` + `workspace:syncReadme` IPC（路径校验 / mkdir / 原子写：同目录临时文件 + rename）、`preload` 暴露 `syncWorkspaceReadme`、`src/model/readmeSync.ts`（上次同步状态缓存）。
- 设置页：「AI 工作目录」下新增「自动维护工作目录 README」开关（`autoSyncReadme`，默认开）、同步状态行、「重新生成 README」（force，同版本也刷新）与「打开目录」；AI 使用说明补一句 README / AGENTS 分工。
- 验证：`npm run verify:readme`（10 条：生成 / 迁移逐字节一致 / 同版本跳过 / 升版本刷新 / AGENTS 不被碰 / 手改 README 覆盖 / skip 规则 / 异常路径 / force / 能力计数对照源码）；`npm run verify:readme:ui`（真实 Electron：启动自动迁移、设置页状态行与按钮、改目录保存即同步，5/5）。

### 第二十三轮 · 按钮控件（2026-12-21）

- 新增第 10 类控件 `button`：按钮进「控件」体系——右栏专属面板（变体 / 尺寸 / 圆角 / 宽度模式 / 图标 / 状态 / 按钮组 / 提交）、画布样式联动、导出原生 `<button class="asr-btn">`（静态底框/文字隐藏，不叠两层），支持键盘聚焦与 Enter/Space 触发、`:hover/:active/:focus-visible`。
- 6 种变体（主 / 次 / 幽灵浅底 / 文字 / 危险 / 链接）与 4 档尺寸（xs22 / sm28 / md36 / lg44，联动高·字号·内距）、圆角/胶囊、宽度模式（固定 / 随文字 / 撑满）；配色优先读设计令牌，消除多套蓝并存。
- 状态：画布可见的禁用 / 加载 / 选中 + 导出 CSS 的悬停 / 按下 / 焦点；右栏「状态预览」分段可即时查看，不写进文档。
- 图标按钮（左 / 右 / 纯图标）、按钮组 / 分段互斥选中（`btnGroup` + `value` 写变量）、点击提交表单开关（`submit`）。
- 预设家族扩至 8 种按钮预设（主要 / 次要 / 文字 / 危险 / 图标 / 带图标 / 分段 / 页码），插入即 `button` 控件；预设总数 49 → 54。
- 点击连线迁移：`control.convert` 把静态「底框 rect + 文字 text」包组转按钮控件，并把挂在子层上的 67+ 条连线自动迁到控件根；导出放行 `<button data-ctl-btn>` 命中，`hitAt` 不再吞掉按钮交互。
- 转换时捕获原始皮肤 `btnBase`（CLN V4 原色/直角原样保留），改变体 / 尺寸 / 圆角时对应丢弃，Toggle 到新档位配色。
- CLI / MCP 新增 `control.convert`；`control.set` / `control.batch` 字段白名单扩到按钮字段；`ai-authoring.md` / `as.schema.json` / op 规范与服务器说明同步更新。

### 控件能力第二轮 · 方案 C 全量（2026-12-21）

- 控件默认值：右栏「默认值」按控件类型自适应（文本 / 日期 / 数字 / 下拉 / 多选 chips / 开关 / 星级 / 滑块）；改默认值同步画布静态文案、圆点、开关、滑条进度、星标（画布按默认值显示）。修复插入 `select` 预设画布显示「请选择」但值已是第一项的不一致。
- 选项编辑器升级：两列（显示文字 / 值）、增删、上下移；同一选项的选中值不再被重置；单选 / 复选增删选项会同步增删图层并重排；改选项后画布静态文字同步。
- 只读 / 禁用扩展到全部 9 类控件：`readonly` = 可提交不可改，`disabled` = 灰化、不校验不提交；灰化样式统一（#F5F7FA/#666 与 #F1F4F9/#9AA5B8）。
- 输入类型扩到 11 种：`text/textarea/date/datetime/time/number/select/password/email/tel/url`；数字补 min/max/step/小数位（导出属性 + 运行时校验）；日期补 minDate/maxDate。
- 行内版式补齐：新增 `select-row` `checkbox-row` `switch-row` `stepper-row` `rating-row` `slider-row` 六个预设（标签 + 控件 + 框后 `*`），`labelGap` 推广到 8 种行内预设。
- 校验体验可配：`requiredMessage`、`validateOn`（blur/input/submit）、`errorPos`（bottom/right）、`showSuccess`（通过绿框 + ok 态）。
- 专属能力：开关开/关文案（`onLabel/offLabel`）、滑条显示当前值（`showValue`）、评分星数可配 3–10（`max` 生效）、步进器小数位。
- 控件联动（值变化时）：`onChange` 规则支持显示 / 隐藏 / 切换显隐 / 启用 / 禁用 / 写变量；导出运行时执行，隐藏目标也会导出。
- 表单字段清单面板：画板选中时列出本画板全部控件的字段名 / 标签 / 类型 / 必填 / 只读，点行选中控件，可批量（全必填 / 全非必填 / 全只读 / 间距 8）。
- CLI / MCP 新增 `control.list`（清单，results[].data）与 `control.batch`（按 frame / nodes / kind 批量改）；`control.set` 白名单扩到新字段。
- 预设总数 41 → 49（含本轮前已有的 43 → +6）；文档 `ai-authoring.md` / `as.schema.json` / MCP 描述同步更新。

## 0.3.1 — 2026-12-16

- 修复首页（工作区）在矮窗口下被裁切：`#root` 建立纵向弹性容器，`.app` 撑满整窗。
- 首页内容高于可视区时改为纵向滚动，最近列表与步骤条不再被截断。
- 最近工程卡片随剩余高度等分拉伸，缩略图居中；奇数个工程时补一张「新建原型」卡凑成整齐网格。
- 新增面向外部 AI 的作者规范 `docs/ai-authoring.md` 与入口 `AGENTS.md`：坐标/预设/表格/控件/交互/布局/验收清单，配套 `docs/as.schema.json` 与可运行示例 `examples/orders/plan.json`。
- MCP 服务端：`initialize`/`server/discover` 下发 `instructions`，新增资源 `asr://guide/authoring`、`asr://schema/doc`，补齐 `asr://schema/op`/`asr://presets`，工具描述与 schema 增加预设/动作/触发器枚举与关键约束，新增 `authoring-guide` prompt。
- CLI：新增 `asoard guide`、`asoard ops`；`asoard help` 与报错提示指向规范。规范与 op 说明内嵌进 `asoard.cjs`，离线可用。
- 修复同一画板叠出多个「画板提示」：切换页面/重新打开文档时一并移除旧的帧标签 DOM（此前只删了画板裁剪盒，旧标签残留且保留旧缩放，越切越多）。
- 修复编辑器里动态面板的多个状态同时显示：DOM 内容层（文本/图片）与 CanvasKit 图元层统一按 `hiddenByPanel` 过滤，只渲染当前状态，预览与导出表现一致。
- 浮窗（网页页面模式）：按**当前浏览器视口**定位（`position:fixed`）——`center` 永远在屏幕正中，`top/bottom/left/right` 距视口 24px，页面滚动时浮窗一直悬浮，resize 时重算；遮罩铺满视口；`lockScroll` 改为锁 window 滚动；浮窗比视口大时贴左上 16px 并允许浮窗内部滚动。设备画板与 `custom` 仍按画板/文档坐标（旧文档零迁移）。
- 浮窗容器 / 动态面板：双击进入并在容器内完整编辑——双击浮窗空白/动态面板进入容器（动态面板进入当前状态），双击文字先进入所在容器再直接改字；进入后画图形、插入预设（点击/拖拽）、粘贴都归到当前容器（浮窗根 / 面板当前状态 / 组件根），退出后仍回到画板；图层栏隔离标签区分「浮窗容器 / 动态面板 / 组件」。新增 `verify:r17` / `verify:r17:run` / `verify:r17:ui`。
- 发布产物：`npm run dist:win` 产出安装包 EXE 与绿色版 ZIP，并在本仓库 Release 中提供下载。

## 0.3.0 — 2026-12-14

- 新增「网页页面」模板与页面模式：画板不再是固定尺寸卡片，宽高随内容无限延伸，画布上不裁剪。
- 页面模式导出/预览铺满浏览器视口：去掉点阵底与外壳，纵向滚动交给浏览器，像真实网页。
- 页面对齐：内容在视口中居中或左对齐；窗口比内容窄时自动出现横向滚动。
- 页面填充：颜色 + 背景图（铺满裁切 / 完整放入 / 平铺），图片内联进产物。
- 页面帧尺寸自动收敛（max(内容包围盒, 设计起点)），只放大不缩小，删内容不会整页塌陷。
- 页面间多条画板切换默认淡入；切帧回顶、滚动动作、吸顶固定均适配窗口滚动。
- 设备画板的导出产物保持逐字节不变（页面相关 CSS 只在页面模式注入）。
- 新增 `npm run verify:r15`（导出 5 项探针）与 `npm run verify:r15:ui`（界面 16 项门禁）。

## 0.2.5 — 2026-12-14

- 修复「预览里点卡片没反应」：命中判定改为几何解析（`elementsFromPoint` + 整卡矩形），
  文案/图标盖在底框上也能点中底框的交互。
- 新增命中控制：命中穿透（默认开，单条可关）、整卡热区（coverBox）、整画板热区（连线可直接挂在帧上）。
- 新增动作队列：一条触发可挂后续动作（`link.then`），按顺序执行；右栏可上移 / 下移 / 删除。
- 新增 Axure 主干动作：显示 / 隐藏 / 切换显隐、设置文本、设置图像、变换（移动·旋转·大小·透明度·层级）。
- 新增触发：按键按下时（`keydown` + 指定键）、载入时（`load`）。
- 新增简化版列表数据集（中继器替代）：容器 + 行模板 + 数据集，支持排序 / 过滤 / 翻页 / 每页条数，含运行时动作。
- 打包：`npm run dist:win` 一次产出「安装包 EXE + 绿色版 ZIP」，并对 EXE 体积做硬校验（完整内嵌包 ≈100MB，半成品 ≈0.2MB 直接判失败）。
- 打包：构建时强制把 `TEMP/TMP` 指向项目内可写目录。系统 `%TEMP%` 不可写时，NSIS 抓卸载程序会失败并留下 183KB 半成品包，安装到用户机上会报 `Error writing temporary file. Make sure your temp folder is valid.`
- 目标帧选择按页面分组并可搜索；死交互（动作=「无」）与残缺参数在右栏与导出体检里明确告警。
- 新增 `npm run verify:r14`（导出运行时 8 项探针）与 `npm run verify:r14:ui`（右栏 9 项门禁）。

## 0.2.4 — 2026-12-14

- 修复：打包版预览一直停在「正在生成首帧…」。生产壳的 CSP 被 `srcdoc` iframe 继承，产物里的内联运行时脚本被拦下；改为给运行时脚本固定 nonce（`asoar-rt`）并在壳 CSP 白名单里放行，不为预览放开 `unsafe-inline`。
- 运行时 ready 上报增加定时器兜底：窗口被遮挡 / 被后台时浏览器会暂停 rAF，预览不再因此卡在骨架上。
- 新增 `npm run verify:preview:csp`：以真实生产壳（含 CSP）启动构建产物，驱动「打开工程 → 预览」，断言 iframe 上报 ready、骨架撤除、无 CSP 拦截。此缺陷只在打包环境复现，dev 模式验不出来。

## 0.2.3 — 2026-12-13

- 新增正式工程格式 `.as`：UTF-8 单文件 JSON，`kind: "asoar.project"` + `schemaVersion: "1.0.0"`。
- 桌面端新增打开 / 保存 / 另存为 / 最近工程；`Ctrl+S`、`Ctrl+Shift+S`、`Ctrl+O` 接入真实文件。
- 保存采用临时文件 + fsync + `.bak` 备份 + rename，失败不截断原文件。
- 关闭窗口时若有未保存修改，提供「保存 / 不保存 / 取消」。
- 安装包注册 `.as` 文件关联；双击或命令行传入路径可直接打开。
- CLI `new` 默认 `.as`；新增 `migrate` 把旧 `.asr.json` 转为 `.as`；旧格式只读，拒绝覆盖写入。
- 新增 `npm run verify:as`：真实 Electron 下覆盖编码、原子写、备份、打开、另存为与旧格式兼容。
- 新增 `docs/format-as.md`。

## 0.2.2 — 2026-12-13

- 表格角色令牌：新增容器底 / 表头底 / 表头字 / 斑马底 / 正文 / 线 6 个令牌，与「系统主题 · 跟随令牌」联动。
- 全文档批量表格主题：`applyTableThemeAll`，一次事务刷全部表格，文案零改动。
- 批量组件样式跳过表格子树，避免表头/斑马纹被扁平补丁压平。
- 主题包 `.asr-theme.json`：校验后导入，令牌 + 命名样式库 + 表格默认主题一次落地。
- 导出体检新增「游离样式」（warn 级，不阻断），旧门禁按 warn 语义判定。

## 0.2.1 — 2026-12-12

- 新增 `asoard` 命令行：`new / list / inspect / run / export / gate / shot / undo / mcp`。
- 新增 MCP 服务：14 个文档与导出工具、文档大纲与 op 规范资源、内置提示词。
- 新增 `build:cli` 与 `verify:r12:cli`、`verify:r12:mcp`。
- 导出器与文档模型对齐 CLI 事务，支持批量操作一次撤销。

## 0.2.0 — 2026-12-12

- 动态面板：多状态、裁剪、滑动切换、面板内滚动、滚动固定、自动轮播与状态过渡。
- 原型增强：条件动作、变量与变量模式、弹窗切换与返回栈、滚动复位。
- 动画：FLIP 智能动画、出场动画、13 档缓动与自定义曲线。
- 演示器：机型与背景、重播、真实尺寸、热区清单、滚动偏移。

## 0.1.3 — 2026-12-11

- 交互：一个热区挂多条动作，5 类触发器，连线可选中 / 改目标 / 删除。
- 原型体检：死链、自跳、不可达画板校验。
- 动作扩充：打开链接、滚动到元素；转场与缓动可选。
- 键盘与焦点：L / Esc / Delete / Tab；连线标签语义化与悬停反馈。

## 0.1.2 — 2026-12-10

- 组件与实例、样式库与设计令牌。
- 表格：TSV / CSV 导入、列宽与主题保留。
- 单文件 HTML 导出与离线运行时。

## 0.1.0 — 2026-12-09

- 首个可用版本：画布、图层、属性面板、画板与基础原型连线。
