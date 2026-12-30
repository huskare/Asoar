/// <reference types="vite/client" />

declare module '*.wasm?url' {
  const src: string;
  export default src;
}

interface AsoarNativeApi {
  isElectron: true;
  info: () => Promise<{
    version: string;
    platform: string;
    electron: string;
    chrome: string;
    userData: string;
    /** asoard CLI 绝对路径（复制 MCP 配置用）。 */
    asoardPath?: string;
  }>;
  saveHtml: (
    html: string,
    suggestedName: string,
    defaultPath?: string,
  ) => Promise<{ ok: true; path: string; bytes: number } | { ok: false; canceled: true }>;
  /** 第三十三轮：覆盖导出 —— 直接写回上次位置（不弹系统保存框）。 */
  writeHtml: (
    html: string,
    targetPath: string,
  ) => Promise<{ ok: true; path: string; bytes: number } | { ok: false; error: string }>;
  /** 第三十三轮：查导出目标状态（目录 / 文件是否还在）。 */
  inspectExportTarget: (targetPath: string) => Promise<{ ok: boolean; dirExists: boolean; fileExists: boolean }>;
  reveal: (filePath: string) => Promise<boolean>;
  /** 系统剪贴板纯文本读写（跨程序粘贴用）。 */
  writeClipboard: (text: string) => Promise<boolean>;
  readClipboard: () => Promise<string>;
  openProject: (filePath?: string) => Promise<
    | { ok: true; path: string; text: string; bytes: number; large: boolean }
    | { ok: false; canceled?: true; error?: string }
  >;
  saveProject: (payload: {
    path?: string | null;
    text: string;
    suggestedName: string;
    forceDialog?: boolean;
  }) => Promise<
    { ok: true; path: string; bytes: number } | { ok: false; canceled?: true; error?: string }
  >;
  onSaveRequest: (cb: () => void) => () => void;
  reportSaveResult: (ok: boolean) => Promise<boolean>;
  onOpenPath: (cb: (filePath: string) => void) => () => void;
  projectReady: () => void;
  setDirty: (dirty: boolean) => void;
  /** AI 工作目录 README 同步结果（与主进程 Electron/workspaceReadme.ts 对应）。 */
  syncWorkspaceReadme: (payload: { dir: string; force?: boolean }) => Promise<WorkspaceReadmeSyncResult>;
  /** 编辑器内 AI 助手：主进程代发模型请求（与 Electron/main.ts 的 ai:chat 对应）。 */
  aiChat: (payload: { url: string; headers: Record<string, string>; body: string; timeoutMs?: number }) => Promise<
    { ok: true; status: number; text: string } | { ok: false; error: string }
  >;
}

interface WorkspaceReadmeSyncResult {
  ok: boolean;
  action: 'write-readme' | 'refresh-readme' | 'unchanged' | 'migrate' | 'skip' | 'error';
  dir: string;
  version: string;
  at: string;
  reason?: string;
  markerVersion?: string | null;
  readmePath?: string;
  agentsPath?: string;
  wroteReadme?: boolean;
  wroteAgents?: boolean;
  wroteBackup?: boolean;
}

interface Window {
  asr?: AsoarNativeApi;
  /**
   * 自动化验证入口：只在渲染进程内暴露当前 store 与导出函数。
   * 供 scripts/verify-*.cjs 在真实 Electron 窗口里断言行为，
   * 不参与任何业务流程，也不向页面外暴露文件系统能力。
   */
  __asor?: {
    store: unknown;
    /** 预设组件清单（PresetComponent[]），验证脚本按 id 取用后调用 store.insertPreset()。 */
    presets: unknown[];
    exportHtml: () => string;
    /** V7 剪贴板摘要，供 verify:shortcuts 断言复制/剪切是否命中对象语义。 */
    clipboard: () => { count: number; nodes: number; links: number; ageMs: number } | null;
    /** 第六轮：纯函数入口（解析器 / 文本度量 / 插值），供 verify-r6 在真实窗口里断言。 */
    api?: Record<string, unknown>;
  };
}
