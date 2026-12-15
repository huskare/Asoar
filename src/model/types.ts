/**
 * Asoar 文档模型（MVP）
 *
 * 设计原则与 04-tech 文档一致：
 * 1. 单一真相：画布、面板、预览、导出全部从这份规范化 JSON 派生。
 * 2. 规范化存储：节点按 id 存在 map 中，父子关系用 id 数组，顺序即绘制顺序。
 * 3. 坐标统一为“画布绝对坐标”，帧是唯一裁剪容器；MVP 不做旋转与嵌套变换，
 *    用最小复杂度换取拖拽/缩放的可预测性与导出一致性。
 */

// 命名样式是文档的一部分（componentStyles），但它的结构定义在 styles.ts 里，
// 与令牌、补丁共处一处便于对照阅读；这里只做类型引用，编译后不会留下运行时循环依赖。
import type { ComponentStyle } from './styles';

export type NodeId = string;
export type AssetId = string;

/** 帧 / 编组 / 基础图元。line 用 points 描述折线（用于图表趋势线）。 */
export type NodeType = 'frame' | 'group' | 'rect' | 'ellipse' | 'line' | 'text' | 'image';

/** 填充：纯色 hex、线性渐变、或空。 */
export type FillValue = string | { type: 'linear'; from: string; to: string; angle: number } | null;

export interface Stroke {
  color: string;
  width: number;
}

/** 阴影档位：与设计稿的 sm / md / lg 口径一一对应。 */
export type ShadowKind = 'none' | 'sm' | 'md' | 'lg';

/**
 * 自定义投影（A3）：逐节点的 X/Y/模糊/颜色。
 * 与档位并存而不是替换：旧文档里的 'sm' 这类字面量继续按档位解释，
 * 只有用户在右栏真正拖过参数才落成这个对象，避免全量迁移。
 */
export interface ShadowSpec {
  x: number;
  y: number;
  blur: number;
  color: string;
}

/** 生效值 = 档位或自定义参数。 */
export type ShadowValue = ShadowKind | ShadowSpec;

export interface TextStyle {
  content: string;
  /** 未设置时使用编辑器默认字体栈（Segoe UI / PingFang SC / 微软雅黑）。 */
  fontFamily?: string;
  fontSize: number;
  fontWeight: number;
  /** 斜体：V7 快捷键 Ctrl+I 使用；缺省按正体处理，旧文档无需迁移。 */
  italic?: boolean;
  lineHeight: number;
  letterSpacing: number;
  color: string;
  align: 'left' | 'center' | 'right';
  /**
   * 第六轮 T0：自动高度。
   * 缺省（undefined）= 固定高度，旧文档几何一个像素都不变；
   * 只有新建文本或用户显式打开时才是 true，写入文案后按度量结果撑高节点 h。
   */
  autoH?: boolean;
}

export interface ImageProps {
  assetId: AssetId;
  fit: 'cover' | 'contain' | 'fill';
}

/* ---------------- 表格（第五轮：结构化组件） ----------------
 * 表格在文档里仍然是「group 根 + 普通图元」，只是根节点多了一份结构描述：
 * - 画布/预览/导出完全不需要理解 table（继续按普通节点渲染），旧文档没有这个字段也不受影响；
 * - 结构（几列、几行、列宽、对齐、单元格对应哪几个 text）只存在这一处，
 *   所以「加一列」是改结构 + 重建几何，而不是让用户去复制 4 个图层再手拉 x。
 * - 文案只有一份：永远存在 text 节点的 content 里，结构里只存 id 映射，不做文案副本。
 */
export interface TableColumn {
  /** 列宽（含左右内边距）。 */
  w: number;
  align: 'left' | 'center' | 'right';
  /** 数字列：等宽数字 + 默认右对齐（财务/对账场景）。 */
  numeric?: boolean;
}

