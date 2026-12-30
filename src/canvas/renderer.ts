import type { CanvasKit, Canvas, Paint, Surface } from 'canvaskit-wasm';
import type { AsoarDoc, NodeId, SceneNode } from '../model/types';
import { descendantsOf, frameContent, framesOf, isPageFrame } from '../model/geometry';
import type { EditorMode, Viewport } from '../model/store';
import type { SnapGuide } from '../model/snapping';
import { shadowSpecOf } from '../model/shadow';
import { frameActions, linkCurve, linkTargetFrame, type Curve } from '../model/prototype';
import { hiddenByPanel, isPanel } from '../model/panel';
import { isFloat, resolveFloatSpec } from '../model/float';

export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderState {
  doc: AsoarDoc;
  viewport: Viewport;
  selection: NodeId[];
  hoverId: NodeId | null;
  mode: EditorMode;
  /** 当前页的帧（多页面：画布只渲染活动页，导出仍用全部页面）。 */
  frames?: SceneNode[];
  /** 框选矩形（世界坐标）。 */
  marquee: ScreenRect | null;
  /** 原型连线拖拽：来源节点 + 当前世界坐标；retargetFrom 表示“拖已有线的末端”。 */
  linkDrag: { sourceId: NodeId; x: number; y: number; retargetFrom?: { x: number; y: number } | null } | null;
  /** 原型模式下的临时高亮（例如从图层面板拖入的目标帧）。 */
  highlightFrameId?: NodeId | null;
  /** 当前“进入”的组件/编组：画一圈低透明度轮廓，提示正处于容器内部编辑态。 */
  isolationRootId?: NodeId | null;
  /** 拖动/缩放时的吸附参考线（世界坐标），由 store 提供，这里只负责画。 */
  guides?: SnapGuide[];
  /** S1：越出画板的顶层对象 id：它们要突破画板裁剪继续画出来，并加虚线标记。 */
  looseIds?: NodeId[];
  /** 第二十五轮 R10：画布展开滚动区（仅视图）——滚动帧不再按帧矩形裁剪。 */
  unfoldScroll?: boolean;
  /** 第二十五轮 R13：幽灵显示隐藏层（35% 透明 + 虚线框，仅视图）。 */
  ghostHidden?: boolean;
  /** A4：拖到画板边界 8px 内时高亮的那条边。 */
  edgeHint?: { frameId: NodeId; edge: 'left' | 'right' | 'top' | 'bottom' } | null;
  /** 第四轮：选中/悬停的连线，用于画“选中态 / 悬停态”。 */
  selectedLinkId?: string | null;
  hoverLinkId?: string | null;
  /** 正在拖端点改目标的连线 id（此时末端画抓手而不是箭头）。 */
  retargetLinkId?: string | null;
}

const BRAND = '#3E6BE0';
const CYAN = '#0E9F8A';

/** CanvasKit 场景渲染器：只画帧背景、形状、折线、连线与选择态；文本/图片在 DOM 叠加层。 */
export class CanvasRenderer {
  private ck: CanvasKit;
  private canvas: HTMLCanvasElement;
  private surface: Surface | null = null;
  private ctx: Canvas | null = null;
  private dpr = 1;

  private fillPaint: Paint;
  private strokePaint: Paint;
  private shadowPaint: Paint;
  private overlayPaint: Paint;
  private wirePaint: Paint;

  constructor(ck: CanvasKit, canvas: HTMLCanvasElement) {
    this.ck = ck;
    this.canvas = canvas;
    this.fillPaint = new ck.Paint();
    this.fillPaint.setAntiAlias(true);
    this.fillPaint.setStyle(ck.PaintStyle.Fill);

    this.strokePaint = new ck.Paint();
    this.strokePaint.setAntiAlias(true);
    this.strokePaint.setStyle(ck.PaintStyle.Stroke);
    this.strokePaint.setStrokeCap(ck.StrokeCap.Round);
    this.strokePaint.setStrokeJoin(ck.StrokeJoin.Round);

    this.shadowPaint = new ck.Paint();
    this.shadowPaint.setAntiAlias(true);
    this.shadowPaint.setStyle(ck.PaintStyle.Fill);

    this.overlayPaint = new ck.Paint();
    this.overlayPaint.setAntiAlias(true);
    this.overlayPaint.setStyle(ck.PaintStyle.Fill);

    this.wirePaint = new ck.Paint();
    this.wirePaint.setAntiAlias(true);
    this.wirePaint.setStyle(ck.PaintStyle.Stroke);
    this.wirePaint.setStrokeCap(ck.StrokeCap.Round);
  }

  resize(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.disposeSurface();
    this.surface = this.ck.MakeCanvasSurface(this.canvas);
    this.ctx = this.surface ? this.surface.getCanvas() : null;
  }

  private disposeSurface(): void {
    this.ctx = null;
    this.surface?.delete();
    this.surface = null;
  }

