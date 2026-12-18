/**
 * 「适应」按内容缩放、视图跟随、高亮居中与滚轮平移范围的纯函数回归(#146)。
 *
 * 统一使用一个合成舞台: 1000×800, 上内边距 60、下内边距 80(即安全区 y 60..720),
 * 画板 1200×800 在舞台内水平居中(舞台比画板窄时向两侧溢出), 变换原点为画板顶部中点。
 */

import { describe, expect, it } from 'vitest'
import type { CanvasElement, Point } from '../../shared/element'
import type { BoundingBox } from '../../shared/geometry'
import {
  centerViewportOnBox,
  collectContentBox,
  containsBox,
  FIT_OVERLAY_GROUPS,
  fitViewportToContent,
  isContentVisible,
  resolveSafeArea,
  resolveViewportFitArea,
  resolveViewportReveal,
  resolveWheelPanLimits,
  unionBoxes,
  VIEWPORT_CONTENT_MARGIN,
  type StageLayout,
} from '../viewportFit'

const CANVAS = { width: 1200, height: 800 }
const LIMITS = { minScale: 0.25, maxScale: 2.5 }

const LAYOUT: StageLayout = {
  stageRect: { x: 0, y: 0, width: 1000, height: 800 },
  paddingTop: 60,
  paddingBottom: 80,
  // 舞台内容宽 940, 画板 1200 居中后左溢出 130, 再加上 30 内边距与 1px 边框
  canvasOrigin: { x: -99, y: 65 },
  transformOrigin: { x: 599, y: -1 },
}

const SAFE: BoundingBox = { x: 0, y: 60, width: 1000, height: 660 }

/** 与实现约定的正向映射: 画板点 → 页面点 */
function toPage(scale: number, pan: Point, point: Point, layout: StageLayout = LAYOUT): Point {
  return {
    x: layout.canvasOrigin.x + pan.x + scale * point.x + (1 - scale) * layout.transformOrigin.x,
    y: layout.canvasOrigin.y + pan.y + scale * point.y + (1 - scale) * layout.transformOrigin.y,
  }
}

/** 包围盒经给定视图状态映射到页面后的矩形 */
function screenBox(
  scale: number,
  pan: Point,
  box: BoundingBox,
  layout: StageLayout = LAYOUT,
): BoundingBox {
  const topLeft = toPage(scale, pan, box, layout)
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: scale * box.width,
    height: scale * box.height,
  }
}

function center(box: BoundingBox): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** 矩形整体落在 outer 内(允许取整误差 tolerance) */
function expectInside(inner: BoundingBox, outer: BoundingBox, tolerance = 1): void {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - tolerance)
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - tolerance)
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + tolerance)
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + tolerance)
}

function fit(contentBox: BoundingBox | null, occluders?: readonly BoundingBox[]) {
  return fitViewportToContent({
    ...LIMITS,
    layout: LAYOUT,
    canvasSize: CANVAS,
    contentBox,
    ...(occluders === undefined ? {} : { occluders }),
  })
}

describe('多轮视口适配', () => {
  const safeArea = { x: 68, y: 94, width: 576, height: 472 }
  const contentBox = { x: -250, y: -40, width: 1320, height: 740 }
  const request = { layout: LAYOUT, canvasSize: CANVAS, contentBox, safeArea, margin: 14 }

  it('适配后不重复移动，追问扩宽或增高时检测完整包围盒', () => {
    const fit = fitViewportToContent({ ...request, ...LIMITS })!
    const visible = (box: BoundingBox) => isContentVisible(LAYOUT, fit, box, safeArea, 14)
    expect(visible(contentBox)).toBe(true)
    expect(visible({ ...contentBox, x: -340 })).toBe(false)
    expect(visible({ ...contentBox, width: 1550 })).toBe(false)
    expect(visible({ ...contentBox, height: 1200 })).toBe(false)
    expect(visible({ ...contentBox, y: -400 })).toBe(false)
  })

  it('恢复 100% 后内容中心与扣除浮层后的区域中心重合', () => {
    const fit = fitViewportToContent({ ...request, minScale: 1, maxScale: 1 })!
    expect(fit.scale).toBe(1)
    expect(center(screenBox(fit.scale, fit.pan, contentBox))).toEqual(center(safeArea))
  })
})

