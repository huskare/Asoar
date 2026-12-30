import authoringGuide from '../../../docs/ai-authoring.md';

/**
 * AI-03：短版规范（`asoard guide --short` / MCP 资源 `asr://guide/short`）。
 *
 * 全文 68 KB ≈ 20k token，一次「给弹框加个字段」的任务里，看懂入口就要花掉一半上下文。
 * 短版只取干活必需的三节：§0 铁律 + §1 工作流 + §10 门禁与交付前清单（≈ 1/5 体积），
 * 末尾给出「要看什么去查哪一节」。全文仍在 `asoard guide`。
 */

const SHORT_SECTIONS = ['0', '1', '10'];

/** 把整份规范按 `## N. 标题` 切成节（`###` 子节留在所属大节里）。 */
export function splitGuideSections(full: string = authoringGuide): Map<string, string> {
  const out = new Map<string, string>();
  const lines = full.split(/\r?\n/);
  let cur: string | null = null;
  let buf: string[] = [];
  const flush = (): void => {
    if (cur !== null) out.set(cur, buf.join('\n').trim());
  };
  for (const line of lines) {
    const m = /^##\s+(\d+)[.、]\s*(.*)$/.exec(line);
    if (m) {
      flush();
      cur = m[1];
      buf = [line];
    } else if (cur !== null) {
      buf.push(line);
    }
  }
  flush();
  return out;
}

export function buildShortGuide(full: string = authoringGuide): string {
  const secs = splitGuideSections(full);
  const picked = SHORT_SECTIONS.map((n) => secs.get(n)).filter((s): s is string => !!s);
  const head = [
    '# Asoar AI 作者规范 · 短版（够干活的最小集）',
    '',
    '> 本短版 = 全文的 §0 铁律 + §1 工作流 + §10 门禁与交付前清单。全文（预设 / 表格 / 控件 / 交互 / 样式表 / 语义查找）用 `asoard guide` 或 MCP 资源 `asr://guide/authoring`。',
    '> 常用补充：预设 54 个与表格规范看 `asoard guide` §3–§4；交互 §7；组件样式表 §16；`find` / `node` / `diff` / `fix` 语义工具 §18。',
    '',
    '---',
    '',
  ].join('\n');
  return `${head}${picked.join('\n\n')}\n`;
}

export const shortGuide = (): string => buildShortGuide(authoringGuide);