  private color(hex: string): Float32Array {
    return this.parseColor(hex);
  }

  private parseColor(hex: string): Float32Array {
    let s = (hex || '#000000').trim().replace('#', '');
    if (s.length === 3) s = s.split('').map((c) => c + c).join('');
    const r = parseInt(s.slice(0, 2), 16) || 0;
    const g = parseInt(s.slice(2, 4), 16) || 0;
    const b = parseInt(s.slice(4, 6), 16) || 0;
    const a = s.length >= 8 ? (parseInt(s.slice(6, 8), 16) || 0) / 255 : 1;
    return this.ck.Color4f(r / 255, g / 255, b / 255, a);
  }

  private fillWith(node: SceneNode, paint: Paint): void {
    paint.setShader(null);
    if (typeof node.fill === 'object' && node.fill) {
      const { from, to, angle } = node.fill;
      const rad = ((angle - 90) * Math.PI) / 180;
      const dx = Math.cos(rad);
      const dy = Math.sin(rad);
      const cx = node.x + node.w / 2;
      const cy = node.y + node.h / 2;
      const len = Math.abs(node.w * dx) + Math.abs(node.h * dy);
      // 注意：CanvasKit 0.42 的渐变端点必须是 2 个分量的点（number[] / Float32Array(2)），
      // 早期误传了 XYWHRect 生成的四分量矩形，内部 X.set(end, 2) 会越界并抛
      // RangeError: offset is out of bounds，导致整个 rAF 绘制中断、画布空白。
      const start = [cx - (dx * len) / 2, cy - (dy * len) / 2];
      const end = [cx + (dx * len) / 2, cy + (dy * len) / 2];
      const shader = this.ck.Shader.MakeLinearGradient(
        start,
        end,
        [this.parseColor(from), this.parseColor(to)],
        [0, 1],
        this.ck.TileMode.Clamp,
      );
      paint.setShader(shader);
      shader.delete();
      paint.setAlphaf(node.opacity);
      return;
    }
    paint.setColor(this.parseColor(typeof node.fill === 'string' ? node.fill : '#00000000'));
    paint.setAlphaf(node.opacity);
  }

  draw(state: RenderState): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { viewport: vp } = state;

    ctx.clear(this.ck.Color4f(0, 0, 0, 0));
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.translate(-vp.x * vp.zoom, -vp.y * vp.zoom);
    ctx.scale(vp.zoom, vp.zoom);

    const frames = state.frames ?? framesOf(state.doc);
    const looseSet = new Set(state.looseIds ?? []);
    for (const frame of frames) {
      if (!frame.visible) continue;
      this.drawFrame(ctx, state, frame, looseSet);
    }

    // 组件内部编辑态：在世界坐标里框出隔离范围，缩放时线宽保持视觉恒定。
    const iso = state.isolationRootId ? state.doc.nodes[state.isolationRootId] : null;
    if (iso) this.drawIsolation(ctx, iso, vp.zoom);

    ctx.restore();

    // 覆盖层统一在屏幕坐标系绘制，线宽不随缩放变化。
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    this.drawEdgeHint(ctx, state);
    this.drawLooseMarks(ctx, state, looseSet);
    this.drawSelection(ctx, state);
    this.drawGuides(ctx, state);
    this.drawPrototype(ctx, state);
    if (state.marquee) this.drawMarquee(ctx, state.marquee, vp);
    ctx.restore();

