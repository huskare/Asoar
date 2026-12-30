import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import type { TemplateKind } from '../model/types';
import { CanvasView } from '../canvas/CanvasView';
import { StatusBar, TopBar, FloatDock } from './EditorChrome';
import { LayersPanel, type PanelTab } from './LayersPanel';
import { Rail, type RailKey } from './Shell';
import { Inspector } from './Inspector';
import { ExportDialog } from './ExportDialog';
import { TidyDialog } from './TidyDialog';
import { PreviewModal } from './PreviewModal';
import { TextEditor } from './TextEditor';
import { ToastStack, useToasts } from './common';
import { ShortcutsDialog } from './ShortcutsDialog';
import { NewDocDialog } from './NewDocDialog';
import { SettingsDialog } from './SettingsDialog';
import { useEditorShortcuts } from './shortcuts';
import { loadSettings } from '../model/settings';
import { useStoreVersion } from '../model/useStore';
import { exportHtml, runGate } from '../export/exporter';
// 预设组件清单仅用于自动化验证读取（面板自己也会 import 同一份常量的子集）。
import { PRESETS } from '../model/presets';
import { parseMatrix, datasetFromMatrix } from '../model/dataset';
import { measureTextHeight } from '../model/textMetrics';
import { contextOf, resolveTemplate } from '../model/textResolve';

