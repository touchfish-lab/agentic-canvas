/**
 * 画布文档 / 当前选区逆向序列化为标准 Mermaid flowchart 代码。
 *
 * 严格遵循文案净化契约（issue #150）：
 * 使用阅读序语义节点代号 N1、N2…，绝不在生成代码或注释中暴露内部元素 ID（el-id-...）。
 */

import type {
  CanvasDocument,
  CanvasElement,
  ConnectorElement,
  ShapeElement,
} from '../../shared/element'
import type { MermaidDirection } from './parser'

export interface MermaidSerializeOptions {
  /** 仅导出选中的子图元素 ID；为空或未传时导出整幅画布 */
  readonly selectedIds?: readonly string[]
  /** 指定方向；默认 'auto' 按节点与连线主跨度自动推断 TD 或 LR */
  readonly direction?: 'TD' | 'LR' | 'auto'
}

export interface MermaidSerializeResult {
  readonly code: string
  readonly direction: MermaidDirection
  readonly nodeCount: number
  readonly edgeCount: number
  readonly scope: 'all' | 'selection'
}

function escapeMermaidText(raw: string): string {
  const normalized = raw.replace(/\r?\n/g, '<br/>').replace(/"/g, '#quot;').trim()
  return normalized.length > 0 ? normalized : '未命名节点'
}

function formatNodeDefinition(token: string, element: CanvasElement): string {
  if (element.type === 'shape') {
    const text = escapeMermaidText(element.text || shapeFallbackName(element))
    if (element.shapeKind === 'diamond') {
      return `  ${token}{"${text}"}`
    }
    if (element.shapeKind === 'circle') {
      return `  ${token}(("${text}"))`
    }
    if (element.shapeKind === 'hexagon') {
      return `  ${token}{{"${text}"}}`
    }
    const radius = typeof element.style.borderRadius === 'number' ? element.style.borderRadius : 0
    if (radius >= 100) {
      return `  ${token}(["${text}"])`
    }
    if (radius >= 14) {
      return `  ${token}("${text}")`
    }
    return `  ${token}["${text}"]`
  }

  if (element.type === 'text') {
    const cleaned = element.text.replace(/^▸\s*/, '')
    return `  ${token}("${escapeMermaidText(cleaned)}")`
  }

  if (element.type === 'image') {
    return `  ${token}["${escapeMermaidText(element.alt ?? '图片节点')}"]`
  }

  return `  ${token}["节点"]`
}

function shapeFallbackName(shape: ShapeElement): string {
  switch (shape.shapeKind) {
    case 'diamond':
      return '条件判定'
    case 'circle':
      return '圆形节点'
    case 'hexagon':
      return '规则节点'
    case 'triangle':
      return '三角节点'
    case 'star':
      return '星标节点'
    case 'rectangle':
      return '流程步骤'
  }
}

function formatConnectorEdge(
  fromToken: string,
  toToken: string,
  connector: ConnectorElement,
): string {
  const dashed = connector.style.strokeStyle === 'dashed'
  const arrowStart = connector.style.arrowStart === true
  const arrowEnd = connector.style.arrowEnd !== false
  let arrowOp = '-->'
  if (dashed) {
    if (arrowStart && arrowEnd) arrowOp = '<-.->'
    else if (arrowEnd) arrowOp = '-.->'
    else arrowOp = '-.-'
  } else {
    if (arrowStart && arrowEnd) arrowOp = '<-->'
    else if (arrowEnd) arrowOp = '-->'
    else arrowOp = '---'
  }

  const label = (connector.text ?? '').trim()
  if (label.length > 0) {
    const safeLabel = escapeMermaidText(label).replace(/\|/g, '/')
    return `  ${fromToken} ${arrowOp}|"${safeLabel}"| ${toToken}`
  }
  return `  ${fromToken} ${arrowOp} ${toToken}`
}

function inferFlowDirection(
  nodes: readonly CanvasElement[],
  connectors: readonly ConnectorElement[],
  nodeMap: ReadonlyMap<string, CanvasElement>,
): 'TD' | 'LR' {
  if (connectors.length > 0) {
    let totalDx = 0
    let totalDy = 0
    for (const conn of connectors) {
      const from = nodeMap.get(conn.fromId)
      const to = nodeMap.get(conn.toId)
      if (!from || !to) continue
      totalDx += Math.abs(
        to.position.x + to.size.width / 2 - (from.position.x + from.size.width / 2),
      )
      totalDy += Math.abs(
        to.position.y + to.size.height / 2 - (from.position.y + from.size.height / 2),
      )
    }
    return totalDx > totalDy * 1.15 ? 'LR' : 'TD'
  }

  if (nodes.length >= 2) {
    const minX = Math.min(...nodes.map((n) => n.position.x))
    const maxX = Math.max(...nodes.map((n) => n.position.x + n.size.width))
    const minY = Math.min(...nodes.map((n) => n.position.y))
    const maxY = Math.max(...nodes.map((n) => n.position.y + n.size.height))
    return maxX - minX > (maxY - minY) * 1.25 ? 'LR' : 'TD'
  }

  return 'TD'
}

export function serializeCanvasToMermaid(
  document: CanvasDocument,
  options?: MermaidSerializeOptions,
): MermaidSerializeResult {
  const allElements = Object.values(document.elements)
  const allConnectors = allElements.filter((el): el is ConnectorElement => el.type === 'connector')
  const selectedSet =
    options?.selectedIds !== undefined && options.selectedIds.length > 0
      ? new Set(options.selectedIds)
      : null

  const connectedEndpointIds = new Set<string>()
  for (const conn of allConnectors) {
    connectedEndpointIds.add(conn.fromId)
    connectedEndpointIds.add(conn.toId)
  }

  const selectedHasShape =
    selectedSet !== null &&
    allElements.some(
      (el) =>
        el.type === 'shape' &&
        (selectedSet.has(el.id) ||
          allConnectors.some(
            (conn) => selectedSet.has(conn.id) && (conn.fromId === el.id || conn.toId === el.id),
          )),
    )

  const candidateNodes = allElements.filter((el) => {
    if (el.type === 'scene' || el.type === 'connector') return false
    if (selectedSet !== null) {
      // 全选包含图形节点时，过滤掉无连线的装饰性 subgraph 分组标题文本（▸ 标题）
      if (
        selectedHasShape &&
        el.type === 'text' &&
        el.text.startsWith('▸ ') &&
        !connectedEndpointIds.has(el.id)
      ) {
        return false
      }
      // 选区模式下：包含显式选中的非连线节点，以及选中连线所引用的两端节点
      if (selectedSet.has(el.id)) return true
      return allConnectors.some(
        (conn) => selectedSet.has(conn.id) && (conn.fromId === el.id || conn.toId === el.id),
      )
    }
    if (el.type === 'shape') return true
    // 非图形文本/图片：若有连线相连，或整幅画布不存在任何 shape 时一并纳入
    if (connectedEndpointIds.has(el.id)) return true
    const hasAnyShape = allElements.some((candidate) => candidate.type === 'shape')
    return !hasAnyShape && (el.type !== 'text' || !el.text.startsWith('▸ '))
  })

  const scope: 'all' | 'selection' = selectedSet !== null ? 'selection' : 'all'

  if (candidateNodes.length === 0) {
    const titleComment = document.title ? `%% ${document.title}\n` : ''
    return {
      code: `${titleComment}flowchart TD\n  %% 当前画布暂无可导出的流程节点`,
      direction: 'TD',
      nodeCount: 0,
      edgeCount: 0,
      scope,
    }
  }

  const nodeMap = new Map(candidateNodes.map((n) => [n.id, n]))
  const activeConnectors = allConnectors.filter(
    (conn) => nodeMap.has(conn.fromId) && nodeMap.has(conn.toId),
  )

  const resolvedDirection =
    options?.direction === undefined || options.direction === 'auto'
      ? inferFlowDirection(candidateNodes, activeConnectors, nodeMap)
      : options.direction

  // 按主轴阅读顺序稳定排序并分配 N1, N2... 语义代号
  const sortedNodes = [...candidateNodes].sort((a, b) => {
    if (resolvedDirection === 'LR') {
      if (Math.abs(a.position.x - b.position.x) > 24) return a.position.x - b.position.x
      return a.position.y - b.position.y
    }
    if (Math.abs(a.position.y - b.position.y) > 24) return a.position.y - b.position.y
    return a.position.x - b.position.x
  })

  const tokenById = new Map<string, string>()
  sortedNodes.forEach((node, index) => {
    tokenById.set(node.id, `N${index + 1}`)
  })

  const lines: string[] = []
  if (document.title && document.title.trim().length > 0) {
    lines.push(`%% 画布：${document.title.trim()}`)
  }
  lines.push(`flowchart ${resolvedDirection}`)
  for (const node of sortedNodes) {
    lines.push(formatNodeDefinition(tokenById.get(node.id)!, node))
  }
  if (activeConnectors.length > 0) {
    lines.push('')
    for (const conn of activeConnectors) {
      const fromToken = tokenById.get(conn.fromId)
      const toToken = tokenById.get(conn.toId)
      if (!fromToken || !toToken) continue
      lines.push(formatConnectorEdge(fromToken, toToken, conn))
    }
  }

  return {
    code: lines.join('\n'),
    direction: resolvedDirection,
    nodeCount: sortedNodes.length,
    edgeCount: activeConnectors.length,
    scope,
  }
}
