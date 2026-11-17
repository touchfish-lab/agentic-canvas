/**
 * 右侧画布检查器:让工作区在画布之外还有一层结构与归因信息。
 * 只读展示 + 点击元素触发 store 的 highlight/focus,不直接改画布。
 */

import {
  ATTRIBUTION_PALETTE,
  type ElementAttribution,
  formatAttributionBadge,
} from '../../canvas/attribution'
import type { CanvasElement } from '../../shared/element'
import { CircleIcon, ConnectorIcon, DiamondIcon, SquareIcon, TextIcon, TriangleIcon } from './icons'

interface InspectorProps {
  readonly elements: readonly CanvasElement[]
  readonly highlightedIds: readonly string[]
  readonly selectedIds?: readonly string[]
  readonly attributions?: Readonly<Record<string, ElementAttribution>>
  readonly onSelect: (id: string) => void
  readonly modeLabel?: string
  readonly onReflowScene?: (id: string) => void
  readonly onEditScene?: (id: string) => void
}

function elementLabel(element: CanvasElement): string {
  if (element.type === 'connector') {
    const label = element.text?.trim() ?? ''
    return label ? `连线 · ${label}` : '连线'
  }
  if (element.type === 'image') return element.alt?.trim() || '图片'
  if (element.type === 'scene') return element.title
  const text = element.text.trim()
  return text === '' ? (element.type === 'text' ? '文本' : '图形') : text
}

function elementIcon(element: CanvasElement) {
  if (element.type === 'text') return TextIcon
  if (element.type === 'image' || element.type === 'scene') return SquareIcon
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
  if (element.type === 'image') return '图片'
  if (element.type === 'scene') return element.title
  if (element.type === 'connector') return '连线'
  return element.shapeKind
}

export function Inspector({
  elements,
  highlightedIds,
  selectedIds = [],
  attributions,
  onSelect,
  modeLabel = 'Mock',
  onReflowScene,
  onEditScene,
}: InspectorProps) {
  const scenes = elements.filter((element) => element.type === 'scene')
  const visibleElements = elements.filter((element) => element.type !== 'scene')
  const nodes = visibleElements.filter((element) => element.type !== 'connector')
  const connectors = visibleElements.filter((element) => element.type === 'connector')
  const activeSet = new Set([...highlightedIds, ...selectedIds])

  return (
    <aside className="inspector" aria-label="画布检查器">
      <header className="inspector-header">
        <div>
          <strong>画布</strong>
          <span>结构与归因</span>
        </div>
        <span className="inspector-badge">M2</span>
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

        {scenes.length > 0 && (
          <section className="inspector-section">
            <div className="inspector-label">场景</div>
            <div className="inspector-scenes">
              {scenes.map((scene) => (
                <div key={scene.id} className="inspector-scene">
                  <div className="inspector-scene-main" title={scene.id}>
                    <strong>{scene.type === 'scene' ? scene.title : scene.id}</strong>
                    <span>
                      {scene.type === 'scene' ? scene.template : 'scene'} · {scene.id.slice(0, 6)}
                    </span>
                  </div>
                  <div className="inspector-scene-actions">
                    {onEditScene !== undefined && (
                      <button
                        type="button"
                        className="inspector-scene-reflow"
                        onClick={() => onEditScene(scene.id)}
                        title="编辑场景内容"
                      >
                        编辑
                      </button>
                    )}
                    {onReflowScene !== undefined && (
                      <button
                        type="button"
                        className="inspector-scene-reflow"
                        onClick={() => onReflowScene(scene.id)}
                        title="按持久化 SceneSpec 重新布局"
                      >
                        重排
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="inspector-section">
          <div className="inspector-label-row">
            <div className="inspector-label">元素</div>
            <span className="inspector-count">
              {selectedIds.length > 1
                ? `已选 ${selectedIds.length} / ${visibleElements.length}`
                : visibleElements.length}
            </span>
          </div>
          {visibleElements.length === 0 ? (
            <p className="inspector-empty">画布还是空的。从模板开始，或让下方 Agent 生成。</p>
          ) : (
            <div className="inspector-elements">
              {visibleElements.map((element) => {
                const ElementIcon = elementIcon(element)
                const attr = attributions?.[element.id]
                const palette = attr !== undefined ? ATTRIBUTION_PALETTE[attr.kind] : undefined
                return (
                  <button
                    key={element.id}
                    type="button"
                    className={`inspector-element${activeSet.has(element.id) ? ' active' : ''}`}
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
                    {attr !== undefined && palette !== undefined && (
                      <span
                        className={`inspector-attr-tag kind-${attr.kind}`}
                        data-testid={`inspector-attr-${element.id}`}
                        title={`最后编辑来源: ${palette.fullLabel} (${attr.actorId})`}
                      >
                        {formatAttributionBadge(attr)}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <section className="inspector-section inspector-tip">
          <div className="inspector-label">提示</div>
          <p>
            空白处拖拽可框选多元素，Shift+点击可多选，双击连线可编辑标签；开启「归因」可按颜色区分我、AI
            与远程协作者。
          </p>
        </section>
      </div>
    </aside>
  )
}
