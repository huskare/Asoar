/**
 * Windows 打包入口：一次出齐「安装包 EXE」+「绿色版 ZIP」，并校验产物完整。
 *
 * 为什么要这个脚本，而不是直接 electron-builder：
 * 1. 本机（以及部分用户机）的系统 %TEMP% 不可靠，NSIS 抓卸载程序会失败，
 *    结果留下一个 183KB 的「半成品 EXE」+ 分离的 .nsis.7z，双击安装会报
 *    "Error writing temporary file. Make sure your temp folder is valid."
 *    —— 所以这里强制把 TEMP/TMP 指到项目内可写目录。
 * 2. 打包成功与否不能只看退出码：electron-builder 有时退出码是 0 而产物是半成品，
 *    这里对 EXE 体积做硬校验（完整内嵌包 ≈ 100MB，半成品 ≈ 0.2MB）。
 * 3. 顺手确认 ZIP 也在，避免只出了一半。
 *
 * 用法：node scripts/dist-win.mjs   （npm run dist:win 已串联 build）
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;

// 产物目录：默认 release；被系统句柄锁住时可用 ASOAR_OUT 指定其它目录。
const outDir = process.env.ASOAR_OUT ? path.resolve(process.env.ASOAR_OUT) : path.join(root, 'release');

// 可控临时目录（必须绝对路径，NSIS/7z 都吃这个）
const tmp = path.join(root, '.verify', 'tmp', 'dist');
fs.mkdirSync(tmp, { recursive: true });

const env = { ...process.env, TEMP: tmp, TMP: tmp };
// 二进制资源走镜像，避免直连 GitHub 超时导致打包中断。
if (!env.ELECTRON_BUILDER_BINARIES_MIRROR) {
  env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/';
}

console.log(`[dist:win] version=${version}`);
console.log(`[dist:win] output=${outDir}`);
console.log(`[dist:win] TEMP=${tmp}`);

const r = spawnSync('npx', ['electron-builder', '--win', 'nsis', 'zip', `--config.directories.output=${outDir}`], {
  stdio: 'inherit',
  env,
  shell: true,
});
if (r.status !== 0) {
  console.error(`[dist:win] electron-builder 退出码 ${r.status}`);
  process.exit(r.status ?? 1);
}

/* ---------------- 产物校验 ---------------- */

const exePath = path.join(outDir, `Asoar-Setup-${version}-x64.exe`);
const zipPath = path.join(outDir, `Asoar-${version}-win-x64.zip`);
const problems = [];

const mb = (bytes) => (bytes / 1048576).toFixed(1);
const stat = (p) => (fs.existsSync(p) ? fs.statSync(p) : null);

const exe = stat(exePath);
if (!exe) {
  problems.push(`缺少安装包：${exePath}`);
} else if (exe.size < 50 * 1048576) {
  problems.push(
    `安装包只有 ${mb(exe.size)}MB，疑似半成品（payload 未内嵌）。` +
      `这通常意味着打包时 TEMP 不可写，装到用户机上会报 "Error writing temporary file"。`,
  );
}

const zip = stat(zipPath);
if (!zip) {
  problems.push(`缺少绿色版压缩包：${zipPath}`);
} else if (zip.size < 50 * 1048576) {
  problems.push(`ZIP 只有 ${mb(zip.size)}MB，体积异常。`);
}

// 分离的 .nsis.7z 出现在输出目录，说明这次仍是差分/分离包，不是完整单文件安装器。
const separated = fs.readdirSync(outDir).filter((f) => f.endsWith('.nsis.7z'));
if (separated.length) {
  problems.push(`出现分离 payload（${separated.join(', ')}），安装包不是完整单文件。`);
}

if (problems.length) {
  console.error('\n[dist:win] 产物不合格：');
  for (const p of problems) console.error('  ✗ ' + p);
  process.exit(1);
}

console.log('\n[dist:win] 产物就绪：');
console.log(`  ✓ EXE  ${mb(exe.size)}MB  ${exePath}`);
console.log(`  ✓ ZIP  ${mb(zip.size)}MB  ${zipPath}`);