import type { EditorStore } from '../model/store';
import { descendantsOf, frameContent, frameOf, isPageFrame } from '../model/geometry';
import { DEFAULT_FONT } from '../model/doc';
import { cssText, nodeStyle } from '../export/styles';
import type { SceneNode } from '../model/types';
import { curveMid, describeLink, linkCurve, linkTargetFrame } from '../model/prototype';
import { contextOf, displayText, resolveTemplate } from '../model/textResolve';
import { overflowOf } from '../model/textMetrics';
import { inputPlaceholderIds } from '../model/control';
import { hiddenByPanel } from '../model/panel';
import { checkboxCellStyle, checkboxOptionsOf, columnFormat, formatTableCell, statusCellStyle, tableCellInfo } from '../model/tableFormat';
import { isAutoSingleLineText } from '../model/autoSize';

const escHtml = (s: string): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * DOM 内容层：只承载文本、图片、帧标签与连线标签。
 * - 文本交给浏览器排版，中文 IME、字重、字距与导出 HTML 完全一致；
 * - 图元（矩形/椭圆/折线）由 CanvasKit 绘制，兼顾性能与矢量质量；
 * - 整层用一个 CSS transform 跟随视口，平移缩放是一次合成，不触发 React 重渲染。
 */
export class ContentLayer {
  private root: HTMLDivElement;
  private world: HTMLDivElement;
  /** S1：越界文本/图片的容器——不在画板裁剪盒里，才能“拖出去仍看得见”。 */
  private loose: HTMLDivElement;
  private empty: HTMLDivElement;
  private frameBoxes = new Map<string, { box: HTMLDivElement; tag: HTMLDivElement; name: HTMLSpanElement; dim: HTMLSpanElement; start: HTMLSpanElement }>();
  private nodeEls = new Map<string, HTMLElement>();
  private linkLabels = new Map<string, HTMLDivElement>();
  /** 单行输入的占位文案层：这些层只显示一行，超出用省略号。 */
  private inputPlaceholders = new Set<string>();
  private onFrameTagClick: (id: string) => void;
  private editingId: string | null = null;

  constructor(root: HTMLDivElement, onFrameTagClick: (id: string) => void) {
    this.root = root;
    this.onFrameTagClick = onFrameTagClick;
    this.world = document.createElement('div');
    this.world.className = 'as-content-world';
    root.appendChild(this.world);

    this.loose = document.createElement('div');
    this.loose.className = 'as-content-loose';
    this.world.appendChild(this.loose);

    this.empty = document.createElement('div');
    this.empty.className = 'as-canvas-empty';
    this.empty.innerHTML =
      '<div class="ace-icon">▢</div><div class="ace-title">画布还是空的</div><div class="ace-sub">用顶部「帧」工具拖出一个画板，或按 F 后拖拽</div>';
    root.appendChild(this.empty);
  }

  setEditing(id: string | null): void {
    this.editingId = id;
    for (const [nodeId, el] of this.nodeEls) {
      if (nodeId === id) el.style.visibility = 'hidden';
      else if (el.style.visibility === 'hidden') el.style.visibility = '';
    }
  }

  sync(store: EditorStore): void {
    const vp = store.viewport;
    this.inputPlaceholders = inputPlaceholderIds(store.doc);
    this.world.style.transform = `translate(${-vp.x * vp.zoom}px, ${-vp.y * vp.zoom}px) scale(${vp.zoom})`;

    const frames = store.pageFrames();
    this.empty.style.display = frames.length === 0 ? 'flex' : 'none';

    const liveFrames = new Set(frames.map((f) => f.id));
    for (const [id, entry] of this.frameBoxes) {
      if (!liveFrames.has(id)) {
        entry.box.remove();
        // 帧标签与 box 是并列挂在 world 下的兄弟节点，必须一起移除；
        // 只删 box 会让旧页/旧文档的帧标签永久留在画布上，并保留旧缩放的 1/zoom 变换，
        // 表现为同一个画板上叠出 N 个大小不一的「画板提示」。
        entry.tag.remove();
        this.frameBoxes.delete(id);
      }
    }

    const liveNodes = new Set<string>();

    for (const frame of frames) {
      // 隐藏的画板要整帧隐藏：renderer 已经跳过不可见帧，DOM 内容层也必须同步，
      // 否则画板背景和标签消失了，里面的文字/图片还留在画布上。
      if (!frame.visible) continue;
      let entry = this.frameBoxes.get(frame.id);
      if (!entry) {
        const box = document.createElement('div');
        box.className = 'as-frame-box';
        const tag = document.createElement('div');
        tag.className = 'as-frame-tag';
        const name = document.createElement('span');
        name.className = 'ft-name';
        const dim = document.createElement('span');
        dim.className = 'ft-dim';
        const start = document.createElement('span');
        start.className = 'ft-start';
        start.textContent = '起始';
        tag.append(name, dim, start);
        tag.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          this.onFrameTagClick(frame.id);
        });
        this.world.append(box, tag);
        entry = { box, tag, name, dim, start };
        this.frameBoxes.set(frame.id, entry);
      }

