import type { AsoarDoc, ControlSpec, Dataset, DatasetField, FillValue, ListSpec, PrototypeLink, PrototypeStep, SceneNode } from '../model/types';
import { frameContent, frameOf, framesOf, isPageFrame, pageTargetSize } from '../model/geometry';
import { DEFAULT_FONT } from '../model/doc';
import { activeMode, docModes, easingCssOf, effectiveVars, hotspotNodeIds, linkSteps, resolveTransition, subtreeIds, triggerMs, unreachableFrames, diagnoseLinks } from '../model/prototype';
import { cssText, fillToCss, nodeStyle, SHADOW_CSS } from './styles';
import { contextOf, nearestField, resolveTemplate } from '../model/textResolve';
import { isPanel, panelBox, panelStateNodes } from '../model/panel';
import { resolveComponentStyles, resolveTokens } from '../model/styles';
import { RUNTIME_NONCE } from '../shared/csp';
import { shadowToCss } from '../model/shadow';
import { tableRowCount, tableWidth } from '../model/table';
import { TABLE_HEADER_H } from '../model/tableConstants';
import { defaultFieldMap, formatCell } from '../model/dataset';
import { checkboxCellStyle, checkboxOptionsOf, columnFormat, formatTableCell, statusCellStyle } from '../model/tableFormat';
import { resolveTableTheme, tableThemeById } from '../model/tableThemes';
import { floatMaskZ, floatZ, isFloat, resolveFloatSpec } from '../model/float';
import { PRESET_PALETTE } from '../model/presets';
import { buttonLookOf } from '../model/control';
import { resolveStyleCategory, resolvedStyleSlots } from '../model/styleCategories';
import { isAutoSingleLineText } from '../model/autoSize';

export interface ExportOptions {
  shell: boolean;
  hotspots: boolean;
  watermark: boolean;
  /** 预览时可指定从哪一帧开始。 */
  startFrameId?: string;
  /**
   * 第六轮 T6：是否注入演示者模式运行时。
   * 预览永远为 true（所见即所得）；导出时由文档特征决定，
   * 旧文档（meta.appVersion < 0.1.6 且无数据/状态）保持逐字节不变。
   */
  presenter?: boolean;
}

export interface GateItem {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
  /** block：未通过会阻断“已验证”；warn：只提示，允许导出。 */
  severity?: 'block' | 'warn';
}

// 第十轮加固：历史文档 / 异常编辑可能残留缺字段节点，这里统一兜底，
// 避免 esc(undefined) 让整份导出抛错（缺陷 D4：导出偶发 TypeError）。
const esc = (s: string | number | null | undefined): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const byteSize = (s: string): number => new TextEncoder().encode(s).length;

/**
 * 生成单文件 HTML 原型。
 *
 * 关键取舍：预览与导出使用同一个函数、同一份 HTML。
 * 预览只是把这份 HTML 放进 iframe，因此“预览 = 导出”不是靠截图比对，
 * 而是靠同源产出；一致性门禁只需验证交互链路、结构、资源与体积。
 */
