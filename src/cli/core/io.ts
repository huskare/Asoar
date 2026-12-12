import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AsoarDoc } from '../../model/types';
import { AsrError } from './errors';
import { asDocPath, ensureDirFor, ensureInside } from './paths';

export const FORMAT = 'asoard';
export const SCHEMA_VERSION = 2;

export interface Envelope {
  format: typeof FORMAT;
  schemaVersion: number;
  appVersion: string;
  savedAt: string;
  doc: AsoarDoc;
  _integrity?: string;
}

export interface LoadedDoc {
  doc: AsoarDoc;
  absPath: string;
  bytes: number;
  hash: string;
  legacy: boolean;
}

export function hashDoc(doc: AsoarDoc): string {
  // 只对语义字段做哈希：时间戳不参与，避免每次保存都变。
  const clone = JSON.parse(JSON.stringify(doc)) as AsoarDoc;
  if (clone.meta) delete (clone.meta as { updatedAt?: string }).updatedAt;
  return crypto.createHash('sha256').update(stableStringify(clone)).digest('hex');
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const obj = v as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

export function validateDocShape(doc: unknown): asserts doc is AsoarDoc {
  const d = doc as AsoarDoc | null;
  if (!d || typeof d !== 'object') throw new AsrError('E_VALIDATE', '文档不是对象');
  if (!d.id || typeof d.id !== 'string') throw new AsrError('E_VALIDATE', '文档缺少 id', { pointer: '/doc/id' });
  if (!d.nodes || typeof d.nodes !== 'object') throw new AsrError('E_VALIDATE', '文档缺少 nodes', { pointer: '/doc/nodes' });
  if (!Array.isArray(d.pages) || d.pages.length === 0) throw new AsrError('E_VALIDATE', '文档缺少 pages', { pointer: '/doc/pages' });
  if (!d.prototype || typeof d.prototype !== 'object') throw new AsrError('E_VALIDATE', '文档缺少 prototype', { pointer: '/doc/prototype' });
}

export function readDoc(workspace: string, file: string): LoadedDoc {
  const abs = asDocPath(workspace, file);
  if (!fs.existsSync(abs)) throw new AsrError('E_NOT_FOUND', `文件不存在：${file}`, { hint: '先 asoard new 建一个' });
  const raw = fs.readFileSync(abs, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new AsrError('E_PARSE', `JSON 解析失败：${(err as Error).message}`, { hint: '检查文件是否被手工改坏' });
  }
  const env = parsed as Partial<Envelope> & { doc?: AsoarDoc };
  // 兼容三种：新信封 / 裸文档 / 旧 localStorage 导出
  const doc = (env.doc ?? (parsed as AsoarDoc)) as AsoarDoc;
  validateDocShape(doc);
  const legacy = !env.format || env.format !== FORMAT;
  if (env._integrity && env._integrity !== hashDoc(doc)) {
    // 手改坏了：不阻断打开，但要让调用方知道。
    process.stderr.write(`[asoard] integrity mismatch: ${file}\n`);
  }
  return { doc, absPath: abs, bytes: Buffer.byteLength(raw), hash: hashDoc(doc), legacy };
}

export function writeDoc(workspace: string, file: string, doc: AsoarDoc): { bytes: number; hash: string } {
  const abs = asDocPath(workspace, file);
  ensureDirFor(abs);
  const integrity = hashDoc(doc);
  const env: Envelope = {
    format: FORMAT,
    schemaVersion: SCHEMA_VERSION,
    appVersion: doc.meta?.appVersion ?? '0.2.1',
    savedAt: new Date().toISOString(),
    doc,
    _integrity: integrity,
  };
  const out = `${JSON.stringify(env, null, 2)}\n`;
  const tmp = `${abs}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, out, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, abs);
  return { bytes: Buffer.byteLength(out), hash: integrity };
}

export function listDocs(workspace: string): Array<{ file: string; name: string; bytes: number; frames: number; appVersion: string }> {
  const found: Array<{ file: string; name: string; bytes: number; frames: number; appVersion: string }> = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 6) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p, depth + 1);
      else if (/\.asr\.json$/i.test(ent.name)) {
        try {
          const raw = fs.readFileSync(p, 'utf8');
          const env = JSON.parse(raw) as Partial<Envelope>;
          const doc = (env.doc ?? (JSON.parse(raw) as AsoarDoc)) as AsoarDoc;
          found.push({
            file: path.relative(workspace, p).replace(/\\/g, '/'),
            name: doc.name ?? ent.name,
            bytes: Buffer.byteLength(raw),
            frames: doc.pages?.reduce((n, pg) => n + pg.frameIds.length, 0) ?? 0,
            appVersion: doc.meta?.appVersion ?? '?',
          });
        } catch {
          /* 坏文件跳过，不阻断列表 */
        }
      }
    }
  };
  walk(fs.realpathSync.native(path.resolve(workspace)), 0);
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

/** 独占锁：同目录同名 .lock，10 分钟后视为陈旧。 */
export function withLock<T>(workspace: string, file: string, fn: () => T): T {
  const abs = asDocPath(workspace, file);
  const lock = `${abs}.lock`;
  ensureDirFor(lock);
  try {
    const st = fs.statSync(lock);
    if (Date.now() - st.mtimeMs > 10 * 60 * 1000) fs.rmSync(lock, { force: true });
  } catch {
    /* 没有锁文件是常态 */
  }
  let fd: number;
  try {
    fd = fs.openSync(lock, 'wx');
  } catch {
    throw new AsrError('E_LOCK', '文件正被另一个进程写入', { hint: '稍后重试，或删除同名 .lock（确认进程已退出）' });
  }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8');
    return fn();
  } finally {
    fs.closeSync(fd);
    fs.rmSync(lock, { force: true });
  }
}

/** 审计日志：每次写操作一行，落在工作区 .asoard/audit.jsonl。 */
export function audit(workspace: string, entry: Record<string, unknown>): void {
  try {
    const dir = ensureInside(workspace, '.asoard');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'audit.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, 'utf8');
  } catch {
    /* 审计失败不影响主流程 */
  }
}

/** 冲突检测：打开时记录 mtime+hash，写前再核一次。 */
export function statOf(workspace: string, file: string): { mtimeMs: number; size: number } | null {
  try {
    const st = fs.statSync(asDocPath(workspace, file));
    return { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return null;
  }
}

/** 保存前留档：每次写入前把旧文件复制到 .asoard/snapshots，只留最近 5 份。 */
export function snapshot(workspace: string, file: string, keep = 5): void {
  try {
    const abs = asDocPath(workspace, file);
    if (!fs.existsSync(abs)) return;
    const dir = ensureInside(workspace, '.asoard/snapshots');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(abs);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(abs, path.join(dir, `${base}.${stamp}.json`));
    const list = fs.readdirSync(dir).filter((f) => f.startsWith(`${base}.`)).sort();
    while (list.length > keep) fs.rmSync(path.join(dir, list.shift() as string), { force: true });
  } catch {
    /* 留档失败不影响写入 */
  }
}

/** 回到上一份留档（消费掉它，连续调用可逐级回退）。 */
export function restoreLastSnapshot(workspace: string, file: string): { restored: boolean; at?: string } {
  try {
    const dir = ensureInside(workspace, '.asoard/snapshots');
    if (!fs.existsSync(dir)) return { restored: false };
    const base = path.basename(asDocPath(workspace, file));
    const list = fs.readdirSync(dir).filter((f) => f.startsWith(`${base}.`)).sort();
    if (!list.length) return { restored: false };
    const pickName = list[list.length - 1];
    const src = path.join(dir, pickName);
    const abs = asDocPath(workspace, file);
    fs.copyFileSync(src, abs);
    fs.rmSync(src, { force: true });
    audit(workspace, { op: 'undo', file, snapshot: pickName });
    return { restored: true, at: pickName.slice(base.length + 1, -5) };
  } catch {
    return { restored: false };
  }
}

