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
  /* 第二十九轮：中性灰字阶（CLN 产品档案 V5 已在用的三级）；归并散色时用它代替偏蓝的 mute / faint。 */
  { id: 'ink2', name: '深灰文字', kind: 'color', value: '#303133', fallback: '#303133', usage: '标题、强调正文' },
  { id: 'ink3', name: '中灰文字', kind: 'color', value: '#606266', fallback: '#606266', usage: '表单标签、正文摘要' },
  { id: 'ink4', name: '浅灰文字', kind: 'color', value: '#909399', fallback: '#909399', usage: '辅助说明、次要信息' },
  { id: 'mute', name: '次要文字', kind: 'color', value: '#6B7789', fallback: '#6B7789', usage: '辅助说明、表头' },
  { id: 'faint', name: '弱化文字', kind: 'color', value: '#9AA5B8', fallback: '#9AA5B8', usage: '占位符、禁用、刻度' },
  { id: 'line', name: '描边', kind: 'color', value: '#E3E8F0', fallback: '#E3E8F0', usage: '卡片描边、分割线' },
  { id: 'surface', name: '浅底', kind: 'color', value: '#F4F6FA', fallback: '#F4F6FA', usage: '底色块、未选中轨道' },
  { id: 'success', name: '成功色', kind: 'color', value: '#12A05C', fallback: '#12A05C', usage: '成功提示、涨幅' },
  { id: 'danger', name: '危险色', kind: 'color', value: '#E5484D', fallback: '#E5484D', usage: '删除、跌幅、错误' },
  { id: 'warning', name: '警告色', kind: 'color', value: '#D97706', fallback: '#D97706', usage: '警告提示、评分' },
  /* 第十三轮 P0 T0：表格角色令牌。系统主题 table-system 的 6 个颜色全部读这里，
     改一次令牌，所有使用系统主题的表格一起换皮（不再各自为政）。 */
  { id: 'tableSurface', name: '表格·容器底', kind: 'color', value: '#FFFFFF', fallback: '#FFFFFF', usage: '表格容器填充' },
  { id: 'tableHeaderBg', name: '表格·表头底', kind: 'color', value: '#F4F6FA', fallback: '#F4F6FA', usage: '表头行背景' },
  { id: 'tableHeaderText', name: '表格·表头字', kind: 'color', value: '#6B7688', fallback: '#6B7688', usage: '表头文字颜色' },
  { id: 'tableZebraBg', name: '表格·斑马底', kind: 'color', value: '#F4F8FE', fallback: '#F4F8FE', usage: '斑马纹隔行底色' },
  { id: 'tableCellText', name: '表格·正文', kind: 'color', value: '#141A26', fallback: '#141A26', usage: '数据单元格文字' },
  { id: 'tableBorder', name: '表格·线', kind: 'color', value: '#E3E8F0', fallback: '#E3E8F0', usage: '外框与行分割线' },
  { id: 'textTitle', name: '标题字号', kind: 'fontSize', value: 18, fallback: 18, usage: '页面标题、弹窗标题' },
  { id: 'textBody', name: '正文字号', kind: 'fontSize', value: 13, fallback: 13, usage: '列表主文案、表单值' },
  { id: 'textCaption', name: '说明字号', kind: 'fontSize', value: 11, fallback: 11, usage: '辅助说明、时间戳' },
  { id: 'radiusCard', name: '卡片圆角', kind: 'radius', value: 10, fallback: 10, usage: '卡片、弹窗、图表容器' },
  { id: 'radiusControl', name: '控件圆角', kind: 'radius', value: 8, fallback: 8, usage: '按钮、输入框、下拉框' },
  { id: 'radiusSoft', name: '小圆角', kind: 'radius', value: 6, fallback: 6, usage: '标签、小按钮、缩略图' },
  { id: 'shadowSm', name: '阴影·轻', kind: 'shadow', value: 'sm', fallback: 'sm', usage: '输入框、小卡片' },
  { id: 'shadowMd', name: '阴影·中', kind: 'shadow', value: 'md', fallback: 'md', usage: '弹窗、悬浮菜单' },
  /* 第二十九轮：外部原型（CLN 产品档案 V5）里已经稳定的 3 个平台色收编为令牌，
     而不是把它们改回近似色——视觉一像素不差，也让「游离样式」门禁能真的归零。 */
  { id: 'sideBg', name: '侧栏底', kind: 'color', value: '#2F393F', fallback: '#2F393F', usage: '深色侧栏背景' },
  { id: 'tagBg', name: '标签浅蓝底', kind: 'color', value: '#EEF5FF', fallback: '#EEF5FF', usage: '信息类标签底' },
  { id: 'tagLine', name: '标签描边', kind: 'color', value: '#BBD6FF', fallback: '#BBD6FF', usage: '信息类标签描边' },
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
/** 颜色字段值：固定色（#RRGGBB / #RRGGBBAA）或全局令牌引用。 */
export type StyleColorValue = string | { token: string };

