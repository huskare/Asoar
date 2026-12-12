import { useEffect, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { descendantsOf, frameOf, framesOf } from '../model/geometry';
import type { CondBranch, CondExpr, LinkCondition, PrototypeLink, SceneNode } from '../model/types';
import {
  ACTIONS,
  DEFAULT_BEZIER,
  DIRECTIONS,
  EASINGS,
  TRANSITIONS,
  TRIGGERS,
  condTextOf,
  describeLink,
  diagnoseLinks,
  docModes,
  docVars,
  easingCssOf,
  resolveTransition,
  stateGroups,
  triggerMs,
  unreachableFrames,
  usesDirection,
  varNames,
} from '../model/prototype';
import { Icon } from './Icon';
import { Switch } from './common';
import { isPanel, panelStateNodes } from '../model/panel';

/**
 * 原型右栏（第四轮建，第五轮补 P2）。
 *
 * 结构是「列表 + 内联展开」，不是画布浮层：
 * - 右栏本来就窄（236px），浮层还得处理遮挡、焦点陷阱与关闭时机；
 * - 列表能一眼看到这个元素挂了几条交互，浮层一次只能看一条。
 * 借的是它的信息顺序：触发 → 操作 → 目标 → 动画 → 状态。
 */
export function PrototypeInspector({ store }: { store: EditorStore }): JSX.Element {
  useStoreVersion(store);
  const frames = framesOf(store.doc);
  const single = store.singleSelected();
  const selectedLink = store.selectedLinkId
    ? store.doc.prototype.links.find((l) => l.id === store.selectedLinkId)
    : undefined;

  // 锚定对象：选中连线时锚到它的来源节点，否则锚到当前选中的元素。
  const anchorId = selectedLink?.sourceNodeId ?? single?.id ?? null;
  const anchor: SceneNode | null = anchorId ? store.doc.nodes[anchorId] ?? null : null;
  const links = anchorId ? store.linksOf(anchorId) : [];

  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => {
    if (selectedLink) setEditingId(selectedLink.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLink?.id]);
  const editing = links.find((l) => l.id === editingId) ?? links[0] ?? null;

  const [target, setTarget] = useState('');
  useEffect(() => {
    if (!anchor) return;
    const sf = frameOf(store.doc, anchor.id);
    const next = frames.find((f) => f.id !== sf?.id);
    setTarget(next?.id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor?.id]);

  const diagnostics = diagnoseLinks(store.doc);
  const orphans = unreachableFrames(store.doc);
  const hotspotCount = new Set(store.doc.prototype.links.map((l) => l.sourceNodeId)).size;
  const otherFrames = frames.filter((f) => f.id !== (anchor ? frameOf(store.doc, anchor.id)?.id : undefined));

  return (
    <div className="inspector">
      <div className="prop-sec">
        <h4>原型</h4>
        <div className="proto-stat">
          <span><b>{store.doc.prototype.links.length}</b> 条连线</span>
          <span><b>{hotspotCount}</b> 个热区</span>
          <span className={orphans.length ? 'warn' : ''}><b>{orphans.length}</b> 未连接帧</span>
        </div>
        <div className="start-line" style={{ marginTop: 8 }}>
          <span>起始帧</span>
          <select
            className="inp"
            style={{ width: 132 }}
            value={store.doc.prototype.startFrameId ?? ''}
            onChange={(e) => store.setStartFrame(e.target.value)}
          >
            {frames.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {(diagnostics.length > 0 || orphans.length > 0) && (
        <div className="proto-issues">
          {diagnostics.slice(0, 3).map((d) => {
            const link = store.doc.prototype.links.find((l) => l.id === d.linkId);
            return (
              <button
                key={d.linkId + d.issue}
                type="button"
                className="proto-issue"
                onClick={() => {
                  if (!link) return;
                  store.setSelectedLink(link.id);
                  setEditingId(link.id);
                }}
                title="点一下定位到这条连线"
              >
                <span className="dot" />
                {d.message}
              </button>
            );
          })}
          {diagnostics.length === 0 && orphans.length > 0 && (
            <div className="proto-issue static">
              <span className="dot warn" />
              {orphans.length} 个帧从起始帧走不到：{orphans.slice(0, 2).map((f) => f.name).join('、')}
              {orphans.length > 2 ? ' 等' : ''}
            </div>
          )}
        </div>
      )}

      {!anchor && (
        <div className="prop-sec">
          <h4>从这里开始</h4>
          <ol className="proto-steps">
            <li>在画布上选一个按钮、卡片或文字</li>
            <li>把它拖到另一帧，或在下面选目标帧</li>
            <li>按 P 进预览，点一下验证跳转</li>
          </ol>
        </div>
      )}

      {anchor && anchor.type === 'frame' && (
        <div className="prop-sec">
          <h4>画板</h4>
          <div className="insp-note">「{anchor.name}」是画板。连线要从画板里的元素出发，先选中一个按钮或卡片。</div>
          <div className="start-line" style={{ marginTop: 8 }}>
            <span>设为起始帧</span>
            <Switch on={store.doc.prototype.startFrameId === anchor.id} onChange={() => store.setStartFrame(anchor.id)} />
          </div>
        </div>
      )}

      {anchor && anchor.type !== 'frame' && (
        <>
          <div className="prop-sec">
            <h4>交互 · {anchor.name}</h4>
            {links.length === 0 && <div className="insp-note">还没有交互。选个目标帧，然后添加一条。</div>}
            <div className="ix-list">
              {links.map((link, i) => (
                <div
                  key={link.id}
                  className={`ix-row${editing?.id === link.id ? ' on' : ''}`}
                  onClick={() => {
                    setEditingId(link.id);
                    store.setSelectedLink(link.id);
                  }}
                >
                  <span className="ix-idx">{i + 1}</span>
                  <span className="ix-text" title={describeLink(store.doc, link)}>
                    {describeLink(store.doc, link)}
                  </span>
                  <button
                    type="button"
                    className="ix-del"
                    title="删除这条交互"
                    onClick={(e) => {
                      e.stopPropagation();
                      store.removeLink(link.id);
                    }}
                  >
                    <Icon name="close" size={11} />
                  </button>
                </div>
              ))}
            </div>

            {otherFrames.length > 0 && (
              <>
                <div className="field" style={{ marginTop: 8 }}>
                  <label>目标帧</label>
                  <select className="inp" value={target} onChange={(e) => setTarget(e.target.value)}>
                    {otherFrames.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!target}
                    onClick={() => target && store.addLink(anchor.id, target)}
                  >
                    <Icon name="link" size={12} /> 添加跳转
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => store.addBackLink(anchor.id)}>
                    ＋ 返回
                  </button>
                </div>
              </>
            )}
            <button
              type="button"
              className="btn btn-sm proto-more"
              style={{ marginTop: 6, width: '100%' }}
              onClick={() => {
                const id = store.addBlankLink(anchor.id);
                if (id) setEditingId(id);
              }}
              title="先占一条空白交互，再在下面选动作（变量 / 状态 / 弹窗 / 滚动）"
            >
              ＋ 其它交互
            </button>
          </div>

          {editing && <LinkEditor store={store} link={editing} frames={frames} />}
        </>
      )}

      <VariablesSection store={store} />
    </div>
  );
}

/** 原型变量表（第五轮 P2）+ 变量集 / 模式（第九轮 A2）。 */
function VariablesSection({ store }: { store: EditorStore }) {
  const vars = docVars(store.doc);
  const modes = docModes(store.doc);
  const custom = (store.doc.prototype.varModes ?? []).length > 0;
  const activeId = store.doc.prototype.varModeId ?? modes[0]?.id ?? '';
  return (
    <div className="prop-sec">
      <h4>变量 · {vars.length}</h4>
      {vars.length === 0 && <div className="insp-note">用来做“登录后可见”“步骤 2/3”这类状态。加一个再选动作「设置变量」。</div>}
      {vars.map((v, i) => (
        <div className="var-row" key={i}>
          <input
            className="inp"
            value={v.name}
            placeholder="名称"
            onChange={(e) => store.updateVar(i, { name: e.target.value })}
          />
          <input
            className="inp"
            value={v.value}
            placeholder="值"
            onChange={(e) => store.updateVar(i, { value: e.target.value })}
          />
          <button type="button" className="ix-del" title="删除变量" onClick={() => store.removeVar(i)}>
            <Icon name="close" size={11} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-sm" style={{ marginTop: 6, width: '100%' }} onClick={() => store.addVar()}>
        ＋ 变量
      </button>

      {/* 变量集：整组取值，配合「设置变量模式」做明暗 / 登录态切换。 */}
      <div className="start-line" style={{ marginTop: 10 }}>
        <span>当前模式</span>
        <select
          className="inp"
          style={{ width: 132 }}
          value={activeId}
          onChange={(e) => store.setVarModeActive(e.target.value)}
        >
          {modes.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      {custom &&
        modes.map((m, i) => (
          <div className="mode-block" key={m.id} data-varmode={m.id}>
            <div className="var-row">
              <input
                className="inp"
                value={m.name}
                onChange={(e) => store.updateVarMode(i, { name: e.target.value })}
              />
              <button type="button" className="ix-del" title="删除这个模式" onClick={() => store.removeVarMode(i)}>
                <Icon name="close" size={11} />
              </button>
            </div>
            {vars.map((v) => (
              <div className="var-row" key={v.name}>
                <span className="mode-key" title={v.name}>
                  {v.name}
                </span>
                <input
                  className="inp"
                  value={m.values?.[v.name] ?? ''}
                  placeholder={v.value || '同默认'}
                  onChange={(e) => store.updateVarMode(i, { values: { [v.name]: e.target.value } })}
                />
              </div>
            ))}
          </div>
        ))}
      <button
        type="button"
        className="btn btn-sm"
        style={{ marginTop: 6, width: '100%' }}
        data-varmode-add="1"
        onClick={() => store.addVarMode()}
      >
        ＋ 模式（暗色 / 已登录…）
      </button>
      <div className="insp-note">切模式 = 整组变量换值；没填的变量沿用默认值。</div>
    </div>
  );
}
/** 单条交互的编辑器：七段式顺序，与常见交互面板一致，但留在右栏里。 */
function LinkEditor({
  store,
  link,
  frames,
}: {
  store: EditorStore;
  link: PrototypeLink;
  frames: SceneNode[];
}): JSX.Element {
  const t = resolveTransition(link);
  const trigger = TRIGGERS.find((x) => x.id === link.trigger);
  const dirOk = usesDirection(t.type);
  const baseTriggers = TRIGGERS.filter((x) => !x.p2);
  const p2Triggers = TRIGGERS.filter((x) => x.p2);
  const baseActions = ACTIONS.filter((x) => !x.p2);
  const p2Actions = ACTIONS.filter((x) => x.p2);
  const vars = varNames(store.doc);

  const srcFrame = frameOf(store.doc, link.sourceNodeId);
  const frameNodes = srcFrame
    ? [srcFrame, ...descendantsOf(store.doc, srcFrame.id)].filter((n) => n.type !== 'line')
    : [];
  const groups = stateGroups(store.doc, srcFrame?.id).filter((g) => g.id !== srcFrame?.id);
  const stateChildren = (link.variant?.groupId ? store.doc.nodes[link.variant.groupId]?.children ?? [] : []).map(
    (id) => store.doc.nodes[id],
  );
  // 第十一轮：只列当前帧里的动态面板（跨帧切状态没有意义，面板状态只在页内）。
  const panels = store.panelsInDoc().filter((p) => !srcFrame || frameOf(store.doc, p.id)?.id === srcFrame.id);
  const panelNode = link.panelState?.panelId ? store.doc.nodes[link.panelState.panelId] : null;
  const panelStates = panelNode && isPanel(panelNode) ? panelStateNodes(store.doc, panelNode) : [];

  return (
    <div className="prop-sec">
      <h4>交互设置</h4>

      <div className="field">
        <label>触发</label>
        <select
          className="inp"
          value={link.trigger}
          onChange={(e) => store.updateLink(link.id, { trigger: e.target.value as PrototypeLink['trigger'] })}
        >
          {baseTriggers.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
          <optgroup label="进阶（P2）">
            {p2Triggers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
      {trigger?.ms !== undefined && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>{link.trigger === 'hover' ? '防抖（ms）' : link.trigger === 'longpress' ? '按住时长（ms）' : '延时（ms）'}</label>
          <input
            className="inp"
            type="number"
            min={80}
            max={4000}
            step={50}
            value={triggerMs(link)}
            onChange={(e) => store.updateLink(link.id, { triggerMs: Number(e.target.value) || trigger.ms })}
          />
        </div>
      )}

      <div className="field" style={{ marginTop: 8 }}>
        <label>动作</label>
        <select
          className="inp"
          value={link.action}
          onChange={(e) => store.updateLink(link.id, { action: e.target.value as PrototypeLink['action'] })}
        >
          {baseActions.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
          <optgroup label="进阶（P2）">
            {p2Actions.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </optgroup>
        </select>
        {ACTIONS.find((x) => x.id === link.action)?.hint && (
          <div className="insp-note" style={{ marginTop: 4 }}>{ACTIONS.find((x) => x.id === link.action)!.hint}</div>
        )}
      </div>

      {(link.action === 'navigate' || link.action === 'cond' || link.action === 'submit') && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>
            {link.action === 'cond' ? '成立时跳到' : link.action === 'submit' ? '提交成功后跳到（可选）' : '目标帧'}
          </label>
          <select
            className="inp"
            value={link.targetFrameId ?? ''}
            onChange={(e) => store.updateLink(link.id, { targetFrameId: e.target.value })}
          >
            <option value="">{link.action === 'submit' ? '留在本帧' : '未设置'}</option>
            {frames.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {link.action === 'submit' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>通过后输出</label>
            <div className="mini-tabs">
              {(
                [
                  ['json', '下载 JSON'],
                  ['csv', '下载 CSV'],
                  ['clipboard', '复制 JSON'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={(link.submit?.format ?? 'json') === id ? 'on' : ''}
                  onClick={() => store.updateLink(link.id, { submit: { format: id } })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="insp-note">
            校验本帧全部控件（必填 / 长度 / 范围 / 正则），有错先标红不提交；通过后零网络生成本地文件。
          </div>
        </>
      )}

      {link.action === 'url' && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>地址</label>
          <input
            className="inp"
            placeholder="https://"
            value={link.url ?? ''}
            onChange={(e) => store.updateLink(link.id, { url: e.target.value })}
          />
        </div>
      )}

      {link.action === 'scroll' && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>滚动到</label>
          <div className="mini-tabs">
            <button
              type="button"
              className={link.scrollTo !== 'bottom' ? 'on' : ''}
              onClick={() => store.updateLink(link.id, { scrollTo: 'top' })}
            >
              顶部
            </button>
            <button
              type="button"
              className={link.scrollTo === 'bottom' ? 'on' : ''}
              onClick={() => store.updateLink(link.id, { scrollTo: 'bottom' })}
            >
              底部
            </button>
          </div>
        </div>
      )}

      {/* ---------------- P2：设置变量 ---------------- */}
      {link.action === 'setvar' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>变量</label>
            <select
              className="inp"
              value={link.setvar?.name ?? ''}
              onChange={(e) => store.updateLink(link.id, { setvar: { ...(link.setvar ?? { value: '' }), name: e.target.value } })}
            >
              <option value="">未选择</option>
              {vars.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            {vars.length === 0 && <div className="insp-note" style={{ marginTop: 4 }}>下面「变量」区还没有变量，先加一个。</div>}
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>运算</label>
            <select
              className="inp"
              value={link.setvar?.op ?? 'set'}
              onChange={(e) =>
                store.updateLink(link.id, {
                  setvar: { ...(link.setvar ?? { name: '', value: '' }), op: e.target.value as 'set' | 'toggle' | 'inc' },
                })
              }
            >
              <option value="set">赋值为</option>
              <option value="toggle">取反</option>
              <option value="inc">加一</option>
            </select>
          </div>
          {(link.setvar?.op ?? 'set') === 'set' && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>值</label>
              <input
                className="inp"
                value={link.setvar?.value ?? ''}
                placeholder="例如 true / 2 / 已登录"
                onChange={(e) => store.updateLink(link.id, { setvar: { ...(link.setvar ?? { name: '' }), value: e.target.value } })}
              />
            </div>
          )}
        </>
      )}

      {/* ---------------- 第九轮 A2：设置变量模式 ---------------- */}
      {link.action === 'setvarmode' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>变量集</label>
            <select
              className="inp"
              value={link.varMode ?? ''}
              onChange={(e) => store.updateLink(link.id, { varMode: e.target.value })}
            >
              <option value="">未选择</option>
              {docModes(store.doc).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div className="insp-note" style={{ marginTop: 4 }}>
            切换后整组变量一起换值（未覆盖的变量保留原值），条件判断立刻按新值算。
          </div>
        </>
      )}

      {/* ---------------- 第九轮 A1：条件动作树 ---------------- */}
      {link.action === 'cond' && <CondEditor store={store} link={link} frames={frames} vars={vars} />}

      {/* ---------------- P2：打开 / 关闭弹窗 ---------------- */}
      {(link.action === 'openmodal' || link.action === 'switchmodal') && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>弹窗画板</label>
            <select
              className="inp"
              value={link.modal?.frameId ?? ''}
              onChange={(e) =>
                store.updateLink(link.id, {
                  modal: { ...(link.modal ?? { position: 'center', dim: true, closeOnDim: true }), frameId: e.target.value },
                })
              }
            >
              <option value="">未选择</option>
              {frames
                .filter((f) => f.id !== srcFrame?.id)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>位置</label>
            <div className="mini-tabs">
              {(['center', 'bottom', 'fullscreen'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={(link.modal?.position ?? 'center') === p ? 'on' : ''}
                  onClick={() =>
                    store.updateLink(link.id, {
                      modal: { ...(link.modal ?? { frameId: '', dim: true, closeOnDim: true }), position: p },
                    })
                  }
                >
                  {p === 'center' ? '居中' : p === 'bottom' ? '底部' : '全屏'}
                </button>
              ))}
            </div>
          </div>
          <div className="start-line" style={{ marginTop: 8 }}>
            <span>半透明遮罩</span>
            <Switch
              on={link.modal?.dim ?? true}
              onChange={() =>
                store.updateLink(link.id, {
                  modal: { ...(link.modal ?? { frameId: '', position: 'center', closeOnDim: true }), dim: !(link.modal?.dim ?? true) },
                })
              }
            />
          </div>
          <div className="start-line" style={{ marginTop: 6 }}>
            <span>点遮罩关闭</span>
            <Switch
              on={link.modal?.closeOnDim ?? true}
              onChange={() =>
                store.updateLink(link.id, {
                  modal: { ...(link.modal ?? { frameId: '', position: 'center', dim: true }), closeOnDim: !(link.modal?.closeOnDim ?? true) },
                })
              }
            />
          </div>
        </>
      )}

      {/* ---------------- P2：变体切换 ---------------- */}
      {link.action === 'variant' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>状态组</label>
            <select
              className="inp"
              value={link.variant?.groupId ?? ''}
              onChange={(e) =>
                store.updateLink(link.id, {
                  variant: { groupId: e.target.value, stateId: '' },
                })
              }
            >
              <option value="">未选择</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}（{g.children?.length ?? 0} 个状态）
                </option>
              ))}
            </select>
            {groups.length === 0 && (
              <div className="insp-note" style={{ marginTop: 4 }}>当前帧还没有含 2 个以上子层的组。把几个状态叠成一个组即可。</div>
            )}
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>切到状态</label>
            <select
              className="inp"
              value={link.variant?.stateId ?? ''}
              onChange={(e) =>
                store.updateLink(link.id, {
                  variant: { ...(link.variant ?? { groupId: '' }), stateId: e.target.value },
                })
              }
            >
              <option value="">未选择</option>
              {stateChildren.filter(Boolean).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="insp-note" style={{ marginTop: 4 }}>
            导出后只显示被选中的状态，同组其它子层（含它们的后代）会隐藏。
          </div>
        </>
      )}

      {/* ---------------- 第十一轮：设置动态面板状态 ---------------- */}
      {link.action === 'setstate' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>面板</label>
            <select
              className="inp"
              value={link.panelState?.panelId ?? ''}
              onChange={(e) =>
                store.updateLink(link.id, {
                  panelState: { panelId: e.target.value, to: 'next', wrap: true },
                })
              }
            >
              <option value="">未选择</option>
              {panels.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}（{p.panel?.states.length ?? 0} 状态）
                </option>
              ))}
            </select>
            {panels.length === 0 && (
              <div className="insp-note" style={{ marginTop: 4 }}>
                当前帧没有动态面板。选中图层后右键「创建动态面板」。
              </div>
            )}
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>切到</label>
            <div className="mini-tabs">
              {(
                [
                  ['next', '下一个'],
                  ['prev', '上一个'],
                  ['index', '指定'],
                  ['stop', '停止循环'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={(link.panelState?.to ?? 'next') === k ? 'on' : ''}
                  onClick={() =>
                    store.updateLink(link.id, {
                      panelState: { ...(link.panelState ?? { panelId: '' }), to: k },
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {link.panelState?.to === 'index' && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>目标状态</label>
              <select
                className="inp"
                value={String(link.panelState?.index ?? 0)}
                onChange={(e) =>
                  store.updateLink(link.id, {
                    panelState: { ...(link.panelState ?? { panelId: '', to: 'index' }), index: Number(e.target.value) || 0 },
                  })
                }
              >
                {panelStates.map((s, i) => (
                  <option key={s.id} value={i}>
                    {i + 1}. {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="start-line" style={{ marginTop: 8 }}>
            <span>末态回到首态</span>
            <Switch
              on={link.panelState?.wrap ?? true}
              onChange={(v) =>
                store.updateLink(link.id, { panelState: { ...(link.panelState ?? { panelId: '', to: 'next' }), wrap: v } })
              }
            />
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>自动轮播（毫秒，0 = 关闭）</label>
            <input
              className="inp"
              type="number"
              min={0}
              step={200}
              value={link.panelState?.repeatMs ?? 0}
              onChange={(e) =>
                store.updateLink(link.id, {
                  panelState: { ...(link.panelState ?? { panelId: '', to: 'next' }), repeatMs: Math.max(0, Number(e.target.value) || 0) },
                })
              }
            />
          </div>
          <div className="insp-note" style={{ marginTop: 4 }}>
            切换动画取本连线下方「转场」设置；没配时用面板的默认动画。轮播会在下一次手动切换时停止。
          </div>
        </>
      )}

      {/* ---------------- P2：容器内滚动 ---------------- */}
      {link.action === 'scrollin' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>滚到</label>
            <div className="mini-tabs">
              {(['top', 'bottom', 'node'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={(link.scrollin?.to ?? 'top') === k ? 'on' : ''}
                  onClick={() =>
                    store.updateLink(link.id, {
                      scrollin: { ...(link.scrollin ?? {}), to: k },
                    })
                  }
                >
                  {k === 'top' ? '顶部' : k === 'bottom' ? '底部' : '元素'}
                </button>
              ))}
            </div>
          </div>
          {(link.scrollin?.to ?? 'top') === 'node' && (
            <>
              <div className="field" style={{ marginTop: 8 }}>
                <label>目标元素</label>
                <select
                  className="inp"
                  value={link.scrollin?.nodeId ?? ''}
                  onChange={(e) =>
                    store.updateLink(link.id, { scrollin: { ...(link.scrollin ?? { to: 'node' }), nodeId: e.target.value } })
                  }
                >
                  <option value="">未选择</option>
                  {frameNodes
                    .filter((n) => n.type !== 'frame')
                    .slice(0, 80)
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                </select>
              </div>
              {/* 第九轮 B4：给吸顶导航让位，滚到元素时上移多少像素。 */}
              <div className="field" style={{ marginTop: 8 }}>
                <label>偏移（px）</label>
                <input
                  className="inp"
                  type="number"
                  step={4}
                  value={link.scrollin?.offset ?? 0}
                  onChange={(e) =>
                    store.updateLink(link.id, {
                      scrollin: { ...(link.scrollin ?? { to: 'node' }), offset: Number(e.target.value) || 0 },
                    })
                  }
                />
              </div>
            </>
          )}
          <div className="insp-note" style={{ marginTop: 4 }}>
            滚动作用在当前帧上（导出是绝对定位的扁平结构，组/卡片暂不支持独立滚动层）。
          </div>
        </>
      )}

      <div className="field" style={{ marginTop: 8 }}>
        <label>转场</label>
        <select
          className="inp"
          value={t.type}
          onChange={(e) =>
            store.updateLink(link.id, {
              transition: { ...link.transition, type: e.target.value as PrototypeLink['transition']['type'] },
            })
          }
        >
          {TRANSITIONS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
        <div className="insp-note" style={{ marginTop: 4 }}>
          {TRANSITIONS.find((x) => x.id === t.type)?.hint ?? ''}
        </div>
      </div>

      {dirOk && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>方向</label>
          <div className="proto-dirs">
            {DIRECTIONS.map((d) => (
              <button
                key={d.id}
                type="button"
                className={t.direction === d.id ? 'on' : ''}
                title={d.label}
                onClick={() => store.updateLink(link.id, { transition: { ...link.transition, direction: d.id } })}
              >
                {d.glyph}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="field" style={{ marginTop: 8 }}>
        <label>缓动</label>
        <select
          className="inp"
          value={t.easing}
          onChange={(e) =>
            store.updateLink(link.id, {
              transition: { ...link.transition, easing: e.target.value as NonNullable<PrototypeLink['transition']['easing']> },
            })
          }
        >
          {EASINGS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </div>

      {/* 第九轮 S3：自定义贝塞尔 / 自定义弹性。 */}
      {t.easing === 'custom' && (
        <div className="field" style={{ marginTop: 6 }}>
          <label>控制点 x1 y1 x2 y2</label>
          <div className="grid2" style={{ gap: 4 }}>
            {(link.transition?.bezier ?? DEFAULT_BEZIER).map((v, i) => (
              <input
                key={i}
                className="inp"
                type="number"
                step={0.05}
                min={i % 2 === 0 ? 0 : -2}
                max={i % 2 === 0 ? 1 : 2}
                value={v}
                onChange={(e) => {
                  const b = [...(link.transition?.bezier ?? DEFAULT_BEZIER)] as [number, number, number, number];
                  b[i] = Number(e.target.value);
                  store.updateLink(link.id, { transition: { ...link.transition, bezier: b } });
                }}
              />
            ))}
          </div>
        </div>
      )}
      {t.easing === 'custom-spring' && (
        <div className="field" style={{ marginTop: 6 }}>
          <label>刚度 / 阻尼</label>
          <div className="grid2" style={{ gap: 4 }}>
            <input
              className="inp"
              type="number"
              min={40}
              max={600}
              step={10}
              value={link.transition?.spring?.stiffness ?? 260}
              onChange={(e) =>
                store.updateLink(link.id, {
                  transition: {
                    ...link.transition,
                    spring: { stiffness: Number(e.target.value) || 260, damping: link.transition?.spring?.damping ?? 22 },
                  },
                })
              }
            />
            <input
              className="inp"
              type="number"
              min={4}
              max={60}
              step={1}
              value={link.transition?.spring?.damping ?? 22}
              onChange={(e) =>
                store.updateLink(link.id, {
                  transition: {
                    ...link.transition,
                    spring: { stiffness: link.transition?.spring?.stiffness ?? 260, damping: Number(e.target.value) || 22 },
                  },
                })
              }
            />
          </div>
        </div>
      )}

      {/* 第九轮 B1：动画小样。36×48 的小方块按当前转场 + 缓动循环播放，
          改参数立刻能看到“弹不弹、拖不拖”，不用每次都进预览。 */}
      <div className="proto-preview" data-anim-preview="1" title="当前动画的小样">
        <div
          className="proto-preview-box"
          style={
            {
              animationDuration: `${t.duration}ms`,
              animationTimingFunction: easingCssOf(link),
            } as React.CSSProperties
          }
          data-anim={t.type}
        />
        <span>{easingCssOf(link)}</span>
      </div>

      <div className="field" style={{ marginTop: 8 }}>
        <label>时长（ms）</label>
        <input
          className="inp"
          type="number"
          min={120}
          max={800}
          step={20}
          value={t.duration}
          onChange={(e) =>
            store.updateLink(link.id, {
              transition: { ...link.transition, duration: Math.max(120, Math.min(800, Number(e.target.value) || 260)) },
            })
          }
        />
      </div>

      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" className="btn btn-sm" onClick={() => store.duplicateLink(link.id)} title="复制成一条反向触发的交互">
          <Icon name="copy" size={12} /> 复制
        </button>
        <button type="button" className="btn btn-sm btn-danger" onClick={() => store.removeLink(link.id)}>
          <Icon name="trash" size={12} /> 删除
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 第九轮 A1：条件动作树编辑器                                          */
/* ------------------------------------------------------------------ */

interface FlatCond {
  items: Array<{ varName: string; op: LinkCondition['op']; value: string }>;
  joiner: 'and' | 'or';
  negate: boolean;
}

function flattenCond(e?: CondExpr): FlatCond {
  if (!e) return { items: [{ varName: '', op: 'eq', value: '' }], joiner: 'and', negate: false };
  if (e.kind === 'cmp') return { items: [{ varName: e.varName, op: e.op, value: e.value }], joiner: 'and', negate: false };
  if (e.kind === 'not') {
    const inner = flattenCond(e.item);
    return { ...inner, negate: !inner.negate };
  }
  const items = e.items
    .filter((x): x is Extract<CondExpr, { kind: 'cmp' }> => x.kind === 'cmp')
    .map((x) => ({ varName: x.varName, op: x.op, value: x.value }));
  return { items: items.length ? items : [{ varName: '', op: 'eq', value: '' }], joiner: e.kind, negate: false };
}

function buildCond(f: FlatCond): CondExpr {
  const cmps: CondExpr[] = f.items.map((i) => ({ kind: 'cmp', ...i }));
  const base: CondExpr =
    cmps.length <= 1 ? cmps[0] ?? { kind: 'cmp', varName: '', op: 'eq', value: '' } : { kind: f.joiner, items: cmps };
  return f.negate ? { kind: 'not', item: base } : base;
}

function CondEditor({
  store,
  link,
  frames,
  vars,
}: {
  store: EditorStore;
  link: PrototypeLink;
  frames: SceneNode[];
  vars: string[];
}): JSX.Element {
  const tree = link.cond;
  const flat = flattenCond(tree?.when ?? (link.when ? { kind: 'cmp', varName: link.when.varName, op: link.when.op, value: link.when.value } : undefined));
  const thenBranch: CondBranch = tree?.then ?? { action: 'navigate', targetFrameId: link.targetFrameId ?? '' };
  const elseBranch: CondBranch | undefined = tree?.else;

  const write = (next: { when?: CondExpr; then?: CondBranch; else?: CondBranch | undefined }) => {
    store.updateLink(link.id, {
      cond: {
        when: next.when ?? tree?.when ?? buildCond(flat),
        then: next.then ?? thenBranch,
        else: 'else' in next ? next.else : elseBranch,
      },
    });
  };

  const setItem = (i: number, patch: Partial<FlatCond['items'][number]>) => {
    const items = flat.items.map((it, j) => (j === i ? { ...it, ...patch } : it));
    write({ when: buildCond({ ...flat, items }) });
  };

  return (
    <>
      <div className="field" style={{ marginTop: 8 }}>
        <label>条件（如果）</label>
        {flat.items.map((it, i) => (
          <div className="cond-row" key={i} data-cond-row="1">
            <select className="inp" value={it.varName} onChange={(e) => setItem(i, { varName: e.target.value })}>
              <option value="">变量</option>
              {vars.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <select
              className="inp"
              value={it.op}
              onChange={(e) => setItem(i, { op: e.target.value as LinkCondition['op'] })}
            >
              <option value="eq">=</option>
              <option value="neq">≠</option>
              <option value="has">含</option>
              <option value="empty">为空</option>
              <option value="gt">&gt;</option>
              <option value="lt">&lt;</option>
            </select>
            {it.op !== 'empty' && (
              <input className="inp" placeholder="值" value={it.value} onChange={(e) => setItem(i, { value: e.target.value })} />
            )}
            {flat.items.length > 1 && (
              <button
                type="button"
                className="ix-del"
                title="删掉这一条"
                onClick={() => write({ when: buildCond({ ...flat, items: flat.items.filter((_, j) => j !== i) }) })}
              >
                <Icon name="close" size={10} />
              </button>
            )}
          </div>
        ))}
        <div className="row" style={{ marginTop: 4 }}>
          {flat.items.length > 1 && (
            <div className="mini-tabs">
              <button type="button" className={flat.joiner === 'and' ? 'on' : ''} onClick={() => write({ when: buildCond({ ...flat, joiner: 'and' }) })}>
                且
              </button>
              <button type="button" className={flat.joiner === 'or' ? 'on' : ''} onClick={() => write({ when: buildCond({ ...flat, joiner: 'or' }) })}>
                或
              </button>
            </div>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={flat.items.length >= 3}
            title="再加一条判据（与 / 或 组合）"
            onClick={() =>
              write({ when: buildCond({ ...flat, items: [...flat.items, { varName: vars[0] ?? '', op: 'eq', value: '' }] }) })
            }
          >
            ＋ 条件
          </button>
          <button
            type="button"
            className={`btn btn-sm${flat.negate ? ' on' : ''}`}
            title="整条条件取反（非）"
            onClick={() => write({ when: buildCond({ ...flat, negate: !flat.negate }) })}
          >
            非
          </button>
        </div>
        <div className="insp-note" style={{ marginTop: 4 }}>
          {condTextOf(store.doc, tree?.when ?? buildCond(flat))}
        </div>
      </div>

      <div className="field" style={{ marginTop: 8 }}>
        <label>成立时</label>
        <BranchEditor
          store={store}
          branch={thenBranch}
          frames={frames}
          vars={vars}
          onChange={(b) => write({ then: b })}
        />
      </div>

      <div className="field" style={{ marginTop: 8 }}>
        <label>否则</label>
        {elseBranch ? (
          <>
            <BranchEditor
              store={store}
              branch={elseBranch}
              frames={frames}
              vars={vars}
              onChange={(b) => write({ else: b })}
            />
            <button type="button" className="btn btn-sm" style={{ marginTop: 4 }} onClick={() => write({ else: undefined })}>
              改为“什么都不做”
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => write({ else: { action: 'none' } })}>
            ＋ 加否则动作
          </button>
        )}
      </div>
    </>
  );
}

/** 分支动作：动作下拉 + 只显示这个动作真正需要的参数。 */
function BranchEditor({
  store,
  branch,
  frames,
  vars,
  onChange,
}: {
  store: EditorStore;
  branch: CondBranch;
  frames: SceneNode[];
  vars: string[];
  onChange: (b: CondBranch) => void;
}): JSX.Element {
  const options = ACTIONS.filter((a) => a.id !== 'cond' && a.id !== 'submit');
  const set = (patch: Partial<CondBranch>) => onChange({ ...branch, ...patch });
  return (
    <>
      <select className="inp" value={branch.action} onChange={(e) => set({ action: e.target.value as CondBranch['action'] })}>
        {options.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
      {(branch.action === 'navigate' || branch.action === 'openmodal' || branch.action === 'switchmodal') && (
        <select
          className="inp"
          style={{ marginTop: 4 }}
          value={branch.action === 'navigate' ? branch.targetFrameId ?? '' : branch.modal?.frameId ?? ''}
          onChange={(e) =>
            set(
              branch.action === 'navigate'
                ? { targetFrameId: e.target.value }
                : {
                    modal: {
                      ...(branch.modal ?? { position: 'center', dim: true, closeOnDim: true }),
                      frameId: e.target.value,
                    },
                  },
            )
          }
        >
          <option value="">选画板</option>
          {frames.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      )}
      {branch.action === 'setvar' && (
        <div className="cond-row" style={{ marginTop: 4 }}>
          <select
            className="inp"
            value={branch.setvar?.name ?? ''}
            onChange={(e) => set({ setvar: { ...(branch.setvar ?? { value: '' }), name: e.target.value } })}
          >
            <option value="">变量</option>
            {vars.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <input
            className="inp"
            placeholder="值"
            value={branch.setvar?.value ?? ''}
            onChange={(e) => set({ setvar: { ...(branch.setvar ?? { name: '' }), value: e.target.value } })}
          />
        </div>
      )}
      {branch.action === 'setvarmode' && (
        <select
          className="inp"
          style={{ marginTop: 4 }}
          value={branch.varMode ?? ''}
          onChange={(e) => set({ varMode: e.target.value })}
        >
          <option value="">选变量集</option>
          {docModes(store.doc).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      )}
      {branch.action === 'url' && (
        <input
          className="inp"
          style={{ marginTop: 4 }}
          placeholder="https://"
          value={branch.url ?? ''}
          onChange={(e) => set({ url: e.target.value })}
        />
      )}
      {branch.action === 'scrollin' && (
        <select
          className="inp"
          style={{ marginTop: 4 }}
          value={branch.scrollin?.to ?? 'top'}
          onChange={(e) => set({ scrollin: { ...(branch.scrollin ?? {}), to: e.target.value as 'top' | 'bottom' | 'node' } })}
        >
          <option value="top">滚到顶部</option>
          <option value="bottom">滚到底部</option>
        </select>
      )}
    </>
  );
}