export function Editor({
  store,
  onExit,
  onCreateNew,
  onSave,
  onSaveAs,
  onOpenFile,
}: {
  store: EditorStore;
  onExit: () => void;
  onCreateNew: (name: string, template: TemplateKind) => void;
  onSave: () => Promise<boolean>;
  onSaveAs: () => Promise<boolean>;
  onOpenFile: () => void;
}): JSX.Element {
  useStoreVersion(store);
  const [preview, setPreview] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [tidyOpen, setTidyOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>('layers');
  const [displayName, setDisplayName] = useState(() => loadSettings().displayName);
  const { toasts, push } = useToasts();

  // T2：快捷键提示是画布底部的浮条，首次进入占位 8 秒后淡出（按 ? 或点顶栏「?」唤回）。
  // 只改透明度，不卸载节点——浮条是绝对定位，但保持节点稳定便于断言。
  const [hintFaded, setHintFaded] = useState(false);
  const hintTimer = useRef<number | undefined>(undefined);
  const showHint = useCallback(() => {
    setHintFaded(false);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHintFaded(true), 8000);
  }, []);
  useEffect(() => {
    showHint();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (typing) return;
      if (e.key === '?') {
        e.preventDefault();
        showHint();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(hintTimer.current);
      window.removeEventListener('keydown', onKey);
    };
  }, [showHint]);

  const showPreview = useCallback(() => setPreview(true), []);
  const showExport = useCallback(() => setExportOpen(true), []);
  const showShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const toggleAi = useCallback(() => {
    if (store.aiPanelOpen) store.setAiPanel(false);
    else store.openAi();
  }, [store]);
  const goWorkspace = useCallback(() => {
    store.flushSave();
    onExit();
  }, [store, onExit]);
  /**
   * 第十轮 D3：Ctrl+N 之前直接 goWorkspace，把人踢回工作台且什么都不弹。
   * 现在改成画布上覆盖一层「新建原型」对话框：取消留在原地，创建后直接进新文档。
   */
  const showNewDoc = useCallback(() => {
    store.flushSave();
    setNewOpen(true);
  }, [store]);
  const shortcutActions = useMemo(
    () => ({
      onPreview: showPreview,
      onExport: showExport,
      onShowShortcuts: showShortcuts,
      onNew: showNewDoc,
      onOpen: onOpenFile,
      onSave: () => void onSave(),
      onSaveAs: () => void onSaveAs(),
      onAi: toggleAi,
      onComponents: () => setPanelTab('components'),
    }),
    [showPreview, showExport, showShortcuts, showNewDoc, onOpenFile, onSave, onSaveAs, toggleAi],
  );
  // 任何弹窗打开时都要让出快捷键：设置 / 整理与体检此前漏掉，按 Delete、P 会改到弹窗背后的文档。
  useEditorShortcuts(
    store,
    shortcutActions,
    !preview && !exportOpen && !shortcutsOpen && !newOpen && !settingsOpen && !tidyOpen,
  );

  // 自动化验证入口（见 vite-env.d.ts）：暴露 store 与“导出全文”，
  // 让 verify 脚本能在真实窗口里断言多页面/组件同步，而不是依赖像素截图。
  useEffect(() => {
    window.__asor = {
      store,
      // 验证脚本需要按 id 找到预设组件再调用 store.insertPreset()，
      // 否则只能在 UI 里靠坐标点击，无法覆盖 40 个组件。
      presets: PRESETS,
      exportHtml: () => exportHtml(store.doc, { shell: true, hotspots: false, watermark: false }),
      clipboard: () => store.clipboardSummary(),
      // 第六轮：verify-r6 需要直接断言解析器/度量/插值的纯函数，与 store 行为分开验。
      api: {
        parseMatrix,
        datasetFromMatrix,
        measureTextHeight,
        resolveTemplate,
        contextOf,
        exportHtml: (doc: unknown, opts: Record<string, unknown>) =>
          exportHtml(doc as typeof store.doc, opts as unknown as Parameters<typeof exportHtml>[1]),
        runGate: (doc: unknown, html: string, opts: Record<string, unknown>) =>
          runGate(doc as typeof store.doc, html, opts as unknown as Parameters<typeof runGate>[2]),
      },
    };
    return () => {
      delete window.__asor;
    };
  }, [store]);

  // 关闭窗口前强制落盘，避免最后一次编辑丢失。
  useEffect(() => {
    const onBeforeUnload = () => store.flushSave();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      store.flushSave();
    };
  }, [store]);

  // 第二十四轮：外部入口（AI 面板里的「去设置里连接模型」）要求打开设置对话框。
  useEffect(() => {
    const open = () => setSettingsOpen(true);
    window.addEventListener('asoar:open-settings', open);
    return () => window.removeEventListener('asoar:open-settings', open);
  }, []);

  const onRail = useCallback(
    (key: RailKey) => {
      if (key === 'files') {
        goWorkspace();
        return;
      }
      if (key === 'layers' || key === 'components' || key === 'data') setPanelTab(key);
      if (key === 'star') store.showHint('收藏中心属于 P1，敬请期待');
    },
    [goWorkspace, store],
  );

  // 第二十五轮：状态栏「整理与体检」按钮（window 事件解耦，不用把 setState 传进 StatusBar）。
  useEffect(() => {
    const open = () => setTidyOpen(true);
    window.addEventListener('asoar:open-tidy', open);
    return () => window.removeEventListener('asoar:open-tidy', open);
  }, []);

  return (
    <div className={`ed${store.gridVisible ? '' : ' no-grid'}`}>
      <div className="app">
        <Rail
          active={panelTab}
          onPick={onRail}
          editorOpen
          onSettings={() => setSettingsOpen(true)}
          userName={displayName}
        />
        <div className="app-main">
          <TopBar
            store={store}
            onBack={goWorkspace}
            onPreview={showPreview}
            onExport={showExport}
            onShowHint={showHint}
            onSave={() => void onSave()}
            onSaveAs={() => void onSaveAs()}
            onAi={toggleAi}
          />
          <div className="ed-body">
            <LayersPanel store={store} tab={panelTab} onTab={setPanelTab} />
            <div className="ed-stage-wrap">
              <CanvasView store={store} />
              {/* 第八轮：模式分段与工具胶囊浮在画布顶部，原 56px 顶栏只剩 40px。 */}
              <FloatDock store={store} />
              <TextEditor store={store} />
              {/* T2：设计模式的快捷键提示下沉到画布底部，8 秒后淡出，按 ? 或点顶栏「?」唤回。
                  原型模式由 CanvasView 自己的 .as-mode-hint 承担，两者不叠加。 */}
              {store.mode !== 'prototype' && (
                <div className={`tb-float-hint${hintFaded ? ' faded' : ''}`} role="status">
                  V 选择 · F 画板 · R 矩形 · T 文字 · A AI 框选 · 空格拖拽
                </div>
              )}
            </div>
            <Inspector store={store} />
          </div>
          <StatusBar store={store} />
        </div>
      </div>

      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} onChange={(s) => setDisplayName(s.displayName)} />}
      {exportOpen && (
        <ExportDialog
          store={store}
          onClose={() => setExportOpen(false)}
          onExported={(info) => {
            // 第三十三轮：导出成功 → 把「上次导出位置 + 选项」写进 .as（export.lastHtml），
            // 有绑定文件时立刻保存 .as（project:save 原子写），AI / CLI 才能读到这条记录。
            const finish = async (): Promise<void> => {
              const record = info.path
                ? store.recordHtmlExport({ path: info.path, options: info.options, bytes: info.bytes })
                : null;
              const sizeKb = Math.round(info.bytes / 1024);
              if (!info.path) {
                push(`已下载单文件 HTML · ${sizeKb} KB`);
                return;
              }
              let saved = false;
              if (record && store.filePath) saved = await onSave();
              const tail = !record
                ? ''
                : store.filePath
                  ? saved
                    ? ' · 已记录到 .as'
                    : ' · 记录未能保存到 .as（请手动 Ctrl+S）'
                  : ' · 保存 .as 后才会写入文件';
              push(
                `${info.overwritten ? '已覆盖导出' : '已导出'} ${sizeKb} KB · ${info.path}${tail}`,
                window.asr ? { label: '打开所在文件夹', onClick: () => void window.asr?.reveal(info.path!) } : undefined,
              );
            };
            void finish();
          }}
        />
      )}

      {preview && <PreviewModal store={store} onClose={() => setPreview(false)} />}
      {tidyOpen && <TidyDialog store={store} onClose={() => setTidyOpen(false)} />}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {newOpen && (
        <NewDocDialog
          initial="mobile"
          onClose={() => setNewOpen(false)}
          onCreate={(name, template) => {
            setNewOpen(false);
            onCreateNew(name, template);
          }}
        />
      )}
      <ToastStack toasts={toasts} />
    </div>
  );
}
