import { Icon, type IconName } from './Icon';

/**
 * 第八轮（C 工作台）：全局图标轨。
 * 左侧 56px 贯通全高，模块切换不再靠顶栏文字，编辑器与工作区共用同一条轨。
 */
export type RailKey = 'files' | 'layers' | 'components' | 'data' | 'star';

const ITEMS: Array<{ key: RailKey; icon: IconName; label: string; editorOnly?: boolean; planned?: boolean }> = [
  { key: 'files', icon: 'grid', label: '文件（工作区）' },
  { key: 'layers', icon: 'layers', label: '图层', editorOnly: true },
  { key: 'components', icon: 'group', label: '组件', editorOnly: true },
  { key: 'data', icon: 'folder', label: '数据', editorOnly: true },
  // 收藏中心尚未实现：直接标成不可用（规划中），不再做成点了只弹一句提示的“死按钮”。
  { key: 'star', icon: 'star', label: '收藏', planned: true },
];

export function Rail({
  active,
  onPick,
  editorOpen,
  onSettings,
  userName,
}: {
  active: RailKey;
  onPick: (key: RailKey) => void;
  editorOpen: boolean;
  onSettings?: () => void;
  /** 当前设置里的显示称呼（右下角头像取首字）。 */
  userName?: string;
}): JSX.Element {
  const initial = (userName ?? '').trim().slice(0, 1) || '李';
  return (
    <nav className="rail" aria-label="模块">
      <div className="rail-logo" title="Asoar">
        A
      </div>
      {ITEMS.map((it) => {
        const disabled = !!it.planned || (!!it.editorOnly && !editorOpen);
        const title = it.planned
          ? `${it.label} · 规划中（P1）`
          : disabled
            ? `${it.label} · 打开原型后可用`
            : it.label;
        return (
          <button
            key={it.key}
            type="button"
            className={`rail-btn${active === it.key ? ' on' : ''}`}
            data-rail={it.key}
            title={title}
            aria-label={title}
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
      <button
        type="button"
        className="rail-btn"
        data-rail="settings"
        title={onSettings ? '设置' : '设置 · 打开首页后可用'}
        aria-label="设置"
        disabled={!onSettings}
        onClick={onSettings}
      >
        <Icon name="settings" size={16} />
      </button>
      <div className="rail-user" title={userName ? `本地用户 · ${userName}` : '本地用户'} aria-label={`本地用户 ${initial}`}>
        {initial}
      </div>
    </nav>
  );
}
