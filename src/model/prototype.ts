/**
 * 原型交互的“能力目录”与纯函数工具（第四轮）。
 *
 * 为什么单独一层：
 * 1. 右栏面板、画布连线、导出运行时三处都要知道“有哪些触发/操作/转场”，
 *    分散写在三个文件里必然漂移；这里做成唯一真相，UI 只负责渲染。
 * 2. 旧文档（V0.1.3 及以前）里 trigger 只有 click/hover/delay，
 *    transition 只有 none/fade/slide-left/slide-right。这里集中做兼容归一，
 *    导出与画布都不必再各写一套降级逻辑，旧文件零迁移即可打开。
 */
import type {
  AsoarDoc,
  CondExpr,
  LinkCondition,
  NodeId,
  PrototypeLink,
  PrototypeStep,
  PrototypeVar,
  SceneNode,
  TransitionType,
  VarMode,
} from './types';
import { descendantsOf, frameOf } from './geometry';

/* ------------------------------ 触发 ------------------------------ */

export type PrototypeTrigger = 'click' | 'dblclick' | 'longpress' | 'hover' | 'delay' | 'drag' | 'leave' | 'down' | 'up' | 'hovering' | 'keydown' | 'load';

export interface TriggerSpec {
  id: PrototypeTrigger;
  label: string;
  /** 一句人话，右栏与报告共用同一口径。 */
  hint: string;
  /** 该触发依赖的时长（长按/延时）；悬停用它做防抖。 */
  ms?: number;
  /** 第五轮补的 P2 触发（面板里单列一组，不再灰显）。 */
  p2?: boolean;
}

export const TRIGGERS: TriggerSpec[] = [
  { id: 'click', label: '单击', hint: '按下即触发，最常用' },
  { id: 'dblclick', label: '双击', hint: '与单击共存时，单击延迟 220ms 判定' },
  { id: 'longpress', label: '长按', hint: '按住超过阈值才触发', ms: 300 },
  { id: 'hover', label: '悬停', hint: '鼠标移入即触发，带防抖', ms: 150 },
  { id: 'delay', label: '延时', hint: '进入该帧后自动触发', ms: 800 },
  { id: 'drag', label: '拖拽', hint: '按住拖动超过 6px 触发一次（阈值固定，不额外占参数）', p2: true },
  { id: 'leave', label: '鼠标移出', hint: '指针离开热区时触发', p2: true },
  { id: 'down', label: '按下', hint: '指针按下的瞬间触发（早于单击）', p2: true },
  { id: 'up', label: '松开', hint: '指针抬起时触发，不带点击语义', p2: true },
  { id: 'hovering', label: '悬停时', hint: '进入立即触发、不做防抖；变体动作在移出时复原', p2: true },
  { id: 'keydown', label: '按键按下时', hint: '全画板监听：在键盘上按下指定键时触发（Enter / Esc / a…）', p2: true },
  { id: 'load', label: '载入时', hint: '每次进入该帧立即触发一次（与“延时”的区别：不等待）', p2: true },
];

/** 第四轮的面板灰显列表在第五轮已全部落地，这里只保留分组标记。 */
export const TRIGGERS_P2 = TRIGGERS.filter((t) => t.p2);

export const triggerLabel = (t: string): string => TRIGGERS.find((x) => x.id === t)?.label ?? '单击';

/* ------------------------------ 操作 ------------------------------ */

export type PrototypeAction = 'navigate' | 'back' | 'url' | 'scroll' | 'none' | 'variant' | 'scrollin' | 'setvar' | 'setvarmode' | 'cond' | 'openmodal' | 'switchmodal' | 'closemodal' | 'setstate' | 'submit' | 'show' | 'hide' | 'toggle' | 'settext' | 'setimage' | 'transform' | 'list' | 'float.open' | 'float.close' | 'float.toggle';

export interface ActionSpec {
  id: PrototypeAction;
  label: string;
  hint: string;
  /** 第五轮补的 P2 动作：面板里单列一组。 */
  p2?: boolean;
  /** 该动作需要目标帧下拉（含弹窗帧）。 */
  needsFrame?: boolean;
}

export const ACTIONS: ActionSpec[] = [
  { id: 'navigate', label: '跳转到', hint: '切换到另一个画板', needsFrame: true },
  { id: 'back', label: '返回上一帧', hint: '回到进入当前帧之前的那一帧' },
  { id: 'url', label: '打开链接', hint: '在新窗口打开外部地址' },
  { id: 'scroll', label: '滚动到', hint: '在目标帧内滚到顶部或底部' },
  { id: 'none', label: '无', hint: '只占位、不执行动作' },
  { id: 'variant', label: '变体切换', hint: '把状态组切到另一个状态（只显示目标子层）', p2: true },
  { id: 'scrollin', label: '容器内滚动', hint: '把帧内溢出的内容滚到顶部/底部/某个元素', p2: true },
  { id: 'setvar', label: '设置变量', hint: '给原型变量赋值、取反或加一', p2: true },
  { id: 'setvarmode', label: '设置变量模式', hint: '整组切换变量取值（明暗 / 登录态这类模式）', p2: true },
  { id: 'cond', label: '条件判断', hint: '判据成立执行一个动作，否则执行另一个（都可嵌套）', p2: true, needsFrame: true },
  { id: 'openmodal', label: '打开弹窗', hint: '把某个画板作为覆盖层压在当前的帧上', p2: true, needsFrame: true },
  { id: 'switchmodal', label: '切换到弹窗', hint: '关掉当前弹窗并打开另一个，中间不闪', p2: true, needsFrame: true },
  { id: 'closemodal', label: '关闭弹窗', hint: '关掉最上面那层弹窗', p2: true },
  { id: 'setstate', label: '设置面板状态', hint: '把动态面板切到指定状态，可自动轮播', p2: true },
  { id: 'submit', label: '提交表单', hint: '校验本帧全部控件，通过后下载 JSON/CSV 或复制，可再跳结果帧', p2: true, needsFrame: true },
  /* ---------------- 第十四轮：Axure 主干动作 ---------------- */
  { id: 'show', label: '显示', hint: '把指定图层显示出来（可淡入淡出 / 滑动）', p2: true },
  { id: 'hide', label: '隐藏', hint: '把指定图层隐藏（可淡入淡出 / 滑动）', p2: true },
  { id: 'toggle', label: '切换显隐', hint: '显示的就隐藏、隐藏的就显示（可做展开/收起）', p2: true },
  { id: 'settext', label: '设置文本', hint: '把指定文本图层改成新文案，支持 {{变量}}', p2: true },
  { id: 'setimage', label: '设置图像', hint: '把指定图像图层换成另一张图（文档内 / 外链）', p2: true },
  { id: 'transform', label: '变换', hint: '移动 / 旋转 / 大小 / 透明度 / 层级，一次配齐', p2: true },
  { id: 'list', label: '列表数据集', hint: '对绑定了数据集的列表排序 / 过滤 / 翻页 / 每页条数', p2: true },
  /* ---------------- 第十六轮：浮窗 ---------------- */
  { id: 'float.open', label: '打开浮窗', hint: '把指定浮窗抬成浮层；默认隐藏的浮窗靠它出现', p2: true },
  { id: 'float.close', label: '关闭浮窗', hint: '关掉指定浮窗（或最上层浮窗）', p2: true },
  { id: 'float.toggle', label: '切换浮窗', hint: '浮窗开着就关、关着就开', p2: true },
];

