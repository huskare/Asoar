/**
 * 样式入口（方案 A）复验：右栏样式行 + 管理样式浮层（Electron 真窗口 + 生产构建）
 *
 * 覆盖：
 * 1) 顶栏不再有「样式」入口；
 * 2) 选中组件后右栏顶部出现样式行，点开是样式列表；
 * 3) 悬停只预览（不改历史、不改归属标记），移出即还原；
 * 4) 单击替换：整组生效 + 写入归属标记 + 可撤销；
 * 5) 手动改填充后归属标记自动清空（右栏回到“未套用样式”）；
 * 6) 管理浮层：复制 / 重命名 + 改分组 / 删除 / 从当前组件新建；
 * 7) 令牌联动：改品牌色同时横扫节点与样式库，且不会把组件的样式归属清掉；
 * 8) 批量统一仍在（应用到全部页面），一步可撤销。
 *
 * 注意：所有“点击 → 读 DOM”都拆成两次 executeJavaScript（中间 sleep），
 * 因为 React 的 setState 不会在同一次同步脚本里完成重渲染。
 */
const { app, BrowserWindow, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'dist');
const APP_SCHEME = 'asr';

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

async function serve(request) {
  const url = new URL(request.url);
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.normalize(path.join(RENDERER_DIR, p));
  if (!file.startsWith(RENDERER_DIR)) return new Response('Forbidden', { status: 403 });
  try {
    const data = await fs.promises.readFile(file);
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' },
    });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  protocol.handle(APP_SCHEME, serve);
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#F4F6FA',
    show: true,
    skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  await win.loadURL(`${APP_SCHEME}://app/index.html`);
  const js = (code) => win.webContents.executeJavaScript(code);
  await js(
    `(() => { window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(((e.error && e.error.stack) || e.message) + ' @' + e.filename + ':' + e.lineno)); window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej:' + String(e.reason))); return true; })()`,
  );
  await sleep(2500);

  const clickText = (text, exact = true) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find((el) => ${exact ? `el.textContent.trim() === ${JSON.stringify(text)}` : `el.textContent.includes(${JSON.stringify(text)})`}); if (!b) return false; b.click(); return true; })()`);

  const out = {};
  try {
    /* 0) 新建空白项目 + 插入「主要按钮」预设作为被测组件 */
    await clickText('新建原型');
    await sleep(500);
    await clickText('空白', false);
    await sleep(300);
    await clickText('创建原型');
    await sleep(2600);

    out.inserted = await js(`(() => {
      const s = window.__asor.store;
      const preset = window.__asor.presets.find((p) => p.id === 'btn-primary');
      const root = s.insertPreset(preset);
      // 测试辅助：抓组件子树里的第一个矩形（按钮底色）与当前选中根节点
      window.__t = {
        root: () => s.doc.nodes[s.selection[0]],
        rect: () => {
          const r = window.__t.root();
          const stack = [...(r.children || [])];
          while (stack.length) {
            const n = s.doc.nodes[stack.shift()];
            if (!n) continue;
            if (n.type === 'rect') return n;
            stack.push(...(n.children || []));
          }
          return null;
        },
      };
      return { ok: !!root, id: root && root.id, isComponent: !!root && !!root.isComponent, hasRect: !!window.__t.rect() };
    })()`);
    await sleep(500);

    /* 1) 顶栏不再有「样式」按钮 */
    out.topBar = await js(`(() => {
      const labels = [...document.querySelectorAll('.ed-top-right button')].map((b) => b.textContent.trim());
      return { labels, hasStyle: labels.some((t) => t === '样式') };
    })()`);

    /* 2) 样式行初始为“未套用样式”；点开后列出 5 条内置样式 */
    out.rowBefore = await js(`(() => {
      const line = document.querySelector('.style-line');
      return line ? line.querySelector('.style-line-name').textContent : null;
    })()`);
    await js(`(() => { const l = document.querySelector('.style-line'); if (!l) return false; l.click(); return true; })()`);
    await sleep(350);
    out.rowList = await js(`(() => ({
      open: !!document.querySelector('.style-pop'),
      items: [...document.querySelectorAll('.style-item-name')].map((e) => e.textContent),
    }))()`);

    /* 3) 悬停预览：改外观但不改归属、不进历史；移出还原 */
    out.preview = await js(`(() => {
      const s = window.__asor.store;
      const item = [...document.querySelectorAll('.style-item')].find((b) => b.textContent.includes('Danger'));
      const beforeFill = window.__t.rect().fill;
      const undoBefore = s.undoLabel();
      item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const previewFill = window.__t.rect().fill;
      const styleIdDuring = window.__t.root().styleId || null;
      const undoDuring = s.undoLabel();
      item.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
      return {
        beforeFill,
        previewFill,
        afterFill: window.__t.rect().fill,
        styleIdDuring,
        undoBefore,
        undoDuring,
        styleIdAfter: window.__t.root().styleId || null,
      };
    })()`);
    await sleep(200);

    /* 4) 单击替换：整组生效 + 写归属 + 可撤销 */
    await js(`(() => {
      const item = [...document.querySelectorAll('.style-item')].find((b) => b.textContent.includes('Danger'));
      item.click();
      return true;
    })()`);
    await sleep(350);
    out.applied = await js(`(() => {
      const s = window.__asor.store;
      const root = window.__t.root();
      const fills = [];
      const stack = [...(root.children || [])];
      while (stack.length) {
        const n = s.doc.nodes[stack.shift()];
        if (!n) continue;
        if (typeof n.fill === 'string') fills.push(n.fill);
        stack.push(...(n.children || []));
      }
      return {
        styleId: root.styleId || null,
        fills,
        label: document.querySelector('.style-line-name').textContent,
        popClosed: !document.querySelector('.style-pop'),
        undo: s.undoLabel(),
      };
    })()`);

    out.undoneApply = await js(`(() => {
      const s = window.__asor.store;
      s.undo();
      return { styleId: window.__t.root().styleId || null, fill: window.__t.rect().fill };
    })()`);
    await sleep(350);
    out.undoneLabel = await js(`document.querySelector('.style-line-name').textContent`);

    /* 重新套一个深色样式，便于后面观察“手动改后归属清空” */
    await js(`(() => { document.querySelector('.style-line').click(); return true; })()`);
    await sleep(300);
    await js(`(() => {
      const item = [...document.querySelectorAll('.style-item')].find((b) => b.textContent.includes('Dark'));
      item.click();
      return true;
    })()`);
    await sleep(350);

    /* 5) 手动改填充 → 归属标记自动清空 */
    out.manual = await js(`(() => {
      const s = window.__asor.store;
      s.run('手动改填充', () => s.patchNode(window.__t.rect().id, { fill: '#123456' }));
      return { styleId: window.__t.root().styleId || null };
    })()`);
    await sleep(350);
    out.manualLabel = await js(`document.querySelector('.style-line-name').textContent`);

    /* 6) 管理浮层：复制 / 改名改分组 / 从当前组件新建 / 删除 */
    await js(`(() => { document.querySelector('.sm-open').click(); return true; })()`);
    await sleep(350);
    out.manageOpen = await js(`(() => ({
      open: !!document.querySelector('.sm-pop'),
      rows: document.querySelectorAll('.sm-row').length,
      tabs: [...document.querySelectorAll('.sm-tabs button')].map((b) => b.textContent),
    }))()`);

    await js(`(() => {
      const firstRow = document.querySelector('.sm-row');
      firstRow.querySelectorAll('.sm-ico')[1].click();
      return true;
    })()`);
    await sleep(350);
    out.duplicated = await js(`(() => {
      const s = window.__asor.store;
      return { styles: s.componentStyles().length, rows: document.querySelectorAll('.sm-row').length, last: s.componentStyles().slice(-1)[0] };
    })()`);

    await js(`(() => {
      const rows = [...document.querySelectorAll('.sm-row')];
      rows[rows.length - 1].querySelectorAll('.sm-ico')[0].click();
      return true;
    })()`);
    await sleep(350);
    out.renameForm = await js(`document.querySelectorAll('.sm-edit input').length`);

    await js(`(() => {
      const inputs = [...document.querySelectorAll('.sm-edit input')];
      if (inputs.length < 2) return false;
      const setVal = (el, v) => {
        const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        desc.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal(inputs[0], 'Custom / 品牌描边');
      setVal(inputs[1], '状态');
      return true;
    })()`);
    await sleep(250);
    await js(`(() => {
      const save = [...document.querySelectorAll('.sm-edit button')].find((b) => b.textContent.trim() === '保存');
      if (!save) return false;
      save.click();
      return true;
    })()`);
    await sleep(350);
    out.renamed = await js(`(() => {
      const s = window.__asor.store;
      return { last: s.componentStyles().slice(-1)[0], rows: document.querySelectorAll('.sm-row').length };
    })()`);

    out.created = await js(`(() => {
      const s = window.__asor.store;
      const btn = [...document.querySelectorAll('.sm-pop button')].find((b) => b.textContent.includes('从当前组件新建'));
      return { found: !!btn, before: s.componentStyles().length };
    })()`);
    await js(`(() => {
      const btn = [...document.querySelectorAll('.sm-pop button')].find((b) => b.textContent.includes('从当前组件新建'));
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    await sleep(350);
    out.createdDone = await js(`(() => {
      const s = window.__asor.store;
      const lib = s.componentStyles();
      return { after: lib.length, last: lib.slice(-1)[0], rootStyleId: window.__t.root().styleId || null };
    })()`);

    await js(`(() => {
      const rows = [...document.querySelectorAll('.sm-row')];
      rows[rows.length - 1].querySelectorAll('.sm-ico')[2].click();
      return true;
    })()`);
    await sleep(350);
    out.deleted = await js(`(() => {
      const s = window.__asor.store;
      return { styles: s.componentStyles().length, rows: document.querySelectorAll('.sm-row').length };
    })()`);

    /* 7) 令牌联动：改品牌色 → 节点与样式库同步；样式归属保留 */
    out.token = await js(`(() => {
      const s = window.__asor.store;
      const lib = s.doc.componentStyles || [];
      const primary = lib.find((x) => x.id === 'btn-primary');
      const before = { token: s.styleTokens().find((t) => t.id === 'brand').value, libFill: primary && primary.patch.fill };
      s.setSelection([window.__t.root().id]);
      s.applyComponentStyle('btn-primary');
      const appliedId = window.__t.root().styleId || null;
      const count = s.setStyleToken('brand', '#1E9E6A', 'doc');
      return {
        before,
        token: s.styleTokens().find((t) => t.id === 'brand').value,
        libFill: (s.doc.componentStyles.find((x) => x.id === 'btn-primary') || {}).patch.fill,
        styleIdKept: window.__t.root().styleId || null,
        appliedId,
        impact: count,
        rectFill: window.__t.rect().fill,
      };
    })()`);
    await sleep(350);

    /* 8) 批量统一仍在：切到令牌页签 → 只勾圆角 → 应用到全部页面 */
    await js(`(() => {
      const tab = [...document.querySelectorAll('.sm-tabs button')].find((b) => b.textContent.includes('令牌'));
      if (!tab) return false;
      tab.click();
      return true;
    })()`);
    await sleep(350);
    out.tokenTab = await js(`(() => ({
      rows: document.querySelectorAll('.sm-tok').length,
      scope: [...document.querySelectorAll('.sm-chip-btn')].map((b) => b.textContent),
    }))()`);

    await js(`(() => {
      const checks = [...document.querySelectorAll('.sm-batch input[type="checkbox"]')];
      // 关闭填充（默认勾选），只打开圆角，避免把品牌色覆盖回旧值
      checks[0].click();
      checks[2].click();
      return checks.length;
    })()`);
    await sleep(250);
    await js(`(() => {
      const btn = [...document.querySelectorAll('.sm-batch button')].find((b) => b.textContent.includes('应用到'));
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    await sleep(400);
    out.batch = await js(`(() => {
      const s = window.__asor.store;
      return {
        undo: s.undoLabel(),
        msg: (document.querySelector('.sm-msg') || {}).textContent || '',
        open: !!document.querySelector('.sm-pop'),
      };
    })()`);

    const shot = await win.webContents.capturePage();
    fs.mkdirSync(path.join(ROOT, '.verify'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, '.verify', 'style-entry.png'), shot.toPNG());
  } catch (e) {
    out.fatal = String(e && e.stack ? e.stack : e);
  }

  const errs = await js('window.__errs || []');
  const result = {
    ok:
      !out.fatal &&
      out.inserted && out.inserted.ok && out.inserted.isComponent && out.inserted.hasRect &&
      out.topBar && out.topBar.hasStyle === false &&
      out.rowBefore === '未套用样式' &&
      out.rowList && out.rowList.open && out.rowList.items.length === 5 &&
      out.preview && out.preview.previewFill === '#E5484D' &&
      out.preview.afterFill === out.preview.beforeFill &&
      out.preview.styleIdDuring === null && out.preview.styleIdAfter === null &&
      out.preview.undoBefore === out.preview.undoDuring &&
      out.applied && out.applied.styleId === 'btn-danger' && out.applied.fills.every((f) => f === '#E5484D') &&
      out.applied.label.includes('Danger') && out.applied.popClosed && out.applied.undo.includes('套用样式') &&
      out.undoneApply && out.undoneApply.styleId === null &&
      out.manual && out.manual.styleId === null && out.manualLabel === '未套用样式' &&
      out.manageOpen && out.manageOpen.open && out.manageOpen.rows === 5 && out.manageOpen.tabs.length === 2 &&
      out.duplicated.styles === 6 && out.duplicated.rows === 6 &&
      out.renameForm === 2 &&
      out.renamed && out.renamed.last && out.renamed.last.name === 'Custom / 品牌描边' && out.renamed.last.group === '状态' &&
      out.created && out.created.found && out.createdDone &&
      out.createdDone.after === out.created.before + 1 &&
      out.createdDone.rootStyleId === out.createdDone.last.id &&
      out.deleted.styles === 6 && out.deleted.rows === 6 &&
      out.token && out.token.token === '#1E9E6A' && out.token.libFill === '#1E9E6A' &&
      out.token.styleIdKept === 'btn-primary' && out.token.impact > 0 &&
      out.tokenTab && out.tokenTab.rows === 18 && out.tokenTab.scope.length === 3 &&
      out.batch && out.batch.undo.includes('统一组件样式') &&
      errs.length === 0,
    ...out,
    errors: errs,
    shot: 'style-entry.png',
  };
  console.log(JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(ROOT, '.verify', 'style-entry.json'), JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
