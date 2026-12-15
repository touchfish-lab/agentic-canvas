/**
 * Mermaid 架构图双向转换工作台弹窗（issue #238）：
 *
 * - 画布 / 当前选区 → 标准 Mermaid flowchart 源码（语义代号 N1..Nn，零内部 ID，一键复制或下载 .mmd）
 * - Mermaid 源码 / 示例片段 → 分栏实时矢量拓扑预览 → 单步原子事务写入当前画布或新建独立画布
 * - 严格遵守模态层焦点与快捷键隔离契约（registerModalLayer）及唯一 data-agent-input 约束。
 */

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  canReceiveFocus,
  getTabbableElements,
  isTopModalLayer,
  registerModalLayer,
  syncModalLayerInert,
} from '../../canvas/interactions/modalGuard'
import {
  buildCanvasElementsFromMermaid,
  parseMermaidFlowchart,
  serializeCanvasToMermaid,
  type MermaidCanvasBuildResult,
} from '../../canvas/mermaid'
import type { CanvasDocument, CanvasElement, ShapeElement } from '../../shared/element'
import { computeConnectorPathPoints } from '../../shared/geometry'
import '../styles/mermaid-studio.css'

export type MermaidImportTarget = 'append' | 'new-canvas'

export interface MermaidStudioModalProps {
  readonly document: CanvasDocument
  readonly selectedIds: readonly string[]
  readonly initialCode?: string
  readonly initialTitle?: string
  readonly returnFocusTo?: () => HTMLElement | null
  readonly onClose: () => void
  readonly onImportElements: (payload: {
    readonly elements: readonly CanvasElement[]
    readonly bounds: MermaidCanvasBuildResult['bounds']
    readonly target: MermaidImportTarget
    readonly suggestedTitle?: string
  }) => void
  readonly onNotify?: (message: string) => void
}

const MERMAID_PRESETS: ReadonlyArray<{
  readonly label: string
  readonly title: string
  readonly code: string
}> = [
  {
    label: '微服务鉴权链路',
    title: '微服务网关鉴权架构',
    code: `flowchart TD
  subgraph 接入与风控层
    A(["客户端请求"]) --> B["API 网关接入"]
    B --> C{"JWT 与风控判定"}
  end
  subgraph 核心业务层
    C -->|"校验通过"| D["订单核心事务服务"]
    D --> E[("事件总线投递")]
  end
  C -.->|"鉴权拒绝"| F("限流与审计拦截")`,
  },
  {
    label: 'AI 工具执行闭环',
    title: 'Agent 工具执行与归因闭环',
    code: `flowchart LR
  U(["自然语言指令"]) --> P["上下文快照编译"]
  P --> R{"模型规划调用"}
  R -->|"生成工具批次"| T["原子事务校验落库"]
  T --> G("原地回执与归因染色")
  G -.->|"一键撤回或微调"| U`,
  },
  {
    label: '双活容灾拓扑',
    title: '多中心双活容灾架构',
    code: `flowchart TD
  DNS(("全局流量调度")) -->|"主流量"| AZ1["可用区 A 核心集群"]
  DNS -.->|"故障秒级切换"| AZ2["可用区 B 热备集群"]
  AZ1 <-->|"双向增量同步"| DB{{"分布式存储引擎"}}
  AZ2 <--> DB`,
  },
]

function moveFocusWithinDialog(event: KeyboardEvent, dialog: HTMLDivElement): void {
  const tabbables = getTabbableElements(dialog)
  event.preventDefault()
  if (tabbables.length === 0) {
    dialog.focus()
    return
  }
  const activeIndex = tabbables.findIndex((el) => el === document.activeElement)
  const nextIndex =
    activeIndex < 0
      ? event.shiftKey
        ? tabbables.length - 1
        : 0
      : (activeIndex + (event.shiftKey ? -1 : 1) + tabbables.length) % tabbables.length
  tabbables[nextIndex]?.focus()
}

