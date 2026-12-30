// 第二十四轮验证（第二十八轮扩充到 15 条）：AI 工作目录 README / AGENTS 同步（纯 Node，不需要 Electron 窗口）。
//
// 用法：
//   node scripts/verify-workspace-readme.cjs            # 跑 15 条验收（临时目录，不碰真实工作区）
//   node scripts/verify-workspace-readme.cjs --sync <目录>   # 对真实目录执行一次同步（等同于 App 启动时那一步）
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execSync } = require('node:child_process');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, '.verify', 'tmp', 'workspace-readme');
const VERSION = require(path.join(ROOT, 'package.json')).version;

const args = process.argv.slice(2);
const syncIdx = args.indexOf('--sync');

function buildBundles() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const mainOut = path.join(OUT_DIR, 'workspaceReadme.cjs');
  const sharedOut = path.join(OUT_DIR, 'shared.cjs');
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'electron', 'workspaceReadme.ts')],
    outfile: mainOut,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    logLevel: 'silent',
  });
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'src', 'shared', 'workspaceReadme.ts')],
    outfile: sharedOut,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    logLevel: 'silent',
  });
  return {
    main: require(mainOut),
    shared: require(sharedOut),
  };
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const readBuf = (p) => fs.readFileSync(p);
const readText = (p) => fs.readFileSync(p, 'utf8');

async function mainSync(api, dir, opts = {}) {
  return api.main.syncWorkspaceReadme({
    dir,
    version: opts.version || VERSION,
    at: opts.at || '2026-12-22 13:41',
    force: opts.force,
  });
}

function makeDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'asoar-ws-readme-'));
}

const MANUAL = [
  '# 原型-Asoar 项目登记',
  '',
  '> 登记日期：2026-12-16',
  '',
  '## 目录结构',
  '',
  '```',
  'X:\\OTC-项目\\原型-Asoar\\',
  '├── README.md',
  '└── 原型输出\\',
  '```',
  '',
  '自定义业务内容不能被程序删掉。',
  '',
].join('\n');

