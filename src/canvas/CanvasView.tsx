import { useEffect, useRef, useState } from 'react';
import CanvasKitInit from 'canvaskit-wasm';
import type { CanvasKit } from 'canvaskit-wasm';
// 由 Vite 处理为带哈希的静态资源：dev 走 /@fs，生产走 dist/assets，
// 从而在 Electron 的 asr:// 协议下也能正确取到 wasm。
import canvasKitWasmUrl from 'canvaskit-wasm/bin/canvaskit.wasm?url';
import { PRESETS, type PresetComponent } from '../model/presets';
import type { DragInfo, EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { CanvasRenderer, handlePoints } from './renderer';
import { ContentLayer } from './contentLayer';
import { TableRuler } from './TableRuler';
import { descendantsOf, frameOf, nodesBounds, rectIntersects, type Bounds } from '../model/geometry';
import {
  buildSnapLines,
  measureInFrame,
  snapBounds,
  snapEdge,
  type SnapGuide,
  type SnapLine,
} from '../model/snapping';
import { devicePresetById } from '../model/devices';
import type { NodeId, SceneNode } from '../model/types';
import { draggingPreset, setDraggingPreset } from '../model/dragState';
import { linkCurve } from '../model/prototype';
import { activeStateOf, isPanel, panelStateNodes } from '../model/panel';
import { ContextMenu, SEP, type MenuItem } from '../ui/ContextMenu';

/** CanvasKit 初始化只做一次：WASM 编译约 100–300ms，避免每次进入编辑器重复加载。 */
let ckPromise: Promise<CanvasKit> | null = null;
function getCanvasKit(): Promise<CanvasKit> {
  if (!ckPromise) {
    ckPromise = CanvasKitInit({
      locateFile: () => canvasKitWasmUrl,
    }) as unknown as Promise<CanvasKit>;
  }
  return ckPromise;
}

type DragState =
  | { kind: 'pan'; lastX: number; lastY: number }
  | { kind: 'move'; lastWorld: { x: number; y: number }; moved: boolean; targets: SnapLine[]; host: SceneNode | null }
  | { kind: 'marquee'; start: { x: number; y: number }; current: { x: number; y: number } }
  // 第二十四轮：AI 框选（拖一个虚线框把区域内的对象交给 AI 面板改）
  | { kind: 'region'; start: { x: number; y: number }; current: { x: number; y: number } }
  | {
      kind: 'resize';
      id: string;
      handle: string;
      start: { x: number; y: number };
      orig: Bounds;
      changed: boolean;
      targets: SnapLine[];
      host: SceneNode | null;
    }
  | { kind: 'create'; tool: 'frame' | 'rect' | 'ellipse' | 'line' | 'text'; start: { x: number; y: number }; current: { x: number; y: number } }
  | { kind: 'link'; sourceId: string; current: { x: number; y: number }; moved: boolean }
  // 第四轮（S3）：拖已有连线的末端改目标。retargetFrom 是原箭头所在的世界坐标。
  | { kind: 'linkend'; linkId: string; retargetFrom: { x: number; y: number }; current: { x: number; y: number } };

/** 吸附阈值：6 屏幕像素（等比换算到世界坐标），按主流设计工具的通行手感取值。 */
const SNAP_PX = 6;
const snapTolerance = (zoom: number): number => SNAP_PX / Math.max(0.05, zoom);

/** 单边吸附结果 → 参考线段（沿线延伸到对象与目标的最小/最大范围）。 */
const guideOf = (line: SnapLine, bounds: Bounds): SnapGuide =>
  line.axis === 'x'
    ? {
        axis: 'x',
        pos: line.pos,
        a: Math.min(line.from, bounds.y),
        b: Math.max(line.to, bounds.y + bounds.h),
        kind: line.kind,
      }
    : {
        axis: 'y',
        pos: line.pos,
        a: Math.min(line.from, bounds.x),
        b: Math.max(line.to, bounds.x + bounds.w),
        kind: line.kind,
      };

const normalizeRect = (a: { x: number; y: number }, b: { x: number; y: number }): Bounds => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(b.x - a.x),
  h: Math.abs(b.y - a.y),
});

const isTypingTarget = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