describe('按内容适配: fitViewportToContent', () => {
  it('没有元素时退化为按画板适配: 缩放与原 useCanvasScale 一致, 平移归零', () => {
    const result = fit(null)
    expect(result).not.toBeNull()
    // min((1000 - 72) / 1200, (800 - 150) / 800, 1)
    expect(result!.scale).toBeCloseTo(928 / 1200, 10)
    expect(result!.pan).toEqual({ x: 0, y: 0 })
    expect(result!.fitBox).toEqual({ x: 0, y: 0, width: 1200, height: 800 })
    expect(result!.exceedsArtboard).toBe(false)
  })

  it('画板内内容按实测安全区适配，不误标为越界', () => {
    const contentBox = { x: 160, y: 70, width: 880, height: 214 }
    const result = fitViewportToContent({
      ...LIMITS,
      layout: LAYOUT,
      canvasSize: CANVAS,
      contentBox,
      safeArea: { x: 60, y: 60, width: 720, height: 550 },
      margin: 14,
    })!
    expect(result.exceedsArtboard).toBe(false)
    expect(result.fitBox).toEqual(contentBox)
    expect(result.scale).toBeCloseTo(692 / 880)
  })

  it('元素都在画板内时行为与原先完全一致, 不把视图放大到内容', () => {
    const result = fit({ x: 160, y: 70, width: 880, height: 214 })
    expect(result!.scale).toBeCloseTo(928 / 1200, 10)
    expect(result!.pan).toEqual({ x: 0, y: 0 })
    expect(result!.exceedsArtboard).toBe(false)
  })

  it('元素超出画板下边缘时按「画板 ∪ 内容」缩放(受高度约束)并让并集居中', () => {
    const content = { x: 160, y: 70, width: 880, height: 1350 }
    const result = fit(content)
    expect(result!.exceedsArtboard).toBe(true)
    expect(result!.fitBox).toEqual({ x: 0, y: 0, width: 1200, height: 1420 })
    // 安全区 1000×660, 扣除两侧 32 留边: 高度约束生效
    expect(result!.scale).toBeCloseTo((660 - 64) / 1420, 10)
    expect(result!.scale).toBeLessThan((1000 - 64) / 1200)

    const onScreen = screenBox(result!.scale, result!.pan, result!.fitBox)
    expectInside(onScreen, SAFE, 1)
    // 留边距: 并集的四条边都不贴着安全区
    expect(onScreen.y).toBeGreaterThanOrEqual(SAFE.y + VIEWPORT_CONTENT_MARGIN - 1)
    expect(onScreen.y + onScreen.height).toBeLessThanOrEqual(
      SAFE.y + SAFE.height - VIEWPORT_CONTENT_MARGIN + 1,
    )
    const landed = toPage(result!.scale, result!.pan, center(result!.fitBox))
    expect(landed.x).toBeCloseTo(center(SAFE).x, 0)
    expect(landed.y).toBeCloseTo(center(SAFE).y, 0)
  })

  it('元素超出画板右边缘时受宽度约束', () => {
    const result = fit({ x: 100, y: 100, width: 1600, height: 600 })
    expect(result!.fitBox).toEqual({ x: 0, y: 0, width: 1700, height: 800 })
    expect(result!.scale).toBeCloseTo((1000 - 64) / 1700, 10)
    expectInside(screenBox(result!.scale, result!.pan, result!.fitBox), SAFE, 1)
  })

  it('内容很多时缩放不低于下限, 并以内容居中', () => {
    const result = fit({ x: 0, y: 0, width: 1200, height: 6000 })
    expect(result!.scale).toBe(LIMITS.minScale)
    const landed = toPage(result!.scale, result!.pan, center(result!.fitBox))
    expect(landed.x).toBeCloseTo(center(SAFE).x, 0)
    expect(landed.y).toBeCloseTo(center(SAFE).y, 0)
  })

  it('内容只超出一小块时缩放不超过上限', () => {
    const result = fitViewportToContent({
      ...LIMITS,
      layout: LAYOUT,
      canvasSize: { width: 100, height: 80 },
      contentBox: { x: 20, y: 20, width: 130, height: 90 },
    })
    expect(result!.scale).toBe(LIMITS.maxScale)
    expect(result!.exceedsArtboard).toBe(true)
  })

  it('小地图等贴底悬浮物压住安全区下部时, 适配区域抬到它上方', () => {
    const minimap = { x: 820, y: 600, width: 166, height: 134 }
    const content = { x: 160, y: 70, width: 880, height: 1350 }
    const result = fit(content, [minimap])
    expect(result!.scale).toBeCloseTo((660 - 128 - 64) / 1420, 10)
    const onScreen = screenBox(result!.scale, result!.pan, result!.fitBox)
    // 并集底边在小地图上沿之上
    expect(onScreen.y + onScreen.height).toBeLessThanOrEqual(
      minimap.y - 8 - VIEWPORT_CONTENT_MARGIN + 1,
    )
  })

  it('没有布局(舞台尺寸为 0)时返回 null', () => {
    expect(
      fitViewportToContent({
        ...LIMITS,
        layout: { ...LAYOUT, stageRect: { x: 0, y: 0, width: 0, height: 0 } },
        canvasSize: CANVAS,
        contentBox: { x: 0, y: 0, width: 10, height: 2000 },
      }),
    ).toBeNull()
  })
})

