/**
 * 新建元素落点纯函数测试(#145):
 * - 视口中心经 pan / scale 反算为画板坐标, 25% ~ 250% 缩放与任意平移下落点居中
 * - 视口中心落在画板之外时夹取到画板内并给出视图揭示平移量
 * - 连续 6 次取点互不重叠(占位累加与链式选中两种方式)
 * - 有选中元素时贴其下方, 下方不可用时改放右侧, 不遮挡选中元素
 * - 点击位置夹取在画板内; 无布局时回退画板中心
 */

import { describe, expect, it } from 'vitest'
import {
  buildSpawnViewport,
  clampSpawnOrigin,
  collectSpawnObstacles,
  resolveElementSpawn,
  resolveSpawnAnchor,
  type SpawnViewport,
} from '../elementSpawn'
import type { CanvasElement, Point, Size } from '../../shared/element'
import type { BoundingBox } from '../../shared/geometry'

const CANVAS: Size = { width: 1200, height: 800 }
const TEXT: Size = { width: 200, height: 60 }
const SHAPE: Size = { width: 140, height: 80 }

/** 1440×900 视口下工作台舞台的近似布局: 画板水平居中、顶部对齐 */
const STAGE = { x: 280, y: 56, width: 860, height: 754 }
const STAGE_PADDING = { top: 62, bottom: 84 }
const CANVAS_LAYOUT_ORIGIN: Point = { x: 110, y: 122 }
const TOP_CENTER_ORIGIN: Point = { x: 600, y: 0 }

function buildViewport(pan: Point = { x: 0, y: 0 }, scale = 1): SpawnViewport {
  const viewport = buildSpawnViewport({
    stageRect: STAGE,
    paddingTop: STAGE_PADDING.top,
    paddingBottom: STAGE_PADDING.bottom,
    canvasOrigin: CANVAS_LAYOUT_ORIGIN,
    transformOrigin: TOP_CENTER_ORIGIN,
    pan,
    scale,
  })
  if (viewport === null) throw new Error('舞台有尺寸时视口投影不应为空')
  return viewport
}

/** 恰好铺满画板的视口: 可视区域即整张画板, 便于单独断言级联与锚定规则 */
function buildCanvasCoveringViewport(): SpawnViewport {
  const viewport = buildSpawnViewport({
    stageRect: { x: 0, y: 0, width: CANVAS.width, height: CANVAS.height },
    paddingTop: 0,
    paddingBottom: 0,
    canvasOrigin: { x: 0, y: 0 },
    transformOrigin: { x: 0, y: 0 },
    pan: { x: 0, y: 0 },
    scale: 1,
  })
  if (viewport === null) throw new Error('视口投影不应为空')
  return viewport
}

function boxOf(position: Point, size: Size): BoundingBox {
  return { x: position.x, y: position.y, width: size.width, height: size.height }
}

function centerOf(box: BoundingBox): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

function boxesIntersect(left: BoundingBox, right: BoundingBox): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  )
}

function expectInsideCanvas(box: BoundingBox): void {
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(CANVAS.width)
  expect(box.y + box.height).toBeLessThanOrEqual(CANVAS.height)
}

/** 把画板坐标下的包围盒换算回页面坐标(与被测函数使用同一套映射公式) */
function toScreen(viewport: SpawnViewport, point: Point): Point {
  return {
    x: viewport.origin.x + viewport.scale * point.x,
    y: viewport.origin.y + viewport.scale * point.y,
  }
}

function expectCenteredOnVisibleArea(viewport: SpawnViewport, position: Point, size: Size): void {
  const topLeft = toScreen(viewport, position)
  const bottomRight = toScreen(viewport, {
    x: position.x + size.width,
    y: position.y + size.height,
  })
  const visibleCenter = centerOf(viewport.visible)
  // 落点取整到整画板单位(屏幕误差不超过半个画板单位), 视图平移量取整到整像素(误差不超过半像素)
  const tolerance = viewport.scale * 0.5 + 0.5
  expect(Math.abs((topLeft.x + bottomRight.x) / 2 - visibleCenter.x)).toBeLessThanOrEqual(tolerance)
  expect(Math.abs((topLeft.y + bottomRight.y) / 2 - visibleCenter.y)).toBeLessThanOrEqual(tolerance)
}

