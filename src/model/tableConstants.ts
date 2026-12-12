/** 表格几何常量（table.ts / tableApply.ts 共用，避免两边循环引用）。 */

/** 列内左右内边距（主题可覆盖）。 */
export const TABLE_PAD_X = 16;
/** 表头高度。 */
export const TABLE_HEADER_H = 42;
/** 数据行默认行高。 */
export const TABLE_ROW_H = 54;
/** 列宽下限 / 上限。 */
export const TABLE_MIN_COL_W = 56;
export const TABLE_MAX_COL_W = 640;
/** 软上限：超过就提示，不硬拦。 */
export const TABLE_MAX_COLS = 20;
export const TABLE_MAX_ROWS = 50;
/** 完全透明：CanvasKit 对 null 填充会退化成透明黑，必须显式 8 位色。 */
export const CLEAR = '#FFFFFF00';
/** 默认 4 列宽（合计 520，与 V0.1.3 预设同宽）。 */
export const DEFAULT_COL_WIDTHS = [104, 216, 96, 104];