describe('安全区: resolveSafeArea', () => {
  it('舞台扣除上下内边距', () => {
    expect(resolveSafeArea(LAYOUT)).toEqual(SAFE)
  })

  it('忽略没有布局(尺寸为 0)与要让出过多的遮挡物', () => {
    expect(resolveSafeArea(LAYOUT, [{ x: 820, y: 600, width: 0, height: 134 }])).toEqual(SAFE)
    expect(resolveSafeArea(LAYOUT, [{ x: 820, y: 300, width: 166, height: 434 }])).toEqual(SAFE)
  })

  it('与安全区不相交的遮挡物不产生影响', () => {
    expect(resolveSafeArea(LAYOUT, [{ x: 0, y: 0, width: 300, height: 60 }])).toEqual(SAFE)
    expect(resolveSafeArea(LAYOUT, [{ x: 0, y: 720, width: 300, height: 80 }])).toEqual(SAFE)
  })
})

describe('适应区域: resolveViewportFitArea', () => {
  it.each([
    [
      { x: 50, y: 115, width: 320, height: 550 },
      { x: 370, y: 60, width: 630, height: 660 },
    ],
    [
      { x: 330, y: 60, width: 320, height: 170 },
      { x: 0, y: 230, width: 1000, height: 490 },
    ],
    [
      { x: 330, y: 545, width: 320, height: 175 },
      { x: 0, y: 60, width: 1000, height: 485 },
    ],
  ])('按回执详情的实际边界 %j 保留最大可用区域', (bounds, expected) => {
    const { edge } = FIT_OVERLAY_GROUPS.find((group) =>
      group.selector.includes('.change-receipt-review-panel'),
    )!
    expect(resolveViewportFitArea(LAYOUT.stageRect, 60, 80, [{ bounds, edge }])).toEqual(expected)
  })

  it('展开胶囊优先保留左侧可用区，抽屉已避开胶囊时不再扣减', () => {
    const stage = { x: 0, y: 0, width: 1000, height: 800 }
    const corner = {
      edge: 'top-right' as const,
      bounds: { x: 740, y: 40, width: 240, height: 430 },
    }
    expect(resolveViewportFitArea(stage, 0, 0, [corner])).toEqual({ ...stage, width: 740 })
    expect(
      resolveViewportFitArea(stage, 0, 0, [
        corner,
        { edge: 'right', bounds: { ...stage, x: 700, width: 300 } },
      ]),
    ).toEqual({ ...stage, width: 700 })
  })
  it('顶部健康胶囊出现时把整张图表移入未遮挡区域', () => {
    const capsule = { x: 780, y: 72, width: 190, height: 44 }
    const area = resolveViewportFitArea(LAYOUT.stageRect, 60, 80, [
      { bounds: capsule, edge: 'top' },
    ])
    expect(area).toEqual({ x: 0, y: 116, width: 1000, height: 604 })

    const result = fitViewportToContent({
      ...LIMITS,
      layout: LAYOUT,
      canvasSize: CANVAS,
      contentBox: { x: 0, y: 0, width: 1200, height: 700 },
      safeArea: area,
      margin: 14,
    })!
    const projected = screenBox(result.scale, result.pan, result.fitBox)
    expect(projected.y).toBeGreaterThanOrEqual(area.y + 14)
    expect(projected.y + projected.height).toBeLessThanOrEqual(area.y + area.height - 14)
    expect(projected.y).toBeGreaterThanOrEqual(capsule.y + capsule.height)
  })

  it('窄视口的健康胶囊、展开抽屉和底部工具条共同缩小适应区域', () => {
    const stage = { x: 0, y: 0, width: 360, height: 640 }
    const area = resolveViewportFitArea(stage, 12, 12, [
      { bounds: { x: 126, y: 18, width: 218, height: 48 }, edge: 'top' },
      { bounds: { x: 208, y: 96, width: 152, height: 420 }, edge: 'right' },
      { bounds: { x: 12, y: 548, width: 336, height: 78 }, edge: 'bottom' },
    ])
    expect(area).toEqual({ x: 0, y: 66, width: 208, height: 482 })

    const layout: StageLayout = {
      ...LAYOUT,
      stageRect: stage,
      paddingTop: 12,
      paddingBottom: 12,
      canvasOrigin: { x: -419, y: 17 },
      transformOrigin: { x: 179, y: -1 },
    }
    const content = { x: 0, y: 0, width: 1200, height: 800 }
    const result = fitViewportToContent({
      minScale: 0.01,
      maxScale: 1,
      layout,
      canvasSize: CANVAS,
      contentBox: content,
      safeArea: area,
      margin: 14,
    })!
    const projected = screenBox(result.scale, result.pan, result.fitBox, layout)
    expectInside(projected, area, 1)
    expect(projected.x + projected.width).toBeLessThanOrEqual(208)
    expect(projected.y).toBeGreaterThanOrEqual(66)
    expect(projected.y + projected.height).toBeLessThanOrEqual(536)
  })
})

