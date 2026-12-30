/**
 * 发版改版本号的唯一入口（第二十八轮）。
 *
 * 改什么：
 *   1. package.json 的 version（源码不再硬编码版本：`src/shared/version.ts` 从 package.json 读 APP_VERSION）
 *   2. CHANGELOG.md 顶部连续的「## 未发布 — 日期（标题）」段落 → 合并成 `## <新版本> — <日期>`，
 *      各轮变成 `### <标题>（<日期>）` 小标题（正文原样保留）
 *
 * 用法：
 *   npm run bump -- 0.4.0            # 指定版本
 *   npm run bump -- patch            # 0.4.0 → 0.4.1
 *   npm run bump -- minor            # 0.3.1 → 0.4.0
 *   npm run bump -- major            # 0.4.0 → 1.0.0
 *   可选：--date 2026-12-24（默认本地今天）、--no-changelog（只改版本，不动 CHANGELOG）、--dry（只打印）
 *
 * 发版顺序（见 AGENTS.md 约定）：
 *   npm run bump -- 0.4.0 → npm run build → npm run verify:version → npm run dist:win
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgPath = path.join(root, 'package.json');
const changelogPath = path.join(root, 'CHANGELOG.md');

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const valueOf = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : '';
};
const target = argv.find((a) => !a.startsWith('--') && a !== valueOf('date'));

let pkg;
try {
  pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
} catch (err) {
  console.error(`[bump] 读 package.json 失败：${err.message}`);
  process.exit(1);
}
const cur = String(pkg.version || '0.0.0');

function fail(msg) {
  console.error(`[bump] ${msg}`);
  console.error('用法：npm run bump -- <patch|minor|major|x.y.z> [--date YYYY-MM-DD] [--no-changelog] [--dry]');
  process.exit(1);
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
function nextVersion(curV, arg) {
  if (arg === 'patch' || arg === 'minor' || arg === 'major') {
    const m = SEMVER.exec(curV);
    if (!m) fail(`当前版本 ${curV} 不是 x.y.z 形式，请直接给目标版本号`);
    const [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (arg === 'major') return `${maj + 1}.0.0`;
    if (arg === 'minor') return `${maj}.${min + 1}.0`;
    return `${maj}.${min}.${pat + 1}`;
  }
  if (!arg) fail('缺少目标版本（patch / minor / major / x.y.z）');
  if (!SEMVER.test(arg)) fail(`版本号要写成 x.y.z 形式，收到：${arg}`);
  return arg;
}

const next = nextVersion(cur, target);
if (next === cur) fail(`目标版本与当前版本相同（${cur}）`);

const now = new Date();
const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const date = valueOf('date') || localDate;
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`--date 要写成 YYYY-MM-DD，收到：${date}`);

const dry = flags.has('--dry');

/** 把 CHANGELOG 顶部连续的「## 未发布 — 日期（标题）」段落合并成 `## <ver> — <date>`。 */
function mergeUnreleased(text, version, day) {
  const lines = text.split('\n');
  const first = lines.findIndex((l) => l.startsWith('## 未发布'));
  if (first < 0) return { text, merged: 0 };
  let end = lines.length;
  for (let i = first + 1; i < lines.length; i += 1) {
    if (/^## /.test(lines[i]) && !lines[i].startsWith('## 未发布')) {
      end = i;
      break;
    }
  }
  const block = lines.slice(first, end).join('\n');
  const parts = block.split(/^(?=## 未发布 — )/m).filter((p) => p.trim());
  const out = [`## ${version} — ${day}`, '', `> 本次发版合并 ${parts.length} 轮改动（各轮日期见小标题）。`, ''];
  for (const part of parts) {
    const m = /^## 未发布 — ([0-9-]+)（(.+)）[ \t]*\n?/.exec(part);
    if (!m) {
      out.push(part.trimEnd(), '');
      continue;
    }
    out.push(`### ${m[2]}（${m[1]}）`, '', part.slice(m[0].length).trim(), '');
  }
  const head = lines.slice(0, first).join('\n').replace(/\s+$/, '');
  const tail = lines.slice(end).join('\n').replace(/^\n+/, '');
  const text2 = `${head}\n\n${out.join('\n').replace(/\n+$/, '')}\n\n${tail}`;
  return { text: text2, merged: parts.length };
}

let changelogNote = '未改（--no-changelog）';
let nextChangelog = '';
if (!flags.has('--no-changelog')) {
  if (fs.existsSync(changelogPath)) {
    const src = fs.readFileSync(changelogPath, 'utf8');
    const r = mergeUnreleased(src, next, date);
    if (r.merged > 0) {
      nextChangelog = r.text;
      changelogNote = `合并「未发布」${r.merged} 轮 → ## ${next} — ${date}`;
    } else {
      changelogNote = '没找到「## 未发布」条目，CHANGELOG 没动（请手动补本次条目）';
    }
  }
}

const nextPkg = `${JSON.stringify({ ...pkg, version: next }, null, 2)}\n`;

console.log(`[bump] ${cur} → ${next}（${dry ? 'dry-run' : '写入'}）`);
console.log(`[bump] package.json：version ${cur} → ${next}`);
console.log(`[bump] CHANGELOG.md：${changelogNote}`);

if (!dry) {
  fs.writeFileSync(pkgPath, nextPkg, 'utf8');
  if (nextChangelog) fs.writeFileSync(changelogPath, nextChangelog, 'utf8');
  console.log('[bump] 下一步：npm run build && npm run verify:version && npm run dist:win');
}