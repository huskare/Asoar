import type { AsoarDoc } from './types';

/**
 * `.as` 工程文件编解码（纯函数，主进程 / 渲染进程 / CLI 共用）。
 *
 * 约定：
 * - UTF-8、无 BOM、LF、2 空格缩进；
 * - 单文件 JSON，顶层就是文档，额外带 `kind: "asoar.project"`；
 * - `schemaVersion` 沿用 AsoarDoc 里的 "1.0.0"，主版本更高时拒绝打开；
 * - 旧 `.asr.json` 的两种信封（`format:"asoard"` / 裸文档）只读兼容，写回一律 `.as`。
 */
export const PROJECT_KIND = 'asoar.project';
export const PROJECT_EXT = '.as';
export const PROJECT_SCHEMA = '1.0.0';

/**
 * O3（第二十九轮）：节点默认值**不落盘**——“缺省即默认”。
 *
 * 1,675 个节点每个都写着 `visible:true / locked:false / opacity:1 / rotation:0 / fill:null /
 * stroke:null / radius:0 / shadow:"none"`，占紧凑文件 22%。写盘时丢掉这些值，读取时按本表补回，
 * 内存里的文档形状完全不交（下游代码照旧直接读 `n.visible`）。
 *
 * 约束：只丢“值与默认完全相同”的字段；非默认值（visible:false、radius:8…）照旧写。
 * 新加字段如果要进本表，必须同时满足：默认值有唯一真源、所有读写路径都容忍缺失（decodeProject 会补）。
 */
export const NODE_DEFAULTS = {
  rotation: 0,
  visible: true,
  locked: false,
  opacity: 1,
  fill: null,
  stroke: null,
  radius: 0,
  shadow: 'none',
} as const;

type NodeDefaultKey = keyof typeof NODE_DEFAULTS;

function isDefaultValue(key: NodeDefaultKey, value: unknown): boolean {
  const dflt = NODE_DEFAULTS[key];
  if (dflt === null) return value === null;
  return value === dflt;
}

/** 写盘前的节点副本：去掉取默认值的字段（不修改原对象）。 */
function slimNode(n: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(n)) {
    if (k in NODE_DEFAULTS && isDefaultValue(k as NodeDefaultKey, n[k])) continue;
    out[k] = n[k];
  }
  return out;
}

/** 读盘后补回默认值（就地修改，返回同一个对象）。 */
export function fillNodeDefaults(n: Record<string, unknown>): Record<string, unknown> {
  for (const key of Object.keys(NODE_DEFAULTS) as NodeDefaultKey[]) {
    if (n[key] === undefined) n[key] = NODE_DEFAULTS[key];
  }
  return n;
}

export interface DecodedProject {
  doc: AsoarDoc;
  /** 来自旧 `.asr.json` 信封或裸文档：打开后建议另存为 `.as`。 */
  legacy: boolean;
  /** 文件里声明的 schemaVersion，便于提示。 */
  schemaVersion: string;
}

