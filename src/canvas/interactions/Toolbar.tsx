/**
 * 画布工具栏(任务 6.3)
 *
 * 用户创建元素入口之一: 工具栏按钮创建文本与四类图形,
 * 实际事务构造与写入由上层(App)调用 userTransactions 完成,
 * 工具栏自身不接触 store, 保持纯展示组件。
 */

import type { CSSProperties } from 'react'
import type { ShapeKind } from '../../shared/element'

/** 工具栏可创建的图形种类(顺序即按钮顺序) */
const TOOLBAR_SHAPE_KINDS: readonly ShapeKind[] = [
  'rectangle',
  'circle',
  'diamond',
  'triangle',
  'hexagon',
  'star',
]

const SHAPE_LABELS: Record<ShapeKind, string> = {
  rectangle: '矩形',
  circle: '椭圆',
  diamond: '菱形',
  triangle: '三角形',
  hexagon: '六边形',
  star: '星形',
}

export interface ToolbarProps {
  /** 创建文本元素 */
  readonly onCreateText: () => void
  /** 创建指定种类的图形元素 */
  readonly onCreateShape: (kind: ShapeKind) => void
}

const buttonStyle: CSSProperties = {
  padding: '6px 14px',
  fontSize: 14,
  background: '#ffffff',
  border: '1px solid #cbd5e1',
  borderRadius: 6,
  cursor: 'pointer',
}

export function Toolbar({ onCreateText, onCreateShape }: ToolbarProps) {
  return (
    <div
      data-component="canvas-toolbar"
      style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
    >
      <button
        type="button"
        data-testid="toolbar-create-text"
        style={buttonStyle}
        onClick={onCreateText}
      >
        + 文本
      </button>
      {TOOLBAR_SHAPE_KINDS.map((kind) => (
        <button
          key={kind}
          type="button"
          data-testid={`toolbar-create-${kind}`}
          style={buttonStyle}
          onClick={() => onCreateShape(kind)}
        >
          + {SHAPE_LABELS[kind]}
        </button>
      ))}
    </div>
  )
}
