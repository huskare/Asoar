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
  }>;
  saveHtml: (
    html: string,
    suggestedName: string,
  ) => Promise<{ ok: true; path: string; bytes: number } | { ok: false; canceled: true }>;
  reveal: (filePath: string) => Promise<boolean>;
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