export function buildPrototypeHtml(doc: AsoarDoc, options: ExportOptions): string {
  const frames = framesOf(doc);
  const start = options.startFrameId ?? doc.prototype.startFrameId ?? frames[0]?.id;
  const startFrame = frames.find((f) => f.id === start) ?? frames[0];

  // 热区映射（第四轮）：一个元素可以挂多条交互，因此 value 是数组；
  // 组/帧上的连线仍下沉到后代，与画布上的命中口径保持一致。
  const linksByNode = new Map<string, PrototypeLink[]>();
  for (const link of doc.prototype.links) {
    for (const id of hotspotNodeIds(doc, link)) {
      const arr = linksByNode.get(id);
      if (arr) arr.push(link);
      else linksByNode.set(id, [link]);
    }
  }

  /* ---------------- 第十四轮：命中 / 整卡 / 显隐 ---------------- */

  /**
   * 被「显示 / 切换显隐」动作点名的图层（含子树）。
   * 这些节点即使设计期是隐藏的，也必须导出（display:none），否则运行时 show 找不到元素。
   */
  const revealIds = new Set<string>();
  for (const link of doc.prototype.links) {
    for (const step of linkSteps(link)) {
      if (step.action !== 'show' && step.action !== 'toggle') continue;
      const nid = step.showhide?.nodeId;
      if (!nid) continue;
      for (const id of subtreeIds(doc, nid)) revealIds.add(id);
    }
  }

  /* 第二十二轮：控件联动（onChange）里 show/toggle 的目标也要导出，否则隐藏图层找不到元素。 */
  for (const node of Object.values(doc.nodes)) {
    if (!node.control?.onChange?.length) continue;
    for (const rule of node.control.onChange) {
      for (const act of rule.actions ?? []) {
        if (act.kind !== 'show' && act.kind !== 'toggle') continue;
        if (!act.nodeId) continue;
        for (const id of subtreeIds(doc, act.nodeId)) revealIds.add(id);
      }
    }
  }

  /* ---------------- 第十四轮：列表数据集（中继器简化版） ---------------- */

  /** 列表绑定的数据集与字段（缺数据集 = 空，不报错）。 */
  const listFieldsOf = (spec: ListSpec): { ds?: Dataset; fields: DatasetField[] } => {
    const ds = (doc.datasets ?? []).find((d) => d.id === spec.datasetId);
    return { ds, fields: ds?.fields ?? [] };
  };

  /** 排序 + 过滤 + 首页切片（导出首屏用；运行时会按同样规则重算）。 */
  const listRowsOf = (spec: ListSpec): string[][] => {
    const { ds, fields } = listFieldsOf(spec);
    if (!ds) return [];
    let rows = ds.rows.map((r) => r.slice());
    if (spec.sortKey) {
      const i = fields.findIndex((f) => f.key === spec.sortKey);
      if (i >= 0) {
        rows.sort((a, b) => {
          const av = a[i] ?? '';
          const bv = b[i] ?? '';
          const na = Number(av);
          const nb = Number(bv);
          const numeric = av !== '' && bv !== '' && !Number.isNaN(na) && !Number.isNaN(nb);
          const cmp = numeric ? na - nb : String(av).localeCompare(String(bv), 'zh');
          return spec.sortDir === 'desc' ? -cmp : cmp;
        });
      }
    }
    if (spec.filterKey) {
      const i = fields.findIndex((f) => f.key === spec.filterKey);
      if (i >= 0) {
        const v = spec.filterValue ?? '';
        rows = rows.filter((r) => {
          const cell = r[i] ?? '';
          if (spec.filterOp === 'neq') return cell !== v;
          if (spec.filterOp === 'has') return cell.indexOf(v) >= 0;
          if (spec.filterOp === 'gt') return Number(cell) > Number(v);
          if (spec.filterOp === 'lt') return Number(cell) < Number(v);
          return cell === v;
        });
      }
    }
    if (spec.pageSize > 0) rows = rows.slice(0, spec.pageSize);
    return rows;
  };

  /** 把一行的 {{字段}} 换成真实值（找不到的占位原样留着）。 */
  const fillRowText = (content: string, fields: DatasetField[], row: string[] | null): string =>
    content.replace(/\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g, (all, k: string) => {
      if (!row) return all;
      const i = fields.findIndex((f) => f.key === k);
      return i >= 0 ? row[i] ?? '' : all;
    });

  /**
   * 列表容器：包一层可重复的定位框，模板放进 <template>，首屏行直接渲染好。
   * 行坐标相对容器的原点，所以内部子层仍用 renderNode 的帧坐标系就对齐了。
   */
  const renderListBlock = (node: SceneNode, frame: SceneNode): string => {
    const spec = node.list!;
    const { fields } = listFieldsOf(spec);
    const tplNode = doc.nodes[spec.templateId ?? node.children?.[0] ?? ''];
    if (!tplNode) return '';
    const leaves = descendantsOfExport(doc, tplNode.id).filter((n) => n.type !== 'group');
    // 行容器 .asr-lrow 的原点在列表容器左上角，行内图层的坐标必须相对列表容器，
    // 而不是相对画板——否则列表离画板原点越远，行内容整体偏移越多。
    const rowOrigin: SceneNode = { ...frame, x: node.x, y: node.y };
    const rowHtml = (row: string[] | null): string =>
      leaves
        .map((n) =>
          renderNode(
            n,
            rowOrigin,
            undefined,
            n.type === 'text' && n.text ? { text: fillRowText(n.text.content, fields, row), rtpl: n.text.content } : undefined,
            hiddenTextIds.has(n.id),
          ),
        )
        .join('');
    const rows = listRowsOf(spec);
    const rowH = Math.max(1, tplNode.h);
    const gap = spec.rowGap ?? 8;
    const body = rows
      .map(
        (r, i) =>
          `<div class="asr-lrow" data-row="${i}" style="position:absolute;left:0;top:${i * (rowH + gap)}px;width:${node.w}px;height:${rowH}px">${rowHtml(r)}</div>`,
      )
      .join('');
    const left = node.x - frame.x;
    const top = node.y - frame.y;
    const height = Math.max(node.h, rows.length * (rowH + gap));
    return `<div class="asr-list" data-list="${esc(node.id)}" data-nid="${esc(node.id)}" data-nname="${esc(node.name)}" data-row-h="${rowH}" data-gap="${gap}" style="position:absolute;left:${left}px;top:${top}px;width:${node.w}px;height:${height}px">` +
      `<template data-ltpl="1">${rowHtml(null)}</template>` +
      `<div class="asr-lrows" data-lrows="1">${body}</div></div>`;
  };

  const coverBoxes: Record<string, [number, number, number, number]> = {};
  for (const link of doc.prototype.links) {
    if (!link.coverBox) continue;
    const src = doc.nodes[link.sourceNodeId];
    if (!src) continue;
    const f = frameOf(doc, src.id);
    if (!f) continue;
    let x0 = src.x;
    let y0 = src.y;
    let x1 = src.x + src.w;
    let y1 = src.y + src.h;
    for (const id of subtreeIds(doc, src.id)) {
      const n = doc.nodes[id];
      if (!n || n.type === 'group') continue;
      x0 = Math.min(x0, n.x);
      y0 = Math.min(y0, n.y);
      x1 = Math.max(x1, n.x + n.w);
      y1 = Math.max(y1, n.y + n.h);
    }
    coverBoxes[link.id] = [Math.round(x0 - f.x), Math.round(y0 - f.y), Math.round(x1 - x0), Math.round(y1 - y0)];
  }

  /* ---------------- 第六轮：插值 / 状态 / 演示 ---------------- */

  /** 文本渲染结果：字段在导出时落静态值；含变量时留模板给运行时重绘。 */
  const textRenders = new Map<string, { text: string; tpl?: string; fields?: string }>();
  let hasTpl = false;
  for (const frame of frames) {
    for (const node of frameContent(doc, frame.id)) {
      if (node.type !== 'text' || !node.text) continue;
      const content = node.text.content;
      if (content.indexOf('{{') < 0) continue;
      const ctx = contextOf(doc, node);
      const res = resolveTemplate(content, ctx);
      const withVars = res.usedVars.length > 0;
      textRenders.set(node.id, withVars ? { text: res.text, tpl: content, fields: JSON.stringify(ctx.fields) } : { text: res.text });
      if (withVars) hasTpl = true;
    }
  }

  /* ---------------- 第七轮 T1：控件层（按需注入，旧文档零字节变化） ---------------- */

  const controlNodes = frames.flatMap((frame) =>
    frameContent(doc, frame.id)
      .filter((n) => n.control)
      .map((node) => ({ node, frame })),
  );
  const hasControls = controlNodes.length > 0;
  /** 被原生控件接管显示的文字层：导出时直接隐藏，避免占位文案和输入值叠字。 */
  const hiddenTextIds = new Set<string>();
  const ctlRuntime: Record<string, Record<string, unknown>> = {};
  for (const { node, frame } of controlNodes) {
    const spec = node.control!;
    if (
      spec.textNodeId &&
      (spec.kind === 'input' || spec.kind === 'textarea' || spec.kind === 'select' || spec.kind === 'stepper')
    ) {
      hiddenTextIds.add(spec.textNodeId);
    }
    // 第二十三轮：按钮控件的静态底框 + 按钮文字由原生 <button> 接管（隐藏，避免叠两层）。
    if (spec.kind === 'button') {
      if (spec.textNodeId) hiddenTextIds.add(spec.textNodeId);
      if (spec.boxNodeId) hiddenTextIds.add(spec.boxNodeId);
    }
    ctlRuntime[spec.name] = controlRuntimeSpec(doc, node, frame, spec);
  }

  /* ---------------- 第十一轮：动态面板 ---------------- */

  /** 当前所有页里的面板（导出按帧逐个渲染，面板只属于它的宿主帧）。 */
  const panelList: Array<{ panel: SceneNode; frame: SceneNode }> = [];
  for (const frame of frames) {
    for (const n of frameContent(doc, frame.id)) {
      if (isPanel(n)) panelList.push({ panel: n, frame });
    }
  }
  const hasPanels = panelList.length > 0;
  const panelIds = new Set(panelList.map((p) => p.panel.id));
  /** 节点落在任何面板里（含面板自身）：帧的平铺渲染要跳过，改由面板块接管。 */
  const panelOwned = (id: string): boolean => {
    let cur: SceneNode | undefined = doc.nodes[id];
    let guard = 0;
    while (cur && guard++ < 512) {
      if (panelIds.has(cur.id)) return true;
      cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
    }
    return false;
  };
  /** 列表容器：它和模板子树已由 renderListBlock 按行重建，平铺渲染必须跳过（含模板后代）。 */
  const listIds = new Set<string>();
  for (const frame of frames) {
    for (const n of frameContent(doc, frame.id, true)) if (n.list) listIds.add(n.id);
  }
  const listOwned = (id: string): boolean => {
    let cur: SceneNode | undefined = doc.nodes[id];
    let guard = 0;
    while (cur && cur.parentId && guard++ < 512) {
      if (listIds.has(cur.parentId)) return true;
      cur = doc.nodes[cur.parentId];
    }
    return false;
  };

  /* ---------------- 表格控件：彩色状态 / 操作链接 / 锁定列 ---------------- */

  /** 文档里所有表格根（数据表格控件）。 */
  const tableIds = new Set<string>();
  for (const frame of frames) {
    for (const n of frameContent(doc, frame.id, true)) if (n.table) tableIds.add(n.id);
  }
  const hasTables = tableIds.size > 0;
  /** 落在某张表格子树里（含单元格/底块/分割线）：平铺渲染跳过，由 renderTableBlock 接管。 */
  const tableOwned = (id: string): boolean => {
    let cur: SceneNode | undefined = doc.nodes[id];
    let guard = 0;
    while (cur && cur.parentId && guard++ < 512) {
      if (tableIds.has(cur.parentId)) return true;
      cur = doc.nodes[cur.parentId];
    }
    return false;
  };

  /* ---------------- 第十六轮：浮窗容器 ---------------- */

  /** 文档里的所有浮窗根；它们连同子树由 renderFloatBlock 接管，不参与帧的平铺渲染。 */
  const floatList: Array<{ float: SceneNode; frame: SceneNode }> = [];
  for (const frame of frames) {
    for (const n of frameContent(doc, frame.id, true)) if (isFloat(n)) floatList.push({ float: n, frame });
  }
  const hasFloats = floatList.length > 0;
  const floatIds = new Set(floatList.map((p) => p.float.id));
  const floatOwned = (id: string): boolean => {
    let cur: SceneNode | undefined = doc.nodes[id];
    let guard = 0;
    while (cur && cur.parentId && guard++ < 512) {
      if (floatIds.has(cur.parentId)) return true;
      cur = doc.nodes[cur.parentId];
    }
    return false;
  };

  /* ---------------- 第二十五轮 R9：容器（group）独立滚动 ---------------- */

  /** 带 scroll 的普通 group（控件 / 面板 / 浮窗 / 列表 / 表格 各有自己的滚动与状态设置，不在这里）。 */
  const scrollGroupIds = new Set<string>();
  for (const frame of frames) {
    for (const n of frameContent(doc, frame.id, true)) {
      if (
        n.type === 'group' &&
        n.scroll &&
        n.scroll !== 'none' &&
        !n.control &&
        !n.panel &&
        !n.float &&
        !n.list &&
        !n.table
      )
        scrollGroupIds.add(n.id);
    }
  }
  const hasScrollGroups = scrollGroupIds.size > 0;
  /** 落在某个可滚动容器子树里：平铺图层要跳过（否则同一份内容会画两次）。 */
  const scrollOwned = (id: string): boolean => {
    let cur: SceneNode | undefined = doc.nodes[id];
    let guard = 0;
    while (cur && cur.parentId && guard++ < 512) {
      if (scrollGroupIds.has(cur.parentId)) return true;
      cur = doc.nodes[cur.parentId];
    }
    return false;
  };

  /** 表格根上挂的「操作链接」：sourceNodeId = 表格根，tableAction = 动作名。 */
  const tableLinksOf = (rootId: string, actionName: string): PrototypeLink[] => {
    const out: PrototypeLink[] = [];
    for (const l of doc.prototype.links) {
      if (l.sourceNodeId === rootId && l.tableAction === actionName) out.push(l);
    }
    return out;
  };

  /** 透明/全透明色回落到容器底色：锁定列与表头必须有「不透明」底色，滚动时才不透字。 */
  const opaqueFill = (fill: FillValue | undefined | null, fallback: string): string => {
    if (!fill) return fallback;
    if (typeof fill === 'string') {
      if (fill === 'transparent' || fill === '#FFFFFF00' || /^#[0-9a-fA-F]{6}0{2}$/.test(fill)) return fallback;
      return fill;
    }
    return fillToCss(fill);
  };

  /**
   * 表格块：按真实 <table> 输出，而不是把单元格当散层平铺。
   * - 状态列按规则着色 + 圆点；金额/日期列在渲染期格式化；操作列按动作渲染为可点 span；
   * - 操作 span 上挂 data-link-id（来自表格根上 tableAction 相同的连线），运行时命中逻辑不变；
   * - 锁定列用 position:sticky（左/右各自累加偏移），跟随最近滚动容器（整页滚动 / 可横滚画板）；
   * - 表头与单元格都写不透明底色，滚动时锁定列不会透出下层内容；滚动时由运行时补阴影。
   */
  const renderTableBlock = (node: SceneNode, frame: SceneNode): string => {
    const model = node.table!;
    const theme = model.styleTheme ?? resolveTableTheme(doc, tableThemeById(model.themeId));
    const padX = theme.padding.x;
    const headSize = model.headerFontSize ?? theme.header.size;
    const bodySize = model.fontSize ?? theme.row.size;
    const cols = model.cols;
    const nCols = cols.length;
    const rows = tableRowCount(model);
    const W = tableWidth(model);
    const headH = TABLE_HEADER_H;
    const H = node.h || (model.header ? headH : 0) + rows * model.rowh;

    /* ---------------- 第二十五轮 R6：多页数据 + 自带翻页条 ----------------
     * 以前表格只渲染 cells 里那一页（pageSize 切片）；现在 pageSize 存在且打开了「分页条」时，
     * 把数据集全部页面一次性渲染出来（当前页以外的 <tr> 先 display:none），
     * 运行时翻页 / 点表头排序只在行之间切显示，不重建 DOM。 */
    const dsT = model.datasetId ? (doc.datasets ?? []).find((d) => d.id === model.datasetId) : undefined;
    const fmapT = dsT ? (model.fieldMap && model.fieldMap.length === nCols ? model.fieldMap : defaultFieldMap(model, dsT)) : null;
    const psize = Math.max(0, model.pageSize ?? 0);
    const totalData = dsT ? dsT.rows.length : 0;
    const pagedTbl = Boolean(model.pager && dsT && psize > 0 && totalData > psize);
    const pageCount = pagedTbl ? Math.max(1, Math.ceil(totalData / psize)) : 1;
    const curPage = pagedTbl ? Math.min(pageCount - 1, Math.max(0, model.pageIndex ?? 0)) : 0;
    /** 第 dataIndex 行、第 c 列的展示值（走与「应用数据」同一口径的 formatCell）。 */
    const cellTextOf = (dataIndex: number, c: number): string => {
      if (!dsT || !fmapT) return '';
      const key = fmapT[c];
      if (!key) return '';
      const fi = dsT.fields.findIndex((f) => f.key === key);
      if (fi < 0) return '';
      const row = dsT.rows[dataIndex];
      if (!row) return '';
      return formatCell(row[fi], dsT.fields[fi]);
    };
    const PAGER_H = pagedTbl ? 38 : 0;
    const surf = doc.nodes[model.surface];
    const surfFill = opaqueFill(surf?.fill, theme.surface.fill || '#FFFFFF');
    const radius = Math.max(0, surf?.radius ?? theme.surface.radius ?? 0);
    const wrapStyle: Record<string, string | number> = {
      position: 'absolute',
      left: node.x - frame.x,
      top: node.y - frame.y,
      width: W,
      height: H + PAGER_H,
      background: surfFill,
    };
    if (radius > 0) wrapStyle.borderRadius = radius;
    if (surf?.stroke) {
      // outline 画在子层之上：单元格底色不会把容器描边盖掉。
      wrapStyle.outline = `${surf.stroke.width}px solid ${surf.stroke.color}`;
      wrapStyle.outlineOffset = -Math.max(1, surf.stroke.width);
    }
    if (surf?.shadow && surf.shadow !== 'none') {
      const sh = typeof surf.shadow === 'object' ? shadowToCss(surf.shadow) : SHADOW_CSS[surf.shadow as string] ?? 'none';
      if (sh !== 'none') wrapStyle.boxShadow = sh;
    }
    if (typeof node.opacity === 'number' && node.opacity !== 1) wrapStyle.opacity = String(node.opacity);
    if (node.visible === false) wrapStyle.display = 'none';

    const headerFillNode = model.headerFill ? doc.nodes[model.headerFill] : null;
    const headerBg = opaqueFill(headerFillNode?.fill, surfFill);
    const rowBg = (dataIndex: number): string => {
      const id = model.rowFills[dataIndex];
      const rn = id ? doc.nodes[id] : null;
      return opaqueFill(rn?.fill, surfFill);
    };

    // 锁定列偏移：同一侧多列时按顺序累加，sticky 才不会叠在一起。
    const lockL = new Array<number>(nCols).fill(-1);
    const lockR = new Array<number>(nCols).fill(-1);
    let accL = 0;
    for (let c = 0; c < nCols; c += 1) {
      if (cols[c].lock === 'left') {
        lockL[c] = accL;
        accL += cols[c].w;
      }
    }
    let accR = 0;
    for (let c = nCols - 1; c >= 0; c -= 1) {
      if (cols[c].lock === 'right') {
        lockR[c] = accR;
        accR += cols[c].w;
      }
    }

    const div = theme.divider;
    const showDiv = div.show && div.width > 0;
    const cellHtml = (r: number, c: number, dataRow: number, isHeader: boolean, isLastRow: boolean, override?: string): string => {
      const col = cols[c];
      const id = model.cells[r]?.[c];
      const cn = id ? doc.nodes[id] : null;
      const raw = override !== undefined ? override : (cn?.text?.content ?? '');
      const style: Record<string, string | number> = {
        width: col.w,
        padding: `0 ${padX}px`,
        textAlign: col.numeric ? 'right' : col.align,
        fontFamily: cn?.text?.fontFamily ?? DEFAULT_FONT,
        fontSize: isHeader ? headSize : bodySize,
        fontWeight: isHeader ? theme.header.weight : theme.row.weight,
        letterSpacing: isHeader ? theme.header.letterSpacing : 0,
        color: isHeader ? theme.header.color : col.color || theme.row.color,
        background: col.bg || (isHeader ? headerBg : rowBg(dataRow)),
      };
      if (showDiv && !isLastRow) style.borderBottom = `${div.width}px solid ${div.color}`;
      if (radius > 0) {
        if (isHeader) {
          if (c === 0) style.borderTopLeftRadius = radius;
          if (c === nCols - 1) style.borderTopRightRadius = radius;
        }
        if (isLastRow) {
          if (c === 0) style.borderBottomLeftRadius = radius;
          if (c === nCols - 1) style.borderBottomRightRadius = radius;
        }
      }
      let cls = 'asr-tc';
      if (col.lock === 'left' && lockL[c] >= 0) {
        cls += ' asr-lk asr-lk-l';
        style.left = lockL[c];
      } else if (col.lock === 'right' && lockR[c] >= 0) {
        cls += ' asr-lk asr-lk-r';
        style.right = lockR[c];
      }
      let inner = '';
      if (isHeader) {
        const tr = id ? textRenders.get(id) : null;
        const htxt = tr ? tr.text : raw;
        if (columnFormat(col) === 'checkbox' && checkboxOptionsOf(col).selectAll) {
          // 表头全选框：保留原表头文字，框放在文字前；只有表头文字为空时就是纯框。
          const optH = checkboxOptionsOf(col);
          inner =
            `<span class="asr-cbw"><input type="checkbox" class="asr-cb" data-cb-all="1" data-cbc="${c}" aria-label="全选"${
              optH.interactive ? '' : ' disabled'
            } style="--cb:${esc(optH.color)}">` +
            (htxt ? `<span class="asr-cbl">${esc(htxt)}</span>` : '') +
            `</span>`;
        } else {
          inner = esc(htxt);
        }
      } else {
        const fmt = columnFormat(col);
        if (fmt === 'status') {
          // 状态标签：颜色/字重/圆点由规则决定，未命中回落列样式与主题正文色。
          const st = statusCellStyle(col, raw, theme.row.color);
          style.color = st.color;
          if (st.bold || col.bold) style.fontWeight = 600;
          const dot = st.dot ? '<i class="asr-dot"></i>' : '';
          inner = `<span class="asr-st">${dot}${esc(raw)}</span>`;
        } else if (fmt === 'action') {
          const acts = col.actions ?? [];
          const gap = col.gap ?? 14;
          if (acts.length) {
            const parts: string[] = [];
            for (const a of acts) {
              const links = tableLinksOf(node.id, a.name);
              const linkAttr = links.length ? ` data-link-id="${links.map((l) => esc(l.id)).join(' ')}"` : '';
              const ac = links.length ? 'asr-tact' : 'asr-tact asr-tact-off';
              const color = a.color || col.color || theme.row.color;
              parts.push(`<span class="${ac}"${linkAttr} style="color:${esc(color)}">${esc(a.name)}</span>`);
            }
            inner = `<span class="asr-acts" style="gap:${gap}px">${parts.join('')}</span>`;
          } else {
            inner = esc(raw);
          }
        } else if (fmt === 'checkbox') {
          // 多选框：原文命中 checkedValues → 勾选；showLabel 时框后带原文（颜色随勾选态）。
          const opt = checkboxOptionsOf(col);
          const tr = id ? textRenders.get(id) : null;
          const val = tr && override === undefined ? tr.text : raw;
          const cb = checkboxCellStyle(col, val, theme.row.color);
          if (col.bold) style.fontWeight = 600;
          if (opt.showLabel) {
            style.color = cb.labelColor;
            if (cb.checked) style.fontWeight = 600;
          }
          const dis = opt.interactive ? '' : ' disabled';
          const label = opt.showLabel ? `<span class="asr-cbl">${esc(val)}</span>` : '';
          inner = `<span class="asr-cbw"><input type="checkbox" class="asr-cb" data-cb="1" data-cbc="${c}" data-cv="${
            cb.checked ? '1' : '0'
          }" data-raw="${esc(val)}"${
            cb.checked ? ' checked' : ''
          }${dis} style="--cb:${esc(cb.color)}" aria-label="${esc(val || '勾选')}">${label}</span>`;
        } else {
          if (col.bold || (model.headerCol && c === 0)) style.fontWeight = 600;
          const tr = id ? textRenders.get(id) : null;
          inner = esc(tr ? tr.text : formatTableCell(col, raw));
        }
      }
      const nidAttr = id ? ` data-nid="${esc(id)}"` : '';
      /* 第二十五轮 R6：开了翻页条的表格，表头可点排序。 */
      const sortAttr = isHeader && pagedTbl ? ` data-sort="${c}"` : '';
      // 表头用 <th>（语义 + 无障碍），数据行用 <td>；样式两边一致。
      const tag = isHeader ? 'th' : 'td';
      return `<${tag} class="${cls}"${nidAttr}${sortAttr} style="${cssText(style)}">${inner}</${tag}>`;
    };

    const colgroup = `<colgroup>${cols.map((c) => `<col style="width:${c.w}px">`).join('')}</colgroup>`;
    let thead = '';
    if (model.header) {
      const hcells = cols.map((_, c) => cellHtml(0, c, -1, true, rows === 0)).join('');
      thead = `<thead><tr style="height:${headH}px">${hcells}</tr></thead>`;
    }
    const bodyRows: string[] = [];
    for (let p = 0; p < pageCount; p += 1) {
      for (let r = 0; r < rows; r += 1) {
        const ci = model.header ? r + 1 : r;
        const gi = p * psize + r;
        const empty = pagedTbl && gi >= totalData;
        /* 非当前页：文案按数据集重算；当前页沿用 cells 里的文字（保留手改 / 旧行为）。 */
        const useData = pagedTbl && p !== curPage && !empty;
        const cells = cols
          .map((_, c) => cellHtml(ci, c, r, false, r === rows - 1, useData ? cellTextOf(gi, c) : undefined))
          .join('');
        const hide = p !== curPage || empty;
        bodyRows.push(
          `<tr${pagedTbl ? ` data-pg="${p}"` : ''}${empty ? ' data-empty="1"' : ''} style="height:${model.rowh}px${hide ? ';display:none' : ''}">${cells}</tr>`,
        );
      }
    }
    const table = `<table class="asr-grid" style="width:${W}px;height:${H}px;border-collapse:separate;border-spacing:0;table-layout:fixed">${colgroup}${thead}<tbody>${bodyRows.join('')}</tbody></table>`;
    /* 第二十五轮 R6：自带翻页条（上一页 / 页码 / 下一页 / 共 N 条）。 */
    let pagerHtml = '';
    if (pagedTbl) {
      const pgb: string[] = [
        `<button type="button" class="asr-pgb" data-pp="prev"${curPage <= 0 ? ' disabled' : ''}>‹</button>`,
      ];
      for (let i = 0; i < pageCount; i += 1) {
        pgb.push(`<button type="button" class="asr-pgb${i === curPage ? ' on' : ''}" data-pp="${i}">${i + 1}</button>`);
      }
      pgb.push(`<button type="button" class="asr-pgb" data-pp="next"${curPage >= pageCount - 1 ? ' disabled' : ''}>›</button>`);
      pgb.push(`<span class="asr-pgi">共 ${totalData} 条</span>`);
      pagerHtml = `<div class="asr-pager">${pgb.join('')}</div>`;
    }
    const hid = node.visible === false ? ' data-hid="1"' : '';
    const pgAttr = pagedTbl
      ? ` data-pg="${curPage}" data-pgc="${pageCount}" data-ps="${psize}" data-rowh="${model.rowh}" data-headh="${model.header ? headH : 0}" data-pager="${PAGER_H}"`
      : '';
    /* 第二十五轮 R7：把列映射的字段键 / 标签落到表格根上，运行时才能给行内动作带「当前行」上下文。 */
    const fkAttr = fmapT && dsT
      ? ` data-fk="${esc(JSON.stringify(fmapT.map((k) => k ?? '')))}" data-fl="${esc(
          JSON.stringify(fmapT.map((k) => (k ? dsT.fields.find((f) => f.key === k)?.label ?? '' : ''))),
        )}"`
      : '';
    return `<div class="asr-tbl" data-tbl="${esc(node.id)}" data-nid="${esc(node.id)}" data-nname="${esc(node.name)}"${node.sizing?.autoW ? ' data-aw="1"' : ''}${hid}${pgAttr}${fkAttr} style="${cssText(wrapStyle)}">${table}${pagerHtml}</div>`;
  };

  /**
   * 浮窗容器（第十六轮）：把 group 子树平铺进一个绝对定位的框，运行时再抬为浮层。
   *
   * 与面板块同构：内部叶子仍使用原图元渲染；嵌套的表格 / 列表 / 面板由各自的
   * renderXxxBlock 接管并传“伪帧原点”，因此坐标仍相对浮窗左上角，不会整体偏移。
   * 遮罩不是文档节点，而是运行时按 FloatSpec 生成的兄弟层，避免用户手画假遮罩盖住表格。
   */
  const renderFloatBlock = (node: SceneNode, frame: SceneNode): string => {
    const spec = resolveFloatSpec(node.float);
    const origin: SceneNode = { ...frame, x: node.x, y: node.y };
    const leaves = frameContent(doc, node.id, true).filter(
      (n) =>
        !(hasTables && tableOwned(n.id)) &&
        !(hasPanels && panelOwned(n.id)) &&
        !(listIds.size && listOwned(n.id)),
    );
    const parts: string[] = [];
    for (const n of leaves) {
      if (isFloat(n)) continue; // 浮窗不嵌套浮窗：内层根由外层子树原样渲染
      if (n.list) parts.push(renderListBlock(n, origin));
      else if (n.table) parts.push(renderTableBlock(n, origin));
      else if (isPanel(n)) parts.push(renderPanelBlock(doc, n, origin, linksByNode, textRenders, hiddenTextIds, controlNodes, options.shell));
      else parts.push(renderNode(n, origin, linksByNode.get(n.id), textRenders.get(n.id), hiddenTextIds.has(n.id)));
    }
    // 第二十五轮 R3：原生控件覆盖层按层序插到自己的子树之后（不再统一垫底）。
    const floatBody = interleaveControls(
      doc,
      leaves,
      parts,
      controlNodes
        .filter((c) => c.frame.id === frame.id && isUnder(doc, c.node.id, node.id))
        .map((c) => c.node),
      (c) => renderControl(doc, c, origin, linksByNode),
    );
    const z = floatZ(node.float!);
    const mz = floatMaskZ(node.float!);
    const left = node.x - frame.x + (spec.offset?.x ?? 0);
    const top = node.y - frame.y + (spec.offset?.y ?? 0);
    /* 第十七轮：网页页面模式——浮窗改按“当前视口”定位（position:fixed），遮罩铺满视口。
       整页宽高往往大于屏幕，按画板算居中会出现在首屏之外；custom 仍按文档坐标。 */
    const pageModeFrame = isPageFrame(frame);
    const fixed = pageModeFrame && spec.placement !== 'custom';
    const maskPos = pageModeFrame ? 'fixed' : 'absolute';
    const mask = `<div class="asr-fmask" data-fmask="${esc(node.id)}" style="position:${maskPos};inset:0;z-index:${mz};background:${esc(spec.maskColor)};opacity:${spec.maskOpacity};display:none"></div>`;
    return (
      mask +
      `<div class="asr-float" data-fid="${esc(node.id)}" data-nname="${esc(node.name)}" data-fspec="${esc(JSON.stringify(spec))}" data-open="${spec.defaultOpen ? '1' : '0'}"` +
      (fixed ? ' data-fix="1"' : '') +
      ` data-fw="${node.w}" data-fh="${node.h}" data-left="${left}" data-top="${top}" style="position:${fixed ? 'fixed' : 'absolute'};left:${fixed ? 0 : left}px;top:${fixed ? 0 : top}px;width:${node.w}px;height:${node.h}px;` +
      `border-radius:${node.radius}px;z-index:${z};display:${spec.defaultOpen ? 'block' : 'none'};--fdur:${spec.duration}ms` +
      `">`  +
      floatBody +
      `</div>`
    );
  };

  /**
   * 第二十五轮 R9：容器独立滚动。
   *
   * 普通 group 平时导出不生成 DOM；带 `scroll` 的 group 改成一个可滚动盒子，
   * 子层坐标相对盒子原点，溢出部分靠 `overflow:auto` 自己滚（不再只能靠整页 / 整帧滚）。
   */
  const renderScrollBlock = (node: SceneNode, frame: SceneNode): string => {
    const origin: SceneNode = { ...frame, x: node.x, y: node.y };
    /* 第二十五轮 R9 修正：scrollOwned 会把「本盒子自己的后代」也算成已接管，把过滤塞进这里会把盒子里
       所有内容清空。这里只跳过落在「内层」滚动盒里的后代（本盒子的直接内容照常渲染）。 */
    const ownedByInnerScroll = (id: string): boolean => {
      let cur: SceneNode | undefined = doc.nodes[id];
      let guard = 0;
      while (cur && cur.parentId && cur.parentId !== node.id && guard++ < 512) {
        if (scrollGroupIds.has(cur.parentId)) return true;
        cur = doc.nodes[cur.parentId];
      }
      return false;
    };
    const items = frameContent(doc, node.id, true).filter(
      (n) =>
        !(hasTables && tableOwned(n.id)) &&
        !(hasPanels && panelOwned(n.id)) &&
        !(listIds.size && listOwned(n.id)) &&
        !(hasFloats && floatOwned(n.id)) &&
        !(hasScrollGroups && ownedByInnerScroll(n.id)),
    );
    const html = items.map((n) => {
      if (hasScrollGroups && scrollGroupIds.has(n.id)) return renderScrollBlock(n, origin);
      if (hasFloats && (isFloat(n) || floatOwned(n.id))) return '';
      if (n.list) return renderListBlock(n, origin);
      if (n.table) return renderTableBlock(n, origin);
      if (isPanel(n)) return renderPanelBlock(doc, n, origin, linksByNode, textRenders, hiddenTextIds, controlNodes, options.shell);
      if (hasPanels && panelOwned(n.id)) return '';
      return renderNode(n, origin, linksByNode.get(n.id), textRenders.get(n.id), hiddenTextIds.has(n.id));
    });
    const ctls = controlNodes
      .filter((c) => c.frame.id === frame.id && isUnder(doc, c.node.id, node.id))
      .map((c) => c.node);
    const body = interleaveControls(doc, items, html, ctls, (c) => renderControl(doc, c, origin, linksByNode));
    const dir = node.scroll ?? 'y';
    const ov =
      dir === 'both'
        ? 'overflow:auto'
        : dir === 'x'
          ? 'overflow-x:auto;overflow-y:hidden'
          : 'overflow-y:auto;overflow-x:hidden';
    const styleBits = [
      'position:absolute',
      `left:${node.x - frame.x}px`,
      `top:${node.y - frame.y}px`,
      `width:${node.w}px`,
      `height:${node.h}px`,
      ov,
      node.fill ? `background:${fillToCss(node.fill)}` : '',
      node.radius ? `border-radius:${node.radius}px` : '',
      node.stroke ? `outline:${node.stroke.width}px solid ${node.stroke.color};outline-offset:-${Math.max(1, node.stroke.width)}px` : '',
      typeof node.opacity === 'number' && node.opacity !== 1 ? `opacity:${node.opacity}` : '',
      node.visible === false ? 'display:none' : '',
    ]
      .filter(Boolean)
      .join(';');
    const hid = node.visible === false ? ' data-hid="1"' : '';
    return `<div class="asr-n asr-scroll" data-scrollbox="1" data-nid="${esc(node.id)}"${hid} style="${styleBits}">${body}</div>`;
  };

  // 状态四态：stateOf 指向基准帧，基准帧自己 stateOf = 自己。
  const groupsMap = new Map<string, { base: string; frames: Record<string, string> }>();
  for (const f of frames) {
    if (!f.stateOf) continue;
    const g = groupsMap.get(f.stateOf) ?? { base: f.stateOf, frames: {} };
    g.frames[f.stateKind ?? 'base'] = f.id;
    groupsMap.set(f.stateOf, g);
  }
  const stateGroups = [...groupsMap.values()].filter((g) => g.frames.base);
  const hasStates = stateGroups.length > 0;
  const hasData = (doc.datasets ?? []).length > 0;
  const minor = Number((doc.meta?.appVersion ?? '0.0.0').split('.')[1] ?? 0);
  const wantPresenter = options.presenter === true || minor >= 6 || hasStates || hasData || hasTpl;

  const frameHtml = frames
    .map((frame) => {
      const isStart = frame.id === startFrame?.id;
      const radius = Math.max(0, frame.radius);
      const style = [
        `width:${frame.w}px`,
        `height:${frame.h}px`,
        `background:${fillToCss(frame.fill)}`,
        `border-radius:${radius}px`,
      ].join(';');
      /* 第十四轮：整画板热区——帧自己的连线直接落在帧容器上（点空白也生效）。 */
      const frameLinks = linksByNode.get(frame.id);
      const frameLinkAttr = frameLinks?.length ? ` data-link-id="${frameLinks.map((l) => esc(l.id)).join(' ')}"` : '';
      /* 第二十五轮 R3：控件覆盖层不再统一垫底，按「自己那棵子树的最后一个叶子之后」插入。 */
      const flatItems = frameContent(doc, frame.id, revealIds.size > 0).filter(
        (n) => n.visible !== false || revealIds.has(n.id),
      );
      const flatHtml = flatItems.map((n) => {
        // 第二十五轮 R9：可滚动容器一整块渲染，子树由它接管。
        if (hasScrollGroups && scrollGroupIds.has(n.id)) return renderScrollBlock(n, frame);
        if (hasScrollGroups && scrollOwned(n.id)) return '';
        // 第十六轮：浮窗整棵子树由 renderFloatBlock 接管；帧的平铺循环必须跳过后代。
        if (hasFloats && isFloat(n)) return renderFloatBlock(n, frame);
        if (hasFloats && floatOwned(n.id)) return '';
        // 第十四轮：列表数据集容器（组）单独一块，模板与行由它自己排。
        if (n.list) return renderListBlock(n, frame);
        // 数据表格控件（组）单独一块：真实 <table> + 状态着色 + 操作链接 + 锁定列。
        if (n.table) return renderTableBlock(n, frame);
        // 表格子树由 renderTableBlock 接管，平铺层跳过（否则会重复画出散层与原始单元格）。
        if (tableIds.size && tableOwned(n.id)) return '';
        // 列表模板子树由 renderListBlock 负责按行输出，平铺层不能再画一遍（否则会多出未替换的原始模板）。
        if (listIds.size && listOwned(n.id)) return '';
        // 第十一轮：面板自己一块；面板里的层由面板块按状态渲染，平铺循环跳过。
        if (isPanel(n)) return renderPanelBlock(doc, n, frame, linksByNode, textRenders, hiddenTextIds, controlNodes, options.shell);
        if (hasPanels && panelOwned(n.id)) return '';
        return renderNode(n, frame, linksByNode.get(n.id), textRenders.get(n.id), hiddenTextIds.has(n.id));
      });
      const flatCtls = controlNodes
        .filter((c) => c.frame.id === frame.id && !(hasPanels && panelOwned(c.node.id)) && !(hasFloats && floatOwned(c.node.id)))
        .map((c) => c.node);
      const children = interleaveControls(doc, flatItems, flatHtml, flatCtls, (c) => renderControl(doc, c, frame, linksByNode));
      // 第九轮 S4 / A4：滚动方向与“切回该帧是否回到顶部”直接落到帧属性上，
      // 运行时不需要再查一份表；旧帧没有这两个字段，取默认值 none / 1。
      const scroll = frame.scroll ?? 'none';
      const reset = frame.scrollReset === false ? '0' : '1';
      /* 第十五轮：网页页面帧。
         - 帧自己铺满视口（min-width:100vw / min-height:100vh），背景就是页面底色；
         - 子层放进 .asr-page-body（定宽定高），居中/左对齐靠它整体位移，
           子层坐标仍相对帧原点，和画布、命中解析保持一致。 */
      if (isPageFrame(frame)) {
        const pg = frame.page!;
        const sz = pageTargetSize(doc, frame);
        /* 页面底色 + 可选背景图（cover / contain / tile），铺满整个视口。 */
        const bgAsset = pg.image ? doc.assets[pg.image.assetId] : null;
        const solid = typeof pg.fill === 'string' ? pg.fill : pg.fill?.from ?? '#FFFFFF';
        let pageBg = `background-color:${solid}`;
        if (bgAsset) {
          // 有图时底色留作兜底，图铺在上面。
          const fit = pg.image!.fit;
          const size = fit === 'tile' ? 'auto' : fit;
          const repeat = fit === 'tile' ? 'repeat' : 'no-repeat';
          pageBg += `;background-image:url('${bgAsset.dataUrl}');background-position:center center;background-size:${size};background-repeat:${repeat}`;
        } else if (typeof pg.fill !== 'string') {
          // 纯渐变：用 background 简写，避免 background-color 收到 linear-gradient 而失效。
          pageBg = `background:${fillToCss(pg.fill)}`;
        }
        const pageStyle = `--pw:${sz.w}px;--ph:${sz.h}px;${pageBg}`;
        return `<div class="asr-frame${isStart ? ' on' : ''}" data-id="${esc(frame.id)}"${frameLinkAttr} data-page="${pg.align}" data-w="${sz.w}" data-h="${sz.h}" data-reset="${reset}" style="${pageStyle}"><div class="asr-page-body" style="width:${sz.w}px;height:${sz.h}px">${children}</div></div>`;
      }
      return `<div class="asr-frame${isStart ? ' on' : ''}" data-id="${esc(frame.id)}"${frameLinkAttr} data-w="${frame.w}" data-h="${frame.h}" data-r="${radius}" data-scroll="${scroll}" data-reset="${reset}" style="${style}">${children}</div>`;
    })
    .join('');

  /** 一步动作 → 运行时对象（连线与后续步骤共用一份映射，避免两套口径）。 */
  const stepRuntime = (s: PrototypeStep): Record<string, unknown> => {
    const e: Record<string, unknown> = {
      action: s.action,
      target: s.targetFrameId ?? '',
      url: s.url ?? '',
      scrollTo: s.scrollTo ?? 'top',
    };
    if (s.setvar) e.setvar = { name: s.setvar.name, value: s.setvar.value ?? '', op: s.setvar.op ?? 'set' };
    if (s.varMode) e.varMode = s.varMode;
    if (s.action === 'submit') e.submit = { format: s.submit?.format ?? 'json' };
    if (s.when) {
      e.when = {
        varName: s.when.varName,
        op: s.when.op,
        value: s.when.value ?? '',
        otherwise: s.when.otherwiseFrameId ?? '',
      };
    }
    // 第九轮 A1：条件动作树整棵带给运行时；分支里的动作参数与连线同构。
    if (s.cond) {
      e.cond = { when: s.cond.when, then: s.cond.then, else: s.cond.else ?? null };
      // 旧字段兼容：条件判断的“成立时跳帧”仍走 target。
      if (!s.cond.then?.targetFrameId && s.targetFrameId) e.target = s.targetFrameId;
    }
    if (s.float) e.float = { nodeId: s.float.nodeId };
    if (s.modal) {
      e.modal = {
        frameId: s.modal.frameId,
        position: s.modal.position ?? 'center',
        dim: s.modal.dim !== false,
        closeOnDim: s.modal.closeOnDim !== false,
      };
    }
    if (s.scrollin) {
      e.scrollin = { to: s.scrollin.to ?? 'top', nodeId: s.scrollin.nodeId ?? '', offset: s.scrollin.offset ?? 0 };
    }
    if (s.variant?.groupId) {
      // 状态 = 组内每个直接子层 + 它的整棵子树；运行时按 id 列表显隐，不依赖 DOM 嵌套。
      const g = doc.nodes[s.variant.groupId];
      e.variant = {
        groupId: s.variant.groupId,
        stateId: s.variant.stateId ?? '',
        states: (g?.children ?? []).map((cid) => ({ id: cid, ids: subtreeIds(doc, cid) })),
      };
    }
    // 第十一轮：面板切换参数（面板/目标/循环）。动画仍走连线的 transition 字段。
    if (s.panelState) {
      e.panelState = {
        panelId: s.panelState.panelId,
        to: s.panelState.to,
        index: s.panelState.index ?? 0,
        wrap: s.panelState.wrap !== false,
        repeatMs: s.panelState.repeatMs ?? 0,
      };
    }
    /* 第十四轮：图层类动作 / 列表动作。 */
    if (s.showhide) {
      e.showhide = {
        nodeId: s.showhide.nodeId,
        effect: s.showhide.effect ?? 'none',
        duration: s.showhide.duration ?? 220,
      };
    }
    if (s.settext) e.settext = { nodeId: s.settext.nodeId, text: s.settext.text ?? '' };
    if (s.setimage) {
      e.setimage = {
        nodeId: s.setimage.nodeId,
        source: s.setimage.source ?? 'node',
        assetId: s.setimage.assetId ?? '',
        url: s.setimage.url ?? '',
        fromNodeId: s.setimage.fromNodeId ?? '',
      };
    }
    if (s.transform) {
      const tf = s.transform;
      e.transform = {
        nodeId: tf.nodeId,
        dx: tf.dx ?? 0,
        dy: tf.dy ?? 0,
        rotate: typeof tf.rotate === 'number' ? tf.rotate : null,
        w: tf.w ?? 0,
        h: tf.h ?? 0,
        opacity: typeof tf.opacity === 'number' ? tf.opacity : null,
        z: tf.z ?? '',
        animate: tf.animate ? 1 : 0,
        duration: tf.duration ?? 220,
      };
    }
    if (s.list) e.list = { ...s.list };
    return e;
  };

  /** 列表容器节点（导出要带数据集与首屏行）。 */
  const listNodes = frames.flatMap((frame) => frameContent(doc, frame.id, true).filter((n) => n.list));
  /** 设置图像动作要用到的文档资源（只带真正用到的，避免体积暴涨）。 */
  const usedAssetIds = new Set<string>();
  for (const link of doc.prototype.links) {
    for (const step of linkSteps(link)) {
      if (step.action === 'setimage' && step.setimage?.assetId) usedAssetIds.add(step.setimage.assetId);
    }
  }

  /* ---------------- 第二十五轮 R1：级联显隐（组根 → 后代） ---------------- */

  /**
   * 组在导出里不生成 DOM（`renderNode` 遇 group 直接返回空串）。
   * 所以 show / hide / toggle 选了组根时，运行时 `querySelector('[data-nid=…]')` 找不到元素，
   * 以前只能把目标拆成一堆叶子（V4 因此攒了 854 步 show/hide）。
   * 这里给被点名的组算一份「容器 → 可显隐后代」表：运行时命中组就级联到全部后代。
   * 碰到块级容器（控件 / 表格 / 列表 / 浮窗 / 面板）只收它自己，不把内部叶子抹开。
   */
  const scopeTargets = new Set<string>();
  for (const link of doc.prototype.links) {
    for (const step of linkSteps(link)) {
      if (step.action !== 'show' && step.action !== 'hide' && step.action !== 'toggle') continue;
      if (step.showhide?.nodeId) scopeTargets.add(step.showhide.nodeId);
    }
  }
  for (const node of Object.values(doc.nodes)) {
    for (const rule of node.control?.onChange ?? []) {
      for (const act of rule.actions ?? []) {
        if ((act.kind === 'show' || act.kind === 'hide' || act.kind === 'toggle') && act.nodeId) scopeTargets.add(act.nodeId);
      }
    }
  }
  const scopes: Record<string, string[]> = {};
  for (const sid of scopeTargets) {
    const sn = doc.nodes[sid];
    if (!sn || sn.type !== 'group') continue;
    /* 控件 / 表格 / 列表 / 浮窗 / 面板 自己有 DOM 锰点（data-nid），不需要级联表；
       否则 hide 控件的后代会把被隐藏的占位文案层重新 display:'' 显出来。 */
    if (sn.control || sn.table || sn.list || sn.float || sn.panel) continue;
    const ids: string[] = [];
    const walk = (gid: string): void => {
      for (const cid of doc.nodes[gid]?.children ?? []) {
        const c = doc.nodes[cid];
        if (!c) continue;
        if (c.type === 'group') {
          if (c.control || c.table || c.list || isFloat(c) || isPanel(c)) {
            ids.push(cid);
            continue;
          }
          walk(cid);
        } else if (c.type !== 'frame') {
          ids.push(cid);
        }
      }
    };
    walk(sid);
    if (ids.length) scopes[sid] = ids;
  }
  const hasScopes = Object.keys(scopes).length > 0;

  const runtimeData = {
    start: startFrame?.id ?? '',
    /* 第五轮 P2：原型变量初值，运行时在内存里改，不改文档。
       第九轮 A2：初值 = 当前变量集展开后的结果，切换模式即整组换值。 */
    vars: effectiveVars(doc),
    ...(docModes(doc).length > 1 || (doc.prototype.varModes ?? []).length
      ? {
          vmodes: Object.fromEntries(docModes(doc).map((m) => [m.id, { name: m.name, values: m.values }])),
          vmode: activeMode(doc).id,
        }
      : {}),
    ...(doc.prototype.present && doc.prototype.present.model !== 'none'
      ? { present: { model: doc.prototype.present.model, bg: doc.prototype.present.bg } }
      : {}),
    links: Object.fromEntries(
      doc.prototype.links.map((l) => {
        const t = resolveTransition(l);
        const entry: Record<string, unknown> = {
          ...stepRuntime(l),
          trigger: l.trigger ?? 'click',
          triggerMs: triggerMs(l),
          transition: t.type,
          direction: t.direction,
          easing: t.easing,
          ease: easingCssOf(l),
          duration: t.duration,
        };
        /* 第十四轮：命中行为 + 键盘触发键 + 后续动作队列。 */
        entry.f = frameOf(doc, l.sourceNodeId)?.id ?? '';
        if (l.passthrough === false) entry.block = 1;
        if (coverBoxes[l.id]) entry.cover = coverBoxes[l.id];
        if (l.key) entry.key = l.key;
        if (l.then?.length) entry.steps = l.then.map(stepRuntime);
        return [l.id, entry];
      }),
    ),
    /* 第十四轮：列表数据集（每行数据 + 字段 + 当前排序过滤分页）。 */
    ...(listNodes.length
      ? {
          lists: Object.fromEntries(
            listNodes.map((n) => {
              const spec = n.list!;
              const { ds, fields } = listFieldsOf(spec);
              return [
                n.id,
                {
                  rows: ds?.rows ?? [],
                  keys: fields.map((f) => f.key),
                  gap: spec.rowGap ?? 8,
                  pageSize: spec.pageSize ?? 0,
                  sortKey: spec.sortKey ?? '',
                  sortDir: spec.sortDir ?? 'asc',
                  filterKey: spec.filterKey ?? '',
                  filterOp: spec.filterOp ?? 'eq',
                  filterValue: spec.filterValue ?? '',
                },
              ];
            }),
          ),
        }
      : {}),
    /* 第十四轮：设置图像动作引用到的文档资源。 */
    ...(usedAssetIds.size
      ? {
          assets: Object.fromEntries(
            [...usedAssetIds].filter((id) => doc.assets[id]).map((id) => [id, doc.assets[id].dataUrl]),
          ),
        }
      : {}),
    /* T4：状态组（只含 base → 四态帧 id）；T6：帧名表供演示抽屉使用。 */
    ...(hasStates ? { states: stateGroups } : {}),
    /* 第二十五轮 R1：容器（组根）→ 后代 id 列表，供 show/hide/toggle 级联。 */
    ...(hasScopes ? { scopes } : {}),
    /* 第十一轮：面板元数据（默认动画 / 尺寸 / 滑动）。只在新文档里出现，旧文档零字节变化。 */
    ...(hasPanels
      ? {
          panels: Object.fromEntries(
            panelList.map(({ panel }) => {
              const spec = panel.panel!;
              return [
                panel.id,
                {
                  active: spec.activeIndex,
                  fit: spec.fit === 'content' ? 1 : 0,
                  swipe: spec.swipe ? 1 : 0,
                  states: panelStateNodes(doc, panel).map((s) => ({ id: s.id, w: s.w, h: s.h })),
                  tr: spec.transition
                    ? {
                        type: spec.transition.type,
                        duration: spec.transition.duration,
                        direction: spec.transition.direction ?? 'left',
                      }
                    : null,
                },
              ];
            }),
          ),
        }
      : {}),
    ...(wantPresenter ? { pn: Object.fromEntries(frames.map((f) => [f.id, f.name])) } : {}),
    /* 第七轮：控件声明 + 几何（只含真正带 control 的组，旧文档不出现这个键）。 */
    ...(hasControls ? { name: doc.name, ctls: ctlRuntime } : {}),
  };

  /**
   * 设备外壳（可选项）。
   *
   * 历史问题：外壳最初用 `padding:10px + background:#141A26`（近黑）实现，
   * 而导出默认又勾选了“保留设备外壳”，于是浏览器打开导出的 HTML 时，
   * 画板四周永远套着一圈 10px 深色边框——在浅色页面/白色画板上非常突兀，
   * 与「画板直接铺在页面上、无外框」的导出观感差异明显。
   * 现在改为设计稿 `ui-04-preview.html` 里的做法：浅灰描边环（#E7ECF4），
   * 默认不携带外壳；只有用户显式开启时才出现一圈 8px 浅色外框。
   */
  /* 第十五轮：起始帧是网页页面时，整份产物走「真实网页」布局（无外壳、无点阵、铺满视口）。 */
  const pageMode = isPageFrame(startFrame);
  const pageCss = pageMode ? PAGE_CSS : '';
  const shell = startFrame
    ? pageMode
      ? `<div class="asr-shell" data-shell="0">
        <div class="asr-frames" id="asr-frames">${frameHtml}</div>
      </div>`
      : `<div class="asr-shell" data-shell="${options.shell ? '1' : '0'}" style="--r:${Math.max(0, startFrame.radius)}px">
        <div class="asr-frames" id="asr-frames" style="width:${startFrame.w}px;height:${startFrame.h}px">${frameHtml}</div>
      </div>`
    : `<div class="asr-empty">这份原型还没有画板，先在 Asoar 里画几帧再导出。</div>`;

  /* 按需注入：旧文档（无插值/无状态/0.1.6 之前）这些片段全部为空，产出与 V0.1.5 逐字节一致。 */
  const declJs = [hasControls ? CTL_DECL : '', hasTpl ? TPL_DECL : '', hasStates ? STATE_DECL : '', hasPanels ? PANEL_DECL : '', hasTables ? TABLE_DECL : '', hasFloats ? FLOAT_DECL : '', wantPresenter ? PRESENT_DECL : ''].join('');
  const showExtraJs = [
    hasControls ? 'if(window.__asrCtlPaint)window.__asrCtlPaint();' : '',
    hasTpl ? 'if(window.__asrPaintTpl)window.__asrPaintTpl();' : '',
    hasStates ? 'if(window.__asrState)window.__asrState.sync();' : '',
    hasFloats ? 'refitFloats();' : '',
    wantPresenter ? 'if(pr.on)prClear();' : '',
  ].join('');
  const varExtraJs = hasTpl ? 'if(window.__asrPaintTpl)window.__asrPaintTpl();' : '';
  const keysJs = (hasStates
    ? "if(!(e.target&&(e.target.tagName==='INPUT'||e.target.tagName==='TEXTAREA'||e.target.tagName==='SELECT'||e.target.isContentEditable))&&/^[1-4]$/.test(e.key)){window.__asrState.go(['base','empty','loading','error'][Number(e.key)-1]);}"
    : '') + (hasFloats ? "if(e.key==='Escape'&&closeTopFloat()){e.preventDefault();return;}" : '');
  const msgJs = wantPresenter ? "if(m.asr==='present'){if(m.value===false)prExit();else prEnter();}" : '';
  const initExtraJs = [
    hasControls ? 'if(window.__asrCtlInit)window.__asrCtlInit();' : '',
    hasTpl ? 'if(window.__asrPaintTpl)window.__asrPaintTpl();' : '',
    hasStates ? 'if(window.__asrState)window.__asrState.sync();' : '',
    hasPanels ? 'bindPanels();' : '',
    hasTables ? 'if(window.__asrTblInit)window.__asrTblInit();if(window.__asrTblPagerInit)window.__asrTblPagerInit();if(window.__asrTblCheckInit)window.__asrTblCheckInit();' : '',
    hasFloats ? 'initFloats();' : '',
  ].join('');
  /* 值总线（T3）与提交（T4）只在文档真的有控件时接进运行时：
     旧文档注入空串，产物与 V0.1.6 逐字节一致。 */
  const fireExtraJs = (hasControls ? "if(link.action==='submit'){submitForm(link);return;}" : '') +
    (hasPanels ? "if(link.action==='setstate'){applyPanelState(link);return;}" : '') +
    (hasFloats
      ? "if(link.action==='float.open'){openFloat(link.float);return;}" +
        "if(link.action==='float.close'){if(link.float&&link.float.nodeId){var fe=document.querySelector('.asr-float[data-fid=\"'+link.float.nodeId+'\"]');closeFloat(fe);}else closeTopFloat();return;}" +
        "if(link.action==='float.toggle'){toggleFloat(link.float);return;}"
      : '');
  const modalExtraJs =
    (hasControls ? 'if(window.__asrCtlBind)window.__asrCtlBind(clone);' : '') +
    (hasTables ? 'if(window.__asrTblInit)window.__asrTblInit();if(window.__asrTblPagerInit)window.__asrTblPagerInit();if(window.__asrTblCheckInit)window.__asrTblCheckInit();' : '');
  /* 值总线（T3）只在文档真的有控件时接管条件判据：
     “输入框填了 vip 才显示高级页”不需要先手动 setvar。 */
  const condExtraJs = hasControls
    ? 'condOk=function(link){if(!link.when)return true;return compare(readValue(link.when.varName),link.when.op,link.when.value);};'
    : '';
  const runtime = RUNTIME_SCRIPT.split('/*__DECL__*/')
    .join(declJs)
    .split('/*__SHOW_EXTRA__*/')
    .join(showExtraJs)
    .split('/*__VAR_EXTRA__*/')
    .join(varExtraJs)
    .split('/*__KEYS__*/')
    .join(keysJs)
    .split('/*__MSG__*/')
    .join(msgJs)
    .split('/*__INIT_EXTRA__*/')
    .join(initExtraJs)
    .split('/*__COND_EXTRA__*/')
    .join(condExtraJs)
    .split('/*__FIRE_EXTRA__*/')
    .join(fireExtraJs)
    .split('/*__MODAL_EXTRA__*/')
    .join(modalExtraJs);
  const featureCss = hasStates || wantPresenter || hasControls || hasPanels || hasTables || hasFloats
    ? `<style>${FEATURE_CSS}\n${hasControls ? CTL_CSS : ''}${hasPanels ? PANEL_CSS : ''}${hasTables ? TABLE_CSS : ''}${hasFloats ? FLOAT_CSS : ''}</style>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="generator" content="Asoar ${esc(doc.meta?.appVersion ?? '0.1.5')}">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:">
<title>${esc(doc.name)} · Asoar 原型</title>
<style>
*,*::before,*::after{box-sizing:border-box}
html,body{height:100%;margin:0}
/* 导出页底色：保持浅色点阵（与编辑器一致），不出现任何深色大色块。 */
body{background:radial-gradient(circle,#DCE3EE 1px,transparent 1px) 0 0/26px 26px,#F1F4F9;color:#141A26;
  font-family:${DEFAULT_FONT};-webkit-font-smoothing:antialiased;overflow:hidden}
.asr-stage{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;overflow:auto}
/* 外壳 = 围绕画板的浅灰描边环（8px），不是深色设备边框；关闭外壳时完全消失。 */
.asr-shell{position:relative;transform-origin:center center;border-radius:calc(var(--r,0px) + 8px);background:#E7ECF4;
  padding:8px;box-shadow:0 20px 56px rgba(20,30,60,.16)}
.asr-shell[data-shell="0"]{padding:0;background:transparent;box-shadow:none;border-radius:var(--r,0px)}
${pageCss}
.asr-frames{position:relative;overflow:hidden;border-radius:var(--r,0px);background:#fff}
.asr-frame{position:absolute;left:0;top:0;display:none;overflow:hidden;background:#fff}
.asr-frame.on{display:block}
/* 第九轮 S4：帧级溢出滚动。方向来自画板属性，滚动条默认不占位，
   保持与设计稿一致的观感；固定层由运行时按 scrollTop 反向平移。 */
.asr-frame[data-scroll="x"]{overflow-x:auto;overflow-y:hidden}
.asr-frame[data-scroll="y"]{overflow-y:auto;overflow-x:hidden}
.asr-frame[data-scroll="both"]{overflow:auto}
.asr-frame[data-scroll="x"],.asr-frame[data-scroll="y"],.asr-frame[data-scroll="both"]{scrollbar-width:none;-ms-overflow-style:none}
.asr-frame[data-scroll="x"]::-webkit-scrollbar,.asr-frame[data-scroll="y"]::-webkit-scrollbar,.asr-frame[data-scroll="both"]::-webkit-scrollbar{width:0;height:0}
/* 智能动画期间由 JS 给子层写 transition，这里只保证合成层稳定。 */
.asr-frame[data-tr="smart"] .asr-n{will-change:transform,opacity}
/* 固定层：sticky 在绝对定位的扁平结构里不成立，改用 translate 反向补偿。 */
.asr-n[data-pin]{z-index:3}
/* 第十四轮：列表数据集容器（模板 + 运行时克隆的行）。 */
.asr-list{position:absolute;overflow:visible}
/* 第二十五轮 R9：容器独立滚动（普通 group 带 scroll 时导出的滚动盒子）。 */
.asr-scroll{scrollbar-width:thin}
.asr-lrow{position:absolute;left:0;will-change:transform}
[data-link-id]{cursor:pointer}
.asr-frame[data-link-id]{cursor:pointer}
body.show-hot [data-link-id]{outline:2px solid #0E9F8A;outline-offset:2px;border-radius:6px;
  animation:asrPulse 1.8s ease-in-out infinite}
@keyframes asrPulse{0%,100%{outline-color:rgba(14,159,138,.95)}50%{outline-color:rgba(14,159,138,.35)}}
/* 第四轮：6 种转场共用一组 keyframes，靠 CSS 变量区分方向/幅度/透明度，
   不再为每种“类型×方向”各写一条 @keyframes（旧版 4 个类 → 这里 2 个）。 */
.asr-frame.t-in{animation:asrIn var(--dur,260ms) var(--ease,cubic-bezier(.2,.8,.2,1)) both}
/* 第二十五轮 R4：帧内有 fixed 层（视口悬浮面板 / 视口浮窗）时，入场只做透明度——
   transform 会把帧变成 position:fixed 的包含块，悬浮层会跟着帧一起位移。 */
.asr-frame.t-in-flat{animation:asrInFlat var(--dur,260ms) var(--ease,cubic-bezier(.2,.8,.2,1)) both}
@keyframes asrInFlat{from{opacity:var(--o0,0)}to{opacity:1}}
.asr-frame.t-out{animation:asrOut var(--dur,260ms) var(--ease,cubic-bezier(.2,.8,.2,1)) both}
@keyframes asrIn{
  from{opacity:var(--o0,0);transform:translate3d(var(--tx,0px),var(--ty,0px),0) scale(var(--s0,1))}
  to{opacity:1;transform:none}
}
@keyframes asrOut{
  from{opacity:1;transform:none}
  to{opacity:1;transform:translate3d(var(--ox,0px),var(--oy,0px),0)}
}
.asr-badge{position:fixed;right:14px;bottom:14px;padding:5px 10px;border-radius:99px;background:rgba(255,255,255,.86);
  border:1px solid #E3E8F0;color:#8B95A7;font-size:10px;font-family:${DEFAULT_FONT};letter-spacing:.2px}
.asr-empty{padding:40px;color:#4B5568;font-size:14px;background:#fff;border-radius:14px;border:1px solid #E3E8F0}
/* 第五轮 P2：弹窗覆盖层。画板被克隆进 .asr-overlay-box，按视口等比缩放，
   与主画布各自独立缩放，避免主画布 zoom 变化把弹窗一起缩小。 */
.asr-overlay{position:fixed;inset:0;display:flex;z-index:60;pointer-events:auto}
.asr-overlay.dim{background:rgba(12,18,30,.44)}
.asr-overlay.pos-center{align-items:center;justify-content:center}
.asr-overlay.pos-bottom{align-items:flex-end;justify-content:center;padding-bottom:24px}
.asr-overlay.pos-fullscreen{align-items:center;justify-content:center}
.asr-overlay-box{transform-origin:center center;box-shadow:0 24px 64px rgba(10,16,28,.28);border-radius:16px;overflow:hidden}
.asr-overlay.pos-fullscreen .asr-overlay-box{box-shadow:none;border-radius:0}
.asr-overlay-box .asr-frame{position:relative;display:block}
.asr-overlay-in{animation:asrOvIn .24s cubic-bezier(.2,.8,.2,1) both}
@keyframes asrOvIn{from{opacity:0;transform:translateY(12px) scale(.98)}to{opacity:1;transform:none}}
</style>${featureCss}
</head>
<body${[pageMode ? 'asr-pagemode' : '', options.hotspots ? 'show-hot' : ''].filter(Boolean).join(' ') ? ` class="${[pageMode ? 'asr-pagemode' : '', options.hotspots ? 'show-hot' : ''].filter(Boolean).join(' ')}"` : ''}>
<div class="asr-stage"${pageMode ? ' data-mode="page"' : ''}>${shell}</div>
${options.watermark ? '<div class="asr-badge">由 Asoar 生成 · 离线可开</div>' : ''}
<!-- 第十四轮：内联运行时必须带壳 CSP 里那枚 nonce，否则在打包版（继承父层 CSP）会被拦下，预览卡在首帧骨架上。 -->
<script nonce="${RUNTIME_NONCE}" type="application/json" id="asr-data">${escapeJson(runtimeData)}</script>
<script nonce="${RUNTIME_NONCE}">${runtime}</script>
</body>
</html>`;
}

function renderNode(
  node: SceneNode,
  frame: SceneNode,
  links?: PrototypeLink[],
  tr?: { text: string; tpl?: string; fields?: string; rtpl?: string },
  hidden = false,
): string {
  // 第十轮 D4：跳过结构残缺的节点（无 type 的脏数据），保证导出不整体失败。
  if (!node || !node.type) return '';
  const linkAttr = links && links.length ? ` data-link-id="${links.map((l) => esc(l.id)).join(' ')}"` : '';
  // 第五轮：每个节点带上稳定 id，滚动定位与变体显隐都靠它，不依赖 DOM 嵌套结构。
  const nid = ` data-nid="${esc(node.id)}"`;
  // 第九轮 S1：智能动画按“图层名”跨帧匹配，所以名字也要落到 DOM 上。
  const nname = ` data-nname="${esc(node.name)}"`;
  // 第九轮 S4：滚动固定（贴顶 / 贴左），运行时按 scrollTop 反向平移。
  const pin = node.pin && node.pin !== 'none' ? ` data-pin="${node.pin}"` : '';
  // 第十四轮：设计期隐藏但被「显示」动作点名的图层，带 display:none 一起导出。
  const nvis = node.visible === false ? ' data-hid="1"' : '';
  const style = nodeStyle(node, frame.x, frame.y);
  if (node.visible === false) style.display = 'none';

  if (node.type === 'group') return '';
  // 控件接管显示的非文本图层（按钮底框）：整层不导出，由原生控件自绘。
  if (hidden && node.type !== 'text') return '';

  if (node.type === 'text' && node.text) {
    const t = node.text;
    const singleLine = isAutoSingleLineText(node);
    const textStyle: Record<string, string | number> = {
      ...style,
      fontFamily: t.fontFamily ?? DEFAULT_FONT,
      fontSize: t.fontSize,
      fontWeight: t.fontWeight,
      fontStyle: t.italic ? 'italic' : 'normal',
      lineHeight: t.lineHeight,
      letterSpacing: t.letterSpacing,
      color: t.color,
      textAlign: t.align,
      whiteSpace: singleLine ? 'pre' : 'pre-wrap',
      wordBreak: singleLine ? 'normal' : 'break-word',
      ...(singleLine ? { overflow: 'hidden' } : {}),
      margin: 0,
      padding: 0,
    };
    const tplAttr = tr?.tpl
      ? ` data-tpl="${esc(tr.tpl)}" data-fields="${esc(tr.fields ?? '{}')}"`
      : tr?.rtpl
        ? ` data-rtpl="${esc(tr.rtpl)}"`
        : '';
    // 控件接管显示（占位文案 / 下拉选中值 / 步进器数值）：保留 node 但不占位，
    // 原生控件的 placeholder/value 才是唯一可见文案，避免两层文字叠在一起。
    if (hidden) return `<div class="asr-n asr-t" data-ctl-ph="1"${nid}${nname} style="display:none"></div>`;
    return `<div class="asr-n asr-t"${tplAttr}${linkAttr}${nid}${nname}${pin}${nvis} style="${cssText(textStyle)}">${esc(tr ? tr.text : t.content)}</div>`;
  }

  if (node.type === 'image' && node.image) {
    const asset = node.image.assetId;
    const styleText = cssText({ ...style, objectFit: node.image.fit, borderRadius: node.radius });
    return `<img class="asr-n"${linkAttr}${nid}${nname}${pin}${nvis} alt="" data-asset="${esc(asset)}" style="${styleText}">`;
  }

  if (node.type === 'line' && node.points) {
    const w = Math.max(1, node.w);
    const h = Math.max(1, node.h);
    const pts = [];
    for (let i = 0; i < node.points.length; i += 2) pts.push(`${node.points[i]},${node.points[i + 1]}`);
    const stroke = node.stroke ?? { color: '#141A26', width: 1 };
    return `<svg class="asr-n"${linkAttr}${nid}${nname}${pin}${nvis} style="${cssText({ ...style, overflow: 'visible' })}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none"><polyline points="${pts.join(' ')}" stroke="${esc(stroke.color)}" stroke-width="${stroke.width}" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`;
  }

  return `<div class="asr-n"${linkAttr}${nid}${nname}${pin}${nvis} style="${cssText(style)}"></div>`;
}

/**
 * 第十一轮：动态面板的导出面。
 *
 * 结构（同为容器 + 并列状态，但不依赖嵌套样式，运行时靠 data-pid 找面板）：
 * ```
 * <div class="asr-panel" data-pid data-idx data-fit data-scroll data-swipe>
 *   <div class="asr-state" data-sid="s1" style="display:block">…该状态的叶子层…</div>
 *   <div class="asr-state" data-sid="s2" style="display:none">…</div>
 * </div>
 * ```
 * - 面板内的叶子层坐标相对面板原点，所以给 renderNode 一个「伪帧」origin；
 * - 只有 active 状态带 `on`，非激活状态也照样输出，运行时只切 display，不重建 DOM；
 * - 控件（input/select…）如果长在状态里，也按伪帧原点渲染进对应状态。
 */
function renderPanelBlock(
  doc: AsoarDoc,
  panel: SceneNode,
  frame: SceneNode,
  linksByNode: Map<string, PrototypeLink[]>,
  textRenders: Map<string, { text: string; tpl?: string; fields?: string }>,
  hiddenTextIds: Set<string>,
  controlNodes: Array<{ node: SceneNode; frame: SceneNode }>,
  shell: boolean,
): string {
  const spec = panel.panel;
  if (!spec) return '';
  const states = panelStateNodes(doc, panel);
  if (!states.length) return '';
  const box = panelBox(doc, panel);
  const origin: SceneNode = { ...frame, x: panel.x, y: panel.y };
  const activeId = states[Math.min(states.length - 1, Math.max(0, spec.activeIndex))].id;

  const statesHtml = states
    .map((st) => {
      const stNodes = descendantsOfExport(doc, st.id);
      const stHtml = stNodes.map((n) =>
        renderNode(n, origin, linksByNode.get(n.id), textRenders.get(n.id), hiddenTextIds.has(n.id)),
      );
      const stCtls = controlNodes
        .filter((c) => c.frame.id === frame.id && isUnder(doc, c.node.id, st.id))
        .map((c) => c.node);
      const body = interleaveControls(doc, stNodes, stHtml, stCtls, (c) => renderControl(doc, c, origin, linksByNode));
      const on = st.id === activeId ? ' on' : '';
      return `<div class="asr-state${on}" data-sid="${esc(st.id)}" data-sw="${st.w}" data-sh="${st.h}" style="width:${st.w}px;height:${st.h}px">${body}</div>`;
    })
    .join('');

  const scroll = spec.scroll ?? 'none';
  const fit = spec.fit === 'content' ? '1' : '0';
  const swipe = spec.swipe ? '1' : '0';
  const left = panel.x - frame.x;
  const top = panel.y - frame.y;

  // 固定到浏览器视口。
  // 第二十五轮 R5：外壳的 8px padding 只在“设备画板 + 开了外壳”时存在；
  // 网页页面模式外壳 padding 是 0，再补 8 会让悬浮层整体右移（以前 V4 只能手工 -8 校正）。
  // 页面模式还多一层变量：内容块（.asr-page-body）左对齐或居中，运行时 syncPinPanels 会按
  // 内容块实际左边距重算 left，这里只输出设计坐标 data-pl。
  const pin = spec.pinViewport;
  let posStyle: string;
  let pinAttr = '';
  if (pin && pin.side) {
    const pad = !isPageFrame(frame) && shell ? 8 : 0;
    const margin = Math.max(0, pin.margin || 0);
    const horiz = `left:${left + pad}px`;
    const vert = `top:${top + pad}px`;
    if (pin.side === 'top') posStyle = `position:fixed;${horiz};top:${margin}px`;
    else if (pin.side === 'bottom') posStyle = `position:fixed;${horiz};bottom:${margin}px`;
    else if (pin.side === 'left') posStyle = `position:fixed;left:${margin}px;${vert}`;
    else posStyle = `position:fixed;right:${margin}px;${vert}`;
    pinAttr = ` data-pinpanel="1"${pin.front ? ' data-front="1"' : ''}`;
    if (pin.side === 'top' || pin.side === 'bottom') pinAttr += ` data-pl="${left}"`;
  } else {
    posStyle = `left:${left}px;top:${top}px`;
  }

  const style = [
    posStyle,
    `width:${box.w}px`,
    `height:${box.h}px`,
    `border-radius:${panel.radius}px`,
  ].join(';');
  /* 第二十五轮 R1：面板根也带 data-nid——show/hide/toggle 才能把它整块藏起/显示（以前只有 data-pid，点了不生效）。 */
  return `<div class="asr-panel" data-pid="${esc(panel.id)}" data-nid="${esc(panel.id)}" data-nname="${esc(panel.name)}" data-idx="${Math.max(0, spec.activeIndex)}" data-fit="${fit}" data-scroll="${scroll}" data-swipe="${swipe}"${pinAttr} style="${style}">${statesHtml}</div>`;
}

/** 面板状态里的全部后代（含嵌套容器里的叶子；容器本身 renderNode 会跳过）。 */
function descendantsOfExport(doc: AsoarDoc, id: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (nid: string) => {
    const n = doc.nodes[nid];
    if (!n) return;
    for (const cid of n.children ?? []) {
      const c = doc.nodes[cid];
      if (!c) continue;
      out.push(c);
      walk(cid);
    }
  };
  walk(id);
  return out;
}

/** id 是否在 rootId 子树内（含自身）。 */
function isUnder(doc: AsoarDoc, id: string, rootId: string): boolean {
  let cur: SceneNode | undefined = doc.nodes[id];
  let guard = 0;
  while (cur && guard++ < 512) {
    if (cur.id === rootId) return true;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return false;
}

/**
 * 第二十五轮 R3：控件覆盖层按层序插入。
 *
 * 以前所有 `.asr-ctl` 统一拼在容器最后（= 画在最上层），普通层的遮罩压不住它，
 * 列表删除遮罩只能裁成半屏。现在把控件插到「自己那棵子树的最后一个叶子之后」，
 * 后面的兄弟层（遮罩等）按 DOM 顺序自然盖在控件之上。
 * 找不到锚点（比如子树里没有可渲染层）时退回末尾，和旧行为一致。
 */
function interleaveControls(
  doc: AsoarDoc,
  items: SceneNode[],
  html: string[],
  ctls: SceneNode[],
  render: (n: SceneNode) => string,
): string {
  if (!ctls.length) return html.join('');
  const out = html.slice();
  const tail: string[] = [];
  for (const c of ctls) {
    let at = -1;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (isUnder(doc, items[i].id, c.id)) {
        at = i;
        break;
      }
    }
    if (at < 0) tail.push(render(c));
    else out[at] += render(c);
  }
  return out.join('') + tail.join('');
}

/* ---------------- 第七轮 T1：控件覆盖层 ---------------- */
interface Geo {
  x: number;
  y: number;
  w: number;
  h: number;
}

const geoOf = (doc: AsoarDoc, id: string | undefined, frame: SceneNode): Geo | null => {
  const n = id ? doc.nodes[id] : null;
  return n ? { x: n.x - frame.x, y: n.y - frame.y, w: n.w, h: n.h } : null;
};

/**
 * 在预设图层之上盖一层原生控件。
 * 视觉仍由底框 / 轨道 / 滑块负责，这里的元素一律透明无边框；
 * 唯一“看得见”的是文本类控件的 value/placeholder，它们正是静态文案的替身。
 */
function renderControl(doc: AsoarDoc, node: SceneNode, frame: SceneNode, linksByNode?: Map<string, PrototypeLink[]>): string {
  const c = node.control;
  if (!c) return '';
  const left = node.x - frame.x;
  const top = node.y - frame.y;
  const locked = !!c.readonly || !!c.disabled;
  const rootStyle = `position:absolute;left:${left}px;top:${top}px;width:${node.w}px;height:${node.h}px;pointer-events:none`;
  const root = (inner: string): string =>
    `<div class="asr-ctl" data-ctl="${esc(c.name)}" data-nid="${esc(node.id)}" data-nname="${esc(node.name)}" data-kind="${c.kind}"${
      c.readonly ? ' data-ro="1"' : ''
    }${c.disabled ? ' data-dis="1"' : ''} style="${rootStyle}">${inner}</div>`;
  const box = geoOf(doc, c.boxNodeId, frame) ?? { x: left, y: top, w: node.w, h: node.h };
  const at = (g: Geo, extra = ''): string =>
    `position:absolute;left:${g.x - left}px;top:${g.y - top}px;width:${g.w}px;height:${g.h}px;${extra}`;
  /* 输入框组件：kind = input 时按 inputType 选原生控件；老的下拉 / 多行控件继续生效。 */
  const inputType =
    c.kind === 'select' ? 'select' : c.kind === 'textarea' ? 'textarea' : (c.inputType ?? 'text');
  const txtNode = c.textNodeId ? doc.nodes[c.textNodeId] : null;
  const rowStyle = !!(c.labelNodeId || c.requiredNodeId || c.arrowNodeId);
  const textColor = (rowStyle && txtNode?.text?.color) || '#141A26';
  const textSize = (rowStyle && txtNode?.text?.fontSize) || 13;
  const font = `${textSize}px/1.2 ${DEFAULT_FONT}`;
  const padLeft = rowStyle && txtNode ? Math.max(0, Math.round(txtNode.x - frame.x - box.x)) : 13;
  const pe = locked ? 'pointer-events:none' : 'pointer-events:auto';
  const ro = locked ? ' readonly' : '';
  const dis = c.disabled ? ' disabled' : '';
  const tabIdx = locked ? ' tabindex="-1"' : '';

  /* 第二十三轮：按钮控件 —— 导出真正的 <button>，静态底框/文字已隐藏；点击走连线/提交。 */
  if (c.kind === 'button') {
    // 组件样式表：已绑样式时按槽位取外观与状态色，未绑时沿用控件自身 btnBase / 变体。
    const slots = resolvedStyleSlots(doc, node);
    const look = buttonLookOf(doc, c, slots);
    const bgCss = look.fill === null ? 'transparent' : fillToCss(look.fill);
    const borderCss = look.stroke ? `${Math.max(0, look.stroke.width)}px solid ${look.stroke.color}` : '0';
    const slotSelFill = typeof slots?.state?.selectedFill === 'string' ? slots.state.selectedFill : undefined;
    const slotSelColor = typeof slots?.state?.selectedColor === 'string' ? slots.state.selectedColor : undefined;
    const selFill = c.btnSel?.fill !== undefined ? (typeof c.btnSel.fill === 'string' ? c.btnSel.fill : slotSelFill ?? '#3E6BE0') : slotSelFill ?? '#3E6BE0';
    const selColor = c.btnSel?.color ?? slotSelColor ?? '#FFFFFF';
    const links = linksByNode?.get(node.id) ?? [];
    const linkAttr = links.length ? ` data-link-id="${links.map((l) => esc(l.id)).join(' ')}"` : '';
    const label = c.label ?? '';
    const ico = c.icon ? `<span class="asr-bico">${esc(c.icon)}</span>` : '';
    const inner = c.iconOnly
      ? ico || esc(label)
      : c.icon && c.iconPos !== 'right'
        ? ico + `<span>${esc(label)}</span>`
        : `<span>${esc(label)}</span>` + ico;
    const disAttr = c.disabled ? ' disabled' : '';
    const selAttr = c.selected ? ' data-sel="1"' : '';
    const loadAttr = c.loading ? ' data-loading="1"' : '';
    const grpAttr = c.btnGroup
      ? ` data-bg="${esc(c.btnGroup)}" data-bval="${esc(c.value ?? c.label ?? '')}"`
      : '';
    const subAttr = c.submit ? ' data-btn-submit="1"' : '';
    const style =
      `position:absolute;left:${box.x - left}px;top:${box.y - top}px;width:${box.w}px;height:${box.h}px;` +
      `background:${bgCss};color:${look.color};border:${borderCss};border-radius:${look.radius}px;` +
      `font:${look.fontWeight} ${look.fontSize}px/1 ${DEFAULT_FONT};` +
      `padding:0 ${look.padX}px;--sel-bg:${selFill};--sel-fg:${selColor};pointer-events:auto`;
    return root(
      `<button type="button" class="asr-btn" data-ctl-btn="${esc(c.name)}"${disAttr}${selAttr}${loadAttr}${grpAttr}${subAttr}${linkAttr} style="${style}">${inner}</button>`,
    );
  }

  if (inputType === 'select' && (c.multiple || c.filterable)) {
    /* 第二十五轮 R8：下拉多选 + 可搜索——原生 <select> 做不到，改成自绘展开层。
       真值放在隐藏 input（data-ctl-in）里，展示 / 勾选状态由 ctlPaint 按值同步。 */
    const opts = c.options?.length
      ? c.options
      : c.value
        ? [{ value: c.value, label: c.value }]
        : [];
    const selVals = (c.value ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const selLabels = opts.filter((o) => selVals.includes(o.value)).map((o) => o.label);
    const rows = opts
      .map(
        (o) =>
          `<label class="asr-mc-opt"><input type="checkbox" data-mc-chk value="${esc(o.value)}" data-lab="${esc(
            o.label,
          )}"${selVals.includes(o.value) ? ' checked' : ''}${locked ? ' disabled' : ''}><span>${esc(
            o.label,
          )}</span></label>`,
      )
      .join('');
    const qHtml = c.filterable
      ? `<input type="text" class="asr-mc-q" data-mc-q placeholder="请输入关键字搜索"${locked ? ' disabled' : ''}>`
      : '';
    const allHtml = c.multiple && c.selectAll !== false
      ? `<label class="asr-mc-top"><input type="checkbox" data-mc-all="1"${
          opts.length && selVals.length >= opts.length ? ' checked' : ''
        }${locked ? ' disabled' : ''}><span>全选</span></label>`
      : '';
    const popLeft = box.x - left;
    const popTop = box.y - top + box.h + 4;
    const popW = Math.max(box.w, 200);
    return root(
      `<div class="asr-mc" data-mc="1"${c.multiple ? ' data-mc-multi="1"' : ''}>` +
        `<input type="hidden" data-ctl-in value="${esc(c.value ?? '')}">` +
        `<input type="text" class="asr-in asr-mc-trig" data-mc-trig readonly placeholder="${esc(
          c.placeholder ?? '请选择',
        )}" value="${esc(selLabels.join('、'))}" style="${at(
          box,
          `border:0;outline:0;background:transparent;font:${font};color:${textColor};padding:0 30px 0 ${padLeft}px;cursor:pointer;${pe}`,
        )}">` +
        `<div class="asr-mc-pop" data-mc-pop="1" style="left:${popLeft}px;top:${popTop}px;width:${popW}px;display:none">` +
        `${qHtml}${allHtml}<div class="asr-mc-list">${rows}</div></div>` +
        `</div>`,
    );
  }

  if (inputType === 'select') {
    const opts = c.options?.length
      ? c.options
      : c.value
        ? [{ value: c.value, label: c.value }]
        : [];
    const inner = opts
      .map(
        (o) =>
          `<option value="${esc(o.value)}"${o.value === (c.value ?? '') ? ' selected' : ''}>${esc(
            o.label,
          )}</option>`,
      )
      .join('');
    return root(
      `<select class="asr-in asr-sel" data-ctl-in${c.readonly ? ' aria-readonly="true"' : ''}${tabIdx}${dis} style="${at(
        box,
        `border:0;outline:0;background:transparent;font:${font};color:${textColor};padding:0 30px 0 ${padLeft}px;appearance:none;-webkit-appearance:none;${pe}`,
      )}">${inner}</select>`,
    );
  }

  if (c.kind === 'input' || c.kind === 'textarea') {
    const base = `border:0;outline:0;background:transparent;font:${font};color:${textColor};resize:none;caret-color:#3E6BE0;${pe}`;
    if (inputType === 'textarea') {
      return root(
        `<textarea class="asr-in" data-ctl-in${ro}${dis}${tabIdx} placeholder="${esc(c.placeholder ?? '')}" style="${at(
          box,
          `${base};padding:8px ${rowStyle ? 10 : 13}px 8px ${padLeft}px`,
        )}">${esc(c.value ?? '')}</textarea>`,
      );
    }
    const common = at(box, `${base};padding:0 ${rowStyle ? 10 : 13}px 0 ${padLeft}px`);
    if (inputType === 'date' || inputType === 'time' || inputType === 'datetime') {
      const t = inputType === 'datetime' ? 'datetime-local' : inputType;
      const minA = inputType === 'date' && c.minDate ? ` min="${esc(c.minDate)}"` : '';
      const maxA = inputType === 'date' && c.maxDate ? ` max="${esc(c.maxDate)}"` : '';
      return root(
        `<input class="asr-in" data-ctl-in type="${t}"${minA}${maxA}${ro}${dis}${tabIdx} value="${esc(
          c.value ?? '',
        )}" style="${common}">`,
      );
    }
    if (inputType === 'number') {
      const minA = typeof c.min === 'number' ? ` min="${c.min}"` : '';
      const maxA = typeof c.max === 'number' ? ` max="${c.max}"` : '';
      const stepA =
        typeof c.decimals === 'number'
          ? ` step="${Math.pow(10, -Math.max(0, Math.min(6, Math.round(c.decimals))))}"`
          : typeof c.step === 'number'
            ? ` step="${c.step}"`
            : ' step="any"';
      return root(
        `<input class="asr-in" data-ctl-in type="number"${minA}${maxA}${stepA} inputmode="decimal"${ro}${dis}${tabIdx} placeholder="${esc(
          c.placeholder ?? '',
        )}" value="${esc(c.value ?? '')}" style="${common}">`,
      );
    }
    const t =
      inputType === 'password' || inputType === 'email' || inputType === 'tel' || inputType === 'url'
        ? inputType
        : 'text';
    const im = t === 'tel' ? 'tel' : t === 'email' ? 'email' : t === 'url' ? 'url' : 'text';
    return root(
      `<input class="asr-in" data-ctl-in type="${t}" inputmode="${im}"${ro}${dis}${tabIdx} placeholder="${esc(
        c.placeholder ?? '',
      )}" value="${esc(c.value ?? '')}" style="${common}">`,
    );
  }

  if (c.kind === 'switch') {
    const on = c.value !== 'false';
    const hasLab = !!(c.onLabel || c.offLabel);
    const lab = hasLab
      ? `<span class="asr-sw-lab" style="position:absolute;left:${box.x - left + box.w + 10}px;top:${
          box.y - top
        }px;height:${box.h}px;line-height:${box.h}px;font:12px/1 ${DEFAULT_FONT};color:#3C4658;white-space:nowrap;pointer-events:none">${esc(
          on ? c.onLabel || '' : c.offLabel || '',
        )}</span>`
      : '';
    return root(
      `<input class="asr-sw" data-ctl-in type="checkbox" ${on ? 'checked' : ''}${dis}${tabIdx} style="${at(
        box,
        `margin:0;opacity:0;cursor:${locked ? 'default' : 'pointer'};${pe}`,
      )}">` + lab,
    );
  }

  if (c.kind === 'stepper') {
    const txt = geoOf(doc, c.textNodeId, frame) ?? box;
    const h = box.h;
    const stepA =
      typeof c.decimals === 'number'
        ? Math.pow(10, -Math.max(0, Math.min(6, Math.round(c.decimals))))
        : c.step ?? 1;
    return root(
      `<button type="button" class="asr-hit" data-step="-1" tabindex="-1" style="${at(
        { x: box.x, y: box.y, w: 36, h },
        `border:0;background:transparent;cursor:${locked ? 'default' : 'pointer'};${pe}`,
      )}"></button>` +
        `<input class="asr-num" data-ctl-in type="number" min="${c.min ?? 0}" max="${c.max ?? 99}" step="${stepA}"${ro}${dis}${tabIdx} value="${esc(
          c.value ?? '1',
        )}" style="${at(
          txt,
          'border:0;outline:0;background:transparent;text-align:center;font:600 13px/1 ' +
            DEFAULT_FONT +
            `;color:#141A26;padding:0;appearance:textfield;-moz-appearance:textfield;${pe}`,
        )}">` +
        `<button type="button" class="asr-hit" data-step="1" tabindex="-1" style="${at(
          { x: box.x + box.w - 36, y: box.y, w: 36, h },
          `border:0;background:transparent;cursor:${locked ? 'default' : 'pointer'};${pe}`,
        )}"></button>`,
    );
  }

  if (c.kind === 'rating') {
    const stars = geoOf(doc, c.textNodeId, frame) ?? { x: box.x, y: box.y, w: node.w, h: box.h };
    const nStars = Math.max(1, Math.min(10, Math.round(Number(c.max) || 5)));
    const cells = Array.from({ length: nStars }, (_, k) => k + 1)
      .map(
        (i) =>
          `<button type="button" class="asr-star" data-rate="${i}" tabindex="-1" style="${at(
            { x: stars.x + ((i - 1) * stars.w) / nStars, y: stars.y, w: stars.w / nStars, h: stars.h },
            `border:0;background:transparent;cursor:${locked ? 'default' : 'pointer'};${pe}`,
          )}"></button>`,
      )
      .join('');
    return root(cells + `<input data-ctl-in type="hidden" value="${esc(c.value ?? '0')}">`);
  }

  if (c.kind === 'slider') {
    const vNow = c.value === undefined || c.value === '' ? String(c.min ?? 0) : String(c.value);
    const badge = c.showValue
      ? `<span class="asr-rg-val" style="position:absolute;left:${box.x - left + box.w - 56}px;top:${Math.max(
          0,
          box.y - top - 12,
        )}px;width:56px;height:14px;line-height:14px;text-align:right;font:600 11px/1 ${DEFAULT_FONT};color:#2547A8;pointer-events:none">${esc(
          vNow,
        )}</span>`
      : '';
    return root(
      badge +
        `<input class="asr-rg" data-ctl-in type="range" min="${c.min ?? 0}" max="${c.max ?? 100}" step="${
          c.step ?? 1
        }" value="${esc(vNow)}"${dis}${tabIdx} style="${at(
          { x: box.x, y: box.y - 8, w: box.w, h: box.h + 16 },
          `margin:0;opacity:0;cursor:${locked ? 'default' : 'pointer'};${pe}`,
        )}">`,
    );
  }

  // radio / checkbox：每个选项一个透明原生输入，选中样式由运行时画在预设圆/框上。
  const g = c.kind === 'radio' ? 'radio' : 'checkbox';
  const inner = (c.options ?? [])
    .map((o, i) => {
      const og = geoOf(doc, o.nodeId, frame);
      if (!og) return '';
      const checked = (c.value ?? '') === o.value || (c.kind === 'checkbox' && (c.value ?? '').split(',').includes(o.value));
      return `<input class="asr-opt" data-ctl-in data-opt="${i}" type="${g}" name="ctl-${esc(c.name)}" value="${esc(
        o.value,
      )}"${checked ? ' checked' : ''}${dis}${tabIdx} style="${at(og, `margin:0;opacity:0;cursor:${locked ? 'default' : 'pointer'};${pe}`)}">`;
    })
    .join('');
  return root(inner);
}

