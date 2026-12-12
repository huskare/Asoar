import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './styles/app.css';

// 第八轮：无边框窗口下，标题栏右侧要让出原生窗口控件的宽度（titleBarOverlay）。
// 浏览器里跑（vite dev:web）没有这层，就别留空档。
if (window.asr?.isElectron) document.body.classList.add('is-electron');

const root = document.getElementById('root');
if (!root) throw new Error('缺少 #root 挂载点');
createRoot(root).render(<App />);
