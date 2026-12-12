import type { CSSProperties } from 'react';
import { PATHS, type IconName } from './icons';

export type { IconName };

/**
 * 全局图标线宽。Tabler 是 24×24 网格、默认 2；Asoar 视觉上统一取 1.8。
 * 只在这里改，不要在调用处各写各的。
 */
export const ICON_STROKE = 1.8;

/**
 * 内联图标（Tabler Icons v3.49.0 / MIT，24 网格）。
 *
 * 几何全部由 tools/gen-icons.mjs 从 tools/tabler-icons/outline 的官方 SVG 生成，
 * 见 src/ui/icons.ts —— 本文件只负责渲染，不再手写 path。
 */
export function Icon({
  name,
  size = 16,
  style,
  className,
}: {
  name: IconName;
  size?: number;
  style?: CSSProperties;
  className?: string;
}): JSX.Element {
  const paths = PATHS[name] as readonly string[] | undefined;

  // 兜底：运行时若拿到未注册的名字（如后端/文档数据里拼错），renders 空白很难查，
  // 开发态直接告警。
  if (!paths && import.meta.env.DEV) {
    console.warn(`[Icon] 未注册的图标名："${String(name)}"，已渲染为空图标。`);
  }

  return (
    <svg
      className={`icon ${className ?? ''}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      aria-hidden="true"
    >
      {(paths ?? []).map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
