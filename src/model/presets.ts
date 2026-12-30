/**
 * 预设组件库（按常见原型工具的组件面板分类整理）
 *
 * 背景与口径：
 * - 常见的原型工具组件面板通常这样分类：
 *   基础（矩形/圆形/直线/文本/容器/按钮/占位图片/表格/遮罩/热区…）、
 *   信息录入（输入框/下拉框/单选多选/开关/数字步进器/星级评分/滑动条）、
 *   导航菜单（顶部/侧边/下拉/树形/面包屑/标签页/分页器）、
 *   信息展示（气泡提示/头像/标签/7 类图表），以及「模板」里的移动端卡片、列表、表单、提示、弹窗等。
 * - 本文件把这些能力落成 Asoar 自己的「预设组件」：每个组件是一棵普通 SceneNode 子树
 *   （group 根 + rect/ellipse/line/text），插入后就是普通图层，可以继续拖动、改色、建主组件。
 *   这样画布、预览、导出都不需要新增“组件解释器”，与现有的“实例物化”思路一致。
 *
 * 坐标系约定（重要）：
 * - 规格（Spec）里的 x/y 一律是「相对组件原点」的局部坐标，root 原点固定在 (0,0)；
 * - materializePreset() 负责加上插入点偏移，写成文档要求的「画布绝对坐标」；
 * - 与 src/model/doc.ts 的 attach() 语义一致，避免再出现“局部坐标被当绝对坐标”的旧问题。
 *
 * 视觉口径：
 * - 复用设计稿令牌（品牌 #3E6BE0、正文 #141A26、圆角 6/10/14、阴影 sm/md/lg、4pt 间距）；
 * - 只使用 Asoar 已支持的 5 种图元 + group，保证 CanvasKit 画布、DOM 文本层、导出 HTML 三处一致；
 * - 需要“透明底”的图形用 8 位 hex（如 #FFFFFF00），因为 CanvasKit 对 null 填充会退化成透明黑，
 *   而 DOM/导出对 null 是 transparent，两者只有显式 8 位色才能完全对齐。
 */

import type { AsoarDoc, FillValue, FloatSpec, NodeId, NodeType, SceneNode, ShadowKind } from './types';
import { createNode } from './doc';
import { DEFAULT_COL_WIDTHS, TABLE_HEADER_H, TABLE_ROW_H as TABLE_ROW_HEIGHT } from './tableConstants';

/* ------------------------------------------------------------------ */
/* 设计令牌：与 design/assets/mock.css 及 app.css 中的变量保持同值        */
/* ------------------------------------------------------------------ */

const INK = '#141A26';
const INK2 = '#3C4658';
const MUTED = '#6B7688';
const FAINT = '#9AA5B8';
const LINE = '#E3E8F0';
const LINE_SOFT = '#EDF1F8';
const BRAND = '#3E6BE0';
const BRAND_SOFT = '#EAF0FF';
const CYAN = '#0E9F8A';
const CYAN_SOFT = '#E7F7F0';
const GREEN = '#0E9F6E';
const AMBER = '#B07A0A';
const AMBER_SOFT = '#FFF6E6';
const RED = '#DC4646';
const RED_SOFT = '#FDECEC';
const PAGE = '#F4F6FA';
const WHITE = '#FFFFFF';
/** 8 位 hex 的完全透明色：CanvasKit 与 DOM 都按 alpha=0 处理。 */
const CLEAR = '#FFFFFF00';

/* ------------------------------------------------------------------ */
/* 规格 DSL                                                            */
/* ------------------------------------------------------------------ */

type Align = 'left' | 'center' | 'right';

interface TextSpec {
  content: string;
  size: number;
  weight?: number;
  color?: string;
  align?: Align;
  /** 行高倍数；默认 1.35，多行正文可给 1.5。 */
  lineHeight?: number;
  letterSpacing?: number;
}

interface Spec {
  type: NodeType;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: FillValue;
  stroke?: { color: string; width: number } | null;
  radius?: number;
  shadow?: ShadowKind;
  opacity?: number;
  /** 缺省可见；false 时插入后图层先隐藏（例如行内输入框的必填标识 / 下拉箭头）。 */
  visible?: boolean;
  text?: TextSpec;
  points?: number[];
  children?: Spec[];
}

export type PresetCategory = 'basic' | 'input' | 'nav' | 'display' | 'template';

export const PRESET_CATEGORIES: Array<{ id: PresetCategory; name: string }> = [
  { id: 'basic', name: '基础' },
  { id: 'input', name: '信息录入' },
  { id: 'nav', name: '导航菜单' },
  { id: 'display', name: '信息展示' },
  { id: 'template', name: '移动模板' },
];

export interface PresetComponent {
  /** 稳定的字符串 id（不写进文档，只用于面板筛选与验证脚本）。 */
  id: string;
  name: string;
  category: PresetCategory;
  /** 组件外框尺寸，面板上展示，也用于插入时的边界判断。 */
  w: number;
  h: number;
  /** 一句话说明，作为面板副标题与 title 提示。 */
  desc: string;
  root: Spec;
  /** 结构化组件元信息（目前只有表格）：插入后据此建立 TableModel。 */
  table?: { cols: number; rows: number };
  /** 浮窗元信息：插入后在 group 根上建立 FloatSpec（默认隐藏）。 */
  float?: FloatSpec;
}

/* ------------------------------------------------------------------ */
/* 规格构造函数：把常见的「矩形 + 文字」压缩成一行，减少模板代码噪音        */
/* ------------------------------------------------------------------ */

const rect = (
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: FillValue = WHITE,
  radius = 0,
  extra: Partial<Spec> = {},
): Spec => ({ type: 'rect', name, x, y, w, h, fill, radius, ...extra });

const oval = (
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: FillValue = CLEAR,
  extra: Partial<Spec> = {},
): Spec => ({ type: 'ellipse', name, x, y, w, h, fill, ...extra });

/** 水平细线：折线的点相对自身 x/y，所以只要两个端点。 */
const rule = (name: string, x: number, y: number, length: number, color = LINE_SOFT, width = 1): Spec => ({
  type: 'line',
  name,
  x,
  y,
  w: Math.max(1, length),
  h: 1,
  points: [0, 0, Math.max(1, length), 0],
  stroke: { color, width },
});

const label = (
  name: string,
  content: string,
  x: number,
  y: number,
  w: number,
  h: number,
  size: number,
  weight: number,
  color: string,
  align: Align = 'left',
  extra: Partial<TextSpec> = {},
): Spec => ({
  type: 'text',
  name,
  x,
  y,
  w,
  h,
  text: { content, size, weight, color, align, ...extra },
});

/** 折线/多边形：points 是相对 x/y 的 [x1,y1,x2,y2,...]。 */
const poly = (
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  points: number[],
  color: string,
  width = 2,
): Spec => ({ type: 'line', name, x, y, w, h, points, stroke: { color, width } });

const group = (name: string, w: number, h: number, children: Spec[]): Spec => ({
  type: 'group',
  name,
  x: 0,
  y: 0,
  w,
  h,
  children,
});

/** 垂直居中文字基线：单行文本用 (高度 - 字号 × 1.35) / 2 估算。 */
const vCenter = (h: number, size: number): number => Math.round((h - size * 1.35) / 2);

/* ------------------------------------------------------------------ */
/* 基础                                                               */
/* ------------------------------------------------------------------ */