export const ACTIONS_P2 = ACTIONS.filter((a) => a.p2);

export const actionLabel = (a: string): string => ACTIONS.find((x) => x.id === a)?.label ?? '跳转到';

/* ------------------------------ 转场 ------------------------------ */

export type TransitionEasing =
  | 'linear'
  | 'ease-in'
  | 'ease-out'
  | 'ease-in-out'
  | 'ease-in-back'
  | 'ease-out-back'
  | 'ease-in-out-back'
  | 'custom'
  | 'soft'
  | 'fast'
  | 'spring'
  | 'slow'
  | 'custom-spring';
export type SlideDirection = 'left' | 'right' | 'up' | 'down';

export interface EasingSpec {
  id: TransitionEasing;
  label: string;
  css: string;
  /** 第九轮 S3：这一档需要用户给控制点 / 弹簧参数。 */
  custom?: 'bezier' | 'spring';
}

/** 13 档缓动（顺序也照抄，用户扫一眼就知道该选哪个）。 */
export const EASINGS: EasingSpec[] = [
  { id: 'linear', label: '线性', css: 'linear' },
  { id: 'ease-in', label: '渐入', css: 'cubic-bezier(.32,0,.67,1)' },
  { id: 'ease-out', label: '渐出', css: 'cubic-bezier(.33,1,.68,1)' },
  { id: 'ease-in-out', label: '渐入渐出', css: 'cubic-bezier(.65,0,.35,1)' },
  { id: 'ease-in-back', label: '渐入反弹', css: 'cubic-bezier(.6,-.28,.735,.045)' },
  { id: 'ease-out-back', label: '渐出反弹', css: 'cubic-bezier(.175,.885,.32,1.275)' },
  { id: 'ease-in-out-back', label: '渐入渐出反弹', css: 'cubic-bezier(.68,-.55,.265,1.55)' },
  { id: 'custom', label: '自定义', css: 'cubic-bezier(.4,0,.2,1)', custom: 'bezier' },
  { id: 'soft', label: '柔和', css: 'cubic-bezier(.22,.61,.36,1)' },
  { id: 'fast', label: '快速', css: 'cubic-bezier(.4,0,1,1)' },
  { id: 'spring', label: '回弹', css: 'cubic-bezier(.34,1.56,.64,1)' },
  { id: 'slow', label: '缓慢', css: 'cubic-bezier(.16,1,.3,1)' },
  { id: 'custom-spring', label: '自定义弹性', css: 'cubic-bezier(.34,1.56,.64,1)', custom: 'spring' },
];

export const DEFAULT_BEZIER: [number, number, number, number] = [0.4, 0, 0.2, 1];

/**
 * 一个缓动档位最终写进 CSS 的字符串。
 * 自定义贝塞尔直接拼四个控制点；自定义弹性把刚度/阻尼折成一条近似曲线
 * （导出物是纯 CSS 动画，不想为此引入 JS 弹簧求解器）。
 */
