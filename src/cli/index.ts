import './core/shim';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { installHeadlessShim } from './core/shim';
import { Session } from './core/session';
import { runOps, type Op } from './core/ops';
import { outline, frameDetail, containerDetail, docMap, formatMap } from './core/inspect';
import { findNodes, nodeDetail, treeIndex, treeLint, type FindQuery } from './core/query';
import { diffDocs, formatDiff } from './core/diff';
import { listDocs, readDoc, readDocLoose, lastSnapshot, restoreLastSnapshot, writeDoc } from './core/io';
import { shortGuide } from './core/guide';
import { asDocPath, withProjectExt } from './core/paths';
import { AsrError, toAsrError } from './core/errors';
import { electronBinary } from './core/electron';
import { startMcpServer } from '../mcp/server';
import authoringGuide from '../../docs/ai-authoring.md';
import { OP_SPECS, OP_HANDLES, QUICK_REF } from '../mcp/authoring';
import { APP_VERSION } from '../shared/version';
import { normalizeExportOptions, type ExportOptionsSnapshot } from '../model/exportRecord';

installHeadlessShim();

const VERSION = APP_VERSION;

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

let workspaceNoticeShown = false;

/**
 * AI-01：工作区解析。
 * 以前默认就是 cwd —— 在仓库目录里跑 `asoard inspect X:/别的目录/a.as` 直接 E_PATH（本轮自己就踩了两次）。
 * 现在：没显式给 `--workspace` / `ASOAR_WORKSPACE` 时，如果文件参数指向别的目录，自动把工作区切到那里
 * （向上找 `.asoard` / `AGENTS.md` 标记，没有就用文件所在目录），并在 stderr 提示一行。
 */
function workspaceOf(a: Args): string {
  const explicit = flag(a, 'workspace') || process.env.ASOAR_WORKSPACE;
  if (explicit) return path.resolve(explicit);
  const cwd = process.cwd();
  const cands = a._.slice(1).filter((x) => typeof x === 'string' && x && !x.startsWith('--'));
  for (const cand of cands) {
    // 句柄 / op 名 / 纯标识（如 undo 的 file 除外）都可能不是路径：只处理看起来像文件、且真有东西的
    const abs = path.resolve(cwd, cand);
    const rel = path.relative(cwd, abs);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) continue; // 就在当前目录里 → 用 cwd
    let st: fs.Stats | null = null;
    try {
      st = fs.statSync(abs);
    } catch {
      continue;
    }
    let dir = st.isDirectory() ? abs : path.dirname(abs);
    for (let i = 0; i < 6; i += 1) {
      if (fs.existsSync(path.join(dir, '.asoard')) || fs.existsSync(path.join(dir, 'AGENTS.md'))) break;
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    if (!workspaceNoticeShown) {
      workspaceNoticeShown = true;
      process.stderr.write(`[asoard] 目标不在当前目录，已自动把工作区设为 ${dir}（可用 --workspace 覆盖）\n`);
    }
    return dir;
  }
  return cwd;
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

function shot(html: string, png: string, w: number, h: number, scale: number, wait: number, extra?: string): void {
  const script = path.join(projectRoot(), 'scripts', 'shot-page.cjs');
  if (!fs.existsSync(script)) throw new AsrError('E_INTERNAL', `截图脚本缺失：${script}`);
  // 截图必须让 Electron 以 GUI 模式启动：父进程（如 IDE / AI 宿主）常带
  // ELECTRON_RUN_AS_NODE=1，子进程继承后 require('electron') 只会拿到路径字符串，
  // shot-page.cjs 里的 app/BrowserWindow 均为 undefined，表现为 c._load 崩溃。
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = [script, html, png, String(w), String(h), String(scale), String(wait)];
  if (extra) args.push(extra);
  const r = spawnSync(electronBin(), args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: 180_000,
    env,
  });
  if (r.status !== 0) {
    throw new AsrError('E_INTERNAL', `截图失败：${(r.stderr || r.stdout || '').slice(-300)}`);
  }
  if (!fs.existsSync(png)) throw new AsrError('E_INTERNAL', '截图没有产出文件');
}

