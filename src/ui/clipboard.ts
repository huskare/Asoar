/** 复制文本到剪贴板；桌面端走 Electron 主进程，浏览器预览走 navigator / execCommand。 */
export { writeClipboardText as copyText, readClipboardText } from '../shared/clipboard';