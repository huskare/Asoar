import { useState } from 'react';
import type { TemplateKind } from '../model/types';
import {
  DEFAULT_SETTINGS,
  TEMPLATE_LABEL,
  applySettings,
  broadcastSettingsChanged,
  loadSettings,
  normalizeAIConfig,
  saveSettings,
  type AIConfig,
  type AppSettings,
} from '../model/settings';
import { aiConfigured, testAIConnection } from '../model/aiClient';
import { clearRecentProjects } from '../model/recentFiles';
import {
  describeReadmeSync,
  loadReadmeSyncState,
  syncWorkspaceReadmeNow,
  type ReadmeSyncState,
} from '../model/readmeSync';
import { Modal, Switch } from './common';
import { Icon } from './Icon';

const TEMPLATE_OPTIONS: TemplateKind[] = ['mobile', 'page', 'web', 'blank'];

function storageSummary(): string {
  try {
    let n = 0;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('asor')) continue;
      n += (localStorage.getItem(k) ?? '').length;
    }
    const rawDocs = localStorage.getItem('asor.docs.v1');
    const drafts = rawDocs ? Object.keys(JSON.parse(rawDocs) as Record<string, unknown>).length : 0;
    return `${(n / 1024).toFixed(1)} KB · ${drafts} 个本地草稿`;
  } catch {
    return '—';
  }
}

