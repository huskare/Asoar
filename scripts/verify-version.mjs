// 第二十八轮验证：版本号「单一来源」（package.json）在 CLI / MCP / 新建文档 / CHANGELOG 全链路一致。
// 用法：node scripts/verify-version.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version;
const CLI = path.join(ROOT, 'dist-electron', 'asoard.cjs');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  → ${detail}`}`);
};
const run = (args, opts = {}) =>
  execFileSync('node', [CLI, ...args], { cwd: ROOT, encoding: 'utf8', ...opts }).trim();

function main() {
  // 1. package.json 版本 + CHANGELOG 里有对应发版标题
  const changelog = fs.existsSync(path.join(ROOT, 'CHANGELOG.md')) ? fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8') : '';
  check(
    '1. package.json 版本是 x.y.z，且 CHANGELOG 有 `## <版本> —` 发版标题',
    /^\d+\.\d+\.\d+$/.test(VERSION) && new RegExp(`^## ${VERSION.replace(/\./g, '\\.')} — `, 'm').test(changelog),
    JSON.stringify({ version: VERSION }),
  );

  // 2. CLI 两种写法都报同一版本（含本轮修的 --version / -v，以前会落进 help）
  const vJson = JSON.parse(run(['version', '--json']));
  let dashJson = null;
  try {
    dashJson = JSON.parse(run(['--version', '--json']));
  } catch (err) {
    dashJson = { error: String(err && err.message).slice(0, 120) };
  }
  let vDash = { version: '' };
  let vShort = { version: '' };
  try {
    vDash = JSON.parse(run(['--version']));
    vShort = JSON.parse(run(['-v']));
  } catch (err) {
    vDash = { error: String(err && err.message).slice(0, 120) };
  }
  check(
    '2. asoard version / --version / -v 都报 package.json 版本',
    vJson.version === VERSION && dashJson && dashJson.version === VERSION && vDash.version === VERSION && vShort.version === VERSION,
    JSON.stringify({ pkg: VERSION, vJson: vJson.version, dash: dashJson.version, vDash: vDash.version, vShort: vShort.version }),
  );

  // 3. ops --json 的 version 与 MCP 资源 asr://schema/op 同来源
  const ops = JSON.parse(run(['ops', '--json']));
  check('3. asoard ops --json 的 version 一致', ops.version === VERSION, JSON.stringify({ pkg: VERSION, ops: ops.version }));

  // 4. 新建文档：meta.appVersion 与 list 返回值都是当前版本
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asoar-ver-'));
  run(['new', 't.as', '--workspace', dir, '--json']);
  const listed = JSON.parse(run(['list', '--workspace', dir, '--json']));
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 't.as'), 'utf8'));
  const doc = raw.doc || raw; // .as 可能是文档本体，也可能是带 doc 的信封
  const metaVer = doc.meta && doc.meta.appVersion;
  check(
    '4. 新建文档 meta.appVersion / list 返回值 = 当前版本',
    listed.length === 1 && listed[0].appVersion === VERSION && metaVer === VERSION,
    JSON.stringify({ pkg: VERSION, list: listed[0] && listed[0].appVersion, meta: metaVer }),
  );

  // 5. 源码里不许再出现「写死当前版本号」的字面量（必须走 src/shared/version.ts 的 APP_VERSION）
  const hits = [];
  const walk = (rel) => {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) return;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
      const child = path.join(rel, ent.name);
      if (ent.isDirectory()) walk(child);
      else if (/\.(ts|tsx)$/.test(ent.name)) {
        const text = fs.readFileSync(path.join(ROOT, child), 'utf8');
        if (text.includes(`'${VERSION}'`) || text.includes(`"${VERSION}"`)) hits.push(child);
      }
    }
  };
  walk('src');
  walk('electron');
  check('5. src/ 与 electron/ 没有硬编码当前版本号（统一读 APP_VERSION）', hits.length === 0, JSON.stringify({ hits }));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过（Asoar ${VERSION}）`);
  if (failed.length) process.exitCode = 1;
}



try {
  main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}