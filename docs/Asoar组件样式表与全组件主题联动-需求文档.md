# Asoar 内置组件样式表与全组件主题联动 — 需求文档（PRD）

- 版本：v1.0（评审稿）｜日期：2026-12-23｜状态：待用户确认（确认前不改源码、不改 .as）
- 配套材料：《Asoar内置样式表-界面效果图.html》（6 张已确认交互效果图）
- 核查依据：Asoar 源码与 CLN产品档案V4.as 实测数据

## 1 背景、目标与范围

### 1.1 需求背景与现状问题

Asoar 目前需要支撑某个平台后续上百个独立原型文件的产出。以 CLN产品档案V4.as（2026年12月22日版本）为例，实测包含 3 个页面、3 个画板、1703 个图层节点、164 个表单/按钮控件（其中按钮 60 个、输入框 96 个、复选框 8 个）以及 3 张数据表格。60 个按钮中全部依赖 btnBase 局部样式，仅填充色就有 7 种取值；整个文档 styleId、isComponent 字段的引用计数为 0，componentStyles 字段缺省。

Asoar 现有代码中已经有 componentStyles（组件样式库）和节点上的 styleId 字段，但现有实现并不能满足平台级样式统一管理。核查源码后确认以下四个根因问题：

**表1 现有机制与目标之间的差距**

| 现状机制 | 当前实现（源码依据） | 造成的问题 |
| --- | --- | --- |
| styleId 只是标签 | SceneNode.styleId 注释写明“只作为显示归属标记”；手动改填充/圆角时 clearStyleTag 直接删掉 styleId（store.ts 的 applyPatch）。 | 改一次局部颜色就脱钩，样式归属不持久，改样式也无法可靠联动。 |
| 套用即物化，且是扁平补丁 | StylePatch 只有 fill/stroke/radius/shadow/textColor/fontSize 共 6 个字段；applyComponentStyle 把补丁涂到整棵子树。 | 表格曾因套 Primary 按钮样式被压成“23 个图层一块蓝板”（tableThemes.ts 注释记载）。组件结构不同，不能一刀切。 |
| 按钮外观受 variant/size/btnBase 多重控制 | buttonLookOf 依次看 variant 调色板、btnBase 覆盖、尺寸档、disabled/selected 状态；exporter 选中态还硬编码了 #3E6BE0。 | 按钮外观入口不唯一，存在两套色值互相覆盖。 |
| 预设来源没有写进 .as | presets.ts 中 PresetComponent.id 注释明确写“不写进文档”；物化后只得到普通 group + rect + text 图层。 | 非控件类预设（遮罩层、热区、标签页、分页器等）存盘后无法识别属于哪类组件，也就无法安全恢复对应类型的样式属性。 |
| 跨文件只有导入导出取值包 | .asr-theme.json 只在桌面样式面板有导入导出，CLI 与 MCP 均没有主题/样式表绑定操作；applyThemePack 只改令牌和样式库，不重刷已有节点。 | 几十到上百个独立 .as 文件无法统一升级；不同平台之间缺少隔离边界。 |

本轮用户已查看并确认《Asoar内置样式表-界面效果图.html》中的 6 张效果图，同时补充三条硬性要求：第一，所有组件都应该有「样式」选项并接入样式表，不只限于按钮；第二，表格等复杂组件要专门设计；第三，后续有样式表之后，上百个组件都要能兼容，而且每类组件的样式属性并不相同。本需求文档即为软件改造的唯一确认依据。

### 1.2 需求目标

1. 在 .as 文件内建立完整、自包含的“内置样式表”：每个样式条目只保存某一类组件的外观参数，存于 doc.componentStyles 中；不依赖任何外部链接或运行时网络请求。
2. 实现“引用为真源 + 同步物化”联动：组件根节点绑定 styleId；修改样式表中的某条样式后，所有引用该样式的组件在普通页面、其它画板、浮窗/弹窗状态下同步更新，一次修改对应一次撤销（Ctrl+Z 全部还原）。
3. 全组件覆盖：覆盖左栏组件库全部 54 个预设、10 种表单/按钮控件（ControlKind）、7 种基础图元以及表格控件，让每一个组件在右栏属性面板都有「样式」下拉与「新建样式」入口。
4. 按组件类型提供专属样式属性：按钮管按钮的颜色/圆角/高度/状态色，表格管表头/行底/斑马纹/分割线/边框/字号等槽位参数；每类组件只看到适合自己的样式列表，不能把按钮样式套到表格上。
5. 建立清晰的差异化与平台化机制：单个组件想脱离原款式时，通过「新建样式」（默认命名样式3）显式换绑；上百个独立 .as 可通过平台样式模板初始化样式种子、按平台标识批量升级样式表条目，多平台之间互不串刷。

### 1.3 已确认的设计原则（效果图结论固化）

- 显式绑定：组件归属哪条样式，明确记录在组件根节点的 styleId 上，并在右栏顶部「样式」卡中显示。
- 不搞隐式覆盖（styleOverrides）：用户不同意“手动改一次按钮属性就偷偷记局部覆盖、仍挂着原样式名”的做法。想跟现有样式不一样，就点「新建样式」生成样式3，并把当前按钮切到样式3。
- 外观与实例分离：样式表只管外观参数；按钮文案（label）、字段名（name）、占位文案、校验规则、数据绑定、交互连线、位置尺寸排版等属于组件实例本身，不进样式表。
- 下拉按类型隔离：按钮的样式下拉只列按钮样式（样式1、样式2、样式3…）；输入框下拉只列输入框样式；表格下拉只列表格样式。不同类型的样式各自都可以叫“样式1”，通过内部唯一 id 区分。
- 旧外观入口不打架：按钮绑定样式表后，原「样式变体 / 尺寸」收进折叠的「兼容（高级）」分区；表格绑定样式表样式后，原「表格主题」下拉显示由当前样式接管，解绑后可重新选择。

### 1.4 非目标（明确不做的事）

**表2 本期明确不做的内容**

| 不做项 | 原因说明 |
| --- | --- |
| 外部在线样式表服务 / 运行时外链 CSS | 原型文件必须离线自包含；导出单个 HTML 后发给同事或客户，双击打开外观也必须完全一致。 |
| 样式表接管业务内容与数据 | 不把表格数据、状态列匹配规则中的业务状态值、列宽列序、列锁定、交互连线放入样式表。 |
| 隐式覆盖记录表 | 不引入按组件存 override 字段的复杂机制，保持“绑了哪条样式就长哪条样式的样子”这一直觉。 |
| 为旧 .as 自动强制改外观 | 存量文件打开后默认保持原视觉；只有用户主动执行“提取样式并绑定”向导或手动选样式，才发生外观变化。 |
| 把普通逻辑分组 group 当视觉样式载体 | 纯空壳分组没有自身底色；其内部各子组件分别拥有自己的样式。 |

## 2 术语与三层模型

### 2.1 核心术语

**表3 核心术语定义**

| 术语 | 英文/字段名 | 定义 |
| --- | --- | --- |
| 设计令牌 | doc.styles（DEFAULT_STYLE_TOKENS） | 全局最底层的色板与尺寸基准，现有 24 个令牌（品牌色、文字色、背景色、表格角色色、圆角、字号、阴影）。 |
| 样式分类 | category（如 button、input、table） | 一组结构与样式槽位完全兼容的组件类别。右栏「样式」下拉按 category 过滤；新建样式的序号也在当前 category 内独立计算。 |
| 样式条目 | StyleDef（存于 doc.componentStyles） | 一条命名的样式记录，包含 id、name、category 和按槽位组织的属性集合 slots。 |
| 槽位 | slot（如 box、text、header、row、divider） | 组件内承担特定视觉角色的部位。样式只写入声明过的槽位，不碰未声明的图层，也不改文字内容。 |
| 样式分类注册表 | StyleCategorySpec（新增模块） | 代码中描述每个 category 的匹配规则、槽位结构定义、样式表单配置、外观提取器（extract）和外观写回器（apply）的注册中心。 |
| 平台样式模板 | Platform Style Template | 某个平台的标准样式表种子（含 platform.id、名称、版本号及一组 StyleDef），用于新建文件初始化或跨文件批量升级样式表条目。 |
| 平台稳定键 | sourceKey（如 otc.btn.1） | 来自平台模板的样式条目的固定标识。样式条目在文件内被重命名后 sourceKey 不变，用于跨文件匹配升级；用户在本地新建的样式 sourceKey 为空。 |

### 2.2 三层关系：令牌 → 样式条目 → 组件实例

为避免“改全局色”和“改某条样式”互相打架，模型分为三层，自上而下的传导规则固定：

**表4 三层样式关系与传导规则**

| 层级 | 内容示例 | 修改后影响谁 | 不影响谁 |
| --- | --- | --- | --- |
| 第 1 层：全局令牌 | brand = #2D87F8；radiusControl = 4 | 样式条目中以“令牌引用”方式引用了该令牌的颜色/圆角字段；跟随令牌的表格角色等。 | 样式条目里写死了固定色值（如 #2D87F8）的字段。 |
| 第 2 层：样式条目 | 样式1（按钮 category）：box.fill=#2D87F8、box.radius=4、text.color=#FFFFFF | 当前 .as 内所有 styleId 指向「样式1」的按钮，跨全部页面与浮窗同步更新。 | 绑定「样式2」「样式3」的按钮，以及未绑定样式的按钮。 |
| 第 3 层：组件实例 | A按钮：styleId=cs_01，label="提交需求"，x=120, y=240，widthMode=auto | 只影响当前组件自己的文案、位置、宽高模式、字段名、交互和数据绑定。 | 同样绑定「样式1」的其它按钮完全不受实例属性变化影响。 |

关于颜色引用令牌与固定色值的规则：样式条目的颜色类字段支持两种值形态——固定色值（如 "#2D87F8"）或令牌引用（如 { "token": "brand" }）。为了让“新建样式3”行为可预期，用户在文件里新建或另存样式时，默认把当前外观取值为固定色值/数字写入副本（所见即所得，不会因为后来改了全局品牌色而意外串色）；内置平台种子样式默认可使用令牌引用，方便一键换平台主题色。右栏样式属性编辑器中提供小图标按钮，可切换某字段是“固定值”还是“引用令牌”。

### 2.3 为什么按钮 8 种预设可以共用一个样式分类，而表格必须独立

按钮族中的主要按钮、次要按钮、文字按钮、危险按钮、图标按钮、带图标按钮、分段按钮、页码按钮，底层都是“按钮底框（矩形）+ 按钮文字（可选图标字符）”结构，外观属性集合一致（底色、文字色、描边、圆角、高度、字号、字重，以及分段/页码会用到的选中态配色）。因此它们共享 category = button，下拉互相可以选样式1、样式2、样式3。

如果担心下拉里按钮样式太多不好找，样式条目可以有一个仅用于展示的子分组标签（groupTag，例如“实心按钮 / 文字与图标 / 分段页码”），在下拉里分组标题展示，但不限制跨组选择。表格则拥有表头、数据行、分割线、斑马纹等完全不同的槽位结构，必须单独归入 category = table，绝不出现在按钮的下拉里。

## 3 数据结构与 .as 文件存储设计

### 3.1 组件根节点字段与样式分类推导顺序

