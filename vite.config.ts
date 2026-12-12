import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 渲染进程构建：base 使用相对路径，便于 Electron 通过自定义协议（asr://app/）加载。
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5178,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome120',
    chunkSizeWarningLimit: 1400,
  },
});
