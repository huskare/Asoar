import fs from 'node:fs';
import path from 'node:path';
import type { AsoarDoc } from '../../model/types';
import { createBlankDoc } from '../../model/doc';
import { EditorStore } from '../../model/store';
import { exportHtml, runGate, type GateItem } from '../../export/exporter';
import { AsrError } from './errors';
import { readDoc, writeDoc, withLock, statOf, audit, hashDoc, snapshot } from './io';
import { asDocPath, ensureInside } from './paths';

export class Session {
  workspace: string;
  file: string;
  doc: AsoarDoc;
  store: EditorStore;
  readOnly: boolean;
  private stamp: { mtimeMs: number; size: number } | null = null;

  private constructor(workspace: string, file: string, doc: AsoarDoc, readOnly: boolean) {
    this.workspace = workspace;
    this.file = file;
    this.doc = doc;
    this.readOnly = readOnly;
    this.store = new EditorStore(doc);
  }

  static create(workspace: string, file: string, opts: { name?: string; w?: number; h?: number } = {}): Session {
    const abs = asDocPath(workspace, file);
    if (fs.existsSync(abs)) throw new AsrError('E_CONFLICT', `文件已存在：${file}`, { hint: '换一个路径，或先删除旧文件' });
    const doc = createBlankDoc(opts.name ?? file.replace(/\.asr\.json$/i, ''));
    const frame = doc.nodes[doc.prototype.startFrameId ?? ''];
    if (frame && (opts.w || opts.h)) {
      frame.w = opts.w ?? frame.w;
      frame.h = opts.h ?? frame.h;
    }
    doc.meta.appVersion = '0.2.1';
    const s = new Session(workspace, file, doc, false);
    s.save(true);
    return s;
  }

  static open(workspace: string, file: string, readOnly = false): Session {
    const loaded = readDoc(workspace, file);
    const s = new Session(workspace, file, loaded.doc, readOnly);
    s.stamp = statOf(workspace, file);
    return s;
  }

  /** 一次事务 = 一条历史；内部把 store.run 压平成不建历史，避免一次批量产生 N 条。 */
  transact<T>(label: string, fn: () => T): T {
    if (this.readOnly) throw new AsrError('E_READONLY', '当前是只读模式', { hint: '去掉 --read-only 再试' });
    const store = this.store as unknown as { run: (l: string, f: () => void) => void };
    const orig = store.run;
    store.run = (_l: string, f: () => void) => f();
    this.store.begin(label);
    try {
      const out = fn();
      this.store.markChanged();
      this.store.commit();
      return out;
    } catch (err) {
      this.store.cancel();
      throw err;
    } finally {
      store.run = orig;
    }
  }

  save(force = false): { bytes: number; hash: string } {
    if (this.readOnly) throw new AsrError('E_READONLY', '只读模式不能保存');
    if (!force && this.stamp) {
      const now = statOf(this.workspace, this.file);
      if (now && (now.mtimeMs !== this.stamp.mtimeMs || now.size !== this.stamp.size)) {
        throw new AsrError('E_CONFLICT', '文件已被外部修改', { hint: '重新打开（asr_doc open）后再改，避免覆盖别人的改动' });
      }
    }
    snapshot(this.workspace, this.file);
    const res = withLock(this.workspace, this.file, () => writeDoc(this.workspace, this.file, this.doc));
    this.stamp = statOf(this.workspace, this.file);
    audit(this.workspace, { op: 'save', file: this.file, bytes: res.bytes, hash: res.hash.slice(0, 12) });
    return res;
  }

  exportHtml(out: string, opts: { presenter?: boolean; hotspots?: boolean } = {}): { file: string; bytes: number } {
    const html = exportHtml(this.doc, {
      shell: true,
      hotspots: opts.hotspots !== false,
      watermark: false,
      presenter: opts.presenter === true,
    });
    const abs = ensureInside(this.workspace, out);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, html, 'utf8');
    return { file: out, bytes: Buffer.byteLength(html) };
  }

  html(opts: { presenter?: boolean; hotspots?: boolean } = {}): string {
    return exportHtml(this.doc, {
      shell: true,
      hotspots: opts.hotspots !== false,
      watermark: false,
      presenter: opts.presenter === true,
    });
  }

  gate(opts: { presenter?: boolean } = {}): GateItem[] {
    return runGate(this.doc, this.html(opts), { shell: true, hotspots: true, watermark: false });
  }

  fingerprint(): string {
    return hashDoc(this.doc);
  }
}