describe('视口投影折算', () => {
  it('pan=0、scale=1 时可视区域中心反算为画板 (600, 300), 落点以该点居中', () => {
    const result = resolveElementSpawn({
      viewport: buildViewport(),
      canvasSize: CANVAS,
      size: SHAPE,
    })

    // 舞台内容区中心 y = 56 + 62 + 608 / 2 = 422, 画板顶部对齐在 122, 故对应画板 y = 300
    expect(result.position).toEqual({ x: 530, y: 260 })
    expect(result.panDelta).toEqual({ x: 0, y: 0 })
  })

  it('pan 与 scale 按画板顶部中点为原点折算, 平移量直接叠加到页面坐标', () => {
    const viewport = buildViewport({ x: 100, y: 200 }, 0.5)
    // origin = 画板原点 + 变换原点 + pan - scale * 变换原点
    expect(viewport.origin).toEqual({ x: 110 + 600 + 100 - 300, y: 122 + 200 })
    expect(viewport.visible).toEqual({ x: 280, y: 118, width: 860, height: 608 })
    expect(viewport.scale).toBe(0.5)
  })

  it('舞台无尺寸或缩放非正时返回 null, 非法内边距按 0 处理', () => {
    const base = {
      paddingTop: 0,
      paddingBottom: 0,
      canvasOrigin: CANVAS_LAYOUT_ORIGIN,
      transformOrigin: TOP_CENTER_ORIGIN,
      pan: { x: 0, y: 0 },
      scale: 1,
    }
    expect(
      buildSpawnViewport({ ...base, stageRect: { x: 0, y: 0, width: 0, height: 0 } }),
    ).toBeNull()
    expect(buildSpawnViewport({ ...base, stageRect: STAGE, scale: 0 })).toBeNull()
    expect(buildSpawnViewport({ ...base, stageRect: STAGE, scale: Number.NaN })).toBeNull()

    const nanPadding = buildSpawnViewport({
      ...base,
      stageRect: STAGE,
      paddingTop: Number.NaN,
      paddingBottom: -20,
    })
    expect(nanPadding?.visible).toEqual({ x: 280, y: 56, width: 860, height: 754 })

    const overflowingPadding = buildSpawnViewport({
      ...base,
      stageRect: { x: 0, y: 0, width: 300, height: 40 },
      paddingTop: 62,
      paddingBottom: 84,
    })
    expect(overflowingPadding?.visible).toEqual({ x: 0, y: 0, width: 300, height: 40 })
  })
})

