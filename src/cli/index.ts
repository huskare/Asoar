import './core/shim';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { installHeadlessShim } from './core/shim';
import { Session } from './core/session';
import { runOps, type Op } from './core/ops';
import { outline, frameDetail } from './core/inspect';
import { listDocs, readDoc, restoreLastSnapshot, writeDoc } from './core/io';
import { asDocPath, withProjectExt } from './core/paths';
import { AsrError, toAsrError } from './core/errors';
import { electronBinary } from './core/electron';
import { startMcpServer } from '../mcp/server';

installHeadlessShim();

const VERSION = '0.2.3';

interface Args {
  _: string[];
  [k: string]: string | boolean | string[];
}

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
      else {
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          out[a.slice(2)] = next;
          i += 1;
        } else out[a.slice(2)] = true;
      }
    } else out._.push(a);
  }
  return out;
}

const flag = (a: Args, k: string): string => (typeof a[k] === 'string' ? (a[k] as string) : '');
const has = (a: Args, k: string): boolean => !!a[k];

function projectRoot(): string {
  if (process.env.ASOAR_ROOT) return process.env.ASOAR_ROOT;
  return path.resolve(__dirname, '..');
}

function workspaceOf(a: Args): string {
  return path.resolve(flag(a, 'workspace') || process.env.ASOAR_WORKSPACE || process.cwd());
}

function electronBin(): string {
  const bin = electronBinary(projectRoot());
  if (!bin) {
    throw new AsrError('E_INTERNAL', '找不到 Electron 运行时（截图需要）', {
      hint: '设置 ASOAR_ELECTRON 指向 Asoar.exe 或 electron 可执行文件',
    });
  }
  return bin;
}

