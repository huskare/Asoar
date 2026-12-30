/**
 * 表格列格式（状态标签 / 操作链接 / 金额 / 日期 / 多选框）与智能列宽。
 *
 * 这一层只做纯计算，不依赖 store：
 * - 展示文本与规则颜色在「画布 / 导出 / 编辑数据弹窗」三处共用同一口径；
 * - 智能列宽按「表头 + 全部单元格展示文本」的实际字宽 + 左右内边距估算，
 *   避免每个列都手填宽度。
 *
 * 约定：单元格 text.content 永远保存原始值，格式化只发生在渲染期，
 * 因此反复套用格式不会把原值改坏（金额 7000 → 显示 7,000.00，原值仍是 7000）。
 */

import type { AsoarDoc, NodeId, SceneNode, TableAction, TableColumn, TableColumnFormat, TableCheckboxOptions, TableModel, TableStatusRule } from './types';
import { resolveTableTheme, tableThemeById } from './tableThemes';
import { measureTextWidth } from './textMetrics';
import { TABLE_MAX_COL_W, TABLE_MIN_COL_W } from './tableConstants';

export const DEFAULT_STATUS_RULES: TableStatusRule[] = [
  { values: ['未关联', '草稿', '未开始'], color: '#6B7789', bold: false, dot: true },
  { values: ['待生效', '生效', '进行中', '成功'], color: '#12A05C', bold: true, dot: true },
  { values: ['终止', '作废', '失败'], color: '#E5484D', bold: true, dot: true },
];

export const DEFAULT_TABLE_ACTIONS: TableAction[] = [
  { name: '删除', color: '#E5484D' },
  { name: '查看', color: '#3E6BE0' },
];

export const DEFAULT_DATE_FORMAT = 'YYYY-MM-DD';

export const DATE_FORMATS = ['YYYY-MM-DD', 'YYYY/MM/DD', 'YYYY年MM月DD日', 'YYYY-MM-DD HH:mm:ss'];

/** 多选框格式（format = 'checkbox'）默认判定为「已勾选」的原文值。 */
export const DEFAULT_CHECKED_VALUES = ['是', '✓', '√', '1', 'true', '已选', '选中', 'y', 'yes'];

/** 多选框视觉常量：画布伪元素与导出 CSS 共用同一口径（16×16、圆角 4）。 */
export const CHECKBOX_SIZE = 16;
export const CHECKBOX_RADIUS = 4;
export const CHECKBOX_LABEL_GAP = 8;
export const CHECKBOX_DEFAULT_COLOR = '#3E6BE0';
export const CHECKBOX_BORDER_COLOR = '#C9D2E2';

export const TABLE_FORMAT_LABEL: Record<TableColumnFormat, string> = {
  text: '纯文本',
  status: '状态标签',
  action: '操作链接',
  amount: '金额',
  date: '日期',
  checkbox: '多选框',
};

export function columnFormat(col: TableColumn | null | undefined): TableColumnFormat {
  return col?.format ?? 'text';
}

