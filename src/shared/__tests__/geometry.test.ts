import { describe, expect, it } from 'vitest'
import type { CanvasElement, ShapeElement, TextElement } from '../element'
import {
  boundingBoxesOverlap,
  boundingBoxCenter,
  boundaryShapeOfShapeKind,
  computeAnchorPoint,
  computeBoundingBox,
  computeConnectorEndpoints,
  computeConnectorPathPoints,
  computeElementBoundingBox,
  distanceBetweenPoints,
  findNearestElement,
  intersectBoundingBox,
} from '../geometry'

/** 构造矩形图形元素 */
function rect(id: string, x: number, y: number, w: number, h: number): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: w, height: h },
    text: '',
    style: {},
  }
}

/** 构造椭圆图形元素 */
function ellipse(id: string, x: number, y: number, w: number, h: number): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'circle',
    position: { x, y },
    size: { width: w, height: h },
    text: '',
    style: {},
  }
}

/** 构造菱形图形元素 */
function diamond(id: string, x: number, y: number, w: number, h: number): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'diamond',
    position: { x, y },
    size: { width: w, height: h },
    text: '',
    style: {},
  }
}

/** 构造文本元素 */
function text(id: string, x: number, y: number, w: number, h: number): TextElement {
  return {
    id,
    type: 'text',
    position: { x, y },
    size: { width: w, height: h },
    text: '文本',
    style: {},
  }
}