export interface TableModel {
  cols: TableColumn[];
  /** 是否有表头行（cells[0] 即表头行）。 */
  header: boolean;
  /** 首列是否作为行标题加粗。 */
  headerCol: boolean;
  /** 数据行行高。 */
  rowh: number;
  zebra: boolean;
  /** 当前表格主题 id（见 tableThemes.ts），空表示未套主题（用描边默认）。 */
  themeId: string;
  /** cells[行][列]：行 0 为表头（header=true 时）。 */
  cells: NodeId[][];
  /** 行分割线，长度 = 行数（含表头）。 */
  rules: NodeId[];
  /** 容器底。 */
  surface: NodeId;
  /** 表头底色块，header=false 时隐藏。 */
  headerFill?: NodeId;
  /** 每行的底色块（斑马纹/行填充的落点），长度 = 数据行数。 */
  rowFills: NodeId[];

  /* ---------------- 第六轮 T3：绑定数据集 ----------------
   * 表格只描述“怎么排”，数据在 doc.datasets 里；这三个字段都缺省，
   * 缺省时行为与第五轮完全一致（文案仍然是 cells 里的 text.content）。
   */
  /** 数据源 id；缺省 = 未绑定，仍按手填矩阵渲染。 */
  datasetId?: string;
  /** 列序号 → 字段 key（null = 该列不绑定，保留手填值）。 */
  fieldMap?: (string | null)[];
  /** 每页数据行数；0 / 缺省 = 不分页。 */
  pageSize?: number;
  /**
   * 分页时本表承载第几页（从 0 起）。
   * 需求只列了三个字段；这一项是为了「重新应用数据」能认回自己的切片而补的，
   * 缺省 = 0，旧文档与未分页表格完全不受影响。
   */
  pageIndex?: number;
}

/* ---------------- 第七轮 T0：控件模型 ---------------- */

export type ControlKind =
  | 'input'
  | 'textarea'
  | 'select'
  | 'switch'
  | 'stepper'
  | 'rating'
  | 'slider'
  | 'radio'
  | 'checkbox';

export interface ControlOption {
  value: string;
  label: string;
  /** radio / checkbox：视觉上代表该选项的图层（圆或框），运行时只改它的选中样式。 */
  nodeId?: NodeId;
  /** 选项文字图层，转换时从预设里读出来。 */
  textNodeId?: NodeId;
}

/**
 * 控件声明。全部可选行为都基于字符串值，运行时零表达式解析；
 * 视觉仍由预设图层负责，这里是“行为 + 校验 + 取值”的唯一来源。
 */
export interface ControlSpec {
  kind: ControlKind;
  /** 字段名：提交 JSON 的 key，也是值总线与条件判断用的名字。 */
  name: string;
  label?: string;
  placeholder?: string;
  required?: boolean;
  minLen?: number;
  maxLen?: number;
  min?: number;
  max?: number;
  step?: number;
  pattern?: string;
  patternHint?: string;
  /** 设计期初值（字符串，数字型控件也存字符串，避免导出两份口径）。 */
  value?: string;
  options?: ControlOption[];
  /** 底框：输入框底 / 选择框底 / 轨道 / 步进器底。 */
  boxNodeId?: NodeId;
  /** 静态文案层：输入框占位、下拉选中值、步进器数值（导出后隐藏，由原生控件接管）。 */
  textNodeId?: NodeId;
  /** slider：已选进度与滑块，运行时跟着值挪。 */
  progressNodeId?: NodeId;
  knobNodeId?: NodeId;
  /** rating：分数文字（4.8 那层），跟着星数一起更新。 */
  scoreNodeId?: NodeId;
}

export interface SceneNode {
  id: NodeId;
  type: NodeType;
  name: string;
  parentId: NodeId | null;
  /** 仅 frame / group 拥有；顺序 = 绘制顺序（后者在上）。 */
  children?: NodeId[];
  /** 画布绝对坐标。 */
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  visible: boolean;
  locked: boolean;
  opacity: number;
  fill: FillValue;
  stroke: Stroke | null;
  radius: number;
  shadow: ShadowValue;
  text?: TextStyle;
  image?: ImageProps;
  /** line 专用：相对 x/y 的折线点 [x1,y1,x2,y2,...]。 */
  points?: number[];

  /**
   * 表格结构（仅表格 group 根节点拥有，第五轮 T1）。
   * 缺省 = 普通 group，画布/导出/预览行为与旧版完全一致。
   */
  table?: TableModel;

