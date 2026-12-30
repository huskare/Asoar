import { useEffect, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { frameOf, descendantsOf, pageOfFrame, topLevelSelection } from '../model/geometry';
import type { NodeId, Page, SceneNode } from '../model/types';
import { Icon, type IconName } from './Icon';
// 预设组件库：按常见组件分类（基础 / 信息录入 / 导航菜单 / 信息展示 / 移动模板）。
import { PRESETS, PRESET_CATEGORIES, type PresetCategory } from '../model/presets';
import { setDraggingPreset } from '../model/dragState';
import { PresetThumb } from './PresetThumb';
import { ContextMenu, SEP, type MenuItem } from './ContextMenu';
import { DataPanel } from './DataPanel';
import { activeStateOf, isPanel } from '../model/panel';
import { isFloat } from '../model/float';

const iconOf = (n: SceneNode): IconName => {
  switch (n.type) {
    case 'frame':
      return 'frame';
    case 'group':
      return 'group';
    case 'ellipse':
      return 'circle';
    case 'line':
      return 'line';
    case 'text':
      return 'text';
    case 'image':
      return 'image';
    default:
      return 'square';
  }
};


/** 当前页某画板内的全部后代（搜索用）。 */
const frameContentNodes = (store: EditorStore, frameId: NodeId): SceneNode[] => descendantsOf(store.doc, frameId);

/** 图层面板：页面栏 + 当前页的帧树；组件 Tab 提供组件库与插入实例。 */
export type PanelTab = 'layers' | 'components' | 'data';

export function LayersPanel({
  store,
  tab: tabProp,
  onTab,
}: {
  store: EditorStore;
  /** 第八轮：图标轨是页签的唯一入口时，左栏改为受控。 */
  tab?: PanelTab;
  onTab?: (t: PanelTab) => void;
}): JSX.Element {
  useStoreVersion(store);
  const [tabState, setTabState] = useState<PanelTab>('layers');
  const tab = tabProp ?? tabState;
  const setTab = (t: PanelTab) => {
    setTabState(t);
    onTab?.(t);
  };
  // 预设组件库的分类筛选：'all' 为全部，其余对应组件面板的分组。
  const [presetCat, setPresetCat] = useState<PresetCategory | 'all'>('all');
  // A1：40 项只在有缩略图时才谈得上「挑」，搜索让「按钮 / 卡片 / 列表」这类词能直达。
  const [presetQuery, setPresetQuery] = useState('');
  // A2：图层拖拽。drop 记录落点（行内上/中/下），只在有拖动时才有值。
  const [dragIds, setDragIds] = useState<NodeId[]>([]);
  const [drop, setDrop] = useState<{ id: NodeId; pos: 'before' | 'after' | 'into' } | null>(null);
  const layersRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Set<NodeId>>(new Set());
  // A5：区间选择的锚点（最后一次不按 Shift 点到的那一行）。
  const anchorRef = useRef<NodeId | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [editing, setEditing] = useState<NodeId | null>(null);
  const [draft, setDraft] = useState('');
  const [pageEditing, setPageEditing] = useState<string | null>(null);
  const [pageDraft, setPageDraft] = useState('');
  // A2：图层搜索 + 类型筛选。文档一旦超过 30 个对象，“滚着找”就会变成主要时间成本。
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'frame' | 'group' | 'text' | 'shape'>('all');
  const searching = query.trim().length > 0 || typeFilter !== 'all';
  const frames = store.pageFrames();
  const pages = store.doc.pages;
  const activePage = store.activePage();
  const components = store.components();
  // 当前进入的容器（隔离态）；提前取成局部变量，避免 JSX 里对索引访问反复判空。
  const isoNode = store.isolationRootId ? store.doc.nodes[store.isolationRootId] ?? null : null;
  // 第十七轮：隔离标签区分容器类型——浮窗容器 / 动态面板（进入的是当前状态）/ 组件 / 普通容器。
  const isoParent = isoNode?.parentId ? store.doc.nodes[isoNode.parentId] : null;
  const isoKind = !isoNode
    ? '容器'
    : isFloat(isoNode)
      ? '浮窗容器'
      : isoParent && isPanel(isoParent)
        ? '动态面板'
        : isoNode.isComponent
          ? '组件'
          : '容器';

  /**
   * 搜索命中集：只搜当前页（跨页搜会让人分不清命中在哪张画板上）。
   * 匹配范围包含名称与文本内容（例如找“立即转入”这个按钮），这比只匹配图层名有用得多。
   */
  const hitScan = (() => {
    if (!searching) return { total: 0, list: [] as Array<{ node: SceneNode; frame: SceneNode | null }> };
    const q = query.trim().toLowerCase();
    const typeOk = (n: SceneNode) => {
      if (typeFilter === 'all') return true;
      if (typeFilter === 'shape') return ['rect', 'ellipse', 'line', 'image'].includes(n.type);
      return n.type === typeFilter;
    };
    const out: Array<{ node: SceneNode; frame: SceneNode | null }> = [];
    for (const frame of frames) {
      if (typeOk(frame) && (!q || frame.name.toLowerCase().includes(q))) out.push({ node: frame, frame });
      for (const n of frameContentNodes(store, frame.id)) {
        if (!typeOk(n)) continue;
        if (q && !n.name.toLowerCase().includes(q) && !(n.text?.content ?? '').toLowerCase().includes(q)) continue;
        out.push({ node: n, frame });
      }
    }
    // 命中总数单独保留：超过 120 时要明说「仅显示前 120 条」，而不是悄悄截断。
    return { total: out.length, list: out.slice(0, 120) };
  })();
  const hits = hitScan.list;
  const hitTotal = hitScan.total;
  const [hitIdx, setHitIdx] = useState(0);
  useEffect(() => {
    setHitIdx(0);
  }, [query, typeFilter]);
  const hitActiveId = hits[hitIdx]?.node.id ?? null;

  useEffect(() => {
    if (!editing) return;
    const node = store.doc.nodes[editing];
    if (!node) setEditing(null);
  }, [editing, store]);

  const toggle = (id: NodeId) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  };

  const startRename = (n: SceneNode) => {
    setEditing(n.id);
    setDraft(n.name);
  };

  const commitRename = () => {
    if (editing) store.renameNode(editing, draft);
    setEditing(null);
  };

  const startRenamePage = (p: Page) => {
    setPageEditing(p.id);
    setPageDraft(p.name);
  };

  const commitRenamePage = () => {
    if (pageEditing) store.renamePage(pageEditing, pageDraft);
    setPageEditing(null);
  };

  /** A5：当前可见行的展开顺序（折叠的子树不计入），区间选择按这份顺序取段。 */
  const visibleOrder = (): NodeId[] => {
    const out: NodeId[] = [];
    const walk = (id: NodeId) => {
      const n = store.doc.nodes[id];
      if (!n) return;
      out.push(id);
      if (collapsed.has(id)) return;
      for (const cid of n.children ?? []) walk(cid);
    };
    for (const f of frames) walk(f.id);
    return out;
  };

  /** S4：图层树右键菜单。只列当前选区真正适用的命令，避免点下去没反应。 */
  const nodeMenu = (node: SceneNode): MenuItem[] => {
    const sel = store.selection;
    const single = store.singleSelected();
    const canComponent =
      node.type !== 'frame' && !node.isComponent && !node.instanceOf && !store.instanceRootOf(node.id);
    return [
      { label: '重命名', onSelect: () => startRename(node) },
      { label: '复制', shortcut: 'Ctrl+C', onSelect: () => store.copySelection() },
      { label: '复制名称', onSelect: () => store.copyNodeName(node.id) },
      { label: '复制文字', onSelect: () => store.copyNodeText(node.id) },
      { label: '粘贴', shortcut: 'Ctrl+V', disabled: !store.canPaste(), onSelect: () => store.paste() },
      { label: '重复', shortcut: 'Ctrl+D', onSelect: () => store.duplicateSelection() },
      SEP,
      { label: '创建组件', disabled: !canComponent, onSelect: () => store.createComponentFromSelection() },
      { label: '编组', shortcut: 'Ctrl+G', disabled: sel.length < 2, onSelect: () => store.groupSelection() },
      {
        label: '取消编组',
        shortcut: 'Ctrl+Shift+G',
        disabled: !single || single.type !== 'group',
        onSelect: () => store.ungroupSelection(),
      },
      {
        label: '创建动态面板',
        shortcut: 'Ctrl+Alt+P',
        disabled: sel.length === 0,
        onSelect: () => store.createPanelFromSelection(),
      },
      {
        label: '新增面板状态',
        disabled: !single || !isPanel(single),
        onSelect: () => single && store.addPanelState(single.id),
      },
      ...(node.parentId && isPanel(store.doc.nodes[node.parentId])
        ? [
            { label: '设为当前状态', onSelect: () => store.activatePanelState(node.id) },
            SEP,
          ]
        : []),
      SEP,
      { label: '置于顶层', shortcut: 'Ctrl+Shift+]', onSelect: () => store.reorderSelection('front') },
      { label: '置于底层', shortcut: 'Ctrl+Shift+[', onSelect: () => store.reorderSelection('back') },
      SEP,
      { label: node.visible ? '隐藏' : '显示', onSelect: () => store.toggleVisible(node.id) },
      { label: node.locked ? '解锁' : '锁定', onSelect: () => store.toggleLocked(node.id) },
      SEP,
      { label: '全选同级', onSelect: () => store.selectSiblings(node.id) },
      { label: '反向选择', onSelect: () => store.invertSelection() },
      SEP,
      { label: '删除', shortcut: 'Delete', danger: true, onSelect: () => store.deleteSelection() },
    ];
  };

  const row = (node: SceneNode, depth: number, isFrame = false) => {
    const active = store.selection.includes(node.id);
    const expandable = (node.children?.length ?? 0) > 0;
    const open = !collapsed.has(node.id);
    const panel = isPanel(node) ? node : null;
    const parentNode = node.parentId ? store.doc.nodes[node.parentId] : null;
    const isState = !!parentNode && isPanel(parentNode);
    const isActiveState = isState && parentNode ? activeStateOf(store.doc, parentNode)?.id === node.id : false;
    return (
      <div key={node.id}>
        <div
          className={`lay${active ? ' on' : ''}${isFrame ? ' frame' : ''}${panel ? ' panel-node' : ''}${
            isState ? ' state-node' : ''
          }${node.visible ? '' : ' hidden-node'}${
            dragIds.length && dragIds.includes(node.id) ? ' dragging' : ''
          }${drop && drop.id === node.id ? ` drop-${drop.pos}` : ''}`}
          style={{ paddingLeft: 8 + Math.min(3, depth) * 14 }}
          role="treeitem"
          aria-selected={active}
          tabIndex={0}
          aria-expanded={expandable ? open : undefined}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              store.setSelection([node.id]);
              anchorRef.current = node.id;
            }
          }}
          draggable={!node.locked && node.type !== 'frame'}
          onDragStart={(e) => {
            if (node.locked || node.type === 'frame') return;
            // 拖的若是多选中的一项，就整组一起走；否则只拖这一行。
            const ids = active && store.selection.length > 1 ? topLevelSelection(store.doc, store.selection) : [node.id];
            const movable = ids.filter((id) => store.doc.nodes[id]?.type !== 'frame');
            setDragIds(movable);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/asor-layer', movable.join(','));
            e.dataTransfer.setData('text/plain', node.name);
          }}
          onDragEnd={() => {
            setDragIds([]);
            setDrop(null);
          }}
          onDragOver={(e) => {
            if (!dragIds.length || dragIds.includes(node.id)) return;
            const r = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientY - r.top) / Math.max(1, r.height);
            const canInto = node.type === 'frame' || node.type === 'group';
            const pos: 'before' | 'after' | 'into' = canInto && ratio > 0.28 && ratio < 0.72 ? 'into' : ratio < 0.5 ? 'before' : 'after';
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDrop({ id: node.id, pos });
            // 拖到面板上下沿时自动滚动，长图层树里不用先松手再滚。
            const box = layersRef.current;
            if (box) {
              const br = box.getBoundingClientRect();
              if (e.clientY < br.top + 26) box.scrollTop -= 14;
              else if (e.clientY > br.bottom - 26) box.scrollTop += 14;
            }
          }}
          onDragLeave={() => setDrop((d) => (d && d.id === node.id ? null : d))}
          onDrop={(e) => {
            if (!dragIds.length) return;
            e.preventDefault();
            e.stopPropagation();
            const pos = drop && drop.id === node.id ? drop.pos : 'after';
            if (pos === 'into') {
              if (node.children) store.moveNodes(dragIds, node.id, null);
            } else {
              const parentId = node.parentId;
              if (parentId) {
                const siblings = store.doc.nodes[parentId]?.children ?? [];
                const idx = siblings.indexOf(node.id);
                const beforeId = pos === 'before' ? node.id : siblings[idx + 1] ?? null;
                store.moveNodes(dragIds, parentId, beforeId);
              }
            }
            setDragIds([]);
            setDrop(null);
          }}
          onClick={(e) => {
            // A5：Shift = 从锚点到这一行的区间选择；Ctrl/Cmd = 加减选；单击 = 单选并重置锚点。
            if (e.shiftKey && anchorRef.current && anchorRef.current !== node.id) {
              const order = visibleOrder();
              const a = order.indexOf(anchorRef.current);
              const b = order.indexOf(node.id);
              if (a >= 0 && b >= 0) {
                store.setSelection(order.slice(Math.min(a, b), Math.max(a, b) + 1));
                return;
              }
            }
            if (e.ctrlKey || e.metaKey) {
              store.toggleSelection(node.id);
              anchorRef.current = node.id;
              return;
            }
            store.setSelection([node.id]);
            anchorRef.current = node.id;
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!store.selection.includes(node.id)) store.setSelection([node.id]);
            if (!anchorRef.current) anchorRef.current = node.id;
            setMenu({ x: e.clientX, y: e.clientY, items: nodeMenu(node) });
          }}
          onDoubleClick={() => startRename(node)}
          title={node.name}
        >
          {expandable ? (
            <button
              type="button"
              className="mini"
              style={{ width: 14, height: 14, marginLeft: -2 }}
              aria-label={open ? '收起子图层' : '展开子图层'}
              aria-expanded={open}
              onClick={(e) => {
                e.stopPropagation();
                toggle(node.id);
              }}
            >
              <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />
            </button>
          ) : (
            <span style={{ width: 14 }} />
          )}
          <span className="ic">
            <Icon name={iconOf(node)} size={13} />
          </span>
          <span className="nm">
            {editing === node.id ? (
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitRename}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') setEditing(null);
                }}
              />
            ) : (
              node.name
            )}
          </span>
          {/* 组件/实例身份标记：主组件与实例在同一棵树里一眼可辨。 */}
          {node.isComponent && <span className="cmp-tag">组件</span>}
          {node.instanceOf && <span className="cmp-tag inst">实例</span>}
          {panel && <span className="cmp-tag panel">面板 {panel.panel?.states.length ?? 0}</span>}
          {isState && (
            <span
              className={`state-dot${isActiveState ? ' on' : ''}`}
              title={isActiveState ? '当前状态' : '设为当前状态'}
              onClick={(e) => {
                e.stopPropagation();
                store.activatePanelState(node.id);
              }}
            />
          )}
          {isFrame && store.doc.prototype.startFrameId === node.id && <span className="start-dot" title="起始帧" />}
          <span className="row-actions">
            <button
              type="button"
              className="mini"
              title="复制名称"
              aria-label="复制名称"
              onClick={(e) => {
                e.stopPropagation();
                store.copyNodeName(node.id);
              }}
            >
              <Icon name="copy" size={12} />
            </button>
            <button
              type="button"
              className="mini"
              title={node.locked ? '解锁' : '锁定'}
              aria-label={node.locked ? '解锁' : '锁定'}
              onClick={(e) => {
                e.stopPropagation();
                store.toggleLocked(node.id);
              }}
            >
              <Icon name={node.locked ? 'lock' : 'unlock'} size={12} />
            </button>
            <button
              type="button"
              className="mini"
              title={node.visible ? '隐藏' : '显示'}
              aria-label={node.visible ? '隐藏' : '显示'}
              onClick={(e) => {
                e.stopPropagation();
                store.toggleVisible(node.id);
              }}
            >
              <Icon name={node.visible ? 'eye' : 'eye-off'} size={12} />
            </button>
          </span>
        </div>
        {expandable && open && node.children?.map((id) => {
          const child = store.doc.nodes[id];
          return child ? row(child, depth + 1) : null;
        })}
      </div>
    );
  };

  return (
    <aside className="panel-l">
      <div className="panel-tabs">
        <button type="button" className={tab === 'layers' ? 'on' : ''} onClick={() => setTab('layers')}>
          图层
        </button>
        <button type="button" className={tab === 'components' ? 'on' : ''} onClick={() => setTab('components')}>
          组件 <span className="cmp-count">{components.length}</span>
        </button>
        {/* 第六轮 T2：数据是文档里的独立公民，给它一个固定页签。 */}
        <button type="button" className={tab === 'data' ? 'on' : ''} data-tab="data" onClick={() => setTab('data')}>
          数据 <span className="cmp-count">{store.datasets().length}</span>
        </button>
        <button type="button" disabled title="资源库属于 P1">
          资源 <span className="p1dot">P1</span>
        </button>
      </div>

      {tab === 'layers' ? (
        <>
          <div className="pages-head">
            <span>页面</span>
            <button type="button" className="mini" title="新建页面" aria-label="新建页面" onClick={() => store.addPage()}>
              <Icon name="plus" size={12} />
            </button>
          </div>
          <div className="pages-list">
            {pages.map((p) => (
              <div
                key={p.id}
                className={`page-row${p.id === activePage.id ? ' on' : ''}`}
                role="button"
                tabIndex={0}
                aria-current={p.id === activePage.id ? 'page' : undefined}
                onClick={() => store.setActivePage(p.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    store.setActivePage(p.id);
                  }
                }}
                onDoubleClick={() => startRenamePage(p)}
                title="单击切换页面 · 双击重命名"
              >
                {pageEditing === p.id ? (
                  <input
                    autoFocus
                    className="pg-input"
                    value={pageDraft}
                    onChange={(e) => setPageDraft(e.target.value)}
                    onBlur={commitRenamePage}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRenamePage();
                      if (e.key === 'Escape') setPageEditing(null);
                    }}
                  />
                ) : (
                  <>
                    <span className="pg-name">{p.name}</span>
                    <span className="pg-count">{p.frameIds.length}</span>
                    <span className="pg-actions">
                      <button
                        type="button"
                        className="mini"
                        title="上移页面"
                        aria-label="上移页面"
                        disabled={pages[0]?.id === p.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          store.movePage(p.id, -1);
                        }}
                      >
                        <Icon name="arrow-up" size={10} />
                      </button>
                      <button
                        type="button"
                        className="mini"
                        title="下移页面"
                        aria-label="下移页面"
                        disabled={pages[pages.length - 1]?.id === p.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          store.movePage(p.id, 1);
                        }}
                      >
                        <Icon name="arrow-down" size={10} />
                      </button>
                      <button
                        type="button"
                        className="mini"
                        title={pages.length <= 1 ? '至少保留一个页面' : '删除页面（可撤销）'}
                        aria-label="删除页面"
                        disabled={pages.length <= 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          store.deletePage(p.id);
                        }}
                      >
                        <Icon name="trash" size={10} />
                      </button>
                    </span>
                  </>
                )}
              </div>
            ))}
          </div>

          {/* A2：图层搜索 —— 名称 / 文本内容模糊匹配 + 类型筛选，回车定位到首个命中 */}
          <div className="lay-search" data-layer-search="1">
            <div className="ls-box">
              <Icon name="search" size={11} />
              <input
                value={query}
                placeholder="搜索图层 / 文案"
                aria-label="搜索图层 / 文案"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setQuery('');
                    setTypeFilter('all');
                  }
                  // ↑ / ↓ 在命中列表里移动并同步选中；Enter 定位到当前命中。
                  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length > 0) {
                    e.preventDefault();
                    const next = (hitIdx + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
                    setHitIdx(next);
                    store.setSelection([hits[next].node.id]);
                  }
                  if (e.key === 'Enter' && hits.length > 0) {
                    const hit = hits[hitIdx] ?? hits[0];
                    store.setSelection([hit.node.id]);
                    store.focusNode(hit.node.id);
                  }
                }}
              />
              {(query || typeFilter !== 'all') && (
                <button
                  type="button"
                  className="mini"
                  title="清空搜索"
                  aria-label="清空搜索"
                  onClick={() => {
                    setQuery('');
                    setTypeFilter('all');
                  }}
                >
                  <Icon name="close" size={10} />
                </button>
              )}
            </div>
            <div className="ls-types">
              {(
                [
                  ['all', '全部'],
                  ['frame', '画板'],
                  ['group', '组'],
                  ['text', '文本'],
                  ['shape', '形状'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`ls-type${typeFilter === id ? ' on' : ''}`}
                  data-layer-type={id}
                  onClick={() => setTypeFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 容器内部编辑态：给出明确身份与退出入口，避免用户忘记自己“在浮窗 / 动态面板 / 组件里面” */}
          {isoNode && (
            <div className="iso-bar">
              <span className="iso-tag">{isoKind}内部</span>
              <span className="iso-name" title={isoNode.name}>
                {isoNode.name}
              </span>
              <button type="button" className="mini" title={`退出${isoKind}（Esc）`} onClick={() => store.exitIsolation()}>
                Esc 退出
              </button>
            </div>
          )}

          <div className="layers" ref={layersRef}>
            {searching ? (
              <div className="lay-hits" data-layer-hits="1">
                <div className="page-grp">
                  <Icon name="search" size={11} /> 命中 {hitTotal} 个
                  {hitTotal > hits.length ? `（仅显示前 ${hits.length} 条）` : ''} · ↑↓ 选择 / 回车定位
                </div>
                {hits.length === 0 ? (
                  <div className="prop-empty" style={{ padding: '10px' }}>
                    没有匹配的图层。换个关键词，或把类型切回「全部」。
                  </div>
                ) : (
                  hits.map(({ node, frame }) => (
                    <div
                      key={node.id}
                      className={`lay hit${store.selection.includes(node.id) || node.id === hitActiveId ? ' on' : ''}`}
                      onClick={() => store.setSelection([node.id])}
                      onDoubleClick={() => store.focusNode(node.id)}
                      title={`${frame?.name ?? ''} / ${node.name}（双击定位）`}
                    >
                      <span className="ic">
                        <Icon name={iconOf(node)} size={13} />
                      </span>
                      <span className="nm">{node.name}</span>
                      <span className="hit-path">{frame?.name ?? ''}</span>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <>
                <div className="page-grp">
                  <Icon name="chevron-down" size={11} /> {activePage.name} · {frames.length} 个画板
                </div>
                {frames.length === 0 ? (
              <div className="prop-empty" style={{ padding: '14px 10px' }}>
                这一页还没有画板。按 <b>F</b> 后拖拽，或点下方按钮添加一个 390×844 画板。
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ marginTop: 10 }}
                  onClick={() =>
                    store.run('新建帧', () => {
                      const vp = store.viewport;
                      store.addFrame({ x: vp.x + 120 / vp.zoom, y: vp.y + 120 / vp.zoom, w: 390, h: 844 });
                    })
                  }
                >
                  <Icon name="plus" size={12} /> 添加画板
                </button>
              </div>
            ) : (
              frames.map((f) => row(f, 0, true))
                )}
              </>
            )}
          </div>
        </>
      ) : tab === 'components' ? (
        <div className="components">
          {/* 预设组件库：与组件面板同分组，点击任意一行即可插入当前画板 */}
          <div className="page-grp">
            <Icon name="grid" size={11} /> 预设组件 · {PRESETS.length} 个
          </div>
          <div className="preset-cats">
            <button
              type="button"
              className={`preset-cat${presetCat === 'all' ? ' on' : ''}`}
              onClick={() => setPresetCat('all')}
            >
              全部
            </button>
            {PRESET_CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`preset-cat${presetCat === c.id ? ' on' : ''}`}
                onClick={() => setPresetCat(c.id)}
              >
                {c.name}
              </button>
            ))}
          </div>
          <div className="preset-search">
            <input
              className="inp"
              data-preset-search="1"
              placeholder="搜索组件名称"
              aria-label="搜索组件名称"
              value={presetQuery}
              onChange={(e) => setPresetQuery(e.target.value)}
            />
            {presetQuery && (
              <button type="button" className="mini" onClick={() => setPresetQuery('')} title="清空" aria-label="清空组件搜索">
                <Icon name="close" size={11} />
              </button>
            )}
          </div>
          {(() => {
            const q = presetQuery.trim().toLowerCase();
            const list = PRESETS.filter(
              (p) =>
                (presetCat === 'all' || p.category === presetCat) &&
                (!q || p.name.toLowerCase().includes(q)),
            );
            if (!list.length) {
              return <div className="prop-empty" style={{ padding: '14px 8px' }} data-preset-empty="1">没有匹配的组件，换个关键词试试。</div>;
            }
            return (
              <div className="preset-grid" data-preset-grid="1">
                {list.map((p) => (
                  <div
                    key={p.id}
                    className="preset-card"
                    data-preset-id={p.id}
                    draggable
                    title={`${p.name} · ${p.w} × ${p.h}｜点击插入到当前画板，拖到画布放到指定位置`}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/asor-preset', p.id);
                      e.dataTransfer.effectAllowed = 'copy';
                      // S2：dragover 阶段读不到 dataTransfer 内容，靠这个会话变量驱动落点预览。
                      setDraggingPreset(p.id);
                    }}
                    onDragEnd={() => setDraggingPreset(null)}
                    onClick={() => store.insertPreset(p)}
                  >
                    <PresetThumb preset={p} />
                    <span className="pc-name">{p.name}</span>
                    <span className="pc-size">
                      {p.w} × {p.h}
                    </span>
                  </div>
                ))}
              </div>
            );
          })()}

          <div className="page-grp" style={{ marginTop: 12 }}>
            <Icon name="group" size={11} /> 我的主组件 · {components.length} 个
          </div>
          {components.length === 0 ? (
            <div className="prop-empty" style={{ padding: '14px 10px' }}>
              还没有主组件。选中一个画板或图层，在右侧属性面板点「创建组件」，之后就能在这里重复使用。
            </div>
          ) : (
            components.map((c) => {
              const frame = frameOf(store.doc, c.id);
              const page = frame ? pageOfFrame(store.doc, frame.id) : null;
              return (
                <div
                  key={c.id}
                  className="comp-row"
                  onClick={() => store.focusNode(c.id)}
                  title={`主组件：${c.name}`}
                >
                  <span className="comp-ic">
                    <Icon name="group" size={13} />
                  </span>
                  <span className="comp-meta">
                    <b>{c.name}</b>
                    <small>
                      {page?.name ?? '—'} · {store.instanceCount(c.id)} 个实例
                    </small>
                  </span>
                  <button
                    type="button"
                    className="mini"
                    title="在当前画板插入实例"
                    aria-label="在当前画板插入实例"
                    onClick={(e) => {
                      e.stopPropagation();
                      store.insertInstance(c.id);
                    }}
                  >
                    <Icon name="plus" size={12} />
                  </button>
                </div>
              );
            })
          )}
          <div className="insp-note" style={{ padding: '10px 8px' }}>
            实例是主组件的镜像：修改主组件会同步所有实例；实例内改动会记为覆盖，可随时重置或脱离。
          </div>
        </div>
      ) : (
        <DataPanel store={store} />
      )}

      <div className="layers-foot">
        <Icon name="layers" size={12} />
        <span>{Object.keys(store.doc.nodes).length} 个对象</span>
        <span style={{ marginLeft: 'auto' }}>{pages.length} 页 · {store.doc.prototype.links.length} 连线</span>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} testId="layers" />}
    </aside>
  );
}