const buttonPrimary: PresetComponent = {
  id: 'btn-primary',
  name: '主要按钮',
  category: 'basic',
  w: 320,
  h: 44,
  desc: '品牌色实心按钮，可做提交/确认等主操作',
  root: group('主要按钮', 320, 44, [
    rect('按钮底', 0, 0, 320, 44, BRAND, 12, { shadow: 'md' }),
    label('按钮文字', '主要按钮', 0, vCenter(44, 14), 320, 18, 14, 700, WHITE, 'center'),
  ]),
};

const buttonSecondary: PresetComponent = {
  id: 'btn-secondary',
  name: '次要按钮',
  category: 'basic',
  w: 320,
  h: 44,
  desc: '白底品牌描边按钮，用于次级操作',
  root: group('次要按钮', 320, 44, [
    rect('按钮底', 0, 0, 320, 44, WHITE, 12, { stroke: { color: BRAND, width: 1.5 } }),
    label('按钮文字', '次要按钮', 0, vCenter(44, 14), 320, 18, 14, 600, BRAND, 'center'),
  ]),
};

const buttonText: PresetComponent = {
  id: 'btn-text',
  name: '文字按钮',
  category: 'basic',
  w: 120,
  h: 32,
  desc: '无底色的纯文字操作，适合列表行内',
  root: group('文字按钮', 120, 32, [
    label('按钮文字', '文字按钮', 0, vCenter(32, 13), 120, 18, 13, 600, BRAND, 'center'),
  ]),
};

/* 第二十三轮：按钮预设家族（插入即按钮控件） */

const buttonDanger: PresetComponent = {
  id: 'btn-danger',
  name: '危险按钮',
  category: 'basic',
  w: 96,
  h: 36,
  desc: '红色实心按钮，用于删除 / 确认等危险操作',
  root: group('危险按钮', 96, 36, [
    rect('按钮底', 0, 0, 96, 36, '#E5484D', 6),
    label('按钮文字', '删除', 0, vCenter(36, 14), 96, 18, 14, 600, WHITE, 'center'),
  ]),
};

const buttonIcon: PresetComponent = {
  id: 'btn-icon',
  name: '图标按钮',
  category: 'basic',
  w: 28,
  h: 28,
  desc: '纯图标按钮（如关闭 ×）：28×28 透明底',
  root: group('图标按钮', 28, 28, [
    rect('按钮底', 0, 0, 28, 28, '#FFFFFF00', 4),
    label('按钮文字', '×', 0, vCenter(28, 16), 28, 20, 16, 400, '#909399', 'center'),
  ]),
};

const buttonWithIcon: PresetComponent = {
  id: 'btn-with-icon',
  name: '带图标按钮',
  category: 'basic',
  w: 112,
  h: 32,
  desc: '左图标 + 文字按钮（如「＋ 新增」）',
  root: group('带图标按钮', 112, 32, [
    rect('按钮底', 0, 0, 112, 32, '#F4F6FA', 6),
    label('按钮文字', '按钮', 0, vCenter(32, 13), 112, 18, 13, 500, INK2, 'center'),
  ]),
};

const buttonSeg: PresetComponent = {
  id: 'btn-seg',
  name: '分段按钮',
  category: 'basic',
  w: 78,
  h: 28,
  desc: '分段 / 标签按钮：可设按钮组，同组互斥选中',
  root: group('分段按钮', 78, 28, [
    rect('按钮底', 0, 0, 78, 28, '#F4F6FA', 4, { stroke: { color: '#E3E8F0', width: 1 } }),
    label('按钮文字', '选项', 0, vCenter(28, 12), 78, 18, 12, 500, INK2, 'center'),
  ]),
};

const buttonPage: PresetComponent = {
  id: 'btn-page',
  name: '页码按钮',
  category: 'basic',
  w: 32,
  h: 32,
  desc: '分页页码 / 翻页按钮（迷你尺寸）',
  root: group('页码按钮', 32, 32, [
    rect('按钮底', 0, 0, 32, 32, WHITE, 4, { stroke: { color: '#E3E8F0', width: 1 } }),
    label('按钮文字', '1', 0, vCenter(32, 12), 32, 18, 12, 500, INK2, 'center'),
  ]),
};

const imagePlaceholder: PresetComponent = {
  id: 'image-placeholder',
  name: '图片占位',
  category: 'basic',
  w: 240,
  h: 160,
  desc: '浅灰占位框 + 山形折线，标注待替换图片',
  root: group('图片占位', 240, 160, [
    rect('占位底', 0, 0, 240, 160, '#EEF1F7', 10, { stroke: { color: '#DDE4EE', width: 1 } }),
    // 用一条折线模拟“山峰”图标，避免为占位图引入额外图片资源（导出仍是 0 外链）。
    poly('山形', 40, 52, 160, 60, [0, 52, 38, 16, 74, 44, 108, 8, 160, 52], '#C3CCDC', 2),
    label('占位说明', '图片占位', 0, 122, 240, 14, 11, 400, FAINT, 'center'),
  ]),
};

/**
 * 数据表格（第五轮 T1：结构化）
 *
 * children 顺序被 store 的 buildTableModel() 依赖，必须保持：
 * [容器底, 表头底, 行1底…行N底, 表头线, 行1线…行N线, 表头 C1…Cn, 行1 C1…Cn, …]
 * 前两层是「底」，中间是「线」，最后是「字」——也就是绘制顺序（字压在线和底之上）。
 *
 * 行列默认值（宽 520 / 表头 42 / 行高 54 / 4 列）来自 model/tableConstants.ts，
 * 这里的坐标只是“首次插入时的初值”，插入后几何一律由 layoutTable() 重算。
 */
const TABLE_COLS_W = DEFAULT_COL_WIDTHS; // [104, 216, 96, 104] = 520
const TABLE_W = TABLE_COLS_W.reduce((a, b) => a + b, 0);
const TABLE_ROWS = 3;
const TABLE_HEAD = TABLE_HEADER_H;
const TABLE_ROW_H = TABLE_ROW_HEIGHT;
const TABLE_H = TABLE_HEAD + TABLE_ROWS * TABLE_ROW_H;

const TABLE_HEADERS = ['序号', '项目名称', '状态', '金额'];
const TABLE_BODY: string[][] = [
  ['01', '稳健增利债券 A', '进行中', '¥320,000'],
  ['02', '科创 50ETF', '已完成', '¥512,380'],
  ['03', '现金管理 7 天', '待确认', '¥166,000'],
];

const tableCellSpec = (name: string, content: string, col: number, y: number, header: boolean): Spec => {
  const w = TABLE_COLS_W[col];
  const x = TABLE_COLS_W.slice(0, col).reduce((a, b) => a + b, 0) + 16;
  const status = !header && col === 2;
  const color = header
    ? MUTED
    : status
      ? content === '已完成'
        ? GREEN
        : content === '待确认'
          ? AMBER
          : BRAND
      : col === 0
        ? FAINT
        : INK;
  return label(
    name,
    content,
    x,
    y,
    Math.max(24, w - 32),
    header ? 16 : 17,
    header ? 11 : 12,
    header ? 600 : col === 3 || col === 0 ? 600 : 500,
    color,
    col === 3 ? 'right' : 'left',
  );
};

