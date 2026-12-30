import { useEffect, useMemo, useRef, useState } from 'react';
import type { DocSummary, TemplateKind } from '../model/types';
import { Icon } from './Icon';
import { relativeTime } from './format';
import { NewDocDialog } from './NewDocDialog';
import { Rail } from './Shell';
import { SettingsDialog } from './SettingsDialog';
import { AIGuideDialog } from './AIGuideDialog';
import { loadSettings, type AppSettings } from '../model/settings';
import { syncWorkspaceReadmeNow } from '../model/readmeSync';
import { copyText } from './clipboard';

/**
 * 第八轮：C1 启动台。
 * 工作区 = 一条 40px 标题栏 + 左侧图标轨 + 仪表盘（继续上次 / 最近 / 新建 / 本机）。
 * 与上一版的差别只在「内容怎么排」：文件不再是四行表格，而是能认出稿子的缩略卡。
 */

/** 结构缩略图：没有截图缓存时用骨架图表达版式，尺寸/帧数照实显示。 */
function MiniFrame({ w, h, tint, lines = 4 }: { w: number; h: number; tint: string; lines?: number }): JSX.Element {
  return (
    <div className="mini-frame" style={{ width: w, height: h, background: tint }}>
      <i style={{ top: 7, width: '58%' }} />
      <i style={{ top: 15, width: '34%' }} />
      <i style={{ top: 25, width: '80%' }} />
      {Array.from({ length: lines }).map((_, i) => (
        <i key={i} style={{ top: 34 + i * 8, width: `${72 - i * 9}%` }} />
      ))}
      <i className="blk" style={{ bottom: 9 }} />
    </div>
  );
}

const TINTS = [
  'linear-gradient(150deg,#eef4ff,#dfe9fb)',
  'linear-gradient(150deg,#e9faf4,#d9f0e8)',
  'linear-gradient(150deg,#f1eeff,#e4defa)',
  'linear-gradient(150deg,#fff6e6,#f7e9cf)',
];

const TEMPLATES: Array<{ kind: TemplateKind; icon: 'device' | 'browser' | 'square'; name: string; note: string }> = [
  { kind: 'mobile', icon: 'device', name: '移动端 App', note: '390 × 844 · 三帧骨架' },
  { kind: 'web', icon: 'browser', name: 'Web 后台', note: '1440 × 1024 · 侧栏版式' },
  { kind: 'blank', icon: 'square', name: '空白画布', note: '自定义尺寸' },
];

function storageKB(): string {
  try {
    let n = 0;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('asor')) continue;
      n += (localStorage.getItem(k) ?? '').length;
    }
    return `${(n / 1024).toFixed(1)} KB`;
  } catch {
    return '—';
  }
}