      const { box, tag } = entry;
      // 第十五轮：网页页面是无限画布，不做裁剪（内容永远属于这页）。
      // 第二十五轮 R10：画布打开「展开滚动区」后，滚动帧也不再裁剪（显示滚出可视区的部分）。
      const pageMode = isPageFrame(frame);
      const unfold = store.unfoldScroll === true;
      box.style.cssText = `position:absolute;left:${frame.x}px;top:${frame.y}px;width:${frame.w}px;height:${frame.h}px;overflow:${pageMode || unfold ? 'visible' : 'hidden'};border-radius:${Math.max(0, frame.radius)}px;pointer-events:none;`;
      box.dataset.page = pageMode ? '1' : '';
      tag.style.cssText = `position:absolute;left:${frame.x}px;top:${frame.y - 8}px;transform:translateY(-100%) scale(${1 / vp.zoom});transform-origin:left bottom;pointer-events:auto;`;
      tag.style.display = frame.visible ? '' : 'none';
      entry.name.textContent = frame.name;
      entry.dim.textContent = pageMode ? `${frame.w} × ${frame.h} · 自动` : `${frame.w} × ${frame.h}`;
      entry.start.style.display = store.doc.prototype.startFrameId === frame.id ? '' : 'none';
      tag.dataset.frameId = frame.id;

      // 越出画板的顶层子树：文本/图片要脱离裁剪盒渲染（与 renderer 的 looseIds 同口径）。
      // 页面帧不裁剪，所有子层都在自己的坐标系里画，没有“越界”这个概念。
      const looseIds = new Set<string>();
      for (const cid of pageMode ? [] : frame.children ?? []) {
        const child = store.doc.nodes[cid];
        if (!child || !child.visible) continue;
        const inside =
          child.x >= frame.x - 0.5 &&
          child.y >= frame.y - 0.5 &&
          child.x + child.w <= frame.x + frame.w + 0.5 &&
          child.y + child.h <= frame.y + frame.h + 0.5;
        if (inside) continue;
        for (const n of descendantsOf(store.doc, child.id, true)) {
          if (n.visible && !hiddenByPanel(store.doc, n.id)) looseIds.add(n.id);
        }
      }

