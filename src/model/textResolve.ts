import type { AsoarDoc, Dataset, SceneNode } from './types';
import { datasetById } from './dataset';
import { docVars } from './prototype';

/**
 * 文本插值（第六轮 T5）
 *
 * 语法只有两种：{{字段key}} 与 {{变量名}}，不做表达式。
 * 查找顺序：当前数据行（字段）→ 原型变量。同名时字段赢。
 *
 * 三个消费者共用这一处：
 * - 画布（contentLayer）：显示解析后的真值，编辑态显示模板原文；
 * - 导出 / 预览（exporter）：字段在导出时落成静态值，变量留给运行时替换；
 * - 门禁（runGate）：未定义字段出 unknown-field（warn，不阻断导出）。
 */

export const FIELD_RE = /\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g;

export interface TextContext {
  fields: Record<string, string>;
  vars: Record<string, string>;
  /** 有行上下文时用于「未定义字段」提示的候选集。 */
  fieldNames?: string[];
}

export interface ResolvedText {
  text: string;
  /** 未解析的插值键（字段与变量都没有）。 */
  unknown: string[];
  /** 命中的字段键 / 变量名，用于“哪些是变量、导出时需运行时替换”。 */
  usedVars: string[];
  usedFields: string[];
}

const VAR_RE = /\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g;

/** 解析一段模板文本。 */
export function resolveTemplate(content: string, ctx: TextContext): ResolvedText {
  const unknown: string[] = [];
  const usedVars: string[] = [];
  const usedFields: string[] = [];
  if (!content || content.indexOf('{{') < 0) return { text: content, unknown, usedVars, usedFields };
  const text = content.replace(VAR_RE, (all, rawKey: string) => {
    const key = rawKey.trim();
    if (ctx.fields && Object.prototype.hasOwnProperty.call(ctx.fields, key)) {
      if (!usedFields.includes(key)) usedFields.push(key);
      return ctx.fields[key] ?? '';
    }
    if (ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, key)) {
      if (!usedVars.includes(key)) usedVars.push(key);
      return ctx.vars[key] ?? '';
    }
    if (!unknown.includes(key)) unknown.push(key);
    return all;
  });
  return { text, unknown, usedVars, usedFields };
}

/** 文档级变量字典（初值）。 */
export function varsOf(doc: AsoarDoc): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of docVars(doc)) out[v.name] = v.value ?? '';
  return out;
}

export interface NodeDataContext {
  dataset: Dataset | null;
  record: Record<string, string>;
}

/** 文本节点的数据行上下文：bind.datasetId + bind.row（缺省首行）。 */
export function nodeData(doc: AsoarDoc, node: SceneNode): NodeDataContext {
  const ds = datasetById(doc, node.bind?.datasetId);
  if (!ds) return { dataset: null, record: {} };
  const row = Math.max(0, Math.min(ds.rows.length - 1, node.bind?.row ?? 0));
  const record: Record<string, string> = {};
  ds.fields.forEach((f, c) => {
    record[f.key] = ds.rows[row]?.[c] ?? '';
  });
  return { dataset: ds, record };
}

export function contextOf(doc: AsoarDoc, node: SceneNode): TextContext {
  const { dataset, record } = nodeData(doc, node);
  return {
    fields: record,
    vars: varsOf(doc),
    fieldNames: dataset?.fields.map((f) => f.key),
  };
}

/** 画布 / 预览用：节点显示文本（解析真值）。 */
export function displayText(doc: AsoarDoc, node: SceneNode): string {
  const content = node.text?.content ?? '';
  if (content.indexOf('{{') < 0) return content;
  return resolveTemplate(content, contextOf(doc, node)).text;
}

/** 模板里出现的所有键（不区分字段/变量），供改名同步与门禁使用。 */
export function templateKeys(content: string): string[] {
  const out: string[] = [];
  if (content.indexOf('{{') < 0) return out;
  content.replace(VAR_RE, (_m, k: string) => {
    const key = k.trim();
    if (!out.includes(key)) out.push(key);
    return _m;
  });
  return out;
}

/** 编辑距离（未定义字段的「最近似」建议，阈值 2）。 */
export function distance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    const next = [i];
    for (let j = 1; j <= n; j += 1) {
      next[j] = Math.min(prev[j] + 1, next[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = next;
  }
  return prev[n];
}

export function nearestField(name: string, candidates: string[]): string | null {
  let best: string | null = null;
  let bestD = 3;
  for (const c of candidates) {
    const d = distance(name.toLowerCase(), c.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/** 字段改名：把文档里所有文本的 {{旧key}} 改成 {{新key}}（返回改动条数）。 */
export function renameFieldInDoc(doc: AsoarDoc, oldKey: string, newKey: string): number {
  if (!oldKey || !newKey || oldKey === newKey) return 0;
  let touched = 0;
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node.text || node.text.content.indexOf('{{') < 0) continue;
    const next = node.text.content.replace(VAR_RE, (all, k: string) => (k.trim() === oldKey ? `{{${newKey}}}` : all));
    if (next !== node.text.content) {
      node.text.content = next;
      touched += 1;
    }
  }
  return touched;
}

/** 变量改名：同步改写文本里的 {{旧名}}（第四轮只在连线里改，本轮扩到文本）。 */
export function renameVarInDoc(doc: AsoarDoc, oldName: string, newName: string): number {
  return renameFieldInDoc(doc, oldName, newName);
}
