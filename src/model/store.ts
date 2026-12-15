import type {
  AsoarDoc,
  AssetId,
  Dataset,
  DatasetField,
  ControlSpec,
  ListOp,
  NodeId,
  Page,
  PageStyle,
  PanelSpec,
  PrototypeActionId,
  PrototypeLink,
  PrototypeStep,
  PrototypeVar,
  PinSide,
  SceneNode,
  ScrollDir,
  TableColumn,
  TableModel,
  TemplateKind,
  TextStyle,
} from './types';
import {
  createBlankDoc,
  createDoc,
  createNode,
  DEFAULT_FONT,
  uid,
} from './doc';
import {
  activePageOf,
  ancestorsOf,
  descendantsOf,
  frameOf,
  framesOf,
  instanceRootOfNode,
  nodesBounds,
  pageFrames,
  pageOfFrame,
  pageTargetSize,
  isPageFrame,
  pointInNode,
  topLevelSelection,
  type Bounds,
} from './geometry';
import { saveDoc } from './storage';
// 第十一轮：动态面板的纯查询/计算（状态节点、可见性、Fit 尺寸、next/prev 推进）。
import {
  activeStateOf,
  clampIndex,
  hiddenByPanel,
  isPanel,
  makePanelSpec,
  panelStateNodes,
  stepIndex,
} from './panel';
// 第四轮：连线几何与体检共用同一份纯函数，画布命中与导出校验不再各写一套。
import { distanceToCurve, distanceToSegment, docVars, frameActions, linkCurve, linkTargetFrame } from './prototype';
// 预设组件库：规格树 → 普通节点，插入后与手绘图元完全同构（可继续编辑/建组件/导出）。
import { materializePreset, type PresetComponent } from './presets';
// 设备尺寸预设：新建画板与右栏尺寸下拉共用同一份清单，避免 UI 里散落魔法数字。
import { DEFAULT_DEVICE_PRESET_ID, devicePresetById } from './devices';
// 第七轮 T0：控件声明由组结构反推，store 只挂历史，不复制几何。
import { controlFromGroup, nextControlName } from './control';
import type { SnapGuide, SnapMeasure } from './snapping';
// 样式令牌：控制中心用「旧值 → 新值」的字面量映射横扫全文档，避免给节点加引用字段。
import {
  parseThemePack,
  resolveComponentStyles,
  resolveTokens,
  themePackFromDoc,
  type ComponentStyle,
  type StylePatch,
  type StyleScope,
  type StyleToken,
  type ThemePack,
} from './styles';
// 表格（第五轮）：结构 → 几何重建 → 角色主题。全部是纯函数，store 只负责挂历史与选区。
import {
  applyTableTheme,
  buildTableModel,
  createCellNode,
  createRowFillNode,
  createRuleNode,
  isTableRoot,
  layoutTable,
  tableRowCount,
  TABLE_MAX_COLS,
  TABLE_MAX_ROWS,
  TABLE_MIN_COL_W,
  TABLE_MAX_COL_W,
} from './table';
import { DEFAULT_TABLE_THEME, isTableRoleToken, tableThemeById } from './tableThemes';
// 第六轮 T1：历史栈增量（浅索引 + 字段级 delta，ASOAR_LEGACY_HISTORY=1 回退全量）。
import { applyDelta, diffDocs, snapshotDoc, type Delta, type DocSnap } from './history';
// 第六轮 T0：文本度量与自动高度。
import { syncAutoHeight } from './textMetrics';
// 第六轮 T2/T3：数据集模型、行上下文与表格列映射。
import {
  datasetById,
  datasetFromMatrix,
  DATASET_MAX_ROWS,
  defaultFieldMap,
  formatCell,
  fieldOf,
  parseMatrix,
  rowsOverflow,
} from './dataset';
// 第六轮 T5：插值与字段改名同步。
import { renameFieldInDoc, renameVarInDoc } from './textResolve';

export type Tool = 'select' | 'frame' | 'rect' | 'ellipse' | 'line' | 'text' | 'hand';
export type EditorMode = 'design' | 'prototype';

export interface Viewport {
  /** 视口左上角对应的世界坐标。 */
  x: number;
  y: number;
  zoom: number;
}

/**
 * 历史条目（第六轮 T1）。
 * - 增量条目只带 delta（几十字节到几 KB）；
 * - 结构条目带 before/after 全量文档，仅作兜底（旧开关或增量回放失败时）。
 */
interface HistoryEntry {
  label: string;
  structural: boolean;
  delta?: Delta;
  before?: AsoarDoc;
  after?: AsoarDoc;
  bytes: number;
}

interface PendingEdit {
  label: string;
  /** 增量模式的起点索引（浅拷贝，不是整份文档）。 */
  snap: DocSnap | null;
  /** 旧模式 / 兜底用的整份文档。 */
  before: AsoarDoc | null;
}

/**
 * A4 拖拽读数：拖动/缩放中的实时包围盒。
 * 纯视图状态（不进历史、不落盘），由 CanvasView 逐帧写入、松手清空。
 * loose 表示当前选区里有对象已越出画板边界，nearEdge 给最近的那条边做高亮。
 */
export interface DragInfo {
  x: number;
  y: number;
  w: number;
  h: number;
  loose: boolean;
  nearEdge: 'left' | 'right' | 'top' | 'bottom' | null;
  /** 贴边高亮对应的画板（没有画板宿主时为 null）。 */
  frameId: NodeId | null;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;
const HISTORY_LIMIT = 100;
/** 配额：最多 20 条全量兜底 + 其余增量（100 条总量内）。 */
const HISTORY_FULL_QUOTA = 20;
/** 单条增量超过这个字节数就说明是“大块结构改动”，记诊断并保留（不阻断）。 */
const HISTORY_DELTA_WARN = 256 * 1024;

/** 旧全量快照路径的开关：出问题当天可一键回滚。 */
const LEGACY_HISTORY = ((): boolean => {
  try {
    const fromEnv = (globalThis as unknown as { process?: { env?: Record<string, string> } }).process?.env?.ASOAR_LEGACY_HISTORY;
    if (fromEnv === '1') return true;
    return globalThis.localStorage?.getItem('ASOAR_LEGACY_HISTORY') === '1';
  } catch {
    return false;
  }
})();

/**
 * V7 内部剪贴板：跨文档、跨页面保留节点子树与内部连线。
 * 不依赖 navigator.clipboard：Electron 的 file:// / asr:// 下权限不稳定，
 * 而设计工具的复制粘贴主要是“对象语义”，不是纯文本。
 */
interface AsoarClipboard {
  kind: 'asoar/nodes';
  createdAt: number;
  items: Array<{ root: SceneNode; descendants: SceneNode[] }>;
  links: PrototypeLink[];
}
let internalClipboard: AsoarClipboard | null = null;

export class EditorStore {
  doc: AsoarDoc;
  selection: NodeId[] = [];
  tool: Tool = 'select';
  mode: EditorMode = 'design';
  viewport: Viewport = { x: -80, y: -80, zoom: 1 };
  /** 画布可视尺寸（由 CanvasView 的 ResizeObserver 写入），供切页取景使用。 */
  stageSize = { w: 0, h: 0 };
  hoverId: NodeId | null = null;
  /** 第四轮：原型模式下选中的连线（与节点选区互斥，选中线时会清空节点选区）。 */
  selectedLinkId: string | null = null;
  /** 鼠标正压在一条连线上的反馈，用于把线画成悬停态。 */
  hoverLinkId: string | null = null;
  editingTextId: NodeId | null = null;
  /**
   * 当前“进入”的组件/编组（隔离编辑模式）。
   * - null：画布以画板为界，单击选中最外层容器，组件表现为一个整体；
   * - 非 null：该容器内部可逐层点选，双击文字直接编辑，Esc 退出。
   * 只存在于会话内，不持久化：重开文档时回到“整体选择”更符合直觉。
   */
  isolationRootId: NodeId | null = null;
  /** 画布点阵网格开关（Ctrl+' 切换，仅影响当前会话的视图）。 */
  gridVisible = true;
  /** 新建画板使用的设备预设（会话内记忆，不写进文档）。 */
  framePresetId = DEFAULT_DEVICE_PRESET_ID;
  /** 拖动/缩放时的吸附参考线与画板内测距：纯视图状态，不进历史、不落盘。 */
  snapGuides: SnapGuide[] = [];
  snapMeasure: SnapMeasure | null = null;
  /** A4：拖拽读数（W×H / X·Y / 越界提示），同样只属于当前会话。 */
  dragInfo: DragInfo | null = null;
  /** 最近一次操作的提示（例如“请先画一个帧”）。 */
  hint = '';
  version = 0;
  savedAt = 0;
  /** localStorage 自动保存是否还在等写盘（决定顶栏“保存中…”）。 */
  dirty = false;
  /** 当前工程对应的 `.as` 文件；null = 还没落过盘，只存在本机草稿里。 */
  filePath: string | null = null;
  /** 相对 `.as` 文件是否有未保存修改；只有 markFileSaved() 会清掉。 */
  fileDirty = false;

  private listeners = new Set<() => void>();
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private pending: PendingEdit | null = null;
  private pendingChanged = false;
  /** 历史诊断（增量回放发现节点缺失等），出问题时可在控制台看。 */
  historyDiag: string[] = [];
  private saveTimer: number | undefined;
  private hintTimer: number | undefined;
  /** 每页独立记忆视口：切页再切回来时保持原来的平移缩放。 */
  private pageViewports = new Map<string, Viewport>();
  /**
   * 样式悬停预览的“干净快照”。
   * 预览只改内存里的 doc 并 notify，不写历史、不落盘；离开列表/选中变化时用它整体回滚。
   * 之所以快照整份文档而不是逐字段记录：预览可能命中整棵子树，字段级回滚更容易漏。
   */
  private stylePreviewDoc: AsoarDoc | null = null;
  /** 正在“正式套用命名样式”的标记：此时 patchNode 不应把手刚写上的 styleId 清掉。 */
  private applyingStyle = false;

  constructor(doc: AsoarDoc) {
    this.doc = doc;
    // 兜底迁移：旧文档（或外部构造的文档）可能没有页面/活动页。
    if (!Array.isArray(this.doc.pages) || this.doc.pages.length === 0) {
      this.doc.pages = [{ id: uid('p'), name: '页面 1', frameIds: [] }];
    }
    if (!this.doc.activePageId || !this.doc.pages.some((p) => p.id === this.doc.activePageId)) {
      this.doc.activePageId = this.doc.pages[0].id;
    }
    /* 第十五轮：打开的旧文档里，页面帧的尺寸可能落后于内容（比如模板升级过），
       构造时先收敛一次，画布与导出才不会出现两套尺寸。 */
    this.syncPageFrames();
    this.fitQueued = true;
  }

  /** 首次挂载时由画布调用，避免在无尺寸时计算视口。 */
  fitQueued = true;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): number => this.version;

  private notify(): void {
    this.version += 1;
    for (const fn of this.listeners) fn();
  }

