import { useEffect } from 'react';
import type { EditorStore, Tool } from '../model/store';
import { readClipboardText, writeClipboardText } from '../shared/clipboard';

/**
 * V7 快捷键：唯一真源。
 *
 * 设计稿 design/ui-17-shortcuts.html 定义了 31 个键位。V6 把其中一部分散落在
 * CanvasView 的键盘监听里，且缺少复制/剪切/粘贴、导出、预览、编组等高频动作。
 * V7 收拢到这里：规格表同时驱动「快捷键面板」和真实键盘处理，避免说明与实际分叉。
 */
export interface ShortcutSpec {
  group: string;
  label: string;
  keys: string[];
}

export const SHORTCUT_SPECS: ShortcutSpec[] = [
  { group: '文件', label: '新建原型', keys: ['Ctrl', 'N'] },
  { group: '文件', label: '打开本地文件', keys: ['Ctrl', 'O'] },
  { group: '文件', label: '立即保存', keys: ['Ctrl', 'S'] },
  { group: '文件', label: '另存为', keys: ['Ctrl', 'Shift', 'S'] },
  { group: '文件', label: '导出 HTML', keys: ['Ctrl', 'Shift', 'E'] },
  { group: '编辑', label: '撤销', keys: ['Ctrl', 'Z'] },
  { group: '编辑', label: '重做', keys: ['Ctrl', 'Shift', 'Z'] },
  { group: '编辑', label: '重做（备用）', keys: ['Ctrl', 'Y'] },
  { group: '编辑', label: '全选', keys: ['Ctrl', 'A'] },
  { group: '编辑', label: '复制', keys: ['Ctrl', 'C'] },
  { group: '编辑', label: '剪切', keys: ['Ctrl', 'X'] },
  { group: '编辑', label: '粘贴', keys: ['Ctrl', 'V'] },
  { group: '编辑', label: '原位粘贴', keys: ['Ctrl', 'Shift', 'V'] },
  { group: '编辑', label: '重复对象', keys: ['Ctrl', 'D'] },
  { group: '编辑', label: '删除选中', keys: ['Delete'] },
  { group: '编辑', label: '编辑选中文字', keys: ['Enter'] },
  { group: '编辑', label: '逐层退出 / 取消', keys: ['Esc'] },
  { group: '视图', label: '缩放至 100%', keys: ['Ctrl', '0'] },
  { group: '视图', label: '缩放至 100%', keys: ['Shift', '0'] },
  { group: '视图', label: '适应画布', keys: ['Ctrl', '1'] },
  { group: '视图', label: '适应画布', keys: ['Shift', '1'] },
  { group: '视图', label: '适应所选', keys: ['Shift', '2'] },
  { group: '视图', label: '放大', keys: ['Ctrl', '+'] },
  { group: '视图', label: '缩小', keys: ['Ctrl', '-'] },
  { group: '视图', label: '显示 / 隐藏网格', keys: ['Ctrl', "'"] },
  { group: '视图', label: '临时抓手平移', keys: ['Space'] },
  { group: '画布', label: '选择工具', keys: ['V'] },
  { group: '画布', label: '新建 Frame', keys: ['F'] },
  { group: '画布', label: '矩形', keys: ['R'] },
  { group: '画布', label: '椭圆', keys: ['O'] },
  { group: '画布', label: '折线', keys: ['L'] },
  { group: '画布', label: '文本', keys: ['T'] },
  { group: '画布', label: '抓手工具', keys: ['H'] },
  { group: '画布', label: 'AI 框选', keys: ['A'] },
  { group: '画布', label: '组件库提示', keys: ['I'] },
  { group: '对象', label: '编组', keys: ['Ctrl', 'G'] },
  { group: '对象', label: '取消编组', keys: ['Ctrl', 'Shift', 'G'] },
  { group: '对象', label: '创建动态面板', keys: ['Ctrl', 'Alt', 'P'] },
  { group: '对象', label: '锁定 / 解锁', keys: ['Ctrl', 'Shift', 'L'] },
  { group: '对象', label: '隐藏 / 显示', keys: ['Ctrl', 'Shift', 'H'] },
  { group: '对象', label: '置于顶层', keys: ['Ctrl', 'Shift', ']'] },
  { group: '对象', label: '上移一层', keys: ['Ctrl', ']'] },
  { group: '对象', label: '下移一层', keys: ['Ctrl', '['] },
  { group: '对象', label: '置于底层', keys: ['Ctrl', 'Shift', '['] },
  { group: '对象', label: '对齐 · 左', keys: ['Ctrl', 'Alt', '←'] },
  { group: '对象', label: '对齐 · 右', keys: ['Ctrl', 'Alt', '→'] },
  { group: '对象', label: '对齐 · 上', keys: ['Ctrl', 'Alt', '↑'] },
  { group: '对象', label: '对齐 · 下', keys: ['Ctrl', 'Alt', '↓'] },
  { group: '对象', label: '水平等距分布', keys: ['Ctrl', 'Alt', 'H'] },
  { group: '对象', label: '垂直等距分布', keys: ['Ctrl', 'Alt', 'V'] },
  { group: '对象', label: '微移（Shift 加速）', keys: ['↑'] },
  { group: '原型', label: '设计 / 原型模式', keys: ['P'] },
  { group: '原型', label: '预览演示', keys: ['Ctrl', 'Enter'] },
  { group: '文本', label: '粗体', keys: ['Ctrl', 'B'] },
  { group: '文本', label: '斜体', keys: ['Ctrl', 'I'] },
  { group: '文本', label: '增大字号', keys: ['Ctrl', 'Shift', '.'] },
  { group: '文本', label: '减小字号', keys: ['Ctrl', 'Shift', ','] },
  { group: '文本', label: '增大行高', keys: ['Alt', '↑'] },
  { group: '文本', label: '减小行高', keys: ['Alt', '↓'] },
  { group: 'AI', label: '打开 / 收起 AI 助手', keys: ['Ctrl', 'K'] },
  { group: '帮助', label: '快捷键面板', keys: ['Ctrl', '/'] },
];

