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

export function encodeProject(doc: AsoarDoc): string {
  // 顶层展开文档字段，再强制补 kind；不写入任何运行时字段（视口、脏标记等）。
  const out = { kind: PROJECT_KIND, ...doc };
  // 以防文档对象里残留同名字段覆盖 kind；赋值不会改变 kind 的字段顺序。
  (out as { kind?: string }).kind = PROJECT_KIND;
  return `${JSON.stringify(out, null, 2)}\n`;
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
    const normalized = withSchema(doc);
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