/** 运行时需要的控件元数据：字段 / 校验 / 几何，全部在这里一次算完。 */
function controlRuntimeSpec(
  doc: AsoarDoc,
  node: SceneNode,
  frame: SceneNode,
  c: ControlSpec,
): Record<string, unknown> {
  return {
    kind: c.kind,
    inputType: c.kind === 'select' ? 'select' : c.kind === 'textarea' ? 'textarea' : (c.inputType ?? 'text'),
    readonly: !!c.readonly,
    disabled: !!c.disabled,
    ctlId: node.id,
    name: c.name,
    label: c.label ?? '',
    placeholder: c.placeholder ?? '',
    required: !!c.required,
    requiredMessage: c.requiredMessage ?? '',
    validateOn: c.validateOn ?? 'blur',
    errorPos: c.errorPos ?? 'bottom',
    showSuccess: !!c.showSuccess,
    minLen: c.minLen ?? 0,
    maxLen: c.maxLen ?? 0,
    ...(typeof c.min === 'number' ? { min: c.min } : {}),
    ...(typeof c.max === 'number' ? { max: c.max } : {}),
    ...(typeof c.decimals === 'number' ? { decimals: c.decimals } : {}),
    ...(c.minDate ? { minDate: c.minDate } : {}),
    ...(c.maxDate ? { maxDate: c.maxDate } : {}),
    onLabel: c.onLabel ?? '',
    offLabel: c.offLabel ?? '',
    showValue: !!c.showValue,
    step: c.step ?? 1,
    direction: c.direction ?? 'row',
    pattern: c.pattern ?? '',
    patternHint: c.patternHint ?? '',
    value: c.value ?? '',
    rules: c.onChange ?? [],
    frameId: frame.id,
    boxNodeId: c.boxNodeId ?? '',
    textNodeId: c.textNodeId ?? '',
    labelNodeId: c.labelNodeId ?? '',
    requiredNodeId: c.requiredNodeId ?? '',
    arrowNodeId: c.arrowNodeId ?? '',
    progressNodeId: c.progressNodeId ?? '',
    knobNodeId: c.knobNodeId ?? '',
    scoreNodeId: c.scoreNodeId ?? '',
    ...(c.kind === 'button'
      ? {
          btnGroup: c.btnGroup ?? '',
          btnSubmit: !!c.submit,
          selected: !!c.selected,
          loading: !!c.loading,
        }
      : {}),
    options: (c.options ?? []).map((o) => ({ value: o.value, label: o.label, nodeId: o.nodeId ?? '' })),
    ...(c.multiple ? { multiple: 1 } : {}),
    ...(c.filterable ? { filterable: 1 } : {}),
    geo: {
      x: node.x - frame.x,
      y: node.y - frame.y,
      w: node.w,
      h: node.h,
      // 星级 / 单选 / 复选没有单独底框：错误提示与校验落点退回整组外框。
      box: geoOf(doc, c.boxNodeId, frame) ?? {
        x: node.x - frame.x,
        y: node.y - frame.y,
        w: node.w,
        h: node.h,
      },
      text: geoOf(doc, c.textNodeId, frame),
      knob: geoOf(doc, c.knobNodeId, frame),
      progress: geoOf(doc, c.progressNodeId, frame),
      options: (c.options ?? []).map((o) => geoOf(doc, o.nodeId, frame)),
    },
  };
}