const dataTable: PresetComponent = {
  id: 'table',
  name: '数据表格',
  category: 'basic',
  w: TABLE_W,
  h: TABLE_H,
  desc: '3 行 × 4 列表头表格：可换主题、加列改宽、粘贴数据',
  table: { cols: TABLE_COLS_W.length, rows: TABLE_ROWS },
  root: group('数据表格', TABLE_W, TABLE_H, [
    rect('表格底', 0, 0, TABLE_W, TABLE_H, WHITE, 10, { stroke: { color: LINE, width: 1 } }),
    rect('表头底', 0, 0, TABLE_W, TABLE_HEAD, PAGE, 10),
    ...Array.from({ length: TABLE_ROWS }, (_, r) =>
      rect(`行${r + 1}底`, 0, TABLE_HEAD + r * TABLE_ROW_H, TABLE_W, TABLE_ROW_H, CLEAR),
    ),
    rule('表头分割线', 0, TABLE_HEAD - 1, TABLE_W, LINE),
    ...Array.from({ length: TABLE_ROWS }, (_, r) =>
      rule(`行${r + 1}分割线`, 0, TABLE_HEAD + (r + 1) * TABLE_ROW_H - 1, TABLE_W, LINE_SOFT),
    ),
    ...TABLE_HEADERS.map((text, c) =>
      tableCellSpec(`表头 C${c + 1}`, text, c, Math.round((TABLE_HEAD - 11 * 1.35) / 2), true),
    ),
    ...TABLE_BODY.flatMap((row, r) =>
      row.map((text, c) =>
        tableCellSpec(
          `行${r + 1} C${c + 1}`,
          text,
          c,
          TABLE_HEAD + r * TABLE_ROW_H + Math.round((TABLE_ROW_H - 12 * 1.35) / 2),
          false,
        ),
      ),
    ),
  ]),
};

const maskLayer: PresetComponent = {
  id: 'mask',
  name: '遮罩层',
  category: 'basic',
  w: 342,
  h: 220,
  desc: '半透明深色蒙层，用于弹窗/抽屉背后的压暗',
  root: group('遮罩层', 342, 220, [
    // 8 位 hex：#141A26 + 66（约 40% 不透明度），CanvasKit 与 CSS 都支持。
    rect('遮罩底', 0, 0, 342, 220, '#141A2666', 12),
    label('遮罩说明', '遮罩层 · 点击穿透请放在最底层', 16, vCenter(220, 11), 310, 16, 11, 500, '#FFFFFFCC', 'center'),
  ]),
};

const hotspot: PresetComponent = {
  id: 'hotspot',
  name: '热区',
  category: 'basic',
  w: 160,
  h: 48,
  desc: '青绿色虚线感热区框，用于原型点击区域',
  root: group('热区', 160, 48, [
    rect('热区底', 0, 0, 160, 48, '#0E9F8A14', 8, { stroke: { color: CYAN, width: 1 } }),
    label('热区文字', '热区', 0, vCenter(48, 11), 160, 16, 11, 600, CYAN, 'center'),
  ]),
};

/* ------------------------------------------------------------------ */
/* 信息录入                                                            */
/* ------------------------------------------------------------------ */

const inputField: PresetComponent = {
  id: 'input',
  name: '输入框',
  category: 'input',
  w: 320,
  h: 72,
  desc: '标签 + 输入框 + 占位文案',
  root: group('输入框', 320, 72, [
    label('字段标签', '标签文字', 0, 0, 200, 16, 12, 600, INK2),
    rect('输入框底', 0, 26, 320, 44, WHITE, 10, { stroke: { color: '#DDE4EE', width: 1 } }),
    label('占位文案', '请输入内容', 14, 26 + vCenter(44, 13), 280, 18, 13, 400, FAINT),
  ]),
};

const inputRowField: PresetComponent = {
  id: 'input-row',
  name: '行内输入框',
  category: 'input',
  w: 640,
  h: 34,
  desc: '标签与输入框同行（间距可调）+ 必填标识在框后，只读可切换灰底灰字，支持文本/日期/数字/选项/多行',
  root: group('行内输入框', 640, 34, [
    label('字段标签', '标签文字', 0, 8, 200, 19, 14, 400, INK2, 'right'),
    // 标签右边缘 200 → 输入框 208：默认留 8px 间距，可在右栏「标签间距」调。
    rect('输入框底', 208, 0, 420, 34, WHITE, 8, { stroke: { color: '#DDE4EE', width: 1 } }),
    label('占位文案', '请输入内容', 218, 8, 400, 19, 13, 400, FAINT),
    { ...poly('下拉箭头', 595, 14, 10, 6, [0, 0, 5, 5, 10, 0], FAINT, 1.6), visible: false },
    label('必填标识', '*', 632, 8, 8, 18, 14, 400, RED, 'center'),
  ]),
};

const selectField: PresetComponent = {
  id: 'select',
  name: '下拉框',
  category: 'input',
  w: 320,
  h: 72,
  desc: '标签 + 选择框 + 右侧下拉箭头',
  root: group('下拉框', 320, 72, [
    label('字段标签', '下拉选择', 0, 0, 200, 16, 12, 600, INK2),
    rect('选择框底', 0, 26, 320, 44, WHITE, 10, { stroke: { color: '#DDE4EE', width: 1 } }),
    label('选中值', '请选择', 14, 26 + vCenter(44, 13), 260, 18, 13, 400, MUTED),
    // 折线画 chevron：两点一线，宽 10 高 6。
    poly('下拉箭头', 294, 45, 10, 6, [0, 0, 5, 5, 10, 0], FAINT, 1.6),
  ]),
};

/**
 * 行内单选（第十八轮）：标签 + 横排圆点选项 + 框后必填标识，和 input-row 同一口径。
 * 默认两个选项、一行排布；右栏可改标签/必填/选项文字/默认选中/排列方向。
 */
const radioRowField: PresetComponent = {
  id: 'radio-row',
  name: '行内单选',
  category: 'input',
  w: 633,
  h: 34,
  desc: '标签 + 横排单选 + 框后必填标识，支持一行/多行/竖排',
  root: group('行内单选', 633, 34, [
    label('字段标签', '标签文字', 0, 8, 200, 19, 14, 400, INK2, 'right'),
    oval('选项1圆', 201, 10, 14, 14, WHITE, { stroke: { color: BRAND, width: 1.5 } }),
    label('选项1文字', '城投', 221, 8, 72, 18, 13, 500, INK),
    oval('选项2圆', 305, 10, 14, 14, WHITE, { stroke: { color: '#C9D2E2', width: 1.5 } }),
    label('选项2文字', '非城投', 325, 8, 72, 18, 13, 400, INK2),
    label('必填标识', '*', 405, 8, 8, 18, 14, 400, RED, 'center'),
  ]),
};

const radioGroup: PresetComponent = {
  id: 'radio',
  name: '单选组',
  category: 'input',
  w: 300,
  h: 116,
  desc: '三条单选选项，第一项为选中态',
  root: group('单选组', 300, 116, [
    ...['稳健型', '平衡型', '进取型'].flatMap((text, i) => {
      const y = i * 40;
      const active = i === 0;
      return [
        oval(`选项${i + 1}圆`, 0, y + 3, 18, 18, active ? BRAND : WHITE, {
          stroke: { color: active ? BRAND : '#C9D2E2', width: 1.5 },
        }),
        ...(active ? [oval(`选项${i + 1}内点`, 5, y + 8, 8, 8, WHITE)] : []),
        label(`选项${i + 1}文字`, text, 30, y + 3, 200, 18, 12, active ? 600 : 400, active ? INK : INK2),
      ];
    }),
  ]),
};

