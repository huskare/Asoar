import { Icon, type IconName } from './Icon';

/**
 * 第八轮（C 工作台）：全局图标轨。
 * 左侧 56px 贯通全高，模块切换不再靠顶栏文字，编辑器与工作区共用同一条轨。
 */
export type RailKey = 'files' | 'layers' | 'components' | 'data' | 'star';

const ITEMS: Array<{ key: RailKey; icon: IconName; label: string; editorOnly?: boolean }> = [
  { key: 'files', icon: 'grid', label: '文件（工作区）' },
  { key: 'layers', icon: 'layers', label: '图层', editorOnly: true },
  { key: 'components', icon: 'group', label: '组件', editorOnly: true },
  { key: 'data', icon: 'folder', label: '数据', editorOnly: true },
  { key: 'star', icon: 'star', label: '收藏（P1）', editorOnly: true },
];

export function Rail({
  active,
  onPick,
  editorOpen,
}: {
  active: RailKey;
  onPick: (key: RailKey) => void;
  editorOpen: boolean;
}): JSX.Element {
  return (
    <nav className="rail" aria-label="模块">
      <div className="rail-logo" title="Asoar">
        A
      </div>
      {ITEMS.map((it) => {
        const disabled = !!it.editorOnly && !editorOpen;
        return (
          <button
            key={it.key}
            type="button"
            className={`rail-btn${active === it.key ? ' on' : ''}`}
            data-rail={it.key}
            title={disabled ? `${it.label} · 打开原型后可用` : it.label}
            aria-pressed={active === it.key}
            disabled={disabled}
            onClick={() => onPick(it.key)}
          >
            <Icon name={it.icon} size={17} />
          </button>
        );
      })}
      <div className="rail-sep" />
      <div className="rail-foot" />
      <button type="button" className="rail-btn" data-rail="settings" title="设置（P1）" disabled>
        <Icon name="settings" size={16} />
      </button>
      <div className="rail-user" title="本地用户">
        李
      </div>
    </nav>
  );
}
