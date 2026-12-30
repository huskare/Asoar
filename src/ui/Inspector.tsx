import { useEffect, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { frameOf } from '../model/geometry';
import { DEVICE_PRESETS, devicePresetById, matchDevicePreset } from '../model/devices';
import type { ControlRule, ControlRuleAction, ControlSpec, FloatAnimation, FloatPlacement, SceneNode } from '../model/types';
import { isFloat, resolveFloatSpec } from '../model/float';
import {
  BUTTON_SIZES,
  BUTTON_VARIANTS,
  INPUT_TYPES,
  buttonSizeLabel,
  buttonVariantLabel,
  controlKindLabel,
  inputTypeLabel,
  isControlPresetName,
  rowGapOf,
  type ButtonStateName,
} from '../model/control';
import type { StylePatch } from '../model/styles';
import { Icon } from './Icon';
import { ColorField } from './ColorField';
import { shadowKindOf, shadowSpecOf } from '../model/shadow';
import { StyleManager, StyleRow } from './StylePanel';
import { TableSection } from './TablePanel';
import { Switch } from './common';
import { PrototypeInspector } from './PrototypePanel';
import { AIPanel } from './AIPanel';
import { activeStateOf, isPanel, panelStateNodes } from '../model/panel';
import { autoSizeSupport, effectiveSizing } from '../model/autoSize';

type LiveHandlers = {
  onPointerDown: () => void;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onPointerUp: () => void;
  onBlur: () => void;
};

/* 单行文本提交：失焦即保存；按 Enter 也主动失焦，避免“看起来改了但没触发 onBlur”。 */
function blurOnEnter(e: React.KeyboardEvent<HTMLInputElement>): void {
  if (e.key === 'Enter') e.currentTarget.blur();
}

/* ------------------------------ 基础输入 ------------------------------ */

function NumBox({
  label,
  value,
  onCommit,
  disabled,
}: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  disabled?: boolean;
}): JSX.Element {
  const safeNum = (v: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const [draft, setDraft] = useState(String(Math.round(safeNum(value))));
  useEffect(() => setDraft(String(Math.round(safeNum(value)))), [value]);
  const commit = () => {
    const v = Number.parseFloat(draft);
    if (Number.isFinite(v)) onCommit(v);
    else setDraft(String(Math.round(safeNum(value))));
  };
  return (
    <label className="nb">
      <span>{label}</span>
      <input
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

/* ------------------------------ 设计面板 ------------------------------ */

export function Inspector({ store }: { store: EditorStore }): JSX.Element {
  useStoreVersion(store);
  const counters = {
    pages: store.doc.pages.length,
    frames: store.pageFrames().length,
    nodes: Object.keys(store.doc.nodes).length,
    links: store.doc.prototype.links.length,
  };
  const single = store.singleSelected();
  const multi = store.selection.length > 1;
  /** 第五轮：选区里是否有表格（表格本身 / 表格内部图层 / 整列），有就渲染表格块。 */
  const tableHost = store.tableRootOf(single?.id ?? store.selection[0] ?? null);
  /** 多选对齐基准：false = 选区包围盒（默认），true = 所在画板。 */
  const [relFrame, setRelFrame] = useState(false);

  const live = (label: string, apply: (v: string) => void): LiveHandlers => ({
    onPointerDown: () => store.begin(label),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      apply(e.target.value);
      store.markChanged();
      store.touch();
    },
    onPointerUp: () => store.commit(),
    onBlur: () => store.commit(),
  });

  return (
    <aside className={`panel-r${store.aiPanelOpen ? ' ai-wide' : ''}`}>
      {/* 第二十四轮：右栏拆成「属性 | ✦ AI」两个页签；AI 页签切走时面板状态留在 store，不丢。 */}
      <div className="rp-tabs" role="tablist" aria-label="右栏页签">
        <button
          type="button"
          role="tab"
          aria-selected={!store.aiPanelOpen}
          className={!store.aiPanelOpen ? 'on' : ''}
          onClick={() => store.setAiPanel(false)}
        >
          属性
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={store.aiPanelOpen}
          className={store.aiPanelOpen ? 'on' : ''}
          onClick={() => store.setAiPanel(true)}
        >
          <em className="ai-glint">✦</em> AI
        </button>
      </div>
      {store.aiPanelOpen ? (
        <AIPanel store={store} />
      ) : (
        <>
      {/* S2：这里以前又放了一套「设计 / 原型」，和顶栏绑同一个 store.mode，等于同一开关出现两次。
          面板本身只描述内容（属性 / 交互），模式切换统一交给顶栏。 */}
      <div className="panel-kind">
        <b>{store.mode === 'prototype' ? '交互' : '属性'}</b>
        <span>{store.mode === 'prototype' ? '热区与跳转' : '选中对象的外观与位置'}</span>
      </div>

      {store.mode === 'prototype' ? (
        <PrototypeInspector store={store} />
      ) : (
        <div className="inspector">
          {/* 第五轮：表格块排在「样式」之前——表格的第一需求是结构（几列几行），不是填色。
              选中表格、表格内部图层、或整列时都会出现；列属性由 TableSection 自己展开。 */}
          {tableHost && <TableSection store={store} node={tableHost} />}

          {!single && !multi && (
            <>
              <div className="prop-sec">
                <h4>文件</h4>
                <div className="prop-empty" style={{ color: 'var(--txt0)', fontWeight: 600, fontSize: 12.5 }}>
                  {store.doc.name}
                </div>
                <div className="prop-empty">
                  {counters.pages} 页 · {counters.frames} 个画板 · {counters.nodes} 个对象 · {counters.links} 条连线
                  <br />
                  自动保存已开启，关闭后可回到工作区继续编辑。
                </div>
              </div>
              <div className="prop-sec" data-newframe="1">
                <h4>
                  <span className="sec-title">新建画板</span>
                </h4>
                <div className="device-grid">
                  {DEVICE_PRESETS.slice(0, 6).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`device-chip${store.framePresetId === p.id ? ' on' : ''}`}
                      data-device={p.id}
                      title={`新建 ${p.name} · ${p.w} × ${p.h}`}
                      onClick={() => {
                        store.setFramePreset(p.id);
                        store.addFrameFromPreset(p.id);
                      }}
                    >
                      <b>{p.name}</b>
                      <small>
                        {p.w} × {p.h}
                      </small>
                    </button>
                  ))}
                </div>
                <div className="insp-note">
                  点一下直接放到视口中心；按 <b>F</b> 拖拽也会用当前选中的尺寸（{store.framePresetId}）。
                </div>
              </div>
              <div className="prop-sec">
                <h4>下一步</h4>
                <div className="prop-empty">
                  选中画板或元素后，这里会显示位置、尺寸、填充与文字属性。
                  <br />
                  按 <b>F</b> 画帧，<b>R</b> 画矩形，<b>T</b> 写文本；空格拖拽平移，Ctrl+滚轮缩放。
                </div>
                <div className="tool-row" style={{ marginTop: 8 }}>
                  <button type="button" onClick={() => store.setTool('frame')} title="帧">
                    <Icon name="frame" size={14} />
                  </button>
                  <button type="button" onClick={() => store.setTool('rect')} title="矩形">
                    <Icon name="square" size={14} />
                  </button>
                  <button type="button" onClick={() => store.setTool('text')} title="文本">
                    <Icon name="text" size={14} />
                  </button>
                  <button type="button" onClick={() => store.setTool('select')} title="选择">
                    <Icon name="cursor" size={14} />
                  </button>
                </div>
              </div>
            </>
          )}

          {multi && (
            <>
              <Section id="multi-align" title={`已选 ${store.selection.length} 个对象`} defaultOpen>
                <div className="align-row" data-align-row="1">
                  <button type="button" title="左对齐" onClick={() => store.alignSelection('left', relFrame ? 'frame' : 'selection')}>
                    <Icon name="align-left" size={13} />
                  </button>
                  <button type="button" title="水平居中" onClick={() => store.alignSelection('hcenter', relFrame ? 'frame' : 'selection')}>
                    <Icon name="align-center" size={13} />
                  </button>
                  <button type="button" title="右对齐" onClick={() => store.alignSelection('right', relFrame ? 'frame' : 'selection')}>
                    <Icon name="align-right" size={13} />
                  </button>
                  <button type="button" title="顶部对齐" onClick={() => store.alignSelection('top', relFrame ? 'frame' : 'selection')}>
                    <Icon name="align-top" size={13} />
                  </button>
                  <button type="button" title="垂直居中" onClick={() => store.alignSelection('vcenter', relFrame ? 'frame' : 'selection')}>
                    <Icon name="align-middle" size={13} />
                  </button>
                  <button type="button" title="底部对齐" onClick={() => store.alignSelection('bottom', relFrame ? 'frame' : 'selection')}>
                    <Icon name="align-bottom" size={13} />
                  </button>
                </div>
                <div className="align-row two" style={{ marginTop: 6 }} data-distribute-row="1">
                  <button type="button" title="水平等距分布（至少 3 个）" onClick={() => store.distributeSelection('h')}>
                    <Icon name="distribute-h" size={13} /> 水平等距
                  </button>
                  <button type="button" title="垂直等距分布（至少 3 个）" onClick={() => store.distributeSelection('v')}>
                    <Icon name="distribute-v" size={13} /> 垂直等距
                  </button>
                </div>
                <div className="start-line" style={{ marginTop: 8 }}>
                  <span>相对画板对齐</span>
                  <Switch on={relFrame} onChange={setRelFrame} label="多选对齐基准：以所在画板为基准" />
                </div>
              </Section>
              <Section id="multi-ops" title="批量操作">
                <div className="tool-row">
                  <button type="button" onClick={() => store.duplicateSelection()} title="复制">
                    <Icon name="copy" size={14} />
                  </button>
                  <button type="button" onClick={() => store.reorderSelection('front')} title="置顶">
                    <Icon name="arrow-up" size={14} />
                  </button>
                  <button type="button" onClick={() => store.reorderSelection('back')} title="置底">
                    <Icon name="arrow-down" size={14} />
                  </button>
                  <button type="button" onClick={() => store.deleteSelection()} title="删除">
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </Section>
            </>
          )}

          {single && (
            <>
              {/* 方案 A：样式行固定在右栏顶部，选中即可看到“当前套用的样式名”。 */}
              <StyleRow store={store} node={single} />
              <AutoSizeCard store={store} node={single} />
              <SingleInspector store={store} node={single} live={live} />
            </>
          )}
        </div>
      )}

      {/* 管理入口常驻右栏底部：无选中时也能改令牌，避免样式管理被选中态绑死。 */}
      <StyleManager store={store} />
        </>
      )}
    </aside>
  );
}