async function runTests() {
  const api = buildBundles();
  const { AGENTS_FILE, README_FILE, README_BACKUP_FILE } = api.shared;
  const results = [];
  const check = (id, name, cond, detail = '') => {
    results.push({ id, name, ok: !!cond, detail });
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${id}. ${name}${cond ? '' : `  → ${detail}`}`);
  };

  // 1. 空目录 + 首启：生成 README（带标记）+ AGENTS 骨架
  {
    const dir = makeDir();
    const r = await mainSync(api, dir);
    const readmePath = path.join(dir, README_FILE);
    const agentsPath = path.join(dir, AGENTS_FILE);
    const text = fs.existsSync(readmePath) ? readText(readmePath) : '';
    const agents = fs.existsSync(agentsPath) ? readText(agentsPath) : '';
    check(
      '1',
      '空目录 + 首启 → 生成 README.md（v 标记）与 AGENTS.md 骨架',
      r.ok &&
        r.action === 'write-readme' &&
        r.wroteReadme &&
        r.wroteAgents &&
        text.startsWith(`<!-- asoar:readme v=${VERSION} t=`) &&
        text.includes('asoard guide') &&
        text.includes('命令速查（18 条）') &&
        text.includes('[AGENTS.md](./AGENTS.md)') &&
        agents.startsWith('# 项目登记') &&
        !text.includes('\r') &&
        !text.includes('\uFEFF'),
      JSON.stringify({ r, head: text.slice(0, 80) }),
    );
  }

  // 2. 现有手写 README + 首启 → 原文搬 AGENTS、留 .bak、生成新 README
  {
    const dir = makeDir();
    const orig = MANUAL;
    fs.writeFileSync(path.join(dir, README_FILE), orig, 'utf8');
    const r = await mainSync(api, dir);
    const agents = readText(path.join(dir, AGENTS_FILE));
    const bak = readText(path.join(dir, README_BACKUP_FILE));
    const readme = readText(path.join(dir, README_FILE));
    check(
      '2',
      '手写 README → 原文逐字节进 AGENTS.md，.bak 一致，README 重写',
      r.ok &&
        r.action === 'migrate' &&
        r.wroteBackup &&
        sha(Buffer.from(agents, 'utf8')) === sha(Buffer.from(orig, 'utf8')) &&
        sha(Buffer.from(bak, 'utf8')) === sha(Buffer.from(orig, 'utf8')) &&
        readme.startsWith(`<!-- asoar:readme v=${VERSION} t=`) &&
        r.markerVersion === null,
      JSON.stringify({ r, agentsHead: agents.slice(0, 40) }),
    );
  }

  // 3. 同版本再启动 → unchanged，不碰 mtime
  {
    const dir = makeDir();
    await mainSync(api, dir);
    const rp = path.join(dir, README_FILE);
    const ap = path.join(dir, AGENTS_FILE);
    const m1 = fs.statSync(rp).mtimeMs;
    const a1 = fs.statSync(ap).mtimeMs;
    await new Promise((res) => setTimeout(res, 30));
    const r = await mainSync(api, dir);
    check(
      '3',
      '同版本再启动 → unchanged，两文件 mtime 不变',
      r.ok && r.action === 'unchanged' && r.wroteReadme !== true && fs.statSync(rp).mtimeMs === m1 && fs.statSync(ap).mtimeMs === a1,
      JSON.stringify({ r, m1, m2: fs.statSync(rp).mtimeMs }),
    );
  }

  // 4. 升版本（0.3.0 → 0.3.1）→ 只整份刷新 README，AGENTS 哈希不变
  {
    const dir = makeDir();
    await mainSync(api, dir, { version: '0.3.0', at: '2026-12-01 10:00' });
    const ap = path.join(dir, AGENTS_FILE);
    const aBefore = sha(readBuf(ap));
    const r = await mainSync(api, dir, { version: VERSION, at: '2026-12-22 13:41' });
    const readme = readText(path.join(dir, README_FILE));
    check(
      '4',
      '版本 0.3.0 → 当前版本 → README 刷新且版本标记更新，AGENTS 不变',
      r.ok &&
        r.action === 'refresh-readme' &&
        r.markerVersion === '0.3.0' &&
        readme.startsWith(`<!-- asoar:readme v=${VERSION} t=`) &&
        text_has(readme, `Asoar ${VERSION} · 模板 t=`) &&
        text_has(readme, '2026-12-22 13:41') &&
        sha(readBuf(ap)) === aBefore,
      JSON.stringify({ r, head: readme.slice(0, 60) }),
    );
  }

  // 5. 手改 AGENTS.md 后再升版本 → AGENTS 原样保留
  {
    const dir = makeDir();
    await mainSync(api, dir, { version: '0.3.0' });
    const ap = path.join(dir, AGENTS_FILE);
    const edited = `${readText(ap)}\n手写补充：这是我自己的登记内容。\n`;
    fs.writeFileSync(ap, edited, 'utf8');
    const r = await mainSync(api, dir, { version: VERSION });
    check(
      '5',
      '手改 AGENTS.md 后升版本 → AGENTS 原样保留',
      r.ok && r.action === 'refresh-readme' && r.wroteAgents === false && readText(ap) === edited,
      JSON.stringify({ r, wroteAgents: r.wroteAgents }),
    );
  }

  // 6. 手改 README 内容后再升版本 → 整份覆盖；.bak 不新增
  {
    const dir = makeDir();
    fs.writeFileSync(path.join(dir, README_FILE), MANUAL, 'utf8');
    await mainSync(api, dir, { version: '0.3.0' });
    const bakPath = path.join(dir, README_BACKUP_FILE);
    const b1 = fs.statSync(bakPath).mtimeMs;
    const rp = path.join(dir, README_FILE);
    fs.writeFileSync(rp, `${readText(rp)}\n手写乱改：这行应该被覆盖。\n`, 'utf8');
    const r = await mainSync(api, dir, { version: VERSION });
    const readme = readText(rp);
    check(
      '6',
      '手改 README 后升版本 → 被整份覆盖，.bak 不重写',
      r.ok &&
        r.action === 'refresh-readme' &&
        r.wroteBackup === false &&
        !readme.includes('手写乱改') &&
        readme.startsWith(`<!-- asoar:readme v=${VERSION} t=`) &&
        fs.statSync(bakPath).mtimeMs === b1 &&
        readText(bakPath) === MANUAL,
      JSON.stringify({ r }),
    );
  }

  // 7. 无标记 README + AGENTS.md 已存在 → skip，两个文件都不动
  {
    const dir = makeDir();
    fs.writeFileSync(path.join(dir, README_FILE), MANUAL, 'utf8');
    fs.writeFileSync(path.join(dir, AGENTS_FILE), '# 已有登记\n\n不要覆盖我。\n', 'utf8');
    const r = await mainSync(api, dir);
    check(
      '7',
      '手写 README + 已有 AGENTS.md → skip，两文件不变',
      r.ok === false &&
        r.action === 'skip' &&
        typeof r.reason === 'string' &&
        r.reason.includes('AGENTS.md 已存在') &&
        readText(path.join(dir, README_FILE)) === MANUAL &&
        readText(path.join(dir, AGENTS_FILE)) === '# 已有登记\n\n不要覆盖我。\n',
      JSON.stringify({ r }),
    );
  }

  // 8. 跳过类异常：路径是文件 / 非法字符 / 相对路径 / README.md 是目录
  {
    const dir = makeDir();
    const aFile = path.join(dir, 'not-a-dir.txt');
    fs.writeFileSync(aFile, 'x', 'utf8');
    const r1 = await mainSync(api, aFile);
    const r2 = await mainSync(api, path.join(dir, 'bad<>name'));
    const r3 = await mainSync(api, 'relative/ws');
    const dir2 = makeDir();
    fs.mkdirSync(path.join(dir2, README_FILE));
    const r4 = await mainSync(api, dir2);
    const leftovers = fs.readdirSync(dir2).filter((n) => n.includes('.tmp-'));
    check(
      '8',
      '路径是文件 / 非法字符 / 相对路径 / README 不可读 → skip + 原因，无临时文件残留',
      r1.action === 'skip' &&
        r1.reason.includes('文件夹') &&
        r2.action === 'skip' &&
        r2.reason.includes('非法字符') &&
        r3.action === 'skip' &&
        r3.reason.includes('绝对路径') &&
        r4.action === 'skip' &&
        leftovers.length === 0,
      JSON.stringify({ r1: r1.reason, r2: r2.reason, r3: r3.reason, r4: r4.reason }),
    );
  }

  // 9. force：同版本也刷新（时间更新），AGENTS 仍不动
  {
    const dir = makeDir();
    await mainSync(api, dir, { at: '2026-12-01 10:00' });
    const ap = path.join(dir, AGENTS_FILE);
    const aBefore = sha(readBuf(ap));
    const r = await mainSync(api, dir, { at: '2026-12-22 13:41', force: true });
    const readme = readText(path.join(dir, README_FILE));
    check(
      '9',
      'force 重新生成 → 同版本也刷新、时间更新、AGENTS 不动',
      r.ok &&
        r.action === 'refresh-readme' &&
        text_has(readme, '2026-12-22 13:41') &&
        r.wroteAgents === false &&
        sha(readBuf(ap)) === aBefore,
      JSON.stringify({ r }),
    );
  }

  // 10. 能力计数由源码注册表推导 + README 里 13 条命令齐全
  {
    const cap = api.main.capabilitiesFromSource();
    const opsOut = execSync('node dist-electron/asoard.cjs ops --json', { cwd: ROOT, encoding: 'utf8' });
    const ops = JSON.parse(opsOut).ops.length;
    const presetsSrc = readText(path.join(ROOT, 'src', 'model', 'presets.ts'));
    const presetsBlock = /export const PRESETS[\s\S]*?\n\];/.exec(presetsSrc)[0];
    const presets = presetsBlock
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('export const PRESETS') && l !== '];' && !l.startsWith('//'))
      .length;
    const protoSrc = readText(path.join(ROOT, 'src', 'model', 'prototype.ts'));
    const triggers = (/export const TRIGGERS[\s\S]*?\n\];/.exec(protoSrc)[0].match(/\{ id: '/g) || []).length;
    const actions = (/export const ACTIONS[\s\S]*?\n\];/.exec(protoSrc)[0].match(/\{ id: '/g) || []).length;

    const dir = makeDir();
    await mainSync(api, dir);
    const readme = readText(path.join(dir, README_FILE));
    const cmds = ['guide', 'ops', 'new ', 'migrate ', 'list', 'map ', 'inspect', 'find ', 'node ', 'diff ', 'run ', 'export ', 'gate', 'shot', 'undo', 'mcp', 'fix '];
    const missing = cmds.filter((c) => !readme.includes(`\`asoard ${c}`));

    check(
      '10',
      '能力计数由源码注册表推导，README 含 18 条命令',
      cap.ops === ops &&
        cap.presets === presets &&
        cap.triggers === triggers &&
        cap.actions === actions &&
        (cap.opFamilies || []).reduce((n, f) => n + f.count, 0) === ops &&
        missing.length === 0 &&
        readme.includes(`${cap.ops} 个 op · ${cap.presets} 个预设 · ${cap.actions} 种动作 · ${cap.triggers} 种触发器`),
      JSON.stringify({ cap, ops, presets, triggers, actions, missing }),
    );
  }

  // 11. 同版本 + 旧内容（无 t 标记 / 旧模板）→ 不升版本也自动整份刷新
  {
    const dir = makeDir();
    fs.writeFileSync(path.join(dir, AGENTS_FILE), '# 已有登记\n', 'utf8');
    const stale = `<!-- asoar:readme v=${VERSION} -->\n# 旧版 README\n\n## 2. 命令速查（12 条）\n\n- 29 个 op · 54 个预设 · 25 种动作 · 12 种触发器\n`;
    fs.writeFileSync(path.join(dir, README_FILE), stale, 'utf8');
    const r = await mainSync(api, dir);
    const readme = readText(path.join(dir, README_FILE));
    check(
      '11',
      '同版本 + 旧内容 → 自动整份刷新（改内容比对，不再只看版本号）',
      r.ok &&
        r.action === 'refresh-readme' &&
        r.wroteReadme === true &&
        r.markerVersion === VERSION &&
        readme.startsWith(`<!-- asoar:readme v=${VERSION} t=`) &&
        !readme.includes('29 个 op') &&
        readText(path.join(dir, AGENTS_FILE)) === '# 已有登记\n',
      JSON.stringify({ r }),
    );
  }

  // 12. 内容一致、只有生成时间不同 → unchanged，不碰 mtime
  {
    const dir = makeDir();
    await mainSync(api, dir, { at: '2026-12-24 09:00' });
    const rp = path.join(dir, README_FILE);
    const m1 = fs.statSync(rp).mtimeMs;
    await new Promise((res) => setTimeout(res, 30));
    const r = await mainSync(api, dir, { at: '2026-12-24 10:30' });
    check(
      '12',
      '内容一致（仅时间戳不同）→ unchanged，mtime 不变',
      r.ok && r.action === 'unchanged' && r.wroteReadme !== true && fs.statSync(rp).mtimeMs === m1,
      JSON.stringify(r),
    );
  }

  // 13. CLI 实际命令集合 ⊆ README 命令表（防 asoard fix 这类漏项再发生）
  {
    const help = execSync('node dist-electron/asoard.cjs --help', { cwd: ROOT, encoding: 'utf8' });
    const cliCmds = [...help.matchAll(/^\s+asoard ([a-z][\w-]*)/gm)].map((m) => m[1]);
    const dir = makeDir();
    await mainSync(api, dir);
    const readme = readText(path.join(dir, README_FILE));
    const missing = cliCmds.filter((c) => !readme.includes(`\`asoard ${c} `) && !readme.includes(`\`asoard ${c}\``));
    check(
      '13',
      'CLI 实际命令集合 ⊆ README 命令表（18 条含 find/node/diff/map，export 带 --gate）',
      cliCmds.length >= 16 &&
        missing.length === 0 &&
        readme.includes(`命令速查（${cliCmds.length} 条）`) &&
        readme.includes('`asoard fix <file.as>') &&
        readme.includes('[--gate]'),
      JSON.stringify({ cliCount: cliCmds.length, missing }),
    );
  }

  // 14. 新章节齐全（快速上手 / plan 样例 / MCP 配置 / 参数退出码 / 文档索引 / 样式 / FAQ / 生成记录）
  {
    const dir = makeDir();
    await mainSync(api, dir);
    const readme = readText(path.join(dir, README_FILE));
    const need = [
      '模板 t=',
      '**目录**',
      '<a id="quick"></a>',
      '## 1. 快速上手',
      '最小 `plan.json`',
      '"ops": [',
      '"mcpServers"',
      '## 4. 参数与退出码',
      '| 退出码 | 含义 |',
      '## 6. 文档索引',
      'asr://guide/authoring',
      'asr://presets',
      'examples/orders/plan.json',
      'asr_doc',
      'asr_batch',
      '## 7. 组件样式与主题',
      'style.importTemplate',
      'node.autosize',
      '## 8. 常见坑',
      '## 9. 动手前',
      '## 生成记录',
      'op 分组：',
    ];
    const lack = need.filter((n) => !readme.includes(n));
    check('14', 'README 新章节齐全（方案 A 纯 Markdown 增强 · 全量）', lack.length === 0, JSON.stringify({ lack }));
  }

  // 15. README 里的最小 plan.json 真能跑通（写 → 导出 → 体检 14/14 通过）
  {
    const dir = makeDir();
    await mainSync(api, dir);
    const readme = readText(path.join(dir, README_FILE));
    const m = /```json\n([\s\S]*?"doc": "demo\.as"[\s\S]*?)\n```/.exec(readme);
    let okRun = false;
    let detail = '';
    if (m) {
      fs.writeFileSync(path.join(dir, 'plan.json'), m[1], 'utf8');
      try {
        const out = execSync(`node "${path.join(ROOT, 'dist-electron', 'asoard.cjs')}" run plan.json --workspace . --json`, {
          cwd: dir,
          encoding: 'utf8',
          timeout: 180000,
        });
        const j = JSON.parse(out);
        okRun =
          j.ok === true &&
          j.ops === 6 &&
          !!j.gate &&
          Array.isArray(j.gate.blocked) &&
          j.gate.blocked.length === 0 &&
          fs.existsSync(path.join(dir, 'demo.as')) &&
          fs.existsSync(path.join(dir, 'demo.html')) &&
          fs.existsSync(path.join(dir, 'demo.png'));
        detail = JSON.stringify({ ops: j.ops, gate: j.gate, html: !!j.html, png: j.png });
      } catch (err) {
        detail = String(err && err.message ? err.message : err).slice(0, 300);
      }
    } else {
      detail = 'README 里没找到最小 plan.json';
    }
    check('15', 'README 里的最小 plan.json 可照抄跑通（run → 导出 → gate 无阻断）', okRun, detail);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过（Asoar ${VERSION}）`);
  if (failed.length) {
    console.error('未通过：', failed.map((f) => `${f.id}. ${f.name} → ${f.detail}`).join('\n'));
    process.exitCode = 1;
  }
}

function text_has(hay, needle) {
  return hay.includes(needle);
}

async function runSync() {
  const dir = args[syncIdx + 1];
  if (!dir) {
    console.error('用法：node scripts/verify-workspace-readme.cjs --sync <目录>');
    process.exitCode = 2;
    return;
  }
  const api = buildBundles();
  const r = await api.main.syncWorkspaceReadme({ dir, version: VERSION });
  console.log(JSON.stringify(r, null, 2));
  if (!r.ok && r.action !== 'unchanged') process.exitCode = 1;
}

(syncIdx >= 0 ? runSync() : runTests()).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});