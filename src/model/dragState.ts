/**
 * 组件库拖拽的会话状态（S2）。
 *
 * 为什么不用 dataTransfer 读 id：
 * HTML5 拖拽在 dragover 阶段拿不到 getData()（浏览器只暴露 types），
 * 而落点预览需要知道“拖的是哪个组件、多大”。左栏与画布在同一个渲染进程里，
 * 用一个模块级变量传递这个事实，比往 window 上挂字段更干净，也不会跨文档泄漏。
 */
let draggingPresetId: string | null = null;

export const setDraggingPreset = (id: string | null): void => {
  draggingPresetId = id;
};

export const draggingPreset = (): string | null => draggingPresetId;