describe('视口中心反算与 25% ~ 250% 缩放', () => {
  const scales = [0.25, 0.4, 0.65, 1, 1.6, 2.5]
  const pans: readonly Point[] = [
    { x: 0, y: 0 },
    { x: 120, y: -80 },
    { x: -300, y: 220 },
    { x: 800, y: 600 },
    { x: -800, y: -600 },
  ]

  it.each(scales)('缩放 %s 下任意平移后的落点都在画板内, 且应用平移量后居中可见', (scale) => {
    for (const pan of pans) {
      for (const size of [TEXT, SHAPE]) {
        const viewport = buildViewport(pan, scale)
        const result = resolveElementSpawn({ viewport, canvasSize: CANVAS, size })
        const box = boxOf(result.position, size)

        expectInsideCanvas(box)

        // 应用揭示平移量后, 新元素恰好在可视区域中心
        const settled = buildViewport(
          { x: pan.x + result.panDelta.x, y: pan.y + result.panDelta.y },
          scale,
        )
        expectCenteredOnVisibleArea(settled, result.position, size)

        const topLeft = toScreen(settled, result.position)
        const bottomRight = toScreen(settled, {
          x: result.position.x + size.width,
          y: result.position.y + size.height,
        })
        expect(topLeft.x).toBeGreaterThanOrEqual(settled.visible.x - 0.5)
        expect(topLeft.y).toBeGreaterThanOrEqual(settled.visible.y - 0.5)
        expect(bottomRight.x).toBeLessThanOrEqual(settled.visible.x + settled.visible.width + 0.5)
        expect(bottomRight.y).toBeLessThanOrEqual(settled.visible.y + settled.visible.height + 0.5)
      }
    }
  })

  it.each(scales)('缩放 %s 下视口中心在画板内时视图保持不动', (scale) => {
    // 把画板中心 (600, 400) 平移到可视区域中心: 122 + pan.y + 400 * scale = 422
    const pan = { x: 0, y: 300 - 400 * scale }
    const viewport = buildViewport(pan, scale)
    const result = resolveElementSpawn({ viewport, canvasSize: CANVAS, size: SHAPE })

    expect(result.panDelta).toEqual({ x: 0, y: 0 })
    expectCenteredOnVisibleArea(viewport, result.position, SHAPE)
    expectInsideCanvas(boxOf(result.position, SHAPE))
  })

  it('25% 与 250% 两端: 文本与图形都以视口中心居中且夹取在画板内', () => {
    for (const size of [TEXT, SHAPE]) {
      const quarterPan = { x: 0, y: 300 - 400 * 0.25 }
      const quarter = resolveElementSpawn({
        viewport: buildViewport(quarterPan, 0.25),
        canvasSize: CANVAS,
        size,
      })
      expect(quarter.panDelta).toEqual({ x: 0, y: 0 })
      expectCenteredOnVisibleArea(buildViewport(quarterPan, 0.25), quarter.position, size)
      expectInsideCanvas(boxOf(quarter.position, size))

      const maxPan = { x: -40, y: 300 - 400 * 2.5 }
      const max = resolveElementSpawn({
        viewport: buildViewport(maxPan, 2.5),
        canvasSize: CANVAS,
        size,
      })
      expect(max.panDelta).toEqual({ x: 0, y: 0 })
      expectCenteredOnVisibleArea(buildViewport(maxPan, 2.5), max.position, size)
      expectInsideCanvas(boxOf(max.position, size))
    }
  })
})

describe('视口中心落在画板之外', () => {
  it('落点夹取到画板内离视口中心最近的位置, 并给出使其居中的视图平移量', () => {
    const pan = { x: 800, y: 600 }
    const viewport = buildViewport(pan, 0.5)
    const result = resolveElementSpawn({ viewport, canvasSize: CANVAS, size: SHAPE })

    // 视口中心对应画板 (-1000, -600), 新元素被夹取到画板左上角
    expect(result.position).toEqual({ x: 0, y: 0 })
    expect(result.panDelta).toEqual({ x: -535, y: -320 })

    const settled = buildViewport(
      { x: pan.x + result.panDelta.x, y: pan.y + result.panDelta.y },
      0.5,
    )
    expectCenteredOnVisibleArea(settled, result.position, SHAPE)
  })

  it('只在视口中心超出画板下边界时, 仅 y 被夹取, x 仍以视口中心为准', () => {
    // scale=1、pan=0 时可视区域中心对应画板 (600, 300); 向上平移 600px 后对应 y = 900
    const viewport = buildViewport({ x: 0, y: -600 }, 1)
    const result = resolveElementSpawn({ viewport, canvasSize: CANVAS, size: SHAPE })

    expect(result.position).toEqual({ x: 530, y: 720 })
    expect(result.panDelta).not.toEqual({ x: 0, y: 0 })

    const settled = buildViewport({ x: 0, y: -600 + result.panDelta.y }, 1)
    expectCenteredOnVisibleArea(settled, result.position, SHAPE)
  })
})

