/**
 * 浮窗（Float）的纯函数口径。
 *
 * 浮窗在文档里仍然是普通 group 子树，这里只集中三件事：
 * 1. 默认值——所有字段都有缺省，旧文档没有 float 字段也无需迁移；
 * 2. 合并规则——op / 右栏改属性时先归一再写回，避免半截配置；
 * 3. 层级换算——topmost 与 zIndex 的唯一计算口，导出与门禁共用。
 */
import type { FloatSpec, NodeId, SceneNode } from './types';

export const FLOAT_TOPMOST_Z = 9999;

/** 完整默认值；exclusiveGroup / closeButtonId 用空串表示“未设置”。 */
export const DEFAULT_FLOAT_SPEC: Required<FloatSpec> = {
  defaultOpen: false,
  placement: 'center',
  offset: { x: 0, y: 0 },
  mask: true,
  maskColor: '#141A26',
  maskOpacity: 0.45,
  closeOnMask: true,
  closeOnEsc: true,
  zIndex: 1000,
  topmost: false,
  animation: 'scale',
  duration: 240,
  lockScroll: true,
  exclusiveGroup: '',
  closeButtonId: '',
};

/** 把任意部分配置补成完整 FloatSpec（offset 单独深合并，避免丢 x/y 之一）。 */
export function resolveFloatSpec(patch?: FloatSpec | null, base?: FloatSpec | null): Required<FloatSpec> {
  const src = { ...DEFAULT_FLOAT_SPEC, ...(base ?? {}), ...(patch ?? {}) };
  const off = patch?.offset ?? base?.offset ?? DEFAULT_FLOAT_SPEC.offset;
  return {
    ...src,
    offset: { x: off.x ?? 0, y: off.y ?? 0 },
    maskOpacity: Math.max(0, Math.min(1, Number(src.maskOpacity) || 0)),
    zIndex: Math.max(1, Math.min(9998, Math.round(Number(src.zIndex) || 1000))),
    duration: Math.max(0, Math.min(2000, Math.round(Number(src.duration) || 0))),
  };
}

/** 节点是否为浮窗根（只看声明，不要求子树结构）。 */
export function isFloat(node?: SceneNode | null): boolean {
  return !!node && !!node.float;
}

/** 文档里的全部浮窗根，按层级从低到高排序（导出与诊断共用）。 */
export function floatNodes(doc?: { nodes: Record<NodeId, SceneNode> }): SceneNode[] {
  if (!doc) return [];
  return Object.values(doc.nodes)
    .filter((n) => isFloat(n))
    .sort((a, b) => floatZ(a.float!) - floatZ(b.float!));
}

/** 浮窗最终层级：置顶统一抬到 9999，否则用 zIndex（遮罩用 zIndex-1）。 */
export function floatZ(spec: FloatSpec): number {
  const s = resolveFloatSpec(spec);
  return s.topmost ? FLOAT_TOPMOST_Z : s.zIndex;
}

/** 遮罩层级；置顶时贴在浮窗下面一层，仍然盖住普通 toast。 */
export function floatMaskZ(spec: FloatSpec): number {
  return Math.max(1, floatZ(spec) - 1);
}
