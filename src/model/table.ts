/**
 * 表格引擎（第五轮 T1 + T3）
 *
 * 这一层只做三件事，且全部是纯函数（写进 doc 的节点引用由调用方给好）：
 * 1. buildTableModel —— 把「group 根 + 既定顺序的普通图层」认成一份 TableModel
 *    （插入预设时调用；旧文档没有 table 字段就当成普通 group，不需要迁移）；
 * 2. layoutTable —— 按结构重算全部几何：列宽 → x，行高 → y，文字内边距、分割线通栏/内缩；
 *    加列、加行、改列宽、切主题之后都只调它一个，保证「几何只有一处真相」；
 * 3. applyTableTheme —— 按 8 个角色写视觉字段，永远不碰 text.content。
 *
 * 约定（与 presets.ts 的 dataTable 一一对应，改结构时两边一起改）：
 * children 顺序 = [容器底, 表头底, 行1底…行N底, 表头线, 行1线…行N线, 表头 C1…Cn, 行1 C1…Cn, …]
 * 这个顺序也是绘制顺序：底色 → 分割线 → 文字，文字永远压在线和底之上。
 */

import type { AsoarDoc, NodeId, SceneNode, TableColumn, TableModel } from './types';
import { createNode, DEFAULT_FONT } from './doc';
import { applyTableThemeToNodes } from './tableApply';
import {
  CLEAR,
  DEFAULT_COL_WIDTHS,
  TABLE_HEADER_H,
  TABLE_MAX_COLS,
  TABLE_MAX_COL_W,
  TABLE_MAX_ROWS,
  TABLE_MIN_COL_W,
  TABLE_PAD_X,
  TABLE_ROW_H,
} from './tableConstants';
import { DEFAULT_TABLE_THEME, resolveTableTheme, tableThemeById, type TableTheme } from './tableThemes';
import { autoFitWidthsFor, checkboxCellStyle, checkboxOptionsOf, columnFormat, statusCellStyle } from './tableFormat';

export {
  CLEAR,
  DEFAULT_COL_WIDTHS,
  TABLE_HEADER_H,
  TABLE_MAX_COLS,
  TABLE_MAX_COL_W,
  TABLE_MAX_ROWS,
  TABLE_MIN_COL_W,
  TABLE_PAD_X,
  TABLE_ROW_H,
};


export function defaultColumns(widths: number[] = DEFAULT_COL_WIDTHS): TableColumn[] {
  return widths.map((w, i) => ({
    w,
    // 金额列（最后一列）默认右对齐，其余左对齐：预设里就是这个观感。
    align: i === widths.length - 1 ? 'right' : 'left',
    numeric: i === widths.length - 1 ? true : undefined,
  }));
}

export function isTableRoot(n: SceneNode | null | undefined): n is SceneNode & { table: TableModel } {
  return Boolean(n && n.table && n.type === 'group');
}

/** 数据行数（不含表头）。 */
export function tableRowCount(model: TableModel): number {
  return Math.max(0, model.cells.length - (model.header ? 1 : 0));
}

/** 表头行在 cells 里的下标；没有表头时返回 -1。 */
export function tableHeaderIndex(model: TableModel): number {
  return model.header ? 0 : -1;
}

/** 某一列的左边界（相对表格原点）。 */
export function columnOffset(model: TableModel, index: number): number {
  let x = 0;
  for (let i = 0; i < index && i < model.cols.length; i += 1) x += model.cols[i].w;
  return x;
}

export function tableWidth(model: TableModel): number {
  return model.cols.reduce((sum, c) => sum + c.w, 0);
}

/**
 * 从「既定顺序的子层」建立结构映射。
 * cols/rows 由预设元信息给出（预设是死结构，不猜）；列宽按表头文字的 x 聚簇反推，
 * 这样以后改预设列宽，模型不需要跟着改常量。
 */
