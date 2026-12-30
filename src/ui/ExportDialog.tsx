import { useEffect, useMemo, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { framesOf } from '../model/geometry';
import { estimateSize, exportHtml, formatBytes, runGate, type ExportOptions } from '../export/exporter';
import {
  describeExportOptions,
  formatExportedAt,
  readExportRecord,
} from '../model/exportRecord';
import type { ExportRecord } from '../model/types';
import { Icon } from './Icon';
import { Modal, Switch } from './common';

/** 首次导出（无记录）时的默认选项：干净画板，不带外壳/热区/水印。 */
const DEFAULT_OPTIONS: ExportOptions = { shell: false, hotspots: false, watermark: false };

/** 有上次导出记录时，浮层里的选项开关先回填成上次记录的选项（所见即所得，覆盖沿用同一口径）。 */
function optionsFromRecord(rec: ExportRecord | null): ExportOptions {
  if (!rec) return { ...DEFAULT_OPTIONS };
  const o: ExportOptions = { shell: rec.options.shell, hotspots: rec.options.hotspots, watermark: rec.options.watermark };
  if (rec.options.presenter) o.presenter = true;
  if (rec.options.startFrameId) o.startFrameId = rec.options.startFrameId;
  return o;
}

type TargetState = { dirExists: boolean; fileExists: boolean } | null;

export function ExportDialog({
  store,
  onClose,
  onExported,
}: {
  store: EditorStore;
  onClose: () => void;
  onExported: (info: { path?: string; bytes: number; options: ExportOptions; overwritten?: boolean }) => void;
}): JSX.Element {
  const version = useStoreVersion(store);
  const frames = framesOf(store.doc);
  // 第三十三轮：.as 里记录的「上次导出 HTML」位置（export.lastHtml）；null = 从未导出。
  const record = readExportRecord(store.doc);
  // 默认不携带设备外壳：导出物是一张干净的画板（与常见导出观感一致），
  // 需要设备观感时用户再手动打开这个开关（外壳已改为浅灰描边环，不再是深色边框）。
  const [options, setOptions] = useState<ExportOptions>(() => optionsFromRecord(record));
  const [busy, setBusy] = useState(false);
  // 系统保存框点了「取消」之后给一句轻提示，不再让弹窗看起来像没反应。
  const [cancelNote, setCancelNote] = useState(false);
  // 覆盖导出失败（目录被删 / 写不进去）时显示在浮层里，不弹窗打断。
  const [errorNote, setErrorNote] = useState('');
  // 上次位置是否还在：null = 正在确认（或浏览器预览没有检测能力）。
  const [target, setTarget] = useState<TargetState>(null);

  const recordPath = record?.path ?? '';
  useEffect(() => {
    let alive = true;
    setTarget(null);
    if (!recordPath || !window.asr?.inspectExportTarget) return;
    void window.asr
      .inspectExportTarget(recordPath)
      .then((r) => {
        if (alive) setTarget({ dirExists: !!r.dirExists, fileExists: !!r.fileExists });
      })
      .catch(() => {
        if (alive) setTarget({ dirExists: false, fileExists: false });
      });
    return () => {
      alive = false;
    };
  }, [recordPath]);

  const html = useMemo(() => exportHtml(store.doc, options), [version, options]);
  const gate = useMemo(() => runGate(store.doc, html, options), [version, options, html]);
  const bytes = estimateSize(store.doc, options);
  // 只有 block 级未通过才算“阻断”；可达性这类提示项允许带着导出。
  const blocking = gate.filter((g) => !g.pass && g.severity !== 'warn');
  const warns = gate.filter((g) => !g.pass && g.severity === 'warn');

  // 位置状态：none 首次 / checking 正在确认 / ok 可覆盖 / gone 文件已删 / nodir 目录不存在。
  const locState: 'none' | 'checking' | 'ok' | 'gone' | 'nodir' = !record
    ? 'none'
    : !target
      ? 'checking'
      : !target.dirExists
        ? 'nodir'
        : !target.fileExists
          ? 'gone'
          : 'ok';

  // 只有桌面壳（有 writeHtml）且已有记录时才出现「覆盖导出」。
  const showOverwrite = !!record && !!window.asr?.writeHtml;
  // 「文件已删」仍可覆盖（新建同名文件）；只有目录不存在 / 还在确认时置灰。
  const overwriteDisabled = busy || locState === 'nodir' || locState === 'checking';
  const overwriteTitle =
    locState === 'nodir'
      ? '上次目录不存在，请用「立即导出 .html」另选位置'
      : locState === 'checking'
        ? '正在确认上次位置…'
        : record
          ? `直接覆盖 ${record.path}（不弹系统保存框）`
          : '';

  const update = (patch: Partial<ExportOptions>) => setOptions((prev) => ({ ...prev, ...patch }));

  /** 立即导出：弹系统保存框（有记录时默认停在上次目录 + 文件名），成功后同样刷新记录。 */
  const doExport = async () => {
    setBusy(true);
    setCancelNote(false);
    setErrorNote('');
    try {
      if (window.asr?.saveHtml) {
        const defaultPath = record && target?.dirExists ? record.path : undefined;
        const res = await window.asr.saveHtml(html, store.doc.name, defaultPath);
        if (res.ok) {
          onExported({ path: res.path, bytes: res.bytes, options });
          onClose();
        } else if (res.canceled) {
          setCancelNote(true);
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
        onExported({ bytes, options });
        onClose();
      }
    } catch (err) {
      console.error(err);
      setErrorNote('导出失败：' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  };

  /** 覆盖导出：直接写回 record.path（不弹系统保存框），成功后回写导出记录。 */
  const doOverwrite = async () => {
    if (!record || !window.asr?.writeHtml) return;
    setBusy(true);
    setCancelNote(false);
    setErrorNote('');
    try {
      const res = await window.asr.writeHtml(html, record.path);
      if (res.ok) {
        onExported({ path: res.path, bytes: res.bytes, options, overwritten: true });
        onClose();
      } else {
        setErrorNote('覆盖导出失败：' + (res.error || '未知原因'));
      }
    } catch (err) {
      console.error(err);
      setErrorNote('覆盖导出失败：' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  };

  const locBadge =
    locState === 'ok'
      ? { text: '可覆盖', cls: 'ok' }
      : locState === 'gone'
        ? { text: '文件已删', cls: 'warn' }
        : locState === 'nodir'
          ? { text: '目录不存在', cls: 'bad' }
          : locState === 'checking'
            ? { text: '确认中…', cls: 'grey' }
            : { text: '未记录', cls: 'grey' };

  const locNoteClass =
    locState === 'gone'
      ? 'exp-loc-note warn'
      : locState === 'nodir'
        ? 'exp-loc-note bad'
        : 'exp-loc-note';
  const locNoteText = !record
    ? '首次导出没有覆盖目标；导出成功后把目录与文件名写进 .as，并自动保存。'
    : locState === 'checking'
      ? '正在确认上次位置是否可用…'
      : locState === 'nodir'
        ? '上次目录不存在（可能换了电脑，或盘符没有挂载），不能直接覆盖；请点「立即导出 .html」另选位置。'
        : locState === 'gone'
          ? '上次的 HTML 文件已不存在 —— 覆盖导出会新建同名文件。'
          : '点页脚「覆盖导出」直接写回这个文件，不弹系统保存框；要换位置点「立即导出 .html」。';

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
            {cancelNote && (
              <div data-export-cancel="1" style={{ color: '#b45309', marginTop: 2 }}>
                已取消本次导出
              </div>
            )}
            {errorNote && (
              <div data-export-error="1" style={{ color: 'var(--red)', marginTop: 2 }}>
                {errorNote}
              </div>
            )}
          </div>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          {showOverwrite && (
            <button
              type="button"
              className="btn primary"
              data-export-overwrite="1"
              onClick={doOverwrite}
              disabled={overwriteDisabled}
              title={overwriteTitle}
            >
              {busy ? <span className="spinner" /> : <Icon name="export" size={14} />}
              {blocking.length > 0 ? '仍要覆盖（未过体检）' : '覆盖导出'}
            </button>
          )}
          <button
            type="button"
            className={`btn${showOverwrite ? '' : ' primary'}`}
            data-export-save="1"
            onClick={doExport}
            disabled={busy}
            title={record ? '选择保存位置（系统保存框，默认停在 上次目录 + 文件名）' : '选择保存位置（系统保存框）'}
          >
            {busy ? <span className="spinner" /> : <Icon name="download" size={14} />}
            {blocking.length > 0 ? '仍要导出（未过体检）' : '立即导出'}
            <small>.html</small>
          </button>
        </div>
      }
    >
      <div className="dlg-body">
        <div className="sec">
          <div className="sec-t">
            <span className="step">1</span>导出位置
            <span className={`exp-loc-tag${record ? '' : ' grey'}`} data-export-loc-tag="1">
              {record ? '已记住' : '首次导出'}
            </span>
          </div>
          {record ? (
            <div className={`exp-loc${locState === 'nodir' ? ' bad' : locState === 'gone' ? ' warn' : ''}`} data-export-record="1">
              <span className="exp-loc-ic">HTML</span>
              <div className="exp-loc-info">
                <b data-export-loc-name="1">{record.fileName}</b>
                <code data-export-loc-dir="1" title={record.dir}>
                  {record.dir}
                </code>
                <small data-export-loc-meta="1">
                  上次导出 {formatExportedAt(record.exportedAt)}
                  {typeof record.bytes === 'number' ? ` · ${formatBytes(record.bytes)}` : ''} · 选项：
                  {describeExportOptions(record.options)}
                </small>
              </div>
              <span className={`exp-loc-state ${locBadge.cls}`} data-export-loc-state="1">
                {locBadge.text}
              </span>
            </div>
          ) : (
            <div className="exp-loc empty" data-export-record="0">
              <span className="exp-loc-ic">—</span>
              <div className="exp-loc-info">
                <b>尚未记录导出位置</b>
                <code>导出成功后会记住本地目录与文件名</code>
                <small>点「立即导出 .html」选一个保存位置</small>
              </div>
              <span className="exp-loc-state grey" data-export-loc-state="1">
                {locBadge.text}
              </span>
            </div>
          )}
          <div className={locNoteClass} data-export-loc-note="1">
            {locNoteText}
          </div>
        </div>

        <div className="sec">
          <div className="sec-t">
            <span className="step">2</span>导出模式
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
            <span className="step">3</span>页面范围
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
            <span className="step">4</span>导出选项
          </div>
          <div className="opts">
            <div className="opt">
              <Switch on disabled label="携带交互脚本（必需）" />
              <div className="tx">
                <b>携带交互脚本</b>
                <small>保留帧间跳转 / 热区点击 / 转场动画；MVP 必需，导出物零依赖</small>
              </div>
              <span className="badge ok">必需</span>
            </div>
            <div className="opt">
              <Switch on={options.shell} onChange={(v) => update({ shell: v })} label="保留设备外壳" />
              <div className="tx">
                <b>保留设备外壳</b>
                <small>在画板外增加一圈 8px 浅灰设备描边；关闭（默认）为纯画板视图</small>
              </div>
            </div>
            <div className="opt">
              <Switch on={options.watermark} onChange={(v) => update({ watermark: v })} label="嵌入 Asoar 品牌水印" />
              <div className="tx">
                <b>嵌入 Asoar 品牌水印</b>
                <small>页面右下角显示「由 Asoar 生成 · 离线可开」角标</small>
              </div>
            </div>
          </div>
        </div>

        <div className="sec">
          <div className="sec-t">
            <span className="step">5</span>一致性自检 · 发布门禁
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