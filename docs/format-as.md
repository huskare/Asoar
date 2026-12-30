# `.as` 工程文件格式 v1.0.0

`.as` 是 Asoar 的正式工程文件：一个 UTF-8 编码、无 BOM、LF 换行的 JSON 文件（小工程 2 空格缩进，大工程紧凑单行——见第 7 条）。它同时是桌面端的“保存/打开”格式，也是 CLI 与 MCP 的读写格式。

> **给 AI / 自动化脚本的提示**：本页只说明“文件外壳与读写规则”。要生成或修改**能被正常编辑、布局正确、可点击**的原型内容，请先读 [`ai-authoring.md`](ai-authoring.md)（打包版：`asoard guide` 或 MCP 资源 `asr://guide/authoring`），优先通过 MCP 工具或 `asoard run plan.json` 的 ops 修改，不要手写整份 `.as`。机器可读结构见 [`as.schema.json`](as.schema.json)。

## 1. 顶层结构

```json
{
  "kind": "asoar.project",
  "schemaVersion": "1.0.0",
  "id": "d_xxx",
  "name": "结算流程",
  "pages": [],
  "activePageId": "p_xxx",
  "nodes": {},
  "assets": {},
  "prototype": { "links": [], "variables": [], "varModes": [], "present": {} },
  "styles": {},
  "meta": { "createdAt": "...", "updatedAt": "...", "appVersion": "0.2.3" },
  "export": {
    "lastHtml": {
      "path": "X:/OTC-项目/原型输出/收益凭证产品管理/收益凭证产品管理.html",
      "dir": "X:/OTC-项目/原型输出/收益凭证产品管理",
      "fileName": "收益凭证产品管理.html",
      "exportedAt": "2026-12-29T18:20:31+08:00",
      "options": { "shell": false, "hotspots": false, "watermark": false },
      "bytes": 1519561,
      "appVersion": "0.4.0"
    }
  }
}
```

除 `kind` 外，其余字段就是完整的 `AsoarDoc`。**AI 生成/修改前请读 [`ai-authoring.md`](ai-authoring.md)**；字段的机器可读定义见 [`as.schema.json`](as.schema.json)，完整 TypeScript 类型见 `src/model/types.ts`。未知字段在读取时保留，写回时原样输出，便于向后兼容。

**导出位置记忆 `export.lastHtml`（第三十三轮，可选）**：`.as` 顶层记录**最后一次导出单文件 HTML 的本地目录与文件名**，供「覆盖导出 / 一键覆盖」使用——GUI 导出浮层、CLI `asoard export`、MCP `asr_export` 都会读它；导出成功后自动回写（不保留历史，只记最后一条；不修改 `meta.updatedAt`）。旧文件缺省即「未记录」，零迁移。`path` 为权威字段（绝对路径），`dir` / `fileName` 由 `path` 派生并保持三者一致；`options` 是上次实际生效的导出选项（`shell` / `hotspots` / `watermark`，可选 `presenter` / `startFrameId`），下一次覆盖导出默认沿用。`export` 或 `lastHtml` 缺失 / 不合法（相对路径、非 `.html` / `.htm`）一律按「未记录」处理。

必填：

| 字段 | 说明 |
| --- | --- |
| `kind` | 固定 `asoar.project`；缺失时按旧裸文档兼容读取 |
| `schemaVersion` | 当前 `1.0.0`；只比较主版本，更高主版本拒绝打开 |
| `id` / `name` | 工程 id 与显示名 |
| `pages` | 至少 1 页；每页含 `frameIds` |
| `nodes` | 画板与图层字典，扁平存储 |
| `prototype` | 连线、变量、变量模式、演示设置 |

## 2. 写入规则