describe('包围盒工具', () => {
  it('unionBoxes 求并集, 空集合返回 null', () => {
    expect(
      unionBoxes([
        { x: 160, y: 70, width: 200, height: 40 },
        { x: 100, y: 900, width: 300, height: 84 },
      ]),
    ).toEqual({ x: 100, y: 70, width: 300, height: 914 })
    expect(unionBoxes([])).toBeNull()
  })

  it('containsBox 允许边缘接触的容差', () => {
    const outer = { x: 0, y: 0, width: 1200, height: 800 }
    expect(containsBox(outer, { x: 0, y: 0, width: 1200, height: 800 })).toBe(true)
    expect(containsBox(outer, { x: 160, y: 600, width: 880, height: 200.4 })).toBe(true)
    expect(containsBox(outer, { x: 160, y: 600, width: 880, height: 214 })).toBe(false)
  })

  it('collectContentBox 取全部元素并集, 不含不渲染的场景容器; 无元素返回 null', () => {
    const node = (id: string, x: number, y: number, type: CanvasElement['type']): CanvasElement =>
      ({
        id,
        type,
        position: { x, y },
        size: { width: 100, height: 40 },
        text: id,
        style: {},
        ...(type === 'shape' ? { shapeKind: 'rectangle' } : {}),
        ...(type === 'connector' ? { fromId: 'a', toId: 'b' } : {}),
        ...(type === 'scene' ? { template: 'timeline', spec: {}, title: id } : {}),
      }) as CanvasElement
    expect(
      collectContentBox([
        node('a', 160, 70, 'shape'),
        node('b', 400, 1000, 'text'),
        node('c', 300, 200, 'connector'),
        node('s', -5000, -5000, 'scene'),
      ]),
    ).toEqual({ x: 160, y: 70, width: 340, height: 970 })
    expect(collectContentBox([])).toBeNull()
    expect(collectContentBox([node('s', 0, 0, 'scene')])).toBeNull()
  })
})

