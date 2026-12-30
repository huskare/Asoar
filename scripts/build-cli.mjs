import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 把 src/cli/index.ts（含命令总线与 MCP server）打成单文件 CJS。
 * 目标：不新增依赖、不需要 tsc 输出目录，Node 与 Electron（ELECTRON_RUN_AS_NODE）都能直接跑。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const result = await esbuild.build({
  entryPoints: [path.join(root, 'src/cli/index.ts')],
  outfile: path.join(root, 'dist-electron/asoard.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: ['node20'],
  minify: false,
  sourcemap: false,
  loader: { '.md': 'text' },
  banner: { js: '/* asoard · Asoar CLI + MCP server (generated) */' },
  logLevel: 'warning',
});

if (result.errors.length) {
  process.stderr.write('build:cli failed\n');
  process.exit(1);
}
process.stdout.write('asoard.cjs built\n');
