import type { AsoarDoc, DocSummary } from './types';
import { framesOf } from './geometry';

/**
 * 本地持久化：MVP 用 localStorage 保存最近文档（Electron 下同样可用且离线）。
 * 文件级 .asr 读写放到 P1；当前所有数据都能通过导出 HTML 交付，不依赖账号与网络。
 */
const DOC_KEY = 'asor.docs.v1';
const RECENT_KEY = 'asor.recent.v1';
const DRAFT_META_KEY = 'asor.draftmeta.v1';

/**
 * 草稿的“文件态”元数据：随草稿一起持久化，重开草稿时恢复顶栏状态。
 * - fileDirty：草稿相对绑定的 .as 是否有未落盘修改（与 doc.meta.updatedAt 无关）；
 * - savedAt：本次会话最近一次写入 .as 的时间戳（0 = 打开后尚未写入，不能假装“已保存”）。
 */
export interface DraftMeta {
  fileDirty: boolean;
  savedAt: number;
}

type DocMap = Record<string, AsoarDoc>;
type DraftMetaMap = Record<string, DraftMeta>;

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

function writeMap(map: DocMap): boolean {
  try {
    localStorage.setItem(DOC_KEY, JSON.stringify(map));
    localStorage.setItem(RECENT_KEY, JSON.stringify(summaries(map)));
    return true;
  } catch (err) {
    // 配额不足时不应阻断编辑，但要把失败回报给调用方（store 会在顶栏与提示条里告警），
    // 不能再静默只留一条 console.warn —— 那会让用户以为“自动保存已开启”很安全。
    console.warn('[Asoar] 本地保存失败', err);
    return false;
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

export function saveDoc(doc: AsoarDoc, touch = true): boolean {
  const map = readMap();
  if (touch) doc.meta.updatedAt = new Date().toISOString();
  map[doc.id] = doc;
  return writeMap(map);
}

export function deleteDoc(id: string): void {
  const map = readMap();
  delete map[id];
  writeMap(map);
  deleteDraftMeta(id);
}

function readMetaMap(): DraftMetaMap {
  try {
    const raw = localStorage.getItem(DRAFT_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as DraftMetaMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeMetaMap(map: DraftMetaMap): void {
  try {
    if (Object.keys(map).length === 0) localStorage.removeItem(DRAFT_META_KEY);
    else localStorage.setItem(DRAFT_META_KEY, JSON.stringify(map));
  } catch (err) {
    console.warn('[Asoar] 草稿状态保存失败', err);
  }
}

export function loadDraftMeta(id: string): DraftMeta | null {
  const m = readMetaMap()[id];
  if (!m || typeof m !== 'object') return null;
  return {
    fileDirty: !!m.fileDirty,
    savedAt: typeof m.savedAt === 'number' && Number.isFinite(m.savedAt) ? m.savedAt : 0,
  };
}

export function saveDraftMeta(id: string, meta: DraftMeta): void {
  const map = readMetaMap();
  map[id] = { fileDirty: !!meta.fileDirty, savedAt: Number.isFinite(meta.savedAt) ? meta.savedAt : 0 };
  writeMetaMap(map);
}

export function deleteDraftMeta(id: string): void {
  const map = readMetaMap();
  if (!(id in map)) return;
  delete map[id];
  writeMetaMap(map);
}
