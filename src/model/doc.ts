import type {
  AsoarDoc,
  FillValue,
  NodeId,
  NodeType,
  Page,
  PrototypeLink,
  SceneNode,
  TemplateKind,
  TextStyle,
} from './types';
import { pageContentSize } from './geometry';
import { APP_VERSION } from '../shared/version';

/** 轻量 ID 生成：前缀 + 随机串，便于在 JSON 里肉眼区分节点/帧/连线。 */
export const uid = (prefix: string): string =>
  `${prefix}_${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 8)}`;

// 单引号是有意为之：该字体栈会进入导出 HTML 的 style 属性（双引号包裹）。
export const DEFAULT_FONT =
  "'Segoe UI','PingFang SC','Microsoft YaHei','Noto Sans SC',sans-serif";

interface NodeInit extends Partial<SceneNode> {
  type: NodeType;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 带默认值的节点工厂，保证所有字段齐全，避免渲染端到处判空。 */
export function createNode(init: NodeInit): SceneNode {
  return {
    // 先展开 init：V7 的编组/实例等扩展字段不能在这一层被丢掉。
    ...init,
    id: init.id ?? uid('n'),
    type: init.type,
    name: init.name,
    parentId: init.parentId ?? null,
    children: init.children,
    x: Math.round(init.x),
    y: Math.round(init.y),
    w: Math.round(init.w),
    h: Math.round(init.h),
    rotation: init.rotation ?? 0,
    visible: init.visible ?? true,
    locked: init.locked ?? false,
    opacity: init.opacity ?? 1,
    fill: init.fill ?? null,
    stroke: init.stroke ?? null,
    radius: init.radius ?? 0,
    shadow: init.shadow ?? 'none',
    text: init.text,
    image: init.image,
    points: init.points,
  };
}

function text(
  parentId: NodeId,
  name: string,
  content: string,
  x: number,
  y: number,
  w: number,
  h: number,
  size: number,
  weight: number,
  color: string,
  align: TextStyle['align'] = 'left',
  extra: Partial<TextStyle> = {},
): SceneNode {
  return createNode({
    type: 'text',
    name,
    parentId,
    x,
    y,
    w,
    h,
    text: {
      content,
      fontSize: size,
      fontWeight: weight,
      italic: extra.italic,
      lineHeight: extra.lineHeight ?? 1.3,
      letterSpacing: extra.letterSpacing ?? 0,
      color,
      align,
      fontFamily: extra.fontFamily,
    },
  });
}

function rect(
  parentId: NodeId,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: FillValue,
  radius = 0,
  extra: Partial<SceneNode> = {},
): SceneNode {
  return createNode({ type: 'rect', name, parentId, x, y, w, h, fill, radius, ...extra });
}

/**
 * 把一组子节点挂到帧/组上，并写入 doc.nodes。
 *
 * 坐标约定（重要）：文档中所有节点的 x/y 一律是「画布绝对坐标」，
 * 而模板与 rect()/text() 辅助函数为了可读性写的是「父容器内的局部坐标」（如 24, 62）。
 * 因此挂载时统一加上父容器原点，保证三处消费者使用同一套坐标：
 *   - CanvasKit 渲染器：直接按画布坐标绘制，并被帧的 clip 裁剪；
 *   - DOM 内容层：nodeStyle(node, frame.x, frame.y) 得到「相对帧」的 left/top；
 *   - 导出 HTML：帧元素从 (0,0) 起算，同一函数即可得到正确位置。
 * 早期版本漏了这一步，导致第 2/3 帧的内容按局部坐标绘制在画布左上角、被帧裁掉，
 * 导出原型出现「只有手机外壳、内容空白」的问题。
 */
function attach(doc: AsoarDoc, parentId: NodeId, nodes: SceneNode[]): void {
  const parent = doc.nodes[parentId];
  parent.children = nodes.map((n) => n.id);
  for (const n of nodes) {
    n.parentId = parentId;
    n.x += parent.x;
    n.y += parent.y;
    doc.nodes[n.id] = n;
  }
}

function frame(doc: AsoarDoc, name: string, x: number, y: number, w: number, h: number, fill: string, radius = 0): SceneNode {
  const f = createNode({ type: 'frame', name, x, y, w, h, fill, radius, shadow: 'lg' });
  doc.nodes[f.id] = f;
  doc.pages[0].frameIds.push(f.id);
  f.children = [];
  return f;
}

function link(
  doc: AsoarDoc,
  sourceNodeId: NodeId,
  targetFrameId: NodeId | undefined,
  action: 'navigate' | 'back',
  type: PrototypeLink['transition']['type'] = 'slide-left',
): PrototypeLink {
  const l: PrototypeLink = {
    id: uid('l'),
    sourceNodeId,
    trigger: 'click',
    action,
    targetFrameId,
    transition: { type, duration: 260 },
  };
  doc.prototype.links.push(l);
  return l;
}

/* ------------------------------------------------------------------ */
/* 模板：移动 App 三帧（持仓总览 / 收益趋势 / 交易确认）                    */
/* 内容全部由基础图元拼成，既验证渲染管线，也直接支撑 E2E-01 的演示脚本。     */
/* ------------------------------------------------------------------ */

function buildMobileDoc(doc: AsoarDoc): void {
  const C = {
    navy: '#16224A',
    navy2: '#1E3A6E',
    ink: '#141A26',
    ink2: '#17203A',
    body: '#3C4658',
    muted: '#6B7688',
    faint: '#9AA5B8',
    brand: '#3E6BE0',
    blue: '#4F7CFF',
    teal: '#2DD4BF',
    amber: '#FBBF24',
    violet: '#A78BFA',
    up: '#E5484D',
    down: '#19A974',
    page: '#F6F8FC',
    line: '#EDF1F8',
  };

  /* ---------------- 帧 1：持仓总览 ---------------- */
  const f1 = frame(doc, '持仓总览', 0, 0, 390, 844, C.page, 36);
  const f1Nodes: SceneNode[] = [
    rect(f1.id, '顶部渐变', 0, 0, 390, 214, { type: 'linear', from: C.navy, to: C.navy2, angle: 135 }),
    text(f1.id, '问候', '早上好，李华', 24, 62, 240, 18, 13, 400, '#D6DEF0'),
    text(f1.id, '总资产', '¥1,286,540.32', 24, 86, 342, 42, 30, 800, '#FFFFFF', 'left', { letterSpacing: -0.5 }),
    rect(f1.id, '收益胶囊', 24, 142, 210, 26, '#3A3B52', 13, { stroke: { color: '#F8717180', width: 1 } }),
    text(f1.id, '今日收益', '今日 +2.41%   ＋30,822.10', 36, 147, 200, 16, 11, 600, '#FFB4B4'),

    rect(f1.id, '资产总览卡', 18, 238, 354, 152, '#FFFFFF', 16, { shadow: 'sm' }),
    text(f1.id, '持仓收益标题', '持仓收益', 34, 254, 120, 18, 12.5, 700, C.ink2),
    rect(f1.id, '近30天底', 296, 251, 60, 20, '#EEF2FB', 10),
    text(f1.id, '近30天', '近 30 天', 296, 255, 60, 14, 9.5, 500, C.brand, 'center'),
    text(f1.id, '累计收益标签', '累计收益', 34, 284, 80, 16, 11, 400, C.muted),
    text(f1.id, '累计收益值', '+86,240.55', 216, 282, 140, 18, 12.5, 700, C.ink2, 'right'),
    createNode({
      type: 'line',
      name: '收益迷你曲线',
      parentId: f1.id,
      x: 34,
      y: 312,
      w: 322,
      h: 58,
      points: [0, 44, 36, 38, 72, 28, 108, 34, 144, 22, 186, 27, 228, 13, 274, 19, 322, 5],
      stroke: { color: C.blue, width: 2 },
    }),

    rect(f1.id, '持仓列表', 18, 404, 354, 214, '#FFFFFF', 16, { shadow: 'sm' }),
    ...buildHoldingRows(f1.id, 418, [
      { tint: C.blue, mark: '基', name: '稳健增利债券 A', value: '¥320,000', change: '+1.2%', down: false },
      { tint: C.teal, mark: '股', name: '科创 50ETF', value: '¥512,380', change: '+3.8%', down: false },
      { tint: C.amber, mark: '黄', name: '黄金 ETF 联接', value: '¥288,160', change: '-0.6%', down: true },
      { tint: C.violet, mark: '期', name: '现金管理 7 天', value: '¥166,000', change: '+0.3%', down: false },
    ]),

    rect(f1.id, '底部导航', 0, 792, 390, 52, '#FFFFFF', 0),
    ...['首页', '行情', '交易', '我的'].map((label, i) =>
      text(f1.id, `Tab ${label}`, label, 30 + i * 84, 808, 60, 18, 10, i === 0 ? 700 : 400, i === 0 ? C.brand : C.faint, 'center'),
    ),
  ];
  attach(doc, f1.id, f1Nodes);

  /* ---------------- 帧 2：收益趋势 ---------------- */
  const f2 = frame(doc, '收益趋势', 520, 0, 390, 844, C.page, 36);
  const f2Nodes: SceneNode[] = [
    rect(f2.id, '顶部渐变', 0, 0, 390, 194, { type: 'linear', from: C.navy, to: C.navy2, angle: 135 }),
    text(f2.id, '页面标题', '收益趋势', 24, 62, 240, 18, 13, 400, '#D6DEF0'),
    text(f2.id, '累计收益大数', '+86,240.55', 24, 84, 342, 44, 32, 800, '#FFFFFF', 'left', { letterSpacing: -0.6 }),
    text(f2.id, '副标题', '近 30 天累计收益 · 已扣除费用', 24, 134, 320, 18, 11, 400, '#B9C6E4'),

    rect(f2.id, '收益曲线卡', 18, 214, 354, 246, '#FFFFFF', 16, { shadow: 'sm' }),
    createNode({
      type: 'line',
      name: '收益曲线',
      parentId: f2.id,
      x: 34,
      y: 258,
      w: 322,
      h: 152,
      points: [0, 126, 36, 104, 72, 74, 108, 92, 144, 52, 180, 66, 216, 32, 252, 44, 288, 22, 322, 14],
      stroke: { color: C.blue, width: 2.5 },
    }),
    createNode({ type: 'ellipse', name: '曲线高亮点', parentId: f2.id, x: 210, y: 316, w: 10, h: 10, fill: C.blue }),
    text(f2.id, '横轴 6月', '6月', 34, 420, 60, 16, 10, 400, C.faint),
    text(f2.id, '横轴 7月', '7月', 160, 420, 60, 16, 10, 400, C.faint, 'center'),
    text(f2.id, '横轴 8月', '8月', 296, 420, 60, 16, 10, 400, C.faint, 'right'),

    rect(f2.id, '收益明细卡', 18, 478, 354, 138, '#FFFFFF', 16, { shadow: 'sm' }),
    text(f2.id, '明细标题', '收益明细', 34, 494, 140, 18, 12.5, 700, C.ink2),
    text(f2.id, '明细1名称', '稳健增利债券 A', 34, 528, 180, 16, 11, 400, C.body),
    text(f2.id, '明细1金额', '+12,240.00', 220, 527, 136, 17, 12, 700, C.up, 'right'),
    text(f2.id, '明细2名称', '科创 50ETF', 34, 558, 180, 16, 11, 400, C.body),
    text(f2.id, '明细2金额', '+52,803.50', 220, 557, 136, 17, 12, 700, C.up, 'right'),
    text(f2.id, '明细3名称', '现金管理 7 天', 34, 588, 180, 16, 11, 400, C.body),
    text(f2.id, '明细3金额', '+21,197.05', 220, 587, 136, 17, 12, 700, C.up, 'right'),

    rect(f2.id, '查看交易按钮', 18, 660, 354, 52, C.brand, 14, { shadow: 'md' }),
    text(f2.id, '查看交易文案', '查看交易明细', 18, 676, 354, 20, 14, 700, '#FFFFFF', 'center'),
  ];
  attach(doc, f2.id, f2Nodes);

  /* ---------------- 帧 3：交易确认 ---------------- */
  const f3 = frame(doc, '交易确认', 1040, 0, 390, 844, C.page, 36);
  const f3Nodes: SceneNode[] = [
    rect(f3.id, '标题栏', 0, 0, 390, 124, '#FFFFFF'),
    text(f3.id, '返回符号', '‹', 20, 58, 24, 30, 24, 400, C.ink),
    text(f3.id, '页面标题', '交易确认', 24, 62, 240, 30, 20, 700, C.ink),

    rect(f3.id, '订单摘要', 18, 148, 354, 236, '#FFFFFF', 16, { shadow: 'sm' }),
    text(f3.id, '摘要标题', '订单摘要', 34, 166, 140, 18, 12.5, 700, C.ink2),
    ...buildSummaryRows(f3.id, 204, [
      ['基金名称', '稳健增利债券 A'],
      ['买入金额', '¥50,000.00'],
      ['确认份额', '48,732.16 份'],
      ['预计确认', 'T+1 工作日'],
    ]),

    text(f3.id, '应付金额', '应付金额  ¥50,000.00', 18, 404, 354, 30, 20, 800, C.ink, 'center'),
    text(f3.id, '费率说明', '申购费率 0.15% · 预计到账 T+1', 18, 440, 354, 18, 11, 400, C.muted, 'center'),

    rect(f3.id, '风险提示卡', 18, 486, 354, 92, '#FFF8E8', 14, { stroke: { color: '#F0D79A', width: 1 } }),
    text(f3.id, '风险标题', '风险提示', 34, 502, 120, 16, 11, 700, '#8A6108'),
    text(
      f3.id,
      '风险正文',
      '基金投资有风险，过往业绩不代表未来表现，请根据自身风险承受能力谨慎决策。',
      34,
      524,
      322,
      44,
      10.5,
      400,
      '#8A6108',
      'left',
      { lineHeight: 1.5 },
    ),

    rect(f3.id, '确认买入按钮', 24, 716, 342, 52, C.brand, 14, { shadow: 'md' }),
    text(f3.id, '确认买入文案', '确认买入', 24, 731, 342, 22, 15, 700, '#FFFFFF', 'center'),
    text(f3.id, '取消文案', '取消，返回持仓', 24, 782, 342, 18, 11, 400, C.muted, 'center'),
  ];
  attach(doc, f3.id, f3Nodes);

  doc.prototype.startFrameId = f1.id;
  // 3 条连线：卡片 → 趋势 → 确认 → 返回。来源节点用名字查，避免手写 id。
  const find = (name: string): NodeId => {
    const hit = Object.values(doc.nodes).find((n) => n.name === name);
    if (!hit) throw new Error(`模板节点缺失：${name}`);
    return hit.id;
  };
  link(doc, find('资产总览卡'), f2.id, 'navigate', 'slide-left');
  link(doc, find('查看交易按钮'), f3.id, 'navigate', 'slide-left');
  link(doc, find('确认买入按钮'), undefined, 'back', 'fade');
}

function buildHoldingRows(parentId: NodeId, top: number, rows: Array<{ tint: string; mark: string; name: string; value: string; change: string; down: boolean }>): SceneNode[] {
  const out: SceneNode[] = [];
  rows.forEach((row, i) => {
    const y = top + i * 48;
    out.push(
      rect(parentId, `持仓点 ${i + 1}`, 34, y, 28, 28, row.tint, 9),
      text(parentId, `持仓字 ${i + 1}`, row.mark, 34, y + 6, 28, 16, 11, 700, '#FFFFFF', 'center'),
      text(parentId, `持仓名 ${i + 1}`, row.name, 72, y + 6, 150, 18, 12, 400, '#3C4658'),
      text(parentId, `持仓额 ${i + 1}`, row.value, 222, y + 6, 90, 18, 12, 700, '#17203A', 'right'),
      text(parentId, `持仓涨跌 ${i + 1}`, row.change, 318, y + 7, 50, 16, 10.5, 700, row.down ? '#19A974' : '#E5484D', 'right'),
    );
  });
  return out;
}

function buildSummaryRows(parentId: NodeId, top: number, rows: Array<[string, string]>): SceneNode[] {
  const out: SceneNode[] = [];
  rows.forEach(([label, value], i) => {
    const y = top + i * 40;
    out.push(
      text(parentId, `摘要标签 ${label}`, label, 34, y, 110, 18, 11.5, 400, '#8B95A7'),
      text(parentId, `摘要值 ${value}`, value, 160, y, 196, 18, 12, 600, '#141A26', 'right'),
    );
  });
  return out;
}

function buildWebDoc(doc: AsoarDoc): void {
  const f = frame(doc, '后台工作台', 0, 0, 1440, 1024, '#F4F6FA', 0);
  attach(doc, f.id, [
    rect(f.id, '侧边栏', 0, 0, 248, 1024, '#FFFFFF'),
    text(f.id, '产品名', 'Asoar 后台', 28, 30, 200, 24, 15, 800, '#141A26'),
    text(f.id, '菜单1', '总览', 28, 88, 160, 20, 13, 600, '#3E6BE0'),
    text(f.id, '菜单2', '项目管理', 28, 124, 160, 20, 13, 400, '#4B5568'),
    text(f.id, '菜单3', '数据报表', 28, 160, 160, 20, 13, 400, '#4B5568'),
    text(f.id, '标题', '工作台总览', 296, 44, 400, 36, 26, 800, '#141A26'),
    text(f.id, '副标题', '今天有 3 个待处理的交付任务', 296, 88, 420, 20, 13, 400, '#6B7688'),
    rect(f.id, '卡片1', 296, 136, 340, 150, '#FFFFFF', 14, { shadow: 'sm' }),
    rect(f.id, '卡片2', 660, 136, 340, 150, '#FFFFFF', 14, { shadow: 'sm' }),
    rect(f.id, '图表卡', 296, 312, 704, 320, '#FFFFFF', 14, { shadow: 'sm' }),
  ]);
  doc.prototype.startFrameId = f.id;
}

/* ------------------------------------------------------------------ */
/* 模板：网页页面（第十五轮）                                             */
/* 页面帧不固定尺寸：这里给的 1440×900 只是设计起点，内容长出边界会自动变大。 */
/* ------------------------------------------------------------------ */

function buildPageDoc(doc: AsoarDoc): void {
  const C = {
    ink: '#0F1B2D',
    ink2: '#16224A',
    navy2: '#22407A',
    body: '#3C4658',
    muted: '#6B7688',
    line: '#E4EAF4',
    soft: '#F3F6FC',
    brand: '#3E6BE0',
    brand2: '#2F55C4',
    white: '#FFFFFF',
  };

  const f = frame(doc, '首页', 0, 0, 1440, 900, C.white, 0);
  f.shadow = 'none';
  // 页面模式：宽高随内容、导出铺满视口、内容居中。
  f.page = { mode: 'page', align: 'center', fill: C.soft };

  const nodes: SceneNode[] = [
    /* ---------------- 顶部导航 ---------------- */
    rect(f.id, '导航底', 0, 0, 1440, 64, C.white),
    rect(f.id, '导航分割线', 0, 63, 1440, 1, C.line),
    text(f.id, 'Logo', 'NORTHWIND', 88, 21, 180, 22, 15, 800, C.ink2, 'left', { letterSpacing: 0.6 }),
    text(f.id, '菜单·产品', '产品', 330, 23, 60, 18, 13.5, 500, C.body),
    text(f.id, '菜单·方案', '解决方案', 398, 23, 78, 18, 13.5, 400, C.body),
    text(f.id, '菜单·客户', '客户案例', 484, 23, 78, 18, 13.5, 400, C.body),
    text(f.id, '菜单·价格', '价格', 570, 23, 60, 18, 13.5, 400, C.body),
    text(f.id, '登录', '登录', 1236, 23, 44, 18, 13.5, 500, C.body),
    rect(f.id, '试用按钮底', 1296, 15, 112, 34, C.brand, 17),
    text(f.id, '试用按钮字', '免费试用', 1296, 23, 112, 18, 13, 600, C.white, 'center'),

    /* ---------------- Hero ---------------- */
    rect(f.id, 'Hero底', 0, 64, 1440, 440, { type: 'linear', from: C.ink2, to: C.navy2, angle: 130 }),
    text(f.id, 'Hero标签', 'NEW · 3.0 已发布', 120, 138, 220, 16, 11.5, 700, '#8FB4F5', 'left', { letterSpacing: 1 }),
    text(f.id, 'Hero标题A', '把想法直接', 120, 168, 620, 62, 46, 800, C.white, 'left', { lineHeight: 1.2, letterSpacing: -0.5 }),
    text(f.id, 'Hero标题B', '变成可交付的网页', 120, 232, 620, 62, 46, 800, C.white, 'left', { lineHeight: 1.2, letterSpacing: -0.5 }),
    text(f.id, 'Hero副标题', '不用写代码，画完就能发布。原型、交互、数据在一个文件里跑起来。', 120, 314, 520, 44, 15, 400, '#C4D2E8', 'left', { lineHeight: 1.6 }),
    rect(f.id, '主按钮底', 120, 388, 152, 46, C.white, 23),
    text(f.id, '主按钮字', '免费开始', 120, 400, 152, 20, 14, 600, C.ink2, 'center'),
    rect(f.id, '次按钮底', 288, 388, 140, 46, { type: 'linear', from: 'rgba(255,255,255,0.14)', to: 'rgba(255,255,255,0.14)', angle: 0 }, 23, { stroke: { color: '#5C7BB8', width: 1 } }),
    text(f.id, '次按钮字', '看演示', 288, 400, 140, 20, 14, 500, '#D8E2F4', 'center'),

    /* 右侧产品窗口 */
    rect(f.id, '产品窗', 816, 122, 504, 336, C.white, 16, { shadow: 'lg' }),
    rect(f.id, '产品窗顶栏', 828, 134, 480, 30, C.soft, 8),
    rect(f.id, '窗点1', 840, 145, 8, 8, '#F2B8B5', 4),
    rect(f.id, '窗点2', 854, 145, 8, 8, '#F5D9A8', 4),
    rect(f.id, '窗点3', 868, 145, 8, 8, '#B7DCC8', 4),
    rect(f.id, '产品窗侧栏', 828, 176, 104, 270, C.soft, 8),
    text(f.id, '侧栏项1', '总览', 844, 192, 74, 16, 11.5, 600, C.brand),
    text(f.id, '侧栏项2', '项目', 844, 216, 74, 16, 11.5, 400, C.muted),
    text(f.id, '侧栏项3', '报表', 844, 240, 74, 16, 11.5, 400, C.muted),
    rect(f.id, '产品窗卡1', 944, 176, 352, 74, C.white, 8, { stroke: { color: C.line, width: 1 } }),
    rect(f.id, '产品窗卡1条', 960, 194, 120, 8, C.line, 4),
    rect(f.id, '产品窗卡1条2', 960, 210, 200, 8, C.soft, 4),
    rect(f.id, '产品窗卡2', 944, 262, 352, 74, C.white, 8, { stroke: { color: C.line, width: 1 } }),
    rect(f.id, '产品窗卡2条', 960, 280, 160, 8, C.line, 4),
    rect(f.id, '产品窗卡2条2', 960, 296, 240, 8, C.soft, 4),
    rect(f.id, '产品窗图', 944, 348, 352, 98, C.soft, 8),
    rect(f.id, '图柱1', 976, 396, 26, 34, '#AFC4F0', 4),
    rect(f.id, '图柱2', 1018, 380, 26, 50, '#7E9DE8', 4),
    rect(f.id, '图柱3', 1060, 366, 26, 64, C.brand, 4),
    rect(f.id, '图柱4', 1102, 388, 26, 42, '#AFC4F0', 4),
    rect(f.id, '图柱5', 1144, 374, 26, 56, '#7E9DE8', 4),
    rect(f.id, '图柱6', 1186, 356, 26, 74, C.brand, 4),

    /* ---------------- 三列特性 ---------------- */
    text(f.id, '特性标题', '为什么选 Northwind', 120, 552, 640, 34, 26, 800, C.ink, 'left', { letterSpacing: -0.3 }),
    text(f.id, '特性副标题', '从画第一笔到交付给客户，中间不需要换工具。', 120, 592, 640, 24, 14, 400, C.muted),
    rect(f.id, '特性卡1', 120, 636, 384, 186, C.white, 16, { stroke: { color: C.line, width: 1 } }),
    rect(f.id, '特性卡1图标', 148, 664, 40, 40, '#E7EEFF', 12),
    text(f.id, '特性卡1标题', '画完即交付', 148, 720, 320, 22, 15.5, 700, C.ink),
    text(f.id, '特性卡1描述', '画布上的每个元素都能挂交互，导出就是能点的网页，不用另做一版。', 148, 748, 328, 56, 13, 400, C.muted, 'left', { lineHeight: 1.65 }),
    rect(f.id, '特性卡2', 528, 636, 384, 186, C.white, 16, { stroke: { color: C.line, width: 1 } }),
    rect(f.id, '特性卡2图标', 556, 664, 40, 40, '#E6F6F0', 12),
    text(f.id, '特性卡2标题', '数据直接绑', 556, 720, 320, 22, 15.5, 700, C.ink),
    text(f.id, '特性卡2描述', '表格、列表、字段都指向同一份数据集，改一处全页同步。', 556, 748, 328, 56, 13, 400, C.muted, 'left', { lineHeight: 1.65 }),
    rect(f.id, '特性卡3', 936, 636, 384, 186, C.white, 16, { stroke: { color: C.line, width: 1 } }),
    rect(f.id, '特性卡3图标', 964, 664, 40, 40, '#FDF0E4', 12),
    text(f.id, '特性卡3标题', '离线可开', 964, 720, 320, 22, 15.5, 700, C.ink),
    text(f.id, '特性卡3描述', '导出的文件不依赖网络，双击就能演示，客户现场也不怕断网。', 964, 748, 328, 56, 13, 400, C.muted, 'left', { lineHeight: 1.65 }),

    /* ---------------- 数据条 ---------------- */
    rect(f.id, '数据底', 0, 874, 1440, 128, C.ink2),
    text(f.id, '数据1', '2.4×', 120, 902, 240, 40, 30, 800, C.white),
    text(f.id, '数据1说明', '平均交付周期缩短', 120, 946, 240, 18, 12.5, 400, '#9FB3D4'),
    text(f.id, '数据2', '12,800+', 520, 902, 260, 40, 30, 800, C.white),
    text(f.id, '数据2说明', '团队正在使用', 520, 946, 240, 18, 12.5, 400, '#9FB3D4'),
    text(f.id, '数据3', '99.2%', 940, 902, 240, 40, 30, 800, C.white),
    text(f.id, '数据3说明', '原型一次通过', 940, 946, 240, 18, 12.5, 400, '#9FB3D4'),

    /* ---------------- 页脚 ---------------- */
    rect(f.id, '页脚底', 0, 1002, 1440, 120, C.white),
    rect(f.id, '页脚线', 0, 1002, 1440, 1, C.line),
    text(f.id, '页脚Logo', 'NORTHWIND', 88, 1038, 180, 20, 13.5, 800, C.ink2, 'left', { letterSpacing: 0.6 }),
    text(f.id, '页脚版权', '© 2026 Northwind Studio. 保留所有权利。', 88, 1068, 420, 18, 12, 400, C.muted),
    text(f.id, '页脚链接1', '隐私政策', 1180, 1044, 80, 18, 12, 400, C.muted, 'right'),
    text(f.id, '页脚链接2', '服务条款', 1272, 1044, 80, 18, 12, 400, C.muted, 'right'),
  ];
  attach(doc, f.id, nodes);
  // 内容比 900 高：页面尺寸立刻按内容收敛，避免“导出时底部被截掉”。
  const size = pageContentSize(doc, f);
  f.w = Math.max(f.w, size.w);
  f.h = Math.max(f.h, size.h);
  doc.prototype.startFrameId = f.id;
}

/* ------------------------------------------------------------------ */

export function createDoc(name: string, template: TemplateKind = 'mobile'): AsoarDoc {
  const now = new Date().toISOString();
  const page: Page = { id: uid('p'), name: '页面 1', frameIds: [] };
  const doc: AsoarDoc = {
    schemaVersion: '1.0.0',
    id: uid('d'),
    name: name || '未命名原型',
    pages: [page],
    activePageId: page.id,
    nodes: {},
    assets: {},
    prototype: { startFrameId: undefined, links: [] },
    meta: { createdAt: now, updatedAt: now, appVersion: APP_VERSION },
  };
  if (template === 'mobile') buildMobileDoc(doc);
  if (template === 'web') buildWebDoc(doc);
  if (template === 'page') buildPageDoc(doc);
  return doc;
}

/** 空白文档 + 一个可立即绘制的默认帧（0 帧会让新手无从下手）。 */
export function createBlankDoc(name: string): AsoarDoc {
  const doc = createDoc(name, 'blank');
  const f = frame(doc, '画板 1', 0, 0, 390, 844, '#FFFFFF', 0);
  f.children = [];
  doc.prototype.startFrameId = f.id;
  return doc;
}



