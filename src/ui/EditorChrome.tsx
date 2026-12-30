import { useEffect, useState } from 'react';
import type { EditorStore, Tool } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { Icon, type IconName } from './Icon';
import { clockTime } from './format';

/**
 * 第八轮（C 工作台）：窗口第一行 = 40px 自绘标题栏。
 * 系统标题栏已由 electron/main.ts 的 frame:false 去掉，右边 138px 留给
 * 原生窗口控件（titleBarOverlay），所以这里只放文档、保存态与真实动作。
 */
export function TopBar({
  store,
  onBack,
  onPreview,
  onExport,
  onShowHint,
  onSave,
  onSaveAs,
  onAi,
}: {
  store: EditorStore;
  onBack: () => void;
  onPreview: () => void;
  onExport: () => void;
  onShowHint: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  /** 第二十四轮：开关右栏「✦ AI」页签。 */
  onAi: () => void;
}): JSX.Element {
  useStoreVersion(store);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(store.doc.name);
  const fileName = store.filePath ? store.filePath.split(/[\\/]/).pop() || store.doc.name : store.doc.name;

  useEffect(() => setDraft(store.doc.name), [store.doc.name]);

  const commitName = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== store.doc.name) store.setDocName(draft);
    else setDraft(store.doc.name);
  };

  return (
    <header className="ed-top">
      <button type="button" className="icon-btn" onClick={onBack} title="返回工作区（自动保存）">
        <Icon name="arrow-left" size={15} />
      </button>
      <div className="file-name">
        {editing ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitName();
              if (e.key === 'Escape') {
                setDraft(store.doc.name);
                setEditing(false);
              }
            }}
          />
        ) : (
          <span
            className="nm"
            role="button"
            tabIndex={0}
            onClick={() => setEditing(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setEditing(true);
              }
            }}
            title="点击重命名文档（Enter / 空格）"
          >
            {store.doc.name}
          </span>
        )}
        <span className={`save-state${store.fileDirty ? ' saving' : ''}${store.storageError ? ' failed' : ''}`}>
          {store.storageError
            ? '本地草稿写入失败 · 请保存到 .as 文件'
            : store.fileDirty
              ? '未保存到文件'
              : store.filePath
                ? store.savedAt > 0
                  ? `${fileName} · 已保存 ${clockTime(store.savedAt)}`
                  : `${fileName} · 已打开（与磁盘一致）`
                : '仅本地草稿'}
        </span>
      </div>

      <div className="ed-top-right">
        <button
          type="button"
          className="icon-btn"
          disabled={!store.canUndo()}
          onClick={() => store.undo()}
          title={store.canUndo() ? `撤销：${store.undoLabel()}` : '撤销'}
        >
          <Icon name="undo" size={15} />
        </button>
        <button type="button" className="icon-btn" disabled={!store.canRedo()} onClick={() => store.redo()} title="重做">
          <Icon name="redo" size={15} />
        </button>
        <span className="divider" />
        <button
          type="button"
          className={`tb-ai${store.aiPanelOpen ? ' on' : ''}`}
          data-ai-toggle="1"
          onClick={onAi}
          title="AI 助手：选中对象 / 框选区域，让 AI 改表格、按钮、文字（Ctrl+K）"
        >
          <em className="ai-glint">✦</em> AI
        </button>
        <span className="divider" />
        <button type="button" className="tb-help" title="显示快捷键提示（?）" onClick={onShowHint}>
          ?
        </button>
        <button type="button" className="btn" onClick={onSave} title="保存工程（Ctrl+S）">
          <Icon name="download" size={13} /> 保存
        </button>
        <button type="button" className="icon-btn" onClick={onSaveAs} title="另存为（Ctrl+Shift+S）">
          <Icon name="folder" size={15} />
        </button>
        <button type="button" className="btn" onClick={onPreview}>
          <Icon name="play" size={13} /> 预览
        </button>
        <button type="button" className="btn btn-primary" onClick={onExport}>
          <Icon name="export" size={14} /> 导出 HTML
        </button>
      </div>
    </header>
  );
}

const TOOLS: Array<{ id: Tool; icon: IconName; label: string; key: string }> = [
  { id: 'select', icon: 'cursor', label: '选择', key: 'V' },
  { id: 'frame', icon: 'frame', label: '帧', key: 'F' },
  { id: 'rect', icon: 'square', label: '矩形', key: 'R' },
  { id: 'ellipse', icon: 'circle', label: '椭圆', key: 'O' },
  { id: 'line', icon: 'line', label: '折线', key: 'L' },
  { id: 'text', icon: 'text', label: '文本', key: 'T' },
  { id: 'hand', icon: 'hand', label: '抓手', key: 'H' },
  // 第二十四轮：AI 框选——拖一个虚线框，把区域内的对象交给 AI 面板改。
  { id: 'ai-region', icon: 'star', label: 'AI 框选', key: 'A' },
];

