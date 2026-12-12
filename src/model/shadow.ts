import type { ShadowSpec, ShadowValue } from './types';

/**
 * 投影档位 → 具体参数（A3）。
 *
 * 之前只有 'sm' | 'md' | 'lg' 三个字面量，渲染器里硬编码了三组数字，右栏也就没法逐节点调参数。
 * 现在把「档位」解释成同一套结构，渲染与导出都从这里取值：
 * - 旧文档里的字符串照常工作（不需要迁移）；
 * - 用户一改参数，节点上就落成 ShadowSpec，档位只作为快捷入口。
 */
export const SHADOW_PRESETS: Record<'sm' | 'md' | 'lg', ShadowSpec> = {
  sm: { x: 0, y: 2, blur: 8, color: '#141E3C14' },
  md: { x: 0, y: 6, blur: 20, color: '#141E3C24' },
  lg: { x: 0, y: 16, blur: 40, color: '#141E3C3D' },
};

export const SHADOW_NONE: ShadowSpec = { x: 0, y: 0, blur: 0, color: '#141E3C00' };

/** 任意投影值 → 可编辑参数。 */
export function shadowSpecOf(value: ShadowValue | null | undefined): ShadowSpec {
  if (!value || value === 'none') return SHADOW_NONE;
  if (typeof value === 'string') return SHADOW_PRESETS[value] ?? SHADOW_NONE;
  return value;
}

/** 当前投影是否等价于某个档位（用于右栏高亮预设）。 */
export function shadowKindOf(value: ShadowValue | null | undefined): 'none' | 'sm' | 'md' | 'lg' | 'custom' {
  if (!value || value === 'none') return 'none';
  if (typeof value === 'string') return value;
  const cur = value;
  const hit = (Object.keys(SHADOW_PRESETS) as Array<'sm' | 'md' | 'lg'>).find((k) => {
    const p = SHADOW_PRESETS[k];
    return p.x === cur.x && p.y === cur.y && p.blur === cur.blur && p.color.toUpperCase() === cur.color.toUpperCase();
  });
  return hit ?? 'custom';
}

/** 导出用 CSS 值；与编辑器同一份参数，保证「预览 = 导出」。 */
export function shadowToCss(value: ShadowValue | null | undefined): string {
  const spec = shadowSpecOf(value);
  if (spec.blur <= 0 && spec.x === 0 && spec.y === 0) return 'none';
  return `${spec.x}px ${spec.y}px ${spec.blur}px ${spec.color}`;
}
