import { useEffect, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import {
  STYLE_SCOPE_LABEL,
  styleSummary,
  styleSwatch,
  type StylePatch,
  type StyleScope,
  type StyleToken,
} from '../model/styles';
import type { SceneNode, ShadowKind } from '../model/types';
import { TABLE_THEMES, tableThemeById, themeSwatches } from '../model/tableThemes';
import { Icon } from './Icon';

/**
 * 样式入口（方案 A：右侧属性面板）
 *
 * 结构上分两块，刻意放在同一份文件里，避免“套用”和“管理”两套逻辑走散：
 * 1. StyleRow   —— 选中对象后右栏顶部的一行：显示当前样式名，点开列表悬停预览、单击替换；
 * 2. StyleManager —— 右栏底部常驻的「管理样式」浮层：样式库的增删改分组 + 令牌与批量统一。
 *
 * 数据与动作全部落在 store 上（componentStyles / applyComponentStyle / previewComponentStyle /
 * setStyleToken / restyleComponents），UI 只负责摆放，不自己算颜色或补丁。
 */

/* ------------------------------ 样式行 ------------------------------ */

export function StyleRow({ store, node }: { store: EditorStore; node: SceneNode }): JSX.Element {
  useStoreVersion(store);
  const [open, setOpen] = useState(false);
  const styles = store.componentStyles();
  const currentId = store.currentStyleId(node);
  const current = styles.find((s) => s.id === currentId);
  // 第五轮 T0：表格上不再出现按钮类命名样式。
  // 扁平补丁刷整棵子树会把表头/行/分割线刷成一个色，所以这里按组件类型分流：
  // 表格（含表格内部图层）只列「表格主题」，条目走 setTableTheme，按角色写字段。
  const tableRoot = store.tableRootOf(node.id);

  // 组件被换掉 / 面板被卸载（切到原型模式等）时，必须收掉悬停预览，
  // 否则画布会停在“预览色”上，而历史里并没有这次改动。
  useEffect(() => () => store.endStylePreview(), [store, node.id]);
  // 切换选中对象时收起下拉：新对象的列表还开着会让人误以为样式没换。
  useEffect(() => setOpen(false), [node.id]);

  if (tableRoot?.table) return <TableThemeRow store={store} root={tableRoot} />;

  return (
    <div className="prop-sec style-sec">
      <h4>
        样式
        <span className="badge" style={{ marginLeft: 'auto', background: 'var(--surface)', color: 'var(--txt2)' }}>
          整组
        </span>
      </h4>

      <button
        type="button"
        className="style-line"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={current ? styleSummary(current) : '当前组件没有套用样式'}
      >
        <span className="style-line-sw" style={{ background: current ? styleSwatch(current) : 'transparent' }} />
        <span className="style-line-name">{current ? current.name : '未套用样式'}</span>
        <Icon name="chevron-down" size={12} />
      </button>

      {open && (
        <div className="style-pop" role="listbox">
          {styles.map((s) => (
            <button
              key={s.id}
              type="button"
              role="option"
              aria-selected={s.id === currentId}
              className={`style-item${s.id === currentId ? ' on' : ''}`}
              title={styleSummary(s)}
              onMouseEnter={() => store.previewComponentStyle(s.id)}
              onMouseLeave={() => store.endStylePreview()}
              onFocus={() => store.previewComponentStyle(s.id)}
              onBlur={() => store.endStylePreview()}
              onClick={() => {
                store.endStylePreview();
                store.applyComponentStyle(s.id);
                setOpen(false);
              }}
            >
              <span className="style-item-sw" style={{ background: styleSwatch(s) }} />
              <span className="style-item-name">{s.name}</span>
              {s.group && <span className="style-item-group">{s.group}</span>}
              {s.id === currentId && <Icon name="check" size={12} />}
            </button>
          ))}
          <div className="style-pop-foot">悬停预览，单击替换；增删改在右栏底部「管理样式」</div>
        </div>
      )}

      {!current && (
        <div className="insp-note">套用样式后这里会显示样式名；手动改填充/圆角/文字色会自动变为“未套用”。</div>
      )}
    </div>
  );
}

/* ------------------------------ 表格主题行（T0 分流） ------------------------------ */

/**
 * 表格的「样式」行：不再有按钮样式，只有 8 套表格主题。
 *
 * 为什么不在原列表里过滤掉 5 条按钮就够了：表格用户要的是「换一套观感」，
 * 而不是「套一个按钮补丁」；把主题直接摆在这一行，等于把“唯一正确的下一步”放在手边。
 */
function TableThemeRow({ store, root }: { store: EditorStore; root: SceneNode }): JSX.Element {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [root.id]);
  const model = root.table!;
  const current = tableThemeById(model.themeId);

  return (
    <div className="prop-sec style-sec" data-table-style="1">
      <h4>
        样式
        <span className="badge" style={{ marginLeft: 'auto', background: 'var(--surface)', color: 'var(--txt2)' }}>
          表格主题
        </span>
      </h4>
      <button type="button" className="style-line" aria-expanded={open} onClick={() => setOpen((v) => !v)} title={current.desc}>
        <span className="style-line-sw" style={{ background: themeSwatches(current).header }} />
        <span className="style-line-name">{current.name}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      {open && (
        <div className="style-pop" role="listbox">
          {TABLE_THEMES.map((t) => {
            const sw = themeSwatches(t);
            return (
              <button
                key={t.id}
                type="button"
                role="option"
                aria-selected={t.id === model.themeId}
                className={`style-item${t.id === model.themeId ? ' on' : ''}`}
                title={t.desc}
                onClick={() => {
                  store.setTableTheme(root.id, t.id);
                  setOpen(false);
                }}
              >
                <span className="style-item-sw tbl-swatch3">
                  <i style={{ background: sw.surface }} />
                  <i style={{ background: sw.header }} />
                  <i style={{ background: sw.line }} />
                </span>
                <span className="style-item-name">{t.name}</span>
                <span className="style-item-group">表格</span>
                {t.id === model.themeId && <Icon name="check" size={12} />}
              </button>
            );
          })}
          <div className="style-pop-foot">表格主题按角色换外观，不会改文案；按钮类样式已在表格上禁用</div>
        </div>
      )}
      <div className="insp-note">切主题只改表头/行/分割线的颜色与字号，单元格文字原样保留。</div>
    </div>
  );
}

