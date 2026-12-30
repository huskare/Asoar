# Asoar AI 作者规范（生成 / 修改 `.as` 必读）

> 适用对象：所有通过 MCP、CLI 或代码生成、修改 Asoar 原型（`.as`）的 AI。
> 版本：对应 Asoar 0.4.0（第三十一轮，2026-12-28）；最后更新 2026-12-28。
> **读完这一篇即可工作，不需要读源码。** 在线版：`docs/ai-authoring.md`；打包版：`asoard guide` 或 MCP 资源 `asr://guide/authoring`。

---

## 0. 铁律（每次生成前默念）

1. **只用工具改文件**：优先 MCP 工具（`asr_*`）或 CLI `asoard run plan.json` 的 `ops`。**不要手写整份 `.as` JSON**；只有工具确实没有对应能力时，才按 §9 的 schema 做补丁式修改，并跑完第 §8 的验收流程。
2. **先看再改**：任何编辑前先 `asr_inspect` / `asoard inspect` 拿到真实 id，禁止猜测节点 id。
3. **坐标一律是画布绝对坐标**。仅 `node.add` 的 `x/y` 和 `preset.insert` 的 `at` 是相对目标画板左上角的偏移。
4. **图层顺序 = 绘制顺序**：`children` 数组后面的在上层。后加的色块会盖住前面的内容；禁止留残影/大底块压住表格或文字。
5. **表格只走预设**：`preset.insert {"preset":"table"}` → `dataset.import` → `table.bind`。**不要手写 `table` 字段、不要手拼表格节点、不要在表格外浮散件列、不要手写假分页。**
6. **表单与按钮控件只走预设**：输入框/下拉/单选/复选/开关/步进器/星级/滑条、以及 8 种按钮一律 `preset.insert` 生成（会自动挂 `control`）；历史工程里的静态按钮可用 `control.convert` 转换。**不要用静态 `rect` 冒充输入框或按钮，不要手写 `control` / 占位文字层。**
7. **改了数据源就要整体重绑**：一个字段一列、一个状态列也必须是数据集字段；表格外不要再画一份。
8. **交互必须挂到叶子图元**：`link.add` 的 `node` 必须是 **rect / ellipse / text / line / image / frame**。**不能挂在普通 group 根节点上**（导出时 group 不生成元素，连线会静默失效）；唯一例外是 **button 控件根**，其连线由导出后的原生 `<button>` 接管（`control.convert` 会自动迁移）。
9. **视觉走令牌与网格**：优先使用 §6 的色值/字号/圆角；同一页面所有区块共用同一内容宽度和对齐线；不要出现挤压重叠、大片空白、`□` 字形。
10. **交付前必须自查**：`gate` 通过 ≠ 完成；必须 `export --png` 导出截图并亲自查看（有视觉能力的模型直接读图），按 §8 清单逐项确认。
11. **命名一律带区块前缀**：新节点写成 `<区块前缀>.<用途>`（如 `G.dlg.genPick`、`L.top.title`、`D.tabPanel`），前缀 = 列表 `L.` / 详情 `D.` / 生成 `G.` / 通用 `X.`，括号里再写 `dlg.` 弹框、`side.` 侧栏、`filter.` 筛选、`btn.` 按钮、`toast.` 提示。同一区块内不要出现两个同名裸名（`字段标签`、`输入框底`…），否则按名字找必定撞车（见 §18）。
12. **改前 `find`、改后 `diff`、交付前 `fix --prune`**：改前用 `asoard find` / `asr_find` 按语义定位（别 grep 猜 id）；改后用 `asoard diff 旧.as 新.as` 复核改了什么；交付前 `asoard fix <file> --prune` 清悬空引用（`--repair` 对齐 parentId；`--drop-loose` 删游离节点）。

---

## 1. 工作流（照做即可）

### 1.1 两条通道

| 通道 | 适用 | 入口 |
| --- | --- | --- |
| **MCP**（首选） | 支持 MCP 的客户端 | `asoard mcp --workspace <目录>`，工具前缀 `asr_`；资源 `asr://guide/authoring`、`asr://schema/op`、`asr://schema/doc`、`asr://presets` |
| **CLI** | 脚本 / 不支持 MCP 的 Agent | `asoard new / run / inspect / gate / export / shot / guide`，打包在 `dist-electron/asoard.cjs`（或安装目录里的 `asoard`） |

CLI 典型命令：

```bash
asoard guide --short                           # 短版：§0 铁律 + §1 工作流 + §10 交付清单（全文 1/5）；不带 --short 是全文
asoard new demo.as --name "订单原型" --size 390x844
asoard map demo.as                             # 一屏工程地图：帧 / 浮窗 / 面板 / 表格 / 数据集 / 控件 / 连线（约 3 KB）
asoard run plan.json --workspace . --json      # 建议：整批 ops 原子执行，一条撤销（字段写错会直接说缺哪个必填参数）
asoard inspect demo.as --frame <id> --depth 2  # 拿节点 id / 层级（子节点全量，样式与控件/表格/浮窗摘要）
asoard inspect demo.as --node <id> --brief     # 任意容器（浮窗根 / 面板…）的子树；--brief 省掉坐标与外观（−70%）
asoard find demo.as --text 创设备案 --type text   # 按语义找（命中带祖先路径）；--name / --namePrefix / --style / --has / --frame
asoard node demo.as <id>                       # 单节点全貌：解析后样式 / 控件 / 表格 / 浮窗 / 面板 / 连线 / 父链
asoard diff 旧.as 新.as                        # 语义差异：节点 / 连线 / 数据集 / 样式（按祖先路径）
asoard diff demo.as --against last             # 与最近一份留档（.asoard/snapshots）比；改完自检最常用
asoard ops table                               # 只看 table.* 这些 op（不拉 43 KB 全量）
asoard gate demo.as                            # 退出码 2 = 有阻断项
asoard export demo.as --html out/demo.html --png out/demo.png --w 390 --h 844 --scale 2 --no-shell --json
asoard shot out/demo.html --states "初始,G.btn.generate,选产品=G.btn.generate+G.genYg 全选" --png states.png --w 390 --h 844 --cols 3   # 多态拼成一张对比图（标签=步骤+步骤）
asoard fix demo.as --prune                     # 清悬空引用；--repair 对齐 parentId + 清悬空子引用；--drop-loose 删游离节点
asoard undo demo.as
```

`export --png` 的 `--w/--h` 必须是**目标画板尺寸**；桌面画板用 `--scale 1` 或 `2`，看图时优先 `--no-shell`（无演示外壳）。MCP 的 `asr_export` 固定 2x 截图，桌面大画板请改用 CLI 控制。

**导出位置记忆 + 一键覆盖（第三十三轮）**：每次导出成功后，`.as` 顶层会写下 `export.lastHtml`（上次导出的绝对路径 + 实际生效选项 + 时间），并且**立刻保存 .as**。之后改完内容要更新产物，只需覆盖：

```bash
asoard export demo.as --last          # 直接覆盖 export.lastHtml.path，不弹保存框、不受工作区限制；回写 exportedAt
asoard export demo.as --last --no-shell   # 显式选项优先于记录，并写回记录
asoard map demo.as                    # 末尾「最近导出：<绝对路径>（时间 · 选项）」一行可查
```

- MCP：`asr_export { html: "out/demo.html" }` 导出并记账；`asr_export { last: true }` 一键覆盖（`html` 改可选，`last` 与 `html` 二选一，同给报 `E_ARGS`）；`record: false` 不记账。
- `--last` / `{last:true}` 是**唯一**允许写到工作区之外的出口（只认 `.as` 里记录的 `.html` / `.htm`）；手写 `--html` 仍限制在工作区内。
- 无记录 → `E_NOT_FOUND`（提示先 `--html` 导出一次）；上次目录不存在 → `E_NOT_FOUND`，不会自动建目录；目标 HTML 被删则直接新建同名文件。
- 记录只保留最后一条，不保留历史；不改 `meta.updatedAt`；旧 `.as` 无 `export` 字段照常读写。

### 1.2 标准循环

1. **建/开文档**：`asr_doc new {path, name, size}` 或 `asr_doc open {path}`。
2. **定画板**：`frame.add {name, w, h, bg}`；移动端 `390×844`，桌面后台推荐 `1440×1024`，网页页面模式见 §9.5。
3. **先骨架后细节**：标题区 → 内容区 → 操作区；按 §6 计算坐标。
4. **插组件**：复杂内容优先 `preset.insert`（按钮、输入框、导航、表格…）。
5. **灌数据**：`dataset.import`（TSV/CSV，首行表头）→ `table.bind`。
6. **挂交互**：先 `inspect` 找到要点的**叶子节点 id**，再 `link.add`。
7. **体检 + 看图**：`gate` → `export --png` → 读图 → 修 → 复跑，直到 §8 清单全过。

### 1.3 `plan.json` 格式（CLI）

```json
{
  "doc": "orders.as",
  "name": "订单原型",
  "size": "390x844",
  "create": true,
  "ops": [
    { "op": "frame.add", "name": "订单列表", "w": 390, "h": 844, "bg": "#F4F6FA" },
    { "op": "frame.add", "name": "订单详情", "w": 390, "h": 844, "bg": "#F4F6FA" },
    { "op": "text.set", "frame": "$0", "x": 24, "y": 56, "w": 320, "h": 32, "text": "订单列表", "size": 22 },
    { "op": "dataset.import", "name": "订单数据", "tsv": "订单号\t项目名称\t状态\t金额\nDD20260613001\t稳健增利债券 A\t进行中\t¥320,000.00\nDD20260613002\t科创 50ETF\t已完成\t¥512,380.00" },
    { "op": "preset.insert", "preset": "table", "frame": "$0", "at": [16, 160] },
    { "op": "table.bind", "table": "$4", "dataset": "$3", "pageSize": 5 },
    { "op": "preset.insert", "preset": "btn-primary", "frame": "$0", "at": [35, 760], "patch": { "text": "新建订单" } },
    { "op": "node.add", "frame": "$0", "type": "rect", "name": "返回热区", "x": 12, "y": 12, "w": 44, "h": 44, "fill": "#FFFFFF00" },
    { "op": "link.add", "node": "$7", "action": "navigate", "to": "$1", "transition": "slide" }
  ],
  "gate": true
}
```