export function buildTableModel(doc: AsoarDoc, root: SceneNode, cols: number, rows: number): TableModel {
  const kids = (root.children ?? []).map((id) => doc.nodes[id]).filter(Boolean) as SceneNode[];
  const surface = kids[0];
  const headerFill = kids[1];
  const rowFills = kids.slice(2, 2 + rows);
  const rules = kids.slice(2 + rows, 2 + rows + rows + 1);
  const texts = kids.slice(2 + rows + rows + 1);
  const headerTexts = texts.slice(0, cols);
  const bodyTexts = texts.slice(cols);

  // 列宽：文字 x 减去内边距即列起点，相邻起点之差即列宽；最后一列吃到表格右内边距。
  // 注意节点 x 是「画布绝对坐标」，所以最后一列的右界要用 root.x + root.w。
  const pad = TABLE_PAD_X;
  const starts = headerTexts.map((t) => t.x - pad);
  const widths = starts.map((s, i) => {
    const next = i + 1 < starts.length ? starts[i + 1] : root.x + root.w;
    return Math.max(TABLE_MIN_COL_W, Math.round(next - s));
  });

  const cells: NodeId[][] = [headerTexts.map((t) => t.id)];
  for (let r = 0; r < rows; r += 1) {
    cells.push(bodyTexts.slice(r * cols, r * cols + cols).map((t) => t.id));
  }

  return {
    cols: widths.map((w, i) => ({
      w,
      align: headerTexts[i]?.text?.align ?? 'left',
      numeric: headerTexts[i]?.text?.align === 'right' ? true : undefined,
    })),
    header: true,
    headerCol: false,
    rowh: TABLE_ROW_H,
    zebra: false,
    themeId: DEFAULT_TABLE_THEME,
    cells,
    rules: rules.map((r) => r.id),
    surface: surface.id,
    headerFill: headerFill?.id,
    rowFills: rowFills.map((r) => r.id),
  };
}

