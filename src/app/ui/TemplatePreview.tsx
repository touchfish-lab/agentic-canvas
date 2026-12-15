/**
 * 用模板真实元素画缩略图（issue #296）。
 * 几何来自 createTemplateElements，颜色走主题变量，所以换主题时预览一起变。
 */

import type { ConnectorElement, ShapeElement } from '../../shared/element'
import { createTemplateElements, TEMPLATE_GALLERY, type TemplateId } from '../templates'
import '../styles/template-gallery.css'

export function TemplatePreview({ template }: { template: TemplateId }) {
  const elements = createTemplateElements(template)
  const byId = new Map(elements.map((element) => [element.id, element]))
  const boxes = elements.filter((element) => element.type !== 'connector')
  const minX = Math.min(...boxes.map((element) => element.position.x)) - 28
  const minY = Math.min(...boxes.map((element) => element.position.y)) - 28
  const maxX = Math.max(...boxes.map((element) => element.position.x + element.size.width)) + 28
  const maxY = Math.max(...boxes.map((element) => element.position.y + element.size.height)) + 28
  const title = TEMPLATE_GALLERY.find((entry) => entry.id === template)?.title ?? '模板预览'
  const connectors = elements.filter(
    (element): element is ConnectorElement => element.type === 'connector',
  )

  return (
    <svg
      className="template-preview-svg"
      viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`}
      role="img"
      aria-label={`${title}预览`}
      data-testid={`template-preview-${template}`}
    >
      {connectors.map((connector) => {
        const from = byId.get(connector.fromId)
        const to = byId.get(connector.toId)
        if (from === undefined || to === undefined) return null
        return (
          <line
            key={connector.id}
            className="template-thumb-edge"
            x1={from.position.x + from.size.width / 2}
            y1={from.position.y + from.size.height / 2}
            x2={to.position.x + to.size.width / 2}
            y2={to.position.y + to.size.height / 2}
          />
        )
      })}
      {boxes.map((element) =>
        element.type === 'shape' ? (
          <ShapeGlyph key={element.id} element={element} />
        ) : (
          <rect
            key={element.id}
            className="template-thumb-text"
            x={element.position.x}
            y={element.position.y}
            width={element.size.width}
            height={element.size.height}
            rx={8}
          />
        ),
      )}
    </svg>
  )
}

function ShapeGlyph({ element }: { element: ShapeElement }) {
  const { x, y } = element.position
  const { width, height } = element.size
  if (element.shapeKind === 'circle') {
    return (
      <ellipse
        className="template-thumb-shape"
        cx={x + width / 2}
        cy={y + height / 2}
        rx={width / 2}
        ry={height / 2}
      />
    )
  }
  if (element.shapeKind === 'diamond') {
    return (
      <polygon
        className="template-thumb-shape"
        points={`${x + width / 2},${y} ${x + width},${y + height / 2} ${x + width / 2},${y + height} ${x},${y + height / 2}`}
      />
    )
  }
  return <rect className="template-thumb-shape" x={x} y={y} width={width} height={height} rx={10} />
}
