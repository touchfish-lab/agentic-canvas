import type { CanvasElement, ConnectorElement } from '../../shared/element'

type Link = Pick<ConnectorElement, 'fromId' | 'toId'> &
  Partial<Pick<ConnectorElement, 'style' | 'fromAnchor' | 'toAnchor'>>

/** 仅用于单向依赖分析。旧文档默认终点箭头，无向和双向连线仍保留在原图中。 */
export function directedConnector<T extends Link>(link: T) {
  const { arrowStart = false, arrowEnd = true } = link.style ?? {}
  if (Boolean(arrowStart) === Boolean(arrowEnd)) return
  if (!arrowStart) return link
  // 同步交换锚点和箭头，避免二次读取时方向再次翻转。原始文档不变。
  return {
    ...link,
    fromId: link.toId,
    toId: link.fromId,
    fromAnchor: link.toAnchor,
    toAnchor: link.fromAnchor,
    style: { ...link.style, arrowStart: false, arrowEnd: true },
  }
}

export function directedConnectors(elements: readonly CanvasElement[]) {
  const edges: ConnectorElement[] = []
  for (const element of elements) {
    if (element.type !== 'connector') continue
    const edge = directedConnector(element)
    if (edge) edges.push(edge)
  }
  return edges
}

export function connectorLabel(
  el: ConnectorElement,
  name: (id: string) => string,
  parentChild = false,
): string {
  const link = directedConnector(el)
  const { fromId, toId } = link ?? el
  const symbol = link ? ' → ' : el.style.arrowStart ? ' ↔ ' : parentChild ? ' → ' : ' — '
  return name(fromId) + symbol + name(toId)
}