一个组件绑定样式，样式引用写在它的“组件根节点”上（如按钮 group 根、控件根、表格根、预设 group 根、基础图元本身）。样式分类 category 不单独冗余存在根节点上（除特殊手动指定外），而是由统一函数 resolveStyleCategory(node) 按以下优先级计算，避免以后改类型时出现标签与实际结构不一致：

**表5 resolveStyleCategory(node) 推导优先级（从高到低）**

| 顺序 | 判断条件 | 得出的 category |
| --- | --- | --- |
| 1 | 节点带有手动指定的 styleCat 字段（仅用于普通容器自定义归类，UI 默认不写） | 使用 node.styleCat 值 |
| 2 | 节点带 node.table（结构化表格模型） | table |
| 3 | 节点带 node.control.kind（10 种控件根） | button / input / select / switch / stepper / rating / slider / radio / checkbox（直接等于 control.kind；textarea 控件或 inputType=textarea 归入 input） |
| 4 | 节点带新增的 node.presetId（预设来源 id），在 PRESET_CATEGORY_MAP 中命中 | 按映射表得出（如 mask→mask、hotspot→hotspot、tabs→tabs、chart-bar→chart、btn-* 兜底→button） |
| 5 | 基础图元 type 为 rect / ellipse / line / text / image / frame | shape-rect / shape-ellipse / shape-line / shape-text / shape-image / shape-frame |
| 6 | 其它无 table、无 control、无 presetId 的普通 group | 不作为独立样式载体（不显示样式属性编辑，提示“普通分组容器，内部组件各自有样式”） |

关键点：insertPreset（store.ts 物化预设处）必须为所有从组件库插入的根节点写入 presetId（例如 "btn-primary"、"mask"、"tabs"）。这解决了源码中“PresetComponent.id 不写进文档”的缺口；即便某些预设插入后自动转为 control 根，也有第 3 条规则优先兜底。复制粘贴、跨文件复制节点时 presetId 与 styleId 一并复制；若复制目标文件样式表中没有该 styleId，则先保留物化外观并在粘贴后提示“源样式表缺少该样式，可选择导入或换绑本文件样式”，同时 gate 报告未解析引用（见 4.8）。

### 3.2 样式条目 StyleDef 结构（存于 doc.componentStyles）

新样式条目用 slots（槽位表）替代旧的单一 patch 结构。每个槽位对应一个属性字典；样式条目允许只写部分槽位或部分属性——凡是没有写进样式条目的槽位或属性，组件保持自己的当前值不动。这一“部分字段生效”规则让样式可以只统一颜色、不强制改高度。

**代码示例 1 按钮样式条目与输入框样式条目（示意 JSON）**

```json
[
  {
    "id": "cs_btn_01",
    "name": "样式1",
    "category": "button",
    "version": 1,
    "origin": "template",
    "sourceKey": "otc.btn.1",
    "groupTag": "实心按钮",
    "slots": {
      "box":   { "fill": "#2D87F8", "strokeColor": "#2D87F8", "strokeWidth": 0, "radius": 4, "h": 34 },
      "text":  { "color": "#FFFFFF", "fontSize": 13, "fontWeight": 600 },
      "icon":  { "color": "#FFFFFF" },
      "state": { "hoverFill": "#1F73E6", "selectedFill": "#1F73E6", "selectedColor": "#FFFFFF", "disabledFill": "#B9D8FD", "disabledColor": "#FFFFFF" }
    }
  },
  {
    "id": "cs_in_01",
    "name": "样式1",
    "category": "input",
    "version": 1,
    "origin": "local",
    "sourceKey": null,
    "slots": {
      "box":     { "fill": "#FFFFFF", "strokeColor": "#DCDFE6", "strokeWidth": 1, "radius": 2, "h": 32 },
      "text":    { "color": "#303133", "fontSize": 12, "fontWeight": 400 },
      "placeholder": { "color": "#A8ABB2", "fontSize": 12 },
      "label":   { "color": "#606266", "fontSize": 12 },
      "required":{ "color": "#E5484D" },
      "disabled":{ "fill": "#F5F7FA", "color": "#909399" }
    }
  }
]
```

**表6 StyleDef 字段说明**

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| id | string | 是 | 全局唯一（如 cs_ + 随机/递增串），跨 category 也不能重复。重命名、改 groupTag 都不变。 |
| name | string | 是 | 展示名称。按钮下拉里默认就是“样式1、样式2…”；用户可改为“主蓝实心”等。允许同分类下重名（列表同时显示预览色块与引用数）。 |
| category | string | 是 | 对应样式分类（button、table、tabs 等）。绑定校验与下拉过滤的唯一依据。 |
| version | number | 是 | 样式条目结构版本，初版固定 1，便于以后加槽位字段时兼容旧文件。 |
| origin | "template" \| "local" | 是 | template 表示来自平台样式模板（跨文件同步候选）；local 表示在文件内本地新建（跨文件升级绝不覆盖）。 |
| sourceKey | string \| null | 否 | 模板内稳定业务键（如 otc.btn.1）。本地新建为 null；模板样式改名后仍按 sourceKey 与平台新版本比对。 |
| groupTag | string | 否 | 下拉中的展示分组标签，仅作视觉分组，不影响可选范围。 |
| slots | Record<string, Record<string, Value>> | 是 | 槽位名 → 字段名 → 值。颜色字段值可为 "#RRGGBB" 或 { "token": "令牌id" }；数值为 px 或字号数字。 |

### 3.3 与现有字段和存储机制的兼容规则

**表7 旧字段与旧文档兼容规则**

| 现有项 | 兼容与升级规则 |
| --- | --- |
| 旧 doc.componentStyles（含 patch 字段） | 读取文档时执行纯内存迁移：patch.fill → slots.box.fill，patch.stroke.color/width → slots.box.strokeColor/strokeWidth，patch.radius → slots.box.radius，patch.textColor → slots.text.color，patch.fontSize → slots.text.fontSize；category 默认取 group 为表格以外则推断为 button，保存文档时写回新结构。旧 .as 打开后视觉零变化。 |
| clearStyleTag 隐式脱钩 | 移除 applyPatch 中改视觉字段时自动清除 styleId 的旧逻辑。节点 styleId 一经绑定就保持，只有用户显式“切换样式”“解除绑定”或删除样式并选择解绑时才会改变。 |
| 按钮 variant / size / pill / btnBase | 当按钮绑定了 category=button 的样式后，由样式表槽位接管底色、描边、文字色、字号、字重、圆角与高度；btnBase 中被样式覆盖的字段不再反向覆盖样式。variant、size 保留并收进折叠的「兼容（高级）」区，仅对未绑定样式的按钮直接生效。pill（胶囊开关）保留为实例开关，开启时实例圆角显示为全圆角。 |
| 按钮 disabled / readonly 与 hover / loading | disabled（禁用）与 readonly（只读）优先使用样式表中对应状态槽位的颜色（如 slots.disabled.fill/color）；若样式未定义该槽位，沿用控件现有默认禁用色，不强制变蓝。hover/pressed/focus 等导出运行时状态色：在样式条目 state 槽位中定义，未定义时沿用变体默认派生。exporter 中硬编码的选中态 #3E6BE0 改为读取样式 state.selectedFill（无样式时回退令牌 brand）。 |
| 表格 table.themeId（8 套内置表格主题） | table.themeId 表示基础取值模板；当表格绑定 category=table 的样式条目时，由样式条目覆盖对应槽位，表格主题下拉显示“由样式表：样式X 接管”并禁用。解绑样式后恢复可选 8 套主题（调用现有 setTableTheme）。提供“把当前表格主题另存为表格样式”按钮。 |
| 新增顶层可选字段 doc.platform | 结构为 { "id": "otc-ops", "name": "OTC运营平台", "templateVersion": "1.0.0" }，可选。必须同步加入 history.ts 的 DocSnap 接口、snapshotDoc() 深拷贝快照以及撤销恢复分支（该文件采用显式列字段快照，漏加会导致撤销后 platform 字段丢失或快照不含新字段）。同时核查 componentStyles、styles 也在快照内。 |
| schemaVersion 与文件编解码 | projectFile.ts 顶层编码保留附加字段，schemaVersion 继续使用 "1.0.0"，向后兼容旧版本 Asoar 打开时忽略未知字段。写回统一走 writeDoc（UTF-8 无 BOM、LF、2 空格缩进、保留快照机制）。 |
| 预览与导出 HTML | 样式同步直接写回节点视觉属性（fill、stroke、radius、shadow、opacity、text.color/size/weight 等）以及 TableModel 对应字段。exporter 读取到的仍是具体字面量，因此画布、预览、导出 HTML 三端一致；导出前在 exporter 入口对所有已绑 styleId 的根执行一次纯幂等的 ensureStyleApplied（防止历史文件存了 styleId 但子节点后来被外部脚本改过而没同步），不生成外部 CSS 引用。 |

## 4 通用交互规则（所有组件统一心智）

### 4.1 右栏「样式」卡与按钮属性区布局

选中任意可样式化组件根时，右栏最顶部显示「样式」卡（升级现有 StyleRow 所在位置，Inspector.tsx 第 268 行附近），下方是该组件原有的实例属性面板。样式卡固定包含以下部分（对应已确认的效果图 01）：

1. 标题行：左侧「样式」+ 当前分类徽标（如 按钮 / 输入框 / 表格 / 标签页），右侧「管理样式表」链接入口。
2. 主操作行：左侧为「样式下拉」（色块预览 + 当前样式名或“选择样式（未绑定）” + 下拉箭头），右侧常驻蓝字描边按钮「＋ 新建样式」。
3. 下拉浮层：分组标题“XX样式（只列同类）” → 各样式条目（色块缩略预览、样式名称、右侧“N 处引用”灰标、当前项打勾）→ 底部固定操作区「＋ 新建样式…」和「管理 / 导入 / 导出」。鼠标悬停在样式项上时，画布仅对当前选中的组件做悬停预览，移开立即还原（与现有 StyleRow 交互一致）。
4. 引用信息行：显示“本文档共 N 个XX组件使用此样式”，右侧「高亮引用」链接；点击后画布中所有引用该样式的组件加绿色高亮描边、其它组件变淡。
5. 当前样式属性编辑区：浅蓝底卡片，标题为「编辑「样式1」的样式」+ 徽标「改这里 = 改样式表」。内部根据该 category 的属性表单定义（StyleCategorySpec.form）动态渲染控件，例如按钮显示填充色、文字色、圆角滑杆、高度、字号、描边宽度、折叠的“状态与图标色”；表格显示表头底/表头字色/正文字色/斑马纹/分割线色/外框圆角等分组折叠项。
6. 底部说明条：蓝色提示框写明“修改这里会直接修改样式表里的「样式1」，同步更新 N 个引用组件。只想改当前这一个？点上方「＋ 新建样式」。”
7. 右栏底部常驻「管理样式」入口保留不变。未选中组件时，右栏提供「打开样式表」入口，方便直接进入管理面板新建样式或导入平台模板。

### 4.2 改样式属性与手改组件属性的规则

严格区分“在改样式表”和“在改实例属性”，消除歧义：

**表8 修改行为与生效范围对照表**

