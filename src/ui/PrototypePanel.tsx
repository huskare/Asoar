import { useEffect, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { descendantsOf, frameOf, framesOf } from '../model/geometry';
import type {
  CondBranch,
  CondExpr,
  LinkCondition,
  PrototypeActionId,
  PrototypeLink,
  PrototypeStep,
  SceneNode,
} from '../model/types';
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
import { isFloat } from '../model/float';

/**
 * 原型右栏（第四轮建，第五轮补 P2）。
 *
 * 结构是「列表 + 内联展开」，不是画布浮层：
 * - 右栏本来就窄（236px），浮层还得处理遮挡、焦点陷阱与关闭时机；
 * - 列表能一眼看到这个元素挂了几条交互，浮层一次只能看一条。
 * 借的是它的信息顺序：触发 → 操作 → 目标 → 动画 → 状态。
 */
/** 列表数据集（中继器简化版）：选择容器 → 绑数据集 → 配分页/排序/过滤。 */
function ListSection({ store }: { store: EditorStore }): JSX.Element {
  const single = store.singleSelected();
  const node = single && (single.type === 'group' || single.type === 'frame') ? single : null;
  const lists = Object.values(store.doc.nodes).filter((n) => !!n.list);
  const datasets = store.doc.datasets ?? [];
  const target = node?.list ? node : null;
  const spec = target?.list ?? null;
  const ds = spec ? datasets.find((d) => d.id === spec.datasetId) : undefined;
  const children = (target?.children ?? []).map((id) => store.doc.nodes[id]).filter((n): n is SceneNode => !!n);
  return (
    <div className="prop-sec">
      <h4>列表数据集 · {lists.length}</h4>
      <div className="insp-note">
        中继器的简化替代：一行卡片当模板，运行时按数据集循环，可排序 / 过滤 / 翻页。
      </div>
      {datasets.length === 0 && (
        <div className="insp-note warn-note">先在「数据」里导入一份 CSV / TSV，列表才有数据可循环。</div>
      )}
      {node && !node.list && (
        <button
          type="button"
          className="btn btn-sm"
          style={{ marginTop: 8, width: '100%' }}
          disabled={!datasets.length}
          onClick={() => store.bindList(node.id)}
        >
          把「{node.name}」设为列表
        </button>
      )}
      {target && spec && (
        <div className="list-cfg">
          <div className="field" style={{ marginTop: 8 }}>
            <label>数据集</label>
            <select
              className="inp"
              value={spec.datasetId}
              onChange={(e) => store.updateList(target.id, { datasetId: e.target.value })}
            >
              <option value="">未绑定</option>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}（{d.rows.length} 行）
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>行模板</label>
            <select
              className="inp"
              value={spec.templateId ?? ''}
              onChange={(e) => store.updateList(target.id, { templateId: e.target.value })}
            >
              {children.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="field">
              <label>行间距</label>
              <input
                className="inp"
                type="number"
                min={0}
                value={spec.rowGap}
                onChange={(e) => store.updateList(target.id, { rowGap: Math.max(0, Number(e.target.value) || 0) })}
              />
            </div>
            <div className="field">
              <label>每页条数（0=全部）</label>
              <input
                className="inp"
                type="number"
                min={0}
                value={spec.pageSize}
                onChange={(e) => store.updateList(target.id, { pageSize: Math.max(0, Number(e.target.value) || 0) })}
              />
            </div>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="field">
              <label>排序字段</label>
              <select
                className="inp"
                value={spec.sortKey ?? ''}
                onChange={(e) => store.updateList(target.id, { sortKey: e.target.value })}
              >
                <option value="">不排序</option>
                {(ds?.fields ?? []).map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label || f.key}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>方向</label>
              <select
                className="inp"
                value={spec.sortDir ?? 'asc'}
                onChange={(e) => store.updateList(target.id, { sortDir: e.target.value as 'asc' | 'desc' })}
              >
                <option value="asc">升序</option>
                <option value="desc">降序</option>
              </select>
            </div>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>过滤（可选）</label>
            <div className="row">
              <select
                className="inp"
                value={spec.filterKey ?? ''}
                onChange={(e) => store.updateList(target.id, { filterKey: e.target.value })}
              >
                <option value="">不过滤</option>
                {(ds?.fields ?? []).map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label || f.key}
                  </option>
                ))}
              </select>
              <select
                className="inp"
                value={spec.filterOp ?? 'eq'}
                onChange={(e) =>
                  store.updateList(target.id, { filterOp: e.target.value as 'eq' | 'neq' | 'has' | 'gt' | 'lt' })
                }
              >
                <option value="eq">等于</option>
                <option value="neq">不等于</option>
                <option value="has">包含</option>
                <option value="gt">大于</option>
                <option value="lt">小于</option>
              </select>
            </div>
            <input
              className="inp"
              style={{ marginTop: 6 }}
              placeholder="比较值"
              value={spec.filterValue ?? ''}
              onChange={(e) => store.updateList(target.id, { filterValue: e.target.value })}
            />
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginTop: 8, width: '100%' }}
            onClick={() => store.unbindList(target.id)}
          >
            取消列表数据集
          </button>
        </div>
      )}
      {lists.length > 0 && !target && (
        <div className="insp-note" style={{ marginTop: 6 }}>
          已绑定：{lists.map((n) => n.name).join('、')}（选中其中一个即可改配置）
        </div>
      )}
    </div>
  );
}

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
          <h4>画板热区 · {anchor.name}</h4>
          <div className="insp-note">
            整画板热区：点画板里「没有自己交互」的地方都会走这条；元素自己的交互优先。
          </div>
          {links.length > 0 && (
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
                  {diagnostics.some((d) => d.linkId === link.id) && (
                    <span
                      className="ix-warn"
                      title={diagnostics
                        .filter((d) => d.linkId === link.id)
                        .map((d) => d.message)
                        .join('；')}
                    >
                      !
                    </span>
                  )}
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
          )}
          <div className="row" style={{ marginTop: 8 }}>
            {otherFrames.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={!target}
                onClick={() => target && store.addLink(anchor.id, target)}
              >
                <Icon name="link" size={12} /> 点画板就跳
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const id = store.addBlankLink(anchor.id);
                if (id) setEditingId(id);
              }}
            >
              ＋ 其它交互
            </button>
          </div>
          <div className="start-line" style={{ marginTop: 8 }}>
            <span>设为起始帧</span>
            <Switch on={store.doc.prototype.startFrameId === anchor.id} label="设为起始帧" onChange={() => store.setStartFrame(anchor.id)} />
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
                  <FrameSelect store={store} frames={otherFrames} value={target} onChange={setTarget} placeholder="未设置" />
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

        </>
      )}

      {anchor && editing && <LinkEditor store={store} link={editing} frames={frames} />}

      <VariablesSection store={store} />
      <ListSection store={store} />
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
/**
 * 动作参数编辑器（第十四轮）：主动作与「后续动作」共用同一套参数面板。
 *
 * 为什么抽出来：一个触发现在可以带一串动作（动作队列），
 * 如果后续动作另写一套参数控件，「跳转」在两处就会慢慢长得不一样。
 * 这里所有写入统一走 patch()：主动作 patch 到连线，后续动作 patch 到 then[i]。
 */
