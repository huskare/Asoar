# Asoar

离线优先的原型设计工作台：在桌面端画界面、连交互、做动态面板，最后导出成一个可以双击打开、断网也能点的单文件 HTML。

Electron + React + TypeScript + CanvasKit，全部数据留在本机，不依赖账号、云服务或网络。

![编辑器与动态面板](docs/screenshots/editor-panel.png)

## 能做什么

- **画布编辑**：多页面、多画板、等比缩放与平移、吸附对齐、框选/多选、层级调整、成组与隔离编辑。
- **组件与样式**：主组件 / 实例、样式库与设计令牌、批量统一颜色与字阶。
- **动态面板**：一个容器多套状态，支持裁剪、滑动切换、面板内滚动、滚动固定、自动轮播与状态动画。
- **网页页面**：宽高随内容无限延伸，导出后铺满浏览器；页面对齐（居中 / 左对齐）与背景填充（颜色 / 图）。
- **原型交互**：热区连线，二十余种动作（跳转、返回、打开链接、滚动、变量、条件、弹窗、面板状态、表单提交、显隐、设置文本/图像、变换、列表数据集等），可配转场、方向与缓动。
- **命中与队列**：元素/整卡/整画板都能当热区，无交互图层默认穿透（可单条关闭）；一条触发可挂一串后续动作，按顺序执行。
- **列表数据集**：一行卡片当模板绑定数据集，支持排序 / 过滤 / 翻页，作为中继器的简化替代。
- **数据与表格**：导入 TSV / CSV，绑定到表格并保留列宽与主题。
- **预览与交付**：内置演示器；导出单文件 HTML，预览与导出共用同一套运行时。
- **AI 直连**：内置 `asoard` CLI 与 MCP 服务，可用脚本或支持 MCP 的客户端读写 `.as`、跑体检、导出 HTML。

![动态面板属性](docs/screenshots/inspector-panel.png)

## 快速开始

要求：Node.js ≥ 20，npm ≥ 10。主要面向 Windows 10/11，macOS / Linux 可开发调试。

```bash
npm install
npm run dev        # Vite + Electron 开发模式
```

生产构建与启动：

```bash
npm run build      # typecheck + renderer + electron + cli
npm start          # 构建后启动桌面应用
```

发版改版本号（唯一入口：改 `package.json` 并把 CHANGELOG 顶部「未发布」合并成本版本）：

```bash
npm run bump -- minor    # patch / minor / major / x.y.z；版本号只此一处，源码读 src/shared/version.ts 的 APP_VERSION
npm run build && npm run verify:version
```

打包 Windows 安装包（一次出齐安装版 EXE + 绿色版 ZIP）：

```bash
npm run dist
```

- 成品归档在 `installer-build/`：`Asoar-Setup-<ver>-x64.exe` + `Asoar-<ver>-win-x64.zip`（历史版本在 `installer-build/archive/`）。
- `release/` 只是 electron-builder 的临时输出目录（重打即覆盖）；若它被占用，用 `ASOAR_OUT=.verify/tmp/out-<tag>` 换目录，别把 `release-<tag>` 堆在仓库根目录。
- `npm run clean` 清掉散落的 `release-*` / `portable-build` 临时目录（`npm run clean:verify` / `clean:all` 进一步清 `.verify` 临时产物 / 编译产物）。

如果 Electron 二进制下载缓慢，可自行配置镜像，例如：

```bash
npm config set electron_mirror https://npmmirror.com/mirrors/electron/
```

## CLI

`npm run build:cli` 会生成 `dist-electron/asoard.cjs`。

```bash
node dist-electron/asoard.cjs --help
node dist-electron/asoard.cjs new demo.as --name 演示 --size 390x844 --frames 3
node dist-electron/asoard.cjs inspect demo.as --depth 2
node dist-electron/asoard.cjs gate demo.as
node dist-electron/asoard.cjs export demo.as --html demo.html
node dist-electron/asoard.cjs shot demo.html --png demo.png --w 390 --h 844
```

| 命令 | 作用 |
| --- | --- |
| `new` | 新建 `.as` 原型文档 |
| `migrate` | 把旧 `.asr.json` 迁移为 `.as`（原文件不动） |
| `list` | 列出工作区内的原型文档 |
| `inspect` | 输出页面 / 画板 / 节点大纲，或某一帧的图层树 |
| `run` | 执行一份批量操作计划（原子事务，可一次撤销） |
| `export` | 导出单文件 HTML，可选离屏 PNG 与导出前体检 |
| `gate` | 导出前体检：结构、资源、连线、字段、体积；有阻断项时退出码为 2 |
| `shot` | 用 Electron 离屏渲染 HTML 截图 |
| `undo` | 回退文档的最后一次事务 |
| `mcp` | 启动 MCP 服务（stdio） |

公共参数：`--workspace <目录>`、`--json`。

## MCP

```bash
node dist-electron/asoard.cjs mcp --workspace ./prototypes
```

