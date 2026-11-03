/**
 * 右侧画布检查器:让工作区在画布之外还有一层结构信息。
 * 只读展示 + 点击元素触发 store 的 highlight/focus,不直接改画布。
 */

import type { CanvasElement } from '../../shared/element'
import { CircleIcon, ConnectorIcon, DiamondIcon, SquareIcon, TextIcon, TriangleIcon } from './icons'

interface InspectorProps {
  readonly elements: readonly CanvasElement[]
  readonly highlightedIds: readonly string[]
  readonly onSelect: (id: string) => void
  readonly modeLabel?: string
}

function elementLabel(element: CanvasElement): string {
  if (element.type === 'connector') return '连线'
  const text = element.text.trim()
  return text === '' ? (element.type === 'text' ? '文本' : '图形') : text
}

function elementIcon(element: CanvasElement) {
  if (element.type === 'text') return TextIcon
  if (element.type === 'connector') return ConnectorIcon
  switch (element.shapeKind) {
    case 'circle':
      return CircleIcon
    case 'diamond':
      return DiamondIcon
    case 'triangle':
      return TriangleIcon
    default:
      return SquareIcon
  }
}

function elementKindLabel(element: CanvasElement): string {
  if (element.type === 'text') return '文本'
  if (element.type === 'connector') return '连线'
  return element.shapeKind
}

export function Inspector({
  elements,
  highlightedIds,
  onSelect,
  modeLabel = 'Mock',
}: InspectorProps) {
  const nodes = elements.filter((element) => element.type !== 'connector')
  const connectors = elements.filter((element) => element.type === 'connector')
  const highlighted = new Set(highlightedIds)

  return (
    <aside className="inspector" aria-label="画布检查器">
      <header className="inspector-header">
        <div>
          <strong>画布</strong>
          <span>结构与元素</span>
        </div>
        <span className="inspector-badge">M1</span>
      </header>

      <div className="inspector-scroll">
        <section className="inspector-section">
          <div className="inspector-label">概览</div>
          <div className="inspector-stats">
            <div className="inspector-stat">
              <strong>{nodes.length}</strong>
              <span>节点</span>
            </div>
            <div className="inspector-stat">
              <strong>{connectors.length}</strong>
              <span>连线</span>
            </div>
          </div>
          <div className="inspector-status">
            <span className="inspector-status-dot" />
            {modeLabel} · 自动保存
          </div>
        </section>

        <section className="inspector-section">
          <div className="inspector-label-row">
            <div className="inspector-label">元素</div>
            <span className="inspector-count">{elements.length}</span>
          </div>
          {elements.length === 0 ? (
            <p className="inspector-empty">画布还是空的。从模板开始，或让下方 Agent 生成。</p>
          ) : (
            <div className="inspector-elements">
              {elements.map((element) => {
                const ElementIcon = elementIcon(element)
                return (
                  <button
                    key={element.id}
                    type="button"
                    className={`inspector-element${highlighted.has(element.id) ? ' active' : ''}`}
                    onClick={() => onSelect(element.id)}
                    title={element.id}
                  >
                    <span className={`inspector-element-icon type-${element.type}`}>
                      <ElementIcon size={13} />
                    </span>
                    <span className="inspector-element-text">
                      <strong>{elementLabel(element)}</strong>
                      <span>
                        {elementKindLabel(element)} · {element.id.slice(0, 6)}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <section className="inspector-section inspector-tip">
          <div className="inspector-label">提示</div>
          <p>点击元素可在画布中高亮；在下方输入指令，执行记录会出现在对话流。</p>
        </section>
      </div>
    </aside>
  )
}