/** 样式槽位里的单个字段值：颜色（含渐变）、数字、布尔、阴影档位、null（表示透明/无）。 */
export type StyleFieldValue =
  | string
  | number
  | boolean
  | null
  | { token: string }
  | { type: 'linear'; from: string; to: string; angle: number };

/** 槽位表：槽位名（box / text / header …）→ 字段名 → 值。只写声明过的槽位。 */
export type StyleSlots = Record<string, Record<string, StyleFieldValue>>;

/**
 * 新版样式条目（组件样式表）。
 *
 * 与旧版 ComponentStyle 的差别：旧版只有一份扁平 StylePatch（6 个字段）直接涂整棵子树，
 * 无法描述“表的表头 / 数据行 / 分割线”或“开关的轨道 / 滑块”。新版按「样式分类 category」
 * 区分属性集合，把外观拆成带名字的「槽位 slots」逐槽位写回对应图层；写进 slots 的字段才生效，
 * 没写的保持组件原样。`patch` 仅用于读取旧文档，保存时迁移成 slots。
 */
export interface StyleDef {
  id: string;
  /** 展示名：每个分类内默认 样式1、样式2…，可改名。 */
  name: string;
  /** 旧版分组名，保留用于兼容展示（如“按钮”“自定义”）。 */
  group?: string;
  /** 样式分类：button / input / select / table / tabs / shape-text … */
  category: string;
  /** 结构版本，初版 1。 */
  version?: number;
  /** template = 来自平台样式模板（可被平台升级覆盖）；local = 文件内新建，永不覆盖。 */
  origin?: 'template' | 'local';
  /** 平台内稳定键（如 otc.btn.1）；本地样式为 null。 */
  sourceKey?: string | null;
  /** 下拉里的展示分组标签（如“实心按钮”），只影响展示，不影响可选范围。 */
  groupTag?: string;
  /** 描述每个槽位外观的字段表。 */
  slots: StyleSlots;
  /** 旧版扁平补丁，仅在读取老文档/老主题包时出现，迁移后不再写入。 */
  patch?: StylePatch;
}

/** 兼容别名：既有代码里的 ComponentStyle 就是 StyleDef。 */
export type ComponentStyle = StyleDef;

/** 旧版 patch → 新版 slots 的纯迁移（读取老文档时调用，保存即写新结构）。 */
export function migrateLegacyStyle(raw: ComponentStyle | (Partial<StyleDef> & { patch?: StylePatch }), category?: string): StyleDef {
  if (raw.slots && typeof raw.slots === 'object') {
    return {
      ...raw,
      category: raw.category ?? category ?? 'button',
      slots: structuredClone(raw.slots),
    } as StyleDef;
  }
  const p: StylePatch = raw.patch ?? {};
  const cat = raw.category ?? category ?? (raw.group === '表格' ? 'table' : 'button');
  const slots: StyleSlots = {};
  if (cat === 'table') {
    const surface: Record<string, StyleFieldValue> = {};
    if (typeof p.fill === 'string') surface.fill = p.fill;
    if (typeof p.radius === 'number') surface.radius = p.radius;
    if (p.stroke) {
      surface.strokeColor = p.stroke.color;
      surface.strokeWidth = p.stroke.width;
    }
    if (p.shadow) surface.shadow = p.shadow as string;
    if (Object.keys(surface).length) slots.surface = surface;
    const row: Record<string, StyleFieldValue> = {};
    if (p.textColor) row.color = p.textColor;
    if (typeof p.fontSize === 'number') row.fontSize = p.fontSize;
    if (Object.keys(row).length) slots.row = row;
  } else {
    const box: Record<string, StyleFieldValue> = {};
    if (p.fill !== undefined && p.fill !== null) box.fill = typeof p.fill === 'string' ? p.fill : p.fill.from;
    if (p.stroke) {
      box.strokeColor = p.stroke.color;
      box.strokeWidth = p.stroke.width;
    } else if (p.stroke === null) {
      box.strokeWidth = 0;
    }
    if (typeof p.radius === 'number') box.radius = p.radius;
    if (p.shadow !== undefined) box.shadow = typeof p.shadow === 'string' ? p.shadow : 'sm';
    if (Object.keys(box).length) slots.box = box;
    const text: Record<string, StyleFieldValue> = {};
    if (p.textColor) text.color = p.textColor;
    if (typeof p.fontSize === 'number') text.fontSize = p.fontSize;
    if (Object.keys(text).length) slots.text = text;
  }
  return {
    id: raw.id ?? '',
    name: raw.name ?? '样式',
    group: raw.group ?? '自定义',
    category: cat,
    version: 1,
    origin: raw.origin ?? 'local',
    sourceKey: raw.sourceKey ?? null,
    groupTag: raw.groupTag,
    slots,
  };
}

