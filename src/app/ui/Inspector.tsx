/**
 * 右侧画布检查器:双向可编辑属性面板、多选批量排布、图层搜索与归因标记。
 * 图层列表与场景行只展示用户可读名称（类型 + 名称），不展示元素 ID；
 * 同名或无标题的元素由 describeElements 用画布方位与序号区分。
 */

import { useState } from 'react'
import {
  ATTRIBUTION_PALETTE,
  type ElementAttribution,
  formatAttributionBadge,
} from '../../canvas/attribution'
import { elementTitle, elementTypeName } from '../../canvas/elementDisplayName'
import { CANVAS_COLOR_PRESETS } from '../../canvas/renderer/theme'
import type { AnchorPosition, CanvasElement, ShapeKind } from '../../shared/element'
import {
  CircleIcon,
  ConnectorIcon,
  CopyIcon,
  DiamondIcon,
  HexagonIcon,
  HistoryIcon,
  SquareIcon,
  StarIcon,
  TextIcon,
  TrashIcon,
  TriangleIcon,
} from './icons'

import { withShortcutHint } from '../shortcutLabel'
import {
  computeMultiAlignUpdates,
  type ElementPatchUpdate,
  type MultiAlignMode,
} from './layoutHelpers'

export interface InspectorProps {
  readonly elements: readonly CanvasElement[]
  readonly highlightedIds: readonly string[]
  readonly selectedIds?: readonly string[]
  readonly attributions?: Readonly<Record<string, ElementAttribution>>
  readonly onSelect: (id: string) => void
  readonly modeLabel?: string
  readonly onReflowScene?: (id: string) => void
  readonly onEditScene?: (id: string) => void
  readonly onUpdateElements?: (updates: readonly ElementPatchUpdate[]) => void
  readonly onDeleteElements?: (ids: readonly string[]) => void
  readonly onDuplicateElements?: (ids: readonly string[]) => void
  readonly onViewElementAudit?: (id: string) => void
  readonly canvasWidth?: number
  readonly canvasHeight?: number
  /**
   * 元素的用户可读名称（元素 ID → 名称），由 describeElements 生成：
   * 「类型 + 名称」，同名或无标题时带方位与序号。缺省时图层副标题只显示类型名。
   */
  readonly elementLabels?: Readonly<Record<string, string>>
}

const SHAPE_OPTIONS: readonly { readonly kind: ShapeKind; readonly label: string }[] = [
  { kind: 'rectangle', label: '矩形' },
  { kind: 'circle', label: '椭圆' },
  { kind: 'diamond', label: '菱形' },
  { kind: 'triangle', label: '三角形' },
  { kind: 'hexagon', label: '六边形' },
  { kind: 'star', label: '星形' },
]

const FONT_SIZES = [12, 14, 16, 20, 24] as const
const ANCHOR_OPTIONS: readonly { readonly value: AnchorPosition; readonly label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'top', label: '上方' },
  { value: 'right', label: '右侧' },
  { value: 'bottom', label: '下方' },
  { value: 'left', label: '左侧' },
]

const MULTI_ALIGN_BUTTONS: readonly { readonly mode: MultiAlignMode; readonly label: string }[] = [
  { mode: 'left', label: '左边缘' },
  { mode: 'center-x', label: '水平居中' },
  { mode: 'right', label: '右边缘' },
  { mode: 'top', label: '顶边缘' },
  { mode: 'center-y', label: '垂直居中' },
  { mode: 'bottom', label: '底边缘' },
]