/** 按结构写回几何；返回是否真的改动了（用于“像素级不变”的断言）。 */
export function layoutTable(doc: AsoarDoc, root: SceneNode, model: TableModel): void {
  // 绑定「表格样式」后由样式表解析出的有效主题接管（styleTheme 为已解析的字面量快照）；
  // 未绑定时继续用 table.themeId 对应的 8 套内置表格主题。
  const theme = model.styleTheme ?? tableThemeById(model.themeId);
  const padX = theme.padding.x;
  const headerH = TABLE_HEADER_H;
  // 自适应宽度：复用「表头 + 全部数据」的同一套智能列宽口径，每次 layout 都按最新内容重算。
  if (root.sizing?.autoW && model.cols.length) {
    const matrix = model.cells.map((row) => row.map((id) => doc.nodes[id]?.text?.content ?? ''));
    const widths = autoFitWidthsFor(doc, model, model.cols, matrix);
    widths.forEach((w, i) => {
      if (model.cols[i]) model.cols[i].w = w;
    });
  }
  // 自适应高度：行高至少容纳当前字号的行高 + 上下留白；不缩回主题既定行高，避免切换抖动。
  if (root.sizing?.autoH) {
    const headSize = model.headerFontSize ?? theme.header.size;
    const bodySize = model.fontSize ?? theme.row.size;
    const need = Math.ceil(Math.max(headSize, bodySize) * 1.35 + 24);
    if (need > model.rowh) model.rowh = need;
  }
  const y0 = model.header ? headerH : 0;
  const rows = tableRowCount(model);
  const W = tableWidth(model);
  const H = y0 + rows * model.rowh;

  const set = (id: NodeId | undefined, patch: Partial<SceneNode>): void => {
    if (!id) return;
    const n = doc.nodes[id];
    if (!n) return;
    Object.assign(n, patch);
  };

  root.w = W;
  root.h = H;
  set(model.surface, { x: root.x, y: root.y, w: W, h: H });

  // 表头/行底色块：关掉表头时保留节点但隐藏，重新打开不丢结构。
  set(model.headerFill, { x: root.x, y: root.y, w: W, h: headerH, visible: model.header });
  const rowFills = model.rowFills;
  for (let r = 0; r < rows; r += 1) {
    const fill = r < rowFills.length ? doc.nodes[rowFills[r]] : null;
    if (!fill) continue;
    const zebra = model.zebra && theme.row.altFill;
    Object.assign(fill, {
      x: root.x,
      y: root.y + y0 + r * model.rowh,
      w: W,
      h: model.rowh,
      fill: zebra && r % 2 === 1 ? theme.row.altFill : theme.row.fill ?? CLEAR,
      visible: true,
    });
  }

  // 分割线：表头一条 + 每行一条；inset 由主题决定（移动列表式内缩 16）。
  const inset = theme.divider.inset;
  const ruleY: number[] = [];
  if (model.header) ruleY.push(root.y + headerH - 1);
  for (let r = 1; r <= rows; r += 1) ruleY.push(root.y + y0 + r * model.rowh - 1);
  model.rules.forEach((id, i) => {
    const y = ruleY[i];
    set(id, {
      x: root.x + inset,
      y: y ?? root.y + H - 1,
      w: Math.max(1, W - inset * 2),
      h: 1,
      points: [0, 0, Math.max(1, W - inset * 2), 0],
      visible: theme.divider.show,
      stroke: { color: theme.divider.color, width: theme.divider.width },
    });
  });

  // 文字：x 由列偏移 + 内边距；y 在行内垂直居中；对齐取列设置（数字列强制右对齐）。
  const headSize = model.headerFontSize ?? theme.header.size;
  const bodySize = model.fontSize ?? theme.row.size;
  model.cells.forEach((row, r) => {
    const isHeader = model.header && r === 0;
    const bodyIndex = model.header ? r - 1 : r;
    const yTop = root.y + (isHeader ? 0 : y0) + (isHeader ? 0 : bodyIndex * model.rowh);
    const rowH = isHeader ? headerH : model.rowh;
    row.forEach((id, c) => {
      const n = doc.nodes[id];
      if (!n) return;
      const col = model.cols[c];
      if (!col) return;
      const fs = n.text?.fontSize ?? 12;
      const lineH = fs * (n.text?.lineHeight ?? 1.35);
      const x = root.x + columnOffset(model, c) + padX;
      const w = Math.max(8, col.w - padX * 2);
      n.x = Math.round(x);
      n.y = Math.round(yTop + (rowH - lineH) / 2);
      n.w = Math.round(w);
      n.h = Math.round(lineH);
      if (n.text) {
        n.text.align = col.numeric ? 'right' : col.align;
        if (isHeader) {
          n.text.fontSize = headSize;
          n.text.fontWeight = theme.header.weight;
          n.text.letterSpacing = theme.header.letterSpacing;
          n.text.color = theme.header.color;
        } else {
          const fmt = columnFormat(col);
          n.text.fontSize = bodySize;
          n.text.letterSpacing = 0;
          if (fmt === 'status') {
            // 状态标签：按规则着色/加粗；没命中规则时回落到列样式与主题正文色。
            const st = statusCellStyle(col, n.text.content ?? '', theme.row.color);
            n.text.color = st.color;
            n.text.fontWeight = st.bold || col.bold ? 600 : theme.row.weight;
          } else if (fmt === 'action') {
            n.text.color = col.color || theme.row.color;
            n.text.fontWeight = col.bold ? 600 : theme.row.weight;
          } else if (fmt === 'checkbox') {
            // 多选框列：showLabel 时文字颜色 / 字重跟勾选态走；不显示文字时仍保留列色口径。
            const opt = checkboxOptionsOf(col);
            const cb = checkboxCellStyle(col, n.text.content ?? '', theme.row.color);
            n.text.color = opt.showLabel ? cb.labelColor : col.color || theme.row.color;
            n.text.fontWeight = col.bold ? 600 : opt.showLabel && cb.checked ? 600 : theme.row.weight;
          } else {
            n.text.color = col.color || theme.row.color;
            n.text.fontWeight = col.bold ? 600 : model.headerCol && c === 0 ? 600 : theme.row.weight;
          }
        }
      }
      n.visible = isHeader ? model.header : true;
    });
  });
}