function ActionParams({
  store,
  obj,
  patch,
  frames,
  vars,
  srcFrame,
  frameNodes,
  groups,
  stateChildren,
  panels,
  panelStates,
  primaryLink,
}: {
  store: EditorStore;
  obj: PrototypeStep;
  patch: (p: Partial<PrototypeStep>) => void;
  frames: SceneNode[];
  vars: string[];
  srcFrame: SceneNode | null;
  frameNodes: SceneNode[];
  groups: SceneNode[];
  stateChildren: Array<SceneNode | undefined>;
  panels: SceneNode[];
  panelStates: SceneNode[];
  /** 条件判断的递归编辑器只支持主动作（避免队列里再嵌套队列）。 */
  primaryLink?: PrototypeLink;
}): JSX.Element {
  const listNodes = Object.values(store.doc.nodes).filter((n) => !!n.list);
  const floatNodes = Object.values(store.doc.nodes).filter(isFloat);
  return (
    <>
      {(obj.action === 'navigate' || obj.action === 'cond' || obj.action === 'submit') && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>
            {obj.action === 'cond' ? '成立时跳到' : obj.action === 'submit' ? '提交成功后跳到（可选）' : '目标帧'}
          </label>
          <FrameSelect
            store={store}
            frames={frames}
            value={obj.targetFrameId ?? ''}
            onChange={(v) => patch({ targetFrameId: v })}
            placeholder={obj.action === 'submit' ? '留在本帧' : '未设置'}
          />
        </div>
      )}

      {(obj.action === 'float.open' || obj.action === 'float.close' || obj.action === 'float.toggle') && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>目标浮窗</label>
          <select
            className="inp"
            value={obj.float?.nodeId ?? ''}
            onChange={(e) => patch({ float: { nodeId: e.target.value } })}
          >
            <option value="">未设置</option>
            {floatNodes.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
          <div className="insp-note">关闭浮窗留空时，关闭最上层浮窗。</div>
        </div>
      )}

      {obj.action === 'submit' && (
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
                  className={(obj.submit?.format ?? 'json') === id ? 'on' : ''}
                  onClick={() => patch({ submit: { format: id } })}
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

      {obj.action === 'url' && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>地址</label>
          <input
            className="inp"
            placeholder="https://"
            value={obj.url ?? ''}
            onChange={(e) => patch({ url: e.target.value })}
          />
        </div>
      )}

      {obj.action === 'scroll' && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>滚动到</label>
          <div className="mini-tabs">
            <button
              type="button"
              className={obj.scrollTo !== 'bottom' ? 'on' : ''}
              onClick={() => patch({ scrollTo: 'top' })}
            >
              顶部
            </button>
            <button
              type="button"
              className={obj.scrollTo === 'bottom' ? 'on' : ''}
              onClick={() => patch({ scrollTo: 'bottom' })}
            >
              底部
            </button>
          </div>
        </div>
      )}

      {/* ---------------- P2：设置变量 ---------------- */}
      {obj.action === 'setvar' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>变量</label>
            <select
              className="inp"
              value={obj.setvar?.name ?? ''}
              onChange={(e) => patch({ setvar: { ...(obj.setvar ?? { value: '' }), name: e.target.value } })}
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
              value={obj.setvar?.op ?? 'set'}
              onChange={(e) =>
                patch({
                  setvar: { ...(obj.setvar ?? { name: '', value: '' }), op: e.target.value as 'set' | 'toggle' | 'inc' },
                })
              }
            >
              <option value="set">赋值为</option>
              <option value="toggle">取反</option>
              <option value="inc">加一</option>
            </select>
          </div>
          {(obj.setvar?.op ?? 'set') === 'set' && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>值</label>
              <input
                className="inp"
                value={obj.setvar?.value ?? ''}
                placeholder="例如 true / 2 / 已登录"
                onChange={(e) => patch({ setvar: { ...(obj.setvar ?? { name: '' }), value: e.target.value } })}
              />
            </div>
          )}
        </>
      )}

      {/* ---------------- 第九轮 A2：设置变量模式 ---------------- */}
      {obj.action === 'setvarmode' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>变量集</label>
            <select
              className="inp"
              value={obj.varMode ?? ''}
              onChange={(e) => patch({ varMode: e.target.value })}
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
      {obj.action === 'cond' && primaryLink && <CondEditor store={store} link={primaryLink} frames={frames} vars={vars} />}

      {/* ---------------- P2：打开 / 关闭弹窗 ---------------- */}
      {(obj.action === 'openmodal' || obj.action === 'switchmodal') && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>弹窗画板</label>
            <FrameSelect
              store={store}
              frames={frames}
              value={obj.modal?.frameId ?? ''}
              onChange={(v) =>
                patch({
                  modal: { ...(obj.modal ?? { position: 'center', dim: true, closeOnDim: true }), frameId: v },
                })
              }
              placeholder="未选择"
              excludeId={srcFrame?.id}
            />
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>位置</label>
            <div className="mini-tabs">
              {(['center', 'bottom', 'fullscreen'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={(obj.modal?.position ?? 'center') === p ? 'on' : ''}
                  onClick={() =>
                    patch({
                      modal: { ...(obj.modal ?? { frameId: '', dim: true, closeOnDim: true }), position: p },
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
              on={obj.modal?.dim ?? true}
              label="半透明遮罩"
              onChange={() =>
                patch({
                  modal: { ...(obj.modal ?? { frameId: '', position: 'center', closeOnDim: true }), dim: !(obj.modal?.dim ?? true) },
                })
              }
            />
          </div>
          <div className="start-line" style={{ marginTop: 6 }}>
            <span>点遮罩关闭</span>
            <Switch
              on={obj.modal?.closeOnDim ?? true}
              label="点遮罩关闭"
              onChange={() =>
                patch({
                  modal: { ...(obj.modal ?? { frameId: '', position: 'center', dim: true }), closeOnDim: !(obj.modal?.closeOnDim ?? true) },
                })
              }
            />
          </div>
        </>
      )}

      {/* ---------------- P2：变体切换 ---------------- */}
      {obj.action === 'variant' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>状态组</label>
            <select
              className="inp"
              value={obj.variant?.groupId ?? ''}
              onChange={(e) =>
                patch({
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
              value={obj.variant?.stateId ?? ''}
              onChange={(e) =>
                patch({
                  variant: { ...(obj.variant ?? { groupId: '' }), stateId: e.target.value },
                })
              }
            >
              <option value="">未选择</option>
              {stateChildren.filter((c): c is SceneNode => !!c).map((c) => (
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
      {obj.action === 'setstate' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>面板</label>
            <select
              className="inp"
              value={obj.panelState?.panelId ?? ''}
              onChange={(e) =>
                patch({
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
                  className={(obj.panelState?.to ?? 'next') === k ? 'on' : ''}
                  onClick={() =>
                    patch({
                      panelState: { ...(obj.panelState ?? { panelId: '' }), to: k },
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {obj.panelState?.to === 'index' && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>目标状态</label>
              <select
                className="inp"
                value={String(obj.panelState?.index ?? 0)}
                onChange={(e) =>
                  patch({
                    panelState: { ...(obj.panelState ?? { panelId: '', to: 'index' }), index: Number(e.target.value) || 0 },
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
              on={obj.panelState?.wrap ?? true}
              label="末态回到首态"
              onChange={(v) =>
                patch({ panelState: { ...(obj.panelState ?? { panelId: '', to: 'next' }), wrap: v } })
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
              value={obj.panelState?.repeatMs ?? 0}
              onChange={(e) =>
                patch({
                  panelState: { ...(obj.panelState ?? { panelId: '', to: 'next' }), repeatMs: Math.max(0, Number(e.target.value) || 0) },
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
      {obj.action === 'scrollin' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>滚到</label>
            <div className="mini-tabs">
              {(['top', 'bottom', 'node'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={(obj.scrollin?.to ?? 'top') === k ? 'on' : ''}
                  onClick={() =>
                    patch({
                      scrollin: { ...(obj.scrollin ?? {}), to: k },
                    })
                  }
                >
                  {k === 'top' ? '顶部' : k === 'bottom' ? '底部' : '元素'}
                </button>
              ))}
            </div>
          </div>
          {(obj.scrollin?.to ?? 'top') === 'node' && (
            <>
              <div className="field" style={{ marginTop: 8 }}>
                <label>目标元素</label>
                <select
                  className="inp"
                  value={obj.scrollin?.nodeId ?? ''}
                  onChange={(e) =>
                    patch({ scrollin: { ...(obj.scrollin ?? { to: 'node' }), nodeId: e.target.value } })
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
                  value={obj.scrollin?.offset ?? 0}
                  onChange={(e) =>
                    patch({
                      scrollin: { ...(obj.scrollin ?? { to: 'node' }), offset: Number(e.target.value) || 0 },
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

      {/* ---------------- 第十四轮：显示 / 隐藏 / 切换显隐 ---------------- */}
      {(obj.action === 'show' || obj.action === 'hide' || obj.action === 'toggle') && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>图层</label>
            <select
              className="inp"
              value={obj.showhide?.nodeId ?? ''}
              onChange={(e) =>
                patch({
                  showhide: { ...(obj.showhide ?? { effect: 'fade', duration: 220 }), nodeId: e.target.value },
                })
              }
            >
              <option value="">未选择</option>
              {frameNodes
                .filter((n) => n.type !== 'frame')
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>效果</label>
            <div className="mini-tabs">
              {(
                [
                  ['none', '无'],
                  ['fade', '淡入淡出'],
                  ['slide', '滑动'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={(obj.showhide?.effect ?? 'none') === id ? 'on' : ''}
                  onClick={() =>
                    patch({ showhide: { ...(obj.showhide ?? { nodeId: '', duration: 220 }), effect: id } })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {(obj.showhide?.effect ?? 'none') !== 'none' && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>时长（ms）</label>
              <input
                className="inp"
                type="number"
                min={80}
                max={1200}
                step={20}
                value={obj.showhide?.duration ?? 220}
                onChange={(e) =>
                  patch({
                    showhide: {
                      ...(obj.showhide ?? { nodeId: '', effect: 'fade' }),
                      duration: Number(e.target.value) || 220,
                    },
                  })
                }
              />
            </div>
          )}
          <div className="insp-note" style={{ marginTop: 4 }}>
            设计期隐藏的图层也能被它显示出来：导出时会带着 display:none 一起打包，运行时只切显隐。
          </div>
        </>
      )}

      {/* ---------------- 第十四轮：设置文本 ---------------- */}
      {obj.action === 'settext' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>文本图层</label>
            <select
              className="inp"
              value={obj.settext?.nodeId ?? ''}
              onChange={(e) => patch({ settext: { ...(obj.settext ?? { text: '' }), nodeId: e.target.value } })}
            >
              <option value="">未选择</option>
              {frameNodes
                .filter((n) => n.type === 'text')
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>新文案</label>
            <textarea
              className="inp"
              rows={2}
              placeholder="例如 已加载 12 条"
              value={obj.settext?.text ?? ''}
              onChange={(e) => patch({ settext: { ...(obj.settext ?? { nodeId: '' }), text: e.target.value } })}
            />
          </div>
          <div className="insp-note" style={{ marginTop: 4 }}>
            支持 {'{{变量}}'} 插值：切变量集或改变量后，这段文案会按当前值重算。
          </div>
        </>
      )}

      {/* ---------------- 第十四轮：设置图像 ---------------- */}
      {obj.action === 'setimage' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>图像图层</label>
            <select
              className="inp"
              value={obj.setimage?.nodeId ?? ''}
              onChange={(e) =>
                patch({ setimage: { ...(obj.setimage ?? { source: 'node' }), nodeId: e.target.value } })
              }
            >
              <option value="">未选择</option>
              {frameNodes
                .filter((n) => n.type === 'image')
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>换成</label>
            <select
              className="inp"
              value={obj.setimage?.source ?? 'node'}
              onChange={(e) =>
                patch({
                  setimage: {
                    ...(obj.setimage ?? { nodeId: '' }),
                    source: e.target.value as 'node' | 'url' | 'asset',
                  },
                })
              }
            >
              <option value="node">文档里另一张图</option>
              <option value="url">外链地址</option>
              <option value="asset">已上传资源</option>
            </select>
          </div>
          {(obj.setimage?.source ?? 'node') === 'node' && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>用哪张图</label>
              <select
                className="inp"
                value={obj.setimage?.fromNodeId ?? ''}
                onChange={(e) =>
                  patch({ setimage: { ...(obj.setimage ?? { nodeId: '', source: 'node' }), fromNodeId: e.target.value } })
                }
              >
                <option value="">未选择</option>
                {Object.values(store.doc.nodes)
                  .filter((n) => n.type === 'image' && n.id !== obj.setimage?.nodeId)
                  .slice(0, 80)
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
          {obj.setimage?.source === 'url' && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>图片地址</label>
              <input
                className="inp"
                placeholder="https://example.com/photo.png"
                value={obj.setimage?.url ?? ''}
                onChange={(e) => patch({ setimage: { ...(obj.setimage ?? { nodeId: '', source: 'url' }), url: e.target.value } })}
              />
              <div className="insp-note" style={{ marginTop: 4 }}>
                外链需要联网才看得到；断网场景建议用「已上传资源」。
              </div>
            </div>
          )}
          {obj.setimage?.source === 'asset' && (
            <>
              <div className="field" style={{ marginTop: 8 }}>
                <label>资源</label>
                <select
                  className="inp"
                  value={obj.setimage?.assetId ?? ''}
                  onChange={(e) =>
                    patch({ setimage: { ...(obj.setimage ?? { nodeId: '', source: 'asset' }), assetId: e.target.value } })
                  }
                >
                  <option value="">未选择</option>
                  {Object.values(store.doc.assets).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ marginTop: 8 }}>
                <label>上传新图（内嵌进导出）</label>
                <input
                  className="inp"
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const fr = new FileReader();
                    fr.onload = () => {
                      const id = store.addAsset(String(fr.result), f.name);
                      if (id)
                        patch({
                          setimage: { ...(obj.setimage ?? { nodeId: '', source: 'asset' }), source: 'asset', assetId: id },
                        });
                    };
                    fr.readAsDataURL(f);
                  }}
                />
              </div>
            </>
          )}
        </>
      )}

      {/* ---------------- 第十四轮：变换 ---------------- */}
      {obj.action === 'transform' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>图层</label>
            <select
              className="inp"
              value={obj.transform?.nodeId ?? ''}
              onChange={(e) => patch({ transform: { ...(obj.transform ?? {}), nodeId: e.target.value } })}
            >
              <option value="">未选择</option>
              {frameNodes
                .filter((n) => n.type !== 'frame')
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="field">
              <label>水平位移</label>
              <input
                className="inp"
                type="number"
                step={4}
                value={obj.transform?.dx ?? 0}
                onChange={(e) =>
                  patch({ transform: { ...(obj.transform ?? { nodeId: '' }), dx: Number(e.target.value) || 0 } })
                }
              />
            </div>
            <div className="field">
              <label>垂直位移</label>
              <input
                className="inp"
                type="number"
                step={4}
                value={obj.transform?.dy ?? 0}
                onChange={(e) =>
                  patch({ transform: { ...(obj.transform ?? { nodeId: '' }), dy: Number(e.target.value) || 0 } })
                }
              />
            </div>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="field">
              <label>旋转（度）</label>
              <input
                className="inp"
                type="number"
                step={15}
                placeholder="不改"
                value={obj.transform?.rotate ?? ''}
                onChange={(e) =>
                  patch({
                    transform: {
                      ...(obj.transform ?? { nodeId: '' }),
                      rotate: e.target.value === '' ? undefined : Number(e.target.value),
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label>透明度（%）</label>
              <input
                className="inp"
                type="number"
                min={0}
                max={100}
                step={5}
                placeholder="不改"
                value={obj.transform?.opacity ?? ''}
                onChange={(e) =>
                  patch({
                    transform: {
                      ...(obj.transform ?? { nodeId: '' }),
                      opacity: e.target.value === '' ? undefined : Number(e.target.value),
                    },
                  })
                }
              />
            </div>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="field">
              <label>宽（px，0=不改）</label>
              <input
                className="inp"
                type="number"
                min={0}
                value={obj.transform?.w ?? 0}
                onChange={(e) =>
                  patch({ transform: { ...(obj.transform ?? { nodeId: '' }), w: Number(e.target.value) || 0 } })
                }
              />
            </div>
            <div className="field">
              <label>高（px，0=不改）</label>
              <input
                className="inp"
                type="number"
                min={0}
                value={obj.transform?.h ?? 0}
                onChange={(e) =>
                  patch({ transform: { ...(obj.transform ?? { nodeId: '' }), h: Number(e.target.value) || 0 } })
                }
              />
            </div>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>层级</label>
            <div className="mini-tabs">
              {(
                [
                  ['', '不改'],
                  ['front', '置顶'],
                  ['back', '置底'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id || 'none'}
                  type="button"
                  className={(obj.transform?.z ?? '') === id ? 'on' : ''}
                  onClick={() =>
                    patch({ transform: { ...(obj.transform ?? { nodeId: '' }), z: id === '' ? undefined : id } })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="start-line" style={{ marginTop: 8 }}>
            <span>补一段过渡动画</span>
            <Switch
              on={!!obj.transform?.animate}
              label="补一段过渡动画"
              onChange={(v) => patch({ transform: { ...(obj.transform ?? { nodeId: '' }), animate: v } })}
            />
          </div>
          {obj.transform?.animate && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>时长（ms）</label>
              <input
                className="inp"
                type="number"
                min={80}
                max={1200}
                step={20}
                value={obj.transform?.duration ?? 220}
                onChange={(e) =>
                  patch({
                    transform: { ...(obj.transform ?? { nodeId: '' }), duration: Number(e.target.value) || 220 },
                  })
                }
              />
            </div>
          )}
          <div className="insp-note" style={{ marginTop: 4 }}>
            位移是相对量（每次触发在当前基础上累加）；旋转 / 大小 / 透明度是绝对量。留空的项不会被改。
          </div>
        </>
      )}

      {/* ---------------- 第十四轮：列表数据集 ---------------- */}
      {obj.action === 'list' && (
        <>
          <div className="field" style={{ marginTop: 8 }}>
            <label>列表</label>
            <select
              className="inp"
              value={obj.list?.listId ?? ''}
              onChange={(e) => {
                const lid = e.target.value;
                patch({ list: lid ? store.defaultListAction(lid, 'sort') : undefined });
              }}
            >
              <option value="">未选择</option>
              {listNodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
            {listNodes.length === 0 && (
              <div className="insp-note" style={{ marginTop: 4 }}>
                还没有列表：选一个「一行卡片」的组，在下面的「列表数据集」区点「设为列表」。
              </div>
            )}
          </div>
          {obj.list?.listId && (
            <>
              <div className="field" style={{ marginTop: 8 }}>
                <label>操作</label>
                <select
                  className="inp"
                  value={obj.list?.op ?? 'sort'}
                  onChange={(e) =>
                    patch({
                      list: {
                        ...store.defaultListAction(obj.list!.listId, e.target.value as NonNullable<PrototypeStep['list']>['op']),
                        op: e.target.value as NonNullable<PrototypeStep['list']>['op'],
                      },
                    })
                  }
                >
                  <option value="sort">排序</option>
                  <option value="unsort">清除排序</option>
                  <option value="filter">过滤</option>
                  <option value="unfilter">清除过滤</option>
                  <option value="page">跳到第 N 页</option>
                  <option value="pagesize">设置每页条数</option>
                </select>
              </div>
              {(obj.list?.op === 'sort' || obj.list?.op === 'filter') && (
                <div className="field" style={{ marginTop: 8 }}>
                  <label>字段</label>
                  <select
                    className="inp"
                    value={obj.list?.key ?? ''}
                    onChange={(e) => patch({ list: { ...obj.list!, key: e.target.value } })}
                  >
                    {listFieldKeys(store, obj.list?.listId ?? '').map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {obj.list?.op === 'sort' && (
                <div className="field" style={{ marginTop: 8 }}>
                  <label>方向</label>
                  <div className="mini-tabs">
                    {(
                      [
                        ['asc', '升序'],
                        ['desc', '降序'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={(obj.list?.dir ?? 'asc') === id ? 'on' : ''}
                        onClick={() => patch({ list: { ...obj.list!, dir: id } })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {obj.list?.op === 'filter' && (
                <>
                  <div className="field" style={{ marginTop: 8 }}>
                    <label>条件</label>
                    <select
                      className="inp"
                      value={obj.list?.cmp ?? 'eq'}
                      onChange={(e) =>
                        patch({ list: { ...obj.list!, cmp: e.target.value as 'eq' | 'neq' | 'has' | 'gt' | 'lt' } })
                      }
                    >
                      <option value="eq">等于</option>
                      <option value="neq">不等于</option>
                      <option value="has">包含</option>
                      <option value="gt">大于</option>
                      <option value="lt">小于</option>
                    </select>
                  </div>
                  <div className="field" style={{ marginTop: 8 }}>
                    <label>值</label>
                    <input
                      className="inp"
                      value={obj.list?.value ?? ''}
                      onChange={(e) => patch({ list: { ...obj.list!, value: e.target.value } })}
                    />
                  </div>
                </>
              )}
              {obj.list?.op === 'page' && (
                <div className="field" style={{ marginTop: 8 }}>
                  <label>页码（从 1 开始）</label>
                  <input
                    className="inp"
                    type="number"
                    min={1}
                    value={(obj.list?.index ?? 0) + 1}
                    onChange={(e) =>
                      patch({ list: { ...obj.list!, index: Math.max(0, (Number(e.target.value) || 1) - 1) } })
                    }
                  />
                </div>
              )}
              {obj.list?.op === 'pagesize' && (
                <div className="field" style={{ marginTop: 8 }}>
                  <label>每页条数（0=不分页）</label>
                  <input
                    className="inp"
                    type="number"
                    min={0}
                    value={obj.list?.size ?? 0}
                    onChange={(e) => patch({ list: { ...obj.list!, size: Math.max(0, Number(e.target.value) || 0) } })}
                  />
                </div>
              )}
            </>
          )}
        </>
      )}

    </>
  );
}


/** 列表字段候选（动作面板下拉用）：取列表绑定的数据集字段 key。 */
function listFieldKeys(store: EditorStore, listId: string): string[] {
  const spec = store.doc.nodes[listId]?.list;
  const ds = (store.doc.datasets ?? []).find((d) => d.id === spec?.datasetId);
  return (ds?.fields ?? []).map((f) => f.key);
}

/** 队列里一步的默认参数（换动作时补一份，避免半截配置）。 */
function stepDefaults(action: PrototypeActionId): Partial<PrototypeStep> {
  if (action === 'show' || action === 'hide' || action === 'toggle')
    return { showhide: { nodeId: '', effect: 'fade', duration: 220 } };
  if (action === 'transform') return { transform: { nodeId: '', animate: true, duration: 220 } };
  if (action === 'float.open' || action === 'float.close' || action === 'float.toggle') return { float: { nodeId: '' } };
  return {};
}

/**
 * 动作队列的一行：动作下拉 + 上移/下移/删除 + 可展开的参数。
 * 主动作仍是连线的 action 字段，这里只编辑 then[i]，所以不需要第二套导出逻辑。
 */
function QueueStep({
  store,
  link,
  step,
  index,
  frames,
  vars,
  srcFrame,
  frameNodes,
  groups,
  stateChildren,
  panels,
  panelStates,
}: {
  store: EditorStore;
  link: PrototypeLink;
  step: PrototypeStep;
  index: number;
  frames: SceneNode[];
  vars: string[];
  srcFrame: SceneNode | null;
  frameNodes: SceneNode[];
  groups: SceneNode[];
  stateChildren: Array<SceneNode | undefined>;
  panels: SceneNode[];
  panelStates: SceneNode[];
}): JSX.Element {
  const [open, setOpen] = useState(true);
  return (
    <div className="qstep">
      <div className="qstep-head">
        <span className="qstep-idx">{index + 2}</span>
        <select
          className="inp"
          value={step.action}
          onChange={(e) => {
            const next = e.target.value as PrototypeActionId;
            store.updateStep(link.id, index, { action: next, ...stepDefaults(next) });
          }}
        >
          {ACTIONS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
        <button type="button" className="qstep-btn" title="上移" onClick={() => store.moveStep(link.id, index, -1)}>
          ↑
        </button>
        <button type="button" className="qstep-btn" title="下移" onClick={() => store.moveStep(link.id, index, 1)}>
          ↓
        </button>
        <button type="button" className="qstep-btn" title="删除这一步" onClick={() => store.removeStep(link.id, index)}>
          ×
        </button>
      </div>
      <button type="button" className="qstep-toggle" onClick={() => setOpen(!open)}>
        {open ? '收起参数' : '展开参数'}
      </button>
      {open && (
        <div className="qstep-body">
          <ActionParams
            store={store}
            obj={step}
            patch={(p) => store.updateStep(link.id, index, p)}
            frames={frames}
            vars={vars}
            srcFrame={srcFrame}
            frameNodes={frameNodes}
            groups={groups}
            stateChildren={stateChildren}
            panels={panels}
            panelStates={panelStates}
          />
        </div>
      )}
    </div>
  );
}

/**
 * 目标帧选择器（第十四轮 P0）：按页面分组 + 可搜索。
 * 多页面原型里目标帧可能几十个，平铺下拉里找一个画板很容易选错。
 */
function FrameSelect({
  store,
  frames,
  value,
  onChange,
  placeholder,
  excludeId,
}: {
  store: EditorStore;
  frames: SceneNode[];
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  excludeId?: string;
}): JSX.Element {
  const [q, setQ] = useState('');
  const kw = q.trim().toLowerCase();
  const doc = store.doc;
  const allow = new Set(frames.map((f) => f.id));
  const groups = doc.pages
    .map((p) => ({
      page: p,
      frames: p.frameIds
        .map((id) => doc.nodes[id])
        .filter((f): f is SceneNode => !!f && f.type === 'frame' && f.id !== excludeId)
        .filter((f) => allow.size === 0 || allow.has(f.id))
        .filter((f) => !kw || f.name.toLowerCase().indexOf(kw) >= 0),
    }))
    .filter((g) => g.frames.length > 0);
  return (
    <div className="frame-pick">
      <input
        className="inp frame-pick-q"
        placeholder="搜索画板名…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <select className="inp" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder ?? '未设置'}</option>
        {groups.map((g) => (
          <optgroup key={g.page.id} label={g.page.name}>
            {g.frames.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </optgroup>
        ))}
        {value && !frames.some((f) => f.id === value) && <option value={value}>（已失效的目标）</option>}
      </select>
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
      {link.trigger === 'keydown' && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>按键</label>
          <input
            className="inp"
            placeholder="Enter / Escape / a"
            value={link.key ?? ''}
            onChange={(e) => store.updateLink(link.id, { key: e.target.value })}
          />
          <div className="insp-note" style={{ marginTop: 4 }}>
            全画板监听：在预览里按下这个键就触发（不区分大小写）。
          </div>
        </div>
      )}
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

      <ActionParams
        store={store}
        obj={link}
        patch={(p) => store.updateLink(link.id, p)}
        frames={frames}
        vars={vars}
        srcFrame={srcFrame}
        frameNodes={frameNodes}
        groups={groups}
        stateChildren={stateChildren}
        panels={panels}
        panelStates={panelStates}
        primaryLink={link}
      />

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

      {/* ---------------- 第十四轮 P0：命中行为 ---------------- */}
      {(link.trigger === 'click' || link.trigger === 'dblclick') && (
        <div className="prop-sec">
          <h4>命中</h4>
          <div className="start-line">
            <span>整卡热区</span>
            <Switch on={!!link.coverBox} label="整卡热区" onChange={(v) => store.updateLink(link.id, { coverBox: v })} />
          </div>
          <div className="insp-note">
            打开后，框里的其它图层（文案 / 图标 / 徽标）也一起算热区，不用先把它们编组。
          </div>
          <div className="start-line" style={{ marginTop: 8 }}>
            <span>允许点到下层</span>
            <Switch on={link.passthrough !== false} label="允许点到下层" onChange={(v) => store.updateLink(link.id, { passthrough: v })} />
          </div>
          <div className="insp-note">
            默认开：上面盖着的无交互图层会被穿透。关掉后这一层会挡住下面的热区（做遮罩时用）。
          </div>
        </div>
      )}

      {/* ---------------- 第十四轮 P0：动作队列 ---------------- */}
      <div className="prop-sec">
        <h4>然后 …（动作队列）</h4>
        {(link.then ?? []).length === 0 && (
          <div className="insp-note">一条触发可以先改文案 / 变量，再跳转；按这里的顺序从上到下执行。</div>
        )}
        {(link.then ?? []).map((st, i) => (
          <QueueStep
            key={i}
            store={store}
            link={link}
            step={st}
            index={i}
            frames={frames}
            vars={vars}
            srcFrame={srcFrame}
            frameNodes={frameNodes}
            groups={groups}
            stateChildren={stateChildren}
            panels={panels}
            panelStates={panelStates}
          />
        ))}
        <button
          type="button"
          className="btn btn-sm"
          style={{ marginTop: 6, width: '100%' }}
          onClick={() => store.addStep(link.id, 'settext')}
        >
          ＋ 后续动作
        </button>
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
