import { useEffect, useMemo, useState } from 'react';
import type { AppSettings } from '../model/settings';
import { Modal } from './common';
import { Icon } from './Icon';
import { copyText } from './clipboard';

type GuideTab = 'panel' | 'mcp' | 'cli' | 'prompt' | 'tips';

const TABS: Array<{ key: GuideTab; label: string }> = [
  // 第二十四轮方案：编辑器内 AI 助手（右栏 ✦ AI 页签）——先讲最直接的用法，其余仍是对外接入口。
  { key: 'panel', label: '编辑器内 AI' },
  { key: 'mcp', label: 'MCP 接入' },
  { key: 'cli', label: '命令行 CLI' },
  { key: 'prompt', label: '提示词模板' },
  { key: 'tips', label: '注意事项' },
];

const PROMPTS: Array<{ title: string; note: string; text: string }> = [
  {
    title: '从零做一个原型',
    note: '适合：新建 .as，生成 3 个画板并挂好跳转',
    text:
      '请用 Asoar 的 MCP 工具从零做一个基金持仓 App 原型，保存为 demo.as：\n' +
      '1. 新建 390×844 文档，创建 3 个画板：持仓总览、收益趋势、交易确认；\n' +
      '2. 顶部是总资产卡片，中部用表格预设绑定一份持仓数据集（基金名称 / 金额 / 收益率 / 状态）；\n' +
      '3. 底部主按钮跳转到下一个画板，加上返回热区；\n' +
      '4. 整体使用蓝色品牌色与浅灰背景，对齐统一、不要重叠；\n' +
      '5. 完成后运行 asr_gate，并用 asr_export 导出 PNG 自己看图检查，有问题就修到通过再告诉我。',
  },
  {
    title: '修改已有工程',
    note: '适合：先读取真实节点 id，再批量改布局与文案',
    text:
      '请先对 demo.as 调用 asr_inspect 看懂页面结构，再用 asr_batch 批量完成下面的修改，不要手写整份 JSON：\n' +
      '- 把所有页面的标题字号统一提到 24，颜色改为品牌深蓝；\n' +
      '- 给「持仓总览」底部的按钮增加跳转到「收益趋势」的交互；\n' +
      '- 最后跑一次 asr_gate 和 asr_export（导出 PNG），确认没有遮挡或溢出。',
  },
  {
    title: '表格批量换肤',
    note: '适合：多张表格一次换主题，文案保持不变',
    text:
      '请先 asr_inspect 查看工程里有哪些表格，然后用 Asoar 的表格主题能力把全部表格统一换成「深色专业」主题，只改外观、不要改任何单元格文案；完成后跑 asr_gate 并导出 PNG 检查对比度。',
  },
];