  /**
   * 可交互控件（第七轮 T0）。
   * 只加字段、不新增节点类型：常规图层仍是常规图层，控件根（通常是信息录入预设的 group）
   * 额外声明“运行时在这些图层上盖一个原生控件”。
   * 缺省 = 纯静态图层，画布 / 导出 / 预览与旧版完全一致。
   */
  control?: ControlSpec;

  /* ---------------- 组件 / 母版（P1） ----------------
   * 约定：
   * - 主组件：在普通节点上打 isComponent 标记，节点本身仍是画布上的可编辑图层；
   * - 实例：instanceOf 指向主组件根节点，实例子树是“物化副本”（普通 SceneNode），
   *   因此画布、预览、导出都不需要理解组件语义，导出时天然展开实例；
   * - masterId：实例副本到主组件对应节点的映射，用于覆盖定位与同步；
   * - overrides：实例根节点上的覆盖表，key 为 masterId；x/y 以“相对实例原点”保存，
   *   这样移动实例不会让覆盖坐标失效。
   */
  isComponent?: boolean;
  /** 实例根节点指向主组件根节点。 */
  instanceOf?: NodeId;
  /** 物化副本对应的主组件节点 id。 */
  masterId?: NodeId;
  /** 仅实例根节点拥有：覆盖表（key = masterId）。 */
  overrides?: Record<NodeId, Partial<SceneNode>>;
  /**
   * 当前套用的命名样式 id（见 styles.ts 的 ComponentStyle）。
   * 只作为“显示归属”的标记：手动改填充/描边/圆角/阴影/文字色时会自动清空，
   * 避免右栏还显示着旧样式名。真正生效的永远是节点自己的属性。
   */
  styleId?: string;

  /* ---------------- 第六轮 T5：数据绑定 ----------------
   * 只给文本节点用：行上下文（哪条数据）+ 可选字段（等价于 {{field}} 的静态写法）。
   * 缺省 = 不绑定，按原型变量与原文解析。
   */
  bind?: {
    datasetId?: string;
    /** 行序号（从 0 起）；缺省取 0，即首行。 */
    row?: number;
    /** 单字段直绑：内容为空时用它填；{{字段}} 插值仍以行上下文为准。 */
    field?: string;
  };

  /* ---------------- 第六轮 T4：状态四态 ----------------
   * 挂在帧上：stateOf = 基准帧 id（空/加载/异常帧指向默认帧），stateKind = 该帧代表哪一态。
   * 缺省 = 普通帧，旧文档零迁移。
   */
  stateOf?: NodeId;
  stateKind?: 'base' | 'empty' | 'loading' | 'error';

  /* ---------------- 第九轮 S4 / A4：溢出滚动与固定 ----------------
   * 挂在帧上：scroll 决定这个帧导出后是不是可滚动容器；
   * scrollReset 决定切回该帧时是否回到顶部（缺省 true，与旧版“总是从头看”一致）。
   * 挂在子层上：pin 让它在滚动时贴住左边或顶部（滚动固定）。
   */
  scroll?: ScrollDir;
  scrollReset?: boolean;
  pin?: PinSide;

  /**
   * 第十一轮：动态面板（Dynamic Panel）。
   * 面板仍然是 group（容器语义、子树、命中、撤销全部复用），只是多了一份状态机描述：
   * - children 里放的是「状态节点」，每个状态节点也是一个 group，里面才是用户图层；
   * - 只有 panel.activeIndex 指向的状态参与画布渲染与导出首屏；
   * - 缺省 = 普通 group，旧文档零迁移。
   */
  panel?: PanelSpec;

  /**
   * 第十四轮：简化版列表数据集。
   * 缺省 = 普通容器（画布按子层原样渲染），旧文档零迁移。
   */
  list?: ListSpec;

  /**
   * 第十五轮：网页页面模式。
   * 挂在画板（帧）上，缺省 = 普通设备画板，旧文档零迁移。
   * 开启后画板不再是固定尺寸的卡片：宽高随内容无限延伸，导出与预览铺满视口。
   */
  page?: PageStyle;
}