/**
 * 内置样式种子：新文档 / 未落盘样式库的 .as 使用。每个分类各自从「样式1」开始；
 * 颜色用令牌引用（改品牌色随令牌漂移），模板与导出时解析成具体值。
 */
function seed(doc: AsoarDoc): StyleDef[] {
  const radius = Number(tokenValue(doc, DEFAULT_STYLE_TOKENS.find((t) => t.id === 'radiusControl')!));
  const cardRadius = Number(tokenValue(doc, DEFAULT_STYLE_TOKENS.find((t) => t.id === 'radiusCard')!));
  return [
    {
      id: 'seed-btn-1',
      name: '样式1',
      category: 'button',
      version: 1,
      origin: 'template',
      sourceKey: 'seed.btn.1',
      groupTag: '实心按钮',
      slots: {
        box: { fill: { token: 'brand' }, strokeWidth: 0, radius: 12, h: 44 },
        text: { color: '#FFFFFF', fontSize: 14, fontWeight: 700 },
        icon: { color: '#FFFFFF' },
        state: { selectedFill: { token: 'brand' }, selectedColor: '#FFFFFF' },
      },
    },
    {
      id: 'seed-btn-2',
      name: '样式2',
      category: 'button',
      version: 1,
      origin: 'template',
      sourceKey: 'seed.btn.2',
      groupTag: '描边按钮',
      slots: {
        box: { fill: '#FFFFFF', strokeColor: { token: 'brand' }, strokeWidth: 1.5, radius: 12, h: 44 },
        text: { color: { token: 'brand' }, fontSize: 14, fontWeight: 600 },
        icon: { color: { token: 'brand' } },
        state: { selectedFill: { token: 'brand' }, selectedColor: '#FFFFFF' },
      },
    },
    {
      id: 'seed-btn-3',
      name: '样式3',
      category: 'button',
      version: 1,
      origin: 'template',
      sourceKey: 'seed.btn.3',
      groupTag: '文字与图标按钮',
      slots: {
        box: { fill: '#FFFFFF00', strokeWidth: 0, radius, h: 36 },
        text: { color: '#141A26', fontSize: 14, fontWeight: 500 },
        icon: { color: '#141A26' },
        state: { selectedFill: { token: 'brand' }, selectedColor: '#FFFFFF' },
      },
    },
    {
      id: 'seed-btn-4',
      name: '样式4',
      category: 'button',
      version: 1,
      origin: 'template',
      sourceKey: 'seed.btn.4',
      groupTag: '危险按钮',
      slots: {
        box: { fill: { token: 'danger' }, strokeWidth: 0, radius, h: 36 },
        text: { color: '#FFFFFF', fontSize: 14, fontWeight: 600 },
        icon: { color: '#FFFFFF' },
        state: { selectedFill: { token: 'danger' }, selectedColor: '#FFFFFF' },
      },
    },
    {
      id: 'seed-input-1',
      name: '样式1',
      category: 'input',
      version: 1,
      origin: 'template',
      sourceKey: 'seed.input.1',
      slots: {
        box: { fill: '#FFFFFF', strokeColor: '#DDE4EE', strokeWidth: 1, radius: 8, h: 34 },
        text: { color: '#333333', fontSize: 13 },
        placeholder: { color: '#9AA5B8', fontSize: 13 },
        label: { color: '#303133', fontSize: 13 },
        required: { color: '#E5484D' },
        disabled: { fill: '#F5F7FA', color: '#999999' },
      },
    },
    {
      id: 'seed-table-1',
      name: '样式1',
      category: 'table',
      version: 1,
      origin: 'template',
      sourceKey: 'seed.table.1',
      slots: {
        surface: { fill: { token: 'tableSurface' }, radius: cardRadius, strokeColor: { token: 'tableBorder' }, strokeWidth: 1, shadow: 'none' },
        header: { fill: { token: 'tableHeaderBg' }, color: { token: 'tableHeaderText' }, fontSize: 11, fontWeight: 600, letterSpacing: 0.2 },
        row: { fill: null, altFill: { token: 'tableZebraBg' }, color: { token: 'tableCellText' }, fontSize: 12, fontWeight: 400, zebra: true },
        divider: { show: true, color: { token: 'tableBorder' }, width: 1, inset: 0 },
        padding: { x: 16 },
      },
    },
  ];
}

