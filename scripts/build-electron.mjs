// 用 esbuild 把 Electron 主进程 / preload 打包为 CommonJS，避免额外的 TS 运行时。
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';

await rm('dist-electron', { recursive: true, force: true });

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  loader: { '.md': 'text' },
  sourcemap: false,
  logLevel: 'info',
};

await Promise.all([
  build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.cjs' }),
  build({ ...common, entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs' }),
]);