- **句柄 `$n`**：引用本批第 `n` 个 op（从 0 开始）的产出 id；`$n.ids.0` 取多产出（如 `states.make`）的第 0 个。只能引用更早的 op。
- `frame.add` 首次调用会替换新建文档自带的空白「画板 1」；后续画板自动排在前一个画板右侧 48px。
- `ops` 一次最多 200 条，整批原子执行（一起成功或一起失败）。

### 1.4 MCP 工具与 op 对照

| MCP 工具 | 等价 op | 用途 |
| --- | --- | --- |
| `asr_doc` | — | list / open / new / save / status / close |
| `asr_inspect` | — | 大纲（含 loose 游离节点 / 全量 problems）/ 单帧 `frame` / 任意容器 `node` 的图层树（节点带样式与控件/表格/浮窗/面板摘要；子节点默认全量，`limit` 才截断，`depth` 0–12 / `all:true`；`brief:true` 省掉坐标与外观） |
| `asr_find` | — | `action:"find"` 语义查找（text / name / namePrefix / type / style / has / frame，命中带祖先路径）；`action:"node"` 单节点全貌（可按 id 或唯一名字） |
| `asr_frame` | `frame.add/clone/resize/rename` | 画板管理 |
| `asr_node` | `node.add/update/delete/move` | 图元增删改、层级调整 |
| `asr_text` | `text.set` | 改文字 / 新建文本 / 绑定数据 |
| `asr_preset` | `preset.insert` | 列预设 / 插入预设组件 |
| `asr_link` | `link.add` / `link.remove` | 添加/删除交互连线（含表格操作链接 `tableAction`；完整参数见 §9.4） |
| `asr_dataset` | `dataset.import` + 单元格操作 | 导入/查看/改数据集 |
| `asr_table` | `table.bind` / `table.column` / `table.move` / `table.autofit` / `table.option` / `table.theme` / `table.coladd` / `table.coldel` | 绑定数据集（可自定义字段映射）、列格式（状态/操作/金额/日期/多选框）、锁定列、移列、一键智能匹配列宽、行高与字号、换整表主题、列增删 |
| `asr_batch` | `float.config` | 配置浮窗的定位、遮罩、层级、置顶、动画与关闭方式 |
| `asr_state` | `states.make` | 生成 默认/空/加载/异常 四态帧 |
| `asr_component` | `component.make/instance` | 主组件与实例 |
| `asr_batch` | 任意 op 数组 | 原子批量编辑 |
| `asr_gate` / `asr_export` | — | 门禁与导出+截图 |
| `asr_diff` | — | 与「上一版」比：`against:"last"`（缺省，最近一份留档）或另一份文件路径；按祖先路径列增删改 |
| `asr_undo` | — | 回到上一份留档并重新加载会话（连续调用逐级回退） |

所有 op 的字段、必填项、示例见 MCP 资源 **`asr://schema/op`**（离线读 `asoard guide` 本文 §2–§7 亦可）。

---

## 2. `.as` 文件与节点模型

### 2.1 文件外壳

`.as` 是 UTF-8 单文件 JSON，顶层：

```json
{
  "kind": "asoar.project",
  "schemaVersion": "1.0.0",
  "id": "doc_xxx",
  "name": "项目名",
  "pages": [{ "id": "page_xxx", "name": "页面 1", "frameIds": ["frame_xxx"] }],
  "activePageId": "page_xxx",
  "nodes": { "<id>": { "type": "frame", "...": "..." } },
  "assets": {},
  "prototype": { "startFrameId": "frame_xxx", "links": [] },
  "datasets": [],
  "meta": { "createdAt": "ISO", "updatedAt": "ISO", "appVersion": "0.2.3" }
}
```

- 帧挂在 `pages[].frameIds`；子节点通过父节点的 `children: NodeId[]` 挂载，同时 `parentId` 指向父节点。**两者必须一致**（`asoard inspect` 的 `problems` 会报 `parentId 与 children 不一致`，`asoard fix <file> --repair` 对齐）。
- **缺省即默认（第二十九轮 O3）**：写盘时不写取默认值的字段——`rotation:0`、`visible:true`、`locked:false`、`opacity:1`、`fill:null`、`stroke:null`、`radius:0`、`shadow:"none"`（省约 22% 体积）；读取时自动补回，手改 JSON 不写这些字段也完全合法。非默认值照旧写（`visible:false`、`radius:8`…）。
- 顶层 `export.lastHtml`（可选，第三十三轮）：`{ path, dir, fileName, exportedAt, options, bytes?, appVersion? }` —— 上次导出单文件 HTML 的绝对路径与生效选项，由导出流程自动维护（见 §1.1「导出位置记忆 + 一键覆盖」）；手写 `.as` 时不需要写。
- **绘制顺序 = `children` 顺序**（越靠后越在上）。
- `assets` 只能内联 data URL（`{id, kind:"image", mime, dataUrl, name}`），导出必须 0 外链请求。

### 2.2 节点通用字段（`SceneNode`）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` / `type` / `name` | string | `type` ∈ `frame \| group \| rect \| ellipse \| line \| text \| image`；id 由引擎生成，不手编 |
| `parentId` | `string \| null` | 父节点 id；帧为 `null` |
| `children` | `string[]` | 仅 `frame` / `group`；顺序即层级 |
| `x,y,w,h` | number | **画布绝对坐标**；`w/h` 1–4000 |
| `rotation` | number | 度，默认 0 |
| `visible` / `locked` / `opacity` | bool / bool / number | 默认 `true / false / 1`；opacity 0–1 |
| `fill` | string \| `{type:"linear",from,to,angle}` \| null | 颜色用 `#RRGGBB`；透明用 `#FFFFFF00`（不要用 `null` 做“透明底”） |
| `stroke` | `{color, width}` \| null | 描边 |
| `radius` | number | 圆角 |
| `shadow` | `'none'\|'sm'\|'md'\|'lg'` \| `{x,y,blur,color}` | 默认 `'none'` |
| `text` | `TextStyle` | 仅 `text` 节点（必填） |
| `image` | `{assetId, fit:'cover'\|'contain'\|'fill'}` | 仅 `image` 节点；`assetId` 必须在 `assets` 里 |
| `float` | `FloatSpec` | 仅浮窗 group 根节点；描述默认隐藏、定位、遮罩、层级、置顶、动效与关闭方式（见 §13） |
| `points` | `[x1,y1,x2,y2,...]` | 仅 `line`，坐标相对节点 `x/y`；必须配 `stroke` |

`TextStyle`（`text` 节点必填，**不可缺字段**）：

```json
{ "content": "文字内容", "fontSize": 13, "fontWeight": 400, "lineHeight": 1.35,
  "letterSpacing": 0, "color": "#141A26", "align": "left" }
```

可选：`fontFamily`、`italic`、`autoH`。`align` ∈ `left | center | right`。`autoH` 只在文本宽度变化时自动撑高 `h`，不负责排版对齐。

**组（group）几何口径**：`group` 的 `x/y/w/h` 必须等于其直接子层的并集包围盒；绝不能留 `0,0` 的默认值（编辑器选框、导出边界会全错）。组只负责组织，不参与导出 DOM 渲染——这就是交互不能挂在组上的原因。

### 2.3 通过 op 创建图元的关键差异

- `node.add` 支持 `rect / ellipse / line / text`，`x/y` 相对 `frame` 左上角；只直接接收 `fill / radius / name / text / size`，其余属性用 `node.update` 的 `patch` 改。
- `node.update` 的 `patch` 是**浅合并**：`patch.text` 会整块覆盖原 `text`，若要改文字样式请优先用 `text.set`，或给 `patch.text` 传完整 `TextStyle`。
- `text.set`：
  - 传 `node`：改已有文本的 `content / size / color / align / lineHeight / autoH`；
  - 不传 `node` 只传 `frame`：在 `x/y/w/h` 新建文本（默认 15px；支持 `size / color / autoH`，**不设置 `align`**——需要居中/右对齐时新建后用 `asr_node update` 或改用 `preset`）。
- `node.move`：`dir ∈ front | back | forward | backward`，只调整同级顺序。

---

## 3. 预设组件（54 个，优先使用）

`asr_preset {action:"list"}` 或 `asoard` 资源 `asr://presets` 可随时列出；下表 id 可直接用于 `preset.insert`。插入后根节点 `isComponent=true`，会出现在组件库；预设是普通图层，可再改细节。

| 分类 | id（尺寸） | 名称与用途 |
| --- | --- | --- |
| basic | `btn-primary`(320×44) `btn-secondary`(320×44) `btn-text`(120×32) `btn-danger`(320×44) `btn-icon`(44×44) `btn-with-icon`(180×44) `btn-seg`(120×32) `btn-page`(32×32) | 8 种按钮预设（主要/次要/文字/危险/图标/带图标/分段/页码）；子层名：`按钮底`、`按钮文字`；**插入即 `button` 控件**（详见 §8.3） |
| basic | `image-placeholder`(240×160) | 图片占位 |
| basic | `table`(520×204) | 数据表格 4 列×3 行，**必须按 §4 使用** |
| basic | `mask`(342×220) `hotspot`(160×48) | 遮罩层 / 热区（热区是可见虚线框，正式页面不要靠它冒充交互） |
| input | `input`(320×72) `input-row`(640×34) `select-row`(640×34) `select`(320×72) | 输入框 / **行内输入框**（标签与输入框同行 + 框后必填标识，支持 11 种 `inputType`）/ **行内下拉** / 下拉框；子层：`字段标签`、`输入框底`/`选择框底`、`占位文案`/`选中值`；插入即控件 |
| input | `radio`(300×116) `radio-row`(633×34) `checkbox`(300×116) `checkbox-row`(640×34) `switch`(180×28) `switch-row`(640×34) `stepper`(132×36) `stepper-row`(640×34) `rating`(180×28) `rating-row`(640×34) `slider`(280×40) `slider-row`(640×34) | 单选 / **行内单选** / 复选 / **行内复选** / 开关 / **行内开关** / 步进器 / **行内步进器** / 星级评分 / **行内评分** / 滑条 / **行内滑条**；行内版一律是「标签 + 控件 + 框后 `*`」，标签间距统一走 `labelGap`；插入即控件 |
| nav | `nav-top`(342×56) `nav-side`(220×332) `dropdown-menu`(200×188) `tree`(240×196) `breadcrumb`(300×24) `tabs`(342×44) `pagination`(280×36) | 导航类；`pagination` 是纯静态展示，不会自动翻页 |
| display | `tooltip`(200×64) `avatar`(48×48) `tag`(72×26) | 气泡 / 头像 / 标签 |
| display | `chart-bar`(320×200) `chart-hbar`(320×180) `chart-line`(320×200) `chart-combo`(320×200) `chart-donut`(160×160) `chart-radar`(200×200) | 6 类静态图表 |
| template | `toast-default/success/warning/danger`(320×48) `dialog-single`(320×190) `dialog-double`(320×190) `float-window`(600×400) `list-message`(342×236) `list-settings`(342×280) `grid-nav`(342×172) | 提示条 / 弹窗 / 浮窗容器 / 列表 / 宫格 |