describe('视图跟随: resolveViewportReveal', () => {
  function reveal(
    target: BoundingBox,
    current: { scale: number; pan: Point },
    occluders?: readonly BoundingBox[],
  ) {
    return resolveViewportReveal({
      ...LIMITS,
      source: { ...LAYOUT, ...current },
      target,
      ...(occluders === undefined ? {} : { occluders }),
    })
  }

  const AT_DEFAULT = { scale: 928 / 1200, pan: { x: 0, y: 0 } }

  it('新增元素已经完整可见时不动视图', () => {
    expect(reveal({ x: 160, y: 380, width: 880, height: 214 }, AT_DEFAULT)).toBeNull()
  })

  it('新增元素在安全区下方时只做最小平移: 只改纵向, 横向不动, 底边停在留边处', () => {
    // 第 4 次生成的一组: y 1206..1420, 在默认视图的可见范围之下
    const target = { x: 160, y: 1206, width: 880, height: 214 }
    const result = reveal(target, AT_DEFAULT)
    expect(result).not.toBeNull()
    expect(result!.scale).toBe(AT_DEFAULT.scale)
    expect(result!.pan.x).toBe(0)
    expect(result!.pan.y).toBeLessThan(0)
    const onScreen = screenBox(result!.scale, result!.pan, target)
    expect(onScreen.y + onScreen.height).toBeCloseTo(
      SAFE.y + SAFE.height - VIEWPORT_CONTENT_MARGIN,
      0,
    )
    expect(onScreen.y).toBeGreaterThanOrEqual(SAFE.y + VIEWPORT_CONTENT_MARGIN - 1)
  })

  it('新增元素在安全区右侧时只横向平移', () => {
    const target = { x: 1500, y: 200, width: 300, height: 100 }
    const result = reveal(target, AT_DEFAULT)
    expect(result!.scale).toBe(AT_DEFAULT.scale)
    expect(result!.pan.y).toBe(0)
    // 右侧内容要移进视野: 画布向左平移
    expect(result!.pan.x).toBeLessThan(0)
    const onScreen = screenBox(result!.scale, result!.pan, target)
    expect(onScreen.x + onScreen.width).toBeCloseTo(
      SAFE.x + SAFE.width - VIEWPORT_CONTENT_MARGIN,
      0,
    )
  })

  it('当前缩放放不下时缩小到刚好放下并居中', () => {
    const zoomed = { scale: 2.5, pan: { x: -900, y: -300 } }
    const target = { x: 160, y: 1206, width: 880, height: 214 }
    const result = reveal(target, zoomed)
    expect(result!.scale).toBeLessThan(2.5)
    expect(result!.scale).toBeCloseTo(Math.min((1000 - 64) / 880, (660 - 64) / 214), 10)
    expectInside(screenBox(result!.scale, result!.pan, target), SAFE, 1)
    const landed = toPage(result!.scale, result!.pan, center(target))
    expect(landed.x).toBeCloseTo(center(SAFE).x, 0)
    expect(landed.y).toBeCloseTo(center(SAFE).y, 0)
  })

  it('缩到下限仍放不下时停在下限并居中', () => {
    const result = reveal(
      { x: 0, y: 0, width: 1200, height: 6000 },
      { scale: 1, pan: { x: 0, y: 0 } },
    )
    expect(result!.scale).toBe(LIMITS.minScale)
    const landed = toPage(result!.scale, result!.pan, { x: 600, y: 3000 })
    expect(landed.y).toBeCloseTo(center(SAFE).y, 0)
  })

  it('新增元素落在小地图压住的角落时也算不可见, 跟随后停在小地图上方', () => {
    const minimap = { x: 820, y: 600, width: 166, height: 134 }
    // 包围盒落在舞台内边距之间(不考虑小地图时完整可见), 但右下角被小地图盖住
    const target = { x: 760, y: 640, width: 420, height: 115 }
    expect(reveal(target, AT_DEFAULT)).toBeNull()
    const result = reveal(target, AT_DEFAULT, [minimap])
    expect(result).not.toBeNull()
    expect(result!.pan.x).toBe(0)
    expect(result!.pan.y).toBeLessThan(0)
    expect(
      screenBox(result!.scale, result!.pan, target).y + AT_DEFAULT.scale * target.height,
    ).toBeLessThanOrEqual(minimap.y - 8 - VIEWPORT_CONTENT_MARGIN + 1)
  })

  it('无法测量布局时返回 null', () => {
    expect(
      resolveViewportReveal({
        ...LIMITS,
        source: null,
        target: { x: 0, y: 0, width: 1, height: 1 },
      }),
    ).toBeNull()
    expect(reveal({ x: Number.NaN, y: 0, width: 10, height: 10 }, AT_DEFAULT)).toBeNull()
  })
})

