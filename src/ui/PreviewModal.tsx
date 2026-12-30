import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { frameOf, framesOf } from '../model/geometry';
import { exportHtml } from '../export/exporter';
import { describeLink } from '../model/prototype';
import { Icon } from './Icon';
import { Switch } from './common';

type ZoomMode = 'fit' | 75 | 100;

/**
 * 第九轮 B3：演示机型。尺寸按常用机型表（宽×高，CSS px），
 * 只用来在预览外圈套一台“像那么回事”的机器，不改变画板与交互。
 */
const DEVICE_MODELS: Array<{ id: string; name: string; w: number; h: number; fold?: boolean }> = [
  { id: 'none', name: '无（只有画板）', w: 0, h: 0 },
  { id: 'mate80', name: 'Mate 80', w: 394, h: 872 },
  { id: 'pura90', name: 'Pura 90', w: 377, h: 816 },
  { id: 'matex6-out', name: 'Mate X6 · 外屏', w: 346, h: 782 },
  { id: 'matex6-in', name: 'Mate X6 · 展开', w: 717, h: 782, fold: true },
  { id: 'matext-1', name: 'Mate XT · 单屏', w: 350, h: 776 },
  { id: 'matext-2', name: 'Mate XT · 双屏', w: 712, h: 776, fold: true },
  { id: 'matext-3', name: 'Mate XT · 三屏', w: 1108, h: 776, fold: true },
  { id: 'ip17pm', name: 'iPhone 17 Pro Max', w: 440, h: 956 },
  { id: 'ip17p', name: 'iPhone 17 Pro', w: 402, h: 874 },
  { id: 'ip17', name: 'iPhone 17', w: 402, h: 874 },
  { id: 'ipair', name: 'iPhone Air', w: 420, h: 912 },
  { id: 'ip16pm', name: 'iPhone 16 Pro Max', w: 440, h: 956 },
  { id: 'ip16plus', name: 'iPhone 16 Plus', w: 430, h: 932 },
  { id: 'ip16p', name: 'iPhone 16 Pro', w: 402, h: 874 },
  { id: 'ip16', name: 'iPhone 16', w: 393, h: 852 },
  { id: 'ip15pm', name: 'iPhone 15 Pro Max', w: 430, h: 932 },
];

/**
 * 预览 = 导出：iframe 直接加载与导出完全相同的单文件 HTML，
 * 父层只通过 postMessage 同步帧序号、设备外壳、热点高亮与缩放。
 *
 * S3：首帧之前不再是一块空舞台 —— 运行时 ready 之前盖骨架，超时可重载。
 * B1：页脚从「一行五组信息」收敛为「导航 + 缩放 + 更多」，开关收进「⋯」。
 */