**要点**

- `preset.insert` 的 `patch` 只支持三个字段：`text`（改整棵预设的**第一个文本**，按钮/标签最常用）、`fill`（改根节点填充，对 group 根基本无效）、`name`（重命名）。要改其他文字或样式：先 `inspect --frame <frameId> --depth 3` 找到子层 id，再 `text.set` / `node.update`。
- 预设插入点 `at: [x, y]` 是相对画板左上角的偏移（可省略，默认 `[24, 96]`）。预设超出画板会被裁切，插入前先算好位置。
- 预设根是 **group**，普通预设不能直接在其上 `link.add`——按 §7.3 选叶子节点；**button 控件预设例外**，其连线由原生 `<button>` 接管，可直接挂控件根。
- `float-window` 插入后根节点自带 `float` 声明（默认隐藏）；可以用 `preset.insert {frame:"<浮窗根id>"}` 把表格/控件直接放进去，详见 §13。

---

## 4. 数据表格（列表）规范——最容易写坏的地方

### 4.1 唯一正确流程

1. `preset.insert {"preset":"table", "frame":"$0", "at":[x,y]}` 得到表格根 id（下称 `T`）。
   默认 **4 列 × 3 行**，总宽 520，表头高 42，行高 54；列宽 `[104, 216, 96, 104]`；默认主题 `table-line`。
2. `dataset.import {"name":"…", "tsv":"首行表头\t列2\n..."}` 得到数据集 id（下称 `D`）。
3. `table.bind {"table":"T", "dataset":"D", "cols":N, "fields":[…], "pageSize":N}`：把数据集字段映射到 N 列并重排重灌（`cols` 省略 = 沿用当前列数，预设 4 列）；`fields` 省略 = 按顺序取数据集前 N 个字段，传了则按给定字段 key 的顺序铺列（`null` 空列，长度应等于列数）；`pageSize` 省略 = 不分页。
4. `table.column {"table":"T", "columns":[…]}`：给列配**格式**（状态标签 / 操作链接 / 金额 / 日期 / 多选框）、**状态规则着色**、**操作动作**、**锁定列**（左/右）、列宽、颜色、字重；多选框用 `checkbox:{checkedValues, showLabel, selectAll, interactive, color}`，原文命中 checkedValues 即勾选；`table.move` 移列；`table.autofit` 按每列文字长度**一键智能匹配列宽**；`table.option` 调行高 / 正文字号 / 表头字号（缺省跟主题）；`table.theme` 换整表主题（`table-line` 描边默认 / `table-zebra` 斑马纹 / `table-plain` 无框极简 / `table-card` 卡片分组 / `table-dark` 深色表头 / `table-finance` 财务对账 / `table-compact` 紧凑 / `table-mobile` 移动列表式 / `table-system` 系统主题）；`table.coladd {table, index?}` / `table.coldel {table, index}` 增删列（新列宽 96、左对齐，写表头用 `text.set`）；`table.option {"pager": true}` 开「自带翻页条」（见 §4.2 与 §15）。
5. 操作列的每个动作各挂一条 `link.add`：`node` = 表格根、`tableAction` = 动作名（与 `actions[].name` 一致）。

```json
{ "op": "preset.insert", "preset": "table", "frame": "$0", "at": [16, 168] },
{ "op": "dataset.import", "name": "订单", "tsv": "订单号\t项目名称\t状态\t金额\nDD001\t稳健增利债券 A\t进行中\t320000.00\nDD002\t科创 50ETF\t已完成\t512380.00" },
{ "op": "table.bind", "table": "$1", "dataset": "$2", "pageSize": 5 },
{ "op": "table.column", "table": "$1", "columns": [
  { "col": 2, "format": "status", "lock": "left", "w": 120 },
  { "col": 3, "format": "amount", "w": 160, "amount": { "thousand": true, "decimals": 2 } },
  { "col": 4, "format": "action", "lock": "right", "w": 130, "actions": [{ "name": "删除", "color": "#E5484D" }, { "name": "查看", "color": "#3E6BE0" }] }
] },
{ "op": "table.autofit", "table": "$1" },
{ "op": "link.add", "node": "$1", "tableAction": "查看", "action": "navigate", "to": "<详情帧id>" },
{ "op": "link.add", "node": "$1", "tableAction": "删除", "action": "show", "targetNode": "<确认弹窗id>", "effect": "fade" }
```

### 4.2 必须遵守的约束

- **列数 = 字段数**：默认预设只有 4 列，多出来的字段不会显示（只在状态里提示）。需要 5 列以上时，要么拆成多列预设/拆主表+详情，要么用 `table.bind` 的字段映射 + `table.column` 逐列配（`TableModel` 见 §9.2），**绝不能把多出来的列画在表格外面**。
- **状态列进数据集 + 用格式着色**：`状态` 作为字段导入；再用 `table.column` 把它设成 `format:"status"`，在 `rules` 里给「草稿/未关联」灰、「生效/待生效」绿、「终止/作废」红（`bold`/`dot` 可选）。**不要**在表格外浮彩色胶囊，也不要逐个手改单元格文字颜色（重绑数据会丢）。
- **操作列用 `format:"action"`**：`actions` 定义动作名与颜色（删除红、查看蓝），每行按动作名渲染为可点文字；交互用 `link.add {node: 表格根, tableAction: 动作名}` 绑定。操作列通常 `lock:"right"`，横向滚动时始终停在可视区右侧；状态列可 `lock:"left"`。
- **金额 / 日期只改展示**：`format:"amount"`（千分位 + 小数位）、`format:"date"`（`YYYY-MM-DD` 等）在画布/导出/弹窗里格式化，单元格 `text.content` 永远保留原始值（`7000`、`2026-10-16`），反复应用不会改坏数据。
- **列宽别手填**：`table.autofit` 按「表头 + 全部数据」的文字长度 + 内边距自动算宽（状态列含圆点、操作列按动作求和），需要时再微调个别列。
- **分页不许造假**：`table.bind pageSize=N` 只展示第 1 页（`pageIndex=0`）。**第二十五轮起**：数据超过一页时用 `table.option {"pager": true}` 打开「自带翻页条」——导出后表格下方自动出现「‹ 1 2 3 › 共 N 条」，运行时按数据集真实总行数翻页，点表头可按该列排序（不再手画分页按钮，也不再用 `frame.clone` 做第二页）；数据不超过 `pageSize` 时不要画分页器，分页数字必须与真实页数一致。禁止写「共 1000 条 / 50 页」这类无来源文案。
- **数据必须真实多样**：每行要符合业务语义、彼此可区分；禁止多行复用同一串占位值。金额列用 `320000.00` 这类纯数字文本，日期 `2026-06-13`。
- **模型与几何一致**（如果你直接改 `TableModel`）：见 §9.2 的公式；改完必须跑 `gate` + 截图自查。

### 4.3 为什么不能手拼表格

表格的几何全部由 `TableModel` 计算：`root.w = Σ cols[i].w`，`root.h = 42 + 行数×rowh`，单元格位置 = 列起点 + 16px 内边距，行文字垂直居中。手写 `table` 对象但用另一套坐标（列宽之和与实际跨度不一致、`root` 在 `(0,0)`、表头 32px、单元格 y 偏下、`cells[行][列]` 为 `null`）在编辑器里一选中/切主题/重绑数据就会整体错位、跳回左上角、列挤成 20px。**一律用预设 + `table.bind`。**

---

## 5. 数据集与文本绑定

- 导入：`asr_dataset {action:"import", name, tsv}`；TSV（Excel 复制）优先，CSV 兜底；首行默认是表头（`header:false` 可关）；软上限 500 行 × 40 列。
- 结构：`Dataset = { id, name, fields:[{key,label,type}], rows:string[][], source, updatedAt }`；`type` ∈ `text | number | money | date | status`，由首列值推断，`status` 优先看表头“状态/情况/进度/结果”。
- 字段 key 自动生成（常见中文表头 → 英文/拼音，其余 `f1…fn`）。在 `text.set {node, text:"{{key}}"}` 可做插值；文本节点还可用 `bind: {dataset:"ds_id", row:0, field:"key"}` 绑定某行。**未知的 `{{字段}}` 会触发 `unknown-field` 警告。**
- 表格字段名 / 数据列序号都能在 `asr_dataset {action:"list"}` 里查看；单元格用 `asr_dataset {action:"update_cell", dataset, row, col, value}`（行列从 0 起）。

---

## 6. 视觉与布局规范（不遵守会显得“AI 味”很重）

### 6.1 画布与内容框

- 先决定画布：移动端 `390×844`（内容宽 342 = 左右各 24）；桌面后台常用 `1440×1024`（侧栏 220，主区左右各 24–32），也可 `1280/1600/1920` 宽，但**帧尺寸必须贴近内容范围**，不要把 1900 宽的内容放进 2857 宽的画板（右侧 700px 全白是典型事故）。
- 同一页面的顶栏、筛选区、表格/卡片、底部分页必须共用**同一内容左右边线**；筛选区按钮靠右对齐到内容右边界，不要悬在画布最右而表格只到中部。
- 内容纵向总高要与帧高匹配：底部多出 300px 空白就收紧帧高或让内容区合理留白（≤48px）。页面右侧不允许大面积空白。