const checkboxGroup: PresetComponent = {
  id: 'checkbox',
  name: '复选组',
  category: 'input',
  w: 300,
  h: 116,
  desc: '三条复选项，第一项为勾选态',
  root: group('复选组', 300, 116, [
    ...['接收站内消息', '接收短信提醒', '接收邮件周报'].flatMap((text, i) => {
      const y = i * 40;
      const active = i === 0;
      return [
        rect(`选项${i + 1}框`, 0, y + 2, 18, 18, active ? BRAND : WHITE, 4, {
          stroke: { color: active ? BRAND : '#C9D2E2', width: 1.5 },
        }),
        ...(active ? [label(`选项${i + 1}勾`, '✓', 0, y + 3, 18, 14, 11, 700, WHITE, 'center')] : []),
        label(`选项${i + 1}文字`, text, 30, y + 3, 220, 18, 12, active ? 600 : 400, active ? INK : INK2),
      ];
    }),
  ]),
};

const switchControl: PresetComponent = {
  id: 'switch',
  name: '开关',
  category: 'input',
  w: 180,
  h: 28,
  desc: '开启态开关 + 右侧说明文字',
  root: group('开关', 180, 28, [
    rect('轨道', 0, 2, 48, 24, BRAND, 12),
    oval('滑块', 26, 4, 20, 20, WHITE, { shadow: 'sm' }),
    label('开关说明', '消息通知', 60, vCenter(28, 12), 120, 16, 12, 500, INK2),
  ]),
};

const stepper: PresetComponent = {
  id: 'stepper',
  name: '数字步进器',
  category: 'input',
  w: 132,
  h: 36,
  desc: '减号 / 数值 / 加号，用于数量选择',
  root: group('数字步进器', 132, 36, [
    rect('步进器底', 0, 0, 132, 36, WHITE, 8, { stroke: { color: '#DDE4EE', width: 1 } }),
    label('减号', '−', 0, vCenter(36, 16), 36, 20, 16, 500, INK2, 'center'),
    label('数值', '3', 36, vCenter(36, 13), 60, 18, 13, 600, INK, 'center'),
    label('加号', '+', 96, vCenter(36, 15), 36, 20, 15, 500, INK2, 'center'),
    // 竖直分隔线：折线只有水平写法，这里显式给一条纵向两点线。
    poly('左分割线', 36, 8, 1, 20, [0, 0, 0, 20], LINE_SOFT, 1),
    poly('右分割线', 96, 8, 1, 20, [0, 0, 0, 20], LINE_SOFT, 1),
  ]),
};

const rating: PresetComponent = {
  id: 'rating',
  name: '星级评分',
  category: 'input',
  w: 180,
  h: 28,
  desc: '五颗星，用文本字形绘制，可改字符',
  root: group('星级评分', 180, 28, [
    label('星标', '★★★★★', 0, vCenter(28, 18), 140, 24, 18, 400, '#F5A623', 'left', { letterSpacing: 2 }),
    label('分数', '4.8', 146, vCenter(28, 12), 34, 16, 12, 600, MUTED, 'right'),
  ]),
};

const slider: PresetComponent = {
  id: 'slider',
  name: '滑动条',
  category: 'input',
  w: 280,
  h: 40,
  desc: '轨道 + 已选进度 + 圆形滑块',
  root: group('滑动条', 280, 40, [
    rect('轨道', 0, 17, 280, 6, LINE, 3),
    rect('已选进度', 0, 17, 168, 6, BRAND, 3),
    oval('滑块', 158, 9, 22, 22, WHITE, { stroke: { color: BRAND, width: 2 }, shadow: 'sm' }),
    label('最小值', '0', 0, 28, 40, 12, 10, 400, FAINT),
    label('最大值', '100', 240, 28, 40, 12, 10, 400, FAINT, 'right'),
  ]),
};

/* ------------------------------------------------------------------ */
/* 行内版式（第二十二轮）：其余 6 类控件的「标签 + 控件 + 框后 *」一行的版本 */
/* ------------------------------------------------------------------ */

const selectRowField: PresetComponent = {
  id: 'select-row',
  name: '行内下拉',
  category: 'input',
  w: 640,
  h: 34,
  desc: '标签 + 下拉选择 + 框后必填标识，与行内输入框同一口径',
  root: group('行内下拉', 640, 34, [
    label('字段标签', '标签文字', 0, 8, 200, 19, 14, 400, INK2, 'right'),
    rect('输入框底', 208, 0, 420, 34, WHITE, 8, { stroke: { color: '#DDE4EE', width: 1 } }),
    label('占位文案', '请选择', 218, 8, 400, 19, 13, 400, FAINT),
    poly('下拉箭头', 595, 14, 10, 6, [0, 0, 5, 5, 10, 0], FAINT, 1.6),
    label('必填标识', '*', 632, 8, 8, 18, 14, 400, RED, 'center'),
  ]),
};

const checkboxRowField: PresetComponent = {
  id: 'checkbox-row',
  name: '行内复选',
  category: 'input',
  w: 640,
  h: 34,
  desc: '标签 + 横排复选项 + 框后必填标识，支持一行/多行/竖排',
  root: group('行内复选', 640, 34, [
    label('字段标签', '标签文字', 0, 8, 200, 19, 14, 400, INK2, 'right'),
    rect('选项1框', 208, 10, 14, 14, BRAND, 4, { stroke: { color: BRAND, width: 1.5 } }),
    label('选项1文字', '选项一', 228, 8, 72, 18, 13, 500, INK),
    rect('选项2框', 320, 10, 14, 14, WHITE, 4, { stroke: { color: '#C9D2E2', width: 1.5 } }),
    label('选项2文字', '选项二', 340, 8, 72, 18, 13, 400, INK2),
    label('必填标识', '*', 424, 8, 8, 18, 14, 400, RED, 'center'),
  ]),
};

const switchRowField: PresetComponent = {
  id: 'switch-row',
  name: '行内开关',
  category: 'input',
  w: 640,
  h: 34,
  desc: '标签 + 开关 + 框后必填标识，可配开/关文案',
  root: group('行内开关', 640, 34, [
    label('字段标签', '标签文字', 0, 8, 200, 19, 14, 400, INK2, 'right'),
    rect('轨道', 208, 5, 48, 24, BRAND, 12),
    oval('滑块', 234, 7, 20, 20, WHITE, { shadow: 'sm' }),
    label('必填标识', '*', 272, 8, 8, 18, 14, 400, RED, 'center'),
  ]),
};

const stepperRowField: PresetComponent = {
  id: 'stepper-row',
  name: '行内步进器',
  category: 'input',
  w: 640,
  h: 34,
  desc: '标签 + 数字步进器 + 框后必填标识',
  root: group('行内步进器', 640, 34, [
    label('字段标签', '标签文字', 0, 8, 200, 19, 14, 400, INK2, 'right'),
    rect('步进器底', 208, 0, 132, 34, WHITE, 8, { stroke: { color: '#DDE4EE', width: 1 } }),
    label('减号', '−', 208, vCenter(34, 16), 36, 20, 16, 500, INK2, 'center'),
    label('数值', '1', 244, vCenter(34, 13), 60, 18, 13, 600, INK, 'center'),
    label('加号', '+', 304, vCenter(34, 15), 36, 20, 15, 500, INK2, 'center'),
    poly('左分割线', 244, 7, 1, 20, [0, 0, 0, 20], LINE_SOFT, 1),
    poly('右分割线', 304, 7, 1, 20, [0, 0, 0, 20], LINE_SOFT, 1),
    label('必填标识', '*', 356, 8, 8, 18, 14, 400, RED, 'center'),
  ]),
};

