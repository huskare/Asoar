import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * 找到可用于离屏截图的 Electron 可执行文件。
 *
 * 关键背景：
 * 源码目录可能受目录级安全策略限制，直接跑项目里 node_modules 的 electron.exe
 * 会以 STATUS_BREAKPOINT 退出。所以优先用运行时已经外置到 %LOCALAPPDATA%\Asoar\runtime 的那份。
 */
export function electronBinary(projectRoot: string): string | null {
  const env = process.env.ASOAR_ELECTRON;
  if (env && fs.existsSync(env)) return env;

  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  if (process.platform === 'win32') {
    const runtime = path.join(local, 'Asoar', 'runtime');
    if (fs.existsSync(runtime)) {
      for (const ver of fs.readdirSync(runtime).sort().reverse()) {
        for (const name of ['electron.exe', 'Asoar.exe']) {
          const exe = path.join(runtime, ver, name);
          if (fs.existsSync(exe)) return exe;
        }
      }
    }
  }
  const candidates = [
    path.join(projectRoot, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    path.join(projectRoot, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

