import type {
  AsoarDoc,
  AssetId,
  Dataset,
  DatasetField,
  ExportRecord,
  ControlSpec,
  FillValue,
  FloatSpec,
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
import type { AIScope } from './aiAssistant';
import { saveDoc, saveDraftMeta } from './storage';
import { writeClipboardText } from '../shared/clipboard';
// 第三十三轮：导出位置记忆（.as 顶层 export.lastHtml）的读写纯函数，桌面 / CLI / MCP 共用。
import {
  isoLocalNow,
  makeExportRecord,
  readExportRecord,
  writeExportRecord,
  type ExportOptionsSnapshot,
} from './exportRecord';
import { APP_VERSION } from '../shared/version';
// 第十六轮：浮窗默认值/层级换算的唯一口径，预设插入与右栏改属性共用。
import { isFloat, resolveFloatSpec } from './float';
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
import {
  DISABLED_FILL,
  DISABLED_TEXT,
  NORMAL_FILL,
  NORMAL_TEXT,
  READONLY_FILL,
  READONLY_TEXT,
  buttonLookOf,
  buttonTextOf,
  controlByLabelNode,
  controlByTextNode,
  controlFromGroup,
  nextControlName,
  type ButtonStateName,
} from './control';
import type { SnapGuide, SnapMeasure } from './snapping';
// 样式令牌：控制中心用「旧值 → 新值」的字面量映射横扫全文档，避免给节点加引用字段。
import {
  parseThemePack,
  resolveComponentStyles,
  resolveTokens,
  themePackFromDoc,
  type ComponentStyle,
  type StyleDef,
  type StyleFieldValue,
  type StylePatch,
  type StyleScope,
  type StyleSlots,
  type StyleToken,
  type ThemePack,
} from './styles';
// 组件样式表：分类注册表、槽位写回/抽取、表格样式主题映射（与 UI / CLI 共用同一套纯函数）。
import {
  PRESET_DEFAULT_STYLE_MAP,
  applyStyleSlotsToNode,
  categoryLabel,
  countStyleRefs,
  extractSlotsFromNode,
  mergeSlots,
  newStyleId,
  nextStyleName,
  resolveSlots,
  resolveStyleCategory,
  resolvedStyleSlots,
  styleOfNode,
  styleRefNodes,
  tableThemeFromSlots,
} from './styleCategories';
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
// 表格列格式（状态/操作/金额/日期/多选框）、规则着色与智能列宽：与画布/导出/弹窗共用同一份口径。
import { autoFitTableWidths, cloneTableColumn, normalizeTableColumn, tableCellInfo } from './tableFormat';
// 第六轮 T1：历史栈增量（浅索引 + 字段级 delta，ASOAR_LEGACY_HISTORY=1 回退全量）。
import { applyDelta, diffDocs, snapshotDoc, type Delta, type DocSnap } from './history';
// 统一尺寸自适应：文本 / 控件 / 表格共用同一套求解器。
import {
  applyAutoSize,
  applyTextAutoSize,
  autoSizeSupport,
  buttonAutoWidth,
  buttonContentWidth,
  effectiveSizing,
  prepareRadioOptionWidths,
} from './autoSize';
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

/** 平台样式模板：把一个平台的样式表 + 令牌打包，供同平台后续原型一键导入 / 升级。 */
export interface StyleTemplate {
  name: string;
  version?: string;
  tokens?: Record<string, string | number>;
  styles: StyleDef[];
}

export type Tool = 'select' | 'frame' | 'rect' | 'ellipse' | 'line' | 'text' | 'hand' | 'ai-region';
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
  /** 复制时的来源帧/来源页：跨页、跨帧粘贴时用来把内容换算回当前画板/视口，避免粘到几千像素之外。 */
  sourceFrameId?: NodeId;
  sourcePageId?: string;
}
let internalClipboard: AsoarClipboard | null = null;

/**
 * 提取节点子树的文字（按绘制顺序）：按钮/输入框/表格等复合组件的文字都在子层里，
 * 不能只看根节点的 text.content。隐藏层不参与；完全没有文字的节点退回节点名称。
 */
function plainTextOfSubtree(doc: AsoarDoc, root: SceneNode): string {
  const parts: string[] = [];
  const seen = new Set<NodeId>();
  const walk = (node: SceneNode | undefined): void => {
    if (!node || seen.has(node.id) || node.visible === false) return;
    seen.add(node.id);
    if (node.type === 'text' && node.text?.content) {
      const text = node.text.content.trim();
      if (text) parts.push(text);
    }
    for (const childId of node.children ?? []) walk(doc.nodes[childId]);
  };
  walk(root);
  if (!parts.length && root.control) {
    const ctl = root.control;
    for (const v of [ctl.label, ctl.value, ctl.placeholder, ...(ctl.options ?? []).map((o) => o.label)]) {
      const text = (v ?? '').trim();
      if (text) parts.push(text);
    }
  }
  return parts.join('\n');
}

function plainTextOfSelection(doc: AsoarDoc, ids: NodeId[]): string {
  const blocks: string[] = [];
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!node) continue;
    const text = plainTextOfSubtree(doc, node);
    if (text) blocks.push(text);
  }
  if (!blocks.length) {
    for (const id of ids) {
      const name = doc.nodes[id]?.name?.trim();
      if (name) blocks.push(name);
    }
  }
  return blocks.join('\n');
}

/**
 * 复制节点子树时，节点内部存的是“文档里的其它节点 id”：控件声明的底框/文案/选项、
 * 列表模板、表格单元格、面板状态。只拷贝 id 而不重映射，副本就会指向原件，
 * 改副本等于偷偷改原件。这里统一按 old→new 映射重写。
 */
function remapControlRefs(ctl: ControlSpec, map: Map<NodeId, NodeId>): ControlSpec {
  const r = (id: NodeId | undefined): NodeId | undefined => (id ? map.get(id) ?? id : id);
  const next: ControlSpec = {
    ...ctl,
    boxNodeId: r(ctl.boxNodeId),
    textNodeId: r(ctl.textNodeId),
    labelNodeId: r(ctl.labelNodeId),
    requiredNodeId: r(ctl.requiredNodeId),
    arrowNodeId: r(ctl.arrowNodeId),
    progressNodeId: r(ctl.progressNodeId),
    knobNodeId: r(ctl.knobNodeId),
    scoreNodeId: r(ctl.scoreNodeId),
  };
  if (ctl.options) {
    next.options = ctl.options.map((o) => ({ ...o, nodeId: r(o.nodeId), textNodeId: r(o.textNodeId) }));
  }
  return next;
}

function remapNodeInternalRefs(node: SceneNode, map: Map<NodeId, NodeId>): void {
  const r = (id: NodeId): NodeId => map.get(id) ?? id;
  if (node.control) node.control = remapControlRefs(node.control, map);
  if (node.list) {
    node.list = { ...node.list, templateId: node.list.templateId ? r(node.list.templateId) : node.list.templateId };
  }
  if (node.table) {
    node.table = {
      ...node.table,
      cells: node.table.cells.map((row) => row.map(r)),
      rules: node.table.rules.map(r),
      rowFills: node.table.rowFills.map(r),
      surface: node.table.surface ? r(node.table.surface) : node.table.surface,
      headerFill: node.table.headerFill ? r(node.table.headerFill) : node.table.headerFill,
    };
  }
  if (node.panel) {
    node.panel = { ...node.panel, states: node.panel.states.map((s) => ({ ...s, id: r(s.id) })) };
  }
}

