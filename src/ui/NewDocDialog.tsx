import { useState } from 'react';
import type { TemplateKind } from '../model/types';
import { Modal } from './common';
import { Icon, type IconName } from './Icon';

const TEMPLATES: Array<{
  kind: TemplateKind;
  title: string;
  desc: string;
  icon: IconName;
  tone: string;
  disabled?: boolean;
}> = [
  {
    kind: 'mobile',
    title: '移动端 App',
    desc: '390×844 · 3 帧 · 含持仓总览 / 收益趋势 / 交易确认',
    icon: 'device',
    tone: 'ic-mob',
  },
  {
    kind: 'page',
    title: '网页页面',
    desc: '无限宽高 · 铺满浏览器 · 内容居中或左对齐',
    icon: 'desktop',
    tone: 'ic-pc',
  },
  {
    kind: 'web',
    title: 'Web 后台',
    desc: '1440×1024 · 侧边栏 + 卡片骨架，适合中后台原型',
    icon: 'browser',
    tone: 'ic-web',
  },
  {
    kind: 'blank',
    title: '空白画布',
    desc: '390×844 空白画板，用帧工具自由加帧',
    icon: 'plus',
    tone: 'ic-blank',
  },
  {
    kind: 'blank',
    title: '团队模板',
    desc: '共享模板、变量与模板市场（P1）',
    icon: 'star',
    tone: 'ic-pc',
    disabled: true,
  },
];

export function NewDocDialog({
  initial,
  onClose,
  onCreate,
}: {
  initial: TemplateKind;
  onClose: () => void;
  onCreate: (name: string, template: TemplateKind) => void;
}): JSX.Element {
  const [template, setTemplate] = useState<TemplateKind>(initial);
  const [name, setName] = useState('');

  const create = () => onCreate(name.trim() || '未命名原型', template);

  return (
    <Modal
      title="新建原型"
      subtitle="选择模板后即可开始；移动端模板预置 3 帧与连线。「网页页面」是无限画布，导出后铺满浏览器、随内容延伸。"
      icon="plus"
      onClose={onClose}
      width={560}
      footer={
        <div className="dlg-foot">
          <div className="size-est">
            存放位置：<b>本机（localStorage）</b>
            <br />
            导出后可断网双击打开
          </div>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn primary" onClick={create}>
            <Icon name="plus" size={14} /> 创建原型
          </button>
        </div>
      }
    >
      <div className="dlg-body">
        <div className="sec">
          <div className="sec-t">
            <span className="step">1</span>选择模板
          </div>
          <div className="tpl-grid">
            {TEMPLATES.map((t, i) => (
              <button
                key={`${t.title}-${i}`}
                type="button"
                className={`tpl-card${template === t.kind && !t.disabled ? ' on' : ''}`}
                disabled={t.disabled}
                onClick={() => setTemplate(t.kind)}
              >
                <span className={`tpl-ic ${t.tone}`}>
                  <Icon name={t.icon} size={17} />
                </span>
                <span>
                  <b>
                    {t.title} {t.disabled && <span className="badge p1">P1</span>}
                  </b>
                  <small>{t.desc}</small>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="sec" style={{ marginBottom: 0 }}>
          <div className="sec-t">
            <span className="step">2</span>文件名称
          </div>
          <div className="newdoc-row">
            <div className="field">
              <input
                className="inp text"
                autoFocus
                value={name}
                placeholder="未命名原型"
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') create();
                }}
              />
            </div>
            <span className="size-est" style={{ paddingBottom: 6 }}>
              可随时在顶栏重命名
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
}
