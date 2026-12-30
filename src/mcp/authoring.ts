/**
 * AI 作者规范的可执行部分：
 * - OP_SPECS：asoard run plan.json / asr_batch 支持的全部 op 的字段规范（机器可读）
 * - QUICK_REF：给 asr://schema/doc 的速查表（坐标、表格常量、控件、交互、令牌）
 * - SERVER_INSTRUCTIONS：MCP initialize 时下发的服务端说明（多数客户端会自动注入给模型）
 *
 * 修改 ops.ts 的新增/变更 op 时，请同步本文件与 docs/ai-authoring.md。
 */

export interface OpParamSpec {
  type: string;
  required?: boolean;
  enum?: string[];
  desc: string;
}

export interface OpSpec {
  name: string;
  summary: string;
  params: Record<string, OpParamSpec>;
  example?: Record<string, unknown>;
  notes?: string[];
}

export const OP_HANDLES =
  '句柄：$0 / $3 引用本批第 n 个 op（从 0 起）的产出 id；$n.ids.0 取多产出（如 states.make）的第 0 个。只能引用更早的 op。';

export const OP_SPECS: OpSpec[] = [
  {
    name: 'frame.add',
    summary: '新建画板；首次调用会替换新建文档自带的空白「画板 1」，之后自动排到已有画板右侧 48px。首个画板自动设为 startFrameId。',
    params: {
      name: { type: 'string', desc: '画板名称，缺省「画板 N」' },
      w: { type: 'number', desc: '宽，缺省 390（移动端）' },
      h: { type: 'number', desc: '高，缺省 844' },
      x: { type: 'number', desc: '画板在画布上的 x；缺省自动排布' },
      y: { type: 'number', desc: '画板在画布上的 y；缺省 0' },
      bg: { type: 'string', desc: '填充色，如 #F4F6FA' },
    },
    example: { op: 'frame.add', name: '订单列表', w: 390, h: 844, bg: '#F4F6FA' },
    notes: ['返回产出 id，可作为后续 op 的 frame / to 目标。'],
  },
  {
    name: 'frame.clone',
    summary: '复制一个画板（含全部子层与交互引用），副本自动放到原画板右侧 48px。',
    params: {
      from: { type: 'string', required: true, desc: '源画板 id（可用句柄）；也可写成 frame' },
      name: { type: 'string', desc: '副本名称' },
    },
    example: { op: 'frame.clone', from: '$0', name: '订单列表 · 第 2 页' },
  },
  {
    name: 'frame.resize',
    summary: '修改画板尺寸。',
    params: {
      frame: { type: 'string', required: true, desc: '画板 id（或句柄）' },
      w: { type: 'number', desc: '新宽度' },
      h: { type: 'number', desc: '新高度' },
    },
  },
  {
    name: 'frame.rename',
    summary: '修改画板名称。',
    params: {
      frame: { type: 'string', required: true, desc: '画板 id（或句柄）' },
      name: { type: 'string', required: true, desc: '新名称' },
    },
  },
  {
    name: 'node.add',
    summary: '在画板内新增图元（rect / ellipse / line / text）。x/y 是相对 frame 左上角的偏移，不是画布绝对坐标。',
    params: {
      frame: { type: 'string', required: true, desc: '所属画板 id（或句柄）' },
      type: { type: 'string', required: true, enum: ['rect', 'ellipse', 'line', 'text'], desc: '图元类型；图片请用 image-placeholder 预设或直接补 image 节点' },
      name: { type: 'string', desc: '图层名' },
      x: { type: 'number', desc: '相对画板 x，缺省 0' },
      y: { type: 'number', desc: '相对画板 y，缺省 0' },
      w: { type: 'number', desc: '宽，缺省 120；1–4000' },
      h: { type: 'number', desc: '高，缺省 44；1–4000' },
      fill: { type: 'string', desc: '填充色 #RRGGBB（透明用 #FFFFFF00）' },
      radius: { type: 'number', desc: '圆角' },
      text: { type: 'string', desc: '仅 type=text：文案内容' },
      size: { type: 'number', desc: '仅 type=text：字号' },
    },
    example: { op: 'node.add', frame: '$0', type: 'rect', name: '按钮底', x: 32, y: 448, w: 168, h: 40, fill: '#3E6BE0', radius: 8 },
    notes: [
      'stroke / shadow / opacity / 文字颜色与对齐等，需要再用 node.update 的 patch 修改（或文字用 text.set）。',
      'line 需要 points 与 stroke，请用 node.update 补全。',
    ],
  },
  {
    name: 'node.update',
    summary: '按 patch 更新任意节点的属性。patch 是浅合并（Object.assign）：patch.text 会整块覆盖原 TextStyle。',
    params: {
      node: { type: 'string', required: true, desc: '节点 id（或句柄）' },
      patch: { type: 'object', required: true, desc: 'Partial<SceneNode>：name/x/y/w/h/fill/stroke/radius/shadow/opacity/visible/locked/text/points…' },
    },
    example: {
      op: 'node.update',
      node: '$8',
      patch: { text: { content: '查看详情', fontSize: 13, fontWeight: 600, lineHeight: 1.35, letterSpacing: 0, color: '#FFFFFF', align: 'center' } },
    },
    notes: ['改文字样式优先用 text.set；若用 patch.text，必须给齐 TextStyle 全部字段（content/fontSize/fontWeight/lineHeight/letterSpacing/color/align）。'],
  },
  {
    name: 'node.restyle',
    summary: '按 filter 批量换外观 / 换样式（第二十九轮 O4）：filter 与 asoard find 同语义；dryRun 先看命中清单再执行。整批一条撤销。',
    params: {
      filter: { type: 'object', required: true, desc: '查询条件（至少一项）：frame / type / text / name / namePrefix / style / has / visible / id / limit' },
      to: { type: 'object', required: true, desc: '{ styleId | styleName, category?, sync?, fill?, stroke?, radius?, shadow?, opacity?, visible?, locked?, text?: {color,fontSize,fontWeight,…} }；给 styleId 就套样式，其余字段按批改；text 是合并（只改给的字段）' },
      dryRun: { type: 'boolean', desc: 'true = 只回命中清单与数量，不修改' },
      label: { type: 'string', desc: '事务名（可选）' },
    },
    example: { op: 'node.restyle', filter: { frame: 'n_5a4x2qmfxu', namePrefix: 'G.dlg.', type: 'group' }, to: { styleId: 'cs_544two' }, dryRun: true },
    notes: [
      '套样式会先归并到组件根（表格/控件子层自动并到根）；分类不匹配的节点会被跳过（data.styled 里能看出差多少）。',
      '散色能这样一次性收口：{"op":"node.restyle","filter":{"text":""},"to":{"text":{"color":"#141A26"}}}（先用 dryRun 确认命中数）。',
      '批量改不了结构（children / table / control）；那类修改请用 preset.insert / table.* / control.* / link.*。',
    ],
  },
  {
    name: 'node.batchUpdate',
    summary: '带 filter 的批量 node.update（第二十九轮 O4）：对一批节点写同一组外观字段，text 合并（不必给齐 TextStyle 全字段）。',
    params: {
      filter: { type: 'object', required: true, desc: '查询条件（至少一项）：frame / type / text / name / namePrefix / style / has / visible / id / limit' },
      patch: { type: 'object', required: true, desc: '{ fill?, stroke?, radius?, shadow?, opacity?, visible?, locked?, text?: {color,fontSize,fontWeight,…} }' },
      dryRun: { type: 'boolean', desc: 'true = 只回命中清单，不修改' },
      label: { type: 'string', desc: '事务名（可选）' },
    },
    example: { op: 'node.batchUpdate', filter: { frame: 'n_5a4x2qmfxu', type: 'text', name: '字段标签' }, patch: { text: { color: '#6B7789', fontSize: 14 } }, dryRun: true },
    notes: ['只改外观与显隐锁定；表结构 / 控件字段 / 连线的批量修改用对口的 op。'],
  },
  {
    name: 'node.autosize',
    summary: '设置组件的自适应宽度 / 高度（统一 sizing）：文本、按钮、输入框、下拉、文本域、单选/复选、表格均可；宽度开启后单行不换行。',
    params: {
      node: { type: 'string', required: true, desc: '组件根 / 文本 / 表格 / 控件 id（或句柄）' },
      autoW: { type: 'boolean', desc: '宽度随内容（单行不换行；表格 = 列宽按内容重算）' },
      autoH: { type: 'boolean', desc: '高度随内容（文本按折行、多行文本域按行数、表格按最大行高）' },
      maxW: { type: 'number', desc: '可选最大宽度（px）；传 0 或 null 清除' },
      maxH: { type: 'number', desc: '可选最大高度（px）；传 0 或 null 清除' },
    },
    example: { op: 'node.autosize', node: '$8', autoW: true, autoH: true },
    notes: [
      '旧按钮 control.set widthMode=auto 仍等价于 autoW=true；新写入统一落到 node.sizing。',
      '自适应只改组件自身几何（按左上角向右/下扩展），不会挪动同级节点；表格由 layoutTable 重排列宽。',
      '返回 data.w / data.h / data.sizing，可读回计算后的尺寸。',
    ],
  },
  {
    name: 'control.set',
    summary: '修改控件的字段 / 行为（label/required/options/value/disabled/校验规则/联动…），会同步画布静态文案、必填标识、只读/禁用灰化与行内间距。',
    params: {
      node: { type: 'string', required: true, desc: '控件组 id（或句柄），必须是带 control 的预设组' },
      patch: { type: 'object', required: true, desc: 'Partial<ControlSpec>：name/label/placeholder/required/disabled/readonly/inputType/options/value/direction/labelGap/requiredMessage/validateOn/errorPos/showSuccess/min/max/step/decimals/minDate/maxDate/pattern/patternHint/onLabel/offLabel/showValue/onChange…；按钮控件另有 variant/size/radius/pill/widthMode/icon/iconPos/iconOnly/loading/selected/btnSel/submit/btnGroup' },
    },
    example: {
      op: 'control.set',
      node: '$4',
      patch: { label: '是否城投', options: [{ value: '城投', label: '城投' }, { value: '非城投', label: '非城投' }], value: '非城投', direction: 'row' },
    },
    notes: [
      '只接受控件字段；几何 / 样式仍走 node.update。insert input-row / radio-row 后用它一次性配好字段。',
      'readonly = 可提交不可改；disabled = 灰化且不校验不提交。value 会同步画布静态文字 / 圆点 / 开关 / 滑条。',
      'inputType 支持 text/textarea/date/datetime/time/number/select/password/email/tel/url；options 支持 {value,label} 分开。',
      'onChange 形如 [{ value:"美元", actions:[{ kind:"show"|"hide"|"toggle"|"enable"|"disable"|"setvar", nodeId/varName/varValue }] }]。',
      '按钮控件：variant=primary/secondary/ghost/text/danger/link，size=xs/sm/md/lg，widthMode=fixed/auto/block；改这些会丢弃转换时捕获的原始皮肤。',
    ],
  },
  {
    name: 'control.list',
    summary: '列出文档里的控件（可按 frame / kind 过滤）：字段名、类型、标签、必填、只读、禁用、默认值、选项、联动。',
    params: {
      frame: { type: 'string', desc: '只看这个画板 / 容器里的控件（id 或句柄）' },
      kind: { type: 'string', desc: '只看某类控件：input/select/switch/stepper/rating/slider/radio/checkbox/button' },
    },
    example: { op: 'control.list', frame: '$0' },
    notes: ['只读查询；results[i].data 是数组。'],
  },
  {
    name: 'control.convert',
    summary: '把静态控件组或散装按钮转成控件：组 id 走识别；散装按钮给底框 rect + text，会包组、挂 button 控件并把连线迁到组根。',
    params: {
      node: { type: 'string', required: true, desc: '控件组 id，或散装按钮的底框 rect id（或句柄）' },
      text: { type: 'string', desc: '散装按钮的文字 text id（与 rect 底框成对时使用）' },
      name: { type: 'string', desc: '包组后的组名（可选）' },
    },
    example: { op: 'control.convert', node: '<按钮底 rect id>', text: '<按钮文字 text id>' },
    notes: [
      '控件化后静态底框/文字由原生 <button> 接管，挂载在子层上的 click 连线会自动迁到控件根，交互不丢。',
      '按钮预设 8 种（主要/次要/文字/危险/图标/带图标/分段/页码按钮）preset.insert 插入即 button 控件，无需再转换。',
    ],
  },
  {
    name: 'control.batch',
    summary: '批量修改同一画板 / 容器里所有控件的一组属性（必填 / 只读 / 禁用 / 间距 / 校验规则…）。',
    params: {
      frame: { type: 'string', desc: '批改这个画板 / 容器里的控件（与 nodes 二选一）' },
      nodes: { type: 'array', desc: '控件 id 数组（与 frame 二选一）' },
      kind: { type: 'string', desc: '只改某类控件' },
      required: { type: 'boolean', desc: '只改当前必填 = true/false 的控件' },
      readonly: { type: 'boolean', desc: '只改当前只读 = true/false 的控件' },
      patch: { type: 'object', required: true, desc: '与 control.set 相同的字段白名单（不含 options）' },
    },
    example: { op: 'control.batch', frame: '$0', patch: { required: true, labelGap: 8 } },
    notes: ['一次历史、可整体撤销；选项有图层依赖，请用 control.set 逐个改。'],
  },
  {
    name: 'node.delete',
    summary: '删除节点及其整棵子树。',
    params: { node: { type: 'string', required: true, desc: '节点 id（或句柄）；不要删到表格单元格等结构依赖节点' } },
  },
  {
    name: 'node.move',
    summary: '调整同级层级顺序（影响绘制顺序：越靠后越在上）。',
    params: {
      node: { type: 'string', required: true, desc: '节点 id（或句柄）' },
      dir: { type: 'string', required: true, enum: ['front', 'back', 'forward', 'backward'], desc: '置顶/置底/上移一层/下移一层' },
    },
    notes: ['禁止把装饰底块移到表格/文字之后盖住内容。'],
  },
  {
    name: 'text.set',
    summary: '修改已有文本（传 node）；或在画板内新建文本（只传 frame + x/y/w/h）。',
    params: {
      node: { type: 'string', desc: '已有 text 节点 id；给了 node 就改文案/样式' },
      frame: { type: 'string', desc: '新建文本时必填，所属画板 id' },
      text: { type: 'string', desc: '文案内容（支持 {{字段}} 插值）' },
      x: { type: 'number', desc: '新建时相对画板 x，缺省 24' },
      y: { type: 'number', desc: '新建时相对画板 y，缺省 24' },
      w: { type: 'number', desc: '新建时宽，缺省 320' },
      h: { type: 'number', desc: '新建时高，缺省 24' },
      size: { type: 'number', desc: '字号（新建默认 15）' },
      color: { type: 'string', desc: '文字颜色' },
      align: { type: 'string', enum: ['left', 'center', 'right'], desc: '仅修改已有文本时生效；新建分支不设置 align' },
      lineHeight: { type: 'number', desc: '行高倍数（仅修改已有文本）' },
      autoW: { type: 'boolean', desc: '自动宽度（按内容单行撑开，不换行）' },
      autoH: { type: 'boolean', desc: '自动高度（按度量撑高 / 收缩）' },
      bind: { type: 'object', desc: '绑定数据集：{ dataset: "ds_id 或名称", row: 0, field: "key" }' },
    },
    example: { op: 'text.set', frame: '$0', x: 32, y: 28, w: 520, h: 34, text: '订单列表', size: 24, color: '#141A26' },
    notes: ['新建文本需要居中/右对齐或加粗：新建后用 node.update 传完整 patch.text，或改用预设组件。'],
  },
  {
    name: 'preset.insert',
    summary: '插入预设组件（按钮/输入框/下拉/表格/导航/图表等 54 个，整棵子树一次成型）。',
    params: {
      preset: { type: 'string', required: true, desc: '预设 id；完整目录见 asr://presets 或 asr_preset {action:"list"}' },
      frame: { type: 'string', required: true, desc: '目标容器 id（画板或浮窗根，或句柄）' },
      at: { type: 'array', desc: '[x, y] 相对容器左上角的偏移，缺省 [24, 96]' },
      patch: { type: 'object', desc: '仅支持 {text?: 第一个文本的文案, fill?: 根节点填充, name?: 重命名}；改其他子层请 inspect 后用 text.set / node.update' },
      styleId: { type: 'string', desc: '可选：插入后直接绑定到这条组件样式（分类须匹配，如按钮组件绑 button 分类样式）；也可传 styleName' },
      styleName: { type: 'string', desc: '可选：按同分类样式名绑定（如 "样式1"）' },
    },
    example: { op: 'preset.insert', preset: 'table', frame: '$0', at: [32, 104] },
    notes: [
      'preset=table：自动创建结构化表格（4 列×3 行、主题 table-line），之后必须用 table.bind 灌数据。',
      'preset=float-window：插入默认隐藏的浮窗容器；之后可用 preset.insert {preset:"table", frame:"<浮窗根 id>", at:[20,76]} 直接把表格放进浮窗。',
      'input/select/radio/checkbox/switch/stepper/rating/slider 插入即自动挂 control 控件。',
      '预设根是 group：不能把 link 直接挂到根上，要挂到内部叶子图元。',
      '插入会记录 presetId 用于识别样式分类；传 styleId/styleName 时按组件样式表绑定并立即套用外观。',
    ],
  },
  {
    name: 'float.config',
    summary: '配置浮窗的运行时属性（默认隐藏、定位、遮罩、层级、置顶、动画、关闭方式）。字段也可以直接写在 op 顶层，不必套 patch。',
    params: {
      node: { type: 'string', required: true, desc: '浮窗根节点 id（或句柄）；也可写 float / target' },
      defaultOpen: { type: 'boolean', desc: '首屏是否展开，缺省 false（默认隐藏）' },
      placement: { type: 'string', enum: ['center', 'top', 'bottom', 'left', 'right', 'custom'], desc: '定位，缺省 center；custom 用节点自身 x/y' },
      offset: { type: 'object', desc: '{x, y} 在定位结果上的像素微调' },
      mask: { type: 'boolean', desc: '是否压遮罩，缺省 true' },
      maskColor: { type: 'string', desc: '遮罩色，缺省 #141A26' },
      maskOpacity: { type: 'number', desc: '遮罩不透明度 0–1，缺省 0.45' },
      closeOnMask: { type: 'boolean', desc: '点遮罩关闭，缺省 true' },
      closeOnEsc: { type: 'boolean', desc: 'Esc 关闭，缺省 true' },
      zIndex: { type: 'number', desc: '基础层级，缺省 1000；遮罩用 zIndex-1' },
      topmost: { type: 'boolean', desc: '置顶（抬到 9999，压过所有浮层），缺省 false' },
      animation: { type: 'string', enum: ['none', 'fade', 'scale', 'slide-up', 'slide-right'], desc: '打开动画，缺省 scale' },
      duration: { type: 'number', desc: '动画时长 ms，缺省 240' },
      lockScroll: { type: 'boolean', desc: '打开时锁背景滚动，缺省 true' },
      exclusiveGroup: { type: 'string', desc: '同组互斥名称，空串表示不互斥' },
      closeButtonId: { type: 'string', desc: '关闭按钮叶子节点 id（仅提示/门禁用；真正关闭仍要 link.add）' },
    },
    example: { op: 'float.config', node: '$1', placement: 'center', mask: true, topmost: true, animation: 'scale' },
    notes: ['旧画板弹窗（openmodal）不受影响；float.* 动作只作用于带 float 声明的 group 根。'],
  },
  {
    name: 'dataset.import',
    summary: '从 TSV（优先，Excel 复制）/ CSV 文本导入数据集；首行默认表头。',
    params: {
      name: { type: 'string', desc: '数据集名称' },
      tsv: { type: 'string', required: true, desc: '表格文本：优先制表符分隔，其次逗号分隔；首行表头（也可写 text 字段）' },
      header: { type: 'boolean', desc: '首行是否表头，缺省 true' },
    },
    example: { op: 'dataset.import', name: '订单数据', tsv: '订单号\t项目名称\t状态\t金额\nDD001\t稳健增利债券 A\t进行中\t320000.00' },
    notes: ['最多 500 行 × 40 列；字段 type 自动推断（text/number/money/date/status）；返回数据集 id。'],
  },
  {
    name: 'table.bind',
    summary: '把数据集绑定到表格并按表格主题/列宽重排重灌数据（页眉=字段 label，单元格按类型格式化）。',
    params: {
      table: { type: 'string', required: true, desc: '表格根节点 id（preset.insert table 的产出，或句柄）' },
      dataset: { type: 'string', required: true, desc: '数据集 id 或名称（可用句柄）' },
      cols: { type: 'number', desc: '绑定前把表格列数调整到 N（预设默认 4 列；字段更多时先扩列再绑定）' },
      fields: { type: 'array', desc: '自定义列 → 字段映射：["字段key", …]，顺序即列顺序，null 表示空列；省略 = 数据集前 N 个字段' },
      pageSize: { type: 'number', desc: '每页数据行数；省略/0 = 不分页；设置后只展示第 1 页（pageIndex=0）' },
    },
    example: { op: 'table.bind', table: '$5', dataset: '$4', cols: 4, fields: ['orderNo', 'title', 'status', 'amount'], pageSize: 5 },
    notes: [
      '默认 4 列表格只会展示数据集前 4 个字段；字段更多时传 cols:N 先扩列（最多 20 列），其余字段不显示。',
      '字段顺序与列顺序不一致、只想展示部分字段（如状态放首列、操作列放末列）时传 fields:["状态key","订单号key",…]；映射长度应等于列数。',
      '不允许手写 table 字段或表外浮状态列/假分页；状态也要作为数据集字段。',
      '灌完数据后用 table.column 给列配格式（状态标签 / 操作链接 / 金额 / 日期 / 多选框）与锁定列（lock: left/right）；table.autofit 一键按文字长度匹配列宽。',
    ],
  },
  {
    name: 'table.column',
    summary: '配置表格列：格式（纯文本/状态标签/操作链接/金额/日期/多选框）、状态规则着色、操作动作、锁定列（左/右）、列宽、颜色、字重、底色、对齐。',
    params: {
      table: { type: 'string', required: true, desc: '表格根节点 id（或句柄）' },
      col: { type: 'number', desc: '列序号（0 起，C1 = 0）；配单列时用，也可写 index' },
      columns: { type: 'array', desc: '批量配置：[{col, format, lock, w, color, bold, bg, align, rules, actions, gap, amount, dateFormat, dot}]' },
      format: { type: 'string', enum: ['text', 'status', 'action', 'amount', 'date', 'checkbox'], desc: '列格式；切格式自动补默认规则/动作/选项（checkbox 默认补勾选值/显示原文/表头全选/可点击/主色）' },
      lock: { type: 'string', enum: ['none', 'left', 'right'], desc: '锁定列：横向滚动时始终可见（操作列一般锁 right）' },
      rules: { type: 'array', desc: '状态规则：[{values:["草稿","未关联"], color:"#6B7789", bold:false, dot:true}]；命中第一条，values 留空=兜底' },
      actions: { type: 'array', desc: '操作动作：[{name:"删除", color:"#E5484D"}, {name:"查看", color:"#3E6BE0"}]；按 name 绑定 link.add 的 tableAction' },
      gap: { type: 'number', desc: '操作动作之间的间距 px，缺省 14' },
      amount: { type: 'object', desc: '金额格式：{thousand:true, decimals:2}' },
      dateFormat: { type: 'string', desc: '日期展示格式：YYYY-MM-DD / YYYY/MM/DD / YYYY年MM月DD日 / YYYY-MM-DD HH:mm:ss' },
      checkbox: { type: 'object', desc: '多选框格式（format=checkbox）：{checkedValues:["是","✓","1"], showLabel:false, selectAll:true, interactive:true, color:"#3E6BE0"}；原文命中 checkedValues 即勾选' },
      w: { type: 'number', desc: '列宽 56–640' },
      color: { type: 'string', desc: '列文字颜色（状态列按规则覆盖）' },
      bold: { type: 'boolean', desc: '列文字加粗' },
      bg: { type: 'string', desc: '列单元格底色' },
      align: { type: 'string', enum: ['left', 'center', 'right'], desc: '对齐' },
      dot: { type: 'boolean', desc: '状态列是否显示圆点，缺省 true' },
    },
    example: {
      op: 'table.column',
      table: '$5',
      columns: [
        { col: 3, format: 'status', lock: 'left', w: 120 },
        { col: 10, format: 'amount', w: 160, amount: { thousand: true, decimals: 2 } },
        { col: 11, format: 'date', w: 130, dateFormat: 'YYYY-MM-DD' },
        { col: 12, format: 'action', lock: 'right', w: 130, actions: [{ name: '删除', color: '#E5484D' }, { name: '查看', color: '#3E6BE0' }] },
        { col: 0, format: 'checkbox', w: 64, checkbox: { checkedValues: ['是', '✓', '1'], showLabel: false, selectAll: true, interactive: true, color: '#3E6BE0' } },
      ],
    },
    notes: [
      '单元格 text.content 永远保留原始值（如 7000、2026-10-16），金额/日期只在画布、导出与弹窗里格式化显示。',
      '状态列颜色由 rules 决定；操作列按 actions 渲染为多段可点文字，每段可单独配色。',
      '锁定列在导出 HTML 里用 position:sticky 实现：跟随页面横向滚动或可横滚画板，左/右多列自动累加偏移。',
      '多选框列（format:"checkbox"）：原文命中 checkbox.checkedValues 即为已勾选（默认 是/✓/√/1/true/已选/选中/y/yes）；export 预览可点切换、表头全选（只作用于当前页可见行）；点击只改运行时状态、不回写原文；showLabel 才显示原文，默认只显示 16×16 框。',
    ],
  },
  {
    name: 'table.move',
    summary: '左移 / 右移一列（列宽、格式、锁定配置与数据集字段映射一起搬）。',
    params: {
      table: { type: 'string', required: true, desc: '表格根节点 id（或句柄）' },
      from: { type: 'number', desc: '源列序号（0 起；也可写 col）' },
      to: { type: 'number', desc: '目标列序号（0 起）' },
      dir: { type: 'string', enum: ['left', 'right'], desc: '或写方向：left/right 表示相邻移动一列' },
    },
    example: { op: 'table.move', table: '$5', from: 12, to: 10 },
  },
  {
    name: 'table.autofit',
    summary: '一键智能匹配列宽：按「表头 + 全部数据」的实际文字长度 + 内边距计算（状态列含圆点、操作列按动作求和），不用逐列手填。',
    params: {
      table: { type: 'string', required: true, desc: '表格根节点 id（或句柄）' },
      col: { type: 'number', desc: '只匹配某一列（0 起）；省略 = 全部列' },
    },
    example: { op: 'table.autofit', table: '$5' },
    notes: ['结果夹在 [56, 640]，向上取整；整表一条历史记录。'],
  },
  {
    name: 'table.option',
    summary: '表格整体选项：行高、正文字号、表头字号、表头行开关、斑马纹、首列加粗（字号缺省跟主题）。',
    params: {
      table: { type: 'string', required: true, desc: '表格根节点 id（或句柄）' },
      rowh: { type: 'number', desc: '数据行行高 24–120（表头固定 42）' },
      fontSize: { type: 'number', desc: '正文字号 8–32；省略 = 主题 row.size' },
      headerFontSize: { type: 'number', desc: '表头字号 8–32；省略 = 主题 header.size' },
      header: { type: 'boolean', desc: '是否显示表头行' },
      zebra: { type: 'boolean', desc: '斑马纹' },
      headerCol: { type: 'boolean', desc: '首列是否作为行标题加粗' },
      pager: { type: 'boolean', desc: '第二十五轮 R6：导出时在表格下方画自带翻页条（上一页/页码/下一页/共 N 条）并支持点表头排序；需绑定数据集且 pageSize>0、数据超过一页', },
    },
    example: { op: 'table.option', table: '$5', rowh: 46, fontSize: 13, headerFontSize: 13 },
  },
  {
    name: 'table.theme',
    summary: '换整张表格的主题（只改外观：底色 / 表头 / 行高 / 斑马纹；不动单元格文案与数据）。',
    params: {
      table: { type: 'string', required: true, desc: '表格根节点 id（或句柄）' },
      theme: { type: 'string', required: true, desc: 'table-line | table-zebra | table-plain | table-card | table-dark | table-finance | table-compact | table-mobile | table-system' },
    },
    example: { op: 'table.theme', table: '$5', theme: 'table-dark' },
    notes: ['主题会写回它自带的 row/zebra；用户单独改过的选项不丢。已绑定表格样式的表格由样式表接管，需先 style.unbind。'],
  },
  {
    name: 'style.list',
    summary: '列出组件样式表条目（含分类、来源、引用组件数与 slots）。',
    params: { category: { type: 'string', desc: '可选：只列某一分类，如 button / input / table / shape-text' } },
    example: { op: 'style.list', category: 'button' },
    notes: ['未落盘时返回内置种子样式（按钮 4 条、输入框 1 条、表格 1 条）。'],
  },
  {
    name: 'style.create',
    summary: '新建一条组件样式：从现有组件外观抽取（传 node），或按 category + slots 直接新建。',
    params: {
      node: { type: 'string', desc: '从该组件当前外观抽取并按分类建样式；建完自动绑定到它' },
      category: { type: 'string', desc: '样式分类（不传 node 时必填）：button / input / select / table / shape-text …' },
      name: { type: 'string', desc: '样式名，缺省取该分类下一个「样式N」' },
      slots: { type: 'object', desc: '槽位表（不传 node 时用），如 {box:{fill:"#3E6BE0",radius:8}, text:{color:"#FFFFFF"}}' },
    },
    example: { op: 'style.create', node: '$3', name: '样式3' },
    notes: ['本地新建（origin=local）；同分类内名称自动编号，不传 name 时如「样式3」。'],
  },
  {
    name: 'style.update',
    summary: '修改样式条目：改单个槽位字段并联动所有引用组件；也可整份替换 slots 或改名。',
    params: {
      style: { type: 'string', required: true, desc: '样式 id 或样式名（支持句柄）' },
      slot: { type: 'string', desc: '槽位名：box / text / state / surface / header / row / divider / padding …' },
      field: { type: 'string', desc: '字段名：fill / strokeColor / radius / color / fontSize / fontWeight …' },
      value: { type: 'any', desc: '新值；颜色可写 #RRGGBB 或 {令牌名}' },
      clear: { type: 'boolean', desc: 'true = 删除该字段（回到组件原样）' },
      slots: { type: 'object', desc: '整份替换槽位表（与 slot/field 二选一）' },
      name: { type: 'string', desc: '同时改名' },
      groupTag: { type: 'string', desc: '同时改展示分组标签' },
    },
    example: { op: 'style.update', style: '样式1', slot: 'box', field: 'fill', value: '#E54D42' },
    notes: [
      '一次事务：所有引用该样式的按钮/输入框/表格等同步变化，可用 Ctrl+Z 撤销。',
      '按钮示例槽位：box{fill,strokeColor,strokeWidth,radius,h}、text{color,fontSize,fontWeight}、state{hoverFill,selectedFill,disabledFill,…}；表格示例：surface/header/row/divider/padding。',
    ],
  },
  {
    name: 'style.rename',
    summary: '重命名样式或改展示分组标签。',
    params: {
      style: { type: 'string', required: true, desc: '样式 id 或样式名' },
      name: { type: 'string', required: true, desc: '新名称' },
      groupTag: { type: 'string', desc: '展示分组标签（可选）' },
    },
    example: { op: 'style.rename', style: '样式1', name: '主按钮' },
  },
  {
    name: 'style.duplicate',
    summary: '复制一条样式（同分类，名称自动取该分类下一个「样式N」，来源记为本地）。',
    params: { style: { type: 'string', required: true, desc: '样式 id 或样式名' } },
    example: { op: 'style.duplicate', style: '主按钮' },
  },
  {
    name: 'style.bind',
    summary: '把组件显式绑定到某条同分类样式（真引用：以后改样式会联动它）。',
    params: {
      style: { type: 'string', required: true, desc: '样式 id 或样式名' },
      node: { type: 'string', desc: '单个组件根 id（支持句柄）' },
      nodes: { type: 'array', desc: '多个组件根 id 数组' },
    },
    example: { op: 'style.bind', style: '主按钮', nodes: ['$2', '$3'] },
    notes: ['分类不匹配的组件会被跳过；表格/控件子层会自动归并到根。'],
  },
  {
    name: 'style.unbind',
    summary: '解除组件与样式的绑定（保留当前外观，之后可手改）。',
    params: {
      node: { type: 'string', desc: '单个组件根 id' },
      nodes: { type: 'array', desc: '多个组件根 id 数组' },
    },
    example: { op: 'style.unbind', node: '$3' },
  },
  {
    name: 'style.delete',
    summary: '删除样式条目；有引用时必须明确如何处置引用组件。',
    params: {
      style: { type: 'string', required: true, desc: '样式 id 或样式名' },
      onReferenced: { type: 'string', enum: ['rebind', 'unbind'], desc: '有引用时必填：rebind=改绑同分类其它样式；unbind=解除绑定保留外观' },
    },
    example: { op: 'style.delete', style: '样式3', onReferenced: 'rebind' },
  },
  {
    name: 'style.importTemplate',
    summary: '导入平台样式模板（{name,version,tokens,styles}）：按 sourceKey/id 合并，本地新建样式不被覆盖，并激活平台模式。',
    params: { template: { type: 'object', required: true, desc: '平台样式模板对象（同平台其它文件导出的样式表 + 令牌）' } },
    example: { op: 'style.importTemplate', template: { name: 'OTC运营平台', version: '1.0', tokens: {}, styles: [] } },
    notes: ['平台模式下（doc.platform 存在），preset.insert 会按推荐默认样式自动绑定（按钮→样式1，输入框→输入框样式1，表格→表格样式1）。'],
  },
  {
    name: 'style.migrate',
    summary: '把未绑定样式的组件按外观指纹匹配到同分类样式并绑定（迁移向导用，外观完全一致的才自动绑）。',
    params: {
      node: { type: 'string', desc: '可选：只迁移这个节点' },
      nodes: { type: 'array', desc: '可选：只迁移这些节点；省略 = 全文件' },
    },
    example: { op: 'style.migrate' },
  },
  {
    name: 'table.coladd',
    summary: '给表格新增一列（默认追加到末尾；新列带表头与每行空单元格）。',
    params: {
      table: { type: 'string', required: true, desc: '表格根节点 id（或句柄）' },
      index: { type: 'number', desc: '插入位置（0 起）；省略 = 末尾' },
    },
    example: { op: 'table.coladd', table: '$5' },
    notes: ['新列宽 96、左对齐；写表头用 text.set。'],
  },
  {
    name: 'table.coldel',
    summary: '删除表格的一列（至少保留 1 列；含该列所有单元格）。',
    params: {
      table: { type: 'string', required: true, desc: '表格根节点 id（或句柄）' },
      index: { type: 'number', required: true, desc: '列序号（0 起；也可写 col）' },
    },
    example: { op: 'table.coldel', table: '$5', index: 3 },
  },
  {
    name: 'states.make',
    summary: '以指定画板为基准帧，生成「默认 / 空态 / 加载 / 异常」状态组（含占位块与重试连线）。',
    params: { frame: { type: 'string', required: true, desc: '基准画板 id（或句柄）' } },
    notes: ['返回 id（第 0 个状态）与 ids 数组（全部状态帧）。'],
  },
  {
    name: 'link.add',
    summary: '给叶子图元（rect/ellipse/text/line/image 或 frame）添加交互连线；表格「操作列」的动作链接挂在表格根上并带 tableAction。不能把普通连线挂在 group 根上（导出不生成 group 元素，连线失效）。',
    params: {
      node: { type: 'string', required: true, desc: '源节点 id（或句柄）；必须是叶子图元、frame，或「带 tableAction 的表格根」（也可写 source）' },
      action: { type: 'string', required: true, desc: '动作 id，见 quickRef.actions；navigate 必填 to' },
      trigger: { type: 'string', desc: '触发器，缺省 click；见 quickRef.triggers' },
      to: { type: 'string', desc: 'navigate 的目标画板 id；cond 时作为成立分支目标（也可写 target）' },
      transition: { type: 'string', desc: '转场：navigate 缺省 slide，其余缺省 fade；可选 none/dissolve/fade/slide/push/move/smart/move-out/slide-out' },
      duration: { type: 'number', desc: '转场时长 ms，缺省 220' },
      url: { type: 'string', desc: 'action=url 时的外部地址' },
      varName: { type: 'string', desc: 'action=setvar 时的变量名' },
      value: { type: 'string', desc: 'action=setvar 时的写入值' },
      modal: { type: 'string', desc: 'action=openmodal 时的弹窗画板 id' },
      float: { type: 'object', desc: 'action=float.open/close/toggle 时：{nodeId:"<浮窗根 id>"}（也可直接写字符串 id）' },
      when: { type: 'object', desc: 'action=cond 的旧式条件：{varName, op, value, otherwiseFrameId}' },
      scroll: { type: 'object', desc: 'action=scroll 时：{to:"top"|"bottom"}' },
      tableAction: { type: 'string', desc: '表格操作链接：与 table.column 的 actions[].name 同名（如「删除」「查看」）；sourceNodeId = 表格根，导出/预览只让该动作文字可点' },
      targetNode: { type: 'string', desc: 'show/hide/toggle/settext 的目标图层 id（可写 showNode）' },
      effect: { type: 'string', desc: 'show/hide/toggle 的动画：none/fade/slide，缺省 none' },
      effectMs: { type: 'number', desc: '显隐动画时长 ms，缺省 220' },
      text: { type: 'string', desc: 'action=settext 的新文案' },
      then: { type: 'array', desc: '后续动作队列：[{action:"show", targetNode, effect}, {action:"navigate", to}, {action:"settext", targetNode, text}, {action:"setvar", varName, value, mode}]' },
    },
    example: { op: 'link.add', node: '$7', action: 'navigate', to: '$1', transition: 'slide' },
    notes: [
      '表格操作链接写法：{op:"link.add", node:"<表格根id>", tableAction:"查看", action:"navigate", to:"<详情帧>"}；删除弹确认框：{op:"link.add", node:"<表格根id>", tableAction:"删除", action:"show", targetNode:"<确认弹窗id>", effect:"fade"}。',
      '浮窗写法：{op:"link.add", node:"<按钮叶子id>", action:"float.open", float:{nodeId:"<浮窗根id>"}}；关闭按钮同样挂 float.close。关闭方式（遮罩/Esc）由 float.config 决定，不必再画一个假遮罩层。',
      'op 未透传的高级参数：coverBox / passthrough / key / triggerMs / cond 条件树 / setimage / transform / list / panelState / submit / variant / scrollin / setvarmode。确需时按 docs/ai-authoring.md §9.4 直接给 prototype.links 补一条完整 PrototypeLink。',
      '上层没有连线的图层默认命中穿透，点上去会触发底层连线；同源同目标同触发（且同 tableAction）会被拒绝；源与目标不能相同帧。',
      '用 link.remove 按 id / 来源节点 / tableAction 删除旧交互（重做表格操作列前先清掉旧单元格连线）。',
    ],
  },
  {
    name: 'link.remove',
    summary: '删除交互连线：按 id、或按来源节点（可再加 tableAction 只删某个表格动作）。',
    params: {
      id: { type: 'string', desc: '连线 id' },
      node: { type: 'string', desc: '来源节点 id（也可写 source）；省略 id 时删除该节点全部连线' },
      tableAction: { type: 'string', desc: '只删该表格动作名对应的连线（配合 node = 表格根）' },
    },
    example: { op: 'link.remove', node: '<表格根id>', tableAction: '查看' },
  },
  {
    name: 'component.make',
    summary: '把节点转为主组件。',
    params: { node: { type: 'string', required: true, desc: '节点 id（或句柄）' } },
  },
  {
    name: 'component.instance',
    summary: '在主组件所在活动画板插入一个实例。',
    params: { component: { type: 'string', required: true, desc: '主组件根节点 id（或句柄）' } },
  },
  {
    name: 'component.clear',
    summary: '第二十五轮 R11：清掉伪母版标（isComponent）——默认只清块级（控件 / 表格 / 列表 / 面板 / 浮窗），blockOnly:false 清全部。',
    params: { blockOnly: { type: 'boolean', desc: '默认 true（只清块级）；false = 全部 isComponent 都清' } },
  },
];

