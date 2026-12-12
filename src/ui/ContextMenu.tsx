import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * 自绘右键菜单（S4）。
 *
 * 三个约束决定了它不是系统菜单：
 * 1. 零外链/零原生依赖：Electron 里走系统菜单会分叉 macOS 与 Windows 的样式；
 * 2. 需要显示快捷键与禁用态，且与 store 的命令一一对应，方便门禁断言；
 * 3. 位置要按窗口边界收敛——贴右边右键时菜单不能跑到窗口外。
 */
export interface MenuItem {
  /** 分隔线用 '---' 表示；其余为可点项。 */
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect?: () => void;
}

export const SEP: MenuItem = { label: '---' };

export function ContextMenu({
  x,
  y,
  items,
  onClose,
  testId,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
  testId?: string;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  // 先按点击位置渲染，再依据实际尺寸收进窗口内（比预估宽高可靠）。
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    const nx = Math.min(Math.max(pad, x), Math.max(pad, window.innerWidth - r.width - pad));
    const ny = Math.min(Math.max(pad, y), Math.max(pad, window.innerHeight - r.height - pad));
    setPos({ x: nx, y: ny });
  }, [x, y, items]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const close = () => onClose();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="ctx-menu"
      role="menu"
      data-ctx-menu={testId ?? '1'}
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
      // 菜单可能挂在画布 stage 里：不拦住 pointerdown，点菜单会先触发画布的取消选中/框选。
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {items.map((it, i) =>
        it.label === '---' ? (
          <span key={`sep-${i}`} className="ctx-sep" />
        ) : (
          <button
            key={`${it.label}-${i}`}
            type="button"
            role="menuitem"
            className={`ctx-item${it.danger ? ' danger' : ''}`}
            disabled={it.disabled}
            onClick={() => {
              it.onSelect?.();
              onClose();
            }}
          >
            <span className="ctx-label">{it.label}</span>
            {it.shortcut && <span className="ctx-key">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}