1. 序列化为 JSON，2 空格缩进，结尾保留一个 `\n`。
2. 写入同目录临时文件 `<name>.as.<pid>.<时间戳>.tmp`。
3. 对临时文件 `fsync`，确保内容落盘。
4. 若目标已存在，先复制为 `<name>.as.bak`（只保留一份）。
5. `rename` 临时文件到目标路径；失败则删除临时文件，原文件不变。
6. 不写 BOM；Windows 与 macOS 使用同一字节序列。
7. **缺省即默认（第二十九轮 O3）**：取默认值的节点字段**不落盘**——`rotation:0`、`visible:true`、`locked:false`、`opacity:1`、`fill:null`、`stroke:null`、`radius:0`、`shadow:"none"`（省约 22% 体积）；读取时自动补回，手写这些字段照旧合法。非默认值（`visible:false`、`radius:8`…）正常写出。**紧凑 / pretty 的统一判定（BUG-01，第三十一轮）**：共享函数 `shouldWriteCompact(doc, {existingCompact})`（`src/model/projectFile.ts`，桌面端与 CLI 共用）——① 磁盘上是紧凑单行 → 继续紧凑；② 节点数 ≥ `COMPACT_NODE_THRESHOLD`（200）→ 写紧凑单行；③ 否则 2 空格缩进。大工程优先体积与读写速度（实测 V5 950 KB → 580 KB，−39%）。

## 3. 打开与校验

- 空文件、非 JSON、缺 `id/pages/nodes/prototype` 时拒绝打开，并给出具体原因。
- 允许文件带 UTF-8 BOM（Windows 记事本可能添加），读取时自动忽略；写回仍然不带 BOM。
- `schemaVersion` 主版本高于当前版本时拒绝打开，避免新字段被旧版静默丢弃。
- 50 MB 以上给出性能提醒；200 MB 以上直接拒绝。
- 打开后统一由 `EditorStore` 做页面/活动页兜底迁移，不修改原文件。

## 4. 旧格式兼容

读取时接受三种历史形态：

1. `.as` 新格式：`{ kind: "asoar.project", ...doc }`；
2. 旧 CLI 信封：`{ format: "asoard", schemaVersion: 2, doc: { ... } }`；
3. 旧裸文档：`{ id, pages, nodes, prototype, ... }`。

后两种标记为 legacy：只读兼容，不绑定为保存目标；用户保存时必须另存为 `.as`，旧文件不被覆盖。

## 5. 版本策略

- `schemaVersion` 采用 `主.次.修订`：新增可选字段升修订号，语义变化升次版本，不兼容调整升主版本。
- 读取端只拒绝更高主版本；次版本/修订号更高时按已知字段尽力读取。
- `meta.appVersion` 记录写入方版本，仅用于诊断，不参与兼容判断。

## 6. 代码位置

| 职责 | 文件 |
| --- | --- |
| 编解码 / 校验 | `src/model/projectFile.ts` |
| GUI 打开/保存/另存为 | `src/ui/App.tsx`、`electron/main.ts`、`electron/preload.ts` |
| 最近工程 | `src/model/recentFiles.ts` |
| 原子写与 `.bak` | `electron/main.ts` 的 `atomicWriteProject()` |
| CLI 读写 | `src/cli/core/io.ts`、`src/cli/core/paths.ts` |
| CLI 迁移旧文件 | `src/cli/index.ts` 的 `cmdMigrate` |
| 端到端验收 | `scripts/verify-as.cjs`（`npm run verify:as`） |

## 7. 第十四轮新增的可选字段

全部为可选字段，旧文件零迁移；读取端遇到未知字段原样保留。

| 位置 | 字段 | 说明 |
| --- | --- | --- |
| `prototype.links[i]` | `passthrough` | 命中穿透，缺省 `true`；`false` = 这一层挡住下层热区 |
| `prototype.links[i]` | `coverBox` | 整卡热区：框内其它图层也一起算热区 |
| `prototype.links[i]` | `key` | `trigger: "keydown"` 时监听的按键（如 `Enter` / `a`） |
| `prototype.links[i]` | `then` | 动作队列的后续步骤，字段与连线同构（不含触发与转场） |
| `prototype.links[i]` | `showhide` / `settext` / `setimage` / `transform` / `list` | 新增动作的参数 |
| `nodes[x]`（group/frame） | `list` | 简化版列表数据集：`{ datasetId, templateId, rowGap, pageSize, sortKey, sortDir, filterKey, filterOp, filterValue }` |
| 顶层 `export`（第三十三轮） | `export.lastHtml` | 上次导出单文件 HTML 的位置记忆：`{ path, dir, fileName, exportedAt, options, bytes?, appVersion? }`；见第 1 节，GUI 浮层 / CLI `--last` / MCP `{last:true}` 共用 |

新增动作 id：`show` / `hide` / `toggle` / `settext` / `setimage` / `transform` / `list`；
新增触发 id：`keydown` / `load`。