/** 新建一个单元格文字节点（挂在表格根下）。 */
export function createCellNode(
  doc: AsoarDoc,
  parentId: NodeId,
  name: string,
  content: string,
  opts: { size?: number; color?: string; align?: TableColumn['align'] } = {},
): SceneNode {
  const node = createNode({
    type: 'text',
    name,
    parentId,
    x: 0,
    y: 0,
    w: 96,
    h: 16,
    text: {
      content,
      fontFamily: DEFAULT_FONT,
      fontSize: opts.size ?? 12,
      fontWeight: 400,
      lineHeight: 1.35,
      letterSpacing: 0,
      color: opts.color ?? '#141A26',
      align: opts.align ?? 'left',
    },
  });
  doc.nodes[node.id] = node;
  return node;
}

/** 新建一条行分割线（通栏，layout 会按主题改写）。 */
export function createRuleNode(doc: AsoarDoc, parentId: NodeId, name: string): SceneNode {
  const node = createNode({
    type: 'line',
    name,
    parentId,
    x: 0,
    y: 0,
    w: 520,
    h: 1,
    points: [0, 0, 520, 0],
    stroke: { color: '#E3E8F0', width: 1 },
  });
  doc.nodes[node.id] = node;
  return node;
}

/** 新建一个行底色块（透明；斑马纹/行填充的落点）。 */
export function createRowFillNode(doc: AsoarDoc, parentId: NodeId, name: string): SceneNode {
  const node = createNode({
    type: 'rect',
    name,
    parentId,
    x: 0,
    y: 0,
    w: 520,
    h: TABLE_ROW_H,
    fill: CLEAR,
  });
  doc.nodes[node.id] = node;
  return node;
}

/** 按结构把子层顺序重排成绘制顺序（底 → 线 → 文字）。 */
export function normalizeChildOrder(root: SceneNode, model: TableModel): void {
  const ordered: NodeId[] = [model.surface];
  if (model.headerFill) ordered.push(model.headerFill);
  ordered.push(...model.rowFills);
  ordered.push(...model.rules);
  for (const row of model.cells) ordered.push(...row);
  const keep = (root.children ?? []).filter((id) => !ordered.includes(id));
  // 表里没登记的子层（用户自己往里拖的东西）保持在前景，不能被这次重排吞掉。
  root.children = [...ordered.filter(Boolean), ...keep];
}

/** 套用主题：写角色字段 + 重排几何。
 *  注意：zebra / rowh 不在这里改——它们既是主题默认值、也是用户可手动覆盖的选项，
 *  由 store.setTableTheme() 先按主题取值、再由 setTableOption() 覆盖，避免互相洗掉。 */
export function applyTableTheme(doc: AsoarDoc, root: SceneNode, model: TableModel, themeId: string): TableTheme {
  // 已绑定表格样式：layoutTable 会继续读 styleTheme，这里不再用内置主题覆盖节点外观与 themeId，
  // 仅按现有样式主题重排（增删行列、粘贴数据后调用也天然继承样式）。
  if (model.styleTheme) {
    const theme = model.styleTheme;
    applyTableThemeToNodes(doc, model, theme);
    layoutTable(doc, root, model);
    normalizeChildOrder(root, model);
    return theme;
  }
  // 系统主题在这里解析成令牌当前值：调用方拿到的仍是「已落地的普通属性」，
  // 画布 / 预览 / 导出都不需要理解令牌引用（旧文档零迁移）。
  const theme = resolveTableTheme(doc, tableThemeById(themeId || DEFAULT_TABLE_THEME));
  model.themeId = theme.id;
  applyTableThemeToNodes(doc, model, theme);
  layoutTable(doc, root, model);
  normalizeChildOrder(root, model);
  return theme;
}

/** 读出当前文案矩阵（第一行是表头）——数据网格与验收脚本共用。 */
export function tableMatrix(doc: AsoarDoc, model: TableModel): string[][] {
  return model.cells.map((row) => row.map((id) => doc.nodes[id]?.text?.content ?? ''));
}
