import type { AsoarDoc, FillValue, ShadowValue } from './types';

/**
 * 快速样式 / 批量样式补丁：只描述“要统一成什么”，由 store 决定落到哪些节点上。
 * 与 SceneNode 的渲染字段一一对应，避免再发明一套并行属性名。
 */
export interface StylePatch {
  fill?: FillValue;
  stroke?: { color: string; width: number } | null;
  radius?: number;
  /** 档位或自定义参数：节点上可能已经是逐节点投影（A3）。 */
  shadow?: ShadowValue;
  /** 文字颜色（只作用于带 text 的节点）。 */
  textColor?: string;
  /** 字号（只作用于带 text 的节点）。 */
  fontSize?: number;
}

/**
 * 样式令牌（Design Tokens）——「样式管理控制中心」的数据源。
 *
 * 为什么要做令牌而不是直接改属性：
 * 1. 预设组件是「规格树物化」出来的普通节点，颜色/字号/圆角全部写死在节点的字面量里，
 *    没有引用关系；如果只提供单节点改色，用户要改 40 个组件就得点 200 次。
 * 2. 建立“旧值 → 新值”的字面量映射，就能一次性横扫全文档里所有使用同一令牌的节点，
 *    既不需要给每个节点加引用字段（会破坏现有文档的向后兼容），也天然可逆（撤销一步）。
 * 3. 令牌值持久化在 `doc.styles`，重开文档后控制中心显示的是用户最后一次设定的值，
 *    而不是代码里的默认值。
 *
 * 约定：`value` 是“当前值”，也是匹配依据；用户改值时用旧值匹配、新值写入。
 */
export type StyleTokenKind = 'color' | 'fontSize' | 'radius' | 'shadow';

export interface StyleToken {
  id: string;
  name: string;
  kind: StyleTokenKind;
  /** 当前值：颜色为 hex，字号/圆角为数字，阴影为 none|sm|md|lg。 */
  value: string | number;
  /** 代码内置默认值，用于“恢复默认”。 */
  fallback: string | number;
  /** 控制中心的一句话说明（出现在标题右侧的 tooltip）。 */
  usage: string;
}

/**
 * 默认令牌表。数值与 `docs/assets/mock.css`、`src/export/styles.ts` 的设计口径保持一致，
 * 这样“设计稿 / 编辑器 / 导出 HTML”三处的颜色与圆角不会各说各话。
 */
export const DEFAULT_STYLE_TOKENS: StyleToken[] = [
  { id: 'brand', name: '品牌色', kind: 'color', value: '#3E6BE0', fallback: '#3E6BE0', usage: '主要按钮、选中态、图表主色' },
  { id: 'brandSoft', name: '品牌浅色', kind: 'color', value: '#E8EEFB', fallback: '#E8EEFB', usage: '标签底、选中行、图标底' },
  { id: 'ink', name: '正文色', kind: 'color', value: '#141A26', fallback: '#141A26', usage: '标题与正文文字' },
  { id: 'mute', name: '次要文字', kind: 'color', value: '#6B7789', fallback: '#6B7789', usage: '辅助说明、表头' },
  { id: 'faint', name: '弱化文字', kind: 'color', value: '#9AA5B8', fallback: '#9AA5B8', usage: '占位符、禁用、刻度' },
  { id: 'line', name: '描边', kind: 'color', value: '#E3E8F0', fallback: '#E3E8F0', usage: '卡片描边、分割线' },
  { id: 'surface', name: '浅底', kind: 'color', value: '#F4F6FA', fallback: '#F4F6FA', usage: '底色块、未选中轨道' },
  { id: 'success', name: '成功色', kind: 'color', value: '#12A05C', fallback: '#12A05C', usage: '成功提示、涨幅' },
  { id: 'danger', name: '危险色', kind: 'color', value: '#E5484D', fallback: '#E5484D', usage: '删除、跌幅、错误' },
  { id: 'warning', name: '警告色', kind: 'color', value: '#D97706', fallback: '#D97706', usage: '警告提示、评分' },
  { id: 'textTitle', name: '标题字号', kind: 'fontSize', value: 18, fallback: 18, usage: '页面标题、弹窗标题' },
  { id: 'textBody', name: '正文字号', kind: 'fontSize', value: 13, fallback: 13, usage: '列表主文案、表单值' },
  { id: 'textCaption', name: '说明字号', kind: 'fontSize', value: 11, fallback: 11, usage: '辅助说明、时间戳' },
  { id: 'radiusCard', name: '卡片圆角', kind: 'radius', value: 10, fallback: 10, usage: '卡片、弹窗、图表容器' },
  { id: 'radiusControl', name: '控件圆角', kind: 'radius', value: 8, fallback: 8, usage: '按钮、输入框、下拉框' },
  { id: 'radiusSoft', name: '小圆角', kind: 'radius', value: 6, fallback: 6, usage: '标签、小按钮、缩略图' },
  { id: 'shadowSm', name: '阴影·轻', kind: 'shadow', value: 'sm', fallback: 'sm', usage: '输入框、小卡片' },
  { id: 'shadowMd', name: '阴影·中', kind: 'shadow', value: 'md', fallback: 'md', usage: '弹窗、悬浮菜单' },
];