function shot(html: string, png: string, w: number, h: number, scale: number, wait: number): void {
  const script = path.join(projectRoot(), 'scripts', 'shot-page.cjs');
  if (!fs.existsSync(script)) throw new AsrError('E_INTERNAL', `截图脚本缺失：${script}`);
  const r = spawnSync(electronBin(), [script, html, png, String(w), String(h), String(scale), String(wait)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0) {
    throw new AsrError('E_INTERNAL', `截图失败：${(r.stderr || r.stdout || '').slice(-300)}`);
  }
  if (!fs.existsSync(png)) throw new AsrError('E_INTERNAL', '截图没有产出文件');
}

function print(obj: unknown, json: boolean): void {
  if (json) process.stdout.write(`${JSON.stringify(obj)}\n`);
  else if (typeof obj === 'string') process.stdout.write(`${obj}\n`);
  else process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

function sizeOf(a: Args, dflt: [number, number]): [number, number] {
  const s = flag(a, 'size');
  if (!s) return dflt;
  const m = /^(\d+)[x×](\d+)$/.exec(s);
  if (!m) throw new AsrError('E_ARGS', `--size 格式应为 390x844，收到 ${s}`);
  return [Number(m[1]), Number(m[2])];
}

function cmdMigrate(a: Args): number {
  const src = a._[1];
  if (!src) throw new AsrError('E_ARGS', '用法：asoard migrate <old.asr.json> [out.as]');
  const out = a._[2] || src.replace(/\.asr\.json$/i, '.as');
  if (!/\.as$/i.test(out)) throw new AsrError('E_VALIDATE', `迁移目标必须是 .as：${out}`);
  if (out === src) throw new AsrError('E_VALIDATE', '源和目标相同，迁移不会覆盖原文件');
  const workspace = workspaceOf(a);
  const loaded = readDoc(workspace, src);
  loaded.doc.meta.appVersion = VERSION;
  const abs = asDocPath(workspace, out);
  if (fs.existsSync(abs) && !has(a, 'force')) {
    throw new AsrError('E_CONFLICT', `目标已存在：${out}`, { hint: '换一个目标，或加 --force 覆盖' });
  }
  const res = writeDoc(workspace, out, loaded.doc);
  print({ ok: true, from: src, to: out, bytes: res.bytes }, has(a, 'json'));
  return 0;
}

function cmdNew(a: Args): number {
  const raw = a._[1];
  if (!raw) throw new AsrError('E_ARGS', '用法：asoard new <file.as> [--name 名称] [--size 390x844]');
  if (/\.asr\.json$/i.test(raw)) {
    throw new AsrError('E_VALIDATE', '旧 .asr.json 只读；新建请使用 .as', { hint: 'asoard migrate old.asr.json' });
  }
  const file = withProjectExt(raw);
  const [w, h] = sizeOf(a, [390, 844]);
  const s = Session.create(workspaceOf(a), file, { name: flag(a, 'name') || undefined, w, h });
  const frames = Number(flag(a, 'frames') || '1');
  for (let i = 1; i < frames; i += 1) {
    s.transact('补画板', () => {
      s.store.addFrame({ x: i * (w + 48), y: 0, w, h }, `画板 ${i + 1}`);
    });
  }
  s.save(true);
  print({ ok: true, file, frames: s.store.pageFrames().length, size: `${w}x${h}` }, has(a, 'json'));
  return 0;
}

function cmdList(a: Args): number {
  const items = listDocs(workspaceOf(a));
  if (has(a, 'json')) print(items, true);
  else if (!items.length) print('（工作区里还没有 .as）', false);
  else print(items.map((d) => `${d.file}  ${d.name}  ${d.frames} 帧  ${(d.bytes / 1024).toFixed(1)}KB  v${d.appVersion}`).join('\n'), false);
  return 0;
}

function cmdInspect(a: Args): number {
  const file = a._[1];
  if (!file) throw new AsrError('E_ARGS', '用法：asoard inspect <file.as> [--frame id] [--depth 2]');
  const s = Session.open(workspaceOf(a), file, true);
  const out = flag(a, 'frame') ? frameDetail(s, flag(a, 'frame'), Number(flag(a, 'depth') || '2')) : outline(s);
  print(out, true);
  return 0;
}

function cmdGate(a: Args): number {
  const file = a._[1];
  if (!file) throw new AsrError('E_ARGS', '用法：asoard gate <file.as>');
  const s = Session.open(workspaceOf(a), file, true);
  const items = s.gate();
  print(items, true);
  return items.some((i) => !i.pass && i.severity !== 'warn') ? 2 : 0;
}

function cmdExport(a: Args): number {
  const file = a._[1];
  if (!file) throw new AsrError('E_ARGS', '用法：asoard export <file.as> --html out.html [--png out.png]');
  const s = Session.open(workspaceOf(a), file, true);
  const htmlOut = flag(a, 'html');
  if (!htmlOut) throw new AsrError('E_ARGS', '缺少 --html out.html');
  const res = s.exportHtml(htmlOut, { presenter: has(a, 'presenter'), shell: !has(a, 'no-shell'), hotspots: !has(a, 'no-hotspots') });
  const out: Record<string, unknown> = { ok: true, html: res.file, bytes: res.bytes };
  if (has(a, 'gate')) {
    const items = s.gate();
    out.gate = items.map((i) => ({ id: i.id, pass: i.pass, severity: i.severity ?? 'block' }));
    out.blocked = items.some((i) => !i.pass && i.severity !== 'warn');
  }
  if (has(a, 'png')) {
    const absHtml = path.resolve(workspaceOf(a), htmlOut);
    const absPng = path.resolve(workspaceOf(a), flag(a, 'png'));
    shot(absHtml, absPng, Number(flag(a, 'w') || '390'), Number(flag(a, 'h') || '844'), Number(flag(a, 'scale') || '2'), Number(flag(a, 'wait') || '700'));
    out.png = flag(a, 'png');
  }
  print(out, has(a, 'json'));
  return 0;
}

function cmdShot(a: Args): number {
  const html = a._[1];
  const png = flag(a, 'png');
  if (!html || !png) throw new AsrError('E_ARGS', '用法：asoard shot <page.html> --png out.png [--w 390 --h 844 --scale 2]');
  shot(path.resolve(workspaceOf(a), html), path.resolve(workspaceOf(a), png), Number(flag(a, 'w') || '390'), Number(flag(a, 'h') || '844'), Number(flag(a, 'scale') || '2'), Number(flag(a, 'wait') || '700'));
  print({ ok: true, png }, has(a, 'json'));
  return 0;
}

function cmdUndo(a: Args): number {
  const file = a._[1];
  if (!file) throw new AsrError('E_ARGS', '用法：asoard undo <file.as>');
  if (/\.asr\.json$/i.test(file)) {
    throw new AsrError('E_VALIDATE', '旧 .asr.json 只读；先迁移为 .as 再回退', {
      hint: `asoard migrate ${file}`,
    });
  }
  const r = restoreLastSnapshot(workspaceOf(a), file);
  if (!r.restored) {
    print({ ok: true, undone: 0, note: '没有留档可回退（第一次保存前没有旧版本）' }, has(a, 'json'));
    return 0;
  }
  print({ ok: true, undone: 1, at: r.at, note: '已回到上一份留档' }, has(a, 'json'));
  return 0;
}

function cmdRun(a: Args): number {
  const planFile = a._[1];
  if (!planFile) throw new AsrError('E_ARGS', '用法：asoard run <plan.json>');
  const ws = workspaceOf(a);
  const planAbs = path.resolve(ws, planFile);
  const plan = JSON.parse(fs.readFileSync(planAbs, 'utf8')) as {
    doc: string;
    name?: string;
    size?: string;
    create?: boolean;
    ops?: Op[];
    export?: { html?: string; png?: string; frame?: number; w?: number; h?: number; presenter?: boolean; shell?: boolean };
    gate?: boolean;
  };
  if (!plan.doc) throw new AsrError('E_VALIDATE', 'plan 缺少 doc 字段');
  const exists = fs.existsSync(path.resolve(ws, plan.doc));
  let s: Session;
  if (!exists && plan.create !== false) {
    const m = /^(\d+)[x×](\d+)$/.exec(plan.size ?? '390x844');
    s = Session.create(ws, plan.doc, { name: plan.name ?? plan.doc, w: Number(m?.[1] ?? 390), h: Number(m?.[2] ?? 844) });
  } else {
    s = Session.open(ws, plan.doc);
  }
  const { results } = runOps(s, plan.ops ?? [], plan.name ? `生成 ${plan.name}` : '批量编辑');
  s.save(true);
  const out: Record<string, unknown> = { ok: true, doc: plan.doc, ops: results.length, saved: true, results: results.map((r) => r.note) };
  if (plan.export?.html) {
    const r = s.exportHtml(plan.export.html, { presenter: plan.export.presenter === true, shell: plan.export.shell !== false });
    out.html = { file: r.file, bytes: r.bytes };
    if (plan.export.png) {
      const absHtml = path.resolve(ws, plan.export.html);
      const absPng = path.resolve(ws, plan.export.png);
      shot(absHtml, absPng, plan.export.w ?? 390, plan.export.h ?? 844, 2, 800);
      out.png = plan.export.png;
    }
  }
  if (plan.gate) {
    const items = s.gate();
    const blocked = items.filter((i) => !i.pass && i.severity !== 'warn');
    out.gate = { pass: items.length - blocked.length, total: items.length, blocked: blocked.map((b) => b.id) };
    if (blocked.length) {
      print(out, has(a, 'json'));
      return 2;
    }
  }
  print(out, has(a, 'json'));
  return 0;
}

function main(): void {
  const argv = process.argv.slice(2);
  const a = parseArgs(argv);
  const cmd = a._[0] ?? 'help';
  if (cmd === 'mcp') {
    startMcpServer({ workspace: workspaceOf(a), doc: flag(a, 'doc') || undefined, readOnly: has(a, 'read-only') });
    return;
  }
  const table: Record<string, (x: Args) => number> = {
    new: cmdNew,
    migrate: cmdMigrate,
    list: cmdList,
    inspect: cmdInspect,
    run: cmdRun,
    export: cmdExport,
    shot: cmdShot,
    gate: cmdGate,
    undo: cmdUndo,
  };
  if (cmd === 'version' || cmd === '--version' || cmd === '-v') {
    print({ name: 'asoard', version: VERSION, node: process.version }, has(a, 'json'));
    return;
  }
  if (cmd === 'help' || !table[cmd]) {
    print(
      [
        'asoard — Asoar 的 AI 直连入口',
        '',
        '  asoard new <file.as> [--name 名称] [--size 390x844] [--frames 3]',
        '  asoard migrate <old.asr.json> [out.as] [--force]',
        '  asoard list [--json]',
        '  asoard inspect <file.as> [--frame id] [--depth 2]',
        '  asoard run <plan.json> [--json]',
        '  asoard export <file.as> --html out.html [--png out.png] [--gate]',
        '  asoard gate <file.as>            # 退出码 2 = 有阻断项',
        '  asoard shot <page.html> --png out.png [--w 390 --h 844 --scale 2]',
        '  asoard undo <file.as>',
        '  asoard mcp [--doc file.as] [--read-only] [--workspace 目录]',
        '',
        '公共参数：--workspace <目录>（默认当前目录） --json（机器可读输出）',
      ].join('\n'),
      false,
    );
    process.exitCode = table[cmd] || cmd === 'help' ? 0 : 1;
    return;
  }
  try {
    process.exitCode = table[cmd](a);
  } catch (err) {
    const e = toAsrError(err);
    process.stderr.write(`${JSON.stringify(e.toJSON())}\n`);
    process.exitCode = 1;
  }
}

// 只有直接执行才跑 main，被 mcp 复用时不重复解析参数。
if (require.main === module) main();

export { main };




