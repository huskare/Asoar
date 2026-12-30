import { loadSettings } from './settings';

/**
 * AI 工作目录 README 同步的渲染层入口（第二十四轮）：
 * - 启动时（App 挂载后）调用一次；
 * - 设置里改过工作目录后调用一次；
 * - 设置页「重新生成 README」用 force。
 * 真正的落盘在主进程（electron/workspaceReadme.ts）；这里只记住上次结果给设置页显示。
 */

const STATE_KEY = 'asoar.workspace-readme.v1';

export interface ReadmeSyncState {
  ok: boolean;
  action: string;
  dir: string;
  version: string;
  /** 文件里写的时间戳（本地时间 YYYY-MM-DD HH:mm）。 */
  at: string;
  reason?: string;
  wroteReadme?: boolean;
  wroteAgents?: boolean;
  wroteBackup?: boolean;
  /** 发起同步的本机时间（ISO），用于判断「上次同步」。 */
  checkedAt: string;
}

export function loadReadmeSyncState(): ReadmeSyncState | null {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ReadmeSyncState> | null;
    if (!v || typeof v !== 'object' || typeof v.action !== 'string') return null;
    return v as ReadmeSyncState;
  } catch {
    return null;
  }
}

export function saveReadmeSyncState(state: ReadmeSyncState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // 隐私模式 / 配额满：只是状态展示，失败不影响同步本身。
  }
}

/** 按设置触发一次同步；浏览器预览或关闭自动同步时返回 null，不打扰。 */
export async function syncWorkspaceReadmeNow(opts?: {
  force?: boolean;
  /** 覆盖设置里的目录（设置页保存前手动重生成时用草稿值）。 */
  dir?: string;
}): Promise<ReadmeSyncState | null> {
  const native = window.asr;
  if (!native?.syncWorkspaceReadme) return null;
  const force = opts?.force === true;
  const settings = loadSettings();
  if (!settings.autoSyncReadme && !force) return null;
  const dir = (opts?.dir ?? settings.aiWorkspace).trim();
  if (!dir) return null;

  let state: ReadmeSyncState;
  try {
    const r = await native.syncWorkspaceReadme({ dir, force });
    state = {
      ok: r.ok,
      action: r.action,
      dir: r.dir || dir,
      version: r.version || '',
      at: r.at || '',
      reason: r.reason,
      wroteReadme: r.wroteReadme,
      wroteAgents: r.wroteAgents,
      wroteBackup: r.wroteBackup,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    state = {
      ok: false,
      action: 'error',
      dir,
      version: '',
      at: '',
      reason: (err as Error).message,
      checkedAt: new Date().toISOString(),
    };
  }
  saveReadmeSyncState(state);
  return state;
}

/** 给设置页状态行用的一句话描述。 */
export function describeReadmeSync(state: ReadmeSyncState | null, currentDir: string): string {
  if (!state) return '尚未同步（桌面版启动时自动生成）';
  if (state.dir && state.dir.replace(/\\/g, '/').toLowerCase() !== currentDir.replace(/\\/g, '/').toLowerCase()) {
    return `当前目录还没同步过（上次同步的是 ${state.dir}）`;
  }
  if (state.action === 'skip' || state.action === 'error') {
    return `跳过：${state.reason || '未说明的原因'}`;
  }
  if (state.action === 'migrate') {
    return `已把原 README 迁到 AGENTS.md，并生成 ${state.version ? `v${state.version} ` : ''}README · ${state.at}`;
  }
  if (state.action === 'refresh-readme' || state.action === 'write-readme') {
    return `README 已生成/更新到 ${state.version ? `v${state.version}` : '当前版本'} · ${state.at}`;
  }
  if (state.action === 'unchanged') {
    return `README 已是最新（${state.version ? `v${state.version}` : '当前版本'}）· ${state.at || ''}`.replace(' ·  ', '');
  }
  return `同步完成 · ${state.at}`;
}
