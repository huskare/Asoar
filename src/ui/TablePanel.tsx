import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import type { SceneNode, TableColumn, TableModel } from '../model/types';
import { tableMatrix, tableRowCount } from '../model/table';
import { TABLE_THEMES, tableThemeById, themeSwatches } from '../model/tableThemes';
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
 * 4. 打开「编辑数据」网格：直接 Ctrl+V 粘 Excel 区域，按行列重建。
 *
 * 选中整列时，块底部会展开「列属性」（宽度 / 对齐 / 数字列 / 删除该列），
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
          onChange={(e) => store.setTableTheme(node.id, e.target.value)}
        >
          {TABLE_THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>

      <div className="tbl-theme-line">
        <span className="tbl-sw" style={{ background: sw.surface }} title="容器底" />
        <span className="tbl-sw" style={{ background: sw.header }} title="表头底" />
        <span className="tbl-sw" style={{ background: sw.line }} title="分割线" />
        <span className="tbl-theme-desc">{theme.desc}</span>
      </div>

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
          <Switch on={model.header} onChange={(v) => store.setTableOption(node.id, { header: v })} />
        </div>
        <div className="start-line">
          <span>斑马纹</span>
          <Switch on={model.zebra} onChange={(v) => store.setTableOption(node.id, { zebra: v })} />
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 6 }}>
        <NumField label="行高" value={model.rowh} min={24} max={120} onCommit={(v) => store.setTableOption(node.id, { rowh: v })} />
        <div className="start-line">
          <span>首列加粗</span>
          <Switch on={model.headerCol} onChange={(v) => store.setTableOption(node.id, { headerCol: v })} />
        </div>
      </div>

      <button type="button" className="btn btn-sm tbl-data-btn" data-table-edit="1" onClick={() => setDataOpen(true)} disabled={locked}>
        <Icon name="text" size={12} /> 编辑数据 · 可粘贴 Excel
      </button>

      {locked && <div className="insp-note">这是实例：结构改动请回主组件；实例上可以换主题与改文案。</div>}

      {active !== null && colSel && (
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
              value={model.cols[active].w}
              min={56}
              max={640}
              onCommit={(v) => store.setTableColumn(node.id, active, { w: v })}
            />
            <label className="nb">
              <span>对齐</span>
              <select
                value={model.cols[active].numeric ? 'right' : model.cols[active].align}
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
          </div>
          <div className="start-line" style={{ marginTop: 6 }}>
            <span>数字列（等宽 + 右对齐）</span>
            <Switch
              on={Boolean(model.cols[active].numeric)}
              onChange={(v) => store.setTableColumn(node.id, active, { numeric: v, align: v ? 'right' : model.cols[active].align })}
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

function TableDataDialog({ store, root, onClose }: { store: EditorStore; root: SceneNode; onClose: () => void }): JSX.Element {
  const model = root.table as TableModel;
  const initial = useMemo(() => tableMatrix(store.doc, model), [store, model]);
  const [matrix, setMatrix] = useState<string[][]>(() => rectMatrix(initial, initial.length, initial[0]?.length ?? 1));
  const [note, setNote] = useState('');
  const gridRef = useRef<HTMLDivElement>(null);

  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 1;

  const setCell = (r: number, c: number, v: string): void => {
    setMatrix((prev) => prev.map((row, ri) => (ri === r ? row.map((cell, ci) => (ci === c ? v : cell)) : row)));
  };

  const onPaste = (e: React.ClipboardEvent): void => {
    const text = e.clipboardData.getData('text/plain');
    const parsed = parseClipboardMatrix(text);
    if (!parsed.length) return;
    e.preventDefault();
    const c = Math.max(1, ...parsed.map((r) => r.length));
    setMatrix(rectMatrix(parsed, parsed.length, c));
    setNote(`已粘贴 ${c} 列 × ${parsed.length} 行：点「应用」后按行列重建`);
  };

  const addRow = (): void => setMatrix((prev) => [...prev, Array.from({ length: cols }, () => '')]);
  const addCol = (): void => setMatrix((prev) => prev.map((row) => [...row, '']));

  return (
    <Modal
      title="编辑数据"
      subtitle={`${cols} 列 × ${rows} 行 · 直接在网格里 Ctrl+V 粘 Excel 区域`}
      icon="text"
      width={Math.min(920, Math.max(560, 260 + cols * 92))}
      onClose={onClose}
      footer={
        <div className="dlg-foot">
          <span className="dlg-foot-note">{note || `改完点「应用」：${cols} 列 × ${rows} 行，主题与列宽保留`}</span>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-table-apply="1"
            onClick={() => {
              store.setTableData(root.id, matrix);
              onClose();
            }}
          >
            应用
          </button>
        </div>
      }
    >
      <div className="tbl-dg" ref={gridRef} onPaste={onPaste} tabIndex={0} data-table-grid="1">
        <div className="tbl-dg-tools">
          <span>首行是表头（可在右栏关掉表头）。粘贴会整体替换，不会追加。</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-sm" onClick={addRow}>
            + 行
          </button>
          <button type="button" className="btn btn-sm" onClick={addCol}>
            + 列
          </button>
        </div>
        <div className="tbl-dg-scroll">
          <div className="tbl-dg-grid" style={{ gridTemplateColumns: `34px repeat(${cols}, minmax(84px, 1fr))` }}>
            <div className="tbl-dg-corner" />
            {Array.from({ length: cols }, (_, c) => (
              <div className="tbl-dg-head" key={`h${c}`}>
                C{c + 1}
              </div>
            ))}
            {matrix.map((row, r) => (
              <Fragment key={`r${r}`}>
                <div className="tbl-dg-rn">{r === 0 ? 'H' : r}</div>
                {row.map((cell, c) => (
                  <input
                    key={`c${r}-${c}`}
                    className={`tbl-dg-cell${r === 0 ? ' hd' : ''}`}
                    value={cell}
                    onChange={(e) => setCell(r, c, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                  />
                ))}
              </Fragment>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