| 用户操作 | 修改对象 | 对引用原样式其它组件的影响 | 界面反馈 |
| --- | --- | --- | --- |
| 在右栏「样式」卡的样式属性编辑区改颜色、圆角、字号等 | 修改样式表中的当前样式条目（StyleDef.slots） | 有影响：所有绑定该样式的组件同步更新 | 蓝条实时显示“正在修改「样式X」· 影响 N 个组件”；操作合并为一步历史。 |
| 点击「＋ 新建样式」生成样式3 后，再改颜色/圆角 | 修改新建的「样式3」条目 | 只影响挂样式3 的组件；原样式1、样式2 不变 | 右栏样式名下拉已自动切为「样式3」，引用数变为本次应用的数量。 |
| 在下方实例属性区改「按钮文字 / 字段名 / 占位文案 / 宽度模式 / 位置尺寸」 | 只改当前选中组件实例（text.content、control.label/name/placeholder、x/y/w 等） | 无影响 | 界面明确标注“实例本身，不进样式表”。 |
| 选中已绑定样式的组件根，用顶部浮动工具条直接改填充色/描边/圆角 | 默认转发写入当前样式表条目的对应字段（与在样式卡里改等价） | 有影响：同步更新 N 个引用组件 | 弹出轻提示“已更新样式「样式1」（N 处联动），可 Ctrl+Z 撤销”，防止用户误以为只改了单个。 |
| 双击/钻取组选中某个子图层（如表格里某一个单元格文字），直接改它的颜色或字色 | 只改该子图层节点自身属性；根节点的 styleId 保留不变 | 暂时不影响其它组件，也不清空根 styleId；但当根样式表再次被修改同步或用户点「重新应用样式」时，属于受管槽位的子图层会被样式定义重新覆盖 | 子图层右栏顶部显示黄色提示条：“该图层属于已绑样式「样式1」的受管部件，修改样式表时会被同步覆盖”，并提供按钮[编辑样式1]、[选中整个组件]、[解除整个组件的样式绑定]。 |
| 点击「解除样式绑定（保留当前外观）」（放在样式下拉或右键菜单次要位置） | 删除组件根 styleId；由于当前外观已物化在节点属性中，不重写任何视觉值 | 无影响 | 外观一像素不跳变；组件变为“独立外观（未绑定）”，以后改样式表不再跟随。 |

### 4.3 「新建样式」完整规则（生成样式3）

- 默认命名：按当前组件的 category 扫描已有样式名称，取最小未占用的正整数 N 组成「样式N」。当按钮分类已有样式1、样式2 时，新建默认就是「样式3」。若样式2 被删但样式1、样式3 还在，最小未占用策略会建议「样式2」；为减少困惑，实际实现建议取 max(已有序号最大值 + 1, 最小空号) 中的“最大序号 + 1”——只要建过样式3，下一次就建议样式4，不回填空号。请用户在决策点确认序号规则（推荐：最大序号 + 1）。
- 初始外观：默认完整复制当前样式条目的全部 slots；若当前组件未绑定样式，则通过该 category 的 extract(root) 从当前组件各槽位图层抽取实际外观作为初始 slots。
- 新建弹窗字段（效果图 02）：样式名称输入框（默认填好「样式3」，光标全选文字方便直接改）；初始外观来源单选（沿用当前组件外观 / 复制另一个已有样式下拉）；应用范围（默认“当前选中的同类组件 N 个”，多选时显示实际勾选组件列表）；蓝色说明框明确“其余仍使用「样式1」的 X 个组件保持不变”。
- 执行结果：在 doc.componentStyles 中新增一条 origin=local、sourceKey=null 的样式，把当前选中的目标组件 styleId 全部指向新 id，在一个 store.run 事务内完成；关闭弹窗后右栏自动显示新样式名称，方便用户紧接着改颜色/圆角。
- 快捷无弹窗模式：在「＋ 新建样式」旁的小箭头菜单中提供「立即新建并应用（不弹窗，默认名样式N）」，满足熟练用户一键操作。

### 4.4 重命名、复制、删除保护与解绑

**表9 样式表维护操作规则**

| 操作 | 规则 |
| --- | --- |
| 重命名 | 只改 StyleDef.name，所有组件靠 styleId 引用完全不受影响。同步更新下拉、右栏标题、画布标签、管理列表。 |
| 复制样式 / 另存副本 | 复制当前样式全部 slots 生成新 id，名称默认取当前分类最大序号+1 的「样式N」并自动在管理列表中选中；不自动改绑任何组件（用户可点“应用到选中”）。 |
| 删除样式（引用数 = 0） | 简单确认即可删除，不影响任何组件。 |
| 删除样式（引用数 > 0） | 必须弹出保护对话框，显示正在使用的组件数量与缩略列表，给出两个互斥选项且必须选一个后才能点确认：（A，默认）「将这部分组件改用其它同类样式」+ 同类样式下拉选择目标样式；（B）「解除样式绑定，保留当前外观」——把当前样式最新解析结果先写回这些组件的节点属性，再删除 styleId，最后删除样式条目。不提供静默清空选项。 |
| 样式分类迁移（手动修改 category） | UI 不允许直接把 button 类样式改成 table 类。导入外部样式 JSON 时若发现引用了它但 category 不符，导入向导要求用户选择映射到目标文件中的哪条同类样式。 |

### 4.5 左侧组件库、放置模式与样式绑定

用户截图显示左栏组件库包含 54 张预设卡片。这些卡片与样式表按以下方式联动（对应效果图 04 及本轮“所有组件都有样式”要求）：

- 预设默认样式映射表：为每个预设配置一个可选的 defaultStyleKey（指向内置种子的 sourceKey，如主要按钮→样式1（sourceKey: seed.btn.1）、次要按钮→样式2（sourceKey: seed.btn.2）、危险按钮→危险按钮样式种子、数据表格→表格样式1）。
- 插入时绑定规则：当样式表中存在该预设对应 category 且带推荐标记（或 sourceKey 匹配）的样式条目时，新插入的组件自动绑定该样式，使其一落地就带平台风格；若用户已在「放置模式」横幅里手动改选了其它样式，则优先使用用户当次选择的样式。
- 放置模式横幅：选择「按钮 → 指定样式2 放置」等放置方式后，画布顶部显示悬浮条“正在放置：XX → 绑定「样式2」｜点击画板放置 · Esc 退出”。在横幅里可直接切换本次要绑的样式（下拉只列该 category 样式）。
- 组件库卡片预览开关：在组件库面板顶部增加开关「按本文件样式表预览」（建议默认开启）。开启后，左栏主要按钮、次要按钮、标签、分页等卡片的缩略外观随本文件内置样式表实时渲染（例如文件里样式1 是青绿色，主要按钮卡也显示青绿色），而不是继续展示写死的 #3E6BE0。若样式表无对应样式，卡片显示预设原始色。
- 开关关闭或老文档无样式时：插入预设按原始预设外观物化，且不写 styleId（保持完全自由编辑），用户随时可在右栏给它选一条样式。

### 4.6 多选、撤销与性能要求

- 多选同类组件：选中多个 category 相同的组件时，右栏显示统一的「样式」卡，显示“已选 N 个按钮（当前：样式1 / 混合）”。切换下拉一次给全部 N 个换绑；点「新建样式」把全部 N 个应用为新样式3（弹窗中可改选只应用到其中一部分）。
- 多选跨类型组件：当多选里包含不同 category 时，样式下拉禁用并提示“请先框选同一类型的组件（当前混选了按钮和输入框）”，防止误把一种属性写进另一类组件。
- 一次事务、一步撤销：任何修改样式条目、新建样式、重命名、删除迁移引用、批量换绑，都必须包裹在一次 store.run 中。Ctrl+Z 一次同时恢复样式表定义和全部受影响组件的节点属性。
- 同步只写属性不重建子树：同步样式时只更新受管槽位对应图层的视觉属性（fill、stroke、radius、shadow、opacity、text 样式字段）以及 TableModel 对应字段，绝不重建子树、绝不改变 children 顺序（避免残影盖住文字或表格）、绝不触碰 x/y 坐标（除非高度字段变化触发控件文字垂直居中或表格重排）。
- 性能目标：单个 .as 内 300～500 个绑定组件时，修改一条常用样式（如改按钮圆角或表头底色）触发画布同步完成的响应时间目标小于 150ms（在 U7-255H 机型实测验收）。对于高度/行高/内边距这类影响几何的参数，只重排受影响的那类组件，不引起全画布重排。

### 4.7 门禁检查（runGate）与异常兜底

**表10 新增样式表相关门禁规则**

| 检查项 code | 级别 | 触发条件 | 系统行为 |
| --- | --- | --- | --- |
| style-ref-missing | 阻断 error | 组件根 styleId 指向的 id 在当前 .as 的 componentStyles 中不存在（如跨文件粘贴未带样式定义）。 | 组件显示当前已物化的字面量外观（不出现空白或黑块）；gate 报错并列出节点 id 与名称，提供“从当前外观自动补建样式并绑定”一键修复。 |
| style-cat-mismatch | 阻断 error | 组件解析出的 category 与其 styleId 对应样式的 category 不一致（如按钮指向了表格样式）。 | 保留节点当前外观并阻断导出前门禁，提示重新选择同类样式。 |
| style-orphan | 警告 warn（不阻断） | 某条 StyleDef 的引用数为 0。 | 样式表管理面板提供“清理未使用样式”按钮，可一键安全删除。 |

## 5 全组件覆盖与各类组件专属样式属性

### 5.1 Asoar 组件资产全景盘点

Asoar 当前的“组件”来自四个层面：7 种基础图元类型（NodeType）、10 种结构化控件（ControlKind）、左栏组件库中的 54 个预设（PresetComponent，分布在 5 个面板分组里），以及挂在画板上的 frame。本节将 54 个预设全部归入明确的样式分类，保证截图里看到的以及没截到的组件全部有「样式」选项。

![图1 用户提供的 Asoar 左侧组件库截图（图片来源：用户在本次需求沟通中提供，用于界定全组件覆盖范围）](./assets/style-prd-component-library.png)

*图1 用户提供的 Asoar 左侧组件库截图（图片来源：用户在本次需求沟通中提供，用于界定全组件覆盖范围）*

图1 中展示的是组件库上半部分（8 种按钮卡、图片占位、数据表格、遮罩层、热区、输入框、行内输入框、行内下拉、下拉框等）。下面按组件库的实际分组与预设 id 列出全部 54 个预设的归类结果（id 依据 presets.ts 的 PRESETS 数组核对，无遗漏）。

**表11 组件库全部 54 个预设与样式分类映射表**

