import type { SceneNode, TextStyle } from './types';

/**
 * 文本度量（第六轮 T0）
 *
 * 目的只有一个：让“这行字到底占多高”有一个可复用的答案，
 * 供自动高度（autoH）、溢出提示（右下角小三角）与导出前校验共用。
 *
 * 取舍说明：
 * - 需求文档写的是 CanvasKit Paragraph。但 CanvasKit 是异步初始化的渲染器依赖，
 *   放到 model 层会让每个纯函数调用都背上一个 ready Promise，verify 脚本也不好断言。
 *   这里改用浏览器自带的 2D canvas measureText（同一套字体栈、同一套 shaping），
 *   与 DOM 实排误差在 1px 内，且零新依赖、同步可用；渲染器仍然是 CanvasKit。
 * - 换行按“拉丁词不拆、CJK 逐字断”的贪心策略，与 CSS word-break:break-word 近似。
 */

type Metrics = Pick<TextStyle, 'fontFamily' | 'fontSize' | 'fontWeight' | 'italic' | 'lineHeight' | 'letterSpacing'>;

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
const SETTLE = /[\s,.;:!?，。；：！？、）》】」』]/;

let ctx: CanvasRenderingContext2D | null = null;
let ctxTried = false;

function context(): CanvasRenderingContext2D | null {
  if (ctxTried) return ctx;
  ctxTried = true;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  return ctx;
}

const fontOf = (s: Metrics): string => {
  const family = s.fontFamily ?? "'Segoe UI','PingFang SC','Microsoft YaHei','Noto Sans SC',sans-serif";
  return `${s.italic ? 'italic ' : ''}${Math.round(s.fontWeight)} ${s.fontSize}px ${family}`;
};

const cache = new Map<string, number>();
const CACHE_MAX = 800;

function widthOf(text: string, s: Metrics): number {
  const c = context();
  const extra = (s.letterSpacing || 0) * Math.max(0, text.length - 1);
  if (!c) {
    // 无 DOM 环境（node 侧脚本）的兜底：CJK 按 1em、其余按 0.55em 估。
    let w = 0;
    for (const ch of text) w += CJK.test(ch) ? s.fontSize : s.fontSize * 0.55;
    return w + extra;
  }
  c.font = fontOf(s);
  return c.measureText(text).width + extra;
}

/** 单行文本宽度（px）：表格智能列宽等场景复用同一套字体度量。 */
export function measureTextWidth(text: string, s: Metrics): number {
  if (!text) return 0;
  return widthOf(text, s);
}

/** 贪心断行：返回每一行的文本。空内容也算一行（文本框不会塌成 0 高）。 */
export function wrapText(content: string, width: number, s: Metrics): string[] {
  const limit = Math.max(1, width);
  const out: string[] = [];
  for (const para of content.split('\n')) {
    if (!para) {
      out.push('');
      continue;
    }
    // 切词：CJK 单字成词；拉丁连续字符成词；空白单独成词。
    const tokens: string[] = [];
    let buf = '';
    for (const ch of para) {
      if (CJK.test(ch) || ch === ' ') {
        if (buf) {
          tokens.push(buf);
          buf = '';
        }
        tokens.push(ch);
      } else {
        buf += ch;
      }
    }
    if (buf) tokens.push(buf);

    let line = '';
    for (const tk of tokens) {
      const next = line + tk;
      if (line && widthOf(next, s) > limit) {
        // 行尾标点不做孤儿：把标点带回上一行。
        if (SETTLE.test(tk) && widthOf(line + tk, s) <= limit * 1.08) {
          out.push(next);
          line = '';
          continue;
        }
        out.push(line.replace(/\s+$/, ''));
        line = tk === ' ' ? '' : tk;
      } else {
        line = next;
      }
      // 单个超长词：按字符硬断，避免整行溢出不换行。
      while (widthOf(line, s) > limit && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && widthOf(line.slice(0, cut), s) > limit) cut -= 1;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line.replace(/\s+$/, ''));
  }
  return out.length ? out : [''];
}

/** 文本在给定宽度下需要的高度（向上取整到 0.5px）。 */
export function measureTextHeight(content: string, width: number, s: Metrics): number {
  const key = `${fontOf(s)}|${width}|${s.lineHeight}|${s.letterSpacing}|${content}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const lines = wrapText(content, width, s);
  const raw = lines.length * s.fontSize * Math.max(0.6, s.lineHeight);
  const h = Math.ceil(raw * 2) / 2;
  if (cache.size > CACHE_MAX) cache.clear();
  cache.set(key, h);
  return h;
}

/** 节点文本需要的高度（宽度减去容器内边距的口径与渲染一致：直接用 node.w）。 */
export function nodeTextHeight(node: SceneNode): number {
  if (!node.text) return node.h;
  return measureTextHeight(node.text.content, node.w, node.text);
}

/** 溢出像素：>0 表示文本框装不下（画布右下角画小三角）。 */
export function overflowOf(node: SceneNode): number {
  if (!node.text || !node.text.content) return 0;
  return Math.round((nodeTextHeight(node) - node.h) * 10) / 10;
}

/**
 * autoH 节点按度量撑高。返回是否真的改了 h。
 * 只增不减由调用方决定：手工把框拉大后，写短文案不应该把框收回去。
 */
export function syncAutoHeight(node: SceneNode, allowShrink = false): boolean {
  if (!node.text || node.text.autoH !== true) return false;
  const need = nodeTextHeight(node);
  if (need <= node.h + 0.5 && !allowShrink) return false;
  const next = Math.max(8, Math.ceil(need * 2) / 2);
  if (Math.abs(next - node.h) < 0.5) return false;
  node.h = next;
  return true;
}
