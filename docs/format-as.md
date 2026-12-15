# `.as` 工程文件格式 v1.0.0

`.as` 是 Asoar 的正式工程文件：一个 UTF-8 编码、无 BOM、LF 换行、2 空格缩进的 JSON 文件。它同时是桌面端的“保存/打开”格式，也是 CLI 与 MCP 的读写格式。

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
  "meta": { "createdAt": "...", "updatedAt": "...", "appVersion": "0.2.3" }
}
```

除 `kind` 外，其余字段就是完整的 `AsoarDoc`。字段语义以 `src/model/types.ts` 为准；未知字段在读取时保留，写回时原样输出，便于向后兼容。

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

新增动作 id：`show` / `hide` / `toggle` / `settext` / `setimage` / `transform` / `list`；
新增触发 id：`keydown` / `load`。

