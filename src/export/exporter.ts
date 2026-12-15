import type { AsoarDoc, ControlSpec, Dataset, DatasetField, ListSpec, PrototypeLink, PrototypeStep, SceneNode } from '../model/types';
import { frameContent, frameOf, framesOf, isPageFrame, pageTargetSize } from '../model/geometry';
import { DEFAULT_FONT } from '../model/doc';
import { activeMode, docModes, easingCssOf, effectiveVars, hotspotNodeIds, linkSteps, resolveTransition, subtreeIds, triggerMs, unreachableFrames, diagnoseLinks } from '../model/prototype';
import { cssText, fillToCss, nodeStyle, SHADOW_CSS } from './styles';
import { contextOf, nearestField, resolveTemplate } from '../model/textResolve';
import { isPanel, panelBox, panelStateNodes } from '../model/panel';
import { resolveTokens } from '../model/styles';
import { RUNTIME_NONCE } from '../shared/csp';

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
    const rowHtml = (row: string[] | null): string =>
      leaves
        .map((n) =>
          renderNode(
            n,
            frame,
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
    return `<div class="asr-list" data-list="${esc(node.id)}" data-row-h="${rowH}" data-gap="${gap}" style="position:absolute;left:${left}px;top:${top}px;width:${node.w}px;height:${height}px">` +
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
      const children =
        frameContent(doc, frame.id, revealIds.size > 0)
          .filter((n) => n.visible !== false || revealIds.has(n.id))
          .map((n) => {
            // 第十四轮：列表数据集容器（组）单独一块，模板与行由它自己排。
            if (n.list) return renderListBlock(n, frame);
            // 第十一轮：面板自己一块；面板里的层由面板块按状态渲染，平铺循环跳过。
            if (isPanel(n)) return renderPanelBlock(doc, n, frame, linksByNode, textRenders, hiddenTextIds, controlNodes, options.shell);
            if (hasPanels && panelOwned(n.id)) return '';
            return renderNode(n, frame, linksByNode.get(n.id), textRenders.get(n.id), hiddenTextIds.has(n.id));
          })
          .join('') +
        // 控件覆盖层必须排在所有图层之后：它要盖在自己的底框/占位文案之上。
        controlNodes
          .filter((c) => c.frame.id === frame.id && !(hasPanels && panelOwned(c.node.id)))
          .map((c) => renderControl(doc, c.node, frame))
          .join('');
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
  const declJs = [hasControls ? CTL_DECL : '', hasTpl ? TPL_DECL : '', hasStates ? STATE_DECL : '', hasPanels ? PANEL_DECL : '', wantPresenter ? PRESENT_DECL : ''].join('');
  const showExtraJs = [
    hasControls ? 'if(window.__asrCtlPaint)window.__asrCtlPaint();' : '',
    hasTpl ? 'if(window.__asrPaintTpl)window.__asrPaintTpl();' : '',
    hasStates ? 'if(window.__asrState)window.__asrState.sync();' : '',
    wantPresenter ? 'if(pr.on)prClear();' : '',
  ].join('');
  const varExtraJs = hasTpl ? 'if(window.__asrPaintTpl)window.__asrPaintTpl();' : '';
  const keysJs = hasStates
    ? "if(/^[1-4]$/.test(e.key)){window.__asrState.go(['base','empty','loading','error'][Number(e.key)-1]);}"
    : '';
  const msgJs = wantPresenter ? "if(m.asr==='present'){if(m.value===false)prExit();else prEnter();}" : '';
  const initExtraJs = [
    hasControls ? 'if(window.__asrCtlInit)window.__asrCtlInit();' : '',
    hasTpl ? 'if(window.__asrPaintTpl)window.__asrPaintTpl();' : '',
    hasStates ? 'if(window.__asrState)window.__asrState.sync();' : '',
    hasPanels ? 'bindPanels();' : '',
  ].join('');
  /* 值总线（T3）与提交（T4）只在文档真的有控件时接进运行时：
     旧文档注入空串，产物与 V0.1.6 逐字节一致。 */
  const fireExtraJs = (hasControls ? "if(link.action==='submit'){submitForm(link);return;}" : '') +
    (hasPanels ? "if(link.action==='setstate'){applyPanelState(link);return;}" : '');
  const modalExtraJs = hasControls ? 'if(window.__asrCtlBind)window.__asrCtlBind(clone);' : '';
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
  const featureCss = hasStates || wantPresenter || hasControls || hasPanels
    ? `<style>${FEATURE_CSS}\n${hasControls ? CTL_CSS : ''}${hasPanels ? PANEL_CSS : ''}</style>`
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
.asr-lrow{position:absolute;left:0;will-change:transform}
[data-link-id]{cursor:pointer}
.asr-frame[data-link-id]{cursor:pointer}
body.show-hot [data-link-id]{outline:2px solid #0E9F8A;outline-offset:2px;border-radius:6px;
  animation:asrPulse 1.8s ease-in-out infinite}
@keyframes asrPulse{0%,100%{outline-color:rgba(14,159,138,.95)}50%{outline-color:rgba(14,159,138,.35)}}
/* 第四轮：6 种转场共用一组 keyframes，靠 CSS 变量区分方向/幅度/透明度，
   不再为每种“类型×方向”各写一条 @keyframes（旧版 4 个类 → 这里 2 个）。 */
.asr-frame.t-in{animation:asrIn var(--dur,260ms) var(--ease,cubic-bezier(.2,.8,.2,1)) both}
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

  if (node.type === 'text' && node.text) {
    const t = node.text;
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
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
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
      const leafHtml = descendantsOfExport(doc, st.id)
        .map((n) => renderNode(n, origin, linksByNode.get(n.id), textRenders.get(n.id), hiddenTextIds.has(n.id)))
        .join('');
      const ctlHtml = controlNodes
        .filter((c) => c.frame.id === frame.id && isUnder(doc, c.node.id, st.id))
        .map((c) => renderControl(doc, c.node, origin))
        .join('');
      const on = st.id === activeId ? ' on' : '';
      return `<div class="asr-state${on}" data-sid="${esc(st.id)}" data-sw="${st.w}" data-sh="${st.h}" style="width:${st.w}px;height:${st.h}px">${leafHtml}${ctlHtml}</div>`;
    })
    .join('');

  const scroll = spec.scroll ?? 'none';
  const fit = spec.fit === 'content' ? '1' : '0';
  const swipe = spec.swipe ? '1' : '0';
  const left = panel.x - frame.x;
  const top = panel.y - frame.y;

  // 固定到浏览器视口：position:fixed 相对“外壳的 padding 盒”（外壳有 transform 时），
  // 所以横向要补上 8px 外壳内边距；没有外壳时补 0，两种导出都对齐画板左缘。
  const pin = spec.pinViewport;
  let posStyle: string;
  let pinAttr = '';
  if (pin && pin.side) {
    const pad = shell ? 8 : 0;
    const margin = Math.max(0, pin.margin || 0);
    const horiz = `left:${left + pad}px`;
    const vert = `top:${top + pad}px`;
    if (pin.side === 'top') posStyle = `position:fixed;${horiz};top:${margin}px`;
    else if (pin.side === 'bottom') posStyle = `position:fixed;${horiz};bottom:${margin}px`;
    else if (pin.side === 'left') posStyle = `position:fixed;left:${margin}px;${vert}`;
    else posStyle = `position:fixed;right:${margin}px;${vert}`;
    pinAttr = ` data-pinpanel="1"${pin.front ? ' data-front="1"' : ''}`;
  } else {
    posStyle = `left:${left}px;top:${top}px`;
  }

  const style = [
    posStyle,
    `width:${box.w}px`,
    `height:${box.h}px`,
    `border-radius:${panel.radius}px`,
  ].join(';');
  return `<div class="asr-panel" data-pid="${esc(panel.id)}" data-idx="${Math.max(0, spec.activeIndex)}" data-fit="${fit}" data-scroll="${scroll}" data-swipe="${swipe}"${pinAttr} style="${style}">${statesHtml}</div>`;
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
function renderControl(doc: AsoarDoc, node: SceneNode, frame: SceneNode): string {
  const c = node.control;
  if (!c) return '';
  const left = node.x - frame.x;
  const top = node.y - frame.y;
  const rootStyle = `position:absolute;left:${left}px;top:${top}px;width:${node.w}px;height:${node.h}px;pointer-events:none`;
  const root = (inner: string): string =>
    `<div class="asr-ctl" data-ctl="${esc(c.name)}" data-kind="${c.kind}" style="${rootStyle}">${inner}</div>`;
  const box = geoOf(doc, c.boxNodeId, frame) ?? { x: left, y: top, w: node.w, h: node.h };
  const at = (g: Geo, extra = ''): string =>
    `position:absolute;left:${g.x - left}px;top:${g.y - top}px;width:${g.w}px;height:${g.h}px;${extra}`;
  const font = `13px/1.2 ${DEFAULT_FONT}`;

  if (c.kind === 'input' || c.kind === 'textarea') {
    const common = at(
      box,
      `border:0;outline:0;background:transparent;font:${font};color:#141A26;padding:0 13px;resize:none;caret-color:#3E6BE0;pointer-events:auto`,
    );
    const el =
      c.kind === 'textarea'
        ? `<textarea class="asr-in" data-ctl-in placeholder="${esc(c.placeholder ?? '')}" style="${common};padding-top:10px">${esc(c.value ?? '')}</textarea>`
        : `<input class="asr-in" data-ctl-in type="text" inputmode="text" placeholder="${esc(c.placeholder ?? '')}" value="${esc(c.value ?? '')}" style="${common}">`;
    return root(el);
  }

  if (c.kind === 'select') {
    const opts = c.options ?? [];
    const inner = opts
      .map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`)
      .join('');
    return root(
      `<select class="asr-in asr-sel" data-ctl-in style="${at(
        box,
        `border:0;outline:0;background:transparent;font:${font};color:#141A26;padding:0 30px 0 13px;appearance:none;-webkit-appearance:none;pointer-events:auto`,
      )}">${inner}</select>`,
    );
  }

  if (c.kind === 'switch') {
    return root(
      `<input class="asr-sw" data-ctl-in type="checkbox" ${c.value === 'false' ? '' : 'checked'} style="${at(
        box,
        'margin:0;opacity:0;cursor:pointer;pointer-events:auto',
      )}">`,
    );
  }

  if (c.kind === 'stepper') {
    const txt = geoOf(doc, c.textNodeId, frame) ?? box;
    const h = box.h;
    return root(
      `<button type="button" class="asr-hit" data-step="-1" tabindex="-1" style="${at(
        { x: box.x, y: box.y, w: 36, h },
        'border:0;background:transparent;cursor:pointer;pointer-events:auto',
      )}"></button>` +
        `<input class="asr-num" data-ctl-in type="number" min="${c.min ?? 0}" max="${c.max ?? 99}" step="${
          c.step ?? 1
        }" value="${esc(c.value ?? '1')}" style="${at(
          txt,
          'border:0;outline:0;background:transparent;text-align:center;font:600 13px/1 ' +
            DEFAULT_FONT +
            ';color:#141A26;padding:0;appearance:textfield;-moz-appearance:textfield;pointer-events:auto',
        )}">` +
        `<button type="button" class="asr-hit" data-step="1" tabindex="-1" style="${at(
          { x: box.x + box.w - 36, y: box.y, w: 36, h },
          'border:0;background:transparent;cursor:pointer;pointer-events:auto',
        )}"></button>`,
    );
  }

  if (c.kind === 'rating') {
    const stars = geoOf(doc, c.textNodeId, frame) ?? { x: box.x, y: box.y, w: node.w, h: box.h };
    const cells = [1, 2, 3, 4, 5]
      .map(
        (i) =>
          `<button type="button" class="asr-star" data-rate="${i}" tabindex="-1" style="${at(
            { x: stars.x + ((i - 1) * stars.w) / 5, y: stars.y, w: stars.w / 5, h: stars.h },
            'border:0;background:transparent;cursor:pointer;pointer-events:auto',
          )}"></button>`,
      )
      .join('');
    return root(cells + `<input data-ctl-in type="hidden" value="${esc(c.value ?? '0')}">`);
  }

  if (c.kind === 'slider') {
    return root(
      `<input class="asr-rg" data-ctl-in type="range" min="${c.min ?? 0}" max="${c.max ?? 100}" step="${
        c.step ?? 1
      }" value="${esc(c.value ?? '0')}" style="${at(
        { x: box.x, y: box.y - 8, w: box.w, h: box.h + 16 },
        'margin:0;opacity:0;cursor:pointer;pointer-events:auto',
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
      )}" ${checked ? 'checked' : ''} style="${at(og, 'margin:0;opacity:0;cursor:pointer;pointer-events:auto')}">`;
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
    name: c.name,
    label: c.label ?? '',
    placeholder: c.placeholder ?? '',
    required: !!c.required,
    minLen: c.minLen ?? 0,
    maxLen: c.maxLen ?? 0,
    ...(typeof c.min === 'number' ? { min: c.min } : {}),
    ...(typeof c.max === 'number' ? { max: c.max } : {}),
    step: c.step ?? 1,
    pattern: c.pattern ?? '',
    patternHint: c.patternHint ?? '',
    value: c.value ?? '',
    frameId: frame.id,
    boxNodeId: c.boxNodeId ?? '',
    textNodeId: c.textNodeId ?? '',
    progressNodeId: c.progressNodeId ?? '',
    knobNodeId: c.knobNodeId ?? '',
    scoreNodeId: c.scoreNodeId ?? '',
    options: (c.options ?? []).map((o) => ({ value: o.value, label: o.label, nodeId: o.nodeId ?? '' })),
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
  function panelEl(pid){ return document.querySelector('[data-pid="'+pid+'"]'); }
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

/* ---------------- 第七轮 T1/T2：控件与校验的样式（只随控件注入） ---------------- */
const CTL_CSS = String.raw`
/* 真控件是透明的，视觉仍由预设底框/轨道/滑块提供；只有文字与错误提示自己上色。 */
.asr-ctl{pointer-events:none}
.asr-ctl input,.asr-ctl select,.asr-ctl textarea{font-family:inherit}
.asr-in::placeholder{color:#A9B2C2;opacity:1}
.asr-sel:focus,.asr-in:focus{outline:none}
.asr-num::-webkit-outer-spin-button,.asr-num::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.asr-err{position:absolute;display:none;color:#D33A3F;font:11px/1.4 ${DEFAULT_FONT};white-space:nowrap;pointer-events:none}
.asr-opt-mark{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#fff;
  font:700 11px/1 ${DEFAULT_FONT};pointer-events:none}
.asr-opt-mark.asr-dot{width:8px;height:8px;border-radius:50%;background:#fff;color:transparent}
.asr-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:240;padding:9px 14px;
  border-radius:99px;background:rgba(12,18,30,.9);color:#fff;font:12px/1 ${DEFAULT_FONT};
  opacity:0;transition:opacity .18s ease;pointer-events:none}
.asr-toast.on{opacity:1}`;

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

  function ctlFrame(id){return document.querySelector('.asr-frame[data-id="'+id+'"]');}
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
      if(track)track.style.background=on?'#3E6BE0':'#D6DDEA';
      if(knob&&g.box&&g.knob)knob.style.left=(g.box.x+(on?g.box.w-g.knob.w-2:2))+'px';
    }else if(s.kind==='slider'){
      var min=Number(s.min||0),max=Number(s.max||100),v=Number(ctlVal(name)||min);
      var k=max>min?(v-min)/(max-min):0;
      if(k<0)k=0;if(k>1)k=1;
      var prog=ctlEl(s,s.progressNodeId),kn=ctlEl(s,s.knobNodeId);
      if(prog&&g.box)prog.style.width=Math.max(0,g.box.w*k)+'px';
      if(kn&&g.box&&g.knob)kn.style.left=(g.box.x+(g.box.w-g.knob.w)*k)+'px';
    }else if(s.kind==='rating'){
      var n=Math.max(0,Math.min(5,Math.round(Number(ctlVal(name))||0)));
      var t=ctlEl(s,s.textNodeId);
      if(t)t.textContent='★★★★★'.slice(0,n)+'☆☆☆☆☆'.slice(0,5-n);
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
    }
  }
  window.__asrCtlPaint=function(){for(var n in CTL)ctlPaint(n);};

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
    e.style.left=(b.x-g.x)+'px';
    e.style.top=(b.y-g.y+b.h+5)+'px';
    e.textContent=msg||'';
    e.style.display=msg?'block':'none';
  }

  function ctlCheck(name,quiet){
    var s=CTL[name];if(!s)return '';
    var txt=String(ctlVal(name)==null?'':ctlVal(name));
    var msg='';
    if(s.required&&txt.replace(/\s/g,'')==='')msg='请填写'+(s.label||s.name);
    else if(s.minLen&&txt.length<s.minLen)msg='至少 '+s.minLen+' 个字';
    else if(s.maxLen&&txt.length>s.maxLen)msg='最多 '+s.maxLen+' 个字';
    else if((s.kind==='stepper'||s.kind==='slider'||s.kind==='rating')&&txt!==''&&
      ((typeof s.min==='number'&&Number(txt)<s.min)||(typeof s.max==='number'&&Number(txt)>s.max))){
      msg='需在 '+s.min+'–'+s.max+' 之间';
    }else if(s.pattern&&txt!==''){
      try{if(!(new RegExp(s.pattern)).test(txt))msg=s.patternHint||'格式不正确';}catch(e){}
    }
    if(!quiet)ctlMark(name,msg);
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
    var f=frames[cur];if(!f)return;
    var fid=f.getAttribute('data-id'),values={},errors=[],first='';
    for(var n in CTL){
      if(CTL[n].frameId!==fid)continue;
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
      ctlPaint(c.name);ctlCheck(c.name,true);
    },true);
    document.addEventListener('change',function(e){
      var c=ctx(e.target);
      if(!c||!e.target.closest('[data-ctl-in]'))return;
      ctlPaint(c.name);ctlCheck(c.name,true);
    },true);
    document.addEventListener('blur',function(e){
      var c=ctx(e.target);
      if(!c||!e.target.closest('[data-ctl-in]'))return;
      ctlCheck(c.name);
    },true);
    document.addEventListener('click',function(e){
      var c=ctx(e.target);
      if(!c)return;
      var b=e.target.closest('[data-step],[data-rate]');
      if(!b)return;
      var inp=c.root.querySelector('[data-ctl-in]');
      if(!inp)return;
      if(b.hasAttribute('data-rate')){
        inp.value=b.getAttribute('data-rate');
      }else{
        var step=Number(c.s.step||1);
        var next=(Number(inp.value)||0)+Number(b.getAttribute('data-step'))*step;
        if(typeof c.s.min==='number'&&next<c.s.min)next=c.s.min;
        if(typeof c.s.max==='number'&&next>c.s.max)next=c.s.max;
        inp.value=String(next);
      }
      ctlPaint(c.name);ctlCheck(c.name,true);
    },true);
  }
  window.__asrCtlBind=ctlBind;

  window.__asrCtlInit=function(){
    ctlBind();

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
  /* A3：栈里既能放帧也能放弹窗（返回优先关窗，语义与常见的“上一个容器”一致）。 */
  var overlays = [];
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
    frame.classList.add('t-in');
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
    var type = link.transition;
    var big = type === 'slide-out';
    var off = offsetOf(link, link.direction || 'left', big);
    var ox = negate(off.tx), oy = negate(off.ty);
    prev.style.setProperty('--ox', ox);
    prev.style.setProperty('--oy', oy);
    prev.style.setProperty('--dur', (link.duration || 260) + 'ms');
    prev.style.setProperty('--ease', link.ease || easingOf(link.easing));
    prev.classList.add('on', 't-out');
    var dur = link.duration || 260;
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
      f.classList.remove('t-in', 't-out');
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

  /* 分支上挂的是“完整动作”，这里把它当成一条没有触发的连线再走一遍 fire。 */
  function execBranch(b, depth) {
    if (!b || !b.action || depth > 4) return;
    fire({
      action: b.action,
      target: b.targetFrameId || '',
      url: b.url || '',
      scrollTo: b.scrollTo || 'top',
      setvar: b.setvar,
      varMode: b.varMode,
      modal: b.modal,
      variant: b.variant,
      scrollin: b.scrollin,
      cond: b.cond,
      _depth: depth
    });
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
    var f = frames[cur];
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
  function bindPins() {
    /* 页面模式：滚动发生在窗口上，贴顶 / 贴左同样按滚动量反向补偿。 */
    if (pageMode) {
      window.addEventListener('scroll', function () {
        var cf = frames[cur];
        if (!cf) return;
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
        var el = document.querySelector('[data-nid="' + st.ids[j] + '"]');
        if (el && el.style) el.style.display = show ? '' : 'none';
      }
    }
  }

  /** 当前可见的状态 id（悬停复原用）。 */
  function visibleState(cfg) {
    if (!cfg || !cfg.states) return '';
    for (var i = 0; i < cfg.states.length; i++) {
      var st = cfg.states[i];
      var rootEl = document.querySelector('[data-nid="' + st.id + '"]');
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
      var f = frames[cur];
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
      if (isFormEl(el)) return null;          /* 原生控件：不触发跳转，也不继续穿透 */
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
  }, false);

  /* ---------------- 第十四轮：图层类动作 ---------------- */

  function nodeEl(nid) {
    if (!nid) return null;
    return document.querySelector('[data-nid="' + nid + '"]');
  }

  /* {{变量}} 在运行时的插值（设置文本用，与 TPL 同一口径）。 */
  function paintVars(s) {
    return String(s == null ? '' : s).replace(/\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g, function (all, k) {
      return vars[k] === undefined ? all : String(vars[k]);
    });
  }

  function applyShowHide(link) {
    var sc = link.showhide || {};
    var el = nodeEl(sc.nodeId);
    if (!el) return;
    var show = link.action === 'toggle' ? el.getAttribute('data-hid') === '1' : link.action === 'show';
    var dur = sc.duration || 220;
    var eff = sc.effect || 'none';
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
    var box = document.querySelector('[data-list="' + nid + '"]');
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

  window.addEventListener('resize', function () { scaleToFit(); sizePages(); });

  var startIdx = indexOfId(data.start);
  if (startIdx < 0) startIdx = 0;
  bindPins();
  if (frames.length) {
    frames[startIdx].classList.add('on');
    cur = startIdx;
    scaleToFit();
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
    for (const st of l.then ?? []) {
      if (st.action === 'navigate' && !st.targetFrameId) return true;
      if (st.action === 'show' || st.action === 'hide' || st.action === 'toggle') {
        if (!st.showhide?.nodeId || !doc.nodes[st.showhide.nodeId]) return true;
      }
      if (st.action === 'settext' && (!st.settext?.nodeId || !doc.nodes[st.settext.nodeId])) return true;
      if (st.action === 'setimage' && !st.setimage?.nodeId) return true;
      if (st.action === 'transform' && !st.transform?.nodeId) return true;
      if (st.action === 'list' && !st.list?.listId) return true;
    }
    return false;
  });
  const issues = diagnoseLinks(doc);
  const orphans = unreachableFrames(doc);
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
  const ALLOW_ALWAYS = new Set(['#ffffff', '#fff', 'none', 'transparent']);
  const stray = new Map<string, string[]>(); // 颜色 → 节点名样本
  const checkStray = (color: string | null | undefined, node: SceneNode): void => {
    if (!color) return;
    const key = color.toLowerCase();
    if (!key.startsWith('#') || palette.has(key) || ALLOW_ALWAYS.has(key)) return;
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