/** 动态面板的一个状态。真正的容器是 doc.nodes[state.id]（一个 group）。 */
export interface PanelState {
  id: NodeId;
  name: string;
}

/**
 * 动态面板描述。
 * 只描述“状态集合 + 面板级开关”，动画参数放在连线上（link.transition），
 * 这样同一面板的不同热区可以用不同动画，符合面板状态动作的用法。
 */
export interface PanelSpec {
  states: PanelState[];
  /** 画布/预览默认显示哪个状态（运行时会被 setstate 改写）。 */
  activeIndex: number;
  /** Fit to content：面板尺寸跟随当前状态。 */
  fit: 'fixed' | 'content';
  /** 面板内滚动方向；none = 裁剪。 */
  scroll: ScrollDir;
  /** 是否裁剪超出面板的内容（fit=content 时通常也无所谓）。 */
  clip: boolean;
  /** 允许鼠标/触摸左右滑动切换。 */
  swipe: boolean;
  /** 固定到浏览器视口（不是相对画板）。 */
  pinViewport?: {
    side: 'top' | 'bottom' | 'left' | 'right';
    margin: number;
    front: boolean;
  };
  /** 默认切换动画；连线没配动画时用它。 */
  transition?: {
    type: TransitionType;
    duration: number;
    direction?: 'left' | 'right' | 'up' | 'down';
    easing?: PrototypeLink['transition']['easing'];
  };
}

/**
 * 第十四轮：简化版列表数据集（中继器的替代）。
 * 挂在容器（group）上：一个模板子层 + 一份数据集，运行时按行克隆、排序、过滤、分页。
 * 只描述“怎么排”，数据仍在 doc.datasets 里；缺省 = 普通容器，旧文档零迁移。
 */
export interface ListSpec {
  datasetId: string;
  /** 模板：容器的一个直接子节点（通常是组），每行克隆它。 */
  templateId?: NodeId;
  /** 行间距（px）。 */
  rowGap: number;
  /** 每页条数；0 = 不分页（全部显示）。 */
  pageSize: number;
  /** 排序字段 + 方向。 */
  sortKey?: string;
  sortDir?: 'asc' | 'desc';
  /** 过滤条件。 */
  filterKey?: string;
  filterOp?: 'eq' | 'neq' | 'has' | 'gt' | 'lt';
  filterValue?: string;
}

export interface Page {
  id: string;
  name: string;
  frameIds: NodeId[];
}

/**
 * 转场类型（第四轮扩充到 6 种）。
 * 旧值 slide-left / slide-right 仍保留在联合类型里：它们可能存在于已保存的文档中，
 * 读取时由 model/prototype.ts 的 resolveTransition 统一归一成 slide + 方向，
 * 因此不需要任何迁移脚本。
 */
export type TransitionType =
  | 'none'
  | 'dissolve'
  | 'fade'
  | 'slide'
  | 'push'
  | 'move'
  /** 第九轮 S1：按图层名跨帧插值（智能动画）。 */
  | 'smart'
  /** 第九轮 S2：旧帧带着方向离场（移出 / 滑出）。 */
  | 'move-out'
  | 'slide-out'
  | 'slide-left'
  | 'slide-right';

/**
 * 触发器。前 5 个是第四轮就有的主触发，后 5 个是第五轮补的 P2：
 * drag 拖拽 / leave 鼠标移出 / down 按下 / up 松开 / hovering 悬停时。
 */
export type PrototypeTriggerId =
  | 'click'
  | 'dblclick'
  | 'longpress'
  | 'hover'
  | 'delay'
  | 'drag'
  | 'leave'
  | 'down'
  | 'up'
  | 'hovering'
  /** 第十四轮：键盘按键按下时（全画板监听，热区只需存在即可）。 */
  | 'keydown'
  /** 第十四轮：载入时（每次进入该帧立即触发一次）。 */
  | 'load';

/**
 * 动作。第四轮 5 个 + 第五轮 6 个 P2：
 * variant 变体切换 / scrollin 容器内滚动 / setvar 设置变量 /
 * cond 条件判断 / openmodal 打开弹窗 / closemodal 关闭弹窗。
 */