### 6.2 间距 / 字号 / 圆角 / 颜色（默认令牌）

- **间距**：4 的倍数；常用 8 / 12 / 16 / 24 / 32。表单标签与输入框**横向间距 8–12px**，标签文字框宽度按字数估算（中文 ≈ 字号×字数，英文 ≈ 0.6×字号×字数）再加缓冲；**标签框不能压到输入框**。复杂表单用“标签在上 + 输入框在下”的两行结构最稳。
- **字号**：页面标题 22–24；区块标题 16–18；正文/表格正文 12–13；辅助/表头 11；按钮 13–15。字重 400 / 500 / 600 / 700。
- **圆角**：卡片 10–12，按钮/输入框 8–10，标签 6。
- **颜色令牌**（文档 `styles` 默认值，优先使用）：`brand #3E6BE0`、`brandSoft #E8EEFB`、`ink #141A26`、`mute #6B7789`、`faint #9AA5B8`、`line #E3E8F0`、`surface #F4F6FA`、`success #12A05C`、`danger #E5484D`、`warning #D97706`；白 `#FFFFFF`、卡片浅底 `#F4F6FA`。表格默认主题文字 `#3C4658/#6B7688` 等来自预设，不要逐个改色。
- **文本尺寸**：`text.set` 新建文本的 `w/h` 要给足：中文一行约 `字号×字数`，英文数字约 `0.6×字号×字符数`；需要换行时显式给够 `h` 或设 `autoH:true` 并给固定 `w`。文字框 `h` 建议 `≥ 字号×1.5`，垂直居中公式：`y = 容器y + (容器h − 字号×1.35) / 2`。
- **不要使用**：emoji/私用区字符（如 `\uF104`）当图标（系统字体缺字形会显示 `□`）；自造箭头用 `‹ ›` 或预设。

### 6.3 典型页面骨架（桌面后台）

1. 左侧栏 `nav-side` 或自绘：宽 220，深/浅底贯穿整个帧高（底矩形 `y=0,h=帧高`）。
2. 顶栏：高 56–64，白底 + 底部 1px `#E3E8F0` 分隔；标题在内容区左对齐，用户区靠右。
3. 内容区：`x = 侧栏宽 + 24`，宽 = 帧宽 − 侧栏宽 − 48。
4. 筛选区：统一行高 34–36，输入框宽 140–200；一行放不下就换行，不要挤压重叠；按钮组右对齐到内容右边界。
5. 表格：`x = 内容左边线`，`w` 由列宽决定但应与内容区右边界对齐/接近；表格与上方筛选区间距 16–24；分页器放在表格下方与右边界对齐。
6. 删除画面里不需要的残留底块/占位小方块；不要保留旧截图的装饰矩形。

---

## 7. 交互（原型连线）

### 7.1 触发器 `trigger`

`click`（默认）、`dblclick`、`longpress`、`hover`、`delay`、`drag`、`leave`、`down`、`up`、`hovering`、`keydown`（配合 `key`，如 `"Enter"`）、`load`。

### 7.2 动作 `action`（25 种）

| 动作 | 说明 | 关键参数 |
| --- | --- | --- |
| `navigate` | 跳到画板 | `to`（目标帧 id）、`transition`（默认 slide） |
| `back` | 返回上一帧 | — |
| `url` | 新窗口打开链接 | `url` |
| `scroll` | 帧内滚到顶/底 | `scroll: {to:'top'\|'bottom'}` |
| `none` | 空动作占位 | 需配合 `then` |
| `openmodal` / `switchmodal` / `closemodal` | 打开/切换/关闭弹窗 | `modal: {frameId, position:'center'\|'bottom'\|'fullscreen', dim, closeOnDim}` |
| `setvar` | 设置变量 | `varName`、`value`（高级：`setvar:{name,value,op:'set'\|'toggle'\|'inc'}`） |
| `setvarmode` | 切换变量集 | `varMode` |
| `cond` | 条件判断 | 高级 JSON：`cond:{when:CondExpr, then:CondBranch, else?}` |
| `variant` | 变体切换 | `variant:{groupId, stateId}` |
| `scrollin` | 容器内滚动 | `scrollin:{to:'top'\|'bottom'\|'node', nodeId?, offset?}` |
| `setstate` | 动态面板切状态 | `panelState:{panelId, to:'next'\|'prev'\|'index'\|'name'\|'stop', index?, stateName?, wrap?, repeatMs?}` |
| `submit` | 校验表单并导出 | `submit:{format:'json'\|'csv'\|'clipboard'}`，可同时 `to` 跳结果帧 |
| `show` / `hide` / `toggle` | 显隐图层 | `showhide:{nodeId, effect:'none'\|'fade'\|'slide', duration}` |
| `settext` | 改文本 | `settext:{nodeId, text}` |
| `setimage` | 换图 | `setimage:{nodeId, source:'asset'\|'url'\|'node', assetId?/url?/fromNodeId?}` |
| `transform` | 位移/旋转/缩放/透明度/层级 | `transform:{nodeId, dx?, dy?, rotate?, w?, h?, opacity?, z?, animate?, duration?}` |
| `list` | 列表数据集排序/筛选/翻页 | `list:{listId, op:'sort'\|'unsort'\|'filter'\|'unfilter'\|'page'\|'pagesize', key?, dir?, cmp?, value?, index?, size?}` |
| `float.open` / `float.close` / `float.toggle` | 打开/关闭/切换浮窗 | `float:{nodeId:'<浮窗根id>'}`；关闭方式（遮罩/Esc）由 `float.config` 决定 |

### 7.3 `link.add`（MCP `asr_link`）的用法与限制

- 必填：`node`（**叶子图元 id**）、`action`。`navigate` 必填 `to`（目标画板 id）。
- `link.add` 通过 op 透传的参数：`trigger`、`to/target`、`transition`（`none/dissolve/fade/slide/push/move/smart/move-out/slide-out`）、`duration`（ms，默认 220）、`url`、`varName`+`value`（`setvar`）、`modal`（`openmodal` 的帧 id 字符串）、`float`（`float.open/close/toggle` 的目标，可写 `{nodeId}` 或 id 字符串）、`when`（`cond` 的旧式条件对象）、`scroll`、`tableAction`（表格操作链接）、`targetNode`/`effect`/`effectMs`/`text`（show/hide/toggle/settext）、`then`（后续动作队列）。
- **表格操作列**：`link.add {node: "<表格根id>", tableAction: "查看", action: "navigate", to: "<详情帧>"}`。`node` 可以写表格根 group（仅当带 `tableAction` 时）；导出/预览只让操作列里同名的那段动作文字可点，不会把整张表变成热区。删旧交互用 `link.remove {node: "<表格根id>", tableAction: "查看"}`（或按 `id`）。
- **其他高级参数（`cond` 条件树、`coverBox`、`showhide/settext/transform/list/panelState/submit` 完整对象、`key`、`triggerMs`）无法通过 `link.add` 传入**：确需时按 §9.4 直接在 `.as` 的 `prototype.links` 里补一条完整 `PrototypeLink`，再 `gate` + 截图验证。
- 重复连线（同源同目标同触发）和自跳会被拒绝。
- 可点击区域：把连线挂在**底层 rect** 上即可；上层没有连线的文字/装饰会默认命中穿透，点上去仍会触发底层连线。若上层图元自己也有连线，则上层优先。**挂在 group 根无效**（不导出 DOM），必须用 `inspect` 找到 `rect/ellipse/text/line/image` 子节点。
- 每个可点击元素（按钮、页签、行内“查看/删除”、卡片、返回、新增、查询/重置）都应有交互或明确是纯展示；**0 条 `links` 的“原型”不算可点原型**（单页说明稿除外）。不要只做“提交”一个按钮，把其余按钮全留成死矩形。

### 7.4 交互自查

- 起始帧 `prototype.startFrameId` 存在（`frame.add` 首个画板自动设置）。
- 所有目标帧都在同一文档里；从起始帧应能走到每一个流程帧（否则 `reachability` 警告）。
- 交互绑定的源节点必须在帧内可见、不是 `visible:false`、不是 group 根。
- 表单“提交”动作需要页面里的控件组（§8 控件），否则校验无字段。

---

## 8. 表单控件规范

### 8.1 用预设，一行一个字段

- 用 `preset.insert`：`input`、`input-row`、`select-row`、`select`、`radio`、`radio-row`、`checkbox`、`checkbox-row`、`switch`、`switch-row`、`stepper`、`stepper-row`、`rating`、`rating-row`、`slider`、`slider-row`。插入时 `store.insertPreset` 会自动 `controlFromGroup` 生成 `control`（唯一 `name`，如 `field1`），**不要手写 `control` 字段或自己用 rect+text 拼控件**。
  - 行内版（`*-row`）都是「标签（宽 200，右对齐）+ 间距 8 + 控件 + 框后必填标识 `*`」，默认 `labelGap:8`，右栏或 `control.set {labelGap}` 可调。
  - `select-row` / `input-row` 设 `inputType:"select"` 都可用下拉；`select` 旧预设继续兼容。
- 改标签/占位：先 inspect 拿到预设内部文本节点 id（子层名：`字段标签`、`占位文案`、`选中值`、`选项1文字`…），再 `text.set`。
- **每个控件必须是一个真正的控件组**；不要出现 8 个筛选项只有 5 个是真 `input`、另外 4 个是静态白框。要么全部用预设插入（下拉/日期用 `select` 或 `input`），要么就不要画那个框。
- 标签与输入框不能重叠：`input` 预设是“标签在上、输入框在下”的 320×72 竖向结构；要做“标签与输入框同行、必填标识在框后”的表单行，直接插 `input-row`（640×34，标签宽 200 + 间距 8 + 输入框 420 + `*` 标识；间距可用 `labelGap` 调，只读可用 `readonly` 切灰底灰字），并在右栏或 `control` 里用 `inputType` 选文本/日期/数字/选项/多行。
- 占位文字必须与字段语义一致（如“请输入内部代码/备案编号”），不要复用“原型说明，模糊搜索”这类错位文案，更不要留空。
- 单行输入的占位文案在画布/预览/导出里都按输入框宽度单行显示，超长自动省略号截断（`...`），不会换行溢出；`placeholder` 与 `textNodeId` 指向的文案层双向同步，改一处即可。

