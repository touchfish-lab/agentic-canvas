/**
 * 流向分层排版（issue #295）：链、分叉、汇合、菱形、环、孤立点、
 * 多连通分量、画板边界与确定性。
 */

import { describe, expect, it } from 'vitest'
import type {
  CanvasElement,
  ConnectorElement,
  SceneElement,
  ShapeElement,
} from '../../../shared/element'
import {
  FLOW_LAYER_GAP,
  FLOW_NODE_GAP,
  computeConnectorAnchorUpdates,
  computeFlowLayoutUpdates,
  type FlowArrangeDirection,
  type FlowLayoutUpdate,
} from '../dagArrange'

function shape(id: string, x: number, y: number, width = 80, height = 40): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width, height },
    text: id,
    style: {},
  }
}

function connector(fromId: string, toId: string): ConnectorElement {
  return {
    id: `${fromId}-${toId}`,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 0, height: 0 },
    style: {},
  }
}

function scene(): SceneElement {
  return {
    id: 'scene-1',
    type: 'scene',
    template: 'timeline',
    spec: {},
    title: '场景',
    position: { x: 10, y: 10 },
    size: { width: 200, height: 120 },
    style: {},
  }
}

function apply(
  nodes: readonly CanvasElement[],
  updates: readonly FlowLayoutUpdate[],
): Map<string, { x: number; y: number; width: number; height: number }> {
  const positions = new Map(
    nodes
      .filter((node) => node.type !== 'connector' && node.type !== 'scene')
      .map((node) => [
        node.id,
        {
          x: node.position.x,
          y: node.position.y,
          width: node.size.width,
          height: node.size.height,
        },
      ]),
  )
  for (const update of updates) {
    const current = positions.get(update.elementId)
    if (current === undefined) continue
    positions.set(update.elementId, { ...current, ...update.patch.position })
  }
  return positions
}

function layout(
  nodes: readonly CanvasElement[],
  edges: readonly ConnectorElement[],
  direction: FlowArrangeDirection,
) {
  const updates = computeFlowLayoutUpdates(nodes, edges, direction)
  return { updates, placed: apply(nodes, updates) }
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function expectNoOverlap(
  placed: Map<string, { x: number; y: number; width: number; height: number }>,
) {
  const boxes = [...placed.values()]
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      expect(overlaps(boxes[i]!, boxes[j]!)).toBe(false)
    }
  }
}

function expectInsideBoard(
  placed: Map<string, { x: number; y: number; width: number; height: number }>,
  width = 1200,
  height = 800,
) {
  for (const box of placed.values()) {
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    expect(box.y + box.height).toBeLessThanOrEqual(height)
  }
}