const ratingRowField: PresetComponent = {
  id: 'rating-row',
  name: '行内评分',
  category: 'input',
  w: 640,
  h: 34,
  desc: '标签 + 星级评分 + 框后必填标识，星数可配',
  root: group('行内评分', 640, 34, [
    label('字段标签', '标签文字', 0, 8, 200, 19, 14, 400, INK2, 'right'),
    label('星标', '★★★★★', 208, vCenter(34, 18), 140, 24, 18, 400, '#F5A623', 'left', { letterSpacing: 2 }),
    label('分数', '5.0', 352, vCenter(34, 12), 34, 16, 12, 600, MUTED, 'right'),
    label('必填标识', '*', 400, 8, 8, 18, 14, 400, RED, 'center'),
  ]),
};

const sliderRowField: PresetComponent = {
  id: 'slider-row',
  name: '行内滑条',
  category: 'input',
  w: 640,
  h: 34,
  desc: '标签 + 滑动条 + 框后必填标识，可显示当前数值',
  root: group('行内滑条', 640, 34, [
    label('字段标签', '标签文字', 0, 8, 200, 19, 14, 400, INK2, 'right'),
    rect('轨道', 208, 14, 300, 6, LINE, 3),
    rect('已选进度', 208, 14, 180, 6, BRAND, 3),
    oval('滑块', 366, 6, 22, 22, WHITE, { stroke: { color: BRAND, width: 2 }, shadow: 'sm' }),
    label('必填标识', '*', 528, 8, 8, 18, 14, 400, RED, 'center'),
  ]),
};

/* ------------------------------------------------------------------ */
/* 导航菜单                                                            */
/* ------------------------------------------------------------------ */

const navTop: PresetComponent = {
  id: 'nav-top',
  name: '顶部导航栏',
  category: 'nav',
  w: 342,
  h: 56,
  desc: '返回箭头 + 居中标题 + 右侧操作',
  root: group('顶部导航栏', 342, 56, [
    rect('导航底', 0, 0, 342, 56, WHITE, 10),
    label('返回', '‹', 10, vCenter(56, 22), 28, 28, 22, 400, INK, 'center'),
    label('标题', '页面标题', 60, vCenter(56, 15), 222, 20, 15, 700, INK, 'center'),
    label('右侧操作', '完成', 262, vCenter(56, 13), 70, 18, 13, 600, BRAND, 'right'),
    rule('底部分割线', 0, 55, 342, LINE_SOFT),
  ]),
};

const navSide: PresetComponent = {
  id: 'nav-side',
  name: '侧边导航栏',
  category: 'nav',
  w: 220,
  h: 332,
  desc: 'Logo + 四条菜单，首项高亮',
  root: group('侧边导航栏', 220, 332, [
    rect('侧栏底', 0, 0, 220, 332, WHITE, 12, { shadow: 'sm' }),
    rect('Logo 底', 16, 16, 32, 32, BRAND, 8),
    label('Logo 字', 'A', 16, 21, 32, 22, 16, 800, WHITE, 'center'),
    label('产品名', 'Asoar', 58, 22, 120, 20, 14, 700, INK),
    ...['总览', '项目', '数据报表', '系统设置'].flatMap((text, i) => {
      const y = 76 + i * 44;
      const active = i === 0;
      return [
        ...(active ? [rect(`菜单${i + 1}底`, 8, y, 204, 36, BRAND_SOFT, 8)] : []),
        oval(`菜单${i + 1}点`, 20, y + 14, 8, 8, active ? BRAND : '#C3CCDC'),
        label(`菜单${i + 1}文字`, text, 38, y + 9, 150, 18, 13, active ? 600 : 400, active ? BRAND : INK2),
      ];
    }),
  ]),
};

const dropdownMenu: PresetComponent = {
  id: 'dropdown-menu',
  name: '下拉菜单',
  category: 'nav',
  w: 200,
  h: 188,
  desc: '五项菜单，第二项悬停高亮',
  root: group('下拉菜单', 200, 188, [
    rect('菜单底', 0, 0, 200, 188, WHITE, 10, { shadow: 'md' }),
    ...['新建项目', '打开最近', '导入文件', '导出 HTML', '偏好设置'].flatMap((text, i) => {
      const y = 8 + i * 34;
      const hover = i === 1;
      return [
        ...(hover ? [rect(`菜单${i + 1}底`, 6, y, 188, 32, PAGE, 6)] : []),
        label(`菜单${i + 1}文字`, text, 18, y + 7, 160, 18, 12, hover ? 600 : 400, hover ? INK : INK2),
      ];
    }),
  ]),
};

const treeView: PresetComponent = {
  id: 'tree',
  name: '树形组件',
  category: 'nav',
  w: 240,
  h: 196,
  desc: '两级树，父节点展开，子节点缩进',
  root: group('树形组件', 240, 196, [
    rect('树底', 0, 0, 240, 196, WHITE, 10, { stroke: { color: LINE, width: 1 } }),
    label('父节点', '▾  项目设置', 8, 8, 220, 18, 12, 600, INK),
    ...['基本信息', '成员与权限', '通知策略'].flatMap((text, i) => [
      label(`子节点${i + 1}`, text, 28, 36 + i * 28, 200, 16, 11.5, 400, INK2),
    ]),
    label('父节点2', '▸  回收站', 8, 126, 220, 18, 12, 500, MUTED),
    label('父节点3', '▸  归档项目', 8, 158, 220, 18, 12, 500, MUTED),
  ]),
};

const breadcrumb: PresetComponent = {
  id: 'breadcrumb',
  name: '面包屑',
  category: 'nav',
  w: 300,
  h: 24,
  desc: '三级路径，末级为主题色',
  root: group('面包屑', 300, 24, [
    label('第一级', '首页', 0, 2, 48, 18, 11, 400, MUTED),
    label('分隔1', '/', 50, 2, 12, 18, 11, 400, FAINT),
    label('第二级', '项目', 64, 2, 48, 18, 11, 400, MUTED),
    label('分隔2', '/', 114, 2, 12, 18, 11, 400, FAINT),
    label('第三级', '详情', 128, 2, 60, 18, 11, 600, BRAND),
  ]),
};

const tabs: PresetComponent = {
  id: 'tabs',
  name: '标签页',
  category: 'nav',
  w: 342,
  h: 44,
  desc: '四个页签，首项选中并带下划线',
  root: group('标签页', 342, 44, [
    ...['全部', '进行中', '已完成', '已归档'].flatMap((text, i) => {
      const active = i === 0;
      const x = i * 82;
      return [
        label(`页签${i + 1}`, text, x, 12, 82, 18, 12.5, active ? 700 : 400, active ? BRAND : MUTED, 'center'),
        ...(active ? [rect(`页签${i + 1}下划线`, x + 26, 40, 30, 3, BRAND, 2)] : []),
      ];
    }),
    rect('底部分割线', 0, 42, 342, 1, LINE_SOFT, 0),
  ]),
};