| 组件库分组 | 预设名称与 id（全部列出） | 数量 | 归入样式分类 category（下拉只列该类） |
| --- | --- | --- | --- |
| 基础 | 主要按钮 btn-primary、次要按钮 btn-secondary、文字按钮 btn-text、危险按钮 btn-danger、图标按钮 btn-icon、带图标按钮 btn-with-icon、分段按钮 btn-seg、页码按钮 btn-page | 8 | button（按钮样式；下拉里都是 样式1、样式2…） |
| 基础 | 图片占位 image-placeholder | 1 | preset-image（图片占位样式） |
| 基础 | 数据表格 table | 1 | table（表格样式，独立大槽位结构） |
| 基础 | 遮罩层 mask | 1 | preset-mask（遮罩样式） |
| 基础 | 热区 hotspot | 1 | preset-hotspot（热区样式） |
| 信息录入 | 输入框 input、行内输入框 input-row | 2 | input（输入框样式，含多行 textarea） |
| 信息录入 | 下拉框 select、行内下拉 select-row | 2 | select（下拉选择样式） |
| 信息录入 | 单选组 radio、行内单选 radio-row | 2 | radio（单选组样式） |
| 信息录入 | 复选组 checkbox、行内复选 checkbox-row | 2 | checkbox（复选组样式） |
| 信息录入 | 开关 switch、行内开关 switch-row | 2 | switch（开关样式） |
| 信息录入 | 数字步进 stepper、行内数字步进 stepper-row | 2 | stepper（步进器样式） |
| 信息录入 | 星级评分 rating、行内星级评分 rating-row | 2 | rating（评分样式） |
| 信息录入 | 滑动条 slider、行内滑动条 slider-row | 2 | slider（滑动条样式） |
| 导航菜单 | 顶部导航栏 nav-top、侧边导航栏 nav-side、下拉菜单 dropdown-menu、树形组件 tree、面包屑 breadcrumb、标签页 tabs、分页器 pagination | 7 | 各自独立分类：nav-top、nav-side、menu、tree、breadcrumb、tabs、pagination（也可以给用户建“导航栏底色”等样式） |
| 信息展示 | 气泡提示 tooltip、头像 avatar、标签 tag | 3 | 各自分类：tooltip、avatar、tag |
| 信息展示 | 柱状图 chart-bar、条形图 chart-hbar、折线图 chart-line、组合图 chart-combo、环形图 chart-donut、雷达图 chart-radar | 6 | 统一归入 chart（图表样式，含标题/轴线/主色/辅色槽位；组件没有对应图层时自动跳过该槽位） |
| 移动模板 | 全局提示-默认 toast-default、成功 toast-success、警告 toast-warning、危险 toast-danger | 4 | toast（全局提示样式；可将 4 种语义预置为同一 category 下的样式1/2/3/4） |
| 移动模板 | 弹窗-单按钮 dialog-single、弹窗-双按钮 dialog-double | 2 | dialog（静态弹窗样式，管弹窗底/标题/正文/主次按钮槽位） |
| 移动模板 | 浮窗容器 float-window | 1 | float（浮窗容器样式） |
| 移动模板 | 消息列表 list-message、设置列表 list-settings、宫格导航 grid-nav | 3 | 各自分类：list-message、list-settings、grid-nav（或 list-message 与 list-settings 归为 list-item 共用条目样式，见注） |

注：列表类预设（list-message、list-settings）如果子图层命名都是标题/副标题/右侧箭头结构，建议统一归入 list-item（列表条目样式），让“主标题色/副标题色/分割线色”在两种列表间通用；宫格导航结构不同，单列 grid-nav。开发实施时以各自的图层结构相似度最终核定，但必须在预设映射表中写死，不靠 group.name 中文名模糊匹配。

### 5.2 表单与按钮控件（10 种 ControlKind）专属样式属性

每个控件在右栏「样式」卡里的属性编辑区，只显示下表声明的槽位与字段；实例本身的业务行为参数放在下方原有属性面板中，不进样式表。对于“行内版”预设（如 input-row、switch-row），如果组件具有 labelNodeId / requiredNodeId / arrowNodeId，则对应槽位生效；普通无行内标签的版本没有这些图层，对应槽位自动跳过、不报错。

**表12 10 种控件样式槽位与实例字段对照表**

| 控件 category | 适用组件 | 样式表槽位（外观字段） | 不进样式表的实例字段 |
| --- | --- | --- | --- |
| button（按钮） | button 控件、8 种按钮预设 | box：填充 fill、描边色 strokeColor、描边宽 strokeWidth、圆角 radius、高度 h、左右内边距 padX；text：文字色 color、字号 fontSize、字重 fontWeight、字体 fontFamily；icon：图标字符颜色 iconColor；state：悬停底色 hoverFill、悬停字色 hoverColor、选中底色 selectedFill（分段/页码用）、选中字色 selectedColor、禁用底色 disabledFill、禁用字色 disabledColor。 | 按钮文字 label、图标字符 icon、图标位置 iconPos、是否纯图标 iconOnly、宽度模式 widthMode（固定/随文字/撑满）、是否禁用 disabled、是否加载中 loading、位置 x/y、固定宽度 w、交互连线、胶囊开关 pill。 |
| input（输入框） | input、textarea（多行）、input-row 预设 | box：底框 fill、描边色 strokeColor、描边宽 strokeWidth、圆角 radius、高度 h；text：输入文字色 color、字号 fontSize、字重 fontWeight；placeholder：占位文字色 color、字号 fontSize；label：左侧标签文字色 color、字号 fontSize（无 labelNodeId 跳过）；required：必填星号颜色 color；error：校验失败描边色 strokeColor 与错误提示色 color（可选槽位）；disabled：只读/禁用底 fill 与文字色 color。 | 字段名 name、输入类型 inputType、占位内容 placeholder 文本、初值 value、必填 required、只读 readonly、禁用 disabled、长度与正则校验、错误提示文案、联动规则 onChange、labelGap 标签间距。 |
| select（下拉框） | select、select-row 预设 | box：选择框底 fill、描边 strokeColor/strokeWidth、圆角 radius、高度 h；text：选中值字色 color、字号 fontSize；placeholder：未选时占位字色 color；arrow：右侧下拉箭头颜色 color；label：行内标签字色/字号；disabled：禁用底与字色。 | 字段名 name、选项列表 options、当前值 value、占位文案、必填与校验、交互联动。 |
| switch（开关） | switch、switch-row 预设 | trackOn：开启状态轨道底色 fill、圆角 radius；trackOff：关闭状态轨道底色 fill、圆角 radius；knob：圆形滑块底色 fill、直径 size；text：旁边开关文字色 color、字号 fontSize；onOffLabel：开/关状态文案（onLabel 显示在框内时）字色。 | 开关当前值、onLabel/offLabel 文案内容、字段名、禁用态、是否行内排列、label 文案。 |
| stepper（数字步进） | stepper、stepper-row 预设 | box：外框底色 fill、描边 strokeColor/strokeWidth、圆角 radius、高度 h；text：中间数值文字色 color、字号 fontSize；btn：加减按钮底色 fill 与符号字色 color；divider：加减分隔线颜色 color。 | 最小/最大值、步长 step、小数位 decimals、当前值、字段名、标签文案。 |
| slider（滑动条） | slider、slider-row 预设 | track：底轨道颜色 fill、轨道高度 h、圆角 radius；progress：已选进度条颜色 fill；knob：滑块圆点颜色 fill、直径 size、描边色 strokeColor；value：数值提示文字色 color、字号 fontSize。 | 最小/最大值、步长、当前值、是否显示数值 showValue、字段名。 |
| rating（星级评分） | rating、rating-row 预设 | starOn：激活星星颜色 fill/color、尺寸 size；starOff：未激活星星颜色；score：分数文字颜色 color、字号 fontSize。 | 当前分数 value、最大值、分数文案是否显示。 |
| radio（单选组） | radio、radio-row 预设 | ring：未选中外圈描边色 strokeColor、圈径 size、线宽 strokeWidth；dot：选中内点颜色 fill；label：常规选项文字色 color、字号 fontSize；selectedLabel：选中项文字色 color（可选，缺省与常规一致）。 | 选项列表 options（文案与值）、当前选中值、排列方向 direction（横向/纵向）、选项间距、字段名。 |
| checkbox（复选组） | checkbox、checkbox-row 预设 | box：未选中框体底色 fill、描边色 strokeColor/strokeWidth、方框圆角 radius、边长 size；boxChecked：选中框底色 fill 与描边色；check：对勾颜色 color；label：选项文字色/字号；selectedLabel：选中项文字色。 | 选项列表 options、勾选了哪些值 value、排列方向、字段名。 |

注意：radio / checkbox 的“选项排列方向 direction”和“选项间距”是排版布局属性，不纳入样式默认同步；如果用户确实想把组件间距也做成统一样式（如横向紧凑间距 12px），可在样式属性面板的高级折叠区勾选“同步选项间距”，默认不勾选。

### 5.3 数据表格（table）专项样式设计

#### 5.3.1 表格为什么不能用普通扁平样式

Asoar 源码 tableThemes.ts 开头明确记录过一次教训：早期给表格套用扁平 StylePatch 时，补丁不知道谁是表头、谁是数据行、谁是一条分割线，结果把整张表格压成了一块蓝色色块。所以表格样式必须采用“角色槽位”设计，直接对应 TableModel 和 tableThemes.ts 已有的角色结构，只写视觉属性，不碰表格结构与业务数据。

#### 5.3.2 表格样式的属性分组（在样式卡里分折叠面板显示）

**表13 表格样式条目（category = table）的槽位与字段定义**

| 折叠面板组（槽位名） | 包含字段 | 写入目标（TableModel 与图层） |
| --- | --- | --- |
| 容器与外框（surface） | fill 容器底色、radius 外框圆角、strokeColor 外框描边色、strokeWidth 外框线宽、shadow 阴影档位 | 写入 table.surface 对应底色块的 fill/radius/stroke/shadow，以及 TableModel 外层容器描边。 |
| 表头（header） | fill 表头底色（可为透明）、color 表头文字色、fontSize 表头字号、fontWeight 表头字重、letterSpacing 字间距、height 表头行高（可选同步项，默认开启） | 写入 table.headerFill 底块 fill 及表头文字 text 节点颜色/字号/字重/字间距；同步 table.headerFontSize；开启高度同步时写入表头行高并重排。 |
| 数据行与斑马纹（row） | fill 数据行默认底色（可透明）、altFill 斑马纹隔行底色（可空）、zebra 是否启用斑马纹（可选开关）、color 正文默认字色、fontSize 正文字号、fontWeight 字重 | 写入 table.rowFills 各数据行底色块与数据单元格 text 样式；同步 table.zebra、table.fontSize。行高 rowh 默认不强制改，也可在高级里勾选。 |
| 分割线（divider） | show 是否显示分割线、color 分割线颜色、width 线宽、inset 左右内缩 px（0 为通栏） | 写入 table.rules 分割线节点的 fill/stroke 与宽度/内缩坐标，不删除节点。 |
| 内边距与行高（padding，高级折叠，默认部分勾选） | padX 单元格左右内边距、rowh 数据行高 | 仅当用户勾选了“同步内边距/行高”时才写入 TableModel.padding 或 rowh 并调用 layoutTable 重算位置，保持文字不溢出。默认 padX 勾选、rowh 不勾选（保留不同业务表的行高需求）。 |
| 导出分页条（pager，样式槽位） | color 普通页码文字色、activeFill 当前页码按钮底色、activeColor 当前页码文字色、borderColor 页码按钮边框色、radius 圆角 | 作用于 table.pager 为 true 且导出渲染分页栏时的按钮外观（写入模型或导出参数，保证预览与导出一致）。分页开关 pager 本身属于表格实例设置，不由样式强行打开。 |
| 默认操作链接色（actionDefault） | actionColor 默认操作链接颜色（如 #2D87F8）、hoverColor 悬停色、dangerColor 危险动作色 | 只作为新建设置操作列、或单元格/动作未指定 color 时的默认来源；默认不覆盖 TableAction 中已显式写好的 color。 |

