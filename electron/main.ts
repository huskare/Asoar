import { app, BrowserWindow, clipboard, dialog, ipcMain, net, protocol, shell, nativeTheme } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { APP_CSP } from '../src/shared/csp';
import { syncWorkspaceReadme } from './workspaceReadme';

/**
 * Asoar 桌面壳，有意接受 Chromium 外壳（包体 / 内存 / 版本跟随），
 * 换取与设计稿、Web 运行时、导出物完全一致的渲染结果与迭代速度。
 * 主进程只负责窗口、文件对话框与静态资源协议，不承载任何业务逻辑。
 */

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const APP_SCHEME = 'asr';
const RENDERER_DIR = path.join(__dirname, '..', 'dist');

// 自定义协议必须在 ready 之前声明为 standard + secure，否则 fetch / wasm / 相对路径都会异常。
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

function isAllowedNavigation(url: string): boolean {
  if (DEV_URL) {
    try {
      return new URL(url).origin === new URL(DEV_URL).origin;
    } catch {
      return false;
    }
  }
  return url.startsWith(`${APP_SCHEME}://app/`);
}

async function serveRenderer(request: Request): Promise<Response> {
  const url = new URL(request.url);
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return new Response('Bad Request', { status: 400 });
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';

  // 目录穿越防护：解析后的路径必须仍在 dist 内（用分隔符判断，避免 dist-evil 误判）。
  const root = path.resolve(RENDERER_DIR);
  const filePath = path.normalize(path.join(root, pathname));
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    return new Response('Forbidden', { status: 403 });
  }
  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'content-type': MIME[ext] ?? 'application/octet-stream',
        'cache-control': ext === '.wasm' ? 'public, max-age=604800' : 'no-cache',
      },
    });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
}

let mainWindow: BrowserWindow | null = null;
/** 渲染层报告的“有未保存文件修改”，只用于关闭窗口时决定是否拦一下。 */
let fileDirty = false;
let closePromptOpen = false;
let forceClose = false;
let pendingClose = false;
let pendingOpenPath: string | null = null;

const PROJECT_EXTS = ['.as', '.asr.json'];
const MAX_PROJECT_BYTES = 200 * 1024 * 1024;

function isProjectPath(p: string): boolean {
  const lower = p.toLowerCase();
  return PROJECT_EXTS.some((ext) => lower.endsWith(ext));
}

/** 从 argv 里挑出双击/拖到图标上打开的文件；开发模式下 argv 还带脚本路径，所以必须存在性校验。 */
function projectFromArgv(argv: string[]): string | null {
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('-')) continue;
    if (isProjectPath(arg) && existsSync(arg)) return path.resolve(arg);
  }
  return null;
}