export function ToolPill({ store }: { store: EditorStore }): JSX.Element {
  useStoreVersion(store);
  const tools = store.mode === 'prototype' ? TOOLS.filter((t) => t.id === 'select' || t.id === 'hand') : TOOLS;
  return (
    <div className="tool-pill" onPointerDown={(e) => e.stopPropagation()}>
      {tools.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`t${store.tool === t.id ? ' sel' : ''}`}
          title={`${t.label}（${t.key}）`}
          onClick={() => store.setTool(t.id)}
        >
          <Icon name={t.icon} size={17} />
        </button>
      ))}
    </div>
  );
}

/**
 * 画布顶部浮动工具坞：模式分段 + 工具胶囊。
 * 原 56px 顶栏里的工具整行搬到这里，画布净高从 818px 回到 858px。
 */
export function FloatDock({ store }: { store: EditorStore }): JSX.Element {
  useStoreVersion(store);
  return (
    <div className="float-dock" onPointerDown={(e) => e.stopPropagation()}>
      <div className="mode-dock">
        <div className="mode-tabs">
          <button type="button" className={store.mode === 'design' ? 'on' : ''} onClick={() => store.setMode('design')}>
            设计
          </button>
          <button type="button" className={store.mode === 'prototype' ? 'on' : ''} onClick={() => store.setMode('prototype')}>
            原型
          </button>
        </div>
        <span className="dock-sep" />
        <ToolPill store={store} />
      </div>
    </div>
  );
}

export function StatusBar({ store }: { store: EditorStore }): JSX.Element {
  useStoreVersion(store);
  const frames = store.pageFrames();
  const page = store.activePage();
  const frame = store.activeFrame();
  const selected = store.singleSelected();
  const loose = store.looseRoots();
  const total = Object.keys(store.doc.nodes).length;
  const selText =
    store.selection.length === 0
      ? '未选择'
      : store.selection.length === 1
        ? `选中 ${selected?.name ?? '1 个对象'}`
        : `选中 ${store.selection.length} 个对象`;
  return (
    <footer className="ed-status" data-status-groups="3">
      <span className="st-grp">
        {page.name} · 画板 {frames.length} · {selText}
      </span>
      <span className="st-grp">
        {frame ? `${frame.name} · ${frame.w} × ${frame.h}` : '空白画布'}
        {loose.length > 0 && (
          <button type="button" className="st-loose" data-loose-count={loose.length} onClick={() => store.gatherLoose()}>
            {loose.length} 个对象在画板外 · 收拢
          </button>
        )}
      </span>
      <span className="st-grp st-right mono">
        {total} 个对象 · 网格 24px
        {store.gridVisible ? '' : '（已隐藏）'}
        {/* 第二十五轮 R10：画布上把滚动帧 / 滚动容器展开看全（仅视图）。 */}
        <button
          type="button"
          className={`st-tool${store.unfoldScroll ? ' on' : ''}`}
          data-unfold-scroll="1"
          aria-pressed={store.unfoldScroll}
          onClick={() => store.toggleUnfoldScroll()}
          title="画布上展开滚动区：滚动帧 / 滚动容器不再被裁掉，能看到溢出的内容（仅视图，不改文档）"
        >
          {store.unfoldScroll ? '滚动区：已展开' : '展开滚动区'}
        </button>
        {/* 第二十五轮 R13：隐藏层幽灵显示（仅视图）。 */}
        <button
          type="button"
          className={`st-tool${store.ghostHidden ? ' on' : ''}`}
          data-ghost-hidden="1"
          aria-pressed={store.ghostHidden}
          onClick={() => store.toggleGhostHidden()}
          title="把隐藏层用 35% 透明 + 虚线框画在画布上（仅视图，不改文档）"
        >
          {store.ghostHidden ? '隐藏层：已显形' : '显示隐藏层'}
        </button>
        {/* 第二十五轮：整理与体检（悬空引用 / 伪母版 / 重名 / 近似色 / 孤儿数据集）。 */}
        <button
          type="button"
          className="st-tool"
          data-tidy-open="1"
          onClick={() => window.dispatchEvent(new CustomEvent('asoar:open-tidy'))}
          title="整理与体检：悬空引用、伪母版、重名图层、近似色、孤儿数据集"
        >
          整理与体检
        </button>
      </span>
    </footer>
  );
}
