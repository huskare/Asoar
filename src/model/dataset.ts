import type { AsoarDoc, Dataset, DatasetField, DatasetFieldType, TableModel } from './types';

/**
 * 数据集（第六轮 T2）
 *
 * 约定：
 * - 数据只存二维字符串数组，不做对象化——30 行 × 8 字段不会变成 240 个 key；
 * - 字段 type 只在渲染期参与格式化（金额千分位、日期归一），不改原始值；
 * - 解析器与「粘贴表格数据」共用同一套规则：TSV 优先、CSV 兜底、引号内分隔符不断行。
 */

export const DATASET_MAX_ROWS = 500;
export const DATASET_MAX_COLS = 40;

const BOM = /^\uFEFF/;

/**
 * 把剪贴板 / CSV 文本解析成矩阵。
 * 与 TablePanel.parseClipboardMatrix 同源，本轮补三件事：引号包裹的逗号、CRLF、UTF-8 BOM。
 */
export function parseMatrix(text: string): string[][] {
  const raw = text.replace(BOM, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!raw.trim()) return [];
  // 有制表符就按 TSV 处理（Excel 默认），否则按 CSV（支持引号转义）。
  if (raw.includes('\t')) {
    return raw.split('\n').map((line) => line.split('\t').map((c) => c.trim()));
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quoted) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((c) => c !== ''));
}

/**
 * 金额：带 ¥ ￥ $ 货币符号，或列名明确是金额/价格类且内容为数字；
 * 纯数字（数量、年龄、库存等）一律按 number，不能因为长得像小数就被当成金额。
 * 日期：含 - / . 且形如日期；其余按文本。
 */
export function inferFieldType(values: string[], label = ''): DatasetFieldType {
  const sample = values.filter((v) => v != null && v !== '').slice(0, 30);
  if (!sample.length) return 'text';
  const trimmed = sample.map((v) => v.trim());
  const plainNumeric = trimmed.every((v) => /^-?[\d,]+(\.\d+)?$/.test(v));
  const withCurrency = trimmed.every((v) => /^[¥￥$]\s?-?[\d,]+(\.\d+)?$/.test(v));
  if (withCurrency) return 'money';
  if (plainNumeric && /金额|价格|单价|费用|成本|收入|支出|工资|薪资|余额|合计|总价|税额|运费|报价|实付|应付/.test(label)) {
    return 'money';
  }
  if (sample.every((v) => /^\d{4}[-/.]\d{1,2}([-/.]\d{1,2})?$/.test(v.trim()))) return 'date';
  if (sample.every((v) => /^-?[\d,]+(\.\d+)?%?$/.test(v.trim()))) return 'number';
  // 表头语义优先：叫“状态/情况/进度”的列就是状态列（除非内容已经是金额/日期/数字）。
  if (/状态|情况|进度|结果/.test(label)) return 'status';
  // 值语义：短、不含数字、且有重复取值（4 个互不相同的客户名不是状态）。
  const uniq = new Set(sample.map((v) => v.trim()));
  if (sample.length >= 4 && uniq.size <= 4 && uniq.size < sample.length && sample.every((v) => v.trim().length <= 6 && !/\d/.test(v))) {
    return 'status';
  }
  return 'text';
}

const PINYIN_HINT: Record<string, string> = {
  客户: 'customer',
  名称: 'name',
  姓名: 'name',
  金额: 'amount',
  余额: 'balance',
  日期: 'date',
  时间: 'time',
  状态: 'status',
  编号: 'no',
  单号: 'orderNo',
  电话: 'phone',
  手机: 'mobile',
  地址: 'address',
  部门: 'dept',
  备注: 'remark',
  数量: 'qty',
  价格: 'price',
  类型: 'type',
  产品: 'product',
  城市: 'city',
};

