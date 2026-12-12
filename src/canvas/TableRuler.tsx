import { useEffect, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { columnOffset, tableRowCount, TABLE_HEADER_H } from '../model/table';

/**
 * 画布列尺 / 行号 / 列宽拖拽（第五轮 T5 + T6）
 *
 * 为什么放在画布上而不是只做右栏：
 * - 加列之后最痛的是“这一列到底多宽、从哪开始”，表格里只有文字，没有刻度；
 * - 列宽拖拽要像表格软件一样“拖边界”，拖完一条历史，而不是进右栏改数值再回来。
 *
 * 实现是最薄的一层 DOM 覆盖：位置全部由 store.viewport 换算，不复制任何几何；
 * 点列尺 = selectTableColumn（选整列），点行号 = selectTableRow，边界 = 列宽拖拽。
 */

interface DragState {
  index: number;
  startX: number;
  startW: number;
  rootId: string;
}

export function TableRuler({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (e.clientX - d.startX) / Math.max(0.05, store.viewport.zoom);
      store.resizeTableColumnLive(d.rootId, d.index, d.startW + dx);
    };
    const onUp = () => {
      dragRef.current = null;
      setDrag(null);
      store.endTableColumnResize();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [drag, store]);

  const root = store.tableRootOf(store.selection[0] ?? store.isolationRootId ?? null);
  if (!root?.table) return null;
  const vp = store.viewport;
  if (vp.zoom < 0.35) return null;

  const model = root.table;
  const rows = tableRowCount(model);
  const zoom = vp.zoom;
  const sx = (root.x - vp.x) * zoom;
  const sy = (root.y - vp.y) * zoom;
  const w = model.cols.reduce((a, c) => a + c.w, 0) * zoom;
  const headH = TABLE_HEADER_H * zoom;
  const rowH = model.rowh * zoom;

  return (
    <div className="as-tbl-ruler" data-table-ruler="1" style={{ left: sx, top: sy }}>
      {/* 列尺：C1…Cn */}
      <div className="as-tbl-cols" style={{ height: 18 }}>
        {model.cols.map((col, i) => (
          <button
            key={i}
            type="button"
            className="as-tbl-col"
            data-table-col={i + 1}
            style={{ width: col.w * zoom }}
            title={`C${i + 1} · 宽 ${col.w}：单击选整列，拖右边界改宽`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              store.selectTableColumn(root.id, i);
            }}
          >
            {col.w * zoom >= 26 ? `C${i + 1}` : ''}
          </button>
        ))}
        <button
          type="button"
          className="as-tbl-add"
          data-table-add-col="1"
          title="加一列"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            store.addTableColumn(root.id);
          }}
        >
          +
        </button>
      </div>

      {/* 行号：H / 1…n，贴在表格左侧 */}
      <div className="as-tbl-rows" style={{ top: 18 }}>
        {model.header && (
          <button
            type="button"
            className="as-tbl-row hd"
            style={{ height: headH }}
            title="表头行"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              store.selectTableRow(root.id, -1);
            }}
          >
            H
          </button>
        )}
        {Array.from({ length: rows }, (_, r) => (
          <button
            key={r}
            type="button"
            className="as-tbl-row"
            style={{ height: rowH }}
            data-table-row={r + 1}
            title={`第 ${r + 1} 行`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              store.selectTableRow(root.id, r);
            }}
          >
            {r + 1}
          </button>
        ))}
        <button
          type="button"
          className="as-tbl-add row"
          data-table-add-row="1"
          title="加一行"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            store.addTableRow(root.id);
          }}
        >
          +
        </button>
      </div>

      {/* 列边界拖拽手柄：只画在表头带 + 整表高度，避免挡到文字点击 */}
      {model.cols.slice(0, -1).map((col, i) => (
        <div
          key={`h${i}`}
          className={`as-tbl-handle${drag?.index === i ? ' on' : ''}`}
          data-table-handle={i + 1}
          style={{ left: (columnOffset(model, i) + col.w) * zoom - 3, height: headH + rows * rowH }}
          title={`拖动调整 C${i + 1} / C${i + 2} 的列宽（双击恢复）`}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            store.beginTableColumnResize();
            setDrag({ index: i, startX: e.clientX, startW: col.w, rootId: root.id });
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            store.setTableColumn(root.id, i, { w: 120 });
          }}
        />
      ))}
      {/* 右下角总宽读数：拖列宽时的即时反馈（避开左下角的「加一行」按钮与行号） */}
      <div className="as-tbl-meta" style={{ top: headH + rows * rowH + 10, left: 30, width: Math.max(140, w) }}>
        {Math.round(w / zoom)} px · {model.cols.length} 列 × {rows} 行
      </div>
    </div>
  );
}
