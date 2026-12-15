// 生成《第十三轮 样式批改能力分析与方案》HTML（内嵌实测截图，离线可看）
// 用法：node scripts/build-r13-style-report.cjs
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const V = path.join(ROOT, '.verify', 'r13');
const OUT = path.join(ROOT, 'docs', '2026-12-13-第十三轮-样式批改能力分析与方案.html');
const probe = JSON.parse(fs.readFileSync(path.join(V, 'style-probe.json'), 'utf8'));
const b64 = (n) => {
  const p = path.join(V, n);
  return fs.existsSync(p) ? fs.readFileSync(p).toString('base64') : '';
};

const caps = [
  ['设计令牌', '18 个：10 色 / 3 字号 / 3 圆角 / 2 阴影', '右栏「管理样式 → 令牌」', '全部页面 / 当前页 / 选中', '可用', '品牌色改红：命中 4 层、导航 3 处'],
  ['命名样式库', '5 个种子（主按钮 / 次按钮 / 幽灵 / 危险 / 深色）', '右栏「样式」行 + 管理浮层', '当前选中组', '可用', '套用即写 styleId，支持新建/复制/改名'],
  ['统一组件样式', 'fill / stroke / radius / shadow / textColor / fontSize', '「管理样式 → 统一组件样式」', '全部 / 当前页 / 选中', '可用但有坑', '一次刷 13 层；表格被刷成半灰'],
  ['表格主题', '8 套（描边 / 斑马 / 无框 / 卡片 / 深色 / 财务 / 紧凑 / 移动）', '表格选中后的「表格主题」行', '单张表格', '仅单表', '令牌改色对表格影响 0 层'],
  ['主组件 → 实例', 'instanceOf + 覆盖机制', '组件库 / 复制', '实例跟随主组件', '可用', '改主组件填充，实例同步 = true'],
  ['主题包 / 设计系统', '无 .asr-theme.json，无导入导出', '—', '—', '缺失', 'store 无 applyTheme / importTheme 方法'],
  ['批量表格主题', '无「应用到所有表格」', '—', '—', '缺失', '原型链上无 allTable/theme 批量方法'],
  ['导出换肤', '导出内联字面量颜色，无 CSS 变量主题层', '导出 HTML', '—', '缺失', '改主题必须回编辑器重导'],
];

const capRows = caps
  .map(
    ([name, detail, entry, scope, state, proof]) =>
      `<tr><td><b>${name}</b><div class="sub">${detail}</div></td><td>${entry}</td><td>${scope}</td><td><span class="tag ${state === '缺失' ? 'bad' : state === '仅单表' || state === '可用但有坑' ? 'warn' : 'ok'}">${state}</span></td><td class="sub">${proof}</td></tr>`,
  )
  .join('');

const plan = [
  ['P0', 'T0', '表格角色令牌化：表头底/斑马纹/描边/单元文字改为读角色令牌', '8h', 'S'],
  ['P0', 'T1', '全文档批量表格主题 +「应用到所有表格」UI / API / MCP', '4h', 'S'],
  ['P0', 'T2', '统一组件样式保护表格：按角色映射或整表跳过，禁止刷平', '3h', 'A'],
  ['P0', 'T3', '.asr-theme.json 主题包：令牌 + 命名样式 + 表格主题 + 字体，导入/导出/校验', '6h', 'S'],
  ['P0', 'T4', '游离样式检测并入 gate：非令牌颜色/字号列清单，导出前拦', '5h', 'A'],
  ['P1', 'T5', '核心 12 个预设角色化（按钮/导航/表单/表格/标签），换主题即换肤', '12h', 'S'],
  ['P1', 'T6', '导出 CSS 变量主题层 + 运行时切换（data-theme）', '7h', 'A'],
  ['P1', 'T7', 'MCP asr_theme 工具：list / apply / import / export', '4h', 'A'],
  ['P2', 'T8', 'Figma Variables / Tokens Studio JSON 导入', '6h', 'B'],
  ['P2', 'T9', '多品牌并行：一套文档挂多套主题，演示中切换', '10h', 'B'],
];
const planRows = plan
  .map(([p, id, name, h, s]) => `<tr><td class="mono">${p}</td><td class="mono">${id}</td><td>${name}</td><td class="mono">${h}</td><td><span class="tag ${s === 'S' ? 'ok' : s === 'A' ? 'warn' : 'mute'}">${s}</span></td></tr>`)
  .join('');