export const QUICK_REF = {
  coordinates: '所有节点 x/y 都是画布绝对坐标。仅 node.add 的 x/y 与 preset.insert 的 at 相对目标画板左上角。group 的 x/y/w/h 必须等于子层包围盒。',
  paintOrder: '父节点 children 数组顺序 = 绘制顺序，越靠后越在上。frame/group 拥有 children；group 不生成导出 DOM，不能作为交互源。',
  nodeDefaults: {
    rotation: 0, visible: true, locked: false, opacity: 1, fill: null, stroke: null, radius: 0, shadow: 'none',
    transparentFill: '#FFFFFF00（不要用 null 做透明底）',
    textRequiredFields: ['content', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'align'],
  },
  table: {
    createWith: 'preset.insert {preset:"table"}',
    defaultSize: '4 列 × 3 行；列宽 [104,216,96,104] 合计 520；表头高 42；行高 54；主题 table-line',
    constants: { headerH: 42, defaultRowH: 54, padX: 16, minColW: 56, maxColW: 640, maxCols: 20, maxRows: 50 },
    invariants: [
      'root.w = Σ cols[i].w；root.h = (header?42:0) + 数据行数×rowh',
      'root.x/y 是表格左上角；root.w/h 覆盖全表；子节点均为画布绝对坐标',
      'cells[行][列] 全部是非空 text 节点 id；cells.length = rules.length = (header?1:0)+rowFills.length',
      'children 顺序固定：[surface, headerFill, ...rowFills, ...rules, ...cells 按行展开]',
      '列文字 x = root.x + Σ(前序列宽) + 16；行文字 y = 行顶 + (rowh - fontSize*1.35)/2；w = max(24, col.w-32)',
      '表格之后不得有与表格重叠的同级节点',
    ],
    themes: ['table-line', 'table-zebra', 'table-plain', 'table-card', 'table-dark', 'table-finance', 'table-compact', 'table-mobile', 'table-system'],
    pagination: '第二十五轮：table.bind pageSize + table.option {"pager":true} 就是真分页（运行时按数据集真实行数翻页 + 点表头排序）；数据不超过一页时不要画分页器，分页数字必须与真实页数一致。',
    columnConfig: 'table.column 配列：format(text/status/action/amount/date)、rules(状态规则)、actions(操作动作)、lock(none/left/right)、w/color/bold/bg/align；table.move 移列；table.autofit 按文字长度一键匹配列宽。',
    lock: '锁定列导出为 position:sticky（左/右累加偏移），跟随页面或画板横向滚动；操作列一般 lock:"right"，状态列可 lock:"left"。',
    actionLinks: '操作列动作绑定：link.add 的 node = 表格根、tableAction = 动作名（与 actions[].name 一致）；每个动作各自一条连线，可 navigate / show / toggle / settext…',
  },
  control: {
    createWith: 'preset.insert（表单 15 种 + 按钮 8 种：主要按钮/次要按钮/文字按钮/危险按钮/图标按钮/带图标按钮/分段按钮/页码按钮，插入即自动带 control）',
    kinds: ['input', 'textarea', 'select', 'switch', 'stepper', 'rating', 'slider', 'radio', 'checkbox', 'button'],
    presetChildNames: { input: ['字段标签', '输入框底', '占位文案'], 'input-row': ['字段标签', '输入框底', '占位文案', '下拉箭头', '必填标识'], 'select-row': ['字段标签', '输入框底', '占位文案', '下拉箭头', '必填标识'], select: ['字段标签', '选择框底', '选中值', '下拉箭头'], switch: ['轨道', '滑块', '开关说明'], 'switch-row': ['字段标签', '轨道', '滑块', '必填标识'], stepper: ['步进器底', '减号', '数值', '加号'], 'stepper-row': ['字段标签', '步进器底', '减号', '数值', '加号', '必填标识'], radio: ['选项1圆', '选项1文字'], 'radio-row': ['字段标签', '选项1圆', '选项1文字', '必填标识'], checkbox: ['选项1框', '选项1文字'], 'checkbox-row': ['字段标签', '选项1框', '选项1文字', '必填标识'], rating: ['星标', '分数'], 'rating-row': ['字段标签', '星标', '分数', '必填标识'], slider: ['轨道', '已选进度', '滑块'], 'slider-row': ['字段标签', '轨道', '已选进度', '滑块', '必填标识'], '主要按钮': ['按钮底', '按钮文字'], '次要按钮': ['按钮底', '按钮文字'] },
    note: '不要手写 control，不要用静态 rect 冒充输入框/按钮；控件根 group 的 bbox 必须等于子层包围盒。行内版式 8 种：input-row / select-row / radio-row / checkbox-row / switch-row / stepper-row / rating-row / slider-row，都有 标签 + 控件 + 框后 * + labelGap。按钮预设 8 种插入即 button 控件；静态按钮可用 control.convert 把底框+文字包组转控件（自动迁移连线）。第二十五轮 R8：下拉可写 multiple（多选，值逗号分隔）/ filterable（可搜索）/ selectAll:false（多选展开层不要「全选」行）；R2/R1：控件可被 show/hide 显隐（不随 page 初始值影响）。',
  },
  float: {
    createWith: 'preset.insert {preset:"float-window"}；默认隐藏，编辑态仍可选中',
    nested: 'preset.insert {preset:"table", frame:"<浮窗根 id>", at:[20,76]}；表格/控件与页面里走同一套流程',
    config: 'float.config 配 placement/mask/closeOnMask/closeOnEsc/zIndex/topmost/animation/duration/exclusiveGroup',
    actions: 'float.open / float.close / float.toggle 的 float:{nodeId} 指向浮窗根；连线仍挂叶子图元（关闭按钮也可用预设里的「关闭按钮底」）',
    rules: '默认隐藏用 float.defaultOpen，不要用 visible:false；topmost 抬到 9999，遮罩用 zIndex-1；旧 openmodal 画板弹窗继续兼容',
  },
  triggers: ['click', 'dblclick', 'longpress', 'hover', 'delay', 'drag', 'leave', 'down', 'up', 'hovering', 'keydown', 'load'],
  actions: ['navigate', 'back', 'url', 'scroll', 'none', 'variant', 'scrollin', 'setvar', 'setvarmode', 'cond', 'openmodal', 'switchmodal', 'closemodal', 'setstate', 'submit', 'show', 'hide', 'toggle', 'settext', 'setimage', 'transform', 'list', 'float.open', 'float.close', 'float.toggle'],
  linkSourceRule: 'link 的 sourceNodeId 必须是叶子图元（rect/ellipse/text/line/image）或 frame，绝不能是普通 group；唯一例外是 button 控件根（control.kind=button 的 group），它的连线由导出后的原生 <button> 接管（control.convert 会自动迁移）。上层无连线图层默认穿透。',
  tokens: {
    colors: { brand: '#3E6BE0', brandSoft: '#E8EEFB', ink: '#141A26', mute: '#6B7789', faint: '#9AA5B8', line: '#E3E8F0', surface: '#F4F6FA', success: '#12A05C', danger: '#E5484D', warning: '#D97706' },
    fontSize: { title: 18, body: 13, caption: 11 },
    radius: { card: 10, control: 8, soft: 6 },
    canvas: { mobile: '390x844', webAdmin: '1440x1024' },
  },
  gateLimits: 'gate 只查连线参数/结构引用/资源/体积/未知字段/游离色/孤儿数据集，不查表格几何一致性、group bbox、控件完整性、遮挡、假数据、假分页、缺字形、布局空白。必须 export --png 读图并按 docs/ai-authoring.md §10 清单自查。',
};

