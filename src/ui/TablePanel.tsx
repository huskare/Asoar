import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import type { SceneNode, TableAction, TableColumn, TableColumnFormat, TableModel, TableStatusRule } from '../model/types';
import { tableMatrix, tableRowCount } from '../model/table';
import { TABLE_THEMES, tableThemeById, themeSwatches } from '../model/tableThemes';
import {
  autoFitWidthsFor,
  checkboxCellStyle,
  checkboxOptionsOf,
  cloneTableColumn,
  columnFormat,
  DATE_FORMATS,
  normalizeTableColumn,
  statusCellStyle,
  TABLE_FORMAT_LABEL,
} from '../model/tableFormat';
import { Modal, Switch } from './common';
import { Icon } from './Icon';

/**
 * 右栏「表格」区块（第五轮 T4 + T5 + T0 的入口）
 *
 * 位置：Inspector 里排在「样式」之前——表格的第一需求是结构（几列几行），不是填色。
 * 它只做四件事：
 * 1. 换主题（8 套，按角色写字段；下拉里不再出现按钮类样式，T0 的入口过滤落在这里）；
 * 2. 加/减列、加/减行（走 layoutTable 重建，不让你去复制图层再手拉 x）；
 * 3. 表头 / 斑马纹 / 行高（结构选项，同样一条历史）；
 * 4. 打开「编辑数据」网格：直接 Ctrl+V 粘 Excel 区域，按行列重建；支持列宽/移列/格式/锁定列/智能匹配宽度。
 *
 * 选中整列时，块底部会展开「列属性」（宽度 / 格式 / 锁定 / 对齐 / 数字列 / 删除该列），
 * 对应画布列尺上的 C1–Cn 点击。
 */

