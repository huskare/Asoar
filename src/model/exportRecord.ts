import type { AsoarDoc, ExportRecord } from './types';

/**
 * 第三十三轮：导出记忆（`.as` 顶层 `export.lastHtml`）的纯函数工具。
 *
 * 不依赖 node:path（渲染进程 / CLI / MCP 共用）：路径拆分与绝对路径判定全部用纯字符串处理。
 * 约定：
 * - `path` 是权威字段，`dir` / `fileName` 一律由 `path` 派生（避免三者漂移）；
 * - 缺字段、非绝对路径、没有文件名 → 视为「没有记录」（返回 null），旧文档零迁移；
 * - `options` 存本次实际生效的选项，快速覆盖原样复用。
 */
export interface ExportOptionsSnapshot {
  shell: boolean;
  hotspots: boolean;
  watermark: boolean;
  presenter?: boolean;
  startFrameId?: string;
}

/** 是否像一条可用的本地导出路径：Windows 盘符 / UNC / POSIX 绝对路径。 */
export function isAbsoluteExportPath(p: unknown): p is string {
  if (typeof p !== 'string') return false;
  const s = p.trim();
  if (!s) return false;
  if (/^[A-Za-z]:[\\/]/.test(s)) return true;
  if (s.startsWith('\\\\')) return true;
  return s.startsWith('/');
}

/** 把完整路径拆成「目录 + 文件名」。`X:\a.html` → dir `X:\`；`/a.html` → dir `/`。 */
export function splitExportPath(p: string): { dir: string; fileName: string } {
  const s = String(p ?? '').trim();
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  if (i < 0) return { dir: '', fileName: s };
  const fileName = s.slice(i + 1);
  let dir = s.slice(0, i);
  if (/^[A-Za-z]:$/.test(dir)) dir = `${dir}\\`;
  if (!dir) dir = s[0] === '/' ? '/' : '';
  return { dir, fileName };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地时间 ISO（带时区），如 2026-12-29T17:30:12+08:00。 */
export function isoLocalNow(d: Date = new Date()): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

/** 「2026-12-28 18:06」这种给人看的短格式；解析不了就原样返回。 */
export function formatExportedAt(iso: string | undefined | null): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(iso ?? ''));
  if (m) return `${m[1]} ${m[2]}`;
  return String(iso ?? '');
}

export function normalizeExportOptions(raw: unknown): ExportOptionsSnapshot {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: ExportOptionsSnapshot = {
    shell: r.shell === true,
    hotspots: r.hotspots === true,
    watermark: r.watermark === true,
  };
  if (r.presenter === true) out.presenter = true;
  if (typeof r.startFrameId === 'string' && r.startFrameId) out.startFrameId = r.startFrameId;
  return out;
}

/** 构造一条导出记录；路径不合法（非绝对路径 / 不是 .html）返回 null。 */
export function makeExportRecord(input: {
  path: string;
  options: ExportOptionsSnapshot;
  bytes?: number;
  exportedAt?: string;
  appVersion?: string;
}): ExportRecord | null {
  const path = typeof input?.path === 'string' ? input.path.trim() : '';
  if (!isAbsoluteExportPath(path)) return null;
  const { dir, fileName } = splitExportPath(path);
  if (!fileName || !/\.html?$/i.test(fileName)) return null;
  const rec: ExportRecord = {
    path,
    dir,
    fileName,
    exportedAt: input.exportedAt || isoLocalNow(),
    options: normalizeExportOptions(input.options),
  };
  if (typeof input.bytes === 'number' && Number.isFinite(input.bytes)) rec.bytes = Math.round(input.bytes);
  if (typeof input.appVersion === 'string' && input.appVersion) rec.appVersion = input.appVersion;
  return rec;
}

/** 读取文档里的导出记录；没有 / 不合法一律返回 null（按「从未导出」处理）。 */
export function readExportRecord(doc: AsoarDoc | null | undefined): ExportRecord | null {
  const raw = (doc as { export?: { lastHtml?: unknown } } | null | undefined)?.export?.lastHtml;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const path = typeof r.path === 'string' ? r.path.trim() : '';
  if (!isAbsoluteExportPath(path)) return null;
  const { dir, fileName } = splitExportPath(path);
  if (!fileName) return null;
  const out: ExportRecord = {
    path,
    dir,
    fileName,
    exportedAt: typeof r.exportedAt === 'string' ? r.exportedAt : '',
    options: normalizeExportOptions(r.options),
  };
  if (typeof r.bytes === 'number' && Number.isFinite(r.bytes)) out.bytes = r.bytes;
  if (typeof r.appVersion === 'string' && r.appVersion) out.appVersion = r.appVersion;
  return out;
}

/** 把 record 写回 doc（不改 meta.updatedAt）。无合法 path 时不写并返回 null。 */
export function writeExportRecord(doc: AsoarDoc, record: ExportRecord | null): ExportRecord | null {
  if (!record || !isAbsoluteExportPath(record.path)) return null;
  const normalized: ExportRecord = { ...record, ...splitExportPath(record.path) };
  doc.export = { ...(doc.export ?? {}), lastHtml: normalized };
  return normalized;
}

/** 选项摘要（浮层副标题里展示）：纯画板 / 带外壳 · 含热区 · 有水印。 */
export function describeExportOptions(opts: ExportOptionsSnapshot): string {
  const parts: string[] = [];
  parts.push(opts.shell ? '保留外壳' : '纯画板');
  parts.push(opts.hotspots ? '含热区' : '无热区');
  parts.push(opts.watermark ? '带水印' : '无水印');
  if (opts.presenter) parts.push('演示模式');
  return parts.join(' · ');
}