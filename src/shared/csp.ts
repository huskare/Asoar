/**
 * 第十四轮：预览与导出共用的运行时 nonce。
 *
 * 起因（只在打包版复现）：生产壳给整个会话注入 CSP 收紧安全，而预览把导出产物
 * 塞进 `srcdoc` iframe —— `about:srcdoc` 文档会**继承父文档的 CSP**，产物里的
 * 内联运行时脚本因此被拦下，表现为预览一直停在「正在生成首帧…」的骨架上。
 * `sandbox="allow-scripts"` 只管权限、不管加载策略，救不了这个。
 *
 * 做法：给运行时脚本盖一枚固定 nonce，并把它写进壳的 CSP。两边对得上，
 * 就不必为了预览把 `unsafe-inline` 放给整个应用。
 *
 * 注意：导出成独立 HTML 文件时，产物自己的 `<meta>` CSP 仍是 `script-src 'unsafe-inline'`，
 * 所以这枚 nonce 对「双击打开产物」的场景是惰性的，不会改变离线交付行为。
 */
export const RUNTIME_NONCE = 'asoar-rt';

/**
 * 生产壳 CSP（仅在非 dev 模式下注入）。
 *
 * - `'self'`：Vite 打出的外部 module 脚本与样式；
 * - `'nonce-asoar-rt'`：预览 iframe 里那份产物的内联运行时；
 * - `'wasm-unsafe-eval'`：CanvasKit 需要编译 wasm。
 */
export const APP_CSP = [
  "default-src 'self'",
  `script-src 'self' 'nonce-${RUNTIME_NONCE}' 'wasm-unsafe-eval'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
].join('; ');