const acc = [
  ['A1', '改 brand 令牌', '导航选中态、按钮、表格选中行同时换色，旧 brand 色残留 0 层', '当前：表格 0 层跟随'],
  ['A2', '一键全部表格', 'applyTableThemeAll("table-zebra") 返回表格数 = 实际表格数', '当前：只支持单表'],
  ['A3', '统一组件样式', '表格子树颜色 diff = 0，或 4 类角色仍齐全（表头/斑马/描边/文字）', '当前：剩 4 色、半灰'],
  ['A4', '主题包往返', 'export → import → 文档 hash 与令牌表完全一致', '当前：无'],
  ['A5', '游离样式体检', '样本 100% 检出非令牌色，误报 ≤ 1 条', '当前：gate 无此项'],
  ['A6', '导出字节口径', '换主题前后 HTML 结构行数不变，仅颜色/字号字面量变化', '当前：无主题层'],
  ['A7', '旧文档零迁移', 'V0.2.1 文档打开后渲染 diff = 0（无 .asr-theme 走旧路径）', '必须回归'],
  ['A8', 'AI 直连', 'MCP asr_theme apply 后 asr_gate 通过、asr_export 产物换肤', '当前：14 工具无 theme'],
];

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Asoar 第十三轮 · 样式批改能力分析与方案</title>
<style>
:root{--ink:#15181d;--sub:#5d6675;--line:#e4e8ef;--bg:#f5f6f8;--card:#fff;--brand:#C8102E;--blue:#2f6bff;--ok:#0e9f6e;--warn:#b45309;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1140px;margin:0 auto;padding:36px 24px 76px}
header{background:linear-gradient(120deg,#111827,#3f1d24 55%,#C8102E);color:#fff;border-radius:18px;padding:38px 34px;position:relative;overflow:hidden}
header:after{content:"";position:absolute;right:-90px;bottom:-120px;width:340px;height:340px;border-radius:50%;background:rgba(255,255,255,.07)}
.eyebrow{font:12px/1 var(--mono);letter-spacing:.16em;text-transform:uppercase;opacity:.72}
h1{margin:14px 0 10px;font-size:33px;line-height:1.3;letter-spacing:-.01em}
header p{margin:0;max-width:800px;opacity:.9}
.pills{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}
.pill{font:12px/1 var(--mono);padding:9px 12px;border-radius:999px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.22)}
section{margin-top:26px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:26px 28px}
h2{font-size:20px;margin:0 0 8px;display:flex;align-items:center;gap:10px}
h2 .n{font:12px/1 var(--mono);color:var(--brand);background:#fdecef;border-radius:6px;padding:6px 8px}
.lead{color:var(--sub);margin:0 0 16px}
.verdict{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:6px}
.vbox{border:1px solid var(--line);border-radius:12px;padding:14px 16px;background:#fbfcfe}
.vbox b{display:block;font-size:15px;margin-bottom:4px}.vbox span{font-size:13px;color:var(--sub)}
.vbox.yes{border-color:#bbf7d0;background:#f0fdf4}.vbox.no{border-color:#fecaca;background:#fef2f2}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font:12px/1 var(--mono);color:var(--sub);text-transform:uppercase;letter-spacing:.05em}
.sub{color:var(--sub);font-size:12.5px;line-height:1.5}.mono{font-family:var(--mono);font-size:12.5px;color:var(--sub)}
.tag{display:inline-block;font:11px/1 var(--mono);padding:5px 7px;border-radius:6px;white-space:nowrap}
.tag.ok{background:#e8f7ef;color:#0e7a55}.tag.warn{background:#fff4e5;color:#9a4b04}.tag.bad{background:#fdecef;color:#a30d26}.tag.mute{background:#eef1f6;color:#5d6675}
.shots{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:8px}
figure.wide{grid-column:1/-1}
figure{margin:0;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#eef1f6}
figure img{display:block;width:100%;height:auto}
figcaption{padding:8px 10px;font-size:12px;color:var(--sub);background:#fff;line-height:1.5}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:4px 0 10px}
.kpi{border:1px solid var(--line);border-radius:12px;padding:14px;background:#fbfcfe}
.kpi b{display:block;font-size:24px;line-height:1.2}.kpi span{font-size:12.5px;color:var(--sub)}
.badnum{color:var(--brand)}
.flow{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.node{border:1px solid var(--line);border-radius:12px;padding:14px;background:#fbfcfe;font-size:13px}
.node b{display:block;margin-bottom:4px}.node code{font:11.5px var(--mono);color:var(--blue)}
.arrow{align-self:center;text-align:center;color:#9aa5b8;font-family:var(--mono)}
ul.tight{margin:0;padding-left:18px}ul.tight li{margin:7px 0}
.gap{border-left:3px solid var(--warn);background:#fffbeb;border-radius:0 10px 10px 0;padding:11px 14px;margin:8px 0;color:#78350f;font-size:14px}
.note{background:#f8fafc;border:1px solid var(--line);border-radius:10px;padding:12px 14px;color:var(--sub);font-size:13.5px}
footer{margin-top:24px;color:var(--sub);font-size:12.5px;text-align:center}
@media(max-width:900px){.shots,.verdict,.kpis,.flow{grid-template-columns:1fr}h1{font-size:26px}}
</style></head><body><div class="wrap">
<header>
  <div class="eyebrow">Asoar Round 13 · Style System Audit · 2026-12-13</div>
  <h1>能不能一键改掉全系统的样式？</h1>
  <p>结论：<b>有半套</b>。设计令牌 + 统一组件样式能一键换按钮、导航的字色/底色/圆角；但<b>表格自成一套主题、不跟令牌走</b>，也没有主题包与导出换肤层。对“按甲方设计系统出原型”的场景，目前只能算“批量改色”，还不能叫“换肤”。</p>
  <div class="pills"><span class="pill">真实窗口实测</span><span class="pill">3 张对比图</span><span class="pill">8 项能力盘点</span><span class="pill">P0 26h 最小闭环</span><span class="pill">V0.2.1 基线</span></div>
</header>

<section>
  <h2><span class="n">00</span>先回答你的问题</h2>
  <div class="verdict">
    <div class="vbox yes"><b>能一键改的</b><span>品牌色、正文色、字号、圆角、阴影；按钮/导航等“主组件”的填充、描边、文字色。作用域可选全部页面 / 当前页 / 选中。</span></div>
    <div class="vbox no"><b>改不动的</b><span>表格：表头底、斑马纹、边框、选中行由 8 套表格主题独立控制，令牌改色实测影响 <b>0 层</b>。</span></div>
    <div class="vbox no"><b>完全没有的</b><span>设计系统主题包（.asr-theme.json）、批量表格主题、导出 CSS 变量换肤、游离样式体检、AI 侧 theme 工具。</span></div>
  </div>
  <p class="lead" style="margin-top:14px">换句话说：<b>小型页面能靠令牌撑住；超过 10 屏、含表格与导航的系统级原型，现在会“改一半、剩一半”。</b></p>
</section>

<section>
  <h2><span class="n">01</span>测试方法（不是看代码猜）</h2>
  <ul class="tight">
    <li><b>环境</b>：Windows 本机，Asoar V0.2.1（Electron 原生窗口，非模拟器），1440×900。</li>
    <li><b>样本</b>：清空示例后新建 760×820 画板，插入「侧边导航栏」「主要按钮」「数据表格（斑马纹主题）」三个真实预设，共 44 个图层。</li>
    <li><b>动作</b>：① 令牌 brand #3E6BE0 → #C8102E（全部页面）② 统一组件样式 fill → #CCCCCC（全部页面）③ 主组件改色看实例是否跟随。</li>
    <li><b>口径</b>：直接调 <code>window.__asor.store</code> 的公开方法，读改前/改后节点颜色集合；截图用 <code>capturePage</code>。脚本：<code>scripts/probe-r13-style.cjs</code>，证据：<code>.verify/r13/style-probe.json</code>。</li>
  </ul>
</section>

<section>
  <h2><span class="n">02</span>三张图看懂现状</h2>
  <div class="shots">
    <figure><img alt="初始" src="data:image/png;base64,${b64('before.png')}"><figcaption><b>① 初始</b><br>导航选中态蓝底蓝字、按钮蓝、表格斑马纹</figcaption></figure>
    <figure><img alt="令牌改红后" src="data:image/png;base64,${b64('token.png')}"><figcaption><b>② 令牌 brand→红</b><br>按钮与选中文字变红；<b>选中底仍是蓝</b>，表格原样</figcaption></figure>
    <figure class="wide"><img alt="统一组件样式后" src="data:image/png;base64,${b64('flat.png')}"><figcaption><b>③ 统一 fill→灰</b><br>导航整块发灰、表格半灰半主题，红字还在</figcaption></figure>
  </div>
  <div class="kpis" style="margin-top:14px">
    <div class="kpi"><b class="badnum">${probe.token.touched}</b><span>令牌命中图层</span></div>
    <div class="kpi"><b class="badnum">${probe.token.tableChanged}</b><span>表格跟随令牌的图层</span></div>
    <div class="kpi"><b>${probe.flat.touched}</b><span>统一组件样式命中</span></div>
    <div class="kpi"><b>${probe.flat.tableAfterColors.length}</b><span>刷完后表格残留颜色数</span></div>
  </div>
  <p class="note">第②张图里“总览”底色仍是蓝（#E8EEFB，brandSoft 令牌没跟着 brand 联动）；第③张图更典型：表格被刷成 #CCCCCC，但描边/斑马/文字还留着 4 种主题色，导出就是“脏界面”。</p>
</section>

<section>
  <h2><span class="n">03</span>现有能力盘点（代码 + 实测）</h2>
  <table><thead><tr><th style="width:22%">能力</th><th>入口</th><th>作用域</th><th>状态</th><th>实测证据</th></tr></thead><tbody>
  ${capRows}
  </tbody></table>
</section>

<section>
  <h2><span class="n">04</span>为什么系统级原型会翻车</h2>
  <div class="gap"><b>缺口 1｜表格是“独立王国”</b>：8 套表格主题各自写死表头/斑马/边框色，令牌只匹配节点字面量，实测表格 0 层跟随。甲方的“表头灰、斑马浅、边框淡”三件套，改令牌改不到。</div>
  <div class="gap"><b>缺口 2｜令牌之间不联动</b>：brand 变红，brandSoft 仍蓝；语义角色（主色/主色浅/选中/悬停）没有派生关系，换品牌要手工改 8 个色。</div>
  <div class="gap"><b>缺口 3｜批量刷样式会破坏角色</b>：<code>restyleComponents({fill})</code> 对表格一视同仁，13 层里把表头、行、选中行刷成同一灰，剩下描边与文字色不匹配，比不刷更难看。</div>
  <div class="gap"><b>缺口 4｜没有“设计系统包”</b>：客户给一份色板/字号/圆角/组件规范，无法一次导入；换项目只能重头点一遍，也无法把调好的系统复用到下一个原型。</div>
  <div class="gap"><b>缺口 5｜导出写死颜色</b>：导出的 HTML 是字面量，客户临时要“红色版/蓝色版”得回编辑器重导；也没有暗色/多品牌切换。</div>
</section>

<section>
  <h2><span class="n">05</span>方案：加一层“主题”，而不是再加一个批量按钮</h2>
  <p class="lead">核心是把“颜色/字号/圆角”从<b>节点字面量</b>升级为<b>角色令牌</b>，让所有组件（含表格、导航）都只认角色，再由主题包给角色赋值。</p>
  <div class="flow">
    <div class="node"><b>① 令牌层</b><code>doc.theme.tokens</code><br>品牌 / 表面 / 文字 / 描边 / 状态 + 表格角色</div>
    <div class="node"><b>② 组件层</b><code>preset → role</code><br>导航、按钮、表格、表单引用角色而非色值</div>
    <div class="node"><b>③ 主题包</b><code>.asr-theme.json</code><br>一套系统皮肤：令牌 + 命名样式 + 表格主题 + 字体</div>
    <div class="node"><b>④ 出口</b><code>export / MCP</code><br>导出 CSS 变量；AI 用 asr_theme 一键套用</div>
  </div>
  <ul class="tight" style="margin-top:14px">
    <li><b>表格角色化</b>：<code>TableTheme</code> 不再存 hex，改存 <code>headerBg / zebraBg / border / cellText / selectedBg</code> 五个角色键；<code>setTableTheme</code> 解析角色取色。旧文档没有 theme 时按现有字面量渲染，零迁移。</li>
    <li><b>派生令牌</b>：brandSoft / brandHover 支持“由 brand 计算”（混白/混黑），也可手动覆盖；避免红字蓝底。</li>
    <li><b>表格保护</b>：<code>restyleComponents</code> 遇到 <code>tableRoot</code> 时按角色映射（表头→headerBg、行→cellBg），或整表跳过并提示“用表格主题改”，不再刷平。</li>
    <li><b>主题包</b>：<code>{schema:1, name, tokens, componentStyles, tableThemes, fonts}</code>；导入时校验版本与未知键，应用走一次事务，可一步撤销。</li>
    <li><b>体检</b>：导出前扫描“颜色/字号不在令牌表”的节点，输出 <code>游离样式</code> 清单（数量/位置/建议角色），阻断或警告可配。</li>
  </ul>
</section>

<section>
  <h2><span class="n">06</span>分期计划（推荐先做 P0）</h2>
  <table><thead><tr><th>期</th><th>ID</th><th>任务</th><th>工时</th><th>档</th></tr></thead><tbody>
  ${planRows}
  </tbody></table>
  <p class="note" style="margin-top:12px"><b>P0 = 26h（约 3.3 人日）</b>：表格跟令牌、全表批量主题、刷样式保护、主题包、游离样式体检。做完就能覆盖“甲方给一套系统规范 → 10 分钟套到 20 屏原型”的主路径。<b>P0+P1 = 49h</b> 再做预设角色化、导出换肤与 AI 工具。</p>
</section>

<section>
  <h2><span class="n">07</span>验收标准（可直接写成脚本）</h2>
  <table><thead><tr><th>ID</th><th>场景</th><th>判据</th><th>现状</th></tr></thead><tbody>
  ${acc.map(([id, s, c, now]) => `<tr><td class="mono">${id}</td><td><b>${s}</b></td><td>${c}</td><td class="sub">${now}</td></tr>`).join('')}
  </tbody></table>
</section>

<section>
  <h2><span class="n">08</span>兼容、风险与取舍</h2>
  <ul class="tight">
    <li><b>旧文档零迁移</b>：没有 <code>doc.theme</code> 就沿用现有字面量；表格主题缺角色键时回落到旧主题值。验收 A7 用渲染 diff = 0 守住。</li>
    <li><b>导出字节口径</b>：P0 阶段不改导出结构，只改颜色来源；P1 的 CSS 变量层作为可选开关，默认关闭。</li>
    <li><b>性能</b>：令牌解析按帧缓存，改一次主题只重算受影响帧；目标 1000 节点文档 < 80ms。</li>
    <li><b>取舍</b>：不做“任意 CSS 注入”（会破坏确定性与导出体积）；多品牌并行放 P2，先保证单主题闭环。</li>
  </ul>
</section>

<section>
  <h2><span class="n">09</span>建议</h2>
  <p class="lead">如果目标是“接企业系统原型”，建议直接排 <b>P0 26h</b>，并把 A1/A2/A3 三条作为本轮硬验收；P1 的导出换肤等有真实客户提出“同一原型多配色演示”再做，避免为演示场景过度设计。</p>
  <p class="note">本轮只做审计与方案，未改任何产品代码；探针脚本与证据已落在 <code>.verify/r13/</code>，可复跑。</p>
</section>

<footer>Asoar V0.2.1 · 2026-12-13 · 三张截图与数字均来自本机真实窗口；报告内嵌图片，离线可看。</footer>
</div></body></html>`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
console.log(JSON.stringify({ ok: true, file: path.relative(ROOT, OUT).replace(/\\/g, '/'), bytes: Buffer.byteLength(html), shots: ['before.png', 'token.png', 'flat.png'].filter((n) => b64(n)) }));
