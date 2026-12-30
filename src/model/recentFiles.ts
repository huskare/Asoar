/** 最近打开的 `.as` 工程（只存路径，不复制内容）。 */
export const RECENT_FILES_KEY = 'asoar.recent-files.v1';
const DOC_PATH_KEY = 'asoar.doc-paths.v1';
const MAX_RECENT = 8;

export interface RecentProject {
  path: string;
  name: string;
  openedAt: number;
}

export function listRecentProjects(): RecentProject[] {
  try {
    const raw = localStorage.getItem(RECENT_FILES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x): x is RecentProject => {
        const r = x as RecentProject;
        return !!r && typeof r.path === 'string' && typeof r.name === 'string';
      })
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function rememberRecentProject(path: string, name: string): RecentProject[] {
  const next = [
    { path, name, openedAt: Date.now() },
    ...listRecentProjects().filter((p) => p.path !== path),
  ].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式 / 配额满：最近列表只是便利功能，不影响主流程。
  }
  return next;
}

export function forgetRecentProject(path: string): RecentProject[] {
  const next = listRecentProjects().filter((p) => p.path !== path);
  try {
    localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next));
  } catch {
    // 同上
  }
  return next;
}

export function clearRecentProjects(): void {
  try {
    localStorage.removeItem(RECENT_FILES_KEY);
  } catch {
    // 仅便利功能。
  }
}

/** 从路径取文件名（渲染层不能 import node:path）。 */
export function baseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

/**
 * localStorage 草稿与 `.as` 文件的绑定。
 * 工作台「继续编辑」读的是 localStorage 副本，没有路径就会退化成“另存为”；
 * 这里按文档 id 记住最后一次保存位置，重新打开后 Ctrl+S 仍写回原文件。
 */
export function docPathOf(id: string): string | null {
  try {
    const raw = localStorage.getItem(DOC_PATH_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const p = map?.[id];
    return typeof p === 'string' && p ? p : null;
  } catch {
    return null;
  }
}

export function rememberDocPath(id: string, filePath: string): void {
  try {
    const raw = localStorage.getItem(DOC_PATH_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    // 重新插入到末尾，保证下面的裁剪淘汰的是最久未写入的文档，而不是当前文档。
    delete map[id];
    map[id] = filePath;
    const keys = Object.keys(map);
    // 只保留最近 50 条，避免 localStorage 无限增长。
    for (const k of keys.slice(0, Math.max(0, keys.length - 50))) delete map[k];
    localStorage.setItem(DOC_PATH_KEY, JSON.stringify(map));
  } catch {
    // 仅便利功能，失败不影响保存。
  }
}

export function forgetDocPath(id: string): void {
  try {
    const raw = localStorage.getItem(DOC_PATH_KEY);
    if (!raw) return;
    const map = JSON.parse(raw) as Record<string, string>;
    delete map[id];
    localStorage.setItem(DOC_PATH_KEY, JSON.stringify(map));
  } catch {
    // 同上
  }
}