export function Workspace({
  docs,
  recentProjects,
  onOpen,
  onCreate,
  onOpenFile,
  onOpenRecent,
  onDelete,
}: {
  docs: DocSummary[];
  recentProjects: Array<{ path: string; name: string }>;
  onOpen: (id: string) => void;
  onCreate: (name: string, template: TemplateKind) => void;
  onOpenFile: () => void;
  onOpenRecent: (path: string) => void;
  onDelete: (id: string) => void;
}): JSX.Element {
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<TemplateKind | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [copiedCfg, setCopiedCfg] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // 复制 MCP 配置要用真实的 asoard 路径；主进程 app:info 给出，拿不到时退回示例路径。
  const [asoardPath, setAsordPath] = useState('C:/path/to/Asoar/dist-electron/asoard.cjs');

  useEffect(() => {
    let alive = true;
    window.asr
      ?.info?.()
      .then((info) => {
        if (alive && info.asoardPath) setAsordPath(info.asoardPath);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const newTemplate = settings.defaultTemplate;

  const copyMcpConfig = (): void => {
    const cfg = {
      mcpServers: {
        asoar: {
          command: 'node',
          args: [asoardPath, 'mcp', '--workspace', settings.aiWorkspace || 'D:/Asoar/prototypes'],
        },
      },
    };
    void copyText(JSON.stringify(cfg, null, 2)).then((ok) => {
      if (!ok) return;
      setCopiedCfg(true);
      window.setTimeout(() => setCopiedCfg(false), 1800);
    });
  };

  // 工作区侧快捷键：Ctrl+N 新建、Ctrl+O / Ctrl+K 定位搜索框。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 设置 / 新建 / AI 说明 / 新建原型等弹窗打开时，工作台快捷键不能在背后触发。
      if (document.querySelector('.modal-mask')) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'n') {
        e.preventDefault();
        setDialog(newTemplate);
      } else if (key === 'o') {
        e.preventDefault();
        onOpenFile();
      } else if (key === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOpenFile, newTemplate]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter((d) => d.name.toLowerCase().includes(q));
  }, [docs, query]);

  const last = filtered[0] ?? null;
  const recent = filtered.slice(1, 5);
  const totalFrames = docs.reduce((n, d) => n + d.frameCount, 0);

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 11) return '早上好';
    if (h < 18) return '下午好';
    return '晚上好';
  })();

  return (
    <div className="app">
      <Rail
        active="files"
        onPick={() => undefined}
        editorOpen={false}
        onSettings={() => setSettingsOpen(true)}
        userName={settings.displayName}
      />
      <div className="app-main">
        <header className="ed-top ws-tb">
          <div className="tb-doc">
            <span className="ws-title">Asoar 工作台</span>
            <span className="ws-tag">本地 · 无需账号</span>
          </div>
          <div className="ed-top-right">
            <div className="ws-search">
              <Icon name="search" size={13} />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索本地文件…"
                aria-label="搜索本地文件"
              />
              <kbd>Ctrl K</kbd>
            </div>
            <button type="button" className="btn" onClick={onOpenFile} title="打开 .as 工程（Ctrl+O）">
              <Icon name="folder" size={13} /> 打开工程
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setDialog('mobile')}
              title="浏览全部模板（移动端 / Web 后台 / 空白画布），默认预览移动端模板"
              data-ws-template
            >
              从模板新建
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setDialog(newTemplate)}
              title="按设置中的默认模板新建（Ctrl+N）"
              data-ws-new
            >
              <Icon name="plus" size={14} /> 新建原型
            </button>
          </div>
        </header>

        <div className="ws1">
          <div className="ws1-head">
            <div>
              <h1>
                {greeting}，{settings.displayName || '设计师'}
              </h1>
              <p>
                {docs.length} 个项目 · {totalFrames} 个画板 · 全部保存在本机
              </p>
            </div>
            <button
              type="button"
              className="btn ws-head-gear"
              onClick={() => setSettingsOpen(true)}
              title="偏好设置"
            >
              <Icon name="settings" size={13} /> 设置
            </button>
          </div>

          {recentProjects.length > 0 && (
            <div className="ws-recent" aria-label="最近打开的工程">
              <span className="ws-recent-label">最近工程</span>
              {recentProjects.slice(0, 4).map((r) => (
                <button key={r.path} type="button" className="ws-recent-item" title={r.path} onClick={() => onOpenRecent(r.path)}>
                  <Icon name="folder" size={12} /> {r.name}
                </button>
              ))}
            </div>
          )}

          <div className="ws1-grid">
            <div className="ws1-col">
              {last ? (
                <>
                  <div className="ws1-label">继续上次</div>
                  <div className="last-card" data-continue>
                    <div className="last-shots">
                      {[0, 1, 2].map((i) => (
                        <MiniFrame key={i} w={78} h={168} tint={TINTS[0]} lines={i === 1 ? 5 : 4} />
                      ))}
                    </div>
                    <div className="last-info">
                      <div className="last-tag">
                        <i /> {last.frameCount} 个画板 · {relativeTime(last.updatedAt)}
                      </div>
                      <div className="last-name">{last.name}</div>
                      <div className="last-desc">
                        {last.pageCount > 1 ? `${last.pageCount} 页 · ` : ''}本地文件 · 自动保存
                      </div>
                      <div className="last-row">
                        <span>上次编辑 {relativeTime(last.updatedAt)}</span>
                        <span>结构缩略 · 非实时截图</span>
                      </div>
                      <div className="last-acts">
                        <button type="button" className="btn btn-primary" onClick={() => onOpen(last.id)}>
                          <Icon name="play" size={12} /> 继续编辑
                        </button>
                        <button type="button" className="btn" onClick={() => setDialog('blank')}>
                          新建原型
                        </button>
                        <span className="last-stat">
                          帧 {last.frameCount} · 页 {last.pageCount}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="ws1-empty" data-empty>
                  <b>{query ? '没有匹配的文件' : '还没有原型'}</b>
                  <span>
                    {query ? '换个关键词试试，或清空搜索。' : '选一个模板开始，30 秒画出 3 帧流程；也可以直接拖组件。'}
                  </span>
                  {!query && (
                    <span className="empty-acts">
                      {TEMPLATES.map((t) => (
                        <button key={t.kind} type="button" className="btn" onClick={() => setDialog(t.kind)}>
                          <Icon name={t.icon} size={13} /> {t.name}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
              )}

              {docs.length > 0 && (
                <div className="ws1-label">
                  最近使用 <span>{docs.length} 个 · 按修改时间</span>
                </div>
              )}
              {docs.length > 0 &&
                (recent.length === 0 ? (
                  <div className="ws1-empty sm">
                    <span>{query ? '没有更多匹配的文件' : '这是唯一的原型：新建第二个后会在这里排列。'}</span>
                  </div>
                ) : (
                <div className="recent-grid">
                  {recent.map((doc, i) => (
                    <div key={doc.id} className="recent-card">
                      <button type="button" className="rc-hit" onClick={() => onOpen(doc.id)}>
                        <span className="rc-shot">
                          <MiniFrame w={68} h={148} tint={TINTS[(i + 1) % TINTS.length]} lines={4} />
                        </span>
                        <span className="rc-meta">
                          <b>{doc.name}</b>
                          <small>
                            {relativeTime(doc.updatedAt)} · {doc.frameCount} 帧
                            {doc.pageCount > 1 ? ` · ${doc.pageCount} 页` : ''}
                          </small>
                          <span className="rc-foot">
                            <span className="badge">本地</span>
                            <span className="rc-dots">
                              {Array.from({ length: Math.min(3, doc.frameCount) }).map((_, k) => (
                                <i key={k} className="on" />
                              ))}
                              {Array.from({ length: Math.max(0, 3 - doc.frameCount) }).map((_, k) => (
                                <i key={`e${k}`} />
                              ))}
                            </span>
                          </span>
                        </span>
                        <span className="rc-go">打开 ›</span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn rc-del"
                        title="删除本地文件"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm(`删除「${doc.name}」？该操作不可撤销。`)) onDelete(doc.id);
                        }}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  ))}
                  {recent.length % 2 === 1 && recent.length < 4 && (
                    <button type="button" className="recent-card ghost" onClick={() => setDialog('blank')}>
                      <span className="ghost-in">
                        <Icon name="plus" size={16} />
                        <b>新建原型</b>
                        <small>移动端 / Web / 空白画布</small>
                      </span>
                    </button>
                  )}
                </div>
                ))}
              <div className="ws-ai-card">
                <div className="ws-ai-main">
                  <span className="ws-ai-badge">
                    <Icon name="code" size={15} />
                  </span>
                  <div className="ws-ai-txt">
                    <b>用 AI 帮你画原型</b>
                    <small>接入内置 MCP 服务或 asoard 命令行，让 AI 直接生成、修改 .as 工程，再回到界面微调和导出。</small>
                  </div>
                  <div className="ws-ai-acts">
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => setAiOpen(true)}>
                      AI 使用说明
                    </button>
                    <button type="button" className="btn btn-sm" onClick={copyMcpConfig}>
                      <Icon name={copiedCfg ? 'check' : 'copy'} size={12} /> {copiedCfg ? '已复制' : '复制 MCP 配置'}
                    </button>
                  </div>
                </div>
                <div className="ws-ai-steps">
                  <span>
                    <i>1</i> 把 MCP 配置粘进 AI 客户端
                  </span>
                  <span>
                    <i>2</i> 用自然语言描述页面与流程
                  </span>
                  <span>
                    <i>3</i> 打开生成的 .as 微调并导出
                  </span>
                </div>
              </div>

              {recent.length > 0 && recent.length < 4 && (
                <div className="ws-steps">
                  <div>
                    <b>1</b>
                    <span>
                      选模板
                      <small>移动端 / Web / 空白</small>
                    </span>
                  </div>
                  <div>
                    <b>2</b>
                    <span>
                      画界面
                      <small>拖组件 · 自动吸附</small>
                    </span>
                  </div>
                  <div>
                    <b>3</b>
                    <span>
                      导出
                      <small>预览链接 / 单页 HTML</small>
                    </span>
                  </div>
                </div>
              )}
            </div>

            <aside className="ws1-side">
              <div className="ws1-label">新建</div>
              {TEMPLATES.map((t) => (
                <button key={t.kind} type="button" className="tpl-row" onClick={() => setDialog(t.kind)}>
                  <span className="tpl-ic">
                    <Icon name={t.icon} size={15} />
                  </span>
                  <span>
                    <b>{t.name}</b>
                    <small>{t.note}</small>
                  </span>
                </button>
              ))}

              <div className="ws1-label" style={{ marginTop: 16 }}>
                帮助与设置
              </div>
              <button type="button" className="ws-set-row" onClick={() => setSettingsOpen(true)}>
                <span className="tpl-ic">
                  <Icon name="settings" size={15} />
                </span>
                <span className="ws-set-txt">
                  <b>偏好设置</b>
                  <small>称呼 · 默认模板 · 动效 · AI 目录</small>
                </span>
                <Icon name="chevron-right" size={13} />
              </button>
              <button type="button" className="ws-set-row" onClick={() => setAiOpen(true)}>
                <span className="tpl-ic">
                  <Icon name="code" size={15} />
                </span>
                <span className="ws-set-txt">
                  <b>AI 使用说明</b>
                  <small>MCP 接入 · CLI · 提示词模板</small>
                </span>
                <Icon name="chevron-right" size={13} />
              </button>

              <div className="ws1-label" style={{ marginTop: 16 }}>
                本机
              </div>
              <div className="stat-box">
                <div>
                  <span>项目</span>
                  <b>{docs.length}</b>
                </div>
                <div>
                  <span>画板</span>
                  <b>{totalFrames}</b>
                </div>
                <div>
                  <span>占用</span>
                  <b>{storageKB()}</b>
                </div>
              </div>
              <div className="ws1-label" style={{ marginTop: 16 }}>
                快捷键
              </div>
              <div className="kbd-box">
                <div className="kbd-kicker">工作台</div>
                <div>
                  <span>新建原型</span>
                  <kbd>Ctrl N</kbd>
                </div>
                <div>
                  <span>搜索文件</span>
                  <kbd>Ctrl K</kbd>
                </div>
                <div>
                  <span>打开工程</span>
                  <kbd>Ctrl O</kbd>
                </div>
                <div className="kbd-kicker">进入编辑器后</div>
                <div>
                  <span>插入画板</span>
                  <kbd>F</kbd>
                </div>
                <div>
                  <span>矩形 / 文本</span>
                  <kbd>R / T</kbd>
                </div>
                <div>
                  <span>拖动画布</span>
                  <kbd>Space</kbd>
                </div>
              </div>
              <p className="ws1-hint">
                localStorage 存储；导出 HTML 后可断网双击打开。云同步与协作在 P1 评估。
              </p>
            </aside>
          </div>
        </div>

        <footer className="ed-status ws-status">
          <span className="st-grp">本地 · {docs.length} 个项目 · {totalFrames} 个画板</span>
          <span className="st-grp">自动保存已开启</span>
          <span className="st-grp st-right mono">Ctrl K 搜索 · Ctrl N 新建</span>
        </footer>
      </div>

      {settingsOpen && (
        <SettingsDialog
          onClose={() => setSettingsOpen(false)}
          onChange={(next) => {
            const dirChanged = next.aiWorkspace !== settings.aiWorkspace;
            const reEnabled = next.autoSyncReadme && !settings.autoSyncReadme;
            setSettings(next);
            // 改过工作目录（或刚重新打开自动同步）才立即同步新目录；关掉自动同步则什么都不做。
            if (next.autoSyncReadme && (dirChanged || reEnabled)) void syncWorkspaceReadmeNow();
          }}
        />
      )}
      {aiOpen && (
        <AIGuideDialog
          settings={settings}
          onClose={() => setAiOpen(false)}
          onOpenSettings={() => {
            setAiOpen(false);
            setSettingsOpen(true);
          }}
        />
      )}
      {dialog && (
        <NewDocDialog
          initial={dialog}
          onClose={() => setDialog(null)}
          onCreate={(name, template) => {
            setDialog(null);
            onCreate(name, template);
          }}
        />
      )}
    </div>
  );
}