export function CanvasView({ store }: { store: EditorStore }): JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const layerObjRef = useRef<ContentLayer | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const spaceRef = useRef(false);
  const rafRef = useRef(0);
  const sizeRef = useRef({ w: 0, h: 0 });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState('default');
  // S2：从组件库拖入时的落点预览（画板内=可放置，画板外=拒绝）。
  const [dropGhost, setDropGhost] = useState<{
    preset: PresetComponent;
    x: number;
    y: number;
    inside: boolean;
  } | null>(null);
  // S4：画布右键菜单；items 在打开时一次性算好，保证禁用态与当前选区一致。
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  /* ---------------- 初始化：CanvasKit + 内容层 ---------------- */
  useEffect(() => {
    let alive = true;
    let renderer: CanvasRenderer | null = null;
    let layer: ContentLayer | null = null;
    let observer: ResizeObserver | null = null;

    const schedule = () => {
      if (rafRef.current) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        if (!renderer || !layer) return;
        const drag = dragRef.current;
        const marquee =
          drag?.kind === 'marquee' || drag?.kind === 'region'
            ? normalizeRect(drag.start, drag.current)
            : null;
        const linkDrag =
          drag?.kind === 'link'
            ? { sourceId: drag.sourceId, x: drag.current.x, y: drag.current.y, retargetFrom: null }
            : drag?.kind === 'linkend'
              ? { sourceId: '', x: drag.current.x, y: drag.current.y, retargetFrom: drag.retargetFrom }
              : null;
        renderer.draw({
          doc: store.doc,
          viewport: store.viewport,
          selection: store.selection,
          hoverId: store.hoverId,
          mode: store.mode,
          frames: store.pageFrames(),
          marquee,
          linkDrag,
          highlightFrameId: null,
          isolationRootId: store.isolationRootId,
          guides: store.snapGuides,
          // S1：游离层要突破画板裁剪继续画，并带虚线标记。
          looseIds: store.looseRoots().map((n) => n.id),
          // 第二十五轮 R10：展开滚动区（滚动帧不被裁掉）。
          unfoldScroll: store.unfoldScroll,
          // 第二十五轮 R13：幽灵显示隐藏层。
          ghostHidden: store.ghostHidden,
          // A4：贴边时点亮对应的画板边。
          edgeHint:
            store.dragInfo?.nearEdge && store.dragInfo.frameId
              ? { frameId: store.dragInfo.frameId, edge: store.dragInfo.nearEdge }
              : null,
          selectedLinkId: store.selectedLinkId,
          hoverLinkId: store.hoverLinkId,
        });
        layer.sync(store);
        layer.setEditing(store.editingTextId);
      });
    };

    getCanvasKit()
      .then((ck) => {
        if (!alive || !canvasRef.current || !layerRef.current) return;
        renderer = new CanvasRenderer(ck, canvasRef.current);
        layer = new ContentLayer(layerRef.current, (id) => store.setSelection([id]));
        rendererRef.current = renderer;
        layerObjRef.current = layer;

        const stage = stageRef.current!;
        const resize = () => {
          const rect = stage.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) return;
          sizeRef.current = { w: rect.width, h: rect.height };
          store.setStageSize(rect.width, rect.height);
          renderer!.resize(rect.width, rect.height, window.devicePixelRatio || 1);
          // 第八轮：画布顶部有 40px 浮动工具坞，首屏留 84 边距，画板标题不会被压住。
          if (store.fitQueued) store.focusFirstFrame(rect.width, rect.height, 84);
          schedule();
        };
        observer = new ResizeObserver(resize);
        observer.observe(stage);
        resize();
        setReady(true);
        schedule();
      })
      .catch((err) => {
        console.error('[Asoar] CanvasKit 初始化失败', err);
        setError('画布引擎加载失败：' + (err instanceof Error ? err.message : String(err)));
      });

    const unsub = store.subscribe(schedule);

    return () => {
      alive = false;
      unsub();
      observer?.disconnect();
      cancelAnimationFrame(rafRef.current);
      layer?.destroy();
      renderer?.dispose();
      rendererRef.current = null;
      layerObjRef.current = null;
    };
  }, [store]);

  /* ---------------- 指针坐标 ---------------- */
  const toScreen = (e: { clientX: number; clientY: number }) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const toWorld = (p: { x: number; y: number }) => ({
    x: store.viewport.x + p.x / store.viewport.zoom,
    y: store.viewport.y + p.y / store.viewport.zoom,
  });

  /** A4：把当前拖拽的包围盒写进 store，松手时清空。 */
  const pushDragReadout = (ids: NodeId[], host: SceneNode | null): void => {
    const b = nodesBounds(store.moveSet(ids));
    if (!b) {
      store.setDragInfo(null);
      return;
    }
    const loose = ids.some((id) => store.isLoose(id));
    let nearEdge: DragInfo['nearEdge'] = null;
    if (host) {
      const pad = 8 / Math.max(0.05, store.viewport.zoom);
      const dist = [
        ['left', b.x - host.x],
        ['right', host.x + host.w - (b.x + b.w)],
        ['top', b.y - host.y],
        ['bottom', host.y + host.h - (b.y + b.h)],
      ] as Array<['left' | 'right' | 'top' | 'bottom', number]>;
      const near = dist.filter(([, d]) => d <= pad).sort((a, c) => a[1] - c[1])[0];
      if (near) nearEdge = near[0];
    }
    store.setDragInfo({
      x: Math.round(b.x),
      y: Math.round(b.y),
      w: Math.round(b.w),
      h: Math.round(b.h),
      loose,
      nearEdge,
      frameId: host?.id ?? null,
    });
  };

  const hitHandle = (screen: { x: number; y: number }): { handle: string; node: SceneNode } | null => {
    if (store.selection.length !== 1) return null;
    const node = store.doc.nodes[store.selection[0]];
    if (!node) return null;
    const vp = store.viewport;
    const rect = { x: (node.x - vp.x) * vp.zoom, y: (node.y - vp.y) * vp.zoom, w: node.w * vp.zoom, h: node.h * vp.zoom };
    for (const pt of handlePoints(rect)) {
      if (Math.abs(screen.x - pt.x) <= 7 && Math.abs(screen.y - pt.y) <= 7) return { handle: pt.kind, node };
    }
    return null;
  };

  /* ---------------- 指针交互 ---------------- */
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!rendererRef.current) return;
    const screen = toScreen(e);
    const world = toWorld(screen);
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    // 平移：中键 / 空格 / 手型工具
    if (e.button === 1 || spaceRef.current || store.tool === 'hand') {
      dragRef.current = { kind: 'pan', lastX: screen.x, lastY: screen.y };
      setCursor('grabbing');
      store.setHover(null);
      return;
    }
    if (e.button !== 0) return;

    // 第二十四轮：AI 框选——拖出虚线框，松手时把区域内对象交给 AI 面板（不改选区）。
    if (store.tool === 'ai-region') {
      dragRef.current = { kind: 'region', start: world, current: world };
      return;
    }

    if (store.tool === 'frame' || store.tool === 'rect' || store.tool === 'ellipse' || store.tool === 'line' || store.tool === 'text') {
      dragRef.current = { kind: 'create', tool: store.tool, start: world, current: world };
      return;
    }

    // 原型模式：先认线，再认元素。线很细，用户却常常想点它——所以连线优先。
    if (store.mode === 'prototype') {
      const line = store.linkAt(world.x, world.y);
      if (line) {
        store.setSelectedLink(line.link.id);
        if (line.endpoint) {
          const link = line.link;
          const target = link.targetFrameId ? store.doc.nodes[link.targetFrameId] : null;
          const source = store.doc.nodes[link.sourceNodeId];
          if (source) {
            const c = linkCurve(source, target ?? null);
            dragRef.current = {
              kind: 'linkend',
              linkId: link.id,
              retargetFrom: { x: c.tx, y: c.ty },
              current: world,
            };
          }
        }
        return;
      }
      const hit = store.hitTest(world.x, world.y);
      if (hit && hit.type !== 'frame') {
        store.setSelection([hit.id]);
        store.setSelectedLink(null);
        dragRef.current = { kind: 'link', sourceId: hit.id, current: world, moved: false };
        return;
      }
      if (hit?.type === 'frame') {
        store.setSelection([hit.id]);
        store.setSelectedLink(null);
        return;
      }
      store.setSelection([]);
      store.setSelectedLink(null);
      dragRef.current = { kind: 'marquee', start: world, current: world };
      return;
    }

    const handle = hitHandle(screen);
    if (handle) {
      store.begin('缩放');
      const excluded = new Set(store.moveSet([handle.node.id]).map((n) => n.id));
      dragRef.current = {
        kind: 'resize',
        id: handle.node.id,
        handle: handle.handle,
        start: world,
        orig: { x: handle.node.x, y: handle.node.y, w: handle.node.w, h: handle.node.h },
        changed: false,
        targets: buildSnapLines(store.doc, store.pageFrames(), excluded),
        host: frameOf(store.doc, handle.node.id),
      };
      return;
    }

    // 单击走 selectableAt：未进入容器时选中的是“整体”（组件/编组），
    // 只有双击进入容器后，才会逐层选中内部图层。
    const hit = store.selectableAt(world.x, world.y);
    if (hit) {
      // 点到当前隔离容器的外部：先退出隔离，再按整体选择处理（常见工具一致）。
      if (store.isolationRootId && !store.isInIsolation(hit.id)) store.exitIsolation();
      if (e.shiftKey) store.toggleSelection(hit.id);
      else if (!store.selection.includes(hit.id)) store.setSelection([hit.id]);
      // 拖动需要超过阈值才进入历史，避免单击就产生一条撤销记录。
      // 候选线在按下时一次性算好：拖动中其他对象不会动，逐帧重算只是浪费。
      const excluded = new Set(store.moveSet(store.selection).map((n) => n.id));
      dragRef.current = {
        kind: 'move',
        lastWorld: world,
        moved: false,
        targets: buildSnapLines(store.doc, store.pageFrames(), excluded),
        host: frameOf(store.doc, hit.id),
      };
      return;
    }

    if (!e.shiftKey) store.setSelection([]);
    dragRef.current = { kind: 'marquee', start: world, current: world };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const screen = toScreen(e);
    const world = toWorld(screen);

    if (!drag) {
      // 原型模式：线比元素细，悬停先认线，让“这条线能点”有明确反馈。
      if (store.mode === 'prototype') {
        const line = store.linkAt(world.x, world.y);
        store.setHoverLink(line?.link.id ?? null);
        store.setHover(null);
        setCursor(line ? 'pointer' : 'default');
        return;
      }
      // 悬停高亮：只在 select 工具下计算，避免绘制工具时误导。
      if (store.tool === 'select') {
        // 悬停高亮与单击选择保持同一口径，避免“高亮的是子节点、选中的是整体”。
        const hit = store.selectableAt(world.x, world.y);
        store.setHover(hit?.id ?? null);
      } else if (store.hoverId) {
        store.setHover(null);
      }
      return;
    }

    switch (drag.kind) {
      case 'pan': {
        const vp = store.viewport;
        store.setViewport({
          x: vp.x - (screen.x - drag.lastX) / vp.zoom,
          y: vp.y - (screen.y - drag.lastY) / vp.zoom,
          zoom: vp.zoom,
        });
        drag.lastX = screen.x;
        drag.lastY = screen.y;
        break;
      }
      case 'move': {
        const rawDx = world.x - drag.lastWorld.x;
        const rawDy = world.y - drag.lastWorld.y;
        if (!drag.moved && Math.hypot(rawDx, rawDy) * store.viewport.zoom < 2) return;
        if (!drag.moved) {
          drag.moved = true;
          store.begin('移动');
        }
        let dx = rawDx;
        let dy = rawDy;
        const moving = store.moveSet(store.selection);
        const b = nodesBounds(moving);
        if (b) {
          const proposed = { x: b.x + rawDx, y: b.y + rawDy, w: b.w, h: b.h };
          if (!e.altKey) {
            const snap = snapBounds(proposed, drag.targets, snapTolerance(store.viewport.zoom));
            dx += snap.dx;
            dy += snap.dy;
            store.setSnap(
              snap.guides,
              measureInFrame({ ...proposed, x: proposed.x + snap.dx, y: proposed.y + snap.dy }, drag.host),
            );
          } else {
            // 按住 Alt 临时关掉吸附：参考线与测距也不再出现，避免“到底吸没吸”的猜疑。
            store.setSnap([], measureInFrame(proposed, drag.host));
          }
        }
        store.moveSelection(dx, dy);
        drag.lastWorld = world;
        store.touch();
        // A4：拖动全程给 W×H / X·Y，越界时读数转警示色。
        if (drag.moved) pushDragReadout(store.selection, drag.host);
        break;
      }
      case 'resize': {
        const dx = world.x - drag.start.x;
        const dy = world.y - drag.start.y;
        const o = drag.orig;
        let x = o.x;
        let y = o.y;
        let w = o.w;
        let h = o.h;
        if (drag.handle.includes('e')) w = o.w + dx;
        if (drag.handle.includes('w')) {
          w = o.w - dx;
          x = o.x + dx;
        }
        if (drag.handle.includes('s')) h = o.h + dy;
        if (drag.handle.includes('n')) {
          h = o.h - dy;
          y = o.y + dy;
        }
        if (w < 8) {
          w = 8;
          if (drag.handle.includes('w')) x = o.x + o.w - 8;
        }
        if (h < 8) {
          h = 8;
          if (drag.handle.includes('n')) y = o.y + o.h - 8;
        }

        // 只吸正在拖的那条边/两条边：吸整块会让“改尺寸”变成“平移”。
        const guides: SnapGuide[] = [];
        const tol = snapTolerance(store.viewport.zoom);
        if (!e.altKey) {
          if (drag.handle.includes('e')) {
            const s = snapEdge(x + w, drag.targets, 'x', tol);
            if (s.guide) {
              w = s.value - x;
              guides.push(guideOf(s.guide, { x, y, w, h }));
            }
          }
          if (drag.handle.includes('w')) {
            const s = snapEdge(x, drag.targets, 'x', tol);
            if (s.guide) {
              w = w + (x - s.value);
              x = s.value;
              guides.push(guideOf(s.guide, { x, y, w, h }));
            }
          }
          if (drag.handle.includes('s')) {
            const s = snapEdge(y + h, drag.targets, 'y', tol);
            if (s.guide) {
              h = s.value - y;
              guides.push(guideOf(s.guide, { x, y, w, h }));
            }
          }
          if (drag.handle.includes('n')) {
            const s = snapEdge(y, drag.targets, 'y', tol);
            if (s.guide) {
              h = h + (y - s.value);
              y = s.value;
              guides.push(guideOf(s.guide, { x, y, w, h }));
            }
          }
        }
        if (w < 8) w = 8;
        if (h < 8) h = 8;
        store.resizeNode(drag.id, { x, y, w, h });
        store.setSnap(guides, measureInFrame({ x, y, w, h }, drag.host));
        drag.changed = true;
        store.touch();
        pushDragReadout([drag.id], drag.host);
        break;
      }
      case 'marquee': {
        drag.current = world;
        const rect = normalizeRect(drag.start, drag.current);
        const picked: string[] = [];
        for (const frame of store.pageFrames()) {
          if (!frame.visible) continue;
          for (const n of descendantsOf(store.doc, frame.id)) {
            if (!n.visible || n.locked) continue;
            if (!rectIntersects(rect, n)) continue;
            // 框选也只收“整体”：否则拖一个框会把组件内部的文字/矩形也塞进选择集，
            // 后续拖动/改样式就会出现“选了很多碎片”的观感（与单击口径不一致）。
            const outer = store.outermostId(n.id);
            if (outer && !picked.includes(outer)) picked.push(outer);
          }
        }
        store.setSelection(picked);
        store.touch();
        break;
      }
      case 'create':
      case 'link':
      case 'linkend':
      case 'region': {
        drag.current = world;
        store.touch();
        break;
      }
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    store.clearSnap();
    store.setDragInfo(null);
    setCursor(spaceRef.current ? 'grab' : 'default');
    if (!drag) return;
    const screen = toScreen(e);
    const world = toWorld(screen);

    if (drag.kind === 'move') {
      if (drag.moved) {
        store.markChanged();
        store.commit();
      } else {
        store.cancel();
        // 未移动视为单击：若点击的是文本，双击在 onDoubleClick 里处理。
      }
    } else if (drag.kind === 'resize') {
      if (drag.changed) {
        store.markChanged();
        store.commit();
      } else store.cancel();
    } else if (drag.kind === 'marquee') {
      // 选择在移动过程中已实时更新。
    } else if (drag.kind === 'create') {
      const rect = normalizeRect(drag.start, drag.current);
      const tiny = rect.w < 4 && rect.h < 4;
      const preset = devicePresetById(store.framePresetId);
      const bounds = tiny
        ? drag.tool === 'frame'
          ? { x: drag.start.x, y: drag.start.y, w: preset?.w ?? 390, h: preset?.h ?? 844 }
          : drag.tool === 'text'
            ? { x: drag.start.x, y: drag.start.y, w: 220, h: 42 }
            : { x: drag.start.x, y: drag.start.y, w: 140, h: 140 }
        : rect;
      store.run(drag.tool === 'frame' ? '新建帧' : '新建图形', () => {
        if (drag.tool === 'frame') store.addFrame(bounds);
        else store.addShape(drag.tool, bounds);
      });
      store.setTool('select');
    } else if (drag.kind === 'region') {
      // 第二十四轮：AI 框选松手 → 收集区域内顶层对象 → 设范围并打开 AI 面板。
      const rect = normalizeRect(drag.start, drag.current);
      if (rect.w < 6 || rect.h < 6) {
        store.showHint('拖一个框，圈出要改的区域');
        return;
      }
      const picked: NodeId[] = [];
      for (const frame of store.pageFrames()) {
        if (!frame.visible) continue;
        for (const n of descendantsOf(store.doc, frame.id)) {
          if (!n.visible || n.locked) continue;
          if (!rectIntersects(rect, n)) continue;
          const outer = store.outermostId(n.id);
          if (outer && !picked.includes(outer)) picked.push(outer);
        }
      }
      if (!picked.length) {
        store.showHint('框里没有对象，换个位置再框一次');
        return;
      }
      store.setAiRegion(rect, picked);
      store.setTool('select');
      store.openAi();
      store.showHint(`已圈选区域 · ${picked.length} 个对象，在右栏告诉 AI 怎么改`);
    } else if (drag.kind === 'link') {
      const target = store.frameAt(world.x, world.y);
      const source = store.doc.nodes[drag.sourceId];
      const sourceFrame = source ? frameOf(store.doc, source.id) : null;
      if (target && sourceFrame && target.id !== sourceFrame.id) {
        store.addLink(drag.sourceId, target.id);
      } else if (source && target && sourceFrame?.id === target.id) {
        store.showHint('请把连线拖到另一个帧上');
      }
    } else if (drag.kind === 'linkend') {
      // 松手落在哪个帧，就把这条线的目标改成它；落在空白处视为放弃，原目标保持不变。
      const target = store.frameAt(world.x, world.y);
      if (target) store.retargetLink(drag.linkId, target.id);
    }
  };

  /* ---------------- S4 右键菜单 ---------------- */
  const selectionMenu = (): MenuItem[] => {
    const sel = store.selection;
    const single = store.singleSelected();
    const canComponent =
      !!single &&
      single.type !== 'frame' &&
      !single.isComponent &&
      !single.instanceOf &&
      !store.instanceRootOf(single.id);
    const looseCount = store.looseRoots().length;
    return [
      {
        label: '✦ 让 AI 改这个',
        onSelect: () => store.openAi({ scope: { kind: 'selection' } }),
      },
      SEP,
      { label: '复制', shortcut: 'Ctrl+C', onSelect: () => store.copySelection() },
      { label: '复制名称', disabled: !single, onSelect: () => single && store.copyNodeName(single.id) },
      { label: '复制文字', disabled: !single, onSelect: () => single && store.copyNodeText(single.id) },
      { label: '剪切', shortcut: 'Ctrl+X', onSelect: () => store.cutSelection() },
      { label: '粘贴', shortcut: 'Ctrl+V', disabled: !store.canPaste(), onSelect: () => store.paste() },
      { label: '重复', shortcut: 'Ctrl+D', onSelect: () => store.duplicateSelection() },
      SEP,
      { label: '创建组件', disabled: !canComponent, onSelect: () => store.createComponentFromSelection() },
      { label: '编组', shortcut: 'Ctrl+G', disabled: sel.length < 2, onSelect: () => store.groupSelection() },
      {
        label: '取消编组',
        shortcut: 'Ctrl+Shift+G',
        disabled: !single || single.type !== 'group',
        onSelect: () => store.ungroupSelection(),
      },
      {
        label: '创建动态面板',
        shortcut: 'Ctrl+Alt+P',
        disabled: sel.length === 0,
        onSelect: () => store.createPanelFromSelection(),
      },
      {
        label: '新增面板状态',
        disabled: !single || !isPanel(single),
        onSelect: () => single && store.addPanelState(single.id),
      },
      SEP,
      { label: '置于顶层', shortcut: 'Ctrl+Shift+]', onSelect: () => store.reorderSelection('front') },
      { label: '上移一层', shortcut: 'Ctrl+]', onSelect: () => store.reorderSelection('forward') },
      { label: '下移一层', shortcut: 'Ctrl+[', onSelect: () => store.reorderSelection('backward') },
      { label: '置于底层', shortcut: 'Ctrl+Shift+[', onSelect: () => store.reorderSelection('back') },
      SEP,
      { label: '隐藏', shortcut: 'Ctrl+Shift+H', onSelect: () => sel.forEach((id) => store.toggleVisible(id)) },
      { label: '锁定', shortcut: 'Ctrl+Shift+L', onSelect: () => sel.forEach((id) => store.toggleLocked(id)) },
      ...(looseCount > 0
        ? [SEP, { label: `收拢 ${looseCount} 个画板外对象`, onSelect: () => store.gatherLoose() }]
        : []),
      SEP,
      { label: '删除', shortcut: 'Delete', danger: true, onSelect: () => store.deleteSelection() },
    ];
  };

  const blankMenu = (world: { x: number; y: number }): MenuItem[] => {
    const preset = devicePresetById(store.framePresetId);
    return [
      {
        label: `新建画板 ${preset?.w ?? 390} × ${preset?.h ?? 844}`,
        onSelect: () =>
          store.run('新建帧', () =>
            store.addFrame({ x: Math.round(world.x), y: Math.round(world.y), w: preset?.w ?? 390, h: preset?.h ?? 844 }),
          ),
      },
      { label: '粘贴', shortcut: 'Ctrl+V', disabled: !store.canPaste(), onSelect: () => store.paste() },
      SEP,
      {
        label: store.activeFrame() ? '✦ 用 AI 改这个画板' : '✦ 用 AI 改这个页面',
        onSelect: () => store.openAi({ scope: store.activeFrame() ? { kind: 'frame' } : { kind: 'page' } }),
      },
      SEP,
      { label: '全选', shortcut: 'Ctrl+A', onSelect: () => store.selectAll() },
      { label: '适应全部', shortcut: 'Ctrl+1', onSelect: () => store.fitTo(store.stageSize.w, store.stageSize.h) },
    ];
  };

  const openCanvasMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const world = toWorld(toScreen(e));
    const hit = store.selectableAt(world.x, world.y);
    // 右键口径：先完成选中，再给针对这块内容的入口。
    if (hit) {
      if (!store.selection.includes(hit.id)) store.setSelection([hit.id]);
    } else {
      store.setSelection([]);
    }
    setMenu({ x: e.clientX, y: e.clientY, items: hit ? selectionMenu() : blankMenu(world) });
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {    const world = toWorld(toScreen(e));
    // 这里必须用 hitTest（最深节点），与单击的 selectableAt 刻意相反：
    // - 双击文字 → 直接进入文字编辑（不管它在不在组件里）；
    // - 双击容器 → 进入容器（isolation），之后单击才能选中容器内部的图层。
    const hit = store.hitTest(world.x, world.y);
    if (!hit || hit.type === 'frame') return;
    if (hit.type === 'text') {
      // 第十七轮：文字在容器（浮窗容器 / 动态面板状态 / 组件 / 编组）里时，
      // 一次双击 = 先进入所在容器 + 直接进入该文字编辑（Esc 后退回容器内选图层）。
      if (!store.isolationRootId || !store.isInIsolation(hit.id)) {
        const cont = store.containerOf(hit.id);
        if (cont && cont.id !== hit.id && cont.type !== 'frame' && store.isolationRootId !== cont.id) {
          store.enterIsolation(cont.id);
        }
      }
      store.setSelection([hit.id]);
      store.setEditingText(hit.id);
      return;
    }
    const container = hit.children?.length ? hit : store.containerOf(hit.id);
    if (container && container.type !== 'frame') store.enterIsolation(container.id);
  };

  /* ---------------- 滚轮：Ctrl 缩放 / 普通滚轮平移 ---------------- */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      const rect = stage.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * 0.0022);
        store.zoomAt(factor, sx, sy);
      } else {
        const vp = store.viewport;
        store.setViewport({
          x: vp.x + e.deltaX / vp.zoom,
          y: vp.y + e.deltaY / vp.zoom,
          zoom: vp.zoom,
        });
      }
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [store]);

  /* ---------------- 空格临时抓手 ----------------
   * 其余键位统一由 ui/shortcuts.ts 的 useEditorShortcuts 处理：
   * 只有“空格按下期间拖拽平移”需要画布内部的 ref，不能搬走。
   */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.code !== 'Space') return;
      if (!spaceRef.current) {
        spaceRef.current = true;
        setCursor('grab');
      }
      e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      spaceRef.current = false;
      if (!dragRef.current) setCursor(store.tool === 'hand' ? 'grab' : 'default');
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [store]);

  useEffect(() => {
    if (store.tool === 'hand') setCursor('grab');
    else if (cursor === 'grab' || cursor === 'grabbing') setCursor('default');
  }, [store.tool, cursor]);

  // S2：拖拽被 Esc 取消或拖到窗口外时，浏览器只发 dragend——在这里收尾，避免预览残留。
  useEffect(() => {
    const end = () => {
      setDropGhost(null);
      setDraggingPreset(null);
    };
    window.addEventListener('dragend', end);
    window.addEventListener('drop', end);
    return () => {
      window.removeEventListener('dragend', end);
      window.removeEventListener('drop', end);
    };
  }, []);

  return (
    <div
      ref={stageRef}
      className="as-stage"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={onDoubleClick}
      onContextMenu={openCanvasMenu}
      onPointerLeave={() => store.setHover(null)}
      onDragOver={(e) => {
        // S2：只有组件库带自定义 type 的拖拽才接受，避免抢掉文件/文本拖放。
        if (!e.dataTransfer.types.includes('text/asor-preset')) return;
        const preset = PRESETS.find((p) => p.id === draggingPreset());
        if (!preset) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const vp = store.viewport;
        const world = { x: (e.clientX - rect.left) / vp.zoom + vp.x, y: (e.clientY - rect.top) / vp.zoom + vp.y };
        // 第十七轮：正在容器里编辑时，落点与裁剪按当前容器（浮窗 / 动态面板状态 / 组件）算。
        const iso = store.editingContainer();
        const frame = iso ?? store.frameAt(world.x, world.y);
        if (frame) {
          // 预览位置与真正落点同口径（insertPreset 的夹取规则），所见即所得。
          setDropGhost({
            preset,
            x: Math.min(Math.max(frame.x, world.x), frame.x + frame.w - preset.w),
            y: Math.min(Math.max(frame.y, world.y), frame.y + frame.h - preset.h),
            inside: true,
          });
        } else {
          setDropGhost({ preset, x: world.x, y: world.y, inside: false });
        }
      }}
      onDragLeave={(e) => {
        // 只在真正离开画布时清掉预览（子元素之间移动不算）。
        const next = e.relatedTarget as Node | null;
        if (next && stageRef.current?.contains(next)) return;
        setDropGhost(null);
      }}
      onDrop={(e) => {
        const pid = e.dataTransfer.getData('text/asor-preset') || draggingPreset() || '';
        if (!pid) return;
        e.preventDefault();
        const preset = PRESETS.find((p) => p.id === pid);
        const ghost = dropGhost;
        setDropGhost(null);
        if (!preset) return;
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const vp = store.viewport;
        const world = { x: (e.clientX - rect.left) / vp.zoom + vp.x, y: (e.clientY - rect.top) / vp.zoom + vp.y };
        // 拖到画板外不插入：组件必须有宿主画板，否则下次切页就找不到它。
        if (!store.editingContainer() && !store.frameAt(world.x, world.y)) {
          store.showHint('拖到画板内才能放置组件');
          return;
        }
        // 落点用预览框的左上角（已夹在画板内），与 S2 的「误差 ≤4px」口径一致。
        store.insertPreset(preset, ghost && ghost.inside ? { x: ghost.x, y: ghost.y } : world);
      }}
    >
      <canvas ref={canvasRef} className="as-canvas" />
      <div ref={layerRef} className="as-content-layer" />
      {!ready && !error && (
        <div className="as-canvas-loading">
          <span className="spinner" />
          <span>正在加载画布引擎…</span>
        </div>
      )}
      {error && <div className="as-canvas-error">{error}</div>}
      <HoverBadge store={store} />
      <DragReadout store={store} />
      {/* 第二十四轮：AI 区域虚线框 + 选中浮条「✦ 让 AI 改它」 */}
      <AIRegionOverlay store={store} />
      <AIPill store={store} />
      {/* 第五轮：表格列尺 / 行号 / 列宽拖拽，只在选中表格（或表内图层）时出现 */}
      <TableRuler store={store} />
      {dropGhost && <PresetDropGhost store={store} ghost={dropGhost} />}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} testId="canvas" />
      )}
      <SnapMeasureChips store={store} />
      <CanvasHint store={store} />
      <ModeHint store={store} />
      <PanelCapsule store={store} />
      <CanvasHud store={store} getSize={() => sizeRef.current} />
    </div>
  );
}