describe('连续新建互不重叠', () => {
  it('无选中元素、占位逐次累加: 连续 6 次取点互不重叠且都在画板内', () => {
    const viewport = buildCanvasCoveringViewport()
    const boxes: BoundingBox[] = []
    const positions: Point[] = []
    for (let index = 0; index < 6; index += 1) {
      const result = resolveElementSpawn({
        viewport,
        canvasSize: CANVAS,
        size: SHAPE,
        obstacles: boxes,
      })
      expect(result.panDelta).toEqual({ x: 0, y: 0 })
      expectInsideCanvas(boxOf(result.position, SHAPE))
      positions.push(result.position)
      boxes.push(boxOf(result.position, SHAPE))
    }

    // 第一次落在可视区域中心, 之后按 下方 → 右侧 → 右下 → 左侧 → 左下 的顺序错开
    expect(positions).toEqual([
      { x: 530, y: 360 },
      { x: 530, y: 464 },
      { x: 694, y: 360 },
      { x: 694, y: 464 },
      { x: 366, y: 360 },
      { x: 366, y: 464 },
    ])
    for (let left = 0; left < boxes.length; left += 1) {
      for (let right = left + 1; right < boxes.length; right += 1) {
        expect(boxesIntersect(boxes[left]!, boxes[right]!)).toBe(false)
      }
    }
  })

  it('链式选中(每次把上一个新元素作为选中元素): 连续 6 次取点互不重叠且都在画板内', () => {
    const viewport = buildCanvasCoveringViewport()
    const boxes: BoundingBox[] = []
    for (let index = 0; index < 6; index += 1) {
      const result = resolveElementSpawn({
        viewport,
        canvasSize: CANVAS,
        size: SHAPE,
        obstacles: boxes,
        anchor: boxes.at(-1) ?? null,
      })
      const box = boxOf(result.position, SHAPE)
      expectInsideCanvas(box)
      for (const existing of boxes) {
        expect(boxesIntersect(box, existing)).toBe(false)
      }
      boxes.push(box)
    }
    // 前四次竖直向下排成一列, 触到画板底边后改放右侧
    expect(boxes.slice(0, 4).map((box) => box.y)).toEqual([360, 464, 568, 672])
    expect(boxes[4]!.x).toBe(694)
    expect(boxes[5]!.x).toBe(858)
  })

  it('文本与图形混合尺寸连续 6 次同样互不重叠', () => {
    const viewport = buildCanvasCoveringViewport()
    const sizes = [TEXT, SHAPE, TEXT, SHAPE, TEXT, SHAPE]
    const boxes: BoundingBox[] = []
    for (const size of sizes) {
      const result = resolveElementSpawn({
        viewport,
        canvasSize: CANVAS,
        size,
        obstacles: boxes,
      })
      const box = boxOf(result.position, size)
      expectInsideCanvas(box)
      for (const existing of boxes) {
        expect(boxesIntersect(box, existing)).toBe(false)
      }
      boxes.push(box)
    }
    expect(boxes).toHaveLength(6)
  })

  it('视口中心被平移到画板角落时, 级联位置依然夹取在画板内且互不重叠', () => {
    // 视口中心对应画板 (-1000, -600), 基准位置被夹取到画板左上角
    const viewport = buildViewport({ x: 800, y: 600 }, 0.5)
    const boxes: BoundingBox[] = []
    const positions: Point[] = []
    for (let index = 0; index < 6; index += 1) {
      const result = resolveElementSpawn({
        viewport,
        canvasSize: CANVAS,
        size: SHAPE,
        obstacles: boxes,
      })
      const box = boxOf(result.position, SHAPE)
      expectInsideCanvas(box)
      for (const existing of boxes) {
        expect(boxesIntersect(box, existing)).toBe(false)
      }
      positions.push(result.position)
      boxes.push(box)
    }
    expect(positions[0]).toEqual({ x: 0, y: 0 })
  })

  it('撤销后位置可以再次使用: 基准位置空出后重新落回原处', () => {
    const viewport = buildCanvasCoveringViewport()
    const first = resolveElementSpawn({ viewport, canvasSize: CANVAS, size: SHAPE })
    const second = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: SHAPE,
      obstacles: [boxOf(first.position, SHAPE)],
    })
    expect(second.position).not.toEqual(first.position)

    // 撤销第一次新建后, 占位消失
    const afterUndo = resolveElementSpawn({ viewport, canvasSize: CANVAS, size: SHAPE })
    expect(afterUndo.position).toEqual(first.position)
  })

  it('中心位置已被既有元素占用时落到最近的空闲位置, 不与既有元素相交', () => {
    const viewport = buildCanvasCoveringViewport()
    const existing = { x: 520, y: 340, width: 160, height: 120 }
    const result = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: SHAPE,
      obstacles: [existing],
    })

    expect(result.position).toEqual({ x: 530, y: 464 })
    expect(boxesIntersect(boxOf(result.position, SHAPE), existing)).toBe(false)
  })
})