const pagination: PresetComponent = {
  id: 'pagination',
  name: '分页器',
  category: 'nav',
  w: 280,
  h: 36,
  desc: '上一页 / 页码 / 下一页，首页选中',
  root: group('分页器', 280, 36, [
    rect('上一页底', 0, 0, 36, 36, WHITE, 8, { stroke: { color: LINE, width: 1 } }),
    label('上一页', '‹', 0, vCenter(36, 16), 36, 20, 16, 500, MUTED, 'center'),
    ...['1', '2', '3', '4', '5'].flatMap((text, i) => {
      const x = 44 + i * 40;
      const active = i === 0;
      return [
        ...(active ? [rect(`页码${text}底`, x, 0, 36, 36, BRAND, 8)] : []),
        label(`页码${text}`, text, x, vCenter(36, 13), 36, 18, 13, active ? 700 : 500, active ? WHITE : INK2, 'center'),
      ];
    }),
    rect('下一页底', 244, 0, 36, 36, WHITE, 8, { stroke: { color: LINE, width: 1 } }),
    label('下一页', '›', 244, vCenter(36, 16), 36, 20, 16, 500, MUTED, 'center'),
  ]),
};

/* ------------------------------------------------------------------ */
/* 信息展示                                                            */
/* ------------------------------------------------------------------ */

const tooltip: PresetComponent = {
  id: 'tooltip',
  name: '气泡提示',
  category: 'display',
  w: 200,
  h: 64,
  desc: '深色气泡，两行说明文案',
  root: group('气泡提示', 200, 64, [
    rect('气泡底', 0, 0, 200, 64, '#141A26F2', 10, { shadow: 'md' }),
    label('提示文字', '这是一条气泡提示\n用于解释字段含义', 14, 12, 172, 42, 11.5, 400, '#FFFFFF', 'left', { lineHeight: 1.5 }),
  ]),
};

const avatar: PresetComponent = {
  id: 'avatar',
  name: '头像',
  category: 'display',
  w: 48,
  h: 48,
  desc: '品牌色圆形头像 + 姓名首字',
  root: group('头像', 48, 48, [
    oval('头像底', 0, 0, 48, 48, BRAND),
    label('头像字', '李', 0, vCenter(48, 17), 48, 24, 17, 700, WHITE, 'center'),
  ]),
};

const tagChip: PresetComponent = {
  id: 'tag',
  name: '标签',
  category: 'display',
  w: 72,
  h: 26,
  desc: '胶囊标签，品牌浅底',
  root: group('标签', 72, 26, [
    rect('标签底', 0, 0, 72, 26, BRAND_SOFT, 13),
    label('标签文字', '标签', 0, vCenter(26, 11), 72, 16, 11, 600, BRAND, 'center'),
  ]),
};

const chartBar: PresetComponent = {
  id: 'chart-bar',
  name: '柱状图',
  category: 'display',
  w: 320,
  h: 200,
  desc: '五根柱 + 坐标轴 + 月份标签',
  root: group('柱状图', 320, 200, [
    label('图表标题', '月度收益', 0, 0, 200, 18, 12, 600, INK),
    rule('横轴', 36, 164, 268, LINE, 1),
    rule('纵轴', 36, 40, 1, LINE, 1),
    ...[62, 96, 74, 118, 88].flatMap((value, i) => {
      const x = 54 + i * 52;
      const barH = value;
      return [
        rect(`柱${i + 1}`, x, 164 - barH, 28, barH, i === 3 ? BRAND : '#B9CBF5', 6),
        label(`月份${i + 1}`, ['一月', '二月', '三月', '四月', '五月'][i], x - 4, 170, 36, 14, 9.5, 400, FAINT, 'center'),
      ];
    }),
  ]),
};

const chartHBar: PresetComponent = {
  id: 'chart-hbar',
  name: '条形图',
  category: 'display',
  w: 320,
  h: 180,
  desc: '四条横向进度条 + 分类标签',
  root: group('条形图', 320, 180, [
    label('图表标题', '渠道占比', 0, 0, 200, 18, 12, 600, INK),
    ...[
      ['线上', 0.82],
      ['线下', 0.64],
      ['机构', 0.48],
      ['其他', 0.26],
    ].flatMap(([name, ratio], i) => {
      const y = 34 + i * 34;
      const width = Math.round(232 * (ratio as number));
      return [
        label(`分类${i + 1}`, name as string, 0, y + 1, 48, 14, 10.5, 400, MUTED),
        rect(`轨道${i + 1}`, 56, y, 232, 12, '#EEF2FB', 6),
        rect(`进度${i + 1}`, 56, y, width, 12, BRAND, 6),
        label(`占比${i + 1}`, `${Math.round((ratio as number) * 100)}%`, 292, y - 1, 28, 14, 10, 600, INK2, 'right'),
      ];
    }),
  ]),
};

const chartLine: PresetComponent = {
  id: 'chart-line',
  name: '折线图',
  category: 'display',
  w: 320,
  h: 200,
  desc: '坐标轴 + 趋势折线 + 末端高亮点',
  root: group('折线图', 320, 200, [
    label('图表标题', '收益趋势', 0, 0, 200, 18, 12, 600, INK),
    rule('横轴', 36, 164, 268, LINE, 1),
    rule('纵轴', 36, 40, 1, LINE, 1),
    rule('网格1', 36, 130, 268, LINE_SOFT, 1),
    rule('网格2', 36, 96, 268, LINE_SOFT, 1),
    rule('网格3', 36, 62, 268, LINE_SOFT, 1),
    poly(
      '趋势线',
      36,
      56,
      268,
      96,
      [0, 92, 44, 74, 88, 84, 132, 52, 176, 60, 220, 28, 268, 34],
      BRAND,
      2.5,
    ),
    // 末端点必须落在折线最后一组坐标上：折线 y=56 起、最后一点相对 y=34，
    // 所以圆心取 56+34-5=85，否则会像旧版一样在图表上方飘一个孤立圆点。
    oval('末端点', 294, 85, 10, 10, BRAND),
    label('横轴说明', '近 30 天', 36, 172, 120, 14, 9.5, 400, FAINT),
  ]),
};

const chartCombo: PresetComponent = {
  id: 'chart-combo',
  name: '组合图',
  category: 'display',
  w: 320,
  h: 200,
  desc: '柱状 + 折线，对比规模与趋势',
  root: group('组合图', 320, 200, [
    label('图表标题', '规模与转化', 0, 0, 200, 18, 12, 600, INK),
    rule('横轴', 36, 164, 268, LINE, 1),
    rule('纵轴', 36, 40, 1, LINE, 1),
    ...[58, 92, 70, 112, 84].flatMap((value, i) => {
      const x = 54 + i * 52;
      return [rect(`柱${i + 1}`, x, 164 - value, 24, value, '#D5E0FA', 5)];
    }),
    poly('折线', 54, 60, 250, 92, [0, 70, 52, 48, 104, 62, 156, 26, 208, 40, 250, 18], BRAND, 2.5),
    label('横轴说明', '近 5 期', 36, 172, 120, 14, 9.5, 400, FAINT),
  ]),
};

