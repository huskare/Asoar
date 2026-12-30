import { useEffect, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import type { Dataset, DatasetField, DatasetFieldType } from '../model/types';
import { DATASET_MAX_ROWS, parseMatrix } from '../model/dataset';
import { useStoreVersion } from '../model/useStore';
import { Icon } from './Icon';
import { Modal, Switch } from './common';

/**
 * 左栏第三个页签：数据（第六轮 T2）
 *
 * 一屏分两段：上面是数据集列表，下面是选中数据集的结构 + 预览。
 * 数据是文档里的独立公民：表格只“引用”它，删表不会删数据，换表复用不用重粘。
 */
export function DataPanel({ store }: { store: EditorStore }): JSX.Element {
  useStoreVersion(store);
  const list = store.datasets();
  const [selected, setSelected] = useState<string | null>(list[0]?.id ?? null);
  const [importOpen, setImportOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (selected && list.some((d) => d.id === selected)) return;
    setSelected(list[0]?.id ?? null);
  }, [list, selected]);

  const ds = list.find((d) => d.id === selected) ?? null;
  const refs = ds
    ? Object.values(store.doc.nodes).filter((n) => n.table?.datasetId === ds.id || n.bind?.datasetId === ds.id).length
    : 0;

  return (
    <div className="dp" data-data-panel="1">
      <div className="dp-head">
        <span>数据集</span>
        <span className="dp-count">{list.length}</span>
        <button type="button" className="mini" title="粘贴 Excel / 导入 CSV" data-ds-add="1" onClick={() => setImportOpen(true)}>
          <Icon name="plus" size={12} />
        </button>
      </div>

      <div className="dp-list">
        {list.length === 0 && <div className="dp-empty">还没有数据集。<br />点右上角「＋」粘贴一段 Excel 区域。</div>}
        {list.map((d) => (
          <div
            key={d.id}
            className={`dp-item${d.id === selected ? ' on' : ''}`}
            data-ds-id={d.id}
            onClick={() => setSelected(d.id)}
            onDoubleClick={() => {
              setRenaming(d.id);
              setDraft(d.name);
            }}
            title="单击查看 · 双击重命名"
          >
            <div className="dp-name">
              {renaming === d.id ? (
                <input
                  autoFocus
                  className="dp-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={() => {
                    store.renameDataset(d.id, draft);
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <b>{d.name}</b>
              )}
              <span>{d.fields.length} 字段 · {d.rows.length} 行 · {d.source}</span>
            </div>
          </div>
        ))}
      </div>

      {ds && (
        <div className="dp-detail">
          <div className="dp-meta">
            <span>
              {ds.rows.length} 行 × {ds.fields.length} 列
            </span>
            <span className="dp-dim">{refs ? `${refs} 处引用` : '未被引用'}</span>
            <button
              type="button"
              className="mini danger"
              title="删除数据集（引用处保留最后的值）"
              data-ds-del="1"
              onClick={() => {
                store.deleteDataset(ds.id);
                setSelected(null);
              }}
            >
              <Icon name="trash" size={12} />
            </button>
          </div>

          <div className="dp-fields">
            {ds.fields.map((f, i) => (
              <FieldRow key={`${f.key}-${i}`} store={store} ds={ds} field={f} index={i} />
            ))}
          </div>

          <div className="dp-grid">
            <div className="dp-row h">
              <span>#</span>
              {ds.fields.map((f) => (
                <b key={f.key}>{f.label}</b>
              ))}
            </div>
            {ds.rows.slice(0, 20).map((row, r) => (
              <div className="dp-row" key={r}>
                <span>{r + 1}</span>
                {ds.fields.map((f, c) => (
                  <span key={f.key} title={`${f.key}${f.type !== 'text' ? ` · ${f.type}` : ''}`}>
                    {row[c] ?? ''}
                  </span>
                ))}
              </div>
            ))}
          </div>
          {ds.rows.length > 20 && (
            <div className="dp-foot">
              预览前 20 行；表格里「应用数据」会写入全部 {Math.min(ds.rows.length, DATASET_MAX_ROWS)} 行（或按分页切片）
            </div>
          )}
        </div>
      )}

      {importOpen && <ImportDialog store={store} onClose={() => setImportOpen(false)} onDone={(id) => setSelected(id)} />}
    </div>
  );
}

const TYPES: DatasetFieldType[] = ['text', 'number', 'money', 'date', 'status'];

function FieldRow({ store, ds, field, index }: { store: EditorStore; ds: Dataset; field: DatasetField; index: number }): JSX.Element {
  const [key, setKey] = useState(field.key);
  const [label, setLabel] = useState(field.label);
  useEffect(() => {
    setKey(field.key);
    setLabel(field.label);
  }, [field.key, field.label]);
  const commitKey = () => {
    if (key.trim() && key !== field.key) {
      const n = store.renameDatasetField(ds.id, index, key);
      if (!n && key !== field.key) setKey(field.key);
    }
  };
  return (
    <div className="dp-field" data-ds-field={field.key}>
      <input
        className="dp-f-label"
        value={label}
        title="表头显示名"
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => {
          if (label.trim() && label !== field.label) store.renameDatasetFieldLabel(ds.id, index, label);
          else if (!label.trim()) setLabel(field.label);
        }}
      />
      <input
        className="dp-f-key"
        value={key}
        title="插值用的稳定 key"
        onChange={(e) => setKey(e.target.value)}
        onBlur={commitKey}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      <select
        className="dp-f-type"
        value={field.type}
        onChange={(e) => store.setDatasetFieldType(ds.id, index, e.target.value as DatasetFieldType)}
      >
        {TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
    </div>
  );
}

function ImportDialog({ store, onClose, onDone }: { store: EditorStore; onClose: () => void; onDone: (id: string) => void }): JSX.Element {
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [header, setHeader] = useState(true);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    window.setTimeout(() => ref.current?.focus(), 30);
  }, []);
  // 与真正导入共用同一个解析器（parseMatrix 支持引号内逗号 / 引号内换行 / CRLF / BOM），
  // 预览的行列数才与导入结果一致；旧实现用 split(',') 会把 "广州,华信" 算成两列。
  const matrix = parseMatrix(text);
  const rowsCount = matrix.length;
  const cols = matrix.reduce((m, r) => Math.max(m, r.length), 0);
  return (
    <Modal title="导入数据集" onClose={onClose} width={560}>
      <div className="dp-import">
        <label className="dp-i-row">
          <span>名称</span>
          <input value={name} placeholder="留空自动取名" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="dp-i-row start-line">
          <span>首行为表头</span>
          <Switch on={header} onChange={setHeader} label="首行为表头" />
        </label>
        <textarea
          ref={ref}
          className="dp-import-text"
          placeholder={'从 Excel 直接 Ctrl+V，或粘贴 CSV：\n客户,金额,日期,状态\n广州华信,128400,2026-12-01,已对账'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="dp-import-hint">
          已识别 {rowsCount} 行 × {cols} 列{rowsCount > DATASET_MAX_ROWS ? `；超出上限，只取前 ${DATASET_MAX_ROWS} 行` : ''}
          <span>· 支持 Tab / 逗号 / 引号内逗号 / CRLF / BOM</span>
        </div>
        <div className="dp-import-actions">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-ds-import="1"
            disabled={!text.trim()}
            onClick={() => {
              const ds = store.importDataset(text, { name: name.trim() || undefined, source: text.includes('\t') ? 'paste' : 'csv', header });
              if (ds) onDone(ds.id);
              onClose();
            }}
          >
            导入
          </button>
        </div>
      </div>
    </Modal>
  );
}