export function easingCssOf(link: PrototypeLink): string {
  const e = (link.transition?.easing ?? 'ease-out') as TransitionEasing;
  if (e === 'custom') {
    const b = link.transition?.bezier ?? DEFAULT_BEZIER;
    return `cubic-bezier(${b.map((n) => round3(n)).join(',')})`;
  }
  if (e === 'custom-spring') {
    const sp = link.transition?.spring ?? { stiffness: 260, damping: 22 };
    return springCss(sp.stiffness, sp.damping);
  }
  return EASINGS.find((x) => x.id === e)?.css ?? EASINGS[2].css;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** 刚度/阻尼 → 一条 overshoot 随阻尼衰减的贝塞尔（够像，不追求物理精确）。 */
export function springCss(stiffness: number, damping: number): string {
  const k = Math.max(40, Math.min(600, stiffness));
  const d = Math.max(4, Math.min(60, damping));
  const overshoot = Math.max(0.02, Math.min(0.9, k / 900 - d / 90 + 0.35));
  const y2 = 1 + overshoot;
  const y1 = 1 + overshoot * 0.25;
  return `cubic-bezier(.2,${round3(y1)},.3,${round3(y2)})`;
}

export const easingCss = (id?: string): string => EASINGS.find((x) => x.id === id)?.css ?? EASINGS[2].css;

export interface TransitionSpec {
  id: TransitionType;
  label: string;
  hint: string;
}

export const TRANSITIONS: TransitionSpec[] = [
  { id: 'none', label: '即时', hint: '不做动画，直接切换' },
  { id: 'dissolve', label: '溶解', hint: '新帧淡入、旧帧留在下面' },
  { id: 'smart', label: '智能动画', hint: '同名图层跨帧插值，卡片会长成详情页' },
  { id: 'move', label: '移入', hint: '短距离位移，强调层级变化' },
  { id: 'move-out', label: '移出', hint: '当前帧短距离退场，新帧随即出现' },
  { id: 'push', label: '推移', hint: '旧帧被推走、新帧跟进' },
  { id: 'slide', label: '滑入', hint: '按方向从画板外滑进来' },
  { id: 'slide-out', label: '滑出', hint: '当前帧按方向滑出画板' },
  { id: 'fade', label: '淡入', hint: '透明度过渡，最稳' },
];

/** 旧值兼容：老文档里的 slide-left / slide-right 在面板上显示为“滑入”。 */
export const transitionLabel = (t: string): string => {
  if (t === 'slide-left' || t === 'slide-right') return '滑入';
  return TRANSITIONS.find((x) => x.id === t)?.label ?? '即时';
};

export const DIRECTIONS: Array<{ id: SlideDirection; label: string; glyph: string }> = [
  { id: 'left', label: '从右向左', glyph: '←' },
  { id: 'right', label: '从左向右', glyph: '→' },
  { id: 'up', label: '从下向上', glyph: '↑' },
  { id: 'down', label: '从上向下', glyph: '↓' },
];

/** 需要方向按钮的转场（其余转场不给方向，避免无意义参数）。 */
export const usesDirection = (t: TransitionType): boolean =>
  t === 'slide' || t === 'push' || t === 'move' || t === 'slide-out' || t === 'move-out';

/* --------------------------- 兼容归一 --------------------------- */

export interface ResolvedTransition {
  type: TransitionType;
  direction: SlideDirection;
  easing: TransitionEasing;
  duration: number;
}

/**
 * 把任意版本的 transition 归一成运行时能直接用的四项。
 * 旧值 slide-left / slide-right 映射到 slide + 方向，其余保持。
 */
export function resolveTransition(link: PrototypeLink): ResolvedTransition {
  const raw = link.transition ?? { type: 'none', duration: 260 };
  let type = raw.type as string;
  let direction: SlideDirection = (link.transition as { direction?: SlideDirection })?.direction ?? 'left';
  if (type === 'slide-left') {
    type = 'slide';
    direction = 'left';
  } else if (type === 'slide-right') {
    type = 'slide';
    direction = 'right';
  }
  const known = TRANSITIONS.some((t) => t.id === type);
  return {
    type: (known ? type : 'none') as TransitionType,
    direction,
    easing: (link.transition as { easing?: TransitionEasing })?.easing ?? 'ease-out',
    duration: Math.max(120, Math.min(800, raw.duration || 260)),
  };
}

/** 智能动画要求两帧都有稳定图层名；重名只能取第一个，这里给出统计供体检提示。 */
export function duplicateNames(doc: AsoarDoc, frameId: NodeId): string[] {
  const seen = new Map<string, number>();
  for (const n of descendantsOfLite(doc, frameId)) {
    seen.set(n.name, (seen.get(n.name) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, c]) => c > 1).map(([n]) => n);
}

function descendantsOfLite(doc: AsoarDoc, frameId: NodeId): SceneNode[] {
  const root = doc.nodes[frameId];
  if (!root) return [];
  const out: SceneNode[] = [];
  const walk = (id: NodeId): void => {
    const n = doc.nodes[id];
    if (!n) return;
    out.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(frameId);
  return out;
}

/** 触发器的生效时长（长按/延时/悬停防抖），带上下限保护。 */
export function triggerMs(link: PrototypeLink): number {
  const spec = TRIGGERS.find((t) => t.id === link.trigger);
  const fallback = spec?.ms ?? 0;
  const v = link.triggerMs ?? fallback;
  return Math.max(80, Math.min(4000, v || fallback));
}

/* --------------------------- 文案描述 --------------------------- */

/** 画布连线标签与交互清单共用的“一句人话”（含后续动作的数量）。 */
export function describeLink(doc: AsoarDoc, link: PrototypeLink): string {
  const head = describeOne(doc, link, triggerLabel(link.trigger));
  const more = link.then?.length ?? 0;
  return more ? `${head} ＋${more} 步` : head;
}

/** 单步动作的一句话（动作队列的行、体检提示共用）。 */
export function describeStep(doc: AsoarDoc, step: PrototypeStep): string {
  return describeOne(doc, step, actionLabel(step.action));
}

function describeOne(doc: AsoarDoc, link: PrototypeStep, t: string): string {
  const when = link.when?.varName ? `〔${condText(doc, link.when)}〕` : '';
  if (link.action === 'back') return `${t} · 返回上一层`;
  if (link.action === 'url') return `${t} · 打开 ${shortUrl(link.url ?? '')}`;
  if (link.action === 'scroll') return `${t} · 滚动到${link.scrollTo === 'bottom' ? '底部' : '顶部'}`;
  if (link.action === 'none') return `${t} · 无动作`;
  if (link.action === 'setvarmode') {
    const m = (doc.prototype.varModes ?? []).find((x) => x.id === link.varMode);
    return `${t} · 切到变量模式${m ? '「' + m.name + '」' : '（未选）'}`;
  }
  if (link.action === 'setvar') {
    const name = link.setvar?.name;
    if (!name) return `${t} · 设置变量（未选变量）`;
    const op = link.setvar?.op ?? 'set';
    if (op === 'toggle') return `${t} · ${name} 取反`;
    if (op === 'inc') return `${t} · ${name} +1`;
    return `${t} · ${name} = ${link.setvar?.value || '空'}`;
  }
  if (link.action === 'closemodal') return `${t} · 关闭弹窗`;
  if (link.action === 'submit') {
    const fmt = link.submit?.format ?? 'json';
    const out = fmt === 'csv' ? '下载 CSV' : fmt === 'clipboard' ? '复制 JSON' : '下载 JSON';
    return `${t} · 提交表单（${out}）${when}`;
  }
  if (link.action === 'openmodal' || link.action === 'switchmodal') {
    const name = link.modal?.frameId ? doc.nodes[link.modal.frameId]?.name : '';
    const verb = link.action === 'switchmodal' ? '切换到弹窗' : '打开弹窗';
    return `${t} · ${verb}${name ? ' ' + name : '（未选画板）'}`;
  }
  if (link.action === 'cond' && link.cond) {
    const thenLabel = actionLabel(link.cond.then.action);
    return `${t} · 如果 ${condTextOf(doc, link.cond.when)} → ${thenLabel}`;
  }
  if (link.action === 'variant') {
    const name = link.variant?.stateId ? doc.nodes[link.variant.stateId]?.name : '';
    return `${t} · 切到状态${name ? ' ' + name : '（未选状态）'}`;
  }
  if (link.action === 'setstate') {
    const ps = link.panelState;
    const panel = ps?.panelId ? doc.nodes[ps.panelId] : null;
    const pname = panel ? `「${panel.name}」` : '（未选面板）';
    if (ps?.to === 'stop') return `${t} · 停止${pname}轮播`;
    const to =
      ps?.to === 'prev'
        ? '上一个状态'
        : ps?.to === 'index'
          ? `第 ${(ps?.index ?? 0) + 1} 个状态`
          : '下一个状态';
    return `${t} · ${pname}${to}${ps?.repeatMs ? `（每 ${ps.repeatMs}ms 轮播）` : ''}`;
  }
  if (link.action === 'scrollin') {
    const tgt = link.scrollin?.to ?? 'top';
    if (tgt === 'node') {
      const n = link.scrollin?.nodeId ? doc.nodes[link.scrollin.nodeId]?.name : '';
      return `${t} · 滚到${n ? '「' + n + '」' : '指定元素（未选）'}`;
    }
    return `${t} · 帧内滚到${tgt === 'bottom' ? '底部' : '顶部'}`;
  }
  /* ---------------- 第十四轮：图层类动作 ---------------- */
  if (link.action === 'show' || link.action === 'hide' || link.action === 'toggle') {
    const sid = link.showhide?.nodeId;
    const name = sid ? doc.nodes[sid]?.name : '';
    const verb = link.action === 'show' ? '显示' : link.action === 'hide' ? '隐藏' : '切换显隐';
    return `${t} · ${verb}${name ? '「' + name + '」' : '（未选图层）'}`;
  }
  if (link.action === 'settext') {
    const sid = link.settext?.nodeId;
    const name = sid ? doc.nodes[sid]?.name : '';
    const txt = link.settext?.text ?? '';
    const brief = txt.length > 14 ? txt.slice(0, 14) + '…' : txt;
    return `${t} · ${name ? '「' + name + '」' : '（未选图层）'} → ${brief || '空文案'}`;
  }
  if (link.action === 'setimage') {
    const sid = link.setimage?.nodeId;
    const name = sid ? doc.nodes[sid]?.name : '';
    const src = link.setimage;
    const from = src?.source === 'url' ? shortUrl(src.url ?? '') : src?.source === 'node' ? doc.nodes[src.fromNodeId ?? '']?.name ?? '另一张图' : '文档资源';
    return `${t} · ${name ? '「' + name + '」' : '（未选图层）'} 换成 ${from}`;
  }
  if (link.action === 'transform') {
    const tf = link.transform;
    const name = tf?.nodeId ? doc.nodes[tf.nodeId]?.name : '';
    const parts: string[] = [];
    if (tf?.dx || tf?.dy) parts.push(`移动 ${tf.dx ?? 0},${tf.dy ?? 0}`);
    if (typeof tf?.rotate === 'number') parts.push(`旋转 ${tf.rotate}°`);
    if (tf?.w || tf?.h) parts.push(`大小 ${tf.w ?? '—'}×${tf.h ?? '—'}`);
    if (typeof tf?.opacity === 'number') parts.push(`透明度 ${tf.opacity}%`);
    if (tf?.z) parts.push(tf.z === 'front' ? '置顶' : '置底');
    return `${t} · ${name ? '「' + name + '」' : '（未选图层）'} ${parts.join(' / ') || '未设置变换'}`;
  }
  if (link.action === 'list') {
    const la = link.list;
    const lname = la?.listId ? doc.nodes[la.listId]?.name : '';
    const op =
      la?.op === 'sort' ? `按 ${la.key || '?'} ${la.dir === 'desc' ? '降序' : '升序'}` :
      la?.op === 'unsort' ? '清除排序' :
      la?.op === 'filter' ? `筛选 ${la.key || '?'} ${la.cmp ?? 'eq'} ${la.value ?? ''}` :
      la?.op === 'unfilter' ? '清除筛选' :
      la?.op === 'page' ? `跳到第 ${(la.index ?? 0) + 1} 页` :
      `每页 ${la?.size ?? 0} 条`;
    return `${t} · ${lname ? '「' + lname + '」' : '（未选列表）'} ${op}`;
  }
  if (link.action === 'float.open' || link.action === 'float.close' || link.action === 'float.toggle') {
    const fid = link.float?.nodeId;
    const name = fid ? doc.nodes[fid]?.name : '';
    const verb = link.action === 'float.open' ? '打开浮窗' : link.action === 'float.close' ? '关闭浮窗' : '切换浮窗';
    return `${t} · ${verb}${name ? '「' + name + '」' : '（未选浮窗）'}`;
  }
  const target = link.targetFrameId ? doc.nodes[link.targetFrameId]?.name : '';
  return `${t} · ${when}${target || '未设置目标'}`;
}

/** 条件的一句人话（右栏与连线标签共用）。不需要 doc，签名保持两参以便调用点统一。 */
export function condText(_doc: AsoarDoc, cond: LinkCondition): string {
  const sym: Record<string, string> = { eq: '=', neq: '≠', has: '含', empty: '为空', gt: '>', lt: '<' };
  if (cond.op === 'empty') return `${cond.varName} 为空`;
  if (!cond.varName) return '未选变量';
  return `${cond.varName} ${sym[cond.op] ?? '='} ${cond.value || '空'}`;
}

/** 第九轮 A1：表达式树的一句话（与 / 或 / 非 递归下降，括号只在需要时加）。 */
export function condTextOf(_doc: AsoarDoc, expr?: CondExpr): string {
  if (!expr) return '未设置条件';
  if (expr.kind === 'cmp') {
    const sym: Record<string, string> = { eq: '=', neq: '≠', has: '含', empty: '为空', gt: '>', lt: '<' };
    if (expr.op === 'empty') return `${expr.varName || '?'} 为空`;
    return `${expr.varName || '?'} ${sym[expr.op] ?? '='} ${expr.value || '空'}`;
  }
  if (expr.kind === 'not') return `非（${condTextOf(_doc, expr.item)}）`;
  const join = expr.kind === 'and' ? ' 且 ' : ' 或 ';
  const parts = (expr.items ?? []).map((x) => (x.kind === 'cmp' ? condTextOf(_doc, x) : `（${condTextOf(_doc, x)}）`));
  return parts.length ? parts.join(join) : '未设置条件';
}

/** 表达式里用到的变量名（体检用）。 */
export function exprVars(expr?: CondExpr): string[] {
  if (!expr) return [];
  if (expr.kind === 'cmp') return expr.varName ? [expr.varName] : [];
  if (expr.kind === 'not') return exprVars(expr.item);
  return (expr.items ?? []).flatMap((x) => exprVars(x));
}

/** 会落到某个画板上的动作（其余动作没有终点，画布上走短回路箭头）。 */
export const frameActions = (a: string): boolean => a === 'navigate' || a === 'openmodal' || a === 'switchmodal';

/**
 * 连线在画布上的“落点帧”：跳转看目标帧，打开弹窗看弹窗画板，
 * 其余（返回/链接/滚动/变量/状态）没有落点，走短回路箭头。
 */
export function linkTargetFrame(doc: AsoarDoc, link: PrototypeLink): SceneNode | null {
  const id =
    link.action === 'navigate'
      ? link.targetFrameId
      : link.action === 'openmodal' || link.action === 'switchmodal'
        ? link.modal?.frameId
        : link.action === 'cond'
          ? link.when?.otherwiseFrameId ?? link.cond?.then?.targetFrameId
          : undefined;
  return id ? doc.nodes[id] ?? null : null;
}

/* --------------------------- 变量集（A2） --------------------------- */

/** 文档里的变量集；旧文档没有 varModes 时，按 variables 合成一个“默认”组，零迁移。 */
export function docModes(doc: AsoarDoc): VarMode[] {
  const modes = doc.prototype.varModes ?? [];
  if (modes.length) return modes;
  return [{ id: 'default', name: '默认', values: Object.fromEntries(docVars(doc).map((v) => [v.name, v.value])) }];
}

/** 当前激活的变量集。 */
export function activeMode(doc: AsoarDoc): VarMode {
  const modes = docModes(doc);
  return modes.find((m) => m.id === doc.prototype.varModeId) ?? modes[0];
}

/** 展开成运行时用的 name → value（当前模式的值优先，未覆盖的回落 variables 初值）。 */
export function effectiveVars(doc: AsoarDoc, modeId?: string): Record<string, string> {
  const base = Object.fromEntries(docVars(doc).map((v) => [v.name, v.value]));
  const mode = docModes(doc).find((m) => m.id === (modeId ?? doc.prototype.varModeId)) ?? docModes(doc)[0];
  return { ...base, ...(mode?.values ?? {}) };
}

/** 变量表（缺省时给一组示例，避免新用户面对空白）。 */
export function docVars(doc: AsoarDoc): PrototypeVar[] {
  return doc.prototype.variables ?? [];
}

/** 变量名去重后的候选（面板下拉用）。 */
export function varNames(doc: AsoarDoc): string[] {
  return Array.from(new Set(docVars(doc).map((v) => v.name).filter(Boolean)));
}

/** 一个节点及其全部后代的 id（变体切换按“整棵子树”显隐）。 */
export function subtreeIds(doc: AsoarDoc, id: NodeId): NodeId[] {
  const out: NodeId[] = [id];
  const node = doc.nodes[id];
  if (!node || !node.children) return out;
  for (const c of node.children) out.push(...subtreeIds(doc, c));
  return out;
}

/** 可以作为“状态组”的容器：帧或组。 */
export function stateGroups(doc: AsoarDoc, frameId?: NodeId | null): SceneNode[] {
  const all = Object.values(doc.nodes).filter(
    (n) => (n.type === 'group' || n.type === 'frame') && (n.children?.length ?? 0) > 1,
  );
  if (!frameId) return all;
  return all.filter((n) => !frameId || frameOf(doc, n.id)?.id === frameId || n.id === frameId);
}

export function shortUrl(url: string): string {
  if (!url) return '未填地址';
  try {
    const u = new URL(url);
    return u.host + (u.pathname === '/' ? '' : u.pathname);
  } catch {
    return url.length > 28 ? url.slice(0, 28) + '…' : url;
  }
}

/* --------------------------- 连线几何 --------------------------- */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Curve {
  sx: number;
  sy: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  tx: number;
  ty: number;
}

/**
 * 连线曲线：从热区右侧中点出发，落到目标帧左侧。
 * 画布绘制与命中测试必须共用这一份控制点，否则“看得见却点不中”。
 */
export function linkCurve(source: Rect, target: Rect | null, fallback = 150): Curve {
  const sx = source.x + source.w;
  const sy = source.y + source.h / 2;
  const tx = target ? target.x : sx + fallback;
  const ty = target ? target.y + Math.min(target.h / 2, 180) : sy;
  const dx = Math.max(48, Math.abs(tx - sx) * 0.45);
  return { sx, sy, c1x: sx + dx, c1y: sy, c2x: tx - dx, c2y: ty, tx, ty };
}

function cubicAt(c: Curve, t: number): { x: number; y: number } {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const d = 3 * mt * t * t;
  const e = t * t * t;
  return {
    x: a * c.sx + b * c.c1x + d * c.c2x + e * c.tx,
    y: a * c.sy + b * c.c1y + d * c.c2y + e * c.ty,
  };
}

/** 点到连线的距离（世界坐标）。用于选中一条线，而不是选中一个框。 */
export function distanceToCurve(c: Curve, x: number, y: number, steps = 24): number {
  let best = Infinity;
  let prev = cubicAt(c, 0);
  for (let i = 1; i <= steps; i++) {
    const p = cubicAt(c, i / steps);
    best = Math.min(best, distanceToSegment(x, y, prev.x, prev.y, p.x, p.y));
    prev = p;
  }
  return best;
}

export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return Math.hypot(px - cx, py - cy);
}

/** 标签落点：曲线中点，向右下偏一点避免压住线。 */
export function curveMid(c: Curve): { x: number; y: number } {
  return cubicAt(c, 0.5);
}

/* --------------------------- 校验 --------------------------- */

export type LinkIssue =
  | 'dangling-target'
  | 'self-loop'
  | 'duplicate'
  | 'same-frame'
  | 'missing-param'
  | 'unknown-var'
  | 'modal-loop'
  /** 第九轮 B2：同一热区同一触发配了多条不同动作，执行顺序不确定。 */
  | 'trigger-conflict'
  /** 第九轮 S1：智能动画依赖图层名，重名的层只能匹配到第一个。 */
  | 'name-duplicate'
  /** 第十一轮：面板状态动作指向了别的帧里的面板，运行时找不到。 */
  | 'cross-frame-state'
  /** 第十四轮：配了交互但动作是“无”（点了有反应区却什么都不发生，就是“点了不跳”的典型）。 */
  | 'dead-action';

export interface LinkDiagnostic {
  linkId: string;
  issue: LinkIssue;
  message: string;
}

/**
 * 第十四轮：图层类动作 / 队列步骤的参数完整性。
 * 主动作与后续动作用同一份规则，只覆盖最近新增的几种动作（旧动作在下面各自有一块）。
 */
function checkStepParams(
  doc: AsoarDoc,
  linkId: string,
  step: PrototypeStep,
  prefix: string,
  out: LinkDiagnostic[],
): void {
  const label = prefix ? `${prefix}${actionLabel(step.action)}` : actionLabel(step.action);
  const nodeOf = (id?: NodeId): SceneNode | null => (id ? doc.nodes[id] ?? null : null);
  if (step.action === 'show' || step.action === 'hide' || step.action === 'toggle') {
    const id = step.showhide?.nodeId;
    if (!id) out.push({ linkId, issue: 'missing-param', message: `${label}：还没选要操作的图层` });
    else if (!nodeOf(id)) out.push({ linkId, issue: 'dangling-target', message: `${label}：目标图层已删除` });
  }
  if (step.action === 'settext') {
    const id = step.settext?.nodeId;
    if (!id) out.push({ linkId, issue: 'missing-param', message: `${label}：还没选要改文本的图层` });
    else if (!nodeOf(id)) out.push({ linkId, issue: 'dangling-target', message: `${label}：目标图层已删除` });
  }
  if (step.action === 'setimage') {
    const si = step.setimage;
    if (!si?.nodeId) out.push({ linkId, issue: 'missing-param', message: `${label}：还没选要换图的图层` });
    else if (!nodeOf(si.nodeId)) out.push({ linkId, issue: 'dangling-target', message: `${label}：目标图层已删除` });
    else if (nodeOf(si.nodeId)?.type !== 'image') {
      out.push({ linkId, issue: 'missing-param', message: `${label}：目标不是图像图层，换图后看不到效果` });
    }
    if (si && si.source === 'node' && !si.fromNodeId) {
      out.push({ linkId, issue: 'missing-param', message: `${label}：还没选“用哪张图”` });
    }
    if (si && si.source === 'url' && !si.url) {
      out.push({ linkId, issue: 'missing-param', message: `${label}：还没填图片地址` });
    }
  }
  if (step.action === 'transform') {
    const tf = step.transform;
    if (!tf?.nodeId) out.push({ linkId, issue: 'missing-param', message: `${label}：还没选要变换的图层` });
    else if (!nodeOf(tf.nodeId)) out.push({ linkId, issue: 'dangling-target', message: `${label}：目标图层已删除` });
    else {
      const any =
        (tf.dx ?? 0) !== 0 ||
        (tf.dy ?? 0) !== 0 ||
        typeof tf.rotate === 'number' ||
        (tf.w ?? 0) > 0 ||
        (tf.h ?? 0) > 0 ||
        typeof tf.opacity === 'number' ||
        !!tf.z;
      if (!any) out.push({ linkId, issue: 'dead-action', message: `${label}：所有变换选项都留空了，点了不会变` });
    }
  }
  if (step.action === 'list') {
    const la = step.list;
    if (!la?.listId) out.push({ linkId, issue: 'missing-param', message: `${label}：还没选列表数据集` });
    else if (!nodeOf(la.listId)?.list) {
      out.push({ linkId, issue: 'dangling-target', message: `${label}：目标不是列表数据集容器` });
    } else {
      const lname = nodeOf(la.listId)?.name ?? '';
      const list = nodeOf(la.listId)!.list!;
      const keys = new Set(((doc.datasets ?? []).find((d) => d.id === list.datasetId)?.fields ?? []).map((f) => f.key));
      if ((la.op === 'sort' || la.op === 'filter') && (!la.key || !keys.has(la.key))) {
        out.push({ linkId, issue: 'missing-param', message: `${label}：字段「${la.key || '未选'}」不在列表绑定的数据集里` });
      }
      if (la.op === 'filter' && !la.value) {
        out.push({ linkId, issue: 'dead-action', message: `${label}：筛选值为空，结果可能被清空` });
      }
      if (la.op === 'page' && (la.index ?? 0) < 0) {
        out.push({ linkId, issue: 'missing-param', message: `${label}：页码不能为负` });
      }
      if (la.op === 'pagesize' && (la.size ?? 0) < 0) {
        out.push({ linkId, issue: 'missing-param', message: `${label}：每页条数不能为负` });
      }
      void lname;
    }
  }
  if (step.action === 'float.open' || step.action === 'float.close' || step.action === 'float.toggle') {
    const fid = step.float?.nodeId;
    if (!fid) out.push({ linkId, issue: 'missing-param', message: `${label}：还没选要操作的浮窗` });
    else if (!nodeOf(fid)) out.push({ linkId, issue: 'dangling-target', message: `${label}：浮窗节点已删除` });
    else if (!nodeOf(fid)!.float) out.push({ linkId, issue: 'missing-param', message: `${label}：目标不是浮窗（缺少 float 声明）` });
  }
  if (step.action === 'navigate' && prefix && !step.targetFrameId) {
    out.push({ linkId, issue: 'missing-param', message: `${label}：还没选目标帧` });
  }
}

/**
 * 连线体检：
 * - dangling：目标帧已删；
 * - self-loop：热区所在帧就是目标帧（点了没反应）；
 * - duplicate：同一热区+同一目标+同一触发重复配置；
 * - missing-param：P2 动作缺关键参数（变量名/弹窗画板/状态/滚动落点）；
 * - unknown-var：条件或赋值引用了没定义的变量；
 * - modal-loop：弹窗帧里又打开它自己。
 */
export function diagnoseLinks(doc: AsoarDoc): LinkDiagnostic[] {
  const out: LinkDiagnostic[] = [];
  const seen = new Set<string>();
  /** 第九轮 B2：source + trigger → 已出现的动作，用来发现“同触发配了多条”。 */
  const byTrigger = new Map<string, PrototypeLink[]>();
  const knownVars = new Set(varNames(doc));
  const modeIds = new Set(docModes(doc).map((m) => m.id));
  for (const link of doc.prototype.links) {
    const source = doc.nodes[link.sourceNodeId];
    if (!source) {
      out.push({ linkId: link.id, issue: 'dangling-target', message: '热区节点已删除' });
      continue;
    }
    const tk = `${link.sourceNodeId}|${link.trigger}|${link.tableAction ?? ''}`;
    const list = byTrigger.get(tk);
    if (list) list.push(link);
    else byTrigger.set(tk, [link]);

    // P2：参数完整性先查，后面再查跳转语义。
    if (link.action === 'setvar' && !link.setvar?.name) {
      out.push({ linkId: link.id, issue: 'missing-param', message: '设置变量：还没选要改哪个变量' });
    }
    if (link.action === 'setvarmode' && !link.varMode) {
      out.push({ linkId: link.id, issue: 'missing-param', message: '设置变量模式：还没选变量集' });
    }
    if (link.action === 'setvarmode' && link.varMode && !modeIds.has(link.varMode)) {
      out.push({ linkId: link.id, issue: 'missing-param', message: '设置变量模式：变量集已被删除' });
    }
    if ((link.action === 'openmodal' || link.action === 'switchmodal') && !link.modal?.frameId) {
      out.push({ linkId: link.id, issue: 'missing-param', message: '弹窗：还没选弹窗画板' });
    }
    if (link.action === 'openmodal' && link.modal?.frameId) {
      const sf = frameOf(doc, source.id);
      if (sf && sf.id === link.modal.frameId) {
        out.push({ linkId: link.id, issue: 'modal-loop', message: '弹窗画板就是当前帧，打开后无法关闭' });
      }
    }
    if (link.action === 'variant' && (!link.variant?.groupId || !link.variant?.stateId)) {
      out.push({ linkId: link.id, issue: 'missing-param', message: '变体切换：还没选状态组或目标状态' });
    }
    if (link.action === 'scrollin' && link.scrollin?.to === 'node' && !link.scrollin.nodeId) {
      out.push({ linkId: link.id, issue: 'missing-param', message: '容器内滚动：选了“滚到元素”但没指定元素' });
    }
    // 第十一轮：面板状态动作的完整性 + 目标仍然存在（面板被删/状态被删都要提前说）。
    if (link.action === 'setstate') {
      const ps = link.panelState;
      const panel = ps?.panelId ? doc.nodes[ps.panelId] : null;
      if (!ps?.panelId) {
        out.push({ linkId: link.id, issue: 'missing-param', message: '设置面板状态：还没选面板' });
      } else if (!panel || !panel.panel) {
        out.push({ linkId: link.id, issue: 'dangling-target', message: '设置面板状态：面板已被删除或不再是动态面板' });
      } else {
        const states = panel.panel.states;
        if (ps.to === 'index' && ((ps.index ?? 0) < 0 || (ps.index ?? 0) >= states.length)) {
          out.push({ linkId: link.id, issue: 'missing-param', message: '设置面板状态：目标状态序号越界' });
        }
        if (ps.to === 'next' && states.length < 2) {
          out.push({ linkId: link.id, issue: 'missing-param', message: '设置面板状态：面板只有 1 个状态，切不出效果' });
        }
        const sf = frameOf(doc, source.id);
        const pf = frameOf(doc, panel.id);
        if (sf && pf && sf.id !== pf.id) {
          out.push({ linkId: link.id, issue: 'cross-frame-state', message: '设置面板状态：面板不在当前帧，运行时找不到' });
        }
      }
    }
    if (link.action === 'cond') {
      const unknown = link.cond
        ? exprVars(link.cond.when).filter((v) => !knownVars.has(v))
        : link.when?.varName && !knownVars.has(link.when.varName)
          ? [link.when.varName]
          : [];
      for (const v of unknown) {
        out.push({ linkId: link.id, issue: 'unknown-var', message: `条件引用了未定义的变量「${v}」` });
      }
      if (!link.cond && !link.when?.varName) {
        out.push({ linkId: link.id, issue: 'missing-param', message: '条件判断：还没设置条件' });
      }
    }
    if (link.when?.varName && !knownVars.has(link.when.varName)) {
      out.push({ linkId: link.id, issue: 'unknown-var', message: `条件引用了未定义的变量「${link.when.varName}」` });
    }
    if (link.setvar?.name && !knownVars.has(link.setvar.name)) {
      out.push({ linkId: link.id, issue: 'unknown-var', message: `赋值的变量「${link.setvar.name}」不在变量表里` });
    }
    // 智能动画：两帧同名层重名时只能匹配第一个，提前说清楚而不是“动画不对”。
    if (link.transition?.type === 'smart') {
      const sf = frameOf(doc, source.id);
      if (sf) {
        for (const nm of duplicateNames(doc, sf.id)) {
          out.push({ linkId: link.id, issue: 'name-duplicate', message: `智能动画：帧内有重名图层「${nm}」，只按第一个匹配` });
        }
      }
    }

    if (link.action !== 'navigate' && link.action !== 'submit') {
      /* 第十四轮：图层类动作 + 动作队列的参数完整性。 */
      if (link.action === 'none' && !(link.then?.length)) {
        out.push({ linkId: link.id, issue: 'dead-action', message: '这条交互的动作是「无」，点了不会有任何反应' });
      }
      checkStepParams(doc, link.id, link, '', out);
      (link.then ?? []).forEach((st, i) => checkStepParams(doc, link.id, st, `第 ${i + 2} 步·`, out));
      continue;
    }
    checkStepParams(doc, link.id, link, '', out);
    (link.then ?? []).forEach((st, i) => checkStepParams(doc, link.id, st, `第 ${i + 2} 步·`, out));
    // 提交可以不跳帧（只下载/复制），没有目标不算悬空。
    if (link.action === 'submit' && !link.targetFrameId) continue;
    const target = link.targetFrameId ? doc.nodes[link.targetFrameId] : null;
    if (!target) {
      out.push({ linkId: link.id, issue: 'dangling-target', message: '目标帧已删除' });
      continue;
    }
    const sourceFrame = frameOf(doc, source.id);
    if (sourceFrame && sourceFrame.id === target.id) {
      out.push({ linkId: link.id, issue: 'self-loop', message: `「${source.name}」指向自己所在的帧` });
    }
    const key = `${link.sourceNodeId}|${link.targetFrameId}|${link.trigger}|${link.tableAction ?? ''}`;
    if (seen.has(key)) out.push({ linkId: link.id, issue: 'duplicate', message: '同一热区重复配置了相同交互' });
    seen.add(key);
  }

  // 同触发多条：只在“动作不同”时提示——真正重复的由上一条 duplicate 负责。
  for (const [, list] of byTrigger) {
    if (list.length < 2) continue;
    const sigs = new Set(list.map((l) => l.action + '|' + (l.targetFrameId ?? l.url ?? l.modal?.frameId ?? '')));
    if (sigs.size < 2) continue;
    for (const l of list.slice(1)) {
      out.push({
        linkId: l.id,
        issue: 'trigger-conflict',
        message: `同一元素上「${triggerLabel(l.trigger)}」配了 ${list.length} 条交互，顺序按列表从上到下；也可合成一条「＋后续动作」`,
      });
    }
  }
  return out;
}

/** 从起始帧出发按跳转关系能走到的帧；返回走不到的帧（提示级，不阻断导出）。 */
export function unreachableFrames(doc: AsoarDoc): SceneNode[] {
  const frames = Object.values(doc.nodes).filter((n) => n.type === 'frame');
  // 弹窗画板不是“跳过去”的页，而是覆盖层：不应算作走不到。
  const modalIds = new Set(
    doc.prototype.links.filter((l) => l.action === 'openmodal' && l.modal?.frameId).map((l) => l.modal!.frameId),
  );
  const startId = doc.prototype.startFrameId ?? frames[0]?.id;
  if (!startId) return [];
  const visited = new Set<NodeId>();
  const queue: NodeId[] = [startId];
  while (queue.length) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const link of doc.prototype.links) {
      // 提交表单成功后也会跳帧（T4），可达性必须把它算进去，否则结果帧永远被标“走不到”。
      if ((link.action !== 'navigate' && link.action !== 'submit') || !link.targetFrameId) continue;
      const source = doc.nodes[link.sourceNodeId];
      if (!source) continue;
      const sf = frameOf(doc, source.id);
      if (!sf || sf.id !== id) continue;
      if (!visited.has(link.targetFrameId)) queue.push(link.targetFrameId);
    }
  }
  return frames.filter((f) => !visited.has(f.id) && !modalIds.has(f.id));
}

