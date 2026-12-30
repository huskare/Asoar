/**
 * 清理散落的构建临时产物（Asoar）。
 *
 * 背景：electron-builder 默认输出到 `release/`；当 `release/` 被占用时会用
 * `ASOAR_OUT=release-<tag>` 换目录，几轮下来仓库根目录就堆出一串 release-* 文件夹。
 * 这些目录只装着一次性的 win-unpacked（随时可重打），本脚本负责把它们收掉。
 *
 * 用法：
 *   node scripts/clean-builds.mjs            # 清 release-* / portable-build / installer-build/win-unpacked
 *   node scripts/clean-builds.mjs --verify   # 额外清 .verify 下的临时产物（保留 electron-builder 缓存）
 *   node scripts/clean-builds.mjs --dist     # 额外清 dist/ 与 dist-electron/（编译产物）
 *
 * 不会动的东西：installer-build/*.exe、installer-build/*.zip、installer-build/archive/。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const args = new Set(process.argv.slice(2));
const locked = [];

function rm(p) {
  let st;
  try {
    st = fs.lstatSync(p);
  } catch {
    return;
  }
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(p)) rm(path.join(p, name));
    try {
      fs.rmdirSync(p);
    } catch (e) {
      if (e.code !== 'ENOENT') locked.push(`${p} (${e.code})`);
    }
  } else {
    try {
      fs.unlinkSync(p);
    } catch (e) {
      // 被其它进程（安全软件/资源管理器）持有句柄时，先把内容截空释放空间，留待下次再删。
      if (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES') {
        try {
          fs.truncateSync(p, 0);
        } catch {
          /* ignore */
        }
      }
      if (e.code !== 'ENOENT') locked.push(`${p} (${e.code})`);
    }
  }
}

/* 1) 仓库根目录的临时打包目录 */
const transient = fs
  .readdirSync(root)
  .filter((n) => /^release-/.test(n) || n === 'portable-build' || n === 'release-build');
for (const n of transient) rm(path.join(root, n));

/* 2) installer-build 里 unpacked 中间产物（成品 EXE/ZIP 与 archive 不动） */
for (const n of ['win-unpacked']) rm(path.join(root, 'installer-build', n));

/* 3) 可选：.verify 临时产物，保留 electron-builder 缓存 */
if (args.has('--verify')) {
  const verify = path.join(root, '.verify');
  if (fs.existsSync(verify)) {
    const keepInTmp = new Set(['dist']);
    const keepInDist = new Set(['electron-builder-cache']);
    for (const n of fs.readdirSync(verify)) {
      if (n === 'tmp') {
        for (const m of fs.readdirSync(path.join(verify, 'tmp'))) {
          if (keepInTmp.has(m)) {
            for (const k of fs.readdirSync(path.join(verify, 'tmp', 'dist'))) {
              if (!keepInDist.has(k)) rm(path.join(verify, 'tmp', 'dist', k));
            }
          } else {
            rm(path.join(verify, 'tmp', m));
          }
        }
      } else {
        rm(path.join(verify, n));
      }
    }
  }
}

/* 4) 可选：编译产物 */
if (args.has('--dist')) {
  for (const n of ['dist', 'dist-electron']) rm(path.join(root, n));
}

if (locked.length) {
  console.log(`已清理，但有 ${locked.length} 项被占用（内容已截空，稍后重跑本脚本即可删掉）：`);
  for (const l of locked.slice(0, 20)) console.log('  · ' + l);
} else {
  console.log('已清理：release-* / portable-build / installer-build/win-unpacked' + (args.has('--verify') ? ' / .verify 临时产物' : '') + (args.has('--dist') ? ' / dist / dist-electron' : ''));
}