const chartDonut: PresetComponent = {
  id: 'chart-donut',
  name: '环形图',
  category: 'display',
  w: 160,
  h: 160,
  desc: '粗描边圆环 + 中心百分比（无填充）',
  root: group('环形图', 160, 160, [
    // 描边绘制在形状内侧：半径 80 − 11 = 69，中心留白足够放文字。
    // 注意填充必须是显式透明色（CLEAR），否则 CanvasKit 会把 null 填充当作黑色。
    oval('圆环', 0, 0, 160, 160, CLEAR, { stroke: { color: BRAND, width: 22 } }),
    label('百分比', '68%', 0, 56, 160, 34, 24, 800, INK, 'center'),
    label('说明', '完成率', 0, 92, 160, 16, 11, 400, MUTED, 'center'),
  ]),
};

const chartRadar: PresetComponent = {
  id: 'chart-radar',
  name: '雷达图',
  category: 'display',
  w: 200,
  h: 200,
  desc: '五边形网格 + 数据折线，用于多维对比',
  root: group('雷达图', 200, 200, [
    // 网格：三层同心五边形（用折线闭合，首尾同点）。
    poly('网格外', 20, 20, 160, 160, [80, 0, 156, 58, 127, 150, 33, 150, 4, 58, 80, 0], '#DDE4EE', 1),
    poly('网格中', 40, 40, 120, 120, [60, 0, 117, 43, 95, 112, 25, 112, 3, 43, 60, 0], '#E8EDF6', 1),
    ...[[100, 20, 100, 180], [20, 74, 180, 110], [48, 160, 152, 52], [152, 160, 48, 52]].map((pts, i) =>
      poly(`轴线${i + 1}`, 20, 20, 160, 160, [pts[0] - 20, pts[1] - 20, pts[2] - 20, pts[3] - 20], '#E8EDF6', 1),
    ),
    // 数据面：比外网格略小，接近真图的“覆盖感知”效果。
    poly('数据面', 20, 20, 160, 160, [80, 18, 138, 62, 112, 132, 46, 122, 22, 60, 80, 18], BRAND, 2),
  ]),
};

/* ------------------------------------------------------------------ */
/* 移动端模板（常见移动端模板里的高频片段）                       */
/* ------------------------------------------------------------------ */

const toast = (id: string, name: string, tone: string, soft: string, glyph: string): PresetComponent => ({
  id,
  name,
  category: 'template',
  w: 320,
  h: 48,
  desc: `全局提示（${name.split('-')[1]}），左侧状态图标`,
  root: group(name, 320, 48, [
    rect('提示底', 0, 0, 320, 48, WHITE, 10, { stroke: { color: LINE, width: 1 }, shadow: 'sm' }),
    oval('状态图标底', 12, 12, 24, 24, soft),
    label('状态图标', glyph, 12, 16, 24, 16, 12, 700, tone, 'center'),
    label('提示文案', `这是一条${name.split('-')[1]}提示`, 46, vCenter(48, 12), 240, 18, 12, 500, INK),
  ]),
});

const dialog = (id: string, name: string, doubleButton: boolean): PresetComponent => ({
  id,
  name,
  category: 'template',
  w: 320,
  h: 190,
  desc: doubleButton ? '标题 + 正文 + 双按钮（取消/确认）' : '标题 + 正文 + 单个主按钮',
  root: group(name, 320, 190, [
    rect('弹窗底', 0, 0, 320, 190, WHITE, 14, { shadow: 'lg' }),
    label('弹窗标题', doubleButton ? '确认提交？' : '操作提示', 20, 18, 280, 22, 15, 700, INK),
    label('弹窗正文', '此操作会同步到全部实例，\n请确认后再继续。', 20, 52, 280, 44, 11.5, 400, INK2, 'left', { lineHeight: 1.5 }),
    ...(doubleButton
      ? [
          rect('取消按钮', 20, 130, 130, 40, PAGE, 10),
          label('取消文字', '取消', 20, 130 + vCenter(40, 13), 130, 18, 13, 600, INK2, 'center'),
          rect('确认按钮', 170, 130, 130, 40, BRAND, 10),
          label('确认文字', '确认', 170, 130 + vCenter(40, 13), 130, 18, 13, 700, WHITE, 'center'),
        ]
      : [
          rect('确认按钮', 20, 130, 280, 40, BRAND, 10),
          label('确认文字', '我知道了', 20, 130 + vCenter(40, 13), 280, 18, 13, 700, WHITE, 'center'),
        ]),
  ]),
});

/**
 * 浮窗容器（第十六轮）
 *
 * 与 dialog 预设的区别：dialog 是一张静态弹窗图，浮窗是一个“可装东西的容器”。
 * 根节点带 float 声明，导出/预览时会被提升为浮层；子树仍是普通图元，
 * 因此表格可以照常 preset.insert(table, frame=浮窗根) → table.bind。
 * 内容区底只是视觉占位，后插入的表格/控件会追加在 children 末尾，自然盖在它上面。
 */
const floatWindow: PresetComponent = {
  id: 'float-window',
  name: '浮窗容器',
  category: 'template',
  w: 600,
  h: 400,
  desc: '默认隐藏：标题栏 + 关闭按钮 + 内容区，可放表格和控件，支持遮罩 / 置顶 / 居中',
  float: {
    defaultOpen: false,
    placement: 'center',
    mask: true,
    maskOpacity: 0.45,
    closeOnMask: true,
    closeOnEsc: true,
    topmost: false,
    animation: 'scale',
    duration: 240,
  },
  root: group('浮窗容器', 600, 400, [
    rect('浮窗底', 0, 0, 600, 400, WHITE, 14, { shadow: 'lg' }),
    rect('标题栏底', 0, 0, 600, 56, PAGE, 14),
    label('浮窗标题', '浮窗标题', 20, vCenter(56, 15), 300, 22, 15, 700, INK),
    rect('关闭按钮底', 550, 12, 36, 36, BRAND_SOFT, 9),
    label('关闭按钮', '×', 550, 12 + vCenter(36, 18), 36, 24, 18, 400, MUTED, 'center'),
    rule('标题分割线', 0, 55, 600, LINE),
    rect('内容区底', 20, 76, 560, 288, PAGE, 10),
    label('内容区提示', '把表格 / 控件放到这里（相对浮窗左上角定位）', 36, 196, 528, 20, 11, 400, FAINT, 'center'),
  ]),
};

const messageList: PresetComponent = {
  id: 'list-message',
  name: '消息通知列表',
  category: 'template',
  w: 342,
  h: 236,
  desc: '三条消息：头像 + 标题 + 时间 + 摘要',
  root: group('消息通知列表', 342, 236, [
    rect('列表底', 0, 0, 342, 236, WHITE, 12, { stroke: { color: LINE, width: 1 } }),
    ...['系统通知|刚刚|项目「Asoar 演示」已导出成功', '协作提醒|10:24|王小美在「持仓总览」留了批注', '账单提醒|昨天|本月订阅将在 3 天后自动续费'].flatMap(
      (line, i) => {
        const [title, time, desc] = line.split('|');
        const y = 12 + i * 74;
        return [
          oval(`头像${i + 1}`, 16, y + 4, 36, 36, i === 2 ? '#F0E6FF' : BRAND_SOFT),
          label(`头像字${i + 1}`, ['系', '协', '账'][i], 16, y + 12, 36, 20, 13, 700, i === 2 ? '#7C4DD8' : BRAND, 'center'),
          label(`标题${i + 1}`, title, 62, y + 2, 180, 18, 12.5, 600, INK),
          label(`时间${i + 1}`, time, 250, y + 3, 76, 16, 10, 400, FAINT, 'right'),
          label(`摘要${i + 1}`, desc, 62, y + 24, 264, 18, 11, 400, MUTED),
          ...(i < 2 ? [rule(`分割线${i + 1}`, 16, y + 58, 310, LINE_SOFT)] : []),
        ];
      },
    ),
  ]),
};