function CodeBlock({ code, label }: { code: string; label?: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    const ok = await copyText(code);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className="code-block">
      <div className="code-block-bar">
        <span>{label ?? '复制即用'}</span>
        <button type="button" className="btn btn-sm" onClick={() => void copy()}>
          <Icon name={copied ? 'check' : 'copy'} size={12} /> {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre>{code}</pre>
    </div>
  );
}

export function AIGuideDialog({
  settings,
  onClose,
  onOpenSettings,
}: {
  settings: AppSettings;
  onClose: () => void;
  onOpenSettings: () => void;
}): JSX.Element {
  const [tab, setTab] = useState<GuideTab>('panel');
  const [version, setVersion] = useState('');
  // 主进程广播的真实 asoard 路径（拿不到时退回示例路径，并在界面上标出来）。
  const [asoardPath, setAsoardPath] = useState('C:/path/to/Asoar/dist-electron/asoard.cjs');
  const [hasRealPath, setHasRealPath] = useState(false);

  useEffect(() => {
    let alive = true;
    window.asr
      ?.info?.()
      .then((info) => {
        if (!alive) return;
        setVersion(info.version);
        if (info.asoardPath) {
          setAsoardPath(info.asoardPath);
          setHasRealPath(true);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const workspace = settings.aiWorkspace || 'D:/Asoar/prototypes';

  const mcpConfig = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            asoar: {
              command: 'node',
              args: [asoardPath, 'mcp', '--workspace', workspace],
            },
          },
        },
        null,
        2,
      ),
    [workspace, asoardPath],
  );

  const cliQuick = `# 1. 查看完整 AI 作者规范（工具、坐标、预设与验收清单）\nnode dist-electron/asoard.cjs guide\n\n# 2. 新建一个 390×844 的原型文档\nnode dist-electron/asoard.cjs new demo.as --name "订单原型" --size 390x844\n\n# 3. 查看画板与节点结构（拿到真实 id）\nnode dist-electron/asoard.cjs inspect demo.as --depth 2\n\n# 4. 批量执行 plan.json（整批原子生效，可一次撤销）\nnode dist-electron/asoard.cjs run plan.json --workspace . --json\n\n# 5. 导出前体检 + 导出单文件 HTML 与 PNG 预览\nnode dist-electron/asoard.cjs gate demo.as\nnode dist-electron/asoard.cjs export demo.as --html demo.html --png demo.png --w 390 --h 844 --scale 2 --no-shell`;

  const mcpConfigOneLine = JSON.stringify(JSON.parse(mcpConfig));

  return (
    <Modal
      title="AI 使用说明"
      subtitle="Asoar 内置 asoard CLI 与 MCP 服务：让 AI 直接读写 .as 原型文件，你只需在界面里微调与导出。"
      icon="code"
      onClose={onClose}
      width={680}
      footer={
        <div className="dlg-foot">
          <span className="dlg-foot-note">
            {version ? `当前版本 ${version} · ` : ''}全部数据留在本机，AI 只访问你指定的工作目录。
          </span>
          <button type="button" className="btn" onClick={onOpenSettings}>
            <Icon name="settings" size={13} /> 修改工作目录
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            知道了
          </button>
        </div>
      }
    >
      <div className="dlg-body ws-ai-guide">
        <div className="ai-tabs" role="tablist" aria-label="AI 使用说明分类">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={`ai-tab${tab === t.key ? ' on' : ''}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'panel' && (
          <div className="ai-pane">
            <div className="ai-steps">
              <div>
                <b>1</b>
                <span>
                  先在设置里填好模型
                  <small>设置 → AI 服务：Base URL / API Key / 模型名（OpenAI 兼容），可先点「测试连接」。Key 只存本机，不写进工程。</small>
                </span>
              </div>
              <div>
                <b>2</b>
                <span>
                  告诉编辑器要改哪一块
                  <small>选中对象旁有「✦ 让 AI 改它」浮条；顶栏 ✦ AI 或 Ctrl+K 开右栏面板；工具坞「AI 框选」(A) 可拖一个虚线框圈区域。也可在面板里「改范围」切到当前画板 / 页面。</small>
                </span>
              </div>
              <div>
                <b>3</b>
                <span>
                  说一句话 → 核对「变更计划」→ 应用
                  <small>AI 会先给可核对的改前 → 改后列表，点「应用到画布」才真正改文档；一步可「撤销本次」或 Ctrl+Z。校验不通过就不会给应用。</small>
                </span>
              </div>
            </div>
            <div className="ai-note">
              <Icon name="star" size={13} /> 只发「指令 + 作用范围内节点摘要」，不发整份工程、不发其它页面。
            </div>
            <div style={{ marginTop: 10 }}>
              <button type="button" className="btn" onClick={onOpenSettings}>
                <Icon name="settings" size={13} /> 打开设置 → AI 服务
              </button>
            </div>
          </div>
        )}

        {tab === 'mcp' && (
          <div className="ai-pane">
            <div className="ai-steps">
              <div>
                <b>1</b>
                <span>
                  打开支持 MCP 的 AI 客户端
                  <small>如 Claude Desktop、Cursor、Cherry Studio 等。</small>
                </span>
              </div>
              <div>
                <b>2</b>
                <span>
                  在客户端的 MCP 配置里加入 Asoar
                  <small>把示例里的路径换成你电脑上 Asoar 的实际目录；工作目录可在设置里改。</small>
                </span>
              </div>
              <div>
                <b>3</b>
                <span>
                  用自然语言让 AI 建原型
                  <small>AI 会调用 asr_doc / asr_batch / asr_gate / asr_export；完成后用本软件打开 .as 继续编辑。</small>
                </span>
              </div>
            </div>

            <div className="ai-note">
              <Icon name="folder" size={13} /> 当前工作目录：<code>{workspace}</code>
            </div>
            <div className="ai-note">
              <Icon name="text" size={13} /> 该目录的 <code>README.md</code> 由 Asoar 自动维护（只讲 CLI / MCP，换版本会刷新）；项目登记与目录结构写在{' '}
              <code>AGENTS.md</code>，Asoar 不会改它。
            </div>

            {!hasRealPath && (
              <div className="ai-note" data-mcp-path-hint="1">
                <Icon name="warning" size={13} /> 没拿到本机 asoard 路径，下面示例里的路径请手动替换成实际位置。
              </div>
            )}
            <CodeBlock label="MCP 客户端配置（JSON）" code={mcpConfig} />

            <details className="ai-details">
              <summary>常用 MCP 工具速览</summary>
              <ul>
                <li>
                  <code>asr_doc</code> 新建 / 打开 / 保存 .as 文档
                </li>
                <li>
                  <code>asr_inspect</code> 查看画板与节点结构，拿到真实节点 id
                </li>
                <li>
                  <code>asr_batch</code> 原子批量编辑（节点、文字、表格、交互）
                </li>
                <li>
                  <code>asr_gate</code> 导出前体检：结构、资源、字段、体积
                </li>
                <li>
                  <code>asr_export</code> 导出单文件 HTML 与 PNG 截图自检
                </li>
              </ul>
            </details>

            <CodeBlock label="或者复制成单行 JSON" code={mcpConfigOneLine} />
          </div>
        )}

        {tab === 'cli' && (
          <div className="ai-pane">
            <p className="ai-p">
              不想配置 MCP 时，可以直接在终端用 <code>asoard</code> 命令，或者让支持执行命令的 AI 调用它。以下命令在 Asoar
              项目目录下执行（打包版把 <code>node dist-electron/asoard.cjs</code> 换成安装目录里的 <code>asoard</code>）。
            </p>
            <CodeBlock label="CLI 常用命令" code={cliQuick} />
            <div className="ai-note">
              <Icon name="code" size={13} /> 批量编辑推荐把操作写进 <code>plan.json</code> 再执行{' '}
              <code>asoard run plan.json</code>：整批原子生效，一条撤销即可回退。
            </div>
          </div>
        )}

        {tab === 'prompt' && (
          <div className="ai-pane">
            <p className="ai-p">{'直接复制下面的提示词发给 AI（接入 MCP 或让 AI 执行 CLI 都可以）。'}</p>
            {PROMPTS.map((p) => (
              <div key={p.title} className="prompt-card">
                <div className="prompt-head">
                  <div>
                    <b>{p.title}</b>
                    <small>{p.note}</small>
                  </div>
                  <PromptCopy text={p.text} />
                </div>
                <pre>{p.text}</pre>
              </div>
            ))}
          </div>
        )}

        {tab === 'tips' && (
          <div className="ai-pane">
            <ul className="ai-tips">
              <li>
                <b>AI 改的是文件，不是当前窗口：</b>AI 通过 <code>.as</code> 文件工作；如果编辑器里正开着同一份草稿，改完后请重新打开工程，避免旧内容覆盖文件。
              </li>
              <li>
                <b>先让 AI 读再改：</b>提示词里要求先 <code>asr_inspect</code> 拿到真实节点 id，再批量操作，能避免节点重叠或引用失效。
              </li>
              <li>
                <b>交付前要求体检 + 看图：</b>让 AI 跑 <code>asr_gate</code> 并导出 PNG 自行检查；门禁通过不等于好看，遮挡、溢出、大片空白仍需看图确认。
              </li>
              <li>
                <b>表格和表单走预设：</b>表格用预设 + 数据集绑定，输入框 / 下拉 / 开关让 AI 走 <code>preset.insert</code>，不要用静态矩形冒充。
              </li>
              <li>
                <b>本地与离线：</b>MCP / CLI 只读写你指定的工作目录，不上传云端；导出的单文件 HTML 可断网双击打开。
              </li>
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}

function PromptCopy({ text }: { text: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-sm"
      onClick={() => {
        void copyText(text).then((ok) => {
          if (!ok) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} size={12} /> {copied ? '已复制' : '复制提示词'}
    </button>
  );
}