export type PrototypeActionId =
  | 'navigate'
  | 'back'
  | 'url'
  | 'scroll'
  | 'none'
  | 'variant'
  | 'scrollin'
  | 'setvar'
  /** 第九轮 A2：切换整组变量（明暗 / 登录态这类模式）。 */
  | 'setvarmode'
  | 'cond'
  | 'openmodal'
  /** 第九轮 A3：弹窗之间直接替换，不先关再开。 */
  | 'switchmodal'
  | 'closemodal'
  /** 第十一轮：设置动态面板状态（指定 / next / prev / 停止循环）。 */
  | 'setstate'
  /** 第七轮 T4：校验当前页全部控件 → 打包结果 → 下载/复制/跳结果帧。 */
  | 'submit'
  /* ---------------- 第十四轮：Axure 主干动作 ---------------- */
  /** 显示 / 隐藏 / 切换显隐（作用在指定图层上）。 */
  | 'show'
  | 'hide'
  | 'toggle'
  /** 设置文本 / 设置图像（作用在指定图层上）。 */
  | 'settext'
  | 'setimage'
  /** 变换：移动 / 旋转 / 大小 / 透明度 / 层级。 */
  | 'transform'
  /** 简化版列表数据集：排序 / 过滤 / 翻页 / 每页条数。 */
  | 'list';

/** 原型里可被读写的一个变量。类型只有字符串，够用且不会引入表达式解析。 */
export interface PrototypeVar {
  name: string;
  value: string;
}

/** 条件判断的比较方式。 */
export type CondOp = 'eq' | 'neq' | 'has' | 'empty' | 'gt' | 'lt';

/** 交互前置条件：不满足时跳过主动作，可选跳到“否则”帧。 */
export interface LinkCondition {
  varName: string;
  op: CondOp;
  value: string;
  /** 不满足条件时跳到这里；留空表示什么都不做。 */
  otherwiseFrameId?: NodeId;
}

/**
 * 第九轮 A1：条件表达式树（与 / 或 / 非）。
 * 旧的 LinkCondition 仍是“单条比较”的快捷写法，这里只是它的可组合版本，
 * 读取老文档时不需要迁移：存在 cond.when 才走树，否则回落到 link.when。
 */
export type CondExpr =
  | { kind: 'cmp'; varName: string; op: CondOp; value: string }
  | { kind: 'and'; items: CondExpr[] }
  | { kind: 'or'; items: CondExpr[] }
  | { kind: 'not'; item: CondExpr };

/** 条件分支上挂的一个动作（与连线的动作参数同构，但不含触发与转场）。 */
export interface CondBranch {
  action: PrototypeActionId;
  targetFrameId?: NodeId;
  url?: string;
  scrollTo?: 'top' | 'bottom';
  setvar?: { name: string; value: string; op?: 'set' | 'toggle' | 'inc' };
  varMode?: string;
  modal?: ModalConfig;
  variant?: VariantSwitch;
  scrollin?: ScrollInTarget;
  /** 第十一轮：分支里也能设置面板状态。 */
  panelState?: PanelStateAction;
}

/** 第九轮 A1：条件判断动作的完整形态：判据 + 成立动作 + 否则动作。 */
export interface CondTree {
  when: CondExpr;
  then: CondBranch;
  else?: CondBranch;
}

/** 第九轮 A2：一组变量取值（明暗模式、登录态这类“模式”）。 */
export interface VarMode {
  id: string;
  name: string;
  values: Record<string, string>;
}

/** 第九轮 S4：帧的滚动与固定。 */
export type ScrollDir = 'none' | 'x' | 'y' | 'both';
export type PinSide = 'none' | 'left' | 'top';

/** 变体切换：状态组 + 要显示的那个状态。 */
export interface VariantSwitch {
  /** 状态组（同帧内的 group / frame）；states 是它的直接子节点。 */
  groupId: NodeId;
  /** 要显示的状态节点（通常是 groupId 的子节点）。 */
  stateId: NodeId;
}

