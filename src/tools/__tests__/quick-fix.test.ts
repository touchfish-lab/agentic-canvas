import { describe, expect, it } from 'vitest'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
  type ShapeElement,
} from '../../shared/element'
import { clearableEmptyShapeIds, resolveOverlaps } from '../insights/quick-fix'
import { inspectCanvasDocument } from '../insights/rule-engine'

function shape(id: string, x: number, y: number, width = 160, height = 76): ShapeElement {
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

function doc(...elements: CanvasElement[]): CanvasDocument {
  return {
    ...createEmptyCanvasDocument(),
    elements: Object.fromEntries(elements.map((element) => [element.id, element])),
  }
}

function apply(
  document: CanvasDocument,
  moves: readonly { elementId: string; position: { x: number; y: number } }[],
): CanvasDocument {
  const elements = { ...document.elements }
  for (const move of moves) {
    const element = elements[move.elementId]!
    elements[move.elementId] = { ...element, position: move.position } as CanvasElement
  }
  return { ...document, elements }
}

function boxesOverlap(a: CanvasElement, b: CanvasElement): boolean {
  return (
    a.position.x < b.position.x + b.size.width &&
    b.position.x < a.position.x + a.size.width &&
    a.position.y < b.position.y + b.size.height &&
    b.position.y < a.position.y + a.size.height
  )
}

function expectNoOverlap(document: CanvasDocument) {
  const nodes = Object.values(document.elements).filter((element) => element.type !== 'connector')
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      expect(boxesOverlap(nodes[i]!, nodes[j]!), `${nodes[i]!.id} × ${nodes[j]!.id}`).toBe(false)
    }
  }
}

describe('resolveOverlaps 本地一键错开（#293）', () => {
  it('无标记元素时返回失败原因，不产出位移', () => {
    const result = resolveOverlaps(doc(shape('a', 100, 100)), [])
    expect(result.ok).toBe(false)
  })

  it('两两重叠：只移动阅读序靠后的元素，修复后零重叠且体检不再报重叠', () => {
    const document = doc(shape('risk', 420, 455, 180, 76), shape('manual', 475, 482, 180, 76))
    const result = resolveOverlaps(document, ['risk', 'manual'])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.moves.map((move) => move.elementId)).toEqual(['manual'])
    const fixed = apply(document, result.moves)
    expectNoOverlap(fixed)
    const report = inspectCanvasDocument(fixed, { categories: ['overlapping-elements'] })
    expect(report.findings).toHaveLength(0)
  })

  it('链式三元素重叠也全部错开，且不移动未被标记的元素', () => {
    const document = doc(
      shape('a', 300, 300),
      shape('b', 320, 310),
      shape('c', 340, 320),
      shape('fixed', 520, 300),
    )
    const result = resolveOverlaps(document, ['a', 'b', 'c'])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.moves.some((move) => move.elementId === 'fixed')).toBe(false)
    expectNoOverlap(apply(document, result.moves))
  })

  it('结果不出界：位移后的元素仍在画板内', () => {
    const document = doc(shape('a', 1030, 715), shape('b', 1040, 720))
    const result = resolveOverlaps(document, ['a', 'b'], { canvasWidth: 1200, canvasHeight: 800 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    for (const move of result.moves) {
      expect(move.position.x).toBeGreaterThanOrEqual(0)
      expect(move.position.y).toBeGreaterThanOrEqual(0)
      expect(move.position.x + 160).toBeLessThanOrEqual(1200)
      expect(move.position.y + 76).toBeLessThanOrEqual(800)
    }
  })

  it('画板被占满时整体放弃并给出原因，不做半成品修复', () => {
    const blocker = shape('blocker', 0, 0, 1200, 800)
    const document = doc(blocker, shape('a', 100, 100), shape('b', 110, 110))
    const result = resolveOverlaps(document, ['a', 'b'], { canvasWidth: 1200, canvasHeight: 800 })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('空间不足')
  })

  it('同一输入多次计算结果完全一致', () => {
    const document = doc(shape('a', 300, 300), shape('b', 320, 310), shape('c', 340, 320))
    const first = resolveOverlaps(document, ['c', 'a', 'b'])
    const second = resolveOverlaps(document, ['b', 'c', 'a'])
    expect(second).toEqual(first)
  })

  it.each([
    { label: '普通场景', ids: ['target'] },
    { label: '场景也在标记列表中', ids: ['scene-1', 'target'] },
  ])('$label：场景框固定，唯一空位必须留出 16px 间距', ({ ids }) => {
    const scene: CanvasElement = {
      id: 'scene-1',
      type: 'scene',
      template: 'timeline',
      spec: {},
      title: '时间线',
      position: { x: 0, y: 0 },
      size: { width: 200, height: 100 },
      style: {},
    }
    const document = doc(scene, shape('target', 100, 0, 80, 100))
    const board = { canvasWidth: 296, canvasHeight: 100 }
    expect(resolveOverlaps(document, ids, board)).toEqual({
      ok: true,
      moves: [{ elementId: 'target', position: { x: 216, y: 0 } }],
    })
    // 少一像素就不能安全放置。若漏掉场景障碍，原位会被误判为可用。
    expect(resolveOverlaps(document, ids, { ...board, canvasWidth: 295 }).ok).toBe(false)
  })
})

it('提交位置与校验位置一致，保留小数障碍旁的 16px 间距', () => {
  const result = resolveOverlaps(doc(shape('a', 0, 0, 90.25, 200), shape('b', 0, 0, 80, 200)), [
    'b',
  ])
  expect(result).toEqual({ ok: true, moves: [{ elementId: 'b', position: { x: 106.25, y: 0 } }] })
})
it('障碍交错时可用远处的角落，无需扫描整张画布的像素', () => {
  const document = doc(
    shape('a', 0, 0, 950, 800),
    shape('b', 0, 0, 1200, 650),
    shape('target', 100, 100, 100, 80),
  )
  const result = resolveOverlaps(document, ['target'])
  expect(result).toEqual({
    ok: true,
    moves: [{ elementId: 'target', position: { x: 966, y: 666 } }],
  })
})

it('只允许清理仍存在且未归入场景的空白自由图形', () => {
  const blank = { ...shape('blank', 0, 0), text: '' }
  const drawing = doc(
    blank,
    { ...blank, id: 'spaces', text: ' 　' },
    { ...blank, id: 'edited', text: '已填写' },
    { ...blank, id: 'child', sceneId: 'frame' },
    { ...blank, type: 'text', id: 'text' },
    { ...blank, type: 'scene', id: 'frame', template: 'timeline', title: '场景', spec: {} },
    { ...blank, type: 'connector', id: 'line', fromId: 'blank', toId: 'edited' },
  )
  expect(clearableEmptyShapeIds(drawing, [...Object.keys(drawing.elements), 'deleted'])).toEqual([
    'blank',
    'spaces',
  ])
})