export interface ShortcutActions {
  onPreview: () => void;
  onExport: () => void;
  onShowShortcuts: () => void;
  onNew: () => void;
  onOpen: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  /** 第二十四轮：打开 / 收起右栏 AI 助手面板。 */
  onAi: () => void;
  /** 切到左栏「组件」页签（按 I 提示组件库位置时同步切过去）。 */
  onComponents?: () => void;
}

const isTypingTarget = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

/**
 * 当前是否有用户用鼠标选中的界面文字（左栏图层名、右栏说明、对话框文本等）。
 * 画布内部（.as-stage）的选中归对象语义处理；编辑框属于 typing 分支，由浏览器原生复制。
 */
const selectedUiText = (): string => {
  if (typeof window === 'undefined') return '';
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return '';
  const text = sel.toString();
  if (!text.trim()) return '';
  const anchor = sel.anchorNode;
  const el = anchor && anchor.nodeType === 1 ? (anchor as HTMLElement) : anchor?.parentElement ?? null;
  if (el?.closest('.as-stage')) return '';
  return text;
};

/** 把键盘事件归一到规格表使用的键名（Digit/Quote 等用 code，避免输入法与 Shift 影响）。 */
function comboOf(e: KeyboardEvent): string {
  const code = e.code || '';
  let key: string;
  if (code === 'Space' || e.key === ' ') key = 'Space';
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (code === 'Quote') key = "'";
  else if (code === 'Slash') key = '/';
  else if (code === 'Period') key = '.';
  else if (code === 'Comma') key = ',';
  else if (code === 'BracketLeft') key = '[';
  else if (code === 'BracketRight') key = ']';
  else if (e.key.length === 1) key = e.key.toUpperCase();
  else key = e.key;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

/**
 * 编辑器快捷键监听。preview / 对话框打开时由调用方关闭，
 * 让 PreviewModal / Modal 自己的 Esc 与方向键优先。
 */
export function useEditorShortcuts(
  store: EditorStore,
  actions: ShortcutActions,
  enabled: boolean,
): void {
  useEffect(() => {
    if (!enabled) return;
    /**
     * 第十轮 D2：空格临时抓手。
     * 规格表承诺「按住 Space 临时平移画布」，但 switch 里从来没有 case 'Space'。
     * 这里单独用 keydown/keyup 配对：按下记住原工具并切 hand，松开还原；
     * 窗口失焦（Alt+Tab）也要还原，避免抓手粘住。
     */
    let spacePrev: Tool | null = null;
    const releaseSpace = () => {
      if (!spacePrev) return;
      const prev = spacePrev;
      spacePrev = null;
      if (store.tool === 'hand') store.setTool(prev);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // 任何公共弹窗（.modal-mask）打开时都由弹窗自己处理键盘，快捷键不在背后改文档。
      if (document.querySelector('.modal-mask')) return;
      const combo = comboOf(e);
      const typing = isTypingTarget(e.target);

      // 空格只做“临时抓手”，不参与页面滚动；输入态与带修饰键的组合一律放行。
      if ((e.code === 'Space' || e.key === ' ') && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (e.repeat || spacePrev) return;
        spacePrev = store.tool;
        if (spacePrev !== 'hand') store.setTool('hand');
        return;
      }

      // 输入框/文本编辑中只保留全局高频动作，其余交还浏览器（IME、原生撤销与剪贴板）。
      if (typing) {
        let handled = false;
        if (combo === 'Ctrl+S') {
          // 输入框里按 Ctrl+S 也要真正写 .as 文件（先失焦提交当前输入），不能只落 localStorage 草稿。
          const el = e.target as HTMLElement | null;
          if (el && typeof el.blur === 'function') el.blur();
          actions.onSave();
          handled = true;
        } else if (combo === 'Ctrl+Shift+E') {
          actions.onExport();
          handled = true;
        } else if (combo === 'Ctrl+Enter') {
          actions.onPreview();
          handled = true;
        } else if (combo === 'Ctrl+/') {
          actions.onShowShortcuts();
          handled = true;
        }
        if (handled) e.preventDefault();
        return;
      }

      // 面板 / 对话框里选中了界面文字：Ctrl+C 复制所选文字到系统剪贴板，不抢成对象复制。
      if (combo === 'Ctrl+C') {
        const picked = selectedUiText();
        if (picked) {
          e.preventDefault();
          void writeClipboardText(picked).then((ok) => {
            store.showHint(ok ? '已复制所选文字' : '复制失败，请重试');
          });
          return;
        }
      }

      const { w, h } = store.stageSize;
      let handled = true;
      // 第十轮 D1：Shift+方向键是「加速微移 10px」，但 comboOf 会把 Shift 拼进组合串，
      // 得到 "Shift+ArrowRight"，而 switch 只有裸方向键分支，于是整条快捷键静默失效。
      // 这里只对方向键做归一化；步长仍由下方 e.shiftKey 决定，Shift+2 / Shift+0 等不受影响。
      const arrowCombo = /^Arrow(Left|Right|Up|Down)$/.test(combo.replace(/^Shift\+/, ''));
      const comboKey = arrowCombo ? combo.replace(/^Shift\+/, '') : combo;
      switch (comboKey) {
        case 'Ctrl+C':
          store.copySelection();
          break;
        case 'Ctrl+X':
          store.cutSelection();
          break;
        case 'Ctrl+V': {
          const pasted = store.paste();
          if (pasted === 0) {
            void readClipboardText()
              .then((text) => {
                if (!store.canPaste() && text) store.pasteText(text);
              })
              .catch(() => undefined);
          }
          break;
        }
        case 'Ctrl+Shift+V':
          // 原位粘贴：同尺寸的状态帧/蒙层需要“回到原来的坐标”，普通粘贴的 24px 错位反而碍事。
          store.paste(true);
          break;
        case 'Ctrl+D':
          store.duplicateSelection();
          break;
        case 'Ctrl+A':
          store.selectAll();
          break;
        case 'Ctrl+Z':
          store.undo();
          break;
        case 'Ctrl+Shift+Z':
        case 'Ctrl+Y':
          store.redo();
          break;
        case 'Delete':
        case 'Backspace':
          // 第四轮：原型模式下若选中的是一条连线，Delete 只删这条线，不动画板上的元素。
          if (store.mode === 'prototype' && store.selectedLinkId) store.removeLink(store.selectedLinkId);
          else store.deleteSelection();
          break;
        case 'Ctrl+S':
          actions.onSave();
          break;
        case 'Ctrl+Shift+S':
          actions.onSaveAs();
          break;
        case 'Ctrl+N':
          store.flushSave();
          actions.onNew();
          break;
        case 'Ctrl+O':
          store.flushSave();
          actions.onOpen();
          break;
        case 'Ctrl+Shift+E':
          actions.onExport();
          break;
        case 'Ctrl+Enter':
          actions.onPreview();
          break;
        case 'Ctrl+/':
          actions.onShowShortcuts();
          break;
        case 'Ctrl+0':
          store.setZoom(1, w, h);
          break;
        case 'Shift+0':
          store.setZoom(1, w, h);
          break;
        case 'Shift+2':
          store.zoomToSelection(w, h);
          break;
        case 'Ctrl+1':
        case 'Shift+1':
          store.fitTo(w, h);
          break;
        case 'Ctrl+=':
        case 'Ctrl++':
          store.zoomAt(1.2, w / 2, h / 2);
          break;
        case 'Ctrl+-':
          store.zoomAt(1 / 1.2, w / 2, h / 2);
          break;
        case "Ctrl+'":
          store.toggleGrid();
          break;
        case 'V':
          store.setTool('select');
          break;
        case 'F':
          store.setTool('frame');
          break;
        case 'R':
          store.setTool('rect');
          break;
        case 'O':
          store.setTool('ellipse');
          break;
        case 'L':
          store.setTool('line');
          break;
        case 'T':
          store.setTool('text');
          break;
        case 'H':
          store.setTool('hand');
          break;
        case 'A':
          // 第二十四轮：AI 框选（仅设计模式；再按一次回到选择工具）。
          if (store.mode === 'design') store.setTool(store.tool === 'ai-region' ? 'select' : 'ai-region');
          break;
        case 'Ctrl+K':
          actions.onAi();
          break;
        case 'I':
          // 组件库在左侧面板（不是右侧）：按 I 直接切到左栏「组件」页签并提示。
          actions.onComponents?.();
          store.showHint('已切到左侧「组件」页签：单击组件即可插入画板');
          break;
        case 'P':
          store.setMode(store.mode === 'design' ? 'prototype' : 'design');
          break;
        case 'Ctrl+G':
          store.groupSelection();
          break;
        case 'Ctrl+Shift+G':
          store.ungroupSelection();
          break;
        // 第十一轮：把选区包成动态面板（菜单里也标了同一个键）。
        case 'Ctrl+Alt+P':
          store.createPanelFromSelection();
          break;
        case 'Ctrl+Shift+L':
          for (const id of [...store.selection]) store.toggleLocked(id);
          break;
        case 'Ctrl+Shift+H':
          for (const id of store.selection) store.toggleVisible(id);
          break;
        case 'Ctrl+]':
          store.reorderSelection('forward');
          break;
        case 'Ctrl+[':
          store.reorderSelection('backward');
          break;
        case 'Ctrl+Shift+]':
          store.reorderSelection('front');
          break;
        case 'Ctrl+Shift+[':
          store.reorderSelection('back');
          break;
        case 'Ctrl+Alt+ArrowLeft':
          store.alignSelection('left');
          break;
        case 'Ctrl+Alt+ArrowRight':
          store.alignSelection('right');
          break;
        case 'Ctrl+Alt+ArrowUp':
          store.alignSelection('top');
          break;
        case 'Ctrl+Alt+ArrowDown':
          store.alignSelection('bottom');
          break;
        case 'Ctrl+Alt+H':
          store.distributeSelection('h');
          break;
        case 'Ctrl+Alt+V':
          store.distributeSelection('v');
          break;
        case 'Ctrl+B':
          store.toggleBold();
          break;
        case 'Ctrl+I':
          store.toggleItalic();
          break;
        case 'Ctrl+Shift+.':
          store.changeFontSize(2);
          break;
        case 'Ctrl+Shift+,':
          store.changeFontSize(-2);
          break;
        case 'Alt+ArrowUp':
          store.changeLineHeight(1);
          break;
        case 'Alt+ArrowDown':
          store.changeLineHeight(-1);
          break;
        case 'Escape':
          // 分层退出：AI 框选 → 文本编辑 → 容器内部 → 连线选中 → 选区 → 工具。
          if (store.tool === 'ai-region') store.setTool('select');
          else if (store.editingTextId) store.setEditingText(null);
          else if (store.isolationRootId) store.exitIsolation();
          else if (store.selectedLinkId) store.setSelectedLink(null);
          else if (store.selection.length) store.setSelection([]);
          else if (store.tool !== 'select') store.setTool('select');
          else handled = false;
          break;
        case 'Enter': {
          const node = store.singleSelected();
          if (node?.type === 'text') store.setEditingText(node.id);
          else handled = false;
          break;
        }
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          if (store.selection.length === 0) {
            handled = false;
            break;
          }
          const step = e.shiftKey ? 10 : 1;
          const dx = comboKey === 'ArrowLeft' ? -step : comboKey === 'ArrowRight' ? step : 0;
          const dy = comboKey === 'ArrowUp' ? -step : comboKey === 'ArrowDown' ? step : 0;
          store.run('微移', () => store.moveSelection(dx, dy));
          break;
        }
        default:
          handled = false;
      }
      if (handled) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ') {
        if (!spacePrev) return;
        e.preventDefault();
        releaseSpace();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseSpace);
    return () => {
      releaseSpace();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseSpace);
    };
  }, [store, actions, enabled]);
}
