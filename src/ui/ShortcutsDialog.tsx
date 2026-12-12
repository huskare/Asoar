import { useEffect, useMemo, useState } from 'react';
import { Modal } from './common';
import { SHORTCUT_SPECS } from './shortcuts';

/** 规格表驱动的快捷键面板：搜索动作名 / 分组 / 键位，Esc 或 Ctrl+/ 关闭。 */
export function ShortcutsDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'Slash') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = SHORTCUT_SPECS.filter((s) => {
      if (!q) return true;
      return (
        s.label.toLowerCase().includes(q) ||
        s.group.toLowerCase().includes(q) ||
        s.keys.join('+').toLowerCase().includes(q)
      );
    });
    const order: string[] = [];
    const map = new Map<string, typeof found>();
    for (const item of found) {
      if (!map.has(item.group)) {
        map.set(item.group, []);
        order.push(item.group);
      }
      map.get(item.group)!.push(item);
    }
    return order.map((name) => ({ name, items: map.get(name)! }));
  }, [query]);

  const matchCount = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <Modal
      title="键盘快捷键"
      subtitle={`共 ${SHORTCUT_SPECS.length} 个键位 · Windows/Linux 用 Ctrl，macOS 对应 ⌘`}
      icon="settings"
      width={900}
      onClose={onClose}
      footer={
        <div className="sc-foot">
          <span>输入框内保留浏览器原生复制/粘贴与输入法；自定义键位属于 P1。</span>
          <button type="button" className="btn primary" onClick={onClose}>
            完成
          </button>
        </div>
      }
    >
      <div className="sc-panel">
        <div className="sc-searchbar">
          <span>搜索</span>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="动作名、分组或键位，如 导出 / Ctrl+C"
            aria-label="搜索快捷键"
          />
          <span className="sc-count">{matchCount} 个匹配</span>
          <span className="sc-hint">Esc 或 Ctrl+/ 关闭</span>
        </div>
        <div className="sc-grid">
          {groups.map((group) => (
            <section className="sc-group" key={group.name}>
              <h4>{group.name}</h4>
              {group.items.map((item) => (
                <div className="sc-row" key={`${item.group}-${item.label}`}>
                  <span className="sc-label">{item.label}</span>
                  <span className="sc-keys">
                    {item.keys.map((key, i) => (
                      <span key={`${key}-${i}`}>
                        {i > 0 && <span className="sc-sep">{key === '/' ? ' / ' : ' + '}</span>}
                        <kbd className="sc-key">{key}</kbd>
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          ))}
          {matchCount === 0 && <div className="sc-empty">没有匹配的快捷键</div>}
        </div>
      </div>
    </Modal>
  );
}