describe('包围盒基础计算 (A7)', () => {
  it('computeBoundingBox 与 computeElementBoundingBox 输出左上角坐标与宽高', () => {
    const bbox = computeBoundingBox({ x: 10, y: 20 }, { width: 100, height: 50 })
    expect(bbox).toEqual({ x: 10, y: 20, width: 100, height: 50 })

    const element = rect('r1', 10, 20, 100, 50)
    expect(computeElementBoundingBox(element)).toEqual(bbox)
  })

  it('boundingBoxCenter 返回包围盒中心', () => {
    expect(boundingBoxCenter({ x: 10, y: 20, width: 100, height: 50 })).toEqual({
      x: 60,
      y: 45,
    })
  })

  it('distanceBetweenPoints 计算两点欧氏距离', () => {
    expect(distanceBetweenPoints({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
    expect(distanceBetweenPoints({ x: 5, y: 5 }, { x: 5, y: 5 })).toBe(0)
  })
})

describe('重叠判定与最近邻 (A7)', () => {
  it('boundingBoxesOverlap 区分重叠、分离与容差内相接', () => {
    const a = { x: 0, y: 0, width: 100, height: 100 }
    const overlapping = { x: 50, y: 50, width: 100, height: 100 }
    const separated = { x: 150, y: 0, width: 50, height: 50 }
    const touching = { x: 100, y: 0, width: 50, height: 50 }

    expect(boundingBoxesOverlap(a, overlapping)).toBe(true)
    expect(boundingBoxesOverlap(a, separated)).toBe(false)
    // 边缘恰好相接默认判为不重叠, 容差内判为重叠
    expect(boundingBoxesOverlap(a, touching)).toBe(false)
    expect(boundingBoxesOverlap(a, touching, 1)).toBe(true)
    // 审查整改 5.3: 语义定为严格小于 —— 间距恰好等于容差不判重叠, 略大于容差即判重叠
    expect(boundingBoxesOverlap(a, separated, 50)).toBe(false)
    expect(boundingBoxesOverlap(a, separated, 50.001)).toBe(true)
  })

  it('findNearestElement 返回包围盒中心最近的元素, 空列表返回 null', () => {
    const elements: CanvasElement[] = [
      rect('far', 500, 500, 40, 40),
      rect('near', 100, 100, 40, 40),
    ]
    const nearest = findNearestElement({ x: 110, y: 110 }, elements)
    expect(nearest?.element.id).toBe('near')

    expect(findNearestElement({ x: 0, y: 0 }, [])).toBeNull()
  })
})

describe('中心连线与包围盒求交 (任务 6.2, 方案 b)', () => {
  // 中心 (150, 100), hw = 50, hh = 25 的包围盒
  const bbox = { x: 100, y: 75, width: 100, height: 50 }
  const center = { x: 150, y: 100 }

  it('矩形边界: 四个正交方向的交点均落在对应边上', () => {
    expect(intersectBoundingBox(center, { x: 300, y: 100 }, bbox, 'rectangle')).toEqual({
      x: 200,
      y: 100,
    })
    expect(intersectBoundingBox(center, { x: 0, y: 100 }, bbox, 'rectangle')).toEqual({
      x: 100,
      y: 100,
    })
    expect(intersectBoundingBox(center, { x: 150, y: 0 }, bbox, 'rectangle')).toEqual({
      x: 150,
      y: 75,
    })
    expect(intersectBoundingBox(center, { x: 150, y: 200 }, bbox, 'rectangle')).toEqual({
      x: 150,
      y: 125,
    })
  })

  it('矩形边界: 斜方向交点满足边界方程且不穿入包围盒', () => {
    const hit = intersectBoundingBox(center, { x: 200, y: 125 }, bbox, 'rectangle')
    // 方向 (50, 25), t = min(50/50, 25/25) = 1, 交点即目标方向上的角点
    expect(hit.x).toBeCloseTo(200)
    expect(hit.y).toBeCloseTo(125)

    const steep = intersectBoundingBox(center, { x: 170, y: 300 }, bbox, 'rectangle')
    // 方向 (20, 200), t 受 y 分量约束 = 25/200 = 0.125
    expect(steep.x).toBeCloseTo(152.5)
    expect(steep.y).toBeCloseTo(125)
  })

  it('椭圆边界: 轴向与斜向交点满足椭圆方程', () => {
    // 轴向: 右端点 (200, 100), 下端点 (150, 125)
    expect(intersectBoundingBox(center, { x: 300, y: 100 }, bbox, 'ellipse')).toEqual({
      x: 200,
      y: 100,
    })
    expect(intersectBoundingBox(center, { x: 150, y: 200 }, bbox, 'ellipse')).toEqual({
      x: 150,
      y: 125,
    })

    // 斜向 45 度: dx = dy, hw = 50, hh = 25
    const hit = intersectBoundingBox(center, { x: 200, y: 150 }, bbox, 'ellipse')
    const ux = (hit.x - center.x) / 50
    const uy = (hit.y - center.y) / 25
    expect(ux * ux + uy * uy).toBeCloseTo(1)
    expect(hit.x).toBeGreaterThan(center.x)
    expect(hit.y).toBeGreaterThan(center.y)
  })

  it('菱形边界: 轴向交于顶点, 斜向交点满足 |dx|/hw + |dy|/hh = 1', () => {
    expect(intersectBoundingBox(center, { x: 300, y: 100 }, bbox, 'diamond')).toEqual({
      x: 200,
      y: 100,
    })
    expect(intersectBoundingBox(center, { x: 150, y: 200 }, bbox, 'diamond')).toEqual({
      x: 150,
      y: 125,
    })

    const hit = intersectBoundingBox(center, { x: 200, y: 150 }, bbox, 'diamond')
    expect(Math.abs(hit.x - center.x) / 50 + Math.abs(hit.y - center.y) / 25).toBeCloseTo(1)
  })

  it('退化情形: 中心重合或包围盒宽高为 0 时返回起点本身', () => {
    expect(intersectBoundingBox(center, center, bbox, 'rectangle')).toEqual(center)
    expect(
      intersectBoundingBox(
        center,
        { x: 300, y: 100 },
        { x: 150, y: 100, width: 0, height: 0 },
        'rectangle',
      ),
    ).toEqual(center)
  })

  it('boundaryShapeOfShapeKind 映射: circle -> ellipse, diamond -> diamond, 其余 -> rectangle', () => {
    expect(boundaryShapeOfShapeKind('circle')).toBe('ellipse')
    expect(boundaryShapeOfShapeKind('diamond')).toBe('diamond')
    expect(boundaryShapeOfShapeKind('rectangle')).toBe('rectangle')
    expect(boundaryShapeOfShapeKind('triangle')).toBe('rectangle')
  })
})

describe('锚点与 connector 端点计算 (任务 6.2)', () => {
  it('固定锚点返回对应边中点, center 返回中心', () => {
    const element = rect('r1', 100, 50, 100, 50)
    expect(computeAnchorPoint(element, 'top', { x: 400, y: 0 })).toEqual({ x: 150, y: 50 })
    expect(computeAnchorPoint(element, 'right', { x: 400, y: 0 })).toEqual({ x: 200, y: 75 })
    expect(computeAnchorPoint(element, 'bottom', { x: 400, y: 0 })).toEqual({ x: 150, y: 100 })
    expect(computeAnchorPoint(element, 'left', { x: 400, y: 0 })).toEqual({ x: 100, y: 75 })
    expect(computeAnchorPoint(element, 'center', { x: 400, y: 0 })).toEqual({ x: 150, y: 75 })
  })

  it('auto 锚点: 并排两矩形的端点落在相接的边上且不穿入包围盒', () => {
    const left = rect('left', 0, 0, 100, 60)
    const right = rect('right', 300, 0, 100, 60)
    const endpoints = computeConnectorEndpoints(left, right)

    expect(endpoints.from).toEqual({ x: 100, y: 30 })
    expect(endpoints.to).toEqual({ x: 300, y: 30 })
  })

  it('元素移动后端点自动跟随重算, 无需修改 connector 数据', () => {
    const from = rect('from', 0, 0, 100, 60)
    const to = rect('to', 300, 0, 100, 60)
    const before = computeConnectorEndpoints(from, to)

    // 模拟 to 元素向右下移动 120/80, 端点沿新中心连线重算
    const movedTo = rect('to', 420, 80, 100, 60)
    const after = computeConnectorEndpoints(from, movedTo)

    // 起点仍从 from 右缘出发, 纵向朝新中心下移
    expect(after.from.x).toBeCloseTo(100)
    expect(after.from.y).toBeGreaterThan(before.from.y)
    // 终点落在移动后 to 的左缘上
    expect(after.to.x).toBeCloseTo(420)
    expect(after.to.y).toBeCloseTo(100.4762, 3)
  })

  it('auto 锚点按元素种类选择求交边界: 椭圆与菱形', () => {
    // 水平连线: 椭圆右端交于 (200, 100)
    const ellipseEl = ellipse('e1', 100, 75, 100, 50)
    const endpoints = computeConnectorEndpoints(ellipseEl, rect('r', 400, 75, 100, 50))
    expect(endpoints.from).toEqual({ x: 200, y: 100 })

    // 垂直连线: 菱形下端交于底顶点 (150, 125)
    const diamondEl = diamond('d1', 100, 75, 100, 50)
    const vertical = computeConnectorEndpoints(diamondEl, rect('r2', 100, 400, 100, 60))
    expect(vertical.from).toEqual({ x: 150, y: 125 })
  })

  it('文本元素 auto 锚点按矩形边界求交', () => {
    const label = text('t1', 0, 10, 120, 40)
    const target = rect('r', 300, 0, 100, 60)
    expect(computeConnectorEndpoints(label, target).from).toEqual({ x: 120, y: 30 })
  })

  it('显式指定锚点覆盖 auto 行为', () => {
    const left = rect('left', 0, 0, 100, 60)
    const right = rect('right', 300, 0, 100, 60)
    const endpoints = computeConnectorEndpoints(left, right, 'top', 'center')
    expect(endpoints.from).toEqual({ x: 50, y: 0 })
    expect(endpoints.to).toEqual({ x: 350, y: 30 })
  })
})

describe('connector 正交折线(画布连接)', () => {
  const from = {
    id: 'a',
    type: 'shape' as const,
    shapeKind: 'rectangle' as const,
    position: { x: 100, y: 100 },
    size: { width: 100, height: 60 },
    text: '',
    style: {},
  }
  const to = {
    id: 'b',
    type: 'shape' as const,
    shapeKind: 'rectangle' as const,
    position: { x: 400, y: 100 },
    size: { width: 100, height: 60 },
    text: '',
    style: {},
  }

  it('左右连接使用水平/垂直折线, 端点在锚点上', () => {
    const points = computeConnectorPathPoints(from, to, 'right', 'left')
    expect(points[0]).toEqual({ x: 200, y: 130 })
    expect(points.at(-1)).toEqual({ x: 400, y: 130 })
    for (let index = 1; index < points.length; index += 1) {
      const prev = points[index - 1]!
      const current = points[index]!
      expect(prev.x === current.x || prev.y === current.y).toBe(true)
    }
  })

  it('auto 锚点会按相对位置选择出口并保持正交', () => {
    const points = computeConnectorPathPoints(from, to)
    expect(points[0]?.x).toBeGreaterThanOrEqual(200)
    expect(points.at(-1)?.x).toBeLessThanOrEqual(400)
    for (let index = 1; index < points.length; index += 1) {
      const prev = points[index - 1]!
      const current = points[index]!
      expect(prev.x === current.x || prev.y === current.y).toBe(true)
    }
  })
})

describe('connector 近邻不穿越(评审 B1)', () => {
  it('间距小于 CONNECTOR_GAP 时路径仍落在两 bbox 的走廊内', () => {
    const a = {
      id: 'a-near',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 182.4, y: 42.6 },
      size: { width: 143.5, height: 117.8 },
      text: '',
      style: {},
    }
    const b = {
      id: 'b-near',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 328.8, y: 20.1 },
      size: { width: 177.7, height: 133.8 },
      text: '',
      style: {},
    }
    const points = computeConnectorPathPoints(a, b)
    const inside = (point: { x: number; y: number }, box: typeof a) =>
      point.x > box.position.x + 0.01 &&
      point.x < box.position.x + box.size.width - 0.01 &&
      point.y > box.position.y + 0.01 &&
      point.y < box.position.y + box.size.height - 0.01
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1]!
      const end = points[index]!
      for (let step = 0; step <= 20; step += 1) {
        const ratio = step / 20
        const sample = {
          x: start.x + (end.x - start.x) * ratio,
          y: start.y + (end.y - start.y) * ratio,
        }
        expect(inside(sample, a)).toBe(false)
        expect(inside(sample, b)).toBe(false)
      }
    }
  })
})

