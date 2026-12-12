#!/usr/bin/env node
/**
 * 从 tools/tabler-icons/outline/*.svg 生成 src/ui/icons.ts
 *
 * 背景：Asoar 的 56 枚图标必须与 Tabler Icons（MIT）官方几何逐字节一致，
 * 且锁定单一版本基线（v3.49.0）。早期版本里有一批手写近似的 path（settings、
 * user、align-* 等），形状与官方对不上，统一由本脚本重新生成。
 *
 * 用法：
 *   npm run gen:icons            # 用缓存重新生成 src/ui/icons.ts
 *   node tools/gen-icons.mjs --add <tabler-name>
 *                                # 补取一枚官方 SVG 到缓存（走 unpkg）
 *
 * 约定：
 *   1. tools/tabler-icons/outline 是构建期缓存，源文件不手工编辑。
 *   2. 升级版本：整体替换 outline 目录 + 改 TABLER_VERSION + 重跑本脚本。
 *   3. 生成物 src/ui/icons.ts 不要手改，改 MAP 或缓存后重跑。
 */
import { readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const CACHE_DIR = path.join(ROOT, 'tools', 'tabler-icons', 'outline');
const OUT_FILE = path.join(ROOT, 'src', 'ui', 'icons.ts');
const TABLER_VERSION = '3.49.0';
const PLACEHOLDER = 'M0 0h24v24H0z';

/** 业务图标名 → Tabler 图标名（保持 Icon.tsx 里的调用名不变） */
const MAP = {
  search: 'search',
  bell: 'bell',
  plus: 'plus',
  minus: 'minus',
  'arrow-left': 'arrow-left',
  'arrow-right': 'arrow-right',
  undo: 'arrow-back-up',
  redo: 'arrow-forward-up',
  play: 'player-play',
  export: 'file-export',
  download: 'download',
  close: 'x',
  'chevron-down': 'chevron-down',
  'chevron-right': 'chevron-right',
  cursor: 'pointer',
  frame: 'frame',
  square: 'square',
  circle: 'circle',
  line: 'line',
  text: 'typography',
  hand: 'hand-stop',
  eye: 'eye',
  'eye-off': 'eye-off',
  lock: 'lock',
  unlock: 'lock-open',
  layers: 'stack-2',
  copy: 'copy',
  trash: 'trash',
  check: 'check',
  warning: 'alert-triangle',
  link: 'link',
  image: 'photo',
  group: 'layout-grid',
  'align-left': 'layout-align-left',
  'align-center': 'layout-align-center',
  'align-right': 'layout-align-right',
  'align-top': 'layout-align-top',
  'align-middle': 'layout-align-middle',
  'align-bottom': 'layout-align-bottom',
  'distribute-h': 'layout-distribute-horizontal',
  'distribute-v': 'layout-distribute-vertical',
  'arrow-up': 'arrow-up',
  'arrow-down': 'arrow-down',
  external: 'external-link',
  folder: 'folder',
  code: 'file-code',
  grid: 'layout-grid',
  star: 'star',
  clock: 'history',
  user: 'user',
  settings: 'settings',
  device: 'device-mobile',
  desktop: 'device-desktop',
  browser: 'browser',
  'zoom-in': 'zoom-in',
  'zoom-out': 'zoom-out',
};

function extractPaths(svg) {
  const out = [];
  const re = /d="([^"]+)"/g;
  let m;
  while ((m = re.exec(svg))) {
    const d = m[1].replace(/\s+/g, ' ').trim();
    if (d === PLACEHOLDER) continue; // Tabler 每个 SVG 首行是无操作背景占位
    out.push(d);
  }
  return out;
}

async function addToCache(name) {
  const file = path.join(CACHE_DIR, `${name}.svg`);
  try {
    await access(file);
    console.log(`已存在，跳过：${file}`);
    return;
  } catch {}
  const url = `https://unpkg.com/@tabler/icons@${TABLER_VERSION}/icons/outline/${name}.svg`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载失败 ${url} → ${res.status}`);
  const svg = await res.text();
  await writeFile(file, svg, 'utf8');
  console.log(`已下载：${name}.svg`);
}

async function main() {
  const addIndex = process.argv.indexOf('--add');
  if (addIndex > -1) {
    const name = process.argv[addIndex + 1];
    if (!name) throw new Error('用法：node tools/gen-icons.mjs --add <tabler-name>');
    await addToCache(name);
    return;
  }

  const entries = [];
  const missing = [];
  for (const [key, tablerName] of Object.entries(MAP)) {
    const file = path.join(CACHE_DIR, `${tablerName}.svg`);
    let svg;
    try {
      svg = await readFile(file, 'utf8');
    } catch {
      missing.push(`${key} → ${tablerName}`);
      continue;
    }
    const paths = extractPaths(svg);
    if (!paths.length) missing.push(`${key} → ${tablerName}（无 path）`);
    else entries.push({ key, tablerName, paths });
  }
  if (missing.length) {
    console.error('以下图标缺少可用缓存：\n  ' + missing.join('\n  '));
    process.exit(1);
  }

  const body = entries
    .map(({ key, paths }) => {
      const lines = paths.map((d) => `    ${JSON.stringify(d)},`).join('\n');
      return `  ${JSON.stringify(key)}: [\n${lines}\n  ],`;
    })
    .join('\n');

  const content = `/* eslint-disable */
/**
 * 自动生成，请勿手改 —— 改 tools/gen-icons.mjs 的 MAP 或 tools/tabler-icons/outline
 * 缓存后执行 \`npm run gen:icons\` 重新生成。
 *
 * 图标来源：Tabler Icons v${TABLER_VERSION}（outline，MIT）
 * https://tabler.io/icons · Copyright (c) 2020-2026 Paweł Kuna
 * 许可全文见仓库根 NOTICE。
 *
 * 共 ${entries.length} 枚，24×24 网格，单色描边（stroke 由 <Icon> 统一给）。
 */

export const PATHS = {
${body}
} as const;

export type IconName = keyof typeof PATHS;
`;

  await writeFile(OUT_FILE, content, 'utf8');
  console.log(`已生成 ${path.relative(ROOT, OUT_FILE)}：${entries.length} 枚图标（Tabler v${TABLER_VERSION}）`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
