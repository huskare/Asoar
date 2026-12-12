import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Electron 运行时“外置部署”工具。
 *
 * 背景：
 *   部分受管设备会对源码目录做目录级加固（拒绝标准用户删除/写入）。在该目录树内直接运行
 *   node_modules/electron 时，Chromium 沙箱子进程可能创建失败，主进程以 STATUS_BREAKPOINT 退出；
 *   加 --no-sandbox 虽能绕开，但等于关闭 Chromium 沙箱，不可接受。
 *
 * 因此这里采用桌面应用的常见做法：源码留在项目目录，运行时可执行文件部署到用户级目录
 * （%LOCALAPPDATA%\Asoar\runtime\<版本>），保持 Chromium 沙箱开启。
 */

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 读取 electron 包版本，用于运行时目录名与缓存校验。 */
function electronVersion() {
  const pkgPath = path.join(projectRoot, 'node_modules', 'electron', 'package.json');
  if (!fs.existsSync(pkgPath)) {
    throw new Error('未找到 node_modules/electron，请先执行 npm install');
  }
  return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
}

/** 运行时根目录：Windows 用 %LOCALAPPDATA%，其它平台退回用户主目录（本项目只交付 Windows）。 */
function runtimeRoot() {
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
      : path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'Asoar', 'runtime');
}

/** electron 包内真正存放可执行文件的目录（`electron` 包的 dist 目录）。 */
function electronDistDir() {
  const dist = path.join(projectRoot, 'node_modules', 'electron', 'dist');
  if (!fs.existsSync(dist)) {
    throw new Error('未找到 node_modules/electron/dist，请执行 npm install 并确认 Electron 二进制已下载');
  }
  return dist;
}

/** 从 path.txt 或平台默认值解析可执行文件名。 */
function electronExeName() {
  const txt = path.join(projectRoot, 'node_modules', 'electron', 'path.txt');
  if (fs.existsSync(txt)) return fs.readFileSync(txt, 'utf8').trim();
  return process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app' : 'electron';
}

/**
 * 确保运行时已部署到用户目录，返回可执行文件绝对路径。
 * 用 marker 文件记录版本 + 源目录 mtime，命中即复用，避免每次启动都复制 300MB。
 */
export function ensureRuntime() {
  const version = electronVersion();
  const src = electronDistDir();
  const dest = path.join(runtimeRoot(), `v${version}`);
  const exeName = electronExeName();
  const exePath = path.join(dest, exeName);
  const marker = path.join(dest, '.asor-runtime.json');
  const stamp = { version, source: src, mtime: fs.statSync(src).mtimeMs };

  if (fs.existsSync(exePath) && fs.existsSync(marker)) {
    try {
      const old = JSON.parse(fs.readFileSync(marker, 'utf8'));
      if (old.version === version && old.mtime === stamp.mtime) return exePath;
    } catch {
      /* marker 损坏则重新部署 */
    }
  }

  fs.mkdirSync(dest, { recursive: true });
  console.log(`[asoar] 部署 Electron 运行时 → ${dest}`);
  fs.cpSync(src, dest, { recursive: true, force: true });
  fs.writeFileSync(marker, JSON.stringify(stamp, null, 2));
  return exePath;
}

/** 项目根目录（app 入口，package.json 的 main 指向 dist-electron/main.cjs）。 */
export function getProjectRoot() {
  return projectRoot;
}
