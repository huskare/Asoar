import { spawn } from 'node:child_process';
import path from 'node:path';
import { ensureRuntime, getProjectRoot } from './runtime.mjs';

/**
 * 统一入口：从“外置运行时”启动 Electron，并把项目目录作为 app 入口传入。
 *
 * 为什么不是 `electron .`：
 *   源码目录可能受目录级安全策略限制，Chromium 沙箱子进程在该目录树里可能无法创建。
 *   这里改为执行 %LOCALAPPDATA%\Asoar\runtime\<版本>\electron.exe，应用代码仍从项目目录加载，
 *   因此既保留 Chromium 沙箱，又不受源码目录策略影响。
 */

const exePath = ensureRuntime();
// 默认把项目目录当作 app 入口；验证脚本可用 `--app <脚本路径>` 覆盖。
const extraArgs = process.argv.slice(2);
let appPath = getProjectRoot();
if (extraArgs[0] === '--app' && extraArgs[1]) {
  appPath = path.resolve(extraArgs[1]);
  extraArgs.splice(0, 2);
}

// 宿主 IDE 可能注入 Electron 专用环境变量，会让 electron.exe 变成 Node 或异常模式。
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_FORCE_IS_PACKAGED;
delete env.ELECTRON_FORCE_RENDERER_ACCESSIBILITY;

const child = spawn(exePath, [appPath, ...extraArgs], { stdio: 'inherit', env });

child.on('error', (err) => {
  console.error('[asoar] 启动 Electron 失败：', err.message);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`[asoar] Electron 被信号终止：${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 0);
});
