import { useState } from 'react';
import type { EditorStore } from '../model/store';
import type { StyleScope } from '../model/styles';
import { useStoreVersion } from '../model/useStore';
import { Modal } from './common';

/**
 * 第二十五轮：整理与体检（Tidy）。
 *
 * 把「跑完一个完整原型之后才会显出来的脏东西」集中处理：
 *  - 悬空引用（连线 / 后续步骤指向已删节点）→ 一键清理；
 *  - 伪母版（控件组 / 表格 / 面板 打了 isComponent）→ 清母版标；
 *  - 重名图层（同父级同名）→ 一键编号；
 *  - 近似色聚类（只出建议，点了才合并）；
 *  - 孤儿数据集（没人引用的数据集）。
 */
export function TidyDialog({ store, onClose }: { store: EditorStore; onClose: () => void }): JSX.Element {
  useStoreVersion(store);
  const [msg, setMsg] = useState('');
  const [scope, setScope] = useState<StyleScope>('doc');
  const [findText, setFindText] = useState('');
  const [replText, setReplText] = useState('');
  const [colorFrom, setColorFrom] = useState('');
  const [colorTo, setColorTo] = useState('');
  const [fsFrom, setFsFrom] = useState('');
  const [fsTo, setFsTo] = useState('');
  const [radFrom, setRadFrom] = useState('');
  const [radTo, setRadTo] = useState('');

  const dangling = store.danglingRefs();
  const dups = store.duplicateNameGroups();
  const masters = Object.values(store.doc.nodes).filter((n) => n.isComponent);
  const instances = Object.values(store.doc.nodes).filter((n) => n.instanceOf);
  const blockMasters = masters.filter((n) => n.control || n.table || n.list || n.panel || n.float);
  const orphans = store.orphanDatasets();
  const clusters = store.nearColorClusters(36);
  const colorUsage = store.colorUsage();

  const secStyle: React.CSSProperties = {
    border: '1px solid #E5E9F2',
    borderRadius: 12,
    padding: '12px 14px',
    marginTop: 10,
  };
  const headStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 };
  const noteStyle: React.CSSProperties = { color: '#6B7280', fontSize: 12 };

  // 第十七轮后的统一弹窗：用公共 Modal 拿回 Esc 关闭 / 焦点陷阱 / 关闭后还焦点。
  return (
    <Modal
      title="整理与体检"
      subtitle="跑完一个完整原型之后才会显出来的脏东西：死引用、伪母版、重名、近似色、孤儿数据集"
      icon="check"
      width={760}
      onClose={onClose}
    >
      <div style={{ padding: '4px 4px 10px', maxHeight: '64vh', overflow: 'auto' }}>
          {msg && (
            <div style={{ ...noteStyle, marginBottom: 8, color: '#2547A8' }} data-tidy-msg="1">
              {msg}
            </div>
          )}

          {/* R12 批量替换 */}
          <div style={secStyle} data-tidy-replace="1">
            <div style={headStyle}>
              <b>批量替换</b>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as StyleScope)}
                data-tidy-scope="1"
                style={{ marginLeft: 'auto', fontSize: 12 }}
              >
                <option value="doc">全部页面</option>
                <option value="page">当前页</option>
                <option value="selection">选中的对象</option>
              </select>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-tidy-replace-text="1"
                onClick={() => {
                  const n = store.findReplaceText(findText, replText, scope);
                  setMsg(n ? `已替换 ${n} 条文案` : '没有命中任何文案');
                }}
              >
                替换文案
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center' }}>
              <input
                className="inp"
                data-tidy-find="1"
                placeholder="查找文案（含）"
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                style={{ width: 180 }}
              />
              <input
                className="inp"
                data-tidy-repl="1"
                placeholder="替换为"
                value={replText}
                onChange={(e) => setReplText(e.target.value)}
                style={{ width: 180 }}
              />
            </div>
            <div style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
              <span>色值</span>
              <input className="inp" data-tidy-cfrom="1" placeholder="#303133" value={colorFrom} onChange={(e) => setColorFrom(e.target.value)} style={{ width: 110 }} />
              <input className="inp" data-tidy-cto="1" placeholder="#141A26" value={colorTo} onChange={(e) => setColorTo(e.target.value)} style={{ width: 110 }} />
              <button
                type="button"
                className="btn btn-sm"
                data-tidy-replace-color="1"
                onClick={() => {
                  const n = store.findReplaceStyle('color', colorFrom, colorTo, scope);
                  setMsg(n ? `已替换 ${n} 处颜色` : '没有命中任何色值');
                }}
              >
                换色
              </button>
              <span>字号</span>
              <input className="inp" data-tidy-fsfrom="1" placeholder="13" value={fsFrom} onChange={(e) => setFsFrom(e.target.value)} style={{ width: 60 }} />
              <input className="inp" data-tidy-fsto="1" placeholder="14" value={fsTo} onChange={(e) => setFsTo(e.target.value)} style={{ width: 60 }} />
              <button
                type="button"
                className="btn btn-sm"
                data-tidy-replace-fs="1"
                onClick={() => {
                  const n = store.findReplaceStyle('fontSize', fsFrom, fsTo, scope);
                  setMsg(n ? `已替换 ${n} 处字号` : '没有命中任何字号');
                }}
              >
                换字号
              </button>
              <span>圆角</span>
              <input className="inp" data-tidy-radfrom="1" placeholder="2" value={radFrom} onChange={(e) => setRadFrom(e.target.value)} style={{ width: 60 }} />
              <input className="inp" data-tidy-radto="1" placeholder="8" value={radTo} onChange={(e) => setRadTo(e.target.value)} style={{ width: 60 }} />
              <button
                type="button"
                className="btn btn-sm"
                data-tidy-replace-radius="1"
                onClick={() => {
                  const n = store.findReplaceStyle('radius', radFrom, radTo, scope);
                  setMsg(n ? `已替换 ${n} 处圆角` : '没有命中任何圆角');
                }}
              >
                换圆角
              </button>
            </div>
            <div style={noteStyle}>
              文案按子串匹配（包含即替换）；色值支持 #RRGGBB；所有改动一次事务可撤销。
            </div>
          </div>

          {/* R15 悬空引用 */}
          <div style={secStyle} data-tidy-dangling="1">
            <div style={headStyle}>
              <b>悬空引用</b>
              <span style={{ ...noteStyle, color: dangling.length ? '#D92D20' : '#0F9D67' }}>
                {dangling.length ? `${dangling.length} 处` : '没有'}
              </span>
              {dangling.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  data-tidy-prune="1"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => {
                    const r = store.pruneDangling();
                    setMsg(`已清理悬空引用：删掉 ${r.links} 条连线、${r.steps} 个后续步骤`);
                  }}
                >
                  清理全部悬空引用
                </button>
              )}
            </div>
            {dangling.length > 0 ? (
              <div style={{ fontSize: 12, color: '#4B5563' }}>
                {dangling.slice(0, 8).map((d, i) => (
                  <div key={`${d.linkId}-${d.step}-${i}`}>
                    <code>{d.linkId}</code> · {d.sourceName} · {d.step === 0 ? '主动作' : `第 ${d.step} 步`}{' '}
                    {d.action} → 目标 <code>{d.targetId || '（空）'}</code> 已不存在
                  </div>
                ))}
                {dangling.length > 8 && <div style={noteStyle}>还有 {dangling.length - 8} 处…</div>}
              </div>
            ) : (
              <div style={noteStyle}>连线的主动作与后续步骤都指向存在的节点 / 帧。</div>
            )}
          </div>

          {/* R11 母版 */}
          <div style={secStyle} data-tidy-masters="1">
            <div style={headStyle}>
              <b>母版与实例</b>
              <span style={noteStyle}>
                母版 {masters.length}（其中控件 / 表格 / 面板等块 {blockMasters.length}）· 实例 {instances.length}
              </span>
              {blockMasters.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-tidy-clear-block-masters="1"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => {
                    const n = store.clearMasterFlags(true);
                    setMsg(`已清掉 ${n} 个块级母版标（控件 / 表格 / 列表 / 面板 / 浮窗）`);
                  }}
                >
                  清理块级母版标（{blockMasters.length}）
                </button>
              )}
              {masters.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-tidy-clear-all-masters="1"
                  style={{ marginLeft: blockMasters.length ? 6 : 'auto' }}
                  onClick={() => {
                    const n = store.clearMasterFlags(false);
                    setMsg(`已清掉 ${n} 个母版标（全部 isComponent）`);
                  }}
                >
                  清理全部母版标（{masters.length}）
                </button>
              )}
            </div>
            <div style={noteStyle}>
              控件、表格、列表、面板、浮窗本身就是组件，再打 isComponent 只会把「组件面板 / 样式面板」灌满。
            </div>
          </div>

          {/* R14 重名 */}
          <div style={secStyle} data-tidy-dups="1">
            <div style={headStyle}>
              <b>重名图层（同级同名）</b>
              <span style={{ ...noteStyle, color: dups.length ? '#B45309' : '#0F9D67' }}>
                {dups.length ? `${dups.length} 组 · 涉及 ${dups.reduce((s, g) => s + g.ids.length, 0)} 层` : '没有'}
              </span>
              {dups.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-tidy-number="1"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => {
                    const n = store.autoNumberDuplicates();
                    setMsg(`已编号 ${n} 个重名图层（按次序改为「名字 1 / 名字 2 …」）`);
                  }}
                >
                  一键编号
                </button>
              )}
            </div>
            {dups.length > 0 ? (
              <div style={{ fontSize: 12, color: '#4B5563' }}>
                {dups.slice(0, 8).map((g) => (
                  <div key={`${g.parentId}-${g.name}`}>
                    <b>{g.name}</b> × {g.ids.length} <span style={noteStyle}>（在「{g.parentName || '画板'}」下）</span>
                  </div>
                ))}
                {dups.length > 8 && <div style={noteStyle}>还有 {dups.length - 8} 组…</div>}
              </div>
            ) : (
              <div style={noteStyle}>同级没有重名：智能动画与脚本按名字定位不会撞车。</div>
            )}
          </div>

          {/* R16 样式审计 */}
          <div style={secStyle} data-tidy-colors="1">
            <div style={headStyle}>
              <b>样式审计 · 近似色</b>
              <span style={noteStyle}>
                用到 {colorUsage.length} 个色值 · {clusters.length} 组近似
              </span>
            </div>
            {clusters.length ? (
              clusters.slice(0, 6).map((c) => (
                <div
                  key={c.suggest}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '3px 0' }}
                >
                  {c.colors.map((x) => (
                    <span key={x.hex} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <i
                        style={{
                          display: 'inline-block',
                          width: 12,
                          height: 12,
                          borderRadius: 3,
                          background: x.hex,
                          border: '1px solid #D5DCE8',
                        }}
                      />
                      <code>{x.hex}</code>
                      <span style={noteStyle}>×{x.count}</span>
                    </span>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-tidy-merge={c.suggest}
                    style={{ marginLeft: 'auto' }}
                    title="只合并这一组的其余颜色到用得最多的那个"
                    onClick={() => {
                      const others = c.colors.filter((x) => x.hex !== c.suggest).map((x) => x.hex);
                      const n = others.length ? store.mergeDocColor(others, c.suggest) : 0;
                      setMsg(`已把 ${n} 处近似色合并到 ${c.suggest}`);
                    }}
                  >
                    并到 {c.suggest}
                  </button>
                </div>
              ))
            ) : (
              <div style={noteStyle}>没有近似色扎堆。</div>
            )}
            <div style={noteStyle}>只列建议，不会自动改文档；点右侧「并到 …」才合并。</div>
          </div>

          {/* R17 孤儿数据集 */}
          <div style={secStyle} data-tidy-orphans="1">
            <div style={headStyle}>
              <b>孤儿数据集</b>
              <span style={{ ...noteStyle, color: orphans.length ? '#B45309' : '#0F9D67' }}>
                {orphans.length ? `${orphans.length} 个没人引用` : '没有'}
              </span>
            </div>
            {orphans.length ? (
              <div style={{ fontSize: 12, color: '#4B5563' }}>
                {orphans.map((d) => (
                  <div key={d.id}>
                    <b>{d.name}</b> · {d.rows.length} 行 · {d.fields.length} 列 ·{' '}
                    <span style={noteStyle}>字段键：{d.fields.slice(0, 6).map((f) => f.key).join(' / ')}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div style={noteStyle}>每个数据集都被至少一张表格 / 列表引用。</div>
            )}
          </div>
      </div>
    </Modal>
  );
}
