import { useEffect, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import {
  STYLE_SCOPE_LABEL,
  styleSummary,
  styleSwatch,
  type StyleFieldValue,
  type StylePatch,
  type StyleScope,
  type StyleToken,
} from '../model/styles';
import {
  STYLE_CATEGORY_SPECS,
  categoryLabel,
  isStylableNode,
  type StyleFieldSpec,
} from '../model/styleCategories';
import type { SceneNode, ShadowKind } from '../model/types';
import { TABLE_THEMES, tableThemeById } from '../model/tableThemes';
import { Icon } from './Icon';

/**
 * 组件样式表 UI（右侧属性面板）
 *
 * 三块：
 * 1. StyleRow    —— 右栏顶部「样式」卡：分类徽标 + 同分类样式下拉 + 新建样式 + 动态槽位表单；
 *                   改任一字段 = 改样式条目本身，所有引用组件立即联动；
 * 2. StyleManager —— 右栏底部「管理样式」浮层：按分类管理样式库（重命名/复制/删除保护）与令牌；
 * 3. TokenPanel  —— 令牌、表格主题批量与平台样式模板导入导出。
 */

/* ------------------------------ 工具 ------------------------------ */

type ColorVal = StyleFieldValue | undefined;

function isTokenValue(v: unknown): v is { token: string } {
  return !!v && typeof v === 'object' && 'token' in (v as Record<string, unknown>);
}

function toHex(v: ColorVal): string {
  if (typeof v === 'string' && /^#[0-9a-fA-F]{6}/.test(v)) return v.slice(0, 7);
  return '#000000';
}

function displayValue(v: StyleFieldValue | undefined): string {
  if (v === undefined) return '';
  if (v === null) return '';
  if (isTokenValue(v)) return `{${v.token}}`;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/** 解析文本框输入：`{token}` → 令牌引用；#hex / transparent → 字符串；空 → null（透明/无）。 */
function parseColorInput(raw: string): string | { token: string } | null {
  const t = raw.trim();
  if (!t) return null;
  const m = /^\{([^}]+)\}$/.exec(t);
  if (m) return { token: m[1].trim() };
  return t;
}

/* ------------------------------ 字段控件 ------------------------------ */

function FieldControl({
  store,
  styleId,
  slot,
  field,
  value,
}: {
  store: EditorStore;
  styleId: string;
  slot: string;
  field: StyleFieldSpec;
  value: StyleFieldValue | undefined;
}): JSX.Element {
  const [draft, setDraft] = useState(displayValue(value));
  useEffect(() => setDraft(displayValue(value)), [value]);

  const commit = (next: StyleFieldValue | undefined) => {
    store.updateStyleField(styleId, slot, field.key, next);
  };

  if (field.kind === 'bool') {
    const on = value === true || value === 'true';
    return (
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => commit(e.target.checked)}
        title={field.label}
      />
    );
  }
  if (field.kind === 'select') {
    return (
      <select
        className="sc-input"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => commit(e.target.value || undefined)}
      >
        <option value="">默认</option>
        {(field.options ?? []).map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (field.kind === 'number') {
    return (
      <input
        className="sc-input"
        type="number"
        min={field.min}
        max={field.max}
        step={field.step}
        value={draft}
        placeholder="—"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft.trim() === '') {
            if (field.nullable) commit(undefined);
            return;
          }
          const n = Number(draft);
          if (Number.isFinite(n)) commit(n);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
    );
  }
  // 颜色：取色器（固定 hex）+ 可输入 #hex 或 {令牌}（也支持 clear 到透明）。
  if (field.nullable) {
    const cleared = value === null;
    return (
      <span className="stf-color">
        <input
          type="color"
          className="sc-color"
          value={toHex(value)}
          onChange={(e) => {
            const v = e.target.value;
            setDraft(v);
            commit(v);
          }}
          title={field.label}
        />
        <input
          className="sc-input stf-color-text"
          value={cleared ? '透明' : draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft === '透明') return;
            commit(parseColorInput(draft) ?? null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          title="可填 #RRGGBB 或 {令牌名}；清空为透明"
        />
        <button
          type="button"
          className="sm-ico"
          title="设为透明 / 清空"
          onClick={() => {
            setDraft('');
            commit(null);
          }}
        >
          <Icon name="close" size={10} />
        </button>
      </span>
    );
  }
  const tokenRef = isTokenValue(value);
  return (
    <span className="stf-color">
      <input
        type="color"
        className="sc-color"
        value={toHex(value)}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          commit(v);
        }}
        title={field.label}
      />
      <input
        className="sc-input stf-color-text"
        value={tokenRef ? draft : draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const c = parseColorInput(draft);
          if (c === null) return;
          commit(c);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        title="可填 #RRGGBB 或 {令牌名}"
      />
    </span>
  );
}

/* ------------------------------ 样式卡 ------------------------------ */

export function StyleRow({ store, node }: { store: EditorStore; node: SceneNode }): JSX.Element {
  useStoreVersion(store);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const all = store.componentStyles();
  const tableRoot = store.tableRootOf(node.id);
  // 控件子层（按钮底 / 按钮文字）也归到控件根：样式按控件整体走按钮 / 输入框分类。
  let ctlRoot: SceneNode | null = node;
  let guard = 0;
  while (ctlRoot && !ctlRoot.control && ctlRoot.parentId && guard++ < 16) {
    ctlRoot = store.doc.nodes[ctlRoot.parentId] ?? null;
  }
  const target = tableRoot && tableRoot.table ? tableRoot : ctlRoot?.control ? ctlRoot : node;
  // 普通分组（无控件 / 表格 / 预设来源 / 样式分类）不能承载组件样式：
  // 旧实现用 `?? 'button'` 兜底，会让普通分组显示成“按钮”并套上按钮样式，属于幽灵样式。
  const stylable = isStylableNode(target);
  const category = store.styleCategoryOf(target) ?? 'button';
  const spec = STYLE_CATEGORY_SPECS[category];
  const styles = all.filter((s) => s.category === category);
  const currentId = store.currentStyleId(target);
  const current = styles.find((s) => s.id === currentId) ?? all.find((s) => s.id === currentId);
  const refs = current ? store.styleRefCount(current.id) : 0;
  const model = target.table;

  useEffect(() => () => store.endStylePreview(), [store, node.id]);
  useEffect(() => setOpen(false), [node.id]);

  if (!stylable) {
    return (
      <div className="prop-sec style-sec" data-style-category="none">
        <h4>
          样式
          <span className="badge st-cat-badge" title="当前对象不支持组件样式">
            普通分组
          </span>
        </h4>
        <div className="style-pop-empty" data-style-unsupported="1">
          当前对象是普通分组，不支持组件样式。可先转为控件，或对内部单个图元设置样式。
        </div>
      </div>
    );
  }

  return (
    <div className="prop-sec style-sec" data-style-category={category}>
      <h4>
        样式
        <span className="badge st-cat-badge" title="当前组件所属的样式分类；下拉只列出同分类样式">
          {categoryLabel(category)}
        </span>
      </h4>

      <button
        type="button"
        className="style-line"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={current ? styleSummary(current) : '当前组件没有绑定样式'}
      >
        <span className="style-line-sw" style={{ background: current ? styleSwatch(current) : 'transparent' }} />
        <span className="style-line-name">{current ? current.name : '未绑定样式'}</span>
        <Icon name="chevron-down" size={12} />
      </button>

      {open && (
        <div className="style-pop" role="listbox">
          {styles.map((s) => {
            const n = store.styleRefCount(s.id);
            return (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={s.id === currentId}
                className={`style-item${s.id === currentId ? ' on' : ''}`}
                title={`${styleSummary(s)} · 被 ${n} 个组件引用`}
                onMouseEnter={() => store.previewComponentStyle(s.id)}
                onMouseLeave={() => store.endStylePreview()}
                onFocus={() => store.previewComponentStyle(s.id)}
                onBlur={() => store.endStylePreview()}
                onClick={() => {
                  store.endStylePreview();
                  store.bindStyle([target.id], s.id);
                  setOpen(false);
                }}
              >
                <span className="style-item-sw" style={{ background: styleSwatch(s) }} />
                <span className="style-item-name">{s.name}</span>
                {s.groupTag && <span className="style-item-group">{s.groupTag}</span>}
                <span className="style-item-refs">{n ? `${n} 处引用` : '未引用'}</span>
                {s.id === currentId && <Icon name="check" size={12} />}
              </button>
            );
          })}
          {!styles.length && <div className="style-pop-empty">该分类还没有样式，点下方「新建样式」。</div>}
          <div className="style-pop-foot">下拉只列「{categoryLabel(category)}」分类；悬停预览，单击切换</div>
        </div>
      )}

      <div className="row st-actions">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            const id = store.createStyleFromNode(target.id);
            if (id) {
              setRenaming(false);
              setOpen(false);
            }
          }}
          title="以当前组件的外观新建一条同分类样式，并立即切换过去（不影响其它组件）"
        >
          <Icon name="plus" size={12} /> 新建样式
        </button>
        {current && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => store.bindStyle([target.id], null)}
            title="解除绑定：保留当前外观，之后可自由手改"
          >
            解除绑定
          </button>
        )}
        {current && (
          <span className="st-ref-badge" title="引用该样式的组件数量；修改样式会联动全部引用组件">
            {refs} 处引用
          </span>
        )}
      </div>

      {current && (
        <>
          <div className="st-current-head">
            {renaming ? (
              <span className="st-rename">
                <input
                  className="inp"
                  autoFocus
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      store.renameStyle(current.id, nameDraft);
                      setRenaming(false);
                    }
                    if (e.key === 'Escape') setRenaming(false);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    store.renameStyle(current.id, nameDraft);
                    setRenaming(false);
                  }}
                >
                  保存
                </button>
              </span>
            ) : (
              <>
                <span className="st-current-name">{current.name}</span>
                <button
                  type="button"
                  className="sm-ico"
                  title="重命名样式"
                  onClick={() => {
                    setNameDraft(current.name);
                    setRenaming(true);
                  }}
                >
                  <Icon name="text" size={11} />
                </button>
                <span className="st-origin">{current.origin === 'template' ? '平台模板' : '本地新建'}</span>
              </>
            )}
          </div>

          {spec ? (
            <div className="st-fields">
              {spec.slots.map((slotSpec) => (
                <details key={slotSpec.slot} className="st-slot" open={slotSpec.open}>
                  <summary>{slotSpec.label}</summary>
                  <div className="st-fields-grid">
                    {slotSpec.fields.map((f) => (
                      <label className="st-field" key={f.key}>
                        <span className="st-field-label">{f.label}</span>
                        <FieldControl
                          store={store}
                          styleId={current.id}
                          slot={slotSpec.slot}
                          field={f}
                          value={current.slots?.[slotSpec.slot]?.[f.key]}
                        />
                      </label>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          ) : (
            <div className="insp-note">该分类暂时没有可编辑的样式字段。</div>
          )}

          <div className="insp-note">
            这里改的是样式条目「{current.name}」本身：所有引用它的组件会一起变化，可用 Ctrl+Z
            撤销；只想改当前这一个组件，请点「新建样式」另存一份。
          </div>
        </>
      )}

      {!current && (
        <div className="insp-note">
          当前组件没有绑定样式。点「新建样式」把现有外观存成语义化样式（默认命名「样式N」），之后可在同分类组件间复用。
        </div>
      )}

      {/* 表格：未绑定样式时仍可快捷切换内置主题；绑定后由样式表接管。 */}
      {model && !current && <LegacyTableThemes store={store} root={target} />}
      {model && current && (
        <div className="insp-note st-table-takeover">
          这张表格的外观由样式表「{current.name}」接管；内置表格主题已让位，解除绑定后可重新选择。
        </div>
      )}
    </div>
  );
}

function LegacyTableThemes({ store, root }: { store: EditorStore; root: SceneNode }): JSX.Element {
  const model = root.table!;
  const current = tableThemeById(model.themeId);
  return (
    <div className="st-legacy-table">
      <div className="st-legacy-title">内置表格主题（未绑定样式时的快捷选项）</div>
      <select
        className="sc-input"
        value={model.themeId}
        onChange={(e) => store.setTableTheme(root.id, e.target.value)}
        title={current.desc}
      >
        {TABLE_THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ------------------------------ 管理浮层 ------------------------------ */

export function StyleManager({ store }: { store: EditorStore }): JSX.Element {
  useStoreVersion(store);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'styles' | 'tokens'>('styles');

  return (
    <div className="sm-foot">
      <button
        type="button"
        className="btn sm-open"
        onClick={() => {
          if (open) store.endStylePreview();
          setOpen((v) => !v);
        }}
        title="管理样式表：按分类查看 / 重命名 / 复制 / 删除保护，以及平台样式模板与令牌"
      >
        <Icon name="settings" size={13} /> 管理样式
      </button>

      {open && (
        <div className="sm-pop">
          <div className="sm-head">
            <b>管理样式</b>
            <span className="sm-tabs">
              <button type="button" className={tab === 'styles' ? 'on' : ''} onClick={() => setTab('styles')}>
                组件样式
              </button>
              <button type="button" className={tab === 'tokens' ? 'on' : ''} onClick={() => setTab('tokens')}>
                平台 · 令牌
              </button>
            </span>
            <button
              type="button"
              className="sm-close"
              onClick={() => {
                store.endStylePreview();
                setOpen(false);
              }}
              title="关闭"
            >
              <Icon name="close" size={13} />
            </button>
          </div>
          <div className="sm-body">{tab === 'styles' ? <StyleLibrary store={store} /> : <TokenPanel store={store} />}</div>
        </div>
      )}
    </div>
  );
}

/** 样式库列表：按分类分组，支持重命名/分组标签、复制、删除保护、从当前组件新建。 */
function StyleLibrary({ store }: { store: EditorStore }): JSX.Element {
  const styles = store.componentStyles();
  const single = store.singleSelected();
  const currentId = single ? store.currentStyleId(single) : null;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [groupDraft, setGroupDraft] = useState('');
  const [confirmDel, setConfirmDel] = useState<{ id: string; name: string; refs: number } | null>(null);

  const startEdit = (id: string, name: string, group: string) => {
    setEditingId(id);
    setNameDraft(name);
    setGroupDraft(group);
  };

  const groups: Array<{ cat: string; list: typeof styles }> = [];
  for (const s of styles) {
    let g = groups.find((x) => x.cat === s.category);
    if (!g) {
      g = { cat: s.category, list: [] };
      groups.push(g);
    }
    g.list.push(s);
  }

  return (
    <div>
      <div className="sm-hint">
        单击样式名绑定到选中组件；样式按分类隔离，只出现在同类组件的下拉里。删除有引用的样式前会先询问如何处置引用组件。
      </div>

      {confirmDel && (
        <div className="sm-confirm">
          <div>
            「{confirmDel.name}」正被 <b>{confirmDel.refs}</b> 个组件引用。请选择处置方式：
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                store.deleteStyle(confirmDel.id, 'rebind');
                setConfirmDel(null);
              }}
            >
              改绑同类样式（推荐）
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                store.deleteStyle(confirmDel.id, 'unbind');
                setConfirmDel(null);
              }}
            >
              解除绑定，保留外观
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setConfirmDel(null)}>
              取消
            </button>
          </div>
        </div>
      )}

      <div className="sm-list">
        {groups.map((g) => (
          <div key={g.cat} className="sm-group-block">
            <div className="sm-sec-head">
              {categoryLabel(g.cat)}
              <span className="sm-count">{g.list.length}</span>
            </div>
            {g.list.map((s) => {
              const refs = store.styleRefCount(s.id);
              return editingId === s.id ? (
                <div className="sm-edit" key={s.id}>
                  <input
                    className="inp"
                    value={nameDraft}
                    autoFocus
                    placeholder="样式名，如 样式3 / 主按钮"
                    onChange={(e) => setNameDraft(e.target.value)}
                  />
                  <input
                    className="inp"
                    value={groupDraft}
                    placeholder="展示分组标签（可选），如 实心按钮"
                    onChange={(e) => setGroupDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        store.renameStyle(s.id, nameDraft, groupDraft);
                        setEditingId(null);
                      }
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                  />
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        store.renameStyle(s.id, nameDraft, groupDraft);
                        setEditingId(null);
                      }}
                    >
                      保存
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setEditingId(null)}>
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <div className={`sm-row${s.id === currentId ? ' on' : ''}`} key={s.id}>
                  <span className="sm-sw" style={{ background: styleSwatch(s) }} />
                  <button
                    type="button"
                    className="sm-name"
                    title={`${styleSummary(s)}\n单击绑定到选中组件`}
                    onClick={() => {
                      const sel = store.singleSelected();
                      if (!sel) {
                        store.showHint('先在画布或图层里选中一个组件，再点样式名绑定');
                        return;
                      }
                      store.bindStyle([sel.id], s.id);
                    }}
                  >
                    {s.name}
                  </button>
                  <span className="sm-group">{s.groupTag ?? (s.origin === 'template' ? '平台' : '本地')}</span>
                  <span className="sm-refs" title="引用组件数量">
                    {refs ? `${refs} 引用` : '—'}
                  </span>
                  <button
                    type="button"
                    className="sm-ico"
                    title="重命名 / 改分组标签"
                    onClick={() => startEdit(s.id, s.name, s.groupTag ?? '')}
                  >
                    <Icon name="text" size={11} />
                  </button>
                  <button
                    type="button"
                    className="sm-ico"
                    title="复制样式"
                    onClick={() => {
                      store.duplicateStyle(s.id);
                    }}
                  >
                    <Icon name="copy" size={11} />
                  </button>
                  <button
                    type="button"
                    className="sm-ico"
                    title="删除样式（有引用时先询问处置方式）"
                    onClick={() => {
                      const res = store.deleteStyle(s.id);
                      if (!res.ok && res.refs > 0) setConfirmDel({ id: s.id, name: s.name, refs: res.refs });
                    }}
                  >
                    <Icon name="trash" size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={!single}
          onClick={() => {
            store.createComponentStyleFromSelection();
            setEditingId(null);
          }}
          title={single ? '把当前组件的外观存成同分类的新样式并立刻切换过去' : '先选中一个组件'}
        >
          <Icon name="plus" size={12} /> 从当前组件新建
        </button>
      </div>
      <div className="sm-hint" style={{ marginTop: 6 }}>
        修改样式字段会联动全部引用组件；「新建样式」默认命名为该分类下一个「样式N」（如样式3），只作用于想独立的那个组件。
      </div>
    </div>
  );
}

/* ------------------------------ 令牌 · 平台模板 · 批量 ------------------------------ */

function TokenPanel({ store }: { store: EditorStore }): JSX.Element {
  const [scope, setScope] = useState<StyleScope>('doc');
  const [msg, setMsg] = useState('');
  const tokens = store.styleTokens();
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const [useFill, setUseFill] = useState(true);
  const [fill, setFill] = useState('#3E6BE0');
  const [useText, setUseText] = useState(false);
  const [textColor, setTextColor] = useState('#141A26');
  const [useRadius, setUseRadius] = useState(false);
  const [radius, setRadius] = useState(8);
  const [useShadow, setUseShadow] = useState(false);
  const [shadow, setShadow] = useState<ShadowKind>('sm');

  const components = Object.values(store.doc.nodes).filter((n) => n.isComponent || n.instanceOf);
  const [tableThemeId, setTableThemeId] = useState('table-system');
  const [packMsg, setPackMsg] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const tplRef = useRef<HTMLInputElement | null>(null);

  const applyToken = (token: StyleToken) => {
    const raw = drafts[token.id] ?? String(token.value);
    const next = token.kind === 'color' || token.kind === 'shadow' ? raw : Number(raw);
    if (typeof next === 'number' && !Number.isFinite(next)) {
      setMsg('请输入有效数字');
      return;
    }
    const count = store.setStyleToken(token.id, next, scope);
    setMsg(count > 0 ? `「${token.name}」已更新，影响 ${count} 个图层` : `「${token.name}」已保存，当前范围内没有节点使用旧值`);
    setDrafts((d) => ({ ...d, [token.id]: String(next) }));
  };

  const applyBatch = () => {
    const patch: StylePatch = {};
    if (useFill) patch.fill = fill;
    if (useText) patch.textColor = textColor;
    if (useRadius) patch.radius = radius;
    if (useShadow) patch.shadow = shadow;
    if (!Object.keys(patch).length) {
      setMsg('至少勾选一项要统一的样式');
      return;
    }
    const count = store.restyleComponents(patch, scope);
    setMsg(count > 0 ? `已统一 ${count} 个图层（${STYLE_SCOPE_LABEL[scope]}）` : '作用域内没有可调整的组件');
  };

  const kindLabel: Record<StyleToken['kind'], string> = {
    color: '颜色',
    fontSize: '字号',
    radius: '圆角',
    shadow: '阴影',
  };

  return (
    <div>
      <div className="sm-hint">
        改令牌会横扫范围内所有使用旧值的图层，并刷新样式表里引用 {'{令牌}'} 的样式；{components.length} 个组件/实例。
      </div>

      <div className="sm-scope">
        {(Object.keys(STYLE_SCOPE_LABEL) as StyleScope[]).map((s) => (
          <button
            key={s}
            type="button"
            className={`sm-chip-btn${scope === s ? ' on' : ''}`}
            onClick={() => setScope(s)}
            title={s === 'selection' ? '先选中一个组件/画板，再点应用' : undefined}
          >
            {STYLE_SCOPE_LABEL[s]}
          </button>
        ))}
      </div>

      <div className="sm-tokens">
        {tokens.map((t) => (
          <div className="sm-tok" key={t.id}>
            <span className="sc-chip">{kindLabel[t.kind]}</span>
            <span className="sm-tok-name" title={t.usage}>
              {t.name}
            </span>
            {t.kind === 'color' ? (
              <input
                type="color"
                className="sc-color"
                value={drafts[t.id] ?? String(t.value)}
                onChange={(e) => setDrafts((d) => ({ ...d, [t.id]: e.target.value }))}
              />
            ) : t.kind === 'shadow' ? (
              <select
                className="sc-input"
                value={drafts[t.id] ?? String(t.value)}
                onChange={(e) => setDrafts((d) => ({ ...d, [t.id]: e.target.value }))}
              >
                <option value="none">none</option>
                <option value="sm">sm</option>
                <option value="md">md</option>
                <option value="lg">lg</option>
              </select>
            ) : (
              <input
                className="sc-input"
                type="number"
                value={drafts[t.id] ?? String(t.value)}
                onChange={(e) => setDrafts((d) => ({ ...d, [t.id]: e.target.value }))}
              />
            )}
            <button type="button" className="btn btn-sm" onClick={() => applyToken(t)}>
              应用
            </button>
          </div>
        ))}
      </div>

      <div className="sm-sec-head">平台样式模板 .asr-style.json</div>
      <div className="sm-batch">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            const tpl = store.exportStyleTemplate();
            const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${tpl.name || 'platform'}.asr-style.json`;
            a.click();
            URL.revokeObjectURL(a.href);
            setPackMsg(
              `已导出平台样式模板「${tpl.name}」：${tpl.styles.length} 条样式、${Object.keys(tpl.tokens ?? {}).length} 个令牌（同平台其它 .as 可一键导入）`,
            );
          }}
          title="把当前样式表 + 令牌 + 平台信息打包，同平台后续原型导入即可复用整套样式"
        >
          导出平台样式模板
        </button>
        <button type="button" className="btn btn-sm" onClick={() => tplRef.current?.click()}>
          导入平台样式模板
        </button>
        <input
          ref={tplRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const raw = JSON.parse(await f.text());
              const r = store.applyStyleTemplate(raw);
              setPackMsg(
                r.ok
                  ? `已导入平台样式模板：新增 ${r.added} 条、更新 ${r.updated} 条（本地新建样式保持不变）`
                  : `导入失败：${r.error ?? '格式不正确'}`,
              );
            } catch {
              setPackMsg('导入失败：不是合法的 JSON 文件');
            }
          }}
        />
        {store.doc.platform && (
          <span className="sm-hint" style={{ margin: 0 }}>
            当前平台：{store.doc.platform.name} · 模板 v{store.doc.platform.templateVersion ?? '1.0'}
          </span>
        )}
      </div>

      <div className="sm-sec-head">表格主题 · 一次刷全表</div>
      <div className="sm-batch">
        <select
          className="sc-input"
          value={tableThemeId}
          onChange={(e) => setTableThemeId(e.target.value)}
          title="选一套表格主题，再点右侧按钮刷到当前范围内的全部表格"
        >
          {TABLE_THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            const r = store.applyTableThemeAll(tableThemeId, scope);
            setPackMsg(r.tables ? `已把「${tableThemeById(tableThemeId).name}」应用到 ${r.tables} 张表格` : '当前范围没有表格');
          }}
        >
          应用到{STYLE_SCOPE_LABEL[scope]}
        </button>
        <span className="sm-hint" style={{ margin: 0 }}>
          已绑定表格样式的表格不受内置主题批量替换影响
        </span>
      </div>

      <div className="sm-sec-head">主题包 .asr-theme.json</div>
      <div className="sm-batch">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            const pack = store.exportThemePack();
            const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${pack.name || 'theme'}.asr-theme.json`;
            a.click();
            URL.revokeObjectURL(a.href);
            setPackMsg(`已导出主题包「${pack.name}」：${Object.keys(pack.tokens).length} 个令牌`);
          }}
          title="把令牌 + 样式库 + 表格主题导出成一个文件，交给同事或客户"
        >
          导出主题包
        </button>
        <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>
          导入主题包
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const raw = JSON.parse(await f.text());
              const r = store.applyThemePack(raw);
              setPackMsg(
                r.ok
                  ? `已导入：${Object.keys((raw as { tokens?: object }).tokens ?? {}).length} 个令牌${r.tables ? `、${r.tables} 张表格` : ''}${r.warnings.length ? `（${r.warnings[0]}）` : ''}`
                  : `导入失败：${r.errors[0] ?? '格式不正确'}`,
              );
            } catch {
              setPackMsg('导入失败：不是合法的 JSON 文件');
            }
          }}
        />
      </div>
      {packMsg && <div className="sm-msg">{packMsg}</div>}

      <div className="sm-sec-head">统一组件样式（旧版快捷批量）</div>
      <div className="sm-batch">
        <label className="sc-check">
          <input type="checkbox" checked={useFill} onChange={(e) => setUseFill(e.target.checked)} /> 填充
        </label>
        <input type="color" className="sc-color" value={fill} onChange={(e) => setFill(e.target.value)} disabled={!useFill} />

        <label className="sc-check">
          <input type="checkbox" checked={useText} onChange={(e) => setUseText(e.target.checked)} /> 文字色
        </label>
        <input type="color" className="sc-color" value={textColor} onChange={(e) => setTextColor(e.target.value)} disabled={!useText} />

        <label className="sc-check">
          <input type="checkbox" checked={useRadius} onChange={(e) => setUseRadius(e.target.checked)} /> 圆角
        </label>
        <input
          className="sc-input"
          type="number"
          value={radius}
          onChange={(e) => setRadius(Number(e.target.value) || 0)}
          disabled={!useRadius}
        />

        <label className="sc-check">
          <input type="checkbox" checked={useShadow} onChange={(e) => setUseShadow(e.target.checked)} /> 阴影
        </label>
        <select className="sc-input" value={shadow} onChange={(e) => setShadow(e.target.value as ShadowKind)} disabled={!useShadow}>
          <option value="none">none</option>
          <option value="sm">sm</option>
          <option value="md">md</option>
          <option value="lg">lg</option>
        </select>

        <button type="button" className="btn btn-primary btn-sm" onClick={applyBatch}>
          应用到{STYLE_SCOPE_LABEL[scope]}
        </button>
      </div>
      {msg && <div className="sm-msg">{msg}</div>}
      <div className="sm-hint" style={{ marginTop: 6 }}>
        批量样式写入每个组件的内部形状与文字；实例上的改动自动记为覆盖，不破坏主组件。推荐优先改样式表条目，所有引用组件自动联动。
      </div>
    </div>
  );
}