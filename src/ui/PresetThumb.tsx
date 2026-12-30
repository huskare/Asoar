import type { FillValue } from '../model/types';
import type { PresetComponent } from '../model/presets';

/**
 * 预设组件缩略图（A1）。
 *
 * 为什么不用 CanvasKit 离屏渲染：
 * 1. 画布渲染器需要异步初始化 + 一块 surface，40 张缩略图会让面板首次打开付出明显等待；
 * 2. 预设的 Spec 结构极简（rect / ellipse / line / text + 填充描边圆角），
 *    用 DOM 按同一组字段画出来，视觉上与画布足够接近，且滚动时是浏览器原生合成。
 * 这里刻意只读 Spec、不读文档，避免面板和画布互相触发重渲染。
 */

function fillCss(fill: FillValue | undefined): string {
  if (!fill) return 'transparent';
  if (typeof fill === 'string') return fill;
  return `linear-gradient(${fill.angle}deg, ${fill.from}, ${fill.to})`;
}

function ScaledSpec({ spec, scale }: { spec: PresetComponent['root']; scale: number }): JSX.Element | null {
  // 预设里标了 visible:false 的层（如行内输入框的下拉箭头）缩略图也不画，和画布一致。
  if (spec.visible === false) return null;
  const { type, x, y, w, h } = spec;
  const base: React.CSSProperties = {
    position: 'absolute',
    left: x * scale,
    top: y * scale,
    width: Math.max(1, w * scale),
    height: Math.max(1, h * scale),
  };
  const radius = (spec.radius ?? 0) * scale;

  const shadow =
    spec.shadow && spec.shadow !== 'none'
      ? spec.shadow === 'sm'
        ? '0 1px 3px rgba(20,30,60,.10)'
        : spec.shadow === 'md'
          ? '0 3px 8px rgba(20,30,60,.14)'
          : '0 6px 14px rgba(20,30,60,.18)'
      : null;

  let body: JSX.Element | null = null;
  if (type === 'text') {
    const t = spec.text;
    body = (
      <span
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          color: t?.color ?? '#141A26',
          fontSize: Math.max(3, (t?.size ?? 12) * scale),
          fontWeight: t?.weight ?? 400,
          lineHeight: t?.lineHeight ?? 1.35,
          letterSpacing: (t?.letterSpacing ?? 0) * scale,
          textAlign: t?.align ?? 'left',
          whiteSpace: 'nowrap',
        }}
      >
        {t?.content ?? ''}
      </span>
    );
  } else if (type === 'line' && spec.points?.length) {
    const pts = spec.points;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      minX = Math.min(minX, pts[i]);
      minY = Math.min(minY, pts[i + 1]);
      maxX = Math.max(maxX, pts[i]);
      maxY = Math.max(maxY, pts[i + 1]);
    }
    const vw = Math.max(1, maxX - minX);
    const vh = Math.max(1, maxY - minY);
    body = (
      <svg
        width={base.width as number}
        height={base.height as number}
        viewBox={`${minX - 0.5} ${minY - 0.5} ${vw + 1} ${vh + 1}`}
        preserveAspectRatio="none"
        style={{ display: 'block', overflow: 'visible' }}
      >
        <polyline
          points={pts.reduce<string[]>((acc, v, i) => {
            if (i % 2 === 0) acc.push(`${v},${pts[i + 1]}`);
            return acc;
          }, []).join(' ')}
          fill="none"
          stroke={spec.stroke?.color ?? '#141A26'}
          strokeWidth={Math.max(0.6, (spec.stroke?.width ?? 1) * scale)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <div
      style={{
        ...base,
        opacity: spec.opacity ?? 1,
        background: type === 'line' ? 'transparent' : fillCss(spec.fill),
        borderRadius: type === 'ellipse' ? '50%' : radius,
        border: spec.stroke && type !== 'line' ? `${Math.max(0.5, spec.stroke.width * scale)}px solid ${spec.stroke.color}` : undefined,
        boxShadow: shadow ?? undefined,
      }}
    >
      {body}
      {spec.children?.map((c, i) => <ScaledSpec key={i} spec={c} scale={scale} />)}
    </div>
  );
}

/** 固定画框宽高，内部按等比缩放，保证各预设缩略图尺寸一致、不抖动。 */
export function PresetThumb({ preset, width = 96, height = 56 }: { preset: PresetComponent; width?: number; height?: number }): JSX.Element {
  const scale = Math.min(width / Math.max(1, preset.w), height / Math.max(1, preset.h));
  const w = Math.max(1, preset.w * scale);
  const h = Math.max(1, preset.h * scale);
  return (
    <div className="preset-thumb" style={{ width, height }} aria-hidden="true">
      <div className="preset-thumb-stage" style={{ width: w, height: h }}>
        <ScaledSpec spec={preset.root} scale={scale} />
      </div>
    </div>
  );
}
