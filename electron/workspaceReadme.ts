import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AGENTS_FILE,
  README_BACKUP_FILE,
  README_FILE,
  formatStamp,
  planWorkspaceReadme,
  summarizeOps,
  type ReadmeCapabilities,
  type ReadmeAction,
} from '../src/shared/workspaceReadme';
import { OP_SPECS } from '../src/mcp/authoring';
import { PRESETS } from '../src/model/presets';
import { ACTIONS, TRIGGERS } from '../src/model/prototype';

/**
 * 能力计数：直接读源码注册表的长度，README 里的数字永远跟当前版本一致（不再手写常量）。
 * 第二十八轮：README 曾写「29 个 op」而源码已是 41，就是因为数字是人改的。
 */
export function capabilitiesFromSource(): ReadmeCapabilities {
  return {
    ops: OP_SPECS.length,
    presets: PRESETS.length,
    actions: ACTIONS.length,
    triggers: TRIGGERS.length,
    opFamilies: summarizeOps(OP_SPECS.map((o) => o.name)),
  };
}

/**
 * AI 工作目录 README 同步（主进程专用）：
 * 只写 `README.md` / `AGENTS.md` / `README.md.bak` 三个文件，绝不碰目录里的其他东西。
 * 任何异常都折成返回值，不抛给 IPC 调用方——开机时静默失败，不弹窗、不阻塞启动。
 */

const MAX_README_BYTES = 2 * 1024 * 1024;

export interface SyncWorkspaceReadmeInput {
  dir: string;
  version: string;
  at?: string;
  force?: boolean;
  capabilities?: ReadmeCapabilities;
}

export interface SyncWorkspaceReadmeResult {
  ok: boolean;
  action: ReadmeAction | 'error';
  dir: string;
  version: string;
  at: string;
  reason?: string;
  markerVersion?: string | null;
  readmePath?: string;
  agentsPath?: string;
  wroteReadme?: boolean;
  wroteAgents?: boolean;
  wroteBackup?: boolean;
}

/** Windows 非法字符检查：允许盘符冒号（`X:`），其余 `<>:"|?*` 与控制字符都拒绝。 */
function hasIllegalChars(dir: string): boolean {
  const rest = dir.replace(/^[A-Za-z]:/, '');
  // eslint-disable-next-line no-control-regex
  return /[<>:"|?*\u0000-\u001f]/.test(rest);
}

/** 同目录临时文件 + rename：写到一半断电/被杀也不留半成品 README。 */
async function atomicWrite(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  try {
    await fs.writeFile(tmp, text, 'utf8');
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function syncWorkspaceReadme(
  input: SyncWorkspaceReadmeInput,
): Promise<SyncWorkspaceReadmeResult> {
  const at = input.at || formatStamp(new Date());
  const base = { version: input.version, at };
  const capabilities = input.capabilities ?? capabilitiesFromSource();
  const raw = typeof input.dir === 'string' ? input.dir.trim() : '';
  const skip = (reason: string): SyncWorkspaceReadmeResult => ({
    ok: false,
    action: 'skip',
    dir: raw,
    ...base,
    reason,
  });

  if (!raw) return skip('未设置 AI 工作目录');
  if (!path.isAbsolute(raw)) return skip('工作目录必须是绝对路径');
  if (hasIllegalChars(raw)) return skip('路径含非法字符');

  const dir = path.resolve(raw);
  const readmePath = path.join(dir, README_FILE);
  const agentsPath = path.join(dir, AGENTS_FILE);
  const backupPath = path.join(dir, README_BACKUP_FILE);

  // 1. 目录校验 / 创建
  try {
    const st = await fs.stat(dir);
    if (!st.isDirectory()) return skip('工作目录指向的不是文件夹');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      try {
        await fs.mkdir(dir, { recursive: true });
      } catch (mkErr) {
        return skip(`无法创建目录：${(mkErr as Error).message}`);
      }
    } else {
      return skip(`无法访问目录：${(err as Error).message}`);
    }
  }

  // 2. 读现状
  let existingReadme: string | null = null;
  try {
    const st = await fs.stat(readmePath);
    if (st.size > MAX_README_BYTES) return skip('README.md 超过 2 MB，未自动改写');
    existingReadme = await fs.readFile(readmePath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') return skip(`无法读取 README.md：${(err as Error).message}`);
  }
  const hasAgents = await exists(agentsPath);
  const hasBackup = await exists(backupPath);

  // 3. 判定
  const plan = planWorkspaceReadme({
    existingReadme,
    hasAgents,
    hasBackup,
    version: input.version,
    at,
    workspace: dir,
    capabilities,
    force: !!input.force,
  });

  if (plan.action === 'unchanged' || plan.action === 'skip') {
    const needSkeleton = plan.action === 'unchanged' && plan.agents;
    if (needSkeleton) {
      try {
        await atomicWrite(agentsPath, plan.agents as string);
      } catch (err) {
        return {
          ok: false,
          action: 'skip',
          dir,
          ...base,
          reason: `无法写入 AGENTS.md：${(err as Error).message}`,
          readmePath,
          agentsPath,
          markerVersion: plan.markerVersion ?? null,
        };
      }
    }
    return {
      ok: plan.action === 'unchanged',
      action: plan.action,
      dir,
      ...base,
      reason: plan.reason,
      markerVersion: plan.markerVersion ?? null,
      readmePath,
      agentsPath,
      wroteAgents: !!needSkeleton,
    };
  }

  // 4. 落盘（migrate 先备份、再迁原文、最后换 README）
  try {
    let wroteBackup = false;
    let wroteAgents = false;
    let wroteReadme = false;

    if (plan.action === 'migrate' && plan.writeBackup && existingReadme !== null) {
      await atomicWrite(backupPath, existingReadme);
      wroteBackup = true;
    }
    if (plan.agents !== undefined) {
      await atomicWrite(agentsPath, plan.agents);
      wroteAgents = true;
    }
    if (plan.readme !== undefined) {
      await atomicWrite(readmePath, plan.readme);
      wroteReadme = true;
    }

    return {
      ok: true,
      action: plan.action,
      dir,
      ...base,
      reason: plan.reason,
      markerVersion: plan.markerVersion ?? null,
      readmePath,
      agentsPath,
      wroteReadme,
      wroteAgents,
      wroteBackup,
    };
  } catch (err) {
    return {
      ok: false,
      action: 'error',
      dir,
      ...base,
      reason: `写入失败：${(err as Error).message}`,
      markerVersion: plan.markerVersion ?? null,
      readmePath,
      agentsPath,
    };
  }
}