/** 容器内滚动：落点。 */
export interface ScrollInTarget {  /** 滚动容器：留空 = 当前帧。 */
  containerId?: NodeId;
  to: 'top' | 'bottom' | 'node';
  /** to === 'node' 时要滚到可见的元素。 */
  nodeId?: NodeId;
  /** 第九轮 B4：滚到元素时再偏移多少像素（给吸顶导航让位）。 */
  offset?: number;
}

/** 弹窗（覆盖层）配置。 */
export interface ModalConfig {
  frameId: NodeId;
  position: 'center' | 'bottom' | 'fullscreen';
  /** 是否压一层半透明遮罩。 */
  dim: boolean;
  /** 点遮罩是否关闭。 */
  closeOnDim: boolean;
}

/**
 * 第十一轮：设置面板状态的参数。
 * 与面板状态动作对齐：指定状态 / 下一个 / 上一个 / 停止循环，
 * 外加「从尾回到头」与「每 N 毫秒自动切换」。
 */
export interface PanelStateAction {
  panelId: NodeId;
  to: 'next' | 'prev' | 'index' | 'name' | 'stop';
  /** to==='index' 时有效（从 0 起）。 */
  index?: number;
  /** to==='name' 时有效。 */
  stateName?: string;
  /** 从最后一个 next 回到第一个（或反向）。 */
  wrap?: boolean;
  /** >0：开启自动轮播，每 N 毫秒 next 一次。 */
  repeatMs?: number;
}

/* ---------------- 第十四轮：动作参数（可复用的“一步动作”） ----------------
 * 一条连线 = 一个触发 + 一串动作（第一个动作 + then 里的后续动作）。
 * 单动作连线仍用 link.action + link.xxx，旧文档零迁移；
 * 后续动作是 PrototypeStep，字段与连线同构（但不带触发与转场）。
 */

/** 显示 / 隐藏的效果（对齐 Axure 的“无 / 淡入淡出 / 滑动”）。 */
export type ShowHideEffect = 'none' | 'fade' | 'slide';

export interface ShowHideAction {
  nodeId: NodeId;
  effect: ShowHideEffect;
  /** 动画时长（ms），effect = none 时忽略。 */
  duration: number;
}

export interface SetTextAction {
  nodeId: NodeId;
  /** 支持 {{变量}} 插值（运行时按当前变量重算）。 */
  text: string;
}

export interface SetImageAction {
  nodeId: NodeId;
  /** asset = 文档资源；url = 外链；node = 复制文档里另一张图像的资源。 */
  source: 'asset' | 'url' | 'node';
  assetId?: AssetId;
  url?: string;
  fromNodeId?: NodeId;
}

/** 第十四轮：变换（移动 / 旋转 / 大小 / 透明度 / 层级）。留空 = 不改这一项。 */
export interface TransformAction {
  nodeId: NodeId;
  /** 相对位移（px），运行时在当前值上累加。 */
  dx?: number;
  dy?: number;
  /** 绝对旋转角度（度）。 */
  rotate?: number;
  /** 绝对值尺寸（px），0 / 缺省 = 不改。 */
  w?: number;
  h?: number;
  /** 绝对透明度（0–100）。 */
  opacity?: number;
  /** 层级：front 置顶 / back 置底。 */
  z?: 'front' | 'back';
  /** 是否补一段过渡动画。 */
  animate?: boolean;
  duration?: number;
}

/** 第十四轮：简化版列表数据集（中继器的替代）的运行期操作。 */
export type ListOp = 'sort' | 'unsort' | 'filter' | 'unfilter' | 'page' | 'pagesize';

export interface ListAction {
  listId: NodeId;
  op: ListOp;
  /** sort / filter 用的字段 key。 */
  key?: string;
  /** sort 方向。 */
  dir?: 'asc' | 'desc';
  /** filter 的比较方式。 */
  cmp?: 'eq' | 'neq' | 'has' | 'gt' | 'lt';
  /** filter 的比较值。 */
  value?: string;
  /** page：目标页（从 0 起）；pagesize：每页条数（0 = 不分页）。 */
  index?: number;
  size?: number;
}

