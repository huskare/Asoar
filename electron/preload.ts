import { contextBridge, ipcRenderer } from 'electron';

/**
 * 渲染进程唯一的原生能力入口：保存导出文件、定位文件、读取版本信息。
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
};

contextBridge.exposeInMainWorld('asr', api);

export type AsoarNativeApi = typeof api;