/** 第二十五轮 R16：#RRGGBB / #RRGGBBAA → [r,g,b]（解析失败返回 null）。 */
function parseHexColor(hex: string): [number, number, number] | null {
  const s = hex.trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(s)) return null;
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
}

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
  /** 第二十五轮 R10：画布展开滚动区（仅视图，不写文档）——滚动帧 / 滚动容器在画布上不再被裁剪。 */
  unfoldScroll = false;
  /** 第二十五轮 R13：画布幽灵显示隐藏层（35% 透明 + 虚线框，仅视图）。 */
  ghostHidden = false;
  /** 新建画板使用的设备预设（会话内记忆，不写进文档）。 */
  framePresetId = DEFAULT_DEVICE_PRESET_ID;
  /** 拖动/缩放时的吸附参考线与画板内测距：纯视图状态，不进历史、不落盘。 */
  snapGuides: SnapGuide[] = [];
  snapMeasure: SnapMeasure | null = null;
  /** A4：拖拽读数（W×H / X·Y / 越界提示），同样只属于当前会话。 */
  dragInfo: DragInfo | null = null;
  /** 最近一次操作的提示（例如“请先画一个帧”）。 */
  hint = '';
  /** B12：按钮控件状态预览（只影响画布显示，不进文档、不进历史）。 */
  previewState: { nodeId: NodeId; state: ButtonStateName } | null = null;
  /* ---------------- 第二十四轮：编辑器内 AI 助手（会话态，不进文档/历史） ---------------- */
  /** 右栏是否停在「✦ AI」页签。 */
  aiPanelOpen = false;
  /** 用户显式选的作用范围；null = 自动（有选区用选区，否则当前画板/页面）。 */
  aiScope: AIScope | null = null;
  /** AI 框选工具拖出的区域（画布上虚线框 + 区域内的顶层对象 id）。 */
  aiRegion: { rect: Bounds; ids: NodeId[] } | null = null;
  /** 每次要求聚焦输入框时 +1（顶栏 / 浮条 / 右键 / 框选入口都走它）。 */
  aiFocusTick = 0;
  /** 入口带入输入框的预填文字（例如点建议句后填入、由用户再改）。 */
  aiPrefill = '';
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
    /* 第二十六轮：旧文件/外部构造的文档可能缺字段（如 radius / rotation 为 undefined 或 NaN），
       在进入编辑器前补齐合法默认值，避免属性面板与画布渲染出现 NaN。 */
    for (const n of Object.values(this.doc.nodes ?? {})) {
      if (!n || typeof n !== 'object') continue;
      if (typeof n.radius !== 'number' || !Number.isFinite(n.radius)) n.radius = 0;
      if (typeof n.rotation !== 'number' || !Number.isFinite(n.rotation)) n.rotation = 0;
      if (typeof n.opacity !== 'number' || !Number.isFinite(n.opacity)) n.opacity = 1;
      if (typeof n.visible !== 'boolean') n.visible = true;
      if (typeof n.locked !== 'boolean') n.locked = false;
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

  /**
   * 把当前 doc + 文件态元数据写回 localStorage 草稿。
   * touchContent=true 只在确有内容编辑时刷新 meta.updatedAt；纯浏览/切页不得改写修改时间。
   * 返回 false = 本地草稿写失败（多为配额不足）；调用方据此在顶栏告警，避免静默丢稿。
   */
  private writeDraft(touchContent: boolean): boolean {
    const ok = saveDoc(this.doc, touchContent);
    saveDraftMeta(this.doc.id, { fileDirty: this.fileDirty, savedAt: this.savedAt });
    if (ok) this.storageError = false;
    return ok;
  }

  /** 本地草稿最近一次写入是否失败（顶栏据此显示「本地草稿写入失败」）。 */
  storageError = false;

  private scheduleSave(): void {
    this.dirty = true;
    this.fileDirty = true;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      // 预览期间内存里的 doc 是“假样子”，此刻落盘会把预览当成真实样式存下来。
      if (this.stylePreviewDoc) return;
      // 草稿自动保存 ≠ 写入 .as 文件：不更新 savedAt（那是“已保存到文件”的时间）。
      const ok = this.writeDraft(true);
      this.dirty = false;
      if (!ok) {
        // 写失败（配额 / 隐私模式）时必须让人看见：顶栏转警示 + 提示条，别静默丢稿。
        this.storageError = true;
        this.showHint('本地草稿写入失败（存储空间不足？），请立即保存到 .as 文件');
      }
      this.notify();
    }, 600);
  }

  /**
   * 仅把本地草稿同步到 localStorage（例如切换页面）：不算内容修改，
   * 不置 dirty / fileDirty，也不改 updatedAt。用独立微任务，不打断待写的编辑保存。
   */
  private scheduleDraftOnly(): void {
    window.setTimeout(() => {
      if (this.stylePreviewDoc) return;
      this.writeDraft(false);
    }, 0);
  }

  flushSave(): void {
    window.clearTimeout(this.saveTimer);
    // 关窗/切页时若还停在样式预览上，先回滚再落盘（预览绝不能写进文件）。
    this.endStylePreview();
    // 只有真有未落盘编辑才刷新 updatedAt；单纯打开/查看不伪造“刚修改”。
    const ok = this.writeDraft(this.dirty);
    if (!ok) this.storageError = true;
    this.dirty = false;
  }

  /** 打开 `.as` 后绑定路径：不改变文档内容，也不动脏标记。 */
  setFilePath(path: string | null): void {
    this.filePath = path;
    saveDraftMeta(this.doc.id, { fileDirty: this.fileDirty, savedAt: this.savedAt });
    this.notify();
  }

  /** 从磁盘打开 `.as` 后调用：与磁盘内容一致，但本次会话还没写过文件（savedAt=0 不假装已保存）。 */
  markFileOpened(path: string | null): void {
    this.filePath = path;
    this.fileDirty = false;
    this.dirty = false;
    this.savedAt = 0;
    saveDraftMeta(this.doc.id, { fileDirty: false, savedAt: 0 });
    this.notify();
  }

  /** 从 localStorage 草稿恢复时回填文件态（旧草稿无元数据时按“与磁盘一致”处理）。 */
  restoreDraftState(meta: { fileDirty: boolean; savedAt: number } | null): void {
    this.fileDirty = meta ? !!meta.fileDirty : false;
    this.savedAt = meta && Number.isFinite(meta.savedAt) ? meta.savedAt : 0;
  }

  /** 主进程写盘成功后调用：此时 localStorage 草稿与文件内容一致。 */
  markFileSaved(path: string): void {
    this.filePath = path;
    this.fileDirty = false;
    this.dirty = false;
    this.savedAt = Date.now();
    saveDraftMeta(this.doc.id, { fileDirty: false, savedAt: this.savedAt });
    this.notify();
  }

  /**
   * 第三十三轮：记下最后一次导出 HTML 的本地位置与选项（写入 doc.export.lastHtml）。
   * - 不更新 meta.updatedAt（导出不是内容编辑）；置 fileDirty 并写草稿，由调用方立刻保存 .as 落盘；
   * - 路径不合法（非绝对路径 / 不是 .html）返回 null，文档不变。
   */
  recordHtmlExport(input: { path: string; options: ExportOptionsSnapshot; bytes?: number }): ExportRecord | null {
    const record = makeExportRecord({
      path: input.path,
      options: input.options,
      bytes: input.bytes,
      exportedAt: isoLocalNow(),
      appVersion: APP_VERSION,
    });
    if (!record) return null;
    const saved = writeExportRecord(this.doc, record);
    if (!saved) return null;
    this.fileDirty = true;
    this.dirty = true;
    const ok = this.writeDraft(false);
    if (!ok) this.storageError = true;
    this.notify();
    return saved;
  }

  /** 当前文档记录的「上次导出」（没有 / 不合法 → null）。 */
  lastHtmlExport(): ExportRecord | null {
    return readExportRecord(this.doc);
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
    // 切页只是浏览状态变化：只同步草稿，不算内容修改（不标脏、不改 updatedAt）。
    this.scheduleDraftOnly();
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
    let pruned = { links: 0, steps: 0 };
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
      // 其它页面里指向被删页面对象（show/hide/settext/navigate…）的交互步骤一并清理，不留悬空引用。
      pruned = this.pruneDanglingUnsafe();
    });
    if (pruned.links + pruned.steps > 0) {
      this.showHint(`已同步清理 ${pruned.links} 条失效连线 / ${pruned.steps} 个失效交互步骤`);
    }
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
    // 选了「AI 框选」就把 AI 面板带出来，用户能在面板上看到框选提示。
    if (tool === 'ai-region') this.aiPanelOpen = true;
    this.notify();
  }

  /* ---------------- 第二十四轮：AI 面板 / 作用范围 ---------------- */

  setAiPanel(open: boolean): void {
    if (this.aiPanelOpen === open) return;
    this.aiPanelOpen = open;
    if (!open && this.tool === 'ai-region') this.tool = 'select';
    this.notify();
  }

  setAiScope(scope: AIScope | null): void {
    this.aiScope = scope;
    if (!scope || scope.kind !== 'region') this.aiRegion = null;
    this.notify();
  }

  setAiRegion(rect: Bounds, ids: NodeId[]): void {
    this.aiRegion = { rect, ids };
    this.aiScope = { kind: 'region', rect, ids };
    this.notify();
  }

  /** 打开 AI 面板并带入范围 / 预填文字；不传 scope 则保留当前范围。 */
  openAi(opts: { scope?: AIScope | null; prefill?: string; open?: boolean } = {}): void {
    if (opts.open !== false) this.aiPanelOpen = true;
    if (opts.scope !== undefined) {
      this.aiScope = opts.scope;
      if (!opts.scope || opts.scope.kind !== 'region') this.aiRegion = null;
    }
    if (typeof opts.prefill === 'string' && opts.prefill) this.aiPrefill = opts.prefill;
    this.aiFocusTick += 1;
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

  /** B12：切换按钮状态预览（hover / pressed / focus / selected / disabled / loading）；null = 退出预览。 */
  setPreviewState(nodeId: NodeId | null, state: ButtonStateName | null): void {
    if (!nodeId || !state) this.previewState = null;
    else this.previewState = { nodeId, state };
    this.notify();
  }

  setSelection(ids: NodeId[]): void {
    // 换选中对象时收掉样式预览：预览是针对“上一个组件”的假状态，跟着走会误导。
    this.endStylePreview();
    if (this.previewState && !ids.includes(this.previewState.nodeId)) this.previewState = null;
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
    const walk = (parent: SceneNode): void => {
      for (const cid of parent.children ?? []) {
        const child = this.doc.nodes[cid];
        // 隐藏 / 锁定的祖先要连整棵子树一起挡住，不能只看节点自身。
        if (!child || !child.visible || child.locked) continue;
        out.push(child);
        walk(child);
      }
    };
    for (const frame of this.pageFrames()) {
      if (!frame.visible) continue;
      for (const id of frame.children ?? []) {
        const root = this.doc.nodes[id];
        if (!root || !root.visible || root.locked) continue;
        if (!this.protrudes(root, frame)) continue;
        out.push(root);
        walk(root);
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
      // 按绘制顺序收集可见、未锁定的命中候选：隐藏/锁定的分组要挡住它的整棵子树。
      const content: SceneNode[] = [];
      const collect = (parent: SceneNode): void => {
        for (const cid of parent.children ?? []) {
          const c = this.doc.nodes[cid];
          if (!c || !c.visible || c.locked || hiddenByPanel(this.doc, c.id)) continue;
          content.push(c);
          collect(c);
        }
      };
      collect(f);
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

  /**
   * 第十七轮：当前编辑容器（隔离根）。
   * 在浮窗容器 / 动态面板状态 / 组件 / 编组里编辑时，新画的内容与插入的预设都归到它下面，
   * 不再落到画板上；不在容器内时返回 null（沿用画板）。
   */
  editingContainer(): SceneNode | null {
    const iso = this.isolationRootId ? this.doc.nodes[this.isolationRootId] : null;
    if (!iso || iso.type === 'frame' || iso.locked) return null;
    return iso;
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
  addShape(tool: 'rect' | 'ellipse' | 'line' | 'text', bounds: Bounds): SceneNode | null {
    // 第十七轮：进了容器（浮窗容器 / 动态面板状态 / 组件）后，新图形归当前容器，不再落到画板。
    const iso = this.editingContainer();
    const owner = iso ?? this.frameAt(bounds.x + 1, bounds.y + 1);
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
    // 手动拖拽自适应轴 = 用户接管该轴：关闭对应自适应并清掉旧固定值，避免下一次重算把拖拽结果改回去。
    if (n.sizing) {
      const next = { ...n.sizing };
      let touched = false;
      if (next.autoW && Math.abs(bounds.w - n.w) >= 0.5) {
        next.autoW = false;
        delete next.prevW;
        touched = true;
      }
      if (next.autoH && Math.abs(bounds.h - n.h) >= 0.5) {
        next.autoH = false;
        delete next.prevH;
        touched = true;
      }
      if (touched) {
        n.sizing = next;
        if (n.control?.kind === 'button' && n.control.widthMode === 'auto' && !next.autoW) n.control.widthMode = 'fixed';
      }
    }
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
    // 组件样式表是显式引用：手改子图层外观不再自动清除根节点的 styleId；
    // 想脱离原款式请走「新建样式」换绑，或者显式「解除样式绑定」。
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
    if (!n.text) return;
    const s = effectiveSizing(n);
    if (!s.autoW && !s.autoH) return;
    if (patch.text === undefined && patch.w === undefined && patch.h === undefined) return;
    applyTextAutoSize(n);
  }

  /** 对单个组件根应用尺寸自适应（文本 / 控件 / 表格统一入口）。 */
  private applyNodeAutoSize(root: SceneNode): boolean {
    if (root.table) {
      layoutTable(this.doc, root, root.table);
      return true;
    }
    if (root.control?.kind === 'button') {
      this.syncButtonVisual(root);
      return true;
    }
    if (root.control && (root.control.kind === 'radio' || root.control.kind === 'checkbox')) {
      if (!effectiveSizing(root).autoW) return false;
      prepareRadioOptionWidths(this.doc, root);
      this.layoutRadioOptions(root);
      return true;
    }
    return applyAutoSize(this.doc, root);
  }

  /** 找到某个文本 / 标签层所属的控件根。 */
  private controlRootOfText(id: NodeId): SceneNode | null {
    for (const n of Object.values(this.doc.nodes)) {
      const c = n.control;
      if (!c) continue;
      if (c.textNodeId === id || c.labelNodeId === id) return n;
      if (c.options?.some((o) => o.textNodeId === id)) return n;
    }
    return null;
  }

  /**
   * 统一「自适应宽度」开关：写入 sizing.autoW，记录/恢复固定宽度。
   * 按钮同步映射到 widthMode = auto/fixed；表格按列宽重排。
   */
  setAutoWidth(id: NodeId, on: boolean): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    const support = autoSizeSupport(n);
    if (on && !support.w) {
      this.showHint(support.reason ?? '该组件不支持自适应宽度');
      return;
    }
    this.run(on ? '开启自适应宽度' : '关闭自适应宽度', () => {
      const next = { ...(n.sizing ?? {}) };
      if (on) {
        if (typeof next.prevW !== 'number') {
          next.prevW = Math.round(n.w);
          if (n.control?.boxNodeId) {
            const box = this.doc.nodes[n.control.boxNodeId];
            if (box) next.prevBoxW = Math.round(box.w);
          }
        }
        next.autoW = true;
      } else {
        next.autoW = false;
        if (typeof next.prevW === 'number' && !n.table) {
          const restore = Math.round(next.prevW);
          const box = n.control?.boxNodeId ? this.doc.nodes[n.control.boxNodeId] : null;
          const txt = n.control?.textNodeId ? this.doc.nodes[n.control.textNodeId] : null;
          const oldBoxW = box ? box.w : restore;
          const restoreBoxW = typeof next.prevBoxW === 'number' ? Math.round(next.prevBoxW) : restore;
          n.w = restore;
          if (box) box.w = restoreBoxW;
          if (n.control && txt) {
            const leftPad = Math.max(4, Math.min(48, Math.round(txt.x - (box?.x ?? n.x))));
            const arrow = n.control.arrowNodeId ? this.doc.nodes[n.control.arrowNodeId] : null;
            const rightPad = arrow && arrow.visible !== false ? 30 : 13;
            txt.w = Math.max(8, restoreBoxW - leftPad - rightPad);
            const delta = restoreBoxW - oldBoxW;
            const req = n.control.requiredNodeId ? this.doc.nodes[n.control.requiredNodeId] : null;
            if (arrow && Math.abs(delta) >= 0.5) arrow.x = Math.round(arrow.x + delta);
            if (req && Math.abs(delta) >= 0.5) req.x = Math.round(req.x + delta);
          }
          delete next.prevW;
          delete next.prevBoxW;
        }
      }
      n.sizing = next;
      if (n.control?.kind === 'button') {
        if (on) n.control.widthMode = 'auto';
        else if (n.control.widthMode === 'auto') n.control.widthMode = 'fixed';
      }
      this.applyNodeAutoSize(n);
    });
  }

  /** 统一「自适应高度」开关（兼容原文本 autoH 入口）。 */
  setAutoHeight(id: NodeId, on: boolean): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    const support = autoSizeSupport(n);
    if (on && !support.h) {
      this.showHint(support.reason ?? '该组件不支持自适应高度');
      return;
    }
    this.run(on ? '开启自适应高度' : '关闭自适应高度', () => {
      const next = { ...(n.sizing ?? {}) };
      if (on) {
        if (typeof next.prevH !== 'number') {
          next.prevH = n.table ? Math.round(n.table.rowh) : Math.round(n.h);
          if (n.control?.boxNodeId) {
            const box = this.doc.nodes[n.control.boxNodeId];
            if (box) next.prevBoxH = Math.round(box.h);
          }
        }
        next.autoH = true;
      } else {
        next.autoH = false;
        if (typeof next.prevH === 'number') {
          if (n.table) {
            n.table.rowh = Math.max(24, Math.round(next.prevH));
          } else {
            const restore = Math.round(next.prevH);
            n.h = restore;
            if (n.control) {
              const box = n.control.boxNodeId ? this.doc.nodes[n.control.boxNodeId] : null;
              const txt = n.control.textNodeId ? this.doc.nodes[n.control.textNodeId] : null;
              if (box) {
                const bh = typeof next.prevBoxH === 'number' ? Math.round(next.prevBoxH) : restore;
                box.h = bh;
                if (txt) txt.y = Math.round(box.y + Math.max(0, (bh - txt.h) / 2));
              }
            }
          }
          delete next.prevH;
          delete next.prevBoxH;
        }
      }
      n.sizing = next;
      if (n.text) n.text = { ...n.text, autoH: on };
      this.applyNodeAutoSize(n);
    });
  }

  /** 可选上/下限：传 undefined 清除；清除后立刻按新口径重算。 */
  setAutoSizeMax(id: NodeId, axis: 'w' | 'h', value?: number): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    const key = axis === 'w' ? 'maxW' : 'maxH';
    this.run(axis === 'w' ? '修改最大宽度' : '修改最大高度', () => {
      const next = { ...(n.sizing ?? {}) };
      if (value === undefined || !Number.isFinite(value) || value <= 0) delete next[key];
      else next[key] = Math.round(value);
      n.sizing = next;
      this.applyNodeAutoSize(n);
    });
  }

  /** 文本 / 控件文案变更后：同步所属控件与自身自适应尺寸。 */
  private refreshAfterTextChange(id: NodeId): void {
    const n = this.doc.nodes[id];
    if (!n) return;
    const ctrlRoot = this.controlRootOfText(id);
    if (ctrlRoot) {
      if (ctrlRoot.control?.kind === 'button') this.syncButtonVisual(ctrlRoot);
      else this.applyNodeAutoSize(ctrlRoot);
      return;
    }
    if (n.text) applyTextAutoSize(n);
  }

  /** TextEditor 逐字输入直改 content，没有走 applyPatch：提交前同步一次高度。 */
  syncTextHeight(id: NodeId): boolean {
    const n = this.doc.nodes[id];
    if (!n?.text) return false;
    const s = effectiveSizing(n);
    if (!s.autoW && !s.autoH) return false;
    return applyTextAutoSize(n);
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

  /** 修改浮窗属性：先归一再写回，保证导出的运行时永远拿到完整配置。 */
  updateFloat(id: NodeId, patch: FloatSpec): void {
    const n = this.doc.nodes[id];
    if (!n?.float) return;
    this.updateNode(id, { float: resolveFloatSpec(patch, n.float) }, '修改浮窗属性');
  }

  /** 文本节点的文案变更回写控件声明：按钮 → label；输入/多行/下拉 → 有值改 value，空值改 placeholder；标签层 → label。 */
  private syncTextDeclaration(id: NodeId, content: string): void {
    const ctl = controlByTextNode(this.doc, id);
    if (ctl) {
      if (ctl.kind === 'button') ctl.label = content;
      else if (ctl.kind === 'input' || ctl.kind === 'textarea') {
        const hasValue = ctl.value !== undefined && ctl.value !== '';
        if (hasValue) ctl.value = content;
        else ctl.placeholder = content;
      } else if (ctl.kind === 'select') ctl.value = content;
    }
    const labelCtl = controlByLabelNode(this.doc, id);
    if (labelCtl) labelCtl.label = content;
  }

  /**
   * 画布内联文字编辑逐字写回：不另开历史（由 TextEditor 的 begin/commit 管理），
   * 但必须同步控件声明与表格单元格排版，否则预览/导出仍读旧文案或后续同步把字改回。
   */
  liveEditTextContent(id: NodeId, content: string): void {
    const n = this.doc.nodes[id];
    if (!n?.text) return;
    n.text = { ...n.text, content };
    this.syncTextDeclaration(id, content);
    const info = tableCellInfo(this.doc, id);
    if (info) layoutTable(this.doc, info.root, info.model);
    else this.refreshAfterTextChange(id);
  }

  updateText(id: NodeId, patch: Partial<TextStyle>): void {
    this.run('修改文字', () => {
      const n = this.doc.nodes[id];
      if (!n?.text) return;
      this.applyPatch(n, { text: { ...n.text, ...patch } });
      // 控件的静态文案层：画布上直接改字也要回写控件声明——
      // 按钮改按钮字；有值（value）的输入框改当前值，空值改占位文案；行内标签改 label。
      if (patch.content !== undefined) {
        this.syncTextDeclaration(id, patch.content);
      }
      // 表格单元格改字：状态规则可能因此换色/加粗，重排一次让颜色跟着文案走。
      if (patch.content !== undefined) {
        const info = tableCellInfo(this.doc, id);
        if (info) layoutTable(this.doc, info.root, info.model);
        else this.refreshAfterTextChange(id);
      }
    });
  }

  renameNode(id: NodeId, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    // 第十一轮：状态节点的名字同时是面板状态记录的名字，重命名要双写，
    // 否则图层面板改了名、原型下拉还显示旧名。
    // 注意双写必须发生在 run/begin 拍完快照之后，否则撤销时状态记录改不回来。
    this.run('重命名', () => {
      const n = this.doc.nodes[id];
      if (!n) return;
      const parent = n.parentId ? this.doc.nodes[n.parentId] : null;
      if (parent && isPanel(parent)) {
        const rec = parent.panel!.states.find((s) => s.id === id);
        if (rec) rec.name = trimmed;
      }
      this.applyPatch(n, { name: trimmed });
    });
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
    // updateNode 之后 n.locked 已是新值：加锁后移出选中集合，避免继续拖到/改到锁定层。
    if (n.locked) this.selection = this.selection.filter((x) => x !== id);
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
    let pruned = { links: 0, steps: 0 };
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
      // 被删掉的面板状态要同步清理 panel.states，否则留下幽灵条目：
      // 面板仍被认成 isPanel，却找不到可用的状态，连“添加状态”都做不了。
      for (const node of Object.values(this.doc.nodes)) {
        if (!node.panel) continue;
        if (!node.panel.states.some((s) => removed.has(s.id))) continue;
        const left = node.panel.states.filter((s) => !removed.has(s.id));
        if (left.length === 0) {
          // 所有状态都没了：退化成普通 group，至少还能重新建面板或当容器用。
          delete node.panel;
        } else {
          node.panel = { ...node.panel, states: left };
        }
      }
      this.doc.prototype.links = this.doc.prototype.links.filter(
        (l) => !removed.has(l.sourceNodeId) && !(l.targetFrameId && removed.has(l.targetFrameId)),
      );
      if (this.doc.prototype.startFrameId && removed.has(this.doc.prototype.startFrameId)) {
        this.doc.prototype.startFrameId = framesOf(this.doc)[0]?.id;
      }
      this.selection = [];
      // 其它连线里「显示/隐藏/改文字/改图/变换/打开浮窗/跳转」指向被删对象或画板的步骤一并清掉，
      // 否则交互运行时点下去没有任何效果，体检面板还会报一堆悬空引用。
      pruned = this.pruneDanglingUnsafe();
    });
    if (pruned.links + pruned.steps > 0) {
      this.showHint(`已同步清理 ${pruned.links} 条失效连线 / ${pruned.steps} 个失效交互步骤`);
    }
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
    const sourceFrame = frameOf(this.doc, ids[0]);
    const sourcePage = sourceFrame ? pageOfFrame(this.doc, sourceFrame.id) : null;
    internalClipboard = {
      kind: 'asoar/nodes',
      createdAt: Date.now(),
      items,
      links,
      sourceFrameId: sourceFrame?.id,
      sourcePageId: sourcePage?.id ?? this.activePage().id,
    };

    // 顺带把可见文字写进系统剪贴板：跨应用粘到文档/IM 时可直接得到元件文字。
    // 复合组件（按钮/输入框/表格）的文字在子层里，必须整棵子树提取。
    const text = plainTextOfSelection(this.doc, ids);
    if (text) void writeClipboardText(text).catch(() => undefined);
    this.showHint(`已复制 ${ids.length} 个对象${text ? ' · 文字已同步到系统剪贴板' : ''} · Ctrl+V 粘贴`);
    return ids.length;
  }

  /** 复制单个元件的图层名称到系统剪贴板。 */
  copyNodeName(id: NodeId): boolean {
    const name = this.doc.nodes[id]?.name?.trim();
    if (!name) {
      this.showHint('该元件没有名称');
      return false;
    }
    void writeClipboardText(name).then((ok) => this.showHint(ok ? `已复制名称「${name}」` : '复制失败'));
    return true;
  }

  /** 复制单个元件的文字内容（含按钮/输入框/容器内子层文字）到系统剪贴板。 */
  copyNodeText(id: NodeId): boolean {
    const node = this.doc.nodes[id];
    const text = node ? plainTextOfSubtree(this.doc, node).trim() : '';
    if (!text) {
      this.showHint('该元件没有可复制的文字');
      return false;
    }
    void writeClipboardText(text).then((ok) => this.showHint(ok ? '已复制元件文字' : '复制失败'));
    return true;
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
    // 第十七轮：在容器内粘贴，普通对象进入当前容器（与画图形、插预设同一截口径）。
    const parent = this.editingContainer() ?? this.activeFrame();
    if (!clip.items.every((i) => i.root.type === 'frame' || parent)) {
      this.showHint('请先画一个画板，再粘贴图形/文字');
      return 0;
    }

    const allIds = new Map<NodeId, NodeId>();
    const created: NodeId[] = [];
    // 普通粘贴错开 24px（避免与原件完全重叠、看不出效果）；原位粘贴（Ctrl+Shift+V）不错开。
    const offset = inPlace ? 0 : 24;
    // 跨页/跨帧粘贴：节点 x/y 是画布绝对坐标，不同页的画板位置相差几千像素。
    // 直接沿用源坐标 + offset 会“飞到很远”，这里按来源帧/来源页换算到当前画板或视口中心。
    const targetFrame = parent ? frameOf(this.doc, parent.id) : null;
    const clipSourceFrame = clip.sourceFrameId ? this.doc.nodes[clip.sourceFrameId] : null;
    const samePage = clip.sourcePageId === page.id;
    const frameRoots = clip.items.filter((i) => i.root.type === 'frame').map((i) => i.root);
    const plainRoots = clip.items.filter((i) => i.root.type !== 'frame').map((i) => i.root);
    const stageW = this.stageSize?.w ?? 0;
    const stageH = this.stageSize?.h ?? 0;
    const viewCenter = {
      x: stageW > 0 ? this.viewport.x + stageW / (2 * this.viewport.zoom) : targetFrame ? targetFrame.x + targetFrame.w / 2 : 0,
      y: stageH > 0 ? this.viewport.y + stageH / (2 * this.viewport.zoom) : targetFrame ? targetFrame.y + targetFrame.h / 2 : 0,
    };
    /** 把一组节点夹回目标帧边界内（留 8px 内边距；整组比帧还大时对齐帧左上角）。 */
    const clampShiftToFrame = (roots: SceneNode[], dx: number, dy: number, frame: SceneNode | null): { dx: number; dy: number } => {
      const b = nodesBounds(roots);
      if (!b || !frame) return { dx, dy };
      const pad = 8;
      const nx = frame.x + pad;
      const ny = frame.y + pad;
      const maxX = frame.x + frame.w - pad - b.w;
      const maxY = frame.y + frame.h - pad - b.h;
      const wantX = b.x + dx;
      const wantY = b.y + dy;
      const finalX = maxX < nx ? nx : Math.min(Math.max(wantX, nx), maxX);
      const finalY = maxY < ny ? ny : Math.min(Math.max(wantY, ny), maxY);
      return { dx: dx + (finalX - wantX), dy: dy + (finalY - wantY) };
    };
    let plainShift = { dx: offset, dy: offset };
    if (plainRoots.length) {
      if (clipSourceFrame && targetFrame && clipSourceFrame.id === targetFrame.id) {
        // 同一画板内：保持原来的“错开 24px”语义。
        plainShift = { dx: offset, dy: offset };
      } else if (clipSourceFrame && targetFrame) {
        // 同文档跨帧/跨页：整体平移源帧→目标帧的坐标差，保持一组对象的相对布局，并夹回目标帧内。
        plainShift = clampShiftToFrame(
          plainRoots,
          targetFrame.x - clipSourceFrame.x + offset,
          targetFrame.y - clipSourceFrame.y + offset,
          targetFrame,
        );
      } else {
        // 来源帧已删/跨文档：整组包围盒居中到当前视口中心，再夹回目标帧。
        const b = nodesBounds(plainRoots);
        if (b) {
          plainShift = clampShiftToFrame(plainRoots, viewCenter.x - (b.x + b.w / 2), viewCenter.y - (b.y + b.h / 2), targetFrame);
        }
      }
    }
    let frameShift = { dx: offset, dy: offset };
    if (frameRoots.length) {
      const sourcePageExists = clip.sourcePageId ? this.doc.pages.some((p) => p.id === clip.sourcePageId) : false;
      if (!sourcePageExists || samePage) {
        // 同页复制画板：沿用错开语义。
        frameShift = { dx: offset, dy: offset };
      } else {
        // 跨页复制画板：把整组画板的包围盒中心放到当前视口中心。
        const b = nodesBounds(frameRoots);
        if (b) frameShift = { dx: viewCenter.x - (b.x + b.w / 2), dy: viewCenter.y - (b.y + b.h / 2) };
      }
    }
    this.run(inPlace ? '原位粘贴' : '粘贴', () => {
      // 两遍走：第一遍给所有节点分配新 id，第二遍再建节点并回填 children / 内部引用。
      // 边遍历边建的话，处理父节点时子节点还没拿到新 id，children 会被筛成空数组。
      for (const item of clip.items) {
        for (const src of [item.root, ...item.descendants]) allIds.set(src.id, uid('n'));
      }
      for (const item of clip.items) {
        const isFrame = item.root.type === 'frame';
        const targetParent = isFrame ? null : parent!.id;
        const shift = isFrame ? frameShift : plainShift;
        for (const src of [item.root, ...item.descendants]) {
          const newId = allIds.get(src.id)!;
          const copy: SceneNode = structuredClone(src);
          copy.id = newId;
          copy.x = src.x + shift.dx;
          copy.y = src.y + shift.dy;
          copy.parentId =
            src.id === item.root.id
              ? targetParent
              : src.parentId && allIds.has(src.parentId)
                ? allIds.get(src.parentId)!
                : src.parentId;
          copy.children = (src.children ?? [])
            .map((cid) => allIds.get(cid))
            .filter((id): id is NodeId => Boolean(id));
          // 控件 / 列表模板 / 表格 / 面板内部存的节点 id 一并重映射到副本。
          remapNodeInternalRefs(copy, allIds);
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

  /** 第二十五轮 R10：展开 / 收起画布上的滚动区（只影响画布视图）。 */
  toggleUnfoldScroll(): void {
    this.unfoldScroll = !this.unfoldScroll;
    this.notify();
  }

  /** 第二十五轮 R13：幽灵显示 / 收起隐藏层（只影响画布视图）。 */
  toggleGhostHidden(): void {
    this.ghostHidden = !this.ghostHidden;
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
    // 表格 / 面板 / 控件 / 列表模板里存的都是节点 id：不重映射的话，副本会指向原件
    //（之后 rebuildTable 会把原表拆掉、改副本控件会改到原件、删原件副本直接空掉）。
    // 递归已结束，此时 map 覆盖整棵子树。
    remapNodeInternalRefs(copy, map);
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
  insertPreset(
    preset: PresetComponent,
    at?: { x: number; y: number },
    parentId?: NodeId,
    styleOpts?: { styleId?: string; styleName?: string },
  ): SceneNode | null {
    // 第十六轮：op 可以指定容器（画板或浮窗根），这样表格/控件能直接落在浮窗里。
    // 第十七轮：UI 没传 parentId 时，若当前在容器内编辑（浮窗 / 动态面板状态 / 组件），容器就是隔离根。
    // 不传时保持原路径：带落点先找点所在画板，否则退回当前活动画板。
    const iso = parentId ? null : this.editingContainer();
    const explicit = parentId ? this.doc.nodes[parentId] : iso;
    const container = explicit && (explicit.type === 'frame' || explicit.type === 'group' || isFloat(explicit)) ? explicit : null;
    const hit = at && !container ? this.pageFrames().find((f) => pointInNode(f, at.x, at.y)) ?? null : null;
    const frame = container ?? hit ?? this.activeFrame();
    if (!frame) {
      this.showHint('先选中一个画板，或在画布上画一个画板，再插入预设组件');
      return null;
    }
    if (frame.instanceOf || instanceRootOfNode(this.doc, frame.id)) {
      this.showHint('实例内不能插入预设组件：请编辑主组件，或先「脱离实例」');
      return null;
    }
    // 落点即组件左上角，并夹在画板内；居中兜底只在「点 + 插入」且没有落点时使用。
    let x = at
      ? Math.round(Math.min(Math.max(frame.x, at.x), frame.x + frame.w - preset.w))
      : frame.x + Math.max(24, Math.round((frame.w - preset.w) / 2));
    let y = at ? Math.round(Math.min(Math.max(frame.y, at.y), frame.y + frame.h - preset.h)) : frame.y + 24;
    // 无落点的连续插入：居中兜底位置若与画板内已有直接子节点重叠，向下错开；
    // 超出画板底部则换到右侧一列重新从顶开始，避免同一个位置叠出一摞看不见的新组件。
    if (!at) {
      const kids = (frame.children ?? [])
        .map((cid) => this.doc.nodes[cid])
        .filter((n): n is SceneNode => !!n && n.visible !== false);
      const overlaps = (px: number, py: number): boolean =>
        kids.some((n) => px < n.x + n.w && px + preset.w > n.x && py < n.y + n.h && py + preset.h > n.y);
      const gap = 16;
      let guard = 0;
      while (overlaps(x, y) && guard < 40) {
        y += preset.h + gap;
        if (y + preset.h > frame.y + frame.h) {
          x += preset.w + gap;
          y = frame.y + 24;
          if (x + preset.w > frame.x + frame.w) {
            // 画板内实在放不下：退回居中兜底位置，不无限循环。
            x = frame.x + Math.max(24, Math.round((frame.w - preset.w) / 2));
            break;
          }
        }
        guard += 1;
      }
    }
    let created: SceneNode | null = null;
    this.run('插入预设组件', () => {
      const root = materializePreset(this.doc, preset, x, y, frame.id);
      // 预设插入即主组件：这样它在画布上是一个整体（单击不会散成“文字 + 矩形”），
      // 双击可以进入内部改字，同时自动出现在组件库，后续能插实例、受样式中心统一控制。
      root.isComponent = true;
      root.name = preset.name;
      root.presetId = preset.id;
      // 第五轮：结构化组件在这里建映射。没有 table 元信息的预设走原路径，一行不变。
      if (preset.table) {
        root.table = buildTableModel(this.doc, root, preset.table.cols, preset.table.rows);
        applyTableTheme(this.doc, root, root.table, DEFAULT_TABLE_THEME);
      }
      // 第十六轮：浮窗预设插入即带完整 FloatSpec；关闭按钮从子树里按名字认领，
      // 右栏与门禁据此给出提示，真正的关闭动作仍由用户在叶子节点上挂连线。
      if (preset.float) {
        const spec = resolveFloatSpec(preset.float);
        const closeBtn = (root.children ?? [])
          .map((id) => this.doc.nodes[id])
          .find((n) => n?.name === '关闭按钮底');
        if (closeBtn) spec.closeButtonId = closeBtn.id;
        root.float = spec;
      }
      // 第七轮 T0：信息录入预设插入即控件；第二十三轮把按钮预设也纳入（插入即按钮控件）。
      // 识别不了（例如用户改过名字）就保持静态，右栏仍可手动「转为控件」——
      // 两条路都走 controlFromGroup，不产生第二套映射。
      if (preset.category === 'input' || preset.name.includes('按钮')) {
        const ctl = controlFromGroup(this.doc, root);
        if (ctl) {
          root.control = ctl;
          // 预设默认自适应：仅按钮默认 autoW（随文案变宽）；输入框保留预设宽度（320 / 420），
          // 否则插入即被内容压成一条细框、占位文案被裁掉；需要时可在右栏手动打开「自适应宽度」。
          const defaultAutoW = ctl.kind === 'button';
          if (defaultAutoW) {
            const box = ctl.boxNodeId ? this.doc.nodes[ctl.boxNodeId] : null;
            root.sizing = {
              autoW: true,
              prevW: Math.round(root.w),
              ...(box ? { prevBoxW: Math.round(box.w) } : {}),
            };
            ctl.widthMode = 'auto';
          }
          this.syncControlVisual(root);
        }
      }
      // 组件样式表：显式指定样式优先；平台文档（已选平台模板）下按推荐默认样式自动绑定；
      // 普通空白文档保持旧版插入外观不变（仍只记录 presetId，可在右栏手动绑样式）。
      const cat = resolveStyleCategory(root);
      let wanted = styleOpts?.styleId?.trim();
      if (!wanted && styleOpts?.styleName?.trim()) {
        wanted = this.componentStyles().find((s) => s.category === cat && s.name === styleOpts.styleName!.trim())?.id;
      }
      if (!wanted && this.doc.platform && cat) wanted = PRESET_DEFAULT_STYLE_MAP[preset.id];
      if (wanted) {
        const style = this.componentStyles().find(
          (s) => (s.id === wanted || s.sourceKey === wanted) && (!s.category || !cat || s.category === cat),
        );
        if (style) this.applyStyleToNode(root, style);
      }
      frame.children = [...(frame.children ?? []), root.id];
      this.selection = [root.id];
      // 落在容器里（浮窗 / 动态面板状态 / 组件）时留在容器内继续编辑；落到画板才退出隔离。
      if (frame.type === 'frame') this.isolationRootId = null;
      created = root;
    });
    if (preset.w > frame.w - 8 || preset.h > frame.h - 8) {
      const what = frame.type === 'frame' ? '画板' : '容器';
      this.showHint(`「${preset.name}」比${what}大，已被裁切：可调整${what}尺寸或拖到更大的${what}`);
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
      this.showHint('只能转换信息录入/按钮预设（输入框 / 下拉 / 开关 / 步进 / 星级 / 滑条 / 单选 / 复选 / 按钮）');
      return;
    }
    this.run(`转为控件 · ${ctl.name}`, () => {
      node.control = ctl;
      if (ctl.kind === 'button') this.migrateButtonLinks(node);
      this.syncControlVisual(node);
      this.showHint(
        ctl.kind === 'button'
          ? `已转为按钮控件「${ctl.label ?? ctl.name}」：右栏可改变体 / 尺寸 / 状态`
          : `已转为控件，字段名 ${ctl.name}：预览里就能输入了`,
      );
    });
  }

  /** 右栏逐项修改控件；undefined 表示删除该属性（回到缺省行为）。 */
  updateControl(id: NodeId, patch: Partial<ControlSpec>, label = '修改控件'): void {
    const node = this.doc.nodes[id];
    if (!node?.control) return;
    this.run(label, () => this.applyControlPatch(node, patch));
  }

  /** 批量改多个控件的同一组属性（字段清单面板 / control.batch 共用，一次历史）。 */
  updateControls(ids: NodeId[], patch: Partial<ControlSpec>, label = '批量修改控件'): void {
    const nodes = ids.map((id) => this.doc.nodes[id]).filter((n): n is SceneNode => !!n?.control);
    if (!nodes.length) return;
    this.run(label, () => {
      for (const n of nodes) this.applyControlPatch(n, patch);
    });
  }

  /**
   * 设置控件选项（C2 选项编辑器）：支持增删 / 改值改文字 / 上下移。
   * 单选 / 复选的每个选项在画布上有「圆/框 + 文字」两个图层：
   * - 删掉的选项：图层一起删掉；
   * - 新增的选项：克隆现有选项图层（或按默认样式新建）并挂回组里，再交给 layoutRadioOptions 排位置；
   * - 顺序变化：options 数组顺序即排版顺序，重排即可。
   */
  setControlOptions(
    id: NodeId,
    items: Array<{ value: string; label: string; nodeId?: NodeId; textNodeId?: NodeId }>,
    label = '修改选项',
  ): void {
    const root = this.doc.nodes[id];
    if (!root?.control) return;
    this.run(label, () => {
      const ctl = root.control!;
      const isList = ctl.kind === 'radio' || ctl.kind === 'checkbox';
      if (isList) {
        const keep = new Set<string>();
        for (const i of items) {
          if (i.nodeId) keep.add(i.nodeId);
          if (i.textNodeId) keep.add(i.textNodeId);
        }
        const drop: string[] = [];
        for (const o of ctl.options ?? []) {
          if (o.nodeId && !keep.has(o.nodeId)) drop.push(o.nodeId);
          if (o.textNodeId && !keep.has(o.textNodeId)) drop.push(o.textNodeId);
        }
        if (drop.length) {
          this.applyPatch(root, { children: (root.children ?? []).filter((c) => !drop.includes(c)) });
          for (const d of drop) delete this.doc.nodes[d];
        }
        const prev = ctl.options ?? [];
        const tmpl = prev.find(
          (o) => o.nodeId && this.doc.nodes[o.nodeId] && o.textNodeId && this.doc.nodes[o.textNodeId],
        );
        items.forEach((it, idx) => {
          const alive = it.nodeId && it.textNodeId && this.doc.nodes[it.nodeId] && this.doc.nodes[it.textNodeId];
          if (alive) return;
          const markSrc = tmpl ? this.doc.nodes[tmpl.nodeId!] : null;
          const textSrc = tmpl ? this.doc.nodes[tmpl.textNodeId!] : null;
          const mark = markSrc
            ? structuredClone(markSrc)
            : createNode({
                type: ctl.kind === 'radio' ? 'ellipse' : 'rect',
                name: '选项',
                x: root.x + 8,
                y: root.y,
                w: 14,
                h: 14,
                fill: '#FFFFFF',
                stroke: { color: '#C9D2E2', width: 1.5 },
                radius: ctl.kind === 'checkbox' ? 4 : 0,
              });
          mark.id = uid('n');
          mark.parentId = root.id;
          mark.name = `选项${idx + 1}${ctl.kind === 'radio' ? '圆' : '框'}`;
          mark.children = undefined;
          this.doc.nodes[mark.id] = mark;
          const text = textSrc
            ? structuredClone(textSrc)
            : createNode({
                type: 'text',
                name: '选项文字',
                x: root.x + 30,
                y: root.y,
                w: 72,
                h: 18,
                fill: null,
                text: {
                  content: it.label,
                  fontSize: 13,
                  fontWeight: 400,
                  lineHeight: 1.35,
                  letterSpacing: 0,
                  color: '#141A26',
                  align: 'left',
                },
              });
          text.id = uid('n');
          text.parentId = root.id;
          text.name = `选项${idx + 1}文字`;
          if (text.text) {
            text.text = { ...text.text, content: it.label, color: '#333333' };
          }
          this.doc.nodes[text.id] = text;
          it.nodeId = mark.id;
          it.textNodeId = text.id;
          this.applyPatch(root, { children: [...(root.children ?? []), mark.id, text.id] });
        });
      }
      this.applyControlPatch(root, {
        options: items.map((i) => ({
          value: i.value,
          label: i.label,
          ...(i.nodeId ? { nodeId: i.nodeId } : {}),
          ...(i.textNodeId ? { textNodeId: i.textNodeId } : {}),
        })),
      });
      if (isList) this.layoutRadioOptions(root);
    });
  }

  /** 右栏逐项修改控件的实现体（不包 run，调用方负责历史）。 */
  private applyControlPatch(node: SceneNode, patch: Partial<ControlSpec>): void {
    const id = node.id;
    const ctl0 = node.control!;
    const wasGray = !!ctl0.readonly || !!ctl0.disabled;
    const next: Record<string, unknown> = { ...ctl0, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    // readonlyBase 是内部基色缓存，不让外部 patch 直接覆盖。
    if (ctl0.readonlyBase) next.readonlyBase = ctl0.readonlyBase;
    else delete next.readonlyBase;
    node.control = next as unknown as ControlSpec;
    const ctl = node.control;

    // 兼容按钮旧「宽度」下拉：把 widthMode 同步进统一 sizing，避免两套配置打架。
    if (patch.widthMode !== undefined && ctl.kind === 'button') {
      const s = { ...(node.sizing ?? {}) };
      if (patch.widthMode === 'auto') {
        if (typeof s.prevW !== 'number') s.prevW = Math.round(node.w);
        s.autoW = true;
      } else {
        s.autoW = false;
        delete s.prevW;
      }
      node.sizing = s;
    }

    // 第二十三轮：按钮控件 —— 变体 / 尺寸 / 圆角改动时丢弃对应的原始皮肤，让新档位生效。
    if (ctl.kind === 'button') this.applyButtonPatch(node, patch);

    // 选项变更：单选/复选同步选项文字 → 重排；选中值不在选项里时回退到第一项。
    if (patch.options) {
      if (ctl.kind === 'radio' || ctl.kind === 'checkbox') {
        (ctl.options ?? []).forEach((o) => {
          if (o.textNodeId && o.label) {
            const t = this.doc.nodes[o.textNodeId];
            if (t?.text) this.applyPatch(t, { text: { ...t.text, content: o.label } });
          }
        });
        this.layoutRadioOptions(node);
      }
      const opts = ctl.options ?? [];
      if (opts.length) {
        if (ctl.kind === 'checkbox') {
          ctl.value = (ctl.value ?? '')
            .split(',')
            .filter(Boolean)
            .filter((v) => opts.some((o) => o.value === v))
            .join(',');
        } else if (ctl.kind === 'input' && ctl.inputType === 'select' && ctl.multiple) {
          // 第二十五轮 R8：下拉多选的值是逗号分隔的多项，逐项校验，不能整串拿去比对选项（否则 "a,b" 被重置成第一项）。
          ctl.value = (ctl.value ?? '')
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean)
            .filter((v) => opts.some((o) => o.value === v))
            .join(',');
        } else if (
          ctl.kind === 'radio' ||
          ctl.kind === 'select' ||
          (ctl.kind === 'input' && ctl.inputType === 'select')
        ) {
          if (!opts.some((o) => o.value === (ctl.value ?? ''))) ctl.value = opts[0].value;
        }
      }
    }

    // 标签文案 → 行内标签层。
    if (typeof patch.label === 'string' && ctl.labelNodeId) {
      const lbl = this.doc.nodes[ctl.labelNodeId];
      if (lbl?.text) this.applyPatch(lbl, { text: { ...lbl.text, content: patch.label } });
    }
    // 必填 → 框后星号显隐。
    if (patch.required !== undefined && ctl.requiredNodeId) {
      const req = this.doc.nodes[ctl.requiredNodeId];
      if (req) this.applyPatch(req, { visible: !!patch.required });
    }
    // 输入类型 → 下拉箭头 + 选项类型缺省选项。
    if (patch.inputType !== undefined) {
      if (ctl.arrowNodeId) {
        const arrow = this.doc.nodes[ctl.arrowNodeId];
        if (arrow) this.applyPatch(arrow, { visible: patch.inputType === 'select' });
      }
      if (patch.inputType === 'select' && !(ctl.options?.length)) {
        ctl.options = [
          { value: '选项一', label: '选项一' },
          { value: '选项二', label: '选项二' },
        ];
        if (!ctl.value) ctl.value = '选项一';
      }
    }

    // 行内间距：平移除标签以外的所有直属子层（框 / 文字 / 箭头 / 圆点选项 / 必填标识）。
    if (patch.labelGap !== undefined) {
      const label = ctl.labelNodeId ? this.doc.nodes[ctl.labelNodeId] : null;
      if (label) {
        const kids = (node.children ?? [])
          .map((cid) => this.doc.nodes[cid])
          .filter((n): n is SceneNode => !!n && n.id !== label.id);
        const rowKids = kids.filter(
          (n) => n.x >= label.x + label.w - 1 && n.y < label.y + label.h && n.y + n.h > label.y,
        );
        if (rowKids.length) {
          const want = Math.max(0, Math.min(240, Math.round(Number(patch.labelGap) || 0)));
          const firstX = Math.min(...rowKids.map((n) => n.x));
          const delta = want - Math.round(firstX - (label.x + label.w));
          if (delta !== 0) {
            for (const k of kids) this.applyPatch(k, { x: Math.round(k.x + delta) });
            this.applyPatch(node, { w: Math.max(24, Math.round(node.w + delta)) });
          }
          ctl.labelGap = want;
        }
      }
    }

    // 行内单选/复选：排列方向改动重排圆点与文字。
    if (patch.direction !== undefined && (ctl.kind === 'radio' || ctl.kind === 'checkbox')) {
      this.layoutRadioOptions(node);
    }

    // 只读 / 禁用灰化：进入灰化态前记下底色 / 字色，回到常规态时还原。
    // 按钮控件自己按状态配色（buttonLookOf），不用 readonlyBase 缓存。
    const nowGray = !!ctl.readonly || !!ctl.disabled;
    if (nowGray && !wasGray && ctl.kind !== 'button') {
      const box = ctl.boxNodeId ? this.doc.nodes[ctl.boxNodeId] : null;
      const txt = ctl.textNodeId ? this.doc.nodes[ctl.textNodeId] : null;
      ctl.readonlyBase = {
        fill: box?.fill ?? NORMAL_FILL,
        ...(txt?.text?.color ? { color: txt.text.color } : {}),
      };
    }

    // 字段名必须唯一：重名时补后缀，否则提交 JSON 会互相覆盖。
    const name = String(ctl.name || '').trim();
    if (!name) {
      ctl.name = nextControlName(this.doc);
    } else {
      const clash = Object.values(this.doc.nodes).some((n) => n.id !== id && n.control?.name === name);
      if (clash) {
        ctl.name = nextControlName(this.doc);
        this.showHint(`字段名重复，已改为 ${ctl.name}`);
      }
    }

    // 最后统一把「值 + 只读 / 禁用」写回静态图层（画布按默认值显示，导出前也一致）。
    this.syncControlVisual(node);
    if (!nowGray) delete node.control?.readonlyBase;
  }

  /**
   * 把控件当前值 / 只读 / 禁用状态写回静态图层（C1 默认值联动 + C3 灰化 + C10 画布按默认值显示）。
   * 画布只认静态图层：这里同步后，编辑器画布、预览、导出三处看到的是同一个状态。
   */
  syncControlVisual(root: SceneNode): void {
    const ctl = root.control;
    if (!ctl) return;
    if (ctl.kind === 'button') {
      this.syncButtonVisual(root);
      return;
    }
    this.paintControlVisual(root);
    const support = autoSizeSupport(root);
    if (support.w || support.h) this.applyNodeAutoSize(root);
  }

  private paintControlVisual(root: SceneNode): void {
    const ctl = root.control;
    if (!ctl) return;
    if (ctl.kind === 'button') {
      this.syncButtonVisual(root);
      return;
    }
    const st: 'normal' | 'readonly' | 'disabled' = ctl.disabled
      ? 'disabled'
      : ctl.readonly
        ? 'readonly'
        : 'normal';
    const base = ctl.readonlyBase;
    const box = ctl.boxNodeId ? this.doc.nodes[ctl.boxNodeId] : null;
    const txt = ctl.textNodeId ? this.doc.nodes[ctl.textNodeId] : null;
    const value = ctl.value ?? '';
    const ph = ctl.placeholder ?? '';
    // 组件样式表：已绑样式时，控件各部位颜色/底框从样式槽位取（未绑时保持旧版硬编码外观）。
    const slots = resolvedStyleSlots(this.doc, root);
    const sv = (v: StyleFieldValue | undefined, fb: string): string => (typeof v === 'string' && v ? v : fb);
    const disabledFill = sv(slots?.disabled?.fill, DISABLED_FILL);
    const disabledText = sv(slots?.disabled?.color, DISABLED_TEXT);
    const grayFill = st === 'disabled' ? disabledFill : READONLY_FILL;
    const grayText = st === 'disabled' ? disabledText : READONLY_TEXT;
    const boxFill = (normal: FillValue): FillValue => (st === 'normal' ? (base ? base.fill ?? normal : normal) : grayFill);
    const setText = (node: SceneNode | null, content: string, color: string): void => {
      if (!node?.text) return;
      const nextText = { ...node.text, content, color: st === 'normal' ? color : grayText };
      if (node.text.content !== nextText.content || node.text.color !== nextText.color) {
        this.applyPatch(node, { text: nextText });
      }
    };
    const setFill = (node: SceneNode | null, fill: FillValue): void => {
      if (!node) return;
      if (node.fill !== fill) this.applyPatch(node, { fill });
    };

    if (ctl.kind === 'input' || ctl.kind === 'textarea') {
      // 常规态且没有基色缓存（从未灰化过）：不动底框填充，避免覆盖用户自定义底色。
      if (st !== 'normal' || base) setFill(box, boxFill(base?.fill ?? sv(slots?.box?.fill, NORMAL_FILL)));
      if (txt?.text) {
        const it = ctl.inputType ?? 'text';
        const hasVal = value !== '';
        const content = hasVal ? value : ph || (it === 'select' ? '请选择' : '');
        const normalColor = it === 'select' && !hasVal ? sv(slots?.placeholder?.color, '#9AA5B8') : (base?.color ?? sv(slots?.text?.color, txt.text.color ?? NORMAL_TEXT));
        // 值在画布上的字色统一用 #333333（与占位文案的浅灰区分）；只读/禁用时变灰。
        setText(txt, content, hasVal ? sv(slots?.text?.color, '#333333') : normalColor);
      }
      return;
    }
    if (ctl.kind === 'select') {
      if (st !== 'normal' || base) setFill(box, boxFill(base?.fill ?? sv(slots?.box?.fill, NORMAL_FILL)));
      if (txt) setText(txt, value || ph || '请选择', sv(slots?.text?.color, '#333333'));
      return;
    }
    if (ctl.kind === 'stepper') {
      if (st !== 'normal' || base) setFill(box, boxFill(base?.fill ?? sv(slots?.box?.fill, NORMAL_FILL)));
      if (txt) setText(txt, value || '1', sv(slots?.text?.color, '#141A26'));
      return;
    }
    if (ctl.kind === 'rating') {
      const max = Math.max(1, Math.min(10, Math.round(Number(ctl.max) || 5)));
      const n = Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
      const stars = '★'.repeat(n) + '☆'.repeat(max - n);
      if (txt?.text) {
        const content = stars;
        if (txt.text.content !== content) this.applyPatch(txt, { text: { ...txt.text, content } });
      }
      const score = ctl.scoreNodeId ? this.doc.nodes[ctl.scoreNodeId] : null;
      if (score?.text) {
        const s = n.toFixed(1);
        if (score.text.content !== s) this.applyPatch(score, { text: { ...score.text, content: s } });
      }
      return;
    }
    if (ctl.kind === 'switch') {
      const on = value !== 'false';
      const track = box;
      const knob = ctl.knobNodeId ? this.doc.nodes[ctl.knobNodeId] : null;
      if (track) {
        const onFill = sv(slots?.trackOn?.fill, '#3E6BE0');
        const offFill = sv(slots?.trackOff?.fill, '#D6DDEA');
        const fill = st === 'disabled' ? (on ? sv(slots?.disabled?.fill, '#A9B6CE') : '#E3E8F0') : on ? onFill : offFill;
        setFill(track, fill);
      }
      if (knob) {
        const knobFill = sv(slots?.knob?.fill, '#FFFFFF');
        if (knob.fill !== knobFill) this.applyPatch(knob, { fill: knobFill });
      }
      if (knob && track) {
        const x = Math.round(track.x + (on ? track.w - knob.w - 2 : 2));
        if (Math.round(knob.x) !== x) this.applyPatch(knob, { x });
      }
      return;
    }
    if (ctl.kind === 'slider') {
      const min = typeof ctl.min === 'number' ? ctl.min : 0;
      const max = typeof ctl.max === 'number' ? ctl.max : 100;
      const v = Number(value === '' ? min : value);
      const k = max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0;
      const prog = ctl.progressNodeId ? this.doc.nodes[ctl.progressNodeId] : null;
      const knob = ctl.knobNodeId ? this.doc.nodes[ctl.knobNodeId] : null;
      if (prog && box) {
        const w = Math.max(0, Math.round(box.w * k));
        if (Math.round(prog.w) !== w) this.applyPatch(prog, { w });
        const progFill = sv(slots?.progress?.fill, '#3E6BE0');
        setFill(prog, st === 'normal' ? base?.fill ?? progFill : st === 'disabled' ? '#A9B6CE' : '#8FA6CC');
      }
      if (knob && box) {
        const x = Math.round(box.x + (box.w - knob.w) * k);
        if (Math.round(knob.x) !== x) this.applyPatch(knob, { x });
      }
      return;
    }
    if (ctl.kind === 'radio' || ctl.kind === 'checkbox') {
      const vals = value.split(',');
      for (const o of ctl.options ?? []) {
        const mark = o.nodeId ? this.doc.nodes[o.nodeId] : null;
        if (!mark) continue;
        const on = ctl.kind === 'radio' ? value === o.value : vals.includes(o.value);
        const selBase = sv(
          root.control?.kind === 'checkbox' ? (slots?.boxChecked?.fill ?? slots?.box?.fill) : slots?.dot?.fill,
          '#3E6BE0',
        );
        const selColor = st === 'disabled' ? '#A9B6CE' : st === 'readonly' ? '#8FA6CC' : selBase;
        const offStrokeBase = sv(
          root.control?.kind === 'checkbox' ? slots?.box?.strokeColor : slots?.ring?.strokeColor,
          '#C9D2E2',
        );
        const onStrokeBase = sv(
          root.control?.kind === 'checkbox' ? (slots?.boxChecked?.strokeColor ?? slots?.box?.strokeColor ?? slots?.boxChecked?.fill) : selBase,
          selBase,
        );
        const offStroke = st === 'normal' ? offStrokeBase : '#D5DDEA';
        const fill = on ? selColor : sv(slots?.box?.fill, '#FFFFFF');
        const strokeColor = on ? onStrokeBase : offStroke;
        const strokeWidth = typeof slots?.box?.strokeWidth === 'number' && slots.box.strokeWidth > 0 ? slots.box.strokeWidth : mark.stroke?.width ?? 1;
        if (mark.fill !== fill || mark.stroke?.color !== strokeColor || mark.stroke?.width !== strokeWidth) {
          this.applyPatch(mark, { fill, stroke: { color: strokeColor, width: strokeWidth } });
        }
      }
      // 旧「单选组」预设里选中项带一个内点层：按选中状态显隐。
      for (const cid of root.children ?? []) {
        const n = this.doc.nodes[cid];
        const m = n ? /^选项(\d+)内点$/.exec(n.name) : null;
        if (!n || !m) continue;
        const o = (ctl.options ?? [])[Number(m[1]) - 1];
        if (!o) continue;
        const on = ctl.kind === 'radio' ? value === o.value : vals.includes(o.value);
        if (n.visible !== on) this.applyPatch(n, { visible: on });
      }
    }
  }

  /** 按钮控件：变体 / 尺寸 / 圆角改动时，丢弃被覆盖的那部分原始皮肤。 */
  private applyButtonPatch(node: SceneNode, patch: Partial<ControlSpec>): void {
    const ctl = node.control!;
    if (!ctl.btnBase) ctl.btnBase = {};
    const base = ctl.btnBase;
    if (patch.variant !== undefined) {
      delete base.fill;
      delete base.stroke;
      delete base.color;
      delete base.fontWeight;
    }
    if (patch.size !== undefined) {
      delete base.h;
      delete base.fontSize;
    }
    if (patch.radius !== undefined || patch.pill !== undefined) {
      delete base.radius;
    }
  }

  /**
   * 按钮控件：把挂在子层（按钮底 / 按钮文字）上的连线迁到控件根。
   * 控件化后静态层在导出里会被原生 <button> 接管（隐藏），不迁移就丢交互（B7）。
   */
  migrateButtonLinks(root: SceneNode): void {
    const ids = new Set<string>();
    const walk = (id: string): void => {
      if (ids.has(id)) return;
      ids.add(id);
      const n = this.doc.nodes[id];
      for (const cid of n?.children ?? []) walk(cid);
    };
    walk(root.id);
    for (const l of this.doc.prototype.links) {
      if (l.sourceNodeId !== root.id && ids.has(l.sourceNodeId)) l.sourceNodeId = root.id;
    }
  }

  /**
   * 把散装「底框 rect + 文字 text」包成组并转为按钮控件（B13）。
   * 不改名、不改绝对坐标；挂在子层上的连线迁到组根（B7），避免导出后丢交互。
   */
  convertLooseButton(boxId: NodeId, textId: NodeId, groupName?: string): NodeId | null {
    return this.convertLooseButtons([[boxId, textId, groupName]])[0] ?? null;
  }

  /** 批量转换散装按钮，一次历史快照、可整体撤销。 */
  convertLooseButtons(pairs: Array<[NodeId, NodeId, string?]>): NodeId[] {
    const done: NodeId[] = [];
    this.run('散装按钮转为按钮控件', () => {
      for (const [boxId, textId, groupName] of pairs) {
        const box = this.doc.nodes[boxId];
        const txt = this.doc.nodes[textId];
        if (!box || !txt || box.type !== 'rect' || txt.type !== 'text') continue;
        if (!box.parentId || box.parentId !== txt.parentId) continue;
        const parent = this.doc.nodes[box.parentId];
        if (!parent) continue;
        const b = nodesBounds([box, txt]);
        if (!b) continue;
        const content = (txt.text?.content ?? '').trim();
        const root = createNode({
          type: 'group',
          name: groupName || `按钮 · ${content || box.name}`,
          parentId: parent.id,
          ...b,
          fill: null,
          children: [box.id, txt.id],
        });
        this.doc.nodes[root.id] = root;
        box.parentId = root.id;
        txt.parentId = root.id;
        const kids = parent.children ?? [];
        const at = Math.min(
          ...[box.id, txt.id].map((id) => kids.indexOf(id)).filter((i) => i >= 0),
        );
        parent.children = kids.filter((id) => id !== box.id && id !== txt.id);
        parent.children.splice(at < 0 ? 0 : at, 0, root.id);
        const ctl = controlFromGroup(this.doc, root, 'button');
        if (!ctl) continue;
        root.control = ctl;
        this.migrateButtonLinks(root);
        done.push(root.id);
      }
    });
    return done;
  }

  /**
   * 按钮控件：把变体 / 尺寸 / 状态 / 图标 / 宽度模式写回静态图层（底框 + 按钮文字），
   * 保证画布、预览、导出三处一致（B1–B4 + C10 的口径）。
   */
  syncButtonVisual(root: SceneNode): void {
    const ctl = root.control;
    if (!ctl || ctl.kind !== 'button') return;
    const look = buttonLookOf(this.doc, ctl, resolvedStyleSlots(this.doc, root));
    const box = ctl.boxNodeId ? this.doc.nodes[ctl.boxNodeId] : null;
    const txt = ctl.textNodeId ? this.doc.nodes[ctl.textNodeId] : null;

    // 文字：label + 图标前缀 / 纯图标。
    const content = buttonTextOf(ctl);
    if (txt?.text) {
      const t = txt.text;
      if (
        t.content !== content ||
        t.color !== look.color ||
        Math.abs(t.fontSize - look.fontSize) > 0.01 ||
        Math.round(t.fontWeight) !== Math.round(look.fontWeight)
      ) {
        this.applyPatch(txt, {
          text: { ...t, content, color: look.color, fontSize: look.fontSize, fontWeight: look.fontWeight },
        });
      }
    }

    // 底框：填充 / 描边 / 圆角。
    if (box) {
      const stroke = look.stroke ? { color: look.stroke.color, width: look.stroke.width } : null;
      const patch: Partial<SceneNode> = {};
      if (box.fill !== look.fill) patch.fill = look.fill;
      if ((box.stroke?.color ?? '') !== (stroke?.color ?? '') || (box.stroke?.width ?? 0) !== (stroke?.width ?? 0)) {
        patch.stroke = stroke;
      }
      if (Math.round(box.radius) !== Math.round(look.radius)) patch.radius = Math.round(look.radius);
      if (Object.keys(patch).length) this.applyPatch(box, patch);
    }

    // 高度：控件根 / 底框 / 文字垂直居中一起改。
    // 显式关闭 autoH（sizing 存在且 autoH=false）时保留手动固定高度；其余沿用样式高度。
    const wantH = root.sizing && root.sizing.autoH !== true ? Math.round(root.h) : Math.round(look.h);
    if (Math.round(root.h) !== wantH) {
      const boxY = box ? box.y : root.y;
      this.applyPatch(root, { h: wantH, y: boxY });
      if (box) this.applyPatch(box, { y: boxY, h: wantH });
      if (txt) this.applyPatch(txt, { y: Math.round(boxY + (wantH - txt.h) / 2) });
    }

    // 宽度：auto = 内容宽 + 左右内距；block = 撑到父容器右边缘；fixed = 跟随底框。
    const baseX = box ? box.x : root.x;
    const autoW = buttonAutoWidth(root);
    if (autoW || ctl.widthMode === 'block') {
      let wantW = root.w;
      if (ctl.widthMode === 'block') {
        const par = root.parentId ? this.doc.nodes[root.parentId] : null;
        if (par) wantW = Math.max(24, Math.round(par.x + par.w - baseX));
      } else if (ctl.iconOnly) {
        wantW = Math.round(look.h);
      } else {
        wantW = buttonContentWidth(this.doc, root);
      }
      wantW = Math.round(wantW);
      if (Math.round(root.w) !== wantW) this.applyPatch(root, { w: wantW });
      if (box && Math.round(box.w) !== wantW) this.applyPatch(box, { w: wantW });
      if (txt) {
        if (Math.round(txt.x) !== Math.round(baseX)) this.applyPatch(txt, { x: Math.round(baseX) });
        if (Math.round(txt.w) !== wantW) this.applyPatch(txt, { w: wantW });
      }
    } else if (box) {
      if (txt && (Math.round(txt.x) !== Math.round(box.x) || Math.round(txt.w) !== Math.round(box.w))) {
        this.applyPatch(txt, { x: Math.round(box.x), w: Math.round(box.w) });
      }
      if (Math.round(root.w) !== Math.round(box.w)) this.applyPatch(root, { w: Math.round(box.w) });
    }
  }

  /**
   * 行内单选/复选：按 direction 重排「圆点 + 文字」对与必填标识，并收紧组包围盒。
   * 只动控件组直属子层，不动外部独立标签（外部标签不属于该组件）。
   * row    = 全部一行；wrap = 按组宽自动折行；column = 每项一行。
   */
  layoutRadioOptions(root: SceneNode): void {
    const ctl = root.control;
    if (!ctl || (ctl.kind !== 'radio' && ctl.kind !== 'checkbox') || !ctl.options?.length) return;
    const dir = ctl.direction ?? 'row';
    const pad = 8;
    const dotW = 14;
    const gapDotText = 6;
    const gapItem = 16;
    const lineH = 26;
    // 带行内标签（标签与选项同一行，如行内单选）：选项从标签右边缘 + 8px 开始，不压在标签上。
    const label = ctl.labelNodeId ? this.doc.nodes[ctl.labelNodeId] : null;
    const rowLabel = !!label && label.y < root.y + root.h && label.y + label.h > root.y;
    const gap = typeof ctl.labelGap === 'number' ? ctl.labelGap : 8;
    const leadW = rowLabel ? Math.max(pad, Math.round(label!.x + label!.w + gap - root.x)) : pad;
    const startX = root.x + leadW;
    // 行内标签时用标签首行作为垂直基准，避免包围盒收紧后每次重排都向下偏 8px。
    const startY = rowLabel ? label!.y : root.y + pad;
    const innerW = Math.max(120, root.w - leadW - pad);

    // 每项文字宽取现有节点宽度（右栏改文案不改变宽度，避免抖动）。
    const widths = ctl.options.map((o) => {
      const t = o.textNodeId ? this.doc.nodes[o.textNodeId] : null;
      return Math.max(28, t?.w ?? 60);
    });

    const place = (i: number, x: number, y: number) => {
      const o = ctl.options![i];
      const dot = o.nodeId ? this.doc.nodes[o.nodeId] : null;
      const text = o.textNodeId ? this.doc.nodes[o.textNodeId] : null;
      if (dot) this.applyPatch(dot, { x: Math.round(x), y: Math.round(y + 2) });
      if (text) this.applyPatch(text, { x: Math.round(x + dotW + gapDotText), y, w: widths[i] });
    };

    let usedW = 0;
    let usedH = lineH;
    if (dir === 'column') {
      ctl.options.forEach((_, i) => place(i, startX, startY + i * lineH));
      usedH = ctl.options.length * lineH;
      usedW = dotW + gapDotText + Math.max(...widths);
    } else {
      let cx = startX;
      let cy = startY;
      let maxX = startX;
      ctl.options.forEach((_, i) => {
        const itemW = dotW + gapDotText + widths[i];
        if (dir === 'wrap' && cx > startX && cx + itemW > startX + innerW) {
          cx = startX;
          cy += lineH;
        }
        place(i, cx, cy);
        cx += itemW + gapItem;
        maxX = Math.max(maxX, cx - gapItem);
      });
      usedW = maxX - startX;
      usedH = cy - startY + lineH;
    }

    // 必填标识：放在最后一个选项之后（留出间距），垂直对齐首行。
    const req = ctl.requiredNodeId ? this.doc.nodes[ctl.requiredNodeId] : null;
    if (req) this.applyPatch(req, { x: Math.round(startX + usedW + gapItem), y: startY });

    // 包围盒：行内标签收紧到「标签 + 选项 + 必填标识」实际范围；无标签沿用旧口径。
    if (rowLabel) {
      let minX = startX;
      let minY = startY;
      let maxX = startX + usedW;
      let maxY = startY;
      for (const id of root.children ?? []) {
        const n = this.doc.nodes[id];
        if (!n) continue;
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + n.w);
        maxY = Math.max(maxY, n.y + n.h);
      }
      this.applyPatch(root, {
        x: Math.round(minX),
        y: Math.round(minY),
        w: Math.max(24, Math.round(maxX - minX)),
        h: Math.max(1, Math.round(maxY - minY)),
      });
    } else {
      const reqPad = req ? 12 : 0;
      this.applyPatch(root, {
        w: Math.max(24, Math.round(usedW + pad * 2 + reqPad)),
        h: Math.max(lineH, Math.round(usedH + pad * 2)),
      });
    }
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
    // 组件样式表接管外观：已绑定表格样式时不允许从内置主题下拉暗改，避免两套外观互相打架。
    if (root.styleId && resolvedStyleSlots(this.doc, root)) {
      const s = styleOfNode(this.doc, root);
      this.showHint(`这张表格的外观由样式表「${s?.name ?? ''}」接管：请在右栏样式卡调整，或先解除绑定`);
      return 0;
    }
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
      const res = this.applyAllTablesSilently(theme.id, scope);
      tables = res.tables;
      cells = res.cells;
    });
    this.showHint(`已把「${theme.name}」应用到 ${tables} 张表格：${cells} 个单元格文案不变`);
    return { tables, cells };
  }

  /** 无历史的批量落地：供 applyTableThemeAll 与主题包导入复用（事务由调用方开）。 */
  private applyAllTablesSilently(themeId: string, scope: StyleScope = 'doc'): { tables: number; cells: number } {
    const theme = tableThemeById(themeId);
    let tables = 0;
    let cells = 0;
    const roots = this.scopeNodes(scope).filter((n) => isTableRoot(n));
    for (const root of roots) {
      const model = (root as SceneNode & { table: TableModel }).table;
      // 已绑定表格样式的表格由样式表接管，内置主题批量替换跳过它。
      if (model.styleTheme && root.styleId) continue;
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
      if (model.styleTheme) continue;
      if (!tableThemeById(model.themeId).tokenized) continue;
      applyTableTheme(this.doc, root, model, model.themeId);
      count += 1;
    }
    return count;
  }

  /** 表格开关类选项：表头 / 斑马纹 / 行高 / 首列标题 / 字号。 */
  setTableOption(
    rootId: NodeId,
    patch: Partial<Pick<TableModel, 'header' | 'zebra' | 'rowh' | 'headerCol' | 'fontSize' | 'headerFontSize' | 'pager'>>,
  ): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    this.run('表格选项', () => {
      Object.assign(model, patch);
      if (patch.rowh !== undefined) model.rowh = Math.min(120, Math.max(24, Math.round(patch.rowh!)));
      if (patch.fontSize !== undefined) model.fontSize = Math.min(32, Math.max(8, Math.round(patch.fontSize)));
      if (patch.headerFontSize !== undefined) model.headerFontSize = Math.min(32, Math.max(8, Math.round(patch.headerFontSize)));
      if (patch.pager !== undefined) model.pager = patch.pager;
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

  /**
   * 把表格列数调整到 target（多退少补；新列 120px 左对齐，多余列连同单元格一起摘除）。
   * 供 table.bind 的 cols 参数使用：预设默认 4 列，绑定更多字段前先扩列。
   */
  setTableColumnCount(rootId: NodeId, count: number): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    const target = Math.min(TABLE_MAX_COLS, Math.max(1, Math.round(count)));
    const cur = model.cols.length;
    if (target === cur) return;
    this.run(`表格改为 ${target} 列`, () => {
      const rootNode = root as SceneNode;
      const theme = tableThemeById(model.themeId);
      if (target > cur) {
        for (let c = cur; c < target; c += 1) {
          model.cols.push({ w: 120, align: 'left' });
          model.cells.forEach((row, r) => {
            const isHeader = model.header && r === 0;
            const node = createCellNode(this.doc, rootNode.id, `${isHeader ? '表头' : `行${r}`} C${c + 1}`, isHeader ? `列${c + 1}` : '', {
              size: isHeader ? theme.header.size : theme.row.size,
              color: isHeader ? theme.header.color : theme.row.color,
            });
            row.push(node.id);
          });
        }
      } else {
        const removed: NodeId[] = [];
        for (let c = cur - 1; c >= target; c -= 1) {
          model.cells.forEach((row) => {
            const id = row.splice(c, 1)[0];
            if (id) removed.push(id);
          });
          model.cols.splice(c, 1);
        }
        if (model.fieldMap && model.fieldMap.length > target) model.fieldMap = model.fieldMap.slice(0, target);
        this.removeNodesFrom(removed, rootNode);
      }
      applyTableTheme(this.doc, rootNode, model, model.themeId);
    });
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

  /**
   * 列属性：宽度 / 对齐 / 数字列 / 格式（状态·操作·金额·日期）/ 颜色 / 字重 / 锁定 / 规则 / 动作。
   * 拖拽期间用 live 模式（不写历史，收尾时 commit）。
   */
  setTableColumn(rootId: NodeId, index: number, patch: Partial<TableColumn>, live = false): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return;
    const model = (root as SceneNode & { table: TableModel }).table;
    const col = model.cols[index];
    if (!col) return;
    const apply = () => {
      const rootNode = root as SceneNode;
      // 只写调用方明确给出的字段：避免把默认值回填成显式配置。
      const clean: Partial<TableColumn> = {};
      for (const k of Object.keys(patch) as (keyof TableColumn)[]) {
        const v = patch[k];
        if (v !== undefined) (clean as Record<string, unknown>)[k] = v;
      }
      if (clean.w !== undefined) {
        clean.w = Math.round(Math.min(TABLE_MAX_COL_W, Math.max(TABLE_MIN_COL_W, clean.w)));
        // 手动改列宽 = 接管列宽：自动宽度关闭，避免下一次内容变更又把列拉回去。
        if (rootNode.sizing?.autoW) {
          const nextSizing = { ...rootNode.sizing, autoW: false };
          delete nextSizing.prevW;
          rootNode.sizing = nextSizing;
        }
      }
      // 切格式时补全该格式的默认配置（状态规则 / 操作动作 / 金额选项 / 日期格式）。
      const next = normalizeTableColumn({ ...col, ...clean });
      Object.assign(col, next);
      layoutTable(this.doc, rootNode, model);
    };
    if (live) {
      apply();
      this.touch();
      return;
    }
    const label =
      patch.format !== undefined
        ? `列格式「${patch.format}」`
        : patch.lock !== undefined
          ? '锁定列'
          : patch.rules !== undefined || patch.actions !== undefined
            ? '列规则'
            : '调整列';
    this.run(label, apply);
  }

  /** 左移 / 右移列：同时搬列宽、格式与数据字段映射（fieldMap 跟列走）。 */
  moveTableColumn(rootId: NodeId, from: number, to: number): boolean {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return false;
    const model = (root as SceneNode & { table: TableModel }).table;
    const n = model.cols.length;
    if (from < 0 || from >= n) return false;
    const target = Math.min(Math.max(0, to), n - 1);
    if (target === from) return false;
    this.run(`移动列 C${from + 1} → C${target + 1}`, () => {
      const rootNode = root as SceneNode;
      const [col] = model.cols.splice(from, 1);
      model.cols.splice(target, 0, col);
      for (const row of model.cells) {
        if (!row || from >= row.length) continue;
        const [id] = row.splice(from, 1);
        row.splice(Math.min(target, row.length), 0, id);
      }
      if (model.fieldMap && model.fieldMap.length === n) {
        const [field] = model.fieldMap.splice(from, 1);
        model.fieldMap.splice(target, 0, field);
      }
      applyTableTheme(this.doc, rootNode, model, model.themeId);
    });
    return true;
  }

  /**
   * 一键智能匹配列宽：按「表头 + 全部数据」的实际字宽 + 内边距算宽度。
   * 整张表一条撤销记录；返回新的列宽数组。
   */
  autoFitTableColumns(rootId: NodeId): number[] {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return [];
    const model = (root as SceneNode & { table: TableModel }).table;
    const widths = autoFitTableWidths(this.doc, model);
    if (!widths.length) return [];
    const changed = widths.some((w, i) => Math.abs(w - (model.cols[i]?.w ?? 0)) > 0.5);
    if (!changed) {
      this.showHint('当前列宽已是最贴合文字的宽度');
      return widths;
    }
    this.run('智能匹配列宽', () => {
      widths.forEach((w, i) => {
        if (model.cols[i]) model.cols[i].w = w;
      });
      layoutTable(this.doc, root as SceneNode, model);
    });
    this.showHint(`已按文字长度匹配 ${widths.length} 列宽度（总宽 ${widths.reduce((a, b) => a + b, 0)}px）`);
    return widths;
  }

  /** 只智能匹配某一列（列属性面板里的单列按钮）。 */
  autoFitTableColumn(rootId: NodeId, index: number): number | null {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, false)) return null;
    const model = (root as SceneNode & { table: TableModel }).table;
    const widths = autoFitTableWidths(this.doc, model);
    const w = widths[index];
    if (w === undefined || !model.cols[index]) return null;
    this.setTableColumn(rootId, index, { w });
    return w;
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
  setTableData(rootId: NodeId, matrix: string[][], cols?: TableColumn[]): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    this.run('粘贴表格数据', () => this.rebuildTable(root, matrix, cols));
    const model = (root as SceneNode & { table: TableModel }).table;
    this.showHint(`已按粘贴内容重建：${model.cols.length} 列 × ${Math.max(0, model.cells.length - 1)} 行，主题与列宽保留`);
  }

  /**
   * 编辑数据弹窗「应用」：数据矩阵 + 列配置（宽度/格式/锁定/规则/动作）+ 字段映射一次落地。
   * 整次提交只占一条历史记录；rebuildTable 只写 text.content，单元格 id 重排。
   */
  applyTableEdit(
    rootId: NodeId,
    edit: { matrix: string[][]; cols: TableColumn[]; fieldMap?: (string | null)[] | null },
  ): void {
    const root = this.doc.nodes[rootId];
    if (!this.tableGuard(root, true)) return;
    this.run('编辑表格数据', () => {
      const model = (root as SceneNode & { table: TableModel }).table;
      if (edit.fieldMap) model.fieldMap = edit.fieldMap.slice();
      this.rebuildTable(root, edit.matrix, edit.cols);
    });
    const model = (root as SceneNode & { table: TableModel }).table;
    const locked = model.cols.filter((c) => c.lock && c.lock !== 'none').length;
    this.showHint(
      `已应用：${model.cols.length} 列 × ${Math.max(0, model.cells.length - (model.header ? 1 : 0))} 行${locked ? ` · ${locked} 列锁定` : ''}`,
    );
  }

  /**
   * 表格重建（无历史，调用方负责 run）。
   * 第六轮 T3 的「应用数据」与分页都接在这条链上：清旧行 → 建单元格 → layoutTable → applyTableTheme。
   * colsOverride：编辑数据弹窗提交的列配置草稿（不传则沿用旧列配置）。
   */
  private rebuildTable(root: SceneNode & { table: TableModel }, matrix: string[][], colsOverride?: TableColumn[]): number {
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

    // 2) 列配置沿用旧列（宽度、格式、颜色、锁定、规则、动作全部保留），多出来的列给默认宽；
    //    弹窗提交了草稿则按草稿落地（深拷贝，避免草稿对象与文档共享引用）。
    const oldCols = model.cols;
    model.cols = Array.from({ length: cols }, (_, i) => {
      const src = colsOverride ? colsOverride[i] : oldCols[i];
      const base: TableColumn = src ? cloneTableColumn(src) : { w: 96, align: 'left' };
      return normalizeTableColumn(base);
    });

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
    const over = rowsOverflow(matrix, opts.header !== false);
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
        // 组件样式表里的 {token} 引用重新解析，所有绑定组件跟着换肤。
        this.reapplyBoundStyles();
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
        for (const s of pack.componentStyles) {
          const prev = byId.get(s.id);
          // 主题包里的样式按 id 合并；本地新建的样式不被覆盖。
          if (prev?.origin === 'local') continue;
          byId.set(s.id, { ...s, slots: structuredClone(s.slots ?? {}), origin: 'template' });
        }
        this.doc.componentStyles = [...byId.values()];
        this.reapplyBoundStyles();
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
  /* 组件样式表（显式引用 + 全组件主题联动）                               */
  /* ------------------------------------------------------------------ */

  /** 当前样式库（落盘优先，否则按令牌生成内置种子）。 */
  componentStyles(): ComponentStyle[] {
    return resolveComponentStyles(this.doc);
  }

  private styleFor(styleId: string): ComponentStyle | undefined {
    return this.componentStyles().find((s) => s.id === styleId);
  }

  /** 选中对象当前绑定的样式（只认节点上的 styleId 显式引用）。 */
  currentStyleId(node: SceneNode | null): string | null {
    if (!node?.styleId) return null;
    return this.styleFor(node.styleId) ? node.styleId : null;
  }

  /** 节点所属样式分类（按钮 / 输入框 / 表格 / 文字 / 矩形 …）。 */
  styleCategoryOf(node: SceneNode | null | undefined): string | null {
    return resolveStyleCategory(node);
  }

  /** 引用某样式的根节点（表格/控件子层自动归并到根）。 */
  styleRefs(styleId: string): SceneNode[] {
    return styleRefNodes(this.doc, styleId);
  }

  styleRefCount(styleId: string): number {
    return countStyleRefs(this.doc, styleId);
  }

  /** 把样式绑定的目标归到「组件根」：表格子层 → 表格根；控件子层 → 控件根。 */
  private styleTargetOf(n: SceneNode): SceneNode {
    if (isTableRoot(n)) return n;
    const tableAnc = ancestorsOf(this.doc, n.id).find((a) => isTableRoot(a));
    if (tableAnc) return tableAnc;
    let cur: SceneNode | undefined = n;
    while (cur && !cur.control) cur = cur.parentId ? this.doc.nodes[cur.parentId] : undefined;
    return cur?.control ? cur : n;
  }

  /** 首次修改样式库时，把内置种子落盘，并把旧版 patch 条目迁成 slots。 */
  private ensureStyleLibrary(): ComponentStyle[] {
    if (!this.doc.componentStyles?.length) {
      this.doc.componentStyles = resolveComponentStyles(this.doc).map((s) => ({
        ...s,
        slots: structuredClone(s.slots),
      }));
    }
    return this.doc.componentStyles;
  }

  /** 把一条样式落到单个组件根上（写外观 + 写显式引用 styleId）。sync=false 用于迁移绑定时保持现有图层不被重排。 */
  private applyStyleToNode(root: SceneNode, style: StyleDef, resolved?: StyleSlots, sync = true): void {
    const slots = resolved ?? resolveSlots(this.doc, style.slots);
    if (style.category === 'table' || isTableRoot(root)) {
      this.applyTableStyleToRoot(root, style, slots, sync);
    } else {
      applyStyleSlotsToNode(this.doc, root, slots);
      const live0 = this.doc.nodes[root.id] ?? root;
      // 先写引用再同步控件：syncControlVisual 会按 styleId 反查已解析槽位，顺序反了会读到旧样式。
      live0.styleId = style.id;
      if (sync && live0.control) this.syncControlVisual(live0);
      else if (live0.text) applyTextAutoSize(live0);
      return;
    }
    const live = this.doc.nodes[root.id] ?? root;
    live.styleId = style.id;
  }

  /** 表格样式落地：写 model.styleTheme（规则刷新节点 + 重排），不动内置 themeId / 列级保护色。 */
  private applyTableStyleToRoot(root: SceneNode, style: StyleDef, resolved?: StyleSlots, sync = true): void {
    const model = (root as SceneNode & { table?: TableModel }).table;
    if (!model) return;
    const slots = resolved ?? resolveSlots(this.doc, style.slots);
    model.styleTheme = tableThemeFromSlots(this.doc, slots, model.styleTheme);
    if (sync) applyTableTheme(this.doc, root, model, model.themeId);
  }

  /** 修改样式条目后，把新外观重新刷到所有引用它的组件上（事务内调用，不另开历史）。 */
  private reapplyStyleRefs(style: StyleDef): number {
    const slots = resolveSlots(this.doc, style.slots);
    const refs = styleRefNodes(this.doc, style.id);
    for (const n of refs) {
      try {
        this.applyStyleToNode(n, style, slots);
      } catch {
        // 单个组件结构异常不阻断其它引用的联动
      }
    }
    return refs.length;
  }

  /**
   * 显式绑定 / 解绑：把所选组件绑定到某条样式，或解绑（保留当前外观）。
   * 分类不匹配的组件会被跳过并提示，不会把按钮样式糊到表格上。
   */
  bindStyle(nodes: NodeId[], styleId: string | null, syncAppearance = true): number {
    const targets: SceneNode[] = [];
    for (const id of nodes) {
      const n = this.doc.nodes[id];
      if (!n) continue;
      const t = this.styleTargetOf(n);
      if (!targets.includes(t)) targets.push(t);
    }
    if (!styleId) {
      let k = 0;
      this.run('解除样式绑定', () => {
        for (const t of targets) {
          if (t.styleId) {
            delete t.styleId;
            k += 1;
          }
        }
      });
      this.showHint(k ? `已解除 ${k} 个组件的样式绑定：外观保持不变，可继续手动调整` : '所选对象没有绑定样式');
      return k;
    }
    const style = this.styleFor(styleId);
    if (!style) {
      this.showHint('找不到这个样式条目（可能已被删除）');
      return 0;
    }
    let count = 0;
    let skipped = 0;
    let skippedPlain = 0;
    const prevFlag = this.applyingStyle;
    this.applyingStyle = true;
    try {
      this.run(`套用样式「${style.name}」`, () => {
        for (const t of targets) {
          const cat = resolveStyleCategory(t);
          // 普通分组（没有可识别分类）不能套组件样式，避免“幽灵样式”把分组改坏。
          if (!cat) {
            skippedPlain += 1;
            skipped += 1;
            continue;
          }
          if (style.category && style.category !== cat) {
            skipped += 1;
            continue;
          }
          this.applyStyleToNode(t, style, undefined, syncAppearance);
          count += 1;
        }
      });
    } finally {
      this.applyingStyle = prevFlag;
    }
    if (count) this.showHint(`已套用「${style.name}」到 ${count} 个组件`);
    else if (skipped > 0 && skippedPlain === skipped) {
      this.showHint('所选对象是普通分组，不支持组件样式：可先转为控件，或选中内部单个图元');
    } else if (skipped) this.showHint(`「${style.name}」是${categoryLabel(style.category)}样式，不能套到所选组件上`);
    return count;
  }

  /** 兼容旧入口：把样式套到当前选中对象（表格走 styleTheme，不再压平）。 */
  applyComponentStyle(styleId: string): number {
    const root = this.singleSelected();
    if (!root) return 0;
    return this.bindStyle([root.id], styleId);
  }

  /** 兼容旧入口：以选中组件当前外观新建同分类样式并立刻绑定。 */
  createComponentStyleFromSelection(name?: string): string | null {
    return this.createStyleFromNode(this.singleSelected()?.id, name);
  }

  /** 以某组件当前外观反推一份新样式（同分类、本地来源、自动切绑）。 */
  createStyleFromNode(nodeId: NodeId | undefined, name?: string): string | null {
    const n = nodeId ? this.doc.nodes[nodeId] : this.singleSelected();
    if (!n) return null;
    const target = this.styleTargetOf(n);
    const cat = resolveStyleCategory(target);
    if (!cat) {
      this.showHint('该对象是普通分组，不支持组件样式，无法新建样式：可先转为控件，或选中内部单个图元');
      return null;
    }
    const extracted = extractSlotsFromNode(this.doc, target);
    const slots = extracted?.slots ?? {};
    const style: StyleDef = {
      id: newStyleId(this.doc),
      name: name?.trim() || nextStyleName(this.doc, cat),
      category: cat,
      version: 1,
      origin: 'local',
      sourceKey: null,
      group: '自定义',
      slots: mergeSlots({}, slots),
    };
    this.run(`新建样式「${style.name}」`, () => {
      this.ensureStyleLibrary().push(style);
      this.applyStyleToNode(this.doc.nodes[target.id] ?? target, style);
    });
    this.showHint(`已新建并切换到「${style.name}」：后续只影响引用它的组件`);
    return style.id;
  }

  /** 按给定槽位直接新建一条样式（CLI / 模板 / AI 批量用）；bindTo 非空时同时绑定到这些节点。 */
  createStyleFromSlots(
    category: string,
    name: string | undefined,
    slots: StyleSlots,
    bindTo?: NodeId[],
  ): string | null {
    if (!category) return null;
    const style: StyleDef = {
      id: newStyleId(this.doc),
      name: name?.trim() || nextStyleName(this.doc, category),
      category,
      version: 1,
      origin: 'local',
      sourceKey: null,
      group: '自定义',
      slots: mergeSlots({}, slots ?? {}),
    };
    this.run(`新建样式「${style.name}」`, () => {
      this.ensureStyleLibrary().push(style);
    });
    if (bindTo?.length) this.bindStyle(bindTo, style.id);
    return style.id;
  }

  /** 复制样式（同分类，名称取该分类下一个「样式N」，来源记为本地）。 */
  duplicateStyle(styleId: string): string | null {
    const src = this.styleFor(styleId);
    if (!src) return null;
    const copy: StyleDef = {
      ...src,
      id: newStyleId(this.doc),
      name: nextStyleName(this.doc, src.category),
      origin: 'local',
      sourceKey: null,
      slots: structuredClone(src.slots),
    };
    this.run('复制样式', () => {
      this.ensureStyleLibrary().push(copy);
    });
    this.showHint(`已复制为「${copy.name}」`);
    return copy.id;
  }

  /** 兼容旧入口：复制样式。 */
  duplicateComponentStyle(styleId: string): string | null {
    return this.duplicateStyle(styleId);
  }

  /** 改样式名 / 分组标签（不改外观）。 */
  renameStyle(styleId: string, name: string, groupTag?: string): void {
    const nextName = name.trim();
    if (!nextName) return;
    const cur = this.styleFor(styleId);
    if (!cur || (cur.name === nextName && (groupTag === undefined || (cur.groupTag ?? '') === groupTag.trim()))) return;
    this.run('重命名样式', () => {
      const lib = this.ensureStyleLibrary();
      const s = lib.find((x) => x.id === styleId);
      if (!s) return;
      s.name = nextName;
      if (groupTag !== undefined) s.groupTag = groupTag.trim() || undefined;
    });
  }

  /** 兼容旧入口：重命名 + 改分组。 */
  renameComponentStyle(styleId: string, name: string, group: string): void {
    this.renameStyle(styleId, name, group);
  }

  /**
   * 修改某条样式的槽位字段，并立刻联动所有引用它的组件。
   * value 传 undefined 表示删除该字段（回到组件原样）。
   */
  updateStyleField(styleId: string, slot: string, field: string, value: StyleFieldValue | undefined): number {
    const cur = this.styleFor(styleId);
    if (!cur) return 0;
    const before = cur.slots?.[slot]?.[field];
    if (before === value) return 0;
    let refs = 0;
    this.run(`调整样式「${cur.name}」· ${field}`, () => {
      const lib = this.ensureStyleLibrary();
      const s = lib.find((x) => x.id === styleId);
      if (!s) return;
      const slots = structuredClone(s.slots ?? {});
      if (value === undefined) {
        if (slots[slot]) {
          delete slots[slot][field];
          if (!Object.keys(slots[slot]).length) delete slots[slot];
        }
      } else {
        slots[slot] = { ...(slots[slot] ?? {}), [field]: value };
      }
      s.slots = slots;
      if (s.category === 'table') {
        // 表格样式主题需要从槽位整体重建，而不是只刷一个字段。
        for (const r of styleRefNodes(this.doc, s.id)) {
          (this.doc.nodes[r.id] ?? r).styleId = s.id;
        }
      }
      refs = this.reapplyStyleRefs(s);
    });
    if (refs) this.showHint(`已更新「${cur.name}」：${refs} 个引用组件同步变化`);
    return refs;
  }

  /** 批量替换某条样式的整份槽位（用于模板导入 / AI 批量写）。 */
  updateStyleSlots(styleId: string, slots: StyleSlots): number {
    const cur = this.styleFor(styleId);
    if (!cur) return 0;
    let refs = 0;
    this.run(`更新样式「${cur.name}」`, () => {
      const lib = this.ensureStyleLibrary();
      const s = lib.find((x) => x.id === styleId);
      if (!s) return;
      s.slots = mergeSlots({}, slots);
      refs = this.reapplyStyleRefs(s);
    });
    if (refs) this.showHint(`已更新「${cur.name}」：${refs} 个引用组件同步变化`);
    return refs;
  }

  /**
   * 删除样式。有引用时必须明确处置：
   * - 'unbind'（默认）：引用组件解绑，外观保留；
   * - 'rebind'：引用组件改绑到同分类下另一条样式（优先内置种子/第一条），没有可替的则解绑。
   * 不传 mode 且有引用时返回 { ok: false, refs }，由 UI / CLI 提示用户确认。
   */
  deleteStyle(
    styleId: string,
    onReferenced?: 'unbind' | 'rebind',
  ): { ok: boolean; refs: number; reboundTo?: string } {
    const cur = this.styleFor(styleId);
    if (!cur) return { ok: false, refs: 0 };
    const refs = this.styleRefCount(styleId);
    if (refs > 0 && !onReferenced) return { ok: false, refs };
    let reboundTo: string | undefined;
    this.run(`删除样式「${cur.name}」`, () => {
      const lib = this.ensureStyleLibrary();
      const idx = lib.findIndex((s) => s.id === styleId);
      if (idx < 0) return;
      if (refs > 0) {
        if (onReferenced === 'rebind') {
          const fallback = lib.find(
            (s) => s.id !== styleId && s.category === cur.category && (s.origin === 'template' || s.sourceKey),
          ) ?? lib.find((s) => s.id !== styleId && s.category === cur.category);
          if (fallback) reboundTo = fallback.id;
        }
        for (const n of styleRefNodes(this.doc, styleId)) {
          if (reboundTo) {
            const fb = lib.find((s) => s.id === reboundTo);
            if (fb) this.applyStyleToNode(n, fb);
          } else {
            delete n.styleId;
          }
        }
      }
      lib.splice(idx, 1);
    });
    if (refs > 0) {
      this.showHint(
        reboundTo
          ? `已删除「${cur.name}」：${refs} 个引用组件改绑到「${this.styleFor(reboundTo)?.name ?? ''}」`
          : `已删除「${cur.name}」：${refs} 个引用组件已解除绑定（外观保持原样）`,
      );
    }
    return { ok: true, refs, reboundTo };
  }

  /** 兼容旧入口：删除样式（有引用时解绑保留外观）。 */
  deleteComponentStyle(styleId: string): void {
    this.deleteStyle(styleId, 'unbind');
  }

  /**
   * 悬停预览：只改内存并重绘，不写历史、不落盘。
   * 每次预览都从干净快照重放，避免「A → B → C」悬停时外观互相叠加。
   */
  previewComponentStyle(styleId: string): void {
    const style = this.styleFor(styleId);
    const root = this.singleSelected();
    if (!style || !root) return;
    const target = this.styleTargetOf(root);
    const cat = resolveStyleCategory(target);
    if (style.category && cat && style.category !== cat) return;
    if (!this.stylePreviewDoc) this.stylePreviewDoc = structuredClone(this.doc);
    else this.doc = structuredClone(this.stylePreviewDoc);
    const base = this.doc.nodes[target.id];
    if (!base) return;
    try {
      this.applyStyleToNode(base, style);
    } catch {
      // 预览失败保持原样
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

  /** 兼容旧逻辑名：令牌变化时同步改写落盘样式库里的字面量（slots 里等于旧值的字段）。 */
  private rewriteStyleLibrary(_token: StyleToken, prev: string | number, next: string | number): void {
    const lib = this.doc.componentStyles;
    if (!lib?.length) return;
    for (const s of lib) {
      for (const slot of Object.values(s.slots ?? {})) {
        for (const key of Object.keys(slot)) {
          const v = slot[key];
          if (v === prev) slot[key] = next;
        }
      }
    }
  }

  /** 令牌变化后，重新解析并刷一遍所有已绑定样式的组件（样式里可能用 {token} 引用）。 */
  private reapplyBoundStyles(): number {
    let count = 0;
    const styles = this.componentStyles();
    for (const s of styles) {
      const refs = styleRefNodes(this.doc, s.id);
      if (!refs.length) continue;
      const slots = resolveSlots(this.doc, s.slots);
      for (const n of refs) {
        try {
          this.applyStyleToNode(n, s, slots);
          count += 1;
        } catch {
          // 忽略单个异常
        }
      }
    }
    return count;
  }

  /**
   * 从当前文件提取「平台样式模板」：平台信息 + 令牌 + 全部样式条目。
   * 可另存为 .asr-style.json，供同平台后续上百个原型导入。
   */
  exportStyleTemplate(name?: string): StyleTemplate {
    const styles = this.componentStyles().filter((s) => s.id !== 'seed-input-1' || s.origin === 'template');
    return {
      name: name?.trim() || this.doc.platform?.name || this.doc.name || '未命名平台',
      version: this.doc.platform?.templateVersion || '1.0',
      tokens: { ...(this.doc.styles ?? {}) },
      styles: structuredClone(styles),
    };
  }

  /**
   * 导入平台样式模板：
   * 1) 按 sourceKey（其次 id、再其次同分类同名）合并：模板样式更新，文件内新建（origin=local）不动；
   * 2) 写入令牌并刷新所有绑定组件；
   * 3) 记录 platform，后续本文件处于「平台模式」。
   */
  applyStyleTemplate(raw: unknown): { ok: boolean; added: number; updated: number; error?: string } {
    const data = raw as Partial<StyleTemplate> | null;
    if (!data || typeof data !== 'object' || !Array.isArray(data.styles)) {
      this.showHint('样式模板格式不正确：需要包含 styles 数组');
      return { ok: false, added: 0, updated: 0, error: '样式模板格式不正确：需要包含 styles 数组' };
    }
    const incoming = data.styles
      .filter((s): s is StyleDef => !!s && typeof s === 'object' && typeof s.id === 'string' && !!s.slots)
      .map((s) => ({ ...structuredClone(s), category: s.category || 'button' }));
    if (!incoming.length) {
      this.showHint('样式模板里没有可用的样式条目');
      return { ok: false, added: 0, updated: 0, error: '样式模板里没有可用的样式条目' };
    }
    let added = 0;
    let updated = 0;
    this.run(`导入样式模板「${data.name || '未命名'}」`, () => {
      if (data.tokens && typeof data.tokens === 'object') {
        this.doc.styles = { ...(this.doc.styles ?? {}), ...data.tokens };
      }
      const lib = this.ensureStyleLibrary();
      for (const inc of incoming) {
        const existing = lib.find(
          (s) => (inc.sourceKey && s.sourceKey === inc.sourceKey) || s.id === inc.id,
        ) ?? (inc.sourceKey
          ? lib.find((s) => s.category === inc.category && s.name === inc.name && s.origin === 'template')
          : undefined);
        if (existing) {
          if (existing.origin === 'local') continue; // 本地新建的样式永不被模板覆盖
          existing.name = inc.name;
          existing.category = inc.category;
          existing.groupTag = inc.groupTag;
          existing.slots = structuredClone(inc.slots);
          existing.origin = 'template';
          existing.sourceKey = inc.sourceKey ?? existing.sourceKey;
          existing.version = inc.version ?? existing.version;
          updated += 1;
        } else {
          lib.push({
            ...inc,
            origin: 'template',
            slots: structuredClone(inc.slots),
          });
          added += 1;
        }
      }
      this.doc.platform = {
        id: this.doc.platform?.id || `plat_${Date.now().toString(36)}`,
        name: String(data.name || this.doc.platform?.name || '平台'),
        templateVersion: String(data.version || this.doc.platform?.templateVersion || '1.0'),
      };
      this.reapplyBoundStyles();
    });
    this.showHint(`已导入平台样式模板「${data.name || ''}」：新增 ${added} 条、更新 ${updated} 条`);
    return { ok: true, added, updated };
  }

  /**
   * 把当前文件里未绑定样式的组件按外观匹配到同分类样式上（迁移向导用）。
   * 只有外观与某条样式完全一致时才自动绑定，避免改坏用户手调的组件。
   */
  autoBindMatchingStyles(nodes?: NodeId[]): { bound: number; skipped: number } {
    const list = (nodes ?? Object.values(this.doc.nodes).map((n) => n.id))
      .map((id) => this.doc.nodes[id])
      .filter((n): n is SceneNode => !!n);
    let bound = 0;
    let skipped = 0;
    const lib = this.componentStyles();
    const prevFlag = this.applyingStyle;
    this.applyingStyle = true;
    try {
      this.run('按外观匹配样式', () => {
        for (const n of list) {
          if (n.styleId) continue;
          const target = this.styleTargetOf(n);
          if (target.styleId) continue;
          const cat = resolveStyleCategory(target);
          if (!cat) continue;
          const ex = extractSlotsFromNode(this.doc, target);
          if (!ex) continue;
          const hit = lib.find((s) => {
            if (s.category !== cat) return false;
            const resolved = resolveSlots(this.doc, s.slots);
            const keys = new Set([...Object.keys(resolved), ...Object.keys(ex.slots)]);
            for (const slot of keys) {
              const a = resolved[slot] ?? {};
              const b = ex.slots[slot] ?? {};
              const fk = new Set([...Object.keys(a), ...Object.keys(b)]);
              for (const f of fk) {
                if (f === 'h' || f === 'fontSize' || f === 'strokeWidth') continue; // 尺寸类不做外观指纹
                if (JSON.stringify(a[f] ?? null) !== JSON.stringify(b[f] ?? null)) return false;
              }
            }
            return true;
          });
          if (hit) {
            this.applyStyleToNode(target, hit);
            bound += 1;
          } else {
            skipped += 1;
          }
        }
      });
    } finally {
      this.applyingStyle = prevFlag;
    }
    return { bound, skipped };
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
    map: Map<NodeId, NodeId> = new Map(),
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
    map.set(src.id, copy.id);
    // 覆盖只作用于这一层节点；x/y 以实例原点为基准。
    this.applyOverrideToNode(copy, overrides[src.id], origin.x, origin.y);
    // 先入表再递归，保证子节点能找到父级。
    this.doc.nodes[copy.id] = copy;
    copy.children = (src.children ?? [])
      .map((cid) => this.doc.nodes[cid])
      .filter(Boolean)
      .map((child) => this.cloneMasterTree(child, copy.id, origin, delta, overrides, map).id);
    // 实例里的表格 / 面板 / 控件 / 列表模板也必须指向实例自己的克隆节点，而不是主组件里的原件。
    remapNodeInternalRefs(copy, map);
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
        // 跟随步骤（含嵌套条件分支）里的条件判据与设置变量动作一并改名。
        const renameStep = (st: PrototypeStep | undefined): void => {
          if (!st) return;
          if (st.when?.varName === old) st.when.varName = nextName;
          if (st.setvar?.name === old) st.setvar.name = nextName;
          if (st.cond) {
            renameStep(st.cond.then);
            if (st.cond.else) renameStep(st.cond.else);
          }
        };
        for (const l of this.doc.prototype.links) {
          if (l.when?.varName === old) l.when.varName = nextName;
          if (l.setvar?.name === old) l.setvar.name = nextName;
          for (const st of l.then ?? []) renameStep(st);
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

  /**
   * 第二十五轮 R9：容器（group）独立滚动。
   * 控件 / 面板 / 浮窗 / 列表 / 表格 不适用（它们有自己的滚动 / 状态设置）。
   */
  setNodeScroll(id: NodeId, dir: ScrollDir): void {
    const n = this.doc.nodes[id];
    if (!n || n.type !== 'group') return;
    if (n.control || n.panel || n.float || n.list || n.table) {
      this.showHint('这个容器有自己的滚动 / 状态设置，不适用容器滚动');
      return;
    }
    this.run('修改容器滚动', () => {
      n.scroll = dir === 'none' ? undefined : dir;
    });
  }

  /* ------------------------------------------------------------------ */
  /* 第二十五轮：整理与体检（R11 / R14 / R15 / R16 / R17）                  */
  /* ------------------------------------------------------------------ */

  /** 判断一个动作步骤是不是指向了不存在的目标（R15）。 */
  private stepIsDangling(s: PrototypeStep): boolean {
    const act = s.action;
    if (act === 'show' || act === 'hide' || act === 'toggle') return !s.showhide?.nodeId || !this.doc.nodes[s.showhide.nodeId];
    if (act === 'settext') return !s.settext?.nodeId || !this.doc.nodes[s.settext.nodeId];
    if (act === 'setimage') return !s.setimage?.nodeId || !this.doc.nodes[s.setimage.nodeId];
    if (act === 'transform') return !s.transform?.nodeId || !this.doc.nodes[s.transform.nodeId];
    if (act === 'float.close') return s.float?.nodeId ? !this.doc.nodes[s.float.nodeId]?.float : false;
    if (act === 'float.open' || act === 'float.toggle') return !s.float?.nodeId || !this.doc.nodes[s.float.nodeId]?.float;
    if (act === 'navigate') return !s.targetFrameId || !this.doc.nodes[s.targetFrameId];
    return false;
  }

  /** R15：悬空引用清单（供「整理与体检」面板展示）。 */
  danglingRefs(): Array<{ linkId: string; step: number; action: string; sourceName: string; targetId: string }> {
    const out: Array<{ linkId: string; step: number; action: string; sourceName: string; targetId: string }> = [];
    const targetOf = (s: PrototypeStep): string =>
      s.showhide?.nodeId ?? s.targetFrameId ?? s.settext?.nodeId ?? s.setimage?.nodeId ?? s.transform?.nodeId ?? s.float?.nodeId ?? '';
    for (const l of this.doc.prototype.links) {
      const src = l.sourceNodeId ? this.doc.nodes[l.sourceNodeId] : null;
      if (!src) {
        out.push({ linkId: l.id, step: 0, action: l.action ?? 'none', sourceName: '（来源缺失）', targetId: l.sourceNodeId ?? '' });
        continue;
      }
      if (this.stepIsDangling(l as PrototypeStep)) {
        out.push({ linkId: l.id, step: 0, action: l.action, sourceName: src.name, targetId: targetOf(l as PrototypeStep) });
      }
      (l.then ?? []).forEach((st, i) => {
        if (this.stepIsDangling(st)) {
          out.push({ linkId: l.id, step: i + 1, action: st.action, sourceName: src.name, targetId: targetOf(st) });
        }
      });
    }
    return out;
  }

  /**
   * 清理悬空交互引用（不自己开 run，必须在已有命令内部调用）：
   * 主链路坏掉的整条删、后续步骤坏掉的只删那一步。
   */
  private pruneDanglingUnsafe(): { links: number; steps: number } {
    const beforeLinks = this.doc.prototype.links.length;
    let steps = 0;
    this.doc.prototype.links = this.doc.prototype.links.filter((l) => {
      const srcOk = Boolean(l.sourceNodeId && this.doc.nodes[l.sourceNodeId]);
      return srcOk && !this.stepIsDangling(l as PrototypeStep);
    });
    for (const l of this.doc.prototype.links) {
      if (!l.then?.length) continue;
      const keep = l.then.filter((st) => !this.stepIsDangling(st));
      if (keep.length !== l.then.length) {
        steps += l.then.length - keep.length;
        l.then = keep;
      }
    }
    return { links: beforeLinks - this.doc.prototype.links.length, steps };
  }

  /** R15：一键清理悬空引用——主链路坏掉的整条删、后续步骤坏掉的只删那一步。 */
  pruneDangling(): { links: number; steps: number } {
    let res = { links: 0, steps: 0 };
    this.run('清理悬空引用', () => {
      res = this.pruneDanglingUnsafe();
    });
    return res;
  }

  /** R14：同级重名图层分组（同一父级下同名）。 */
  duplicateNameGroups(): Array<{ parentId: NodeId; parentName: string; name: string; ids: NodeId[] }> {
    const byParent = new Map<string, Map<string, NodeId[]>>();
    for (const n of Object.values(this.doc.nodes)) {
      if (!n.parentId) continue;
      const pm = byParent.get(n.parentId) ?? new Map<string, NodeId[]>();
      const arr = pm.get(n.name) ?? [];
      arr.push(n.id);
      pm.set(n.name, arr);
      byParent.set(n.parentId, pm);
    }
    const out: Array<{ parentId: NodeId; parentName: string; name: string; ids: NodeId[] }> = [];
    for (const [pid, pm] of byParent) {
      for (const [name, ids] of pm) {
        if (ids.length > 1) out.push({ parentId: pid, parentName: this.doc.nodes[pid]?.name ?? '', name, ids });
      }
    }
    return out.sort((a, b) => b.ids.length - a.ids.length);
  }

  /** R14：一键编号——把每个重名组按次序改成「名字 1 / 名字 2 …」。 */
  autoNumberDuplicates(): number {
    const groups = this.duplicateNameGroups();
    if (!groups.length) return 0;
    let count = 0;
    this.run('重名图层编号', () => {
      for (const g of groups) {
        const order = this.doc.nodes[g.parentId]?.children ?? [];
        const ordered = g.ids.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b));
        ordered.forEach((id, i) => {
          const n = this.doc.nodes[id];
          if (n) {
            n.name = `${g.name} ${i + 1}`;
            count += 1;
          }
        });
      }
    });
    return count;
  }

  /** R11：清理「伪母版」——控件 / 表格 / 列表 / 面板 / 浮窗 本身就是组件，不应再打 isComponent。 */
  clearMasterFlags(blockOnly = true): number {
    const isBlock = (n: SceneNode): boolean => Boolean(n.control || n.table || n.list || n.panel || n.float);
    const targets = Object.values(this.doc.nodes).filter((n) => n.isComponent && (!blockOnly || isBlock(n)));
    if (!targets.length) return 0;
    this.run('清理母版标记', () => {
      for (const n of targets) delete n.isComponent;
    });
    return targets.length;
  }

  /** R17：孤儿数据集——文档里没有任何表格 / 列表 / 绑定引用到的数据集。 */
  orphanDatasets(): Dataset[] {
    const used = new Set<string>();
    for (const n of Object.values(this.doc.nodes)) {
      if (n.table?.datasetId) used.add(n.table.datasetId);
      if (n.list?.datasetId) used.add(n.list.datasetId);
      if (n.bind?.datasetId) used.add(n.bind.datasetId);
    }
    return (this.doc.datasets ?? []).filter((d) => !used.has(d.id));
  }

  /** R17：数据集字段改名，同步所有 table.fieldMap 与 list 排序 / 过滤字段。
   *  （与上面的索引版 renameDatasetField(id, index, key) 区分：这个按旧 key 定位。） */
  renameDatasetFieldByKey(datasetId: string, key: string, nextKey: string): boolean {
    const ds = this.datasets().find((d) => d.id === datasetId);
    const k = nextKey.trim();
    if (!ds || !k || k === key) return false;
    if (!ds.fields.some((f) => f.key === key) || ds.fields.some((f) => f.key === k)) return false;
    this.run('数据集字段改名', () => {
      const cur = this.datasets().find((d) => d.id === datasetId);
      if (!cur) return;
      cur.fields = cur.fields.map((f) => (f.key === key ? { ...f, key: k } : f));
      for (const n of Object.values(this.doc.nodes)) {
        if (n.table?.fieldMap) n.table.fieldMap = n.table.fieldMap.map((x) => (x === key ? k : x));
        if (n.list) {
          if (n.list.sortKey === key) n.list.sortKey = k;
          if (n.list.filterKey === key) n.list.filterKey = k;
        }
      }
    });
    return true;
  }

  /** R16：统计文档里用到的颜色（填充 / 描边 / 文字色）及次数。 */
  colorUsage(): Array<{ hex: string; count: number }> {
    const map = new Map<string, number>();
    const add = (c: string | undefined | null): void => {
      if (typeof c !== 'string') return;
      const v = c.trim();
      if (!/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(v)) return;
      const hex = v.slice(0, 7).toUpperCase();
      if (v.length === 9 && v.slice(7).toLowerCase() === '00') return; // 全透明不算
      map.set(hex, (map.get(hex) ?? 0) + 1);
    };
    for (const n of Object.values(this.doc.nodes)) {
      if (typeof n.fill === 'string') add(n.fill);
      else if (n.fill) {
        add(n.fill.from);
        add(n.fill.to);
      }
      if (n.stroke) add(n.stroke.color);
      if (n.text) add(n.text.color);
      if (n.table) {
        for (const c of n.table.cols) {
          add(c.color);
          add(c.bg);
          for (const r of c.rules ?? []) add(r.color);
          for (const a of c.actions ?? []) add(a.color);
        }
      }
    }
    return [...map.entries()].map(([hex, count]) => ({ hex, count })).sort((a, b) => b.count - a.count);
  }

  /** R16：近似色聚类（ΔRGB 欧氏距离 ≤ threshold）——只出建议，不改文档。 */
  nearColorClusters(threshold = 36): Array<{ colors: Array<{ hex: string; count: number }>; suggest: string; total: number }> {
    const usage = this.colorUsage();
    const parsed = usage.map((u) => ({ ...u, rgb: parseHexColor(u.hex) }));
    const used = new Set<string>();
    const out: Array<{ colors: Array<{ hex: string; count: number }>; suggest: string; total: number }> = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const a = parsed[i];
      if (!a.rgb || used.has(a.hex)) continue;
      const group = [a];
      used.add(a.hex);
      for (let j = i + 1; j < parsed.length; j += 1) {
        const b = parsed[j];
        if (!b.rgb || used.has(b.hex)) continue;
        const d = Math.hypot(a.rgb[0] - b.rgb[0], a.rgb[1] - b.rgb[1], a.rgb[2] - b.rgb[2]);
        if (d <= threshold) {
          group.push(b);
          used.add(b.hex);
        }
      }
      if (group.length < 2) continue;
      // 规范色 = 用得最多的那个色（同次数取先出现的）。
      const sorted = group.slice().sort((x, y) => y.count - x.count);
      out.push({
        colors: sorted.map((g) => ({ hex: g.hex, count: g.count })),
        suggest: sorted[0].hex,
        total: sorted.reduce((s, g) => s + g.count, 0),
      });
    }
    return out.sort((a, b) => b.total - a.total);
  }

  /** R16：把文档里等于 from 的颜色统一改成 to（填充 / 渐变两端 / 描边 / 文字 / 表格列色）。
   *  from 传数组时把一组近似色一次性并到 to，整个操作只记一次撤销。 */
  mergeDocColor(from: string | string[], to: string): number {
    const set = new Set((Array.isArray(from) ? from : [from]).map((h) => h.toUpperCase()));
    const same = (v: unknown): boolean => typeof v === 'string' && set.has(v.trim().toUpperCase().slice(0, 7));
    let count = 0;
    this.run('合并近似色', () => {
      for (const n of Object.values(this.doc.nodes)) {
        if (same(n.fill)) {
          n.fill = to;
          count += 1;
        } else if (n.fill && typeof n.fill === 'object') {
          if (same(n.fill.from)) {
            n.fill = { ...n.fill, from: to };
            count += 1;
          }
          if (same(n.fill.to)) {
            n.fill = { ...n.fill, to };
            count += 1;
          }
        }
        if (n.stroke && same(n.stroke.color)) {
          n.stroke = { ...n.stroke, color: to };
          count += 1;
        }
        if (n.text && same(n.text.color)) {
          n.text = { ...n.text, color: to };
          count += 1;
        }
        if (n.table) {
          for (const c of n.table.cols) {
            if (same(c.color)) {
              c.color = to;
              count += 1;
            }
            if (same(c.bg)) {
              c.bg = to;
              count += 1;
            }
            for (const r of c.rules ?? []) if (same(r.color)) {
              r.color = to;
              count += 1;
            }
            for (const ac of c.actions ?? []) if (same(ac.color)) {
              ac.color = to;
              count += 1;
            }
          }
        }
      }
    });
    return count;
  }

  /** R12：批量替换文案——把作用域内所有包含 find 的文本换成 replaceWith（含其子串）。 */
  findReplaceText(find: string, replaceWith: string, scope: StyleScope): number {
    if (!find) return 0;
    const nodes = this.scopeNodes(scope);
    let count = 0;
    this.run('批量替换文案', () => {
      for (const n of nodes) {
        if (n.type !== 'text' || !n.text) continue;
        if (!n.text.content || n.text.content.indexOf(find) < 0) continue;
        n.text = { ...n.text, content: n.text.content.split(find).join(replaceWith) };
        count += 1;
      }
    });
    return count;
  }

  /** R12：批量改样式值（颜色 / 字号 / 圆角）——作用域内等于 from 的改成 to。 */
  findReplaceStyle(kind: 'color' | 'fontSize' | 'radius', from: string, to: string, scope: StyleScope): number {
    if (!from || !to) return 0;
    const nodes = this.scopeNodes(scope);
    const a = from.trim().toUpperCase();
    const same = (v: unknown): boolean => typeof v === 'string' && v.trim().toUpperCase().slice(0, 7) === a.slice(0, 7);
    let count = 0;
    this.run(`批量替换${kind === 'color' ? '颜色' : kind === 'fontSize' ? '字号' : '圆角'}`, () => {
      for (const n of nodes) {
        if (kind === 'color') {
          const target = to.trim();
          if (same(n.fill)) {
            n.fill = target;
            count += 1;
          } else if (n.fill && typeof n.fill === 'object') {
            if (same(n.fill.from)) {
              n.fill = { ...n.fill, from: target };
              count += 1;
            }
            if (same(n.fill.to)) {
              n.fill = { ...n.fill, to: target };
              count += 1;
            }
          }
          if (n.stroke && same(n.stroke.color)) {
            n.stroke = { ...n.stroke, color: target };
            count += 1;
          }
          if (n.text && same(n.text.color)) {
            n.text = { ...n.text, color: target };
            count += 1;
          }
        } else if (kind === 'fontSize') {
          if (n.text && String(n.text.fontSize) === from.trim()) {
            n.text = { ...n.text, fontSize: Number(to) };
            count += 1;
          }
        } else {
          if (n.type === 'rect' && String(n.radius) === from.trim()) {
            n.radius = Number(to);
            count += 1;
          }
        }
      }
    });
    return count;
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