export interface PrototypeStep {
  action: PrototypeActionId;
  /** action === 'navigate' 时必填。 */
  targetFrameId?: NodeId;
  /** action === 'url' 时的外部地址（导出物按 data: 白名单以外一律新窗口打开）。 */
  url?: string;
  /** action === 'scroll' 时的落点。 */
  scrollTo?: 'top' | 'bottom';
  /* ---------------- 第五轮 P2 的动作参数（全部可选，旧文档零迁移） ---------------- */
  /** action === 'setvar'：变量名、写入值、运算方式（默认 set）。 */
  setvar?: { name: string; value: string; op?: 'set' | 'toggle' | 'inc' };
  /** action === 'cond'：条件判断的判据。 */
  when?: LinkCondition;
  /** 第九轮 A1：条件动作树（存在时优先于 when / targetFrameId）。 */
  cond?: CondTree;
  /** 第九轮 A2：action === 'setvarmode' 时要切到的变量集 id。 */
  varMode?: string;
  /** action === 'openmodal'：弹窗配置。 */
  modal?: ModalConfig;
  /** action === 'variant'：要切换到的状态。 */
  variant?: VariantSwitch;
  /** action === 'scrollin'：滚动落点。 */
  scrollin?: ScrollInTarget;
  /**
   * 第十一轮：action === 'setstate' 的面板切换参数。
   * 动画沿用 link.transition（none / fade / slide / push + 方向 + 时长 + 缓动）。
   */
  panelState?: PanelStateAction;
  /**
   * action === 'submit'：提交反馈方式。
   * 跳结果帧复用 targetFrameId；零网络，全部在本地生成文件或写剪贴板。
   */
  submit?: {
    format: 'json' | 'csv' | 'clipboard';
  };
  /* ---------------- 第十四轮：图层类动作参数 ---------------- */
  /** show / hide / toggle：显示隐藏参数。 */
  showhide?: ShowHideAction;
  /** settext：目标图层 + 新文案。 */
  settext?: SetTextAction;
  /** setimage：目标图层 + 图像来源。 */
  setimage?: SetImageAction;
  /** transform：移动 / 旋转 / 大小 / 透明度 / 层级。 */
  transform?: TransformAction;
  /** list：列表数据集操作。 */
  list?: ListAction;
}

export interface PrototypeLink extends PrototypeStep {
  id: string;
  /** 热区来源节点（通常是文本、按钮、卡片；第十四轮起允许直接挂在帧上）。 */
  sourceNodeId: NodeId;
  trigger: PrototypeTriggerId;
  /** 长按阈值 / 延时毫秒 / 悬停防抖，缺省取触发器默认值（见 TRIGGERS）。 */
  triggerMs?: number;
  /**
   * 第十四轮 P0：命中穿透。缺省 true（存量原型立刻变好点）；
   * false = 这一层挡住下层热区（“故意挡住”的遮罩场景）。
   */
  passthrough?: boolean;
  /**
   * 第十四轮 P0：整卡热区。挂在底框上时，框内（几何包含）的其他图层
   * 也一起算热区，解决“文案盖在底框上就点不动”的常见写法。
   */
  coverBox?: boolean;
  /** 第十四轮：keydown 触发时要监听的键（例如 Enter / a / Escape）。 */
  key?: string;
  /** 第十四轮 P0：后续动作，按顺序执行（第一个动作仍是 action 字段）。 */
  then?: PrototypeStep[];
  transition: {
    type: TransitionType;
    duration: number;
    /** 滑入/推移/移入的方向；缺省视为 left。 */
    direction?: 'left' | 'right' | 'up' | 'down';
    /** 缓动档位；缺省 ease-out。第九轮扩到 13 档 + 自定义。 */
    easing?:
      | 'linear'
      | 'ease-in'
      | 'ease-out'
      | 'ease-in-out'
      | 'ease-in-back'
      | 'ease-out-back'
      | 'ease-in-out-back'
      | 'custom'
      | 'soft'
      | 'fast'
      | 'spring'
      | 'slow'
      | 'custom-spring';
    /** easing === 'custom' 时的四个贝塞尔控制点（x1,y1,x2,y2）。 */
    bezier?: [number, number, number, number];
    /** easing === 'custom-spring' 时的刚度/阻尼。 */
    spring?: { stiffness: number; damping: number };
  };
  /** 画布上连线标签的锚点（来源节点中心），用于稳定绘制，避免每帧重算。 */
  label?: string;
}