function renderPreviewShapePath(shape: ShapeElement): React.ReactNode {
  const { x, y } = shape.position
  const { width, height } = shape.size
  if (shape.shapeKind === 'circle') {
    return (
      <ellipse
        cx={x + width / 2}
        cy={y + height / 2}
        rx={width / 2}
        ry={height / 2}
        fill="rgba(58, 107, 92, 0.12)"
        stroke="#3a6b5c"
        strokeWidth={2}
      />
    )
  }
  if (shape.shapeKind === 'diamond') {
    const cx = x + width / 2
    const cy = y + height / 2
    return (
      <polygon
        points={`${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`}
        fill="rgba(245, 158, 11, 0.13)"
        stroke="#d97706"
        strokeWidth={2}
      />
    )
  }
  if (shape.shapeKind === 'hexagon') {
    const inset = Math.min(22, width * 0.18)
    const cy = y + height / 2
    return (
      <polygon
        points={`${x + inset},${y} ${x + width - inset},${y} ${x + width},${cy} ${x + width - inset},${y + height} ${x + inset},${y + height} ${x},${cy}`}
        fill="rgba(59, 130, 246, 0.12)"
        stroke="#2563eb"
        strokeWidth={2}
      />
    )
  }
  const rawRadius = typeof shape.style.borderRadius === 'number' ? shape.style.borderRadius : 8
  const rx = Math.min(rawRadius, width / 2, height / 2)
  return (
    <rect
      x={x}
      y={y}
      width={width}
      height={height}
      rx={rx}
      fill="rgba(45, 74, 94, 0.1)"
      stroke="#2d4a5e"
      strokeWidth={2}
    />
  )
}