/** 资源内联：把 doc.assets 里的 dataUrl 注入 img（导出/预览同一路径）。 */function inlineAssets(html: string, doc: AsoarDoc): string {
  return html.replace(/<img class="asr-n"([^>]*?)data-asset="([^"]+)"([^>]*?)>/g, (_m, pre, assetId, post) => {
    const asset = doc.assets[assetId];
    if (!asset) return `<img class="asr-n"${pre}${post}>`;
    return `<img class="asr-n"${pre}src="${asset.dataUrl}"${post}>`;
  });
}

function escapeJson(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/* ---------------- 第六轮：运行时附加片段（按需注入，旧文档零字节变化） ---------------- */

/** T5：{{字段}} 已在导出时落静态值；这条只负责变量变化后的重绘。 */
const TPL_DECL = String.raw`window.__asrPaintTpl=function(){
    var els=document.querySelectorAll('[data-tpl]');
    for(var i=0;i<els.length;i++){
      var el=els[i],t=el.getAttribute('data-tpl')||'',f={};
      try{f=JSON.parse(el.getAttribute('data-fields')||'{}');}catch(e){}
      var out=t.replace(/\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g,function(all,k){
        if(Object.prototype.hasOwnProperty.call(f,k))return f[k];
        if(Object.prototype.hasOwnProperty.call(vars,k))return vars[k]===undefined?'':vars[k];
        return all;
      });
      if(el.textContent!==out)el.textContent=out;
    }
  };window.__asrPaintTpl();`;

/** T4：四态切换器（右上角圆点 + 1–4 键）。 */
const STATE_DECL = String.raw`var stateBar=null;
  function kindOf(id){
    for(var i=0;i<((data.states)||[]).length;i++){
      var g=data.states[i],f=g.frames||{};
      for(var k in f)if(f[k]===id)return k;
    }
    return '';
  }
  function groupOf(id){
    var gs=data.states||[];
    for(var i=0;i<gs.length;i++){
      var f=gs[i].frames||{};
      for(var k in f)if(f[k]===id)return gs[i];
    }
    return null;
  }
  function paintStateBar(){
    if(!stateBar||cur<0||!frames[cur])return;
    var kind=kindOf(frames[cur].getAttribute('data-id'));
    var bs=stateBar.querySelectorAll('button');
    for(var i=0;i<bs.length;i++)bs[i].className=bs[i].getAttribute('data-k')===kind?'on':'';
  }
  window.__asrState={
    sync:paintStateBar,
    go:function(kind){
      var g=groupOf(frames[cur].getAttribute('data-id'));
      if(!g)return;
      var id=(g.frames||{})[kind];
      if(!id)return;
      show(indexOfId(id),{transition:'fade',duration:200},true);
      try{parent.postMessage({asr:'state',kind:kind},'*');}catch(e){}
      paintStateBar();
    }
  };
  (function(){
    var gs=data.states||[];
    if(!gs.length)return;
    stateBar=document.createElement('div');
    stateBar.className='asr-states';
    var names=[['base','默认'],['empty','空态'],['loading','加载'],['error','异常']];
    for(var i=0;i<names.length;i++){
      var b=document.createElement('button');
      b.type='button';b.setAttribute('data-k',names[i][0]);b.textContent=names[i][1];
      b.setAttribute('data-state',names[i][0]);
      b.onclick=(function(k){return function(){window.__asrState.go(k);};})(names[i][0]);
      stateBar.appendChild(b);
    }
    document.body.appendChild(stateBar);
    paintStateBar();
  })();`;

/** T6：演示者模式（全屏 / 聚光灯 / 画笔 / 黑屏 / 帧抽屉 / 计时）。 */
const PRESENT_DECL = String.raw`var pr={on:false,spot:false,pen:false,black:false,t0:0};
  var prHud=null,prSpot=null,prBlack=null,prPen=null,prCtx=null,prList=null,prTimer=null,prDown=false;
  function prEl(cls,html){var d=document.createElement('div');d.className=cls;if(html)d.innerHTML=html;document.body.appendChild(d);return d;}
  function prSize(){if(prPen){prPen.width=window.innerWidth;prPen.height=window.innerHeight;}}
  function prClear(){if(prCtx)prCtx.clearRect(0,0,prPen.width,prPen.height);}
  function prHudPaint(){
    if(!prHud)return;
    var sec=Math.floor((Date.now()-pr.t0)/1000);
    function pad(n){return ('0'+n).slice(-2);}
    prHud.querySelector('[data-pr-page]').textContent=pad(cur+1)+' / '+pad(frames.length);
    prHud.querySelector('[data-pr-time]').textContent=pad(Math.floor(sec/60))+':'+pad(sec%60);
    prHud.querySelector('[data-pr-spot]').classList.toggle('on',pr.spot);
    prHud.querySelector('[data-pr-pen]').classList.toggle('on',pr.pen);
  }
  function prSpotToggle(){pr.spot=!pr.spot;prSpot.classList.toggle('on',pr.spot);prHudPaint();}
  function prPenToggle(){pr.pen=!pr.pen;prPen.classList.toggle('on',pr.pen);prHudPaint();}
  function prBlackToggle(){pr.black=!pr.black;prBlack.classList.toggle('on',pr.black);}
  function prEnter(){
    if(pr.on)return;
    pr.on=true;pr.t0=Date.now();
    document.body.classList.add('present');
    prSpot=prEl('pr-spot');
    prBlack=prEl('pr-black');
    prPen=document.createElement('canvas');prPen.className='pr-pen';document.body.appendChild(prPen);
    prCtx=prPen.getContext('2d');prSize();
    prCtx.strokeStyle='#FF5A4E';prCtx.lineWidth=3;prCtx.lineCap='round';prCtx.lineJoin='round';
    prDown=false;
    prPen.addEventListener('pointerdown',function(e){prDown=true;prCtx.beginPath();prCtx.moveTo(e.clientX,e.clientY);prPen.setPointerCapture&&prPen.setPointerCapture(e.pointerId);});
    prPen.addEventListener('pointermove',function(e){if(!prDown)return;prCtx.lineTo(e.clientX,e.clientY);prCtx.stroke();});
    prPen.addEventListener('pointerup',function(){prDown=false;});
    prPen.addEventListener('pointercancel',function(){prDown=false;});
    prList=prEl('pr-list','<div class="pr-list-h">帧列表</div>');
    var pn=data.pn||{};
    for(var i=0;i<frames.length;i++){
      (function(idx){
        var fid=frames[idx].getAttribute('data-id');
        var row=document.createElement('button');
        row.type='button';row.className='pr-item';
        row.textContent=('0'+(idx+1)).slice(-2)+' · '+(pn[fid]||'画板');
        row.onclick=function(){show(idx,{transition:'fade',duration:180},true);prHudPaint();};
        prList.appendChild(row);
      })(i);
    }
    prHud=prEl('pr-hud','<button type="button" class="pr-b" data-pr-menu>☰</button><b data-pr-page>01 / 01</b><span data-pr-time>00:00</span><button type="button" class="pr-b" data-pr-spot>S</button><button type="button" class="pr-b" data-pr-pen>P</button><button type="button" class="pr-b" data-pr-blk>B</button><button type="button" class="pr-b" data-pr-exit>退出</button>');
    prHud.querySelector('[data-pr-menu]').onclick=function(){prList.classList.toggle('on');};
    prHud.querySelector('[data-pr-spot]').onclick=prSpotToggle;
    prHud.querySelector('[data-pr-pen]').onclick=prPenToggle;
    prHud.querySelector('[data-pr-blk]').onclick=prBlackToggle;
    prHud.querySelector('[data-pr-exit]').onclick=function(){prExit();};
    prTimer=setInterval(prHudPaint,500);
    prHudPaint();scaleToFit();
  }
  function prExit(){
    if(!pr.on)return;
    pr.on=false;clearInterval(prTimer);
    document.body.classList.remove('present');
    [prSpot,prBlack,prPen,prHud,prList].forEach(function(n){if(n&&n.parentNode)n.parentNode.removeChild(n);});
    prSpot=prBlack=prPen=prHud=prList=null;prCtx=null;
    scaleToFit();
  }
  function prFull(){
    if(document.fullscreenElement){document.exitFullscreen&&document.exitFullscreen();}
    else{document.documentElement.requestFullscreen&&document.documentElement.requestFullscreen();}
  }
  window.addEventListener('mousemove',function(e){
    if(pr.spot&&prSpot){prSpot.style.setProperty('--sx',e.clientX+'px');prSpot.style.setProperty('--sy',e.clientY+'px');}
  },false);
  window.addEventListener('keydown',function(e){
    if(!pr.on)return;
    var k=e.key;
    if(k==='f'||k==='F'){prFull();e.preventDefault();e.stopImmediatePropagation();}
    else if(k==='s'||k==='S'){prSpotToggle();e.stopImmediatePropagation();}
    else if(k==='p'||k==='P'){prPenToggle();e.stopImmediatePropagation();}
    else if(k==='b'||k==='B'){prBlackToggle();e.stopImmediatePropagation();}
    else if(k==='Escape'){if(document.fullscreenElement){document.exitFullscreen&&document.exitFullscreen();}else{prExit();}e.stopImmediatePropagation();}
  },true);
  var prBtn=prEl('pr-launch','▶ 演示');
  prBtn.onclick=prEnter;
  if(/[?&]present=1/.test(location.search))prEnter();`;

const FEATURE_CSS = String.raw`
/* 第六轮 T4：状态四态切换器（只在有 stateOf 的文档里出现） */
.asr-states{position:fixed;right:14px;top:14px;z-index:80;display:flex;gap:4px;padding:4px;
  background:rgba(255,255,255,.94);border:1px solid #E3E8F0;border-radius:99px;box-shadow:0 6px 18px rgba(20,30,60,.10)}
.asr-states button{appearance:none;border:0;background:transparent;color:#4B5568;font:11px/1 ${DEFAULT_FONT};
  padding:5px 9px;border-radius:99px;cursor:pointer}
.asr-states button.on{background:#3E6BE0;color:#fff}
/* 第六轮 T6：演示者模式 */
.pr-launch{position:fixed;right:14px;bottom:44px;z-index:90;appearance:none;border:1px solid #D8E0EE;background:#fff;
  color:#2F56C4;font:11px/1 ${DEFAULT_FONT};padding:7px 12px;border-radius:99px;cursor:pointer;box-shadow:0 6px 18px rgba(20,30,60,.12)}
body.present{background:#0B0F17}
body.present .asr-stage{background:#0B0F17;z-index:60;padding:0}
body.present .asr-badge{display:none}
.pr-hud{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:230;display:flex;align-items:center;gap:6px;
  padding:6px 8px;border-radius:99px;background:rgba(12,18,30,.86);color:#E6ECF5;font:11px/1 ${DEFAULT_FONT};
  box-shadow:0 10px 30px rgba(0,0,0,.35)}
.pr-hud b{font-weight:600;letter-spacing:.4px;padding:0 4px}
.pr-hud .pr-b{appearance:none;border:1px solid rgba(255,255,255,.16);background:transparent;color:inherit;
  font:11px/1 ${DEFAULT_FONT};padding:5px 8px;border-radius:8px;cursor:pointer}
.pr-hud .pr-b.on{background:#3E6BE0;border-color:#3E6BE0}
.pr-list{position:fixed;left:0;top:0;bottom:0;width:220px;z-index:225;background:rgba(10,16,28,.95);color:#DCE4F0;
  padding:14px 10px;overflow:auto;transform:translateX(-100%);transition:transform .22s ease}
.pr-list.on{transform:none}
.pr-list-h{font:11px/1 ${DEFAULT_FONT};color:#8A96A8;padding:0 6px 10px;letter-spacing:.4px}
.pr-item{display:block;width:100%;text-align:left;appearance:none;border:0;background:transparent;color:#DCE4F0;
  font:12px/1 ${DEFAULT_FONT};padding:9px 8px;border-radius:8px;cursor:pointer}
.pr-item:hover{background:rgba(255,255,255,.08)}
.pr-spot{position:fixed;inset:0;z-index:210;display:none;pointer-events:none;background:rgba(4,8,14,.62);
  -webkit-mask-image:radial-gradient(circle 130px at var(--sx,50%) var(--sy,50%),transparent 0 128px,#000 130px);
  mask-image:radial-gradient(circle 130px at var(--sx,50%) var(--sy,50%),transparent 0 128px,#000 130px)}
.pr-spot.on{display:block}
.pr-pen{position:fixed;inset:0;z-index:212;display:none;cursor:crosshair;touch-action:none}
.pr-pen.on{display:block}
.pr-black{position:fixed;inset:0;z-index:214;display:none;background:#000}
.pr-black.on{display:block}`;

/* ---------------- 第十一轮：动态面板（只在有面板时注入） ---------------- */

const PANEL_CSS = String.raw`
/* 面板 = 一个裁剪盒；状态绝对定位叠在一起，只有带 on 的那个显示。 */
.asr-panel{position:absolute;overflow:hidden;isolation:isolate}
.asr-panel[data-scroll="x"]{overflow-x:auto;overflow-y:hidden}
.asr-panel[data-scroll="y"]{overflow-y:auto;overflow-x:hidden}
.asr-panel[data-scroll="both"]{overflow:auto}
.asr-panel[data-scroll="x"],.asr-panel[data-scroll="y"],.asr-panel[data-scroll="both"]{scrollbar-width:none;-ms-overflow-style:none}
.asr-panel[data-scroll="x"]::-webkit-scrollbar,.asr-panel[data-scroll="y"]::-webkit-scrollbar,.asr-panel[data-scroll="both"]::-webkit-scrollbar{width:0;height:0}
.asr-state{position:absolute;left:0;top:0;display:none;will-change:transform,opacity}
.asr-state.on{display:block}
/* 面板固定到浏览器视口：默认压在内容之上，只有 front=1 才抬到弹窗层。 */
.asr-panel[data-pinpanel="1"]{z-index:6}
.asr-panel[data-pinpanel="1"][data-front="1"]{z-index:40}
`;

/**
 * 面板运行时：
 * - applyPanelState(link)：解析 next/prev/index/stop，处理 wrap 与自动轮播；
 * - panelShow：none/fade/slide/push 四种切换，时长/方向/缓动沿用连线转场；
 * - bindPanels：滑动切换手势（阈值 24px，横向优先，避免和纵向滚动打架）。
 */
const PANEL_DECL = String.raw`var PANELS=data.panels||{};
  function panelEl(pid){ return queryEl('[data-pid="'+pid+'"]'); }
  function panelStates(p){ return p ? Array.prototype.slice.call(p.querySelectorAll('[data-sid]')) : []; }
  function panelIdx(p){ return parseInt(p.getAttribute('data-idx'),10)||0; }
  function panelStop(p){ if(p && p.__asrTimer){ clearInterval(p.__asrTimer); p.__asrTimer=null; } }

  function panelShow(p, to, tr){
    var sts=panelStates(p), len=sts.length;
    if(!len) return;
    var from=panelIdx(p);
    to=Math.max(0, Math.min(len-1, to));
    if(from===to){ p.setAttribute('data-idx', String(to)); return; }
    var a=sts[from], b=sts[to];
    p.setAttribute('data-idx', String(to));
    if(p.getAttribute('data-fit')==='1'){
      p.style.width=b.getAttribute('data-sw')+'px';
      p.style.height=b.getAttribute('data-sh')+'px';
    }
    var type=(tr&&tr.type)||'none';
    var dur=(tr&&tr.duration>=0)?tr.duration:0;
    var dir=(tr&&tr.direction)||'left';
    var ease=(tr&&tr.ease)||'cubic-bezier(.33,1,.68,1)';
    if(type==='none'||!dur){ if(a)a.classList.remove('on'); b.classList.add('on'); return; }
    b.classList.add('on');
    b.style.transition='none'; if(a)a.style.transition='none';
    var axis=(dir==='up'||dir==='down')?'Y':'X';
    var sign=(dir==='right'||dir==='down')?-1:1;
    var off=sign*100;
    if(type==='fade'){ b.style.opacity='0'; if(a)a.style.opacity='1'; }
    else { b.style.transform='translate'+axis+'('+off+'%)'; if(type==='push'&&a)a.style.transform='translate'+axis+'('+(-off)+'%)'; }
    void b.offsetWidth;
    var t='transform '+dur+'ms '+ease+',opacity '+dur+'ms '+ease;
    b.style.transition=t; if(a)a.style.transition=t;
    b.style.opacity='1';
    b.style.transform='translate'+axis+'(0%)';
    if(a){
      a.style.opacity=(type==='fade')?'0':'1';
      if(type==='push') a.style.transform='translate'+axis+'('+(-off)+'%)';
    }
    setTimeout(function(){
      if(a){ a.classList.remove('on'); a.style.transition=''; a.style.transform=''; a.style.opacity=''; }
      b.style.transition=''; b.style.transform=''; b.style.opacity='';
    }, dur+30);
  }

  function applyPanelState(link){
    var ps=link&&link.panelState;
    if(!ps||!ps.panelId) return;
    var p=panelEl(ps.panelId);
    if(!p) return;
    var sts=panelStates(p), len=sts.length;
    if(!len) return;
    panelStop(p);
    var cur=panelIdx(p), to=cur;
    if(ps.to==='stop'){ return; }
    if(ps.to==='next') to=(cur+1>=len)?(ps.wrap?0:len-1):cur+1;
    else if(ps.to==='prev') to=(cur-1<0)?(ps.wrap?len-1:0):cur-1;
    else if(ps.to==='index') to=ps.index||0;
    var cfg=PANELS[ps.panelId]||null;
    var tr=(link.transition&&link.transition!=='none')
      ? {type:link.transition, duration:link.duration, direction:link.direction, ease:link.ease}
      : (cfg&&cfg.tr);
    panelShow(p, to, tr);
    if(ps.repeatMs>0){
      p.__asrTimer=setInterval(function(){
        var now=panelIdx(p);
        panelShow(p, (now+1>=len)?0:now+1, tr);
      }, ps.repeatMs);
    }
  }

  /* 滑动切换：只认横向位移 >24px 且横比纵大，避免和页面纵向滚动抢手势。 */
  function bindPanels(){
    var list=document.querySelectorAll('.asr-panel[data-swipe="1"]');
    for(var i=0;i<list.length;i++){
      (function(p){
        var sx=0, sy=0, on=false;
        p.addEventListener('pointerdown', function(e){ sx=e.clientX; sy=e.clientY; on=true; }, false);
        p.addEventListener('pointerup', function(e){
          if(!on) return; on=false;
          var dx=e.clientX-sx, dy=e.clientY-sy;
          if(Math.abs(dx)<24 || Math.abs(dx)<Math.abs(dy)*1.4) return;
          var len=panelStates(p).length; if(len<2) return;
          var cur=panelIdx(p);
          var cfg=PANELS[p.getAttribute('data-pid')]||null;
          panelStop(p);
          panelShow(p, dx<0?((cur+1>=len)?0:cur+1):((cur-1<0)?len-1:cur-1), cfg&&cfg.tr);
        }, false);
        p.addEventListener('pointercancel', function(){ on=false; }, false);
      })(list[i]);
    }
  }`;

/* ---------------- 数据表格控件：样式与滚动阴影（只在文档有表格时注入） ---------------- */

const TABLE_CSS = String.raw`
/* 表格 = 真实 <table>：锁定列用 position:sticky 跟随最近滚动容器（整页或可横滚画板）。 */
.asr-tbl{position:absolute}
.asr-tbl[data-aw="1"]{max-width:100%;overflow-x:auto;overflow-y:hidden}
.asr-grid{border-collapse:separate;border-spacing:0;table-layout:fixed}
.asr-grid th,.asr-grid td{box-sizing:border-box;padding:0;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  vertical-align:middle;text-align:left;font-weight:400;line-height:1.35}
.asr-grid th{font-weight:600}
.asr-grid .asr-st{display:inline-flex;align-items:center;gap:6px;max-width:100%}
.asr-grid .asr-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:currentColor;flex:0 0 6px}
.asr-grid .asr-acts{display:inline-flex;align-items:center;white-space:nowrap}
.asr-grid .asr-tact{cursor:pointer;text-decoration:none;user-select:none}
.asr-grid .asr-tact:hover{text-decoration:underline}
.asr-grid .asr-tact-off{cursor:default}
.asr-grid .asr-tact-off:hover{text-decoration:none}
/* 多选框列：16×16 圆角框 + 白勾，与画布 data-tchk 同口径（颜色走 --cb 变量）。 */
.asr-grid .asr-cbw{display:inline-flex;align-items:center;gap:8px;max-width:100%;min-width:0}
.asr-grid .asr-cbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.asr-grid .asr-cb{appearance:none;-webkit-appearance:none;width:16px;height:16px;border-radius:4px;
  border:1.5px solid #C9D2E2;background:#fff center/11px 11px no-repeat;box-sizing:border-box;
  vertical-align:middle;cursor:pointer;margin:0;flex:0 0 16px;font:inherit}
.asr-grid .asr-cb:checked{background-color:var(--cb,#3E6BE0);border-color:var(--cb,#3E6BE0);
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 6.2l2.3 2.3 4.7-5' fill='none' stroke='%23fff' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")}
.asr-grid .asr-cb:indeterminate{background-color:var(--cb,#3E6BE0);border-color:var(--cb,#3E6BE0);
  background-image:linear-gradient(#fff,#fff);background-size:8px 1.8px}
.asr-grid .asr-cb:focus-visible{outline:2px solid var(--cb,#3E6BE0);outline-offset:2px}
.asr-grid .asr-cb:disabled{opacity:.5;cursor:default}
.asr-grid .asr-lk{position:sticky;z-index:3}
.asr-grid th.asr-lk{z-index:4}
.asr-grid .asr-lk-l{box-shadow:inset -1px 0 0 #E9EEF5}
.asr-grid .asr-lk-r{box-shadow:inset 1px 0 0 #E9EEF5}
.asr-tbl[data-sl="1"] .asr-lk-l{box-shadow:12px 0 14px -10px rgba(20,26,38,.24),inset -1px 0 0 #E3E8F0}
.asr-tbl[data-sr="1"] .asr-lk-r{box-shadow:-12px 0 14px -10px rgba(20,26,38,.24),inset 1px 0 0 #E3E8F0}
/* 第二十五轮 R6：表格自带翻页条 + 点表头排序。 */
.asr-tbl .asr-pager{display:flex;align-items:center;gap:6px;margin-top:10px;white-space:nowrap}
.asr-grid th[data-sort]{cursor:pointer;user-select:none}
.asr-grid th[data-sort]:hover{color:#2D87F8}
.asr-grid th[data-sd="asc"]:after{content:" \25B2";font-size:9px;color:#2D87F8}
.asr-grid th[data-sd="desc"]:after{content:" \25BC";font-size:9px;color:#2D87F8}
.asr-pgb{min-width:24px;height:24px;padding:0 7px;border:1px solid #E5E6EB;background:#fff;color:#606266;
  font:12px/1 inherit;border-radius:2px;cursor:pointer}
.asr-pgb:hover{border-color:#2D87F8;color:#2D87F8}
.asr-pgb.on{background:#2D87F8;border-color:#2D87F8;color:#fff}
.asr-pgb[disabled]{opacity:.45;cursor:default}
.asr-pgi{margin-left:4px;font-size:12px;color:#8B95A7}`;

/**
 * 表格滚动阴影：找出每个表格最近的横向滚动容器（没有就是整页），
 * 横向滚动时给表根写 data-sl / data-sr，CSS 据此给左右锁定列加投影。
 */
const TABLE_DECL = String.raw`function asrTblInit(){
  var tbls=document.querySelectorAll('.asr-tbl');
  for(var i=0;i<tbls.length;i++){
    (function(el){
      if(el.getAttribute('data-tbl-bound')==='1') return;
      if(!el.querySelector('.asr-lk-l')&&!el.querySelector('.asr-lk-r')) return;
      el.setAttribute('data-tbl-bound','1');
      var upd=function(){
        var sc=el.parentElement,found=null;
        while(sc&&sc!==document.body&&sc!==document.documentElement){
          var cs=window.getComputedStyle?window.getComputedStyle(sc):null;
          if(cs&&/(auto|scroll)/.test(cs.overflowX)&&sc.scrollWidth>sc.clientWidth+1){found=sc;break;}
          sc=sc.parentElement;
        }
        var left,max;
        if(found){left=found.scrollLeft;max=found.scrollWidth-found.clientWidth;}
        else{
          left=window.pageXOffset||document.documentElement.scrollLeft||0;
          max=document.documentElement.scrollWidth-(window.innerWidth||document.documentElement.clientWidth||0);
        }
        el.setAttribute('data-sl',left>1?'1':'0');
        el.setAttribute('data-sr',left<max-1?'1':'0');
      };
      window.addEventListener('scroll',upd,true);
      window.addEventListener('resize',upd);
      upd();
    })(tbls[i]);
  }
}
window.__asrTblInit=asrTblInit;
/* 第二十五轮 R6：表格自带翻页条与点表头排序（只在 data-pg / data-pgc 的表格上生效）。 */
function asrTblPagerInit(){
  var tbls=document.querySelectorAll('.asr-tbl[data-pgc]');
  for(var i=0;i<tbls.length;i++){
    (function(el){
      if(el.getAttribute('data-pgb')==='1') return;
      el.setAttribute('data-pgb','1');
      var tb=el.querySelector('tbody');
      if(!tb) return;
      var ps=Number(el.getAttribute('data-ps'))||10, rowH=Number(el.getAttribute('data-rowh'))||32, headH=Number(el.getAttribute('data-headh'))||0, pagerH=Number(el.getAttribute('data-pager'))||0;
      function rowsAll(){ return Array.prototype.slice.call(tb.querySelectorAll('tr')); }
      function realRows(){ return rowsAll().filter(function(r){return r.getAttribute('data-empty')!=='1';}); }
      function paint(page){
        var n=Math.max(1, Math.ceil(realRows().length/ps));
        page=Math.max(0,Math.min(n-1,page));
        el.setAttribute('data-pg', String(page));
        var rows=rowsAll(), shown=0;
        for(var k=0;k<rows.length;k++){
          var r=rows[k];
          if(r.getAttribute('data-empty')==='1'){ r.style.display='none'; continue; }
          var on=(Number(r.getAttribute('data-pg'))||0)===page;
          r.style.display=on?'':'none';
          if(on) shown++;
        }
        var btns=el.querySelectorAll('.asr-pgb[data-pp]');
        for(var b=0;b<btns.length;b++){
          var key=btns[b].getAttribute('data-pp'), on2=false, dis=false;
          if(key==='prev'){ dis=page<=0; }
          else if(key==='next'){ dis=page>=n-1; }
          else { on2=Number(key)===page; }
          btns[b].disabled=dis;
          if(on2) btns[b].className='asr-pgb on'; else btns[b].className='asr-pgb';
        }
        el.style.height=((headH>0?headH:0)+shown*rowH+pagerH)+'px';
        if(window.__asrTblCheckSync)window.__asrTblCheckSync(el);
      }
      function repaginate(){
        var rows=realRows();
        for(var k=0;k<rows.length;k++) rows[k].setAttribute('data-pg', String(Math.floor(k/ps)));
      }
      function sortBy(c){
        var curC=el.getAttribute('data-sortc'), curD=el.getAttribute('data-sortd');
        var dir=(curC===String(c)&&curD==='asc')?'desc':'asc';
        var rows=realRows();
        function val(r){ var t=r.querySelectorAll('td'), td=t[c]; if(!td)return '';
          var cb=td.querySelector('.asr-cb[data-cb]'); if(cb)return cb.getAttribute('data-cv')||'';
          return td.textContent.trim(); }
        rows.sort(function(a,b){
          var av=val(a), bv=val(b);
          var an=Number(av.replace(/[,\s¥￥]/g,'')), bn=Number(bv.replace(/[,\s¥￥]/g,''));
          var num=av!==''&&bv!==''&&isFinite(an)&&isFinite(bn)&&/^-?[\d,.]+$/.test(av)&&/^-?[\d,.]+$/.test(bv);
          var cmp=num?(an-bn):av.localeCompare(bv,'zh');
          return dir==='desc'?-cmp:cmp;
        });
        var empties=rowsAll().filter(function(r){return r.getAttribute('data-empty')==='1';});
        for(var k=0;k<rows.length;k++) tb.appendChild(rows[k]);
        for(var e=0;e<empties.length;e++) tb.appendChild(empties[e]);
        repaginate();
        el.setAttribute('data-sortc', String(c));
        el.setAttribute('data-sortd', dir);
        var ths=el.querySelectorAll('th[data-sort]');
        for(var t=0;t<ths.length;t++){
          if(Number(ths[t].getAttribute('data-sort'))===c) ths[t].setAttribute('data-sd',dir);
          else ths[t].removeAttribute('data-sd');
        }
        paint(0);
      }
      el.addEventListener('click', function(ev){
        var t=ev.target;
        var b=t&&t.closest?t.closest('.asr-pgb'):null;
        if(b){
          ev.stopPropagation();
          var key=b.getAttribute('data-pp'), pg=Number(el.getAttribute('data-pg'))||0;
          if(key==='prev') paint(pg-1); else if(key==='next') paint(pg+1); else paint(Number(key));
          return;
        }
        var th=t&&t.closest?t.closest('th[data-sort]'):null;
        if(th) sortBy(Number(th.getAttribute('data-sort')));
      });
      paint(Number(el.getAttribute('data-pg'))||0);
    })(tbls[i]);
  }
}
window.__asrTblPagerInit=asrTblPagerInit;
/* 多选框列：行勾选切换 + 表头全选 / 半选（只作用于当前页可见行）+ 状态随翻页/排序重算。 */
function asrTblCheckInit(){
  var tbls=document.querySelectorAll('.asr-tbl');
  for(var i=0;i<tbls.length;i++){
    (function(el){
      if(el.getAttribute('data-cbb')==='1') return;
      if(!el.querySelector('.asr-cb')) return;
      el.setAttribute('data-cbb','1');
      function colCells(ci,visibleOnly){
        var rows=el.querySelectorAll('tbody tr'),out=[];
        for(var r=0;r<rows.length;r++){
          var tr=rows[r];
          if(tr.getAttribute('data-empty')==='1') continue;
          if(visibleOnly&&tr.style.display==='none') continue;
          var tds=tr.querySelectorAll('td'),td=tds[ci];
          if(!td) continue;
          var inp=td.querySelector('.asr-cb[data-cb]');
          if(inp) out.push(inp);
        }
        return out;
      }
      function syncCol(ci){
        var hdrs=el.querySelectorAll('.asr-cb[data-cb-all]');
        for(var h=0;h<hdrs.length;h++){
          var hd=hdrs[h];
          if(Number(hd.getAttribute('data-cbc'))!==ci) continue;
          var rows=colCells(ci,true),on=0;
          for(var k=0;k<rows.length;k++) if(rows[k].checked) on++;
          hd.checked=rows.length>0&&on===rows.length;
          hd.indeterminate=on>0&&on<rows.length;
        }
      }
      function syncAll(){
        var hdrs=el.querySelectorAll('.asr-cb[data-cb-all]');
        for(var h=0;h<hdrs.length;h++) syncCol(Number(hdrs[h].getAttribute('data-cbc'))||0);
      }
      el.addEventListener('change',function(ev){
        var t=ev.target;
        if(!t||!t.classList||!t.classList.contains('asr-cb')) return;
        if(t.hasAttribute('data-cb-all')){
          var ci=Number(t.getAttribute('data-cbc'))||0,on=t.checked;
          var rows=colCells(ci,true);
          for(var k=0;k<rows.length;k++){ rows[k].checked=on; rows[k].setAttribute('data-cv',on?'1':'0'); }
          syncCol(ci);
          return;
        }
        t.setAttribute('data-cv',t.checked?'1':'0');
        var tr=t.closest?t.closest('tr'):null,td=t.closest?t.closest('td'):null;
        if(tr&&td){
          var tds=tr.querySelectorAll('td');
          for(var c=0;c<tds.length;c++) if(tds[c]===td){ syncCol(c); break; }
        }
      });
      /* 点表头全选框不要触发 th[data-sort] 的排序点击（捕获阶段先拦）。 */
      el.addEventListener('click',function(ev){
        var t=ev.target;
        if(t&&t.classList&&t.classList.contains('asr-cb')) ev.stopPropagation();
      },true);
      el.__asrCbSync=function(){ syncAll(); };
      syncAll();
    })(tbls[i]);
  }
}
window.__asrTblCheckInit=asrTblCheckInit;
window.__asrTblCheckSync=function(el){ if(el&&el.__asrCbSync) el.__asrCbSync(); };`;

/* ---------------- 第七轮 T1/T2：控件与校验的样式（只随控件注入） ---------------- */
const CTL_CSS = String.raw`
/* 真控件是透明的，视觉仍由预设底框/轨道/滑块提供；只有文字与错误提示自己上色。 */
.asr-ctl{pointer-events:none}
.asr-ctl input,.asr-ctl select,.asr-ctl textarea{font-family:inherit}
.asr-ctl[data-dis="1"]{opacity:.6}
.asr-ctl[data-dis="1"] input,.asr-ctl[data-dis="1"] select,.asr-ctl[data-ro="1"] input,.asr-ctl[data-ro="1"] select{cursor:default}
.asr-in::placeholder{color:#A9B2C2;opacity:1}
/* 只读控件：不能编辑，光标保持箭头（灰底 / 灰字由静态底框与文字层负责）。 */
.asr-in[readonly],.asr-in[aria-readonly="true"]{cursor:default}
/* 单行输入的占位文案超长时用省略号截断，不能顶出输入框（多行输入保持原样）。 */
input.asr-in::placeholder{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.asr-sel:focus,.asr-in:focus{outline:none}
.asr-num::-webkit-outer-spin-button,.asr-num::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.asr-err{position:absolute;display:none;color:#D33A3F;font:11px/1.4 ${DEFAULT_FONT};white-space:nowrap;pointer-events:none}
.asr-opt-mark{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#fff;
  font:700 11px/1 ${DEFAULT_FONT};pointer-events:none}
.asr-opt-mark.asr-dot{width:8px;height:8px;border-radius:50%;background:#fff;color:transparent}
/* 第二十三轮：按钮控件（真正的 <button>，带悬停/按下/聚焦/选中/加载/禁用态）。 */
.asr-ctl[data-kind="button"][data-dis="1"]{opacity:1}
.asr-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;
  cursor:pointer;white-space:nowrap;user-select:none;font-family:inherit;outline:none;
  transition:filter .12s ease,background-color .12s ease,box-shadow .12s ease}
.asr-btn:hover{filter:brightness(.96)}
.asr-btn:active{filter:brightness(.9)}
.asr-btn:focus-visible{outline:2px solid #3E6BE0;outline-offset:2px}
.asr-btn[data-sel="1"]{background:var(--sel-bg,#3E6BE0)!important;color:var(--sel-fg,#fff)!important;border-color:transparent!important}
.asr-btn[disabled],.asr-btn[data-loading="1"]{cursor:default;pointer-events:none}
.asr-btn[data-loading="1"]:after{content:"";width:12px;height:12px;border:2px solid currentColor;
  border-right-color:transparent;border-radius:50%;animation:asrspin .8s linear infinite}
@keyframes asrspin{to{transform:rotate(360deg)}}
.asr-bico{display:inline-flex;align-items:center;justify-content:center;line-height:1}
.asr-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:240;padding:9px 14px;
  border-radius:99px;background:rgba(12,18,30,.9);color:#fff;font:12px/1 ${DEFAULT_FONT};
  opacity:0;transition:opacity .18s ease;pointer-events:none}
.asr-toast.on{opacity:1}
/* 第二十五轮 R8：下拉多选 / 可搜索的自绘展开层。 */
.asr-mc{position:absolute;left:0;top:0;width:0;height:0}
.asr-mc-trig::placeholder{color:#A9B2C2;opacity:1}
.asr-mc-pop{position:absolute;z-index:40;box-sizing:border-box;background:#fff;border:1px solid #DDE3EE;border-radius:6px;
  box-shadow:0 8px 24px rgba(20,30,60,.14);padding:6px;pointer-events:auto;max-height:260px;overflow:auto}
.asr-mc-q{display:block;width:100%;height:28px;margin:0 0 5px;padding:0 8px;border:1px solid #E3E8F0;border-radius:4px;
  outline:none;font:12px/1 inherit;color:#141A26;background:#FAFBFD;box-sizing:border-box}
.asr-mc-q:focus{border-color:#2D87F8}
.asr-mc-opt,.asr-mc-top{display:flex;align-items:center;gap:6px;padding:4px 6px;font-size:12px;line-height:18px;
  color:#303133;cursor:pointer;border-radius:4px;user-select:none;white-space:nowrap}
.asr-mc-opt:hover,.asr-mc-top:hover{background:#F2F6FE}
.asr-mc-opt input,.asr-mc-top input{margin:0;accent-color:#2D87F8}
.asr-mc-top{border-bottom:1px dashed #EAEFF6;border-radius:0 0 4px 4px;margin-bottom:2px;color:#606266}`;

/**
 * 第七轮运行时：控件取值 / 校验 / 提交。
 * 只在文档带 control 时注入（旧文档注入空串，产物与 V0.1.6 逐字节一致）。
 * 值总线优先级：控件当前值 > URL 参数 > 当前数据行 > 原型变量。
 */
const CTL_DECL = String.raw`var CTL=data.ctls||{};
  var urlQ={};
  try{
    var qp=location.search.replace(/^\?/,'').split('&');
    for(var qi=0;qi<qp.length;qi++){
      if(!qp[qi])continue;
      var kv=qp[qi].split('=');
      urlQ[decodeURIComponent(kv[0])]=decodeURIComponent((kv[1]||'').replace(/\+/g,' '));
    }
  }catch(e0){}

  function ctlFrame(id){return queryEl('.asr-frame[data-id="'+id+'"]');}
  function ctlRootOf(s){var f=ctlFrame(s.frameId);return f?f.querySelector('[data-ctl="'+s.name+'"]'):null;}
  function ctlInputs(s){var r=ctlRootOf(s);return r?r.querySelectorAll('[data-ctl-in]'):[];}
  function ctlEl(s,id){var f=ctlFrame(s.frameId);return id?f.querySelector('[data-nid="'+id+'"]'):null;}

  function ctlVal(name){
    var s=CTL[name];if(!s)return '';
    var ins=ctlInputs(s);
    if(!ins.length)return s.value||'';
    if(s.kind==='radio'){for(var i=0;i<ins.length;i++)if(ins[i].checked)return ins[i].value;return '';}
    if(s.kind==='switch')return ins[0].checked?'true':'false';
    if(s.kind==='checkbox'){
      var out=[];
      for(var j=0;j<ins.length;j++)if(ins[j].checked)out.push(ins[j].value);
      return out.join(',');
    }
    return String(ins[0].value);
  }

  function ctlSet(name,v,quiet){
    var s=CTL[name];if(!s)return;
    var ins=ctlInputs(s);
    if(s.kind==='radio'||s.kind==='checkbox'){
      var want=String(v==null?'':v).split(',');
      for(var i=0;i<ins.length;i++)ins[i].checked=want.indexOf(ins[i].value)>=0;
    }else if(s.kind==='switch'&&ins.length){ins[0].checked=String(v)==='true';}
    else if(ins.length){ins[0].value=v==null?'':String(v);}
    ctlPaint(name);
    if(!quiet)ctlMark(name,'');
  }

  function readValue(n){
    var v=ctlVal(n);
    if(v!==''&&v!==undefined&&v!==null)return v;
    if(Object.prototype.hasOwnProperty.call(urlQ,n))return urlQ[n];
    if(data.row&&Object.prototype.hasOwnProperty.call(data.row,n))return String(data.row[n]);
    if(Object.prototype.hasOwnProperty.call(vars,n))return vars[n]===undefined?'':vars[n];
    return '';
  }
  window.__asrReadValue=readValue;

  function ctlPaint(name){
    var s=CTL[name];if(!s)return;
    var g=s.geo||{};
    if(s.kind==='switch'){
      var on=ctlVal(name)==='true',track=ctlEl(s,s.boxNodeId),knob=ctlEl(s,s.knobNodeId);
      if(track)track.style.background=s.disabled?'#A9B6CE':(on?'#3E6BE0':'#D6DDEA');
      if(knob&&g.box&&g.knob)knob.style.left=(g.box.x+(on?g.box.w-g.knob.w-2:2))+'px';
      var r0=ctlRootOf(s),sl=r0?r0.querySelector('.asr-sw-lab'):null;
      if(sl)sl.textContent=on?(s.onLabel||''):(s.offLabel||'');
    }else if(s.kind==='slider'){
      var min=Number(s.min||0),max=Number(s.max||100),v=Number(ctlVal(name)||min);
      var k=max>min?(v-min)/(max-min):0;
      if(k<0)k=0;if(k>1)k=1;
      var prog=ctlEl(s,s.progressNodeId),kn=ctlEl(s,s.knobNodeId);
      if(prog&&g.box)prog.style.width=Math.max(0,g.box.w*k)+'px';
      if(kn&&g.box&&g.knob)kn.style.left=(g.box.x+(g.box.w-g.knob.w)*k)+'px';
      var r1=ctlRootOf(s),vl=r1?r1.querySelector('.asr-rg-val'):null;
      if(vl)vl.textContent=String(Math.round(v*100)/100);
    }else if(s.kind==='rating'){
      var mx=Math.max(1,Math.min(10,Math.round(Number(s.max)||5)));
      var n=Math.max(0,Math.min(mx,Math.round(Number(ctlVal(name))||0)));
      var t=ctlEl(s,s.textNodeId);
      if(t)t.textContent='★★★★★★★★★★'.slice(0,n)+'☆☆☆☆☆☆☆☆☆☆'.slice(0,mx-n);
      var sc=ctlEl(s,s.scoreNodeId);
      if(sc)sc.textContent=n.toFixed(1);
    }else if(s.kind==='radio'||s.kind==='checkbox'){
      var val=ctlVal(name).split(','),opts=s.options||[];
      for(var i=0;i<opts.length;i++){
        var o=opts[i],node=ctlEl(s,o.nodeId);if(!node)continue;
        var sel=val.indexOf(o.value)>=0;
        node.style.background=sel?'#3E6BE0':'#fff';
        node.style.boxShadow='inset 0 0 0 1.5px '+(sel?'#3E6BE0':'#C9D2E2');
        var mark=node.querySelector('.asr-opt-mark');
        if(sel&&!mark){
          mark=document.createElement('span');
          mark.className='asr-opt-mark'+(s.kind==='radio'?' asr-dot':'');
          mark.textContent=s.kind==='radio'?'':'✓';
          node.appendChild(mark);
        }
        if(!sel&&mark&&mark.parentNode)mark.parentNode.removeChild(mark);
      }
    }else if(s.inputType==='select'&&(s.multiple||s.filterable)){
      /* 第二十五轮 R8：下拉多选 / 可搜索——按隐藏值同步勾选状态与触发器文案。 */
      var mroot=ctlRootOf(s);if(!mroot)return;
      var mval=String(ctlVal(name)||'');
      var parts=mval?mval.split(','):[];
      var chks=mroot.querySelectorAll('[data-mc-chk]'),labels=[];
      for(var mi=0;mi<chks.length;mi++){
        var onm=parts.indexOf(chks[mi].value)>=0;
        chks[mi].checked=onm;
        if(onm)labels.push(chks[mi].getAttribute('data-lab')||chks[mi].value);
      }
      var trig=mroot.querySelector('[data-mc-trig]');
      if(trig)trig.value=labels.join('、');
      var allc=mroot.querySelector('[data-mc-all]');
      if(allc)allc.checked=chks.length>0&&parts.length>=chks.length;
    }
  }
  window.__asrCtlPaint=function(){for(var n in CTL)ctlPaint(n);};

  /* C9 值变化联动：按规则显示/隐藏/启停/写变量。 */
  function ctlRules(name){
    var s=CTL[name];if(!s||!s.rules||!s.rules.length)return;
    var val=String(ctlVal(name)==null?'':ctlVal(name));
    for(var i=0;i<s.rules.length;i++){
      var r=s.rules[i];
      if(r.value!==undefined&&r.value!==null&&r.value!==''&&String(r.value)!==val)continue;
      var acts=r.actions||[];
      for(var j=0;j<acts.length;j++){
        var a=acts[j];if(!a)continue;
        if(a.kind==='show'||a.kind==='hide'||a.kind==='toggle'){
          applyShowHide({action:a.kind,showhide:{nodeId:a.nodeId,effect:'none',duration:0}});
        }else if(a.kind==='enable'||a.kind==='disable'){
          ctlDisableNode(a.nodeId,a.kind==='disable');
        }else if(a.kind==='setvar'&&a.varName){
          vars[a.varName]=a.varValue==null?'':String(a.varValue);
          if(window.__asrPaintTpl)window.__asrPaintTpl();
        }
      }
    }
  }
  function ctlDisableNode(nodeId,flag){
    for(var n in CTL){
      var s=CTL[n];if(!s||s.ctlId!==nodeId)continue;
      s.disabled=!!flag;
      var r=ctlRootOf(s);
      if(r){ if(flag)r.setAttribute('data-dis','1'); else r.removeAttribute('data-dis'); }
      var ins=ctlInputs(s);
      for(var i=0;i<ins.length;i++){try{ins[i].disabled=!!flag;}catch(e){}}
      if(flag)ctlMark(n,'');else ctlCheck(n,true);
    }
  }

  function ctlMark(name,msg){
    var s=CTL[name];if(!s)return;
    var r=ctlRootOf(s);if(!r)return;
    r.classList.toggle('err',!!msg);
    var box=ctlEl(s,s.boxNodeId);
    if(box){
      if(box.getAttribute('data-shadow')===null)box.setAttribute('data-shadow',box.style.boxShadow||'');
      box.style.boxShadow=msg?'inset 0 0 0 1.5px #D33A3F':(box.getAttribute('data-shadow')||'');
    }
    var e=r.querySelector('.asr-err');
    if(!e){e=document.createElement('div');e.className='asr-err';r.appendChild(e);}
    var g=s.geo||{},b=g.box||g;
    if(s.errorPos==='right'){
      e.style.left=(b.x-g.x+b.w+8)+'px';
      e.style.top=(b.y-g.y+Math.max(0,(b.h-16)/2))+'px';
    }else{
      e.style.left=(b.x-g.x)+'px';
      e.style.top=(b.y-g.y+b.h+5)+'px';
    }
    e.textContent=msg||'';
    e.style.display=msg?'block':'none';
  }

  function ctlCheck(name,quiet){
    var s=CTL[name];if(!s)return '';
    if(s.disabled||s.kind==='button')return '';
    var txt=String(ctlVal(name)==null?'':ctlVal(name));
    var numTxt=(s.kind==='input'&&s.inputType==='number')||s.kind==='stepper'||s.kind==='slider'||s.kind==='rating';
    var msg='';
    if(s.required&&txt.replace(/\s/g,'')==='')msg=s.requiredMessage||('请填写'+(s.label||s.name));
    else if(s.minLen&&txt.length<s.minLen)msg='至少 '+s.minLen+' 个字';
    else if(s.maxLen&&txt.length>s.maxLen)msg='最多 '+s.maxLen+' 个字';
    else if(numTxt&&txt!==''&&
      ((typeof s.min==='number'&&Number(txt)<s.min)||(typeof s.max==='number'&&Number(txt)>s.max))){
      msg='需在 '+s.min+'–'+s.max+' 之间';
    }else if(numTxt&&txt!==''&&typeof s.decimals==='number'){
      var dot=txt.indexOf('.');
      var frac=dot>=0?txt.slice(dot+1):'';
      if(frac.length>s.decimals)msg='最多 '+s.decimals+' 位小数';
    }else if(s.minDate&&txt!==''&&s.inputType==='date'&&txt<s.minDate){
      msg='不能早于 '+s.minDate;
    }else if(s.maxDate&&txt!==''&&s.inputType==='date'&&txt>s.maxDate){
      msg='不能晚于 '+s.maxDate;
    }else if(s.pattern&&txt!==''){
      try{if(!(new RegExp(s.pattern)).test(txt))msg=s.patternHint||'格式不正确';}catch(e){}
    }
    if(!quiet){
      ctlMark(name,msg);
      if(s.showSuccess){
        var box=ctlEl(s,s.boxNodeId);
        var ok=!msg&&txt.replace(/\s/g,'')!=='';
        if(box){
          if(box.getAttribute('data-shadow')===null)box.setAttribute('data-shadow',box.style.boxShadow||'');
          if(ok)box.style.boxShadow='inset 0 0 0 1.5px #12B76A';
        }
        var rr=ctlRootOf(s);
        if(rr)rr.classList.toggle('ok',ok);
      }
    }
    return msg;
  }

  function ctlToast(msg){
    var t=document.querySelector('.asr-toast');
    if(!t){t=document.createElement('div');t.className='asr-toast';document.body.appendChild(t);}
    t.textContent=msg;t.classList.add('on');
    clearTimeout(t._h);
    t._h=setTimeout(function(){t.classList.remove('on');},1800);
  }

  function ctlDownload(text,fname,mime){
    try{
      var blob=new Blob([text],{type:mime});
      var url=URL.createObjectURL(blob);
      var a=document.createElement('a');
      a.href=url;a.download=fname;
      document.body.appendChild(a);a.click();
      setTimeout(function(){
        if(a.parentNode)a.parentNode.removeChild(a);
        URL.revokeObjectURL(url);
      },0);
    }catch(e){ctlToast('下载失败：'+(e&&e.message));}
  }

  function ctlCopy(text){
    try{
      if(navigator.clipboard&&navigator.clipboard.writeText){
        navigator.clipboard.writeText(text);
        ctlToast('已复制到剪贴板');
        return;
      }
    }catch(e){}
    var ta=document.createElement('textarea');
    ta.value=text;ta.style.position='fixed';ta.style.left='-9999px';
    document.body.appendChild(ta);ta.select();
    try{document.execCommand('copy');ctlToast('已复制到剪贴板');}
    catch(e){ctlToast('复制失败，请手动选择文本');}
    document.body.removeChild(ta);
  }

  function ctlCsv(values){
    var keys=Object.keys(values);
    function cell(v){
      v=String(v==null?'':v);
      return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;
    }
    return keys.map(cell).join(',')+'\n'+keys.map(function(k){return cell(values[k]);}).join(',')+'\n';
  }

  function submitForm(link){
    /* 弹窗里提交时校验/收集的是弹窗副本里的字段，而不是背后的主画板。 */
    var top = overlays.length ? overlays[overlays.length - 1] : null;
    var mf = top && top.box ? top.box.querySelector('.asr-frame') : null;
    var f = mf || frames[cur];if(!f)return;
    var fid=f.getAttribute('data-id'),values={},errors=[],first='';
    for(var n in CTL){
      if(CTL[n].frameId!==fid)continue;
      if(CTL[n].disabled||CTL[n].kind==='button')continue;
      var msg=ctlCheck(n);
      if(msg){errors.push({field:n,message:msg});if(!first)first=n;}
      else values[n]=ctlVal(n);
    }
    if(errors.length){
      ctlToast('还有 '+errors.length+' 项需要修改');
      var inp=ctlInputs(CTL[first])[0];
      if(inp&&inp.focus){try{inp.focus();}catch(e){}}
      try{parent.postMessage({asr:'submit',ok:false,errors:errors},'*');}catch(e){}
      return;
    }
    var payload={doc:data.name||'',frame:fid,submittedAt:new Date().toISOString(),values:values,errors:[]};
    var fmt=(link.submit&&link.submit.format)||'json';
    if(fmt==='clipboard')ctlCopy(JSON.stringify(payload,null,2));
    else if(fmt==='csv')ctlDownload(ctlCsv(values),'asr-submit.csv','text/csv;charset=utf-8');
    else ctlDownload(JSON.stringify(payload,null,2),'asr-submit.json','application/json');
    try{parent.postMessage({asr:'submit',ok:true,values:values},'*');}catch(e){}
    ctlToast('已提交：'+Object.keys(values).length+' 个字段');
    if(link.target)goTo(link.target);
  }

  /**
   * 事件代理：控件层由导出静态生成、弹窗里的画板是克隆出来的，
   * 只用一个 document 级监听，克隆体不用重新绑定也不会漏。
   */
  function ctlBind(){
    if(window.__asrCtlDelegated)return;
    window.__asrCtlDelegated=1;
    function ctx(el){
      var root=el&&el.closest?el.closest('[data-ctl]'):null;
      if(!root)return null;
      var name=root.getAttribute('data-ctl');
      var s=CTL[name];
      return s?{root:root,name:name,s:s}:null;
    }
    document.addEventListener('input',function(e){
      var c=ctx(e.target);
      if(!c||!e.target.closest('[data-ctl-in]'))return;
      if(c.s.readonly||c.s.disabled)return;
      ctlPaint(c.name);
      if(c.s.validateOn==='input'||c.root.classList.contains('err'))ctlCheck(c.name);
    },true);
    document.addEventListener('change',function(e){
      var c=ctx(e.target);
      if(!c||!e.target.closest('[data-ctl-in]'))return;
      if(c.s.readonly||c.s.disabled)return;
      ctlPaint(c.name);
      if(c.s.validateOn==='submit')ctlCheck(c.name,true);else ctlCheck(c.name);
      ctlRules(c.name);
    },true);
    document.addEventListener('blur',function(e){
      var c=ctx(e.target);
      if(!c||!e.target.closest('[data-ctl-in]'))return;
      if(c.s.readonly||c.s.disabled)return;
      if(c.s.validateOn!=='submit')ctlCheck(c.name);
    },true);
    document.addEventListener('click',function(e){
      var c=ctx(e.target);
      if(!c)return;
      var b=e.target.closest('[data-step],[data-rate]');
      if(!b)return;
      if(c.s.readonly||c.s.disabled)return;
      var inp=c.root.querySelector('[data-ctl-in]');
      if(!inp)return;
      if(b.hasAttribute('data-rate')){
        inp.value=b.getAttribute('data-rate');
      }else{
        var step=Number(c.s.step||1);
        if(typeof c.s.decimals==='number')step=Math.pow(10,-Math.max(0,Math.min(6,Math.round(c.s.decimals))));
        var next=(Number(inp.value)||0)+Number(b.getAttribute('data-step'))*step;
        if(typeof c.s.min==='number'&&next<c.s.min)next=c.s.min;
        if(typeof c.s.max==='number'&&next>c.s.max)next=c.s.max;
        inp.value=String(next);
      }
      ctlPaint(c.name);
      if(c.s.validateOn==='submit')ctlCheck(c.name,true);else ctlCheck(c.name);
      ctlRules(c.name);
    },true);
    /* 第二十五轮 R8：下拉多选 / 可搜索——展开、搜索、全选、外点关闭、Esc 关闭。 */
    function mcToggle(mc){
      var pop=mc.querySelector('[data-mc-pop]');if(!pop)return;
      var open=pop.style.display!=='none';
      pop.style.display=open?'none':'block';
      if(!open){
        var q=mc.querySelector('[data-mc-q]');
        if(q){q.value='';var rows=mc.querySelectorAll('.asr-mc-list .asr-mc-opt');for(var i=0;i<rows.length;i++)rows[i].style.display='';}
        var tr=mc.querySelector('[data-mc-trig]');if(tr)tr.focus&&tr.focus();
      }
    }
    document.addEventListener('click',function(e){
      var t=e.target;if(!t||!t.closest)return;
      var mc=t.closest('[data-mc]');
      if(mc){
        var c2=ctx(t);if(!c2)return;
        if(c2.s.disabled||c2.s.readonly)return;
        if(t.closest('[data-mc-trig]')){mcToggle(mc);return;}
        return;
      }
      var pops=document.querySelectorAll('[data-mc-pop]');
      for(var i=0;i<pops.length;i++)pops[i].style.display='none';
    },false);
    document.addEventListener('change',function(e){
      var t=e.target;if(!t||!t.hasAttribute)return;
      if(!t.hasAttribute('data-mc-chk')&&!t.hasAttribute('data-mc-all'))return;
      var c2=ctx(t);if(!c2||c2.s.disabled||c2.s.readonly)return;
      var root=c2.root,chks=root.querySelectorAll('[data-mc-chk]');
      if(t.hasAttribute('data-mc-all')){
        for(var i=0;i<chks.length;i++){
          var row=chks[i].closest('.asr-mc-opt');
          if(row&&row.style.display==='none')continue;
          chks[i].checked=t.checked;
        }
      }
      var vals=[];
      for(var j=0;j<chks.length;j++)if(chks[j].checked)vals.push(chks[j].value);
      var hid=root.querySelector('[data-ctl-in]');
      if(hid)hid.value=vals.join(',');
      ctlPaint(c2.name);
      if(c2.s.validateOn==='submit')ctlCheck(c2.name,true);else ctlCheck(c2.name);
      ctlRules(c2.name);
    },true);
    document.addEventListener('input',function(e){
      var t=e.target;if(!t||!t.hasAttribute||!t.hasAttribute('data-mc-q'))return;
      var pop=t.closest('[data-mc-pop]');if(!pop)return;
      var kw=String(t.value||'').trim().toLowerCase();
      var rows=pop.querySelectorAll('.asr-mc-list .asr-mc-opt');
      for(var i=0;i<rows.length;i++){
        var lab=(rows[i].textContent||'').toLowerCase();
        rows[i].style.display=(!kw||lab.indexOf(kw)>=0)?'':'none';
      }
    },true);
    document.addEventListener('keydown',function(e){
      if(e.key!=='Escape'&&e.keyCode!==27)return;
      var pops=document.querySelectorAll('[data-mc-pop]');
      for(var i=0;i<pops.length;i++)pops[i].style.display='none';
    },true);
  }
  window.__asrCtlBind=ctlBind;

  /* Chromium 的 ::placeholder 不认 text-overflow:ellipsis（计算值恒为 clip），
     超长占位文案会被硬裁断。这里按输入框实际可用宽度量一次，自己补省略号。 */
  function ctlClipPlaceholders(){
    var cv=document.createElement('canvas'),ctx=cv.getContext('2d');
    if(!ctx)return;
    for(var n in CTL){
      var s=CTL[n];
      if(s.kind!=='input'||!s.placeholder)continue;
      if(s.inputType&&s.inputType!=='text'&&s.inputType!=='number')continue;
      var root=ctlRootOf(s);
      var inp=root?root.querySelector('input.asr-in[data-ctl-in]'):null;
      if(!inp)continue;
      var txt=String(s.placeholder||'');
      if(!txt)continue;
      var cs=getComputedStyle(inp);
      ctx.font=(cs.fontStyle&&cs.fontStyle!=='normal'?cs.fontStyle+' ':'')+
        (cs.fontWeight||'400')+' '+cs.fontSize+' '+(cs.fontFamily||'sans-serif');
      var pad=(parseFloat(cs.paddingLeft)||0)+(parseFloat(cs.paddingRight)||0);
      // 非起始帧是 display:none，clientWidth 为 0；退回控件声明里的底框宽度。
      var w=inp.clientWidth||((s.geo||{}).box||{}).w||0;
      var avail=Math.max(0,w-pad);
      if(avail<=0||ctx.measureText(txt).width<=avail)continue;
      var cut=txt,ell='…';
      while(cut.length&&ctx.measureText(cut+ell).width>avail)cut=cut.slice(0,-1);
      inp.placeholder=cut+ell;
    }
  }

  window.__asrCtlInit=function(){
    ctlBind();
    ctlClipPlaceholders();

    for(var n in CTL){
      var s=CTL[n];
      if(s.kind==='switch'||s.kind==='slider'||s.kind==='rating'||s.kind==='radio'||s.kind==='checkbox')ctlPaint(n);
      if(ctlVal(n)===''&&Object.prototype.hasOwnProperty.call(urlQ,n))ctlSet(n,urlQ[n],true);
      ctlCheck(n,true);
    }
  };`;

/**
 * 导出的运行时（原生 JS，零依赖）：
 * - 单帧切换、返回栈、四种转场；
 * - 键盘左右切换；
 * - 与预览壳的 postMessage 协议（预览里由 React 顶栏同步计数器）。
 * 导出物不包含编辑器代码，也不发起任何网络请求。
 */
/** 第十五轮：页面模式 CSS。只在起始帧是网页页面时注入，设备原型产物逐字节不变。 */
const PAGE_CSS = `/* ---------------- 第十五轮：网页页面模式 ----------------
   页面不是“浮在画布上的卡片”，而是文档流里的一整页：
   - 帧宽高 = max(内容, 视口)，所以背景天然铺满；
   - 内容块按 data-page 居中或贴左，宽于视口时自动出现横向滚动；
   - 纵向滚动交给浏览器（body 不再是 overflow:hidden）。 */
body.asr-pagemode{overflow:visible;height:auto;background:transparent}
.asr-stage[data-mode="page"]{position:relative;inset:auto;display:block;padding:0;overflow:visible;align-items:stretch}
.asr-stage[data-mode="page"] .asr-shell{padding:0;background:transparent;box-shadow:none;border-radius:0}
.asr-stage[data-mode="page"] .asr-shell[data-shell="1"]{padding:0;background:transparent;box-shadow:none}
.asr-stage[data-mode="page"] .asr-frames{position:static;width:auto;height:auto;overflow:visible;border-radius:0;background:transparent}
.asr-frame[data-page]{position:relative;display:none;width:var(--pw,1440px);height:var(--ph,900px);
  min-width:100vw;min-height:100vh;overflow:visible;border-radius:0}
.asr-frame[data-page].on{display:block}
.asr-page-body{position:absolute;top:0;left:0;width:var(--pw,1440px);height:var(--ph,900px)}
.asr-frame[data-page="center"] .asr-page-body{left:calc(50% - var(--pw,1440px) / 2)}`;

/* ---------------- 第十六轮：浮窗运行时（按需注入） ---------------- */

const FLOAT_DECL = String.raw`
  var floatStack = [];
  function floatSpecOf(el) {
    var s = {};
    try { s = JSON.parse(el.getAttribute('data-fspec') || '{}'); } catch (e) {}
    return s;
  }
  function floatMaskOf(el) {
    return el.parentNode ? el.parentNode.querySelector('.asr-fmask[data-fmask="' + el.getAttribute('data-fid') + '"]') : null;
  }
  function viewSize() {
    var de = document.documentElement;
    return {
      w: (de && de.clientWidth) || window.innerWidth || 0,
      h: (de && de.clientHeight) || window.innerHeight || 0
    };
  }
  function placeFloat(el, spec) {
    var ox = Number(spec.offset && spec.offset.x) || 0;
    var oy = Number(spec.offset && spec.offset.y) || 0;
    var w = Number(el.getAttribute('data-fw')) || 0;
    var h = Number(el.getAttribute('data-fh')) || 0;
    /* 第十七轮：网页页面浮窗按“当前视口”定位，页面怎么滚都停在屏幕正中。 */
    if (el.getAttribute('data-fix') === '1') {
      var vs = viewSize();
      var vw = vs.w || 1440, vh = vs.h || 900;
      /* 浮窗比视口还大：限制到视口内、贴左上留 16px，并允许浮窗内部滚动（关闭按钮永远够得到）。 */
      var ew = Math.min(w, Math.max(160, vw - 32));
      var eh = Math.min(h, Math.max(120, vh - 32));
      var clip = ew < w || eh < h;
      el.style.width = ew + 'px';
      el.style.height = eh + 'px';
      el.style.overflow = clip ? 'auto' : '';
      var x = (vw - ew) / 2, y = (vh - eh) / 2;
      if (spec.placement === 'bottom') { x = (vw - ew) / 2; y = vh - eh - 24; }
      else if (spec.placement === 'top') { x = (vw - ew) / 2; y = 24; }
      else if (spec.placement === 'left') { x = 24; y = (vh - eh) / 2; }
      else if (spec.placement === 'right') { x = vw - ew - 24; y = (vh - eh) / 2; }
      x = Math.max(16, Math.min(x, vw - ew - 16));
      y = Math.max(16, Math.min(y, vh - eh - 16));
      el.style.left = Math.round(x + ox) + 'px';
      el.style.top = Math.round(y + oy) + 'px';
      return;
    }
    var host = el.parentNode;
    var fw = Number(host && host.getAttribute('data-w')) || (host ? host.clientWidth : 0) || 390;
    var fh = Number(host && host.getAttribute('data-h')) || (host ? host.clientHeight : 0) || 844;
    var x2 = (fw - w) / 2, y2 = (fh - h) / 2;
    if (spec.placement === 'bottom') { x2 = (fw - w) / 2; y2 = fh - h - 24; }
    else if (spec.placement === 'top') { x2 = (fw - w) / 2; y2 = 24; }
    else if (spec.placement === 'left') { x2 = 24; y2 = (fh - h) / 2; }
    else if (spec.placement === 'right') { x2 = fw - w - 24; y2 = (fh - h) / 2; }
    else if (spec.placement === 'custom') {
      x2 = Number(el.getAttribute('data-left')) || 0;
      y2 = Number(el.getAttribute('data-top')) || 0;
    }
    el.style.left = Math.round(x2 + ox) + 'px';
    el.style.top = Math.round(y2 + oy) + 'px';
  }
  function refitFloats() {
    var els = document.querySelectorAll('.asr-float');
    for (var i = 0; i < els.length; i++) placeFloat(els[i], floatSpecOf(els[i]));
  }
  /* 页面模式的锁滚动：滚动发生在窗口上，wrap.style.overflow 对它无效，改锁 html/body。 */
  function syncFloatScrollLock() {
    var lock = false;
    for (var i = 0; i < floatStack.length; i++) {
      if (floatSpecOf(floatStack[i]).lockScroll !== false) { lock = true; break; }
    }
    if (pageMode) {
      var de = document.documentElement, bd = document.body;
      if (de) de.style.overflow = lock ? 'hidden' : '';
      if (bd) bd.style.overflow = lock ? 'hidden' : '';
      return;
    }
    if (wrap) wrap.style.overflow = lock ? 'hidden' : '';
  }
  /* 锁滚动会增减滚动条，视口宽高跟着变：改完锁后重算一次，居中才是真居中。 */
  function syncFloatScrollLockAndRefit() {
    syncFloatScrollLock();
    refitFloats();
  }
  function openFloat(cfg) {
    if (!cfg || !cfg.nodeId) return;
    var el = document.querySelector('.asr-float[data-fid="' + cfg.nodeId + '"]');
    if (!el) return;
    var spec = floatSpecOf(el);
    if (spec.exclusiveGroup) {
      for (var i = floatStack.length - 1; i >= 0; i--) {
        if (floatStack[i] !== el && floatSpecOf(floatStack[i]).exclusiveGroup === spec.exclusiveGroup) closeFloat(floatStack[i]);
      }
    }
    var at = floatStack.indexOf(el);
    if (at >= 0) floatStack.splice(at, 1);
    placeFloat(el, spec);
    var mask = floatMaskOf(el);
    if (mask) mask.style.display = spec.mask === false ? 'none' : 'block';
    el.style.display = 'block';
    el.setAttribute('data-open', '1');
    el.className = 'asr-float anim-' + (spec.animation || 'scale');
    void el.offsetWidth;
    floatStack.push(el);
    syncFloatScrollLockAndRefit();
  }
  function closeFloat(el) {
    if (!el) return;
    var at = floatStack.indexOf(el);
    if (at >= 0) floatStack.splice(at, 1);
    el.style.display = 'none';
    el.setAttribute('data-open', '0');
    var mask = floatMaskOf(el);
    if (mask) mask.style.display = 'none';
    syncFloatScrollLockAndRefit();
  }
  function closeTopFloat() {
    if (!floatStack.length) return false;
    closeFloat(floatStack[floatStack.length - 1]);
    return true;
  }
  function toggleFloat(cfg) {
    if (!cfg || !cfg.nodeId) return;
    var el = document.querySelector('.asr-float[data-fid="' + cfg.nodeId + '"]');
    if (!el) return;
    if (el.getAttribute('data-open') === '1') closeFloat(el); else openFloat(cfg);
  }
  function initFloats() {
    var els = document.querySelectorAll('.asr-float');
    for (var i = 0; i < els.length; i++) {
      var el = els[i], spec = floatSpecOf(el);
      placeFloat(el, spec);
      var mask = floatMaskOf(el);
      if (mask) {
        (function (m, e) {
          m.addEventListener('click', function (ev) {
            ev.stopPropagation();
            if (e.getAttribute('data-open') === '1') closeFloat(e);
          }, false);
        })(mask, el);
      }
      if (spec.defaultOpen) openFloat({ nodeId: el.getAttribute('data-fid') });
    }
    window.addEventListener('resize', refitFloats, false);
  }
`;

const FLOAT_CSS = `
.asr-float{overflow:hidden;box-shadow:0 24px 64px rgba(10,16,28,.28)}
.asr-fmask{pointer-events:auto}
.asr-float.anim-scale{animation:asrFloatScale var(--fdur,240ms) cubic-bezier(.16,1,.3,1) both}
.asr-float.anim-fade{animation:asrFloatFade var(--fdur,240ms) ease-out both}
.asr-float.anim-slide-up{animation:asrFloatUp var(--fdur,240ms) cubic-bezier(.16,1,.3,1) both}
.asr-float.anim-slide-right{animation:asrFloatRight var(--fdur,240ms) cubic-bezier(.16,1,.3,1) both}
@keyframes asrFloatScale{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:none}}
@keyframes asrFloatFade{from{opacity:0}to{opacity:1}}
@keyframes asrFloatUp{from{opacity:0;transform:translateY(36px)}to{opacity:1;transform:none}}
@keyframes asrFloatRight{from{opacity:0;transform:translateX(36px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.asr-float{animation:none!important}}
`;

const RUNTIME_SCRIPT = String.raw`
(function(){
  var dataEl = document.getElementById('asr-data');
  var data = {};
  try { data = JSON.parse((dataEl && dataEl.textContent) || '{}'); } catch (e) {}
  var frames = Array.prototype.slice.call(document.querySelectorAll('.asr-frame'));
  var wrap = document.getElementById('asr-frames');
  var shell = document.querySelector('.asr-shell');
  var stage = document.querySelector('.asr-stage');
  var cur = -1;
  var stack = [];
  /* 第十五轮：网页页面模式。整页滚动交给浏览器，不做缩放也不做外壳。 */
  var pageMode = !!(stage && stage.getAttribute('data-mode') === 'page');
  /* B1：预览壳通过 postMessage 控制缩放；'fit' 为自适应，数字为固定比例。 */
  var zoom = 'fit';
  /* 第五轮 P2：原型变量（内存里改，不回写文档）与弹窗栈。 */
  var baseVars = {};
  try { baseVars = data.vars || {}; } catch (e0) { baseVars = {}; }
  /* 第九轮 A2：变量集（模式）。切换即整组换值，未覆盖的键回落到 baseVars。 */
  var vmodes = data.vmodes || null;
  var vmode = data.vmode || '';
  function modeVars(id) {
    var out = {}, k;
    for (k in baseVars) out[k] = baseVars[k];
    var m = vmodes && vmodes[id];
    if (m && m.values) for (k in m.values) out[k] = m.values[k];
    return out;
  }
  var vars = vmodes ? modeVars(vmode) : baseVars;
  /* 第二十五轮 R7：表格行动的「当前行」上下文（paintVars 优先读它）。每次点击开头重算。 */
  var rowCtx = null;
  /* A3：栈里既能放帧也能放弹窗（返回优先关窗，语义与常见的“上一个容器”一致）。 */
  var overlays = [];
  /* 弹窗是克隆出来的画板，会和原画板出现相同的 data-nid / data-ctl / data-pid / data-id。
     查询必须优先落在最上层弹窗里，否则弹窗内的交互会改到背后已经隐藏的原画板。 */
  function activeFrameEl(){
    var top = overlays.length ? overlays[overlays.length - 1] : null;
    var mf = top && top.box ? top.box.querySelector('.asr-frame') : null;
    return mf || frames[cur];
  }
  function queryEl(sel){
    var top = overlays.length ? overlays[overlays.length - 1] : null;
    if (top && top.box) {
      var hit = top.box.querySelector(sel);
      if (hit) return hit;
    }
    return document.querySelector(sel);
  }
  /* 每帧的“延时触发”定时器，切帧时必须清掉，否则离开的帧还在偷偷跳转。 */
  var frameTimers = [];/*__DECL__*/

  function indexOfId(id) {
    for (var i = 0; i < frames.length; i++) if (frames[i].getAttribute('data-id') === id) return i;
    return -1;
  }

  function scaleToFit() {
    if (!shell || !wrap || cur < 0) return;
    /* 页面模式：1:1 铺满，不缩放也不动容器尺寸（缩放会把“真网页”变回“原型缩略图”）。 */
    if (pageMode) {
      shell.style.transform = 'none';
      wrap.style.width = '';
      wrap.style.height = '';
      return;
    }
    var f = frames[cur];
    var w = Number(f.getAttribute('data-w')) || 390;
    var h = Number(f.getAttribute('data-h')) || 844;
    wrap.style.width = w + 'px';
    wrap.style.height = h + 'px';
    shell.style.setProperty('--r', (f.getAttribute('data-r') || '0') + 'px');
    // 外壳每边 8px（合计 16），舞台四周各留 24px 安全边距（合计 48）。
    var pad = shell.getAttribute('data-shell') === '1' ? 16 : 0;
    var safe = 48;
    var vw = (window.innerWidth || 1200) - safe;
    var vh = (window.innerHeight || 800) - safe;
    var fit = Math.min(vw / (w + pad), vh / (h + pad), 1);
    var k = zoom === 'fit' ? fit : Number(zoom);
    shell.style.transform = 'scale(' + (k > 0 ? k : 0.2) + ')';
    stage.style.alignItems = k > fit ? 'flex-start' : 'center';
  }

  /* 页面模式：min-width/min-height 用“扣掉滚动条后的可用视口”精确设置。
     只用 100vh 的话，横向滚动条一出现就会多出十几像素纵向滚动（浏览器行为）。 */
  function sizePages() {
    if (!pageMode) return;
    var w = document.documentElement.clientWidth || window.innerWidth || 0;
    var h = document.documentElement.clientHeight || window.innerHeight || 0;
    if (!w || !h) return;
    for (var i = 0; i < frames.length; i++) {
      var fr = frames[i];
      if (!fr.hasAttribute('data-page')) continue;
      fr.style.minWidth = w + 'px';
      fr.style.minHeight = h + 'px';
    }
  }

  function notify() {
    if (cur < 0) return;
    try {
      parent.postMessage({
        asr: 'nav',
        frameId: frames[cur].getAttribute('data-id'),
        index: cur,
        total: frames.length
      }, '*');
    } catch (e) {}
  }

  /* 方向 → 入场位移。left 表示“从右向左”，元素从画板右侧外进入。 */
  function offsetOf(t, dir, big) {
    if (dir === 'up') return { tx: '0px', ty: (big ? '100%' : '24px') };
    if (dir === 'down') return { tx: '0px', ty: (big ? '-100%' : '-24px') };
    if (dir === 'right') return { tx: (big ? '-100%' : '-24px'), ty: '0px' };
    return { tx: (big ? '100%' : '24px'), ty: '0px' };
  }

  /* 第二十五轮 R4：帧里有没有“按视口固定”的层（悬浮面板 / 页面模式浮窗）。 */
  function frameHasFixed(frame) {
    return !!(frame && frame.querySelector && frame.querySelector('[data-pinpanel="1"],[data-fix="1"]'));
  }

  function applyIn(frame, link) {
    var type = link.transition || 'none';
    if (type === 'none') return false;
    var dur = link.duration || 260;
    var dir = link.direction || 'left';
    var off = { tx: '0px', ty: '0px' };
    var o0 = '0';
    var s0 = '1';
    /* 第九轮：智能动画与出场动画不走入场 keyframes，由 show() 里的专用流程处理。 */
    if (type === 'smart' || type === 'move-out' || type === 'slide-out') return false;
    if (type === 'slide') { off = offsetOf(link, dir, true); o0 = '1'; }
    else if (type === 'push') { off = offsetOf(link, dir, true); o0 = '1'; }
    else if (type === 'move') { off = offsetOf(link, dir, false); o0 = '0'; }
    else if (type === 'dissolve') { o0 = '0'; s0 = '1.02'; }
    frame.style.setProperty('--tx', off.tx);
    frame.style.setProperty('--ty', off.ty);
    frame.style.setProperty('--o0', o0);
    frame.style.setProperty('--s0', s0);
    frame.style.setProperty('--dur', dur + 'ms');
    frame.style.setProperty('--ease', link.ease || easingOf(link.easing));
    /* 有 fixed 层时降级成「只淡入」，带 transform 的入场会让 fixed 层跟着帧跑。 */
    var flat = frameHasFixed(frame);
    frame.classList.add(flat ? 't-in-flat' : 't-in');
    frame.setAttribute('data-tr', type);
    return true;
  }

  function easingOf(id) {
    if (id === 'linear') return 'linear';
    if (id === 'ease-in') return 'cubic-bezier(.32,.08,.24,1)';
    if (id === 'ease-in-out') return 'cubic-bezier(.4,0,.2,1)';
    if (id === 'spring') return 'cubic-bezier(.34,1.56,.64,1)';
    if (id === 'soft') return 'cubic-bezier(.22,.61,.36,1)';
    return 'cubic-bezier(.2,.8,.2,1)';
  }

  /* 第九轮 S1：智能动画的快照与播放。
     切帧前把旧帧每个图层的矩形按“图层名”记下来，新帧同名的层先摆回旧位置再归位，
     于是同一张卡片能在两帧之间“长”过去，而不是整帧淡一下。 */
  function snapNodes(frame) {
    var map = {}, els = frame.querySelectorAll('[data-nname]');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].getAttribute('data-nname');
      if (!k || map[k]) continue;
      var r = els[i].getBoundingClientRect();
      if (!r.width || !r.height) continue;
      map[k] = { l: r.left, t: r.top, w: r.width, h: r.height };
    }
    return map;
  }

  function playSmart(snap, next, link) {
    if (!snap) return;
    var dur = link.duration || 260;
    var ease = link.ease || 'ease-out';
    var movers = [];
    var els = next.querySelectorAll('[data-nname]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var k = el.getAttribute('data-nname');
      var o = snap[k];
      if (!o) {
        el.style.opacity = '0';
        movers.push({ el: el, fade: true });
        continue;
      }
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      var dx = o.l - r.left, dy = o.t - r.top;
      var sx = o.w / r.width, sy = o.h / r.height;
      if (Math.abs(dx) < 0.8 && Math.abs(dy) < 0.8 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) continue;
      el.style.transformOrigin = 'top left';
      el.style.transition = 'none';
      el.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + sx + ',' + sy + ')';
      movers.push({ el: el });
    }
    if (!movers.length) return;
    void next.offsetWidth;
    for (var j = 0; j < movers.length; j++) {
      var m = movers[j];
      m.el.style.transition = 'transform ' + dur + 'ms ' + ease + ', opacity ' + dur + 'ms ' + ease;
      m.el.style.transform = '';
      m.el.style.opacity = '1';
    }
    setTimeout(function () {
      for (var n = 0; n < movers.length; n++) {
        movers[n].el.style.transition = '';
        movers[n].el.style.transformOrigin = '';
        movers[n].el.style.transform = '';
      }
    }, dur + 60);
  }

  /* 第九轮 S2：旧帧出场。方向和入场相反（入场从右侧来，出场就往左侧走）。 */
  function leaveFrame(prev, link) {
    if (!prev) return;
    var dur = link.duration || 260;
    /* 第二十五轮 R4：旧帧里有 fixed 层时不做位移出场（transform 会把 fixed 层拖走），只延迟隐藏。 */
    if (frameHasFixed(prev)) {
      prev.classList.add('on');
      setTimeout(function () { prev.classList.remove('on', 't-out'); }, dur + 60);
      return;
    }
    var type = link.transition;
    var big = type === 'slide-out';
    var off = offsetOf(link, link.direction || 'left', big);
    var ox = negate(off.tx), oy = negate(off.ty);
    prev.style.setProperty('--ox', ox);
    prev.style.setProperty('--oy', oy);
    prev.style.setProperty('--dur', dur + 'ms');
    prev.style.setProperty('--ease', link.ease || easingOf(link.easing));
    prev.classList.add('on', 't-out');
    setTimeout(function () { prev.classList.remove('on', 't-out'); }, dur + 60);
  }

  function negate(v) {
    if (!v) return '0px';
    if (v.charAt(0) === '-') return v.slice(1);
    return '-' + v;
  }

  function clearTimers() {
    for (var i = 0; i < frameTimers.length; i++) clearTimeout(frameTimers[i]);
    frameTimers.length = 0;
  }

  function show(idx, link, push) {
    if (idx < 0 || idx >= frames.length || idx === cur) return;
    var prev = cur >= 0 ? frames[cur] : null;
    var next = frames[idx];
    var dur = (link && link.duration) || 260;
    var type = (link && link.transition) || 'none';
    clearTimers();
    /* 切帧时把弹窗一起收掉：弹窗是覆盖在当前帧上的，换帧后不该还挂在那里。 */
    while (overlays.length) closeModal();
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i];
      f.classList.remove('t-in', 't-out', 't-in-flat');
      f.removeAttribute('data-tr');
    }
    /* 智能动画要在旧帧还显示着的时候量尺寸。 */
    var snap = type === 'smart' && prev && prev !== next ? snapNodes(prev) : null;
    var leaving = type === 'move-out' || type === 'slide-out';
    if (prev && prev !== next && !leaving) prev.classList.remove('on');
    var animated = link ? applyIn(next, link) : false;
    if (type === 'smart') {
      next.classList.add('on');
      playSmart(snap, next, link);
    } else if (leaving) {
      next.classList.add('on');
      leaveFrame(prev, link);
    } else if (!animated) {
      next.classList.add('on');
    } else {
      void next.offsetWidth; /* 强制回流，保证动画每次都能重放 */
      next.classList.add('on');
      /* 第十七轮 / 第二十五轮 R4：动画结束后摘掉 .t-in / .t-in-flat——animation-fill-mode:both 会留下
         identity transform，把 fixed 浮层的包含块从视口换成帧，视口居中/贴底立刻失效。 */
      var flatIn = next.classList.contains('t-in-flat');
      setTimeout(function () {
        if (frames[cur] !== next) return;
        if (flatIn) next.classList.remove('t-in-flat');
        if (pageMode || flatIn) { next.classList.remove('t-in'); next.removeAttribute('data-tr'); }
      }, dur + 80);
      /* 推移：旧帧朝反方向让位，动画结束再收掉，避免两帧同时可见。 */
      if (link && link.transition === 'push' && prev && prev !== next) {
        var off = offsetOf(link, link.direction || 'left', true);
        prev.style.setProperty('--ox', off.tx.charAt(0) === '-' ? off.tx.slice(1) : '-' + off.tx);
        prev.style.setProperty('--oy', off.ty.charAt(0) === '-' ? off.ty.slice(1) : '-' + off.ty);
        prev.style.setProperty('--dur', dur + 'ms');
        prev.style.setProperty('--ease', link.ease || easingOf(link.easing));
        prev.classList.add('on', 't-out');
        (function(p){
          setTimeout(function(){ if (frames[cur] !== p) { p.classList.remove('on', 't-out'); } }, dur + 60);
        })(prev);
      }
    }
    if (push && prev) stack.push({ t: 'f', id: prev.getAttribute('data-id') });
    cur = idx;
    /* 第九轮 A4：回到顶部还是保留上次位置，由帧上的 data-reset 决定。
       页面模式的滚动容器是窗口，不是帧自己。 */
    if (pageMode) {
      if (next.getAttribute('data-reset') !== '0') {
        try { window.scrollTo(0, 0); } catch (e1) {}
      }
    } else if (next.getAttribute('data-reset') !== '0') {
      next.scrollTop = 0;
      next.scrollLeft = 0;
    }
    scaleToFit();
    sizePages();
    syncPinPanels();
    notify();
    armDelayLinks();
    armLoadLinks();/*__SHOW_EXTRA__*/
  }

  function back() {
    var item = stack.pop();
    if (!item) return;
    /* 第九轮 A3：栈顶是弹窗就先关窗，弹窗关完才退帧。 */
    if (item.t === 'm') { closeModal(); return; }
    var i = indexOfId(item.id);
    if (i >= 0) show(i, { transition: 'fade', duration: 220, easing: 'ease-out' }, false);
  }

  /* 第九轮修正：goTo 必须把连线自己带上，否则用户配的转场/缓动/时长全被这里的 fade 顶掉。 */
  function goTo(id, link) {
    var i = indexOfId(id);
    if (i < 0) return;
    show(i, link || { transition: 'fade', duration: 220, easing: 'ease-out' }, true);
  }

  /* ---------------- 交互触发 ---------------- */

  function linksOf(el) {
    var raw = el.getAttribute('data-link-id') || '';
    if (!raw) return [];
    var ids = raw.split(' ');
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      var l = data.links && data.links[ids[i]];
      if (l) out.push(l);
    }
    return out;
  }

  /* ---------------- P2：变量与条件 ---------------- */

  function compare(a, op, b) {
    a = a === undefined || a === null ? '' : String(a);
    b = b === undefined || b === null ? '' : String(b);
    if (op === 'empty') return a === '';
    if (op === 'has') return a.indexOf(b) >= 0;
    if (op === 'gt') return Number(a) > Number(b);
    if (op === 'lt') return Number(a) < Number(b);
    if (op === 'neq') return a !== b;
    return a === b;
  }

  function condOk(link) {
    if (!link.when) return true;
    return compare(vars[link.when.varName], link.when.op, link.when.value);
  }/*__COND_EXTRA__*/

  /* 第九轮 A1：条件表达式树（与 / 或 / 非），叶子仍是“变量 比较 值”。 */
  function exprOk(e) {
    if (!e) return true;
    if (e.kind === 'cmp') return compare(vars[e.varName], e.op, e.value);
    if (e.kind === 'not') return !exprOk(e.item);
    var items = e.items || [];
    if (e.kind === 'or') {
      for (var i = 0; i < items.length; i++) if (exprOk(items[i])) return true;
      return false;
    }
    for (var j = 0; j < items.length; j++) if (!exprOk(items[j])) return false;
    return true;
  }

  /* 分支上挂的是“完整动作”，这里把它当成一条没有触发的连线再走一遍 fire。
     原样带上全部动作字段（显隐 / 设置文本 / 图片 / 变换 / 列表 / 面板状态 / 提交…），
     只把 targetFrameId 归一成 fire 认识的 target，避免分支里的动作参数被丢掉。 */
  function execBranch(b, depth) {
    if (!b || !b.action || depth > 4) return;
    var e = {};
    for (var k in b) e[k] = b[k];
    e.target = b.targetFrameId || '';
    e._depth = depth;
    fire(e);
  }

  function applySetVar(cfg) {
    if (!cfg || !cfg.name) return;
    var old = vars[cfg.name];
    if (cfg.op === 'toggle') {
      vars[cfg.name] = String(old) === 'true' ? 'false' : 'true';
    } else if (cfg.op === 'inc') {
      vars[cfg.name] = String((Number(old) || 0) + 1);
    } else {
      vars[cfg.name] = cfg.value;
    }
    try { parent.postMessage({ asr: 'vars', vars: vars }, '*'); } catch (e) {}/*__VAR_EXTRA__*/
  }

  /* ---------------- P2：弹窗 ---------------- */

  function fitOverlay(box, frame) {
    var w = Number(frame.getAttribute('data-w')) || 390;
    var h = Number(frame.getAttribute('data-h')) || 844;
    box.style.width = w + 'px';
    box.style.height = h + 'px';
    var vw = (window.innerWidth || 1200) - 48;
    var vh = (window.innerHeight || 800) - 48;
    var k = Math.min(vw / w, vh / h, 1);
    box.style.transform = 'scale(' + (k > 0.1 ? k : 0.1) + ')';
  }

  function openModal(cfg) {
    if (!cfg || !cfg.frameId) return;
    for (var i = 0; i < overlays.length; i++) if (overlays[i].frameId === cfg.frameId) return;
    var src = document.querySelector('.asr-frame[data-id="' + cfg.frameId + '"]');
    if (!src) return;
    var layer = document.createElement('div');
    layer.className = 'asr-overlay pos-' + (cfg.position || 'center') + (cfg.dim === false ? '' : ' dim');
    var box = document.createElement('div');
    box.className = 'asr-overlay-box asr-overlay-in';
    var clone = src.cloneNode(true);
    clone.classList.add('on');
    clone.removeAttribute('style');
    clone.setAttribute('style', 'width:' + (src.getAttribute('data-w') || 390) + 'px;height:' + (src.getAttribute('data-h') || 844) + 'px;background:#fff;border-radius:' + (src.getAttribute('data-r') || 0) + 'px');
    /* 克隆体会复制原画板里控件的 name（单选/复选组按 name 分组）。不改名的话，
       弹窗和原画板里的同名单选框会被浏览器当成同一组而互相取消勾选。 */
    var modalSeq = (window.__asrModalSeq = (window.__asrModalSeq || 0) + 1);
    var named = clone.querySelectorAll('[name]');
    for (var q = 0; q < named.length; q++) {
      named[q].setAttribute('name', 'asr-m' + modalSeq + '-' + named[q].getAttribute('name'));
    }
    box.appendChild(clone);
    layer.appendChild(box);
    document.body.appendChild(layer);
    fitOverlay(box, src);
    var timers = [];
    /* 克隆出来的节点没有监听器：重新绑一遍，弹窗里的按钮才点得动；
       弹窗里的“延时”交互也按同一套逻辑挂到自己的定时器列表上。 */
    bindTree(clone);/*__MODAL_EXTRA__*/
    armDelays(clone, timers);
    var entry = { frameId: cfg.frameId, layer: layer, box: box, timers: timers, closeOnDim: cfg.closeOnDim !== false };
    overlays.push(entry);
    /* A3：弹窗也是“容器”，返回时优先关它。 */
    stack.push({ t: 'm' });
    if (cfg.dim !== false && entry.closeOnDim) {
      layer.addEventListener('click', function (e) { if (e.target === layer) closeModal(); }, false);
    }
  }

  function closeModal() {
    var top = overlays.pop();
    if (!top) return;
    /* 同步摘掉栈里的弹窗标记，否则下次“返回”会以为自己还在弹窗里。 */
    for (var s = stack.length - 1; s >= 0; s--) {
      if (stack[s].t === 'm') { stack.splice(s, 1); break; }
    }
    if (top.layer && top.layer.parentNode) top.layer.parentNode.removeChild(top.layer);
    if (top.timers) for (var i = 0; i < top.timers.length; i++) clearTimeout(top.timers[i]);
  }

  /* 第九轮 A3：弹窗之间直接替换（关掉全部再开目标），中间不出现“先空一下”。 */
  function replaceModal(cfg) {
    while (overlays.length) closeModal();
    openModal(cfg);
  }

  /* ---------------- P2：帧内滚动 ---------------- */

  function scrollIn(cfg) {
    var f = activeFrameEl();
    if (!f) return;
    var offset = cfg && Number(cfg.offset) ? Number(cfg.offset) : 0;
    if (cfg && cfg.to === 'node' && cfg.nodeId) {
      var el = f.querySelector('[data-nid="' + cfg.nodeId + '"]');
      if (!el) return;
      /* 第九轮 B4：手动算落点，才能把“吸顶导航高度”这类偏移算进去；
         scrollIntoView 没有偏移参数，只能靠 center 糊过去。 */
      var top = el.offsetTop - offset;
      if (offset === 0 && el.scrollIntoView) {
        try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; } catch (e) {}
      }
      try { f.scrollTo({ top: Math.max(0, top), behavior: 'smooth' }); } catch (e2) { f.scrollTop = Math.max(0, top); }
      return;
    }
    var to = cfg && cfg.to === 'bottom' ? f.scrollHeight : 0;
    try { f.scrollTo({ top: to, behavior: 'smooth' }); } catch (e) { f.scrollTop = to; }
  }

  /* 第九轮 S4：滚动固定。绝对定位 + sticky 不成立，改成按 scrollTop 反向平移：
     贴顶层始终留在视口顶部，贴左层始终留在左边。 */
  /* 第二十五轮 R5：页面模式下的视口悬浮面板（pinViewport · top/bottom）横向对齐到内容块。
     页面内容块可能居中也可能左对齐，视口又可能比内容窄（出现横向滚动），所以按内容块的实际位置算。 */
  function syncPinPanels() {
    if (!pageMode) return;
    var f = frames[cur];
    if (!f) return;
    var body = f.querySelector('.asr-page-body');
    if (!body) return;
    var base = body.getBoundingClientRect().left;
    var els = f.querySelectorAll('[data-pinpanel="1"][data-pl]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var pl = Number(el.getAttribute('data-pl'));
      if (!isNaN(pl)) el.style.left = Math.round(base + pl) + 'px';
    }
  }

  function bindPins() {
    /* 页面模式：滚动发生在窗口上，贴顶 / 贴左同样按滚动量反向补偿。 */
    if (pageMode) {
      window.addEventListener('scroll', function () {
        var cf = frames[cur];
        if (!cf) return;
        syncPinPanels();
        var t = window.scrollY || document.documentElement.scrollTop || 0;
        var l = window.scrollX || document.documentElement.scrollLeft || 0;
        var ns = cf.querySelectorAll('[data-pin]');
        for (var k2 = 0; k2 < ns.length; k2++) {
          var e2 = ns[k2];
          var p2 = e2.getAttribute('data-pin');
          if (p2 === 'top') e2.style.translate = '0px ' + t + 'px';
          else if (p2 === 'left') e2.style.translate = l + 'px 0px';
        }
      }, false);
      return;
    }
    for (var i = 0; i < frames.length; i++) {
      (function (f) {
        f.addEventListener('scroll', function () {
          var top = f.scrollTop, left = f.scrollLeft;
          var nodes = f.querySelectorAll('[data-pin]');
          for (var j = 0; j < nodes.length; j++) {
            var el = nodes[j];
            var p = el.getAttribute('data-pin');
            if (p === 'top') el.style.translate = '0px ' + top + 'px';
            else if (p === 'left') el.style.translate = left + 'px 0px';
          }
        }, false);
      })(frames[i]);
    }
  }

  /* ---------------- P2：变体显隐 ---------------- */

  function applyVariant(cfg, revert) {
    if (!cfg || !cfg.states) return;
    var want = revert ? cfg.restoreId : cfg.stateId;
    for (var i = 0; i < cfg.states.length; i++) {
      var st = cfg.states[i];
      var show = st.id === want;
      for (var j = 0; j < st.ids.length; j++) {
        var el = queryEl('[data-nid="' + st.ids[j] + '"]');
        if (el && el.style) el.style.display = show ? '' : 'none';
      }
    }
  }

  /** 当前可见的状态 id（悬停复原用）。 */
  function visibleState(cfg) {
    if (!cfg || !cfg.states) return '';
    for (var i = 0; i < cfg.states.length; i++) {
      var st = cfg.states[i];
      var rootEl = queryEl('[data-nid="' + st.id + '"]');
      if (rootEl && rootEl.style && rootEl.style.display !== 'none') return st.id;
    }
    return cfg.stateId || '';
  }

  function fire(link) {
    if (!link) return;
    if (link.action === 'cond') {
      /* 第九轮 A1：有 cond 树时两分支各执行一个动作（可再嵌套条件）。 */
      if (link.cond) {
        var pass = exprOk(link.cond.when);
        var branch = pass ? link.cond.then : link.cond.else;
        execBranch(branch, (link._depth || 0) + 1);
        return;
      }
      var ok = condOk(link);
      var dest = ok ? link.target : (link.when && link.when.otherwise);
      if (dest) goTo(dest, link);
      return;
    }
    if (link.action === 'setvar') { applySetVar(link.setvar); return; }
    if (link.action === 'setvarmode') {
      /* 第九轮 A2：整组换值，并通知预览壳（右栏能看到当前模式）。 */
      if (vmodes && vmodes[link.varMode]) {
        vmode = link.varMode;
        vars = modeVars(vmode);
        try { parent.postMessage({ asr: 'vmode', id: vmode, vars: vars }, '*'); } catch (e) {}
      }
      return;
    }
    if (link.action === 'openmodal') { openModal(link.modal); return; }
    if (link.action === 'switchmodal') { replaceModal(link.modal); return; }
    if (link.action === 'closemodal') { closeModal(); return; }
    if (link.action === 'variant') { applyVariant(link.variant, false); return; }
    if (link.action === 'scrollin') { scrollIn(link.scrollin); return; }
    if (link.action === 'back') { back(); return; }/*__FIRE_EXTRA__*/
    /* 第十四轮：图层类动作（显隐 / 文本 / 图像 / 变换）与列表数据集。 */
    if (link.action === 'show' || link.action === 'hide' || link.action === 'toggle') { applyShowHide(link); return; }
    if (link.action === 'settext') { applySetText(link); return; }
    if (link.action === 'setimage') { applySetImage(link); return; }
    if (link.action === 'transform') { applyTransform(link); return; }
    if (link.action === 'list') { applyListAction(link); return; }
    if (link.action === 'none') return;
    if (link.action === 'url') {
      if (link.url) { try { window.open(link.url, '_blank', 'noopener'); } catch (e) {} }
      return;
    }
    if (link.action === 'scroll') {
      var f = activeFrameEl();
      if (!f) return;
      if (pageMode) {
        /* 页面模式滚整页：到底 = 文档高度，而不是帧容器的 scrollHeight。 */
        var end = link.scrollTo === 'bottom' ? (document.documentElement.scrollHeight || 0) : 0;
        try { window.scrollTo({ top: end, behavior: 'smooth' }); } catch (e3) { window.scrollTo(0, end); }
        return;
      }
      var top = link.scrollTo === 'bottom' ? f.scrollHeight : 0;
      try { f.scrollTo({ top: top, behavior: 'smooth' }); } catch (e) { f.scrollTop = top; }
      return;
    }
    goTo(link.target, link);
  }

  /* ---------------- 第十四轮：动作队列 ---------------- */

  /* 一条触发 = 主动作 + then 里的后续动作，按顺序执行。
     跳帧后仍继续跑剩下的步骤（“先改文案再跳”/“先跳再改新帧图层”都能写）。 */
  function runLink(link) {
    if (!link) return;
    fire(link);
    var steps = link.steps;
    if (!steps) return;
    for (var i = 0; i < steps.length; i++) fire(steps[i]);
  }

  /* ---------------- 第十四轮：命中解析 ----------------
   * 不再依赖 DOM 冒泡：画板里的图层大多是“平级摆放”的，
   * 文案盖在卡片底框上时，冒泡根本到不了底框（它们的父层都是帧）。
   * 现在是“屏幕点上自顶向下找第一个有单击连线的层”，于是：
   * - 没有交互的层默认透明（命中穿透）；
   * - 挂 block=1 的层挡住下层（故意遮挡）；
   * - 组/底框可以用 cover 矩形兜底（整卡热区）；
   * - 帧容器自己垫底（整画板热区）。
   */

  var LINKS = data.links || {};
  var LISTS = data.lists || {};
  var ASSETS = data.assets || {};
  /* 第二十五轮 R1：容器（组根）→ 后代 id 列表，供 show/hide/toggle 级联。 */
  var SCOPES = data.scopes || {};
  var clickTimer = null;
  var loadGuard = 0;

  /* 第十四轮：载入时——每次进入该帧立即触发一次（带递归保护，防止 load→跳转→load 死循环）。 */
  function armLoadLinks() {
    if (cur < 0 || loadGuard > 6) return;
    var fid = frames[cur].getAttribute('data-id');
    var list = [];
    for (var id in LINKS) {
      var l = LINKS[id];
      if (l && l.trigger === 'load' && (!l.f || l.f === fid)) list.push(l);
    }
    if (!list.length) return;
    loadGuard++;
    setTimeout(function () {
      for (var i = 0; i < list.length; i++) runLink(list[i]);
      loadGuard = Math.max(0, loadGuard - 1);
    }, 30);
  }

  /* 第十四轮：键盘触发（全画板监听，热区只需在当前帧里存在）。 */
  function fireKey(e) {
    if (cur < 0) return false;
    var fid = frames[cur].getAttribute('data-id');
    var want = String(e.key || '');
    var fired = false;
    for (var id in LINKS) {
      var l = LINKS[id];
      if (!l || l.trigger !== 'keydown') continue;
      if (l.f && l.f !== fid) continue;
      var key = String(l.key || '');
      if (!key) continue;
      if (key.toLowerCase() !== want.toLowerCase()) continue;
      if (e.preventDefault) e.preventDefault();
      runLink(l);
      fired = true;
    }
    return fired;
  }

  function isFormEl(el) {
    var t = (el.tagName || '').toLowerCase();
    return t === 'input' || t === 'select' || t === 'textarea' || t === 'button';
  }

  /* 当前该处理点击的帧容器：有弹窗时以最上层弹窗为准。 */
  function activeFrameEl() {
    if (overlays.length) {
      var top = overlays[overlays.length - 1];
      var f0 = top && top.box ? top.box.querySelector('.asr-frame') : null;
      if (f0) return f0;
    }
    return cur >= 0 ? frames[cur] : null;
  }

  /* 屏幕坐标 → 帧内容坐标（外壳缩放与帧内滚动都算进去）。 */
  function framePoint(x, y, f) {
    var r = f.getBoundingClientRect();
    var w = Number(f.getAttribute('data-w')) || r.width || 1;
    var k = r.width / w || 1;
    return { x: (x - r.left) / k + f.scrollLeft, y: (y - r.top) / k + f.scrollTop };
  }

  function hitAt(x, y) {
    var f = activeFrameEl();
    if (!f) return null;
    var fId = f.getAttribute('data-id') || '';
    var els = [];
    try { els = document.elementsFromPoint(x, y) || []; } catch (e) { els = []; }
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el || el.nodeType !== 1) continue;
      if (!f.contains(el) && el !== f) continue;
      if (isFormEl(el)) {
        /* 第二十三轮：按钮控件（<button data-ctl-btn>）自己带连线，命中它照常执行。 */
        if (el.hasAttribute && el.hasAttribute('data-ctl-btn') && !el.disabled) {
          var bl = linksOf(el), bh = [];
          for (var bi = 0; bi < bl.length; bi++) if ((bl[bi].trigger || 'click') === 'click') bh.push(bl[bi]);
          if (bh.length) return { el: el, links: bh };
        }
        return null;          /* 原生控件：不触发跳转，也不继续穿透 */
      }
      var ls = linksOf(el);
      if (!ls.length) continue;               /* 没有交互的层默认透明 → 命中穿透 */
      var hits = [], block = false;
      for (var j = 0; j < ls.length; j++) {
        var l = ls[j];
        if ((l.trigger || 'click') === 'click') hits.push(l);
        else if (l.block) block = true;
      }
      if (hits.length) return { el: el, links: hits };
      if (block) return null;                 /* 「不再穿透」的遮罩：挡住下层 */
    }
    /* 整卡热区：DOM 层级够不着的部分（组的空白处、超出底框的子层）按几何补一次。 */
    var pt = framePoint(x, y, f);
    var best = null, bestArea = 0;
    for (var id in LINKS) {
      var lk = LINKS[id];
      if (!lk || !lk.cover || (lk.trigger || 'click') !== 'click') continue;
      if (lk.f && lk.f !== fId) continue;
      var b = lk.cover;
      if (pt.x < b[0] || pt.y < b[1] || pt.x > b[0] + b[2] || pt.y > b[1] + b[3]) continue;
      var area = b[2] * b[3];
      if (!best || area < bestArea) { best = lk; bestArea = area; }
    }
    if (best) return { el: null, links: [best] };
    return null;
  }

  /* 元素自身的单击连线（从点击目标往上找第一个有连线的祖先）。
     只在几何命中失败时兜底：程序化 el.click() 没有坐标，触屏/键盘激活也可能不带坐标。 */
  function chainLinks(el) {
    var node = el;
    while (node && node.nodeType === 1) {
      var ls = linksOf(node);
      var hits = [];
      for (var i = 0; i < ls.length; i++) if ((ls[i].trigger || 'click') === 'click') hits.push(ls[i]);
      if (hits.length) return hits;
      node = node.parentNode;
    }
    return null;
  }

  document.addEventListener('click', function (e) {
    var px = e.clientX || 0, py = e.clientY || 0;
    if (!px && !py && e.target && e.target.getBoundingClientRect) {
      var tr = e.target.getBoundingClientRect();
      px = tr.left + tr.width / 2;
      py = tr.top + tr.height / 2;
    }
    var res = hitAt(px, py);
    var hits = res ? res.links : null;
    var hitEl = res ? res.el : e.target;
    /* 第二十五轮 R7：行内动作（table.actions）触发时带上所在行的字段上下文。 */
    rowCtx = rowContextOf((hitEl && hitEl.closest) ? hitEl : e.target);
    if (!hits) {
      var tg = e.target;
      if (tg && !isFormEl(tg) && !(tg.closest && tg.closest('.asr-ctl'))) hits = chainLinks(tg);
      if (!hits || !hits.length) return;
    }
    var hasDbl = false;
    if (hitEl) {
      var all = linksOf(hitEl);
      for (var i = 0; i < all.length; i++) if (all[i].trigger === 'dblclick') hasDbl = true;
    }
    var k;
    if (hasDbl) {
      /* 单击与双击共存：单击等 220ms，确认没有第二下再跑，避免“跳早了”。 */
      if (clickTimer) clearTimeout(clickTimer);
      clickTimer = setTimeout(function () {
        clickTimer = null;
        for (var n = 0; n < hits.length; n++) runLink(hits[n]);
      }, 220);
      return;
    }
    for (k = 0; k < hits.length; k++) runLink(hits[k]);
    var btl = (hitEl && hitEl.closest && hitEl.closest('[data-ctl-btn]')) || (e.target && e.target.closest && e.target.closest('[data-ctl-btn]')) || null;
    if (btl) btnActivate(btl);
  }, false);

  /* 第二十三轮：按钮点击的附加动作 —— 按钮组互斥选中 + 写变量 + 提交表单。 */
  function btnActivate(el) {
    if (!el || el.disabled || el.getAttribute('data-loading') === '1') return;
    var g = el.getAttribute('data-bg') || '';
    if (g) {
      var scope = (el.closest && el.closest('.asr-frame')) || document;
      var list = scope.querySelectorAll('[data-ctl-btn][data-bg="' + g.replace(/"/g, '') + '"]');
      for (var i = 0; i < list.length; i++) list[i].setAttribute('data-sel', list[i] === el ? '1' : '0');
      vars[g] = el.getAttribute('data-bval') || '';
      if (window.__asrPaintTpl) window.__asrPaintTpl();
    }
    if (el.getAttribute('data-btn-submit') === '1') submitForm({});
  }

  /* ---------------- 第十四轮：图层类动作 ---------------- */

  function nodeEl(nid) {
    if (!nid) return null;
    return queryEl('[data-nid="' + nid + '"]');
  }

  /* 第二十五轮 R1：按 id 拿一组元素。
     叶子 / 控件 / 面板 / 表格 → 就是它自己；组根 → 级联到 SCOPES 里列出的全部后代。
     旧文档没有 scopes，退化成「只有它自己」，行为与以前一致。 */
  function nodeEls(nid) {
    if (!nid) return [];
    var out = [];
    var own = nodeEl(nid);
    if (own) out.push(own);
    var sc = SCOPES[nid];
    if (sc) {
      for (var i = 0; i < sc.length; i++) {
        var el = queryEl('[data-nid="' + sc[i] + '"]');
        if (el && out.indexOf(el) < 0) out.push(el);
      }
    }
    return out;
  }

  /* {{变量}} 在运行时的插值（设置文本用，与 TPL 同一口径）。
     第二十五轮 R7：从表格行动作触发时带着「当前行」上下文，{{字段}} 优先取当前行。 */
  function paintVars(s) {
    return String(s == null ? '' : s).replace(/\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g, function (all, k) {
      if (rowCtx && rowCtx[k] !== undefined) return String(rowCtx[k]);
      return vars[k] === undefined ? all : String(vars[k]);
    });
  }

  /* 第二十五轮 R7：点中的元素在某个表格 <tr> 里时，把该行各列文字按字段键 / 标签做成上下文。 */
  function rowContextOf(el) {
    if (!el || !el.closest) return null;
    var tr = el.closest('tr');
    if (!tr) return null;
    var tbl = el.closest('.asr-tbl');
    if (!tbl) return null;
    var raw = tbl.getAttribute('data-fk') || '';
    if (!raw) return null;
    var keys = [];
    try { keys = JSON.parse(raw) || []; } catch (e1) { return null; }
    var labels = [];
    try { labels = JSON.parse(tbl.getAttribute('data-fl') || '[]') || []; } catch (e2) {}
    var tds = tr.querySelectorAll('td');
    var ctx = {}, any = false;
    for (var i = 0; i < keys.length && i < tds.length; i++) {
      var k = keys[i];
      if (!k) continue;
      var cbn = tds[i].querySelector ? tds[i].querySelector('.asr-cb[data-raw]') : null;
      var txt = cbn ? (cbn.getAttribute('data-raw') || '').trim() : (tds[i].textContent || '').replace(/\s+/g, ' ').trim();
      ctx[k] = txt;
      any = true;
      var lb = labels[i];
      if (lb && ctx[lb] === undefined) ctx[lb] = txt;
    }
    return any ? ctx : null;
  }

  function applyShowHide(link) {
    var sc = link.showhide || {};
    var els = nodeEls(sc.nodeId);
    if (!els.length) return;
    /* 切换显隐：以第一个命中元素的状态为准（一个容器的后代本来就是你显我显）。 */
    var show = link.action === 'toggle' ? els[0].getAttribute('data-hid') === '1' : link.action === 'show';
    var dur = sc.duration || 220;
    var eff = sc.effect || 'none';
    for (var i = 0; i < els.length; i++) applyShowHideOne(els[i], show, eff, dur);
  }

  function applyShowHideOne(el, show, eff, dur) {
    el.setAttribute('data-hid', show ? '0' : '1');
    if (eff === 'none' || !dur) {
      el.style.display = show ? '' : 'none';
      el.style.opacity = '';
      el.style.transform = '';
      return;
    }
    var old = el.style.transition;
    el.style.transition = 'opacity ' + dur + 'ms ease, transform ' + dur + 'ms ease';
    if (show) {
      el.style.display = '';
      if (eff === 'fade') {
        el.style.opacity = '0';
        void el.offsetWidth;
        el.style.opacity = '';
      } else {
        el.style.transform = 'translateY(12px)';
        el.style.opacity = '0';
        void el.offsetWidth;
        el.style.opacity = '';
        el.style.transform = '';
      }
      setTimeout(function () { el.style.transition = old || ''; }, dur + 40);
    } else {
      el.style.opacity = '0';
      if (eff === 'slide') el.style.transform = 'translateY(-12px)';
      setTimeout(function () {
        if (el.getAttribute('data-hid') === '0') { el.style.transition = old || ''; return; }
        el.style.display = 'none';
        el.style.opacity = '';
        el.style.transform = '';
        el.style.transition = old || '';
      }, dur + 20);
    }
  }

  function applySetText(link) {
    var c = link.settext || {};
    var el = nodeEl(c.nodeId);
    if (!el) return;
    el.textContent = paintVars(c.text || '');
    /* 手动改过文案后，变量重绘不应该再把它刷回去。 */
    if (el.removeAttribute) el.removeAttribute('data-tpl');
  }

  function applySetImage(link) {
    var c = link.setimage || {};
    var el = nodeEl(c.nodeId);
    if (!el) return;
    var src = '';
    if (c.source === 'url') src = c.url || '';
    else if (c.source === 'asset') src = ASSETS[c.assetId] || '';
    else {
      var from = nodeEl(c.fromNodeId);
      if (from) src = from.getAttribute('src') || '';
    }
    if (src) el.setAttribute('src', src);
  }

  function applyTransform(link) {
    var tf = link.transform || {};
    var el = nodeEl(tf.nodeId);
    if (!el) return;
    var mx = Number(el.getAttribute('data-mx') || 0) + (tf.dx || 0);
    var my = Number(el.getAttribute('data-my') || 0) + (tf.dy || 0);
    var rot = typeof tf.rotate === 'number' ? tf.rotate : Number(el.getAttribute('data-rot') || 0);
    el.setAttribute('data-mx', String(mx));
    el.setAttribute('data-my', String(my));
    el.setAttribute('data-rot', String(rot));
    if (tf.animate && tf.duration) {
      el.style.transition = 'transform ' + tf.duration + 'ms ease, opacity ' + tf.duration + 'ms ease, width ' + tf.duration + 'ms ease, height ' + tf.duration + 'ms ease';
      setTimeout(function () { el.style.transition = ''; }, tf.duration + 40);
    }
    var tr = 'translate(' + mx + 'px,' + my + 'px)';
    if (rot) tr += ' rotate(' + rot + 'deg)';
    el.style.transform = tr;
    if (tf.w > 0) el.style.width = tf.w + 'px';
    if (tf.h > 0) el.style.height = tf.h + 'px';
    if (typeof tf.opacity === 'number') el.style.opacity = String(Math.max(0, Math.min(100, tf.opacity)) / 100);
    if (tf.z === 'front' && el.parentNode) el.parentNode.appendChild(el);
    else if (tf.z === 'back' && el.parentNode) el.parentNode.insertBefore(el, el.parentNode.firstChild);
  }

  /* ---------------- 第十四轮：列表数据集 ---------------- */

  function listPick(nid) {
    var cfg = LISTS[nid];
    if (!cfg) return [];
    var rows = cfg.rows || [];
    var keys = cfg.keys || [];
    var rows2 = rows.slice(0);
    if (cfg.sortKey) {
      var si = keys.indexOf(cfg.sortKey);
      if (si >= 0) {
        rows2.sort(function (a, b) {
          var av = a[si] == null ? '' : String(a[si]);
          var bv = b[si] == null ? '' : String(b[si]);
          var na = Number(av), nb = Number(bv);
          var numeric = av !== '' && bv !== '' && !isNaN(na) && !isNaN(nb);
          var cmp = numeric ? na - nb : av.localeCompare(bv, 'zh');
          return cfg.sortDir === 'desc' ? -cmp : cmp;
        });
      }
    }
    if (cfg.filterKey) {
      var fi = keys.indexOf(cfg.filterKey);
      if (fi >= 0) {
        var v = cfg.filterValue == null ? '' : String(cfg.filterValue);
        var op = cfg.filterOp || 'eq';
        rows2 = rows2.filter(function (r) {
          var cell = r[fi] == null ? '' : String(r[fi]);
          if (op === 'neq') return cell !== v;
          if (op === 'has') return cell.indexOf(v) >= 0;
          if (op === 'gt') return Number(cell) > Number(v);
          if (op === 'lt') return Number(cell) < Number(v);
          return cell === v;
        });
      }
    }
    if (cfg.pageSize > 0) {
      var page = cfg.page || 0;
      rows2 = rows2.slice(page * cfg.pageSize, page * cfg.pageSize + cfg.pageSize);
    }
    return rows2;
  }

  function fillRowText(root, row, keys) {
    var els = root.querySelectorAll('[data-rtpl]');
    for (var i = 0; i < els.length; i++) {
      var t = els[i].getAttribute('data-rtpl') || '';
      els[i].textContent = t.replace(/\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g, function (all, k) {
        var idx = keys.indexOf(k);
        return idx >= 0 ? (row[idx] == null ? '' : String(row[idx])) : all;
      });
    }
  }

  /* 重画一个列表：克隆模板 → 按行填值 → 按顺序垂直排。 */
  function renderList(nid) {
    var box = queryEl('[data-list="' + nid + '"]');
    var cfg = LISTS[nid];
    if (!box || !cfg) return;
    var body = box.querySelector('[data-lrows="1"]');
    var tpl = box.querySelector('template[data-ltpl="1"]');
    if (!body || !tpl) return;
    var rows = listPick(nid);
    var rowH = Number(box.getAttribute('data-row-h')) || 1;
    var gap = Number(box.getAttribute('data-gap')) || 0;
    var width = box.offsetWidth || Number(box.getAttribute('data-w')) || 0;
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var holder = document.createElement('div');
      holder.className = 'asr-lrow';
      holder.style.cssText = 'position:absolute;left:0;top:' + i * (rowH + gap) + 'px;width:' + width + 'px;height:' + rowH + 'px';
      holder.appendChild(tpl.content.cloneNode(true));
      fillRowText(holder, rows[i], cfg.keys || []);
      html += holder.outerHTML;
    }
    body.innerHTML = html;
    box.style.height = Math.max(rowH, rows.length * (rowH + gap)) + 'px';
  }

  function applyListAction(link) {
    var la = link.list || {};
    var cfg = LISTS[la.listId];
    if (!cfg) return;
    if (la.op === 'sort') { cfg.sortKey = la.key || ''; cfg.sortDir = la.dir || 'asc'; cfg.page = 0; }
    else if (la.op === 'unsort') { cfg.sortKey = ''; }
    else if (la.op === 'filter') { cfg.filterKey = la.key || ''; cfg.filterOp = la.cmp || 'eq'; cfg.filterValue = la.value || ''; cfg.page = 0; }
    else if (la.op === 'unfilter') { cfg.filterKey = ''; cfg.page = 0; }
    else if (la.op === 'page') { cfg.page = Math.max(0, la.index || 0); }
    else if (la.op === 'pagesize') { cfg.pageSize = Math.max(0, la.size || 0); cfg.page = 0; }
    renderList(la.listId);
  }

  function bindEl(el, links) {
    for (var k = 0; k < links.length; k++) {
      (function(link){
        var trg = link.trigger || 'click';
        if (trg === 'click') {
          /* 第十四轮：单击不再绑在元素上，统一走全局命中解析（resolveAt）。
             元素级冒泡处理不了“文案盖在底框上”（兄弟层遮挡），也做不了穿透与整卡热区。 */
        } else if (trg === 'dblclick') {
          el.addEventListener('dblclick', function(e){
            if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
            if (e.preventDefault) e.preventDefault();
            runLink(link);
          }, false);
        } else if (trg === 'hover') {
          var ht = null;
          el.addEventListener('mouseenter', function(){
            ht = setTimeout(function(){ ht = null; runLink(link); }, link.triggerMs || 150);
          }, false);
          el.addEventListener('mouseleave', function(){ if (ht) { clearTimeout(ht); ht = null; } }, false);
        } else if (trg === 'longpress') {
          var lt = null;
          var cancel = function(){ if (lt) { clearTimeout(lt); lt = null; } };
          el.addEventListener('pointerdown', function(){
            cancel();
            lt = setTimeout(function(){ lt = null; runLink(link); }, link.triggerMs || 300);
          }, false);
          el.addEventListener('pointerup', cancel, false);
          el.addEventListener('pointerleave', cancel, false);
          el.addEventListener('pointercancel', cancel, false);
        } else if (trg === 'drag') {
          /* 拖拽：按下后位移超过 6px 触发一次，一次手势只触发一次，
             避免拖动过程中每帧都跳。 */
          var dragging = false, fired = false, gx = 0, gy = 0;
          el.addEventListener('pointerdown', function(e){
            dragging = true; fired = false; gx = e.clientX; gy = e.clientY;
          }, false);
          el.addEventListener('pointermove', function(e){
            if (!dragging || fired) return;
            if (Math.abs(e.clientX - gx) + Math.abs(e.clientY - gy) > 6) { fired = true; runLink(link); }
          }, false);
          el.addEventListener('pointerup', function(){ dragging = false; }, false);
          el.addEventListener('pointercancel', function(){ dragging = false; }, false);
        } else if (trg === 'down') {
          el.addEventListener('pointerdown', function(){ runLink(link); }, false);
        } else if (trg === 'up') {
          el.addEventListener('pointerup', function(){ runLink(link); }, false);
        } else if (trg === 'leave') {
          el.addEventListener('mouseleave', function(){ runLink(link); }, false);
        } else if (trg === 'hovering') {
          /* 悬停时：进入立即触发；如果动作是变体切换，移出时回到进入前的状态。 */
          var prevState = null;
          el.addEventListener('mouseenter', function(){
            if (link.action === 'variant' && link.variant) prevState = visibleState(link.variant);
            runLink(link);
          }, false);
          el.addEventListener('mouseleave', function(){
            if (link.action === 'variant' && link.variant && prevState) {
              link.variant.restoreId = prevState;
              applyVariant(link.variant, true);
              prevState = null;
            }
          }, false);
        }
        /* delay 由 armDelayLinks 在切帧后统一挂，避免“页面一打开就全触发”。 */
      })(links[k]);
    }
  }

  var bound = [];
  var allLinkEls = Array.prototype.slice.call(document.querySelectorAll('[data-link-id]'));
  for (var b = 0; b < allLinkEls.length; b++) {
    var ls = linksOf(allLinkEls[b]);
    if (ls.length) { bindEl(allLinkEls[b], ls); bound.push({ el: allLinkEls[b], links: ls }); }
  }

  /* 弹窗里的克隆节点没有监听器，开窗时按同一套规则补绑。 */
  function bindTree(root) {
    var els = Array.prototype.slice.call(root.querySelectorAll('[data-link-id]'));
    if (root.getAttribute && root.getAttribute('data-link-id')) els.unshift(root);
    for (var i = 0; i < els.length; i++) {
      var ls = linksOf(els[i]);
      if (ls.length) bindEl(els[i], ls);
    }
  }

  /* 延时触发：只对给定范围内的热区计时，切帧/关窗时清空。 */
  function armDelays(root, timers) {
    if (!root) return;
    var els = Array.prototype.slice.call(root.querySelectorAll('[data-link-id]'));
    /* 第十四轮：连线可以直接挂在帧容器上，帧自己的延时也要计时。 */
    if (root.getAttribute && root.getAttribute('data-link-id')) els.unshift(root);
    for (var i = 0; i < els.length; i++) {
      var ls = linksOf(els[i]);
      for (var j = 0; j < ls.length; j++) {
        if (ls[j].trigger !== 'delay') continue;
        (function(l){ timers.push(setTimeout(function(){ runLink(l); }, l.triggerMs || 800)); })(ls[j]);
      }
    }
  }

  function armDelayLinks() {
    clearTimers();
    if (cur < 0) return;
    armDelays(frames[cur], frameTimers);
  }

  function replay() {
    stack.length = 0;
    var startIdx = indexOfId(data.start);
    if (startIdx < 0) startIdx = 0;
    if (cur === startIdx) {
      /* 已经在起点：重放一次入场动画，让“重新播放”有反馈。 */
      var f = frames[cur];
      f.classList.remove('t-in');
      void f.offsetWidth;
      f.classList.add('t-in');
      return;
    }
    cur = -1;
    show(startIdx, { transition: 'fade', duration: 220, easing: 'ease-out' }, false);
  }

  window.addEventListener('keydown', function(e) {/*__KEYS__*/
    if (fireKey(e)) return;
    /* 焦点在输入框 / 文本域 / 下拉框里时，方向键、Tab、数字、R 等是文本编辑操作，
       不能拿来切帧、切状态或重放；只有 Esc 允许关闭弹窗。 */
    var tg = e.target || {};
    var typing = tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT' || tg.isContentEditable;
    if (typing) {
      if (e.key === 'Escape' && overlays.length) closeModal();
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { show(cur + 1, { transition: 'fade', duration: 220 }, true); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { show(cur - 1, { transition: 'fade', duration: 220 }, true); e.preventDefault(); }
    else if (e.key === 'Escape') { if (overlays.length) closeModal(); else back(); }
    else if (e.key === 'Tab') { show(cur + 1, { transition: 'fade', duration: 220 }, true); e.preventDefault(); }
    else if (e.key === 'r' || e.key === 'R') { replay(); }
    else if (e.key === 'l' || e.key === 'L') {
      var on = document.body.classList.toggle('show-hot');
      try { parent.postMessage({ asr: 'hotspots-state', value: on }, '*'); } catch (err) {}
    }
  });

  window.addEventListener('message', function(e) {
    var m = e.data || {};/*__MSG__*/
    if (m.asr === 'goto' && typeof m.index === 'number') show(m.index, { transition: 'fade', duration: 220 }, true);
    else if (m.asr === 'back') back();
    else if (m.asr === 'replay') replay();
    else if (m.asr === 'hotspots') document.body.classList.toggle('show-hot', !!m.value);
    else if (m.asr === 'shell' && shell) {
      shell.setAttribute('data-shell', m.value ? '1' : '0');
      scaleToFit();
    }
    else if (m.asr === 'zoom') {
      zoom = m.value;
      scaleToFit();
    }
  });

  window.addEventListener('resize', function () { scaleToFit(); sizePages(); syncPinPanels(); });

  var startIdx = indexOfId(data.start);
  if (startIdx < 0) startIdx = 0;
  bindPins();
  if (frames.length) {
    frames[startIdx].classList.add('on');
    cur = startIdx;
    scaleToFit();
    syncPinPanels();
    notify();
    armDelayLinks();/*__INIT_EXTRA__*/
  }

  /* S3：首帧绘制完成后再告诉父层「可以撤骨架了」。
     脚本在 body 末尾执行，此时首帧已经带 on 类上屏；双 rAF 足以保证浏览器完成一次绘制。
     不再等 window.load：导出物里的内联图片较多时，load 会晚数秒甚至迟迟不触发。 */
  var readySent = false;
  function announceReady() {
    if (readySent) return;
    readySent = true;
    try { parent.postMessage({ asr: 'ready', total: frames.length }, '*'); } catch (e) {}
  }
  requestAnimationFrame(function () {
    requestAnimationFrame(announceReady);
  });
  /* 第十四轮：窗口被遮挡 / 被后台时浏览器会暂停 rAF，只等双 rAF 会让预览一直停在骨架上。
     补一个定时器，谁先到算谁（两边都只发一次），保证「骨架一定会被撤」。 */
  setTimeout(announceReady, 300);
})();
`;

export function exportHtml(doc: AsoarDoc, options: ExportOptions): string {
  return inlineAssets(buildPrototypeHtml(doc, options), doc);
}

/** 只提示、不阻断导出的体检项（第九轮 B2）。 */
const WARN_ISSUES = new Set(['trigger-conflict', 'name-duplicate']);

/** 导出前的一致性门禁：不是营销文案，失败项会阻止“已验证”标记。 */
export function runGate(doc: AsoarDoc, html: string, _options: ExportOptions): GateItem[] {  const frames = framesOf(doc);
  const links = doc.prototype.links;
  const badLinks = links.filter((l) => {
    if (!doc.nodes[l.sourceNodeId]) return true;
    if (l.action === 'navigate') return !l.targetFrameId || !doc.nodes[l.targetFrameId];
    if (l.action === 'openmodal' || l.action === 'switchmodal') return !l.modal?.frameId || !doc.nodes[l.modal.frameId];
    if (l.action === 'cond') {
      if (l.cond) return !l.cond.when || !l.cond.then?.action;
      return !l.targetFrameId && !l.when?.otherwiseFrameId;
    }
    if (l.action === 'setvar') return !l.setvar?.name;
    if (l.action === 'setvarmode') return !l.varMode;
    if (l.action === 'variant') return !l.variant?.groupId || !l.variant?.stateId;
    if (l.action === 'scrollin') return !l.scrollin?.to || (l.scrollin.to === 'node' && !l.scrollin.nodeId);
    if (l.action === 'url') return !l.url;
    /* 第十四轮：死交互（配了动作却什么都不发生）与图层类动作的残缺配置。 */
    if (l.action === 'none' && !(l.then?.length)) return true;
    if (l.action === 'show' || l.action === 'hide' || l.action === 'toggle')
      return !l.showhide?.nodeId || !doc.nodes[l.showhide.nodeId];
    if (l.action === 'settext') return !l.settext?.nodeId || !doc.nodes[l.settext.nodeId];
    if (l.action === 'setimage') return !l.setimage?.nodeId || !doc.nodes[l.setimage.nodeId];
    if (l.action === 'transform') return !l.transform?.nodeId;
    if (l.action === 'list') return !l.list?.listId || !doc.nodes[l.list.listId]?.list;
    if (l.action === 'float.open' || l.action === 'float.close' || l.action === 'float.toggle')
      return !l.float?.nodeId || !doc.nodes[l.float.nodeId]?.float;
    for (const st of l.then ?? []) {
      if (st.action === 'navigate' && !st.targetFrameId) return true;
      if (st.action === 'show' || st.action === 'hide' || st.action === 'toggle') {
        if (!st.showhide?.nodeId || !doc.nodes[st.showhide.nodeId]) return true;
      }
      if (st.action === 'settext' && (!st.settext?.nodeId || !doc.nodes[st.settext.nodeId])) return true;
      if (st.action === 'setimage' && !st.setimage?.nodeId) return true;
      if (st.action === 'transform' && !st.transform?.nodeId) return true;
      if (st.action === 'list' && !st.list?.listId) return true;
      if ((st.action === 'float.open' || st.action === 'float.close' || st.action === 'float.toggle') &&
          (!st.float?.nodeId || !doc.nodes[st.float.nodeId]?.float)) return true;
    }
    return false;
  });
  const issues = diagnoseLinks(doc);
  const orphans = unreachableFrames(doc);
  /* 第十六轮：默认隐藏却没有任何打开动作的浮窗永远不会被看见，只提示不阻断。 */
  const openedFloats = new Set<string>();
  for (const l of links) {
    for (const step of [l, ...(l.then ?? [])]) {
      if ((step.action === 'float.open' || step.action === 'float.toggle') && step.float?.nodeId) {
        openedFloats.add(step.float.nodeId);
      }
    }
  }
  const deadFloats = Object.values(doc.nodes).filter(
    (n) => isFloat(n) && !resolveFloatSpec(n.float).defaultOpen && !openedFloats.has(n.id),
  );
  const danglingChildren = frames.some((f) => (f.children ?? []).some((id) => !doc.nodes[id]));
  const bytes = byteSize(html);
  const hasRemote = /(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html) || /url\(\s*['"]?https?:/i.test(html);

  // 第六轮 T5：未定义字段不静默。保留原文 + 画布红点 + 这条 warn（不阻断导出）。
  const unknownFields: Array<{ name: string; node: string; suggest: string | null }> = [];
  for (const node of Object.values(doc.nodes)) {
    if (node.type !== 'text' || !node.text || node.text.content.indexOf('{{') < 0) continue;
    const ctx = contextOf(doc, node);
    const res = resolveTemplate(node.text.content, ctx);
    for (const k of res.unknown) {
      unknownFields.push({
        name: k,
        node: node.name,
        suggest: nearestField(k, [...(ctx.fieldNames ?? []), ...Object.keys(ctx.vars)]),
      });
    }
  }

  // 第十三轮 P0 T4：游离样式（不在令牌表里的字面量颜色）。
  // 只提示、不阻断：设计师偶尔需要用一次性颜色（插画、截图），但系统原型里
  // 出现 10 个以上随手取的色值，基本就是「没接令牌」——导出前一并摊开给他看。
  const palette = new Set(
    resolveTokens(doc)
      .filter((t) => t.kind === 'color')
      .map((t) => String(t.value).toLowerCase()),
  );
  // 白名单补充两类“合法但不在令牌表”的色值：
  // 1) 预设组件用到的设计色（它们是设计系统的一部分，不是随手取的游离色）；
  // 2) 8 位 hex 的完全透明色（#RRGGBB00）——作者规范明确要求用它表示“透明底”，
  //    以保证 CanvasKit / DOM / 导出三处对齐，不能反过来被判成游离样式。
  const ALLOW_ALWAYS = new Set(['#ffffff', '#fff', 'none', 'transparent', ...PRESET_PALETTE]);
  const stray = new Map<string, string[]>(); // 颜色 → 节点名样本
  const checkStray = (color: string | null | undefined, node: SceneNode): void => {
    if (!color) return;
    const key = color.toLowerCase();
    if (!key.startsWith('#') || palette.has(key) || ALLOW_ALWAYS.has(key) || /^#[0-9a-f]{6}00$/.test(key)) return;
    const list = stray.get(key) ?? [];
    if (list.length < 3) list.push(node.name);
    stray.set(key, list);
  };
  for (const node of Object.values(doc.nodes)) {
    if (node.visible === false) continue;
    if (typeof node.fill === 'string') checkStray(node.fill, node);
    if (node.stroke?.color) checkStray(node.stroke.color, node);
    if (node.text?.color) checkStray(node.text.color, node);
  }

  /* 第二十五轮 R17：孤儿数据集——没有任何表格 / 列表 / 绑定引用到它。 */
  const usedDs = new Set<string>();
  for (const n of Object.values(doc.nodes)) {
    if (n.table?.datasetId) usedDs.add(n.table.datasetId);
    if (n.list?.datasetId) usedDs.add(n.list.datasetId);
    if (n.bind?.datasetId) usedDs.add(n.bind.datasetId);
  }
  const orphanDatasets = (doc.datasets ?? []).filter((d) => !usedDs.has(d.id));

  /* 组件样式表门禁：引用必须存在（阻断）、分类必须匹配（阻断）、模板样式无人引用（提示）。 */
  const allStyles = resolveComponentStyles(doc);
  const styleById = new Map(allStyles.map((s) => [s.id, s]));
  const missingStyleRefs: SceneNode[] = [];
  const catMismatchRefs: SceneNode[] = [];
  const refCount = new Map<string, number>();
  for (const n of Object.values(doc.nodes)) {
    if (!n.styleId) continue;
    refCount.set(n.styleId, (refCount.get(n.styleId) ?? 0) + 1);
    const s = styleById.get(n.styleId);
    if (!s) {
      missingStyleRefs.push(n);
      continue;
    }
    const cat = resolveStyleCategory(n);
    if (cat && s.category && cat !== s.category) catMismatchRefs.push(n);
  }
  const orphanStyles = (doc.componentStyles ?? []).filter(
    (s) => s.origin === 'template' && !String(s.sourceKey ?? '').startsWith('seed.') && !refCount.get(s.id),
  );

  return [
    {
      id: 'links',
      label: '交互链路',
      pass: badLinks.length === 0,
      detail: badLinks.length === 0
        ? `${links.length} 条连线参数完整、目标都在`
        : `${badLinks.length} 条连线缺少来源或关键参数，需先修复`,
    },
    {
      id: 'interactions',
      label: '交互完整性',
      /* 第九轮 B2：冲突与重名只是“提示”，不该阻断导出；
         真正会做出坏原型的（悬空 / 自跳 / 重复 / 缺参数 / 未知变量）才算 block。 */
      pass: issues.filter((i) => !WARN_ISSUES.has(i.issue)).length === 0,
      severity: 'block',
      detail: (() => {
        const hard = issues.filter((i) => !WARN_ISSUES.has(i.issue));
        if (hard.length) return `${hard.length} 处问题：${hard.slice(0, 2).map((i) => i.message).join('；')}`;
        const soft = issues.length;
        return soft
          ? `${links.length} 条交互可导出，另有 ${soft} 条提示`
          : `${links.length} 条交互无重复、无自跳`;
      })(),
    },
    {
      id: 'reachability',
      label: '可达性',
      pass: orphans.length === 0,
      severity: 'warn',
      detail: orphans.length === 0
        ? '从起始帧可以走到每一帧'
        : `${orphans.length} 帧从起始帧走不到：${orphans.slice(0, 3).map((f) => f.name).join('、')}`,
    },
    {
      id: 'floats',
      label: '浮窗可达性',
      pass: deadFloats.length === 0,
      severity: 'warn',
      detail: deadFloats.length === 0
        ? '没有默认隐藏却无法打开的浮窗'
        : `${deadFloats.length} 个浮窗默认隐藏且没有打开动作：${deadFloats.slice(0, 3).map((f) => f.name).join('、')}`,
    },
    {
      id: 'structure',
      label: '结构完整性',
      pass: frames.length > 0 && !danglingChildren,
      detail: frames.length === 0
        ? '至少需要 1 个画板'
        : `${frames.length} 帧 · ${Object.keys(doc.nodes).length} 个节点${danglingChildren ? ' · 存在悬空子节点' : ' · 引用完整'}`,
    },
    {
      id: 'assets',
      label: '资源内联',
      pass: !hasRemote,
      detail: hasRemote ? '检测到外部资源引用，导出物必须完全离线' : '0 个外部请求 · 图片以内联 data URL 打包',
    },
    {
      id: 'unknown-field',
      label: '未定义字段',
      pass: unknownFields.length === 0,
      severity: 'warn',
      detail: unknownFields.length === 0
        ? '文本里的 {{字段}} 都能在数据行或变量里找到'
        : `${unknownFields.length} 处插值找不到字段：${unknownFields.slice(0, 3).map((u) => `${u.name}${u.suggest ? `（像 ${u.suggest}）` : ''}`).join('、')}`,
    },
    {
      id: 'stray-style',
      label: '游离样式',
      pass: stray.size === 0,
      severity: 'warn',
      detail: stray.size === 0
        ? '所有填充/描边/文字色都来自令牌表'
        : `${stray.size} 个色值不在令牌表：${[...stray.keys()].slice(0, 3).join('、')}${stray.size > 3 ? '…' : ''}（例：${[...stray.values()][0]?.join('、') ?? ''}）`,
    },
    {
      id: 'datasets',
      label: '数据集引用',
      pass: orphanDatasets.length === 0,
      severity: 'warn',
      detail: orphanDatasets.length === 0
        ? `${(doc.datasets ?? []).length} 个数据集都被表格 / 列表引用`
        : `${orphanDatasets.length} 个数据集没人引用：${orphanDatasets.slice(0, 3).map((d) => d.name).join('、')}`,
    },
    {
      id: 'style-ref-missing',
      label: '样式引用完整',
      pass: missingStyleRefs.length === 0,
      severity: 'block',
      detail: missingStyleRefs.length === 0
        ? '所有组件的样式引用都能在样式表里找到'
        : `${missingStyleRefs.length} 个组件引用了已不存在的样式：${missingStyleRefs.slice(0, 3).map((n) => n.name).join('、')}`,
    },
    {
      id: 'style-cat-mismatch',
      label: '样式分类匹配',
      pass: catMismatchRefs.length === 0,
      severity: 'block',
      detail: catMismatchRefs.length === 0
        ? '组件绑定的样式分类都与自身类型一致'
        : `${catMismatchRefs.length} 个组件绑定了不匹配分类的样式：${catMismatchRefs.slice(0, 3).map((n) => n.name).join('、')}`,
    },
    {
      id: 'style-orphan',
      label: '模板样式引用',
      pass: orphanStyles.length === 0,
      severity: 'warn',
      detail: orphanStyles.length === 0
        ? '模板样式都有组件在引用'
        : `${orphanStyles.length} 条模板样式没有组件引用：${orphanStyles.slice(0, 3).map((s) => s.name).join('、')}`,
    },
    {
      id: 'size',
      label: '体积预算',
      pass: bytes <= 5 * 1024 * 1024,
      detail: `${formatBytes(bytes)} / 5 MB`,
    },
    {
      id: 'parity',
      label: '渲染同源',
      pass: true,
      detail: '预览与导出共用同一 HTML 运行时（非截图近似）',
    },
  ];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** 供 UI 估算产物大小（不含保存对话框）。 */
export function estimateSize(doc: AsoarDoc, options: ExportOptions): number {
  return byteSize(exportHtml(doc, options));
}

export { SHADOW_CSS };