/** 规则里的匹配值：兼容「草稿、未关联」「草稿,未关联」这类写法。 */
export function normalizeRuleValues(v: string | string[] | undefined): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  return String(v ?? '')
    .split(/[、,，|/\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** 深拷贝列配置（弹窗草稿与文档模型不共享 rules/actions 数组）。 */
export function cloneTableColumn(col: TableColumn): TableColumn {
  return {
    ...col,
    rules: col.rules ? col.rules.map((r) => ({ ...r, values: r.values.slice() })) : undefined,
    actions: col.actions ? col.actions.map((a) => ({ ...a })) : undefined,
    amount: col.amount ? { ...col.amount } : undefined,
    checkbox: col.checkbox ? { ...col.checkbox, checkedValues: col.checkbox.checkedValues?.slice() } : undefined,
  };
}

/** 补全列配置默认值（切格式时由 store / 面板调用）：不改调用方已有字段。 */
export function normalizeTableColumn(col: TableColumn): TableColumn {
  const next: TableColumn = { ...col };
  if (next.format === 'status') {
    if (!next.rules || !next.rules.length) next.rules = DEFAULT_STATUS_RULES.map((r) => ({ ...r, values: r.values.slice() }));
    if (next.dot === undefined) next.dot = true;
  }
  if (next.format === 'action') {
    if (!next.actions || !next.actions.length) next.actions = DEFAULT_TABLE_ACTIONS.map((a) => ({ ...a }));
    if (next.gap === undefined) next.gap = 14;
  }
  if (next.format === 'amount' && !next.amount) next.amount = { thousand: true, decimals: 2, right: false };
  if (next.format === 'date' && !next.dateFormat) next.dateFormat = DEFAULT_DATE_FORMAT;
  if (next.format === 'checkbox') {
    const cb: TableCheckboxOptions = next.checkbox ? { ...next.checkbox } : {};
    if (!cb.checkedValues || !cb.checkedValues.length) cb.checkedValues = DEFAULT_CHECKED_VALUES.slice();
    if (cb.showLabel === undefined) cb.showLabel = false;
    if (cb.selectAll === undefined) cb.selectAll = true;
    if (cb.interactive === undefined) cb.interactive = true;
    if (!cb.color) cb.color = CHECKBOX_DEFAULT_COLOR;
    next.checkbox = cb;
  }
  if (!next.lock) next.lock = 'none';
  return next;
}

/** 状态列：命中第一条规则（空 values 视为兜底）。 */
export function matchStatusRule(col: TableColumn | null | undefined, raw: string): TableStatusRule | null {
  const rules = col?.rules;
  if (!rules || !rules.length) return null;
  const val = String(raw ?? '').trim();
  for (const r of rules) {
    const vals = normalizeRuleValues(r.values);
    if (!vals.length) return r;
    if (vals.includes(val)) return r;
  }
  return null;
}

/** 多选框列配置归一：缺省字段取默认值（旧文档 / 只写了 format 的列也能直接渲染）。 */
export function checkboxOptionsOf(col: TableColumn | null | undefined): Required<TableCheckboxOptions> {
  const cb = col?.checkbox ?? {};
  return {
    checkedValues: cb.checkedValues && cb.checkedValues.length ? cb.checkedValues : DEFAULT_CHECKED_VALUES.slice(),
    showLabel: cb.showLabel === true,
    selectAll: cb.selectAll !== false,
    interactive: cb.interactive !== false,
    color: cb.color || CHECKBOX_DEFAULT_COLOR,
  };
}

/** 单元格原文是否命中「已勾选」集合（trim + 忽略大小写）。 */
export function isCheckedCell(col: TableColumn | null | undefined, raw: string): boolean {
  const val = String(raw ?? '').trim().toLowerCase();
  if (!val) return false;
  const values = checkboxOptionsOf(col).checkedValues;
  return values.some((v) => String(v).trim().toLowerCase() === val);
}

/** 多选框列的颜色口径：勾选主色 / 未勾描边色；showLabel 时文字颜色随勾选主色。 */
export function checkboxCellStyle(
  col: TableColumn | null | undefined,
  raw: string,
  fallbackColor: string,
): { checked: boolean; color: string; labelColor: string } {
  const opt = checkboxOptionsOf(col);
  return {
    checked: isCheckedCell(col, raw),
    color: opt.color,
    labelColor: isCheckedCell(col, raw) ? opt.color : col?.color || fallbackColor,
  };
}

/** 金额显示：千分位 + 固定小数位（解析失败原样返回）。 */
export function formatAmountCell(raw: string, opt: { thousand?: boolean; decimals?: number } | undefined): string {
  const src = String(raw ?? '').trim();
  if (!src) return '';
  const cleaned = src.replace(/[¥￥$,\s]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return src;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return src;
  const decimals = Math.max(0, Math.min(6, opt?.decimals ?? 2));
  const fixed = n.toFixed(decimals);
  if (opt?.thousand === false) return fixed;
  const [intPart, decPart] = fixed.split('.');
  const sign = intPart.startsWith('-') ? '-' : '';
  const digits = sign ? intPart.slice(1) : intPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${decPart !== undefined ? `.${decPart}` : ''}`;
}

/** 日期显示：只改展示格式，原值不动。 */
export function formatDateCell(raw: string, fmt: string | undefined): string {
  const src = String(raw ?? '').trim();
  if (!src || src === '—' || src === '-') return src;
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(src);
  if (!m) return src;
  const [, y, mo, d, hh, mm, ss] = m;
  const p2 = (s: string) => s.padStart(2, '0');
  const date = `${y}-${p2(mo)}-${p2(d)}`;
  const f = fmt || DEFAULT_DATE_FORMAT;
  if (f === 'YYYY/MM/DD') return date.replace(/-/g, '/');
  if (f === 'YYYY年MM月DD日') return `${y}年${p2(mo)}月${p2(d)}日`;
  if (f === 'YYYY-MM-DD HH:mm:ss') {
    if (hh === undefined) return date;
    return `${date} ${p2(hh)}:${mm}:${ss ?? '00'}`;
  }
  return date;
}

/** 单元格展示文本（状态 / 操作列保留原始文案，由渲染层按规则或动作渲染）。 */
export function formatTableCell(col: TableColumn | null | undefined, raw: string): string {
  const fmt = columnFormat(col);
  if (fmt === 'amount') return formatAmountCell(raw, col?.amount);
  if (fmt === 'date') return formatDateCell(raw, col?.dateFormat);
  return String(raw ?? '');
}

/** 按状态规则算颜色/字重/圆点；没命中时回落到列样式与主题。 */
export function statusCellStyle(
  col: TableColumn | null | undefined,
  raw: string,
  fallbackColor: string,
): { color: string; bold: boolean; dot: boolean } {
  const rule = matchStatusRule(col, raw);
  if (rule) {
    return {
      color: rule.color || col?.color || fallbackColor,
      bold: rule.bold === true,
      dot: rule.dot !== false && col?.dot !== false,
    };
  }
  return { color: col?.color || fallbackColor, bold: col?.bold === true, dot: false };
}

export interface TableCellInfo {
  root: SceneNode & { table: TableModel };
  model: TableModel;
  col: TableColumn;
  /** 列序号（0 起）。 */
  c: number;
  /** 在 cells 里的行序号（0 起；有表头时 0 是表头）。 */
  r: number;
  /** 数据行序号（0 起；表头为 -1）。 */
  dataRow: number;
  isHeader: boolean;
  raw: string;
}

/** 某个文本节点是不是表格单元格；是则返回定位信息（画布/导出共用）。 */
export function tableCellInfo(doc: AsoarDoc, nodeId: NodeId): TableCellInfo | null {
  const node = doc.nodes[nodeId];
  if (!node?.text) return null;
  const parent = node.parentId ? doc.nodes[node.parentId] : null;
  if (!parent?.table) return null;
  const model = parent.table;
  for (let r = 0; r < model.cells.length; r += 1) {
    const row = model.cells[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      if (row[c] === nodeId) {
        const col = model.cols[c];
        if (!col) return null;
        const isHeader = Boolean(model.header) && r === 0;
        return {
          root: parent as SceneNode & { table: TableModel },
          model,
          col,
          c,
          r,
          dataRow: isHeader ? -1 : model.header ? r - 1 : r,
          isHeader,
          raw: node.text.content ?? '',
        };
      }
    }
  }
  return null;
}

/** 单元格展示文本（含状态/操作列的特殊口径），编辑数据弹窗与导出共用。 */
export function cellDisplayText(col: TableColumn, raw: string): string {
  const fmt = columnFormat(col);
  if (fmt === 'action') {
    return (col.actions ?? []).map((a) => a.name).join('  ');
  }
  if (fmt === 'checkbox') {
    return checkboxOptionsOf(col).showLabel ? String(raw ?? '') : '';
  }
  return formatTableCell(col, raw);
}

/**
 * 智能匹配列宽：按「表头 + 全部数据行」的实际字宽 + 左右内边距计算。
 * - 状态列额外留出圆点（6px + 6px 间距）；
 * - 操作列按动作文字 + 间距求和；
 * - 结果夹在 [TABLE_MIN_COL_W, TABLE_MAX_COL_W] 并向上取整。
 *
 * 支持传入「草稿列配置 + 草稿矩阵」：编辑数据弹窗里还没应用的数据也能先算宽度。
 */
export function autoFitWidthsFor(
  doc: AsoarDoc,
  model: TableModel,
  cols: TableColumn[],
  matrix: string[][],
): number[] {
  const theme = model.styleTheme ?? resolveTableTheme(doc, tableThemeById(model.themeId));
  const padX = theme.padding.x;
  const headSize = model.headerFontSize ?? theme.header.size;
  const bodySize = model.fontSize ?? theme.row.size;
  const headMetrics = { fontSize: headSize, fontWeight: theme.header.weight, letterSpacing: theme.header.letterSpacing, lineHeight: 1.35 };
  const bodyMetrics = { fontSize: bodySize, fontWeight: theme.row.weight, letterSpacing: 0, lineHeight: 1.35 };
  const startRow = model.header ? 1 : 0;

  return cols.map((col, c) => {
    let maxW = 0;
    // 表头
    if (model.header && matrix[0]) {
      const headText = matrix[0][c] ?? '';
      let hw = measureTextWidth(headText, headMetrics);
      if (columnFormat(col) === 'checkbox' && checkboxOptionsOf(col).selectAll) {
        hw = CHECKBOX_SIZE + (headText ? CHECKBOX_LABEL_GAP : 0);
        if (headText) hw += measureTextWidth(headText, headMetrics);
      }
      maxW = Math.max(maxW, hw);
    }
    // 数据行
    for (let r = startRow; r < matrix.length; r += 1) {
      const raw = matrix[r]?.[c] ?? '';
      const fmt = columnFormat(col);
      if (fmt === 'action') {
        const acts = col.actions ?? [];
        if (acts.length) {
          const gap = col.gap ?? 14;
          const total = acts.reduce((sum, a) => sum + measureTextWidth(a.name, bodyMetrics), 0) + gap * (acts.length - 1);
          maxW = Math.max(maxW, total);
        } else {
          maxW = Math.max(maxW, measureTextWidth(raw, bodyMetrics));
        }
        continue;
      }
      if (fmt === 'checkbox') {
        const cb = checkboxOptionsOf(col);
        let cw = CHECKBOX_SIZE;
        if (cb.showLabel && raw) {
          cw += CHECKBOX_LABEL_GAP + measureTextWidth(raw, bodyMetrics);
          if (isCheckedCell(col, raw)) {
            cw = CHECKBOX_SIZE + CHECKBOX_LABEL_GAP + measureTextWidth(raw, { ...bodyMetrics, fontWeight: 600 });
          }
        }
        maxW = Math.max(maxW, cw);
        continue;
      }
      const display = formatTableCell(col, raw);
      let w = measureTextWidth(display, bodyMetrics);
      if (fmt === 'status') {
        const st = statusCellStyle(col, raw, theme.row.color);
        if (st.dot) w += 12; // 6px 圆点 + 6px 间距
        if (st.bold) w = measureTextWidth(display, { ...bodyMetrics, fontWeight: 600 });
      } else if (col.bold) {
        w = measureTextWidth(display, { ...bodyMetrics, fontWeight: 600 });
      }
      maxW = Math.max(maxW, w);
    }
    const raw = Math.ceil(maxW + padX * 2 + 2);
    return Math.max(TABLE_MIN_COL_W, Math.min(TABLE_MAX_COL_W, raw));
  });
}

/** 读出当前表格的文案矩阵（第一行是表头）。 */
function tableMatrixOf(doc: AsoarDoc, model: TableModel): string[][] {
  return model.cells.map((row) => row.map((id) => doc.nodes[id]?.text?.content ?? ''));
}

/** 智能匹配列宽（当前已落地的表格数据与列配置）。 */
export function autoFitTableWidths(doc: AsoarDoc, model: TableModel): number[] {
  return autoFitWidthsFor(doc, model, model.cols, tableMatrixOf(doc, model));
}
