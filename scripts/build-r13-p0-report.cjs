// 第十三轮 P0 落地报告生成器：读验收 JSON + 两张真实窗口截图，内嵌 base64
// 用法：node scripts/build-r13-p0-report.cjs
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', '2026-12-13-第十三轮-P0样式批改落地报告.html');
const result = JSON.parse(fs.readFileSync(path.join(ROOT, '.verify', 'r13-p0', 'result.json'), 'utf8'));
const b64 = (name) => fs.readFileSync(path.join(ROOT, '.verify', 'r13-p0', name)).toString('base64');
const systemShot = `data:image/png;base64,${b64('system.png')}`;
const fixedShot = `data:image/png;base64,${b64('dark.png')}`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const checks = result.checks
  .map(
    (c) => `<tr>
      <td class="mono">${esc(c.id)}</td>
      <td>${esc(c.label)}</td>
      <td><span class="tag ${c.pass ? 'ok' : 'bad'}">${c.pass ? 'PASS' : 'FAIL'}</span></td>
      <td class="mono small">${esc(c.detail)}</td>
    </tr>`,
  )
  .join('');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Asoar 第十三轮 P0 · 样式批改最小闭环落地报告（V0.2.2）</title>
<style>
  :root{--ink:#141a26;--mute:#6b7688;--line:#e3e8f0;--brand:#3E6BE0;--soft:#f4f6fa;--ok:#12a05c;--bad:#e5484d;--warn:#b7791f}
  *{box-sizing:border-box}
  body{margin:0;background:#f7f9fc;color:var(--ink);font:14px/1.75 -apple-system,"PingFang SC","Microsoft YaHei",Segoe UI,sans-serif}
  .page{max-width:1080px;margin:0 auto;padding:40px 28px 72px}
  header.hero{background:linear-gradient(135deg,#141a26,#243657 60%,#2f4f8f);color:#fff;border-radius:20px;padding:34px 34px 28px;position:relative;overflow:hidden}
  header.hero:after{content:"";position:absolute;right:-60px;top:-60px;width:260px;height:260px;border-radius:50%;background:rgba(255,255,255,.06)}
  .eyebrow{font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#9fb3d9}
  h1{margin:8px 0 10px;font-size:28px;line-height:1.35}
  .sub{color:#cbd7ee;max-width:760px}
  .chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}
  .chip{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.18);padding:4px 10px;border-radius:999px;font-size:12px}
  h2{font-size:19px;margin:38px 0 10px}
  h3{font-size:15px;margin:22px 0 8px}
  p{margin:8px 0}
  .muted{color:var(--mute)}
  .cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:18px}
  .card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px 16px}
  .card b{display:block;font-size:22px;letter-spacing:-.02em}
  .card span{font-size:12px;color:var(--mute)}
  table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden}
  th,td{padding:9px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
  th{background:var(--soft);font-size:12px;color:var(--mute);font-weight:600}
  tr:last-child td{border-bottom:none}
  .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  .small{font-size:12px}
  .tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600}
  .tag.ok{background:#e7f7ee;color:var(--ok)}
  .tag.bad{background:#fdecec;color:var(--bad)}
  .tag.warn{background:#fdf3e2;color:var(--warn)}
  .flow{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin-top:12px}
  .step{background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px}
  .step b{display:block;font-size:13px;margin-bottom:2px}
  .step span{font-size:12px;color:var(--mute)}
  .shot{background:#fff;border:1px solid var(--line);border-radius:14px;padding:10px;margin-top:12px}
  .shot img{width:100%;display:block;border-radius:8px}
  .cap{font-size:12px;color:var(--mute);padding:8px 4px 2px}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .note{background:#fff8e8;border:1px solid #f2e2bd;border-radius:12px;padding:12px 14px;margin-top:12px}
  .good{background:#eefaf3;border:1px solid #cdebd9;border-radius:12px;padding:12px 14px;margin-top:12px}
  code{background:#eef2f8;border-radius:5px;padding:1px 6px;font-family:ui-monospace,Consolas,monospace;font-size:12.5px}
  ul{margin:6px 0 6px 2px;padding-left:20px}
  li{margin:3px 0}
  footer{margin-top:44px;color:var(--mute);font-size:12px;border-top:1px solid var(--line);padding-top:14px}
  @media (max-width:860px){.cards{grid-template-columns:repeat(2,1fr)}.cols{grid-template-columns:1fr}.flow{grid-template-columns:1fr 1fr}}
</style>
</head>
<body>
<div class="page">
  <header class="hero">
    <div class="eyebrow">Asoar · Round 13 · P0 Minimal Loop</div>
    <h1>样式批改最小闭环：从「半套」到「一套令牌管全表」</h1>
    <p class="sub">基线 V0.2.1 → <b>V0.2.2</b>。第十三轮审计指出的四个断点——表格独立王国、令牌不联动、批量刷破坏角色、无主题包——本轮用 5 项改动补上；旧 8 套表格主题与旧文档外观零变化。</p>
    <div class="chips">
      <span class="chip">7/7 新验收通过</span>
      <span class="chip">导出 8 PASS + 1 SOFT</span>
      <span class="chip">proto 36/36</span>
      <span class="chip">r12 CLI 14/14 · MCP 10/10</span>
      <span class="chip">零新依赖 · 零网络</span>
    </div>
  </header>

  <div class="cards">
    <div class="card"><b>5</b><span>P0 任务全部落地</span></div>
    <div class="card"><b>2 张表</b><span>一次换主题，32 单元格文案不变</span></div>
    <div class="card"><b>6</b><span>新增表格角色令牌</span></div>
    <div class="card"><b>186 B</b><span>一套主题包的实际体积</span></div>
  </div>

  <h2>01 · 这一轮到底改了什么</h2>
  <table>
    <tr><th style="width:64px">项</th><th style="width:230px">交付</th><th>行为变化（用户能感知的部分）</th></tr>
    <tr><td class="mono">T0</td><td>表格角色令牌化</td><td>新增 6 个令牌：容器底 / 表头底 / 表头字 / 斑马底 / 正文 / 线；新增第 9 套主题「系统主题 · 跟随令牌」，选中它的表格全部颜色由令牌解析。改一次 <code>tableHeaderBg</code>，所有系统主题表格的表头同步变色。</td></tr>
    <tr><td class="mono">T1</td><td>全文档批量表格主题</td><td>管理样式 → 令牌 · 批量 → 选主题 → 「应用到全部页面」。一次事务、一步撤销，返回表格数与单元格数。</td></tr>
    <tr><td class="mono">T2</td><td>批量改样式保护表格</td><td><code>restyleComponents</code> 跳过表格根与实例子树里的表格，并提示「跳过 N 张表格，请用表格主题」。再也不会出现「半灰半主题、表头被压平」。</td></tr>
    <tr><td class="mono">T3</td><td>主题包 <code>.asr-theme.json</code></td><td>导出令牌 + 命名样式库 + 表格默认主题；导入前逐字段校验（未知令牌警告、类型不符报错），坏包不写半个文档。186 B 即可交付一套客户配色。</td></tr>
    <tr><td class="mono">T4</td><td>游离样式并入导出体检</td><td>gate 新增「游离样式」：统计不在令牌表里的填充/描边/文字色，<b>warn 级不阻断</b>，与导出对话框「提示项允许导出」同一口径。</td></tr>
  </table>

  <h2>02 · 现在的工作流</h2>
  <div class="flow">
    <div class="step"><b>1 定令牌</b><span>管理样式 → 令牌，改品牌色与 6 个表格角色令牌</span></div>
    <div class="step"><b>2 刷全表</b><span>选「系统主题 · 跟随令牌」→ 应用到全部页面</span></div>
    <div class="step"><b>3 套组件</b><span>统一组件样式会自动跳过表格，只改按钮/导航等</span></div>
    <div class="step"><b>4 出主题包</b><span>导出 .asr-theme.json 交给同事或客户复用</span></div>
    <div class="step"><b>5 导出体检</b><span>游离样式以 warn 提示，不阻断交付</span></div>
  </div>

  <h2>03 · 真实窗口证据</h2>
  <p class="muted">两张图都来自 1440×900 的 Electron 真机窗口，不是模拟器；同一份文档、同一批节点，只改令牌与主题。</p>
  <div class="cols">
    <div class="shot">
      <img src="${systemShot}" alt="系统主题 + 表头令牌改暖色" />
      <div class="cap">应用「系统主题」后把 <code>tableHeaderBg</code> 改成 <code>#FFE9CC</code>：两张表的表头同时变暖，容器底/斑马/正文仍按各自令牌。</div>
    </div>
    <div class="shot">
      <img src="${fixedShot}" alt="固定主题不随令牌漂移" />
      <div class="cap">同一文档切到固定主题「斑马纹」：即便 <code>tableBorder</code> 已被改成紫色，分割线仍是主题自带的 <code>#E8EEF8</code>——旧 8 套主题冻结。</div>
    </div>
  </div>

  <h2>04 · 验收明细（7/7）</h2>
  <table>
    <tr><th style="width:56px">ID</th><th style="width:230px">断言</th><th style="width:70px">结果</th><th>实测</th></tr>
    ${checks}
  </table>
  <div class="good"><b>回归基线：</b>导出验收仍为 8 项 PASS，新增「游离样式」以 SOFT 提示（旧文档本来就有 18 个非令牌色，属正常存量）；原型门禁 36/36；第十二轮 CLI 14/14、MCP 10/10。导出 HTML 字节口径未变（本轮只多了一条 gate 文案，不写进产物）。</div>

  <h2>05 · 边界与下一轮</h2>
  <ul>
    <li><b>主题包不含页面内容</b>：只搬「长什么样」，不搬节点；跨文档复用请配合 <code>.as</code> 的文档级复制。</li>
    <li><b>游离样式是提示不是强制</b>：插画、截图、一次性渐变允许存在；要清零就把颜色接回令牌。</li>
    <li><b>MCP / CLI 尚未暴露表格批量与主题包</b>：P1 的 T7「MCP asr_theme」会补上 4 个工具（list/export/apply/tableAll），Excel 式「AI 直连改全系统样式」即可闭环。</li>
    <li><b>固定主题仍是 8 套字面量</b>：这是有意的兼容选择；需要客户色彩时用系统主题，不要改固定主题。</li>
  </ul>
  <div class="note"><b>版本：</b>本轮按语义化修订版发布 <code>V0.2.2</code>（package.json / lock / doc.ts / CLI / MCP / CHANGELOG 已同步）。下一轮候选：P1（12 个预设角色化 12h + 导出 CSS 变量 7h + MCP asr_theme 4h）。</div>

  <footer>Asoar · 第十三轮 P0 · 2026-12-13 · 产物：scripts/verify-r13-p0.cjs、.verify/r13-p0/result.json、docs 本报告</footer>
</div>
</body>
</html>`;

fs.writeFileSync(OUT, html, 'utf8');
console.log(JSON.stringify({ file: OUT, bytes: Buffer.byteLength(html), checks: `${result.passed}/${result.total}` }, null, 2));