/** 当前文档可用的样式库：有落盘就用落盘的（顺带把旧 patch 结构迁成 slots），否则用内置种子。 */
export function resolveComponentStyles(doc: AsoarDoc): ComponentStyle[] {
  const stored = doc.componentStyles;
  if (stored && stored.length) return stored.map((s) => migrateLegacyStyle(s));
  return seed(doc);
}

/** 解析颜色字段：支持固定 hex 与 { token } 引用。 */
export function resolveColorValue(doc: AsoarDoc, value: StyleFieldValue | undefined, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'object' && value && 'token' in value) {
    const t = DEFAULT_STYLE_TOKENS.find((x) => x.id === (value as { token: string }).token);
    if (!t) return fallback;
    return String(tokenValue(doc, t));
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return value;
  return fallback;
}

/** 样式的代表色，用于右栏样式行与列表里的小色块。 */
export function styleSwatch(style: ComponentStyle): string {
  const s = style.slots ?? {};
  const pick = (slot: string, key: string): string | null => {
    const v = s[slot]?.[key];
    if (typeof v === 'string' && v.startsWith('#')) return v;
    if (v && typeof v === 'object' && 'token' in v) return `token:${(v as { token: string }).token}`;
    return null;
  };
  const candidates = [
    pick('box', 'fill'),
    pick('surface', 'fill'),
    pick('panel', 'fill'),
    pick('bar', 'fill'),
    pick('header', 'fill'),
    pick('box', 'strokeColor'),
    pick('text', 'color'),
  ];
  for (const c of candidates) {
    if (c && c.startsWith('#') && !/^#[0-9a-fA-F]{6}00$/.test(c)) return c;
  }
  return '#FFFFFF';
}

/** 样式的一句话描述（悬停 tooltip）。 */
export function styleSummary(style: ComponentStyle): string {
  const bits: string[] = [];
  const s = style.slots ?? {};
  const show = (v: StyleFieldValue | undefined): string => {
    if (v === undefined || v === null) return '透明';
    if (typeof v === 'object' && v && 'token' in v) return `令牌 ${(v as { token: string }).token}`;
    return String(v);
  };
  if (s.box?.fill !== undefined) bits.push(`填充 ${show(s.box.fill)}`);
  if (s.box?.radius !== undefined) bits.push(`圆角 ${show(s.box.radius)}`);
  if (s.text?.color !== undefined) bits.push(`文字 ${show(s.text.color)}`);
  if (s.header?.fill !== undefined) bits.push(`表头 ${show(s.header.fill)}`);
  if (s.surface?.radius !== undefined) bits.push(`圆角 ${show(s.surface.radius)}`);
  return bits.join(' · ') || style.category;
}

/* ------------------------------------------------------------------------ */
/* 第十三轮 P0 T3：主题包（.asr-theme.json）                                  */
/* ------------------------------------------------------------------------ */

/**
 * 主题包 = 一套「设计系统」的可搬运快照。
 *
 * 为什么是文件而不是云端：本轮仍然零网络；客户给的设计规范通常就是一份 JSON/表格，
 * 导出 → 改 → 导入是最短的闭环。包内只放三类东西：
 * - tokens：18+6 个令牌的当前值（颜色 / 字号 / 圆角 / 阴影）；
 * - componentStyles：命名样式库（按钮/导航等预设引用的样式）；
 * - tableThemeId：表格默认主题（系统主题 table-system = 全令牌驱动）。
 *
 * 刻意不带页面节点：主题包只描述“长什么样”，不搬运内容；旧文档导入后不迁移结构。
 */
export interface ThemePack {
  schema: 'asr-theme/1';
  name: string;
  createdAt: string;
  /** key = 令牌 id；只允许已知 id，且值的类型必须与令牌 kind 匹配。 */
  tokens: Record<string, string | number>;
  componentStyles?: ComponentStyle[];
  tableThemeId?: string;
}

export interface ThemePackCheck {
  pack: ThemePack | null;
  errors: string[];
  warnings: string[];
}

const SHADOW_KINDS = new Set(['none', 'sm', 'md', 'lg']);
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function checkTokenValue(token: StyleToken, value: unknown): string | null {
  if (token.kind === 'color') {
    if (typeof value !== 'string' || !HEX.test(value)) return `「${token.name}」需要 #RRGGBB 颜色`;
    return null;
  }
  if (token.kind === 'fontSize' || token.kind === 'radius') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 400) {
      return `「${token.name}」需要 0–400 的数字`;
    }
    return null;
  }
  if (typeof value !== 'string' || !SHADOW_KINDS.has(value)) return `「${token.name}」需要 none/sm/md/lg`;
  return null;
}

