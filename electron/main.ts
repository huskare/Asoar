import { app, BrowserWindow, dialog, ipcMain, protocol, shell, nativeTheme } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';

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

async function serveRenderer(request: Request): Promise<Response> {
  const url = new URL(request.url);
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/' || pathname === '') pathname = '/index.html';

  // 目录穿越防护：解析后的路径必须仍在 dist 内。
  const filePath = path.normalize(path.join(RENDERER_DIR, pathname));
  if (!filePath.startsWith(RENDERER_DIR)) {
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

function createWindow(): void {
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

  if (DEV_URL) {
    void mainWindow.loadURL(DEV_URL);
  } else {
    void mainWindow.loadURL(`${APP_SCHEME}://app/index.html`);
    // 生产环境收紧 CSP：允许 wasm 编译与内联样式，禁止任何远程请求。
    mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'",
          ],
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
    const allowed = DEV_URL ? url.startsWith(DEV_URL) : url.startsWith(`${APP_SCHEME}://app/`);
    if (!allowed) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  userData: app.getPath('userData'),
}));

/** 保存单文件 HTML：默认落在「文档/Asoar」，用户可改路径。 */
ipcMain.handle(
  'export:saveHtml',
  async (_event, payload: { html: string; suggestedName: string }) => {
    const safeName = payload.suggestedName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'Asoar 原型';
    const defaultDir = path.join(app.getPath('documents'), 'Asoar');
    await fs.mkdir(defaultDir, { recursive: true });
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
    const result = await dialog.showSaveDialog(win!, {
      title: '导出单文件 HTML',
      defaultPath: path.join(defaultDir, `${safeName}.html`),
      filters: [{ name: 'HTML 原型', extensions: ['html'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return { ok: false as const, canceled: true as const };
    await fs.writeFile(result.filePath, payload.html, 'utf8');
    return { ok: true as const, path: result.filePath, bytes: Buffer.byteLength(payload.html, 'utf8') };
  },
);

ipcMain.handle('shell:reveal', async (_event, filePath: string) => {
  if (typeof filePath === 'string' && filePath) shell.showItemInFolder(filePath);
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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 防止误开第二个实例导致 localStorage 写入竞争。
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

export {};
