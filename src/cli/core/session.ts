import fs from 'node:fs';
import path from 'node:path';
import type { AsoarDoc, ExportRecord } from '../../model/types';
import { createBlankDoc } from '../../model/doc';
import { EditorStore } from '../../model/store';
import { exportHtml, runGate, type GateItem } from '../../export/exporter';
import { AsrError } from './errors';
import { readDoc, writeDoc, withLock, statOf, audit, hashDoc, snapshot } from './io';
import { asDocPath, ensureInside } from './paths';
import { APP_VERSION } from '../../shared/version';
import {
  isoLocalNow,
  makeExportRecord,
  readExportRecord,
  writeExportRecord,
  type ExportOptionsSnapshot,
} from '../../model/exportRecord';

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
    if (/\.asr\.json$/i.test(file)) {
      throw new AsrError('E_VALIDATE', '旧 .asr.json 只读；新建请使用 .as', { hint: 'asoard migrate old.asr.json 可迁移为 .as' });
    }
    const abs = asDocPath(workspace, file);
    if (fs.existsSync(abs)) throw new AsrError('E_CONFLICT', `文件已存在：${file}`, { hint: '换一个路径，或先删除旧文件' });
    const base = (file.split(/[\\/]/).pop() ?? file).replace(/\.as$/i, '');
    const doc = createBlankDoc(opts.name ?? base);
    const frame = doc.nodes[doc.prototype.startFrameId ?? ''];
    if (frame && (opts.w || opts.h)) {
      frame.w = opts.w ?? frame.w;
      frame.h = opts.h ?? frame.h;
    }
    doc.meta.appVersion = APP_VERSION;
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
    if (/\.asr\.json$/i.test(this.file)) {
      throw new AsrError('E_VALIDATE', '旧 .asr.json 只读，不能覆盖写入', {
        hint: '先用 asoard migrate 迁移为 .as，再修改新文件',
      });
    }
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

  exportHtml(out: string, opts: { presenter?: boolean; hotspots?: boolean; shell?: boolean; startFrameId?: string } = {}): { file: string; bytes: number } {
    const html = exportHtml(this.doc, {
      shell: opts.shell !== false,
      hotspots: opts.hotspots !== false,
      watermark: false,
      presenter: opts.presenter === true,
      // 第二十九轮：导出可指定从哪一帧开始（看弹框 / 第三帧的状态时不必改文档的 startFrameId）
      ...(opts.startFrameId ? { startFrameId: opts.startFrameId } : {}),
    });
    const abs = ensureInside(this.workspace, out);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, html, 'utf8');
    return { file: out, bytes: Buffer.byteLength(html) };
  }

  /**
   * 第三十三轮：覆盖导出 —— 直接写回文档记录的上次位置（绝对路径，允许在工作区之外）。
   * 只接受 .html / .htm；目录必须已存在（不自动建目录，方案 D6）。
   */
  exportHtmlAbs(
    abs: string,
    opts: { presenter?: boolean; hotspots?: boolean; shell?: boolean; startFrameId?: string } = {},
  ): { file: string; bytes: number } {
    if (!/\.html?$/i.test(abs)) {
      throw new AsrError('E_VALIDATE', `覆盖目标必须是 .html / .htm：${abs}`);
    }
    const dir = path.dirname(abs);
    if (!fs.existsSync(dir)) {
      throw new AsrError('E_NOT_FOUND', `上次导出目录不存在：${dir}`, {
        hint: '目录被删 / 换了电脑时不能覆盖；改用 --html <新路径> 重新导出',
      });
    }
    const html = this.html({
      presenter: opts.presenter === true,
      hotspots: opts.hotspots !== false,
      shell: opts.shell !== false,
      ...(opts.startFrameId ? { startFrameId: opts.startFrameId } : {}),
    });
    fs.writeFileSync(abs, html, 'utf8');
    return { file: abs, bytes: Buffer.byteLength(html) };
  }

  /** 第三十三轮：文档里记录的「上次导出」（export.lastHtml）；没有 / 不合法 → null。 */
  lastExport(): ExportRecord | null {
    return readExportRecord(this.doc);
  }

  /** 第三十三轮：记下本次导出（地址 + 实际生效的选项 + 字节数），只改内存文档；落盘由调用方 save()。 */
  recordExport(input: { path: string; options: ExportOptionsSnapshot; bytes?: number }): ExportRecord | null {
    const rec = makeExportRecord({ ...input, exportedAt: isoLocalNow(), appVersion: APP_VERSION });
    if (!rec) return null;
    return writeExportRecord(this.doc, rec);
  }

  html(opts: { presenter?: boolean; hotspots?: boolean; shell?: boolean; startFrameId?: string } = {}): string {
    return exportHtml(this.doc, {
      shell: opts.shell !== false,
      hotspots: opts.hotspots !== false,
      watermark: false,
      presenter: opts.presenter === true,
      ...(opts.startFrameId ? { startFrameId: opts.startFrameId } : {}),
    });
  }

  gate(opts: { presenter?: boolean; shell?: boolean } = {}): GateItem[] {
    return runGate(this.doc, this.html(opts), { shell: opts.shell !== false, hotspots: true, watermark: false });
  }

  fingerprint(): string {
    return hashDoc(this.doc);
  }
}



