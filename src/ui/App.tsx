import { useCallback, useEffect, useState } from 'react';
import type { DocSummary, TemplateKind } from '../model/types';
import { EditorStore } from '../model/store';
import { deleteDoc, listDocs, loadDoc } from '../model/storage';
import { Workspace } from './Workspace';
import { Editor } from './Editor';

export function App(): JSX.Element {
  const [store, setStore] = useState<EditorStore | null>(null);
  const [docs, setDocs] = useState<DocSummary[]>([]);

  const refresh = useCallback(() => setDocs(listDocs()), []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const open = (id: string) => {
    const doc = loadDoc(id);
    if (!doc) {
      window.alert('本地文件不存在或已损坏。');
      refresh();
      return;
    }
    setStore(new EditorStore(doc));
  };

  const create = (name: string, template: TemplateKind) => {
    setStore(EditorStore.create(name, template));
    refresh();
  };

  return store ? (
    <Editor
      store={store}
      onExit={() => {
        setStore(null);
        refresh();
      }}
      onCreateNew={create}
    />
  ) : (
    <Workspace
      docs={docs}
      onOpen={open}
      onCreate={create}
      onDelete={(id) => {
        deleteDoc(id);
        refresh();
      }}
    />
  );
}
