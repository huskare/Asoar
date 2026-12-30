/**
 * 系统剪贴板：Electron 走主进程 clipboard（最可靠），浏览器预览回退 navigator.clipboard / execCommand。
 * 设计工具里的「对象复制」仍由 store 内部剪贴板负责；这里只处理真正要跨程序粘贴的纯文本。
 */
export async function writeClipboardText(text: string): Promise<boolean> {
  const value = String(text ?? '');
  if (typeof window !== 'undefined') {
    try {
      const native = window.asr?.writeClipboard;
      if (typeof native === 'function') {
        const ok = await native(value);
        if (ok) return true;
      }
    } catch {
      /* 原生桥不可用时继续走浏览器回退 */
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      /* 自定义协议 / 无焦点窗口下可能被拒，继续回退 */
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const prev = document.activeElement as HTMLElement | null;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    prev?.focus?.();
    return ok;
  } catch {
    return false;
  }
}

export async function readClipboardText(): Promise<string> {
  if (typeof window !== 'undefined') {
    try {
      const native = window.asr?.readClipboard;
      if (typeof native === 'function') {
        const text = await native();
        if (typeof text === 'string') return text;
      }
    } catch {
      /* 原生桥不可用时继续走浏览器回退 */
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  }
  return '';
}