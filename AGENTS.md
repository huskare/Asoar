# AGENTS.md — 给 AI 的使用说明（Asoar）

本仓库是 **Asoar**：一个带编辑器/预览/导出与 AI 直连能力（MCP + CLI）的交互原型工具，工程文件格式为 `.as`。
请先判断你的任务属于哪一类，只读对应部分：

## A. 你要用 Asoar 生成 / 修改 `.as` 原型（最常见）

**唯一必读规范：[`docs/ai-authoring.md`](docs/ai-authoring.md)**（自包含，不需要读源码）。
打包环境没有仓库时，用 `asoard guide` 或读取 MCP 资源 `asr://guide/authoring` 获取同一份内容。

硬性摘要（完整解释见规范）：

1. 只用 MCP 工具（`asr_*`）或 CLI `asoard run plan.json` 的 `ops` 修改 `.as`；**禁止手写整份 `.as` JSON**。
2. 改之前先 `asr_inspect` / `asoard inspect` 拿真实节点 id（或 `asoard find` / `asr_find` 按语义找、`asoard node <id>` 看全貌），禁止猜 id；改完用 `asoard diff 旧.as 新.as` 复核。
3. **表格**只走 `preset.insert {"preset":"table"}` → `dataset.import` → `table.bind`；禁止手写 `table` 字段、禁止表外浮状态列/假分页；状态列也必须进数据集。
4. **表单控件**只走 `preset.insert`（`input/select/radio/checkbox/switch/stepper/rating/slider`，插入即自动带 `control`）；禁止用静态 `rect` 冒充输入框。
5. **交互** `link.add` 必须挂在叶子图元（`rect/ellipse/text/line/image`）上，**不能挂 group 根**（导出不生成 group DOM，连线静默失效）。
6. 坐标一律是**画布绝对坐标**；仅 `node.add` 的 `x/y` 与 `preset.insert` 的 `at` 相对目标画板左上角。
7. `children` 顺序 = 绘制顺序；不要让后加的底块/残影盖住表格或文字。
8. 交付前必须：`asoard gate` 无阻断 → `asoard export --png` 按画板尺寸导出 → **亲自读图** → 对照规范 §10 清单修正。gate 通过 ≠ 完成。
9. 机器可读入口：MCP 资源 `asr://guide/authoring`、`asr://schema/op`、`asr://schema/doc`、`asr://presets`；CLI `asoard guide`、`asoard ops`。可运行示例见 [`examples/orders/plan.json`](examples/orders/plan.json)。
10. 常用命令：

```bash
asoard guide
asoard new demo.as --name "演示" --size 390x844
asoard run plan.json --workspace . --json
asoard inspect demo.as --frame <frameId> --depth 2
asoard find demo.as --text 文案 --type text
asoard node demo.as <id>
asoard diff old.as new.as
asoard gate demo.as
asoard export demo.as --html out/demo.html --png out/demo.png --w 390 --h 844 --scale 2 --no-shell --json
asoard shot out/demo.html --states "初始,btn.open" --png out/states.png --w 390 --h 844
asoard mcp --workspace .
```

## B. 你要修改 Asoar 源码

- 技术栈：TypeScript + React + Vite（渲染层），Electron（桌面壳），esbuild 打包 `dist-electron/asoard.cjs`（CLI + MCP）。
- 目录速查：
  - `src/model/`：文档模型与业务核心（`types.ts` 字段定义、`doc.ts` 模板/节点工厂、`store.ts` 编辑器状态、`presets.ts` 预设、`table.ts`/`tableApply.ts` 表格布局、`control.ts` 控件、`prototype.ts` 交互、`dataset.ts` 数据集、`styles.ts` 令牌、`projectFile.ts` `.as` 编解码）。
  - `src/export/exporter.ts`：预览/导出 HTML 运行时与 `runGate`（门禁）。
  - `src/cli/`：`index.ts` 命令、`core/ops.ts` op 执行器（MCP `asr_batch` 共用）、`core/session.ts`、`core/inspect.ts`。
  - `src/mcp/`：`tools.ts` 工具/资源/prompt 定义、`server.ts` JSON-RPC、`authoring.ts` op 规范与 schema 摘要。
  - `docs/ai-authoring.md`：**AI 作者规范唯一真源**；通过 esbuild `loader: { '.md': 'text' }` 打进 `asoard.cjs`，`src/mcp/authoring.ts`（op 规范/服务端说明）与 `docs/as.schema.json` 需同步保持一致。
- 常用脚本：`npm run typecheck`、`npm run build`、`npm run build:cli`、`npm run verify:r12:cli`、`npm run verify:r12:mcp`、`npm run dev`。
- 约定：
  - 构建产物约定：`dist/`、`dist-electron/` 是编译产物；`release/` 是 electron-builder 默认输出（被占用时用 `ASOAR_OUT=.verify/tmp/out-<tag>`）；`installer-build/` 只放已校验的成品（当前版本 EXE+ZIP，旧版在 `installer-build/archive/`）。不要在仓库根目录新建 `release-*`，用 `npm run clean` 清理临时打包目录。
  - 不新增第三方依赖；工具改动保持 `asoard.cjs` 单文件可在 Node 与 Electron `ELECTRON_RUN_AS_NODE` 下运行。
  - 任何新增/修改 op 或工具，必须同步更新 `src/mcp/authoring.ts`（op 规范）与 `docs/ai-authoring.md`（行为规则），保证 AI 可发现。
  - 版本号唯一来源是 `package.json` 的 `version`：源码一律读 `src/shared/version.ts` 的 `APP_VERSION`，禁止再硬编码版本字面量；只在发版时用 `npm run bump -- <patch|minor|major|x.y.z>` 改（同时把 CHANGELOG 顶部「未发布」合并成 `## <版本> — 日期`），改完跑 `npm run verify:version`。
  - 面向用户的文案用中文；模型字段与已有代码风格保持一致（camelCase、注释说明设计意图）。
  - `.as` 是单文件 JSON（`kind:"asoar.project"`），写回统一走 `writeDoc`，保持 UTF-8 无 BOM、LF、2 空格缩进与快照机制。

## C. 文档索引

| 文档 | 内容 |
| --- | --- |
| `docs/ai-authoring.md` | **AI 生成 `.as` 的完整作者规范（必读）** |
| `docs/format-as.md` | `.as` 文件级格式（读写、版本、兼容、顶层字段） |
| `docs/as.schema.json` | `.as` 的机器可读 JSON Schema（节点/样式/表格/控件/连线/文档） |
| `examples/orders/plan.json` | 可运行的 CLI 示例（画板 + 数据集 + 表格 + 按钮 + 连线） |
| `README.md` | 面向人的项目说明与安装/构建/CLI/MCP 集成方式 |