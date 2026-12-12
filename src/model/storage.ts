import type { AsoarDoc, DocSummary } from './types';
import { framesOf } from './geometry';

/**
 * 本地持久化：MVP 用 localStorage 保存最近文档（Electron 下同样可用且离线）。
 * 文件级 .asr 读写放到 P1；当前所有数据都能通过导出 HTML 交付，不依赖账号与网络。
 */
const DOC_KEY = 'asor.docs.v1';
const RECENT_KEY = 'asor.recent.v1';

type DocMap = Record<string, AsoarDoc>;

function readMap(): DocMap {
  try {
    const raw = localStorage.getItem(DOC_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as DocMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeMap(map: DocMap): void {
  try {
    localStorage.setItem(DOC_KEY, JSON.stringify(map));
    localStorage.setItem(RECENT_KEY, JSON.stringify(summaries(map)));
  } catch (err) {
    // 配额不足时不应阻断编辑：在控制台留痕即可，编辑器继续工作。
    console.warn('[Asoar] 本地保存失败', err);
  }
}

export function summaries(map: DocMap): DocSummary[] {
  return Object.values(map)
    .map((doc) => {
      const frames = framesOf(doc);
      return {
        id: doc.id,
        name: doc.name,
        updatedAt: doc.meta.updatedAt,
        frameCount: frames.length,
        pageCount: doc.pages?.length ?? 1,
        firstFrame: frames[0] ? { w: frames[0].w, h: frames[0].h } : null,
      };
    })
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export function listDocs(): DocSummary[] {
  return summaries(readMap());
}

export function loadDoc(id: string): AsoarDoc | null {
  const doc = readMap()[id];
  if (!doc) return null;
  // 旧文档迁移：早期版本没有页面概念（或 activePageId 指向已删除页面）。
  // 这里补齐 pages / activePageId，避免打开历史文件时报错。
  if (!Array.isArray(doc.pages) || doc.pages.length === 0) {
    doc.pages = [{ id: 'p_legacy', name: '页面 1', frameIds: [] }];
    for (const n of Object.values(doc.nodes ?? {})) {
      if (n.type === 'frame' && n.parentId === null) doc.pages[0].frameIds.push(n.id);
    }
  }
  if (!doc.activePageId || !doc.pages.some((p) => p.id === doc.activePageId)) {
    doc.activePageId = doc.pages[0].id;
  }
  return structuredClone(doc);
}

export function saveDoc(doc: AsoarDoc, touch = true): void {
  const map = readMap();
  if (touch) doc.meta.updatedAt = new Date().toISOString();
  map[doc.id] = doc;
  writeMap(map);
}

export function deleteDoc(id: string): void {
  const map = readMap();
  delete map[id];
  writeMap(map);
}
