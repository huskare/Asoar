import type { FillValue } from '../model/types';
import { shadowToCss } from '../model/shadow';

/**
 * 编辑器叠加层与导出 HTML 共用同一套样式映射，
 * 这是“预览 = 导出”承诺的落点：只要两处都调用这里，视觉就不会分叉。
 */

export const SHADOW_CSS: Record<string, string> = {
  none: 'none',
  sm: '0 2px 10px rgba(20,30,60,.06)',
  md: '0 8px 24px rgba(20,30,60,.14)',
  lg: '0 24px 60px rgba(20,30,60,.25)',
};

export function fillToCss(fill: FillValue): string {
  if (!fill) return 'transparent';
  if (typeof fill === 'string') return fill;
  return `linear-gradient(${fill.angle}deg, ${fill.from}, ${fill.to})`;
}

/** 节点相对帧的定位样式；尺寸与编辑器、导出一致。 */
export function nodeStyle(n: {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill: FillValue;
  stroke: { color: string; width: number } | null;
  radius: number;
  shadow: keyof typeof SHADOW_CSS | string | { x: number; y: number; blur: number; color: string };
  opacity: number;
}, frameX: number, frameY: number): Record<string, string | number> {
  const style: Record<string, string | number> = {
    position: 'absolute',
    left: n.x - frameX,
    top: n.y - frameY,
    width: n.w,
    height: n.h,
    opacity: String(n.opacity),
  };
  if (n.type === 'rect' || n.type === 'ellipse' || n.type === 'frame') {
    style.background = fillToCss(n.fill);
  }
  // 圆形必须无条件 50%：早期写成“只有 radius>0 才圆角”，导致 radius=0 的椭圆
  // 在导出 HTML 里变成方块（单选点、开关滑块、头像、图表圆点全部踩中）。
  if (n.type === 'ellipse') style.borderRadius = '50%';
  else if (n.radius > 0) style.borderRadius = n.radius;
  // 只给矩形/椭圆/帧画描边；折线的描边已经写在 polyline 的 stroke 上，
  // 若再套 box-shadow 会在图表外面多出一个方框（导出原型里出现过）。
  if (n.stroke && (n.type === 'rect' || n.type === 'ellipse' || n.type === 'frame')) {
    style.boxShadow = `inset 0 0 0 ${n.stroke.width}px ${n.stroke.color}`;
  }
  if (n.shadow && n.shadow !== 'none') {
    // A3：自定义参数与档位都走 shadowToCss，导出与画布同一套口径。
    const extra = typeof n.shadow === 'object' ? shadowToCss(n.shadow) : SHADOW_CSS[n.shadow] ?? 'none';
    if (extra !== 'none') style.boxShadow = style.boxShadow ? `${style.boxShadow}, ${extra}` : extra;
  }
  return style;
}

/** 对象 → 内联 CSS 文本（导出 HTML 用）。 */
export function cssText(style: Record<string, string | number>): string {
  const UNITLESS = new Set(['opacity', 'zIndex', 'fontWeight', 'lineHeight', 'flex', 'order', 'scale']);
  return Object.entries(style)
    .map(([key, value]) => {
      const prop = key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      const withUnit = typeof value === 'number' && !UNITLESS.has(key);
      return `${prop}:${typeof value === 'number' ? `${value}${withUnit ? 'px' : ''}` : value}`;
    })
    .join(';');
}
