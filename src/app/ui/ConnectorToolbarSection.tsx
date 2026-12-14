/**
 * 选中连线上下文精修控件组（issue #238）：
 *
 * 在顶部浮动 SelectionToolbar 内为选中的连线提供：
 * - 5 色高对比线条配色色板
 * - 实线 / 虚线一键切换
 * - 单向箭头 / 双向箭头 / 无箭头三态切换
 * - 一键调转连线方向（反向 ⇄）
 * - 单选连线时一键打开线上标签编辑器（+ 标签 / 改标签）
 */

import type { ConnectorElement } from '../../shared/element'
import type { ElementPatchUpdate } from './layoutHelpers'
import '../styles/connector-craft.css'

export interface ConnectorToolbarSectionProps {
  readonly connectors: readonly ConnectorElement[]
  readonly showSwatches: boolean
  readonly showControls: boolean
  readonly onUpdateElements: (updates: readonly ElementPatchUpdate[]) => void
  readonly onReverseConnectors?: (connectors: readonly ConnectorElement[]) => void
  readonly onEditConnectorLabel?: (connectorId: string) => void
}

const CONNECTOR_STROKE_PRESETS: ReadonlyArray<{
  readonly id: string
  readonly label: string
  readonly stroke: string
}> = [
  { id: 'slate', label: '石板灰', stroke: '#64748b' },
  { id: 'blue', label: '工程蓝', stroke: '#2563eb' },
  { id: 'teal', label: '翡翠绿', stroke: '#0d9488' },
  { id: 'amber', label: '琥珀橙', stroke: '#d97706' },
  { id: 'coral', label: '珊瑚红', stroke: '#dc2626' },
]

type ArrowMode = 'end' | 'both' | 'none'

function resolveArrowMode(connector: ConnectorElement): ArrowMode {
  const start = connector.style.arrowStart === true
  const end = connector.style.arrowEnd !== false
  if (start && end) return 'both'
  if (!start && !end) return 'none'
  return 'end'
}

export function ConnectorToolbarSection({
  connectors,
  showSwatches,
  showControls,
  onUpdateElements,
  onReverseConnectors,
  onEditConnectorLabel,
}: ConnectorToolbarSectionProps) {
  if (connectors.length === 0) return null

  const primary = connectors[0]!
  const activeStroke = (primary.style.stroke ?? '#64748b').toLowerCase()
  const activeStrokeStyle = primary.style.strokeStyle === 'dashed' ? 'dashed' : 'solid'
  const activeArrowMode = resolveArrowMode(primary)
  const singleConnector = connectors.length === 1 ? primary : null
  const hasLabel = singleConnector !== null && (singleConnector.text ?? '').trim().length > 0

  const applyStrokeColor = (stroke: string) => {
    onUpdateElements(
      connectors.map((conn) => ({
        elementId: conn.id,
        patch: {
          style: {
            ...conn.style,
            stroke,
          },
        },
      })),
    )
  }

  const applyStrokeStyle = (strokeStyle: 'solid' | 'dashed') => {
    onUpdateElements(
      connectors.map((conn) => ({
        elementId: conn.id,
        patch: {
          style: {
            ...conn.style,
            strokeStyle,
          },
        },
      })),
    )
  }

  const applyArrowMode = (mode: ArrowMode) => {
    const arrowStart = mode === 'both'
    const arrowEnd = mode === 'end' || mode === 'both'
    onUpdateElements(
      connectors.map((conn) => ({
        elementId: conn.id,
        patch: {
          style: {
            ...conn.style,
            arrowStart,
            arrowEnd,
          },
        },
      })),
    )
  }

  return (
    <>
      {showSwatches && (
        <>
          <span className="selbar-divider" aria-hidden="true" />
          <div
            className="connector-stroke-swatches"
            data-testid="connector-stroke-swatches"
            aria-label="连线颜色"
          >
            {CONNECTOR_STROKE_PRESETS.map((preset) => {
              const isActive = activeStroke === preset.stroke.toLowerCase()
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`connector-stroke-swatch${isActive ? ' is-active' : ''}`}
                  data-testid={`connector-stroke-swatch-${preset.id}`}
                  title={`线条颜色：${preset.label}`}
                  aria-label={`线条颜色 ${preset.label}`}
                  aria-pressed={isActive}
                  style={{ background: preset.stroke }}
                  onClick={() => applyStrokeColor(preset.stroke)}
                />
              )
            })}
          </div>
        </>
      )}

      {showControls && (
        <>
          <span className="selbar-divider" aria-hidden="true" />
          <div className="connector-toolbar-group">
            <div className="connector-seg" role="group" aria-label="连线线型">
              <button
                type="button"
                className={`connector-seg-btn${activeStrokeStyle === 'solid' ? ' is-active' : ''}`}
                data-testid="connector-style-solid"
                aria-pressed={activeStrokeStyle === 'solid'}
                title="切换为实线"
                onClick={() => applyStrokeStyle('solid')}
              >
                实线
              </button>
              <button
                type="button"
                className={`connector-seg-btn${activeStrokeStyle === 'dashed' ? ' is-active' : ''}`}
                data-testid="connector-style-dashed"
                aria-pressed={activeStrokeStyle === 'dashed'}
                title="切换为虚线"
                onClick={() => applyStrokeStyle('dashed')}
              >
                虚线
              </button>
            </div>

            <div className="connector-seg" role="group" aria-label="箭头模式">
              <button
                type="button"
                className={`connector-seg-btn${activeArrowMode === 'end' ? ' is-active' : ''}`}
                data-testid="connector-arrow-end"
                aria-pressed={activeArrowMode === 'end'}
                title="单向箭头"
                onClick={() => applyArrowMode('end')}
              >
                单向 →
              </button>
              <button
                type="button"
                className={`connector-seg-btn${activeArrowMode === 'both' ? ' is-active' : ''}`}
                data-testid="connector-arrow-both"
                aria-pressed={activeArrowMode === 'both'}
                title="双向箭头"
                onClick={() => applyArrowMode('both')}
              >
                双向 ↔
              </button>
              <button
                type="button"
                className={`connector-seg-btn${activeArrowMode === 'none' ? ' is-active' : ''}`}
                data-testid="connector-arrow-none"
                aria-pressed={activeArrowMode === 'none'}
                title="无箭头连线"
                onClick={() => applyArrowMode('none')}
              >
                无箭头
              </button>
            </div>

            {onReverseConnectors !== undefined && (
              <button
                type="button"
                className="selbar-btn"
                data-testid="connector-reverse-btn"
                title="一键调转连线起点与终点方向"
                onClick={() => onReverseConnectors(connectors)}
              >
                反向 ⇄
              </button>
            )}

            {singleConnector !== null && onEditConnectorLabel !== undefined && (
              <button
                type="button"
                className="selbar-btn"
                data-testid="connector-edit-label-btn"
                title="就地编辑连线文字标签"
                onClick={() => onEditConnectorLabel(singleConnector.id)}
              >
                {hasLabel ? '改标签' : '+ 标签'}
              </button>
            )}
          </div>
        </>
      )}
    </>
  )
}