/** 字段 key 生成：优先常见中文表头词表，其次 f1…fn；同列重名自动加序号。 */
export function keyOf(label: string, index: number, used: Set<string>): string {
  const clean = label.replace(/[\s（）()【】[\]]/g, '');
  let base = PINYIN_HINT[clean] ?? '';
  if (!base) {
    const ascii = clean.replace(/[^\w]/g, '');
    base = /^[A-Za-z_][\w]*$/.test(ascii) ? ascii : `f${index + 1}`;
  }
  let key = base;
  let n = 2;
  while (used.has(key)) key = `${base}${n++}`;
  used.add(key);
  return key;
}

export interface BuildDatasetOptions {
  name?: string;
  source?: Dataset['source'];
  /** 首行当表头；缺省 true。 */
  header?: boolean;
  /** 解析后的行列上限（软上限，超出时只取前 N 并由 UI 提示）。 */
  maxRows?: number;
  maxCols?: number;
}

/** 从矩阵建数据集：字段类型按列内容推断，key 按表头生成。 */
export function datasetFromMatrix(matrix: string[][], opts: BuildDatasetOptions = {}): Dataset {
  const maxRows = opts.maxRows ?? DATASET_MAX_ROWS;
  const maxCols = opts.maxCols ?? DATASET_MAX_COLS;
  const header = opts.header !== false;
  const rowsIn = matrix.filter((r) => r.length > 0);
  const cols = Math.max(1, Math.min(maxCols, Math.max(...rowsIn.map((r) => r.length), 1)));
  const head = header ? rowsIn[0] ?? [] : [];
  const body = (header ? rowsIn.slice(1) : rowsIn).slice(0, maxRows);
  const used = new Set<string>();
  const fields: DatasetField[] = Array.from({ length: cols }, (_, c) => {
    const label = (head[c] ?? '').trim() || `列 ${c + 1}`;
    const values = body.map((r) => r[c] ?? '');
    return { key: keyOf(label, c, used), label, type: inferFieldType(values, label) };
  });
  return {
    id: `ds_${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 7)}`,
    name: opts.name ?? (header && head[0] ? `${head[0]} 数据` : '未命名数据集'),
    fields,
    rows: body.map((r) => Array.from({ length: cols }, (_, c) => r[c] ?? '')),
    source: opts.source ?? 'paste',
    updatedAt: new Date().toISOString(),
  };
}

/** 500 行软上限：返回被截断的“数据行”数（表头不计入），供 UI 明确提示（不静默截断）。 */
export function rowsOverflow(matrix: string[][], header = true): number {
  const data = Math.max(0, matrix.filter((r) => r.length > 0).length - (header ? 1 : 0));
  return Math.max(0, data - DATASET_MAX_ROWS);
}

export function datasetById(doc: AsoarDoc, id: string | undefined): Dataset | null {
  if (!id) return null;
  return (doc.datasets ?? []).find((d) => d.id === id) ?? null;
}

export function fieldOf(ds: Dataset | null, key: string | undefined): DatasetField | null {
  if (!ds || !key) return null;
  return ds.fields.find((f) => f.key === key) ?? null;
}

const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 单元格展示值：金额补千分位、数字右对齐由列属性负责，日期原样。 */
export function formatCell(value: string | undefined, field: DatasetField | null): string {
  const v = value ?? '';
  if (!field) return v;
  if (field.type === 'money' && v.trim() !== '' && /^-?[\d,.]+$/.test(v.replace(/[¥￥$,\s]/g, ''))) {
    const n = Number(v.replace(/[¥￥$,\s]/g, ''));
    if (Number.isFinite(n)) return money.format(n);
  }
  return v;
}

/** 一行数据 → 字段 key 字典（渲染 / 插值上下文用）。 */
export function rowRecord(ds: Dataset, row: number): Record<string, string> {
  const r = ds.rows[Math.max(0, Math.min(ds.rows.length - 1, row))] ?? [];
  const out: Record<string, string> = {};
  ds.fields.forEach((f, c) => {
    out[f.key] = r[c] ?? '';
  });
  return out;
}

/** 表格列映射：按顺序把字段铺到列上（数据集列多时保留多余字段，UI 提示未展示）。 */
export function defaultFieldMap(model: TableModel, ds: Dataset): (string | null)[] {
  return Array.from({ length: model.cols.length }, (_, c) => ds.fields[c]?.key ?? null);
}