/** 读取令牌当前值：文档里有用户改动就优先，否则用默认值。 */
export function tokenValue(doc: AsoarDoc, token: StyleToken): string | number {
  const stored = doc.styles?.[token.id];
  return stored === undefined ? token.value : stored;
}

/** 合并后的完整令牌表（供控制中心渲染）。 */
export function resolveTokens(doc: AsoarDoc): StyleToken[] {
  return DEFAULT_STYLE_TOKENS.map((t) => ({ ...t, value: tokenValue(doc, t) }));
}

export type StyleScope = 'doc' | 'page' | 'selection';

export const STYLE_SCOPE_LABEL: Record<StyleScope, string> = {
  doc: '全部页面',
  page: '当前页',
  selection: '选中的组件',
};

/* ------------------------------------------------------------------------ */
/* 命名样式（组件样式）：方案 A「右侧属性面板」的数据源                        */
/* ------------------------------------------------------------------------ */

/**
 * 一个可复用的“组件样式”。
 *
 * 设计取舍：
 * 1. `patch` 直接复用 StylePatch —— 套用样式与「快速样式」「批量统一」走的是同一套
 *    字段与同一个 store.stylePatchFor()，所以不存在“样式套用”和“手动改样式”两套逻辑；
 * 2. 不引入“样式 → 属性”的运行时解析层：套用时把补丁物化进节点，画布/预览/导出都不需要
 *    理解样式引用，旧文档也不需要迁移（没有 componentStyles 就回落内置种子）；
 * 3. 令牌联动通过两条路保持（见 store.setStyleToken）：
 *    - 内置种子在“首次被使用”时按当前令牌值生成；
 *    - 用户改过令牌后，已落盘的样式库按“旧值 → 新值”同步改写，和节点上的横扫规则完全一致。
 */
export interface ComponentStyle {
  id: string;
  /** 展示名，例如 “Primary / 主按钮”。 */
  name: string;
  /** 分组名，例如 “按钮”“状态”；管理浮层按它分组展示。 */
  group: string;
  patch: StylePatch;
}

/**
 * 内置样式种子的“取值器”：颜色/圆角/阴影全部读令牌，保证和设计稿、导出 HTML 同口径。
 * 之所以是函数而不是常量：令牌可能已被用户改过，内置样式也应该跟着漂移。
 */
function seed(doc: AsoarDoc): ComponentStyle[] {
  const value = (id: string): string | number => {
    const token = DEFAULT_STYLE_TOKENS.find((t) => t.id === id);
    return token ? tokenValue(doc, token) : '';
  };
  const brand = String(value('brand'));
  const danger = String(value('danger'));
  const ink = String(value('ink'));
  const surface = String(value('surface'));
  const radius = Number(value('radiusControl'));
  return [
    {
      id: 'btn-primary',
      name: 'Primary / 主按钮',
      group: '按钮',
      patch: { fill: brand, textColor: '#FFFFFF', radius, shadow: 'md' },
    },
    {
      id: 'btn-secondary',
      name: 'Secondary / 次按钮',
      group: '按钮',
      patch: { fill: '#FFFFFF', stroke: { color: brand, width: 1 }, textColor: brand, radius, shadow: 'none' },
    },
    {
      id: 'btn-ghost',
      name: 'Ghost / 文字按钮',
      group: '按钮',
      patch: { fill: surface, textColor: brand, radius: 6, shadow: 'none' },
    },
    {
      id: 'btn-danger',
      name: 'Danger / 危险按钮',
      group: '按钮',
      patch: { fill: danger, textColor: '#FFFFFF', radius, shadow: 'none' },
    },
    {
      id: 'btn-dark',
      name: 'Dark / 深色按钮',
      group: '按钮',
      patch: { fill: ink, textColor: '#FFFFFF', radius, shadow: 'sm' },
    },
  ];
}

/** 当前文档可用的样式库：有落盘就用落盘的，否则用按令牌生成的内置种子。 */
export function resolveComponentStyles(doc: AsoarDoc): ComponentStyle[] {
  const stored = doc.componentStyles;
  return stored && stored.length ? stored : seed(doc);
}

/** 样式的代表色，用于右栏样式行与列表里的小色块。 */
export function styleSwatch(style: ComponentStyle): string {
  const fill = style.patch.fill;
  if (typeof fill === 'string') return fill;
  if (fill && typeof fill === 'object') return fill.from;
  return style.patch.stroke?.color ?? style.patch.textColor ?? '#FFFFFF';
}

/** 样式的一句话描述（悬停 tooltip），省得用户点开才知道它长什么样。 */
export function styleSummary(style: ComponentStyle): string {
  const bits: string[] = [];
  if (typeof style.patch.fill === 'string') bits.push(`填充 ${style.patch.fill}`);
  if (style.patch.stroke) bits.push(`描边 ${style.patch.stroke.color}/${style.patch.stroke.width}`);
  if (style.patch.radius !== undefined) bits.push(`圆角 ${style.patch.radius}`);
  if (style.patch.shadow) bits.push(`阴影 ${style.patch.shadow}`);
  if (style.patch.textColor) bits.push(`文字 ${style.patch.textColor}`);
  return bits.join(' · ');
}
