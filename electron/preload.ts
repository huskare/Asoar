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
    /** asoard CLI 绝对路径（复制 MCP 配置用）。 */
    asoardPath?: string;
  }>,
  saveHtml: (html: string, suggestedName: string, defaultPath?: string) =>
    ipcRenderer.invoke('export:saveHtml', { html, suggestedName, defaultPath }) as Promise<
      { ok: true; path: string; bytes: number } | { ok: false; canceled: true }
    >,
  /** 第三十三轮：覆盖导出 —— 直接写回 .as 里记录的上次位置（不弹系统保存框）。 */
  writeHtml: (html: string, targetPath: string) =>
    ipcRenderer.invoke('export:writeHtml', { html, path: targetPath }) as Promise<
      { ok: true; path: string; bytes: number } | { ok: false; error: string }
    >,
  /** 第三十三轮：查导出目标状态（目录 / 文件是否还在），浮层第 1 节据此切换提示。 */
  inspectExportTarget: (targetPath: string) =>
    ipcRenderer.invoke('export:inspectTarget', targetPath) as Promise<{
      ok: boolean;
      dirExists: boolean;
      fileExists: boolean;
    }>,
  reveal: (filePath: string) => ipcRenderer.invoke('shell:reveal', filePath) as Promise<boolean>,
  /** 系统剪贴板纯文本读写（跨程序粘贴用）。 */
  writeClipboard: (text: string) => ipcRenderer.invoke('clipboard:writeText', text) as Promise<boolean>,
  readClipboard: () => ipcRenderer.invoke('clipboard:readText') as Promise<string>,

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
  /** AI 工作目录 README 同步（只写 README.md / AGENTS.md / README.md.bak）。 */
  syncWorkspaceReadme: (payload: { dir: string; force?: boolean }) =>
    ipcRenderer.invoke('workspace:syncReadme', payload) as Promise<WorkspaceReadmeSyncResult>,
  /** 编辑器内 AI 助手：由主进程代发模型请求（绕过渲染层 CSP 的 connect-src 'self'）。 */
  aiChat: (payload: { url: string; headers: Record<string, string>; body: string; timeoutMs?: number }) =>
    ipcRenderer.invoke('ai:chat', payload) as Promise<
      { ok: true; status: number; text: string } | { ok: false; error: string }
    >,
};

contextBridge.exposeInMainWorld('asr', api);

export type AsoarNativeApi = typeof api;