function sendPendingOpenPath(): void {
  if (!pendingOpenPath || !mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('project:open-path', pendingOpenPath);
  pendingOpenPath = null;
}

function deliverOpenPath(filePath: string): void {
  pendingOpenPath = filePath;
  // 页面还在加载时等渲染层 project:ready，避免事件发在 React 订阅之前被丢掉。
  if (mainWindow && !mainWindow.webContents.isLoading()) sendPendingOpenPath();
}

/** 原子写：临时文件 + fsync + 旧文件备份 + rename；失败时原文件保持原样。 */
async function atomicWriteProject(target: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  const bak = `${target}.bak`;
  const handle = await fs.open(tmp, 'w');
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fs.copyFile(target, bak);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      await fs.unlink(tmp).catch(() => undefined);
      throw err;
    }
  }
  try {
    await fs.rename(tmp, target);
  } catch (err) {
    await fs.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

function projectWindow(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
}

function createWindow(): void {
  forceClose = false;
  pendingClose = false;
  fileDirty = false;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    backgroundColor: '#F4F6FA',
    title: 'Asoar',
    show: false,
    autoHideMenuBar: true,
    // 第八轮：去掉系统标题栏，窗口第一行由渲染层自绘（C 工作台）。
    // Windows / Linux 用原生窗口控件叠在自绘标题栏右侧（titleBarOverlay），
    // 保证最小化、最大化吸附、双击还原、拖拽区这些系统行为不用自己实现；
    // macOS 走 hiddenInset，红绿灯位置由系统给。
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const }
      : {
          frame: false,
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: { color: '#ffffff', symbolColor: '#4b5568', height: 40 },
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  mainWindow.on('close', (event) => {
    if (forceClose || !fileDirty) return;
    if (closePromptOpen) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    closePromptOpen = true;
    const choice = dialog.showMessageBoxSync(mainWindow!, {
      type: 'warning',
      title: '保存修改',
      message: '当前工程有未保存的修改。',
      detail: '保存后关闭，或放弃这次修改。',
      buttons: ['保存', '不保存', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    closePromptOpen = false;
    if (choice === 0) {
      pendingClose = true;
      mainWindow?.webContents.send('project:save-request');
      // 渲染层如果因为对话框卡住/崩溃没有回报，不要让窗口永远关不掉。
      setTimeout(() => {
        pendingClose = false;
      }, 30_000);
    } else if (choice === 1) {
      forceClose = true;
      mainWindow?.close();
    }
  });

  if (DEV_URL) {
    void mainWindow.loadURL(DEV_URL);
  } else {
    void mainWindow.loadURL(`${APP_SCHEME}://app/index.html`);
    // 生产环境收紧 CSP：允许 wasm 编译与内联样式，禁止任何远程请求。
    // 第十四轮：预览 iframe（srcdoc）会继承这份 CSP，所以运行时脚本用固定 nonce 放行，
    // 而不是为了预览把 unsafe-inline 放给整个应用。策略与导出器共用一份常量。
    mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [APP_CSP],
        },
      });
    });
  }

  // 外部链接一律交给系统浏览器，应用内不做导航。
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/**
 * asoard CLI 的真实位置：首页「复制 MCP 配置」与 AI 使用说明直接拿它填进客户端配置，
 * 不再复制占位路径 C:/path/to/Asoar/...（那样客户端必然启动失败）。
 */
function resolveAsoardPath(): string {
  const local = path.join(__dirname, 'asoard.cjs'); // 开发 / 未打包：dist-electron/asoard.cjs
  if (!app.isPackaged) return local;
  const unpacked = path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'asoard.cjs');
  if (existsSync(unpacked)) return unpacked;
  return path.join(process.resourcesPath, 'app.asar', 'dist-electron', 'asoard.cjs');
}

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  userData: app.getPath('userData'),
  /** asoard CLI 绝对路径（复制 MCP 配置用）。 */
  asoardPath: resolveAsoardPath(),
}));

/** 系统剪贴板：渲染层复制元件名称/文字、复制 UI 选中文本时统一走主进程，保证可跨程序粘贴。 */
ipcMain.handle('clipboard:writeText', (_event, text: unknown) => {
  if (typeof text !== 'string') return false;
  clipboard.writeText(text);
  return true;
});
ipcMain.handle('clipboard:readText', () => clipboard.readText());