  private scheduleSave(): void {
    this.dirty = true;
    this.fileDirty = true;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      // 预览期间内存里的 doc 是“假样子”，此刻落盘会把预览当成真实样式存下来。
      if (this.stylePreviewDoc) return;
      saveDoc(this.doc, true);
      this.savedAt = Date.now();
      this.dirty = false;
      this.notify();
    }, 600);
  }

  flushSave(): void {
    window.clearTimeout(this.saveTimer);
    // 关窗/切页时若还停在样式预览上，先回滚再落盘（预览绝不能写进文件）。
    this.endStylePreview();
    saveDoc(this.doc, true);
    this.savedAt = Date.now();
    this.dirty = false;
  }

  /** 打开 `.as` 后绑定路径：不改变文档内容，也不动脏标记。 */
  setFilePath(path: string | null): void {
    this.filePath = path;
    this.notify();
  }

  /** 主进程写盘成功后调用：此时 localStorage 草稿与文件内容一致。 */
  markFileSaved(path: string): void {
    this.filePath = path;
    this.fileDirty = false;
    this.dirty = false;
    this.savedAt = Date.now();
    this.notify();
  }

  touch(): void {
    this.scheduleSave();
    this.notify();
  }

  showHint(text: string): void {
    this.hint = text;
    this.notify();
    window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => {
      this.hint = '';
      this.notify();
    }, 2600);
  }

  /* ------------------------------------------------------------------ */
  /* 历史：命令包装。MVP 用“文档快照”保证正确性，拖动只在结束时提交一次。    */
  /* ------------------------------------------------------------------ */

  begin(label: string): void {
    // 预览是“假状态”，不能被任何真实编辑（含历史快照）当成起点：先回滚。
    this.endStylePreview();
    if (this.pending) this.commit();
    this.pending = LEGACY_HISTORY
      ? { label, snap: null, before: structuredClone(this.doc) }
      : { label, snap: snapshotDoc(this.doc), before: null };
    this.pendingChanged = false;
  }

  markChanged(): void {
    this.pendingChanged = true;
  }

  commit(): void {
    if (!this.pending) return;
    const entry = this.pending;
    this.pending = null;
    if (!this.pendingChanged) return;
    // 主组件改动后同步所有实例；必须放在快照之前，撤销才能回到同步后的完整状态。
    this.syncInstances();
    // 第十五轮：页面帧的宽高由内容决定，几何变化后在这里一次性收敛。
    this.syncPageFrames();
    // 同步可能删掉主组件已移除的子图层，选区要跟着收敛。
    this.pruneSelection();

    if (entry.before) {
      // 旧路径：整份文档 before/after（ASOAR_LEGACY_HISTORY=1）。
      this.pushHistory({ label: entry.label, structural: true, before: entry.before, after: structuredClone(this.doc), bytes: 0 });
    } else if (entry.snap) {
      const delta = diffDocs(entry.snap, this.doc);
      if (delta.nodes.length === 0 && delta.doc.length === 0) {
        // 改了又改回去：不留空条目。
        this.notify();
        this.scheduleSave();
        return;
      }
      if (delta.bytes > HISTORY_DELTA_WARN) {
        this.historyDiag.push(`${entry.label}：增量 ${Math.round(delta.bytes / 1024)}KB（>256KB）`);
        if (this.historyDiag.length > 20) this.historyDiag.shift();
      }
      this.pushHistory({ label: entry.label, structural: false, delta, bytes: delta.bytes });
    }
    this.doc.meta.updatedAt = new Date().toISOString();
    this.notify();
    this.scheduleSave();
  }

  /**
   * 入栈 + 配额。
   * 配额只影响“能回多远”，不影响正确性：优先淘汰最旧的全量条目（体积最大），
   * 再按总数淘汰最旧条目。
   */
  private pushHistory(entry: HistoryEntry): void {
    this.undoStack.push(entry);
    const fulls = this.undoStack.filter((e) => e.structural);
    if (fulls.length > HISTORY_FULL_QUOTA) {
      const drop = new Set(fulls.slice(0, fulls.length - HISTORY_FULL_QUOTA));
      this.undoStack = this.undoStack.filter((e) => !drop.has(e));
    }
    while (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  cancel(): void {
    if (!this.pending) return;
    const entry = this.pending;
    this.pending = null;
    this.pendingChanged = false;
    if (entry.before) {
      this.doc = entry.before;
    } else if (entry.snap) {
      // 增量模式没有整份 before：按“当前 → 起点”求差再反着写回，等价于回滚。
      applyDelta(this.doc, diffDocs(entry.snap, this.doc), 'undo');
    }
    this.notify();
  }

  run(label: string, fn: () => void): void {
    this.begin(label);
    fn();
    this.markChanged();
    this.commit();
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undoLabel(): string {
    return this.undoStack[this.undoStack.length - 1]?.label ?? '';
  }

  undo(): void {
    const entry = this.undoStack.pop();
    if (!entry) return;
    if (entry.before && entry.structural) {
      // 必须克隆：否则后续编辑会改到历史快照本身，导致撤销链损坏。
      this.doc = structuredClone(entry.before);
    } else if (entry.delta) {
      const r = applyDelta(this.doc, entry.delta, 'undo');
      if (r.missing > 0) {
        // 兜底：增量回放发现节点已消失（多半是跨结构撤销）。宁可记诊断也不静默错位，
        // 需要绝对安全时用 ASOAR_LEGACY_HISTORY=1 回到全量快照。
        this.historyDiag.push(`撤销「${entry.label}」时 ${r.missing} 个节点缺失`);
      }
    }
    this.redoStack.push(entry);
    this.ensureActivePage();
    this.pruneSelection();
    this.notify();
    this.scheduleSave();
  }

  redo(): void {
    const entry = this.redoStack.pop();
    if (!entry) return;
    if (entry.after && entry.structural) {
      this.doc = structuredClone(entry.after);
    } else if (entry.delta) {
      const r = applyDelta(this.doc, entry.delta, 'redo');
      if (r.missing > 0) this.historyDiag.push(`重做「${entry.label}」时 ${r.missing} 个节点缺失`);
    }
    this.undoStack.push(entry);
    this.ensureActivePage();
    this.pruneSelection();
    this.notify();
    this.scheduleSave();
  }

  /** 验收/诊断用：历史栈统计（增量 / 全量条数与估算字节）。 */
  historyStats(): { total: number; full: number; deltaBytes: number } {
    const full = this.undoStack.filter((e) => e.structural).length;
    return {
      total: this.undoStack.length,
      full,
      deltaBytes: this.undoStack.reduce((n, e) => n + e.bytes, 0),
    };
  }

  private pruneSelection(): void {
    this.selection = this.selection.filter((id) => Boolean(this.doc.nodes[id]));
    if (this.editingTextId && !this.doc.nodes[this.editingTextId]) this.editingTextId = null;
    // 撤销/重做可能把“已进入的组件”整个撤掉，隔离状态必须一起失效，否则选择会落空。
    if (this.isolationRootId && !this.doc.nodes[this.isolationRootId]) this.isolationRootId = null;
  }

  /** 撤销/重做后活动页可能失效，统一做一次兜底。 */
  private ensureActivePage(): void {
    if (!this.doc.activePageId || !this.doc.pages.some((p) => p.id === this.doc.activePageId)) {
      this.doc.activePageId = this.doc.pages[0]?.id;
    }
  }

  /* ------------------------------------------------------------------ */
  /* 页面（多页面工作流）                                                 */
  /* ------------------------------------------------------------------ */

  /** 当前页面对象。 */
  activePage(): Page {
    return activePageOf(this.doc);
  }

  /** 当前页面内的帧（画布只渲染这一份）。 */
  pageFrames(): SceneNode[] {
    return pageFrames(this.doc);
  }

  /** 切页：记住当前页视口，恢复目标页视口；没有记录时聚焦该页首帧。 */
  setActivePage(id: string): void {
    if (this.doc.activePageId === id) return;
    const page = this.doc.pages.find((p) => p.id === id);
    if (!page) return;
    if (this.doc.activePageId) this.pageViewports.set(this.doc.activePageId, { ...this.viewport });
    this.doc.activePageId = id;
    const saved = this.pageViewports.get(id);
    if (saved) {
      this.viewport = { ...saved };
      this.fitQueued = false;
    } else {
      const { w, h } = this.stageSize;
      if (w > 2 && h > 2 && page.frameIds.length > 0) this.focusFirstFrame(w, h);
      else this.fitQueued = page.frameIds.length > 0;
    }
    this.selection = [];
    this.editingTextId = null;
    this.hoverId = null;
    this.isolationRootId = null;
    this.tool = 'select';
    this.scheduleSave();
    this.notify();
  }

  addPage(name?: string): Page {
    const page: Page = {
      id: uid('p'),
      name: name?.trim() || `页面 ${this.doc.pages.length + 1}`,
      frameIds: [],
    };
    this.run('新建页面', () => {
      this.doc.pages.push(page);
      this.doc.activePageId = page.id;
    });
    // 新页面从默认视口开始，避免继承上一页的奇怪缩放。
    this.viewport = { x: -80, y: -80, zoom: 1 };
    this.pageViewports.delete(page.id);
    this.selection = [];
    this.notify();
    return page;
  }

  renamePage(id: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.run('重命名页面', () => {
      const page = this.doc.pages.find((p) => p.id === id);
      if (page) page.name = trimmed;
    });
  }

  /** 页面排序（在页面栏里上移/下移）。 */
  movePage(id: string, dir: -1 | 1): void {
    const idx = this.doc.pages.findIndex((p) => p.id === id);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= this.doc.pages.length) return;
    this.run('调整页面顺序', () => {
      const [page] = this.doc.pages.splice(idx, 1);
      this.doc.pages.splice(to, 0, page);
    });
  }

  /** 删除页面：连同该页所有帧与后代一起删除，不能删到一页不剩。 */
  deletePage(id: string): void {
    if (this.doc.pages.length <= 1) {
      this.showHint('至少保留一个页面');
      return;
    }
    const page = this.doc.pages.find((p) => p.id === id);
    if (!page) return;
    this.run('删除页面', () => {
      const removed = new Set<NodeId>();
      for (const fid of page.frameIds) {
        removed.add(fid);
        for (const d of descendantsOf(this.doc, fid)) removed.add(d.id);
      }
      for (const node of Object.values(this.doc.nodes)) {
        if (node.children) node.children = node.children.filter((cid) => !removed.has(cid));
      }
      for (const nid of removed) delete this.doc.nodes[nid];
      this.doc.prototype.links = this.doc.prototype.links.filter(
        (l) => !removed.has(l.sourceNodeId) && !(l.targetFrameId && removed.has(l.targetFrameId)),
      );
      if (this.doc.prototype.startFrameId && removed.has(this.doc.prototype.startFrameId)) {
        this.doc.prototype.startFrameId = framesOf(this.doc)[0]?.id;
      }
      // 主组件被删后，实例失去引用：自动脱离，保留画面内容而不是直接消失。
      for (const n of Object.values(this.doc.nodes)) {
        if (n.instanceOf && removed.has(n.instanceOf)) this.stripInstanceFields(n);
        if (n.overrides) {
          for (const key of removed) delete n.overrides[key];
        }
      }
      this.doc.pages = this.doc.pages.filter((p) => p.id !== id);
      if (this.doc.activePageId === id) this.doc.activePageId = this.doc.pages[0]?.id;
      this.selection = [];
      this.editingTextId = null;
      this.pageViewports.delete(id);
    });
  }

  setStageSize(w: number, h: number): void {
    this.stageSize = { w, h };
  }

  /* ------------------------------------------------------------------ */
  /* 工具 / 选区 / 视口                                                  */
  /* ------------------------------------------------------------------ */

  setTool(tool: Tool): void {
    this.tool = tool;
    if (tool !== 'select') this.editingTextId = null;
    this.notify();
  }

  setMode(mode: EditorMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.editingTextId = null;
    // 第四次优化：连线选中态只在原型模式有意义，切走时必须收掉，
    // 否则回到设计模式还留着一条高亮线，Delete 会误删连线。
    if (mode !== 'prototype') {
      this.selectedLinkId = null;
      this.hoverLinkId = null;
    }
    this.notify();
  }

  setHover(id: NodeId | null): void {
    if (this.hoverId === id) return;
    this.hoverId = id;
    this.notify();
  }

  setEditingText(id: NodeId | null): void {
    this.editingTextId = id;
    this.notify();
  }

  setSelection(ids: NodeId[]): void {
    // 换选中对象时收掉样式预览：预览是针对“上一个组件”的假状态，跟着走会误导。
    this.endStylePreview();
    const next = ids.filter((id) => this.doc.nodes[id]);
    const same = next.length === this.selection.length && next.every((id, i) => this.selection[i] === id);
    if (same) return;
    this.selection = next;
    if (!next.includes(this.editingTextId ?? '')) this.editingTextId = null;
    this.notify();
  }

  toggleSelection(id: NodeId): void {
    if (this.selection.includes(id)) this.setSelection(this.selection.filter((x) => x !== id));
    else this.setSelection([...this.selection, id]);
  }

  /** 图层树右键「全选同级」：同一个父级下的所有可见图层一次选中。 */
  selectSiblings(id: NodeId): void {
    const node = this.doc.nodes[id];
    if (!node) return;
    if (!node.parentId) {
      this.setSelection(this.pageFrames().map((f) => f.id));
      return;
    }
    const parent = this.doc.nodes[node.parentId];
    const siblings = (parent?.children ?? []).filter((cid) => Boolean(this.doc.nodes[cid]));
    this.setSelection(siblings);
  }

  /** 图层树右键「反向选择」：当前页里没被选中的顶层对象全部选上。 */
  invertSelection(): void {
    const all = this.pageFrames().flatMap((f) => [f.id, ...(f.children ?? [])]);
    const current = new Set(this.selection);
    this.setSelection(all.filter((id) => !current.has(id)));
  }

  selectAll(): void {
    const frame = this.activeFrame();
    if (!frame) {
      this.setSelection(this.pageFrames().map((f) => f.id));
      return;
    }
    const ids = [frame.id, ...descendantsOf(this.doc, frame.id).map((n) => n.id)];
    this.setSelection(ids);
  }

  setViewport(vp: Viewport): void {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, vp.zoom));
    this.viewport = { x: vp.x, y: vp.y, zoom };
    this.notify();
  }

  /** 以屏幕坐标为锚点缩放（Ctrl/⌘ + 滚轮、缩放按钮共用）。 */
  zoomAt(factor: number, screenX: number, screenY: number): void {
    const vp = this.viewport;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, vp.zoom * factor));
    if (Math.abs(nextZoom - vp.zoom) < 0.0001) return;
    const wx = vp.x + screenX / vp.zoom;
    const wy = vp.y + screenY / vp.zoom;
    this.viewport = { x: wx - screenX / nextZoom, y: wy - screenY / nextZoom, zoom: nextZoom };
    this.notify();
  }

  setZoom(zoom: number, stageW: number, stageH: number): void {
    this.zoomAt(zoom / this.viewport.zoom, stageW / 2, stageH / 2);
  }

  /**
   * 首次进入时的取景：优先把起始帧完整放在视口中央。
   * 三帧模板若直接“全部适应”会缩到 50%，文字难辨；先聚焦首帧更贴近设计稿的 100% 观感。
   */
  focusFirstFrame(stageW: number, stageH: number, padding = 40): void {
    const frames = this.pageFrames();
    const start = this.doc.prototype.startFrameId;
    // 起始帧必须属于当前页，否则聚焦当前页首帧。
    const frame = (start && frames.find((f) => f.id === start)) ?? frames[0];
    this.fitQueued = false;
    if (!frame) {
      this.notify();
      return;
    }
    const zoom = Math.min(
      1,
      Math.max(MIN_ZOOM, Math.min((stageW - padding * 2) / frame.w, (stageH - padding * 2) / frame.h)),
    );
    this.viewport = {
      x: frame.x - (stageW / zoom - frame.w) / 2,
      y: frame.y - (stageH / zoom - frame.h) / 2,
      zoom,
    };
    this.notify();
  }

  fitTo(stageW: number, stageH: number, padding = 72): void {
    const frames = this.pageFrames();
    if (frames.length === 0) {
      this.viewport = { x: -stageW / 2, y: -stageH / 2, zoom: 1 };
      this.fitQueued = false;
      this.notify();
      return;
    }
    const minX = Math.min(...frames.map((f) => f.x));
    const minY = Math.min(...frames.map((f) => f.y));
    const maxX = Math.max(...frames.map((f) => f.x + f.w));
    const maxY = Math.max(...frames.map((f) => f.y + f.h));
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    const zoom = Math.min(1.4, Math.max(MIN_ZOOM, Math.min((stageW - padding * 2) / w, (stageH - padding * 2) / h)));
    this.viewport = {
      x: minX - (stageW / zoom - w) / 2,
      y: minY - (stageH / zoom - h) / 2,
      zoom,
    };
    this.fitQueued = false;
    this.notify();
  }

  /** 缩放到选区（Shift+2）：让选中的对象刚好铺满可视区。 */
  zoomToSelection(stageW: number, stageH: number, padding = 64): void {
    const nodes = topLevelSelection(this.doc, this.selection)
      .map((id) => this.doc.nodes[id])
      .filter(Boolean);
    const b = nodesBounds(nodes);
    if (!b || b.w <= 0 || b.h <= 0) return;
    const zoom = Math.min(
      MAX_ZOOM,
      Math.max(MIN_ZOOM, Math.min((stageW - padding * 2) / b.w, (stageH - padding * 2) / b.h)),
    );
    this.viewport = {
      x: b.x - (stageW / zoom - b.w) / 2,
      y: b.y - (stageH / zoom - b.h) / 2,
      zoom,
    };
    this.notify();
  }

  /* ------------------------------------------------------------------ */
  /* 吸附参考线（S1）：由 CanvasView 在拖动中写入，渲染层只负责画。          */
  /* ------------------------------------------------------------------ */

  setSnap(guides: SnapGuide[], measure: SnapMeasure | null): void {
    const sameGuides =
      guides.length === this.snapGuides.length &&
      guides.every((g, i) => {
        const p = this.snapGuides[i];
        return p && p.axis === g.axis && p.pos === g.pos && p.a === g.a && p.b === g.b;
      });
    const sameMeasure =
      measure === this.snapMeasure &&
      (!measure || (measure.b.x === this.snapMeasure?.b.x && measure.b.y === this.snapMeasure?.b.y));
    if (sameGuides && sameMeasure) return;
    this.snapGuides = guides;
    this.snapMeasure = measure;
    this.notify();
  }

  clearSnap(): void {
    if (this.snapGuides.length === 0 && !this.snapMeasure) return;
    this.snapGuides = [];
    this.snapMeasure = null;
    this.notify();
  }

  /**
   * A4：写入拖拽读数。只在数值真正变化时 notify，
   * 否则拖动中每帧都会让状态栏/读数条重渲染。
   */
  setDragInfo(info: DragInfo | null): void {
    const prev = this.dragInfo;
    const same =
      prev === info ||
      (prev &&
        info &&
        prev.x === info.x &&
        prev.y === info.y &&
        prev.w === info.w &&
        prev.h === info.h &&
        prev.loose === info.loose &&
        prev.nearEdge === info.nearEdge &&
        prev.frameId === info.frameId);
    if (same) return;
    this.dragInfo = info;
    this.notify();
  }

  /* ------------------------------------------------------------------ */
  /* S1 游离层：越出画板的可见对象                                      */
  /* ------------------------------------------------------------------ */

  /** 节点是否越出所属画板的边界（0.5px 容差，避免整数取整造成的假越界）。 */
  private protrudes(node: SceneNode, frame: SceneNode): boolean {
    return (
      node.x < frame.x - 0.5 ||
      node.y < frame.y - 0.5 ||
      node.x + node.w > frame.x + frame.w + 0.5 ||
      node.y + node.h > frame.y + frame.h + 0.5
    );
  }

  /** 当前页里越出画板的顶层对象（画板的直接子层，可见且未锁）。 */
  looseRoots(): SceneNode[] {
    const out: SceneNode[] = [];
    for (const frame of this.pageFrames()) {
      if (!frame.visible) continue;
      for (const id of frame.children ?? []) {
        const n = this.doc.nodes[id];
        if (!n || !n.visible || n.locked) continue;
        if (this.protrudes(n, frame)) out.push(n);
      }
    }
    return out;
  }

  /** 游离层的绘制/命中序列：按画板顺序 + 子树深度展开，末位在上层。 */
  private looseDrawList(): SceneNode[] {
    const out: SceneNode[] = [];
    for (const frame of this.pageFrames()) {
      if (!frame.visible) continue;
      for (const id of frame.children ?? []) {
        const root = this.doc.nodes[id];
        if (!root || !root.visible || root.locked) continue;
        if (!this.protrudes(root, frame)) continue;
        for (const n of descendantsOf(this.doc, root.id, true)) {
          if (n.visible) out.push(n);
        }
      }
    }
    return out;
  }

  /** 某个节点是否属于“游离层”（自身或画板下的最外层祖先越界）。 */
  isLoose(id: NodeId): boolean {
    const node = this.doc.nodes[id];
    if (!node) return false;
    const frame = frameOf(this.doc, id);
    if (!frame) return false;
    const root = this.outermostOf(node);
    return root.id !== frame.id && this.protrudes(root, frame);
  }

  /**
   * 一键收拢：把每个游离对象夹回所属画板内。
   * 比它所在画板还大的对象贴左上角放，避免“夹完还是露在外面”。
   */
  gatherLoose(): number {
    const roots = this.looseRoots();
    if (roots.length === 0) return 0;
    let count = 0;
    this.run('收拢画板外对象', () => {
      for (const n of roots) {
        const frame = frameOf(this.doc, n.id);
        if (!frame) continue;
        n.x = Math.round(n.w >= frame.w ? frame.x : Math.min(Math.max(frame.x, n.x), frame.x + frame.w - n.w));
        n.y = Math.round(n.h >= frame.h ? frame.y : Math.min(Math.max(frame.y, n.y), frame.y + frame.h - n.h));
        count += 1;
      }
    });
    if (count > 0) this.showHint(`已把 ${count} 个画板外对象收回画板`);
    return count;
  }

  frameAt(x: number, y: number): SceneNode | null {
    const frames = this.pageFrames();
    for (let i = frames.length - 1; i >= 0; i -= 1) {
      const f = frames[i];
      if (f.visible && x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h) return f;
    }
    return null;
  }

  /**
   * 世界坐标命中：先画板内子节点（后绘制的在上），再帧本身。
   *
   * S1：画板内的命中语义保持不变；画板内没命中时，再查「游离层」——
   * 越出画板的可见对象仍画在画布上，就必须还能点回来。
   * 两级顺序是刻意的：游离对象压在别的画板上时，画板内的对象优先。
   */
  hitTest(x: number, y: number, tolerance = 0): SceneNode | null {
    const frames = this.pageFrames();
    for (let i = frames.length - 1; i >= 0; i -= 1) {
      const f = frames[i];
      if (!f.visible) continue;
      if (x < f.x - 2 || x > f.x + f.w + 2 || y < f.y - 2 || y > f.y + f.h + 2) continue;
      const content = descendantsOf(this.doc, f.id).filter(
        (n) => n.visible && !n.locked && !hiddenByPanel(this.doc, n.id),
      );
      for (let j = content.length - 1; j >= 0; j -= 1) {
        const n = content[j];
        if (pointInNode(n, x, y, tolerance)) return n;
      }
      if (x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h) return f;
    }
    const loose = this.looseDrawList();
    for (let i = loose.length - 1; i >= 0; i -= 1) {
      if (pointInNode(loose[i], x, y, tolerance)) return loose[i];
    }
    return null;
  }

  /**
   * 指针位置对应的“可选中对象”，是单击选择的唯一入口。
   *
   * 为什么不能直接用 hitTest：hitTest 返回最深的那个节点，于是点按钮上的文字就选中文字，
   * 用户看到的是「文字 + 矩形」两个部分，而组件/编组永远先整体选中。
   * 这里按两层规则归一：
   * 1. 未进入容器：从命中的节点一路向上，选到画板下的最外层（组件/编组/图元）；
   * 2. 已进入容器（双击进入）：取容器内部“最外层”的那一层，继续向内点才逐层深入。
   */
  selectableAt(x: number, y: number): SceneNode | null {
    const hit = this.hitTest(x, y);
    if (!hit || hit.type === 'frame') return hit;
    const iso = this.isolationRootId ? this.doc.nodes[this.isolationRootId] : null;
    if (iso && this.isWithin(hit.id, iso.id)) {
      let cur = hit;
      // 向上收敛到“隔离根的直接子层”，保证进入后第一击选中整块卡片而不是里面的一个标签。
      while (cur.parentId && cur.parentId !== iso.id) {
        const parent = this.doc.nodes[cur.parentId];
        if (!parent || parent.type === 'frame') break;
        cur = parent;
      }
      return cur;
    }
    return this.outermostOf(hit);
  }

  /** 从节点向上找画板下的最外层容器/图元（画板本身不参与）。 */
  private outermostOf(node: SceneNode): SceneNode {
    let cur = node;
    while (cur.parentId) {
      const parent = this.doc.nodes[cur.parentId];
      if (!parent || parent.type === 'frame') break;
      cur = parent;
    }
    return cur;
  }

  /**
   * 双击进入时使用的“容器”判定：
   * - 未进入容器：返回画板下的最外层（双击组件 = 进入组件）；
   * - 已进入容器：返回隔离根内部的下一层容器（双击嵌套组 = 再往里一层）。
   */
  /** 框选/批量场景用：把节点收敛到画板下的最外层，避免把组内部件也选进来。 */
  outermostId(id: NodeId): NodeId | null {
    const node = this.doc.nodes[id];
    return node ? this.outermostOf(node).id : null;
  }

  containerOf(id: NodeId): SceneNode | null {
    const node = this.doc.nodes[id];
    if (!node) return null;
    const iso = this.isolationRootId ? this.doc.nodes[this.isolationRootId] : null;
    if (iso && node.id !== iso.id && this.isWithin(node.id, iso.id)) {
      let cur = node;
      while (cur.parentId && cur.parentId !== iso.id) {
        const parent = this.doc.nodes[cur.parentId];
        if (!parent || parent.type === 'frame') break;
        cur = parent;
      }
      return cur;
    }
    return this.outermostOf(node);
  }

  /** id 是否位于 rootId 的子树内（含自身）；隔离模式的所有判定都基于它。 */
  private isWithin(id: NodeId, rootId: NodeId): boolean {
    let cur: SceneNode | undefined = this.doc.nodes[id];
    while (cur) {
      if (cur.id === rootId) return true;
      cur = cur.parentId ? this.doc.nodes[cur.parentId] : undefined;
    }
    return false;
  }

  /** 当前是否已经进入某个容器内部。 */
  isInIsolation(id: NodeId): boolean {
    return Boolean(this.isolationRootId && this.isWithin(id, this.isolationRootId));
  }

  /** 双击进入组件/编组：之后单击选中的是内部图层（常见工具的同一交互）。 */
  enterIsolation(id: NodeId): void {
    const node = this.doc.nodes[id];
    if (!node || node.type === 'frame') return;
    // 第十一轮：双击动态面板 = 直接进入当前状态，少一层「状态容器」的阻隔。
    const panelNode = isPanel(node) ? activeStateOf(this.doc, node) : null;
    if (panelNode) {
      this.isolationRootId = panelNode.id;
      this.showHint(`已进入「${node.name}」的「${panelNode.name}」：Esc 退出`);
      this.notify();
      return;
    }
    // 只有“容器”才值得进入；单个矩形/文字进入后没有内部可选对象。
    if (!node.children?.length && !node.isComponent) return;
    this.isolationRootId = id;
    this.showHint(`已进入「${node.name}」：单击选中内部图层，双击文字可直接编辑，Esc 退出`);
    this.notify();
  }

  exitIsolation(): void {
    if (!this.isolationRootId) return;
    this.isolationRootId = null;
    this.hint = '';
    this.notify();
  }

  activeFrame(): SceneNode | null {
    for (const id of this.selection) {
      const f = frameOf(this.doc, id);
      if (f) return f;
    }
    const start = this.doc.prototype.startFrameId;
    const pages = this.pageFrames();
    if (start && pages.some((f) => f.id === start)) return this.doc.nodes[start];
    return pages[0] ?? null;
  }

  selectedNodes(): SceneNode[] {
    return this.selection.map((id) => this.doc.nodes[id]).filter(Boolean);
  }

  singleSelected(): SceneNode | null {
    return this.selection.length === 1 ? this.doc.nodes[this.selection[0]] ?? null : null;
  }

  /** 移动/复制/删除时使用的集合：包含帧或组的全部后代。 */
  moveSet(ids: NodeId[]): SceneNode[] {
    const out = new Map<NodeId, SceneNode>();
    for (const id of topLevelSelection(this.doc, ids)) {
      const n = this.doc.nodes[id];
      if (!n) continue;
      out.set(n.id, n);
      for (const d of descendantsOf(this.doc, id)) out.set(d.id, d);
    }
    return [...out.values()];
  }

  /* ------------------------------------------------------------------ */
  /* 创建                                                               */
  /* ------------------------------------------------------------------ */

  addFrame(bounds: Bounds, name?: string): SceneNode {
    const page = this.activePage();
    const f = createNode({
      type: 'frame',
      name: name ?? `画板 ${this.pageFrames().length + 1}`,
      x: bounds.x,
      y: bounds.y,
      w: Math.max(24, bounds.w),
      h: Math.max(24, bounds.h),
      fill: '#FFFFFF',
      shadow: 'lg',
    });
    f.children = [];
    this.doc.nodes[f.id] = f;
    page.frameIds.push(f.id);
    if (!this.doc.prototype.startFrameId) this.doc.prototype.startFrameId = f.id;
    this.selection = [f.id];
    return f;
  }

  /**
   * 第十五轮：新建「网页页面」画板。
   * 与设备画板的区别只有一个字段（page），但尺寸语义完全不同：
   * 这里给的 1440×900 只是设计起点，内容长出边界后自动变大。
   */
  addPageFrame(at?: { x: number; y: number }): SceneNode {
    const x = Math.round(at?.x ?? this.viewport.x + 80);
    const y = Math.round(at?.y ?? this.viewport.y + 60);
    let frame: SceneNode | null = null;
    this.run('新建网页页面', () => {
      const f = this.addFrame({ x, y, w: 1440, h: 900 }, `页面 ${this.pageFrames().length + 1}`);
      f.page = { mode: 'page', align: 'center', fill: '#FFFFFF' };
      f.radius = 0;
      f.shadow = 'none';
      frame = f;
    });
    return frame as unknown as SceneNode;
  }

  /** 把普通画板切成网页页面（右栏开关），或改回设备画板。 */
  setPageMode(id: NodeId, on: boolean): void {
    const f = this.doc.nodes[id];
    if (!f || f.type !== 'frame') return;
    this.run(on ? '切换为网页页面' : '切换为设备画板', () => {
      if (on) {
        f.page = { mode: 'page', align: f.page?.align ?? 'center', fill: f.page?.fill ?? f.fill ?? '#FFFFFF' };
      } else {
        delete f.page;
      }
    });
  }

  /** 页面样式：对齐 / 填充 / 背景图。只对页面帧生效。 */
  setPageStyle(id: NodeId, patch: Partial<PageStyle>): void {
    const f = this.doc.nodes[id];
    if (!f || f.type !== 'frame' || f.page?.mode !== 'page') return;
    this.run('调整页面样式', () => {
      f.page = { ...(f.page ?? { mode: 'page', align: 'center', fill: '#FFFFFF' }), ...patch, mode: 'page' };
    });
  }

  /**
   * 页面帧尺寸收敛：宽高 = max(当前, 内容包围盒)。
   * 只放大不缩小，避免删掉一行字后整页突然塌陷、画布上的对齐全乱。
   */
  syncPageFrames(): number {
    let changed = 0;
    for (const f of framesOf(this.doc)) {
      if (!isPageFrame(f)) continue;
      const t = pageTargetSize(this.doc, f);
      if (t.w === f.w && t.h === f.h) continue;
      f.w = t.w;
      f.h = t.h;
      changed++;
    }
    return changed;
  }

  /** 切换“新建画板”使用的设备预设（右栏与画布空拖共用）。 */
  setFramePreset(id: string): void {
    if (!devicePresetById(id)) return;
    this.framePresetId = id;
    this.notify();
  }

  /**
   * 按设备预设新建画板：优先放在视口中心（让新画板一定看得见），
   * 没传坐标就用当前视口，避免“点了菜单却什么都没出现”。
   */
  addFrameFromPreset(presetId = this.framePresetId, at?: { x: number; y: number }): SceneNode | null {
    const preset = devicePresetById(presetId);
    if (!preset) return null;
    const vp = this.viewport;
    const stage = this.stageSize;
    const centerX = at?.x ?? vp.x + (stage.w > 0 ? stage.w / vp.zoom / 2 : 200) - preset.w / 2;
    const centerY = at?.y ?? vp.y + (stage.h > 0 ? stage.h / vp.zoom / 2 : 200) - preset.h / 2;
    let frame: SceneNode | null = null;
    this.run(`新建画板 · ${preset.name}`, () => {
      frame = this.addFrame({ x: Math.round(centerX), y: Math.round(centerY), w: preset.w, h: preset.h });
    });
    return frame;
  }

  /**
   * 修改画板尺寸（右栏预设下拉 / W·H 输入共用）。
   * 锚点固定为“中心”：改尺寸时内容跟着画板一起挪，最终视觉上仍然居中，
   * 这是设计工具里最不容易让人感到“东西跑掉了”的口径。
   */
  setFrameSize(id: NodeId, w: number, h: number): void {
    const f = this.doc.nodes[id];
    if (!f || f.type !== 'frame') return;
    // 页面帧的宽高由内容决定，手动改尺寸没有意义，直接忽略（UI 侧已置灰）。
    if (isPageFrame(f)) {
      this.showHint('网页页面的宽高随内容自动延伸，不需要手动设置');
      return;
    }
    const nextW = Math.max(24, Math.round(w));
    const nextH = Math.max(24, Math.round(h));
    if (f.w === nextW && f.h === nextH) return;
    this.run('调整画板尺寸', () => {
      const dx = (f.w - nextW) / 2;
      const dy = (f.h - nextH) / 2;
      f.x = Math.round(f.x + dx);
      f.y = Math.round(f.y + dy);
      f.w = nextW;
      f.h = nextH;
      for (const d of descendantsOf(this.doc, id)) {
        d.x = Math.round(d.x + dx);
        d.y = Math.round(d.y + dy);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 对齐 / 分布（S2）                                                    */
  /* ------------------------------------------------------------------ */

  /**
   * 对齐。基准口径：
   * - 多选且未勾「相对画板」：以选区包围盒为基准（行业通行）；
   * - 单个对象：以所在画板为基准（否则单选时“居中对齐”等于不动，是个死按钮）；
   * - relative === 'frame'：无论几个对象都以所在画板为基准。
   */
  alignSelection(
    kind: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom',
    relative: 'selection' | 'frame' = 'selection',
  ): number {
    const ids = topLevelSelection(this.doc, this.selection).filter((id) => {
      const n = this.doc.nodes[id];
      return n && !n.locked;
    });
    if (ids.length === 0) return 0;
    const nodes = ids.map((id) => this.doc.nodes[id]);
    const useFrame = relative === 'frame' || nodes.length === 1;
    const host = useFrame ? frameOf(this.doc, ids[0]) : null;
    const ref = host
      ? { x: host.x, y: host.y, w: host.w, h: host.h }
      : nodesBounds(nodes);
    if (!ref) return 0;
    this.run(`对齐 ${nodes.length} 个图层`, () => {
      for (const n of nodes) {
        const cur = this.doc.nodes[n.id];
        if (!cur) continue;
        let dx = 0;
        let dy = 0;
        if (kind === 'left') dx = ref.x - cur.x;
        if (kind === 'hcenter') dx = ref.x + (ref.w - cur.w) / 2 - cur.x;
        if (kind === 'right') dx = ref.x + ref.w - cur.w - cur.x;
        if (kind === 'top') dy = ref.y - cur.y;
        if (kind === 'vcenter') dy = ref.y + (ref.h - cur.h) / 2 - cur.y;
        if (kind === 'bottom') dy = ref.y + ref.h - cur.h - cur.y;
        if (dx || dy) this.moveSelection(dx, dy, [cur.id]);
      }
    });
    return nodes.length;
  }

  /** 等距分布：首尾不动，中间按“间距相等”重排（Distribute spacing）。 */
  distributeSelection(axis: 'h' | 'v'): number {
    const ids = topLevelSelection(this.doc, this.selection).filter((id) => {
      const n = this.doc.nodes[id];
      return n && !n.locked;
    });
    if (ids.length < 3) {
      this.showHint('至少选中 3 个对象才能等距分布');
      return 0;
    }
    const nodes = ids.map((id) => this.doc.nodes[id]);
    const sorted = [...nodes].sort((a, b) => (axis === 'h' ? a.x - b.x : a.y - b.y));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const start = axis === 'h' ? first.x : first.y;
    const end = axis === 'h' ? last.x + last.w : last.y + last.h;
    const sum = sorted.reduce((acc, n) => acc + (axis === 'h' ? n.w : n.h), 0);
    const gap = (end - start - sum) / (sorted.length - 1);
    this.run(axis === 'h' ? '水平等距分布' : '垂直等距分布', () => {
      let cursor = start;
      for (const n of sorted) {
        const cur = this.doc.nodes[n.id];
        if (!cur) continue;
        if (axis === 'h') {
          const dx = cursor - cur.x;
          if (dx) this.moveSelection(dx, 0, [cur.id]);
          cursor += cur.w + gap;
        } else {
          const dy = cursor - cur.y;
          if (dy) this.moveSelection(0, dy, [cur.id]);
          cursor += cur.h + gap;
        }
      }
    });
    return sorted.length;
  }

  /** 当前页画板之间的典型水平间距（复制画板时沿用，避免新帧挤在一起）。 */
  private frameGap(): number {
    const frames = [...this.pageFrames()].sort((a, b) => a.x - b.x);
    const gaps: number[] = [];
    for (let i = 1; i < frames.length; i += 1) {
      const g = frames[i].x - (frames[i - 1].x + frames[i - 1].w);
      if (g > 0 && g < 800) gaps.push(g);
    }
    if (gaps.length === 0) return 80;
    gaps.sort((a, b) => a - b);
    return Math.round(gaps[Math.floor(gaps.length / 2)]);
  }

  /**
   * 复制出来的画板该放在哪里（绝对 x）：
   * 1. 首选原件右侧一个“已有帧距”的位置 —— 这就是“同页状态帧”最常见的布局；
   * 2. 那个位置已经被其他画板占了，就排到整排最右侧之后，绝不叠在已有的帧上。
   */
  private frameSlot(src: SceneNode): number {
    const gap = this.frameGap();
    const others = this.pageFrames().filter((f) => f.id !== src.id);
    const near = Math.round(src.x + src.w + gap);
    const blocked = others.some((f) => near < f.x + f.w && near + src.w > f.x);
    if (!blocked) return near;
    const right = others.reduce((max, f) => Math.max(max, f.x + f.w), src.x + src.w);
    return Math.round(right + gap);
  }

  /** 在帧内创建图元；若起点不在任何帧内，给出明确提示而不是默默失败。 */
  addShape(tool: Exclude<Tool, 'select' | 'hand' | 'frame'>, bounds: Bounds): SceneNode | null {
    const owner = this.frameAt(bounds.x + 1, bounds.y + 1);
    if (!owner) {
      this.showHint('请先用「帧」工具画一个画板，再在里面放图形');
      return null;
    }
    // 实例是主组件的镜像，直接加图层会在下次同步时被抹掉，这里直接拦截并给出出路。
    if (owner.instanceOf || instanceRootOfNode(this.doc, owner.id)) {
      this.showHint('实例内不能直接添加图层：请编辑主组件，或先「脱离实例」');
      return null;
    }
    const w = Math.max(2, bounds.w);
    const h = Math.max(2, bounds.h);
    const base = {
      parentId: owner.id,
      x: bounds.x,
      y: bounds.y,
      w,
      h,
    };
    let node: SceneNode;
    if (tool === 'text') {
      node = createNode({
        ...base,
        type: 'text',
        name: '文本',
        text: {
          content: '双击编辑文本',
          fontFamily: DEFAULT_FONT,
          fontSize: 14,
          fontWeight: 400,
          lineHeight: 1.4,
          letterSpacing: 0,
          color: '#141A26',
          align: 'left',
          // T0：新建文本默认自适应高度；模板/预设文本不带这个字段，几何与旧版一致。
          autoH: true,
        },
      });
    } else if (tool === 'line') {
      node = createNode({
        ...base,
        type: 'line',
        name: '直线',
        points: [0, 0, w, h],
        stroke: { color: '#141A26', width: 2 },
      });
    } else {
      node = createNode({
        ...base,
        type: tool === 'ellipse' ? 'ellipse' : 'rect',
        name: tool === 'ellipse' ? '椭圆' : '矩形',
        fill: '#3E6BE0',
        radius: tool === 'rect' ? 8 : 0,
      });
    }
    this.doc.nodes[node.id] = node;
    owner.children = [...(owner.children ?? []), node.id];
    this.selection = [node.id];
    return node;
  }

  /* ------------------------------------------------------------------ */
  /* 编辑                                                               */
  /* ------------------------------------------------------------------ */

  moveSelection(dx: number, dy: number, ids = this.selection): void {
    const moved = this.moveSet(ids);
    // 同一次拖拽里整体移动的实例根：它们的后代属于“实例位移”，不能记成子图层覆盖。
    const movingRoots = new Set(moved.filter((n) => n.instanceOf).map((n) => n.id));
    for (const n of moved) {
      n.x = Math.round(n.x + dx);
      n.y = Math.round(n.y + dy);
      if (n.instanceOf) continue; // 实例根的位置是放置信息，不属于覆盖
      if (this.underMovingInstance(n, movingRoots)) continue;
      const inst = instanceRootOfNode(this.doc, n.id);
      if (inst) {
        // 覆盖里的 x/y 以实例原点为基准，实例整体移动不会让覆盖失效。
        this.recordOverride(inst, n.masterId ?? n.id, { x: n.x - inst.x, y: n.y - inst.y });
      }
    }
  }

  /** 节点是否属于本次正在整体移动的实例（用于跳过覆盖记录）。 */
  private underMovingInstance(node: SceneNode, movingRoots: Set<NodeId>): boolean {
    let cur: SceneNode | undefined = node.parentId ? this.doc.nodes[node.parentId] : undefined;
    let guard = 0;
    while (cur && guard++ < 64) {
      if (cur.instanceOf && movingRoots.has(cur.id)) return true;
      cur = cur.parentId ? this.doc.nodes[cur.parentId] : undefined;
    }
    return false;
  }

  resizeNode(id: NodeId, bounds: Bounds): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    n.x = Math.round(bounds.x);
    n.y = Math.round(bounds.y);
    n.w = Math.round(Math.max(2, bounds.w));
    n.h = Math.round(Math.max(2, bounds.h));
    const inst = n.instanceOf ? n : instanceRootOfNode(this.doc, id);
    if (inst) {
      this.recordOverride(inst, n.masterId ?? inst.masterId ?? inst.instanceOf!, {
        x: n.x - inst.x,
        y: n.y - inst.y,
        w: n.w,
        h: n.h,
      });
    }
  }

  /**
   * 无历史的即时属性修改（实时拖拽/滑杆/输入框逐字输入）。
   * 实例内节点会自动转成覆盖，保证下一次同步不会被主组件抹掉。
   */
  patchNode(id: NodeId, patch: Partial<SceneNode>): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    this.applyPatch(n, patch);
  }

  private applyPatch(n: SceneNode, patch: Partial<SceneNode>): void {
    this.clearStyleTag(n, patch);
    const inst = n.instanceOf ? n : instanceRootOfNode(this.doc, n.id);
    if (inst && inst.id !== n.id) {
      // 实例内部：记录覆盖 + 立即写入物化副本，所见即所得。
      this.recordOverride(inst, n.masterId ?? n.id, this.toRelativePatch(inst, patch));
      Object.assign(n, patch);
      this.autoGrow(n, patch);
      return;
    }
    if (inst) {
      // 实例根：位移走整体移动；尺寸/样式记到根覆盖。
      const { x, y, ...rest } = patch;
      if (x !== undefined || y !== undefined) {
        this.moveSelection((x ?? n.x) - n.x, (y ?? n.y) - n.y, [n.id]);
      }
      if (Object.keys(rest).length > 0) this.recordOverride(inst, inst.masterId ?? inst.instanceOf!, rest);
      Object.assign(n, rest);
      this.autoGrow(n, rest);
      return;
    }
    Object.assign(n, patch);
    this.autoGrow(n, patch);
  }

  /**
   * T0：autoH 文本改文案/改宽度后按度量撑高。
   * 只对显式打开 autoH 的节点生效，旧文档（undefined）几何一个像素都不动。
   */
  private autoGrow(n: SceneNode, patch: Partial<SceneNode>): void {
    if (!n.text || n.text.autoH !== true) return;
    if (patch.text === undefined && patch.w === undefined) return;
    syncAutoHeight(n);
  }

  /** 手动「自适应高度」：一次写入并立即撑高（右栏开关与双击编辑都用它）。 */
  setAutoHeight(id: NodeId, on: boolean): void {
    const n = this.doc.nodes[id];
    if (!n?.text) return;
    this.run(on ? '开启自适应高度' : '关闭自适应高度', () => {
      this.applyPatch(n, { text: { ...n.text!, autoH: on } });
      if (on) syncAutoHeight(n, true);
    });
  }

  /** TextEditor 逐字输入直改 content，没有走 applyPatch：提交前同步一次高度。 */
  syncTextHeight(id: NodeId): boolean {
    const n = this.doc.nodes[id];
    if (!n?.text || n.text.autoH !== true) return false;
    return syncAutoHeight(n);
  }

  private toRelativePatch(inst: SceneNode, patch: Partial<SceneNode>): Partial<SceneNode> {
    const out: Partial<SceneNode> = { ...patch };
    if (typeof patch.x === 'number') out.x = patch.x - inst.x;
    if (typeof patch.y === 'number') out.y = patch.y - inst.y;
    return out;
  }

  /** 合并写入实例根上的覆盖表；text/stroke/image 做浅合并，避免丢字段。 */
  private recordOverride(inst: SceneNode, masterKey: NodeId, patch: Partial<SceneNode>): void {
    if (!inst.overrides) inst.overrides = {};
    const base = inst.overrides[masterKey] ?? {};
    const next: Partial<SceneNode> = { ...base, ...patch };
    for (const key of ['text', 'stroke', 'image'] as const) {
      const value = patch[key];
      if (value && typeof value === 'object' && base[key] && typeof base[key] === 'object') {
        next[key] = { ...(base[key] as object), ...(value as object) } as never;
      }
    }
    inst.overrides[masterKey] = next;
  }

  updateNode(id: NodeId, patch: Partial<SceneNode>, label = '修改属性'): void {
    this.run(label, () => {
      const n = this.doc.nodes[id];
      if (!n) return;
      this.applyPatch(n, patch);
    });
  }

  updateText(id: NodeId, patch: Partial<TextStyle>): void {
    this.run('修改文字', () => {
      const n = this.doc.nodes[id];
      if (!n?.text) return;
      this.applyPatch(n, { text: { ...n.text, ...patch } });
    });
  }

  renameNode(id: NodeId, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    // 第十一轮：状态节点的名字同时是面板状态记录的名字，重命名要双写，
    // 否则图层面板改了名、原型下拉还显示旧名。
    const node = this.doc.nodes[id];
    const parent = node?.parentId ? this.doc.nodes[node.parentId] : null;
    if (parent && isPanel(parent)) {
      const rec = parent.panel!.states.find((s) => s.id === id);
      if (rec) rec.name = trimmed;
    }
    this.updateNode(id, { name: trimmed }, '重命名');
  }

  toggleVisible(id: NodeId): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    this.updateNode(id, { visible: !n.visible }, n.visible ? '隐藏图层' : '显示图层');
  }

  toggleLocked(id: NodeId): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    this.updateNode(id, { locked: !n.locked }, n.locked ? '解锁图层' : '锁定图层');
    if (!n.locked) this.selection = this.selection.filter((x) => x !== id);
  }

  deleteSelection(): void {
    const all = topLevelSelection(this.doc, this.selection).filter((id) => this.doc.nodes[id]);
    // 实例内部图层不能单独删：它们会在下一次同步时重新出现。
    const targets = all.filter((id) => {
      const n = this.doc.nodes[id];
      return n.instanceOf || !instanceRootOfNode(this.doc, id);
    });
    if (targets.length < all.length) {
      this.showHint('实例内图层不能单独删除：请编辑主组件，或先「脱离实例」');
    }
    if (targets.length === 0) return;
    this.run('删除', () => {
      const removed = new Set<NodeId>();
      for (const id of targets) {
        const node = this.doc.nodes[id];
        if (!node) continue;
        removed.add(id);
        for (const d of descendantsOf(this.doc, id)) removed.add(d.id);
      }
      // 先从父级 children / 页面 frameIds 中摘除，再删节点。
      for (const node of Object.values(this.doc.nodes)) {
        if (!node.children) continue;
        node.children = node.children.filter((cid) => !removed.has(cid));
      }
      for (const page of this.doc.pages) {
        page.frameIds = page.frameIds.filter((fid) => !removed.has(fid));
      }
      for (const id of removed) delete this.doc.nodes[id];
      this.doc.prototype.links = this.doc.prototype.links.filter(
        (l) => !removed.has(l.sourceNodeId) && !(l.targetFrameId && removed.has(l.targetFrameId)),
      );
      if (this.doc.prototype.startFrameId && removed.has(this.doc.prototype.startFrameId)) {
        this.doc.prototype.startFrameId = framesOf(this.doc)[0]?.id;
      }
      this.selection = [];
    });
  }

  duplicateSelection(): void {
    const ids = topLevelSelection(this.doc, this.selection).filter((id) => this.doc.nodes[id]);
    if (ids.length === 0) return;
    this.run('复制', () => {
      const created: NodeId[] = [];
      const gap = this.frameGap();
      let extraX = 0;
      for (const id of ids) {
        const src = this.doc.nodes[id];
        if (!src) continue;
        // 复制画板：优先放在原件右侧（沿用已有帧距）；右侧被占则排到整排末尾。
        // 之前固定 +24 会叠在原件上（甚至盖住旁边那帧），做同页状态帧时每张都要手调。
        let dx = 24;
        let dy = 24;
        if (src.type === 'frame') {
          dx = this.frameSlot(src) - src.x + extraX;
          dy = 0;
          extraX += src.w + gap;
        }
        // 复制实例：保持“同一主组件的新实例”，而不是退化成普通图层。
        const copy =
          src.instanceOf && this.doc.nodes[src.instanceOf]
            ? this.materializeInstance(src.instanceOf, src.parentId, src.x + dx, src.y + dy, src.overrides)
            : this.cloneSubtree(id, dx, dy);
        if (!copy) continue;
        if (src.instanceOf) {
          // 新实例挂到与原实例相同的父级（通常在某个画板内）。
          if (src.parentId) {
            const parent = this.doc.nodes[src.parentId];
            if (parent) parent.children = [...(parent.children ?? []), copy.id];
          }
        } else {
          // 帧复制后要进入原页面；普通节点挂回原父级。
          if (src.type === 'frame') {
            (pageOfFrame(this.doc, id) ?? this.activePage()).frameIds.push(copy.id);
          } else if (src.parentId) {
            const parent = this.doc.nodes[src.parentId];
            if (parent) parent.children = [...(parent.children ?? []), copy.id];
          }
        }
        created.push(copy.id);
      }
      this.selection = created;
    });
  }

  /* ------------------------------------------------------------------ */
  /* 剪贴板与编组（V7 快捷键）                                           */
  /* ------------------------------------------------------------------ */

  /** 复制选中对象及其子树；不改动文档，因此不属于历史记录。 */
  copySelection(): number {
    const ids = topLevelSelection(this.doc, this.selection).filter((id) => this.doc.nodes[id]);
    if (ids.length === 0) {
      this.showHint('先选中要复制的对象，再按 Ctrl+C');
      return 0;
    }
    const items = ids.map((id) => ({
      root: structuredClone(this.doc.nodes[id]),
      descendants: descendantsOf(this.doc, id).map((n) => structuredClone(n)),
    }));
    const covered = new Set<NodeId>();
    for (const item of items) {
      covered.add(item.root.id);
      for (const n of item.descendants) covered.add(n.id);
    }
    const links = this.doc.prototype.links
      .filter((l) => covered.has(l.sourceNodeId))
      .map((l) => structuredClone(l));
    internalClipboard = { kind: 'asoar/nodes', createdAt: Date.now(), items, links };

    // 顺带把文本内容写进系统剪贴板：跨应用粘到文档/IM 时至少能拿到文字。
    const text = items
      .map((i) => i.root.text?.content ?? '')
      .filter(Boolean)
      .join('\n');
    if (text && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    this.showHint(`已复制 ${ids.length} 个对象 · Ctrl+V 粘贴`);
    return ids.length;
  }

  /** 剪切 = 复制 + 删除；两段独立历史，Ctrl+Z 可先撤销粘贴再撤销剪切。 */
  cutSelection(): number {
    const count = this.copySelection();
    if (count > 0) this.deleteSelection();
    return count;
  }

  canPaste(): boolean {
    return Boolean(internalClipboard?.items.length);
  }

  /** 供验证脚本与状态提示读取的剪贴板摘要。 */
  clipboardSummary(): { count: number; nodes: number; links: number; ageMs: number } | null {
    if (!internalClipboard) return null;
    return {
      count: internalClipboard.items.length,
      nodes: internalClipboard.items.reduce((n, i) => n + 1 + i.descendants.length, 0),
      links: internalClipboard.links.length,
      ageMs: Date.now() - internalClipboard.createdAt,
    };
  }

  /**
   * 粘贴到当前页：帧回到页面，普通对象进入当前画板。
   * 复制对象之间的连线会跟着重映射；指向外部且仍存在的帧保持原目标。
   */
  paste(inPlace = false): number {
    const clip = internalClipboard;
    if (!clip?.items.length) {
      this.showHint('剪贴板里没有 Asoar 对象');
      return 0;
    }
    const page = this.activePage();
    const parent = this.activeFrame();
    if (!clip.items.every((i) => i.root.type === 'frame' || parent)) {
      this.showHint('请先画一个画板，再粘贴图形/文字');
      return 0;
    }

    const allIds = new Map<NodeId, NodeId>();
    const created: NodeId[] = [];
    // 普通粘贴错开 24px（避免与原件完全重叠、看不出效果）；原位粘贴（Ctrl+Shift+V）不错开。
    const offset = inPlace ? 0 : 24;
    this.run(inPlace ? '原位粘贴' : '粘贴', () => {
      for (const item of clip.items) {
        const isFrame = item.root.type === 'frame';
        const targetParent = isFrame ? null : parent!.id;
        for (const src of [item.root, ...item.descendants]) {
          const newId = uid('n');
          allIds.set(src.id, newId);
          const copy: SceneNode = structuredClone(src);
          copy.id = newId;
          copy.x = src.x + offset;
          copy.y = src.y + offset;
          copy.parentId =
            src.id === item.root.id
              ? targetParent
              : src.parentId && allIds.has(src.parentId)
                ? allIds.get(src.parentId)!
                : src.parentId;
          copy.children = (src.children ?? [])
            .map((cid) => allIds.get(cid))
            .filter((id): id is NodeId => Boolean(id));
          // 主组件身份不复制，避免同一个文档出现两个“母版”；实例仍指向原主组件。
          delete copy.isComponent;
          if (copy.instanceOf && !this.doc.nodes[copy.instanceOf]) {
            delete copy.instanceOf;
            delete copy.masterId;
            delete copy.overrides;
          }
          this.doc.nodes[newId] = copy;
        }
        const rootId = allIds.get(item.root.id)!;
        if (isFrame) {
          page.frameIds.push(rootId);
          if (!this.doc.prototype.startFrameId) this.doc.prototype.startFrameId = rootId;
        } else if (targetParent) {
          const target = this.doc.nodes[targetParent];
          if (target) target.children = [...(target.children ?? []), rootId];
        }
        created.push(rootId);
      }

      for (const link of clip.links) {
        const source = allIds.get(link.sourceNodeId);
        if (!source || !this.doc.nodes[source]) continue;
        const mappedTarget = link.targetFrameId ? allIds.get(link.targetFrameId) : undefined;
        const stillThere = link.targetFrameId && this.doc.nodes[link.targetFrameId];
        const target =
          mappedTarget && this.doc.nodes[mappedTarget]
            ? mappedTarget
            : stillThere
              ? link.targetFrameId
              : undefined;
        if (link.action === 'navigate' && !target) continue;
        this.doc.prototype.links.push({
          ...structuredClone(link),
          id: uid('lk'),
          sourceNodeId: source,
          targetFrameId: target,
        });
      }
      this.selection = created;
    });
    this.showHint(`已粘贴 ${created.length} 个对象`);
    return created.length;
  }

  /** 系统剪贴板里是纯文本时（来自其他应用），在画布中央新建一个文本框。 */
  pasteText(text: string): number {
    const trimmed = text.trim();
    if (!trimmed) return 0;
    const frame = this.activeFrame();
    if (!frame) {
      this.showHint('请先画一个画板，再粘贴文本');
      return 0;
    }
    const cx = this.viewport.x + this.stageSize.w / (2 * this.viewport.zoom);
    const cy = this.viewport.y + this.stageSize.h / (2 * this.viewport.zoom);
    this.run('粘贴文本', () => {
      const node = this.addShape('text', { x: cx - 110, y: cy - 21, w: 220, h: 42 });
      if (node?.text) node.text.content = trimmed.slice(0, 2000);
    });
    return 1;
  }

  /** 编组：同父级的 2+ 图层合成一个透明 group，图层绝对坐标不变。 */
  groupSelection(): number {
    const ids = topLevelSelection(this.doc, this.selection).filter((id) => {
      const n = this.doc.nodes[id];
      return n && n.type !== 'frame' && !instanceRootOfNode(this.doc, id);
    });
    if (ids.length < 2) {
      this.showHint('至少选中两个同层级的图层才能编组');
      return 0;
    }
    const parentId = this.doc.nodes[ids[0]].parentId;
    if (!parentId || ids.some((id) => this.doc.nodes[id].parentId !== parentId)) {
      this.showHint('请选中同一个画板/编组内的图层');
      return 0;
    }
    const bounds = nodesBounds(ids.map((id) => this.doc.nodes[id]))!;
    let ok = false;
    this.run('编组', () => {
      const parent = this.doc.nodes[parentId];
      if (!parent) return;
      const at = Math.min(...ids.map((id) => (parent.children ?? []).indexOf(id)).filter((i) => i >= 0));
      const group = createNode({
        type: 'group',
        name: '编组',
        parentId,
        x: bounds.x,
        y: bounds.y,
        w: bounds.w,
        h: bounds.h,
        fill: null,
        children: [...ids],
      });
      this.doc.nodes[group.id] = group;
      for (const id of ids) this.doc.nodes[id].parentId = group.id;
      parent.children = (parent.children ?? []).filter((id) => !ids.includes(id));
      parent.children.splice(at < 0 ? 0 : at, 0, group.id);
      this.selection = [group.id];
      ok = true;
    });
    return ok ? 1 : 0;
  }

  /** 取消编组：子节点回到原父级，保持原有绝对坐标。 */
  ungroupSelection(): number {
    const groups = this.selection
      .map((id) => this.doc.nodes[id])
      .filter((n): n is SceneNode => Boolean(n && n.type === 'group'));
    if (groups.length === 0) {
      this.showHint('先选中一个编组，再按 Ctrl+Shift+G');
      return 0;
    }
    this.run('取消编组', () => {
      const released: NodeId[] = [];
      for (const group of groups) {
        const parent = group.parentId ? this.doc.nodes[group.parentId] : null;
        const kids = [...(group.children ?? [])];
        if (parent) {
          const list = parent.children ?? [];
          const at = Math.max(0, list.indexOf(group.id));
          parent.children = list.filter((id) => id !== group.id);
          parent.children.splice(at, 0, ...kids);
        }
        for (const kid of kids) {
          const node = this.doc.nodes[kid];
          if (node) node.parentId = group.parentId;
          released.push(kid);
        }
        delete this.doc.nodes[group.id];
      }
      this.selection = released;
    });
    return groups.length;
  }

  toggleGrid(): void {
    this.gridVisible = !this.gridVisible;
    this.notify();
  }

  /* ------------------------------------------------------------------ */
  /* 第十一轮：动态面板                                                  */
  /* ------------------------------------------------------------------ */

  /** 文档里所有面板（按名字排序，给右栏下拉用）。 */
  panelsInDoc(): SceneNode[] {
    return Object.values(this.doc.nodes)
      .filter((n) => isPanel(n))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }

  /** 面板的状态节点（顺序即 state 顺序）。 */
  panelStates(panelId: NodeId): SceneNode[] {
    const p = this.doc.nodes[panelId];
    return p && isPanel(p) ? panelStateNodes(this.doc, p) : [];
  }

  /** 面板内不重名的状态名（删过状态后再新增不会出现两个「状态 2」）。 */
  private uniqueStateName(panel: SceneNode, base: string): string {
    const used = new Set((panel.panel?.states ?? []).map((s) => s.name));
    if (!used.has(base)) return base;
    let n = 2;
    while (used.has(`${base} ${n}`)) n += 1;
    return `${base} ${n}`;
  }

  /**
   * 把当前选区包成一个动态面板（含 1 个状态）。
   * 坐标/层级不变：面板落在原父级、原位置，原图层成为「状态 1」的子层。
   */
  createPanelFromSelection(): NodeId | null {
    const ids = topLevelSelection(this.doc, this.selection).filter((id) => {
      const n = this.doc.nodes[id];
      return n && n.type !== 'frame' && !instanceRootOfNode(this.doc, id);
    });
    if (ids.length === 0) {
      this.showHint('先选中至少一个图层，再创建动态面板');
      return null;
    }
    const parentId = this.doc.nodes[ids[0]].parentId;
    if (!parentId || ids.some((id) => this.doc.nodes[id].parentId !== parentId)) {
      this.showHint('请选中同一个画板/编组内的图层');
      return null;
    }
    const bounds = nodesBounds(ids.map((id) => this.doc.nodes[id]))!;
    let panelId: NodeId | null = null;
    this.run('创建动态面板', () => {
      const parent = this.doc.nodes[parentId];
      if (!parent) return;
      const list = parent.children ?? [];
      const at = Math.min(...ids.map((id) => list.indexOf(id)).filter((i) => i >= 0));
      const panel = createNode({
        type: 'group',
        name: '动态面板',
        parentId,
        x: bounds.x,
        y: bounds.y,
        w: Math.max(1, bounds.w),
        h: Math.max(1, bounds.h),
        fill: null,
        children: [],
      });
      const state = createNode({
        type: 'group',
        name: '状态 1',
        parentId: panel.id,
        x: panel.x,
        y: panel.y,
        w: panel.w,
        h: panel.h,
        fill: null,
        children: [...ids],
      });
      panel.panel = makePanelSpec([{ id: state.id, name: state.name }]);
      panel.children = [state.id];
      this.doc.nodes[panel.id] = panel;
      this.doc.nodes[state.id] = state;
      for (const id of ids) this.doc.nodes[id].parentId = state.id;
      parent.children = list.filter((id) => !ids.includes(id));
      parent.children.splice(at < 0 ? 0 : at, 0, panel.id);
      this.selection = [panel.id];
      panelId = panel.id;
    });
    if (panelId) this.showHint('已创建动态面板：双击进入当前状态，右栏可加状态');
    return panelId;
  }

  /**
   * 给面板追加一个状态（复制当前状态的内容，符合“新增状态”的直觉）。
   * 返回新状态 id。
   */
  addPanelState(panelId: NodeId): NodeId | null {
    const panel = this.doc.nodes[panelId];
    if (!panel || !isPanel(panel)) return null;
    const src = activeStateOf(this.doc, panel) ?? panelStateNodes(this.doc, panel)[0];
    let newId: NodeId | null = null;
    this.run('新增面板状态', () => {
      const copy = src ? this.cloneSubtree(src.id, 0, 0, panel.id) : null;
      const state =
        copy ??
        createNode({
          type: 'group',
          name: '状态',
          parentId: panel.id,
          x: panel.x,
          y: panel.y,
          w: panel.w,
          h: panel.h,
          fill: null,
          children: [],
        });
      if (!copy) this.doc.nodes[state.id] = state;
      state.parentId = panel.id;
      state.x = panel.x;
      state.y = panel.y;
      state.w = panel.w;
      state.h = panel.h;
      // 从 1 往后找第一个没被占用的「状态 N」：删掉中间状态后再加也不会重名。
      let n = 1;
      while ((panel.panel?.states ?? []).some((s) => s.name === `状态 ${n}`)) n += 1;
      state.name = `状态 ${n}`;
      panel.panel!.states.push({ id: state.id, name: state.name });
      panel.children = [...(panel.children ?? []).filter((id) => id !== state.id), state.id];
      newId = state.id;
      this.notify();
    });
    return newId;
  }

  /** 复制指定状态（插在原状态后面，并切到副本）。 */
  duplicatePanelState(panelId: NodeId, stateId: NodeId): NodeId | null {
    const panel = this.doc.nodes[panelId];
    const src = this.doc.nodes[stateId];
    if (!panel || !isPanel(panel) || !src) return null;
    let newId: NodeId | null = null;
    this.run('复制面板状态', () => {
      const copy = this.cloneSubtree(stateId, 0, 0, panel.id);
      if (!copy) return;
      copy.x = panel.x;
      copy.y = panel.y;
      copy.w = src.w;
      copy.h = src.h;
      copy.name = this.uniqueStateName(panel, `${src.name} 副本`);
      const states = panel.panel!.states;
      const at = Math.max(0, states.findIndex((s) => s.id === stateId));
      states.splice(at + 1, 0, { id: copy.id, name: copy.name });
      const list = panel.children ?? [];
      const ci = list.indexOf(stateId);
      list.splice(ci < 0 ? list.length : ci + 1, 0, copy.id);
      panel.children = list;
      panel.panel!.activeIndex = at + 1;
      this.selection = [copy.id];
      newId = copy.id;
    });
    return newId;
  }

  /** 删除一个状态（最后一个不允许删）。 */
  deletePanelState(panelId: NodeId, stateId: NodeId): boolean {
    const panel = this.doc.nodes[panelId];
    if (!panel || !isPanel(panel)) return false;
    if ((panel.panel?.states.length ?? 0) <= 1) {
      this.showHint('动态面板至少要保留一个状态');
      return false;
    }
    let ok = false;
    this.run('删除面板状态', () => {
      const states = panel.panel!.states;
      const at = states.findIndex((s) => s.id === stateId);
      if (at < 0) return;
      const state = this.doc.nodes[stateId];
      if (state) {
        for (const d of descendantsOf(this.doc, stateId)) delete this.doc.nodes[d.id];
        delete this.doc.nodes[stateId];
      }
      states.splice(at, 1);
      panel.children = (panel.children ?? []).filter((id) => id !== stateId);
      const active = clampIndex(panel.panel!.activeIndex, states.length);
      panel.panel!.activeIndex = Math.min(active, states.length - 1);
      this.selection = [panel.id];
      ok = true;
    });
    return ok;
  }

  /** 重命名状态（图层行内双击 / 右栏）。 */
  renamePanelState(panelId: NodeId, stateId: NodeId, name: string): void {
    const panel = this.doc.nodes[panelId];
    const state = this.doc.nodes[stateId];
    if (!panel || !isPanel(panel) || !state) return;
    const clean = name.trim();
    if (!clean || clean === state.name) return;
    this.run('重命名面板状态', () => {
      state.name = clean;
      const rec = panel.panel!.states.find((s) => s.id === stateId);
      if (rec) rec.name = clean;
    });
  }

  /** 切换当前状态（编辑态；不写历史，避免点几下就一堆撤销）。 */
  setPanelStateIndex(panelId: NodeId, index: number): void {
    const panel = this.doc.nodes[panelId];
    if (!panel || !isPanel(panel)) return;
    const states = panelStateNodes(this.doc, panel);
    const next = clampIndex(index, states.length);
    if (panel.panel!.activeIndex === next) return;
    panel.panel!.activeIndex = next;
    if (panel.panel!.fit === 'content' && states[next]) {
      panel.w = Math.max(1, states[next].w);
      panel.h = Math.max(1, states[next].h);
    }
    this.notify();
  }

  /** 上一个 / 下一个状态（画布胶囊与右栏共用）。 */
  stepPanelState(panelId: NodeId, dir: 1 | -1, wrap = false): void {
    const panel = this.doc.nodes[panelId];
    if (!panel || !isPanel(panel)) return;
    const len = panelStateNodes(this.doc, panel).length;
    const cur = clampIndex(panel.panel!.activeIndex, len);
    this.setPanelStateIndex(panelId, stepIndex(cur, len, dir, wrap));
  }

  /** 右栏“设为当前状态”：面板节点或状态节点都能反查到面板。 */
  activatePanelState(stateId: NodeId): void {
    const state = this.doc.nodes[stateId];
    const panel = state?.parentId ? this.doc.nodes[state.parentId] : null;
    if (!panel || !isPanel(panel)) return;
    const at = panel.panel!.states.findIndex((s) => s.id === stateId);
    if (at >= 0) this.setPanelStateIndex(panel.id, at);
  }

  /** 调整状态顺序（右栏上移/下移；影响 next/prev 顺序）。 */
  movePanelState(panelId: NodeId, stateId: NodeId, dir: -1 | 1): void {
    const panel = this.doc.nodes[panelId];
    if (!panel || !isPanel(panel)) return;
    const states = panel.panel!.states;
    const at = states.findIndex((s) => s.id === stateId);
    const to = at + dir;
    if (at < 0 || to < 0 || to >= states.length) return;
    this.run('调整面板状态顺序', () => {
      const [rec] = states.splice(at, 1);
      states.splice(to, 0, rec);
      const list = panel.children ?? [];
      const ci = list.indexOf(stateId);
      const activeId = panelStateNodes(this.doc, panel)[panel.panel!.activeIndex]?.id;
      if (ci >= 0) {
        list.splice(ci, 1);
        list.splice(Math.min(list.length, Math.max(0, ci + dir)), 0, stateId);
        panel.children = list;
      }
      // 顺序变了，activeIndex 跟着“当前状态 id”走，避免视觉跳状态。
      if (activeId) {
        const ni = states.findIndex((s) => s.id === activeId);
        if (ni >= 0) panel.panel!.activeIndex = ni;
      }
    });
  }

  /** 改面板级属性（fit / scroll / clip / swipe / pinViewport / transition）。 */
  setPanelProps(panelId: NodeId, patch: Partial<PanelSpec>): void {
    const panel = this.doc.nodes[panelId];
    if (!panel || !isPanel(panel)) return;
    this.run('修改动态面板', () => {
      panel.panel = { ...panel.panel!, ...patch };
      if (patch.fit === 'content') {
        const st = activeStateOf(this.doc, panel);
        if (st) {
          panel.w = Math.max(1, st.w);
          panel.h = Math.max(1, st.h);
        }
      }
    });
  }

  private selectedTextNode(): SceneNode | null {
    const node = this.singleSelected();
    if (!node?.text) {
      this.showHint('先选中一个文本图层');
      return null;
    }
    return node;
  }

  toggleBold(): boolean {
    const node = this.selectedTextNode();
    if (!node) return false;
    this.updateText(node.id, { fontWeight: (node.text?.fontWeight ?? 400) >= 700 ? 400 : 700 });
    return true;
  }

  toggleItalic(): boolean {
    const node = this.selectedTextNode();
    if (!node) return false;
    this.updateText(node.id, { italic: !node.text?.italic });
    return true;
  }

  changeFontSize(delta: number): boolean {
    const node = this.selectedTextNode();
    if (!node) return false;
    const next = Math.min(200, Math.max(6, (node.text?.fontSize ?? 14) + delta));
    this.updateText(node.id, { fontSize: next });
    return true;
  }

  changeLineHeight(delta: number): boolean {
    const node = this.selectedTextNode();
    if (!node) return false;
    const next = Math.min(3, Math.max(1, Math.round(((node.text?.lineHeight ?? 1.4) + delta * 0.1) * 10) / 10));
    this.updateText(node.id, { lineHeight: next });
    return true;
  }

  private cloneSubtree(
    id: NodeId,
    dx: number,
    dy: number,
    parentId: NodeId | null = null,
    map: Map<NodeId, NodeId> = new Map(),
  ): SceneNode | null {
    const src = this.doc.nodes[id];
    if (!src) return null;
    const copy: SceneNode = structuredClone(src);
    copy.id = uid('n');
    copy.name = src.type === 'frame' ? `${src.name} 副本` : src.name;
    copy.parentId = parentId;
    copy.x += dx;
    copy.y += dy;
    map.set(src.id, copy.id);
    // 普通复制不继承组件身份，避免出现两个同名主组件或指向别的实例的副本。
    delete copy.isComponent;
    delete copy.instanceOf;
    delete copy.masterId;
    delete copy.overrides;
    this.doc.nodes[copy.id] = copy;
    if (src.children?.length) {
      copy.children = src.children
        .map((cid) => this.cloneSubtree(cid, dx, dy, copy.id, map)?.id)
        .filter((x): x is string => Boolean(x));
    }
    // 表格结构里存的是节点 id：不重映射的话，副本的表会指向原件单元格，
    // 之后任何一次 rebuildTable 都会把原表拆掉（分页克隆必须守住这一点）。
    if (copy.table) {
      const remap = (old: NodeId): NodeId => map.get(old) ?? old;
      copy.table = {
        ...copy.table,
        cells: copy.table.cells.map((row) => row.map(remap)),
        rules: copy.table.rules.map(remap),
        rowFills: copy.table.rowFills.map(remap),
        surface: copy.table.surface ? remap(copy.table.surface) : copy.table.surface,
        headerFill: copy.table.headerFill ? remap(copy.table.headerFill) : copy.table.headerFill,
      };
    }
    // 第十一轮：面板副本的状态 id 必须重映射，否则副本会指向原件状态，
    // 删原件时副本直接空掉（和表格单元格是同一类坑）。
    if (copy.panel) {
      copy.panel = {
        ...copy.panel,
        states: copy.panel.states.map((s) => ({ ...s, id: map.get(s.id) ?? s.id })),
      };
    }
    return copy;
  }

  reorderSelection(dir: 'front' | 'back' | 'forward' | 'backward'): void {
    const ids = topLevelSelection(this.doc, this.selection);
    if (ids.length === 0) return;
    this.run('调整层级', () => {
      for (const id of ids) {
        const n = this.doc.nodes[id];
        if (!n) continue;
        const list = n.type === 'frame'
          ? (pageOfFrame(this.doc, id) ?? this.activePage()).frameIds
          : n.parentId
            ? this.doc.nodes[n.parentId]?.children
            : undefined;
        if (!list) continue;
        const idx = list.indexOf(id);
        if (idx < 0) continue;
        list.splice(idx, 1);
        const at =
          dir === 'front' ? list.length : dir === 'back' ? 0 : dir === 'forward' ? Math.min(list.length, idx + 1) : Math.max(0, idx - 1);
        list.splice(at, 0, id);
      }
    });
  }

  /**
   * A2：图层面板拖拽的落点命令。
   *
   * 用「插入到谁之前」而不是数字下标：同一父级里多选拖动时，先删后插会让下标失准，
   * 锚点 id 在删除后依然稳定。frames 不允许换父级（它们由页面的 frameIds 管理，
   * 嵌进别的帧会破坏页面/导出的遍历假设），只能同页排序。
   */
  moveNodes(ids: NodeId[], parentId: NodeId, beforeId: NodeId | null): boolean {
    const target = this.doc.nodes[parentId];
    if (!target || !target.children) return false;
    const moving = ids.filter((id) => {
      const n = this.doc.nodes[id];
      if (!n || id === parentId) return false;
      if (n.type === 'frame') return false;
      // 不能把图层拖进自己的子树里。
      return !ancestorsOf(this.doc, parentId).some((a) => a.id === id);
    });
    if (!moving.length) return false;
    if (beforeId && moving.includes(beforeId)) return false;
    const noop = moving.length === ids.length && moving.every((id) => this.doc.nodes[id].parentId === parentId);
    if (noop) {
      const cur = target.children.filter((c) => moving.includes(c));
      const at = beforeId ? target.children.indexOf(beforeId) : target.children.length;
      const already = at === target.children.indexOf(cur[0]) || (beforeId === null && at - 1 === target.children.indexOf(cur[cur.length - 1]));
      if (already) return false;
    }

    this.run(moving.length === 1 ? '移动 1 个图层' : `移动 ${moving.length} 个图层`, () => {
      for (const id of moving) {
        const n = this.doc.nodes[id];
        if (!n) continue;
        const from = n.parentId ? this.doc.nodes[n.parentId]?.children : undefined;
        if (from) {
          const i = from.indexOf(id);
          if (i >= 0) from.splice(i, 1);
        }
        n.parentId = parentId;
      }
      const list = target.children as NodeId[];
      const at = beforeId ? list.indexOf(beforeId) : -1;
      if (at >= 0) list.splice(at, 0, ...moving);
      else list.push(...moving);
      this.selection = [...moving];
    });
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* 组件 / 母版（P1）                                                   */
  /* 主组件 = 打了 isComponent 的普通节点（即文档中的“母版”）；            */
  /* 实例 = instanceOf 指向主组件的物化副本，画布/导出无需特殊分支。        */
  /* ------------------------------------------------------------------ */

  /** 文档内所有主组件（跨页面）。 */
  components(): SceneNode[] {
    return Object.values(this.doc.nodes).filter((n) => n.isComponent);
  }

  /** 某主组件的实例数量（属性面板展示用）。 */
  instanceCount(masterId: NodeId): number {
    return Object.values(this.doc.nodes).filter((n) => n.instanceOf === masterId).length;
  }

  /** 把当前选中节点升级为主组件。 */
  createComponentFromSelection(): void {
    const node = this.singleSelected();
    if (!node) {
      this.showHint('先选中一个画板或图层，再创建组件');
      return;
    }
    if (node.isComponent) {
      this.showHint('它已经是主组件');
      return;
    }
    if (node.instanceOf || instanceRootOfNode(this.doc, node.id)) {
      this.showHint('实例内不能创建组件，请先脱离实例');
      return;
    }
    this.run('创建组件', () => {
      node.isComponent = true;
    });
  }

  /** 取消主组件身份；已有实例自动脱离，避免留下悬空引用。 */
  cancelComponent(id: NodeId): void {
    const node = this.doc.nodes[id];
    if (!node?.isComponent) return;
    this.run('取消主组件', () => {
      node.isComponent = false;
      for (const n of Object.values(this.doc.nodes)) {
        if (n.instanceOf === id) this.stripInstanceFields(n);
      }
    });
  }

  /** 在当前画板内插入一个实例（默认偏移，避免完全重叠）。 */
  insertInstance(componentId: NodeId): SceneNode | null {
    const master = this.doc.nodes[componentId];
    if (!master?.isComponent) return null;
    const frame = this.activeFrame();
    if (!frame) {
      this.showHint('请先选中目标画板，或在画布上画一个画板，再插入实例');
      return null;
    }
    if (frame.instanceOf || instanceRootOfNode(this.doc, frame.id)) {
      this.showHint('实例内不能插入实例');
      return null;
    }
    const n = this.instanceCount(componentId);
    const offset = (n % 5) * 20;
    const x = frame.x + 24 + offset;
    const y = frame.y + 24 + offset;
    let root: SceneNode | null = null;
    this.run('插入实例', () => {
      root = this.materializeInstance(componentId, frame.id, x, y);
      if (root) {
        frame.children = [...(frame.children ?? []), root.id];
        this.selection = [root.id];
      }
    });
    return root;
  }

  /**
   * 插入预设组件（按常见组件库补齐的常用片段）。
   *
   * 规则与「插入实例」保持一致，避免用户误操作后又被同步抹掉：
   * - 目标画板取 activeFrame()：优先选中帧，否则当前页起始帧/首帧；
   * - 实例内部不允许插入（会在下次同步时被主组件覆盖）；
   * - 组件水平居中放在画板上方 24pt 处；比画板宽时给出提示，但仍允许插入，
   *   由用户决定调整画板尺寸或拖动组件，而不是静默缩放到看不清。
   * - 整次插入是一个历史命令，Ctrl+Z 可以整体撤销。
   */
  insertPreset(preset: PresetComponent, at?: { x: number; y: number }): SceneNode | null {
    // A1：带落点时先找点所在的画板（拖入画布的路径），否则退回当前活动画板。
    const hit = at ? this.pageFrames().find((f) => pointInNode(f, at.x, at.y)) ?? null : null;
    const frame = hit ?? this.activeFrame();
    if (!frame) {
      this.showHint('先选中一个画板，或在画布上画一个画板，再插入预设组件');
      return null;
    }
    if (frame.instanceOf || instanceRootOfNode(this.doc, frame.id)) {
      this.showHint('实例内不能插入预设组件：请编辑主组件，或先「脱离实例」');
      return null;
    }
    // 落点即组件左上角，并夹在画板内；居中兜底只在「点 + 插入」且没有落点时使用。
    const x = at
      ? Math.round(Math.min(Math.max(frame.x, at.x), frame.x + frame.w - preset.w))
      : frame.x + Math.max(24, Math.round((frame.w - preset.w) / 2));
    const y = at ? Math.round(Math.min(Math.max(frame.y, at.y), frame.y + frame.h - preset.h)) : frame.y + 24;
    let created: SceneNode | null = null;
    this.run('插入预设组件', () => {
      const root = materializePreset(this.doc, preset, x, y, frame.id);
      // 预设插入即主组件：这样它在画布上是一个整体（单击不会散成“文字 + 矩形”），
      // 双击可以进入内部改字，同时自动出现在组件库，后续能插实例、受样式中心统一控制。
      root.isComponent = true;
      root.name = preset.name;
      // 第五轮：结构化组件在这里建映射。没有 table 元信息的预设走原路径，一行不变。
      if (preset.table) {
        root.table = buildTableModel(this.doc, root, preset.table.cols, preset.table.rows);
        applyTableTheme(this.doc, root, root.table, DEFAULT_TABLE_THEME);
      }
      // 第七轮 T0：信息录入预设插入即控件。识别不了（例如用户改过名字）就保持静态，
      // 右栏仍可手动「转为控件」——两条路都走 controlFromGroup，不产生第二套映射。
      if (preset.category === 'input') {
        const ctl = controlFromGroup(this.doc, root);
        if (ctl) root.control = ctl;
      }
      frame.children = [...(frame.children ?? []), root.id];
      this.selection = [root.id];
      this.isolationRootId = null;
      created = root;
    });
    if (preset.w > frame.w - 8 || preset.h > frame.h - 8) {
      this.showHint(`「${preset.name}」比画板大，已被画板裁切：可调整画板尺寸或拖到更大的画板`);
    } else {
      this.showHint(`已插入组件「${preset.name}」：双击进入后可改文字，Esc 退出`);
    }
    return created;
  }

  /* ------------------------------------------------------------------ */
  /* 控件（第七轮 T0）                                                    */
  /* ------------------------------------------------------------------ */

  /**
   * 把普通组转成控件：只读结构写一个 control 声明，不动几何、不改图层名，
   * 因此撤销就是一次普通的历史快照，不会出现“半边控件”。
   */
  convertToControl(id: NodeId): void {
    const node = this.doc.nodes[id];
    if (!node) return;
    if (node.control) {
      this.showHint('这个组已经是控件了，直接在右栏改字段');
      return;
    }
    const ctl = controlFromGroup(this.doc, node);
    if (!ctl) {
      this.showHint('只能转换信息录入预设（输入框 / 下拉 / 开关 / 步进 / 星级 / 滑条 / 单选 / 复选）');
      return;
    }
    this.run(`转为控件 · ${ctl.name}`, () => {
      node.control = ctl;
      this.showHint(`已转为控件，字段名 ${ctl.name}：预览里就能输入了`);
    });
  }

  /** 右栏逐项修改控件；undefined 表示删除该属性（回到缺省行为）。 */
  updateControl(id: NodeId, patch: Partial<ControlSpec>, label = '修改控件'): void {
    const node = this.doc.nodes[id];
    if (!node?.control) return;
    this.run(label, () => {
      const next: Record<string, unknown> = { ...node.control, ...patch };
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
      node.control = next as unknown as ControlSpec;
      // 字段名必须唯一：重名时补后缀，否则提交 JSON 会互相覆盖。
      const name = String(node.control.name || '').trim();
      if (!name) {
        node.control.name = nextControlName(this.doc);
      } else {
        const clash = Object.values(this.doc.nodes).some(
          (n) => n.id !== id && n.control?.name === name,
        );
        if (clash) {
          node.control.name = nextControlName(this.doc);
          this.showHint(`字段名重复，已改为 ${node.control.name}`);
        }
      }
    });
  }

  /** 还原为静态图层：删掉声明，视觉与导出回到插入预设前的样子。 */
  removeControl(id: NodeId): void {
    const node = this.doc.nodes[id];
    if (!node?.control) return;
    this.run('还原为静态图层', () => {
      delete node.control;
      this.showHint('已还原为静态图层：导出物里不再有输入控件');
    });
  }

  /** 文档里的全部控件（导出与门禁共用一份扫描口径）。 */
  controls(): Array<{ node: SceneNode; spec: ControlSpec }> {
    const out: Array<{ node: SceneNode; spec: ControlSpec }> = [];
    for (const node of Object.values(this.doc.nodes)) if (node.control) out.push({ node, spec: node.control });
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 表格（第五轮：结构 / 角色 / 内容）                                    */
  /* ------------------------------------------------------------------ */

  /** 节点自身是不是表格根。 */
  tableOf(node: SceneNode | null | undefined): TableModel | null {
    return isTableRoot(node) ? node.table : null;
  }

  /** 从任意子图层往上找到所属表格根（右栏、画布列尺共用）。 */
  tableRootOf(id: NodeId | null | undefined): SceneNode | null {
    let cur = id ? this.doc.nodes[id] : undefined;
    let guard = 0;
    while (cur && guard++ < 32) {
      if (isTableRoot(cur)) return cur;
      cur = cur.parentId ? this.doc.nodes[cur.parentId] : undefined;
    }
    return null;
  }

  /** 表格根是否落在实例里：实例上只允许改文案/主题，结构改动置灰（T8 未选，先守住入口）。 */
  isTableLocked(root: SceneNode): boolean {
    return Boolean(root.instanceOf || instanceRootOfNode(this.doc, root.id));
  }

  private tableGuard(root: SceneNode | null, structural: boolean): root is SceneNode & { table: TableModel } {
    if (!isTableRoot(root)) {
      this.showHint('请先选中一张表格');
      return false;
    }
    if (structural && this.isTableLocked(root)) {
      this.showHint('实例上不能改结构：请编辑主组件，或先「脱离实例」');
      return false;
    }
    return true;
  }

  /** 换主题：只改外观，文案零参与，一条历史。 */
  setTableTheme(rootId: NodeId, themeId: string): number {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return 0;
    const model = (root as SceneNode & { table: TableModel }).table;
    if (model.themeId === themeId) return 0;
    const theme = tableThemeById(themeId);
    let touched = 0;
    this.run(`表格主题「${theme.name}」`, () => {
      // 主题自带的默认值先落，用户之后仍可用开关覆盖（setTableOption 不会再被主题洗掉）。
      model.zebra = theme.zebra ?? false;
      model.rowh = theme.rowh ?? 54;
      applyTableTheme(this.doc, root!, model, theme.id);
      touched = model.cells.length * model.cols.length;
    });
    this.showHint(`已切换到「${theme.name}」：只改外观，${touched} 个单元格文案不变`);
    return touched;
  }

  /**
   * 第十三轮 P0 T1：一次把某套主题刷到作用域内**所有**表格。
   *
   * 为什么需要它：setTableTheme 一次只认一张表，而「按系统规范出原型」的客户
   * 往往有 5–20 张表；逐张点选既慢又容易漏。这里复用同一条主题落地链路
   * （applyTableTheme → layoutTable），所以批量与单张的外观逐像素一致，
   * 且整批只占一条撤销记录。
   */
  applyTableThemeAll(themeId: string, scope: StyleScope = 'doc'): { tables: number; cells: number } {
    const theme = tableThemeById(themeId);
    const roots = this.scopeNodes(scope).filter((n) => isTableRoot(n));
    if (!roots.length) {
      this.showHint('当前范围里没有表格：先插入一张表格，或把范围切到「全部页面」');
      return { tables: 0, cells: 0 };
    }
    let tables = 0;
    let cells = 0;
    this.run(`全部表格换主题「${theme.name}」`, () => {
      const res = this.applyAllTablesSilently(theme.id);
      tables = res.tables;
      cells = res.cells;
    });
    this.showHint(`已把「${theme.name}」应用到 ${tables} 张表格：${cells} 个单元格文案不变`);
    return { tables, cells };
  }

  /** 无历史的批量落地：供 applyTableThemeAll 与主题包导入复用（事务由调用方开）。 */
  private applyAllTablesSilently(themeId: string): { tables: number; cells: number } {
    const theme = tableThemeById(themeId);
    let tables = 0;
    let cells = 0;
    const roots = this.scopeNodes('doc').filter((n) => isTableRoot(n));
    for (const root of roots) {
      const model = (root as SceneNode & { table: TableModel }).table;
      model.zebra = theme.zebra ?? false;
      model.rowh = theme.rowh ?? 54;
      applyTableTheme(this.doc, root, model, theme.id);
      tables += 1;
      cells += model.cells.length * model.cols.length;
    }
    return { tables, cells };
  }

  /**
   * 第十三轮 P0 T0：令牌改动后重刷所有「系统主题」表格。
   *
   * 普通令牌横扫只改字面量相同的地方；系统主题的表格颜色是上一次解析的旧值，
   * 若不只重刷，会出现「容器换了、表头没换」的半套效果。重刷走同一条
   * applyTableTheme，幂等且不碰文案。
   */
  private reapplyTokenizedTables(scope: StyleScope = 'doc'): number {
    let count = 0;
    for (const root of this.scopeNodes(scope)) {
      if (!isTableRoot(root)) continue;
      const model = (root as SceneNode & { table: TableModel }).table;
      if (!tableThemeById(model.themeId).tokenized) continue;
      applyTableTheme(this.doc, root, model, model.themeId);
      count += 1;
    }
    return count;
  }

  /** 表格开关类选项：表头 / 斑马纹 / 行高 / 首列标题。 */
  setTableOption(
    rootId: NodeId,
    patch: Partial<Pick<TableModel, 'header' | 'zebra' | 'rowh' | 'headerCol'>>,
  ): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    this.run('表格选项', () => {
      Object.assign(model, patch);
      if (patch.rowh !== undefined) model.rowh = Math.min(120, Math.max(24, Math.round(patch.rowh!)));
      // applyTableTheme 只写角色字段与几何，不再回写 rowh/zebra，所以这里改的值会保留。
      applyTableTheme(this.doc, root!, model, model.themeId);
    });
  }

  /** 增加一列（默认追加到末尾；index 可插在中间）。 */
  addTableColumn(rootId: NodeId, index?: number): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    if (model.cols.length >= TABLE_MAX_COLS) {
      this.showHint(`${TABLE_MAX_COLS} 列已是软上限：更多列建议拆成两张表`);
      return;
    }
    const at = Math.min(Math.max(0, index ?? model.cols.length), model.cols.length);
    const colName = `C${model.cols.length + 1}`;
    this.run('增加一列', () => {
      const rootNode = root as SceneNode;
      const theme = tableThemeById(model.themeId);
      model.cols.splice(at, 0, { w: 96, align: 'left' });

      // 表头行 + 每个数据行各补一个 text，并插进 cells 的同一列位置。
      model.cells.forEach((row, r) => {
        const isHeader = model.header && r === 0;
        const node = createCellNode(this.doc, rootNode.id, `${isHeader ? '表头' : `行${r}`} ${colName}`, isHeader ? `列${at + 1}` : '', {
          size: isHeader ? theme.header.size : theme.row.size,
          color: isHeader ? theme.header.color : theme.row.color,
        });
        row.splice(at, 0, node.id);
      });

      applyTableTheme(this.doc, rootNode, model, model.themeId);
    });
    this.showHint(`已增加第 ${model.cols.length} 列：列宽可拖，文字直接双击改`);
  }

  /** 删除一列（至少保留 1 列）。 */
  removeTableColumn(rootId: NodeId, index: number): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    if (model.cols.length <= 1) {
      this.showHint('至少保留 1 列');
      return;
    }
    const at = Math.min(Math.max(0, index), model.cols.length - 1);
    this.run('删除一列', () => {
      const rootNode = root as SceneNode;
      const removed: NodeId[] = [];
      model.cells.forEach((row) => {
        const id = row.splice(at, 1)[0];
        if (id) removed.push(id);
      });
      model.cols.splice(at, 1);
      this.removeNodesFrom(removed, rootNode);
      applyTableTheme(this.doc, rootNode, model, model.themeId);
    });
  }

  /** 增加一行（追加到末尾）。 */
  addTableRow(rootId: NodeId): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    if (tableRowCount(model) >= TABLE_MAX_ROWS) {
      this.showHint(`${TABLE_MAX_ROWS} 行已是软上限：更多行建议拆表或改列表`);
      return;
    }
    this.run('增加一行', () => {
      const rootNode = root as SceneNode;
      const theme = tableThemeById(model.themeId);
      const r = tableRowCount(model);
      const fill = createRowFillNode(this.doc, rootNode.id, `行${r + 1}底`);
      const rule = createRuleNode(this.doc, rootNode.id, `行${r + 1}分割线`);
      const cells = model.cols.map((_, c) =>
        createCellNode(this.doc, rootNode.id, `行${r + 1} C${c + 1}`, '', {
          size: theme.row.size,
          color: theme.row.color,
          align: model.cols[c].align,
        }).id,
      );
      model.rowFills.push(fill.id);
      model.rules.push(rule.id);
      model.cells.push(cells);
      applyTableTheme(this.doc, rootNode, model, model.themeId);
    });
  }

  /** 删除一行（至少保留 1 行数据）。 */
  removeTableRow(rootId: NodeId, rowIndex?: number): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    const rows = tableRowCount(model);
    if (rows <= 1) {
      this.showHint('至少保留 1 行数据');
      return;
    }
    const dataIndex = Math.min(Math.max(0, rowIndex ?? rows - 1), rows - 1);
    const cellIndex = model.header ? dataIndex + 1 : dataIndex;
    this.run('删除一行', () => {
      const rootNode = root as SceneNode;
      const removed: NodeId[] = [];
      const row = model.cells.splice(cellIndex, 1)[0] ?? [];
      removed.push(...row);
      const fill = model.rowFills.splice(dataIndex, 1)[0];
      if (fill) removed.push(fill);
      // 行线：表头线在下标 0，数据行 i 的线在下标 i+1（有表头时）。
      const ruleIndex = model.header ? dataIndex + 1 : dataIndex;
      const rule = model.rules.splice(ruleIndex, 1)[0];
      if (rule) removed.push(rule);
      this.removeNodesFrom(removed, rootNode);
      applyTableTheme(this.doc, rootNode, model, model.themeId);
    });
  }

  /** 列属性：宽度 / 对齐 / 数字列。拖拽期间用 live 模式（不写历史，收尾时 commit）。 */
  setTableColumn(rootId: NodeId, index: number, patch: Partial<TableColumn>, live = false): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    const col = model.cols[index];
    if (!col) return;
    const apply = () => {
      const rootNode = root as SceneNode;
      if (patch.w !== undefined) col.w = Math.round(Math.min(TABLE_MAX_COL_W, Math.max(TABLE_MIN_COL_W, patch.w)));
      if (patch.align !== undefined) col.align = patch.align;
      if (patch.numeric !== undefined) col.numeric = patch.numeric;
      layoutTable(this.doc, rootNode, model);
    };
    if (live) {
      apply();
      this.touch();
      return;
    }
    this.run('调整列', apply);
  }

  /** 列宽拖拽：按下开历史，移动只重排，松手提交（一次拖拽 = 一条撤销）。 */
  beginTableColumnResize(): void {
    this.begin('调整列宽');
  }

  resizeTableColumnLive(rootId: NodeId, index: number, w: number): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return;
    this.setTableColumn(rootId, index, { w }, true);
    this.markChanged();
  }

  endTableColumnResize(): void {
    this.commit();
  }

  /** 粘贴/编辑数据：按矩阵重建行列（保留主题与列属性，文案全部重写）。 */
  setTableData(rootId: NodeId, matrix: string[][]): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    this.run('粘贴表格数据', () => this.rebuildTable(root, matrix));
    const model = (root as SceneNode & { table: TableModel }).table;
    this.showHint(`已按粘贴内容重建：${model.cols.length} 列 × ${Math.max(0, model.cells.length - 1)} 行，主题与列宽保留`);
  }

  /**
   * 表格重建（无历史，调用方负责 run）。
   * 第六轮 T3 的「应用数据」与分页都接在这条链上：清旧行 → 建单元格 → layoutTable → applyTableTheme。
   */
  private rebuildTable(root: SceneNode & { table: TableModel }, matrix: string[][]): number {
    const model = root.table;
    const rowsIn = matrix.filter((r) => r.length > 0);
    if (!rowsIn.length) return 0;
    const cols = Math.max(1, Math.min(TABLE_MAX_COLS, Math.max(...rowsIn.map((r) => r.length))));
    const headerRow = model.header ? rowsIn[0] : null;
    const bodyRows = (model.header ? rowsIn.slice(1) : rowsIn).slice(0, TABLE_MAX_ROWS);
    const totalRows = bodyRows.length || 1;
    const theme = tableThemeById(model.themeId);

    // 1) 清掉旧的行底 / 行线 / 单元格（保留容器底与表头底）。
    const removed: NodeId[] = [...model.rowFills, ...model.rules, ...model.cells.flat()];
    this.removeNodesFrom(removed, root);

    // 2) 列宽沿用旧列，多出来的列给默认宽。
    const oldCols = model.cols;
    model.cols = Array.from({ length: cols }, (_, i) => ({
      w: oldCols[i]?.w ?? 96,
      align: oldCols[i]?.align ?? 'left',
      numeric: oldCols[i]?.numeric,
    }));

    // 3) 重建行底色块与行线（表头线 + 每行一条）。
    model.rowFills = Array.from({ length: totalRows }, (_, r) =>
      createRowFillNode(this.doc, root.id, `行${r + 1}底`).id,
    );
    model.rules = [
      createRuleNode(this.doc, root.id, '表头分割线').id,
      ...Array.from({ length: totalRows }, (_, r) => createRuleNode(this.doc, root.id, `行${r + 1}分割线`).id),
    ];

    // 4) 重建文字：表头行始终存在（header=false 时隐藏，保住数据）。
    const headerCells = Array.from({ length: cols }, (_, c) =>
      createCellNode(this.doc, root.id, `表头 C${c + 1}`, headerRow?.[c] ?? '', {
        size: theme.header.size,
        color: theme.header.color,
        align: model.cols[c].align,
      }).id,
    );
    model.cells = [
      headerCells,
      ...Array.from({ length: totalRows }, (_, r) =>
        Array.from({ length: cols }, (_, c) =>
          createCellNode(this.doc, root.id, `行${r + 1} C${c + 1}`, bodyRows[r]?.[c] ?? '', {
            size: theme.row.size,
            color: theme.row.color,
            align: model.cols[c].align,
          }).id,
        ),
      ),
    ];
    applyTableTheme(this.doc, root, model, model.themeId);
    return totalRows;
  }

  /** 从表格里摘除节点（同时从 doc 与 root.children 移除）。 */
  private removeNodesFrom(ids: NodeId[], root: SceneNode): void {
    const set = new Set(ids);
    for (const id of set) delete this.doc.nodes[id];
    root.children = (root.children ?? []).filter((id) => !set.has(id));
    this.selection = this.selection.filter((id) => !set.has(id));
    // 整列/整行被删掉时选区会空：落回表格本身，否则右栏与列尺会一起“消失”。
    if (this.selection.length === 0) this.selection = [root.id];
  }

  /** 选中整列（表头 + 全部单元格），右栏显示列属性。 */
  selectTableColumn(rootId: NodeId, index: number): void {
    const root = this.doc.nodes[rootId];
    if (!isTableRoot(root)) return;
    const model = root.table;
    const ids = model.cells.map((row) => row[index]).filter(Boolean);
    this.setSelection(ids);
  }

  /** 选中整行；rowIndex = -1 表示表头行。 */
  selectTableRow(rootId: NodeId, rowIndex: number): void {
    const root = this.doc.nodes[rootId];
    if (!isTableRoot(root)) return;
    const model = root.table;
    const r = rowIndex < 0 ? (model.header ? 0 : 0) : model.header ? rowIndex + 1 : rowIndex;
    this.setSelection((model.cells[r] ?? []).filter(Boolean));
  }

  /** 当前选区是否刚好等于某张表的一整列（用于右栏列属性块）。 */
  selectedTableColumn(): { root: SceneNode; index: number } | null {
    if (this.selection.length < 2) return null;
    const root = this.tableRootOf(this.selection[0]);
    if (!root || !isTableRoot(root)) return null;
    const model = root.table;
    const set = new Set(this.selection);
    for (let c = 0; c < model.cols.length; c += 1) {
      const ids = model.cells.map((row) => row[c]).filter(Boolean);
      if (ids.length === this.selection.length && ids.every((id) => set.has(id))) return { root, index: c };
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* 第六轮 T2：数据集                                                    */
  /* ------------------------------------------------------------------ */

  /** 全部数据集（缺省空数组，调用方不必判 doc.datasets 是否存在）。 */
  datasets(): Dataset[] {
    return this.doc.datasets ?? [];
  }

  /**
   * 导入数据集：粘贴文本（TSV/CSV）或手工矩阵。
   * 500 行软上限：超出时只取前 500，并明确提示被截断的行数（不静默丢弃）。
   */
  importDataset(text: string, opts: { name?: string; source?: Dataset['source']; header?: boolean } = {}): Dataset | null {
    const matrix = parseMatrix(text);
    if (!matrix.length) {
      this.showHint('没有解析到数据：请先复制 Excel 区域或 CSV 文本');
      return null;
    }
    const ds = datasetFromMatrix(matrix, {
      name: opts.name,
      source: opts.source ?? 'paste',
      header: opts.header !== false,
    });
    const over = rowsOverflow(matrix);
    let created: Dataset | null = null;
    this.run(`导入数据集 · ${ds.name}`, () => {
      this.doc.datasets = [...(this.doc.datasets ?? []), ds];
      created = ds;
    });
    this.showHint(
      over > 0
        ? `已导入 ${ds.rows.length} 行 × ${ds.fields.length} 列；超出上限的 ${over} 行未导入（上限 ${DATASET_MAX_ROWS} 行）`
        : `已导入 ${ds.rows.length} 行 × ${ds.fields.length} 列 · ${ds.name}`,
    );
    return created;
  }

  /** 直接以矩阵建数据集（右栏「新建数据集」用，不经过解析器）。 */
  createDataset(matrix: string[][], opts: { name?: string; source?: Dataset['source']; header?: boolean } = {}): Dataset | null {
    if (!matrix.length) return null;
    const ds = datasetFromMatrix(matrix, opts);
    this.run(`新建数据集 · ${ds.name}`, () => {
      this.doc.datasets = [...(this.doc.datasets ?? []), ds];
    });
    return ds;
  }

  renameDataset(id: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.run('重命名数据集', () => {
      this.doc.datasets = this.datasets().map((d) => (d.id === id ? { ...d, name: trimmed, updatedAt: new Date().toISOString() } : d));
    });
  }

  /**
   * 改字段 key：同步改写所有文本里的 {{旧key}}，页面不留旧引用。
   * 返回被改写的文本节点数（右栏用来给一句明确反馈）。
   */
  renameDatasetField(id: string, index: number, key: string): number {
    const ds = this.datasets().find((d) => d.id === id);
    const field = ds?.fields[index];
    if (!ds || !field) return 0;
    const next = key.trim().replace(/[^\w\u4e00-\u9fa5]/g, '');
    if (!next || next === field.key) return 0;
    if (ds.fields.some((f, i) => i !== index && f.key === next)) {
      this.showHint(`字段 key「${next}」已被占用，换一个`);
      return 0;
    }
    let touched = 0;
    const oldKey = field.key;
    this.run(`改字段 · ${oldKey} → ${next}`, () => {
      this.doc.datasets = this.datasets().map((d) =>
        d.id === id
          ? {
              ...d,
              fields: d.fields.map((f, i) => (i === index ? { ...f, key: next } : f)),
              updatedAt: new Date().toISOString(),
            }
          : d,
      );
      // 表格的列映射也跟着走，否则「应用数据」会静默少一列。
      for (const node of Object.values(this.doc.nodes)) {
        if (!node.table?.datasetId || node.table.datasetId !== id) continue;
        if (!node.table.fieldMap) continue;
        node.table = { ...node.table, fieldMap: node.table.fieldMap.map((k) => (k === oldKey ? next : k)) };
      }
      touched = renameFieldInDoc(this.doc, oldKey, next);
    });
    this.showHint(`字段已改为 ${next}，同步 ${touched} 处文本`);
    return touched;
  }

  setDatasetFieldType(id: string, index: number, type: DatasetField['type']): void {
    this.run('改字段类型', () => {
      this.doc.datasets = this.datasets().map((d) =>
        d.id === id ? { ...d, fields: d.fields.map((f, i) => (i === index ? { ...f, type } : f)) } : d,
      );
    });
  }

  /** 改表头显示名（不影响插值 key，也不动任何文本）。 */
  renameDatasetFieldLabel(id: string, index: number, label: string): void {
    const trimmed = label.trim();
    if (!trimmed) return;
    this.run('改字段显示名', () => {
      this.doc.datasets = this.datasets().map((d) =>
        d.id === id ? { ...d, fields: d.fields.map((f, i) => (i === index ? { ...f, label: trimmed } : f)) } : d,
      );
    });
  }

  /** 删除数据集：不静默清空引用，保留最后一次写入的值，并提示重新绑定。 */
  deleteDataset(id: string): void {
    const ds = this.datasets().find((d) => d.id === id);
    if (!ds) return;
    this.run(`删除数据集 · ${ds.name}`, () => {
      this.doc.datasets = this.datasets().filter((d) => d.id !== id);
    });
    const refs = Object.values(this.doc.nodes).filter((n) => n.table?.datasetId === id || n.bind?.datasetId === id).length;
    this.showHint(refs ? `已删除数据集；${refs} 处引用保留最后的值，可在右栏重新绑定` : `已删除数据集 · ${ds.name}`);
  }

  updateDatasetCell(id: string, row: number, col: number, value: string): void {
    this.run('编辑数据集单元格', () => {
      this.doc.datasets = this.datasets().map((d) => {
        if (d.id !== id) return d;
        const rows = d.rows.map((r) => r.slice());
        while (rows.length <= row) rows.push(Array.from({ length: d.fields.length }, () => ''));
        rows[row][col] = value;
        return { ...d, rows, updatedAt: new Date().toISOString() };
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 第六轮 T3：表格绑定数据集 + 分页                                       */
  /* ------------------------------------------------------------------ */

  /** 绑定 / 解绑数据源。绑定后按列顺序给一份默认字段映射。 */
  setTableDataset(rootId: NodeId, datasetId: string | null): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    const model = root.table;
    const ds = datasetById(this.doc, datasetId ?? undefined);
    this.run(datasetId ? `绑定数据源 · ${ds?.name ?? ''}` : '解绑数据源', () => {
      model.datasetId = datasetId ?? undefined;
      model.fieldMap = ds ? defaultFieldMap(model, ds) : undefined;
      model.pageIndex = ds ? 0 : undefined;
    });
  }

  setTableFieldMap(rootId: NodeId, map: (string | null)[]): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return;
    this.run('修改列映射', () => {
      root.table.fieldMap = map.slice();
    });
  }

  setTablePageSize(rootId: NodeId, size: number): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return;
    const next = Math.max(0, Math.round(size));
    this.run('修改分页', () => {
      root.table.pageSize = next || undefined;
      root.table.pageIndex = next ? 0 : undefined;
    });
  }

  /**
   * 应用数据：把数据集当前页写进表格。
   * 走 rebuildTable 同一条链，只写 text.content，列宽/主题/对齐全部保留，一条历史回退。
   */
  applyTableDataset(rootId: NodeId): { rows: number; cols: number; hiddenFields: number } | null {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return null;
    const model = root.table;
    const ds = datasetById(this.doc, model.datasetId);
    if (!ds) {
      this.showHint('数据源已删除：先在右栏重新绑定数据集');
      return null;
    }
    const map = model.fieldMap && model.fieldMap.length === model.cols.length ? model.fieldMap : defaultFieldMap(model, ds);
    const pageSize = model.pageSize ?? 0;
    const pageIndex = Math.max(0, model.pageIndex ?? 0);
    const slice = pageSize > 0 ? ds.rows.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize) : ds.rows;
    const head = model.header ? [map.map((k) => fieldOf(ds, k ?? undefined)?.label ?? '')] : [];
    const matrix = [
      ...head,
      ...slice.map((row) => map.map((k) => (k ? formatCell(row[ds.fields.findIndex((f) => f.key === k)], fieldOf(ds, k)) : ''))),
    ];
    this.run(`应用数据 · ${ds.name}`, () => {
      model.fieldMap = map;
      this.rebuildTable(root, matrix);
    });
    const shown = map.filter(Boolean).length;
    const hiddenFields = Math.max(0, ds.fields.length - shown);
    this.showHint(
      `已应用 ${slice.length} 行 × ${shown} 列${hiddenFields ? `；数据集还有 ${hiddenFields} 列未展示` : ''}`,
    );
    return { rows: slice.length, cols: model.cols.length, hiddenFields };
  }

  /** 分页：按 pageSize 把一张表拆成 N 帧，横向排到当前帧右侧 48px。 */
  paginateTable(rootId: NodeId): { pages: number; frames: NodeId[] } | null {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return null;
    const model = root.table;
    const ds = datasetById(this.doc, model.datasetId);
    if (!ds) {
      this.showHint('先绑定数据集，再设置分页');
      return null;
    }
    const size = model.pageSize ?? 0;
    if (!size) {
      this.showHint('先在右栏把「每页行数」设为 10 / 12 / 20');
      return null;
    }
    const frame = frameOf(this.doc, root.id);
    if (!frame) return null;
    const pages = Math.max(1, Math.ceil(ds.rows.length / size));
    if (pages <= 1) {
      this.showHint(`数据只有 ${ds.rows.length} 行，一页就放得下`);
      return null;
    }
    const page = pageOfFrame(this.doc, frame.id) ?? this.activePage();
    const created: NodeId[] = [frame.id];

    const matrixOf = (p: number): string[][] => {
      const map = model.fieldMap && model.fieldMap.length === model.cols.length ? model.fieldMap : defaultFieldMap(model, ds);
      const slice = ds.rows.slice(p * size, (p + 1) * size);
      const head = model.header ? [map.map((k) => fieldOf(ds, k ?? undefined)?.label ?? '')] : [];
      return [
        ...head,
        ...slice.map((row) => map.map((k) => (k ? formatCell(row[ds.fields.findIndex((f) => f.key === k)], fieldOf(ds, k)) : ''))),
      ];
    };

    this.run(`表格分页 · ${pages} 帧`, () => {
      model.pageSize = size;
      model.pageIndex = 0;
      this.rebuildTable(root, matrixOf(0));
      this.upsertPageLabel(frame.id, root, 1, pages);
      let dx = frame.w + 48;
      for (let p = 1; p < pages; p += 1) {
        const copy = this.cloneSubtree(frame.id, dx, 0);
        if (!copy) break;
        copy.name = `${frame.name} · P${p + 1}`;
        copy.stateOf = frame.stateOf;
        copy.stateKind = frame.stateKind;
        page.frameIds.push(copy.id);
        created.push(copy.id);
        const cloneRoot = this.tableRootIn(copy.id);
        if (cloneRoot) {
          cloneRoot.name = `${root.name} · P${p + 1}`;
          cloneRoot.table.pageIndex = p;
          cloneRoot.table.pageSize = size;
          this.rebuildTable(cloneRoot, matrixOf(p));
          this.upsertPageLabel(copy.id, cloneRoot, p + 1, pages);
        }
        dx += frame.w + 48;
      }
      this.selection = [frame.id];
    });
    this.showHint(`已按每页 ${size} 行分页：${pages} 帧，P2 起排在原帧右侧 48px`);
    return { pages, frames: created };
  }

  /** 帧内找第一个表格根（分页克隆后定位副本用）。 */
  private tableRootIn(frameId: NodeId): (SceneNode & { table: TableModel }) | null {
    const walk = (id: NodeId): (SceneNode & { table: TableModel }) | null => {
      const n = this.doc.nodes[id];
      if (!n) return null;
      if (n.table) return n as SceneNode & { table: TableModel };
      for (const cid of n.children ?? []) {
        const hit = walk(cid);
        if (hit) return hit;
      }
      return null;
    };
    const frame = this.doc.nodes[frameId];
    if (!frame) return null;
    for (const cid of frame.children ?? []) {
      const hit = walk(cid);
      if (hit) return hit;
    }
    return null;
  }

  /** 表底「第 n/N 页」：不存在就建一个，存在就改文案（重复分页不会越堆越多）。 */
  private upsertPageLabel(frameId: NodeId, table: SceneNode, page: number, total: number): void {
    const frame = this.doc.nodes[frameId];
    if (!frame) return;
    const label = `第 ${page}/${total} 页`;
    const existing = (frame.children ?? []).map((id) => this.doc.nodes[id]).find((n) => n?.name === '页码');
    if (existing?.text) {
      existing.text = { ...existing.text, content: label };
      existing.x = table.x;
      existing.y = table.y + table.h + 10;
      existing.w = table.w;
      return;
    }
    const node = createNode({
      type: 'text',
      name: '页码',
      parentId: frame.id,
      x: table.x,
      y: table.y + table.h + 10,
      w: table.w,
      h: 16,
      text: {
        content: label,
        fontFamily: DEFAULT_FONT,
        fontSize: 11,
        fontWeight: 400,
        lineHeight: 1.3,
        letterSpacing: 0,
        color: '#8A96A8',
        align: 'right',
      },
    });
    this.doc.nodes[node.id] = node;
    frame.children = [...(frame.children ?? []), node.id];
  }

  /* ------------------------------------------------------------------ */
  /* 第六轮 T4：状态四态                                                  */
  /* ------------------------------------------------------------------ */

  /** 选中的帧（单帧选中时返回它，否则 null）。 */
  selectedFrame(): SceneNode | null {
    if (this.selection.length !== 1) return null;
    const n = this.doc.nodes[this.selection[0]];
    return n?.type === 'frame' ? n : null;
  }

  /** 生成状态组：默认帧 + 空 / 加载 / 异常三帧，一次克隆并铺好占位块。 */
  generateStateGroup(frameId: NodeId): NodeId[] {
    const frame = this.doc.nodes[frameId];
    if (!frame || frame.type !== 'frame') {
      this.showHint('先选中一个画板，再生成状态组');
      return [];
    }
    const created: NodeId[] = [];
    const page = pageOfFrame(this.doc, frame.id) ?? this.activePage();
    this.run('生成状态组', () => {
      frame.stateKind = 'base';
      frame.stateOf = frame.id;
      created.push(frame.id);
      const kinds: Array<{ kind: 'empty' | 'loading' | 'error'; name: string }> = [
        { kind: 'empty', name: '空态' },
        { kind: 'loading', name: '加载' },
        { kind: 'error', name: '异常' },
      ];
      let dx = frame.w + 48;
      for (const k of kinds) {
        const copy = this.cloneSubtree(frame.id, dx, 0);
        if (!copy) break;
        copy.name = `${frame.name} / ${k.name}`;
        copy.stateOf = frame.id;
        copy.stateKind = k.kind;
        page.frameIds.push(copy.id);
        created.push(copy.id);
        this.fillStatePlaceholder(copy, k.kind);
        dx += frame.w + 48;
      }
      this.selection = [frame.id];
    });
    this.showHint('已生成状态组：空态 / 加载 / 异常，预览与导出右上角可切换');
    return created;
  }

  /** 状态帧的内容：盖一层白底 + 内置占位块（都是普通图层，生成后可随便改）。 */
  private fillStatePlaceholder(frame: SceneNode, kind: 'empty' | 'loading' | 'error'): void {
    const pad = 24;
    const boxX = frame.x + pad;
    const boxY = frame.y + Math.round(frame.h * 0.3);
    const boxW = frame.w - pad * 2;
    const ids: NodeId[] = [];
    const add = (n: SceneNode): void => {
      this.doc.nodes[n.id] = n;
      ids.push(n.id);
    };
    // 盖住原内容的白底：状态帧不显示上一态的真实数据。
    add(
      createNode({
        type: 'rect',
        name: '状态遮罩',
        parentId: frame.id,
        x: frame.x,
        y: frame.y,
        w: frame.w,
        h: frame.h,
        fill: '#FFFFFF',
      }),
    );
    if (kind === 'loading') {
      for (let i = 0; i < 6; i += 1) {
        add(
          createNode({
            type: 'rect',
            name: `骨架 ${i + 1}`,
            parentId: frame.id,
            x: boxX,
            y: boxY + i * 34,
            w: Math.round(boxW * (i % 3 === 0 ? 0.9 : i % 3 === 1 ? 0.72 : 1)),
            h: 14,
            fill: '#EDF1F7',
            radius: 7,
          }),
        );
      }
    } else {
      const isError = kind === 'error';
      add(
        createNode({
          type: 'ellipse',
          name: isError ? '错误图标' : '空态图标',
          parentId: frame.id,
          x: frame.x + Math.round(frame.w / 2) - 24,
          y: boxY,
          w: 48,
          h: 48,
          fill: isError ? '#FBE9E6' : '#EEF2F9',
          stroke: { color: isError ? '#F0CFC9' : '#DCE4F0', width: 1 },
        }),
      );
      add(
        createNode({
          type: 'text',
          name: '主标题',
          parentId: frame.id,
          x: boxX,
          y: boxY + 64,
          w: boxW,
          h: 24,
          text: {
            content: isError ? '加载失败 · 网络超时' : '暂无数据',
            fontFamily: DEFAULT_FONT,
            fontSize: 16,
            fontWeight: 600,
            lineHeight: 1.4,
            letterSpacing: 0,
            color: '#141A26',
            align: 'center',
          },
        }),
      );
      add(
        createNode({
          type: 'text',
          name: '副标题',
          parentId: frame.id,
          x: boxX,
          y: boxY + 96,
          w: boxW,
          h: 20,
          text: {
            content: isError ? '请检查网络后重试，或联系客服' : '导入或调整筛选条件后重试',
            fontFamily: DEFAULT_FONT,
            fontSize: 13,
            fontWeight: 400,
            lineHeight: 1.4,
            letterSpacing: 0,
            color: '#8A96A8',
            align: 'center',
          },
        }),
      );
      const btnW = 108;
      const btn = createNode({
        type: 'rect',
        name: isError ? '重试按钮' : '去导入按钮',
        parentId: frame.id,
        x: frame.x + Math.round((frame.w - btnW) / 2),
        y: boxY + 132,
        w: btnW,
        h: 34,
        fill: isError ? '#3E6BE0' : '#F1F5FC',
        radius: 8,
        stroke: isError ? null : { color: '#DCE4F0', width: 1 },
      });
      add(btn);
      add(
        createNode({
          type: 'text',
          name: '按钮文案',
          parentId: frame.id,
          x: btn.x,
          y: btn.y + 8,
          w: btnW,
          h: 18,
          text: {
            content: isError ? '重试' : '去导入',
            fontFamily: DEFAULT_FONT,
            fontSize: 13,
            fontWeight: 500,
            lineHeight: 1.3,
            letterSpacing: 0,
            color: isError ? '#FFFFFF' : '#2F56C4',
            align: 'center',
          },
        }),
      );
      if (isError) {
        // 异常态自带一条回默认态的热区：门禁不留死链，演示时点「重试」能回到正常页。
        this.doc.prototype.links.push({
          id: uid('l'),
          sourceNodeId: btn.id,
          trigger: 'click',
          action: 'navigate',
          targetFrameId: frame.stateOf ?? frame.id,
          transition: { type: 'fade', duration: 220, direction: 'left', easing: 'ease-out' },
        });
      }
    }
    frame.children = [...(frame.children ?? []), ...ids];
    // 占位块统一提到最上层：克隆来的原内容在下面，白底才能盖住它。
    const own = new Set(ids);
    frame.children = [...frame.children.filter((id) => !own.has(id)), ...ids];
  }


  resetOverrides(instanceId: NodeId): void {
    const inst = this.doc.nodes[instanceId];
    if (!inst?.instanceOf) return;
    this.run('重置实例覆盖', () => {
      inst.overrides = {};
      this.syncInstance(instanceId);
    });
  }

  /** 脱离实例：删除组件关联，保留当前画面，变成普通图层。 */
  detachInstance(instanceId: NodeId): void {
    const inst = this.doc.nodes[instanceId];
    if (!inst?.instanceOf) return;
    this.run('脱离实例', () => {
      this.stripInstanceFields(inst);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 快速样式 / 样式管理控制中心                                          */
  /* ------------------------------------------------------------------ */

  /** 控制中心展示用的令牌表（已合并文档里保存的当前值）。 */
  styleTokens(): StyleToken[] {
    return resolveTokens(this.doc);
  }

  /** 指定作用域内的全部节点（含画板本身），样式令牌横扫与批量统一都基于它。 */
  private scopeNodes(scope: StyleScope): SceneNode[] {
    if (scope === 'selection') {
      const out = new Map<NodeId, SceneNode>();
      for (const id of this.selection) {
        const root = this.doc.nodes[id];
        if (!root) continue;
        out.set(root.id, root);
        for (const d of descendantsOf(this.doc, root.id)) out.set(d.id, d);
      }
      return [...out.values()];
    }
    const frames = scope === 'page' ? this.pageFrames() : framesOf(this.doc);
    const out: SceneNode[] = [];
    for (const frame of frames) {
      out.push(frame);
      for (const d of descendantsOf(this.doc, frame.id)) out.push(d);
    }
    return out;
  }

  /** 把一个样式补丁翻译成某个节点上真正需要写的字段；不匹配就返回 null。 */
  private stylePatchFor(n: SceneNode, p: StylePatch): Partial<SceneNode> | null {
    const next: Partial<SceneNode> = {};
    if (p.fill !== undefined && (n.type === 'rect' || n.type === 'ellipse')) next.fill = p.fill;
    if (p.stroke !== undefined && (n.type === 'rect' || n.type === 'ellipse')) {
      next.stroke = p.stroke ? { ...p.stroke } : null;
    }
    // 圆角只对矩形有意义：圆形的圆角由 50% 决定，线段没有面积。
    if (p.radius !== undefined && n.type === 'rect') next.radius = p.radius;
    if (p.shadow !== undefined) next.shadow = p.shadow;
    if (p.textColor !== undefined && n.text) next.text = { ...n.text, color: p.textColor };
    if (p.fontSize !== undefined && n.text) {
      next.text = { ...(next.text ?? n.text), fontSize: p.fontSize };
    }
    return Object.keys(next).length ? next : null;
  }

  /**
   * 对一个容器（组件/编组/画板）的整棵子树套用统一样式。
   * 走 patchNode 而不是直接赋值，是为了让“实例内部”的修改自动记成覆盖，
   * 否则下一次主组件同步会把这些改动抹掉。
   */
  styleSubtree(scopeId: NodeId, patch: StylePatch, label = '统一调整样式'): number {
    const root = this.doc.nodes[scopeId];
    if (!root) return 0;
    const targets = [root, ...descendantsOf(this.doc, scopeId)];
    let count = 0;
    this.run(label, () => {
      for (const n of targets) {
        const next = this.stylePatchFor(n, patch);
        if (!next) continue;
        this.patchNode(n.id, next);
        count += 1;
      }
    });
    return count;
  }

  /**
   * 批量统一所有组件/实例的样式（控制中心的“统一组件样式”）。
   *
   * 第十三轮 P0 T2：表格是「角色树」而不是普通组件——扁平补丁会把表头/斑马/线
   * 压成同一个颜色（第十三轮实测：残留 5 种颜色，半灰半主题）。因此这里显式跳过
   * 表格根及其子树，并把跳过的张数回报给用户，引导改用表格主题。
   */
  restyleComponents(patch: StylePatch, scope: StyleScope = 'doc'): number {
    if (!Object.keys(patch).length) return 0;
    const all = this.scopeNodes(scope).filter((n) => n.isComponent || n.instanceOf);
    const tables = all.filter((n) => isTableRoot(n));
    const roots = all.filter((n) => !isTableRoot(n));
    let count = 0;
    this.run('统一组件样式', () => {
      for (const root of roots) {
        for (const n of [root, ...descendantsOf(this.doc, root.id)]) {
          // 实例内部的表格同样受保护（表格根可以作为实例子树出现）。
          if (isTableRoot(n) || ancestorsOf(this.doc, n.id).some((a) => isTableRoot(a))) continue;
          const next = this.stylePatchFor(n, patch);
          if (!next) continue;
          this.patchNode(n.id, next);
          count += 1;
        }
      }
    });
    if (tables.length) {
      this.showHint(`已统一 ${count} 个图层；跳过 ${tables.length} 张表格（表格请用「表格主题」改，避免表头/斑马纹被压平）`);
    }
    return count;
  }

  /**
   * 修改样式令牌并横扫作用域内的字面量匹配。
   *
   * 匹配规则（与预设组件的生成口径一致）：
   * - color：填充纯色 / 渐变两端 / 描边色 / 文字色，只要等于旧值就替换；
   * - fontSize：文字字号等于旧值；
   * - radius：矩形圆角等于旧值；
   * - shadow：阴影档位等于旧值。
   * 返回被改动的节点数，控制中心用它给出“影响了 N 个图层”的反馈。
   */
  setStyleToken(id: string, next: string | number, scope: StyleScope): number {
    const token = this.styleTokens().find((t) => t.id === id);
    if (!token) return 0;
    const prev = token.value;
    // 令牌值本身总要写回文档，哪怕当前没有任何节点使用它（下次插入预设就会用上）。
    if (prev === next) {
      this.doc.styles = { ...(this.doc.styles ?? {}), [id]: next };
      this.notify();
      return 0;
    }
    const nodes = this.scopeNodes(scope);
    let count = 0;
    // 令牌横扫期间抑制“手动改样式”的标记清理：节点和样式库会被同一规则同步改写，
    // 组件仍然等于它原来的命名样式，此时把 styleId 清掉反而让右栏显示“未套用”。
    const prevFlag = this.applyingStyle;
    this.applyingStyle = true;
    try {
      this.run('调整样式令牌', () => {
        for (const n of nodes) {
          const patch = this.tokenPatch(n, token, prev, next);
          if (!patch) continue;
          this.patchNode(n.id, patch);
          count += 1;
        }
        this.doc.styles = { ...(this.doc.styles ?? {}), [id]: next };
        // 联动命名样式库：否则下次套用旧样式会把刚改掉的旧颜色又贴回来。
        this.rewriteStyleLibrary(token, prev, next);
        // P0 T0：表格角色令牌改动后，重刷所有「系统主题」表格（避免半套换皮）。
        if (isTableRoleToken(id)) this.reapplyTokenizedTables(scope);
      });
    } finally {
      this.applyingStyle = prevFlag;
    }
    return count;
  }

  /**
   * 第十三轮 P0 T3：导出当前文档的主题包（.asr-theme.json）。
   *
   * 只导出「与默认值不同」的令牌 + 样式库 + 首个表格的默认主题，
   * 因此同一个客户的设计系统可以压成几百字节，贴进 IM 就能交付。
   */
  exportThemePack(name?: string): ThemePack {
    const firstTable = Object.values(this.doc.nodes).find((n) => isTableRoot(n)) as
      | (SceneNode & { table: TableModel })
      | undefined;
    return themePackFromDoc(
      this.doc,
      name?.trim() || this.doc.name || '未命名主题',
      firstTable?.table.themeId ?? DEFAULT_TABLE_THEME,
    );
  }

  /**
   * 导入主题包：令牌 + 样式库 + 表格默认主题，一个事务、一步撤销。
   * 校验失败不会写半个文档（parseThemePack 先全量校验，再落地）。
   */
  applyThemePack(raw: unknown): { ok: boolean; errors: string[]; warnings: string[]; tables: number } {
    const checked = parseThemePack(raw);
    if (!checked.pack) {
      const first = checked.errors[0] ?? '主题包格式不正确';
      this.showHint(`主题包导入失败：${first}`);
      return { ok: false, errors: checked.errors, warnings: checked.warnings, tables: 0 };
    }
    const pack = checked.pack;
    let tables = 0;
    this.run(`导入主题包「${pack.name}」`, () => {
      this.doc.styles = { ...(this.doc.styles ?? {}), ...pack.tokens };
      if (pack.componentStyles?.length) {
        // 按 id 合并：包里没有的旧样式保留，包里的覆盖同名项。
        const current = this.doc.componentStyles?.length
          ? this.doc.componentStyles
          : resolveComponentStyles(this.doc);
        const byId = new Map(current.map((s) => [s.id, s]));
        for (const s of pack.componentStyles) byId.set(s.id, { ...s, patch: { ...s.patch } });
        this.doc.componentStyles = [...byId.values()];
      }
      if (pack.tableThemeId) tables = this.applyAllTablesSilently(pack.tableThemeId).tables;
      // 令牌变了：没有指定表格主题时，至少把系统主题的表格重刷一遍。
      tables = Math.max(tables, this.reapplyTokenizedTables('doc'));
    });
    this.showHint(
      `已导入主题包「${pack.name}」：${Object.keys(pack.tokens).length} 个令牌${tables ? `、${tables} 张表格` : ''}`,
    );
    return { ok: true, errors: [], warnings: checked.warnings, tables };
  }

  /** 令牌变化时同步改写落盘的样式库（与节点横扫同一套“旧值 → 新值”规则）。 */
  private rewriteStyleLibrary(token: StyleToken, prev: string | number, next: string | number): void {
    const lib = this.doc.componentStyles;
    if (!lib?.length) return;
    for (const s of lib) {
      const p = s.patch;
      if (token.kind === 'color') {
        const from = String(prev);
        const to = String(next);
        if (p.fill === from) p.fill = to;
        if (p.stroke?.color === from) p.stroke = { ...p.stroke, color: to };
        if (p.textColor === from) p.textColor = to;
      } else if (token.kind === 'fontSize') {
        if (p.fontSize === prev) p.fontSize = Number(next);
      } else if (token.kind === 'radius') {
        if (p.radius === prev) p.radius = Number(next);
      } else if (token.kind === 'shadow') {
        if (p.shadow === prev) p.shadow = next as SceneNode['shadow'];
      }
    }
  }

  /** 令牌 → 节点属性补丁（见 setStyleToken 的匹配规则）。 */
  private tokenPatch(
    n: SceneNode,
    token: StyleToken,
    prev: string | number,
    next: string | number,
  ): Partial<SceneNode> | null {
    switch (token.kind) {
      case 'color': {
        const from = String(prev);
        const to = String(next);
        const patch: Partial<SceneNode> = {};
        if (n.fill === from) patch.fill = to;
        else if (n.fill && typeof n.fill === 'object') {
          const g = { ...n.fill };
          let changed = false;
          if (g.from === from) {
            g.from = to;
            changed = true;
          }
          if (g.to === from) {
            g.to = to;
            changed = true;
          }
          if (changed) patch.fill = g;
        }
        if (n.stroke?.color === from) patch.stroke = { ...n.stroke, color: to };
        if (n.text?.color === from) patch.text = { ...n.text, color: to };
        return Object.keys(patch).length ? patch : null;
      }
      case 'fontSize':
        return n.text && n.text.fontSize === prev ? { text: { ...n.text, fontSize: Number(next) } } : null;
      case 'radius':
        return n.type === 'rect' && n.radius === prev ? { radius: Number(next) } : null;
      case 'shadow':
        return n.shadow === prev ? { shadow: next as SceneNode['shadow'] } : null;
      default:
        return null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* 命名样式（方案 A：右栏「样式」行 + 「管理样式」浮层）                  */
  /* ------------------------------------------------------------------ */

  /** 当前样式库（落盘优先，否则按令牌生成内置种子）。 */
  componentStyles(): ComponentStyle[] {
    return resolveComponentStyles(this.doc);
  }

  private styleFor(styleId: string): ComponentStyle | undefined {
    return this.componentStyles().find((s) => s.id === styleId);
  }

  /**
   * 选中对象当前“属于”哪个样式：只认节点上的 styleId 标记。
   *
   * 为什么不做“按属性反查”：一个组件里通常有多个矩形和文字，反查要定义权重，
   * 容易出现“改了一个内部小图标就显示成别的样式”的误判；标记由套用动作写入、
   * 手动改样式时清除，语义更可预期。
   */
  currentStyleId(node: SceneNode | null): string | null {
    if (!node?.styleId) return null;
    return this.styleFor(node.styleId) ? node.styleId : null;
  }

  /** 把命名样式套到当前选中对象（整棵子树），返回被改动的图层数。 */
  applyComponentStyle(styleId: string): number {
    const style = this.styleFor(styleId);
    const root = this.singleSelected();
    if (!style || !root) return 0;
    // 第五轮 T0：表格上禁用按钮类命名样式。
    // 扁平补丁刷整棵子树会把「表头/行/分割线」全部刷成一个色（实测 23 个图层压成蓝板），
    // 所以在入口上堵掉，把用户引到「表格主题」——那里按角色写字段，不会毁结构。
    if (isTableRoot(root)) {
      this.showHint('表格请用「表格主题」换外观：按钮类样式会压平表头与分割线');
      return 0;
    }
    let count = 0;
    this.applyingStyle = true;
    try {
      this.run(`套用样式「${style.name}」`, () => {
        for (const n of [root, ...descendantsOf(this.doc, root.id)]) {
          const next = this.stylePatchFor(n, style.patch);
          if (!next) continue;
          this.patchNode(n.id, next);
          count += 1;
        }
        // 标记只写在根节点：子图层归属由根决定，避免同步实例时到处写标记。
        const r = this.doc.nodes[root.id];
        if (r) r.styleId = style.id;
      });
    } finally {
      this.applyingStyle = false;
    }
    this.showHint(count ? `已套用「${style.name}」：${count} 个图层` : `「${style.name}」在这个组件里没有可套用的图层`);
    return count;
  }

  /**
   * 悬停预览：只改内存并重绘，不写历史、不落盘。
   * 每次预览都从干净快照重放，避免「A → B → C」悬停时补丁互相叠加。
   */
  previewComponentStyle(styleId: string): void {
    const style = this.styleFor(styleId);
    const root = this.singleSelected();
    if (!style || !root) return;
    // 与 applyComponentStyle 同一道门槛：表格不做“悬停预览压平”。
    if (isTableRoot(root)) return;
    if (!this.stylePreviewDoc) this.stylePreviewDoc = structuredClone(this.doc);
    else this.doc = structuredClone(this.stylePreviewDoc);
    const live = this.doc;
    const base = live.nodes[root.id];
    if (!base) return;
    for (const n of [base, ...descendantsOf(live, root.id)]) {
      const next = this.stylePatchFor(n, style.patch);
      // 预览不走 patchNode：实例覆盖的记账只应该发生在“真的套用”时。
      if (next) Object.assign(n, next);
    }
    this.notify();
  }

  /** 结束预览并回滚到快照；没有预览时是空操作（可安全重复调用）。 */
  endStylePreview(): void {
    if (!this.stylePreviewDoc) return;
    this.doc = this.stylePreviewDoc;
    this.stylePreviewDoc = null;
    this.notify();
  }

  /** 首次修改样式库时，把内置种子落盘（之后令牌改动会同步改写这份落盘数据）。 */
  private ensureStyleLibrary(): ComponentStyle[] {
    if (!this.doc.componentStyles?.length) {
      this.doc.componentStyles = resolveComponentStyles(this.doc).map((s) => ({ ...s, patch: { ...s.patch } }));
    }
    return this.doc.componentStyles;
  }

  /** 从当前选中组件的外观反推一份样式补丁（用于「从当前组件新建样式」）。 */
  private snapshotStyle(root: SceneNode): StylePatch {
    const nodes = [root, ...descendantsOf(this.doc, root.id)];
    // 取第一个有纯色填充的矩形：按钮/卡片的主色都在它身上，比取根节点更稳。
    const rect = nodes.find((n) => n.type === 'rect' && typeof n.fill === 'string') ?? nodes.find((n) => n.type === 'rect');
    const text = nodes.find((n) => n.text);
    const patch: StylePatch = {};
    const fill = rect?.fill ?? (typeof root.fill === 'string' ? root.fill : undefined);
    if (typeof fill === 'string') patch.fill = fill;
    if (rect?.stroke) patch.stroke = { ...rect.stroke };
    if (rect) patch.radius = rect.radius;
    patch.shadow = root.shadow;
    if (text?.text) {
      patch.textColor = text.text.color;
      patch.fontSize = text.text.fontSize;
    }
    return patch;
  }

  /** 以选中组件当前外观新建样式，并立刻标记为它的当前样式。 */
  createComponentStyleFromSelection(name?: string): string | null {
    const root = this.singleSelected();
    if (!root) return null;
    const patch = this.snapshotStyle(root);
    const used = (this.doc.componentStyles ?? []).filter((s) => s.group === '自定义').length;
    const style: ComponentStyle = {
      id: uid('cs'),
      name: name?.trim() || `自定义 / 样式 ${used + 1}`,
      group: '自定义',
      patch,
    };
    this.run('新建样式', () => {
      this.ensureStyleLibrary().push(style);
      const r = this.doc.nodes[root.id];
      if (r) r.styleId = style.id;
    });
    this.showHint(`已新建样式「${style.name}」`);
    return style.id;
  }

  /** 复制一份样式（命名规则：原名 + 副本 N），便于在一个样式上做微调。 */
  duplicateComponentStyle(styleId: string): string | null {
    const src = this.styleFor(styleId);
    if (!src) return null;
    const n = (this.doc.componentStyles ?? []).filter((s) => s.name.includes('副本')).length + 1;
    const copy: ComponentStyle = {
      id: uid('cs'),
      name: `${src.name.split(' / ')[0]} 副本 ${n}`,
      group: src.group,
      patch: { ...src.patch, stroke: src.patch.stroke ? { ...src.patch.stroke } : undefined },
    };
    this.run('复制样式', () => {
      this.ensureStyleLibrary().push(copy);
    });
    return copy.id;
  }

  /** 重命名 / 改分组；两者都为空或未变化时不做任何事（避免空历史）。 */
  renameComponentStyle(styleId: string, name: string, group: string): void {
    const lib = this.doc.componentStyles;
    const style = lib?.find((s) => s.id === styleId);
    const nextName = name.trim();
    const nextGroup = group.trim();
    if (!style || !nextName || (style.name === nextName && style.group === nextGroup)) return;
    this.run('重命名样式', () => {
      style.name = nextName;
      style.group = nextGroup || style.group;
    });
  }

  /** 删除样式，并摘掉所有节点上的归属标记（节点外观保持原样，不连带改画布）。 */
  deleteComponentStyle(styleId: string): void {
    const lib = this.doc.componentStyles;
    const idx = lib?.findIndex((s) => s.id === styleId) ?? -1;
    if (!lib || idx < 0 || lib.length <= 1) return;
    this.run('删除样式', () => {
      lib.splice(idx, 1);
      for (const n of Object.values(this.doc.nodes)) {
        if (n.styleId === styleId) delete n.styleId;
      }
    });
  }

  /** 手动改样式时清理归属标记：让右栏回到“未套用样式”，而不是显示一个已经不成立的样式名。 */
  private clearStyleTag(n: SceneNode, patch: Partial<SceneNode>): void {
    if (this.applyingStyle || this.stylePreviewDoc) return;
    const touchesFill = patch.fill !== undefined || patch.stroke !== undefined;
    const touchesShape = patch.radius !== undefined || patch.shadow !== undefined;
    // 只改文字内容不算改样式；只有文字色/字号变化才会让样式名失去意义。
    const touchesText = Boolean(patch.text && (patch.text.color !== undefined || patch.text.fontSize !== undefined));
    if (!touchesFill && !touchesShape && !touchesText) return;
    // 标记在组件根上，而 patch 常常落在内部图层：沿父子链向上找第一个带标记的节点。
    let cur: SceneNode | undefined = n;
    while (cur) {
      if (cur.styleId) {
        delete cur.styleId;
        return;
      }
      cur = cur.parentId ? this.doc.nodes[cur.parentId] : undefined;
    }
  }

  /** 选中实例对应的主组件（必要时自动切到它所在页面）。 */
  selectMaster(instanceId: NodeId): void {
    const inst = this.doc.nodes[instanceId];
    const master = inst?.instanceOf ? this.doc.nodes[inst.instanceOf] : null;
    if (!master) return;
    this.focusNode(master.id);
  }

  /** 跨页面定位一个节点：切到它所在页面并选中（组件库/主组件跳转共用）。 */
  focusNode(nodeId: NodeId): void {
    const node = this.doc.nodes[nodeId];
    if (!node) return;
    const frame = frameOf(this.doc, node.id);
    const page = frame ? pageOfFrame(this.doc, frame.id) : null;
    if (page && page.id !== this.doc.activePageId) this.setActivePage(page.id);
    this.setSelection([node.id]);
  }

  /** 选中实例内部图层时，供属性面板提示“修改会变成覆盖”。 */
  instanceRootOf(nodeId: NodeId): SceneNode | null {
    return instanceRootOfNode(this.doc, nodeId);
  }

  /**
   * 把主组件物化为实例：深拷贝整棵子树，写入 masterId 映射，
   * 根节点打 instanceOf + overrides。副本是普通节点，导出时自动展开。
   */
  private materializeInstance(
    masterId: NodeId,
    parentId: NodeId | null,
    x: number,
    y: number,
    overrides?: Record<NodeId, Partial<SceneNode>>,
  ): SceneNode | null {
    const master = this.doc.nodes[masterId];
    if (!master) return null;
    const origin = { x: Math.round(x), y: Math.round(y) };
    const delta = { dx: origin.x - master.x, dy: origin.y - master.y };
    const ov = structuredClone(overrides ?? {});
    const root = this.cloneMasterTree(master, parentId, origin, delta, ov);
    root.instanceOf = masterId;
    root.masterId = masterId;
    root.overrides = ov;
    root.isComponent = false;
    return root;
  }

  /** 深拷贝主组件子树：坐标平移到实例位置，并写入 masterId 与覆盖。 */
  private cloneMasterTree(
    src: SceneNode,
    parentId: NodeId | null,
    origin: { x: number; y: number },
    delta: { dx: number; dy: number },
    overrides: Record<NodeId, Partial<SceneNode>>,
  ): SceneNode {
    const copy: SceneNode = structuredClone(src);
    copy.id = uid('n');
    copy.parentId = parentId;
    copy.masterId = src.id;
    copy.x = parentId === null ? origin.x : Math.round(src.x + delta.dx);
    copy.y = parentId === null ? origin.y : Math.round(src.y + delta.dy);
    delete copy.instanceOf;
    delete copy.overrides;
    delete copy.isComponent;
    // 覆盖只作用于这一层节点；x/y 以实例原点为基准。
    this.applyOverrideToNode(copy, overrides[src.id], origin.x, origin.y);
    // 先入表再递归，保证子节点能找到父级。
    this.doc.nodes[copy.id] = copy;
    copy.children = (src.children ?? [])
      .map((cid) => this.doc.nodes[cid])
      .filter(Boolean)
      .map((child) => this.cloneMasterTree(child, copy.id, origin, delta, overrides).id);
    return copy;
  }

  /** 应用覆盖补丁：x/y 是相对实例原点的坐标。 */
  private applyOverrideToNode(node: SceneNode, patch: Partial<SceneNode> | undefined, originX: number, originY: number): void {
    if (!patch) return;
    const { x, y, ...rest } = patch;
    Object.assign(node, rest);
    if (typeof x === 'number') node.x = originX + x;
    if (typeof y === 'number') node.y = originY + y;
  }

  /** 主组件视觉属性快照：只取渲染相关字段，排除身份、父子与位置。 */
  private visualProps(src: SceneNode): Partial<SceneNode> {
    const out: Partial<SceneNode> = {
      type: src.type,
      w: src.w,
      h: src.h,
      rotation: src.rotation,
      visible: src.visible,
      opacity: src.opacity,
      fill: src.fill,
      stroke: src.stroke,
      radius: src.radius,
      shadow: src.shadow,
    };
    if (src.text) out.text = structuredClone(src.text);
    if (src.image) out.image = structuredClone(src.image);
    if (src.points) out.points = [...src.points];
    // 样式归属跟着主组件走：实例在右栏也应显示“当前样式”，而不是一片空白。
    if (src.styleId) out.styleId = src.styleId;
    return out;
  }

  /** 所有实例从主组件重新同步；每次提交后调用一次（文档体量小，成本可接受）。 */
  private syncInstances(): void {
    for (const n of Object.values(this.doc.nodes)) {
      if (n.instanceOf) this.syncInstance(n.id);
    }
  }

  /** 同步单个实例：刷新根与子树，保留覆盖与实例位置。 */
  private syncInstance(instanceId: NodeId): void {
    const inst = this.doc.nodes[instanceId];
    if (!inst?.instanceOf) return;
    const master = this.doc.nodes[inst.instanceOf];
    if (!master) {
      // 主组件被删除（例如直接删除了主组件图层）：自动脱离，保留现有画面。
      this.stripInstanceFields(inst);
      return;
    }
    const origin = { x: inst.x, y: inst.y };
    const delta = { dx: inst.x - master.x, dy: inst.y - master.y };

    Object.assign(inst, this.visualProps(master));
    inst.name = master.name;
    inst.x = origin.x;
    inst.y = origin.y;
    inst.parentId = inst.parentId ?? master.parentId;
    inst.masterId = master.id;
    inst.isComponent = false;
    this.applyOverrideToNode(inst, inst.overrides?.[master.id], origin.x, origin.y);
    this.reconcileInstanceChildren(inst, master, origin, delta);
  }

  /** 让实例子树与主组件子树一一对齐：新增补、删除清、已有刷新并保留覆盖。 */
  private reconcileInstanceChildren(
    inst: SceneNode,
    master: SceneNode,
    origin: { x: number; y: number },
    delta: { dx: number; dy: number },
  ): void {
    const existing = new Map<NodeId, SceneNode>();
    for (const cid of inst.children ?? []) {
      const child = this.doc.nodes[cid];
      if (child?.masterId) existing.set(child.masterId, child);
    }
    const next: NodeId[] = [];
    const seen = new Set<NodeId>();
    for (const mid of master.children ?? []) {
      const m = this.doc.nodes[mid];
      if (!m) continue;
      let clone = existing.get(mid);
      if (!clone) {
        clone = this.cloneMasterTree(m, inst.id, origin, delta, inst.overrides ?? {});
      } else {
        Object.assign(clone, this.visualProps(m));
        clone.name = m.name;
        clone.x = Math.round(m.x + delta.dx);
        clone.y = Math.round(m.y + delta.dy);
        clone.parentId = inst.id;
        clone.masterId = mid;
        clone.isComponent = false;
        delete clone.instanceOf;
        this.applyOverrideToNode(clone, inst.overrides?.[mid], origin.x, origin.y);
        this.reconcileInstanceChildren(clone, m, origin, delta);
      }
      seen.add(mid);
      next.push(clone.id);
    }
    for (const [mid, clone] of existing) {
      if (!seen.has(mid)) this.removeSubtree(clone.id);
    }
    inst.children = next;
  }

  /** 删除节点及其后代（不做历史包装，供同步/页面删除内部使用）。 */
  private removeSubtree(id: NodeId): void {
    const removed = new Set<NodeId>([id]);
    for (const d of descendantsOf(this.doc, id)) removed.add(d.id);
    for (const node of Object.values(this.doc.nodes)) {
      if (node.children) node.children = node.children.filter((cid) => !removed.has(cid));
    }
    for (const rid of removed) delete this.doc.nodes[rid];
    // 被删节点上的原型热区一并清理，避免导出时出现悬空跳转。
    this.doc.prototype.links = this.doc.prototype.links.filter((l) => !removed.has(l.sourceNodeId));
  }

  /** 清除组件关联字段（脱离实例 / 主组件被删除时）。 */
  private stripInstanceFields(root: SceneNode): void {
    const walk = (n: SceneNode) => {
      delete n.instanceOf;
      delete n.masterId;
      delete n.overrides;
      delete n.isComponent;
      for (const cid of n.children ?? []) {
        const child = this.doc.nodes[cid];
        if (child) walk(child);
      }
    };
    walk(root);
  }

  /* ------------------------------------------------------------------ */
  /* 原型                                                               */
  /* ------------------------------------------------------------------ */

  /**
   * 第四轮（S1）：一个热区可以挂多条交互。
   * 旧实现返回单条，导致“单击跳转 + 悬停提示”这类组合无处安放；
   * 现在一律返回数组，linkOf 仅作为旧调用点的兼容入口保留。
   */
  linksOf(nodeId: NodeId): PrototypeLink[] {
    return this.doc.prototype.links.filter((l) => l.sourceNodeId === nodeId);
  }

  linkOf(nodeId: NodeId): PrototypeLink | undefined {
    return this.doc.prototype.links.find((l) => l.sourceNodeId === nodeId);
  }

  /** 选中一条连线：与节点选区互斥，保证 Delete 的语义只有一种。 */
  setSelectedLink(id: string | null): void {
    if (this.selectedLinkId === id) return;
    this.selectedLinkId = id;
    if (id && this.selection.length) this.selection = [];
    this.notify();
  }

  setHoverLink(id: string | null): void {
    if (this.hoverLinkId === id) return;
    this.hoverLinkId = id;
    this.notify();
  }

  /**
   * 新建一条跳转连线（追加，不再覆盖）。
   * 完全重复的配置（同热区 + 同触发 + 同目标）会被拦下并提示，
   * 避免用户连续点两次“创建”后，画布上叠出两条一模一样的线。
   */
  addLink(
    sourceNodeId: NodeId,
    targetFrameId?: NodeId,
    transition: PrototypeLink['transition']['type'] = 'slide',
  ): string | null {
    const source = this.doc.nodes[sourceNodeId];
    /* 第十五轮：网页页面之间是“整页替换”，默认淡入比滑动自然。 */
    const srcFrameForTransition = source ? frameOf(this.doc, source.id) : null;
    if (srcFrameForTransition && isPageFrame(srcFrameForTransition) && transition === 'slide') {
      transition = 'fade';
    }
    if (!source) {
      this.showHint('先选中一个热区（元素或画板），再连到目标帧');
      return null;
    }
    if (!targetFrameId) {
      this.showHint('先选择目标帧');
      return null;
    }
    // 第十四轮：整画板热区——帧上的连线只防「点自己」，不再禁止帧当热区。
    if (source.type !== 'frame' && sourceNodeId === targetFrameId) {
      this.showHint('热区不能跳到自己所在的帧');
      return null;
    }
    const dup = this.linksOf(sourceNodeId).some(
      (l) => l.action === 'navigate' && l.targetFrameId === targetFrameId && l.trigger === 'click',
    );
    if (dup) {
      this.showHint('这条交互已经存在，改一下触发方式或目标帧再试');
      return null;
    }
    const id = uid('l');
    this.run('新建连线', () => {
      this.doc.prototype.links.push({
        id,
        sourceNodeId,
        trigger: 'click',
        action: 'navigate',
        targetFrameId,
        // 整画板热区默认不做转场（点空白就闪一下，比整页滑走更不吓人）。
        transition:
          source.type === 'frame'
            ? { type: 'fade', duration: 180, easing: 'ease-out' }
            : { type: transition, duration: 260, direction: 'left', easing: 'ease-out' },
      });
      this.selectedLinkId = id;
      this.selection = [];
    });
    return id;
  }

  addBackLink(sourceNodeId: NodeId): string | null {
    const dup = this.linksOf(sourceNodeId).some((l) => l.action === 'back');
    if (dup) {
      this.showHint('这个热区已经有返回交互了');
      return null;
    }
    const id = uid('l');
    this.run('新建返回连线', () => {
      this.doc.prototype.links.push({
        id,
        sourceNodeId,
        trigger: 'click',
        action: 'back',
        transition: { type: 'fade', duration: 220, easing: 'ease-out' },
      });
      this.selectedLinkId = id;
      this.selection = [];
    });
    return id;
  }

  /**
   * 新建一条“空动作”交互（第五轮 P2）。
   * 面板上的「＋ 交互」用它：先落一条无动作的线，用户在编辑器里选动作再补参数，
   * 比逼着用户先选目标帧再改动作少一步。
   */
  addBlankLink(sourceNodeId: NodeId): string | null {
    const source = this.doc.nodes[sourceNodeId];
    if (!source) {
      this.showHint('先选中一个热区（元素或画板）');
      return null;
    }
    const id = uid('l');
    this.run('新建交互', () => {
      this.doc.prototype.links.push({
        id,
        sourceNodeId,
        trigger: 'click',
        action: 'none',
        transition: { type: 'fade', duration: 240, easing: 'ease-out' },
      });
      this.selectedLinkId = id;
      this.selection = [];
    });
    return id;
  }

  /* ---------------- 第十四轮：动作队列（一个触发的多步动作） ---------------- */

  /** 在主动作后追加一步；返回新步骤的下标（失败 -1）。 */
  addStep(linkId: string, action: PrototypeActionId = 'none'): number {
    const link = this.doc.prototype.links.find((l) => l.id === linkId);
    if (!link) return -1;
    let index = -1;
    this.run('加一步动作', () => {
      if (!link.then) link.then = [];
      link.then.push({ action });
      index = link.then.length - 1;
    });
    return index;
  }

  updateStep(linkId: string, index: number, patch: Partial<PrototypeStep>): void {
    this.run('修改动作', () => {
      const link = this.doc.prototype.links.find((l) => l.id === linkId);
      const step = link?.then?.[index];
      if (!step) return;
      Object.assign(step, patch);
      if (patch.action) {
        // 与 updateLink 同一口径：换动作就把上一个动作的专属参数收干净。
        if (patch.action !== 'openmodal' && patch.action !== 'switchmodal') delete step.modal;
        if (patch.action !== 'variant') delete step.variant;
        if (patch.action !== 'scrollin') delete step.scrollin;
        if (patch.action !== 'setvar') delete step.setvar;
        if (patch.action !== 'setvarmode') delete step.varMode;
        if (patch.action !== 'cond') {
          delete step.when;
          delete step.cond;
        }
        if (patch.action !== 'show' && patch.action !== 'hide' && patch.action !== 'toggle') delete step.showhide;
        if (patch.action !== 'settext') delete step.settext;
        if (patch.action !== 'setimage') delete step.setimage;
        if (patch.action !== 'transform') delete step.transform;
        if (patch.action !== 'list') delete step.list;
        if (patch.action !== 'navigate' && patch.action !== 'cond') delete step.targetFrameId;
      }
    });
  }

  removeStep(linkId: string, index: number): void {
    this.run('删除一步动作', () => {
      const link = this.doc.prototype.links.find((l) => l.id === linkId);
      if (!link?.then) return;
      link.then.splice(index, 1);
      if (link.then.length === 0) delete link.then;
    });
  }

  /** 上移 / 下移一步（dir = -1 / +1）。 */
  moveStep(linkId: string, index: number, dir: -1 | 1): void {
    this.run('调整动作顺序', () => {
      const link = this.doc.prototype.links.find((l) => l.id === linkId);
      const arr = link?.then;
      if (!arr) return;
      const j = index + dir;
      if (j < 0 || j >= arr.length) return;
      const [item] = arr.splice(index, 1);
      arr.splice(j, 0, item);
    });
  }

  /* ---------------- 变量（第五轮 P2） ---------------- */

  variables(): PrototypeVar[] {
    return this.doc.prototype.variables ?? [];
  }

  addVar(name = '变量1', value = ''): void {
    this.run('新建变量', () => {
      const list = this.doc.prototype.variables ?? (this.doc.prototype.variables = []);
      let n = name;
      let i = 1;
      while (list.some((v) => v.name === n)) n = `${name.replace(/\d+$/, '')}${++i}`;
      list.push({ name: n, value });
    });
  }

  updateVar(index: number, patch: Partial<PrototypeVar>): void {
    this.run('修改变量', () => {
      const list = this.doc.prototype.variables ?? [];
      const v = list[index];
      if (!v) return;
      const old = v.name;
      const nextName = (patch.name ?? '').trim() || old;
      if (nextName !== old && list.some((x, i) => i !== index && x.name === nextName)) {
        this.showHint(`变量名「${nextName}」已存在`);
        return;
      }
      Object.assign(v, { ...patch, name: nextName });
      // 改名要同步到所有引用，否则条件会指向一个已经不存在的变量。
      if (nextName !== old) {
        for (const l of this.doc.prototype.links) {
          if (l.when?.varName === old) l.when.varName = nextName;
          if (l.setvar?.name === old) l.setvar.name = nextName;
        }
        // 第六轮 T5：文本里的 {{旧名}} 一起改，画布上不会留下一片红点。
        renameVarInDoc(this.doc, old, nextName);
      }
    });
  }

  removeVar(index: number): void {
    this.run('删除变量', () => {
      const list = this.doc.prototype.variables ?? [];
      const v = list[index];
      if (!v) return;
      list.splice(index, 1);
      // 引用留在连线上会变成“未定义变量”，由体检报出来；这里只清空条件判据。
      for (const l of this.doc.prototype.links) {
        if (l.when?.varName === v.name) delete l.when;
      }
    });
  }

  updateLink(id: string, patch: Partial<PrototypeLink>): void {
    this.run('修改连线', () => {
      const l = this.doc.prototype.links.find((x) => x.id === id);
      if (!l) return;
      Object.assign(l, patch);
      if (patch.transition) l.transition = { ...l.transition, ...patch.transition };
      // 切到不需要目标帧的动作时清掉 targetFrameId，避免导出侧残留死引用；
      // 条件判断的“成立时”仍用 targetFrameId，弹窗走 modal.frameId。
      if (patch.action && patch.action !== 'navigate' && patch.action !== 'cond') delete l.targetFrameId;
      // 换动作时把上一个动作的专属参数收干净，防止导出时带着无关字段。
      if (patch.action) {
        if (patch.action !== 'openmodal' && patch.action !== 'switchmodal') delete l.modal;
        if (patch.action !== 'variant') delete l.variant;
        if (patch.action !== 'scrollin') delete l.scrollin;
        if (patch.action !== 'setvar') delete l.setvar;
        if (patch.action !== 'setvarmode') delete l.varMode;
        if (patch.action !== 'cond') {
          delete l.when;
          delete l.cond;
        }
        /* 第十四轮：图层类动作与列表动作的专属参数同样要收。 */
        if (patch.action !== 'show' && patch.action !== 'hide' && patch.action !== 'toggle') delete l.showhide;
        if (patch.action !== 'settext') delete l.settext;
        if (patch.action !== 'setimage') delete l.setimage;
        if (patch.action !== 'transform') delete l.transform;
        if (patch.action !== 'list') delete l.list;
      }
    });
  }

  /* ---------------- 第十四轮：列表数据集（中继器简化版） ---------------- */

  /** 把选中的容器标成「列表数据集」；模板默认取第一个直接子层。 */
  bindList(nodeId: NodeId): boolean {
    const n = this.doc.nodes[nodeId];
    if (!n || (n.type !== 'group' && n.type !== 'frame')) {
      this.showHint('先选中一个容器（组），列表要有一个模板子层');
      return false;
    }
    if (!n.children?.length) {
      this.showHint('这个容器里还没有模板：先画一行卡片并编组，再设为列表');
      return false;
    }
    const ds = this.doc.datasets?.[0];
    this.run('设为列表数据集', () => {
      n.list = {
        datasetId: ds?.id ?? '',
        templateId: n.children![0],
        rowGap: 8,
        pageSize: 0,
        sortDir: 'asc',
        filterOp: 'eq',
      };
    });
    return true;
  }

  updateList(nodeId: NodeId, patch: Partial<NonNullable<SceneNode['list']>>): void {
    const n = this.doc.nodes[nodeId];
    if (!n?.list) return;
    this.run('修改列表数据集', () => {
      n.list = { ...n.list!, ...patch };
    });
  }

  unbindList(nodeId: NodeId): void {
    const n = this.doc.nodes[nodeId];
    if (!n?.list) return;
    this.run('取消列表数据集', () => {
      delete n.list;
    });
  }

  /** 图片资源：设置图像动作要用的“换图”目标（dataUrl 直接存文档，导出内联）。 */
  addAsset(dataUrl: string, name = '图片'): AssetId | null {
    if (!dataUrl.startsWith('data:image/')) return null;
    const id = uid('a') as AssetId;
    this.run('添加图片资源', () => {
      this.doc.assets[id] = { id, kind: 'image', mime: dataUrl.slice(5, dataUrl.indexOf(';')), dataUrl, name };
    });
    return id;
  }

  /** 列表数据集运行期操作的默认参数（面板选动作时用它补齐，避免半截配置）。 */
  defaultListAction(listId: NodeId, op: ListOp = 'sort'): NonNullable<PrototypeStep['list']> {
    const list = this.doc.nodes[listId]?.list;
    const ds = (this.doc.datasets ?? []).find((d) => d.id === list?.datasetId);
    return {
      listId,
      op,
      key: ds?.fields[0]?.key ?? '',
      dir: op === 'sort' ? list?.sortDir ?? 'asc' : undefined,
      cmp: op === 'filter' ? list?.filterOp ?? 'eq' : undefined,
      value: op === 'filter' ? list?.filterValue ?? '' : undefined,
      index: 0,
      size: list?.pageSize ?? 0,
    };
  }

  /** 拖连线端点改目标：只换目标，不动触发与转场（用户的设置要留住）。 */
  retargetLink(id: string, targetFrameId: NodeId): void {
    const link = this.doc.prototype.links.find((l) => l.id === id);
    if (!link) return;
    const source = this.doc.nodes[link.sourceNodeId];
    const sourceFrame = source ? frameOf(this.doc, source.id) : null;
    if (sourceFrame && sourceFrame.id === targetFrameId) {
      this.showHint('热区就在这一帧里，换一个目标帧');
      return;
    }
    this.run('改连线目标', () => {
      link.targetFrameId = targetFrameId;
      if (link.action === 'none') link.action = 'navigate';
    });
  }

  duplicateLink(id: string): void {
    const link = this.doc.prototype.links.find((l) => l.id === id);
    if (!link) return;
    this.run('复制连线', () => {
      const next: PrototypeLink = {
        ...link,
        id: uid('l'),
        trigger: link.trigger === 'click' ? 'hover' : 'click',
        transition: { ...link.transition },
      };
      this.doc.prototype.links.push(next);
      this.selectedLinkId = next.id;
    });
  }

  removeLink(id: string): void {
    const link = this.doc.prototype.links.find((l) => l.id === id);
    const keep = link?.sourceNodeId ?? null;
    this.run('删除连线', () => {
      this.doc.prototype.links = this.doc.prototype.links.filter((l) => l.id !== id);
      if (this.selectedLinkId === id) this.selectedLinkId = null;
      if (this.hoverLinkId === id) this.hoverLinkId = null;
      // 删完仍停在原来那个热区上：否则右栏会跳回“从这里开始”，
      // 用户想接着加第二条时还得重新选一次元素。
      if (keep && this.doc.nodes[keep]) this.selection = [keep];
    });
  }

  /**
   * 命中一条连线（世界坐标）。端点优先，其次曲线本体。
   * 阈值按屏幕像素折算，保证任何缩放下手感一致。
   */
  linkAt(x: number, y: number): { link: PrototypeLink; endpoint: boolean } | null {
    if (this.mode !== 'prototype') return null;
    const tol = 7 / Math.max(0.2, this.viewport.zoom);
    const pageFrames = new Set(this.pageFrames().map((f) => f.id));
    let best: { link: PrototypeLink; endpoint: boolean; dist: number } | null = null;
    for (const link of this.doc.prototype.links) {
      const source = this.doc.nodes[link.sourceNodeId];
      if (!source) continue;
      const sf = frameOf(this.doc, source.id);
      if (!sf || !pageFrames.has(sf.id)) continue;
      const target = linkTargetFrame(this.doc, link);
      if (!target && frameActions(link.action)) continue;
      if (!target) {
        // 回路类：命中的是热区右侧那 46px 短线，和绘制保持一致。
        const sx = source.x + source.w;
        const sy = source.y + source.h / 2;
        const d = distanceToSegment(x, y, sx, sy, sx + 46, sy);
        if (d <= tol && (best === null || d < best.dist)) best = { link, endpoint: false, dist: d };
        continue;
      }
      const c = linkCurve(source, target);
      const endDist = Math.hypot(x - c.tx, y - c.ty);
      if (endDist <= tol * 1.6 && (best === null || endDist < best.dist)) {
        best = { link, endpoint: true, dist: endDist };
        continue;
      }
      const d = distanceToCurve(c, x, y);
      if (d <= tol && (best === null || d < best.dist)) best = { link, endpoint: false, dist: d };
    }
    return best ? { link: best.link, endpoint: best.endpoint } : null;
  }

  setStartFrame(id: NodeId): void {
    this.run('设置起始帧', () => {
      this.doc.prototype.startFrameId = id;
    });
  }

  /* ---------------- 第九轮：帧滚动 / 固定 / 变量集 / 演示外观 ---------------- */

  /** 帧级滚动与“切回该帧是否回到顶部”。只对画板生效。 */
  setFrameScroll(id: NodeId, patch: { scroll?: ScrollDir; scrollReset?: boolean }): void {
    const n = this.doc.nodes[id];
    if (!n || n.type !== 'frame') {
      this.showHint('滚动设置只对画板生效');
      return;
    }
    this.run('修改滚动设置', () => {
      if (patch.scroll !== undefined) n.scroll = patch.scroll;
      if (patch.scrollReset !== undefined) n.scrollReset = patch.scrollReset;
    });
  }

  /** 图层滚动固定（靠左 / 顶部）。 */
  setNodePin(id: NodeId, pin: PinSide): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    this.run('修改滚动固定', () => {
      n.pin = pin === 'none' ? undefined : pin;
    });
  }

  addVarMode(name = '模式'): void {
    this.run('新建变量集', () => {
      const list = this.doc.prototype.varModes ?? (this.doc.prototype.varModes = []);
      let n = name;
      let i = 1;
      while (list.some((m) => m.name === n)) n = `${name.replace(/\d+$/, '')}${++i}`;
      list.push({ id: uid('m'), name: n, values: Object.fromEntries(docVars(this.doc).map((v) => [v.name, v.value])) });
      if (!this.doc.prototype.varModeId) this.doc.prototype.varModeId = list[0].id;
    });
  }

  updateVarMode(index: number, patch: { name?: string; values?: Record<string, string> }): void {
    this.run('修改变量集', () => {
      const m = (this.doc.prototype.varModes ?? [])[index];
      if (!m) return;
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (!name) return;
        m.name = name;
      }
      if (patch.values) m.values = { ...m.values, ...patch.values };
    });
  }

  removeVarMode(index: number): void {
    this.run('删除变量集', () => {
      const list = this.doc.prototype.varModes ?? [];
      const m = list[index];
      if (!m) return;
      list.splice(index, 1);
      if (this.doc.prototype.varModeId === m.id) this.doc.prototype.varModeId = list[0]?.id;
      for (const l of this.doc.prototype.links) {
        if (l.varMode === m.id) delete l.varMode;
      }
    });
  }

  setVarModeActive(id: string): void {
    this.run('切换变量集', () => {
      this.doc.prototype.varModeId = id;
    });
  }

  /** 演示外观：机型外壳与背景色（只影响预览，不进导出物）。 */
  setPresent(patch: { model?: string; bg?: string }): void {
    this.run('修改演示外观', () => {
      const p = this.doc.prototype.present ?? (this.doc.prototype.present = { model: 'none', bg: '#000000' });
      if (patch.model !== undefined) p.model = patch.model;
      if (patch.bg !== undefined) p.bg = patch.bg;
    });
  }

  setDocName(name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.run('重命名文件', () => {
      this.doc.name = trimmed;
    });
  }

  /* ------------------------------------------------------------------ */
  /* 文档生命周期                                                        */
  /* ------------------------------------------------------------------ */

  replaceDoc(doc: AsoarDoc): void {
    this.flushSave();
    this.doc = doc;
    this.ensureActivePage();
    this.pageViewports.clear();
    this.selection = [];
    this.editingTextId = null;
    this.hoverId = null;
    this.tool = 'select';
    this.mode = 'design';
    this.undoStack = [];
    this.redoStack = [];
    this.fitQueued = true;
    this.savedAt = Date.now();
    this.dirty = false;
    this.notify();
  }

  static create(name: string, template: TemplateKind): EditorStore {
    const doc = template === 'blank' ? createBlankDoc(name) : createDoc(name, template);
    const store = new EditorStore(doc);
    saveDoc(doc, true);
    return store;
  }
}


