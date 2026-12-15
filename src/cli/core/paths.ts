import path from 'node:path';
import fs from 'node:fs';
import { AsrError } from './errors';

/** 工作区外的路径一律拒绝：`..`、绝对路径越界、符号链接逃逸都算。 */
export function ensureInside(workspace: string, target: string): string {
  const ws = fs.realpathSync.native(path.resolve(workspace));
  const abs = path.resolve(ws, target);
  // 目标可能还不存在：从最近的已存在祖先取真实路径，避免符号链接绕过。
  let probe = abs;
  const tail: string[] = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  const realBase = fs.existsSync(probe) ? fs.realpathSync.native(probe) : probe;
  const real = tail.length ? path.join(realBase, ...tail) : realBase;
  const rel = path.relative(ws, real);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new AsrError('E_PATH', `路径不在工作区内：${target}`, {
      hint: `允许的根目录是 ${ws}`,
    });
  }
  return abs;
}

export function asDocPath(workspace: string, p: string): string {
  const abs = ensureInside(workspace, p);
  if (!/\.(as|asr\.json)$/i.test(abs)) {
    throw new AsrError('E_VALIDATE', `原型文件必须用 .as 或 .asr.json 结尾：${p}`, {
      hint: '例如 proto/settle.as',
    });
  }
  return abs;
}

/** `new` 未写扩展名时补 `.as`；显式写了别的后缀则原样交给 asDocPath 拒绝。 */
export function withProjectExt(p: string): string {
  if (/\.as$/i.test(p)) return p;
  return path.extname(p) ? p : `${p}.as`;
}

export function ensureDirFor(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}