describe('高亮居中: centerViewportOnBox', () => {
  it('画板外的元素也能居中: 平移量可以超过原先 ±700 / ±500 的夹取', () => {
    const scale = 928 / 1200
    const pan = centerViewportOnBox({
      source: { ...LAYOUT, scale, pan: { x: 40, y: -60 } },
      target: { x: 840, y: 1571, width: 200, height: 84 },
    })
    expect(pan).not.toBeNull()
    expect(Math.abs(pan!.y)).toBeGreaterThan(500)
    const landed = toPage(scale, pan!, { x: 940, y: 1613 })
    expect(landed.x).toBeCloseTo(center(SAFE).x, 0)
    expect(landed.y).toBeCloseTo(center(SAFE).y, 0)
  })

  it('无法测量布局时返回 null', () => {
    expect(
      centerViewportOnBox({
        source: null,
        target: { x: 0, y: 0, width: 10, height: 10 },
      }),
    ).toBeNull()
  })
})

describe('滚轮平移范围: resolveWheelPanLimits', () => {
  const scale = 928 / 1200
  // 平移为 0 时可视区(舞台内容区, 不避让小地图): y 60..720
  const visible = { x: 0, y: 60, width: 1000, height: 660 }

  function limitsAt(region: BoundingBox, current: Point = { x: 0, y: 0 }) {
    return resolveWheelPanLimits({ source: { ...LAYOUT, scale, pan: current }, region })
  }

  it('内容都在画板内时不小于原先的 ±800 / ±600', () => {
    const limits = limitsAt({ x: 0, y: 0, width: 1200, height: 800 })
    expect(limits!.x.min).toBeLessThanOrEqual(-800)
    expect(limits!.x.max).toBeGreaterThanOrEqual(800)
    expect(limits!.y.min).toBeLessThanOrEqual(-600)
    expect(limits!.y.max).toBeGreaterThanOrEqual(600)
  })

  it('内容超出画板时范围随内容放大: 平移到尽头时整块内容都到过视野内', () => {
    const region = { x: 0, y: 0, width: 1200, height: 1785 }
    const limits = limitsAt(region)
    expect(limits!.y.min).toBeLessThan(-600)
    // 平移到最上: 内容底边进入可视区(至少留 80px)
    const bottomAtMin = toPage(
      scale,
      { x: 0, y: limits!.y.min },
      {
        x: 0,
        y: region.y + region.height,
      },
    ).y
    expect(bottomAtMin).toBeLessThanOrEqual(visible.y + 80.5)
    // 平移到最下: 内容顶边仍在可视区内(至少留 80px)
    const topAtMax = toPage(scale, { x: 0, y: limits!.y.max }, { x: 0, y: region.y }).y
    expect(topAtMax).toBeGreaterThanOrEqual(visible.y + visible.height - 80 - 0.5)
  })

  it('结果与当前平移量无关(范围按平移为 0 的基准计算)', () => {
    const region = { x: 0, y: 0, width: 1200, height: 1785 }
    expect(limitsAt(region, { x: 120, y: -340 })).toEqual(limitsAt(region))
  })

  it('无法测量布局或区域非法时返回 null', () => {
    expect(
      resolveWheelPanLimits({ source: null, region: { x: 0, y: 0, width: 1, height: 1 } }),
    ).toBeNull()
    expect(
      resolveWheelPanLimits({
        source: { ...LAYOUT, scale, pan: { x: 0, y: 0 } },
        region: { x: 0, y: Number.NaN, width: 10, height: 10 },
      }),
    ).toBeNull()
  })
})