export function PreviewModal({ store, onClose }: { store: EditorStore; onClose: () => void }): JSX.Element {
  const version = useStoreVersion(store);
  const frames = framesOf(store.doc);
  const html = useMemo(
    () => exportHtml(store.doc, { shell: true, hotspots: true, watermark: false, presenter: true }),
    // 内容变化时重算；hover 等轻量状态也会触发，但预览期间文档很小，成本可接受。
    [version],
  );
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [fitK, setFitK] = useState(1);
  const [shell, setShell] = useState(true);
  const [hotspots, setHotspots] = useState(true);
  const [zoom, setZoom] = useState<ZoomMode>('fit');
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [more, setMore] = useState(false);
  const [hotList, setHotList] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [nav, setNav] = useState(() => {
    const idx = Math.max(0, frames.findIndex((f) => f.id === store.doc.prototype.startFrameId));
    return { index: idx, total: frames.length, frameId: frames[idx]?.id ?? '' };
  });

  const post = (msg: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(msg, '*');
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { asr?: string; index?: number; total?: number; frameId?: string };
      if (data?.asr === 'ready') {
        setReady(true);
        setSlow(false);
        post({ asr: 'shell', value: hasDevice ? false : shell });
        post({ asr: 'hotspots', value: hotspots });
        post({ asr: 'zoom', value: hasDevice ? 1 : zoom === 'fit' ? 'fit' : zoom / 100 });
      }
      if (data?.asr === 'nav' && typeof data.index === 'number') {
        setNav({ index: data.index, total: data.total ?? frames.length, frameId: data.frameId ?? '' });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frames.length, shell, hotspots, zoom]);

  // 骨架兜底：运行时迟迟不 ready（异常/超大文档）时给出可操作的出口，而不是一直空着。
  useEffect(() => {
    if (ready) return;
    const t = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(t);
  }, [ready, nonce]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // 帮助浮层开着时 Esc 先收浮层，再按一次才关预览。
        if (helpOpen) {
          setHelpOpen(false);
          return;
        }
        onClose();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        post({ asr: 'goto', index: (nav.index + 1) % Math.max(1, frames.length) });
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        // 与 → 对称：首帧再按 ← 回绕到末帧（运行时对负索引是直接忽略的）。
        post({ asr: 'goto', index: (nav.index - 1 + Math.max(1, frames.length)) % Math.max(1, frames.length) });
      }
      // Tab 不再被拦截：保留浏览器默认焦点导航，预览条上的按钮键盘可达。
      // B4：R 重播、L 热区开关、Delete 回到起始帧——都是演示现场最常用的三个动作。
      if (e.key === 'r' || e.key === 'R') post({ asr: 'replay' });
      if (e.key === 'l' || e.key === 'L') {
        setHotspots((v) => {
          post({ asr: 'hotspots', value: !v });
          return !v;
        });
      }
      if (e.key === 'Delete' || e.key === 'Backspace') post({ asr: 'replay' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav.index, onClose, frames.length, helpOpen]);

  const current = frames[nav.index];
  const links = store.doc.prototype.links;
  const present = store.doc.prototype.present ?? { model: 'none', bg: '#000000' };
  const model = DEVICE_MODELS.find((m) => m.id === present.model) ?? DEVICE_MODELS[0];
  /* 第十五轮：网页页面不套机型外壳、不缩放，iframe 直接铺满预览区。 */
  const pageMode = current?.page?.mode === 'page';
  const hasDevice = !pageMode && model.id !== 'none';
  /* B3 修正：外壳按“画板尺寸 + 24px 机身”定尺寸，再整体等比缩放到预览区；
     iframe 始终保持画板原始 px，交给运行时按 1:1 渲染，避免和运行时 fit 叠成两次缩放。 */
  const frameW = current?.w || 390;
  const frameH = current?.h || 844;
  /* 运行时舞台自带 24px 安全边距，再多给一档余量，避免 iframe 里出现滚动条。 */
  const stageW = frameW + 72;
  const stageH = frameH + 72;
  const pad = hasDevice ? 24 : 0;
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const calc = () => {
      if (!hasDevice) { setFitK(1); return; }
      const r = el.getBoundingClientRect();
      const k = Math.min((r.width - 56) / (stageW + pad), (r.height - 56) / (stageH + pad), 1);
      setFitK(k > 0.15 ? k : 0.15);
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasDevice, stageW, stageH, pad, nav.index]);
  // 「打开链接」需要弹窗权限；没有这类交互时不放权，保持最小沙箱。
  const sandbox = links.some((l) => l.action === 'url')
    ? 'allow-scripts allow-popups allow-popups-to-escape-sandbox'
    : 'allow-scripts';

  const syncChrome = () => {
    post({ asr: 'hotspots', value: hotspots });
    // 套了机型时外壳由外层负责，运行时不要再画一遍手机壳；缩放也交给外层。
    post({ asr: 'shell', value: hasDevice ? false : shell });
    post({ asr: 'zoom', value: hasDevice ? 1 : zoom === 'fit' ? 'fit' : zoom / 100 });
  };

  // 切换机型 / 改外壳开关时同步给运行时（否则要等下一次 load 才生效）。
  useEffect(() => {
    if (ready) syncChrome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasDevice, shell, hotspots, zoom, ready]);

  const reload = () => {
    setReady(false);
    setSlow(false);
    setNonce((n) => n + 1);
  };

  const zoomLabel: Record<string, string> = { '75': '75%', '100': '100%', fit: '适应' };

  return (
    <div className="pv">
      <header className="pv-top">
        <div className="pv-title">
          {store.doc.name} · 演示
          <small>原型交互预览 · 与导出共用同一运行时</small>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          data-preview-present="1"
          title="进入演示者模式（F 全屏 / S 聚光灯 / P 画笔 / B 黑屏）"
          onClick={() => {
            post({ asr: 'present', value: true });
            iframeRef.current?.contentWindow?.focus();
          }}
        >
          演示
        </button>
        <button type="button" className="icon-btn" onClick={onClose} title="关闭预览（Esc）">
          <Icon name="close" size={15} />
        </button>
      </header>

      <div className={`pv-body${pageMode ? ' page' : ''}`} ref={bodyRef}>
        {frames.length === 0 ? (
          <div className="ws-empty" style={{ margin: 'auto', maxWidth: 420 }}>
            <b>还没有可预览的帧</b>
            先画一个画板，再添加交互连线。
          </div>
        ) : (
          <>
            {/* 第九轮 B3：机型外壳套在 iframe 外面，画板本身不缩放、不改尺寸。 */}
            <div
              className={`pv-device${hasDevice ? ' on' : ''}${model.fold ? ' fold' : ''}`}
              data-pv-device={model.id}
              style={
                hasDevice
                  ? {
                      width: stageW + pad,
                      height: stageH + pad,
                      transform: `scale(${fitK})`,
                      transformOrigin: 'center center',
                      background: present.bg || '#000000',
                    }
                  : undefined
              }
            >
              {hasDevice && <span className="pv-device-notch" />}
              <iframe
              key={nonce}
              ref={iframeRef}
              className={`pv-frame${ready ? ' ready' : ''}`}
              title="原型预览"
              sandbox={sandbox}
              srcDoc={html}
              style={hasDevice ? { width: stageW, height: stageH, borderRadius: (current as unknown as { radius?: number })?.radius || 0, overflow: 'hidden' } : undefined}
              onLoad={() => {
                // 文档层已 load，但运行时首帧可能还没绘制；真正的解除靠 ready 消息。
                window.setTimeout(() => setSlow((v) => v && !ready), 0);
                syncChrome();
              }}
            />
              {!ready && (
              <div className="pv-skel" data-pv-skeleton="1">
                <div className="pv-skel-phone">
                  <span className="pv-skel-dot" />
                  <span className="pv-skel-dot" />
                  <span className="pv-skel-dot" />
                </div>
                <div className="pv-skel-text">{slow ? '首帧生成得有点慢…' : '正在生成首帧…'}</div>
                {slow && (
                  <button type="button" className="btn btn-sm" data-pv-reload="1" onClick={reload}>
                    重新加载
                  </button>
                )}
              </div>
            )}
            </div>
          </>
        )}
      </div>

      <footer className="pv-bar">
        <div className="pv-navgroup">
          <button type="button" className="pv-nav" onClick={() => post({ asr: 'goto', index: nav.index - 1 })} title="上一帧（←）">
            <Icon name="arrow-left" size={13} />
          </button>
          <div className="pv-dots">
            {frames.map((f, i) => (
              <button
                key={f.id}
                type="button"
                className={`pv-dot${i === nav.index ? ' on' : ''}`}
                title={f.name}
                onClick={() => post({ asr: 'goto', index: i })}
              />
            ))}
          </div>
          <button type="button" className="pv-nav" onClick={() => post({ asr: 'goto', index: nav.index + 1 })} title="下一帧（→）">
            <Icon name="arrow-right" size={13} />
          </button>
          <span className="pv-count">{String(nav.index + 1).padStart(2, '0')} / {String(Math.max(1, frames.length)).padStart(2, '0')}</span>
          <button type="button" className="pv-nav" data-pv-replay="1" title="重新播放（R）" onClick={() => post({ asr: 'replay' })}>
            ⟲
          </button>
        </div>

        <span className="pv-name" title={current?.name ?? ''}>
          {current?.name ?? '—'}
        </span>

        <div className="pv-right">
          <div className="pv-zoom" role="group" aria-label="缩放" style={pageMode ? { display: 'none' } : undefined}>
            {([75, 100, 'fit'] as ZoomMode[]).map((z) => (
              <button
                key={String(z)}
                type="button"
                className={zoom === z ? 'on' : ''}
                data-pv-zoom={String(z)}
                onClick={() => {
                  setZoom(z);
                  post({ asr: 'zoom', value: z === 'fit' ? 'fit' : z / 100 });
                }}
              >
                {zoomLabel[String(z)]}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`pv-nav pv-help${helpOpen ? ' on' : ''}`}
            data-pv-help="1"
            title="← → 切换帧 · Esc 关闭 · 点击热区触发交互"
            aria-label="操作提示"
            aria-expanded={helpOpen}
            onClick={() => setHelpOpen((v) => !v)}
          >
            ?
          </button>
          {helpOpen && (
            <div className="pv-help-pop" role="status">
              <b>预览操作</b>
              <span><kbd>←</kbd> <kbd>→</kbd> 切换帧</span>
              <span><kbd>L</kbd> 热区高亮开关</span>
              <span><kbd>R</kbd> 重新播放当前帧</span>
              <span><kbd>Esc</kbd> 关闭预览</span>
              <span>点击热区触发交互 · 设备外壳与缩放见「⋯」</span>
            </div>
          )}
          <div className="pv-hot-wrap">
            <button
              type="button"
              className="pv-nav pv-hot-btn"
              data-pv-hot="1"
              title="热区清单（L）"
              onClick={() => setHotList((v) => !v)}
            >
              热区 {links.length}
            </button>
            {hotList && (
              <div className="pv-hot-list" data-pv-hotlist="1">
                {links.length === 0 && <div className="pv-hot-empty">这份原型还没有交互连线。</div>}
                {links.map((l) => {
                  const src = store.doc.nodes[l.sourceNodeId];
                  const from = src ? frameOf(store.doc, src.id)?.name ?? src.name : '—';
                  const idx = l.targetFrameId ? frames.findIndex((f) => f.id === l.targetFrameId) : -1;
                  const desc = describeLink(store.doc, l);
                  const navigable = l.action === 'navigate' && idx >= 0;
                  const body = (
                    <>
                      <span className="from">{from}</span>
                      <span className="arrow">→</span>
                      <span className="to">
                        {l.action === 'navigate'
                          ? store.doc.nodes[l.targetFrameId ?? '']?.name ?? '未设置'
                          : l.action === 'url'
                            ? '打开链接'
                            : l.action === 'scroll'
                              ? '滚动'
                              : l.action === 'back'
                                ? '返回'
                                : l.action === 'none'
                                  ? '无动作'
                                  : '其他动作'}
                      </span>
                      <span className="trg">{desc.split(' · ')[0]}</span>
                    </>
                  );
                  // 非导航动作（显隐 / 设置文本 / 滚动…）只作清单展示：渲染成静态行，
                  // 不再用 disabled 按钮（那样完整描述只在 title 里，键盘与读屏都拿不到）。
                  return navigable ? (
                    <button
                      key={l.id}
                      type="button"
                      className="pv-hot-row"
                      onClick={() => post({ asr: 'goto', index: idx })}
                      title={desc}
                    >
                      {body}
                    </button>
                  ) : (
                    <div key={l.id} className="pv-hot-row static" title={desc}>
                      {body}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="pv-more-wrap">
            <button type="button" className="pv-nav" data-pv-more="1" title="显示选项" onClick={() => setMore((v) => !v)}>
              ⋯
            </button>
            {more && (
              <div className="pv-more">
                {!pageMode && (
                <label>
                  设备外壳
                  <Switch
                    on={shell}
                    label="设备外壳"
                    onChange={(v) => {
                      setShell(v);
                      post({ asr: 'shell', value: v });
                    }}
                  />
                </label>
                )}
                <label>
                  热区高亮
                  <Switch
                    on={hotspots}
                    label="热区高亮"
                    onChange={(v) => {
                      setHotspots(v);
                      post({ asr: 'hotspots', value: v });
                    }}
                  />
                </label>
                {/* 第九轮 B3：演示机型与背景色（只影响预览，不改画板）。
                    网页页面没有“机型”这个概念，整块隐藏。 */}
                {!pageMode && (
                <label className="pv-more-col">
                  演示机型
                  <select
                    className="inp"
                    data-pv-model="1"
                    value={present.model}
                    onChange={(e) => store.setPresent({ model: e.target.value })}
                  >
                    {DEVICE_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                        {m.w ? ` ${m.w}×${m.h}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                )}
                {hasDevice && (
                  <label className="pv-more-col">
                    演示背景
                    <input
                      className="inp"
                      type="color"
                      data-pv-bg="1"
                      value={present.bg || '#000000'}
                      onChange={(e) => store.setPresent({ bg: e.target.value })}
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