/** 保存单文件 HTML：默认落在「文档/Asoar」，用户可改路径。defaultPath（可选）= 上次导出位置。 */
ipcMain.handle(
  'export:saveHtml',
  async (_event, payload: { html: string; suggestedName: string; defaultPath?: string }) => {
    const safeName = payload.suggestedName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'Asoar 原型';
    const defaultDir = path.join(app.getPath('documents'), 'Asoar');
    await fs.mkdir(defaultDir, { recursive: true });
    // 第三十三轮：有上次导出记录且目录还在 → 系统保存框默认停在上次的目录 + 文件名（不再每次从文档\Asoar 起）。
    let defaultFile = path.join(defaultDir, `${safeName}.html`);
    const preferred = typeof payload.defaultPath === 'string' ? payload.defaultPath.trim() : '';
    if (preferred && path.isAbsolute(preferred) && /\.html?$/i.test(preferred)) {
      try {
        if ((await fs.stat(path.dirname(preferred))).isDirectory()) defaultFile = preferred;
      } catch {
        /* 目录不在 → 回退默认位置 */
      }
    }
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
    const result = await dialog.showSaveDialog(win!, {
      title: '导出单文件 HTML',
      defaultPath: defaultFile,
      filters: [{ name: 'HTML 原型', extensions: ['html'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return { ok: false as const, canceled: true as const };
    await fs.writeFile(result.filePath, payload.html, 'utf8');
    return { ok: true as const, path: result.filePath, bytes: Buffer.byteLength(payload.html, 'utf8') };
  },
);

/**
 * 第三十三轮：覆盖导出 —— 直接写回 .as 里记录的上次位置（不弹系统保存框）。
 * 只接受 .html / .htm 的绝对路径，且目录必须已存在（不自动建目录，方案 D6）。
 */
ipcMain.handle('export:writeHtml', async (_event, payload: { html: string; path: string }) => {
  const html = typeof payload?.html === 'string' ? payload.html : '';
  const target = typeof payload?.path === 'string' ? payload.path.trim() : '';
  if (!html) return { ok: false as const, error: '导出内容为空，未写入。' };
  if (!target || !path.isAbsolute(target) || !/\.html?$/i.test(target)) {
    return { ok: false as const, error: `覆盖目标不合法（需为 .html 绝对路径）：${target}` };
  }
  try {
    const st = await fs.stat(path.dirname(target));
    if (!st.isDirectory()) return { ok: false as const, error: `目录不存在：${path.dirname(target)}` };
  } catch {
    return { ok: false as const, error: `目录不存在：${path.dirname(target)}` };
  }
  try {
    await fs.writeFile(target, html, 'utf8');
    return { ok: true as const, path: target, bytes: Buffer.byteLength(html, 'utf8') };
  } catch (err) {
    return { ok: false as const, error: `写入失败：${(err as Error).message}` };
  }
});

/** 第三十三轮：查一次导出目标状态（导出浮层第 1 节据此显示 可覆盖 / 文件已删 / 目录不存在）。 */
ipcMain.handle('export:inspectTarget', async (_event, target: unknown) => {
  const p = typeof target === 'string' ? target.trim() : '';
  if (!p || !path.isAbsolute(p)) return { ok: false as const, dirExists: false, fileExists: false };
  let dirExists = false;
  let fileExists = false;
  try {
    dirExists = (await fs.stat(path.dirname(p))).isDirectory();
  } catch {
    /* 目录不在 */
  }
  if (dirExists) {
    try {
      fileExists = (await fs.stat(p)).isFile();
    } catch {
      /* 文件不在 */
    }
  }
  return { ok: true as const, dirExists, fileExists };
});

ipcMain.handle('shell:reveal', async (_event, filePath: string) => {
  if (typeof filePath === 'string' && filePath) shell.showItemInFolder(filePath);
  return true;
});

/**
 * AI 工作目录的 README 同步（第二十四轮）：
 * 只写 `README.md` / `AGENTS.md` / `README.md.bak`；结果全部折在返回值里，失败不弹窗。
 */
ipcMain.handle(
  'workspace:syncReadme',
  async (_event, payload?: { dir?: string; force?: boolean }) => {
    try {
      return await syncWorkspaceReadme({
        dir: typeof payload?.dir === 'string' ? payload.dir : '',
        version: app.getVersion(),
        force: payload?.force === true,
      });
    } catch (err) {
      return { ok: false, action: 'error', dir: payload?.dir ?? '', reason: (err as Error).message };
    }
  },
);

/**
 * 第二十四轮：编辑器内 AI 助手的模型请求代理（OpenAI 兼容 /chat/completions）。
 *
 * 生产壳 CSP 是 connect-src 'self'，渲染层不能直连外网；这里由主进程代发 POST，
 * 只放行 http/https，并限制超时。Key 由渲染层传入、不写日志、不落盘。
 */
ipcMain.handle(
  'ai:chat',
  async (_event, payload?: { url?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }) => {
    try {
      const rawUrl = typeof payload?.url === 'string' ? payload.url : '';
      if (!rawUrl) return { ok: false as const, error: '缺少接口地址' };
      let target: URL;
      try {
        target = new URL(rawUrl);
      } catch {
        return { ok: false as const, error: '接口地址不是合法 URL' };
      }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') {
        return { ok: false as const, error: '只支持 http / https 接口地址' };
      }
      const timeout = Math.min(Math.max(Number(payload?.timeoutMs) || 90_000, 5_000), 180_000);
      const headers: Record<string, string> = {};
      if (payload?.headers && typeof payload.headers === 'object') {
        for (const [k, v] of Object.entries(payload.headers)) {
          if (typeof v === 'string') headers[k] = v;
        }
      }
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeout);
      try {
        const res = await net.fetch(target.toString(), {
          method: 'POST',
          headers,
          body: typeof payload?.body === 'string' ? payload.body : '',
          signal: ac.signal,
        });
        const text = await res.text();
        return { ok: true as const, status: res.status, text };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false as const, error: /abort/i.test(msg) ? '请求超时' : msg };
    }
  },
);

/** 打开 `.as`：带路径 = 文件关联/最近文件；不带路径 = 弹系统选择框。 */
ipcMain.handle(
  'project:open',
  async (_event, payload?: { path?: string }) => {
    let target = payload?.path;
    if (!target) {
      const win = projectWindow();
      const options: Electron.OpenDialogOptions = {
        title: '打开 Asoar 工程',
        properties: ['openFile'],
        filters: [
          { name: 'Asoar 工程', extensions: ['as'] },
          { name: '兼容旧原型', extensions: ['json'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      };
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) return { ok: false as const, canceled: true as const };
      target = result.filePaths[0];
    }
    try {
      const stat = await fs.stat(target);
      if (!stat.isFile()) return { ok: false as const, error: '目标不是文件。' };
      if (stat.size > MAX_PROJECT_BYTES) {
        return { ok: false as const, error: `文件超过 200 MB（${Math.round(stat.size / 1024 / 1024)} MB），已拒绝打开。` };
      }
      const text = await fs.readFile(target, 'utf8');
      return { ok: true as const, path: target, text, bytes: stat.size, large: stat.size > 50 * 1024 * 1024 };
    } catch (err) {
      return { ok: false as const, error: `读取失败：${(err as Error).message}` };
    }
  },
);

/** 保存 `.as`：forceDialog=true 走另存为；未写扩展名时自动补 `.as`。 */
ipcMain.handle(
  'project:save',
  async (
    _event,
    payload: { path?: string | null; text: string; suggestedName: string; forceDialog?: boolean },
  ) => {
    const text = typeof payload?.text === 'string' ? payload.text : '';
    if (!text) return { ok: false as const, error: '工程内容为空，未写入。' };
    if (Buffer.byteLength(text, 'utf8') > MAX_PROJECT_BYTES) {
      return { ok: false as const, error: '工程超过 200 MB，未写入。' };
    }
    let target = payload.path ?? null;
    if (!target || payload.forceDialog) {
      const safeName =
        (payload.suggestedName || '未命名原型')
          .replace(/[\\/:*?"<>|]/g, '_')
          .replace(/[. ]+$/g, '')
          .slice(0, 80) || '未命名原型';
      const defaultDir = path.join(app.getPath('documents'), 'Asoar');
      await fs.mkdir(defaultDir, { recursive: true });
      const options: Electron.SaveDialogOptions = {
        title: payload.forceDialog ? '工程另存为' : '保存 Asoar 工程',
        defaultPath: target ?? path.join(defaultDir, `${safeName}.as`),
        filters: [{ name: 'Asoar 工程', extensions: ['as'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      };
      const win = projectWindow();
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return { ok: false as const, canceled: true as const };
      target = result.filePath;
    }
    if (!/\.as$/i.test(target)) target = `${target}.as`;
    try {
      await atomicWriteProject(target, text);
      return { ok: true as const, path: target, bytes: Buffer.byteLength(text, 'utf8') };
    } catch (err) {
      return { ok: false as const, error: `写入失败：${(err as Error).message}` };
    }
  },
);

ipcMain.on('project:set-dirty', (event, dirty: boolean) => {
  if (mainWindow && event.sender === mainWindow.webContents) fileDirty = !!dirty;
});

/** 渲染层挂好 project:open-path 监听后再来取待打开文件。 */
ipcMain.on('project:ready', (event) => {
  if (mainWindow && event.sender === mainWindow.webContents) sendPendingOpenPath();
});

ipcMain.handle('project:save-result', (_event, ok: boolean) => {
  if (!pendingClose) return true;
  pendingClose = false;
  if (ok) {
    forceClose = true;
    mainWindow?.close();
  }
  return true;
});


app.whenReady().then(() => {
  nativeTheme.themeSource = 'light';
  protocol.handle(APP_SCHEME, serveRenderer);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// macOS 双击文件：open-file 可能早于 ready 到达，先记下来等窗口。
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (isProjectPath(filePath)) deliverOpenPath(filePath);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 防止误开第二个实例导致 localStorage 写入竞争。
const initialProject = projectFromArgv(process.argv);
if (initialProject) pendingOpenPath = initialProject;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const next = projectFromArgv(argv);
    if (next) deliverOpenPath(next);
  });
}

export {};