describe('connector mixed 方向避让(评审 B1)', () => {
  it('水平出口接垂直入口时不会横穿目标 bbox', () => {
    const a = {
      id: 'mixed-a',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 0, y: 100 },
      size: { width: 100, height: 50 },
      text: '',
      style: {},
    }
    const b = {
      id: 'mixed-b',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 300, y: 0 },
      size: { width: 100, height: 200 },
      text: '',
      style: {},
    }
    const points = computeConnectorPathPoints(a, b)
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1]!
      const end = points[index]!
      for (let step = 0; step <= 20; step += 1) {
        const ratio = step / 20
        const point = {
          x: start.x + (end.x - start.x) * ratio,
          y: start.y + (end.y - start.y) * ratio,
        }
        const insideB = point.x > 300.01 && point.x < 399.99 && point.y > 0.01 && point.y < 199.99
        expect(insideB).toBe(false)
      }
    }
  })
})

describe('connector 近邻/重叠回归(评审 B1 指定用例)', () => {
  it('gap≈30 时不额外绕路', () => {
    const a = {
      id: 'a-gap30',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 0, y: 0 },
      size: { width: 100, height: 50 },
      text: '',
      style: {},
    }
    const b = {
      id: 'b-gap30',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 130, y: 0 },
      size: { width: 100, height: 50 },
      text: '',
      style: {},
    }
    const points = computeConnectorPathPoints(a, b)
    expect(points.length).toBeLessThanOrEqual(5)
    expect(points.every((point) => point.x >= 100 && point.x <= 130)).toBe(true)
    expect(points.every((point) => point.y >= 20 && point.y <= 30)).toBe(true)
  })

  it('两端 bbox 重叠时不抛错, 保持正交(规格已知边界)', () => {
    const a = {
      id: 'a-overlap',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 100, y: 100 },
      size: { width: 150, height: 100 },
      text: '',
      style: {},
    }
    const b = {
      id: 'b-overlap',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 200, y: 150 },
      size: { width: 150, height: 100 },
      text: '',
      style: {},
    }
    const points = computeConnectorPathPoints(a, b)
    expect(points.length).toBeGreaterThanOrEqual(2)
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1]!
      const end = points[index]!
      expect(start.x === end.x || start.y === end.y).toBe(true)
    }
  })
})
