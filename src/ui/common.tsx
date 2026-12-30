import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/** 弹窗内当前可聚焦、且真实可见的元素（Tab 循环用）。 */
function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((n) => n.getClientRects().length > 0);
}

export function Modal({
  title,
  subtitle,
  icon,
  children,
  footer,
  onClose,
  width,
}: {
  title: string;
  subtitle?: string;
  icon?: IconName;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  width?: number;
}): JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // 无障碍：打开时把焦点送进弹窗，Tab 在弹窗内循环，关闭后把焦点还给触发按钮。
  // 只在挂载时建一次监听：调用方的 onClose 多是内联箭头函数，不能进依赖数组（否则每次
  // 父级重渲染都会把焦点重新抢回第一个元素）。
  useEffect(() => {
    const el = dialogRef.current;
    const prev = document.activeElement as HTMLElement | null;
    if (el && !el.contains(document.activeElement)) {
      const list = focusablesIn(el);
      const preferred =
        el.querySelector<HTMLElement>('input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])') ||
        el.querySelector<HTMLElement>('.dlg-foot .btn.primary, .btn.primary') ||
        list[0];
      (preferred || el).focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !el) return;
      const list = focusablesIn(el);
      if (list.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const idx = list.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey
        ? idx <= 0
          ? list.length - 1
          : idx - 1
        : idx === -1 || idx === list.length - 1
          ? 0
          : idx + 1;
      e.preventDefault();
      list[next].focus();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (prev && prev.isConnected && typeof prev.focus === 'function') prev.focus();
    };
  }, []);

  return (
    <div className="modal-mask" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal"
        style={width ? { width } : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="dlg-head">
          {icon && (
            <div className="dlg-icon">
              <Icon name={icon} size={20} />
            </div>
          )}
          <div>
            <div className="dlg-title">{title}</div>
            {subtitle && <div className="dlg-sub">{subtitle}</div>}
          </div>
          <button type="button" className="dlg-x" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={15} />
          </button>
        </div>
        {children}
        {footer}
      </div>
    </div>
  );
}

export function Switch({
  on,
  onChange,
  disabled,
  label,
}: {
  on: boolean;
  onChange?: (v: boolean) => void;
  disabled?: boolean;
  /** 无障碍名称：开关旁边有独立文字时可显式传进来（否则读屏只读出一个没有名字的按钮）。 */
  label?: string;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`switch${on ? ' on' : ''}`}
      onClick={() => !disabled && onChange?.(!on)}
      aria-pressed={on}
      aria-label={label}
      disabled={disabled}
    />
  );
}

export interface ToastItem {
  id: number;
  text: string;
  action?: { label: string; onClick: () => void };
}

export function useToasts(): { toasts: ToastItem[]; push: (text: string, action?: ToastItem['action']) => void } {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  useEffect(() => {
    if (toasts.length === 0) return;
    const t = window.setTimeout(() => setToasts((prev) => prev.slice(1)), 4200);
    return () => window.clearTimeout(t);
  }, [toasts]);
  const push = (text: string, action?: ToastItem['action']) => {
    setToasts((prev) => [...prev, { id: Date.now() + Math.random(), text, action }]);
  };
  return { toasts, push };
}

export function ToastStack({ toasts }: { toasts: ToastItem[] }): JSX.Element {
  return (
    <div className="toast-wrap">
      {toasts.map((t) => (
        <div className="toast" key={t.id}>
          <span className="ok-dot" />
          <span>{t.text}</span>
          {t.action && (
            <button type="button" className="btn" onClick={t.action.onClick}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