/** O9：`--states "a,b+c,d=label"` → [{label, steps}]（每步按 id / data-nname / CSS 选择器点一下）。 */
function parseStates(spec: string): Array<{ label: string; steps: string[] }> {
  return spec
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((item) => {
      const eq = item.indexOf('=');
      const label = eq > 0 ? item.slice(0, eq).trim() : item;
      const steps = (eq > 0 ? item.slice(eq + 1) : item)
        .split('+')
        .map((x) => x.trim())
        .filter(Boolean);
      return { label, steps };
    });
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
  if (!file) throw new AsrError('E_ARGS', '用法：asoard inspect <file.as> [--frame id | --node id] [--depth 2] [--limit N] [--all] [--brief]');
  const s = Session.open(workspaceOf(a), file, true);
  const brief = has(a, 'brief');
  const depth = has(a, 'all') ? 12 : Number(flag(a, 'depth') || '2');
  const limit = Number(flag(a, 'limit') || '0');
  if (flag(a, 'node')) {
    print(containerDetail(s, flag(a, 'node'), depth, limit, brief), true);
  } else if (flag(a, 'frame')) {
    print(frameDetail(s, flag(a, 'frame'), depth, limit, brief), true);
  } else print(outline(s), true);
  return 0;
}

/** N-05：一屏的工程地图（帧 / 浮窗 / 面板 / 表格 / 数据集 / 控件 / 连线）。 */
function cmdMap(a: Args): number {
  const file = a._[1];
  if (!file) throw new AsrError('E_ARGS', '用法：asoard map <file.as> [--json]');
  const s = Session.open(workspaceOf(a), file, true);
  const m = docMap(s);
  if (has(a, 'json')) print({ ok: true, ...m }, true);
  else print(formatMap(m), false);
  return 0;
}

function findQueryOf(a: Args): FindQuery {
  const q: FindQuery = {
    frame: flag(a, 'frame') || undefined,
    type: flag(a, 'type') || undefined,
    text: flag(a, 'text') || undefined,
    name: flag(a, 'name') || undefined,
    namePrefix: flag(a, 'namePrefix') || flag(a, 'name-prefix') || flag(a, 'prefix') || undefined,
    style: flag(a, 'style') || undefined,
    has: flag(a, 'has') || undefined,
    id: flag(a, 'id') || undefined,
  };
  if (has(a, 'visible')) q.visible = flag(a, 'visible') !== 'false';
  if (has(a, 'hidden')) q.visible = false;
  if (has(a, 'limit')) q.limit = Number(flag(a, 'limit') || '0');
  return q;
}

function cmdFind(a: Args): number {
  const file = a._[1];
  if (!file) {
    throw new AsrError('E_ARGS', '用法：asoard find <file.as> [--text 文案] [--name 名字] [--namePrefix 前缀] [--type 类型] [--style 样式] [--has control|table|float|panel|list] [--frame id] [--limit N] [--json]', {
      hint: '命中一律带祖先路径（重名也能唯一指认）：文件生成 / G.dlg.genPick / … / 字段标签',
    });
  }
  const s = Session.open(workspaceOf(a), file, true);
  const hits = findNodes(s.doc, findQueryOf(a));
  if (has(a, 'json')) {
    print({ ok: true, count: hits.length, hits }, true);
    return 0;
  }
  for (const h of hits) {
    const tags = [h.tags?.length ? `[${h.tags.join(',')}]` : '', h.links ? `links=${h.links}` : '', h.hidden ? 'hidden' : ''].filter(Boolean).join(' ');
    process.stdout.write(`${h.id}  ${h.type.padEnd(6)} 「${h.name}」  @ ${h.path}${h.text !== undefined ? `  “${h.text}”` : ''}${tags ? `  ${tags}` : ''}\n`);
  }
  process.stdout.write(`共 ${hits.length} 条${hits.length >= 50 && !has(a, 'limit') ? '（默认上限 50，--limit 0 看全部）' : ''}\n`);
  return 0;
}

function cmdNode(a: Args): number {
  const file = a._[1];
  const ref = a._[2];
  if (!file || !ref) throw new AsrError('E_ARGS', '用法：asoard node <file.as> <节点 id 或唯一名字> [--json]');
  const s = Session.open(workspaceOf(a), file, true);
  const d = nodeDetail(s.doc, ref);
  print(d, true);
  return 0;
}

