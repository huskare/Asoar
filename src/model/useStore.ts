import { useSyncExternalStore } from 'react';
import type { EditorStore } from './store';

/**
 * 订阅编辑器 store 的版本号。
 * 画布高频数据（节点坐标、视口）不放进 React state，
 * 只有面板 / 状态栏这类“需要显示”的 UI 才订阅。
 */
export function useStoreVersion(store: EditorStore): number {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