export function MermaidStudioModal({
  document: canvasDocument,
  selectedIds,
  initialCode,
  initialTitle,
  returnFocusTo,
  onClose,
  onImportElements,
  onNotify,
}: MermaidStudioModalProps) {
  const backdropRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)

  const initialSerialized = useMemo(() => {
    if (initialCode !== undefined && initialCode.trim().length > 0) {
      return { code: initialCode, fromCanvas: false }
    }
    const serialized = serializeCanvasToMermaid(canvasDocument)
    if (serialized.nodeCount > 0) {
      return { code: serialized.code, fromCanvas: true }
    }
    return { code: MERMAID_PRESETS[0]!.code, fromCanvas: false }
  }, [canvasDocument, initialCode])

  const [code, setCode] = useState(initialSerialized.code)
  const [sourceTag, setSourceTag] = useState<'all' | 'selection' | 'custom'>(
    initialSerialized.fromCanvas ? 'all' : 'custom',
  )
  const [target, setTarget] = useState<MermaidImportTarget>('append')
  const [suggestedTitle, setSuggestedTitle] = useState<string | undefined>(initialTitle)
  const [copied, setCopied] = useState(false)

  const latestRef = useRef({ onClose, returnFocusTo })
  useLayoutEffect(() => {
    latestRef.current = { onClose, returnFocusTo }
  })

  useLayoutEffect(() => {
    const backdrop = backdropRef.current
    const dialog = dialogRef.current
    if (backdrop === null || dialog === null) return

    const previouslyFocused = window.document.activeElement
    const unregister = registerModalLayer(backdrop)
    if (editorRef.current !== null) editorRef.current.focus()
    else dialog.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopModalLayer(backdrop) || event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        latestRef.current.onClose()
        return
      }
      if (event.key === 'Tab') {
        moveFocusWithinDialog(event, dialog)
      }
    }

    const onFocusIn = (event: FocusEvent) => {
      if (!isTopModalLayer(backdrop)) return
      const focusTarget = event.target
      if (focusTarget instanceof Node && dialog.contains(focusTarget)) return
      if (editorRef.current !== null) editorRef.current.focus()
      else dialog.focus()
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('focusin', onFocusIn, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('focusin', onFocusIn, true)
      unregister()
      const fallback = latestRef.current.returnFocusTo?.() ?? null
      const restoreTarget = canReceiveFocus(previouslyFocused) ? previouslyFocused : fallback
      if (canReceiveFocus(restoreTarget)) restoreTarget.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    syncModalLayerInert()
  })

  const parseResult = useMemo(() => parseMermaidFlowchart(code), [code])
  const previewBuild = useMemo(() => {
    if (!parseResult.ok) return null
    return buildCanvasElementsFromMermaid(parseResult, { origin: { x: 48, y: 56 } })
  }, [parseResult])

  const existingVisibleElements = useMemo(
    () => Object.values(canvasDocument.elements).filter((el) => el.type !== 'scene'),
    [canvasDocument.elements],
  )

  const handleSyncFromCanvas = (scope: 'all' | 'selection') => {
    const serialized = serializeCanvasToMermaid(
      canvasDocument,
      scope === 'selection' ? { selectedIds } : undefined,
    )
    setCode(serialized.code)
    setSourceTag(scope)
    setSuggestedTitle(undefined)
  }

  const handleCopyCode = () => {
    void Promise.resolve(navigator.clipboard?.writeText?.(code)).catch(() => {
      // 无剪贴板权限环境静默降级
    })
    setCopied(true)
    onNotify?.('已复制 Mermaid 流程图代码到剪贴板')
    window.setTimeout(() => setCopied(false), 1800)
  }

  const handleDownloadMmd = () => {
    const baseName = (canvasDocument.title || '架构流程图').trim().replace(/[\\/:*?"<>|]+/g, '-')
    const fileName = `${baseName || 'diagram'}.mmd`
    const blob = new Blob([`${code.trim()}\n`], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = window.document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    window.document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
    onNotify?.(`已导出 Mermaid 文件「${fileName}」`)
  }

  const handleApplyToCanvas = () => {
    if (!parseResult.ok) return
    const built = buildCanvasElementsFromMermaid(
      parseResult,
      target === 'append'
        ? { existingElements: existingVisibleElements }
        : { origin: { x: 160, y: 120 } },
    )
    onImportElements({
      elements: built.elements,
      bounds: built.bounds,
      target,
      ...(suggestedTitle !== undefined ? { suggestedTitle } : {}),
    })
  }

  const previewNodeMap = useMemo(() => {
    if (!previewBuild) return new Map<string, ShapeElement>()
    return new Map(previewBuild.nodeElements.map((el) => [el.id, el]))
  }, [previewBuild])

  const previewViewBox = useMemo(() => {
    if (!previewBuild) return '0 0 600 400'
    const pad = 40
    const vx = Math.floor(previewBuild.bounds.x - pad)
    const vy = Math.floor(previewBuild.bounds.y - pad)
    const vw = Math.max(320, Math.ceil(previewBuild.bounds.width + pad * 2))
    const vh = Math.max(240, Math.ceil(previewBuild.bounds.height + pad * 2))
    return `${vx} ${vy} ${vw} ${vh}`
  }, [previewBuild])

  return (
    <div
      ref={backdropRef}
      className="mermaid-studio-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="mermaid-studio-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mermaid-studio-title"
        tabIndex={-1}
        data-testid="mermaid-studio-modal"
      >
        <div className="mermaid-studio-header">
          <div className="mermaid-studio-title-group">
            <h2 id="mermaid-studio-title">Mermaid 架构图双向转换工作台</h2>
            <p className="mermaid-studio-subtitle">
              支持画布流程图逆向生成干净 .mmd 源码，或将 Mermaid
              代码自动分层排布为可编辑、可单步撤销的原生画布节点
            </p>
          </div>
          <button
            type="button"
            className="mermaid-studio-close"
            data-testid="mermaid-close-btn"
            aria-label="关闭 Mermaid 工作台"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="mermaid-studio-toolbar">
          <div className="mermaid-toolbar-group">
            <span className="mermaid-toolbar-label">从画布提取：</span>
            <button
              type="button"
              className={`mermaid-chip-btn${sourceTag === 'all' ? ' is-active' : ''}`}
              data-testid="mermaid-sync-all"
              onClick={() => handleSyncFromCanvas('all')}
            >
              整幅画布（{existingVisibleElements.filter((e) => e.type !== 'connector').length}）
            </button>
            <button
              type="button"
              className={`mermaid-chip-btn${sourceTag === 'selection' ? ' is-active' : ''}`}
              data-testid="mermaid-sync-selection"
              disabled={selectedIds.length === 0}
              onClick={() => handleSyncFromCanvas('selection')}
            >
              仅当前选区（{selectedIds.length}）
            </button>
          </div>

          <div className="mermaid-toolbar-group">
            <span className="mermaid-toolbar-label">示例模板：</span>
            {MERMAID_PRESETS.map((preset, idx) => (
              <button
                key={preset.label}
                type="button"
                className="mermaid-chip-btn"
                data-testid={`mermaid-preset-${idx}`}
                onClick={() => {
                  setCode(preset.code)
                  setSourceTag('custom')
                  setSuggestedTitle(preset.title)
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mermaid-studio-body">
          <div className="mermaid-editor-pane">
            <div className="mermaid-pane-header">
              <span>Mermaid 流程图源码（flowchart / graph）</span>
              <div className="mermaid-pane-actions">
                <button
                  type="button"
                  className="mermaid-chip-btn"
                  data-testid="mermaid-copy-btn"
                  onClick={handleCopyCode}
                >
                  {copied ? '已复制 ✓' : '复制代码'}
                </button>
                <button
                  type="button"
                  className="mermaid-chip-btn"
                  data-testid="mermaid-download-btn"
                  onClick={handleDownloadMmd}
                >
                  下载 .mmd
                </button>
              </div>
            </div>
            <textarea
              ref={editorRef}
              className="mermaid-code-editor"
              data-testid="mermaid-code-editor"
              aria-label="Mermaid 流程图源码"
              spellCheck={false}
              value={code}
              onChange={(event) => {
                setCode(event.target.value)
                setSourceTag('custom')
              }}
            />
          </div>

          <div className="mermaid-preview-pane">
            <div className="mermaid-pane-header">
              <span>实时拓扑排布预览</span>
              {parseResult.ok && previewBuild ? (
                <span className="mermaid-status-badge is-ok" data-testid="mermaid-preview-stats">
                  解析通过 · {previewBuild.nodeElements.length} 个节点 ·{' '}
                  {previewBuild.connectorElements.length} 条连线（{parseResult.direction}）
                </span>
              ) : (
                <span className="mermaid-status-badge is-error">语法待修正</span>
              )}
            </div>

            <div className="mermaid-preview-canvas-wrap">
              {!parseResult.ok ? (
                <div className="mermaid-error-box" data-testid="mermaid-parse-error" role="alert">
                  {parseResult.error}
                </div>
              ) : previewBuild !== null ? (
                <>
                  <svg
                    className="mermaid-preview-svg"
                    data-testid="mermaid-svg-preview"
                    viewBox={previewViewBox}
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <defs>
                      <marker
                        id="mermaid-preview-arrow-end"
                        viewBox="0 0 10 10"
                        refX="8.5"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto-start-reverse"
                      >
                        <path
                          d="M 0 1.5 L 9 5 L 0 8.5 z"
                          fill="var(--mermaid-edge-stroke, #64748b)"
                        />
                      </marker>
                    </defs>

                    {previewBuild.headerElements.map((header) => (
                      <text
                        key={header.id}
                        x={header.position.x}
                        y={header.position.y + 18}
                        fontSize={13}
                        fontWeight={700}
                        fill="currentColor"
                        opacity={0.78}
                      >
                        {header.text}
                      </text>
                    ))}

                    {previewBuild.connectorElements.map((conn) => {
                      const fromNode = previewNodeMap.get(conn.fromId)
                      const toNode = previewNodeMap.get(conn.toId)
                      if (!fromNode || !toNode) return null
                      const pts = computeConnectorPathPoints(
                        fromNode,
                        toNode,
                        conn.fromAnchor ?? 'auto',
                        conn.toAnchor ?? 'auto',
                      )
                      const pointsAttr = pts.map((p) => `${p.x},${p.y}`).join(' ')
                      const midIdx = Math.floor(pts.length / 2)
                      const pA = pts[Math.max(0, midIdx - 1)]!
                      const pB = pts[midIdx]!
                      const midX = (pA.x + pB.x) / 2
                      const midY = (pA.y + pB.y) / 2
                      return (
                        <g key={conn.id}>
                          <polyline
                            points={pointsAttr}
                            fill="none"
                            stroke="var(--mermaid-edge-stroke, #64748b)"
                            strokeWidth={1.9}
                            strokeDasharray={
                              conn.style.strokeStyle === 'dashed' ? '6 4' : undefined
                            }
                            markerStart={
                              conn.style.arrowStart ? 'url(#mermaid-preview-arrow-end)' : undefined
                            }
                            markerEnd={
                              conn.style.arrowEnd !== false
                                ? 'url(#mermaid-preview-arrow-end)'
                                : undefined
                            }
                          />
                          {conn.text ? (
                            <g transform={`translate(${midX}, ${midY})`}>
                              <rect
                                x={-Math.max(28, conn.text.length * 6.5 + 10)}
                                y={-11}
                                width={Math.max(56, conn.text.length * 13 + 20)}
                                height={22}
                                rx={6}
                                fill="#0f172a"
                                opacity={0.82}
                              />
                              <text
                                x={0}
                                y={4}
                                textAnchor="middle"
                                fontSize={12}
                                fontWeight={600}
                                fill="#f8fafc"
                              >
                                {conn.text}
                              </text>
                            </g>
                          ) : null}
                        </g>
                      )
                    })}

                    {previewBuild.nodeElements.map((shape) => {
                      const lines = shape.text.split('\n')
                      const lineHeight = 16
                      const startY =
                        shape.position.y +
                        shape.size.height / 2 -
                        ((lines.length - 1) * lineHeight) / 2 +
                        4
                      return (
                        <g key={shape.id}>
                          {renderPreviewShapePath(shape)}
                          {lines.map((line, lIdx) => (
                            <text
                              key={`${shape.id}-line-${lIdx}`}
                              x={shape.position.x + shape.size.width / 2}
                              y={startY + lIdx * lineHeight}
                              textAnchor="middle"
                              fontSize={12.5}
                              fontWeight={600}
                              fill="currentColor"
                            >
                              {line.length > 18 ? `${line.slice(0, 17)}…` : line}
                            </text>
                          ))}
                        </g>
                      )
                    })}
                  </svg>

                  {previewBuild.warnings.length > 0 ? (
                    <div className="mermaid-warnings-box" data-testid="mermaid-warnings">
                      {previewBuild.warnings.map((warn, idx) => (
                        <div key={idx}>{warn}</div>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mermaid-studio-footer">
          <div className="mermaid-target-group">
            <span className="mermaid-toolbar-label">写入方式：</span>
            <button
              type="button"
              className={`mermaid-chip-btn${target === 'append' ? ' is-active' : ''}`}
              data-testid="mermaid-target-append"
              onClick={() => setTarget('append')}
            >
              {existingVisibleElements.length > 0 ? '追加到当前画布空白区' : '写入当前画布'}
            </button>
            <button
              type="button"
              className={`mermaid-chip-btn${target === 'new-canvas' ? ' is-active' : ''}`}
              data-testid="mermaid-target-new"
              onClick={() => setTarget('new-canvas')}
            >
              新建独立画布承载
            </button>
          </div>

          <div className="mermaid-footer-actions">
            <button
              type="button"
              className="mermaid-btn-secondary"
              data-testid="mermaid-cancel-btn"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className="mermaid-btn-primary"
              data-testid="mermaid-import-btn"
              disabled={!parseResult.ok}
              onClick={handleApplyToCanvas}
            >
              {target === 'new-canvas' ? '新建画布并生成' : '生成到当前画布'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