export class ProjectFileError extends Error {
  constructor(
    message: string,
    readonly code: 'E_PARSE' | 'E_SHAPE' | 'E_VERSION' | 'E_EMPTY',
  ) {
    super(message);
    this.name = 'ProjectFileError';
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** 只做打开所需的最低限度校验；更细的字段由 EditorStore 的兜底迁移处理。 */
export function validateProjectDoc(doc: unknown): asserts doc is AsoarDoc {
  const d = asRecord(doc);
  if (!d) throw new ProjectFileError('工程文件不是 JSON 对象。', 'E_SHAPE');
  if (typeof d.id !== 'string' || !d.id) throw new ProjectFileError('工程缺少 id。', 'E_SHAPE');
  if (!Array.isArray(d.pages) || d.pages.length === 0) throw new ProjectFileError('工程缺少 pages。', 'E_SHAPE');
  if (!asRecord(d.nodes)) throw new ProjectFileError('工程缺少 nodes。', 'E_SHAPE');
  if (!asRecord(d.prototype)) throw new ProjectFileError('工程缺少 prototype。', 'E_SHAPE');
}

function withSchema(doc: Record<string, unknown>): AsoarDoc {
  const out = { ...doc } as unknown as AsoarDoc;
  const v = (out as { schemaVersion?: unknown }).schemaVersion;
  if (typeof v !== 'string' || !v.trim()) {
    (out as { schemaVersion?: string }).schemaVersion = PROJECT_SCHEMA;
  }
  return out;
}

/** O3：读盘后把“缺省即默认”的字段补回（写盘时被省掉的那些）。 */
function withNodeDefaults(doc: Record<string, unknown>): Record<string, unknown> {
  const nodes = doc.nodes;
  if (!nodes || typeof nodes !== 'object') return doc;
  for (const n of Object.values(nodes as Record<string, unknown>)) {
    if (n && typeof n === 'object' && !Array.isArray(n)) fillNodeDefaults(n as Record<string, unknown>);
  }
  return doc;
}

export interface EncodeOptions {
  /** 紧凑单行（无缩进）：给「本来就不是 pretty 的文件」做无损回写，不因为一次保存悄悄换格式。 */
  compact?: boolean;
  /** 不丢默认值（默认丢，见 NODE_DEFAULTS）。给需要逐字段快照的场景用。 */
  keepDefaults?: boolean;
}

/**
 * BUG-01（2026-12-28）：桌面端与 CLI 共用同一个「写紧凑还是 pretty」的判定。
 *
 * 背景：CLI 写紧凑（580 KB），桌面端保存写 pretty 2 空格（950 KB，+63%），
 * 一个工程被桌面端重存一次就又胖回去、AI 读文件多花一倍的 token。
 * 规则（共享、可预测）：
 * - 节点数 ≥ COMPACT_NODE_THRESHOLD → 写紧凑（大工程优先体积 / 读写速度）；
 * - 小工程：仍按现有文件的风格（existingCompact 传 true 就继续紧凑），不然 pretty 2 空格便于人看。
 */
export const COMPACT_NODE_THRESHOLD = 200;

export function shouldWriteCompact(doc: AsoarDoc, opts: { existingCompact?: boolean } = {}): boolean {
  if (opts.existingCompact) return true;
  return Object.keys(doc.nodes ?? {}).length >= COMPACT_NODE_THRESHOLD;
}

export function encodeProject(doc: AsoarDoc, opts: EncodeOptions = {}): string {
  // 顶层展开文档字段，再强制补 kind；不写入任何运行时字段（视口、脏标记等）。
  const nodes: Record<string, Record<string, unknown>> = {};
  for (const [id, n] of Object.entries(doc.nodes ?? {})) {
    nodes[id] = opts.keepDefaults ? (n as unknown as Record<string, unknown>) : slimNode(n as unknown as Record<string, unknown>);
  }
  const out = { kind: PROJECT_KIND, ...doc, nodes };
  // 以防文档对象里残留同名字段覆盖 kind；赋值不会改变 kind 的字段顺序。
  (out as { kind?: string }).kind = PROJECT_KIND;
  const json = opts.compact ? JSON.stringify(out) : JSON.stringify(out, null, 2);
  return `${json}\n`;
}

export function decodeProject(text: string): DecodedProject {
  // 兼容 Windows 记事本另存时可能加上的 BOM；写回仍然无 BOM。
  const raw = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!raw.trim()) throw new ProjectFileError('文件是空的。', 'E_EMPTY');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new ProjectFileError(`JSON 解析失败：${(err as Error).message}`, 'E_PARSE');
  }
  const root = asRecord(parsed);
  if (!root) throw new ProjectFileError('工程文件不是 JSON 对象。', 'E_SHAPE');

  // 1) 新格式：{ kind, ...doc }
  if (root.kind === PROJECT_KIND || (Array.isArray(root.pages) && asRecord(root.nodes))) {
    const { kind: _kind, ...doc } = root;
    validateProjectDoc(doc);
    const normalized = withSchema(withNodeDefaults(doc));
    const schemaVersion = normalized.schemaVersion;
    assertVersion(schemaVersion);
    return { doc: normalized, legacy: root.kind !== PROJECT_KIND, schemaVersion };
  }

  // 2) 旧 CLI 信封：{ format:"asoard", schemaVersion:2, doc }
  // 3) 旧裸文档：{ id, pages, nodes, ... }（上面已覆盖，保留分支便于阅读）
  const wrapped = asRecord(root.doc);
  if (wrapped) {
    validateProjectDoc(wrapped);
    // 旧 CLI 信封的 schemaVersion 是数字 2，不能按 "1.0.0" 比较；一律当旧格式只读。
    return { doc: withSchema(wrapped), legacy: true, schemaVersion: PROJECT_SCHEMA };
  }

  validateProjectDoc(root);
  return { doc: withSchema(root), legacy: true, schemaVersion: PROJECT_SCHEMA };
}

function assertVersion(v: string): void {
  const major = Number.parseInt(v.split('.')[0] ?? '', 10);
  const own = Number.parseInt(PROJECT_SCHEMA.split('.')[0] ?? '', 10);
  if (Number.isFinite(major) && major > own) {
    throw new ProjectFileError(
      `工程版本 ${v} 高于当前支持的 ${PROJECT_SCHEMA}，请升级 Asoar。`,
      'E_VERSION',
    );
  }
}
