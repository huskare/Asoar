/** 命令总线与 CLI/MCP 共用的一套错误码：错误信息要能被模型读懂并自行修复。 */
export type AsrCode =
  | 'E_ARGS'
  | 'E_NOT_FOUND'
  | 'E_BAD_BOUNDS'
  | 'E_VALIDATE'
  | 'E_CONFLICT'
  | 'E_GATE_BLOCK'
  | 'E_PATH'
  | 'E_READONLY'
  | 'E_LOCK'
  | 'E_PARSE'
  | 'E_INTERNAL';

export interface AsrErrorDetail {
  /** 给模型看的候选/合法区间/字段路径。 */
  hint?: string;
  candidates?: string[];
  pointer?: string;
  [k: string]: unknown;
}

export class AsrError extends Error {
  code: AsrCode;
  detail: AsrErrorDetail;

  constructor(code: AsrCode, message: string, detail: AsrErrorDetail = {}) {
    super(message);
    this.name = 'AsrError';
    this.code = code;
    this.detail = detail;
  }

  toJSON(): { code: AsrCode; message: string; detail: AsrErrorDetail } {
    return { code: this.code, message: this.message, detail: this.detail };
  }
}

export function toAsrError(err: unknown): AsrError {
  if (err instanceof AsrError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  return new AsrError('E_INTERNAL', msg);
}