export function SettingsDialog({
  onClose,
  onChange,
}: {
  onClose: () => void;
  onChange?: (settings: AppSettings) => void;
}): JSX.Element {
  const [draft, setDraft] = useState<AppSettings>(() => loadSettings());
  const [cleared, setCleared] = useState(false);
  const [syncState, setSyncState] = useState<ReadmeSyncState | null>(() => loadReadmeSyncState());
  const [syncing, setSyncing] = useState(false);
  const [test, setTest] = useState<{ state: 'idle' | 'busy' | 'ok' | 'fail'; msg: string }>({
    state: 'idle',
    msg: '',
  });

  const patch = (p: Partial<AppSettings>): void => setDraft((prev) => ({ ...prev, ...p }));
  const patchAi = (p: Partial<AIConfig>): void =>
    setDraft((prev) => ({ ...prev, ai: { ...prev.ai, ...p } }));

  const runTest = (): void => {
    setTest({ state: 'busy', msg: '测试中…' });
    void testAIConnection(normalizeAIConfig(draft.ai)).then((r) => {
      if (r.ok) {
        const reply = (r.content || '').trim().replace(/\s+/g, ' ').slice(0, 24);
        setTest({ state: 'ok', msg: `✓ 连接成功${reply ? ` · 模型回复「${reply}」` : ''}` });
      } else {
        setTest({ state: 'fail', msg: `✕ ${r.error}` });
      }
    });
  };

  const save = (): void => {
    const next: AppSettings = {
      displayName: draft.displayName.trim().slice(0, 16) || DEFAULT_SETTINGS.displayName,
      defaultTemplate: draft.defaultTemplate,
      reduceMotion: draft.reduceMotion,
      aiWorkspace: draft.aiWorkspace.trim() || DEFAULT_SETTINGS.aiWorkspace,
      autoSyncReadme: draft.autoSyncReadme,
      ai: normalizeAIConfig(draft.ai),
    };
    saveSettings(next);
    applySettings(next);
    broadcastSettingsChanged();
    onChange?.(next);
    onClose();
  };

  return (
    <Modal
      title="设置"
      subtitle="偏好只保存在本机浏览器存储里，不会写进任何 .as 工程。"
      icon="settings"
      onClose={onClose}
      width={580}
      footer={
        <div className="dlg-foot">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setDraft({ ...DEFAULT_SETTINGS })}
            title="恢复默认值（点击保存后生效）"
          >
            恢复默认
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn primary" onClick={save} data-settings-save>
            <Icon name="check" size={14} /> 保存设置
          </button>
        </div>
      }
    >
      <div className="dlg-body ws-set-body">
        <div className="sec">
          <div className="sec-t">常规</div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>显示称呼</b>
              <small>首页问候语里使用的名字</small>
            </div>
            <input
              className="inp text set-inp"
              value={draft.displayName}
              maxLength={16}
              placeholder="设计师"
              onChange={(e) => patch({ displayName: e.target.value })}
            />
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>默认新建模板</b>
              <small>首页「新建原型」与 Ctrl+N 直接使用这个模板</small>
            </div>
            <select
              className="inp set-inp"
              value={draft.defaultTemplate}
              onChange={(e) => patch({ defaultTemplate: e.target.value as TemplateKind })}
            >
              {TEMPLATE_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {TEMPLATE_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>减少界面动效</b>
              <small>关闭面板、弹窗与过渡动画，低配机器更流畅</small>
            </div>
            <Switch on={draft.reduceMotion} onChange={(v) => patch({ reduceMotion: v })} label="减少界面动效" />
          </div>
        </div>

        <div className="sec">
          <div className="sec-t">
            AI 服务（编辑器内 AI 助手） <span className="badge p1">新</span>
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>接口协议</b>
              <small>OpenAI 兼容（DeepSeek / 通义 / OpenAI 等）；Key 只存本机，不进工程文件</small>
            </div>
            <span className="set-inp ai-proto-tag">OpenAI 兼容</span>
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>Base URL</b>
              <small>不含 /chat/completions，例：https://api.deepseek.com/v1</small>
            </div>
            <input
              className="inp text set-inp"
              value={draft.ai.baseUrl}
              placeholder="https://api.deepseek.com/v1"
              spellCheck={false}
              data-ai-base={1}
              onChange={(e) => {
                patchAi({ baseUrl: e.target.value });
                setTest({ state: 'idle', msg: '' });
              }}
            />
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>API Key</b>
              <small>本机保存；发送时的请求只发给上面这个 Base URL</small>
            </div>
            <input
              className="inp text set-inp"
              type="password"
              value={draft.ai.apiKey}
              placeholder="sk-…"
              autoComplete="off"
              spellCheck={false}
              data-ai-key={1}
              onChange={(e) => {
                patchAi({ apiKey: e.target.value });
                setTest({ state: 'idle', msg: '' });
              }}
            />
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>模型名</b>
              <small>例：deepseek-chat / qwen-plus / gpt-4o-mini</small>
            </div>
            <input
              className="inp text set-inp"
              value={draft.ai.model}
              placeholder="deepseek-chat"
              spellCheck={false}
              data-ai-model={1}
              onChange={(e) => {
                patchAi({ model: e.target.value });
                setTest({ state: 'idle', msg: '' });
              }}
            />
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>连接测试</b>
              <small data-ai-test={test.state}>
                {test.state === 'idle'
                  ? aiConfigured(draft.ai)
                    ? '模型配置已填好，可先测一下再保存'
                    : '还没填完整（Base URL / API Key / 模型名）'
                  : test.msg}
              </small>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={test.state === 'busy' || !aiConfigured(draft.ai)}
              onClick={runTest}
              title="用当前填的配置发一句 ping，确认 Key / 地址 / 模型名可用（不保存设置）"
            >
              {test.state === 'busy' ? '测试中…' : '测试连接'}
            </button>
          </div>
        </div>

        <div className="sec">
          <div className="sec-t">
            AI 与自动化 <span className="badge p1">AI</span>
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>AI 工作目录</b>
              <small>首页「复制 MCP 配置」与说明文档里的示例目录，换成你放原型的文件夹</small>
            </div>
            <input
              className="inp set-inp"
              value={draft.aiWorkspace}
              placeholder="D:/Asoar/prototypes"
              onChange={(e) => patch({ aiWorkspace: e.target.value })}
            />
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>自动维护工作目录 README</b>
              <small>启动或换版本时自动生成 / 刷新该目录的 README.md（只讲 CLI 与 MCP）</small>
            </div>
            <Switch on={draft.autoSyncReadme} onChange={(v) => patch({ autoSyncReadme: v })} label="自动维护工作目录 README" />
          </div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>README 同步状态</b>
              <small data-readme-status>{describeReadmeSync(syncState, draft.aiWorkspace) || '—'}</small>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={syncing}
                onClick={() => {
                  setSyncing(true);
                  void syncWorkspaceReadmeNow({ force: true, dir: draft.aiWorkspace })
                    .then(() => setSyncState(loadReadmeSyncState()))
                    .finally(() => setSyncing(false));
                }}
                title="不等版本变化，立即重写该目录的 README.md（AGENTS.md 不会被动）"
              >
                {syncing ? '生成中…' : '重新生成 README'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void window.asr?.reveal(draft.aiWorkspace)}
                title="在文件管理器里定位这个目录"
              >
                打开目录
              </button>
            </div>
          </div>
        </div>

        <div className="sec">
          <div className="sec-t">本机数据</div>
          <div className="set-row">
            <div className="set-row-txt">
              <b>存储占用</b>
              <small>{storageSummary()} · 清空工程请回首页在卡片上删除</small>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={cleared}
              onClick={() => {
                clearRecentProjects();
                setCleared(true);
              }}
              title="只清除首页「最近工程」列表，不会删除任何 .as 文件或本地草稿"
            >
              {cleared ? '已清空' : '清空最近工程'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}