function cmdDiff(a: Args): number {
  const ws = workspaceOf(a);
  const against = flag(a, 'against');
  let fa = a._[1];
  let fb = a._[2];
  if (against && !fb) {
    // N-02：`asoard diff <新.as> --against last`（拿最近一份留档比）或 `--against <旧.as|快照.json>`
    if (!fa) throw new AsrError('E_ARGS', '用法：asoard diff <新.as> --against last|<旧.as / 快照>');
    const old = against === 'last' ? lastSnapshot(ws, fa) : against;
    if (!old) throw new AsrError('E_NOT_FOUND', `没有 ${fa} 的留档可对比（.asoard/snapshots/ 里没有）`, { hint: 'asoard 保存过一次就会自动留档' });
    fb = fa;
    fa = old;
  }
  if (!fa || !fb) {
    throw new AsrError('E_ARGS', '用法：asoard diff <旧.as> <新.as> [--limit 40] [--json]；或 asoard diff <新.as> --against last');
  }
  const A = readDocLoose(ws, fa).doc;
  const B = readDocLoose(ws, fb).doc;
  const d = diffDocs(A, B);
  if (has(a, 'json')) print({ ok: true, against: against || undefined, ...d }, true);
  else print(formatDiff(d, A, B, Number(flag(a, 'limit') || '40')), false);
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

function cmdFix(a: Args): number {
  const file = a._[1];
  if (!file) throw new AsrError('E_ARGS', '用法：asoard fix <file.as> [--prune] [--repair] [--drop-loose] [--repack] [--dry]');
  const s = Session.open(workspaceOf(a), file);
  const dry = has(a, 'dry');
  const out: Record<string, unknown> = { ok: true };
  // 第三十一轮：`--repack` 不动语义，只按当前落盘口径（compact 规则 + 默认值不落盘）重写一遍
  // —— 给「被旧版/桌面端存肿了的文件」瘦身用（V5 950 KB → 580 KB）。
  if (has(a, 'repack')) {
    if (dry) {
      out.dry = true;
      out.note = '--repack 会按当前紧凑规则重写文件（语义不变）';
    } else {
      const r = s.save(true);
      out.repacked = { bytes: r.bytes };
    }
  }
  // --- 结构体检 / 修复（O7，第二十九轮）: parentId 对齐 children；可选删游离节点 ---
  if (has(a, 'repair') || has(a, 'drop-loose')) {
    const lint = treeLint(s.doc);
    out.structure = {
      parentMismatch: lint.parentMismatch.length,
      loose: lint.loose.length,
      danglingChildren: lint.danglingChildren.length,
    };
    if (dry) {
      out.dry = true;
      out.wouldFix = {
        parentId: lint.parentMismatch.filter((m) => m.listedBy.length > 0).length,
        danglingChildren: lint.danglingChildren.length,
        looseDropped: has(a, 'drop-loose') ? lint.loose.length : 0,
      };
    } else {
      const r = s.transact('修复结构', () => {
        const idx = treeIndex(s.doc);
        let fixed = 0;
        for (const n of Object.values(s.doc.nodes)) {
          const listedBy = idx.parentViaChildren.get(n.id) ?? [];
          if (listedBy.length) {
            if (n.parentId !== listedBy[0]) {
              n.parentId = listedBy[0];
              fixed += 1;
            }
          } else if (n.parentId && !s.doc.nodes[n.parentId]) {
            n.parentId = null;
            fixed += 1;
          }
        }
        // BUG-04：`--repair` 也修悬空子引用（children 里指向已删节点的 id）——以前只改 parentId。
        let dangling = 0;
        for (const n of Object.values(s.doc.nodes)) {
          if (!n.children?.length) continue;
          const keep = n.children.filter((c) => !!s.doc.nodes[c]);
          if (keep.length !== n.children.length) {
            dangling += n.children.length - keep.length;
            n.children = keep;
          }
        }
        let dropped = 0;
        if (has(a, 'drop-loose')) {
          for (const l of lint.loose) {
            delete s.doc.nodes[l.id];
            dropped += 1;
          }
        }
        return { fixed, dropped, dangling };
      });
      const rep: Record<string, number> = { parentId: r.fixed, danglingChildren: r.dangling, looseDropped: r.dropped };
      out.repaired = rep;
      if (r.dropped > 0) {
        // 删了节点以后，指向它们的连线也得清掉（只删坏掉的步骤 / 整条）。
        const pr = s.transact('清掉指向游离节点的连线', () => s.store.pruneDangling());
        rep.links = pr.links;
        rep.steps = pr.steps;
      }
      // PERF-03：空跑（什么都没修）不写盘、不留档、不动 mtime。
      const changed = r.fixed + r.dropped + r.dangling + (rep.links ?? 0) + (rep.steps ?? 0) > 0;
      if (changed) {
        s.save(true);
        out.saved = true;
      } else {
        out.saved = false;
        out.note = '结构已一致，未写盘';
      }
    }
  }
  // --- 悬空交互引用（原有的 --prune） ---
  const before = s.store.danglingRefs().length;
  if (!before) {
    if (has(a, 'repair') || has(a, 'drop-loose') || has(a, 'repack')) print(out, has(a, 'json'));
    else print({ ok: true, dangling: before, note: '没有悬空引用' }, has(a, 'json'));
    return 0;
  }
  if (dry || !has(a, 'prune')) {
    out.dangling = before;
    if (!has(a, 'repair')) out.dry = true;
    out.note = '加 --prune 才会清掉悬空引用（主线坏掉整条删、后续步骤坏掉只删那一步）';
    print(out, has(a, 'json'));
    return 0;
  }
  const r = s.transact('清理悬空引用', () => s.store.pruneDangling());
  s.save(true);
  out.pruned = { links: r.links, steps: r.steps };
  out.left = s.store.danglingRefs().length;
  print(out, has(a, 'json'));
  return 0;
}

function cmdExport(a: Args): number {
  const file = a._[1];
  if (!file) throw new AsrError('E_ARGS', '用法：asoard export <file.as> --html out.html [--png out.png] | asoard export <file.as> --last（覆盖上次导出位置）');
  const wantLast = has(a, 'last');
  const htmlOut = flag(a, 'html');
  if (wantLast && htmlOut) {
    throw new AsrError('E_ARGS', '--last 与 --html 不能同时给（二选一）', {
      hint: '覆盖上次位置用 --last；导出到新位置用 --html out/xxx.html',
    });
  }
  if (!wantLast && !htmlOut) throw new AsrError('E_ARGS', '缺少 --html out.html（或用 --last 覆盖上次导出位置）');
  const ws = workspaceOf(a);
  // 第三十三轮：导出成功后要把记录写回 .as → 不再是只读会话。
  const s = Session.open(ws, file, false);
  let res: { file: string; bytes: number };
  let opts: ExportOptionsSnapshot;
  let absTarget: string;
  if (wantLast) {
    const rec = s.lastExport();
    if (!rec) {
      throw new AsrError('E_NOT_FOUND', '还没有导出记录（.as 里没有 export.lastHtml）', {
        hint: '先 asoard export <file.as> --html out/xxx.html 导出一次，或直接指定 --html',
      });
    }
    const fromRec = normalizeExportOptions(rec.options);
    // 显式参数优先于记录里的选项；实际生效的选项写回记录
    const startId = flag(a, 'start') || fromRec.startFrameId || undefined;
    opts = {
      shell: has(a, 'no-shell') ? false : fromRec.shell,
      hotspots: has(a, 'no-hotspots') ? false : fromRec.hotspots,
      watermark: fromRec.watermark,
      ...(has(a, 'presenter') || fromRec.presenter ? { presenter: true } : {}),
      ...(startId ? { startFrameId: startId } : {}),
    };
    res = s.exportHtmlAbs(rec.path, opts);
    absTarget = rec.path;
  } else {
    const startId = flag(a, 'start') || undefined;
    opts = {
      shell: !has(a, 'no-shell'),
      hotspots: !has(a, 'no-hotspots'),
      watermark: false,
      ...(has(a, 'presenter') ? { presenter: true } : {}),
      ...(startId ? { startFrameId: startId } : {}),
    };
    res = s.exportHtml(htmlOut, opts);
    absTarget = path.resolve(ws, htmlOut);
  }
  const out: Record<string, unknown> = { ok: true, html: res.file, bytes: res.bytes };
  if (wantLast) out.overwritten = true;
  // 第三十三轮：导出成功即记账 —— 把绝对路径 + 实际生效选项写回 .as 的 export.lastHtml 并保存；
  // --no-record 可关闭。旧 .asr.json 只读、不记账。
  let recorded: { path: string; exportedAt: string } | null = null;
  let recordNote = '';
  if (!has(a, 'no-record') && !/\.asr\.json$/i.test(file)) {
    const r = s.recordExport({ path: absTarget, options: opts, bytes: res.bytes });
    if (r) {
      try {
        s.save(true);
        recorded = { path: r.path, exportedAt: r.exportedAt };
      } catch (err) {
        recordNote = `HTML 已导出，但导出记录未能写回 .as：${err instanceof Error ? err.message : String(err)}`;
        process.stderr.write(`[asoard] ${recordNote}\n`);
      }
    }
  }
  if (has(a, 'no-record') || /\.asr\.json$/i.test(file)) out.recorded = null;
  else if (recorded) out.recorded = recorded;
  if (recordNote) out.recordError = recordNote;
  if (has(a, 'gate')) {
    const items = s.gate();
    out.gate = items.map((i) => ({ id: i.id, pass: i.pass, severity: i.severity ?? 'block' }));
    out.blocked = items.some((i) => !i.pass && i.severity !== 'warn');
  }
  if (has(a, 'png')) {
    const absHtml = wantLast ? res.file : path.resolve(ws, htmlOut);
    const absPng = path.resolve(ws, flag(a, 'png'));
    shot(absHtml, absPng, Number(flag(a, 'w') || '390'), Number(flag(a, 'h') || '844'), Number(flag(a, 'scale') || '2'), Number(flag(a, 'wait') || '700'));
    out.png = flag(a, 'png');
  }
  print(out, has(a, 'json'));
  // BUG-03：--gate 查出阻断项时退出码 2（以前算了 blocked 却仍 return 0，脚本里当不了闸门）。
  return out.blocked ? 2 : 0;
}

function cmdShot(a: Args): number {
  const html = a._[1];
  const png = flag(a, 'png');
  if (!html || !png) {
    throw new AsrError('E_ARGS', '用法：asoard shot <page.html> --png out.png [--w 390 --h 844 --scale 2] [--states "a,b+c,d=label+id"] [--cols 2]');
  }
  const w = Number(flag(a, 'w') || '390');
  const h = Number(flag(a, 'h') || '844');
  const scale = Number(flag(a, 'scale') || '2');
  const wait = Number(flag(a, 'wait') || '700');
  const absHtml = path.resolve(workspaceOf(a), html);
  const absPng = path.resolve(workspaceOf(a), png);
  if (has(a, 'states')) {
    const states = parseStates(flag(a, 'states'));
    if (!states.length) throw new AsrError('E_VALIDATE', '--states 是空的', { hint: '例：--states "genPick,groupMgr,groupMgr+chk"' });
    const cfg = JSON.stringify({ states, cols: Number(flag(a, 'cols') || '2') });
    shot(absHtml, absPng, w, h, scale, wait, cfg);
    print({ ok: true, png, states: states.map((x) => x.label), cols: Number(flag(a, 'cols') || '2') }, has(a, 'json'));
    return 0;
  }
  shot(absHtml, absPng, w, h, scale, wait);
  print({ ok: true, png }, has(a, 'json'));
  return 0;
}

function cmdGuide(a: Args): number {
  // AI-03：`--short` 只取 §0 铁律 + §1 工作流 + §10 交付前清单（≈ 全文 1/5），日常改动够用。
  const text = has(a, 'short') ? shortGuide() : authoringGuide;
  if (has(a, 'json')) {
    print({ ok: true, version: VERSION, short: has(a, 'short'), bytes: Buffer.byteLength(text), guide: text }, true);
  } else {
    print(text, false);
  }
  return 0;
}

function cmdOps(a: Args): number {
  // AI-03：`asoard ops <名字>` 单条 / 前缀过滤（如 `ops table` 看 table.* 全部），不用每次拉 43 KB。
  const want = typeof a._[1] === 'string' ? a._[1] : '';
  if (want) {
    const hit = OP_SPECS.filter((o) => o.name === want || o.name.startsWith(`${want}.`));
    if (!hit.length) {
      throw new AsrError('E_NOT_FOUND', `没有这个 op：${want}`, { hint: `可用：${OP_SPECS.map((o) => o.name).join(' ')}` });
    }
    if (has(a, 'json')) print({ version: VERSION, handles: OP_HANDLES, ops: hit }, true);
    else {
      print(
        hit
          .map(
            (s) =>
              `${s.name}\n  ${s.summary}\n  参数：${Object.entries(s.params)
                .map(([k, p]) => `${k}${p.required ? '*' : ''}:${p.type}`)
                .join(' ')}\n  示例：${JSON.stringify(s.example ?? { op: s.name })}`,
          )
          .join('\n'),
        false,
      );
    }
    return 0;
  }
  print({ version: VERSION, handles: OP_HANDLES, quickRef: QUICK_REF, ops: OP_SPECS }, has(a, 'json'));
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
  // O4：整批都是 dryRun（只看不写）时不要落盘——否则一次 dryRun 也会改文件时间戳与留档。
  const allDry = (plan.ops ?? []).length > 0 && (plan.ops ?? []).every((o) => (o as Record<string, unknown>).dryRun === true);
  if (!allDry) s.save(true);
  const out: Record<string, unknown> = { ok: true, doc: plan.doc, ops: results.length, saved: !allDry, results: results.map((r) => (r.data === undefined ? r.note : { note: r.note, data: r.data })) };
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
  // 第二十八轮：`--version` / `-v` 之前落进 help（parseArgs 把 `--version` 当布尔开关，`_` 为空）—— 这里提前处理。
  if (argv.includes('--version') || argv.includes('-v') || cmd === 'version') {
    print({ name: 'asoard', version: VERSION, node: process.version }, has(a, 'json'));
    return;
  }
  if (cmd === 'mcp') {
    startMcpServer({ workspace: workspaceOf(a), doc: flag(a, 'doc') || undefined, readOnly: has(a, 'read-only') });
    return;
  }
  const table: Record<string, (x: Args) => number> = {
    guide: cmdGuide,
    ops: cmdOps,
    new: cmdNew,
    migrate: cmdMigrate,
    list: cmdList,
    map: cmdMap,
    inspect: cmdInspect,
    find: cmdFind,
    node: cmdNode,
    diff: cmdDiff,
    run: cmdRun,
    export: cmdExport,
    shot: cmdShot,
    gate: cmdGate,
    fix: cmdFix,
    undo: cmdUndo,
  };
  if (cmd === 'help' || !table[cmd]) {
    print(
      [
        'asoard — Asoar 的 AI 直连入口',
        '',
        '  asoard guide [--short]            # 【必读】AI 作者规范（--short = 铁律+工作流+交付清单，约全文 1/5）',
        '  asoard ops [<名字或前缀>] [--json]  # 列全部 op；给名字/前缀（如 table）只看这一类',
        '',
        '  asoard new <file.as> [--name 名称] [--size 390x844] [--frames 3]',
        '  asoard migrate <old.asr.json> [out.as] [--force]',
        '  asoard list [--json]',
        '  asoard map <file.as> [--json]           # 一屏的工程地图：帧/浮窗/面板/表格/数据集/控件/连线',
        '  asoard inspect <file.as> [--frame id | --node id] [--depth 2] [--limit N] [--all] [--brief]   # 大纲 / 单帧或任意子树（--brief 省掉坐标与外观）',
        '  asoard find <file.as> --text 文案 | --name 名字 | --namePrefix 前缀 | --type 类型 | --style 样式 | --has control|table|float|panel|list [--frame id] [--limit N]  # 语义查找，命中带祖先路径',
        '  asoard node <file.as> <id 或唯一名字>  # 单节点详情：解析后样式 / 控件 / 表格 / 浮窗 / 面板 / 连线 / 父链',
        '  asoard diff <旧.as> <新.as> [--limit N]  # 语义差异：节点 / 连线 / 数据集 / 样式（按祖先路径）',
        '  asoard diff <新.as> --against last        # 与最近一份留档比（也接受旧 .as / 快照 .json 路径）',
        '  asoard run <plan.json> [--json]  # 原子执行 ops（plan 格式见 guide §1.3）',
        '  asoard export <file.as> --html out.html [--png out.png --w 宽 --h 高 --scale 2 --no-shell] [--start 帧id] [--gate] [--no-record]  # 导出并记下位置到 .as；--gate 有阻断项 → 退出码 2',
        '               <file.as> --last  # 覆盖导出：直接写回 .as 记录的 export.lastHtml.path（不弹保存框、允许工作区外）',
        '  asoard gate <file.as>            # 退出码 2 = 有阻断项',
        '  asoard fix <file.as> [--prune] [--repair] [--drop-loose] [--repack] [--dry]  # --prune 清悬空引用；--repair 对齐 parentId + 清悬空子引用；--drop-loose 删游离节点；--repack 按当前紧凑规则重写',
        '  asoard shot <page.html> --png out.png [--w 390 --h 844 --scale 2] [--states "a,b+c,标签=步骤+步骤"] [--cols 2]  # --states：多态拼成一张对比图',
        '  asoard undo <file.as>',
        '  asoard mcp [--doc file.as] [--read-only] [--workspace 目录]',
        '',
        '铁律：用 ops/MCP 改文件，不手写 .as；表格/控件只用 preset.insert；link 只挂叶子图元；交付前 gate + 导出 PNG 看图。',
        '公共参数：--workspace <目录>（缺省=当前目录；文件在别的目录时自动切到该目录） --json（机器可读输出）',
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