### 8.2 控件字段（`ControlSpec`，只读了解）

`kind` ∈ `input | textarea | select | switch | stepper | rating | slider | radio | checkbox | button`；`name`（必填、提交字段名与条件变量）。

- `inputType`（仅 `input`）：`text | textarea | date | datetime | time | number | select | password | email | tel | url`（缺省 `text`）。
- `readonly`（可提交不可改）、`disabled`（灰化、不可交互、不校验不提交）：对表单 9 类控件生效；切换时静态底框/文字层自动灰化（`#F5F7FA`/`#666666` 或 `#F1F4F9`/`#9AA5B8`），取消时按切换前基色恢复。按钮控件用 `disabled` / `loading` / `selected`（见 §8.3）。
- `labelGap`：行内版「标签 → 控件」间距 px（8 种行内预设都支持），改值时平移控件及右侧所有子层。
- `value`（默认值）：改值时同步画布静态文字 / 圆点 / 开关 / 滑条 / 星标（画布即预览）；`select` 的初值默认取第一个选项。
- `options: [{ value, label, nodeId?, textNodeId? }]`：`value` 可与 `label` 不同；单选/复选增删选项会同步增删图层并重排。
- 校验：`required`、`requiredMessage`（必填提示，缺省「请填写 + 标签」）、`minLen/maxLen`、`min/max/step/decimals`（数字 / 步进 / 滑条 / 评分）、`minDate/maxDate`（date）、`pattern/patternHint`、`validateOn`（`blur | input | submit`）、`errorPos`（`bottom | right`）、`showSuccess`（通过时绿框）。
- 专属：`onLabel/offLabel`（开关开/关文案）、`showValue`（滑条显示当前值）、`max`（评分星数 3–10，缺省 5）。
- 联动：`onChange: [{ value?, actions: [{ kind: "show"|"hide"|"toggle"|"enable"|"disable"|"setvar", nodeId?, varName?, varValue? }] }]`，值等于 `value`（空 = 任意变化）时执行。
- 图层引用：`boxNodeId`、`textNodeId`、`labelNodeId`、`requiredNodeId`、`arrowNodeId`、`progressNodeId`、`knobNodeId`、`scoreNodeId`、`direction`（`radio`/`checkbox`：`row | wrap | column`）。运行时用这些 id 定位视觉图层，乱改会让控件失灵。行内版 `required` 与 `requiredNodeId`（`*`）显隐联动，`inputType=select` 时 `arrowNodeId`（`下拉箭头`）显示。
- 批量：`control.set` 改单个；`control.list {frame,kind}` 拿清单（results[].data）；`control.batch {frame,nodes,kind,required,readonly,patch}` 批量改同一组属性（不含 options）。
- 下拉扩展（第二十五轮）：`multiple`（下拉多选，选中值逗号分隔写进 `value`）、`filterable`（下拉可搜索，展开层顶部带关键字输入框）、`selectAll`（第三十二轮：多选展开层是否带「全选」行，缺省 `true`；设 `false` 只要纯复选列表）。要做「可搜索多选」直接给 `inputType:"select"` 的控件设这些字段，不要再用 chips + 复选拼。

### 8.3 按钮控件（`kind: button`）

- 用 8 种按钮预设插入即带 `control`：`主要按钮` / `次要按钮` / `文字按钮` / `危险按钮` / `图标按钮` / `带图标按钮` / `分段按钮` / `页码按钮`（子层 `按钮底` + `按钮文字`）。也可以用 `control.convert {node:"<按钮底 rect id>", text:"<按钮文字 text id>"}` 把历史工程里散装的「底框 rect + 文字 text」包组转控件，子层命名不限。
- 导出为原生 `<button class="asr-btn">`（键盘可聚焦、Enter/Space 触发、带 `:hover/:active/:focus-visible`）；静态底框/文字层隐藏，避免叠两层。
- 点击连线挂在**按钮控件根**（`control.convert` 自动把子层连线迁到根；新建预设按钮用 `link.add` 时挂根，这是 group 连线的唯一例外）。`submit:true` 可一键提交表单；`btnGroup` + `value` 让一组按钮互斥选中并写变量。
- 字段：`variant`（`primary|secondary|ghost|text|danger|link`，读品牌/危险色令牌）、`size`（`xs22|sm28|md36|lg44`，联动高·字号·内距）、`radius`/`pill`、`widthMode`（`fixed|auto|block`）、`icon`/`iconPos`/`iconOnly`、`label`、`selected`/`btnSel`、`loading`/`disabled`、`btnBase`（转换时捕获的原始皮肤，改变体/尺寸时丢弃对应项）。画布右栏有「状态预览」可切悬停/按下/聚焦/选中/禁用/加载查看效果，不进文档。
- 批量改按钮外观用 `control.set` / `control.batch` 传上述字段；几何（x/y/w/h）仍走 `node.update`。

---

## 9. 直接修改 `.as` 的补丁规范（仅当工具无对应 op）

### 9.1 通用规则

- 只做最小字段补丁，保持文档其余部分原样；不要重新生成 id（`n_`/`f_`/`l_`/`ds_` 前缀只是可读约定，引用必须一致）。
- 每次修改后必须：`asoard gate <file.as>` 退出码为 0（warn 可接受但尽量清零）+ `export --png` 截图目检。
- `children` 与 `parentId` 必须双向一致；删除节点要同步从父 `children`、`pages[].frameIds` 与 `cells` 引用里摘除。

### 9.2 `TableModel`（仅限确实要自定义列数/主题时）

```ts
{
  cols: [{
    w: number, align: 'left'|'center'|'right', numeric?: boolean,  // 宽 56–640，最多 20 列
    format?: 'text'|'status'|'action'|'amount'|'date'|'checkbox',    // 列格式（优先用 table.column 配）
    color?: string, bold?: boolean, bg?: string,                  // 列文字色 / 加粗 / 单元格底色
    lock?: 'none'|'left'|'right',                                 // 锁定列：导出为 position:sticky
    rules?: [{ values: string[], color: string, bold?: boolean, dot?: boolean }],  // 状态规则（命中第一条）
    actions?: [{ name: string, color: string, linkId?: string }], gap?: number,    // 操作列动作 + 间距
    amount?: { thousand?: boolean, decimals?: number },           // 金额展示
    dateFormat?: string,                                          // 日期展示：YYYY-MM-DD / YYYY/MM/DD / YYYY年MM月DD日 / YYYY-MM-DD HH:mm:ss
    checkbox?: { checkedValues?: string[], showLabel?: boolean, selectAll?: boolean, interactive?: boolean, color?: string },  // 多选框（format=checkbox）
  }, ...],
  header: boolean, headerCol: boolean, rowh: number, zebra: boolean,
  fontSize?: number, headerFontSize?: number,   // 覆盖主题正文字号 / 表头字号
  themeId: string,                 // table-line | table-zebra | table-plain | table-card | table-dark | table-finance | table-compact | table-mobile | table-system
  cells: string[][],               // [行][列] 全是 text 节点 id；行 0 为表头（header=true 时）；不允许 null
  rules: string[], surface: string, headerFill?: string, rowFills: string[],
  datasetId?: string, fieldMap?: (string|null)[], pageSize?: number, pageIndex?: number
}
```

几何不变量（必须全部满足）：

- `root.w = Σ cols[i].w`；`root.h = (header ? 42 : 0) + 数据行数 × rowh`；
- `surface` 覆盖 `root` 全域；`headerFill` 高 42；`rowFills[r]` 位于 `y = root.y + (header?42:0) + r*rowh`；
- 第 `r` 行、第 `c` 列文本节点：`x = root.x + Σ_{k<c} cols[k].w + 16`，`y = 行顶 + (rowh − fontSize*1.35)/2`，`w = max(24, cols[c].w − 32)`；
- `cells.length === rules.length === (header?1:0)+rowFills.length`；每个格子都必须是非空文本 id；
- `root.x/y` 就是表格左上角，子节点全为绝对坐标；表格 `children` 顺序固定为 `[surface, headerFill, ...rowFills, ...rules, ...cells 按行展开]`（字压在线和底之上）；
- 表格之后的同级节点不得与表格区域重叠（尤其不能再留旧底块）。

### 9.3 控件 `control`（不建议手写，仅供修复）

```json
{
  "kind": "input", "name": "field1", "label": "内部代码", "placeholder": "请输入…",
  "required": false, "value": "",
  "boxNodeId": "<输入框底 rect id>", "textNodeId": "<占位文案 text id>"
}
```
控件根 group 的 `x/y/w/h` 必须等于子层包围盒（如预设输入框 320×72，子层从 root 原点排布），不能留默认 `0,0,150,34`。`placeholder` 与 `textNodeId` 的占位层配合使用；其他 kind 的必填 id 见 §8.2。

### 9.4 `PrototypeLink`（完整原生结构）

```ts
{
  id: string,                      // l_xxx
  sourceNodeId: NodeId,            // 必须是叶子图元（或帧）；表格操作链接写表格根并带 tableAction；button 控件根例外
  tableAction?: string,            // 表格操作列动作名（与 cols[].actions[].name 一致）
  trigger: PrototypeTriggerId,     // 默认 'click'
  triggerMs?: number,              // longpress/delay/hover 阈值
  passthrough?: boolean,           // 默认 true 命中穿透；false = 遮挡下层
  coverBox?: boolean,              // 整卡热区：框内子层都触发
  key?: string,                    // keydown 触发键
  action: PrototypeActionId,
  targetFrameId?: NodeId,
  url?: string, scrollTo?: 'top'|'bottom',
  setvar?: { name, value, op?: 'set'|'toggle'|'inc' },
  when?: { varName, op: 'eq'|'neq'|'has'|'empty'|'gt'|'lt', value, otherwiseFrameId? },
  cond?: { when: CondExpr, then: CondBranch, else?: CondBranch },
  varMode?: string, modal?: ModalConfig, variant?: VariantSwitch, scrollin?: ScrollInTarget,
  panelState?: PanelStateAction, submit?: { format: 'json'|'csv'|'clipboard' },
  showhide?: { nodeId, effect: 'none'|'fade'|'slide', duration },
  settext?: { nodeId, text },
  setimage?: { nodeId, source: 'asset'|'url'|'node', assetId?, url?, fromNodeId? },
  transform?: { nodeId, dx?, dy?, rotate?, w?, h?, opacity?, z?, animate?, duration? },
  list?: { listId, op, key?, dir?, cmp?, value?, index?, size? },
  then?: PrototypeStep[],          // 后续动作队列（无 trigger 的 step 对象）
  transition: { type: TransitionType, duration: number, direction?: 'left'|'right'|'up'|'down', easing?: Easing, bezier?, spring? }
}
```