const settingsList: PresetComponent = {
  id: 'list-settings',
  name: '设置列表',
  category: 'template',
  w: 342,
  h: 280,
  desc: '五条设置项，右侧箭头，适合个人中心',
  root: group('设置列表', 342, 280, [
    rect('列表底', 0, 0, 342, 280, WHITE, 12, { stroke: { color: LINE, width: 1 } }),
    ...['账号与安全', '消息通知', '隐私设置', '存储空间', '关于 Asoar'].flatMap((text, i) => {
      const y = 12 + i * 52;
      return [
        label(`设置项${i + 1}`, text, 18, y + 10, 220, 18, 12.5, 500, INK),
        poly(`箭头${i + 1}`, 308, y + 17, 8, 12, [0, 0, 6, 6, 0, 12], FAINT, 1.6),
        ...(i < 4 ? [rule(`分割线${i + 1}`, 18, y + 40, 306, LINE_SOFT)] : []),
      ];
    }),
  ]),
};

const gridNav: PresetComponent = {
  id: 'grid-nav',
  name: '宫格金刚区',
  category: 'template',
  w: 342,
  h: 172,
  desc: '四宫格入口：图标底 + 名称，首项高亮',
  root: group('宫格金刚区', 342, 172, [
    rect('宫格底', 0, 0, 342, 172, WHITE, 12, { shadow: 'sm' }),
    ...['转账', '理财', '信用卡', '全部'].flatMap((text, i) => {
      const x = 21 + i * 82;
      return [
        rect(`入口${i + 1}底`, x, 30, 52, 52, i === 0 ? BRAND : BRAND_SOFT, 16),
        label(`入口${i + 1}字`, ['⇄', '◎', '▤', '⋯'][i], x, 42, 52, 28, 18, 600, i === 0 ? WHITE : BRAND, 'center'),
        label(`入口${i + 1}名称`, text, x - 10, 94, 72, 16, 11, 500, INK2, 'center'),
      ];
    }),
  ]),
};

/* ------------------------------------------------------------------ */
/* 导出清单                                                            */
/* ------------------------------------------------------------------ */

/**
 * 面板顺序即学习顺序：与常见组件面板的分组一一对应，
 * 方便后续维护者按截图核对“哪些已有、哪些还缺”。
 */
export const PRESETS: PresetComponent[] = [
  // 基础
  buttonPrimary,
  buttonSecondary,
  buttonText,
  buttonDanger,
  buttonIcon,
  buttonWithIcon,
  buttonSeg,
  buttonPage,
  imagePlaceholder,
  dataTable,
  maskLayer,
  hotspot,
  // 信息录入
  inputField,
  inputRowField,
  selectRowField,
  selectField,
  radioGroup,
  radioRowField,
  checkboxRowField,
  checkboxGroup,
  switchControl,
  switchRowField,
  stepper,
  stepperRowField,
  rating,
  ratingRowField,
  slider,
  sliderRowField,
  // 导航菜单
  navTop,
  navSide,
  dropdownMenu,
  treeView,
  breadcrumb,
  tabs,
  pagination,
  // 信息展示
  tooltip,
  avatar,
  tagChip,
  chartBar,
  chartHBar,
  chartLine,
  chartCombo,
  chartDonut,
  chartRadar,
  // 移动模板
  toast('toast-default', '全局提示-默认', '#3C4658', PAGE, 'i'),
  toast('toast-success', '全局提示-成功', GREEN, CYAN_SOFT, '✓'),
  toast('toast-warning', '全局提示-警告', AMBER, AMBER_SOFT, '!'),
  toast('toast-danger', '全局提示-危险', RED, RED_SOFT, '×'),
  dialog('dialog-single', '弹窗-单按钮', false),
  dialog('dialog-double', '弹窗-双按钮', true),
  floatWindow,
  messageList,
  settingsList,
  gridNav,
];

export function findPreset(id: string): PresetComponent | undefined {
  return PRESETS.find((p) => p.id === id);
}

/** 面板分组统计：组件 Tab 的“基础 7 / 信息录入 8 …”摘要用。 */
export function countByCategory(): Record<PresetCategory, number> {
  const out = { basic: 0, input: 0, nav: 0, display: 0, template: 0 };
  for (const p of PRESETS) out[p.category] += 1;
  return out;
}

/* ------------------------------------------------------------------ */
/* 物化：把规格树写成文档节点                                            */
/* ------------------------------------------------------------------ */

/**
 * 把预设组件插入文档：返回 group 根节点（已写入 doc.nodes），由调用方挂到帧的 children。
 *
 * 坐标：root 的 x/y = (originX, originY) + spec.x/y；子节点沿用同一 origin（规格里只用一层 group，
 * 子节点的 x/y 仍是相对组件原点），因此不会出现“嵌套 group 偏移叠加”的歧义。
 */
export function materializePreset(
  doc: AsoarDoc,
  preset: PresetComponent,
  originX: number,
  originY: number,
  parentId: NodeId,
): SceneNode {
  const build = (spec: Spec, parent: NodeId | null): SceneNode => {
    const node = createNode({
      type: spec.type,
      name: spec.name,
      parentId: parent,
      x: Math.round(originX + spec.x),
      y: Math.round(originY + spec.y),
      w: Math.max(1, Math.round(spec.w)),
      h: Math.max(1, Math.round(spec.h)),
      fill: spec.fill ?? null,
      stroke: spec.stroke ?? null,
      radius: spec.radius ?? 0,
      shadow: spec.shadow ?? 'none',
      opacity: spec.opacity ?? 1,
      visible: spec.visible !== false,
      points: spec.points ? [...spec.points] : undefined,
      text: spec.text
        ? {
            content: spec.text.content,
            fontSize: spec.text.size,
            fontWeight: spec.text.weight ?? 400,
            lineHeight: spec.text.lineHeight ?? 1.35,
            letterSpacing: spec.text.letterSpacing ?? 0,
            color: spec.text.color ?? INK,
            align: spec.text.align ?? 'left',
          }
        : undefined,
    });
    doc.nodes[node.id] = node;
    if (spec.children?.length) {
      node.children = spec.children.map((child) => build(child, node.id).id);
    }
    return node;
  };

  return build(preset.root, parentId);
}

/**
 * 预设组件使用的设计色集合。
 * 门禁的 stray-style 检查据此把它们视为系统色，而不是随手取的游离色——
 * 预设是设计系统的一部分，它们写进文档后仍应享受令牌同等待遇。
 */
export const PRESET_PALETTE: readonly string[] = [
  INK, INK2, MUTED, FAINT, LINE, LINE_SOFT, BRAND, BRAND_SOFT,
  CYAN, CYAN_SOFT, GREEN, AMBER, AMBER_SOFT, RED, RED_SOFT, PAGE, WHITE, CLEAR,
].map((c) => c.toLowerCase());
