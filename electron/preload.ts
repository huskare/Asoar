import { contextBridge, ipcRenderer } from 'electron';

/**
 * 渲染进程唯一的原生能力入口：工程文件读写、导出、定位文件、读取版本信息。
 * 不暴露 fs / child_process 等能力，保持最小攻击面。
 */
const api = {
  isElectron: true as const,
  info: () => ipcRenderer.invoke('app:info') as Promise<{
    version: string;
    platform: string;
    electron: string;
    chrome: string;
    userData: string;
  }>,
  saveHtml: (html: string, suggestedName: string) =>
    ipcRenderer.invoke('export:saveHtml', { html, suggestedName }) as Promise<
      { ok: true; path: string; bytes: number } | { ok: false; canceled: true }
    >,
  reveal: (filePath: string) => ipcRenderer.invoke('shell:reveal', filePath) as Promise<boolean>,

  /** 打开 `.as`；不传 path 时弹系统文件选择框。 */
  openProject: (filePath?: string) =>
    ipcRenderer.invoke('project:open', filePath ? { path: filePath } : undefined) as Promise<
      | { ok: true; path: string; text: string; bytes: number; large: boolean }
      | { ok: false; canceled?: true; error?: string }
    >,
  /** 保存 `.as`；没有路径或 forceDialog 时弹另存为。 */
  saveProject: (payload: {
    path?: string | null;
    text: string;
    suggestedName: string;
    forceDialog?: boolean;
  }) =>
    ipcRenderer.invoke('project:save', payload) as Promise<
      | { ok: true; path: string; bytes: number }
      | { ok: false; canceled?: true; error?: string }
    >,
  /** 关闭窗口前主进程询问“是否保存”。 */
  onSaveRequest: (cb: () => void) => {
    const handler = (): void => cb();
    ipcRenderer.on('project:save-request', handler);
    return () => ipcRenderer.removeListener('project:save-request', handler);
  },
  reportSaveResult: (ok: boolean) => ipcRenderer.invoke('project:save-result', ok) as Promise<boolean>,
  /** 文件关联 / 最近文件 / 命令行打开。 */
  onOpenPath: (cb: (filePath: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, filePath: string): void => cb(filePath);
    ipcRenderer.on('project:open-path', handler);
    return () => ipcRenderer.removeListener('project:open-path', handler);
  },
  /** 监听挂好后再向主进程领取启动参数里的 .as。 */
  projectReady: () => ipcRenderer.send('project:ready'),
  /** 把文件脏标记同步给主进程，决定关闭时是否弹保存确认。 */
  setDirty: (dirty: boolean) => ipcRenderer.send('project:set-dirty', dirty),
};

contextBridge.exposeInMainWorld('asr', api);

export type AsoarNativeApi = typeof api;