`CondExpr = {kind:'cmp',varName,op,value} | {kind:'and'|'or',items:CondExpr[]} | {kind:'not',item}`；`CondBranch` 与 `PrototypeStep` 同构（`action` + 动作参数）。

### 9.5 网页页面模式（第 15 轮，仅原生 JSON）

在帧节点上设 `page: { mode:'page', align:'center'|'left', fill:'#FFF' }` 后，画板不再是固定裁切卡片：导出铺满视口、按浏览器滚动，`w` 表示内容最大宽度参考。普通 MCP/CLI 生成不默认开启；如需要请直接补 `frame.page` 并导出截图确认。

---

## 10. 门禁（gate）能查什么、不能查什么

`asoard gate` / `asr_gate` 返回 14 项：

| id | 级别 | 检查内容 |
| --- | --- | --- |
| `links` | block | 每条连线源节点存在；动作必填参数与目标节点存在 |
| `interactions` | block | 悬空/自跳/重复/未知变量/缺参数（名称重复等仅提示） |
| `reachability` | warn | 从起始帧能否走到所有帧 |
| `floats` | warn | 有没有默认隐藏却没有任何打开动作的浮窗 |
| `structure` | block | 至少 1 帧；无悬空 children |
| `assets` | block | 导出 HTML 不含外链（图片必须 data URL） |
| `unknown-field` | warn | `{{字段}}` 能否解析到数据集字段/变量 |
| `stray-style` | warn | 是否有大量不在令牌表的字面量颜色（>0 个开始提示） |
| `datasets` | warn | 数据集是否没有任何表格 / 列表引用（孤儿数据集） |
| `style-ref-missing` | block | 组件引用的 styleId 在样式表里存在 |
| `style-cat-mismatch` | block | 组件绑定的样式分类与自身类型一致 |
| `style-orphan` | warn | 模板样式有没有组件在用 |
| `size` | block | 导出物 ≤ 5MB |
| `parity` | pass | 预览/导出同源 |

**gate 不会检查**：表格模型与几何是否一致、group 包围盒是否正确、控件是否齐全/是否真输入框、是否被上层色块遮挡、表头是否看得见、数据是否重复造假、分页数字是否真实、`□` 缺字形、布局是否对齐/大片空白、是否 0 交互。这些必须靠下面的**人工/看图清单**。

### 交付前清单（逐条打勾）

- [ ] `asoard gate`（或 `asr_gate`）无 block；尽量无 warn。
- [ ] `export --png` 用**画板真实宽高**导出并读图检查。
- [ ] 表头文字可见、没被底块/装饰盖住；表头与数据列对齐；单元格文字在行内垂直居中、不跨行压线。
- [ ] 表格每一列宽度足够（中文≈字号×字数+32，日期/金额更长）；没有 `null` 格子或整列错位。
- [ ] 数据每行有意义且不重复占位；分页数字与真实数据一致。
- [ ] 所有画出来的输入框/下拉都是真控件（`control`），标签不压框，占位文案语义正确。
- [ ] 节点不越出画板、不被侧栏遮挡；画布无大面积空白、无残留小方块/旧底块。
- [ ] 所有计划可点的按钮/页签/行操作都已 `link` 到叶子节点，且每个流程帧可达。
- [ ] 全页颜色不超过令牌表；没有缺字形方框。

---

## 11. 常见错误黑名单（来自真实 AI 产出事故）

1. 手写整份 `.as`，`table` 列宽合计 1236 但实际单元格跨度 1895，`rooth` 与模型不一致 → 选中/重绑即崩。
2. 表格之外残留原页大底块（`u16·底` 之类），后绘制盖住整个表头 → 表头全消失。
3. 表格根 `x=y=0`，内容在 `(267,206)` → 编辑器选框在左上角，重排跳回 `(0,0)`。
4. 视觉 15 列、数据集 14 列，状态列是 10 组浮动胶囊 → 分页/重绑后状态不跟随。
5. `cells[10][12]` 为 `null`；“删除”列整体下移一行，表头“删除”变成第一行数据。
6. 输入框组 `bbox=0,0,150×34` 但子层在 `(423,107)` → 选框错位；8 个筛选项只有 5 个真控件，4 个静态白框。
7. 标签右对齐文字框与输入框重叠 10–20px；placeholder 借用无关文案。
8. 页面 0 条 `links`，新增/查询/重置/分页/页签全是静态文字矩形。
9. 分页写「共 1000 条 / 50 页」而数据只有 10 行；箭头用私用区字符渲染成 `□`。
10. 画板 2857×1104 但内容只到 2162×767，右侧 700px、下方 380px 全白；筛选栏拉到 2817 而表格只到 2162。
11. 表格数据前四列整整 10 行都是同一个 `CLN-202606-13001`。
12. 顶栏残留 11×11 灰色小方块、主题未套令牌色值 21 个。

---

## 12. 给工具实现者 / 二次集成的速查

- MCP：`asoard mcp --workspace <dir> [--doc file.as] [--read-only]`；资源 `asr://guide/authoring`（本文）、`asr://schema/op`（op 机器可读规范）、`asr://schema/doc`（节点/表格/控件/连线字段表）、`asr://presets`（54 个预设含描述）、`asr://doc/<id>/outline`、`asr://doc/<id>/json`。
- Prompt：`build-flow`（搭流程）、`audit-prototype`（体检）、`restyle`（只改视觉）、`authoring-guide`（读取本规范）。
- CLI：`asoard guide` 打印本文；`asoard ops` 打印 op 规范 JSON；`asoard <cmd> --json` 机器可读。
- 修改 `.as` 后写回统一走 `writeDoc`（UTF-8 无 BOM、LF；节点 ≥ 200 的工程写紧凑单行，小工程 2 空格；自动快照便于 `asoard undo`）。

## 13. 浮窗（默认隐藏、可装表格的覆盖层）

浮窗不是新图元：它是 group 根节点上多了一份 `float` 声明的普通子树。画布里就地编辑，导出/预览时运行时把它抬成浮层。旧文档没有 `float` 字段，零迁移；原有 `openmodal` 画板弹窗继续兼容。

### 13.1 标准流程

```json
{ "op": "preset.insert", "preset": "float-window", "frame": "$0", "at": [420, 180] },
{ "op": "preset.insert", "preset": "table", "frame": "$1", "at": [20, 76] },
{ "op": "dataset.import", "name": "明细", "tsv": "日期\t类型\t金额\n2026-12-14\t申购\t320000.00" },
{ "op": "table.bind", "table": "$2", "dataset": "$3" },
{ "op": "float.config", "node": "$1", "placement": "center", "mask": true,
  "closeOnMask": true, "closeOnEsc": true, "topmost": false, "animation": "scale" },
{ "op": "link.add", "node": "<页面按钮叶子id>", "action": "float.open", "float": { "nodeId": "$1" } },
{ "op": "link.add", "node": "<浮窗内关闭按钮叶子id>", "action": "float.close", "float": { "nodeId": "$1" } }
```

`preset.insert` 的 `frame` 接受**画板或浮窗根**，此时 `at` 相对容器左上角；放进浮窗的表格仍走 `dataset.import → table.bind`，不要手拼单元格。

### 13.2 `FloatSpec` 字段

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `defaultOpen` | `false` | 首屏隐藏；**不要改用 `visible:false`**（那样编辑态也看不见，用户放不进表格） |
| `placement` | `center` | `center/top/bottom/left/right/custom`；`custom` 用节点自身 x/y |
| `offset` | `{x:0,y:0}` | 定位后的像素微调 |
| `mask` / `maskColor` / `maskOpacity` | `true` / `#141A26` / `0.45` | 遮罩 |
| `closeOnMask` / `closeOnEsc` | `true` / `true` | 点遮罩 / Esc 关闭 |
| `zIndex` / `topmost` | `1000` / `false` | 置顶抬到 9999；遮罩用 `zIndex-1` |
| `animation` / `duration` | `scale` / `240` | `none/fade/scale/slide-up/slide-right` |
| `lockScroll` | `true` | 打开时锁背景滚动（页面模式：锁 window 滚动） |
| `exclusiveGroup` | `''` | 同组互斥：打开一个自动关掉同组其它 |
| `closeButtonId` | `''` | 预设自动认领子层「关闭按钮底」；真正关闭仍靠连线 |

**定位基准（第十六轮补充）**：网页页面（`page.mode==="page"`）里，`placement` 不是 `custom` 的浮窗与遮罩按**当前视口**定位（`position:fixed`）：`center` 永远在屏幕正中，`top/bottom/left/right` 距视口 24px，页面滚动时浮窗一直悬浮；窗口 resize 时重算；浮窗比视口还大时贴左上留 16px 并允许浮窗内部滚动。`custom` 与设备画板、`openmodal` 仍按画板坐标。

**编辑（编辑器）**：双击浮窗容器 / 动态面板 / 组件即可进入（动态面板进入当前状态）；进入后画图形、插入预设、粘贴都归在该容器内，不再落到画板上；Esc 逐层退出。

### 13.3 约束与自查

- 浮窗根是 group，**连线必须挂它的叶子子层**（如预设里的「关闭按钮底」），不要挂根。
- 默认隐藏只影响运行时；编辑态显示虚线幽灵，仍可选中、拖动、放表格。
- 浮窗内不要另画遮罩层：遮罩由 `mask` 生成，手画的假遮罩会盖住表格。
- `defaultOpen:false` 且没有任何 `float.open/toggle` 指向它时，gate 会给提示（浮窗永远打不开）。
- 导出后逐项点验：按钮打开、表格可见、关闭按钮、遮罩点击、Esc、置顶层级、三种定位不越界。