/** 图层行的主标题：元素自带的名称，没有名称时退回类型名（矩形 / 文本 / 图片…） */
function elementDisplayName(element: CanvasElement): string {
  return elementTitle(element) || elementTypeName(element)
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
    case 'hexagon':
      return HexagonIcon
    case 'star':
      return StarIcon
    default:
      return SquareIcon
  }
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
  onUpdateElements,
  onDeleteElements,
  onDuplicateElements,
  onViewElementAudit,
  canvasWidth = 1200,
  canvasHeight = 800,
  elementLabels,
}: InspectorProps) {
  const [layerQuery, setLayerQuery] = useState('')
  const scenes = elements.filter((element) => element.type === 'scene')
  const visibleElements = elements.filter((element) => element.type !== 'scene')
  const nodes = visibleElements.filter((element) => element.type !== 'connector')
  const connectors = visibleElements.filter((element) => element.type === 'connector')
  const activeSet = new Set([...highlightedIds, ...selectedIds])
  const selectedElements = visibleElements.filter((el) => selectedIds.includes(el.id))
  const singleSelected = selectedElements.length === 1 ? selectedElements[0] : undefined
  const selectedNodes = selectedElements.filter((el) => el.type !== 'connector')

  /** 图层副标题：用户可读名称（带方位或序号区分同名 / 无标题元素），没有名称表时退回类型名 */
  const layerSubtitle = (element: CanvasElement): string =>
    elementLabels?.[element.id] ?? elementTypeName(element)

  const filteredLayers = visibleElements.filter((element) => {
    const query = layerQuery.trim().toLowerCase()
    if (query === '') return true
    return (
      elementDisplayName(element).toLowerCase().includes(query) ||
      layerSubtitle(element).toLowerCase().includes(query)
    )
  })

  const patchSingle = (element: CanvasElement, patch: Record<string, unknown>) => {
    onUpdateElements?.([{ elementId: element.id, patch }])
  }

  const patchSingleStyle = (element: CanvasElement, stylePatch: Record<string, unknown>) => {
    onUpdateElements?.([
      {
        elementId: element.id,
        patch: { style: { ...element.style, ...stylePatch } },
      },
    ])
  }

  const applyMultiAlign = (mode: MultiAlignMode) => {
    if (!onUpdateElements) return
    const updates = computeMultiAlignUpdates(selectedNodes, mode, canvasWidth, canvasHeight)
    if (updates.length > 0) onUpdateElements(updates)
  }

  return (
    <aside className="inspector" aria-label="画布检查器">
      <header className="inspector-header">
        <div>
          <strong>属性</strong>
          <span>样式与图层</span>
        </div>
        <span className="inspector-badge">
          {selectedElements.length > 0 ? `已选 ${selectedElements.length}` : '画布'}
        </span>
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

        {/* 单选元素属性编辑器 */}
        {singleSelected !== undefined && onUpdateElements !== undefined && (
          <section className="inspector-section inspector-editor" data-testid="inspector-editor">
            <div className="inspector-label-row">
              <div className="inspector-label">选中属性</div>
              <div className="inspector-quick-ops">
                {onViewElementAudit !== undefined && (
                  <button
                    type="button"
                    className="inspector-mini-btn"
                    title="查看此元素的修改轨迹"
                    onClick={() => onViewElementAudit(singleSelected.id)}
                  >
                    <HistoryIcon size={12} />
                  </button>
                )}
                {onDuplicateElements !== undefined && singleSelected.type !== 'connector' && (
                  <button
                    type="button"
                    className="inspector-mini-btn"
                    title={withShortcutHint('复制一份', ['mod', 'd'])}
                    onClick={() => onDuplicateElements([singleSelected.id])}
                  >
                    <CopyIcon size={12} />
                  </button>
                )}
                {onDeleteElements !== undefined && (
                  <button
                    type="button"
                    className="inspector-mini-btn danger"
                    title="删除元素 (Delete)"
                    onClick={() => onDeleteElements([singleSelected.id])}
                  >
                    <TrashIcon size={12} />
                  </button>
                )}
              </div>
            </div>

            {(singleSelected.type === 'text' || singleSelected.type === 'shape') && (
              <div className="inspector-field">
                <label className="inspector-field-label" htmlFor="insp-text">
                  文本内容
                </label>
                <input
                  id="insp-text"
                  aria-label="元素文本"
                  data-testid="inspector-text-input"
                  className="inspector-input"
                  value={singleSelected.text}
                  onChange={(event) => patchSingle(singleSelected, { text: event.target.value })}
                />
              </div>
            )}

            {singleSelected.type === 'connector' && (
              <>
                <div className="inspector-field">
                  <label className="inspector-field-label" htmlFor="insp-conn-text">
                    连线标签
                  </label>
                  <input
                    id="insp-conn-text"
                    aria-label="连线标签"
                    className="inspector-input"
                    value={singleSelected.text ?? ''}
                    placeholder="添加说明文字…"
                    onChange={(event) => patchSingle(singleSelected, { text: event.target.value })}
                  />
                </div>
                <div className="inspector-field-grid">
                  <div className="inspector-field">
                    <span className="inspector-field-label">线型</span>
                    <div className="inspector-seg">
                      <button
                        type="button"
                        className={singleSelected.style.strokeStyle !== 'dashed' ? 'active' : ''}
                        onClick={() => patchSingleStyle(singleSelected, { strokeStyle: 'solid' })}
                      >
                        连续线
                      </button>
                      <button
                        type="button"
                        className={singleSelected.style.strokeStyle === 'dashed' ? 'active' : ''}
                        onClick={() => patchSingleStyle(singleSelected, { strokeStyle: 'dashed' })}
                      >
                        间隔线
                      </button>
                    </div>
                  </div>
                  <div className="inspector-field">
                    <span className="inspector-field-label">箭头</span>
                    <div className="inspector-seg">
                      <button
                        type="button"
                        className={singleSelected.style.arrowStart ? 'active' : ''}
                        onClick={() =>
                          patchSingleStyle(singleSelected, {
                            arrowStart: !singleSelected.style.arrowStart,
                          })
                        }
                      >
                        起点
                      </button>
                      <button
                        type="button"
                        className={singleSelected.style.arrowEnd !== false ? 'active' : ''}
                        onClick={() =>
                          patchSingleStyle(singleSelected, {
                            arrowEnd: !(singleSelected.style.arrowEnd !== false),
                          })
                        }
                      >
                        终点
                      </button>
                    </div>
                  </div>
                </div>
                <div className="inspector-field-grid">
                  <label className="inspector-field">
                    <span className="inspector-field-label">起点锚点</span>
                    <select
                      className="inspector-select"
                      value={singleSelected.fromAnchor ?? 'auto'}
                      onChange={(event) =>
                        patchSingle(singleSelected, {
                          fromAnchor: event.target.value as AnchorPosition,
                        })
                      }
                    >
                      {ANCHOR_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="inspector-field">
                    <span className="inspector-field-label">终点锚点</span>
                    <select
                      className="inspector-select"
                      value={singleSelected.toAnchor ?? 'auto'}
                      onChange={(event) =>
                        patchSingle(singleSelected, {
                          toAnchor: event.target.value as AnchorPosition,
                        })
                      }
                    >
                      {ANCHOR_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}

            {singleSelected.type !== 'connector' && (
              <>
                <GeometryEditor
                  key={singleSelected.id}
                  position={singleSelected.position}
                  size={singleSelected.size}
                  canvasWidth={canvasWidth}
                  canvasHeight={canvasHeight}
                  onPatch={(patch) => patchSingle(singleSelected, patch)}
                />

                {singleSelected.type === 'shape' && (
                  <div className="inspector-field">
                    <span className="inspector-field-label">图形形状</span>
                    <div className="inspector-shape-grid">
                      {SHAPE_OPTIONS.map((item) => (
                        <button
                          key={item.kind}
                          type="button"
                          className={`inspector-shape-btn${singleSelected.shapeKind === item.kind ? ' active' : ''}`}
                          onClick={() => patchSingle(singleSelected, { shapeKind: item.kind })}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {singleSelected.type === 'shape' && (
                  <div className="inspector-field">
                    <span className="inspector-field-label">语义配色预设</span>
                    <div className="inspector-swatch-row">
                      {CANVAS_COLOR_PRESETS.map((preset) => {
                        const active =
                          singleSelected.style.fill === preset.fill &&
                          singleSelected.style.stroke === preset.stroke
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={`inspector-swatch-btn${active ? ' active' : ''}`}
                            data-testid={`inspector-color-${preset.id}`}
                            title={preset.label}
                            aria-label={`配色 ${preset.label}`}
                            style={{ background: preset.fill, borderColor: preset.stroke }}
                            onClick={() =>
                              patchSingleStyle(singleSelected, {
                                fill: preset.fill,
                                stroke: preset.stroke,
                                color: preset.color,
                              })
                            }
                          />
                        )
                      })}
                    </div>
                  </div>
                )}

                {(singleSelected.type === 'text' || singleSelected.type === 'shape') && (
                  <div className="inspector-field">
                    <span className="inspector-field-label">字号与排布</span>
                    <div className="inspector-seg-row">
                      <div className="inspector-seg">
                        {FONT_SIZES.map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            className={(singleSelected.style.fontSize ?? 14) === sz ? 'active' : ''}
                            onClick={() => patchSingleStyle(singleSelected, { fontSize: sz })}
                          >
                            {sz}
                          </button>
                        ))}
                      </div>
                      {singleSelected.type === 'text' && (
                        <div className="inspector-seg">
                          {(
                            [
                              ['left', '居左'],
                              ['center', '居中'],
                              ['right', '居右'],
                            ] as const
                          ).map(([align, label]) => (
                            <button
                              key={align}
                              type="button"
                              className={
                                (singleSelected.style.textAlign ?? 'left') === align ? 'active' : ''
                              }
                              onClick={() => patchSingleStyle(singleSelected, { textAlign: align })}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* 多选批量排布工具 */}
        {selectedNodes.length >= 2 && onUpdateElements !== undefined && (
          <section className="inspector-section" data-testid="inspector-multi-align">
            <div className="inspector-label-row">
              <div className="inspector-label">多选排布</div>
              <span className="inspector-count">{selectedNodes.length} 个节点</span>
            </div>
            <div className="inspector-align-grid">
              {MULTI_ALIGN_BUTTONS.map((btn) => (
                <button
                  key={btn.mode}
                  type="button"
                  data-testid={`align-${btn.mode}`}
                  className="inspector-align-btn"
                  onClick={() => applyMultiAlign(btn.mode)}
                >
                  {btn.label}
                </button>
              ))}
              {selectedNodes.length >= 3 && (
                <>
                  <button
                    type="button"
                    data-testid="align-dist-x"
                    className="inspector-align-btn"
                    onClick={() => applyMultiAlign('dist-x')}
                  >
                    水平均分
                  </button>
                  <button
                    type="button"
                    data-testid="align-dist-y"
                    className="inspector-align-btn"
                    onClick={() => applyMultiAlign('dist-y')}
                  >
                    垂直均分
                  </button>
                </>
              )}
            </div>
            {onDeleteElements !== undefined && (
              <div className="inspector-multi-actions">
                {onDuplicateElements !== undefined && (
                  <button
                    type="button"
                    className="inspector-multi-btn"
                    onClick={() => onDuplicateElements(selectedIds)}
                  >
                    复制选中项
                  </button>
                )}
                <button
                  type="button"
                  className="inspector-multi-btn danger"
                  onClick={() => onDeleteElements(selectedIds)}
                >
                  删除选中 ({selectedIds.length})
                </button>
              </div>
            )}
          </section>
        )}

        {scenes.length > 0 && (
          <section className="inspector-section">
            <div className="inspector-label">场景</div>
            <div className="inspector-scenes">
              {scenes.map((scene) => {
                // 场景副标题同样只用可读名称，不再拼接模板代号与元素 ID
                const sceneLabel = layerSubtitle(scene)
                return (
                  <div key={scene.id} className="inspector-scene">
                    <div className="inspector-scene-main" title={sceneLabel}>
                      <strong>{scene.title}</strong>
                      <span>{sceneLabel}</span>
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
                          title="按结构化场景内容重新布局"
                        >
                          重排
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        <section className="inspector-section">
          <div className="inspector-label-row">
            <div className="inspector-label">图层元素</div>
            <span className="inspector-count">
              {selectedIds.length > 1
                ? `已选 ${selectedIds.length} / ${visibleElements.length}`
                : visibleElements.length}
            </span>
          </div>
          {visibleElements.length > 3 && (
            <input
              type="search"
              className="inspector-layer-search"
              aria-label="搜索图层元素"
              placeholder="过滤节点或连线…"
              value={layerQuery}
              onChange={(event) => setLayerQuery(event.target.value)}
            />
          )}
          {visibleElements.length === 0 ? (
            <p className="inspector-empty">
              画布还是空的。可以从下方工具栏或模板开始，也可以向 AI 描述想法。
            </p>
          ) : (
            <div className="inspector-elements">
              {filteredLayers.length === 0 && (
                <p className="inspector-empty" role="status">
                  没有匹配的图层，请换个关键词。
                </p>
              )}
              {filteredLayers.map((element) => {
                const ElementIcon = elementIcon(element)
                const attr = attributions?.[element.id]
                const palette = attr !== undefined ? ATTRIBUTION_PALETTE[attr.kind] : undefined
                // 主标题为类型 + 名称，副标题为可区分的用户可读名称；悬停提示同文，不再露出元素 ID
                const subtitle = layerSubtitle(element)
                return (
                  <button
                    key={element.id}
                    type="button"
                    className={`inspector-element${activeSet.has(element.id) ? ' active' : ''}`}
                    data-testid={`inspector-layer-${element.id}`}
                    onClick={() => onSelect(element.id)}
                    title={subtitle}
                  >
                    <span className={`inspector-element-icon type-${element.type}`}>
                      <ElementIcon size={13} />
                    </span>
                    <span className="inspector-element-text">
                      <strong>{elementDisplayName(element)}</strong>
                      <span>{subtitle}</span>
                    </span>
                    {attr !== undefined && palette !== undefined && (
                      <span
                        className={`inspector-attr-tag kind-${attr.kind}`}
                        data-testid={`inspector-attr-${element.id}`}
                        // 悬停只写来源类别: actorId 是内部会话标识, 不该出现在界面上(issue #150 的收尾)
                        title={`最后编辑来源: ${palette.fullLabel}`}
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
      </div>
    </aside>
  )
}

// 逐位输入时允许空串与未完成的数字，失焦统一提交一次，避免污染撤销栈。
function GeometryField({
  label,
  symbol,
  value,
  min,
  max,
  commit,
}: {
  label: string
  symbol: string
  value: number
  min: number
  max: number
  commit: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className="inspector-num-field">
      <span>{symbol}</span>
      <input
        type="number"
        aria-label={label}
        min={min}
        max={Math.max(min, max)}
        value={draft ?? Math.round(value)}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setDraft(null)
          } else if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          }
        }}
        onBlur={(event) => {
          const next = event.currentTarget.valueAsNumber
          setDraft(null)
          if (draft === null || !Number.isFinite(next) || next === Math.round(value)) return
          const bounded = Math.max(min, Math.min(max, next))
          if (bounded !== value) commit(bounded)
        }}
      />
    </label>
  )
}

function GeometryEditor({
  position,
  size,
  canvasWidth,
  canvasHeight,
  onPatch,
}: {
  position: { x: number; y: number }
  size: { width: number; height: number }
  canvasWidth: number
  canvasHeight: number
  onPatch: (patch: Record<string, unknown>) => void
}) {
  const [locked, setLocked] = useState(false)
  function resize(axis: 'width' | 'height', value: number) {
    if (!locked) {
      onPatch({ size: { ...size, [axis]: value } })
      return
    }
    // 取两轴允许缩放区间的交集，避免分别限幅使比例变形。
    const minScale = Math.max(24 / size.width, 24 / size.height)
    const maxScale = Math.min(
      (canvasWidth - position.x) / size.width,
      (canvasHeight - position.y) / size.height,
    )
    if (minScale > maxScale || !Number.isFinite(minScale)) return
    const scale = Math.min(maxScale, Math.max(minScale, value / size[axis]))
    if (scale !== 1) onPatch({ size: { width: size.width * scale, height: size.height * scale } })
  }
  return (
    <div className="inspector-geometry-grid">
      <GeometryField
        label="X 坐标"
        symbol="X"
        value={position.x}
        min={0}
        max={canvasWidth - size.width}
        commit={(x) => onPatch({ position: { ...position, x } })}
      />
      <GeometryField
        label="Y 坐标"
        symbol="Y"
        value={position.y}
        min={0}
        max={canvasHeight - size.height}
        commit={(y) => onPatch({ position: { ...position, y } })}
      />
      <GeometryField
        label="宽度"
        symbol="W"
        value={size.width}
        min={24}
        max={canvasWidth - position.x}
        commit={(width) => resize('width', width)}
      />
      <GeometryField
        label="高度"
        symbol="H"
        value={size.height}
        min={24}
        max={canvasHeight - position.y}
        commit={(height) => resize('height', height)}
      />
      <div className="geometry-options">
        <label>
          <input
            type="checkbox"
            checked={locked}
            onChange={(event) => setLocked(event.target.checked)}
          />
          锁定宽高比
        </label>
        <small>Enter 确认 · Esc 取消</small>
      </div>
    </div>
  )
}
