import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocSummary, TemplateKind } from '../model/types';
import { EditorStore } from '../model/store';
import { deleteDoc, listDocs, loadDoc, loadDraftMeta, saveDoc } from '../model/storage';
import { decodeProject, encodeProject, ProjectFileError, shouldWriteCompact } from '../model/projectFile';
import {
  baseName,
  docPathOf,
  forgetDocPath,
  listRecentProjects,
  rememberDocPath,
  rememberRecentProject,
  type RecentProject,
} from '../model/recentFiles';
import { Workspace } from './Workspace';
import { Editor } from './Editor';
import { applySettings, loadSettings } from '../model/settings';
import { syncWorkspaceReadmeNow } from '../model/readmeSync';

export function App(): JSX.Element {
  const [store, setStore] = useState<EditorStore | null>(null);
  const [docs, setDocs] = useState<DocSummary[]>([]);
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const storeRef = useRef<EditorStore | null>(null);
  storeRef.current = store;

  const refresh = useCallback(() => setDocs(listDocs()), []);

  useEffect(() => {
    refresh();
    setRecent(listRecentProjects());
    applySettings(loadSettings());
    // AI 工作目录的 README 同步：启动时比对版本，不一致才重写（失败静默，只在设置页显示结果）。
    void syncWorkspaceReadmeNow();
  }, [refresh]);

  const confirmDiscard = useCallback((): boolean => {
    const current = storeRef.current;
    if (!current?.fileDirty) return true;
    return window.confirm('当前工程有未保存到文件的修改，继续会丢失这些修改。确定继续吗？');
  }, []);

  const remember = useCallback((filePath: string, name: string) => {
    setRecent(rememberRecentProject(filePath, name));
  }, []);

  /** 打开指定 `.as`（文件关联 / 最近文件 / 选择框返回）。 */
  const openPath = useCallback(
    async (filePath?: string): Promise<boolean> => {
      if (!window.asr?.openProject) {
        window.alert('浏览器预览模式没有文件读写能力，请使用桌面版打开 .as 工程。');
        return false;
      }
      if (!confirmDiscard()) return false;
      let result: Awaited<ReturnType<NonNullable<typeof window.asr>['openProject']>>;
      try {
        result = await window.asr.openProject(filePath);
      } catch (err) {
        window.alert(`打开工程失败：${(err as Error).message}`);
        return false;
      }
      if (!result.ok) {
        if (!result.canceled) window.alert(result.error ?? '打开工程失败。');
        return false;
      }
      if (result.large) {
        window.alert('这个工程超过 50 MB，打开、保存和导出都会明显变慢。');
      }
      try {
        const { doc, legacy } = decodeProject(result.text);
        const next = new EditorStore(doc);
        // 先保存旧文档草稿，再用新文件内容覆盖同一 id 的草稿，保证“继续编辑”拿到的是文件版本。
        // touch=false：打开文件本身不算一次编辑，不改 updatedAt。
        storeRef.current?.flushSave();
        saveDoc(next.doc, false);
        // 旧 .asr.json 只读兼容：不把路径绑成保存目标，避免下次 Ctrl+S 又写回旧格式。
        // 刚打开 = 与磁盘一致，但本次会话尚未写盘（不显示假“已保存 HH:mm”）。
        next.markFileOpened(legacy ? null : result.path);
        setStore(next);
        if (!legacy) {
          remember(result.path, baseName(result.path));
          rememberDocPath(next.doc.id, result.path);
        }
        if (legacy) {
          window.setTimeout(
            () => next.showHint('已读取旧格式工程，请用「另存为」保存为 .as'),
            0,
          );
        }
        return true;
      } catch (err) {
        const msg = err instanceof ProjectFileError ? err.message : (err as Error).message;
        window.alert(`无法打开工程：${msg}`);
        return false;
      }
    },
    [confirmDiscard, remember],
  );

  const openLocal = useCallback(
    (id: string) => {
      if (!confirmDiscard()) return;
      const doc = loadDoc(id);
      if (!doc) {
        window.alert('本地文件不存在或已损坏。');
        refresh();
        return;
      }
      const next = new EditorStore(doc);
      // 恢复上次离开时的文件态：未保存到文件的修改仍然算脏（顶栏如实显示）。
      next.restoreDraftState(loadDraftMeta(doc.id));
      next.setFilePath(docPathOf(doc.id));
      setStore(next);
    },
    [confirmDiscard, refresh],
  );

  const create = useCallback(
    (name: string, template: TemplateKind) => {
      if (!confirmDiscard()) return;
      setStore(EditorStore.create(name, template));
      refresh();
    },
    [confirmDiscard, refresh],
  );

  const saveProject = useCallback(
    async (forceDialog = false): Promise<boolean> => {
      const current = storeRef.current;
      if (!current) return false;
      if (!window.asr?.saveProject) {
        current.showHint('浏览器预览模式无法保存 .as，请使用桌面版');
        return false;
      }
      // 先落 localStorage：即使文件对话框取消，草稿也不会丢。
      current.flushSave();
      let result: Awaited<ReturnType<NonNullable<typeof window.asr>['saveProject']>>;
      try {
        result = await window.asr.saveProject({
          path: forceDialog ? null : current.filePath,
          text: encodeProject(current.doc, { compact: shouldWriteCompact(current.doc) }),
          suggestedName: current.doc.name,
          forceDialog,
        });
      } catch (err) {
        current.showHint(`保存失败：${(err as Error).message}`);
        return false;
      }
      if (!result.ok) {
        if (!result.canceled) window.alert(result.error ?? '保存工程失败。');
        return false;
      }
      current.markFileSaved(result.path);
      remember(result.path, baseName(result.path));
      rememberDocPath(current.doc.id, result.path);
      current.showHint(`已保存 ${baseName(result.path)}`);
      return true;
    },
    [remember],
  );

  const exitEditor = useCallback(() => {
    if (!confirmDiscard()) return;
    setStore(null);
    refresh();
  }, [confirmDiscard, refresh]);

  // 标题栏跟随文件名与脏标记；Windows 任务栏也能看出未保存。
  // store 的编辑不会让 App 重渲染，所以这里直接订阅版本号，同步标题与主进程脏标记。
  useEffect(() => {
    const sync = (): void => {
      if (!store) {
        document.title = 'Asoar';
        window.asr?.setDirty(false);
        return;
      }
      const name = store.filePath ? baseName(store.filePath) : store.doc.name;
      document.title = `${store.fileDirty ? '• ' : ''}${name} — Asoar`;
      window.asr?.setDirty(!!store.fileDirty);
    };
    sync();
    return store?.subscribe(sync);
  }, [store]);

  // 文件关联 / 双击 / 第二实例传进来的路径。
  useEffect(() => {
    if (!window.asr?.onOpenPath) return;
    const off = window.asr.onOpenPath((p) => {
      void openPath(p);
    });
    // 订阅完成后才向主进程领取启动参数，避免早期事件丢失。
    window.asr.projectReady?.();
    return off;
  }, [openPath]);

  // 关闭窗口时主进程选择「保存」：保存成功后回报，由主进程真正关闭。
  useEffect(() => {
    if (!window.asr?.onSaveRequest) return;
    return window.asr.onSaveRequest(() => {
      void saveProject(false).then((ok) => {
        void window.asr?.reportSaveResult(ok);
      });
    });
  }, [saveProject]);

  return store ? (
    <Editor
      store={store}
      onExit={exitEditor}
      onCreateNew={create}
      onSave={() => saveProject(false)}
      onSaveAs={() => saveProject(true)}
      onOpenFile={() => void openPath()}
    />
  ) : (
    <Workspace
      docs={docs}
      recentProjects={recent}
      onOpen={openLocal}
      onCreate={create}
      onOpenFile={() => void openPath()}
      onOpenRecent={(p) => void openPath(p)}
      onDelete={(id) => {
        deleteDoc(id);
        forgetDocPath(id);
        refresh();
      }}
    />
  );
}