/* ------------------------------ 管理浮层 ------------------------------ */

/** 右栏底部常驻入口 + 浮层（组件样式库 / 令牌与批量统一）。 */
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
        title="管理样式：新建 / 复制 / 重命名 / 删除 / 分组，以及令牌与批量统一"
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
                令牌 · 批量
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

/** 样式库列表：套用（点名字）、重命名/分组、复制、删除、从当前组件新建。 */
function StyleLibrary({ store }: { store: EditorStore }): JSX.Element {
  const styles = store.componentStyles();
  const single = store.singleSelected();
  const currentId = single ? store.currentStyleId(single) : null;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [groupDraft, setGroupDraft] = useState('');

  const startEdit = (id: string, name: string, group: string) => {
    setEditingId(id);
    setNameDraft(name);
    setGroupDraft(group);
  };

  return (
    <div>
      <div className="sm-hint">单击样式名套用到选中组件；同一份库同时供「样式行」下拉使用。</div>
      <div className="sm-list">
        {styles.map((s) =>
          editingId === s.id ? (
            <div className="sm-edit" key={s.id}>
              <input
                className="inp"
                value={nameDraft}
                autoFocus
                placeholder="样式名，如 Primary / 主按钮"
                onChange={(e) => setNameDraft(e.target.value)}
              />
              <input
                className="inp"
                value={groupDraft}
                placeholder="分组，如 按钮"
                onChange={(e) => setGroupDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    store.renameComponentStyle(s.id, nameDraft, groupDraft);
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
                    store.renameComponentStyle(s.id, nameDraft, groupDraft);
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
                title={`${styleSummary(s)}\n单击套用`}
                onClick={() => {
                  if (!store.singleSelected()) {
                    store.showHint('先在画布或图层里选中一个组件，再点样式名套用');
                    return;
                  }
                  store.applyComponentStyle(s.id);
                }}
              >
                {s.name}
              </button>
              <span className="sm-group">{s.group}</span>
              <button
                type="button"
                className="sm-ico"
                title="重命名 / 改分组"
                onClick={() => startEdit(s.id, s.name, s.group)}
              >
                <Icon name="text" size={11} />
              </button>
              <button
                type="button"
                className="sm-ico"
                title="复制样式"
                onClick={() => {
                  store.duplicateComponentStyle(s.id);
                  store.showHint(`已复制「${s.name}」`);
                }}
              >
                <Icon name="copy" size={11} />
              </button>
              <button
                type="button"
                className="sm-ico"
                title={styles.length <= 1 ? '至少保留一个样式' : '删除样式'}
                disabled={styles.length <= 1}
                onClick={() => {
                  store.deleteComponentStyle(s.id);
                  store.showHint(`已删除「${s.name}」（组件外观不变）`);
                }}
              >
                <Icon name="trash" size={11} />
              </button>
            </div>
          ),
        )}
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
          title={single ? '把当前组件的外观存成可复用样式' : '先选中一个组件'}
        >
          <Icon name="plus" size={12} /> 从当前组件新建
        </button>
      </div>
      <div className="sm-hint" style={{ marginTop: 6 }}>
        新建/改名后右栏「样式」行与下拉会立即刷新；删除只摘掉样式与归属标记，不会改画布。
      </div>
    </div>
  );
}

/* ------------------------------ 令牌与批量 ------------------------------ */

/**
 * 令牌与批量统一：从原「样式管理控制中心」弹窗平移过来的能力，逻辑一字未改，
 * 仍然调用 store.setStyleToken / store.restyleComponents —— 不新增第二套实现。
 */
function TokenPanel({ store }: { store: EditorStore }): JSX.Element {
  const [scope, setScope] = useState<StyleScope>('doc');
  const [msg, setMsg] = useState('');
  const tokens = store.styleTokens();
  // 输入草稿：只有点「应用」才真正写入文档，避免拖动取色器产生几十条历史记录。
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  // 批量样式表单：勾选哪些字段才写入 patch，避免“只想改圆角却把颜色也覆盖了”。
  const [useFill, setUseFill] = useState(true);
  const [fill, setFill] = useState('#3E6BE0');
  const [useText, setUseText] = useState(false);
  const [textColor, setTextColor] = useState('#141A26');
  const [useRadius, setUseRadius] = useState(false);
  const [radius, setRadius] = useState(8);
  const [useShadow, setUseShadow] = useState(false);
  const [shadow, setShadow] = useState<ShadowKind>('sm');

  const components = Object.values(store.doc.nodes).filter((n) => n.isComponent || n.instanceOf);
  // P0 T1/T3：表格主题一次刷全表 + 主题包导入导出。
  const [tableThemeId, setTableThemeId] = useState('table-system');
  const [packMsg, setPackMsg] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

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
        改令牌会横扫范围内所有使用旧值的图层，并同步改写样式库里的同值样式；{components.length} 个组件/实例。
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
          「系统主题」的颜色全部读上方表格令牌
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

      <div className="sm-sec-head">统一组件样式</div>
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
        批量样式写入每个组件的内部形状与文字；实例上的改动自动记为覆盖，不破坏主组件。
      </div>
    </div>
  );
}