describe('有选中元素时贴其下方或右侧', () => {
  const viewport = buildCanvasCoveringViewport()

  it('新元素出现在选中元素正下方, 左对齐并留出间距, 不遮挡选中元素', () => {
    const anchor = { x: 200, y: 150, width: 140, height: 80 }
    const result = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: TEXT,
      obstacles: [anchor],
      anchor,
    })

    expect(result.position).toEqual({ x: 200, y: 254 })
    expect(result.panDelta).toEqual({ x: 0, y: 0 })
    expect(boxesIntersect(boxOf(result.position, TEXT), anchor)).toBe(false)
  })

  it('选中元素贴近画板底边时改放右侧, 与选中元素同排且不相交', () => {
    const anchor = { x: 100, y: 720, width: 140, height: 80 }
    const result = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: SHAPE,
      obstacles: [anchor],
      anchor,
    })

    expect(result.position).toEqual({ x: 264, y: 720 })
    expect(result.position.x).toBeGreaterThanOrEqual(anchor.x + anchor.width)
    expect(boxesIntersect(boxOf(result.position, SHAPE), anchor)).toBe(false)
  })

  it('选中元素位于画板右下角时改放左侧, 依然不遮挡', () => {
    const anchor = { x: 1060, y: 720, width: 140, height: 80 }
    const result = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: SHAPE,
      obstacles: [anchor],
      anchor,
    })

    expect(result.position).toEqual({ x: 896, y: 720 })
    expect(boxesIntersect(boxOf(result.position, SHAPE), anchor)).toBe(false)
  })

  it('多选时以选区整体包围盒为锚点, 新元素落在整体正下方', () => {
    const first = { x: 300, y: 200, width: 140, height: 80 }
    const second = { x: 600, y: 260, width: 140, height: 80 }
    const union = { x: 300, y: 200, width: 440, height: 140 }
    const result = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: SHAPE,
      obstacles: [first, second],
      anchor: union,
    })

    expect(result.position).toEqual({ x: 300, y: 364 })
    expect(boxesIntersect(boxOf(result.position, SHAPE), first)).toBe(false)
    expect(boxesIntersect(boxOf(result.position, SHAPE), second)).toBe(false)
  })

  it('新元素因贴选中元素而落在可视区域外时, 给出使其可见的视图平移量', () => {
    // 可视区域只覆盖画板左上 600×400
    const partial = buildSpawnViewport({
      stageRect: { x: 0, y: 0, width: 600, height: 400 },
      paddingTop: 0,
      paddingBottom: 0,
      canvasOrigin: { x: 0, y: 0 },
      transformOrigin: { x: 0, y: 0 },
      pan: { x: 0, y: 0 },
      scale: 1,
    })
    const anchor = { x: 200, y: 330, width: 140, height: 80 }
    const result = resolveElementSpawn({
      viewport: partial,
      canvasSize: CANVAS,
      size: TEXT,
      obstacles: [anchor],
      anchor,
    })

    expect(result.position).toEqual({ x: 200, y: 434 })
    expect(result.panDelta).toEqual({ x: 0, y: -264 })
  })

  it('画板已被占满时退让为只保证不遮挡选中元素, 仍无解才允许重叠', () => {
    const anchor = { x: 200, y: 150, width: 140, height: 80 }
    const full = { x: 0, y: 0, width: 1200, height: 800 }
    const crowded = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: SHAPE,
      obstacles: [full],
      anchor,
    })
    expect(crowded.position).toEqual({ x: 200, y: 254 })

    const hopeless = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: SHAPE,
      obstacles: [full],
      anchor: full,
    })
    expect(hopeless.position).toEqual({ x: 0, y: 720 })

    const noAnchor = resolveElementSpawn({
      viewport,
      canvasSize: CANVAS,
      size: SHAPE,
      obstacles: [full],
    })
    expect(noAnchor.position).toEqual({ x: 530, y: 360 })
  })
})