      /* 第二十五轮 R13：幽灵模式下把隐藏层的文字 / 图片也画出来（35% 透明 + 虚线框，不可选）。 */
      const ghost = store.ghostHidden === true;
      for (const node of frameContent(store.doc, frame.id, ghost)) {
        // 第十一轮：动态面板只有激活状态参与渲染。CanvasKit 图元层已过滤，
        // DOM 内容层（文本/图片）必须同步过滤，否则三个状态的文字会叠在一起。
        if (hiddenByPanel(store.doc, node.id)) continue;
        if (node.type !== 'text' && node.type !== 'image') continue;
        if (!node.visible && !ghost) continue;
        liveNodes.add(node.id);
        // S1：越界节点的文本/图片放进不受画板 clipping 约束的容器，坐标按世界原点算。
        const isLoose = looseIds.has(node.id);
        const el = this.ensureNodeEl(node, isLoose ? this.loose : box);
        this.paintNode(el, node, isLoose ? 0 : frame.x, isLoose ? 0 : frame.y, store);
        if (!node.visible) {
          /* 幽灵态：半透明 + 虚线框，不参与点选。 */
          el.style.opacity = String(Math.max(0.12, node.opacity ?? 1) * 0.35);
          el.style.outline = '1px dashed #94A3B8';
        } else if (el.style.outline) {
          el.style.outline = '';
        }
        if (node.type === 'image' && node.image) {
          const asset = store.doc.assets[node.image.assetId];
          const img = el as HTMLImageElement;
          if (asset && img.getAttribute('src') !== asset.dataUrl) img.src = asset.dataUrl;
        }
      }
    }

    for (const [id, el] of this.nodeEls) {
      if (!liveNodes.has(id)) {
        el.remove();
        this.nodeEls.delete(id);
      }
    }

    this.syncLinkLabels(store);
  }

  private ensureNodeEl(node: SceneNode, box: HTMLDivElement): HTMLElement {
    let el = this.nodeEls.get(node.id);
    if (!el) {
      el = node.type === 'text' ? document.createElement('div') : document.createElement('img');
      el.className = 'as-text-node';
      el.setAttribute('data-node-id', node.id);
      (el as HTMLElement).style.pointerEvents = 'none';
      this.nodeEls.set(node.id, el);
    }
    if (el.parentElement !== box) box.appendChild(el);
    return el;
  }

  private paintNode(el: HTMLElement, node: SceneNode, frameX: number, frameY: number, store: EditorStore): void {
    const base = nodeStyle(node, frameX, frameY);
    if (node.type === 'text' && node.text) {
      const t = node.text;
      // 单行输入的占位文案：画布与导出/预览同一口径，超长只显示一行 + 省略号，
      // 不能沿用在普通文本上的 pre-wrap，否则会换行溢出输入框。
      const singleLine = this.inputPlaceholders.has(node.id) || isAutoSingleLineText(node);
      // 表格单元格：与导出同一口径（单行省略、状态圆点、金额/日期格式化、操作列多色动作）。
      const cell = tableCellInfo(store.doc, node.id);
      el.style.cssText = cssText({
        ...base,
        fontFamily: t.fontFamily ?? DEFAULT_FONT,
        fontSize: t.fontSize,
        fontWeight: t.fontWeight,
        fontStyle: t.italic ? 'italic' : 'normal',
        lineHeight: t.lineHeight,
        letterSpacing: t.letterSpacing,
        color: t.color,
        textAlign: t.align,
        whiteSpace: singleLine || cell ? 'nowrap' : 'pre-wrap',
        wordBreak: singleLine || cell ? 'normal' : 'break-word',
        ...(singleLine || cell ? { overflow: 'hidden', textOverflow: 'ellipsis' } : {}),
        margin: 0,
        padding: 0,
        pointerEvents: 'none',
      });
      // 第六轮 T5：画布显示解析后的真值（{{字段}} → 广州华信）；
      // 只有正在编辑的这个节点显示模板原文，避免误以为模板被覆盖掉了。
      const resolving = t.content.indexOf('{{') >= 0;
      let shown = this.editingId === node.id ? t.content : displayText(store.doc, node);
      let cellInner: string | null = null;
      delete el.dataset.tdot;
      delete el.dataset.tchk;
      el.style.removeProperty('--tchk-color');
      if (cell && this.editingId !== node.id) {
        const col = cell.col;
        const fmt = columnFormat(col);
        if (cell.isHeader && fmt === 'checkbox') {
          // 表头全选框：画布只画静态框（导出/预览里可点）；原表头文字照常显示在框右侧。
          if (checkboxOptionsOf(col).selectAll) el.dataset.tchk = 'all';
        } else if (!cell.isHeader) {
          if (fmt === 'status') {
            const st = statusCellStyle(col, t.content, t.color);
            if (st.dot) el.dataset.tdot = '1';
            else delete el.dataset.tdot;
          } else if (fmt === 'action') {
            const acts = col.actions ?? [];
            if (acts.length) {
              const gap = col.gap ?? 14;
              const sep = `<span style="display:inline-block;width:${gap}px"></span>`;
              cellInner = acts
                .map((a) => `<span style="color:${escHtml(a.color || col.color || t.color)}">${escHtml(a.name)}</span>`)
                .join(sep);
              shown = '';
            }
          } else if (fmt === 'checkbox') {
            // 与导出一致：原文命中 checkedValues → 勾选；缺省只显示框，showLabel 才带原文。
            const opt = checkboxOptionsOf(col);
            const cb = checkboxCellStyle(col, t.content, t.color);
            el.dataset.tchk = cb.checked ? '1' : '0';
            el.style.setProperty('--tchk-color', cb.color);
            shown = opt.showLabel ? displayText(store.doc, node) : '';
            if (opt.showLabel) el.style.color = cb.labelColor;
          } else {
            shown = formatTableCell(col, t.content);
          }
        }
      }
      if (cellInner !== null) {
        if (el.innerHTML !== cellInner) el.innerHTML = cellInner;
      } else if (el.textContent !== shown) {
        el.textContent = shown;
      }
      // 未定义字段：右上角红点 + 悬停提示（不静默吞掉原文）。
      if (resolving && this.editingId !== node.id) {
        const res = resolveTemplate(t.content, contextOf(store.doc, node));
        if (res.unknown.length) {
          el.dataset.unknown = '1';
          el.title = `未定义字段：${res.unknown.join('、')}`;
        } else {
          delete el.dataset.unknown;
          el.removeAttribute('title');
        }
      } else {
        delete el.dataset.unknown;
        el.removeAttribute('title');
      }
      // 第六轮 T0：装不下时右下角小三角（autoH 已撑高时不会出现）。
      // 单行占位文案靠省略号表达截断，不再画“装不下”三角。
      if (!singleLine && overflowOf(node) > 0.5) el.dataset.overflow = '1';
      else delete el.dataset.overflow;
      el.style.visibility = node.id === this.editingId ? 'hidden' : '';
    } else if (node.type === 'image' && node.image) {
      const img = el as HTMLImageElement;
      el.style.cssText = cssText({
        ...base,
        objectFit: node.image.fit,
        borderRadius: node.radius,
        pointerEvents: 'none',
      });
      img.alt = '';
      img.draggable = false;
    }
  }

  private syncLinkLabels(store: EditorStore): void {
    if (store.mode !== 'prototype') {
      for (const el of this.linkLabels.values()) el.remove();
      this.linkLabels.clear();
      return;
    }
    const vp = store.viewport;
    // 只显示当前页的连线标签。
    const activeFrames = new Set(store.pageFrames().map((f) => f.id));
    const live = new Set<string>();
    // 同一热区的第 N 条线，标签往下错开，避免完全重叠后看不出有几条。
    const stack = new Map<string, number>();
    for (const link of store.doc.prototype.links) {
      const source = store.doc.nodes[link.sourceNodeId];
      if (!source) continue;
      const sourceFrame = frameOf(store.doc, source.id);
      if (!sourceFrame || !activeFrames.has(sourceFrame.id)) continue;
      live.add(link.id);
      let el = this.linkLabels.get(link.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'as-link-label';
        this.root.appendChild(el);
        this.linkLabels.set(link.id, el);
      }
      const target = linkTargetFrame(store.doc, link);
      const c = linkCurve(source, target ?? null);
      // 有落点（跳转/弹窗）用曲线中点；回路类（返回/链接/滚动/变量/状态）标签贴到短线的右上方。
      const mid = target
        ? curveMid(c)
        : { x: source.x + source.w + 132, y: source.y + source.h / 2 - 30 };
      const idx = stack.get(link.sourceNodeId) ?? 0;
      stack.set(link.sourceNodeId, idx + 1);
      const sx = (mid.x - vp.x) * vp.zoom;
      const sy = (mid.y - vp.y) * vp.zoom + idx * 20;
      el.style.left = `${sx}px`;
      el.style.top = `${sy}px`;
      el.textContent = describeLink(store.doc, link);
      el.classList.toggle('hov', store.hoverLinkId === link.id);
      el.classList.toggle('sel', store.selectedLinkId === link.id);
      el.dataset.linkId = link.id;
      el.style.display = '';
    }
    for (const [id, el] of this.linkLabels) {
      if (!live.has(id)) {
        el.remove();
        this.linkLabels.delete(id);
      }
    }
  }

  destroy(): void {
    this.world.remove();
    this.empty.remove();
    for (const el of this.linkLabels.values()) el.remove();
    this.frameBoxes.clear();
    this.nodeEls.clear();
    this.linkLabels.clear();
  }
}