#### 5.3.3 表格颜色优先级与“永不破坏”清单（强保护规则）

用户此前明确要求 Asoar 兼容数据表格彩色文字与特殊操作。因此表格样式绝不能像按钮扁平补丁那样把文字全刷成一个颜色。表格绑定了样式表后，颜色与样式的优先级和实例保护清单如下：

**表14 表格字段保护规则**

| 优先级 / 类别 | 字段或规则 | 绑定表格样式后的处理原则 |
| --- | --- | --- |
| 第 1 优先：业务语义色（默认绝对保护） | 列上配置的 TableStatusRule（rules[].color、dot、bold，即状态列彩色文字与圆点规则）；TableAction 中显式配置的 actions[].color（如“删除”为红色、“查看”为蓝色） | 样式表默认绝不覆盖它们。改表格样式的“正文颜色”只改普通文字，不会把“已完成绿、待确认橙、删除红”刷没。 |
| 第 1 优先：列级显式定制 | TableColumn.color（列级文字色）、col.bg（整列底色）、col.bold（整列加粗） | 用户在右栏列设置里显式设过的列颜色/底色优先于样式表默认色；样式表只改“未做列级覆盖”的单元格。 |
| 可选强覆盖开关 | 样式属性编辑器里的开关「强制把样式字色应用到所有列（含列级颜色）」 | 默认关闭。只有用户主动打开并在确认框中二次确认后，才把样式 color 同步到列默认，但仍不改动状态规则 rules 与操作动作颜色。 |
| 永远不进样式表的表格数据与结构字段 | cells 内 text.content 文案、datasetId 数据集绑定、fieldMap 字段映射、pageSize / pageIndex 分页数据参数、cols[].w 列宽、cols[].align 对齐、cols[].format 格式类型（text/status/action/amount/date）、cols[].lock 锁定列、amount 千分位小数位、dateFormat 日期格式、状态匹配规则 values、交互连线 linkId | 任何情况下都不由样式表写入或清空。切换、新建或修改表格样式不会改一列数据、不动列顺序与锁定列。 |
| 排序、筛选、粘贴 Excel、加行加列后 | 表格通过 dataset.import、加行/加列或粘贴扩充了数据行 | 表格重排函数 layoutTable / 重新应用数据（tableApply）完成后，必须自动执行一次当前表格样式同步（reapplyTableStyle），保证新长出来的行底色块、分割线、文字默认色立即继承当前表格样式，不会出现“前几行是平台色、新粘贴行变默认蓝”的情况。 |

与现有 8 套表格主题（tableThemes.ts）的关系：用户可以把现有某套主题（如“财务对账”“紧凑数据表”）作为起点，点击“另存为表格样式”生成一条 category=table 的 StyleDef（把 theme.surface/header/row/divider/padding 转成 slots），绑定到当前表格并自动推广到其它同需求表格。之后修改这条表格样式的表头色或圆角，所有引用它的表格一起变。

### 5.4 非控件类预设组件的专属样式属性

下表覆盖基础与信息展示、导航、移动模板中所有没有 control.kind 的预设。这些组件物化后是 group + rect/line/text 子图层，靠新写入根节点的 presetId 识别所属 category。每个 category 的 apply 函数只通过“图层名称前缀/角色名 + 节点类型”匹配受管子图层（例如分页器只匹配 `页码N底`、`页码N`、上一页/下一页底），绝不向整个 group 递归涂色。

**表15 非控件预设样式分类与槽位字段表**

| category | 对应预设 id | 样式槽位与属性 | 槽位对应的子图层/属性落点 |
| --- | --- | --- | --- |
| preset-image（图片占位） | image-placeholder | box：底色 fill、描边色 strokeColor、描边宽 strokeWidth、圆角 radius；icon：山形图标线色 color、线宽 width；text：提示文字色 color、字号 fontSize。 | 名称为“占位底”的 rect、“山形”折线 line、以及占位说明 text。 |
| preset-mask（遮罩层） | mask | box：遮罩颜色 color 与不透明度 opacityPercent（0～100%，内部合成 8 位 hex 或节点 opacity）、圆角 radius；text：说明文字颜色（默认白半透明，可隐藏）。 | “遮罩底” rect 的 fill/opacity/radius；“遮罩说明” text。说明文字显隐作为实例属性保留。 |
| preset-hotspot（热区） | hotspot | box：热区底色 fill（可带透明度）、描边色 strokeColor、描边宽 strokeWidth、圆角 radius；text：热区文字颜色 color、字号 fontSize、字重 fontWeight。 | “热区底” rect 与“热区文字” text。 |
| nav-top（顶部导航） | nav-top | bar：导航底色 fill、圆角 radius；title：标题文字色/字号/字重；back：返回箭头颜色/字号；action：右侧操作文字色/字号/字重；line：底部分割线颜色（含是否显示）。 | “导航底” rect、“标题”、“返回”、“右侧操作” text、“底部分割线” line。 |
| nav-side（侧边导航） | nav-side | bar：侧栏底色 fill、圆角 radius、阴影 shadow；logoBox / logoText：Logo 底色与文字色字号；product：产品名字色字号；item：常规菜单文字色/字号、圆点颜色；itemActive：选中菜单底 fill/radius、选中文字色 color、选中圆点色。 | “侧栏底”、“Logo 底”、“Logo 字”、“产品名”以及 `菜单N底`、`菜单N点`、`菜单N文字`（按是否为首项激活或当前已有激活样式区分普通与选中态；重排时保留 active 标记）。 |
| menu（下拉菜单） | dropdown-menu | panel：菜单底色 fill、圆角 radius、阴影 shadow；item：普通项文字色/字号；itemHover：高亮项底色 fill、圆角 radius、文字色/字重。 | “菜单底” rect、`菜单N底`、`菜单N文字`（预设有高亮项的图层作为高亮样式落点）。 |
| tree（树形组件） | tree | box：树容器底 fill、描边色/宽、圆角；parent：父节点文字色/字号/字重；child：子节点文字色/字号。 | “树底” rect、`父节点*` 与 `子节点*` text。层级缩进属于布局不进样式。 |
| breadcrumb（面包屑） | breadcrumb | link：上级路径文字色 color、字号 fontSize；sep：分隔符颜色；current：末级当前页文字色、字重。 | `第一级/第二级` 等链接 text、`分隔*` text、最后一个非分隔路径 text（按图层名称顺序识别）。 |
| tabs（标签页） | tabs | line：底部分割线颜色/高度；tab：未选中页签字色/字号/字重；tabActive：选中页签字色/字重；indicator：选中下划线颜色 fill、高度 h、圆角 radius。 | `页签N` text（首项或当前选中项为 tabActive 落点）、`页签N下划线` rect、“底部分割线” rect。 |
| pagination（分页器） | pagination | page：常规页码底 fill、描边色 strokeColor、圆角 radius、宽高 size、页码字色；pageActive：当前页码底 fill、页码字色 color、字重；navBtn：上一页/下一页按钮底色与箭头颜色。 | `页码N底`、`页码N`（排除当前选中页后套常规）、“上一页底/下一页底”与“上一页/下一页” text。 |
| tooltip（气泡提示） | tooltip | box：气泡底色 fill（支持不透明度）、圆角 radius、阴影 shadow；text：文字色 color、字号 fontSize、行高 lineHeight。 | “气泡底” rect 与“提示文字” text。 |
| avatar（头像） | avatar | circle：头像底色 fill；text：首字颜色 color、字号 fontSize、字重 fontWeight。 | “头像底” ellipse 与“头像字” text。头像外框尺寸属于实例大小。 |
| tag（标签） | tag | box：标签底色 fill（可写固定色或引用色板）、描边色 strokeColor/宽（可选）、圆角 radius（胶囊时可设大值或 pill）；text：标签文字色 color、字号 fontSize、字重 fontWeight。 | “标签底” rect 与“标签文字” text。用户可建多条 tag 样式（样式1 蓝、样式2 绿、样式3 橙）对应业务状态。 |
| chart（图表样式） | chart-bar、chart-hbar、chart-line、chart-combo、chart-donut、chart-radar | title：图表标题色/字号/字重；axis：坐标轴线色与线宽、网格线色；series1：主色（柱/线/进度/圆环主色）；series2：次要柱/轨道浅底色；label：坐标轴与分类标签文字色/字号。 | “图表标题”；`横轴/纵轴` line 与 `网格*` poly；柱状图 `柱1/柱3...`（非高亮柱用 series2 浅蓝或按奇偶取主辅色）、折线 `趋势线/折线`、组合图柱与折线、环形 `圆环` stroke、雷达 `数据面` fill/stroke 等各自存在的图层。不存在的槽位自动跳过，保证 6 种图表共享一条图表样式。 |
| toast（全局提示） | toast-default / success / warning / danger | box：提示底 fill、圆角 radius、描边色/宽、阴影；iconBg：左侧图标圆底 fill；iconGlyph：图标符号颜色；text：提示文案颜色/字号。 | “提示底”、“状态图标底”、“状态图标”、“提示文案”。可预建样式1（默认蓝灰）、样式2（成功绿）、样式3（警告橙）、样式4（危险红）供选择。 |
| dialog（静态弹窗图） | dialog-single / dialog-double | panel：弹窗底 fill、圆角、阴影；title：弹窗标题字色/字号/字重；body：正文字色/字号；btnMain：主按钮底 fill/圆角与文字色；btnSub：取消按钮底 fill/圆角与文字色（单按钮弹窗无 btnSub 图层时跳过）。 | “弹窗底”、“弹窗标题”、“弹窗正文”、“确认按钮/确认文字”、“取消按钮/取消文字”。若弹窗内按钮已替换为独立 button 控件，则内层按钮各自用 button 样式。 |
| float（浮窗容器） | float-window | panel：窗体底色/圆角/阴影；header：标题栏底色与标题文字色/字号；close：关闭按钮文字颜色；mask：浮层遮罩颜色与默认透明度（写入 FloatSpec.maskOpacity 仅当用户勾选同步遮罩参数时）。 | 按浮窗预设内部标题栏/关闭按钮/窗体底角色图层写回。 |
| list-item（列表条目） | list-message、list-settings | rowBg：条目底色；line：条目分割线色；title：主标题字色/字号/字重；sub：副标题/说明字色/字号；meta：右侧时间或箭头颜色。 | 按两个预设内对应的标题/说明/分割线/底色图层角色映射（开发时从两个预设图层名清单固化映射表）。 |
| grid-nav（宫格导航） | grid-nav | cellBg：格子底色/圆角；iconBox：图标底 fill；iconText：图标字色；label：宫格文字色/字号。 | 宫格内卡片底、图标底与文字图层。 |

### 5.5 基础图元的样式选项

用户手动画在画布上的矩形、文字、线条、圆形、图片和画板（frame）同样是原型中量很大的视觉元素（例如 V4 中有 361 个 rect、922 个 text、163 个 line）。给基础图元也加上「样式」下拉，才能彻底统一卡片、分隔线、标题文字的圆角与配色。基础图元绑定的样式写在图元节点自身的 styleId 上。

