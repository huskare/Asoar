/**
 * 导出产物离线验证（无需启动界面）：
 * 1) 用 esbuild 把纯 TS 的文档工厂 + 导出器打成 ESM；
 * 2) 生成移动端 3 帧示例，跑一致性门禁；
 * 3) 断言无外链、体积达标，并写出 .verify/verify-prototype.html 供 Electron file:// 复验。
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const entry = `
import { createDoc } from './src/model/doc';
import { exportHtml, runGate, formatBytes } from './src/export/exporter';
const doc = createDoc('离线验证原型', 'mobile');
// 与导出对话框默认值保持一致：不携带设备外壳（避免旧版深色边框回归）。
const html = exportHtml(doc, { shell: false, hotspots: false, watermark: true });
const gate = runGate(doc, html, { shell: false, hotspots: false, watermark: true });
const links = doc.prototype.links;
const frames = Object.values(doc.nodes).filter((n) => n.type === 'frame');
globalThis.__result = {
  frames: frames.map((f) => f.name),
  links: links.length,
  bytes: new TextEncoder().encode(html).length,
  gate,
  html,
};
`;

const bundled = await build({
  stdin: { contents: entry, resolveDir: root, sourcefile: 'verify-entry.ts', loader: 'ts' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});

const code = bundled.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const result = globalThis.__result;

const problems = [];
if (result.frames.length !== 3) problems.push(`期望 3 帧，实际 ${result.frames.length}`);
if (result.links < 3) problems.push(`期望至少 3 条连线，实际 ${result.links}`);
// 第十三轮 P0：warn 级（如游离样式）只提示、不阻断，与导出对话框同一口径。
if (!result.gate.every((g) => g.pass || g.severity === 'warn')) problems.push('一致性门禁存在未通过项');
if (result.bytes > 5 * 1024 * 1024) problems.push('产物超过 5MB');
if (/https?:\/\//i.test(result.html)) problems.push('产物包含远程 URL');
if (!/data-link-id=/.test(result.html)) problems.push('产物缺少热区绑定');
if (result.frames.join(',') !== '持仓总览,收益趋势,交易确认') problems.push('模板帧命名不符合预期');

await mkdir(path.join(root, '.verify'), { recursive: true });
const out = path.join(root, '.verify', 'verify-prototype.html');
await writeFile(out, result.html, 'utf8');

const human = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`);

console.log(JSON.stringify(
  {
    ok: problems.length === 0,
    frames: result.frames,
    links: result.links,
    size: human(result.bytes),
    gate: result.gate.map((g) => `${g.pass ? 'PASS' : 'FAIL'} ${g.label}: ${g.detail}`),
    file: out,
    problems,
  },
  null,
  2,
));

if (problems.length) process.exit(1);
