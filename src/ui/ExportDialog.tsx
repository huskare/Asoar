import { useMemo, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { framesOf } from '../model/geometry';
import { estimateSize, exportHtml, formatBytes, runGate, type ExportOptions } from '../export/exporter';
import { Icon } from './Icon';
import { Modal, Switch } from './common';

export function ExportDialog({
  store,
  onClose,
  onExported,
}: {
  store: EditorStore;
  onClose: () => void;
  onExported: (info: { path?: string; bytes: number }) => void;
}): JSX.Element {
  const version = useStoreVersion(store);
  const frames = framesOf(store.doc);
  // 默认不携带设备外壳：导出物是一张干净的画板（与常见导出观感一致），
  // 需要设备观感时用户再手动打开这个开关（外壳已改为浅灰描边环，不再是深色边框）。
  const [options, setOptions] = useState<ExportOptions>({ shell: false, hotspots: false, watermark: false });
  const [busy, setBusy] = useState(false);

  const html = useMemo(() => exportHtml(store.doc, options), [version, options]);
  const gate = useMemo(() => runGate(store.doc, html, options), [version, options, html]);
  const bytes = estimateSize(store.doc, options);
  // 只有 block 级未通过才算“阻断”；可达性这类提示项允许带着导出。
  const blocking = gate.filter((g) => !g.pass && g.severity !== 'warn');
  const warns = gate.filter((g) => !g.pass && g.severity === 'warn');

  const update = (patch: Partial<ExportOptions>) => setOptions((prev) => ({ ...prev, ...patch }));

  const doExport = async () => {
    setBusy(true);
    try {
      if (window.asr?.saveHtml) {
        const res = await window.asr.saveHtml(html, store.doc.name);
        if (res.ok) {
          onExported({ path: res.path, bytes: res.bytes });
          onClose();
        }
      } else {
        // 浏览器回退路径（开发/预览环境）：直接下载，内容与 Electron 保存完全一致。
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${store.doc.name.replace(/[\\/:*?"<>|]/g, '_') || 'Asoar 原型'}.html`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        onExported({ bytes });
        onClose();
      }
    } catch (err) {
      console.error(err);
      window.alert('导出失败：' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="导出 HTML 原型"
      subtitle="发布为可在浏览器离线打开的单文件 HTML；预览与导出使用同一运行时，交互与样式保持一致。"
      icon="export"
      onClose={onClose}
      footer={
          <div className="dlg-foot">
          <div className="size-est">
            预计产物：<b>1 个 .html</b> · 约 <b>{formatBytes(bytes)}</b>
            <br />
            包含 {store.doc.pages.length} 页 / {frames.length} 帧 / {store.doc.prototype.links.length} 个交互 / 0 外部依赖
          </div>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn primary" onClick={doExport} disabled={busy}>
            {busy ? <span className="spinner" /> : <Icon name="download" size={14} />}
            {blocking.length > 0 ? '导出未验证文件' : '立即导出'}
            <small>.html</small>
          </button>
        </div>
      }
    >
      <div className="dlg-body">
        <div className="sec">
          <div className="sec-t">
            <span className="step">1</span>导出模式
          </div>
          <div className="mode-grid">
            <div className="mode-card on">
              <span className="chk" />
              <span className="ic">
                <Icon name="code" size={20} />
              </span>
              <b>单文件 HTML</b>
              <small>
                所有资源内联
                <br />
                双击即可离线打开
              </small>
            </div>
            <div className="mode-card" aria-disabled title="P1：站点式导出">
              <span className="chk" />
              <span className="ic">
                <Icon name="folder" size={20} />
              </span>
              <b>
                站点式导出 <span className="badge p1">P1</span>
              </b>
              <small>
                按帧拆页 + 共享资源目录
                <br />
                部署到静态托管
              </small>
            </div>
            <div className="mode-card" aria-disabled title="P1：快照包">
              <span className="chk" />
              <span className="ic">
                <Icon name="image" size={20} />
              </span>
              <b>
                快照包 <span className="badge p1">P1</span>
              </b>
              <small>
                每帧导出长截图 PNG
                <br />
                适合文档归档
              </small>
            </div>
          </div>
        </div>

        <div className="sec">
          <div className="sec-t">
            <span className="step">2</span>页面范围
          </div>
          <div className="pages">
            <span className="page-chip all">
              <Icon name="check" size={11} /> 全部 {store.doc.pages.length} 页 · {frames.length} 帧
            </span>
            {store.doc.pages.map((page) => (
              <span className="page-group" key={page.id}>
                <span className="page-group-name">
                  <Icon name="folder" size={10} /> {page.name}
                </span>
                {page.frameIds
                  .map((id) => store.doc.nodes[id])
                  .filter(Boolean)
                  .map((f) => (
                    <span className="page-chip" key={f.id}>
                      <Icon name={f.id === store.doc.prototype.startFrameId ? 'play' : 'frame'} size={10} />
                      {f.name}
                    </span>
                  ))}
              </span>
            ))}
          </div>
          <div className="insp-note" style={{ marginTop: 8 }}>
            单文件会按页面分组打包全部帧，跨页跳转仍然有效；按帧勾选导出属于 P1。
          </div>
        </div>

        <div className="sec">
          <div className="sec-t">
            <span className="step">3</span>导出选项
          </div>
          <div className="opts">
            <div className="opt">
              <Switch on disabled />
              <div className="tx">
                <b>携带交互脚本</b>
                <small>保留帧间跳转 / 热区点击 / 转场动画；MVP 必需，导出物零依赖</small>
              </div>
              <span className="badge ok">必需</span>
            </div>
            <div className="opt">
              <Switch on={options.shell} onChange={(v) => update({ shell: v })} />
              <div className="tx">
                <b>保留设备外壳</b>
                <small>在画板外增加一圈 8px 浅灰设备描边；关闭（默认）为纯画板视图</small>
              </div>
            </div>
            <div className="opt">
              <Switch on={options.watermark} onChange={(v) => update({ watermark: v })} />
              <div className="tx">
                <b>嵌入 Asoar 品牌水印</b>
                <small>页面右下角显示「由 Asoar 生成 · 离线可开」角标</small>
              </div>
            </div>
          </div>
        </div>

        <div className="sec">
          <div className="sec-t">
            <span className="step">4</span>一致性自检 · 发布门禁
          </div>
          <div className={`gate${blocking.length ? ' fail' : ''}`}>
            <div className="gate-hd">
              <span className={`badge-pass${blocking.length ? ' bad' : ''}`}>
                <Icon name={blocking.length ? 'warning' : 'check'} size={12} /> {blocking.length ? '需要修复' : 'PASS'}
              </span>
              <b>{blocking.length ? `${blocking.length} 项检查未通过` : '预览与导出产物比对通过'}</b>
              <small>Asoar {store.doc.meta?.appVersion ?? '0.2.0'} · 刚刚</small>
            </div>
            <div className="gate-row">
              {gate.map((g) => (
                <div className={`g-item${g.pass ? '' : g.severity === 'warn' ? ' soft' : ' bad'}`} key={g.id}>
                  <div className="r">
                    <Icon name={g.pass ? 'check' : 'warning'} size={12} /> {g.label}
                  </div>
                  <div
                    className="v"
                    style={g.pass ? undefined : { color: g.severity === 'warn' ? '#b7791f' : 'var(--red)' }}
                  >
                    {g.detail}
                  </div>
                </div>
              ))}
            </div>
            {warns.length > 0 && (
              <div className="warn-line">
                <Icon name="warning" size={13} />
                {warns.map((w) => w.label).join('、')} 只是提示，不阻断导出；补一条连线就能连上。
              </div>
            )}
            {blocking.length > 0 && (
              <div className="warn-line">
                <Icon name="warning" size={13} />
                未通过项会阻断“已验证”标记；仍可导出，但请先把缺失的目标帧或资源补齐。
              </div>
            )}
            {blocking.length === 0 && store.doc.prototype.links.length === 0 && (
              <div className="warn-line">
                <Icon name="warning" size={13} />
                当前没有交互连线，导出文件只能静态展示；建议在「原型」模式补一条跳转。
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