/** 所有组件通用的「尺寸与自适应」卡片：样式只管外观，这里管尺寸听内容还是听手动。 */
function AutoSizeCard({ store, node }: { store: EditorStore; node: SceneNode }): JSX.Element {
  const support = autoSizeSupport(node);
  const sizing = effectiveSizing(node);
  const canMeasure = support.w || support.h;
  const limitOk =
    !!node.text ||
    (!!node.control && ['button', 'input', 'textarea', 'select'].includes(node.control.kind));
  const showLimits = canMeasure && limitOk && !node.table && (sizing.autoW || sizing.autoH);
  const commitMax = (axis: 'w' | 'h', raw: string): void => {
    const v = Number.parseFloat(raw);
    store.setAutoSizeMax(node.id, axis, Number.isFinite(v) && v > 0 ? v : undefined);
  };
  return (
    <Section
      id="autosize"
      title="尺寸与自适应"
      sub={<span className="badge">所有组件</span>}
      defaultOpen
    >
      <div className="start-line" data-autosize-w="1">
        <span>自适应宽度（按内容撑开，单行不换行）</span>
        <Switch
          on={support.w && sizing.autoW}
          disabled={!support.w}
          label="自适应宽度"
          onChange={(v) => store.setAutoWidth(node.id, v)}
        />
      </div>
      <div className="start-line" style={{ marginTop: 8 }} data-autosize-h="1">
        <span>自适应高度（按度量撑高 / 收缩）</span>
        <Switch
          on={support.h && sizing.autoH}
          disabled={!support.h}
          label="自适应高度"
          onChange={(v) => store.setAutoHeight(node.id, v)}
        />
      </div>
      {!canMeasure && <div className="insp-note" style={{ marginTop: 8 }}>{support.reason ?? '该组件没有可度量的文字内容'}</div>}
      {canMeasure && support.reason && <div className="insp-note" style={{ marginTop: 8 }}>{support.reason}</div>}
      {canMeasure && (
        <>
          <div className="grid2" style={{ marginTop: 8 }}>
            <div className="nb wide" style={{ opacity: 0.85 }}>
              <span>计算宽度 W</span>
              <input value={`${Math.round(Number.isFinite(node.w) ? node.w : 0)} px`} aria-label="计算宽度" disabled readOnly />
            </div>
            <div className="nb wide" style={{ opacity: 0.85 }}>
              <span>计算高度 H</span>
              <input value={`${Math.round(Number.isFinite(node.h) ? node.h : 0)} px`} aria-label="计算高度" disabled readOnly />
            </div>
          </div>
          {showLimits && (
            <div className="grid2" style={{ marginTop: 6 }}>
              <label className="nb" title="最大宽度（留空 = 不限）">
                <span>最大宽度</span>
                <input
                  key={`${node.id}-maxw-${sizing.maxW ?? ''}`}
                  className="inp"
                  type="number"
                  min={16}
                  placeholder="不限"
                  defaultValue={sizing.maxW ?? ''}
                  onBlur={(e) => commitMax('w', e.target.value)}
                  onKeyDown={blurOnEnter}
                />
              </label>
              <label className="nb" title="最大高度（留空 = 不限）">
                <span>最大高度</span>
                <input
                  key={`${node.id}-maxh-${sizing.maxH ?? ''}`}
                  className="inp"
                  type="number"
                  min={16}
                  placeholder="不限"
                  defaultValue={sizing.maxH ?? ''}
                  onBlur={(e) => commitMax('h', e.target.value)}
                  onKeyDown={blurOnEnter}
                />
              </label>
            </div>
          )}
          <div className="insp-note" style={{ marginTop: 8 }}>
            自适应维度由系统按内容与样式重算；最大宽度 / 高度留空 = 不限。手动拖拽对应边会关闭该轴自适应并恢复可编辑固定值。
          </div>
        </>
      )}
    </Section>
  );
}

/* ------------------------------ 可折叠分区（S4） ------------------------------ */

/**
 * 右栏分区折叠。
 *
 * 之前 12 个区块单列堆到底，找「不透明度」要滚一屏半；而日常 80% 的时间只碰
 * 样式 / 画板 / 几何 / 文字四块。这里把每块包成可折叠 Section：
 * - 默认展开：basic（画板·图层）、geometry（位置与尺寸）、text（文字）；
 * - 折叠状态写 localStorage，重开文档保持个人习惯，不污染文档本身。
 */
const SECTION_KEY = 'asoar.insp.closed.v1';

