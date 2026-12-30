/**
 * 第二十四轮：右栏「✦ AI」页签——编辑器内的 AI 修改助手面板。
 *
 * 只负责渲染：作用范围（chip + 改范围）、聊天消息、变更计划卡、输入框。
 * 逻辑在 model/aiAssistant.ts（范围 / 上下文 / 会话）与 model/aiPlan.ts（预演 / 差异 / 应用）。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { EditorStore } from '../model/store';
import type { SceneNode } from '../model/types';
import { useStoreVersion } from '../model/useStore';
import { SETTINGS_CHANGED_EVENT, loadSettings } from '../model/settings';
import { aiConfigured } from '../model/aiClient';
import {
  aiApply,
  aiDiscard,
  aiSend,
  aiUndo,
  bindAiDoc,
  getAiState,
  resetAiChat,
  resolveAIScope,
  subscribeAi,
  targetsSummary,
  type AiMessage,
  type ResolvedScope,
} from '../model/aiAssistant';
import type { AIPlan, PlanItem } from '../model/aiPlan';

function Swatch({ color }: { color?: string }): JSX.Element | null {
  return color ? <i className="ai-sw" style={{ background: color }} /> : null;
}

function PlanRow({ it }: { it: PlanItem }): JSX.Element {
  return (
    <div className="ai-plrow">
      <span className="k">{it.field}</span>
      <span className="b">
        <Swatch color={it.colorBefore} />
        {it.before}
      </span>
      <span className="ar">→</span>
      <span className="a">
        <Swatch color={it.colorAfter} />
        {it.after}
      </span>
    </div>
  );
}

function PlanCard({ store, plan, msgId }: { store: EditorStore; plan: AIPlan; msgId: string }): JSX.Element {
  if (plan.status === 'invalid') {
    return (
      <div className="ai-plan bad" data-ai-plan="invalid">
        <div className="ai-plh">
          <span className="ai-plt">变更计划</span>
          <span className="ai-gate bad">✕ 未通过校验</span>
        </div>
        <div className="ai-plerr">{plan.error || '这份改法不合法，未生成计划'}</div>
        {plan.ops.length > 0 && (
          <div className="ai-plnote">
            模型原计划 {plan.ops.length} 条操作，被校验拦下；可以换个说法再试，或把错误信息告诉 AI。
          </div>
        )}
      </div>
    );
  }
  if (plan.status === 'applied') {
    const summ = plan.groups
      .map((g) => `${g.title}${g.items.length === 1 ? ` → ${g.items[0].after}` : ''}`)
      .slice(0, 2)
      .join('；');
    return (
      <div className="ai-plan done" data-ai-plan="applied">
        <div className="ai-plh">
          <span className="ai-done-t">✓ 已应用 · {plan.count} 处改动</span>
          <button
            type="button"
            className="ai-lnk"
            onClick={() => {
              const r = aiUndo(store, msgId);
              if (!r.ok && r.error) store.showHint(r.error);
            }}
          >
            撤销本次
          </button>
        </div>
        <div className="ai-plsub">{summ}</div>
      </div>
    );
  }
  if (plan.status === 'undone' || plan.status === 'discarded') {
    return (
      <div className="ai-plan muted" data-ai-plan={plan.status}>
        <div className="ai-plh">
          <span className="ai-muted-t">
            {plan.status === 'undone' ? '↺ 已撤销' : '已放弃'} · {plan.count} 处改动
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className={`ai-plan${plan.gatePass ? '' : ' bad'}`} data-ai-plan="pending">
      <div className="ai-plh">
        <span className="ai-plt">变更计划</span>
        <span className="ai-pln">{plan.count} 处改动</span>
        <span
          className={`ai-gate${plan.gatePass ? '' : ' bad'}`}
          title={[...plan.gateBlocked, ...plan.gateNotes].join('\n') || '在文档副本上预演 + 导出体检通过'}
        >
          {plan.gatePass
            ? plan.gateNotes.length
              ? `✓ 体检通过 · ${plan.gateNotes.length} 提示`
              : '✓ 体检通过'
            : '✕ 体检未通过'}
        </span>
      </div>
      {plan.groups.map((g, gi) => (
        <div className="ai-plg" key={`${g.title}-${gi}`}>
          <div className="ai-plgh">
            <span className="gi">{g.glyph}</span>
            {g.title}
          </div>
          {g.items.map((it, i) => (
            <PlanRow key={i} it={it} />
          ))}
        </div>
      ))}
      {!plan.gatePass && <div className="ai-plerr">{plan.gateBlocked.slice(0, 3).join('；')}</div>}
      <div className="ai-plf">
        <button
          type="button"
          className="ai-apply"
          data-ai-apply={msgId}
          disabled={!plan.gatePass}
          onClick={() => {
            const r = aiApply(store, msgId);
            if (!r.ok && r.error) store.showHint(`未能应用：${r.error}`);
          }}
        >
          应用到画布
        </button>
        <button type="button" className="ai-ghost" onClick={() => aiDiscard(msgId)}>
          放弃
        </button>
      </div>
      <div className="ai-plnote">
        应用后可 Ctrl+Z 一次撤销{targetsSummary(plan) ? ` · ${targetsSummary(plan)}` : ''}
      </div>
    </div>
  );
}

function suggestionsFor(store: EditorStore, scope: ResolvedScope): Array<{ t: string; d: string }> {
  const doc = store.doc;
  const roots = scope.roots.map((id) => doc.nodes[id]).filter((n): n is SceneNode => !!n);
  const tableRoot = roots.find((n) => !!n.table);
  const button = roots.find((n) => n.control?.kind === 'button');
  const textNode = roots.find((n) => n.type === 'text');
  const out: Array<{ t: string; d: string }> = [];
  if (tableRoot) {
    out.push({ t: '把这张表换成深色主题', d: '切到「深色表头」主题，只改外观' });
    out.push({ t: '行高改成 40，正文字号改 12', d: '更紧凑，不动数据' });
    out.push({ t: '智能匹配所有列宽', d: '按表头和数据长度自动算宽' });
  }
  if (button) {
    out.push({ t: '把这个按钮改成主按钮', d: '主要样式，读品牌色令牌' });
    out.push({ t: '按钮改成大号、胶囊圆角', d: 'size=lg · pill' });
    out.push({ t: '按钮文案改成「确认提交」', d: '只改文案，不动样式' });
  }
  if (textNode) out.push({ t: '把这段文字字号加大到 16，颜色改成 #141A26', d: 'text.set' });
  if (roots.length === 1 && roots[0] && !roots[0].table && !roots[0].control && roots[0].type !== 'text') {
    out.push({ t: '圆角改成 12，填充改成 #E8EEFB', d: 'node.update' });
  }
  if (scope.kind === 'frame') {
    out.push({ t: '把画板背景改成 #F4F6FA', d: '整板浅灰底' });
    out.push({ t: '画板改名为「订单详情」', d: '只改画板名' });
    out.push({ t: '新增一个主按钮，文案「确认提交」', d: 'preset.insert 按钮预设' });
  }
  if (scope.kind === 'page') {
    out.push({ t: '新增一个 390×844 的画板「订单详情」', d: '同页追加画板' });
    out.push({ t: '复制当前画板并改名「订单详情-副本」', d: 'frame.clone' });
  }
  if (scope.kind === 'region') {
    // 区域范围优先给“整块一起改”的建议，类型专属建议排在其后
    out.unshift({ t: '把这几个对象整体右移 16px', d: '位置 +16' });
    out.unshift({ t: '把这几个对象里的文字统一改成 14 号', d: '不改颜色和布局' });
  }
  if (!out.length) out.push({ t: '把选中的对象统一圆角到 12', d: 'node.update radius' });
  const seen = new Set<string>();
  const uniq: Array<{ t: string; d: string }> = [];
  for (const s of out) {
    if (seen.has(s.t)) continue;
    seen.add(s.t);
    uniq.push(s);
    if (uniq.length >= 3) break;
  }
  return uniq;
}

export function AIPanel({ store }: { store: EditorStore }): JSX.Element {
  useStoreVersion(store);
  const state = useSyncExternalStore(subscribeAi, getAiState, getAiState);
  const [cfg, setCfg] = useState(() => loadSettings().ai);
  const [text, setText] = useState('');
  const [pickOpen, setPickOpen] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bindAiDoc(store.doc.id);
  }, [store.doc.id]);

  useEffect(() => {
    const reload = (): void => setCfg(loadSettings().ai);
    window.addEventListener(SETTINGS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, reload);
  }, []);

  // 顶栏 / 浮条 / 右键 / 框选入口：带预填文字并聚焦输入框
  useEffect(() => {
    if (store.aiFocusTick === 0) return;
    if (store.aiPrefill) setText(store.aiPrefill);
    const t = window.setTimeout(() => taRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [store.aiFocusTick, store.aiPrefill]);

  // 新消息 / 思考中 → 滚到底部
  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.messages.length, state.busy]);

  const scope = resolveAIScope(store);
  const configured = aiConfigured(cfg);
  const busy = state.busy;
  const canSend = configured && !busy && text.trim().length > 0;
  const suggestions = suggestionsFor(store, scope);

  const send = (): void => {
    const t = text.trim();
    if (!t || busy) return;
    if (!configured) return;
    setText('');
    setPickOpen(false);
    void aiSend(store, t, cfg);
  };

  const openSettings = (): void => {
    window.dispatchEvent(new Event('asoar:open-settings'));
  };

  return (
    <div className="ai-panel" data-ai-panel="1">
      <div className="ai-top">
        <div className="ai-title">
          <em>✦</em> AI 助手
        </div>
        <div
          className={`ai-model${configured ? ' on' : ''}`}
          title={configured ? `${cfg.model} · ${cfg.baseUrl}` : '设置 → AI 服务'}
        >
          <span className="dot" />
          {configured ? `已连接 · ${cfg.model}` : '未连接模型'}
        </div>
        {state.messages.length > 0 && (
          <button type="button" className="ai-new" onClick={() => resetAiChat()} title="清空这次对话">
            新对话
          </button>
        )}
      </div>

      <div className="rp-body ai-body" ref={bodyRef}>
        <div className="ai-scope">
          <div className="ai-scope-h">
            <span>作用范围</span>
            <div className="ai-scope-acts">
              {!scope.auto && (
                <button
                  type="button"
                  onClick={() => store.setAiScope(null)}
                  title="恢复自动：有选区用选区，否则当前画板 / 页面"
                >
                  自动
                </button>
              )}
              <button type="button" onClick={() => setPickOpen((v) => !v)}>
                {pickOpen ? '收起' : '改范围'}
              </button>
            </div>
          </div>
          <div className="ai-chips">
            <span className="ai-chip" title={scope.sub}>
              <em className="ci">{scope.glyph}</em>
              {scope.label}
              {!scope.auto && (
                <button
                  type="button"
                  className="x"
                  title="清除这个范围，回到自动"
                  onClick={() => store.setAiScope(null)}
                >
                  ×
                </button>
              )}
            </span>
          </div>
          {pickOpen && (
            <div className="ai-pick">
              <button
                type="button"
                className={scope.kind === 'selection' ? 'on' : ''}
                disabled={store.selection.length === 0}
                onClick={() => {
                  store.setAiScope({ kind: 'selection' });
                  setPickOpen(false);
                }}
              >
                选区（{store.selection.length}）
              </button>
              <button
                type="button"
                className={scope.kind === 'frame' ? 'on' : ''}
                disabled={!store.activeFrame()}
                onClick={() => {
                  store.setAiScope({ kind: 'frame' });
                  setPickOpen(false);
                }}
              >
                当前画板
              </button>
              <button
                type="button"
                className={scope.kind === 'page' ? 'on' : ''}
                onClick={() => {
                  store.setAiScope({ kind: 'page' });
                  setPickOpen(false);
                }}
              >
                当前页面
              </button>
            </div>
          )}
          <div className={`ai-scope-sub${store.tool === 'ai-region' ? ' hot' : ''}`}>
            {store.tool === 'ai-region'
              ? '在画布上拖一个虚线框圈出要改的区域（Esc 取消）'
              : store.aiRegion
                ? scope.sub
                : scope.sub}
          </div>
        </div>

        {state.messages.length === 0 && !busy && (
          <>
            <div className="ai-hello">
              <div className="ai-ava">✦</div>
              <div>
                <b>选中什么，就让 AI 改什么</b>
                <p>
                  在画布上选对象、框选一片区域，或切到画板 / 页面，说一句话就行。AI 先给「变更计划」，你点应用才生效，一步可撤销。
                </p>
              </div>
            </div>
            <div className="ai-sugg-t">试试这些</div>
            {suggestions.map((s) => (
              <button
                key={s.t}
                type="button"
                className="ai-sug"
                onClick={() => {
                  setText(s.t);
                  taRef.current?.focus();
                }}
              >
                <b>{s.t}</b>
                <span>{s.d}</span>
              </button>
            ))}
          </>
        )}

        {state.messages.map((m: AiMessage) =>
          m.role === 'user' ? (
            <div key={m.id} className="ai-msg-u">
              {m.text}
            </div>
          ) : (
            <div key={m.id} className="ai-msg-a">
              <div className="ai-ava sm">✦</div>
              <div className="ai-msg-body">
                {m.text && <div className="ai-bubble">{m.text}</div>}
                {m.error && <div className="ai-bubble ai-err">{m.error}</div>}
                {m.plan && <PlanCard store={store} plan={m.plan} msgId={m.id} />}
              </div>
            </div>
          ),
        )}

        {busy && (
          <div className="ai-msg-a">
            <div className="ai-ava sm">✦</div>
            <div className="ai-bubble ai-busy">
              <span className="spinner" />
              正在想改法并预演…
            </div>
          </div>
        )}
      </div>

      <div className="ai-in">
        <textarea
          ref={taRef}
          className="ai-ta"
          data-ai-input="1"
          rows={3}
          value={text}
          disabled={!configured || busy}
          placeholder={configured ? '告诉 AI 要怎么改…（Enter 发送 · Shift+Enter 换行）' : '还没连接模型 · 去设置里填一下'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            } else if (e.key === 'Escape') {
              (e.target as HTMLTextAreaElement).blur();
              setPickOpen(false);
            }
          }}
        />
        <div className="ai-in-row">
          {configured ? (
            <span className="ai-in-hint">Enter 发送 · Shift+Enter 换行 · Esc 退出输入</span>
          ) : (
            <button type="button" className="ai-link" onClick={openSettings}>
              还没连接模型 · 去设置里填一下
            </button>
          )}
          <button type="button" className="ai-send" data-ai-send="1" disabled={!canSend} onClick={send}>
            {busy ? '思考中…' : '↑ 发送'}
          </button>
        </div>
      </div>
    </div>
  );
}