在支持 MCP 的客户端中注册（路径换成你的绝对路径）：

```json
{
  "mcpServers": {
    "asoar": {
      "command": "node",
      "args": [
        "D:/path/to/Asoar/dist-electron/asoard.cjs",
        "mcp",
        "--workspace",
        "D:/path/to/prototypes"
      ]
    }
  }
}
```

服务提供 `asr_doc`、`asr_inspect`、`asr_frame`、`asr_node`、`asr_text`、`asr_preset`、`asr_component`、`asr_link`、`asr_table`、`asr_dataset`、`asr_state`、`asr_export`、`asr_gate`、`asr_batch` 等工具，以及 `asr://guide/authoring`（AI 作者规范）、`asr://schema/op`、`asr://schema/doc`、`asr://presets` 等资源。

> **给外部 AI / 自动化调用者**：先读 [`AGENTS.md`](AGENTS.md) 与 [`docs/ai-authoring.md`](docs/ai-authoring.md)（或执行 `node dist-electron/asoard.cjs guide`）。规范里写清了坐标系、预设、表格、控件、交互、布局与验收流程；可运行示例见 [`examples/orders/plan.json`](examples/orders/plan.json)。

## 工程文件 `.as`

`.as` 是 Asoar 的正式工程格式：UTF-8、无 BOM、LF、2 空格缩进的单文件 JSON，顶层带 `kind: "asoar.project"`，其余字段就是完整的 `AsoarDoc`（页面、节点、资源 data URL、原型连线、变量、样式）。文件外壳与读写规则见 [`docs/format-as.md`](docs/format-as.md)，机器可读 Schema 见 [`docs/as.schema.json`](docs/as.schema.json)，AI 生成规范见 [`docs/ai-authoring.md`](docs/ai-authoring.md)。

- 桌面端：`Ctrl+S` 保存到当前文件，`Ctrl+Shift+S` 另存为；未保存时顶栏与窗口标题显示 `•`。
- 首次保存或 `Ctrl+O` 会弹系统文件框；安装版会把 `.as` 关联到 Asoar，双击即可打开。
- 写入采用「临时文件 + fsync + `.bak` 备份 + rename」，写入失败不会截断原文件。
- 旧 `.asr.json`（CLI 信封或裸文档）可打开，但只读兼容：保存时会要求另存为 `.as`，不会覆盖旧文件。
- 单文件上限 200 MB；超过 50 MB 建议拆分画板或压缩内嵌图片。

## 项目结构

```
electron/          Electron 主进程与 preload（窗口、协议、文件保存）
src/
  canvas/          CanvasKit 渲染器、命中测试、内容层
  model/           文档模型、状态仓库、几何、动态面板、原型、预设、存储
  ui/              React 界面：画布外壳、图层、属性、交互、预览、导出
  export/          单文件 HTML 导出器与运行时样式
  cli/             asoard 命令行
  mcp/             MCP server 与工具定义
scripts/           构建、启动、验证、清理脚本
dist/              渲染层编译产物（npm run build 生成）
dist-electron/     Electron 主进程与 asoard CLI 编译产物
installer-build/   已校验的 Windows 成品（安装 EXE + 绿色 ZIP，旧版在 archive/）
release/           electron-builder 的临时输出目录（重打即覆盖）
tools/             图标生成与第三方图标源
docs/              使用说明与截图
build/             打包资源（图标、portable 配置）
```

## 验证

```bash
npm run typecheck
npm run verify:export
npm run verify:proto
npm run verify:r9
npm run verify:r11
npm run verify:shortcuts
npm run verify:r12:cli
npm run verify:r12:mcp
npm run verify:as
npm run verify:as:argv
npm run verify:version
```

带 `:ui` 的脚本会启动真实 Electron 窗口，需要可交互的桌面会话。

## 数据与安全

- 编辑器自动保存到本机 `localStorage`；`Ctrl+S` 另存为单文件 `.as` 工程，CLI / MCP 读写同一格式（旧 `.asr.json` 只读兼容）。
- 导出的 HTML 不包含远程依赖，断网可打开。
- 生产环境 CSP 禁止远程请求；窗口开启 `contextIsolation`、关闭 `nodeIntegration`、启用 `sandbox`。
- 外部链接交给系统浏览器；自定义 `asr://` 协议对路径做目录穿越校验。
- 无遥测、无账号、无云同步。

## 已知边界

- 动态面板覆盖常见原型场景，但不追求复刻全部面板生态（母版、状态继承等尚未提供）。
- 数据为本地单机模型，暂不支持多人协作与云同步。
- 安装包以 Windows 为主；其他平台需自行调整打包配置。
- 大量图层与高倍缩放下的性能取决于机器，建议单文档控制在数百图层量级。

## 文档

- [动态面板使用全流程说明](docs/guide-dynamic-panel.html)

## 许可

MIT，见 [LICENSE](LICENSE)。第三方组件与图标许可见 [NOTICE](NOTICE)。