function readClosed(): Set<string> {
  try {
    const raw = localStorage.getItem(SECTION_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

function Section({
  id,
  title,
  sub,
  defaultOpen = false,
  children,
}: {
  id: string;
  title: string;
  sub?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(() => (readClosed().has(id) ? false : defaultOpen));
  const toggle = () => {
    setOpen((prev) => {
      const next = !prev;
      try {
        const closed = readClosed();
        if (next) closed.delete(id);
        else closed.add(id);
        localStorage.setItem(SECTION_KEY, JSON.stringify([...closed]));
      } catch {
        /* 隐私模式忽略 */
      }
      return next;
    });
  };
  return (
    <section className={`prop-sec${open ? '' : ' sec-closed'}`} data-sec={id}>
      <h4>
        <button type="button" className="sec-toggle" aria-expanded={open} onClick={toggle} title={open ? '收起' : '展开'}>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={10} />
          <span className="sec-title">{title}</span>
        </button>
        {sub}
      </h4>
      {/* 折叠用 hidden 而不是条件渲染：DOM 里保留全部控件，
          这样既有验证脚本/键盘路径仍能按文本找到按钮，不会因为“看不见就找不到”。 */}
      <div className="sec-body" hidden={!open}>
        {children}
      </div>
    </section>
  );
}

/* ------------------------------ 单对象属性 ------------------------------ */

function SingleInspector({
  store,
  node,
  live,
}: {
  store: EditorStore;
  node: SceneNode;
  live: (label: string, apply: (v: string) => void) => LiveHandlers;
}): JSX.Element {
  const disabled = node.locked;
  const sizing = effectiveSizing(node);
  const isText = node.type === 'text' && node.text;
  const fillColor = typeof node.fill === 'string' ? node.fill : node.fill ? node.fill.from : '#FFFFFF';
  // 页面填充单独取：页面底色与画板底色是两件事，页面上还有一层“画板自身”的填充。
  const pf = node.page?.fill;
  const pageFillColor = typeof pf === 'string' ? pf : pf ? pf.from : '#FFFFFF';
  const stroke = node.stroke;
  const isFrame = node.type === 'frame';
  /* 第二十五轮 R9：普通 group 可以设为可滚动容器（控件 / 面板 / 浮窗 / 列表 / 表格 各自有自己的设置）。 */
  const isScrollableGroup =
    node.type === 'group' && !node.control && !node.panel && !node.float && !node.list && !node.table;
  const presetId = isFrame ? matchDevicePreset(node.w, node.h) : null;
  const host = isFrame ? null : frameOf(store.doc, node.id);
  const relativeFrame = host && host.id !== node.id ? host : null;

  const frameAlign = [
    { kind: 'left', title: '相对画板左对齐', icon: 'align-left' },
    { kind: 'hcenter', title: '相对画板水平居中', icon: 'align-center' },
    { kind: 'right', title: '相对画板右对齐', icon: 'align-right' },
    { kind: 'top', title: '相对画板顶部对齐', icon: 'align-top' },
    { kind: 'vcenter', title: '相对画板垂直居中', icon: 'align-middle' },
    { kind: 'bottom', title: '相对画板底部对齐', icon: 'align-bottom' },
  ] as const;

  return (
    <>
      <Section
        id="basic"
        title={isFrame ? '画板' : '图层'}
        defaultOpen
        sub={
          <span className="sec-actions">
            <button type="button" className="mini" title="显示/隐藏" onClick={() => store.toggleVisible(node.id)}>
              <Icon name={node.visible ? 'eye' : 'eye-off'} size={12} />
            </button>
            <button type="button" className="mini" title="锁定/解锁" onClick={() => store.toggleLocked(node.id)}>
              <Icon name={node.locked ? 'lock' : 'unlock'} size={12} />
            </button>
          </span>
        }
      >
        <div className="prop-name">{node.name}</div>
        {isFrame && (
          <>
            {node.page?.mode === 'page' ? (
              <div className="nb wide" style={{ marginTop: 8 }}>
                <span>尺寸</span>
                <input
                  data-page-size="1"
                  value={`${node.w} × ${node.h} · 随内容自动`}
                  disabled
                  readOnly
                />
              </div>
            ) : (
              <label className="nb wide" style={{ marginTop: 8 }}>
                <span>尺寸</span>
                <select
                  data-device-select="1"
                  value={presetId ?? 'custom'}
                  onChange={(e) => {
                    const preset = devicePresetById(e.target.value);
                    if (preset) store.setFrameSize(node.id, preset.w, preset.h);
                  }}
                >
                  {DEVICE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.w} × {p.h}
                    </option>
                  ))}
                  <option value="custom">
                    自定义 · {node.w} × {node.h}
                  </option>
                </select>
              </label>
            )}
            <div className="start-line" style={{ marginTop: 8 }}>
              <span>设为起始帧</span>
              <Switch on={store.doc.prototype.startFrameId === node.id} label="设为起始帧" onChange={() => store.setStartFrame(node.id)} />
            </div>

            {/* ---------------- 第十五轮：网页页面 ---------------- */}
            <div className="start-line" style={{ marginTop: 8 }}>
              <span>网页页面</span>
              <Switch
                on={node.page?.mode === 'page'}
                label="网页页面模式"
                onChange={(v) => store.setPageMode(node.id, v)}
              />
            </div>
            {node.page?.mode === 'page' && (
              <>
                <div className="insp-note" data-page-note="1">
                  宽高随内容延伸，导出与预览铺满浏览器；超出可见区域就出现滚动条。
                </div>
                <div className="insp-note" style={{ marginTop: 6 }}>
                  页面对齐
                </div>
                <div className="align-row" data-align-page="1">
                  <button
                    type="button"
                    title="内容在视口中居中"
                    className={node.page.align === 'center' ? 'on' : ''}
                    onClick={() => store.setPageStyle(node.id, { align: 'center' })}
                  >
                    <Icon name="align-center" size={13} />
                  </button>
                  <button
                    type="button"
                    title="内容在视口中左对齐"
                    className={node.page.align === 'left' ? 'on' : ''}
                    onClick={() => store.setPageStyle(node.id, { align: 'left' })}
                  >
                    <Icon name="align-left" size={13} />
                  </button>
                </div>
                <div className="insp-note" style={{ marginTop: 6 }}>
                  页面填充（铺满整个窗口）
                </div>
                <ColorField
                  store={store}
                  color={pageFillColor}
                  disabled={disabled}
                  onLive={(v) => store.setPageStyle(node.id, { fill: v })}
                />

                {/* 背景图：复用文档资源表，铺法三档（铺满 / 完整 / 平铺）。 */}
                <div className="insp-note" style={{ marginTop: 6 }}>
                  背景图
                </div>
                <div className="row" style={{ marginTop: 4 }}>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    <Icon name="image" size={12} /> {node.page.image ? '更换' : '上传'}
                    <input
                      type="file"
                      accept="image/*"
                      data-page-bg-input="1"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          const url = String(reader.result || '');
                          const id = store.addAsset(url, file.name);
                          if (id) store.setPageStyle(node.id, { image: { assetId: id, fit: 'cover' } });
                        };
                        reader.readAsDataURL(file);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>
                  {node.page.image && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => store.setPageStyle(node.id, { image: undefined })}
                      >
                        <Icon name="trash" size={12} /> 移除
                      </button>
                    </>
                  )}
                </div>
                {node.page.image && (
                  <div className="mini-tabs" style={{ marginTop: 6 }} data-page-bg-fit="1">
                    {(
                      [
                        ['cover', '铺满裁切'],
                        ['contain', '完整放入'],
                        ['tile', '平铺'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={node.page?.image?.fit === id ? 'on' : ''}
                        onClick={() =>
                          store.setPageStyle(node.id, {
                            image: { assetId: node.page!.image!.assetId, fit: id },
                          })
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            <div className="row" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => store.duplicateSelection()}
                title="复制到右侧并按已有间距排开（Ctrl+D）"
              >
                <Icon name="copy" size={12} /> 复制画板
              </button>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => store.deleteSelection()}>
                <Icon name="trash" size={12} /> 删除
              </button>
            </div>
            {/* 第六轮 T4：一次生成空态 / 加载 / 异常三帧，评审再问“没数据长什么样”就不用现场编。 */}
            <button
              type="button"
              className="btn btn-sm"
              data-state-gen="1"
              style={{ marginTop: 8, width: '100%' }}
              onClick={() => store.generateStateGroup(node.id)}
              title="克隆三帧：空态 / 加载 / 异常，并铺好占位块"
            >
              <Icon name="frame" size={12} /> 生成状态组（空 / 加载 / 异常）
            </button>
            {(node.stateKind || node.stateOf) && (
              <div className="insp-note" data-state-badge="1">
                状态：{node.stateKind ?? 'base'}
                {node.stateKind && node.stateKind !== 'base' ? ' · 预览/导出可按 1–4 切换' : ' · 基准帧'}
              </div>
            )}
          </>
        )}
      </Section>

      <ComponentSection store={store} node={node} />

      <ControlSection store={store} node={node} />

      <Section id="geometry" title="位置与尺寸" defaultOpen>
        <div className="grid2">
          <NumBox label="X" value={node.x} disabled={disabled} onCommit={(v) => store.updateNode(node.id, { x: v }, '修改位置')} />
          <NumBox label="Y" value={node.y} disabled={disabled} onCommit={(v) => store.updateNode(node.id, { y: v }, '修改位置')} />
          <NumBox
            label="W"
            value={node.w}
            disabled={disabled || node.page?.mode === 'page' || sizing.autoW}
            onCommit={(v) => {
              const w = Math.max(2, v);
              // 画板改宽高要走 setFrameSize：内容要跟着画板中心一起挪，否则元素会“贴到左边”。
              if (isFrame) store.setFrameSize(node.id, w, node.h);
              else store.updateNode(node.id, { w }, '修改尺寸');
            }}
          />
          <NumBox
            label="H"
            value={node.h}
            disabled={disabled || node.page?.mode === 'page' || sizing.autoH}
            onCommit={(v) => {
              const h = Math.max(2, v);
              if (isFrame) store.setFrameSize(node.id, node.w, h);
              else store.updateNode(node.id, { h }, '修改尺寸');
            }}
          />
        </div>
        <div className="grid2" style={{ marginTop: 6 }}>
          <NumBox
            label="圆角"
            value={node.radius}
            disabled={disabled}
            onCommit={(v) => store.updateNode(node.id, { radius: Math.max(0, v) }, '修改圆角')}
          />
          <NumBox
            label="旋转"
            value={node.rotation ?? 0}
            disabled={disabled}
            onCommit={(v) => store.updateNode(node.id, { rotation: Number.isFinite(v) ? v : 0 }, '修改旋转')}
          />
        </div>
        {relativeFrame && (
          <>
            <div className="insp-note" style={{ marginTop: 8 }}>
              相对画板「{relativeFrame.name}」对齐
            </div>
            <div className="align-row" data-align-frame="1" style={{ marginTop: 6 }}>
              {frameAlign.map((a) => (
                <button key={a.kind} type="button" title={a.title} onClick={() => store.alignSelection(a.kind, 'frame')}>
                  <Icon name={a.icon} size={13} />
                </button>
              ))}
            </div>
          </>
        )}
      </Section>

      {/* 第十一轮：动态面板。状态列表 + 面板级开关，全部落 store.setPanelProps。 */}
      {isPanel(node) && (() => {
        const states = panelStateNodes(store.doc, node);
        const active = activeStateOf(store.doc, node);
        const spec = node.panel!;
        return (
          <Section id="panel" title="动态面板" sub={`${states.length} 个状态`} defaultOpen>
            <div className="state-list" data-panel-states="1">
              {states.map((s, i) => {
                const on = active?.id === s.id;
                return (
                  <div key={s.id} className={`state-row${on ? ' on' : ''}`} title={s.name}>
                    <button
                      type="button"
                      className="sr-pick"
                      onClick={() => store.setPanelStateIndex(node.id, i)}
                      aria-label={`切换到 ${s.name}`}
                    >
                      <span className={`state-dot${on ? ' on' : ''}`} />
                      <span className="sr-name">{s.name}</span>
                    </button>
                    <span className="sr-actions">
                      <button
                        type="button"
                        title="上移"
                        disabled={i === 0}
                        onClick={() => store.movePanelState(node.id, s.id, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        title="下移"
                        disabled={i === states.length - 1}
                        onClick={() => store.movePanelState(node.id, s.id, 1)}
                      >
                        ↓
                      </button>
                      <button type="button" title="复制状态" onClick={() => store.duplicatePanelState(node.id, s.id)}>
                        ⧉
                      </button>
                      <button
                        type="button"
                        title="删除状态"
                        disabled={states.length < 2}
                        onClick={() => store.deletePanelState(node.id, s.id)}
                      >
                        ✕
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
            <button type="button" className="state-add" onClick={() => store.addPanelState(node.id)}>
              ＋ 新增状态（复制当前）
            </button>

            <div className="mini-tabs" style={{ marginTop: 10 }} data-panel-fit="1">
              {(
                [
                  ['fixed', '固定尺寸'],
                  ['content', '跟随内容'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={spec.fit === id ? 'on' : ''}
                  onClick={() => store.setPanelProps(node.id, { fit: id })}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="start-line" style={{ marginTop: 8 }}>
              <span>裁剪超出内容</span>
              <Switch on={spec.clip} label="裁剪超出内容" onChange={(v) => store.setPanelProps(node.id, { clip: v })} />
            </div>
            <div className="start-line">
              <span>滑动切换状态</span>
              <Switch on={spec.swipe} label="左右滑动切换" onChange={(v) => store.setPanelProps(node.id, { swipe: v })} />
            </div>

            <div className="insp-sub" style={{ marginTop: 10 }}>面板内滚动</div>
            <div className="mini-tabs" data-panel-scroll="1">
              {(
                [
                  ['none', '不滚动'],
                  ['x', '水平'],
                  ['y', '垂直'],
                  ['both', '双向'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={spec.scroll === id ? 'on' : ''}
                  onClick={() => store.setPanelProps(node.id, { scroll: id })}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="insp-sub" style={{ marginTop: 10 }}>固定到浏览器视口</div>
            <div className="mini-tabs" data-panel-pin="1">
              {(
                [
                  ['', '不固定'],
                  ['top', '贴顶'],
                  ['bottom', '贴底'],
                  ['left', '贴左'],
                  ['right', '贴右'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id || 'none'}
                  type="button"
                  className={(spec.pinViewport?.side ?? '') === id ? 'on' : ''}
                  onClick={() =>
                    store.setPanelProps(node.id, {
                      pinViewport: id
                        ? { side: id, margin: spec.pinViewport?.margin ?? 0, front: spec.pinViewport?.front ?? false }
                        : undefined,
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            {spec.pinViewport && (
              <>
                <div className="row" style={{ marginTop: 6 }}>
                  <NumBox
                    label="边距"
                    value={spec.pinViewport.margin}
                    onCommit={(v) =>
                      store.setPanelProps(node.id, {
                        pinViewport: { ...spec.pinViewport!, margin: Math.max(0, Math.round(v)) },
                      })
                    }
                  />
                </div>
                <div className="start-line">
                  <span>压在内容之上</span>
                  <Switch
                    on={spec.pinViewport.front}
                    label="压在内容之上"
                    onChange={(v) =>
                      store.setPanelProps(node.id, { pinViewport: { ...spec.pinViewport!, front: v } })
                    }
                  />
                </div>
              </>
            )}

            <div className="insp-sub" style={{ marginTop: 10 }}>默认切换动画</div>
            <div className="mini-tabs" data-panel-trans="1">
              {(
                [
                  ['none', '无'],
                  ['fade', '淡入'],
                  ['slide', '滑入'],
                  ['push', '推移'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={(spec.transition?.type ?? 'none') === id ? 'on' : ''}
                  onClick={() =>
                    store.setPanelProps(node.id, {
                      transition: {
                        type: id,
                        duration: spec.transition?.duration ?? 240,
                        direction: spec.transition?.direction ?? 'left',
                      },
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="insp-note">
              连线上的动画优先；这里是没有单独配置时的兜底。双击面板可直接进入当前状态编辑。
            </div>
          </Section>
        );
      })()}

      {/* 第十六轮：浮窗属性。默认隐藏只影响运行时，节点在画布上始终可编辑。 */}
      {isFloat(node) && (() => {
        const spec = resolveFloatSpec(node.float);
        return (
          <Section id="float" title="浮窗" sub="默认隐藏 / 浮层" defaultOpen>
            <div className="start-line">
              <span>首屏展开（关闭即默认隐藏）</span>
              <Switch on={spec.defaultOpen} label="默认展开" onChange={(v) => store.updateFloat(node.id, { defaultOpen: v })} />
            </div>
            <div className="insp-sub" style={{ marginTop: 10 }}>位置</div>
            <div className="mini-tabs" data-float-place="1">
              {([
                ['center', '居中'], ['top', '顶部'], ['bottom', '底部'],
                ['left', '左侧'], ['right', '右侧'], ['custom', '自由'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={spec.placement === id ? 'on' : ''}
                  onClick={() => store.updateFloat(node.id, { placement: id as FloatPlacement })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="insp-sub" style={{ marginTop: 10 }}>动画</div>
            <div className="mini-tabs" data-float-anim="1">
              {([
                ['scale', '缩放'], ['fade', '淡入'], ['slide-up', '上滑'],
                ['slide-right', '右滑'], ['none', '即时'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={spec.animation === id ? 'on' : ''}
                  onClick={() => store.updateFloat(node.id, { animation: id as FloatAnimation })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <NumBox label="层级" value={spec.zIndex} onCommit={(v) => store.updateFloat(node.id, { zIndex: Math.round(v) })} />
              <NumBox label="时长" value={spec.duration} onCommit={(v) => store.updateFloat(node.id, { duration: Math.round(v) })} />
              <NumBox
                label="遮罩%"
                value={Math.round(spec.maskOpacity * 100)}
                onCommit={(v) => store.updateFloat(node.id, { maskOpacity: Math.max(0, Math.min(1, v / 100)) })}
              />
            </div>
            <div className="start-line" style={{ marginTop: 8 }}>
              <span>遮罩</span>
              <Switch on={spec.mask} label="显示遮罩" onChange={(v) => store.updateFloat(node.id, { mask: v })} />
            </div>
            <div className="start-line">
              <span>点遮罩关闭</span>
              <Switch on={spec.closeOnMask} label="点击遮罩关闭" onChange={(v) => store.updateFloat(node.id, { closeOnMask: v })} />
            </div>
            <div className="start-line">
              <span>Esc 关闭</span>
              <Switch on={spec.closeOnEsc} label="按 Esc 关闭" onChange={(v) => store.updateFloat(node.id, { closeOnEsc: v })} />
            </div>
            <div className="start-line">
              <span>置顶（压过所有浮层）</span>
              <Switch on={spec.topmost} label="置顶显示" onChange={(v) => store.updateFloat(node.id, { topmost: v })} />
            </div>
            <div className="start-line">
              <span>锁背景滚动</span>
              <Switch on={spec.lockScroll} label="锁定背后滚动" onChange={(v) => store.updateFloat(node.id, { lockScroll: v })} />
            </div>
            <div className="insp-note">
              在页面按钮或表格操作列上挂「打开浮窗 / 关闭浮窗」连线，目标选这个浮窗根节点；连线本身要挂在叶子图元上。
            </div>
          </Section>
        );
      })()}

      {/* 第九轮 S4 / A4：帧级滚动与固定；普通图层提供“滚动时贴顶/贴左”。 */}
      {isFrame ? (
        <Section id="scroll" title="溢出滚动">
          <div className="mini-tabs" data-scroll-dir="1">
            {(
              [
                ['none', '不滚动'],
                ['x', '水平'],
                ['y', '垂直'],
                ['both', '双向'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={(node.scroll ?? 'none') === id ? 'on' : ''}
                onClick={() => store.setFrameScroll(node.id, { scroll: id })}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="start-line" style={{ marginTop: 8 }}>
            <span>切回本帧时回到顶部</span>
            <Switch
              on={node.scrollReset !== false}
              label="切回本帧时回到顶部"
              onChange={(v) => store.setFrameScroll(node.id, { scrollReset: v })}
            />
          </div>
          <div className="insp-note">
            {(node.scroll ?? 'none') === 'none'
              ? '不滚动时，超出画板的内容会被裁掉（旧版行为）。'
              : '导出后画板本身可滚动；子层可单独设为“贴顶 / 贴左”固定。'}
          </div>
        </Section>
      ) : (
        <Section id="pin" title="滚动固定" defaultOpen={false}>
          <div className="mini-tabs" data-pin-tabs="1">
            {(
              [
                ['none', '不固定'],
                ['top', '贴顶'],
                ['left', '贴左'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={(node.pin ?? 'none') === id ? 'on' : ''}
                onClick={() => store.setNodePin(node.id, id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="insp-note">所在画板开启滚动后，这一层会跟着滚动反向补偿，始终留在顶部或左边。</div>
        </Section>
      )}

      {/* 第二十五轮 R9：容器（group）独立滚动。 */}
      {isScrollableGroup && (
        <Section id="group-scroll" title="容器滚动" defaultOpen={false}>
          <div className="mini-tabs" data-scroll-dir="1">
            {(
              [
                ['none', '不滚动'],
                ['x', '水平'],
                ['y', '垂直'],
                ['both', '双向'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={(node.scroll ?? 'none') === id ? 'on' : ''}
                onClick={() => store.setNodeScroll(node.id, id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="insp-note">
            {(node.scroll ?? 'none') === 'none'
              ? '容器固定高度，超出部分默认直接溢出；选了方向后改成在容器内部滚动（导出 / 预览生效）。'
              : '容器内部滚动：适合弹窗里的长列表、卡片内容区。'}
          </div>
        </Section>
      )}

      {!isText && (
        <>
          <Section id="fill" title="填充">
            <ColorField
              store={store}
              color={fillColor}
              disabled={disabled}
              onLive={(v) => {
                store.begin('修改填充');
                // 实例内节点会经 patchNode 自动记账为覆盖。
                store.patchNode(node.id, { fill: v });
                store.markChanged();
                store.touch();
                store.commit();
              }}
            />
            {node.fill && typeof node.fill === 'object' && (
              <div className="insp-note">
                线性渐变 · {node.fill.from} → {node.fill.to}
              </div>
            )}
          </Section>

          <Section
            id="stroke"
            title="描边"
            sub={
              <button
                type="button"
                className="switch"
                style={{ width: 28, height: 16, marginLeft: 'auto', transform: 'scale(.9)' }}
                onClick={() =>
                  store.updateNode(node.id, { stroke: stroke ? null : { color: '#3E6BE0', width: 1 } }, '修改描边')
                }
                aria-label="切换描边"
              />
            }
          >
            {stroke ? (
              <div className="row" style={{ alignItems: 'center' }}>
                <ColorField
                  store={store}
                  color={stroke.color}
                  disabled={disabled}
                  onLive={(v) => {
                    store.begin('修改描边颜色');
                    store.patchNode(node.id, { stroke: { ...stroke, color: v } });
                    store.markChanged();
                    store.touch();
                    store.commit();
                  }}
                />
                <NumBox
                  label="宽"
                  value={stroke.width}
                  disabled={disabled}
                  onCommit={(v) => store.updateNode(node.id, { stroke: { ...stroke, width: Math.max(0.5, v) } }, '修改描边宽度')}
                />
              </div>
            ) : (
              <div className="prop-empty">未启用描边</div>
            )}
          </Section>
        </>
      )}

      {isText && node.text && (
        <Section id="text" title="文字" defaultOpen>
          <textarea
            className="inp text"
            style={{ height: 54, padding: '6px 8px', resize: 'vertical', fontFamily: 'var(--ui)', lineHeight: 1.5 }}
            value={node.text.content}
            disabled={disabled}
            onFocus={() => store.begin('编辑文字')}
            onBlur={() => store.commit()}
            onChange={(e) => {
              if (!node.text) return;
              store.patchNode(node.id, { text: { ...node.text, content: e.target.value } });
              store.markChanged();
              store.touch();
            }}
          />
          <div className="grid2" style={{ marginTop: 6 }}>
            <NumBox
              label="字号"
              value={node.text.fontSize}
              disabled={disabled}
              onCommit={(v) => store.updateText(node.id, { fontSize: Math.max(6, v) })}
            />
            <label className="nb wide">
              <span>字重</span>
              <select
                value={String(node.text.fontWeight)}
                disabled={disabled}
                onChange={(e) => store.updateText(node.id, { fontWeight: Number(e.target.value) })}
              >
                <option value="400">常规</option>
                <option value="500">中等</option>
                <option value="600">半粗</option>
                <option value="700">粗体</option>
                <option value="800">特粗</option>
              </select>
            </label>
          </div>
          <div className="grid2" style={{ marginTop: 6 }}>
            <NumBox
              label="行高"
              value={node.text.lineHeight}
              disabled={disabled}
              onCommit={(v) => store.updateText(node.id, { lineHeight: Math.max(0.8, v) })}
            />
            <NumBox
              label="字距"
              value={node.text.letterSpacing}
              disabled={disabled}
              onCommit={(v) => store.updateText(node.id, { letterSpacing: v })}
            />
          </div>
          <div className="start-line" style={{ marginTop: 8 }} data-autoh="1">
            <span>自适应高度（按度量撑高）</span>
            <Switch on={node.text.autoH === true} label="高度自适应" onChange={(v) => store.setAutoHeight(node.id, v)} />
          </div>
          {/* 第六轮 T5：给这段文字指定一条数据行，正文里写 {{字段key}} 就会显示真值。 */}
          {store.datasets().length > 0 && (
            <div className="grid2" style={{ marginTop: 6 }} data-text-bind="1">
              <label className="nb wide">
                <span>数据行</span>
                <select
                  value={node.bind?.datasetId ?? ''}
                  onChange={(e) =>
                    store.updateNode(
                      node.id,
                      { bind: e.target.value ? { ...node.bind, datasetId: e.target.value, row: node.bind?.row ?? 0 } : undefined },
                      '绑定数据行',
                    )
                  }
                >
                  <option value="">不绑定</option>
                  {store.datasets().map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              <NumBox
                label="第几行"
                value={(node.bind?.row ?? 0) + 1}
                onCommit={(v) =>
                  store.updateNode(node.id, { bind: { ...node.bind, datasetId: node.bind?.datasetId, row: Math.max(0, Math.round(v) - 1) } }, '换数据行')
                }
              />
            </div>
          )}
          <div className="mini-tabs" style={{ marginTop: 8 }}>
            {(['left', 'center', 'right'] as const).map((a) => (
              <button
                key={a}
                type="button"
                className={node.text?.align === a ? 'on' : ''}
                disabled={disabled}
                onClick={() => store.updateText(node.id, { align: a })}
              >
                {a === 'left' ? '左' : a === 'center' ? '中' : '右'}
              </button>
            ))}
          </div>
          <div style={{ marginTop: 8 }}>
            <ColorField
              store={store}
              color={node.text.color}
              disabled={disabled}
              onLive={(v) => {
                store.begin('修改文字颜色');
                if (node.text) store.patchNode(node.id, { text: { ...node.text, color: v } });
                store.markChanged();
                store.touch();
                store.commit();
              }}
            />
          </div>
        </Section>
      )}

      <Section id="opacity" title="不透明度">
        <div className="slider">
          <input
            type="range"
            min={10}
            max={100}
            value={Math.round(node.opacity * 100)}
            disabled={disabled}
            {...live('修改不透明度', (v) => {
              store.patchNode(node.id, { opacity: Number(v) / 100 });
            })}
          />
          <span className="val">{Math.round(node.opacity * 100)}%</span>
        </div>
      </Section>

      {/* A3：投影从「只能套样式令牌」变成逐节点可调；档位与自定义参数并存。 */}
      <Section id="shadow" title="投影">
        {(() => {
          const kind = shadowKindOf(node.shadow);
          const spec = shadowSpecOf(node.shadow);
          const setSpec = (patch: Partial<typeof spec>) =>
            store.updateNode(node.id, { shadow: { ...spec, ...patch } }, '修改投影');
          return (
            <>
              <div className="mini-tabs sh-presets">
                {([['none', '无'], ['sm', '小'], ['md', '中'], ['lg', '大']] as const).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={kind === k ? 'on' : ''}
                    disabled={disabled}
                    data-shadow={k}
                    onClick={() => store.updateNode(node.id, { shadow: k }, '修改投影')}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {kind !== 'none' && (
                <>
                  <div className="grid2" style={{ marginTop: 8 }}>
                    <NumBox label="X" value={spec.x} disabled={disabled} onCommit={(v) => setSpec({ x: v })} />
                    <NumBox label="Y" value={spec.y} disabled={disabled} onCommit={(v) => setSpec({ y: v })} />
                  </div>
                  <div className="grid2" style={{ marginTop: 6 }}>
                    <NumBox
                      label="模糊"
                      value={spec.blur}
                      disabled={disabled}
                      onCommit={(v) => setSpec({ blur: Math.max(0, v) })}
                    />
                    <div className="nb wide">
                      <span>色</span>
                      <ColorField
                        store={store}
                        color={spec.color}
                        disabled={disabled}
                        onLive={(v) => setSpec({ color: v })}
                      />
                    </div>
                  </div>
                  {kind === 'custom' && <div className="insp-note">自定义投影 · 导出与画布同一参数</div>}
                </>
              )}
            </>
          );
        })()}
      </Section>

      <Section id="layer" title="层级与操作">
        <div className="tool-row">
          <button type="button" onClick={() => store.reorderSelection('front')} title="置顶">
            <Icon name="arrow-up" size={14} />
          </button>
          <button type="button" onClick={() => store.reorderSelection('back')} title="置底">
            <Icon name="arrow-down" size={14} />
          </button>
          <button type="button" onClick={() => store.duplicateSelection()} title="复制（Ctrl+D）">
            <Icon name="copy" size={14} />
          </button>
          <button type="button" onClick={() => store.deleteSelection()} title="删除（Delete）">
            <Icon name="trash" size={14} />
          </button>
        </div>
        <div className="insp-note">双击文本可直接在画布上编辑；Esc 取消，Enter 提交。</div>
      </Section>

      <FormFieldsSection store={store} node={node} />
    </>
  );
}

/* ------------------------------ 快速样式（整组） ------------------------------ */

/**
 * 快速样式：对照组件选中后的「快速样式」工具条。
 *
 * 关键点：这里的每次点击都作用于“整棵子树”，而不是当前选中的单个图层——
 * 因为组件在画布上是整体（单击选中的就是组件根），用户的心智是“改这个组件的样子”，
 * 而不是“改组件里那个 44×44 的矩形”。落到 store.styleSubtree() 时会自动走覆盖逻辑，
 * 所以实例上改样式不会污染主组件。
 */
/* ------------------------------ 控件（第七轮 T0 · 第二十二轮升级） ------------------------------ */

/**
 * 右栏控件区：字段名 / 默认值 / 校验 / 只读禁用 / 选项 / 联动，全部走 store.updateControl（可撤销）。
 * 视觉仍归样式与位置面板；这里只改行为，改值 / 只读状态时会把静态图层一起同步（画布按默认值显示）。
 */
function ControlSection({ store, node }: { store: EditorStore; node: SceneNode }): JSX.Element | null {
  const ctl = node.control;
  const convertible = node.type === 'group' && isControlPresetName(node.name);
  if (!ctl && !convertible) return null;

  if (!ctl) {
    return (
      <Section id="control" title="控件">
        <div className="insp-note">这个组看起来是信息录入预设。转成控件后，预览与导出会盖上原生输入，画布保持静态外观。</div>
        <button
          type="button"
          className="btn btn-sm"
          data-ctl-convert="1"
          style={{ marginTop: 8, width: '100%' }}
          onClick={() => store.convertToControl(node.id)}
        >
          转为可交互控件
        </button>
      </Section>
    );
  }

  const commit = (patch: Partial<ControlSpec>, label = '修改控件') => store.updateControl(node.id, patch, label);
  const num = (v: string): number | undefined => (v.trim() === '' ? undefined : Number(v));
  const kind = ctl.kind;
  // 第二十三轮：按钮有自己的面板（变体 / 尺寸 / 图标 / 状态 / 按钮组 / 提交 / 状态预览）。
  if (kind === 'button') return <ButtonControlSection store={store} node={node} ctl={ctl} />;
  const it = ctl.inputType ?? 'text';
  const isSelectLike = (kind === 'input' && it === 'select') || kind === 'select';
  const isNumberLike = (kind === 'input' && it === 'number') || kind === 'stepper' || kind === 'slider';
  const isDateLike = kind === 'input' && (it === 'date' || it === 'datetime');
  const showLen = kind === 'input' || kind === 'textarea';
  const showPlaceholder =
    kind === 'textarea' ||
    (kind === 'input' && it !== 'select' && it !== 'date' && it !== 'datetime' && it !== 'time');
  const showOptions = isSelectLike || kind === 'radio' || kind === 'checkbox';
  const rowGap = rowGapOf(store.doc, ctl);
  const dirLabel = ctl.direction === 'column' ? '竖排' : ctl.direction === 'wrap' ? '多行' : '一行';
  const badge =
    kind === 'input'
      ? `${controlKindLabel(kind)} · ${inputTypeLabel(ctl.inputType)}`
      : kind === 'radio' && ctl.labelNodeId
        ? `${controlKindLabel(kind)} · ${dirLabel}`
        : controlKindLabel(kind);

  return (
    <Section id="control" title="控件" sub={<span className="badge ok">{badge}</span>} defaultOpen>
      <div className="field">
        <label>字段名（提交 JSON 的 key）</label>
        <input
          key={`${node.id}-name`}
          className="inp"
          data-ctl-name="1"
          defaultValue={ctl.name}
          onBlur={(e) => commit({ name: e.target.value.trim() }, '修改字段名')}
          onKeyDown={blurOnEnter}
        />
      </div>
      <div className="field">
        <label>标签（错误提示与结果帧用）</label>
        <input
          key={`${node.id}-label`}
          className="inp"
          defaultValue={ctl.label ?? ''}
          onBlur={(e) => commit({ label: e.target.value }, '修改控件标签')}
          onKeyDown={blurOnEnter}
        />
      </div>

      {kind === 'input' && (
        <div className="field">
          <label>输入类型</label>
          <select
            className="inp"
            data-ctl-type="1"
            value={it}
            onChange={(e) => commit({ inputType: e.target.value as typeof ctl.inputType }, '修改输入类型')}
          >
            {INPUT_TYPES.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {isSelectLike && (
        <>
          <div className="grid2" style={{ marginTop: 8 }}>
            <div className="start-line">
              <span>下拉多选</span>
              <Switch on={!!ctl.multiple} label="允许多选" onChange={() => commit({ multiple: !ctl.multiple }, '切换下拉多选')} />
            </div>
            <div className="start-line">
              <span>可搜索</span>
              <Switch on={!!ctl.filterable} label="支持搜索筛选" onChange={() => commit({ filterable: !ctl.filterable }, '切换下拉搜索')} />
            </div>
            {ctl.multiple && (
              <div className="start-line">
                <span>展开层全选</span>
                <Switch
                  on={ctl.selectAll !== false}
                  label="多选时显示全选行"
                  onChange={() => commit({ selectAll: ctl.selectAll === false }, '切换下拉全选行')}
                />
              </div>
            )}
          </div>
          <div className="insp-note">多选：选中值用逗号隔开（如 a,b）；可搜索：展开层顶部多一个关键字输入框；展开层全选：关掉后展开层只有纯复选列表。</div>
        </>
      )}

      {rowGap !== null && (
        <div className="field">
          <label>标签与控件间距（px）</label>
          <input
            key={`${node.id}-gap-${rowGap}`}
            className="inp"
            data-ctl-gap="1"
            type="number"
            min={0}
            max={240}
            step={1}
            defaultValue={rowGap}
            onBlur={(e) => {
              const v = num(e.target.value);
              if (v === undefined || v === rowGap) return;
              commit({ labelGap: v }, '修改标签间距');
            }}
            onKeyDown={blurOnEnter}
          />
        </div>
      )}

      <div className="field">
        <label>默认值</label>
        <DefaultValueEditor ctl={ctl} commit={commit} />
      </div>

      {showPlaceholder && (
        <div className="field">
          <label>占位文案</label>
          <input
            key={`${node.id}-ph`}
            className="inp"
            defaultValue={ctl.placeholder ?? ''}
            onBlur={(e) => commit({ placeholder: e.target.value }, '修改占位文案')}
            onKeyDown={blurOnEnter}
          />
        </div>
      )}

      <div className="start-line" style={{ marginTop: 8 }}>
        <span>必填</span>
        <Switch on={!!ctl.required} label="必填" onChange={() => commit({ required: !ctl.required }, '切换必填')} />
      </div>
      {ctl.required && (
        <div className="field">
          <label>必填提示（留空 = 请填写 + 标签）</label>
          <input
            key={`${node.id}-reqmsg`}
            className="inp"
            placeholder={`请填写${ctl.label ?? ''}`}
            defaultValue={ctl.requiredMessage ?? ''}
            onBlur={(e) => commit({ requiredMessage: e.target.value || undefined }, '修改必填提示')}
            onKeyDown={blurOnEnter}
          />
        </div>
      )}

      <div className="grid2" style={{ marginTop: 8 }}>
        <div className="start-line">
          <span>只读</span>
          <Switch on={!!ctl.readonly} label="只读" onChange={() => commit({ readonly: !ctl.readonly }, '切换只读')} />
        </div>
        <div className="start-line">
          <span>禁用</span>
          <Switch on={!!ctl.disabled} label="禁用" onChange={() => commit({ disabled: !ctl.disabled }, '切换禁用')} />
        </div>
      </div>
      <div className="insp-note">只读：能看到值、参与提交但改不了；禁用：灰化、不可交互、不校验也不提交。</div>

      <div className="grid2" style={{ marginTop: 8 }}>
        <label className="nb">
          <span>校验时机</span>
          <select
            className="inp"
            data-ctl-when="1"
            value={ctl.validateOn ?? 'blur'}
            onChange={(e) => commit({ validateOn: e.target.value as ControlSpec['validateOn'] }, '修改校验时机')}
          >
            <option value="blur">失焦时</option>
            <option value="input">输入即检</option>
            <option value="submit">仅提交时</option>
          </select>
        </label>
        <label className="nb">
          <span>错误位置</span>
          <select
            className="inp"
            data-ctl-errpos="1"
            value={ctl.errorPos ?? 'bottom'}
            onChange={(e) => commit({ errorPos: e.target.value as ControlSpec['errorPos'] }, '修改错误位置')}
          >
            <option value="bottom">框下</option>
            <option value="right">框右</option>
          </select>
        </label>
      </div>
      <div className="start-line" style={{ marginTop: 8 }}>
        <span>通过时绿框 + ✓</span>
        <Switch
          on={!!ctl.showSuccess}
          label="通过时绿框 + ✓"
          onChange={() => commit({ showSuccess: !ctl.showSuccess }, '切换成功态')}
        />
      </div>

      {showLen && (
        <>
          <div className="grid2" style={{ marginTop: 8 }}>
            <label className="nb">
              <span>最少字数</span>
              <input
                key={`${node.id}-minlen`}
                className="inp"
                type="number"
                defaultValue={ctl.minLen ?? ''}
                onBlur={(e) => commit({ minLen: num(e.target.value) }, '修改长度限制')}
              />
            </label>
            <label className="nb">
              <span>最多字数</span>
              <input
                key={`${node.id}-maxlen`}
                className="inp"
                type="number"
                defaultValue={ctl.maxLen ?? ''}
                onBlur={(e) => commit({ maxLen: num(e.target.value) }, '修改长度限制')}
              />
            </label>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>正则（可选）</label>
            <input
              key={`${node.id}-pattern`}
              className="inp"
              placeholder={'^1\\d{10}$'}
              defaultValue={ctl.pattern ?? ''}
              onBlur={(e) => commit({ pattern: e.target.value || undefined }, '修改正则')}
            />
          </div>
          <div className="field">
            <label>不匹配时的提示</label>
            <input
              key={`${node.id}-phint`}
              className="inp"
              placeholder="请填写 11 位手机号"
              defaultValue={ctl.patternHint ?? ''}
              onBlur={(e) => commit({ patternHint: e.target.value || undefined }, '修改正则提示')}
            />
          </div>
        </>
      )}

      {isNumberLike && (
        <>
          <div className="grid2" style={{ marginTop: 8 }}>
            <label className="nb">
              <span>最小值</span>
              <input
                key={`${node.id}-min`}
                className="inp"
                type="number"
                defaultValue={ctl.min ?? ''}
                onBlur={(e) => commit({ min: num(e.target.value) }, '修改数值范围')}
              />
            </label>
            <label className="nb">
              <span>最大值</span>
              <input
                key={`${node.id}-max`}
                className="inp"
                type="number"
                defaultValue={ctl.max ?? ''}
                onBlur={(e) => commit({ max: num(e.target.value) }, '修改数值范围')}
              />
            </label>
          </div>
          <div className="grid2" style={{ marginTop: 8 }}>
            <label className="nb">
              <span>步长</span>
              <input
                key={`${node.id}-step`}
                className="inp"
                type="number"
                defaultValue={ctl.step ?? ''}
                onBlur={(e) => commit({ step: num(e.target.value) }, '修改步长')}
              />
            </label>
            {kind !== 'slider' && (
              <label className="nb">
                <span>小数位数</span>
                <input
                  key={`${node.id}-dec`}
                  className="inp"
                  type="number"
                  min={0}
                  max={6}
                  defaultValue={ctl.decimals ?? ''}
                  onBlur={(e) => {
                    const v = num(e.target.value);
                    commit(
                      { decimals: v === undefined ? undefined : Math.max(0, Math.min(6, Math.round(v))) },
                      '修改小数位',
                    );
                  }}
                />
              </label>
            )}
          </div>
          {kind === 'slider' && (
            <div className="start-line" style={{ marginTop: 8 }}>
              <span>显示当前数值</span>
              <Switch on={!!ctl.showValue} label="显示数值" onChange={() => commit({ showValue: !ctl.showValue }, '切换显示数值')} />
            </div>
          )}
        </>
      )}

      {isDateLike && (
        <div className="grid2" style={{ marginTop: 8 }}>
          <label className="nb">
            <span>最早日期</span>
            <input
              key={`${node.id}-mindate`}
              className="inp"
              type="date"
              defaultValue={ctl.minDate ?? ''}
              onBlur={(e) => commit({ minDate: e.target.value || undefined }, '修改日期范围')}
            />
          </label>
          <label className="nb">
            <span>最晚日期</span>
            <input
              key={`${node.id}-maxdate`}
              className="inp"
              type="date"
              defaultValue={ctl.maxDate ?? ''}
              onBlur={(e) => commit({ maxDate: e.target.value || undefined }, '修改日期范围')}
            />
          </label>
        </div>
      )}

      {kind === 'rating' && (
        <div className="field">
          <label>星数（3–10）</label>
          <input
            key={`${node.id}-stars`}
            className="inp"
            type="number"
            min={3}
            max={10}
            defaultValue={Math.max(1, Math.min(10, Math.round(Number(ctl.max) || 5)))}
            onBlur={(e) => {
              const v = num(e.target.value);
              if (v === undefined) return;
              commit({ max: Math.max(3, Math.min(10, Math.round(v))) }, '修改星数');
            }}
          />
        </div>
      )}

      {kind === 'switch' && (
        <div className="grid2" style={{ marginTop: 8 }}>
          <label className="nb">
            <span>开文案</span>
            <input
              key={`${node.id}-onlab`}
              className="inp"
              placeholder="如 是 / 启用"
              defaultValue={ctl.onLabel ?? ''}
              onBlur={(e) => commit({ onLabel: e.target.value || undefined }, '修改开关文案')}
            />
          </label>
          <label className="nb">
            <span>关文案</span>
            <input
              key={`${node.id}-offlab`}
              className="inp"
              placeholder="如 否 / 停用"
              defaultValue={ctl.offLabel ?? ''}
              onBlur={(e) => commit({ offLabel: e.target.value || undefined }, '修改开关文案')}
            />
          </label>
        </div>
      )}

      {showOptions && <OptionsEditor store={store} node={node} ctl={ctl} />}

      {(kind === 'radio' || kind === 'checkbox') && ctl.labelNodeId && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>排列方向</label>
          <select
            className="inp"
            data-ctl-direction="1"
            value={ctl.direction ?? 'row'}
            onChange={(e) => commit({ direction: e.target.value as typeof ctl.direction }, '修改排列方向')}
          >
            <option value="row">一行（横排）</option>
            <option value="wrap">多行（自动换行）</option>
            <option value="column">竖排一列</option>
          </select>
        </div>
      )}

      <ControlRulesEditor store={store} node={node} ctl={ctl} />

      <div className="insp-note" style={{ marginTop: 8 }}>
        校验：失焦 / 输入 / 提交三种时机可配；错误红框 + 提示，修正即清。字段名同时给「条件判断」当判据。
      </div>
      <button
        type="button"
        className="btn btn-sm"
        style={{ marginTop: 8, width: '100%' }}
        data-ctl-remove="1"
        onClick={() => store.removeControl(node.id)}
      >
        还原为静态图层
      </button>
    </Section>
  );
}

/* ------------------------------ 按钮控件（第二十三轮） ------------------------------ */

const BUTTON_PREVIEWS: Array<{ k: ButtonStateName | 'normal'; t: string }> = [
  { k: 'normal', t: '默认' },
  { k: 'hover', t: '悬停' },
  { k: 'pressed', t: '按下' },
  { k: 'focus', t: '聚焦' },
  { k: 'selected', t: '选中' },
  { k: 'disabled', t: '禁用' },
];

function ButtonControlSection({
  store,
  node,
  ctl,
}: {
  store: EditorStore;
  node: SceneNode;
  ctl: ControlSpec;
}): JSX.Element {
  const commit = (patch: Partial<ControlSpec>, label = '修改按钮') => store.updateControl(node.id, patch, label);
  const variant = ctl.variant ?? 'primary';
  const size = ctl.size ?? 'md';
  const widthMode = ctl.widthMode ?? 'fixed';
  const preview = store.previewState && store.previewState.nodeId === node.id ? store.previewState.state : null;
  // 离开这个控件 / 卸载面板时收掉状态预览，避免残留在画布上。
  useEffect(
    () => () => {
      if (store.previewState && store.previewState.nodeId === node.id) store.setPreviewState(null, null);
    },
    [node.id, store],
  );
  const num = (v: string): number | undefined => (v.trim() === '' ? undefined : Number(v));
  return (
    <Section
      id="control"
      title="控件"
      sub={<span className="badge ok">{`按钮 · ${buttonVariantLabel(variant)} · ${buttonSizeLabel(size)}`}</span>}
      defaultOpen
    >
      <div className="field">
        <label>字段名（提交 JSON 的 key）</label>
        <input
          key={`${node.id}-name`}
          className="inp"
          data-ctl-name="1"
          defaultValue={ctl.name}
          onBlur={(e) => commit({ name: e.target.value.trim() }, '修改字段名')}
          onKeyDown={blurOnEnter}
        />
      </div>
      <div className="field">
        <label>按钮文字</label>
        <input
          key={`${node.id}-blabel`}
          className="inp"
          data-btn-label="1"
          defaultValue={ctl.label ?? ''}
          onBlur={(e) => commit({ label: e.target.value }, '修改按钮文字')}
          onKeyDown={blurOnEnter}
        />
      </div>
      {/* 组件样式表：已绑定按钮样式时，外观由顶部「样式」卡接管；旧版变体/尺寸收进折叠的兼容区。 */}
      {node.styleId && store.currentStyleId(node) && (
        <div className="insp-note">
          当前外观由样式表「{store.componentStyles().find((s) => s.id === node.styleId)?.name ?? ''}」接管：改颜色/圆角/字号请到顶部「样式」卡；
          想单独调这个按钮，点样式卡里的「新建样式」。下方兼容项仅影响未绑定样式的按钮，或解除绑定后生效。
        </div>
      )}
      <details className="btn-compat" open={!node.styleId}>
        <summary>兼容（高级）：旧版变体 / 尺寸 / 圆角</summary>
      <div className="field">
        <label>样式变体</label>
        <select
          className="inp"
          data-btn-variant="1"
          value={variant}
          onChange={(e) => commit({ variant: e.target.value as ControlSpec['variant'] }, '修改按钮变体')}
        >
          {BUTTON_VARIANTS.map((v) => (
            <option key={v.variant} value={v.variant}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
      <div className="grid2" style={{ marginTop: 8 }}>
        <label className="nb">
          <span>尺寸</span>
          <select
            className="inp"
            data-btn-size="1"
            value={size}
            onChange={(e) => commit({ size: e.target.value as ControlSpec['size'] }, '修改按钮尺寸')}
          >
            {BUTTON_SIZES.map((x) => (
              <option key={x.size} value={x.size}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <label className="nb">
          <span>宽度</span>
          <select
            className="inp"
            data-btn-width="1"
            value={widthMode}
            onChange={(e) => commit({ widthMode: e.target.value as ControlSpec['widthMode'] }, '修改按钮宽度')}
          >
            <option value="fixed">固定</option>
            <option value="auto">随文字</option>
            <option value="block">撑满</option>
          </select>
        </label>
      </div>
      <div className="grid2" style={{ marginTop: 8 }}>
        <label className="nb">
          <span>圆角（留空 = 按尺寸）</span>
          <input
            key={`${node.id}-rad-${ctl.radius ?? ''}`}
            className="inp"
            type="number"
            min={0}
            max={48}
            defaultValue={ctl.radius ?? ''}
            onBlur={(e) => commit({ radius: num(e.target.value) }, '修改按钮圆角')}
          />
        </label>
        <div className="start-line">
          <span>胶囊</span>
          <Switch on={!!ctl.pill} label="胶囊圆角" onChange={() => commit({ pill: !ctl.pill }, '切换胶囊圆角')} />
        </div>
      </div>
      </details>
      <div className="field">
        <label>图标（字符：＋ / × / ‹ …）</label>
        <input
          key={`${node.id}-icon`}
          className="inp"
          data-btn-icon="1"
          placeholder="留空 = 无图标"
          defaultValue={ctl.icon ?? ''}
          onBlur={(e) => commit({ icon: e.target.value.trim() || undefined }, '修改按钮图标')}
          onKeyDown={blurOnEnter}
        />
      </div>
      <div className="grid2" style={{ marginTop: 8 }}>
        <label className="nb">
          <span>图标位置</span>
          <select
            className="inp"
            data-btn-iconpos="1"
            value={ctl.iconPos ?? 'left'}
            onChange={(e) => commit({ iconPos: e.target.value as ControlSpec['iconPos'] }, '修改图标位置')}
          >
            <option value="left">左侧</option>
            <option value="right">右侧</option>
          </select>
        </label>
        <div className="start-line">
          <span>纯图标</span>
          <Switch on={!!ctl.iconOnly} label="纯图标" onChange={() => commit({ iconOnly: !ctl.iconOnly }, '切换纯图标')} />
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 8 }}>
        <div className="start-line">
          <span>加载中</span>
          <Switch on={!!ctl.loading} label="加载中" onChange={() => commit({ loading: !ctl.loading }, '切换加载态')} />
        </div>
        <div className="start-line">
          <span>选中态</span>
          <Switch on={!!ctl.selected} label="选中态" onChange={() => commit({ selected: !ctl.selected }, '切换选中态')} />
        </div>
      </div>
      <div className="start-line" style={{ marginTop: 8 }}>
        <span>禁用</span>
        <Switch on={!!ctl.disabled} label="禁用" onChange={() => commit({ disabled: !ctl.disabled }, '切换禁用')} />
      </div>
      <div className="insp-note">禁用：灰化、不可点、不参与提交；加载中：转圈并屏蔽点击；选中态：分段 / 页码的当前项配色。</div>

      <div className="grid2" style={{ marginTop: 8 }}>
        <label className="nb">
          <span>按钮组（同组互斥）</span>
          <input
            key={`${node.id}-bg`}
            className="inp"
            data-btn-group="1"
            placeholder="如 tabGroup"
            defaultValue={ctl.btnGroup ?? ''}
            onBlur={(e) => commit({ btnGroup: e.target.value.trim() || undefined }, '修改按钮组')}
          />
        </label>
        <label className="nb">
          <span>值（写变量用）</span>
          <input
            key={`${node.id}-bval`}
            className="inp"
            data-btn-value="1"
            placeholder="缺省用按钮文字"
            defaultValue={ctl.value ?? ''}
            onBlur={(e) => commit({ value: e.target.value }, '修改按钮值')}
          />
        </label>
      </div>
      <div className="start-line" style={{ marginTop: 8 }}>
        <span>点击即提交表单</span>
        <Switch on={!!ctl.submit} label="点击即提交表单" onChange={() => commit({ submit: !ctl.submit }, '切换提交')} />
      </div>
      <div className="insp-note">点击动作仍走「交互」面板的连线；打开这个开关后，点击会先校验并提交当前画板的所有控件。</div>

      <div className="field" style={{ marginTop: 8 }}>
        <label>状态预览（只影响画布显示，不改文档）</label>
        <div className="tool-row" data-btn-preview-row="1">
          {BUTTON_PREVIEWS.map((p) => (
            <button
              key={p.k}
              type="button"
              className={`btn btn-sm${preview === p.k || (p.k === 'normal' && !preview) ? ' on' : ''}`}
              data-btn-preview={p.k}
              onClick={() =>
                store.setPreviewState(node.id, p.k === 'normal' || preview === p.k ? null : p.k)
              }
            >
              {p.t}
            </button>
          ))}
        </div>
      </div>

      <ControlRulesEditor store={store} node={node} ctl={ctl} />

      <button
        type="button"
        className="btn btn-sm"
        style={{ marginTop: 8, width: '100%' }}
        data-ctl-remove="1"
        onClick={() => store.removeControl(node.id)}
      >
        还原为静态图层
      </button>
    </Section>
  );
}

/* ------------------------------ 默认值编辑（C1） ------------------------------ */

function DefaultValueEditor({
  ctl,
  commit,
}: {
  ctl: ControlSpec;
  commit: (patch: Partial<ControlSpec>, label?: string) => void;
}): JSX.Element {
  const kind = ctl.kind;
  const it = ctl.inputType ?? 'text';
  const val = ctl.value ?? '';
  const opts = ctl.options ?? [];
  const setVal = (v: string) => commit({ value: v }, '修改默认值');

  /* 第二十五轮 R8：下拉多选的默认值——用 chips 勾选多个值（逗号分隔）。 */
  if (((kind === 'input' && it === 'select') || kind === 'select') && ctl.multiple) {
    const vals = val.split(',').filter(Boolean);
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} data-ctl-value="1">
        {opts.map((o) => {
          const on = vals.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              data-opt-chip={o.value}
              onClick={() => setVal(on ? vals.filter((v) => v !== o.value).join(',') : [...vals, o.value].join(','))}
              style={{
                fontSize: 12,
                padding: '3px 10px',
                borderRadius: 999,
                border: '1px solid ' + (on ? '#3E6BE0' : '#DDE4EE'),
                background: on ? '#EEF4FF' : '#FFFFFF',
                color: on ? '#2547A8' : '#606266',
                cursor: 'pointer',
              }}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    );
  }

  if ((kind === 'input' && it === 'select') || kind === 'select') {
    return (
      <select
        key={`${ctl.name}-dv-${val}-${opts.length}`}
        className="inp"
        data-ctl-value="1"
        value={val}
        onChange={(e) => setVal(e.target.value)}
      >
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {val && !opts.some((o) => o.value === val) && <option value={val}>{val}</option>}
      </select>
    );
  }
  if (kind === 'switch') {
    const on = val !== 'false';
    return (
      <div className="start-line" data-ctl-value="1">
        <span>{on ? ctl.onLabel || '开启' : ctl.offLabel || '关闭'}</span>
        <Switch on={on} label={on ? ctl.onLabel || '开启' : ctl.offLabel || '关闭'} onChange={() => setVal(on ? 'false' : 'true')} />
      </div>
    );
  }
  if (kind === 'radio') {
    return (
      <select key={`${ctl.name}-dv-${val}`} className="inp" data-ctl-value="1" value={val} onChange={(e) => setVal(e.target.value)}>
        <option value="">（不选）</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (kind === 'checkbox') {
    const vals = val.split(',').filter(Boolean);
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} data-ctl-value="1">
        {opts.map((o) => {
          const on = vals.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              data-opt-chip={o.value}
              onClick={() =>
                setVal(on ? vals.filter((v) => v !== o.value).join(',') : [...vals, o.value].join(','))
              }
              style={{
                fontSize: 12,
                padding: '3px 10px',
                borderRadius: 999,
                border: '1px solid ' + (on ? '#3E6BE0' : '#DDE4EE'),
                background: on ? '#EEF4FF' : '#FFFFFF',
                color: on ? '#2547A8' : '#334155',
                cursor: 'pointer',
                fontWeight: on ? 600 : 400,
              }}
            >
              {on ? '✓ ' : ''}
              {o.label}
            </button>
          );
        })}
      </div>
    );
  }
  if (kind === 'rating') {
    const max = Math.max(1, Math.min(10, Math.round(Number(ctl.max) || 5)));
    return (
      <select key={`${ctl.name}-dv-${val}-${max}`} className="inp" data-ctl-value="1" value={val === '' ? '0' : val} onChange={(e) => setVal(e.target.value)}>
        {Array.from({ length: max + 1 }, (_, i) => (
          <option key={i} value={String(i)}>
            {i === 0 ? '0 星' : `${i} 星`}
          </option>
        ))}
      </select>
    );
  }
  if (kind === 'input' && (it === 'date' || it === 'datetime' || it === 'time')) {
    const type = it === 'date' ? 'date' : it === 'time' ? 'time' : 'datetime-local';
    return (
      <input
        key={`${ctl.name}-dv-${val}`}
        className="inp"
        data-ctl-value="1"
        type={type}
        defaultValue={val}
        onBlur={(e) => setVal(e.target.value)}
        onKeyDown={blurOnEnter}
      />
    );
  }
  if ((kind === 'input' && it === 'number') || kind === 'stepper' || kind === 'slider') {
    return (
      <input
        key={`${ctl.name}-dv-${val}`}
        className="inp"
        data-ctl-value="1"
        type="number"
        defaultValue={val}
        onBlur={(e) => setVal(e.target.value.trim())}
        onKeyDown={blurOnEnter}
      />
    );
  }
  return (
    <input
      key={`${ctl.name}-dv-${val}`}
      className="inp"
      data-ctl-value="1"
      placeholder="留空 = 无默认值"
      defaultValue={val}
      onBlur={(e) => setVal(e.target.value)}
      onKeyDown={blurOnEnter}
    />
  );
}

/* ------------------------------ 选项编辑器（C2） ------------------------------ */

function OptionsEditor({
  store,
  node,
  ctl,
}: {
  store: EditorStore;
  node: SceneNode;
  ctl: ControlSpec;
}): JSX.Element {
  const opts = ctl.options ?? [];
  const isList = ctl.kind === 'radio' || ctl.kind === 'checkbox';
  type Item = { value: string; label: string; nodeId?: string; textNodeId?: string };
  const apply = (items: Item[], label: string) => store.setControlOptions(node.id, items, label);
  const upd = (i: number, patch: Partial<{ value: string; label: string }>) =>
    apply(
      opts.map((o, j) => (j === i ? { ...o, ...patch } : { ...o })),
      '修改选项',
    );
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= opts.length) return;
    const next = opts.map((o) => ({ ...o }));
    [next[i], next[j]] = [next[j], next[i]];
    apply(next, '调整选项顺序');
  };
  const del = (i: number) => {
    if (opts.length <= 1) return;
    apply(
      opts.filter((_, j) => j !== i).map((o) => ({ ...o })),
      '删除选项',
    );
  };
  const add = () => {
    const label = `选项${opts.length + 1}`;
    apply([...opts.map((o) => ({ ...o })), { value: label, label }], '添加选项');
  };
  return (
    <div className="field" style={{ marginTop: 8 }} data-ctl-options="1">
      <label>选项（显示文字 / 值，可增删排序）</label>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {opts.map((o, i) => (
          <div key={`${node.id}-opt-${i}-${o.value}-${o.label}`} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input
              className="inp"
              defaultValue={o.label}
              placeholder="显示文字"
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (!v || v === o.label) return;
                // 值 = 文字（未单独改过值）时跟着文字一起改，避免值悬空。
                const patch: Partial<{ value: string; label: string }> = { label: v };
                if (o.value === o.label) patch.value = v;
                upd(i, patch);
              }}
            />
            <input
              className="inp"
              style={{ maxWidth: 92 }}
              defaultValue={o.value}
              placeholder="值"
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (!v || v === o.value) return;
                upd(i, { value: v });
              }}
            />
            <button type="button" className="btn btn-sm" title="上移" onClick={() => move(i, -1)} style={{ padding: '0 5px' }}>
              ↑
            </button>
            <button type="button" className="btn btn-sm" title="下移" onClick={() => move(i, 1)} style={{ padding: '0 5px' }}>
              ↓
            </button>
            <button type="button" className="btn btn-sm" title="删除" onClick={() => del(i)} style={{ padding: '0 5px' }}>
              ✕
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="btn btn-sm" data-ctl-opt-add="1" style={{ marginTop: 6, width: '100%' }} onClick={add}>
        ＋ 添加选项
      </button>
      {isList && <div className="insp-note">显示文字 ≠ 值时：画布显示文字，提交与条件判断用值。</div>}
    </div>
  );
}

/* ------------------------------ 值变化联动（C9） ------------------------------ */

const RULE_ACTIONS: Array<{ kind: ControlRuleAction['kind']; label: string }> = [
  { kind: 'show', label: '显示图层' },
  { kind: 'hide', label: '隐藏图层' },
  { kind: 'toggle', label: '切换显隐' },
  { kind: 'enable', label: '启用控件' },
  { kind: 'disable', label: '禁用控件' },
  { kind: 'setvar', label: '写入变量' },
];

function ControlRulesEditor({
  store,
  node,
  ctl,
}: {
  store: EditorStore;
  node: SceneNode;
  ctl: ControlSpec;
}): JSX.Element {
  const rules = ctl.onChange ?? [];
  const opts = ctl.options ?? [];
  const frame = frameOf(store.doc, node.id);
  const kids = new Set(node.children ?? []);
  const all = frame
    ? Object.values(store.doc.nodes).filter(
        (n) =>
          n.id !== node.id &&
          !kids.has(n.id) &&
          n.type !== 'frame' &&
          n.id !== ctl.labelNodeId &&
          n.id !== ctl.boxNodeId &&
          n.id !== ctl.textNodeId &&
          n.id !== ctl.requiredNodeId &&
          n.id !== ctl.arrowNodeId &&
          frameOf(store.doc, n.id)?.id === frame.id,
      )
    : [];
  const nodeOpts = all.filter((n) => !n.control).slice(0, 300);
  const ctlOpts = all.filter((n) => n.control).slice(0, 300);
  const write = (next: ControlRule[], label: string) =>
    store.updateControl(node.id, { onChange: next.length ? next : undefined }, label);
  const setRule = (i: number, patch: Partial<ControlRule>) =>
    write(
      rules.map((r, j) => (j === i ? { ...r, ...patch } : r)),
      '修改联动规则',
    );
  const setAct = (i: number, patch: Partial<ControlRuleAction>) => {
    const r = rules[i];
    const a: ControlRuleAction = r.actions[0] ?? { kind: 'show' };
    setRule(i, { actions: [{ ...a, ...patch }] });
  };
  const addRule = () => {
    const target = nodeOpts[0]?.id ?? ctlOpts[0]?.id ?? '';
    write([...rules, { value: '', actions: [{ kind: 'show', nodeId: target }] }], '添加联动规则');
  };

  return (
    <div className="field" style={{ marginTop: 8 }} data-ctl-rules="1">
      <label>值变化时（联动）</label>
      {rules.map((r, i) => {
        const a: ControlRuleAction = r.actions[0] ?? { kind: 'show' };
        const needCtl = a.kind === 'enable' || a.kind === 'disable';
        const list = needCtl ? ctlOpts : nodeOpts;
        return (
          <div
            key={`${node.id}-rule-${i}`}
            style={{ border: '1px solid #E5E9F2', borderRadius: 10, padding: 8, marginBottom: 8, background: '#F8FAFD' }}
          >
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <span style={{ fontSize: 11.5, color: '#6B7785', whiteSpace: 'nowrap' }}>当值 =</span>
              <select
                className="inp"
                value={r.value ?? ''}
                onChange={(e) => setRule(i, { value: e.target.value })}
              >
                <option value="">任意变化</option>
                {opts.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
                {r.value && !opts.some((o) => o.value === r.value) && <option value={r.value}>{r.value}</option>}
              </select>
              <button
                type="button"
                className="btn btn-sm"
                title="删掉这条规则"
                onClick={() => write(rules.filter((_, j) => j !== i), '删除联动规则')}
                style={{ padding: '0 6px' }}
              >
                ✕
              </button>
            </div>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 5 }}>
              <select
                className="inp"
                value={a.kind}
                onChange={(e) => {
                  const kind = e.target.value as ControlRuleAction['kind'];
                  if (kind === 'setvar') {
                    setAct(i, { kind, nodeId: undefined });
                  } else {
                    const first = kind === 'enable' || kind === 'disable' ? ctlOpts[0]?.id : nodeOpts[0]?.id;
                    setAct(i, { kind, nodeId: a.nodeId && (kind !== 'enable' && kind !== 'disable' ? !ctlOpts.some((c) => c.id === a.nodeId) : ctlOpts.some((c) => c.id === a.nodeId)) ? a.nodeId : first ?? '' });
                  }
                }}
              >
                {RULE_ACTIONS.map((x) => (
                  <option key={x.kind} value={x.kind}>
                    {x.label}
                  </option>
                ))}
              </select>
              {a.kind === 'setvar' ? (
                <>
                  <input
                    className="inp"
                    style={{ maxWidth: 86 }}
                    placeholder="变量名"
                    defaultValue={a.varName ?? ''}
                    onBlur={(e) => setAct(i, { varName: e.target.value.trim() || undefined })}
                  />
                  <input
                    className="inp"
                    placeholder="值"
                    defaultValue={a.varValue ?? ''}
                    onBlur={(e) => setAct(i, { varValue: e.target.value })}
                  />
                </>
              ) : (
                <select className="inp" value={a.nodeId ?? ''} onChange={(e) => setAct(i, { nodeId: e.target.value })}>
                  <option value="">选目标</option>
                  {list.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.control ? `[控件] ${n.control.label || n.name}` : n.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        );
      })}
      <button type="button" className="btn btn-sm" data-ctl-rule-add="1" style={{ width: '100%' }} onClick={addRule}>
        ＋ 添加联动规则
      </button>
      <div className="insp-note">例：选「美元」时显示某一行、给变量赋值、启用另一个控件。改完值立刻生效（预览 / 导出）。</div>
    </div>
  );
}

/* ------------------------------ 表单字段清单（C8） ------------------------------ */

function FormFieldsSection({ store, node }: { store: EditorStore; node: SceneNode }): JSX.Element | null {
  if (node.type !== 'frame') return null;
  const rows = Object.values(store.doc.nodes)
    .filter((n) => n.control && frameOf(store.doc, n.id)?.id === node.id)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  if (!rows.length) return null;
  const ids = rows.map((r) => r.id);
  const batch = (patch: Partial<ControlSpec>, label: string) => store.updateControls(ids, patch, label);
  return (
    <Section id="form-fields" title={`表单字段（${rows.length}）`} sub={<span className="badge">本画板</span>}>
      <div className="insp-note">点一行选中画布控件；下面按钮对全部字段生效（改标题/类型请选中单个控件）。</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0' }}>
        <button type="button" className="btn btn-sm" data-ff-batch="req" onClick={() => batch({ required: true }, '批量设为必填')}>
          全部必填
        </button>
        <button type="button" className="btn btn-sm" data-ff-batch="noreq" onClick={() => batch({ required: false }, '批量取消必填')}>
          全部非必填
        </button>
        <button type="button" className="btn btn-sm" data-ff-batch="ro" onClick={() => batch({ readonly: true }, '批量设为只读')}>
          全部只读
        </button>
        <button type="button" className="btn btn-sm" data-ff-batch="gap" onClick={() => batch({ labelGap: 8 }, '统一间距 8')}>
          间距 = 8
        </button>
      </div>
      <div style={{ maxHeight: 260, overflow: 'auto', border: '1px solid #E5E9F2', borderRadius: 10 }}>
        {rows.slice(0, 120).map((n) => {
          const c = n.control!;
          const kindLabel =
            c.kind === 'input' ? controlKindLabel(c.kind) + '·' + inputTypeLabel(c.inputType) : controlKindLabel(c.kind);
          const active = store.selection.length === 1 && store.selection[0] === n.id;
          return (
            <button
              key={n.id}
              type="button"
              data-ff-row={c.name}
              onClick={() => store.setSelection([n.id])}
              style={{
                display: 'flex',
                width: '100%',
                textAlign: 'left',
                gap: 6,
                padding: '5px 8px',
                border: 'none',
                borderBottom: '1px solid #EEF2F8',
                background: active ? '#EEF4FF' : 'transparent',
                cursor: 'pointer',
                fontSize: 12,
                color: '#1F2937',
              }}
            >
              <span style={{ width: 92, flex: '0 0 92px', color: '#2547A8', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {c.name}
              </span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {c.label || n.name}
              </span>
              <span style={{ color: '#6B7785', whiteSpace: 'nowrap' }}>{kindLabel}</span>
              <span style={{ width: 46, flex: '0 0 46px', color: c.required ? '#D92D20' : '#B8C2D3' }}>
                {c.required ? '必填' : '选填'}
              </span>
              <span style={{ width: 34, flex: '0 0 34px', color: c.readonly ? '#B45309' : '#B8C2D3' }}>
                {c.readonly ? '只读' : ''}
              </span>
            </button>
          );
        })}
      </div>
      {rows.length > 120 && <div className="insp-note">仅显示前 120 个字段（共 {rows.length} 个）。</div>}
    </Section>
  );
}

function QuickStyleSection({ store, node }: { store: EditorStore; node: SceneNode }): JSX.Element {
  const apply = (patch: StylePatch, label: string) => {
    const n = store.styleSubtree(node.id, patch, label);
    store.showHint(n > 0 ? `${label}：已统一 ${n} 个图层` : '这个组件里没有可套用的图层');
  };
  const fillSwatches: Array<{ c: string; t: string }> = [
    { c: '#3E6BE0', t: '品牌' },
    { c: '#141A26', t: '深色' },
    { c: '#F4F6FA', t: '浅底' },
    { c: '#FFFFFF', t: '白色' },
  ];
  const textSwatches: Array<{ c: string; t: string }> = [
    { c: '#141A26', t: '正文' },
    { c: '#6B7789', t: '次要' },
    { c: '#3E6BE0', t: '品牌' },
    { c: '#FFFFFF', t: '白色' },
  ];
  return (
    <Section id="quick" title="快速样式" sub={<span className="badge">整组</span>}>
      <div className="insp-note">形状只改填充/描边/圆角，文字只改颜色/字号；一次点击即整组生效。</div>

      <div className="qs-row">
        <span className="qs-label">填充</span>
        <div className="qs-swatches">
          {fillSwatches.map((s) => (
            <button
              key={s.c}
              type="button"
              className="qs-sw"
              style={{ background: s.c }}
              title={`填充：${s.t}`}
              onClick={() => apply({ fill: s.c }, `填充 ${s.t}`)}
            />
          ))}
        </div>
      </div>

      <div className="qs-row">
        <span className="qs-label">描边</span>
        <div className="qs-swatches">
          <button type="button" className="qs-sw qs-none" title="去掉描边" onClick={() => apply({ stroke: null }, '去描边')} />
          <button
            type="button"
            className="qs-sw"
            style={{ background: '#E3E8F0' }}
            title="描边：浅线"
            onClick={() => apply({ stroke: { color: '#E3E8F0', width: 1 } }, '描边 浅线')}
          />
          <button
            type="button"
            className="qs-sw"
            style={{ background: '#3E6BE0' }}
            title="描边：品牌"
            onClick={() => apply({ stroke: { color: '#3E6BE0', width: 1 } }, '描边 品牌')}
          />
        </div>
      </div>

      <div className="qs-row">
        <span className="qs-label">圆角</span>
        <div className="qs-swatches">
          {[0, 6, 8, 16].map((r) => (
            <button key={r} type="button" className="qs-num" onClick={() => apply({ radius: r }, `圆角 ${r}`)}>
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="qs-row">
        <span className="qs-label">文字</span>
        <div className="qs-swatches">
          {textSwatches.map((s) => (
            <button
              key={s.c}
              type="button"
              className="qs-sw"
              style={{ background: s.c }}
              title={`文字色：${s.t}`}
              onClick={() => apply({ textColor: s.c }, `文字 ${s.t}`)}
            />
          ))}
        </div>
      </div>

      <div className="qs-row">
        <span className="qs-label">字号</span>
        <div className="qs-swatches">
          {[11, 13, 15, 18].map((f) => (
            <button key={f} type="button" className="qs-num" onClick={() => apply({ fontSize: f }, `字号 ${f}`)}>
              {f}
            </button>
          ))}
        </div>
      </div>
    </Section>
  );
}

/* ------------------------------ 组件 / 实例 ------------------------------ */

/**
 * 组件区块：
 * - 主组件：展示实例数，支持插入实例与取消组件；
 * - 实例根：展示主组件名/覆盖数，支持跳主组件、重置覆盖、脱离实例；
 * - 实例内图层：提示修改会变成覆盖，并提供一键重置。
 */
function ComponentSection({ store, node }: { store: EditorStore; node: SceneNode }): JSX.Element {
  if (node.isComponent) {
    const count = store.instanceCount(node.id);
    return (
      <>
        <Section id="component" title="主组件" sub={<span className="badge ok">组件</span>}>
          <div className="insp-note">这是主组件（母版）：修改会同步到全部实例，实例内的改动只作为覆盖。</div>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => store.insertInstance(node.id)}>
              <Icon name="plus" size={12} /> 插入实例
            </button>
            {/* 与画布双击等价的入口：进入后可单击内部图层、双击文字直接改字。 */}
            <button type="button" className="btn btn-sm" onClick={() => store.enterIsolation(node.id)}>
              进入组件编辑
            </button>
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => store.cancelComponent(node.id)}>
              取消主组件
            </button>
          </div>
          <div className="insp-note" style={{ marginTop: 6 }}>
            {count > 0 ? `${count} 个实例正在引用它。` : '还没有实例，可在左侧「组件」页或本按钮插入。'}
          </div>
        </Section>
        <QuickStyleSection store={store} node={node} />
      </>
    );
  }

  if (node.instanceOf) {
    const master = store.doc.nodes[node.instanceOf];
    const ovCount = Object.keys(node.overrides ?? {}).length;
    return (
      <>
        <Section id="component" title="实例" sub={<span className="badge">实例</span>}>
          <div className="link-card">主组件：{master?.name ?? '引用已丢失'}</div>
          <div className="insp-note" style={{ marginTop: 6 }}>
            {ovCount > 0 ? `${ovCount} 处覆盖正在生效。` : '没有覆盖，完全跟随主组件。'}
          </div>
          <div className="tool-row" style={{ marginTop: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => store.enterIsolation(node.id)}>
              进入实例编辑
            </button>
            <button type="button" className="btn btn-sm" disabled={!master} onClick={() => store.selectMaster(node.id)}>
              选中主组件
            </button>
          </div>
          <div className="tool-row" style={{ marginTop: 6 }}>
            <button type="button" className="btn btn-sm" disabled={ovCount === 0} onClick={() => store.resetOverrides(node.id)}>
              重置覆盖
            </button>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => store.detachInstance(node.id)}>
              脱离实例
            </button>
          </div>
        </Section>
        {/* 实例上的快速样式会写成覆盖，不会改动主组件。 */}
        <QuickStyleSection store={store} node={node} />
      </>
    );
  }

  const instRoot = store.instanceRootOf(node.id);
  if (instRoot) {
    return (
      <Section id="component" title="实例内图层">
        <div className="insp-note">
          它属于实例「{instRoot.name}」。这里的修改会记录为覆盖，主组件同步时不会被抹掉。
        </div>
        <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => store.resetOverrides(instRoot.id)}>
          重置该实例的全部覆盖
        </button>
      </Section>
    );
  }

  const container = node.type === 'group' || node.type === 'frame' || (node.children?.length ?? 0) > 0;
  return (
    <>
      <Section id="component" title="组件">
        <div className="insp-note">把常用画板或图层做成主组件，即可在当前页和其他页面重复使用。</div>
        <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => store.createComponentFromSelection()}>
          <Icon name="group" size={12} /> 创建组件
        </button>
      </Section>
      {/* 普通编组/画板也提供整组快速样式，避免用户为了改一个颜色先建组件。 */}
      {container && <QuickStyleSection store={store} node={node} />}
    </>
  );
}

/* ------------------------------ 原型面板 ------------------------------ */
/* 第四轮重写：列表 + 内联编辑器，实现在 ./PrototypePanel.tsx（236px 右栏不再塞浮层）。 */
export { PrototypeInspector } from './PrototypePanel';

