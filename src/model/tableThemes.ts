/**
 * 表格主题（第五轮 T2）
 *
 * 为什么是「角色表」而不是再加一种 StylePatch：
 * 扁平的 StylePatch 只有 fill/stroke/radius/textColor 五个字段，套到一张表上就是
 * “所有矩形一个色、所有文字一个色”——第五轮实测里 Primary 按钮把表格压成一块蓝板，
 * 根因就在这里：补丁不知道谁是表头、谁是数据行、谁是一条线。
 *
 * 所以表格主题按 8 个角色描述字段（容器底 / 表头 / 正文行 / 斑马纹 / 分割线 / 内边距 /
 * 数字列 / 圆角），由 store.setTableTheme() 按角色写进对应节点：
 * - 只碰视觉字段，永远不碰 text.content（切主题不会吃字）；
 * - 一次切换包在一个 run() 里，Ctrl+Z 一步回退；
 * - 主题是「取值表」不是「运行时样式引用」，画布 / 预览 / 导出读到的仍是普通属性。
 *
 * 与 ComponentStyle 的关系：样式库里新增分组「表格」，但表格上禁用按钮类样式（T0 入口过滤），
 * 避免「点一下把表压平」这种不可逆的误操作。
 */

import type { ShadowKind } from './types';
import type { AsoarDoc } from './types';
import { DEFAULT_STYLE_TOKENS, tokenValue } from './styles';

export interface TableTheme {
  id: string;
  name: string;
  /** 面板里的一句话说明。 */
  desc: string;
  /**
   * 第十三轮 P0 T0：true = 颜色全部由表格角色令牌解析（系统主题），
   * 其余 8 套是固定的「取值表」，不随令牌漂移，保证老文档外观零变化。
   */
  tokenized?: boolean;
  surface: { fill: string; radius: number; stroke: string | null; shadow: ShadowKind };
  header: {
    /** null = 透明（让容器底的白色直接透出来）。 */
    fill: string | null;
    size: number;
    weight: number;
    color: string;
    letterSpacing: number;
  };
  row: { fill: string | null; altFill: string | null; size: number; weight: number; color: string };
  divider: { color: string; width: number; /** 左右内缩，0 = 通栏。 */ inset: number; show: boolean };
  padding: { x: number; y: number };
  /** 主题自带的斑马纹开关（切主题时写进 model.zebra）。 */
  zebra?: boolean;
  /** 主题推荐行高（切主题时写进 model.rowh；缺省沿用当前值）。 */
  rowh?: number;
}

/** 默认主题：白底 + 浅灰表头 + 通栏细线（等价于 V0.1.3 的预设外观）。 */
export const DEFAULT_TABLE_THEME = 'table-line';

