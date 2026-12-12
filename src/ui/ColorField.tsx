import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import { resolveTokens } from '../model/styles';
import type { NodeId } from '../model/types';

/**
 * 颜色控件（A3）。
 *
 * 之前只有一个 <input type="color"> + hex 输入框：系统取色器记不住上一次用的颜色，
 * 也看不到文档里已经在用的色。这里换成带弹层的色板：
 *   令牌色 → 最近使用 → 文档现用色 → 自定义 hex / 透明度 / 吸管。
 * 透明度直接用 #RRGGBBAA 表达，渲染器与导出都能解析，不需要给节点再加字段。
 */

const RECENT_KEY = 'asoar.recentColors.v1';
const MAX_RECENT = 8;
const MAX_DOC = 18;

function norm(hex: string): string {
  let s = (hex || '').trim().replace('#', '').toUpperCase();
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  if (s.length === 6) s += 'FF';
  return '#' + s.slice(0, 8);
}

function split(hex: string): { rgb: string; alpha: number } {
  const s = norm(hex).slice(1);
  return { rgb: '#' + s.slice(0, 6), alpha: Math.round((parseInt(s.slice(6, 8), 16) || 0) / 2.55) };
}

function merge(rgb: string, alpha: number): string {
  const a = Math.max(0, Math.min(100, Math.round(alpha)));
  if (a >= 100) return rgb.toUpperCase();
  return (rgb + Math.round(a * 2.55).toString(16).padStart(2, '0')).toUpperCase();
}

function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    return Array.isArray(list) ? list.filter((c) => typeof c === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function pushRecent(color: string): string[] {
  const hex = norm(color);
  const next = [hex, ...readRecent().filter((c) => norm(c) !== hex)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* 隐私模式下写不进就算了，不影响取色 */
  }
  return next;
}

/** 扫描当前文档里真正用到的颜色，按出现次数排序。 */
function docColors(store: EditorStore): string[] {
  const count = new Map<string, number>();
  const add = (v: unknown) => {
    if (typeof v !== 'string' || !/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v.trim())) return;
    const hex = norm(v);
    count.set(hex, (count.get(hex) ?? 0) + 1);
  };
  for (const id of Object.keys(store.doc.nodes) as NodeId[]) {
    const n = store.doc.nodes[id];
    if (!n) continue;
    if (typeof n.fill === 'string') add(n.fill);
    else if (n.fill && typeof n.fill === 'object') {
      add(n.fill.from);
      add(n.fill.to);
    }
    if (n.stroke) add(n.stroke.color);
    if (n.text) add(n.text.color);
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([hex]) => hex)
    .slice(0, MAX_DOC);
}

function Swatch({
  color,
  active,
  title,
  onClick,
}: {
  color: string;
  active?: boolean;
  title?: string;
  onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`cf-sw${active ? ' on' : ''}`}
      title={title ?? color}
      data-color={norm(color)}
      onClick={onClick}
      style={{ background: color }}
    />
  );
}

export function ColorField({
  store,
  color,
  disabled,
  onLive,
  onCommit,
}: {
  store: EditorStore;
  color: string;
  disabled?: boolean;
  /** 实时值（拖动透明度、取色时连续触发）。 */
  onLive: (v: string) => void;
  /** 一次编辑结束（用于撤销合并），可选。 */
  onCommit?: (v: string) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState((color || '').toUpperCase());
  const [recent, setRecent] = useState<string[]>([]);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const anchorRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const current = norm(color);
  const { rgb, alpha } = split(current);

  useEffect(() => setHex(current), [current]);

  useEffect(() => {
    if (!open) return;
    setRecent(readRecent());
    const r = anchorRef.current?.getBoundingClientRect();
    if (r) {
      const W = 236;
      const H = 344;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - W - 8));
      const top = r.bottom + 8 + H > window.innerHeight ? Math.max(8, r.top - H - 8) : r.bottom + 8;
      setPos({ left, top });
    }
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || anchorRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const tokens = useMemo(
    () => (open ? resolveTokens(store.doc).filter((t) => t.kind === 'color') : []),
    [open, store, store.doc],
  );
  const used = useMemo(() => (open ? docColors(store) : []), [open, store, store.doc]);

  const pick = (v: string) => {
    if (disabled) return;
    onLive(norm(v));
    setRecent(pushRecent(v));
  };

  const commitHex = () => {
    if (!/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hex.trim())) {
      setHex(current);
      return;
    }
    pick(hex);
    onCommit?.(norm(hex));
  };

  const setAlpha = (a: number) => {
    const next = merge(rgb, a);
    onLive(next);
    if (a >= 100) setRecent(pushRecent(next));
  };

  const eyedropper = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;

  return (
    <div className="chip-row" ref={anchorRef}>
      <button
        type="button"
        className="color-chip"
        data-color-trigger="1"
        disabled={disabled}
        title="打开色板"
        onClick={() => setOpen((v) => !v)}
        style={{ background: color }}
        aria-label="选择颜色"
      />
      <input
        className="inp"
        value={hex}
        disabled={disabled}
        onChange={(e) => setHex(e.target.value)}
        onBlur={commitHex}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      {open && (
        <div className="cf-pop" ref={popRef} style={{ left: pos.left, top: pos.top }} data-color-pop="1">
          <div className="cf-head">
            <span>颜色</span>
            <b>{current}</b>
          </div>

          <div className="cf-sec">令牌色</div>
          <div className="cf-grid">
            {tokens.map((t) => (
              <Swatch
                key={t.id}
                color={String(t.value)}
                title={`${t.name} · ${t.value}`}
                active={norm(String(t.value)) === current}
                onClick={() => pick(String(t.value))}
              />
            ))}
          </div>

          {recent.length > 0 && (
            <>
              <div className="cf-sec">最近使用</div>
              <div className="cf-grid">
                {recent.map((c) => (
                  <Swatch key={c} color={c} active={norm(c) === current} onClick={() => pick(c)} />
                ))}
              </div>
            </>
          )}

          {used.length > 0 && (
            <>
              <div className="cf-sec">文档在用</div>
              <div className="cf-grid cf-grid-doc">
                {used.map((c) => (
                  <Swatch key={c} color={c} active={norm(c) === current} onClick={() => pick(c)} />
                ))}
              </div>
            </>
          )}

          <div className="cf-alpha">
            <span>透明度</span>
            <input
              type="range"
              min={0}
              max={100}
              value={alpha}
              data-color-alpha="1"
              onChange={(e) => setAlpha(Number(e.target.value))}
              onPointerUp={() => onCommit?.(norm(merge(rgb, alpha)))}
            />
            <b>{alpha}%</b>
          </div>

          <div className="cf-foot">
            <label className="cf-hex">
              <span>HEX</span>
              <input
                value={hex}
                disabled={disabled}
                onChange={(e) => setHex(e.target.value)}
                onBlur={commitHex}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
              />
            </label>
            {eyedropper && (
              <button
                type="button"
                className="cf-eye"
                title="从屏幕取色"
                onClick={async () => {
                  try {
                    const res = await new eyedropper().open();
                    if (res?.sRGBHex) {
                      pick(res.sRGBHex);
                      onCommit?.(norm(res.sRGBHex));
                    }
                  } catch {
                    /* 用户取消取色 */
                  }
                }}
              >
                吸管
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