---

> 一句话：**能用预设就用预设，能用数据绑定就不画静态；改完必须 gate + 看图。**

## 14. 编辑器内 AI 助手（第二十四轮方案 / 桌面端）

- 编辑器右栏「✦ AI」页签里，用户选中对象 / 框选区域 / 切到画板或页面后说一句话：系统把**范围内节点摘要**（不是整份工程）发给你，你只需回一个 JSON：`{"reply":"…","ops":[…]}`（不要 Markdown 包裹）。
- 系统会在**文档副本**上用同一套 `runOps` 预演你的 ops → 算字段级差异 → 跑 `runGate` 体检 → 生成「变更计划」卡；用户点「应用」才写回文档（一条撤销）。预演失败 / 体检阻断时不应用并显示原因。
- 首版开放范围：表格（`table.theme/option/column/coladd/coldel/move/autofit/bind`、`dataset.import`）、按钮与表单控件（`control.set/control.batch`）、文字图元（`text.set` / `node.*`）、画板页面（`frame.*`）、`preset.insert`。不要用 `link.*`、不要改已有数据集单元格。
- 提示词与上下文构造见 `src/model/aiAssistant.ts`（`buildAiSystemPrompt` / `buildScopeContext`），解析与计划见 `src/model/aiPlan.ts`；模型接入在 设置 → AI 服务（OpenAI 兼容）。

## 15. 第二十五轮（原型复盘）：显隐 / 表格 / 控件 / 容器滚动 新口径

1. **级联显隐（R1）**：`show / hide / toggle` 的 `targetNode` 现在可以是**组根**或**面板根**：
   - 组根 → 运行时作用到整棵子树的叶子（控件根、表格 / 列表 / 面板 只算它自己）；
   - 面板根 → 整块显隐（`display:none` 该面板）；
   - 控件根也可以被显隐。**新写的原型不要再把一个显隐拆成几十个叶子步骤**（V4 的 854 步是旧写法）。
2. **控件参与显隐（R2）**：控件根带 `data-nid`，`show` 一个控件组就会把整个控件（含原生输入框）一起显隐。
3. **控件层级（R3）**：控件覆盖层按层序插在自己子树之后，普通层遮罩（画在控件之后）能压住它；遮罩不再需要裁半屏。
4. **表格自带翻页 + 排序（R6）**：`table.option {"pager": true}`（表格绑定数据集、`pageSize > 0`、数据超过一页才生效）。导出后表格下方出现「‹ 1 2 3 › 共 N 条」，点表头按该列排序（升序 → 降序 → 重排取消）。**不再需要手画 18 颗分页按钮**，也不需要 `frame.clone` 做第 2 页。
5. **表格行上下文（R7）**：行内 `table.actions` 的连线执行 `settext` 时，`{{字段key}}` / `{{字段标签}}` 优先取**当前行**的值（取不到再退回变量）。例如删除确认弹窗文案写 `确认删除「{{产品中文简称}}」？` 即可随行变化。
6. **下拉多选 + 可搜索（R8）**：`control.set {multiple: true}`（选中值逗号分隔存进 `value`）、`{filterable: true}`（展开层顶部带搜索框，全选只作用于过滤后可见项）、`{selectAll: false}`（第三十二轮：不要展开层顶部的「全选」行，只留纯复选列表）。导出为自绘展开层（外点 / Esc 关闭）。
7. **容器独立滚动（R9）**：普通 `group` 可设 `scroll: "x"|"y"|"both"`（导出成带 `overflow:auto` 的滚动盒子，子层坐标相对容器原点；控件 / 面板 / 浮窗 / 列表 / 表格 有自己的滚动设置，不适用）。画布上可用状态栏「展开滚动区」看全溢出内容（仅视图，R10）。
8. **整理与体检**：编辑器状态栏「整理与体检」可一键清理悬空引用（R15）、清伪母版（R11）、重名图层编号（R14）、近似色审计（R16）、孤儿数据集清单（R17）；另有批量替换文案 / 色值 / 字号 / 圆角（R12）、隐藏层幽灵显示（R13）。
9. **CLI**：`asoard fix <file.as> --prune` 一次性清理悬空引用（主线坏掉的整条删、后续步骤坏掉只删那一步）；`--dry` 只看不改。
10. **gate**：新增 `datasets`（warn）——数据集没有任何表格 / 列表引用时提示。

## 16. 组件样式表（主题联动，第二十六轮）

- `.as` 内置 `componentStyles`（StyleDef[]：id/name/category/origin/sourceKey/slots），离线自包含；节点用 `styleId` **显式引用**一条同分类样式，`presetId` 用于识别插入的来源预设。
- 分类由 `resolveStyleCategory(node)` 决定（优先级：显式 styleCat > table > control.kind > presetId > 基础图元 type）。按钮 8 种预设共享 `button` 分类；输入/下拉/开关/步进/评分/滑条/单选/复选各占一个分类；预设与基础图元（rect/ellipse/line/text/image/frame）都有独立分类。
- 样式槽位（slots）：`box{fill,strokeColor,strokeWidth,radius,h}`、`text{color,fontSize,fontWeight}`、`state{hoverFill,selectedFill,disabledFill,…}`；表格用 `surface/header/row/divider/padding/pager`；其它预设按语义槽位（trackOn/trackOff/knob、tabs、nav、dialog 等）。颜色字段可写 `#RRGGBB` 或 `{令牌名}`。
- 下拉只列同分类样式；修改样式条目 = 改所有引用组件（一条撤销）；不想跟其它一致时 `style.create {node}` 新建同分类「样式N」并自动切绑；手改子图层不会自动脱钩，需要 `style.unbind`。
- 删除有引用的样式必须显式 `onReferenced:"rebind"`（改绑同类样式）或 `"unbind"`（解绑保留外观）。
- 表格绑定样式后外观写 `model.styleTheme`，内置 `table.theme` 让位；列级颜色、状态规则色、操作列颜色保持保护不被洗掉。
- 平台批量：`style.importTemplate {template:{name,version,tokens,styles}}` 导入平台样式模板并写 `doc.platform`；平台模式下 `preset.insert` 按推荐默认样式自动绑定（按钮→seed.btn.N、输入框→seed.input.1、表格→seed.table.1）。`style.migrate` 可按外观指纹给旧文件自动补绑。
- 门禁新增：`style-ref-missing`（阻断）、`style-cat-mismatch`（阻断）、`style-orphan`（提示）。

## 17. 组件自适应宽度 / 高度（第二十七轮）

- `SceneNode.sizing` 是唯一规范字段：`{ autoW?, autoH?, maxW?, maxH? }`，缺省 = 固定尺寸，旧文档零迁移；`text.autoH` 与按钮 `control.widthMode="auto"` 作为旧值只读兼容。
- 所有组件均可设置：文本、按钮、单行输入/带字段名输入、下拉/日期/数字、多行文本域、单选/复选、开关/步进/评分/滑条、表格。纯形状/图片没有可度量文字，开关禁用并说明原因。
- `autoW` 开启后按内容计算宽度；单行组件不换行。文本节点单行模式导出为 `white-space: pre`；输入框/按钮/表格单元格保持 `nowrap`。文本若同时设置 `maxW` 且内容超宽，按 `maxW` 封顶并允许折行（此时 autoH 按折行高度计算）。
- 各组件口径：按钮 = 图标 + 间距 + 文字 + 2×padX；带字段名输入 = 标签宽 + labelGap + 输入框内容宽（标签起点不动，只扩底框与根右边界）；表格 = 表头/全数据/状态圆点/操作动作 + 2×padX（复用 `autoFitWidthsFor`）。
- 样式表只负责外观，`sizing` 属于组件实例：修改样式字号 / 内边距 / 字重后，所有开启自适应的引用组件批量重算（一条历史）；只改颜色 / 圆角不触发几何变化。
- 手动拖拽对应边会关闭该轴自适应并恢复为可编辑固定值；关闭自适应恢复开启前的固定尺寸（`prevW/prevH`）；只改自身尺寸，不重排同级节点。
- 表格 `autoW` 开启后单元格保持单行、列宽按内容重算，表格根宽 = 列宽之和；导出时若超过容器宽度，表格内部横向滚动（锁定列继续生效），不偷偷换行。`autoH` 按最大字号行高撑行高。
- 预设分层默认：组件库新插入的按钮（含主要/次按钮等）与单行输入框（`input` / `input-row`）默认开启 `sizing.autoW`；文本、表格、下拉等默认关闭，按需在右栏或通过 `node.autosize` 开启。
- CLI/MCP：`node.autosize { node, autoW?, autoH?, maxW?, maxH? }`；`text.set` 也接受 `autoW/autoH`。返回 `data.w/data.h/data.sizing`。旧 `control.set {widthMode:"auto"}` 等价于 `autoW:true`。

## 18. 语义查找 / 批量改 / 差异 / 命名（第二十九～三十一轮）

这一节是给「改既有工程」用的：找得到、改得動、驗得了。生成新文档时也照 §0 铁律 11 的命名约定来。

### 18.1 按语义找：`asoard find` / `asr_find`

```bash
asoard find <file.as> --text 创设备案 --type text --frame n_5a4x2qmfxu --limit 20
asoard find <file.as> --namePrefix G.dlg.            # 某个区块的全部节点
asoard find <file.as> --has float                    # 所有浮窗
asoard find <file.as> --has control                  # 所有控件
asoard find <file.as> --style cs_544two              # 绑了某条样式的节点
asoard node <file.as> n_gv_genYg                     # 单节点全貌
```