describe('占位与锚点的提取', () => {
  const elements: CanvasElement[] = [
    {
      id: 'text-1',
      type: 'text',
      position: { x: 100, y: 100 },
      size: { width: 200, height: 60 },
      text: '文本',
      style: {},
    },
    {
      id: 'shape-1',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 400, y: 200 },
      size: { width: 140, height: 80 },
      text: '',
      style: {},
    },
    {
      id: 'connector-1',
      type: 'connector',
      fromId: 'text-1',
      toId: 'shape-1',
      position: { x: 300, y: 130 },
      size: { width: 100, height: 100 },
      text: '',
      style: { arrowEnd: true },
    },
  ]

  it('占位只统计节点元素, 连线不计入', () => {
    expect(collectSpawnObstacles(elements)).toEqual([
      { x: 100, y: 100, width: 200, height: 60 },
      { x: 400, y: 200, width: 140, height: 80 },
    ])
  })

  it('选中节点取整体包围盒; 只选中连线或选中项已被撤销时返回 null', () => {
    expect(resolveSpawnAnchor(['text-1'], elements)).toEqual({
      x: 100,
      y: 100,
      width: 200,
      height: 60,
    })
    expect(resolveSpawnAnchor(['text-1', 'shape-1'], elements)).toEqual({
      x: 100,
      y: 100,
      width: 440,
      height: 180,
    })
    expect(resolveSpawnAnchor(['connector-1'], elements)).toBeNull()
    expect(resolveSpawnAnchor(['removed-id'], elements)).toBeNull()
    expect(resolveSpawnAnchor([], elements)).toBeNull()
  })
})

describe('点击位置夹取与无布局兜底', () => {
  it('贴近画板右下边缘的点击位置被夹取到画板内, 画板内的位置保持不变', () => {
    expect(clampSpawnOrigin({ x: 1150, y: 790 }, TEXT, CANVAS)).toEqual({ x: 1000, y: 740 })
    expect(clampSpawnOrigin({ x: -40, y: -10 }, TEXT, CANVAS)).toEqual({ x: 0, y: 0 })
    expect(clampSpawnOrigin({ x: 260, y: 180 }, TEXT, CANVAS)).toEqual({ x: 260, y: 180 })
    expect(clampSpawnOrigin({ x: 260.5, y: 180.25 }, TEXT, CANVAS)).toEqual({ x: 260.5, y: 180.25 })
  })

  it('元素比画板还大时贴左上角, 非法坐标按 0 处理', () => {
    expect(clampSpawnOrigin({ x: 50, y: 50 }, { width: 2000, height: 1000 }, CANVAS)).toEqual({
      x: 0,
      y: 0,
    })
    expect(clampSpawnOrigin({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, TEXT, CANVAS)).toEqual({
      x: 0,
      y: 0,
    })
  })

  it('无法测量视口时以画板中心为基准, 不产生视图平移, 级联避让仍然生效', () => {
    const first = resolveElementSpawn({ viewport: null, canvasSize: CANVAS, size: SHAPE })
    expect(first).toEqual({ position: { x: 530, y: 360 }, panDelta: { x: 0, y: 0 } })

    const second = resolveElementSpawn({
      viewport: null,
      canvasSize: CANVAS,
      size: TEXT,
      obstacles: [boxOf(first.position, SHAPE)],
    })
    expect(second.position).toEqual({ x: 500, y: 454 })
    expect(boxesIntersect(boxOf(second.position, TEXT), boxOf(first.position, SHAPE))).toBe(false)
  })
})
