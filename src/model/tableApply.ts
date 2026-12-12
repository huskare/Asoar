/**
 * 主题 → 角色字段（第五轮 T2 的写入端）
 *
 * 刻意与 layoutTable 分开：这里只管“长什么样”，几何交给 layoutTable。
 * 两者都不碰 text.content —— 切主题永远不吃字，这是本轮的硬约束。
 */

import type { AsoarDoc, SceneNode, TableModel } from './types';
import { CLEAR } from './tableConstants';
import type { TableTheme } from './tableThemes';

export function applyTableThemeToNodes(doc: AsoarDoc, model: TableModel, theme: TableTheme): void {
  const set = (id: string | undefined, patch: Partial<SceneNode>): void => {
    if (!id) return;
    const n = doc.nodes[id];
    if (!n) return;
    Object.assign(n, patch);
  };

  // 1) 容器底：填充 / 圆角 / 描边 / 投影
  set(model.surface, {
    fill: theme.surface.fill,
    radius: theme.surface.radius,
    stroke: theme.surface.stroke ? { color: theme.surface.stroke, width: 1 } : null,
    shadow: theme.surface.shadow,
  });

  // 2) 表头底：null = 透明（露出容器底），表头关闭时由 layout 隐藏
  if (model.headerFill) {
    const n = doc.nodes[model.headerFill];
    if (n) {
      n.fill = theme.header.fill ?? CLEAR;
      n.radius = theme.surface.radius;
    }
  }

  // 3) 行底色：斑马纹隔行 altFill，其余用 row.fill（null → 透明）
  model.rowFills.forEach((id, r) => {
    const n = doc.nodes[id];
    if (!n) return;
    const useAlt = model.zebra && theme.row.altFill;
    n.fill = useAlt && r % 2 === 1 ? theme.row.altFill! : theme.row.fill ?? CLEAR;
  });

  // 4) 分割线
  model.rules.forEach((id) => {
    const n = doc.nodes[id];
    if (!n) return;
    n.stroke = { color: theme.divider.color, width: theme.divider.width };
    n.visible = theme.divider.show;
  });

  // 5) 文字：只写颜色（字号/字重在 layout 里按表头/正文分别落）
  model.cells.forEach((row, r) => {
    const isHeader = model.header && r === 0;
    row.forEach((id) => {
      const n = doc.nodes[id];
      if (!n?.text) return;
      n.text.color = isHeader ? theme.header.color : theme.row.color;
    });
  });
}