function checkComponentStyle(raw: unknown, index: number): string | null {
  if (!raw || typeof raw !== 'object') return `componentStyles[${index}] 不是对象`;
  const s = raw as Partial<ComponentStyle>;
  if (typeof s.id !== 'string' || !s.id.trim()) return `componentStyles[${index}] 缺少 id`;
  if (typeof s.name !== 'string' || !s.name.trim()) return `componentStyles[${index}] 缺少 name`;
  /* 新版用 slots + category；旧版主题包仍可带 group + patch，读取时自动迁移。 */
  const hasSlots = !!s.slots && typeof s.slots === 'object';
  const hasPatch = !!s.patch && typeof s.patch === 'object';
  if (!hasSlots && !hasPatch) return `componentStyles[${index}] 缺少 slots（或旧版 patch）`;
  if (hasSlots && typeof s.category !== 'string') return `componentStyles[${index}] 缺少 category`;
  return null;
}

/** 校验并归一化主题包：坏字段逐条报错，不静默吞掉（导入面板直接展示这些句子）。 */
export function parseThemePack(raw: unknown): ThemePackCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!raw || typeof raw !== 'object') return { pack: null, errors: ['不是合法的 JSON 对象'], warnings };
  const r = raw as Partial<ThemePack>;
  if (r.schema !== 'asr-theme/1') errors.push('schema 必须是 "asr-theme/1"');
  if (typeof r.name !== 'string' || !r.name.trim()) errors.push('缺少主题包名称 name');
  if (!r.tokens || typeof r.tokens !== 'object' || Array.isArray(r.tokens)) {
    errors.push('tokens 必须是对象');
    return { pack: null, errors, warnings };
  }
  const tokens: Record<string, string | number> = {};
  for (const [id, value] of Object.entries(r.tokens)) {
    const token = DEFAULT_STYLE_TOKENS.find((t) => t.id === id);
    if (!token) {
      warnings.push(`未知令牌「${id}」已忽略（可能是更新版本导出的）`);
      continue;
    }
    const bad = checkTokenValue(token, value);
    if (bad) errors.push(bad);
    else tokens[id] = value as string | number;
  }
  const componentStyles: ComponentStyle[] = [];
  if (r.componentStyles !== undefined) {
    if (!Array.isArray(r.componentStyles)) errors.push('componentStyles 必须是数组');
    else {
      r.componentStyles.forEach((s, i) => {
        const bad = checkComponentStyle(s, i);
        if (bad) errors.push(bad);
        else {
          const c = s as ComponentStyle;
          componentStyles.push(migrateLegacyStyle(c));
        }
      });
    }
  }
  if (r.tableThemeId !== undefined && typeof r.tableThemeId !== 'string') errors.push('tableThemeId 必须是字符串');
  if (errors.length) return { pack: null, errors, warnings };
  return {
    pack: {
      schema: 'asr-theme/1',
      name: String(r.name).trim(),
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
      tokens,
      componentStyles: componentStyles.length ? componentStyles : undefined,
      tableThemeId: r.tableThemeId,
    },
    errors,
    warnings,
  };
}

/** 导出当前文档的主题快照（只含与默认值不同的令牌 + 样式库 + 表格默认主题）。 */
export function themePackFromDoc(doc: AsoarDoc, name: string, tableThemeId?: string): ThemePack {
  const tokens: Record<string, string | number> = {};
  for (const t of resolveTokens(doc)) {
    if (t.value !== t.fallback) tokens[t.id] = t.value;
  }
  return {
    schema: 'asr-theme/1',
    name: name || '未命名主题',
    createdAt: new Date().toISOString(),
    tokens,
    componentStyles: doc.componentStyles?.length ? doc.componentStyles : undefined,
    tableThemeId,
  };
}