function NumField({
  label,
  value,
  onCommit,
  min,
  max,
}: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
}): JSX.Element {
  const [draft, setDraft] = useState(String(Math.round(value)));
  useEffect(() => setDraft(String(Math.round(value))), [value]);
  const commit = () => {
    const v = Number.parseFloat(draft);
    if (Number.isFinite(v)) onCommit(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)));
    else setDraft(String(Math.round(value)));
  };
  return (
    <label className="nb">
      <span>{label}</span>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

export function TableSection({ store, node }: { store: EditorStore; node: SceneNode }): JSX.Element | null {
  const model = node.table;
  const [dataOpen, setDataOpen] = useState(false);
  // 表格被删/切走时收掉弹窗，避免对着一个不存在的 rootId 提交。
  useEffect(() => setDataOpen(false), [node.id]);
  const colSel = store.selectedTableColumn();
  const active = colSel && colSel.root.id === node.id ? colSel.index : null;

  if (!model) return null;
  const theme = tableThemeById(model.themeId);
  const sw = themeSwatches(theme);
  const rows = tableRowCount(model);
  const locked = store.isTableLocked(node);
  const activeCol = active !== null ? model.cols[active] : null;

  return (
    <section className="prop-sec tbl-sec" data-sec="table" data-table-panel="1">
      <h4>
        <span className="sec-title">表格</span>
        <span className="badge" style={{ marginLeft: 'auto', background: 'var(--surface)', color: 'var(--txt2)' }}>
          {model.cols.length} 列 × {rows} 行
        </span>
      </h4>

      <label className="nb wide">
        <span>主题</span>
        <select
          data-table-theme="1"
          value={model.themeId}
          disabled={!!(model.styleTheme && node.styleId)}
          title={model.styleTheme && node.styleId ? '已绑定表格样式：外观由样式表接管，解除绑定后可切内置主题' : undefined}
          onChange={(e) => store.setTableTheme(node.id, e.target.value)}
        >
          {TABLE_THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>

      {model.styleTheme && node.styleId ? (
        <div className="insp-note">
          外观由样式表「{store.componentStyles().find((s) => s.id === node.styleId)?.name ?? ''}」接管：请在右栏顶部「样式」卡调整容器/表头/数据行/分割线。
        </div>
      ) : (
      <div className="tbl-theme-line">
        <span className="tbl-sw" style={{ background: sw.surface }} title="容器底" />
        <span className="tbl-sw" style={{ background: sw.header }} title="表头底" />
        <span className="tbl-sw" style={{ background: sw.line }} title="分割线" />
        <span className="tbl-theme-desc">{theme.desc}</span>
      </div>
      )}

      <TableDataBinding store={store} node={node} locked={locked} />

      <div className="tbl-steps">
        <div className="tbl-step" data-table-cols="1">
          <span>列</span>
          <button type="button" className="mini" title="减一列" disabled={locked} onClick={() => store.removeTableColumn(node.id, model.cols.length - 1)}>
            −
          </button>
          <b>{model.cols.length}</b>
          <button type="button" className="mini" title="加一列" disabled={locked} onClick={() => store.addTableColumn(node.id)}>
            +
          </button>
        </div>
        <div className="tbl-step" data-table-rows="1">
          <span>行</span>
          <button type="button" className="mini" title="减一行" disabled={locked} onClick={() => store.removeTableRow(node.id, tableRowCount(model) - 1)}>
            −
          </button>
          <b>{rows}</b>
          <button type="button" className="mini" title="加一行" disabled={locked} onClick={() => store.addTableRow(node.id)}>
            +
          </button>
        </div>
      </div>

      <div className="tbl-switches">
        <div className="start-line">
          <span>表头</span>
          <Switch on={model.header} label="表头" onChange={(v) => store.setTableOption(node.id, { header: v })} />
        </div>
        <div className="start-line">
          <span>斑马纹</span>
          <Switch on={model.zebra} label="斑马纹" onChange={(v) => store.setTableOption(node.id, { zebra: v })} />
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 6 }}>
        <NumField label="行高" value={model.rowh} min={24} max={120} onCommit={(v) => store.setTableOption(node.id, { rowh: v })} />
        <div className="start-line">
          <span>首列加粗</span>
          <Switch on={model.headerCol} label="首列加粗" onChange={(v) => store.setTableOption(node.id, { headerCol: v })} />
        </div>
      </div>

      <button type="button" className="btn btn-sm tbl-data-btn" data-table-edit="1" onClick={() => setDataOpen(true)} disabled={locked}>
        <Icon name="text" size={12} /> 编辑数据 · 可粘贴 Excel
      </button>
      <button
        type="button"
        className="btn btn-sm tbl-data-btn"
        data-table-autofit="1"
        style={{ marginTop: 6 }}
        title="按每列文字长度自动匹配列宽，不用逐列手填"
        onClick={() => store.autoFitTableColumns(node.id)}
        disabled={locked}
      >
        <Icon name="text" size={12} /> 一键智能匹配列宽（按文字长度）
      </button>

      {locked && <div className="insp-note">这是实例：结构改动请回主组件；实例上可以换主题与改文案。</div>}

      {active !== null && activeCol && (
        <div className="tbl-col" data-table-col-panel="1">
          <div className="tbl-col-h">
            C{active + 1} · 第 {active + 1} 列
            <span className="badge" style={{ marginLeft: 'auto' }}>
              整列 {rows + (model.header ? 1 : 0)} 格
            </span>
          </div>
          <div className="grid2">
            <NumField
              label="宽度"
              value={activeCol.w}
              min={56}
              max={640}
              onCommit={(v) => store.setTableColumn(node.id, active, { w: v })}
            />
            <label className="nb">
              <span>格式</span>
              <select
                data-table-col-format="1"
                value={columnFormat(activeCol)}
                onChange={(e) => store.setTableColumn(node.id, active, { format: e.target.value as TableColumnFormat })}
              >
                {(Object.keys(TABLE_FORMAT_LABEL) as TableColumnFormat[]).map((f) => (
                  <option key={f} value={f}>
                    {TABLE_FORMAT_LABEL[f]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid2" style={{ marginTop: 6 }}>
            <label className="nb">
              <span>对齐</span>
              <select
                value={activeCol.numeric ? 'right' : activeCol.align}
                onChange={(e) => {
                  const v = e.target.value as TableColumn['align'];
                  store.setTableColumn(node.id, active, { align: v, numeric: v === 'right' });
                }}
              >
                <option value="left">左</option>
                <option value="center">中</option>
                <option value="right">右</option>
              </select>
            </label>
            <label className="nb">
              <span>锁定列</span>
              <select
                data-table-col-lock="1"
                value={activeCol.lock ?? 'none'}
                onChange={(e) => store.setTableColumn(node.id, active, { lock: e.target.value as TableColumn['lock'] })}
              >
                <option value="none">不锁定</option>
                <option value="left">锁定左侧</option>
                <option value="right">锁定右侧</option>
              </select>
            </label>
          </div>
          <div className="tbl-col-row">
            <button type="button" className="btn btn-sm" data-table-col-autofit="1" onClick={() => store.autoFitTableColumn(node.id, active)}>
              智能宽度
            </button>
            <button type="button" className="btn btn-sm" disabled={locked || active === 0} onClick={() => store.moveTableColumn(node.id, active, active - 1)}>
              ← 左移
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={locked || active === model.cols.length - 1}
              onClick={() => store.moveTableColumn(node.id, active, active + 1)}
            >
              右移 →
            </button>
          </div>
          <div className="start-line" style={{ marginTop: 6 }}>
            <span>数字列（等宽 + 右对齐）</span>
            <Switch
              on={Boolean(activeCol.numeric)}
              label="数字列（等宽 + 右对齐）"
              onChange={(v) => store.setTableColumn(node.id, active, { numeric: v, align: v ? 'right' : activeCol.align })}
            />
          </div>
          <button type="button" className="btn btn-sm btn-danger" style={{ marginTop: 8 }} onClick={() => store.removeTableColumn(node.id, active)}>
            <Icon name="trash" size={12} /> 删除第 {active + 1} 列
          </button>
        </div>
      )}

      {dataOpen && <TableDataDialog store={store} root={node} onClose={() => setDataOpen(false)} />}
    </section>
  );
}

/* ------------------------------ 数据源（T3） ------------------------------ */

/**
 * 表格的数据源行：绑定数据集 → 列映射 → 应用数据 → 分页。
 * 结构与「粘贴表格数据」共用 rebuildTable 一条链，只写 text.content，
 * 列宽/主题/对齐/首列加粗全部沿用（验收 08）。
 */
function TableDataBinding({ store, node, locked }: { store: EditorStore; node: SceneNode; locked: boolean }): JSX.Element {
  const model = node.table!;
  const list = store.datasets();
  const ds = list.find((d) => d.id === model.datasetId) ?? null;
  const missing = Boolean(model.datasetId) && !ds;
  const map = model.fieldMap && model.fieldMap.length === model.cols.length ? model.fieldMap : null;
  const shown = map ? map.filter(Boolean).length : ds?.fields.length ?? 0;
  const hidden = ds ? Math.max(0, ds.fields.length - shown) : 0;
  const rows = ds?.rows.length ?? 0;
  const pageSize = model.pageSize ?? 0;
  const pages = pageSize > 0 ? Math.max(1, Math.ceil(rows / pageSize)) : 1;

  return (
    <div className="tbl-ds" data-table-ds="1">
      <label className="nb wide">
        <span>数据源</span>
        <select
          data-table-dataset="1"
          value={model.datasetId ?? ''}
          disabled={locked}
          onChange={(e) => store.setTableDataset(node.id, e.target.value || null)}
        >
          <option value="">无（手填 / 粘贴）</option>
          {list.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} · {d.rows.length} 行
            </option>
          ))}
        </select>
      </label>

      {missing && (
        <div className="insp-note warn" data-table-ds-missing="1">
          数据源已删除：表格保留最后一次写入的值，请重新绑定。
        </div>
      )}

      {ds && (
        <>
          <div className="tbl-ds-map" data-table-map="1">
            {model.cols.map((_, c) => (
              <label key={c} className="tbl-ds-col">
                <span>C{c + 1}</span>
                <select
                  value={map?.[c] ?? ''}
                  disabled={locked}
                  onChange={(e) => {
                    const next = (map ?? model.cols.map(() => null)).slice();
                    next[c] = e.target.value || null;
                    store.setTableFieldMap(node.id, next);
                  }}
                >
                  <option value="">不绑定</option>
                  {ds.fields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label} · {f.key}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          <div className="tbl-ds-row">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-table-apply="1"
              disabled={locked}
              onClick={() => store.applyTableDataset(node.id)}
            >
              应用数据 · {rows} 行
            </button>
            <select
              className="tbl-ds-page"
              data-table-pagesize="1"
              value={String(pageSize)}
              disabled={locked}
              onChange={(e) => store.setTablePageSize(node.id, Number(e.target.value))}
              title="每页行数"
            >
              <option value="0">不分页</option>
              <option value="10">每页 10 行</option>
              <option value="12">每页 12 行</option>
              <option value="20">每页 20 行</option>
            </select>
            <button
              type="button"
              className="btn btn-sm"
              data-table-paginate="1"
              disabled={locked || pageSize === 0 || pages <= 1}
              onClick={() => store.paginateTable(node.id)}
              title="按每页行数克隆出 P2…PN 帧"
            >
              分页 · {pages} 帧
            </button>
          </div>
          {hidden > 0 && <div className="insp-note">未展示 {hidden} 列：当前表只有 {model.cols.length} 列。</div>}
        </>
      )}
    </div>
  );
}

/* ------------------------------ 数据网格 ------------------------------ */

/** 把剪贴板文本解析成矩阵：Excel 是 TSV，也兼容逗号分隔（CSV 档）。 */
export function parseClipboardMatrix(text: string): string[][] {
  const raw = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!raw.trim()) return [];
  const lines = raw.split('\n');
  const tabbed = lines.some((l) => l.includes('\t'));
  return lines.map((line) => (tabbed ? line.split('\t') : line.split(',')).map((c) => c.trim()));
}

function rectMatrix(matrix: string[][], rows: number, cols: number): string[][] {
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => matrix[r]?.[c] ?? ''),
  );
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** 文字颜色快捷色板（与效果图 / 表格状态规则同一组语义色）。 */
const TEXT_PALETTE = ['#141A26', '#6B7789', '#3E6BE0', '#12A05C', '#E5484D', '#E0922E', '#7B5BE0', '#0E9F8A'];
/** 单元格底色快捷色板（浅色系，不压文字）。 */
const BG_PALETTE = ['#FFFFFF', '#F4F6FA', '#EDF3FC', '#E8F7EF', '#FDECEC', '#FFF5E5', '#F3EEFD', '#E7F6F4'];

/** 规则取值输入框：失焦/回车才提交，避免输入「、」时被逐字拆分导致光标乱跳。 */
function RuleValuesInput({
  value,
  onCommit,
  placeholder = '状态值，用、分隔（留空=兜底）',
}: {
  value: string[];
  onCommit: (values: string[]) => void;
  placeholder?: string;
}): JSX.Element {
  const [draft, setDraft] = useState(value.join('、'));
  useEffect(() => setDraft(value.join('、')), [value.join('|')]);
  const commit = () => {
    const parts = draft
      .split(/[、,，|/\n]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    onCommit(parts);
  };
  return (
    <input
      type="text"
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/**
 * 编辑数据弹窗（新版）：
 * 左：可粘贴 Excel 的数据网格（列头 = C1..Cn + 格式标记 + 锁定标记 + 宽度 + 左右移 + 拖拽调宽）；
 * 右：当前列属性（字段映射 / 列宽与顺序 / 锁定列 / 特殊格式与规则 / 文字颜色 / 字重 / 对齐 / 底色）；
 * 顶部：「一键智能匹配列宽」按每列文字长度自动算宽度，不用逐列手填；
 * 所有改动先落在草稿里，点「应用」一次性写入（一条撤销记录）。
 */
function TableDataDialog({ store, root, onClose }: { store: EditorStore; root: SceneNode; onClose: () => void }): JSX.Element {
  const model = root.table as TableModel;
  const dataset = model.datasetId ? store.datasets().find((d) => d.id === model.datasetId) ?? null : null;
  const initial = useMemo(() => {
    const m = tableMatrix(store.doc, model);
    const width = Math.max(1, m[0]?.length ?? 1, model.cols.length);
    return rectMatrix(m, Math.max(1, m.length), width);
  }, [root.id]);
  const [matrix, setMatrix] = useState<string[][]>(initial);
  const [cols, setCols] = useState<TableColumn[]>(() =>
    Array.from({ length: initial[0].length }, (_, i) =>
      cloneTableColumn(model.cols[i] ?? { w: 120, align: 'left' }),
    ),
  );
  const [fieldMap, setFieldMap] = useState<(string | null)[] | null>(() =>
    model.fieldMap ? model.fieldMap.slice() : dataset ? model.cols.map(() => null) : null,
  );
  const [sel, setSel] = useState(0);
  const [note, setNote] = useState('');
  const gridRef = useRef<HTMLDivElement>(null);
  /* 粘贴防误触：单元格里 Ctrl+V 只改这一格；整块 Excel 区域粘贴走显式面板（整体替换 / 从当前格填入）。
     之前 .ted 容器上的 onPaste 会把任意粘贴（包括单元格里粘一个字）当成整表重建，一键把全部数据清空。 */
  const [activeCell, setActiveCell] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteAt, setPasteAt] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const parsedPaste = useMemo(() => parseClipboardMatrix(pasteText), [pasteText]);

  const rows = matrix.length;
  const nCols = cols.length;
  const selCol = cols[Math.min(sel, nCols - 1)] ?? cols[0];
  const selIdx = Math.min(sel, nCols - 1);
  const curMap = fieldMap && fieldMap.length === nCols ? fieldMap : cols.map(() => null);

  const setCell = (r: number, c: number, v: string): void => {
    setMatrix((prev) => prev.map((row, ri) => (ri === r ? row.map((cell, ci) => (ci === c ? v : cell)) : row)));
  };

  const updateCol = (c: number, patch: Partial<TableColumn>, normalize = false): void => {
    setCols((prev) =>
      prev.map((col, i) => {
        if (i !== c) return col;
        const next = { ...col, ...patch };
        return normalize ? normalizeTableColumn(next) : next;
      }),
    );
  };

  /** 切格式：补全该格式的默认配置（状态规则 / 操作动作 / 金额选项 / 日期格式）。 */
  const setFormat = (c: number, f: TableColumnFormat): void => {
    updateCol(c, { format: f }, true);
  };

  const setMapAt = (c: number, key: string | null): void => {
    setFieldMap((prev) => {
      const base = prev && prev.length === nCols ? prev.slice() : cols.map(() => null);
      base[c] = key;
      return base;
    });
  };

  const moveCol = (c: number, dir: -1 | 1): void => {
    const to = c + dir;
    if (to < 0 || to >= nCols) return;
    setCols((prev) => {
      const next = prev.slice();
      const [it] = next.splice(c, 1);
      next.splice(to, 0, it);
      return next;
    });
    setMatrix((prev) =>
      prev.map((row) => {
        const next = row.slice();
        const [v] = next.splice(c, 1);
        next.splice(to, 0, v ?? '');
        return next;
      }),
    );
    setFieldMap((prev) => {
      if (!prev || prev.length !== nCols) return prev;
      const next = prev.slice();
      const [v] = next.splice(c, 1);
      next.splice(to, 0, v);
      return next;
    });
    setSel(to);
  };

  const addCol = (): void => {
    setCols((prev) => [...prev, { w: 120, align: 'left' }]);
    setMatrix((prev) => prev.map((row) => [...row, '']));
    setFieldMap((prev) => (prev ? [...prev, null] : prev));
    setSel(nCols);
  };

  const removeCol = (c: number): void => {
    if (nCols <= 1) return;
    setCols((prev) => prev.filter((_, i) => i !== c));
    setMatrix((prev) => prev.map((row) => row.filter((_, i) => i !== c)));
    setFieldMap((prev) => (prev && prev.length === nCols ? prev.filter((_, i) => i !== c) : prev));
    setSel((prev) => clamp(prev > c ? prev - 1 : prev, 0, nCols - 2));
  };

  const addRow = (): void => setMatrix((prev) => [...prev, Array.from({ length: nCols }, () => '')]);

  const autoFitAll = (): void => {
    const widths = autoFitWidthsFor(store.doc, model, cols, matrix);
    setCols((prev) => prev.map((col, i) => ({ ...col, w: widths[i] ?? col.w })));
    setNote(`已按每列文字长度智能匹配 ${widths.length} 列宽度（总宽 ${widths.reduce((a, b) => a + b, 0)}px）`);
  };

  const autoFitCol = (c: number): void => {
    const widths = autoFitWidthsFor(store.doc, model, cols, matrix);
    const w = widths[c];
    if (w === undefined) return;
    updateCol(c, { w });
    setNote(`C${c + 1} 已按文字长度匹配为 ${w}px`);
  };

  /** 打开「粘贴表格区域」确认面板：只暂存文本，不直接改矩阵。 */
  const openPastePanel = (text: string, at: { r: number; c: number }): void => {
    setPasteText(text);
    setPasteAt(at);
    setPasteOpen(true);
    const parsed = parseClipboardMatrix(text);
    if (parsed.length) {
      const w = Math.max(1, ...parsed.map((r) => r.length));
      setNote(`识别到 ${w} 列 × ${parsed.length} 行：请选「整体替换整表」或「从当前格填入」，不会直接覆盖`);
    } else {
      setNote('把 Excel 区域粘贴到上面的文本框，再选择「整体替换整表」或「从当前格填入」');
    }
  };

  /** 整体替换（原有行为，但现在必须显式点按钮确认）。 */
  const replaceWholeTable = (parsed: string[][]): void => {
    if (!parsed.length) return;
    const width = Math.max(1, ...parsed.map((r) => r.length));
    setMatrix(rectMatrix(parsed, parsed.length, width));
    setCols((prev) => Array.from({ length: width }, (_, i) => cloneTableColumn(prev[i] ?? { w: 120, align: 'left' })));
    setFieldMap((prev) => (prev ? Array.from({ length: width }, (_, i) => prev[i] ?? null) : prev));
    setSel((prev) => clamp(prev, 0, width - 1));
    setPasteOpen(false);
    setNote(`已整体替换为 ${width} 列 × ${parsed.length} 行：点「应用」后按行列重建`);
  };

  /** 从当前格（或粘贴面板记录的起点）起填入，自动补行补列，不改动其它单元格。 */
  const fillFromCell = (parsed: string[][], at: { r: number; c: number }): void => {
    if (!parsed.length) return;
    const width = Math.max(1, ...parsed.map((r) => r.length));
    const atR = Math.max(0, at.r);
    const atC = Math.max(0, at.c);
    const needRows = Math.max(matrix.length, atR + parsed.length);
    const needCols = Math.max(cols.length, atC + width);
    setMatrix((prev) => {
      const next: string[][] = Array.from({ length: needRows }, (_, ri) => {
        const row = (prev[ri] ?? []).slice();
        while (row.length < needCols) row.push('');
        return row;
      });
      parsed.forEach((row, ri) => {
        row.forEach((v, ci) => {
          if (next[atR + ri]) next[atR + ri][atC + ci] = v ?? '';
        });
      });
      return next;
    });
    if (needCols > cols.length) {
      const extra = needCols - cols.length;
      setCols((prev) => [...prev, ...Array.from({ length: extra }, () => ({ w: 120, align: 'left' as const }))]);
      setFieldMap((prev) => (prev ? [...prev, ...Array.from({ length: extra }, () => null)] : prev));
    }
    setPasteOpen(false);
    setNote(`已从第 ${atR + 1} 行 C${atC + 1} 起填入 ${width} 列 × ${parsed.length} 行（其它单元格未动）：点「应用」后生效`);
  };

  const onPaste = (e: React.ClipboardEvent): void => {
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName;
    // 粘贴面板自己的文本框：让浏览器原生粘贴进 textarea，由 onChange 更新预览。
    if (tag === 'TEXTAREA') return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const parsed = parseClipboardMatrix(text);
    if (!parsed.length) return;
    const width = Math.max(1, ...parsed.map((r) => r.length));
    // 是否“多格区域”按原始文本结构判断：只有含 Tab 或换行才算多格。
    // 单行文本即使含逗号（如「1,234」）也只是往当前格粘一个值，交还浏览器原生粘贴。
    const rawNorm = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    const multi = rawNorm.includes('\t') || rawNorm.includes('\n');
    // 单元格内粘单格文本：交还浏览器原生粘贴，只改当前格。
    if (tag === 'INPUT' && !multi) return;
    e.preventDefault();
    // 多格区域（或网格空白处粘贴）：不直接覆盖整表，打开确认面板让用户选。
    const at = activeCell;
    openPastePanel(text, at);
    if (tag === 'INPUT') {
      setNote(`检测到 ${width} 列 × ${parsed.length} 行区域：请在下方选择「整体替换整表」或「从当前格（第 ${at.r + 1} 行 C${at.c + 1}）填入」`);
    }
  };

  const startResize = (e: React.PointerEvent, c: number): void => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = cols[c]?.w ?? 120;
    const onMove = (ev: PointerEvent): void => {
      const w = clamp(Math.round(startW + (ev.clientX - startX)), 56, 640);
      setCols((prev) => prev.map((col, i) => (i === c ? { ...col, w } : col)));
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /* -------- 右侧列属性：规则 / 动作编辑 -------- */
  const updateRule = (c: number, ri: number, patch: Partial<TableStatusRule>): void => {
    setCols((prev) =>
      prev.map((col, i) =>
        i === c ? { ...col, rules: (col.rules ?? []).map((r, j) => (j === ri ? { ...r, ...patch } : r)) } : col,
      ),
    );
  };
  const addRule = (c: number): void => {
    setCols((prev) =>
      prev.map((col, i) =>
        i === c
          ? {
              ...col,
              rules: [...(col.rules ?? []), { values: [], color: '#3E6BE0', bold: false, dot: true }],
            }
          : col,
      ),
    );
  };
  const removeRule = (c: number, ri: number): void => {
    setCols((prev) =>
      prev.map((col, i) => (i === c ? { ...col, rules: (col.rules ?? []).filter((_, j) => j !== ri) } : col)),
    );
  };
  const updateAction = (c: number, ai: number, patch: Partial<TableAction>): void => {
    setCols((prev) =>
      prev.map((col, i) =>
        i === c ? { ...col, actions: (col.actions ?? []).map((a, j) => (j === ai ? { ...a, ...patch } : a)) } : col,
      ),
    );
  };
  const addAction = (c: number): void => {
    setCols((prev) =>
      prev.map((col, i) => (i === c ? { ...col, actions: [...(col.actions ?? []), { name: '操作', color: '#3E6BE0' }] } : col)),
    );
  };
  const removeAction = (c: number, ai: number): void => {
    setCols((prev) =>
      prev.map((col, i) => (i === c ? { ...col, actions: (col.actions ?? []).filter((_, j) => j !== ai) } : col)),
    );
  };
  const boundLinks = (actionName: string): number =>
    store.doc.prototype.links.filter((l) => l.sourceNodeId === root.id && l.tableAction === actionName).length;

  const fmt = columnFormat(selCol);
  const gridCols = `40px ${cols.map((c) => `${Math.max(84, Math.round(c.w))}px`).join(' ')}`;

  return (
    <Modal
      title="编辑数据 · 可粘贴 Excel"
      subtitle={`${nCols} 列 × ${rows} 行 · 拖列头右缘调宽，列头 ← → 移列，右侧设置格式 / 锁定列`}
      icon="text"
      width={1240}
      onClose={onClose}
      footer={
        <div className="dlg-foot">
          <span className="dlg-foot-note">{note || `改完点「应用」：${nCols} 列 × ${rows} 行，主题与列配置保留`}</span>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-table-apply="1"
            onClick={() => {
              store.applyTableEdit(root.id, { matrix, cols, fieldMap });
              onClose();
            }}
          >
            应用
          </button>
        </div>
      }
    >
      <div className="ted" onPaste={onPaste}>
        <div className="ted-tools">
          <span className="ted-tip">首行是表头 · 单元格里 Ctrl+V 只改当前格 · 整块粘贴请点「粘贴表格区域」</span>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className="btn btn-sm"
            data-table-paste-open="1"
            onClick={() => openPastePanel('', activeCell)}
            title="把 Excel 里的一块区域粘进来：先看识别到的行列数，再选择整体替换或从当前格填入"
          >
            粘贴表格区域…
          </button>
          <button type="button" className="btn btn-sm btn-primary" data-table-autofit-all="1" onClick={autoFitAll} title="按每列文字长度自动算宽度">
            一键智能匹配列宽
          </button>
          <button type="button" className="btn btn-sm" onClick={addRow}>
            + 行
          </button>
          <button type="button" className="btn btn-sm" onClick={addCol}>
            + 列
          </button>
        </div>
        {pasteOpen && (
          <div className="ted-paste" data-table-paste-box="1">
            <div className="ted-paste-head">
              <b>粘贴表格区域</b>
              <span className="ted-hint">从 Excel 复制一块区域，在下面文本框 Ctrl+V 粘贴；识别行列后再选择怎么写入</span>
            </div>
            <textarea
              className="ted-paste-ta"
              data-table-paste-text="1"
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="在这里 Ctrl+V 粘贴 Excel / TSV 区域…"
              autoFocus
            />
            <div className="ted-paste-foot">
              <span className="ted-paste-info" data-table-paste-info="1">
                {parsedPaste.length ? `识别到 ${Math.max(1, ...parsedPaste.map((r) => r.length))} 列 × ${parsedPaste.length} 行` : '还没有内容'}
              </span>
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className="btn btn-sm btn-danger"
                data-table-paste-replace="1"
                disabled={!parsedPaste.length}
                onClick={() => replaceWholeTable(parsedPaste)}
                title="按粘贴区域的行列重建整张表：会清掉当前全部单元格（列格式尽量按位置保留）"
              >
                整体替换整表
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-table-paste-fill="1"
                disabled={!parsedPaste.length}
                onClick={() => fillFromCell(parsedPaste, pasteAt)}
                title="从当前选中的格子起填入，不改动其它单元格；不够时自动补行补列"
              >
                从当前格（第 {pasteAt.r + 1} 行 C{pasteAt.c + 1}）填入
              </button>
              <button
                type="button"
                className="btn btn-sm"
                data-table-paste-cancel="1"
                onClick={() => {
                  setPasteOpen(false);
                  setPasteText('');
                  setNote('');
                }}
              >
                取消
              </button>
            </div>
          </div>
        )}
        <div className="ted-body">
          <div className="ted-gridwrap" ref={gridRef} tabIndex={0} data-table-grid="1">
            <div className="ted-grid" style={{ gridTemplateColumns: gridCols }}>
              <div className="ted-corner" />
              {cols.map((col, c) => {
                const cf = columnFormat(col);
                return (
                  <div
                    key={`h${c}`}
                    className={`ted-ch${selIdx === c ? ' on' : ''}`}
                    onClick={() => setSel(c)}
                    title={`C${c + 1} · ${TABLE_FORMAT_LABEL[cf]} · ${col.w}px`}
                  >
                    <div className="ted-ch-top">
                      <b>C{c + 1}</b>
                      {cf !== 'text' && <span className="ted-chip">{TABLE_FORMAT_LABEL[cf]}</span>}
                      {col.lock === 'left' && <span className="ted-lock" title="锁定左侧">⇤</span>}
                      {col.lock === 'right' && <span className="ted-lock" title="锁定右侧">⇥</span>}
                    </div>
                    <div className="ted-ch-btns">
                      <button
                        type="button"
                        className="ted-mv"
                        title="左移一列"
                        disabled={c === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveCol(c, -1);
                        }}
                      >
                        ←
                      </button>
                      <button
                        type="button"
                        className="ted-mv"
                        title="右移一列"
                        disabled={c === nCols - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveCol(c, 1);
                        }}
                      >
                        →
                      </button>
                      <span className="ted-wlabel">{Math.round(col.w)}</span>
                    </div>
                    <div className="ted-resize" onPointerDown={(e) => startResize(e, c)} title="拖拽调整列宽" />
                  </div>
                );
              })}
              {matrix.map((row, r) => {
                const isHeaderRow = Boolean(model.header) && r === 0;
                return (
                  <Fragment key={`r${r}`}>
                    <div className={`ted-rn${isHeaderRow ? ' hd' : ''}`}>{isHeaderRow ? 'H' : r}</div>
                    {row.map((cell, c) => {
                      const col = cols[c];
                      if (!col) return <div key={`c${r}-${c}`} className="ted-cell" />;
                      const cf = columnFormat(col);
                      if (!isHeaderRow && cf === 'action' && (col.actions?.length ?? 0) > 0) {
                        const acts = col.actions ?? [];
                        return (
                          <div
                            key={`c${r}-${c}`}
                            className={`ted-cell ted-acts${selIdx === c ? ' on' : ''}`}
                            onClick={() => setSel(c)}
                            title="操作列：由「操作动作」渲染，不读取单元格文本"
                          >
                            {acts.map((a, i) => (
                              <span
                                key={i}
                                style={{
                                  color: a.color || col.color || '#141A26',
                                  marginRight: i < acts.length - 1 ? (col.gap ?? 14) : 0,
                                }}
                              >
                                {a.name}
                              </span>
                            ))}
                          </div>
                        );
                      }
                      if (!isHeaderRow && cf === 'checkbox') {
                        const cbo = checkboxOptionsOf(col);
                        const cbv = checkboxCellStyle(col, cell, '#141A26');
                        return (
                          <div
                            key={`c${r}-${c}`}
                            className={`ted-cell ted-cbcell${selIdx === c ? ' on' : ''}`}
                            data-ted-r={r}
                            data-ted-c={c}
                            onClick={() => setSel(c)}
                            title="点框在 是 ↔ 否 之间切换；右侧仍可改原文"
                          >
                            <input
                              type="checkbox"
                              className="ted-cb"
                              checked={cbv.checked}
                              onChange={(e) => {
                                setSel(c);
                                setCell(r, c, e.target.checked ? cbo.checkedValues[0] || '是' : '否');
                              }}
                            />
                            <input
                              className="ted-cbin"
                              value={cell}
                              onFocus={() => {
                                setSel(c);
                                setActiveCell({ r, c });
                              }}
                              onChange={(e) => setCell(r, c, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                              }}
                            />
                          </div>
                        );
                      }
                      const st = !isHeaderRow && cf === 'status' ? statusCellStyle(col, cell, '#141A26') : null;
                      const cellStyle: React.CSSProperties | undefined = st
                        ? { color: st.color, fontWeight: st.bold ? 600 : 400 }
                        : !isHeaderRow && col.bold
                          ? { fontWeight: 600 }
                          : undefined;
                      return (
                        <input
                          key={`c${r}-${c}`}
                          className={`ted-cell${isHeaderRow ? ' hd' : ''}${selIdx === c ? ' on' : ''}`}
                          data-ted-r={r}
                          data-ted-c={c}
                          value={cell}
                          style={cellStyle}
                          onFocus={() => {
                            setSel(c);
                            setActiveCell({ r, c });
                          }}
                          onChange={(e) => setCell(r, c, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          }}
                        />
                      );
                    })}
                  </Fragment>
                );
              })}
            </div>
          </div>

          <aside className="ted-side" data-table-col-panel="1">
            <div className="ted-side-h">
              <b>C{selIdx + 1} · 列属性</b>
              <span className="badge" style={{ marginLeft: 'auto' }}>
                {TABLE_FORMAT_LABEL[fmt]}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                title="删除该列"
                disabled={nCols <= 1}
                onClick={() => removeCol(selIdx)}
              >
                <Icon name="trash" size={11} />
              </button>
            </div>

            {dataset && (
              <div className="ted-sec">
                <div className="ted-sec-h">数据字段映射</div>
                <select className="ted-sel" value={curMap[selIdx] ?? ''} onChange={(e) => setMapAt(selIdx, e.target.value || null)}>
                  <option value="">不绑定</option>
                  {dataset.fields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label} · {f.key}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="ted-sec">
              <div className="ted-sec-h">列宽与顺序</div>
              <div className="ted-row">
                <input
                  className="ted-num"
                  type="number"
                  min={56}
                  max={640}
                  value={Math.round(selCol.w)}
                  onChange={(e) => updateCol(selIdx, { w: clamp(Number(e.target.value) || 56, 56, 640) })}
                />
                <span className="ted-unit">px</span>
                <button type="button" className="btn btn-sm" data-table-col-autofit="1" onClick={() => autoFitCol(selIdx)} title="按本列文字长度自动匹配宽度">
                  智能宽度
                </button>
              </div>
              <div className="ted-row" style={{ marginTop: 6 }}>
                <button type="button" className="btn btn-sm" disabled={selIdx === 0} onClick={() => moveCol(selIdx, -1)}>
                  ← 左移
                </button>
                <button type="button" className="btn btn-sm" disabled={selIdx === nCols - 1} onClick={() => moveCol(selIdx, 1)}>
                  右移 →
                </button>
              </div>
            </div>

            <div className="ted-sec">
              <div className="ted-sec-h">
                锁定列 <span className="ted-hint">横向滚动时始终可见</span>
              </div>
              <div className="ted-seg">
                {(['none', 'left', 'right'] as const).map((lk) => (
                  <button
                    key={lk}
                    type="button"
                    className={(selCol.lock ?? 'none') === lk ? 'on' : ''}
                    onClick={() => updateCol(selIdx, { lock: lk })}
                  >
                    {lk === 'none' ? '不锁定' : lk === 'left' ? '锁定左侧' : '锁定右侧'}
                  </button>
                ))}
              </div>
            </div>

            <div className="ted-sec">
              <div className="ted-sec-h">特殊格式</div>
              <div className="ted-seg ted-fmts">
                {(Object.keys(TABLE_FORMAT_LABEL) as TableColumnFormat[]).map((f) => (
                  <button key={f} type="button" className={fmt === f ? 'on' : ''} onClick={() => setFormat(selIdx, f)}>
                    {TABLE_FORMAT_LABEL[f]}
                  </button>
                ))}
              </div>

              {fmt === 'status' && (
                <div className="ted-fmt-body">
                  <div className="ted-sub">状态规则：命中第一条生效（留空 values 视为兜底）</div>
                  {(selCol.rules ?? []).map((rule, ri) => (
                    <div className="ted-rule" key={ri}>
                      <div className="ted-rule-top">
                        <RuleValuesInput value={rule.values} onCommit={(values) => updateRule(selIdx, ri, { values })} />
                        <input
                          type="color"
                          value={rule.color}
                          title="规则颜色"
                          onChange={(e) => updateRule(selIdx, ri, { color: e.target.value })}
                        />
                        <button
                          type="button"
                          className={`ted-mini${rule.bold ? ' on' : ''}`}
                          title="加粗"
                          onClick={() => updateRule(selIdx, ri, { bold: !rule.bold })}
                        >
                          B
                        </button>
                        <button
                          type="button"
                          className={`ted-mini${rule.dot !== false ? ' on' : ''}`}
                          title="圆点"
                          onClick={() => updateRule(selIdx, ri, { dot: rule.dot === false })}
                        >
                          •
                        </button>
                        <button type="button" className="ted-mini" title="删除规则" onClick={() => removeRule(selIdx, ri)}>
                          ×
                        </button>
                      </div>
                    </div>
                  ))}
                  <button type="button" className="btn btn-sm" onClick={() => addRule(selIdx)}>
                    + 添加规则
                  </button>
                </div>
              )}

              {fmt === 'action' && (
                <div className="ted-fmt-body">
                  <div className="ted-sub">操作动作：渲染为可点文字，每行按动作名绑定交互</div>
                  {(selCol.actions ?? []).map((act, ai) => {
                    const bound = boundLinks(act.name);
                    return (
                      <div className="ted-rule" key={ai}>
                        <div className="ted-rule-top">
                          <input
                            type="text"
                            value={act.name}
                            placeholder="动作名，如 查看"
                            onChange={(e) => updateAction(selIdx, ai, { name: e.target.value })}
                          />
                          <input
                            type="color"
                            value={act.color}
                            title="动作文字颜色"
                            onChange={(e) => updateAction(selIdx, ai, { color: e.target.value })}
                          />
                          <button type="button" className="ted-mini" title="删除动作" onClick={() => removeAction(selIdx, ai)}>
                            ×
                          </button>
                        </div>
                        <div className={`ted-rule-sub${bound ? ' ok' : ''}`}>
                          {bound ? `已绑定 ${bound} 条交互` : `未绑定：在「交互」里为表格添加动作名「${act.name}」`}
                        </div>
                      </div>
                    );
                  })}
                  <div className="ted-row">
                    <button type="button" className="btn btn-sm" onClick={() => addAction(selIdx)}>
                      + 添加动作
                    </button>
                    <span className="ted-hint">间距</span>
                    <input
                      className="ted-num"
                      type="number"
                      min={4}
                      max={40}
                      value={selCol.gap ?? 14}
                      onChange={(e) => updateCol(selIdx, { gap: clamp(Number(e.target.value) || 14, 4, 40) })}
                    />
                  </div>
                </div>
              )}

              {fmt === 'amount' && (
                <div className="ted-fmt-body">
                  <div className="ted-row">
                    <label className="ted-chk">
                      <input
                        type="checkbox"
                        checked={selCol.amount?.thousand !== false}
                        onChange={(e) => updateCol(selIdx, { amount: { ...(selCol.amount ?? {}), thousand: e.target.checked } })}
                      />
                      千分位
                    </label>
                    <span className="ted-hint">小数位</span>
                    <input
                      className="ted-num"
                      type="number"
                      min={0}
                      max={6}
                      value={selCol.amount?.decimals ?? 2}
                      onChange={(e) =>
                        updateCol(selIdx, { amount: { ...(selCol.amount ?? {}), decimals: clamp(Number(e.target.value) || 0, 0, 6) } })
                      }
                    />
                  </div>
                  <div className="ted-sub">只改展示格式，单元格里保留原始数值</div>
                </div>
              )}

              {fmt === 'date' && (
                <div className="ted-fmt-body">
                  <select
                    className="ted-sel"
                    value={selCol.dateFormat ?? DATE_FORMATS[0]}
                    onChange={(e) => updateCol(selIdx, { dateFormat: e.target.value })}
                  >
                    {DATE_FORMATS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <div className="ted-sub">只改展示格式，单元格里保留原始日期</div>
                </div>
              )}

              {fmt === 'checkbox' && (() => {
                const cbo = checkboxOptionsOf(selCol);
                return (
                  <div className="ted-fmt-body">
                    <div className="ted-sub">勾选值：原文命中即显示为已勾选（用、分隔，留空=默认集合）</div>
                    <div className="ted-rule-top">
                      <RuleValuesInput
                        value={cbo.checkedValues}
                        placeholder="勾选值，用、分隔（如 是、✓、1）"
                        onCommit={(checkedValues) => updateCol(selIdx, { checkbox: { ...cbo, checkedValues } })}
                      />
                      <input
                        type="color"
                        value={cbo.color}
                        title="勾选主色"
                        onChange={(e) => updateCol(selIdx, { checkbox: { ...cbo, color: e.target.value } })}
                      />
                    </div>
                    <div className="ted-row" style={{ marginTop: 6, flexWrap: 'wrap' }}>
                      <label className="ted-chk">
                        <input
                          type="checkbox"
                          checked={cbo.showLabel}
                          onChange={(e) => updateCol(selIdx, { checkbox: { ...cbo, showLabel: e.target.checked } })}
                        />
                        显示原文
                      </label>
                      <label className="ted-chk">
                        <input
                          type="checkbox"
                          checked={cbo.selectAll}
                          onChange={(e) => updateCol(selIdx, { checkbox: { ...cbo, selectAll: e.target.checked } })}
                        />
                        表头全选
                      </label>
                      <label className="ted-chk">
                        <input
                          type="checkbox"
                          checked={cbo.interactive}
                          onChange={(e) => updateCol(selIdx, { checkbox: { ...cbo, interactive: e.target.checked } })}
                        />
                        可点击
                      </label>
                    </div>
                    <div className="ted-sub">预览点击只改运行时状态，不回写原文；编辑数据里点框在 是 ↔ 否 间切换</div>
                  </div>
                );
              })()}
            </div>

            <div className="ted-sec">
              <div className="ted-sec-h">文字样式</div>
              <div className="ted-swatches">
                <button
                  type="button"
                  className={`ted-sw ted-sw-auto${!selCol.color ? ' on' : ''}`}
                  title="跟随主题"
                  onClick={() => updateCol(selIdx, { color: undefined })}
                >
                  A
                </button>
                {TEXT_PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`ted-sw${selCol.color?.toLowerCase() === c.toLowerCase() ? ' on' : ''}`}
                    style={{ background: c }}
                    title={c}
                    onClick={() => updateCol(selIdx, { color: c })}
                  />
                ))}
                <input
                  type="color"
                  className="ted-sw-custom"
                  value={selCol.color ?? '#141A26'}
                  title="自定义文字颜色"
                  onChange={(e) => updateCol(selIdx, { color: e.target.value })}
                />
              </div>
              <div className="ted-row" style={{ marginTop: 7 }}>
                <div className="ted-seg" style={{ flex: 1 }}>
                  <button type="button" className={!selCol.bold ? 'on' : ''} onClick={() => updateCol(selIdx, { bold: false })}>
                    常规
                  </button>
                  <button type="button" className={selCol.bold ? 'on' : ''} onClick={() => updateCol(selIdx, { bold: true })}>
                    加粗
                  </button>
                </div>
                <div className="ted-seg" style={{ flex: 1 }}>
                  {(['left', 'center', 'right'] as const).map((al) => (
                    <button
                      key={al}
                      type="button"
                      className={(selCol.numeric ? 'right' : selCol.align) === al ? 'on' : ''}
                      onClick={() => updateCol(selIdx, { align: al, numeric: al === 'right' ? selCol.numeric : false })}
                    >
                      {al === 'left' ? '左' : al === 'center' ? '中' : '右'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="ted-sec">
              <div className="ted-sec-h">单元格底色</div>
              <div className="ted-swatches">
                <button
                  type="button"
                  className={`ted-sw ted-sw-auto${!selCol.bg ? ' on' : ''}`}
                  title="不设置（透明）"
                  onClick={() => updateCol(selIdx, { bg: undefined })}
                >
                  ∅
                </button>
                {BG_PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`ted-sw${selCol.bg?.toLowerCase() === c.toLowerCase() ? ' on' : ''}`}
                    style={{ background: c }}
                    title={c}
                    onClick={() => updateCol(selIdx, { bg: c })}
                  />
                ))}
                <input
                  type="color"
                  className="ted-sw-custom"
                  value={selCol.bg ?? '#FFFFFF'}
                  title="自定义底色"
                  onChange={(e) => updateCol(selIdx, { bg: e.target.value })}
                />
              </div>
            </div>
          </aside>
        </div>
      </div>
    </Modal>
  );
}
