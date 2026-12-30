import { useEffect, useRef, useState } from 'react';
import type { EditorStore } from '../model/store';
import { useStoreVersion } from '../model/useStore';
import { DEFAULT_FONT } from '../model/doc';
import { Icon } from './Icon';
import { ColorField } from './ColorField';

/**
 * 画布内文字编辑：隐藏的 textarea 叠加在文本节点上。
 * 中文 IME 组合、回车换行都交给浏览器原生处理；提交后立即销毁。
 */
export function TextEditor({ store }: { store: EditorStore }): JSX.Element | null {
  useStoreVersion(store);
  const id = store.editingTextId;
  const node = id ? store.doc.nodes[id] : null;
  const [value, setValue] = useState('');
  const started = useRef(false);
  const done = useRef(false);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!id) return;
    const n = store.doc.nodes[id];
    if (!n?.text) {
      store.setEditingText(null);
      return;
    }
    started.current = true;
    done.current = false;
    setValue(n.text.content);
    store.begin('编辑文字');
    const t = window.setTimeout(() => {
      taRef.current?.focus();
      taRef.current?.select();
    }, 20);
    return () => window.clearTimeout(t);
  }, [id, store]);

  // 组件卸载（切换选中/关闭编辑器）时兜底提交，避免输入被静默丢弃。
  useEffect(
    () => () => {
      if (started.current && !done.current) {
        done.current = true;
        store.markChanged();
        store.commit();
      }
    },
    [store],
  );

  // 编辑器被收起（editingTextId 变为 null）时兜底提交。
  useEffect(() => {
    if (id) return;
    if (started.current && !done.current) {
      done.current = true;
      store.markChanged();
      store.commit();
    }
  }, [id, store]);

  if (!node?.text) return null;
  const vp = store.viewport;
  const t = node.text;
  const left = (node.x - vp.x) * vp.zoom;
  const top = (node.y - vp.y) * vp.zoom;

  const finish = (cancel: boolean) => {
    if (done.current) return;
    done.current = true;
    if (cancel) store.cancel();
    else {
      if (!t.content.trim()) {
        // 清空文字时保留一个占位，避免节点变成不可见而无法再次选中。
        t.content = '文本';
        setValue('文本');
      }
      store.markChanged();
      store.commit();
    }
    store.setEditingText(null);
  };

  // A4：改字号/字重/颜色不再需要点右栏（点右栏会让 textarea 失焦、直接提交）。
  // 浮条自己 stopPropagation + preventDefault，保持焦点留在输入框里。
  const keep = (e: React.MouseEvent) => e.preventDefault();
  const barWidth = Math.max(232, node.w * vp.zoom);
  // 文字靠近画板顶时把浮条放到下方：画板标题徽标就在内容上方，浮条别去压它。
  const flip = top < 132;

  return (
    <>
    <div
      className="te-bar"
      data-text-bar="1"
      style={{
        left: Math.min(left, Math.max(6, window.innerWidth - 300)),
        top: flip ? top + node.h * vp.zoom + 10 : top - 40,
        minWidth: Math.min(barWidth, 320),
      }}
      onMouseDown={keep}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="te-b"
        title="减小字号"
        data-te="size-down"
        onClick={() => store.updateText(node.id, { fontSize: Math.max(6, t.fontSize - 1) })}
      >
        A−
      </button>
      <span className="te-num" data-te="size">{t.fontSize}</span>
      <button
        type="button"
        className="te-b"
        title="增大字号"
        data-te="size-up"
        onClick={() => store.updateText(node.id, { fontSize: t.fontSize + 1 })}
      >
        A＋
      </button>
      <span className="te-sep" />
      <button
        type="button"
        className={`te-b${t.fontWeight >= 600 ? ' on' : ''}`}
        title="切换字重（常规 / 半粗）"
        data-te="weight"
        onClick={() => store.updateText(node.id, { fontWeight: t.fontWeight >= 600 ? 400 : 600 })}
      >
        <b>B</b>
      </button>
      {(['left', 'center', 'right'] as const).map((a) => (
        <button
          key={a}
          type="button"
          className={`te-b${t.align === a ? ' on' : ''}`}
          title={a === 'left' ? '左对齐' : a === 'center' ? '居中' : '右对齐'}
          data-te={'align-' + a}
          onClick={() => store.updateText(node.id, { align: a })}
        >
          <Icon name={a === 'left' ? 'align-left' : a === 'center' ? 'align-center' : 'align-right'} size={13} />
        </button>
      ))}
      <span className="te-sep" />
      <ColorField
        store={store}
        color={t.color}
        onLive={(v) => store.updateText(node.id, { color: v })}
      />
      <span className="te-hint" data-te-hint="1">Enter 完成 · Shift+Enter 换行</span>
      <button type="button" className="te-done" data-te="done" onClick={() => finish(false)}>
        完成
      </button>
    </div>
    <textarea
      ref={taRef}
      className="text-editor"
      value={value}
      style={{
        left: left - 2,
        top: top - 2,
        width: node.w * vp.zoom + 4,
        height: node.h * vp.zoom + 4,
        fontFamily: value.includes('{{') ? "'Consolas','SFMono-Regular',monospace" : t.fontFamily ?? DEFAULT_FONT,
        fontSize: t.fontSize * vp.zoom,
        fontWeight: t.fontWeight,
        fontStyle: t.italic ? 'italic' : 'normal',
        lineHeight: t.lineHeight,
        letterSpacing: t.letterSpacing * vp.zoom,
        color: t.color,
        textAlign: t.align,
        // 第六轮 T5：模板态用浅蓝底，和“真值”一眼分得开（字体上面已切等宽）。
        background: value.includes('{{') ? '#EAF1FF' : undefined,
      }}
      onChange={(e) => {
        setValue(e.target.value);
        store.liveEditTextContent(node.id, e.target.value);
        // T0：autoH 文本逐字撑高。
        store.syncTextHeight(node.id);
        store.markChanged();
        store.touch();
      }}
      onBlur={() => finish(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          finish(false);
        }
      }}
    />
    </>
  );
}