describe('computeFlowLayoutUpdates 流向分层（#295）', () => {
  it('横向链：终点在起点右侧，同层间距固定，且不移动连线与场景', () => {
    const nodes = [
      shape('a', 400, 200),
      shape('b', 80, 360),
      shape('c', 220, 40),
      connector('a', 'b'),
      connector('b', 'c'),
      scene(),
    ]
    const { updates, placed } = layout(nodes, [connector('a', 'b'), connector('b', 'c')], 'LR')
    expect(placed.get('b')!.x).toBeGreaterThan(placed.get('a')!.x + placed.get('a')!.width)
    expect(placed.get('c')!.x).toBeGreaterThan(placed.get('b')!.x + placed.get('b')!.width)
    expect(placed.get('b')!.x - (placed.get('a')!.x + placed.get('a')!.width)).toBe(FLOW_LAYER_GAP)
    expect(updates.map((update) => update.elementId)).not.toContain('a-b')
    expect(updates.map((update) => update.elementId)).not.toContain('scene-1')
    expectNoOverlap(placed)
    expectInsideBoard(placed)
  })

  it('纵向链：终点在起点下方', () => {
    const nodes = [shape('a', 100, 400), shape('b', 500, 40), shape('c', 40, 200)]
    const edges = [connector('a', 'b'), connector('b', 'c')]
    const { placed } = layout(nodes, edges, 'TB')
    expect(placed.get('b')!.y).toBeGreaterThan(placed.get('a')!.y + placed.get('a')!.height)
    expect(placed.get('c')!.y).toBeGreaterThan(placed.get('b')!.y + placed.get('b')!.height)
    expect(placed.get('b')!.y - (placed.get('a')!.y + placed.get('a')!.height)).toBe(FLOW_LAYER_GAP)
  })

  it('分叉与汇合：同层元素等距，菱形终点在最后一层', () => {
    const nodes = [
      shape('a', 40, 40),
      shape('b', 300, 20),
      shape('c', 20, 300),
      shape('d', 400, 400),
    ]
    const edges = [
      connector('a', 'b'),
      connector('a', 'c'),
      connector('b', 'd'),
      connector('c', 'd'),
    ]
    const { placed } = layout(nodes, edges, 'LR')
    const b = placed.get('b')!
    const c = placed.get('c')!
    expect(b.x).toBe(c.x)
    expect(b.x).toBeGreaterThan(placed.get('a')!.x)
    expect(placed.get('d')!.x).toBeGreaterThan(b.x)
    const upper = b.y <= c.y ? b : c
    const lower = b.y <= c.y ? c : b
    expect(lower.y - (upper.y + upper.height)).toBe(FLOW_NODE_GAP)
    expectNoOverlap(placed)
  })

  it('环路给出确定性结果且不抛错', () => {
    const nodes = [shape('a', 100, 100), shape('b', 240, 180), shape('c', 80, 260)]
    const edges = [connector('a', 'b'), connector('b', 'c'), connector('c', 'a')]
    const first = computeFlowLayoutUpdates(nodes, edges, 'LR')
    const second = computeFlowLayoutUpdates(nodes, edges, 'LR')
    expect(second).toEqual(first)
    expect(first.length).toBeGreaterThan(0)
    expectNoOverlap(apply(nodes, first))
  })

  it('孤立点与另一个连通分量一起排开，且不互相重叠', () => {
    const nodes = [
      shape('a', 100, 100),
      shape('b', 260, 100),
      shape('lone', 400, 300),
      shape('p', 80, 420),
      shape('q', 200, 420),
    ]
    const edges = [connector('a', 'b'), connector('p', 'q')]
    const { placed } = layout(nodes, edges, 'LR')
    expect(placed.get('b')!.x).toBeGreaterThan(placed.get('a')!.x)
    expect(placed.get('q')!.x).toBeGreaterThan(placed.get('p')!.x)
    expect(placed.has('lone')).toBe(true)
    expectNoOverlap(placed)
    expectInsideBoard(placed)
  })

  it('同一输入多次计算结果完全一致，位置不变的元素不产生补丁', () => {
    const nodes = [shape('a', 120, 160), shape('b', 280, 160)]
    const edges = [connector('a', 'b')]
    const first = computeFlowLayoutUpdates(nodes, edges, 'LR')
    expect(computeFlowLayoutUpdates(nodes, edges, 'LR')).toEqual(first)
    const moved = nodes.map((node) => {
      const update = first.find((item) => item.elementId === node.id)
      if (update === undefined) return node
      return { ...node, position: update.patch.position }
    })
    expect(computeFlowLayoutUpdates(moved, edges, 'LR')).toEqual([])
  })

  it('靠近画板边缘时按原中心向外扩张，元素仍不重叠', () => {
    const nodes = [
      shape('a', 1000, 40, 100, 40),
      shape('b', 1080, 80, 100, 40),
      shape('c', 1100, 200, 100, 40),
    ]
    const edges = [connector('a', 'b'), connector('b', 'c')]
    const { placed } = layout(nodes, edges, 'LR')
    expectNoOverlap(placed)
    expect(placed.get('c')!.x + 100).toBeGreaterThan(1200)
    expect((placed.get('a')!.x + placed.get('c')!.x + 100) / 2).toBe(1100)
  })

  it.each(['LR', 'TB'] as const)('%s 十五步单链在安全区内折行，按原连接顺序相邻', (direction) => {
    const nodes = Array.from({ length: 15 }, (_, i) => shape(String(i), 0, 0, 220, 140))
    const edges = nodes.slice(1).map((node, i) => connector(String(i), node.id))
    const { placed } = layout(nodes, edges, direction)
    expectNoOverlap(placed)
    const xs = [...placed.values()].map((p) => p.x)
    const ys = [...placed.values()].map((p) => p.y)
    const width = Math.max(...xs) - Math.min(...xs) + 220
    const height = Math.max(...ys) - Math.min(...ys) + 140
    expect(Math.min(1000 / width, 650 / height)).toBeGreaterThanOrEqual(0.38)
    const axis = direction === 'LR' ? 'x' : 'y'
    expect(placed.get('1')![axis]).toBeGreaterThan(placed.get('0')![axis])
    for (const edge of edges) {
      const from = placed.get(edge.fromId)!
      const to = placed.get(edge.toId)!
      const dx = Math.abs(to.x - from.x) / (220 + FLOW_LAYER_GAP)
      const dy = Math.abs(to.y - from.y) / (140 + FLOW_LAYER_GAP)
      expect(dx + dy).toBe(1)
    }
    const moved = nodes.map((node) => ({ ...node, position: placed.get(node.id)! }))
    expect(computeFlowLayoutUpdates(moved, edges, direction)).toEqual([])
  })

  it.each(['LR', 'TB'] as const)('%s 长链允许负坐标并保留小数间隔，再次排版无补丁', (direction) => {
    const nodes = Array.from({ length: 32 }, (_, i) =>
      shape(String(i), -500, -710, 80.5 + (i % 2), 45.25),
    )
    const edges = nodes.slice(1).map((node, i) => connector(String(i), node.id))
    const { placed } = layout(nodes, edges, direction)
    expectNoOverlap(placed)
    const axis = direction === 'LR' ? 'x' : 'y'
    expect(placed.get('0')![axis]).toBeLessThan(-500)
    for (const edge of edges) {
      const from = placed.get(edge.fromId)!
      const to = placed.get(edge.toId)!
      const dx = Math.abs(to.x + to.width / 2 - from.x - from.width / 2)
      const dy = Math.abs(to.y + to.height / 2 - from.y - from.height / 2)
      expect([dx, dy]).toEqual(dx ? [81.5 + FLOW_LAYER_GAP, 0] : [0, 45.25 + FLOW_LAYER_GAP])
    }
    const moved = nodes.map((node) => ({ ...node, position: placed.get(node.id)! }))
    expect(computeFlowLayoutUpdates(moved, edges, direction)).toEqual([])
  })

  it('万层深链带回边不溢栈', () => {
    const nodes = Array.from({ length: 10000 }, (_, i) => shape(String(i), 0, 0))
    const edges = nodes.map((node, i) => connector(node.id, String((i + 1) % nodes.length)))
    const { placed } = layout(nodes, edges, 'LR')
    expect(placed.get('9999')!.x - placed.get('0')!.x).toBe(9999 * (80 + FLOW_LAYER_GAP))
  })

  it('computeConnectorAnchorUpdates 仅刷新过期显式锚点并同步更新投影包围盒，保留 auto 锚点', () => {
    const decision = {
      ...shape('d', 566, 1871, 242, 116),
      shapeKind: 'diamond' as const,
    }
    const target = shape('t', 693.5, 2043, 272, 46)
    const staleEdge: ConnectorElement = {
      ...connector('d', 't'),
      id: 'edge-stale',
      fromAnchor: 'right',
      toAnchor: 'left',
      position: { x: 736, y: 2563 },
      size: { width: 10, height: 10 },
    }
    const autoEdge: ConnectorElement = {
      ...connector('d', 't'),
      id: 'edge-auto',
      fromAnchor: 'auto',
      toAnchor: 'auto',
    }
    const elements = {
      d: decision,
      t: target,
      'edge-stale': staleEdge,
      'edge-auto': autoEdge,
    }
    const updates = computeConnectorAnchorUpdates(elements, new Set(['d', 't']), 'TB')
    expect(updates).toHaveLength(1)
    expect(updates[0]).toEqual({
      elementId: 'edge-stale',
      patch: {
        fromAnchor: 'bottom',
        toAnchor: 'top',
        position: { x: 687, y: 1987 },
        size: { width: 142.5, height: 56 },
      },
    })
  })
})