export const SERVER_INSTRUCTIONS = [
  '你是 Asoar 原型作者。开始生成或修改 .as 前，先读取资源 asr://guide/authoring（完整的 AI 作者规范，必须遵守）；上下文紧张时先读 asr://guide/short（铁律 + 工作流 + 交付清单，约 1/5 体积）。',
  '硬规则：',
  '1) 只用 asr_* 工具 / asoard ops 修改文档，禁止手写整份 .as JSON；改前先 asr_inspect 拿真实节点 id。',
  '2) 坐标是画布绝对坐标；node.add 的 x/y 与 preset.insert 的 at 才是相对画板的偏移。',
  '3) 表格只走 preset.insert {preset:"table"} → asr_dataset import → asr_table bind；禁止手写 table 字段、表外浮状态列、假分页；状态列进数据集。',
  '4) 输入/下拉等表单控件只用 preset.insert（自动带 control）；禁止静态 rect 冒充输入框。按钮也走 8 种按钮预设（插入即 button 控件），或 control.convert 转换已有静态按钮。',
  '5) asr_link 必须挂在叶子图元（rect/text 等）上，不能挂普通 group 根（导出会失效）；唯一例外是 button 控件根，它的连线由 <button> 接管。',
  '6) children 顺序即绘制顺序；后加的底块会盖住前面的内容。',
  '7) 浮窗只走 preset.insert {preset:"float-window"} → float.config → link.add {action:"float.open"/"float.close"}；默认隐藏用 float.defaultOpen，不要用 visible:false；表格可 preset.insert {frame:"<浮窗根 id>"} 直接放进去。',
  '8) 交付前必须 asr_gate 无阻断，并用 asr_export 导出 PNG 亲自读图，按规范 §10 清单修正；gate 通过不等于完成。',
  '9) 第二十五轮（复盘）新口径：show/hide/toggle 的 targetNode 可以是组根 / 面板根（整棵子树级联显隐，不要再拆叶子）；表格分页用 table.option {pager:true}（真翻页 + 点表头排序）；行内 action 的 settext 支持 {{字段}} 取当前行；下拉多选用 control.set {multiple:true} / {filterable:true} / {selectAll:false}（不要全选行）；group 加 scroll 可做容器独立滚动；悬空引用可用 CLI asoard fix <file.as> --prune 清理。',
  '9) 改完自检：asr_diff {against:"last"} 与上一份留档比差异；改坏了 asr_undo 回退一份。灵活看结构用 asr_inspect {node:<id>, brief:true}（任意容器子树 + 省坐标）；CLI 还有 asoard map（一屏工程地图）。',
  '10) 导出位置记忆（第三十三轮）：asr_export 导出成功会把「上次导出的绝对路径 + 实际生效选项」写进 .as 的 export.lastHtml 并保存（record:false 可关）。之后改完内容只传 asr_export {last:true} 即可一键覆盖上次位置（不必再给 html，也不受工作区限制；与 html 二选一）；CLI 等价：asoard export <file.as> --last（--html 导出新位置同样会记账）。',
  '机器可读入口：asr://schema/op、asr://schema/doc、asr://presets；CLI 等价：asoard guide [--short] / asoard ops [名字]。',
].join('\n');