**表16 基础图元样式分类与字段**

| 基础分类 category | 适用图元 | 样式字段（slots 内容） | 不进样式的实例字段 |
| --- | --- | --- | --- |
| shape-rect（矩形/卡片） | type = rect（含用户手画的卡片底块、色块） | fill 填充色（支持纯色或渐变对象原值/固定色）、strokeColor、strokeWidth、radius 圆角、shadow 阴影、opacity 不透明度。 | x/y/w/h 位置宽高（高度也可选同步但默认不强制改手画卡片高度）、rotation 旋转、locked 锁定。 |
| shape-ellipse（圆形/椭圆） | type = ellipse | fill、strokeColor、strokeWidth、shadow、opacity。 | x/y/w/h、rotation。 |
| shape-line（线条/分割线） | type = line | color 线条颜色（写 stroke.color 或 fill）、width 线宽（stroke.width）、线型（如实线/虚线，若当前 Stroke 支持 dash 则映射）。 | points 折线坐标、x/y 位置与长度方向。 |
| shape-text（文字样式） | type = text | color 文字颜色、fontSize 字号、fontWeight 字重、fontFamily 字体、lineHeight 行高、letterSpacing 字间距。 | content 文字内容、align 对齐方式（避免居中标题被刷成左对齐）、autoH、数据绑定 bind、位置 x/y。 |
| shape-image（图片外观） | type = image | radius 圆角裁剪、strokeColor/strokeWidth 描边、shadow 阴影、opacity 不透明度。 | image.assetId 图片源、fit 填充模式、尺寸与位置。 |
| shape-frame（画板背景） | type = frame 的画板根 | fill 画板背景填充色、shadow（若支持）。 | 画板名称、宽高尺寸、页面归属、设备预览参数。 |

### 5.6 “上百个组件、各不一样”的可扩展机制：StyleCategorySpec 注册表

为了满足“后续上百个组件都兼容、每类样式属性不一样”，代码中不允许在右栏面板里写死一大堆 if (kind === ...) 分支，而是建立一个集中的注册表模块（建议路径 src/model/styleCategories.ts）。每个样式分类注册一个描述对象，由它同时驱动数据、界面与同步：

**代码示例 2 StyleCategorySpec 注册表接口（TypeScript 结构示意）**

```json
export interface StyleCategorySpec {
  category: string;                 // 唯一分类标识，如 'button' | 'table' | 'tabs' ...
  label: string;                    // 界面中文名，如 '按钮样式'、'表格样式'
  group: 'control' | 'table' | 'preset' | 'shape'; // 管理面板一级分组
  match(node: SceneNode): boolean;  // 判断组件根是否属于该分类
  slotFields: SlotFieldSpec[];      // 声明每个槽位支持哪些字段、控件类型(color/number/slider/select/boolean)、默认值、中文标签
  extract(root: SceneNode, doc: AsoarDoc): Record<string, Record<string, any>>; // 从组件当前外观抽取样式 slots
  apply(root: SceneNode, slots: Record<string, Record<string, any>>, doc: AsoarDoc): void; // 只把 slots 写进对应槽位图层，不碰文字内容与坐标
}
```

- 右栏「样式」卡自动生成表单：UI 组件只读取当前组件命中 spec 的 slotFields，自动渲染颜色选择器、圆角数字框、下拉框等，不为每种组件单独写 JSX。所以表格看到的是表头/行/线字段，开关看到的是轨道/滑块字段。
- 全链路自动获得能力：一旦新预设或新组件在注册表登记好 match / extract / apply / slotFields，它就立即自动拥有：右栏样式下拉、新建样式（自动复制外观）、重命名与删除保护、管理面板分组、高亮引用、撤销回退、跨页同步、导出前同步和 gate 检查。
- 新增自定义组件的兼容路径：用户以后自己在画布上手拼了一个“搜索卡片”（矩形底 + 输入框 + 两个按钮），想让它作为整体换肤——有两种已有机制覆盖：第一，卡片底矩形绑定 shape-rect 的卡片样式，内部按钮和输入框分别绑 button 与 input 样式（推荐，粒度最细）；第二，使用 Asoar 原有的主组件/实例（isComponent / instanceOf）机制复用结构，外观引用样式表。两套机制互不冲突。

## 6 样式表管理面板与导入导出

### 6.1 「管理样式表」面板结构（升级现有 StyleManager）

右栏底部「管理样式」入口打开的界面升级为全文档的样式表管理面板（对应效果图 03），布局如下：

- 两级分类筛选：第一级用 4 个 Tab：控件样式 / 表格样式 / 组件与图形样式 / 全部；当选“全部”或“控件样式”时，下方提供二级分类下拉（如 按钮、输入框、下拉框、开关…）与搜索框，避免一次排出三四十个小标签。
- 工具栏：左侧为搜索框与分类筛选；右侧为「＋ 新建当前分类样式」、「导入样式…」和「导出样式表」下拉按钮（支持导出全部样式或只导出当前分类）。
- 样式卡片列表：每张卡片包含实时缩略预览图（按 category 渲染按钮/输入框/表格表头/标签/线条等真实小样）、样式名称与分类徽标（如 [按钮] 样式1）、引用计数“被 N 个组件引用”，以及操作按钮：应用（应用到当前选中组件）、高亮（画布亮绿框定位引用）、改名、复制、删除。
- 点击列表中的某条样式：下方或弹出区域展开它的槽位属性编辑器（与右栏样式卡使用同一套动态表单组件），方便不选中画布组件也能集中编辑样式表。
- 底部批量工具：「清理未使用样式（引用为 0）」按钮（先列出清单让用户勾选确认）；「从选中组件提取新样式」按钮（把当前画布上某个调好了外观的组件抽取成样式条目并回填引用）。

### 6.2 样式表导入与导出

**表17 样式表文件导入导出规则**

| 项目 | 规则说明 |
| --- | --- |
| 导出格式与范围 | 导出为单文件 JSON（建议扩展名 .asr-styles.json，或复用升级后的 .asr-theme.json 格式），内容包含 format: "asr-styles/1"、导出时间、来源平台标识（如有）以及 styles: StyleDef[]。可导出全部或单个 category 子集。 |
| 导入时的冲突处理 | 读取 JSON 后先按 category 分组预览（显示有多少按钮样式、表格样式、图形样式），提供三种冲突处理选项：1. 保留两者（遇到已存在的同名样式，自动生成新 id 并以样式N命名或加“-副本”后缀，默认选项）；2. 按 sourceKey 更新平台来源样式（适合升级来自同一平台的模板样式，仅更新 origin=template 的条目并同步引用组件）；3. 跳过同名样式。 |
| 不兼容样式的拦截 | 导入文件中如果包含当前 Asoar 版本不认识的 category，列出清单并默认跳过（不让它们污染下拉列表）；若某条样式 category 写错导致无法应用到选中组件，界面直接拦截并说明目标分类。 |
| 跨文档复制组件的自动带样式 | 在 Asoar 内把已绑样式的组件从一个 .as 复制到另一个 .as 时，粘贴逻辑检查目标文件是否有同 id 的样式条目：有且内容不同则提示“目标文件已有同名 id 样式”，提供「使用目标文件的同名样式」或「以新 id 粘贴该样式定义」两个选项；无同 id 时自动把该样式定义（连同它引用的令牌色对应固定值）一起写入目标文件样式表，确保粘贴后样式引用不断。 |

## 7 跨上百个 .as 与多平台隔离方案

### 7.1 设计定位：文件内置是真源，平台模板是种子与同步源

每个平台后续可能有几十到上百个独立 .as 文件，同时还存在其他平台的 .as 文件（如 OTC 运营平台、TITANS 平台等）。本方案采用“文件内置样式表自包含 + 平台样式模板种子与升级”的双层结构：

- 单个文件永远自包含：每个 .as 的 doc.componentStyles 存着该文件用到的完整样式定义。即使脱离平台模板目录，单独把文件拷走、用旧机器打开或导出 HTML，外观都一模一样。
- 平台模板负责两件事：第一，在新建 .as 或迁移旧 .as 时，往文件里写入一整套初始样式（初始化种子）；第二，当平台品牌升级（例如平台主色从蓝改为青绿）时，作为权威源批量更新指定文件夹下属于该平台的 .as 内部的对应样式表条目。
- 多平台隔离靠 platform.id 和 sourceKey 前缀：doc.platform.id 标识该文件属于哪个平台；样式条目的 sourceKey（如 otc.btn.1）也携带平台命名空间前缀。批量同步默认只处理 doc.platform.id 与模板 platform.id 完全一致的文件，绝不误刷另一个平台的原型。

### 7.2 新建文件与平台样式模板

- 新建文档对话框（NewDocDialog）增加一项「平台样式模板（初始化样式表）」下拉，选项为：不指定平台（Asoar 默认样式种子）、OTC 运营平台模板、TITANS 平台模板、以及用户从 .asr-styles.json 另存/导入的自定义平台模板。选择后右侧实时预览初始样式表中的按钮、表格、标签配色样张。
- 确认新建后：把所选模板的 StyleDef 列表写入新文档 doc.componentStyles（origin=template、保留 sourceKey），并把 platform 字段写入 doc.platform，同时把内置预设的推荐样式（样式1、样式2 等）按 sourceKey 指向这份样式表里的真实 id。
- 平台模板本身保存在用户可配置的模板目录或 Asoar 模板库目录中，支持从任意一份调好的 .as 中点击「把本文件样式表另存为平台模板」导出（自动生成 platform.id 和按 category 生成的 sourceKey，或让用户编辑模板清单）。

### 7.3 跨文件批量升级（保护本地新建与本地手改）

平台方需要把上百个已有 .as 的样式一起升级时，执行独立的「平台样式批量升级」向导（可在软件菜单或 CLI 命令 asoard style sync 中执行），流程固定为“先预览、再确认、只改样式表、逐文件备份”：

1. 选择来源与范围：选择平台样式模板文件，选择要扫描的文件夹（如 X:\OTC-项目\原型-Asoar\原型输出）。
2. 按平台标识筛选文件：列出扫描到的 .as，默认只勾选 platform.id 与模板一致的文件；未写入 platform.id 的老文件列为“未标定平台”，用户可手动勾选并确认绑定到该平台（写入 doc.platform）。不同 platform.id 的文件默认不勾选且标灰说明原因。
3. 逐条目比对并预览 diff：按 sourceKey 匹配模板样式与文件内样式表条目。对每条不一致的样式列出：样式名（如 样式1）、变化字段（如 box.fill: #2D87F8 → #0E9F8A、box.radius: 4 → 6）、本文件中有多少个按钮正在引用它。
4. 本地改动保护策略（默认开启）：如果某文件里这条平台来源样式在文件内部被人手动改过（与上次从平台同步进来的基线值不同，或用户勾选过“锁定此样式不被平台覆盖”），默认跳过并在预览中标黄“文件内已自定义，已跳过”，提供「仍强制按平台覆盖」勾选项。文件内 origin=local（用户自己新建的样式3 等）永不参与覆盖。
5. 执行与写回：确认后逐文件先保存一份备份（写入该文件原有的快照机制或同目录 .bak 备份副本），然后只更新匹配到的 StyleDef.slots，并通过同一个同步函数刷新文件内所有引用组件的物化外观（含预览/导出一致性处理），最后按 writeDoc 规范写回 UTF-8 LF JSON。