    this.surface?.flush();
  }

  private drawFrame(ctx: Canvas, state: RenderState, frame: SceneNode, looseSet: Set<NodeId>): void {
    const r = Math.max(0, frame.radius);
    const rect = this.ck.XYWHRect(frame.x, frame.y, frame.w, frame.h);
    const rrect = this.ck.RRectXY(rect, r, r);
    // 第十五轮：网页页面不投影、不裁剪——它是“无限画布”，不是浮起来的卡片。
    const pageMode = isPageFrame(frame);

    // 帧投影：与设计稿的 lg 阴影一致，让画板从浅色底上“浮”起来。
    if (!pageMode) {
      this.shadowPaint.setShader(null);
      this.shadowPaint.setColor(this.ck.Color4f(0.08, 0.12, 0.24, 0.22));
      const blur = this.ck.MaskFilter.MakeBlur(this.ck.BlurStyle.Normal, 22, true);
      this.shadowPaint.setMaskFilter(blur);
      const shadowRect = this.ck.XYWHRect(frame.x, frame.y + 16, frame.w, frame.h);
      ctx.drawRRect(this.ck.RRectXY(shadowRect, r, r), this.shadowPaint);
      this.shadowPaint.setMaskFilter(null);
      blur.delete();
    }

    // 帧底色（支持渐变）。
    this.fillWith(frame, this.fillPaint);
    ctx.drawRRect(rrect, this.fillPaint);

    // S1：越界对象的整棵子树要跳过裁剪，稍后单独画在画板之外。
    const looseStems = (frame.children ?? []).filter((id) => looseSet.has(id));
    const looseIds = new Set<string>();
    for (const id of looseStems) {
      for (const n of descendantsOf(state.doc, id, true)) looseIds.add(n.id);
    }

    // 帧内容裁剪（页面帧不裁剪；画布打开「展开滚动区」时也不裁剪）。
    ctx.save();
    if (!pageMode && !state.unfoldScroll) ctx.clipRRect(rrect, this.ck.ClipOp.Intersect, true);
    /* 第二十五轮 R13：幽灵模式把隐藏层也画出来（35% 透明）。 */
    const ghost = state.ghostHidden === true;
    const content = frameContent(state.doc, frame.id, ghost);
    for (const node of content) {
      if (looseIds.has(node.id)) continue;
      // 第十一轮：只有当前状态可见；非激活状态留在文档里但不画。
      if (hiddenByPanel(state.doc, node.id)) continue;
      if (!node.visible) {
        if (!ghost) continue;
        this.drawNode(ctx, { ...node, visible: true, opacity: Math.max(0.12, node.opacity) * 0.35 });
        continue;
      }
      if (isPanel(node)) this.drawPanelChrome(ctx, node, state.viewport.zoom);
      if (isFloat(node) && !resolveFloatSpec(node.float).defaultOpen) this.drawFloatChrome(ctx, node, state.viewport.zoom);
      this.drawNode(ctx, node);
    }
    ctx.restore();

    // 越界子树不裁剪：否则“拖出去还在”的说法在画布上根本不成立。
    for (const id of looseStems) {
      for (const n of descendantsOf(state.doc, id, true)) {
        if (hiddenByPanel(state.doc, n.id)) continue;
        this.drawNode(ctx, n);
      }
    }

    if (state.highlightFrameId === frame.id) {
      this.strokePaint.setShader(null);
      this.strokePaint.setColor(this.color(CYAN));
      this.strokePaint.setStrokeWidth(3 / state.viewport.zoom);
      ctx.drawRRect(rrect, this.strokePaint);
    }
  }

  /**
   * 隔离轮廓：用品牌色 1.5px（屏幕像素）画在容器外侧 1px 处。
   * 刻意不做“把外部变暗”：CanvasKit 的图层混合会影响导出同源验证，
   * 而且设计工具里过强的遮罩反而看不清组件与页面的关系。
   */
  private drawIsolation(ctx: Canvas, node: SceneNode, zoom: number): void {
    this.strokePaint.setShader(null);
    this.strokePaint.setColor(this.color(BRAND));
    this.strokePaint.setAlphaf(0.75);
    this.strokePaint.setStrokeWidth(1.5 / zoom);
    const r = node.type === 'ellipse' ? Math.min(node.w, node.h) / 2 : Math.max(0, node.radius);
    const rect = this.ck.XYWHRect(node.x - 1, node.y - 1, node.w + 2, node.h + 2);
    ctx.drawRRect(this.ck.RRectXY(rect, r + 1, r + 1), this.strokePaint);
  }

  /**
   * 第十一轮：动态面板的画布标记。
   * 只画一圈 1px 虚线（屏幕像素），不填底色——面板内容本身才是画面，
   * 编辑器需要的是「这里有个状态机」的提示，不是一块色块。
   */
  private drawPanelChrome(ctx: Canvas, node: SceneNode, zoom: number): void {
    const dash = this.ck.PathEffect.MakeDash([5 / zoom, 4 / zoom], 0);
    this.strokePaint.setShader(null);
    this.strokePaint.setColor(this.color('#6E7BFF'));
    this.strokePaint.setAlphaf(0.55);
    this.strokePaint.setStrokeWidth(1 / zoom);
    if (dash) this.strokePaint.setPathEffect(dash);
    const r = Math.max(0, node.radius);
    ctx.drawRRect(this.ck.RRectXY(this.ck.XYWHRect(node.x, node.y, node.w, node.h), r, r), this.strokePaint);
    this.strokePaint.setPathEffect(null);
    dash?.delete();
  }

  /**
   * 第十六轮：默认隐藏浮窗的画布提示。
   * 只画虚线框 + 一层很淡的底色：子树照常绘制，用户仍能把表格/控件拖进来；
   * 运行时隐藏由 float.defaultOpen 决定，与节点的 visible 完全无关。
   */
  private drawFloatChrome(ctx: Canvas, node: SceneNode, zoom: number): void {
    const dash = this.ck.PathEffect.MakeDash([6 / zoom, 4 / zoom], 0);
    this.strokePaint.setShader(null);
    this.strokePaint.setColor(this.color('#3E6BE0'));
    this.strokePaint.setAlphaf(0.8);
    this.strokePaint.setStrokeWidth(1.5 / zoom);
    if (dash) this.strokePaint.setPathEffect(dash);
    const r = Math.max(0, node.radius);
    ctx.drawRRect(this.ck.RRectXY(this.ck.XYWHRect(node.x, node.y, node.w, node.h), r, r), this.strokePaint);
    this.strokePaint.setPathEffect(null);
    dash?.delete();
  }

  private drawNode(ctx: Canvas, node: SceneNode): void {
    if (!node.visible || node.type === 'group' || node.type === 'text' || node.type === 'image') return;

    if (node.type === 'line' && node.points?.length) {
      // CanvasKit 0.42 的 Path 不可变，需用 PathBuilder 构建后 detach。
      const pb = new this.ck.PathBuilder();
      pb.moveTo(node.x + node.points[0], node.y + node.points[1]);
      for (let i = 2; i < node.points.length; i += 2) {
        pb.lineTo(node.x + node.points[i], node.y + node.points[i + 1]);
      }
      const path = pb.detach();
      pb.delete();
      const stroke = node.stroke ?? { color: '#141A26', width: 1 };
      this.strokePaint.setShader(null);
      this.strokePaint.setColor(this.parseColor(stroke.color));
      this.strokePaint.setAlphaf(node.opacity);
      this.strokePaint.setStrokeWidth(stroke.width);
      ctx.drawPath(path, this.strokePaint);
      path.delete();
      return;
    }

    if (node.shadow !== 'none') {
      // A3：档位与自定义参数共用一条绘制路径；自定义时 X/Y/模糊/颜色都来自节点本身。
      const spec = shadowSpecOf(node.shadow);
      if (spec.blur > 0) {
        const mf = this.ck.MaskFilter.MakeBlur(this.ck.BlurStyle.Normal, spec.blur, true);
        this.shadowPaint.setMaskFilter(mf);
        const c = this.parseColor(spec.color);
        this.shadowPaint.setColor(this.ck.Color4f(c[0], c[1], c[2], c[3] * node.opacity));
        const sr = this.ck.RRectXY(
          this.ck.XYWHRect(node.x + spec.x, node.y + spec.y, node.w, node.h),
          node.type === 'ellipse' ? node.w / 2 : node.radius,
          node.type === 'ellipse' ? node.h / 2 : node.radius,
        );
        ctx.drawRRect(sr, this.shadowPaint);
        this.shadowPaint.setMaskFilter(null);
        mf.delete();
      }
    }

    const r = node.type === 'ellipse' ? Math.min(node.w, node.h) / 2 : Math.max(0, node.radius);
    const rect = this.ck.XYWHRect(node.x, node.y, node.w, node.h);
    this.fillWith(node, this.fillPaint);
    if (node.type === 'ellipse') {
      ctx.drawRRect(this.ck.RRectXY(rect, r, r), this.fillPaint);
    } else if (r > 0) {
      ctx.drawRRect(this.ck.RRectXY(rect, r, r), this.fillPaint);
    } else {
      ctx.drawRect(rect, this.fillPaint);
    }
    if (node.stroke) {
      this.strokePaint.setShader(null);
      this.strokePaint.setColor(this.parseColor(node.stroke.color));
      this.strokePaint.setAlphaf(node.opacity);
      this.strokePaint.setStrokeWidth(node.stroke.width);
      // 内描边：画在形状内侧，避免改变布局尺寸。
      const inset = node.stroke.width / 2;
      const srect = this.ck.XYWHRect(node.x + inset, node.y + inset, Math.max(0, node.w - node.stroke.width), Math.max(0, node.h - node.stroke.width));
      ctx.drawRRect(this.ck.RRectXY(srect, Math.max(0, r - inset), Math.max(0, r - inset)), this.strokePaint);
    }
  }

  private worldToScreen(x: number, y: number, vp: Viewport): { x: number; y: number } {
    return { x: (x - vp.x) * vp.zoom, y: (y - vp.y) * vp.zoom };
  }

  /** 用短线段模拟 1px 虚线（CanvasKit 的 DashPathEffect 跨版本不稳定）。 */
  private dashedRect(ctx: Canvas, x: number, y: number, w: number, h: number): void {
    const dash = 5;
    const gap = 4;
    const edges: Array<[number, number, number, number]> = [
      [x, y, x + w, y],
      [x + w, y, x + w, y + h],
      [x + w, y + h, x, y + h],
      [x, y + h, x, y],
    ];
    for (const [x1, y1, x2, y2] of edges) {
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len <= 0.5) continue;
      const ux = (x2 - x1) / len;
      const uy = (y2 - y1) / len;
      for (let t = 0; t < len; t += dash + gap) {
        const t2 = Math.min(len, t + dash);
        ctx.drawLine(x1 + ux * t, y1 + uy * t, x1 + ux * t2, y1 + uy * t2, this.overlayPaint);
      }
    }
  }

  /** S1：游离对象的 1px 虚线框——它在画板外，但仍然是你画布上的东西。 */
  private drawLooseMarks(ctx: Canvas, state: RenderState, looseSet: Set<NodeId>): void {
    if (looseSet.size === 0) return;
    const { doc, viewport: vp } = state;
    this.overlayPaint.setStyle(this.ck.PaintStyle.Stroke);
    this.overlayPaint.setShader(null);
    this.overlayPaint.setColor(this.color(BRAND));
    this.overlayPaint.setAlphaf(0.55);
    this.overlayPaint.setStrokeWidth(1);
    for (const id of looseSet) {
      const n = doc.nodes[id];
      if (!n || !n.visible) continue;
      const p = this.worldToScreen(n.x, n.y, vp);
      const w = n.w * vp.zoom;
      const h = n.h * vp.zoom;
      if (w < 1 || h < 1) continue;
      this.dashedRect(ctx, Math.round(p.x) + 0.5, Math.round(p.y) + 0.5, w, h);
    }
  }

  /** A4：拖到画板边界 8px 内，把那条边点亮——越界前先有反应。 */
  private drawEdgeHint(ctx: Canvas, state: RenderState): void {
    const hint = state.edgeHint;
    if (!hint) return;
    const f = state.doc.nodes[hint.frameId];
    if (!f) return;
    const vp = state.viewport;
    const p = this.worldToScreen(f.x, f.y, vp);
    const w = f.w * vp.zoom;
    const h = f.h * vp.zoom;
    this.overlayPaint.setStyle(this.ck.PaintStyle.Stroke);
    this.overlayPaint.setShader(null);
    this.overlayPaint.setColor(this.color(BRAND));
    this.overlayPaint.setAlphaf(0.95);
    this.overlayPaint.setStrokeWidth(2);
    if (hint.edge === 'left') ctx.drawLine(p.x, p.y, p.x, p.y + h, this.overlayPaint);
    else if (hint.edge === 'right') ctx.drawLine(p.x + w, p.y, p.x + w, p.y + h, this.overlayPaint);
    else if (hint.edge === 'top') ctx.drawLine(p.x, p.y, p.x + w, p.y, this.overlayPaint);
    else ctx.drawLine(p.x, p.y + h, p.x + w, p.y + h, this.overlayPaint);
    this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
  }

  private drawSelection(ctx: Canvas, state: RenderState): void {
    const { doc, viewport: vp, selection } = state;
    const selected = selection.map((id) => doc.nodes[id]).filter(Boolean);
    if (selected.length === 0) {
      if (state.hoverId) {
        const hovered = doc.nodes[state.hoverId];
        if (hovered) {
          // A1：悬停只给 1px 描边，不再铺半透明填充。
          // 填充会改掉被悬停内容的颜色（浅色卡片尤其明显），描边不碰内容本身；
          // 名称徽标由 CanvasView 的 DOM 覆盖层渲染，字号不随缩放变化。
          const p = this.worldToScreen(hovered.x, hovered.y, vp);
          this.overlayPaint.setShader(null);
          this.overlayPaint.setColor(this.color(BRAND));
          this.overlayPaint.setAlphaf(0.9);
          this.overlayPaint.setStyle(this.ck.PaintStyle.Stroke);
          this.overlayPaint.setStrokeWidth(1);
          ctx.drawRect(
            this.ck.XYWHRect(Math.round(p.x) + 0.5, Math.round(p.y) + 0.5, hovered.w * vp.zoom, hovered.h * vp.zoom),
            this.overlayPaint,
          );
          this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
        }
      }
      return;
    }

    this.overlayPaint.setStyle(this.ck.PaintStyle.Stroke);
    this.overlayPaint.setShader(null);
    for (const n of selected) {
      const p = this.worldToScreen(n.x, n.y, vp);
      this.overlayPaint.setColor(this.color(BRAND));
      this.overlayPaint.setAlphaf(1);
      this.overlayPaint.setStrokeWidth(n.type === 'frame' ? 1.5 : 1.5);
      ctx.drawRect(this.ck.XYWHRect(p.x - 0.5, p.y - 0.5, n.w * vp.zoom + 1, n.h * vp.zoom + 1), this.overlayPaint);
    }

    // 单选时绘制 8 个缩放手柄。
    if (selected.length === 1) {
      const n = selected[0];
      const p = this.worldToScreen(n.x, n.y, vp);
      const w = n.w * vp.zoom;
      const h = n.h * vp.zoom;
      const hs = 8;
      const pts = handlePoints({ x: p.x, y: p.y, w, h });
      this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
      for (const pt of pts) {
        this.overlayPaint.setColor(this.color('#FFFFFF'));
        ctx.drawRect(this.ck.XYWHRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs), this.overlayPaint);
        this.overlayPaint.setStyle(this.ck.PaintStyle.Stroke);
        this.overlayPaint.setColor(this.color(BRAND));
        this.overlayPaint.setStrokeWidth(1.5);
        ctx.drawRect(this.ck.XYWHRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs), this.overlayPaint);
        this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
      }
    }
  }

  /**
   * 吸附参考线：屏幕坐标系里画 1px 的线（缩放时永远清晰）。
   * 颜色用设计系统的危险色：它在浅底和白底画板上都能与品牌蓝/青色区分开，
   * 也不容易被误读成“选中框”。
   */
  private drawGuides(ctx: Canvas, state: RenderState): void {
    const guides = state.guides;
    if (!guides || guides.length === 0) return;
    const vp = state.viewport;
    for (const g of guides) {
      this.overlayPaint.setStyle(this.ck.PaintStyle.Stroke);
      this.overlayPaint.setShader(null);
      this.overlayPaint.setColor(this.color('#E5484D'));
      this.overlayPaint.setAlphaf(0.95);
      this.overlayPaint.setStrokeWidth(1);
      if (g.axis === 'x') {
        const x = Math.round((g.pos - vp.x) * vp.zoom) + 0.5;
        const y1 = (g.a - vp.y) * vp.zoom;
        const y2 = (g.b - vp.y) * vp.zoom;
        ctx.drawLine(x, y1, x, y2, this.overlayPaint);
      } else {
        const y = Math.round((g.pos - vp.y) * vp.zoom) + 0.5;
        const x1 = (g.a - vp.x) * vp.zoom;
        const x2 = (g.b - vp.x) * vp.zoom;
        ctx.drawLine(x1, y, x2, y, this.overlayPaint);
      }
    }
    this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
  }

  private drawPrototype(ctx: Canvas, state: RenderState): void {
    if (state.mode !== 'prototype') {
      if (state.linkDrag) this.drawLinkDrag(ctx, state);
      return;
    }
    const { doc, viewport: vp } = state;
    this.wirePaint.setShader(null);
    // 多页面：只画当前页内的连线，避免别的页面连线“飞”到这张画布上。
    const activeNodes = new Set<NodeId>();
    for (const f of state.frames ?? framesOf(doc)) {
      activeNodes.add(f.id);
      for (const d of descendantsOf(doc, f.id)) activeNodes.add(d.id);
    }

    const selectedId = state.selectedLinkId ?? null;
    const hoverId = state.hoverLinkId ?? null;
    // 选中的线最后画：否则会被相邻的普通线压住，看起来“选中了但没变化”。
    const ordered = [...doc.prototype.links].sort(
      (a, b) => (a.id === selectedId ? 1 : 0) - (b.id === selectedId ? 1 : 0),
    );

    for (const link of ordered) {
      const source = doc.nodes[link.sourceNodeId];
      if (!source || !activeNodes.has(source.id)) continue;
      const target = linkTargetFrame(doc, link);
      const isSel = link.id === selectedId;
      const isHover = link.id === hoverId;

      // 断链：目标是“落到画板”的动作（跳转/打开弹窗）但目标帧已不存在。用红色短断头明示。
      if (frameActions(link.action) && !target) {
        const c = linkCurve(source, null, 90);
        this.strokeDashed(ctx, c.sx, c.sy, c.tx, c.ty, '#E5484D', 1.6);
        this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
        this.overlayPaint.setColor(this.color('#E5484D'));
        ctx.drawCircle(c.tx, c.ty, 4, this.overlayPaint);
        continue;
      }

      // linkCurve 给的是世界坐标（与命中测试共用），画之前必须换算到屏幕，
      // 否则缩放/平移后整条线会跑偏——这个换算只做一次，别在下面的分支里重复。
      const wc = linkCurve(source, target ?? null);
      const c: Curve = {
        sx: (wc.sx - vp.x) * vp.zoom,
        sy: (wc.sy - vp.y) * vp.zoom,
        c1x: (wc.c1x - vp.x) * vp.zoom,
        c1y: (wc.c1y - vp.y) * vp.zoom,
        c2x: (wc.c2x - vp.x) * vp.zoom,
        c2y: (wc.c2y - vp.y) * vp.zoom,
        tx: (wc.tx - vp.x) * vp.zoom,
        ty: (wc.ty - vp.y) * vp.zoom,
      };
      const color = isSel || isHover ? BRAND : CYAN;
      const width = isSel ? 2.6 : isHover ? 2.2 : 2;

      // 返回 / 链接 / 滚动 / 变量 / 状态 / 弹窗关闭：没有落点帧，
      // 不画一条横穿画布的假连线，而是在热区右侧画一个短“回路”头。
      if (!target) {
        const sx = (source.x + source.w - vp.x) * vp.zoom;
        const sy = (source.y + source.h / 2 - vp.y) * vp.zoom;
        const ex = sx + 46;
        this.wirePaint.setColor(this.color(color));
        this.wirePaint.setAlphaf(isSel || isHover ? 1 : 0.9);
        this.wirePaint.setStrokeWidth(width);
        const pb = new this.ck.PathBuilder();
        pb.moveTo(sx, sy);
        pb.lineTo(ex, sy);
        const seg = pb.detach();
        pb.delete();
        ctx.drawPath(seg, this.wirePaint);
        seg.delete();
        // 箭头朝回（指向热区本身），一眼能看出是“回去”。
        this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
        this.overlayPaint.setColor(this.color(color));
        this.overlayPaint.setAlphaf(1);
        const ah = 7;
        const arrow = new this.ck.PathBuilder();
        arrow.moveTo(sx, sy);
        arrow.lineTo(sx + ah, sy - ah * 0.62);
        arrow.lineTo(sx + ah, sy + ah * 0.62);
        arrow.close();
        const ap = arrow.detach();
        arrow.delete();
        ctx.drawPath(ap, this.overlayPaint);
        ap.delete();
        if (isSel) {
          this.overlayPaint.setColor(this.color('#FFFFFF'));
          ctx.drawCircle(ex, sy, 6, this.overlayPaint);
          this.overlayPaint.setColor(this.color(color));
          ctx.drawCircle(ex, sy, 3.4, this.overlayPaint);
        }
        continue;
      }

      this.wirePaint.setColor(this.color(color));
      this.wirePaint.setAlphaf(isSel ? 1 : isHover ? 1 : 0.95);
      this.wirePaint.setStrokeWidth(width);
      this.strokeCurve(ctx, c);

      // 起点：白底 + 实心点，选中时加一圈外环。
      this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
      if (isSel) {
        this.overlayPaint.setColor(this.color(color));
        this.overlayPaint.setAlphaf(0.18);
        ctx.drawCircle(c.sx, c.sy, 9, this.overlayPaint);
        this.overlayPaint.setAlphaf(1);
      }
      this.overlayPaint.setColor(this.color('#FFFFFF'));
      ctx.drawCircle(c.sx, c.sy, 4.5, this.overlayPaint);
      this.overlayPaint.setColor(this.color(color));
      ctx.drawCircle(c.sx, c.sy, 2.6, this.overlayPaint);

      // 末端：选中时画成可拖的抓手（实心圆），否则仍是箭头。
      if (isSel) {
        this.overlayPaint.setColor(this.color('#FFFFFF'));
        ctx.drawCircle(c.tx, c.ty, 6.5, this.overlayPaint);
        this.overlayPaint.setColor(this.color(color));
        ctx.drawCircle(c.tx, c.ty, 4, this.overlayPaint);
      } else {
        const angle = Math.atan2(c.ty - c.sy, c.tx - c.sx);
        const ah = 8;
        const a1 = angle + Math.PI - 0.42;
        const a2 = angle + Math.PI + 0.42;
        const arrow = new this.ck.PathBuilder();
        arrow.moveTo(c.tx, c.ty);
        arrow.lineTo(c.tx + Math.cos(a1) * ah, c.ty + Math.sin(a1) * ah);
        arrow.lineTo(c.tx + Math.cos(a2) * ah, c.ty + Math.sin(a2) * ah);
        arrow.close();
        const arrowPath = arrow.detach();
        arrow.delete();
        this.overlayPaint.setColor(this.color(color));
        ctx.drawPath(arrowPath, this.overlayPaint);
        arrowPath.delete();
      }
    }

    // 高亮热区：让“哪里可点”在原型模式下一眼可见；同一热区只描一次。
    const outlined = new Set<NodeId>();
    for (const link of doc.prototype.links) {
      const source = doc.nodes[link.sourceNodeId];
      if (!source || !activeNodes.has(source.id) || outlined.has(source.id)) continue;
      outlined.add(source.id);
      const p = this.worldToScreen(source.x, source.y, vp);
      this.overlayPaint.setStyle(this.ck.PaintStyle.Stroke);
      this.overlayPaint.setColor(this.color(CYAN));
      this.overlayPaint.setAlphaf(0.9);
      this.overlayPaint.setStrokeWidth(1.2);
      ctx.drawRRect(
        this.ck.RRectXY(this.ck.XYWHRect(p.x - 2, p.y - 2, source.w * vp.zoom + 4, source.h * vp.zoom + 4), 6, 6),
        this.overlayPaint,
      );
      this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
    }

    if (state.linkDrag) this.drawLinkDrag(ctx, state);
  }

  /** 三次贝塞尔：画布连线与命中测试共用同一组控制点（见 model/prototype.ts）。 */
  private strokeCurve(ctx: Canvas, c: Curve): void {
    const pb = new this.ck.PathBuilder();
    pb.moveTo(c.sx, c.sy);
    pb.cubicTo(c.c1x, c.c1y, c.c2x, c.c2y, c.tx, c.ty);
    const path = pb.detach();
    pb.delete();
    ctx.drawPath(path, this.wirePaint);
    path.delete();
  }

  private strokeDashed(ctx: Canvas, sx: number, sy: number, tx: number, ty: number, color: string, width: number): void {
    this.wirePaint.setColor(this.color(color));
    this.wirePaint.setAlphaf(0.9);
    this.wirePaint.setStrokeWidth(width);
    const dist = Math.hypot(tx - sx, ty - sy);
    const steps = Math.max(1, Math.floor(dist / 10));
    for (let i = 0; i < steps; i += 2) {
      const t0 = i / steps;
      const t1 = Math.min(1, (i + 1) / steps);
      const p = new this.ck.PathBuilder();
      p.moveTo(sx + (tx - sx) * t0, sy + (ty - sy) * t0);
      p.lineTo(sx + (tx - sx) * t1, sy + (ty - sy) * t1);
      const seg = p.detach();
      p.delete();
      ctx.drawPath(seg, this.wirePaint);
      seg.delete();
    }
  }

  private drawLinkDrag(ctx: Canvas, state: RenderState): void {
    const drag = state.linkDrag;
    if (!drag) return;
    const { viewport: vp } = state;
    let sx: number;
    let sy: number;
    if (drag.retargetFrom) {
      // 改目标：从原来的箭头位置拖到新帧，视觉上就是“把箭头拽走”。
      sx = (drag.retargetFrom.x - vp.x) * vp.zoom;
      sy = (drag.retargetFrom.y - vp.y) * vp.zoom;
    } else {
      const source = state.doc.nodes[drag.sourceId];
      if (!source) return;
      sx = (source.x + source.w - vp.x) * vp.zoom;
      sy = (source.y + source.h / 2 - vp.y) * vp.zoom;
    }
    const tx = (drag.x - vp.x) * vp.zoom;
    const ty = (drag.y - vp.y) * vp.zoom;
    this.wirePaint.setColor(this.color(CYAN));
    this.wirePaint.setAlphaf(0.85);
    this.wirePaint.setStrokeWidth(2);
    // 虚线：CanvasKit 的 DashPathEffect 在部分版本不可用，这里用短线段模拟，保证跨版本稳定。
    const dist = Math.hypot(tx - sx, ty - sy);
    const steps = Math.max(1, Math.floor(dist / 10));
    for (let i = 0; i < steps; i += 2) {
      const t0 = i / steps;
      const t1 = Math.min(1, (i + 1) / steps);
      const p = new this.ck.PathBuilder();
      p.moveTo(sx + (tx - sx) * t0, sy + (ty - sy) * t0);
      p.lineTo(sx + (tx - sx) * t1, sy + (ty - sy) * t1);
      const seg = p.detach();
      p.delete();
      ctx.drawPath(seg, this.wirePaint);
      seg.delete();
    }
    this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
    this.overlayPaint.setColor(this.color(CYAN));
    ctx.drawCircle(tx, ty, 4, this.overlayPaint);
  }

  private drawMarquee(ctx: Canvas, rect: ScreenRect, vp: Viewport): void {
    const x = (rect.x - vp.x) * vp.zoom;
    const y = (rect.y - vp.y) * vp.zoom;
    const w = rect.w * vp.zoom;
    const h = rect.h * vp.zoom;
    this.overlayPaint.setStyle(this.ck.PaintStyle.Fill);
    this.overlayPaint.setColor(this.color(BRAND));
    this.overlayPaint.setAlphaf(0.08);
    ctx.drawRect(this.ck.XYWHRect(x, y, w, h), this.overlayPaint);
    this.overlayPaint.setStyle(this.ck.PaintStyle.Stroke);
    this.overlayPaint.setAlphaf(0.9);
    this.overlayPaint.setStrokeWidth(1);
    ctx.drawRect(this.ck.XYWHRect(x, y, w, h), this.overlayPaint);
  }

  dispose(): void {
    this.disposeSurface();
    this.fillPaint.delete();
    this.strokePaint.delete();
    this.shadowPaint.delete();
    this.overlayPaint.delete();
    this.wirePaint.delete();
  }
}

/** 8 个手柄的屏幕坐标：四角 + 四边中点。 */
export function handlePoints(rect: ScreenRect): Array<{ x: number; y: number; kind: string }> {
  const { x, y, w, h } = rect;
  return [
    { x, y, kind: 'nw' },
    { x: x + w / 2, y, kind: 'n' },
    { x: x + w, y, kind: 'ne' },
    { x: x + w, y: y + h / 2, kind: 'e' },
    { x: x + w, y: y + h, kind: 'se' },
    { x: x + w / 2, y: y + h, kind: 's' },
    { x, y: y + h, kind: 'sw' },
    { x, y: y + h / 2, kind: 'w' },
  ];
}

export const frameDescendantCount = (doc: AsoarDoc, frameId: NodeId): number =>
  descendantsOf(doc, frameId).length;