- 过滤键（都可组合，AND）：`--text`（文案包含）/ `--name`（名字包含）/ `--namePrefix` / `--type`（逗号分隔）/ `--style`（styleId 或样式名，`none`=未绑定）/ `--has`（`control` / `table` / `float` / `panel` / `list` / `bind` / `link`）/ `--frame`（限定某个画板 / 浮窗 / 面板子树）/ `--visible false` / `--hidden` / `--id` / `--limit`（缺省 50，`0` = 全部）。
- **命中一律带祖先路径**（`文件生成 / G.dlg.genPick / genYg 筛选 · 创设备案文件编号 / 字段标签`）：全文件 83 个「字段标签」也能靠路径唯一指认。
- `asoard node <id 或唯一名字>`（MCP：`asr_find {action:"node", id}`）给全貌：解析后样式（`style {id,name,category}`）、`control` / `table`（列定义摘要）/ `float`（归一后的完整 FloatSpec）/ `panel`（状态清单与当前态）/ `list` / `bind` / `sizing`、`linksOut`（本节点出发的连线，人读摘要）与 `linksIn`（被哪些连线点名）、`chain`（父链）、`children` + `childrenIds`、`subtree`（子树节点数）。
- **动态面板**：每个状态本身是一个 group（在面板的 `children` 里），`find` 的路径里天然带状态名；不会只查「当前状态」而漏掉隐藏状态里的节点。`--has panel` 可先找面板根。
- **浮窗**：`--has float` 列全部浮窗根（含 `defaultOpen` / `placement` 摘要）；浮窗内部图层照常是它的子树。

### 18.2 `inspect` 的变化（不再静默截断）

- 子节点**默认全部**展开（旧版取前 40 个、表格子树直接看不到一半）；`--limit N` 才截断，截断时节点上带 `more: N` 告诉你还差几个。
- `--depth` 放宽到 0–12；`--all` 等于 12。`depth` 到顶还没展开的容器带 `kids: N`（子节点总数）。
- 文案给全文（旧版只给 40 字）；`NodeBrief` 多了摘要字段：`fill`（hex / `linear`）、`styleId`、`fontSize`、`control`（`input:产品代码`）、`table`（`5 列 × 3 行 · 数据集`）、`float`、`panel`、`list`、`hidden`、`locked`。
- 顶层新增 `loose`（不在任何画板子树里的游离节点：导出不渲染）与**全量** `problems`（不再只给前 8 条）：悬空连线 / 失效跳转 / `parentId` 与 `children` 不一致 / 游离节点 / 悬空子引用。`outline` 另给 `floats` / `panels` / `hidden` 三个计数。
- **第三十一轮**：`--node <id>` 以任意节点为根看子树（浮窗根 / 面板 / 表格…）；`--brief` 只留 id / type / name / 文案 / 摘要 / 显隐（不带 x/y/w/h/fill/styleId/fontSize，约 −70%）。看一个 204 节点的弹框：`asoard inspect f.as --node n_gv_genYg --depth 4 --brief`（≈13 KB，而 `--frame` 拉整帧要 53 KB）。`--frame` 不存在的报错改为 `E_NOT_FOUND` 并附候选画板 id。

### 18.3 按条件批量改：`node.restyle` / `node.batchUpdate`（O4）

```json
{ "op": "node.restyle", "filter": { "frame": "n_5a4x2qmfxu", "namePrefix": "G.dlg.", "type": "group" },
  "to": { "styleId": "cs_list_input" }, "dryRun": true }
{ "op": "node.batchUpdate", "filter": { "frame": "n_5a4x7xfnfm", "type": "text", "name": "字段标签" },
  "patch": { "text": { "color": "#606266" } }, "dryRun": true }
```

- `filter` 与 `asoard find` 同语义（`frame` / `type` / `text` / `name` / `namePrefix` / `style` / `has` / `visible` / `id` / `limit`），**至少要给一个条件**。
- `node.restyle`：给 `to.styleId`（或 `styleName`）就整批套样式（同分类才套得上，`data.styled` 能看出套上了几个）；`to` 里也可直接写外观字段（`fill` / `stroke` / `radius` / `shadow` / `opacity` / `visible` / `locked` / `text`）。
- `node.batchUpdate`：只改外观/显隐锁定（同上字段）；**`text` 是合并语义**（只改给的字段，不必给齐 `TextStyle`）。
- `dryRun: true` 先返回命中数与 20 条样例（id / 名字 / 路径），**不落盘**；确认后再去掉 dryRun 执行。整批一条撤销。

### 18.4 语义 diff：`asoard diff 旧.as 新.as`（O5）

- 按**祖先路径**列：新增 / 删除 / 改动的节点（逐个字段 `from → to`：坐标、文案、样式色、字号、`styleId`、`parentId`、`children` 数量…）、连线的增删改、数据集（行列数）、样式表条目、以及顶层（页面结构 / 起始帧 / 变量 / 令牌）。
- 自检时用它代替手写脚本逐字段比对：`asoard diff a.as.bak a.as --limit 60`；机器可读 `--json`。
- **第三十一轮**：`asoard diff <新.as> --against last` 直接与最近一份留档（`.asoard/snapshots/`）比；`--against <旧.as|快照.json>` 也行——快照 `.json` 不再被扩展名拦下。MCP 对应 `asr_diff {against:"last"}`。

### 18.5 文件治理：`asoard fix`

| 用法 | 作用 |
| --- | --- |
| `asoard fix <file> --prune` | 清悬空引用（主链路坏掉整条删、后续步骤坏掉只删那一步） |
| `asoard fix <file> --repair` | 把 `parentId` 对齐到 `children`（以 `children` 为准）；`parentId` 指向不存在的节点则清空；**同时清掉悬空的子引用**（children 里指向已删节点的 id）。没东西可修时不写盘、不留档 |
| `asoard fix <file> --drop-loose` | 删掉不在任何画板子树里的游离节点（同时清掉指向它们的连线）。**先 `--dry` 看清单** |
| `asoard fix <file> --dry` | 只报告将修多少，不写盘 |
| `asoard fix <file> --repack` | 不改语义，只按当前落盘口径（紧凑 + 默认值不落盘）重写一遍；给被旧版 / 桌面端存肿的文件瘦身（V5 950 KB → 580 KB） |

交付前固定跑一次 `--prune`（`--repair` / `--drop-loose` 在接手别人的工程时用，修完看一次 `inspect` 的 `problems` 应为空）。

### 18.6 命名约定（新节点一律遵守）

- 新节点名 = `<区块前缀>.<用途>`。前缀：`L.` 列表页 / `D.` 详情页 / `G.` 生成页 / `X.` 公共；层级再写：`side.` 侧栏、`top.` 顶栏、`filter.` 筛选、`btn.` 按钮、`dlg.` 弹窗（浮窗根）、`toast.` 提示、`pager.` 分页。
- 预设 / 控件内部子层沿用预设自己的名字（`字段标签`、`输入框底`、`按钮底`…）——**不要**给这些重名层改名，它们是预设契约的一部分；找它们时靠 `--frame` + 路径。
- 不允许「新建一个裸名 `字段标签` 塞进页面」这种写法；要新图元就带前缀（`G.filter.label_xxx`）。
- 老工程不改名（`find` 靠路径就能定位）。

### 18.7 多态验图：`asoard shot --states`（O9）

```bash
asoard export demo.as --html out/demo.html --start <第二/三帧 id>      # 看弹框时把起始帧指到它所在的那一帧
asoard shot out/demo.html --png states.png --w 1440 --h 900 --scale 1 --cols 3 \
  --states "初始,G.btn.generate,G.btn.groupMgr,选产品=G.btn.generate+G.genYg 全选"
```

- 逗号分隔每个态；每个态**重新载入页面**后按 `+` 拆开的步骤依次点一下（按 节点 id / 图层名 `data-nname` / 节点文本 / CSS 选择器；点之前若目标下有可点层会自动点内层）。
- 可选 `label=步骤` 给态起名。输出一张对比图（每格上方是标签）。
- 截图窗口会被系统夹到屏幕尺寸（大画板只能截到顶部一块）：**要看全屏细节就单态 `shot` 或 `export --png`**，`--states` 用于「一眼看全几个交互态」。
- 导出加 `--start <帧 id>` 可指定从哪一帧开始（不用改文档的 `startFrameId`）。

### 18.8 第三十一轮新增：起手更快、改完能确认

| 命令 / 行为 | 说明 |
| --- | --- |
| `asoard map <file.as> [--json]` | 一屏的工程地图：帧 / 浮窗 / 面板 / 表格 / 数据集 / 控件分型 / 连线分动作（id + 名字 + 路径，≈3 KB）。改前第一眼看它，代替 outline + 多次 find |
| `asoard inspect <file> --node <id> [--depth] [--brief]` | 任意容器子树（见 §18.2） |
| `asoard diff <file> --against last` | 与最近一份留档比（见 §18.4） |
| `asoard guide --short` · MCP `asr://guide/short` | 短版规范：§0 铁律 + §1 工作流 + §10 交付清单（全文 1/5） |
| `asoard ops <名字或前缀>` | 只看某一类 op（如 `asoard ops table`、`asoard ops node.update`） |
| op 必填校验 | 字段名写错不再报「节点不存在：(空)」：直接返回 `E_ARGS · node.update 缺少必填参数 node（收到未知字段 id）`，并给「你是不是想写 node」与示例 |
| 自动工作区 | 不给 `--workspace` 时，文件参数在别的目录就自动把工作区切过去（向上找 `.asoard` / `AGENTS.md`），stderr 提示一行 |
| 紧凑落盘 | 节点 ≥ 200 的工程（App 与 CLI 同一判定 `shouldWriteCompact`）一律写紧凑单行 JSON（950 KB → 580 KB）；小工程沿用现有缩进。旧文件用 `asoard fix <file> --repack` 立刻瘦身（语义不变） |
| 门禁 | `asoard export --gate` 有阻断项时退出码 2（与 `asoard gate` 一致）；`gate` 共 14 项（§10） |

- 性能：`find` 全量（1,612 条）从 7.8 s → < 0.5 s，`diff` 507 处改动 6.95 s → < 0.6 s（树索引建一次透传，不再每个命中重建一次）。
- `.as` 的 JSON Schema（`asr://schema/doc`）已对齐现状：`SceneNode.required` 只留 id/type/name/parentId/x/y/w/h（默认值不落盘），`TextStyle` 只要求 `content`，连线 `transition` 可省（有默认）。旧文件校验 11,733 错 → 0。