/** 把一个节点的所有连线收集起来（组/帧上的连线会下沉到后代，导出侧保持一致）。 */
export function linksOfNode(doc: AsoarDoc, nodeId: NodeId): PrototypeLink[] {
  return doc.prototype.links.filter((l) => l.sourceNodeId === nodeId);
}

/**
 * 第十四轮：一条连线的“全部动作”——第一个动作 + then 里的后续。
 * 导出与体检共用这一口口径，避免面板上看到 3 步、运行时只跑 1 步。
 */
export function linkSteps(link: PrototypeLink): PrototypeStep[] {
  const out: PrototypeStep[] = [link];
  for (const s of link.then ?? []) out.push(s);
  return out;
}

/**
 * 热区节点集合（含组/帧下沉出的后代），供导出与校验统一口径。
 *
 * 第十四轮：帧的连线不再下沉到后代——整画板热区靠帧容器自己承载（点空白处也生效），
 * 后代各自的热区优先，命中穿透负责把“没有热区的图层”透给下面。
 */
export function hotspotNodeIds(doc: AsoarDoc, link: PrototypeLink): NodeId[] {
  const source = doc.nodes[link.sourceNodeId];
  if (!source) return [];
  if (source.type === 'frame') return [source.id];
  // 表格操作链接（tableAction）：热区是表格根上按动作名渲染出来的那段文字，
  // 由画布/导出按动作名命中，不能下沉到全部单元格——否则整张表都会变成可点热区。
  if (source.table && link.tableAction) return [source.id];
  // 第二十三轮：button 控件根由导出后的原生 <button> 接管，连线留在根上，
  // 不下沉到会被隐藏的静态「按钮底 / 按钮文字」子层。
  if (source.type === 'group' && source.control?.kind === 'button') return [source.id];
  if (source.type === 'group') return descendantsOf(doc, source.id).map((d) => d.id);
  return [source.id];
}

/** 第十四轮：是否需要把帧当热区（面板里给入口，导出时把 data-link-id 写到帧容器上）。 */
export const isFrameLink = (doc: AsoarDoc, link: PrototypeLink): boolean => doc.nodes[link.sourceNodeId]?.type === 'frame';