/**
 * 第十一轮：选中动态面板时的画布胶囊。
 * 显示「状态 2/3」与前后切换，作用等价于双击动态面板后看到的状态条，
 * 但放在画布上方，避免遮住面板内容本身。
 */
function PanelCapsule({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  const sel = store.singleSelected();
  const panel = sel && isPanel(sel) ? sel : null;
  if (!panel) return null;
  const states = panelStateNodes(store.doc, panel);
  const active = activeStateOf(store.doc, panel);
  const idx = Math.max(0, states.findIndex((s) => s.id === active?.id));
  const vp = store.viewport;
  const stage = store.stageSize;
  const sx = (panel.x - vp.x) * vp.zoom;
  const sy = (panel.y - vp.y) * vp.zoom;
  const host = frameOf(store.doc, panel.id);
  const frameTop = host ? (host.y - vp.y) * vp.zoom : 0;
  // 默认浮在面板上方；贴着画板顶部时会被画板标题占用，改到画板内顶部空白处，
  // 避免两行字叠在一起（第十一轮实机截图发现的唯一观感问题）。
  let top = sy - 30;
  // 画板标题就画在画板顶边，贴着顶部时把胶囊压到标题下方（默认会盖住标题）。
  if (top < frameTop + 26) top = frameTop + 26;
  if (top < 4) top = Math.min(stage.h - 32, sy + panel.h * vp.zoom + 8);
  const left = Math.max(4, Math.min(sx, Math.max(4, stage.w - 320)));
  return (
    <div
      className="as-panel-capsule"
      style={{ left, top }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <span className="pc-icon" aria-hidden>▣</span>
      <span className="pc-name" title={panel.name}>{panel.name}</span>
      <span className="pc-state" title={active?.name}>{active?.name ?? '无状态'}</span>
      <span className="pc-count">{idx + 1}/{states.length}</span>
      <button
        type="button"
        className="pc-btn"
        title="上一个状态"
        disabled={states.length < 2}
        onClick={() => store.stepPanelState(panel.id, -1, true)}
      >
        ‹
      </button>
      <button
        type="button"
        className="pc-btn"
        title="下一个状态"
        disabled={states.length < 2}
        onClick={() => store.stepPanelState(panel.id, 1, true)}
      >
        ›
      </button>
      <button
        type="button"
        className="pc-btn add"
        title="新增状态（复制当前状态内容）"
        onClick={() => store.addPanelState(panel.id)}
      >
        ＋
      </button>
    </div>
  );
}

/** A1：悬停徽标。DOM 渲染，字号固定，不随画布缩放变化。 */
function HoverBadge({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  const id = store.hoverId;
  if (!id || store.selection.includes(id)) return null;
  const n = store.doc.nodes[id];
  if (!n) return null;
  // 画板本身的名字与尺寸已由画板上方的帧标签常驻显示，不再叠一层徽标。
  if (n.type === 'frame') return null;
  const vp = store.viewport;
  const stage = store.stageSize;
  const host = frameOf(store.doc, n.id);
  const sx = (n.x - vp.x) * vp.zoom;
  const sy = (n.y - vp.y) * vp.zoom;
  const sh = n.h * vp.zoom;
  const text = `${n.name}${store.isLoose(n.id) ? ' · 游离' : ''}`;
  // 尽量放上方；贴画布顶或贴着画板顶（那里有帧标签）时翻到下方，避免两行字叠在一起。
  const collideTop = sy < 26 || (host ? n.y - host.y < 30 : false);
  const top = collideTop ? Math.min(stage.h - 24, sy + sh + 6) : sy - 22;
  const left = Math.max(4, Math.min(sx, Math.max(4, stage.w - 220)));
  return (
    <div className="as-hover-badge" style={{ left, top }}>
      {text}
    </div>
  );
}

/** A4：拖拽读数。W×H 是主信息，X·Y 是次信息；越界时整条转警示色。 */
function DragReadout({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  const d = store.dragInfo;
  if (!d) return null;
  const vp = store.viewport;
  const stage = store.stageSize;
  const sx = (d.x - vp.x) * vp.zoom;
  const sy = (d.y - vp.y) * vp.zoom;
  const sh = d.h * vp.zoom;
  let top = sy + sh + 10;
  if (top > stage.h - 34) top = Math.max(4, sy - 30);
  const left = Math.max(4, Math.min(sx, Math.max(4, stage.w - 210)));
  return (
    <div className={`as-drag-readout${d.loose ? ' warn' : ''}`} style={{ left, top }}>
      <b>
        {d.w} × {d.h}
      </b>
      <span>
        {d.x} · {d.y}
      </span>
      {d.loose && <em>已移出画板</em>}
    </div>
  );
}

/** S2：组件拖入时的落点预览（半透明占位 + 尺寸徽标；画板外转警示态）。 */
function PresetDropGhost({
  store,
  ghost,
}: {
  store: EditorStore;
  ghost: { preset: PresetComponent; x: number; y: number; inside: boolean };
}): JSX.Element {
  const vp = store.viewport;
  return (
    <div
      className={`as-drop-ghost${ghost.inside ? '' : ' out'}`}
      data-drop-inside={ghost.inside ? '1' : '0'}
      style={{
        left: (ghost.x - vp.x) * vp.zoom,
        top: (ghost.y - vp.y) * vp.zoom,
        width: ghost.preset.w * vp.zoom,
        height: ghost.preset.h * vp.zoom,
      }}
    >
      <span className="dg-name">{ghost.preset.name}</span>
      <span className="dg-size">
        {ghost.preset.w} × {ghost.preset.h}
      </span>
      {!ghost.inside && <span className="dg-warn">拖到画板内放置</span>}
    </div>
  );
}

/** 画板内测距：拖拽时在四个方向显示到画板边的距离（DOM 渲染，中文不进 CanvasKit）。 */
function SnapMeasureChips({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  const m = store.snapMeasure;
  if (!m) return null;
  const vp = store.viewport;
  const sx = (m.b.x - vp.x) * vp.zoom;
  const sy = (m.b.y - vp.y) * vp.zoom;
  const sw = m.b.w * vp.zoom;
  const sh = m.b.h * vp.zoom;
  const left = m.b.x - m.frame.x;
  const top = m.b.y - m.frame.y;
  const right = m.frame.x + m.frame.w - (m.b.x + m.b.w);
  const bottom = m.frame.y + m.frame.h - (m.b.y + m.b.h);
  const chips: Array<{ key: string; text: string; style: React.CSSProperties }> = [];
  if (left >= 0) chips.push({ key: 'l', text: String(Math.round(left)), style: { left: sx / 2, top: sy + sh / 2 } });
  if (right >= 0)
    chips.push({ key: 'r', text: String(Math.round(right)), style: { left: sx + sw + (right * vp.zoom) / 2, top: sy + sh / 2 } });
  if (top >= 0) chips.push({ key: 't', text: String(Math.round(top)), style: { left: sx + sw / 2, top: sy / 2 } });
  if (bottom >= 0)
    chips.push({ key: 'b', text: String(Math.round(bottom)), style: { left: sx + sw / 2, top: sy + sh + (bottom * vp.zoom) / 2 } });
  return (
    <div className="as-snap-measure">
      {chips.map((c) => (
        <span key={c.key} className="sm-chip" style={c.style}>
          {c.text}
        </span>
      ))}
    </div>
  );
}

/**
 * 原型模式引导条（B1）：
 * 之前它是塞在工具胶囊里的 badge，会压住画板标题，窄窗还会溢出成竖排。
 * 现在改为画布底部的独立提示条：不遮任何画板内容、可关闭、状态记在 localStorage。
 */
function ModeHint({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  const key = 'asoar.hint.prototype.v1';
  const [closed, setClosed] = useState(() => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  if (store.mode !== 'prototype' || closed) return null;
  return (
    <div className="as-mode-hint" role="status">
      <span className="mh-dot" />
      <span className="mh-text">
        选中元素后拖到另一个画板即可建立连线，按 <kbd>P</kbd> 回到设计
      </span>
      <button
        type="button"
        className="mh-close"
        title="不再提示"
        onClick={() => {
          try {
            localStorage.setItem(key, '1');
          } catch {
            /* 隐私模式下忽略 */
          }
          setClosed(true);
        }}
      >
        ×
      </button>
    </div>
  );
}

/** 提示条与缩放 HUD 独立订阅 store，避免拖动时整个画布组件重渲染。 */
function CanvasHint({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  return store.hint ? <div className="as-canvas-hint">{store.hint}</div> : null;
}

function CanvasHud({
  store,
  getSize,
}: {
  store: EditorStore;
  getSize: () => { w: number; h: number };
}): JSX.Element {
  useStoreVersion(store);
  const [menu, setMenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { w, h } = getSize();
  const pct = Math.round(store.viewport.zoom * 100);

  // 缩放下拉：点外面 / 按 Esc 都要收起（此前只能再点一次 70% 或选一项）。
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // 捕获阶段先收菜单并拦掉冒泡：Esc 只关下拉，不顺手把画布选区也清掉。
      e.stopPropagation();
      setMenu(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [menu]);
  const pick = (fn: () => void) => {
    fn();
    setMenu(false);
  };
  return (
    <div
      ref={wrapRef}
      className="as-zoom-hud"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <button type="button" className="hud-btn" onClick={() => store.zoomAt(1 / 1.2, w / 2, h / 2)} title="缩小">
        −
      </button>
      <button
        type="button"
        className="hud-zoom"
        title="缩放到…"
        data-zoom-menu="trigger"
        onClick={(e) => {
          e.stopPropagation();
          setMenu((v) => !v);
        }}
      >
        {pct}%
      </button>
      {menu && (
        <div className="zoom-menu" role="menu">
          {[25, 50, 75, 100, 150, 200].map((z) => (
            <button
              key={z}
              type="button"
              role="menuitem"
              className={pct === z ? 'on' : ''}
              data-zoom={z}
              onClick={() => pick(() => store.setZoom(z / 100, w, h))}
            >
              {z}%
            </button>
          ))}
          <span className="zm-sep" />
          <button type="button" role="menuitem" data-zoom="fit" onClick={() => pick(() => store.fitTo(w, h))}>
            适应画布 <span className="zm-k">Ctrl+1</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-zoom="selection"
            disabled={store.selection.length === 0}
            onClick={() => pick(() => store.zoomToSelection(w, h))}
          >
            适应所选 <span className="zm-k">Shift+2</span>
          </button>
        </div>
      )}
      <button type="button" className="hud-btn" onClick={() => store.zoomAt(1.2, w / 2, h / 2)} title="放大">
        ＋
      </button>
      <span className="hud-sep" />
      <button type="button" className="hud-btn hud-fit" onClick={() => store.fitTo(w, h)} title="适应画布（Ctrl/⌘ + 1）">
        适应
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 第二十四轮：AI 框选区域虚线框 + 选中浮条「✦ 让 AI 改它」                  */
/* ------------------------------------------------------------------ */

/** 框选后的区域提示框：位置随视口缩放（世界坐标 → 屏幕坐标）。 */
function AIRegionOverlay({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  const region = store.aiRegion;
  if (!region) return null;
  const vp = store.viewport;
  const left = (region.rect.x - vp.x) * vp.zoom;
  const top = (region.rect.y - vp.y) * vp.zoom;
  const w = region.rect.w * vp.zoom;
  const h = region.rect.h * vp.zoom;
  return (
    <div
      className="as-ai-region"
      data-ai-region={region.ids.length}
      style={{ left, top, width: w, height: h }}
      aria-hidden
    >
      <div className="as-ai-region-lbl">
        <b>✦</b> AI 区域 · {region.ids.length} 个对象
      </div>
    </div>
  );
}

/**
 * 选中对象旁的浮条：点一下 = 打开右栏 AI 面板并把作用范围设为当前选区。
 * 只在设计模式 / 选择工具 / 非文字编辑时出现，避免挡着拖拽与输入。
 */
function AIPill({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  if (store.mode === 'prototype' || store.tool !== 'select') return null;
  if (store.editingTextId || store.selection.length === 0) return null;
  const b = nodesBounds(store.moveSet(store.selection));
  if (!b) return null;
  const vp = store.viewport;
  const stage = store.stageSize;
  if (!stage.w || !stage.h) return null;
  const sx = (b.x - vp.x) * vp.zoom;
  const sy = (b.y - vp.y) * vp.zoom;
  const sw = b.w * vp.zoom;
  const sh = b.h * vp.zoom;
  const pillW = 104;
  let top = sy - 32;
  if (top < 52) top = Math.min(stage.h - 34, sy + sh + 8);
  const left = Math.max(6, Math.min(Math.max(6, stage.w - pillW - 6), sx + sw - pillW));
  return (
    <button
      type="button"
      className="as-ai-pill"
      data-ai-pill="1"
      style={{ left, top }}
      title="让 AI 改它（选中什么就改什么）"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        store.openAi({ scope: { kind: 'selection' } });
      }}
    >
      <b>✦</b> 让 AI 改它
    </button>
  );
}