export interface AsoarDoc {
  schemaVersion: '1.0.0';
  id: string;
  name: string;
  pages: Page[];
  /** 当前编辑页（仅界面状态，但随文档持久化，重开时回到上次页面）。 */
  activePageId?: string;
  nodes: Record<NodeId, SceneNode>;
  assets: Record<AssetId, { id: AssetId; kind: 'image'; mime: string; dataUrl: string; name: string }>;
  prototype: {
    startFrameId?: NodeId;
    links: PrototypeLink[];
    /** 第五轮 P2：原型变量（设置变量 / 条件判断共用一份）。 */
    variables?: PrototypeVar[];
    /** 第九轮 A2：变量集（每组是一整套取值，切换即换模式）。 */
    varModes?: VarMode[];
    /** 起始时激活的变量集 id；缺省用第一组，或退回 variables 的单套值。 */
    varModeId?: string;
    /** 第九轮 B3：演示外观（机型外壳与背景色）。 */
    present?: { model: string; bg: string };
  };
  /**
   * 样式令牌的当前值（key = styles.ts 里的令牌 id）。
   * 只存用户改过的项，缺省回落代码默认值；随文档持久化，保证“样式控制中心”关掉再开还是同一套口径。
   */
  styles?: Record<string, string | number>;
  /**
   * 命名样式库（右栏「样式」行 + 「管理样式」浮层的数据源，见 styles.ts）。
   * 缺省时回落内置种子（按当前令牌值生成），因此旧文档不需要迁移。
   */
  componentStyles?: ComponentStyle[];
  /**
   * 第六轮 T2：数据集（表格 / 列表 / 文本插值共用一份）。
   * 缺省 = 空数组，读取方一律 `?? []`；旧文档零迁移。
   */
  datasets?: Dataset[];
  meta: {
    createdAt: string;
    updatedAt: string;
    appVersion: string;
  };
}

/** 模板标识：移动 App 预置 3 帧 / 空白 / Web 后台。 */
export type TemplateKind = 'mobile' | 'blank' | 'web' | 'page';

/**
 * 页面背景图：复用文档 assets（与图片节点同一份资源表），三种铺法。
 * 'cover' 铺满裁切、'contain' 完整放入、'tile' 平铺（做纹理背景）。
 */
export interface PageBgImage {
  assetId: AssetId;
  fit: 'cover' | 'contain' | 'tile';
}

/**
 * 网页页面样式（第十五轮）。
 *
 * 存在理由：设备画板的一切几何都锚在「固定 w×h」上，而网页页面是「无限画布」。
 * 这个结构只描述页面级的三件事，不参与任何子层的坐标计算：
 * - mode：标记这帧走页面渲染路径（导出铺满、不裁切、滚动交给浏览器）；
 * - align：内容宽度小于视口时，水平居中还是贴左；
 * - fill / image：页面底色与背景图，覆盖整个视口而不只是内容区。
 */
export interface PageStyle {
  mode: 'page';
  align: 'center' | 'left';
  fill: FillValue;
  image?: PageBgImage;
}

/* ---------------- 数据集（第六轮 T2） ---------------- */

export type DatasetFieldType = 'text' | 'number' | 'money' | 'date' | 'status';

export interface DatasetField {
  /** 稳定标识（英文/拼音），插值写的就是它；表头显示 label。 */
  key: string;
  label: string;
  type: DatasetFieldType;
}

export interface Dataset {
  id: string;
  name: string;
  fields: DatasetField[];
  /** 只存字符串，渲染期再按 type 格式化；按行二维数组存，不做对象化。 */
  rows: string[][];
  source: 'paste' | 'csv' | 'manual';
  updatedAt: string;
}

export interface DocSummary {
  id: string;
  name: string;
  updatedAt: string;
  frameCount: number;
  /** 页面数（多页面工作流的概览信息）。 */
  pageCount: number;
  /** 首帧尺寸，用于工作区缩略图比例。 */
  firstFrame: { w: number; h: number } | null;
}