export const TABLE_THEMES: TableTheme[] = [
  {
    id: 'table-line',
    name: '描边 · 默认',
    desc: '白底 + 浅灰表头 + 通栏细线，和旧预设一致',
    surface: { fill: '#FFFFFF', radius: 10, stroke: '#E3E8F0', shadow: 'none' },
    header: { fill: '#F4F6FA', size: 11, weight: 600, color: '#6B7688', letterSpacing: 0.2 },
    row: { fill: null, altFill: null, size: 12, weight: 400, color: '#141A26' },
    divider: { color: '#E3E8F0', width: 1, inset: 0, show: true },
    padding: { x: 16, y: 0 },
  },
  {
    id: 'table-zebra',
    name: '斑马纹',
    desc: '隔行浅蓝底，行多时最不容易串行',
    surface: { fill: '#FFFFFF', radius: 10, stroke: '#E3E8F0', shadow: 'none' },
    header: { fill: '#EDF3FC', size: 11, weight: 600, color: '#44546C', letterSpacing: 0.2 },
    row: { fill: null, altFill: '#F4F8FE', size: 12, weight: 400, color: '#141A26' },
    divider: { color: '#E8EEF8', width: 1, inset: 0, show: true },
    padding: { x: 16, y: 0 },
    zebra: true,
  },
  {
    id: 'table-plain',
    name: '无框极简',
    desc: '只留表头下线，行间无线，适合嵌在卡片里',
    surface: { fill: '#FFFFFF', radius: 0, stroke: null, shadow: 'none' },
    header: { fill: null, size: 11, weight: 600, color: '#6B7688', letterSpacing: 0.6 },
    row: { fill: null, altFill: null, size: 12, weight: 400, color: '#141A26' },
    divider: { color: '#DCE3EE', width: 1, inset: 0, show: false },
    padding: { x: 12, y: 0 },
  },
  {
    id: 'table-card',
    name: '卡片分组',
    desc: '圆角 14 + 轻投影，整张表当一个卡片',
    surface: { fill: '#FFFFFF', radius: 14, stroke: '#E9EEF7', shadow: 'sm' },
    header: { fill: '#F8FAFE', size: 11, weight: 600, color: '#44546C', letterSpacing: 0.2 },
    row: { fill: null, altFill: null, size: 12, weight: 400, color: '#141A26' },
    divider: { color: '#EFF3F9', width: 1, inset: 0, show: true },
    padding: { x: 16, y: 0 },
  },
  {
    id: 'table-dark',
    name: '深色表头',
    desc: '表头 #141A26 白字，其余同默认，后台表常用',
    surface: { fill: '#FFFFFF', radius: 10, stroke: '#E3E8F0', shadow: 'none' },
    header: { fill: '#141A26', size: 11, weight: 600, color: '#FFFFFF', letterSpacing: 0.4 },
    row: { fill: null, altFill: null, size: 12, weight: 400, color: '#141A26' },
    divider: { color: '#E3E8F0', width: 1, inset: 0, show: true },
    padding: { x: 16, y: 0 },
  },
  {
    id: 'table-finance',
    name: '财务对账',
    desc: '金额右对齐 + 等宽数字 + 表格横线，对账场景',
    surface: { fill: '#FFFFFF', radius: 4, stroke: '#D8DFEA', shadow: 'none' },
    header: { fill: '#F4F6FA', size: 11, weight: 600, color: '#44546C', letterSpacing: 0 },
    row: { fill: null, altFill: null, size: 12, weight: 400, color: '#141A26' },
    divider: { color: '#DFE5EE', width: 1, inset: 0, show: true },
    padding: { x: 12, y: 0 },
  },
  {
    id: 'table-compact',
    name: '紧凑数据表',
    desc: '行高 32、字号 11、内边距 10：一屏更多行',
    surface: { fill: '#FFFFFF', radius: 6, stroke: '#E3E8F0', shadow: 'none' },
    header: { fill: '#F6F8FC', size: 10.5, weight: 600, color: '#6B7688', letterSpacing: 0 },
    row: { fill: null, altFill: null, size: 11, weight: 400, color: '#141A26' },
    divider: { color: '#EDF1F8', width: 1, inset: 0, show: true },
    padding: { x: 10, y: 0 },
    rowh: 32,
  },
  {
    id: 'table-mobile',
    name: '移动列表式',
    desc: '无表头、行高 56、分割线内缩：手机端承载表格',
    surface: { fill: '#FFFFFF', radius: 0, stroke: null, shadow: 'none' },
    header: { fill: null, size: 11, weight: 600, color: '#6B7688', letterSpacing: 0 },
    row: { fill: null, altFill: null, size: 13, weight: 400, color: '#141A26' },
    divider: { color: '#EFF2F7', width: 1, inset: 16, show: true },
    padding: { x: 16, y: 0 },
    rowh: 56,
  },
  {
    id: 'table-system',
    name: '系统主题 · 跟随令牌',
    desc: '表头/斑马/线/文字全部读表格角色令牌，改令牌全表换皮',
    tokenized: true,
    surface: { fill: '#FFFFFF', radius: 10, stroke: '#E3E8F0', shadow: 'none' },
    header: { fill: '#F4F6FA', size: 11, weight: 600, color: '#6B7688', letterSpacing: 0.2 },
    row: { fill: null, altFill: '#F4F8FE', size: 12, weight: 400, color: '#141A26' },
    divider: { color: '#E3E8F0', width: 1, inset: 0, show: true },
    padding: { x: 16, y: 0 },
    zebra: true,
  },
];

/** 表格角色令牌 id：改这些令牌要重刷所有使用系统主题的表格。 */
export const TABLE_ROLE_TOKEN_IDS = [
  'tableSurface',
  'tableHeaderBg',
  'tableHeaderText',
  'tableZebraBg',
  'tableCellText',
  'tableBorder',
] as const;

export function isTableRoleToken(id: string): boolean {
  return (TABLE_ROLE_TOKEN_IDS as readonly string[]).includes(id);
}

/**
 * 把主题里的固定色换成令牌当前值。非 tokenized 主题原样返回（老外观零变化）。
 * 只换颜色与容器圆角，字号/行高/内边距保持主题自己的节奏。
 */
export function resolveTableTheme(doc: AsoarDoc, theme: TableTheme): TableTheme {
  if (!theme.tokenized) return theme;
  const value = (id: string): string | number => {
    const token = DEFAULT_STYLE_TOKENS.find((t) => t.id === id);
    return token ? tokenValue(doc, token) : '';
  };
  const color = (id: string): string => String(value(id));
  return {
    ...theme,
    surface: {
      ...theme.surface,
      fill: color('tableSurface'),
      stroke: color('tableBorder'),
      radius: Number(value('radiusCard')),
    },
    header: { ...theme.header, fill: color('tableHeaderBg'), color: color('tableHeaderText') },
    row: { ...theme.row, fill: null, altFill: color('tableZebraBg'), color: color('tableCellText') },
    divider: { ...theme.divider, color: color('tableBorder'), show: true },
  };
}

export function tableThemeById(id: string | undefined): TableTheme {
  return TABLE_THEMES.find((t) => t.id === id) ?? TABLE_THEMES[0];
}

/** 主题缩略卡的小色块：容器底 + 表头底，用于右栏与画布下拉。 */
export function themeSwatches(theme: TableTheme): { surface: string; header: string; line: string } {
  return {
    surface: theme.surface.fill,
    header: theme.header.fill ?? theme.surface.fill,
    line: theme.divider.show ? theme.divider.color : theme.surface.fill,
  };
}
