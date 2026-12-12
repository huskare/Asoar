# Asoar

离线优先的原型设计工作台：在桌面端画界面、连交互、做动态面板，最后导出成一个可以双击打开、断网也能点的单文件 HTML。

Electron + React + TypeScript + CanvasKit，全部数据留在本机，不依赖账号、云服务或网络。

![编辑器与动态面板](docs/screenshots/editor-panel.png)

## 能做什么

- **画布编辑**：多页面、多画板、等比缩放与平移、吸附对齐、框选/多选、层级调整、成组与隔离编辑。
- **组件与样式**：主组件 / 实例、样式库与设计令牌、批量统一颜色与字阶。
- **动态面板**：一个容器多套状态，支持裁剪、滑动切换、面板内滚动、滚动固定、自动轮播与状态动画。
- **原型交互**：热区连线，十余种动作（跳转、返回、打开链接、滚动、变量、条件、弹窗、面板状态、表单提交等），可配转场、方向与缓动。
- **数据与表格**：导入 TSV / CSV，绑定到表格并保留列宽与主题。
- **预览与交付**：内置演示器；导出单文件 HTML，预览与导出共用同一套运行时。
- **AI 直连**：内置 `asoard` CLI 与 MCP 服务，可用脚本或支持 MCP 的客户端读写 `.asr.json`、跑体检、导出 HTML。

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

打包 Windows 安装包（产物在 `release/`，该目录不入库）：

```bash
npm run dist
```

如果 Electron 二进制下载缓慢，可自行配置镜像，例如：

```bash
npm config set electron_mirror https://npmmirror.com/mirrors/electron/
```

## CLI

`npm run build:cli` 会生成 `dist-electron/asoard.cjs`。

```bash
node dist-electron/asoard.cjs --help
node dist-electron/asoard.cjs new demo.asr.json --name 演示 --size 390x844 --frames 3
node dist-electron/asoard.cjs inspect demo.asr.json --depth 2
node dist-electron/asoard.cjs gate demo.asr.json
node dist-electron/asoard.cjs export demo.asr.json --html demo.html
node dist-electron/asoard.cjs shot demo.html --png demo.png --w 390 --h 844
```

| 命令 | 作用 |
| --- | --- |
| `new` | 新建 `.asr.json` 原型文档 |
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

服务提供 `asr_doc`、`asr_inspect`、`asr_frame`、`asr_node`、`asr_text`、`asr_preset`、`asr_component`、`asr_link`、`asr_table`、`asr_dataset`、`asr_state`、`asr_export`、`asr_gate`、`asr_batch` 等工具，以及文档大纲、预设目录、op 规范等资源。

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
scripts/           构建、启动、验证脚本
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
```

带 `:ui` 的脚本会启动真实 Electron 窗口，需要可交互的桌面会话。

## 数据与安全

- 编辑器自动保存到本机 `localStorage`；CLI / MCP 直接读写工作区里的 `.asr.json`。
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
