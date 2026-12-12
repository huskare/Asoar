import { useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-mask" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={width ? { width } : undefined} role="dialog" aria-modal="true" aria-label={title}>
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

export function Switch({ on, onChange, disabled }: { on: boolean; onChange?: (v: boolean) => void; disabled?: boolean }): JSX.Element {
  return (
    <button
      type="button"
      className={`switch${on ? ' on' : ''}`}
      onClick={() => !disabled && onChange?.(!on)}
      aria-pressed={on}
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