### 7.4 存量大文件（如 CLN产品档案V4.as）迁移向导

对于像 CLN产品档案V4.as 这样已经有 1703 个节点、60 个按钮却完全没有 styleId 的存量原型，不可能让用户手工给 60 个按钮一个个选样式。提供「从当前文件提取样式表并绑定」迁移向导，且遵循“先复制 V3/V4 再改，不动原件”的原则：

1. 复制副本：向导提示先另存副本（例如 CLN产品档案V5-样式表版.as），所有迁移只作用于新文件，绝不覆盖原 V4。
2. 按类型扫描与外观聚类：按钮按当前 buttonLookOf / btnBase 的有效外观（fill、stroke、radius、h、color、fontSize 组合）聚类，外观完全一致的按钮归成一组；输入框按 box 底色/描边/高度/只读态聚类；表格按当前 themeId 与角色外观聚类；文字、卡片 rect 等不强制聚类绑定（避免误伤大量装饰图形），只统计数量。
3. 生成样式表草稿：每一组按钮自动生成默认名称「样式1、样式2、样式3…」（样式名严格叫样式1/2/3，与用户需求一致），每组在向导预览表中显示配色样张、引用按钮数量与典型按钮文案（例如：样式1 · 蓝底白字圆角4 · 13个 · 典型按钮“提交”），用户可以在预览表里直接修改样式名称、合并两组、或取消勾选某组暂不绑定。表格组生成「表格样式1」等（或统一名 样式1 在表格分类下）。
4. 确认执行：点击「确认生成样式表并绑定」后，在一个事务内把新 StyleDef 写入副本的 componentStyles，并把每组组件根的 styleId 指向对应条目；迁移前后的画布截图/视觉属性保持零变化（因为样式就是从当前按钮真实外观抽取出来的）。迁移完成后，用户再去改样式表里的「样式1」，就能立刻带动这批按钮。

## 8 CLI / MCP / AI 生成同步需求

### 8.1 模型逻辑放在 src/model，三端共用

Asoar 有桌面 UI、CLI（asoard run）和 MCP（asr_*）三个操作入口。样式表的创建、修改、绑定、解绑、同步物化逻辑必须全部实现在 src/model/ 的纯模型函数中（不依赖 React 组件或 DOM），桌面 store、CLI op 执行器（src/cli/core/ops.ts）与 MCP 工具都调用同一套函数。这样保证：AI 通过 CLI 批量生成的一百个页面和手工在编辑器里点出来的按钮遵循完全相同的样式表规则。

### 8.2 新增/扩展操作（op）与 MCP 工具建议

**表18 建议新增的样式表操作 op（CLI run 与 MCP 共用执行器）**

| op 名称（建议，开发前对齐 authoring.ts） | 参数示例 | 行为与约束 |
| --- | --- | --- |
| style.list | { "category": "button" }（可选） | 返回当前 .as 样式表中的样式条目摘要（id、name、category、引用数、slots），供 AI 在生成前查看已有哪些样式可用，禁止 AI 猜 styleId。 |
| style.create | { "category": "button", "name": "样式3", "fromStyleId": "cs_btn_01" 或 "fromNodeId": "...", "slots": {...} } | 新建一条样式并返回真实 styleId。未传 name 时自动按当前分类建议样式N；fromStyleId 或 fromNodeId 用于复制外观。 |
| style.update | { "styleId": "cs_btn_01", "slots": { "box": { "fill": "#0E9F8A" } }, "replace": false } | 更新指定样式的槽位字段并同步刷新所有引用它的组件。replace=false 表示只合并传入的字段（部分更新），true 表示替换整个 slots。一次 run 作为一次历史记录。 |
| style.rename / style.duplicate | { "styleId": "...", "name": "..." } / { "styleId": "..." } | 重命名（不断引用）与另存副本（生成新 id）。 |
| style.delete | { "styleId": "...", "onReferenced": "rebind" \| "unbind", "rebindTo": "cs_other_id" } | 有引用时必须显式传 onReferenced；rebind 时必须传同 category 的 rebindTo。 |
| style.bind / style.unbind | { "nodeIds": ["n1","n2"], "styleId": "cs_..." } / { "nodeIds": ["n1"] } | 批量绑定/解绑。绑定时校验每个节点 resolveStyleCategory === style.category，不一致直接报错拒绝；unbind 保留当前物化外观。 |
| preset.insert 扩展 | 现有参数基础上新增可选 "styleId" 或 "styleName" | 插入预设时优先绑定 styleId；传 styleName 时解析当前 category 下同名样式。若指定的样式不存在，返回明确错误或 warn 提示（建议 op 参数 strictStyle: true 时阻断），不静默丢弃用户的样式意图。 |
| style.importTemplate | { "templatePath": "otc.asr-styles.json", "mode": "merge" \| "overwriteTemplate" } | 把平台样式模板合并/升级进当前 .as 的样式表，并写入 doc.platform。 |

注意：以上所有新增/修改的 op，必须按 AGENTS.md 约定同步更新 src/mcp/authoring.ts（op 规范与 schema 摘要）、docs/ai-authoring.md（AI 行为规则）与 docs/as.schema.json，并通过 esbuild 重新打包单文件 dist-electron/asoard.cjs，保证 Node 与 Electron ELECTRON_RUN_AS_NODE 两种方式都能运行。

### 8.3 AI 作者规范补充规则（写入 docs/ai-authoring.md）

- AI 生成属于某平台的原型前，必须先 style.list 查看文件内置样式表；若文件属于平台模板初始化产物，直接使用已有样式（如按钮主操作用样式1、次操作用样式2），不要把平台按钮写成普通 rect + 手写死颜色。
- 用户要求某种现有样式覆盖不到的按钮/组件样式时，AI 先用 style.create 或 style.upsert（名称由用户语义给定或默认样式N）新建一条 category 正确的样式，再在 preset.insert 中用 styleId/styleName 引用；禁止为了给单个按钮换色而直接改样式1 导致全页按钮跟着变色。
- 表格生成继续遵守既有硬性规则（preset.insert preset=table → dataset.import → table.bind，状态列进数据集），需要换表格风格时使用 style.bind 绑定 category=table 的样式条目；禁止对表格根绑定 button 样式，禁止手写 table 内部图层色值绕过表格角色。
- 样式操作同样遵守“只用 MCP/CLI ops、先 inspect 拿真实 id、link.add 挂叶子图元、gate 通过并导出 PNG 亲自看图”的全部既有规范。

## 9 技术落点与源码约束（供实施计划参考）

**表19 预计涉及的核心文件与关键改造点**

| 模块 / 文件 | 主要改动点 | 已知源码约束与坑（必须遵守） |
| --- | --- | --- |
| src/model/types.ts | SceneNode 新增可选 presetId?: string、styleCat?: string；AsoarDoc 新增可选 platform?: { id, name, templateVersion }；componentStyles 类型改为新版 StyleDef[]；styleId 注释改为“样式表引用 id”。 | NodeType、ControlKind 枚举本身不变；所有新字段可选，保证老文档零迁移打开。 |
| src/model/styles.ts | 定义 StyleDef、SlotValues、ColorValue（string \| {token}）；保留旧 StylePatch 并写 migrateLegacyComponentStyles 迁移函数；令牌解析 resolveColorValue(doc, value)。 | 现有 24 个 DEFAULT_STYLE_TOKENS 与 tokenValue 保持兼容，不破坏旧 doc.styles 写入。 |
| src/model/styleCategories.ts（新增） | 实现 StyleCategorySpec 注册表：覆盖 10 类控件、table、全部非控件预设分类、6 类基础图元；PRESET_CATEGORY_MAP 与 PRESET_DEFAULT_STYLE_MAP；extract / apply 纯函数实现。 | apply 只写节点视觉字段，不改 text.content、不碰 children 顺序与父级相对坐标；表格 apply 走专门角色写回。 |
| src/model/tableApply.ts / table.ts | 在 layoutTable / applyTableData / 重排流程末尾自动回调 reapplyTableStyle(root, doc)，保证新插入的行/列/分割线继承样式。 | 严禁在样式同步中循环触发“重排 → 同步 → 再重排”死循环；用参数标记正在应用样式。 |
| src/model/store.ts | 重构 applyComponentStyle / setStyleToken / 新增 upsertStyle / updateStyleSlots / deleteComponentStyle / bindNodeStyle / unbindNodeStyle / extractStyleFromNode；insertPreset 写入 presetId 并按规则绑定推荐样式；移除手改属性时的 clearStyleTag；多选批量样式操作。 | 所有批量写入包在 store.run 内；applyComponentStyle 旧调用方（Inspector/快捷键）迁移到新函数，保持函数导出兼容或一次性清理完引用。 |
| src/model/history.ts | 检查并补全 DocSnap / snapshotDoc / 恢复分支中的 componentStyles、styles、platform 字段。 | snapshotDoc 是显式逐字段列举（第 79～95 行），新增 doc.platform 必须手动加进去，否则撤销历史不完整；深拷贝嵌套对象避免共享引用。 |
| src/model/projectFile.ts | 读写新字段，必要时做旧 componentStyles 迁移钩子；schemaVersion 仍为 "1.0.0"。 | 统一走 writeDoc 保持 UTF-8 无 BOM、LF、2 空格缩进。 |
| src/model/control.ts + src/export/exporter.ts | buttonLookOf 增加“已绑样式时优先读取样式槽位（含 state.hover/selected/disabled）”的优先级；exporter 导出前调用统一样式兜底同步函数；新增 gate 三项样式检查。 | 删除或收敛硬编码选中色 #3E6BE0；syncButtonVisual 与导出 buttonLookOf 取色口径保持一致；表格导出分页器颜色与新 pager 槽位对齐。 |
| src/ui/StylePanel.tsx + src/ui/Inspector.tsx | StyleRow 升级为全类型「样式」卡（含引用计数、新建按钮、动态属性表单、悬停预览）；StyleManager 升级为分组样式表管理面板（删除保护弹窗、导入导出、高亮引用）；按钮变体/尺寸收进折叠兼容区；钻取子图层显示受管提示条。 | Inspector 单选时 StyleRow 固定在最上方（第 268 行附近）；表格根不再拒绝样式——改为只接受 category=table 的样式。 |
| src/ui/LayersPanel.tsx / 预设面板 / 新建弹窗 / App.tsx | 预设卡片按样式表实时预览开关；放置模式样式选择与横幅；新建文件选平台模板下拉；菜单中加入“平台样式批量升级”与“从当前文件提取样式表”入口。 | 不引入新的第三方依赖；使用现有 UI 组件和 CSS 变量。 |
| src/cli/core/ops.ts、src/mcp/tools.ts、src/mcp/authoring.ts、docs/ai-authoring.md、docs/as.schema.json | 实现表18 的 ops 与 MCP 工具/资源更新；更新 AI 作者规范与 JSON Schema。 | asoard.cjs 保持单文件可在 Node 和 ELECTRON_RUN_AS_NODE 下运行；不新增第三方依赖。 |

## 10 分期实施建议、验收标准与待确认决策点

### 10.1 分期实施建议（每期独立验证后再进下一期）

由于本次改造触及右栏样式入口、控件外观解析、表格布局、预设物化、历史快照、导出与 CLI/MCP 规范，建议分三期实施，每期做完都能编译、打包并真实操作验收，避免一次性把上百个组件堆在一起难以定位问题：

**表20 建议分期范围与交付内容**

| 阶段 | 交付范围 | 验收后能看到的效果 |
| --- | --- | --- |
| 第一期 P0-1：核心骨架与控件/基础图元 | StyleDef + StyleCategorySpec 注册表骨架；styleId 真引用与物化同步（去掉 clearStyleTag）；右栏通用「样式」卡与动态表单；新建样式（样式N）/重命名/删除保护/解绑/复制；10 类控件 + 6 类基础图元的槽位与属性；一次撤销；3 项 gate 规则；presetId 落盘与多选换绑。 | 在软件里选中按钮、输入框、开关、矩形、文字等任意组件都能选样式1/样式2 或新建样式3；改样式跨页联动；撤销一步全部还原。 |
| 第一期 P0-2：表格专项与存量 V4 迁移 | category=table 的槽位样式与分组编辑器；列级颜色/状态规则/操作颜色保护；粘贴 Excel/增删行列后自动继承表格样式；表格主题另存为样式；“从当前文件提取样式表并绑定”迁移向导（含先复制副本保护）；桌面安装包构建验证。 | 表格能选“表格样式1”并联动改表头/边框/圆角，同时彩色状态列和红蓝操作链接不丢；CLN产品档案V4 的复制件能一键提取出样式1/2/3 并绑定好 60 个按钮。 |
| 第二期 P1：全预设覆盖、平台模板与 AI/CLI 批量 | 全部非控件预设槽位映射（导航 7、标签/头像/提示 3、图表 6 共用 chart、移动模板 10）与组件库卡片按样式表预览；平台样式模板初始化与导入导出升级格式；跨上百 .as 的批量升级向导（platform.id + sourceKey + 本地手改跳过）；CLI/MCP 全套 style.* ops、preset.insert styleId、authoring/schema 文档同步；将最新安装包覆盖到 current（覆盖前单独向用户确认）。 | 左栏 54 个预设卡全部支持样式；AI 用 plan 批量生成多个新 .as 时自动挂平台样式；平台改色时可一次预览并升级指定目录下该平台的几十个 .as，其他平台不动。 |

顺序原则遵循用户既定约定：先改 Asoar 软件并验证通过，再处理业务原型 .as 文件；处理 V4 时先复制副本再改造，绝不直接改原 V4。

### 10.2 验收用例清单

**表21 核心验收用例（20 条）**

| 编号 | 场景 | 验收标准 |
| --- | --- | --- |
| AC-01 | 按钮绑定与下拉隔离 | 选中按钮 A 时，样式下拉只出现 category=button 的样式1、样式2…，不出现输入框样式和表格样式。 |
| AC-02 | 新建样式3 解耦 | A、B 两个按钮都绑样式1。选中 A 点「新建样式」生成样式3 后，A 绑定样式3、B 仍绑样式1；再把样式3 圆角改为 20，只有 A 变，B 不变。 |
| AC-03 | 序号递增 | 已有样式1、样式2、样式3 时再新建，默认名称建议为样式4（若采用最大序号+1 规则，按决策点 D1 结果验收）。 |
| AC-04 | 改样式跨页同步 | 同一 .as 的 Page 1、Page 2、浮窗弹窗中各有引用样式1 的按钮，改样式1 颜色后三处同时变化。 |
| AC-05 | 一步撤销与重做 | 修改样式1 圆角后按 Ctrl+Z 一次，样式表圆角值和所有引用按钮的圆角同时恢复旧值；Ctrl+Shift+Z / 重做可恢复。 |
| AC-06 | 解绑零跳变 | 把某按钮解除样式绑定，解绑前后画布颜色、圆角、字号、位置完全不变；之后再改原样式1，该按钮不再跟随。 |
| AC-07 | 重命名不断引用 | 把样式2 改名为“次要描边”，所有引用它的按钮样式角标和右栏下拉立即显示新名称，styleId 不变。 |
| AC-08 | 删除样式保护 | 删除被 12 个按钮引用的样式1 时，不选迁移目标或不选解绑就无法确认；选“迁移到样式2”后 12 个按钮全部绑到样式2；选“解绑保留外观”后按钮外观不变且无 styleId。 |
| AC-09 | 按钮文案独立 | A、B 绑同一按钮样式，把 A 的按钮文字改成“导出协议”，B 的文字保持不变。 |
| AC-10 | 行内与普通控件槽位 | 普通输入框和行内输入框绑同一条 input 样式：改标签色只影响有 labelNodeId 的行内输入框且不报错；改占位文字色同时影响两者的占位提示。 |
| AC-11 | 分段按钮选中态 | 分段按钮绑定了含 state.selectedFill 的按钮样式后，选中项显示该选中底色，普通按钮未开 selected 不受影响。 |
| AC-12 | 表格样式联动 | Page 1 和 Page 2 的两张表格都绑表格样式1，把表头底色改为深蓝、表头字色改为白色后，两张表表头一起变，且表格没有塌成色块。 |
| AC-13 | 表格状态色与操作色保护 | 表格某列状态为“已完成/待确认”使用彩色文字与圆点，另一列操作列有红色“删除”、蓝色“查看”。绑定并修改表格样式（改正文色/表头色/圆角）后，这些彩色文字与圆点、红蓝操作链接颜色全部保持不变。 |
| AC-14 | 表格扩行继承样式 | 绑定表格样式后通过粘贴 Excel 新增 10 行数据或导入更多行数据集，新出现的行底色块、分割线、正文颜色自动与表格样式一致。 |
| AC-15 | 表格业务结构零改动 | 给表格换绑或修改表格样式前后，datasetId、fieldMap、列宽、列顺序、锁定列、格式类型、页大小、交互连线全部保持一致。 |
| AC-16 | 非控件预设各有样式 | 分别放置标签页 tabs、分页器、标签 tag、图片占位、热区、遮罩、柱状图与环形图，每个组件右栏都有「样式」下拉；给两个标签分别绑 tag 样式1（蓝）和样式2（绿）互不影响；给两张图表绑同一图表样式时标题和主色同时改变且各自图形不串层。 |
| AC-17 | 类型错配拦截与门禁 | 通过 API/CLI 强行把 button 样式绑给表格或输入框时操作报错拒绝；人为在 JSON 里制造悬空 styleId 后跑 asoard gate 报 style-ref-missing 阻断。 |
| AC-18 | 导出 HTML 与预览一致 | 含多种样式按钮、开关和绑定表格样式的画板导出 HTML 后，离线双击打开，按钮、输入框、开关、表格表头/行/线颜色与圆角及按钮选中态与软件内画布一致。 |
| AC-19 | 跨文件升级平台隔离 | 文件夹里同时有 platform.id=otc-ops 和 platform.id=titans 的 .as，以及 local 新建样式3，执行 OTC 平台样式批量升级后：只有 otc-ops 文件里的模板来源样式被更新，titans 文件与本地样式3 完全未变，每个被改文件写入前已生成备份。 |
| AC-20 | V4 复制件无损迁移 | 复制 CLN产品档案V4.as 为副本并执行“提取样式表并绑定”向导后，迁移完成瞬间画布视觉与迁移前对比无差异；60 个按钮均带正确 styleId 且同名同外观聚类清晰，原 V4 文件 MD5/修改时间未变。 |

### 10.3 请确认的 7 个决策点（可直接回“全部按推荐”）

**表22 待确认决策点与推荐默认值**

| 编号 | 决策问题 | 推荐方案（默认） | 备选方案 |
| --- | --- | --- | --- |
| D1 | 新建样式的自动序号：当已有样式1、样式3（样式2 曾被删）时，下一次建议叫什么？ | 按当前分类已有数字最大值 + 1（这里建议样式4），不重复利用旧号，避免用户记混。当只有样式1、样式2 时，第一次新建就是样式3。 | 填最小空号（这里会建议样式2）。 |
| D2 | 选中已绑定样式的按钮后，用户直接在顶部浮动条或旧属性入口改圆角/底色，怎么处理？ | 在组件根上直接改外观 = 修改当前样式表条目并联动其它引用按钮，同时弹轻提示告知影响 N 处、可 Ctrl+Z 撤销；要单独改一个就走「新建样式」。钻取子图层手改只改单个子图层（保留 styleId，但下次同步会被覆盖并给提示）。 | 任何非样式卡的修改都直接拦截弹窗，强制先新建样式（步骤较多）。 |
| D3 | 按钮 8 种预设（主要/次要/文字/危险/图标/带图标/分段/页码）是否共享一个按钮样式下拉？ | 共享 button 分类下拉，都能选样式1、样式2、样式3…；用 groupTag 在下拉里分组展示，不限制互选。 | 按 8 个预设各自独立的下拉（后果是危险按钮没法直接选主蓝样式1，不推荐）。 |
| D4 | 左侧组件库预设卡是否默认“按本文件样式表预览”并在插入时自动绑推荐样式？ | 左栏预览开关默认开启（左栏按钮颜色跟着样式表走）；插入时若文件里有对应推荐样式则自动绑定，放置横幅里可一键改选其它样式。若希望插进来保持原始灰色再手动选样式，也可把开关默认设为关闭。 | 左栏始终显示原始预设外观；插入一律不自动绑定，完全手动在右栏选样式。 |
| D5 | 表格样式的行高、列内边距、列级颜色、状态色与操作色保护默认值 | 样式管表头/行/斑马/分割线的颜色与字号、表头高、外框圆角、内边距 padX；行高 rowh 默认不同步；列级已设 color/bg、状态 rules 彩色、操作 actions 颜色默认保护不覆盖（提供可选强制开关）。 | 行高也默认强制同步（所有表格行高会被拉成一致，可能破坏紧凑行）。 |
| D6 | 颜色是否允许引用全局令牌（例如样式1 的底色设为 token:brand，改品牌色就带动样式1）？ | 支持。样式字段可选“固定色值”或“引用令牌”；文件内新建样式默认复制固定 hex（稳定不漂移），平台模板内置种子可用令牌引用实现一键换肤。 | 样式字段只存固定色值，不用令牌引用（实现更简单，但换品牌色需批量改样式）。 |
| D7 | 实施顺序确认 | 按第一期 P0-1（骨架+控件+基础图元）→ 第一期 P0-2（表格专项+V4迁移向导）→ 第二期 P1（全预设+平台批量+AI/CLI）推进。每期软件验证通过后再进下一期，原型 V4 只动复制件。 | 一次性把 P0-1、P0-2 合并做完再验收（软件改动更大、验收周期更长）。 |

本需求文档确认前，不修改 Asoar 仓库源码、不覆盖本地 current 安装目录、不改动 CLN产品档案V4.as 或其它 .as 原型文件。确认后，我将先按确认的决策点整理具体开发实施计划与文件改动清单，再进入软件编码。
