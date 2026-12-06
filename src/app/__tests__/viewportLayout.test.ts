/**
 * 窄窗口适配的纯函数回归(#153):窄窗口判定、右侧面板默认态、自动缩放的可读下限。
 */

import { describe, expect, it } from 'vitest'
import { fitArtboardScale, fitViewportToContent } from '../viewportFit'
import {
  NARROW_VIEWPORT_MAX_WIDTH,
  READABLE_SCALE_FLOOR,
  isBelowReadableScale,
  isNarrowViewportWidth,
  readNarrowViewport,
  resolveNarrowViewport,
  resolveRightPanelCollapsed,
} from '../viewportLayout'

const CANVAS = { width: 1200, height: 800 }

/** 1024×768 窗口下展开右侧面板后的画布舞台: 顶栏下方到窗口底部 */
const NARROW_STAGE = { x: 218, y: 64, width: 450, height: 704 }
/** 1024×768 窗口下右侧面板收起后的画布舞台 */
const COLLAPSED_STAGE = { x: 218, y: 64, width: 806, height: 704 }

describe('窄窗口判定', () => {
  it('阈值是 1279: 不超过它即为窄窗口, 1280 起不是', () => {
    expect(NARROW_VIEWPORT_MAX_WIDTH).toBe(1279)
    expect(isNarrowViewportWidth(1023)).toBe(true)
    expect(isNarrowViewportWidth(1024)).toBe(true)
    expect(isNarrowViewportWidth(1279)).toBe(true)
    expect(isNarrowViewportWidth(1280)).toBe(false)
    expect(isNarrowViewportWidth(1920)).toBe(false)
  })

  it('有布局信息时按视口宽度判定', () => {
    expect(resolveNarrowViewport({ viewportWidth: 1024, layoutWidth: 1024 })).toBe(true)
    expect(resolveNarrowViewport({ viewportWidth: 1279, layoutWidth: 1264 })).toBe(true)
    expect(resolveNarrowViewport({ viewportWidth: 1280, layoutWidth: 1280 })).toBe(false)
    expect(resolveNarrowViewport({ viewportWidth: 1440, layoutWidth: 1440 })).toBe(false)
  })

  it('没有布局信息(文档根元素宽度为 0 或非数)时不判为窄窗口', () => {
    expect(resolveNarrowViewport({ viewportWidth: 1024, layoutWidth: 0 })).toBe(false)
    expect(resolveNarrowViewport({ viewportWidth: 1279, layoutWidth: 0 })).toBe(false)
    expect(resolveNarrowViewport({ viewportWidth: 1024, layoutWidth: Number.NaN })).toBe(false)
  })

  it('没有 window / document 的环境读取结果为宽窗口', () => {
    expect(readNarrowViewport()).toBe(false)
  })
})

describe('右侧面板默认态', () => {
  it('用户尚未选择时跟随窗口宽度: 窄窗口收起, 宽窗口展开', () => {
    expect(resolveRightPanelCollapsed(null, true)).toBe(true)
    expect(resolveRightPanelCollapsed(null, false)).toBe(false)
  })

  it('用户选择过之后窗口宽度不再参与', () => {
    expect(resolveRightPanelCollapsed(true, false)).toBe(true)
    expect(resolveRightPanelCollapsed(false, true)).toBe(false)
  })
})

describe('可读缩放下限', () => {
  it('下限是 50%', () => {
    expect(READABLE_SCALE_FLOOR).toBe(0.5)
  })

  it('按界面读数判定: 读数低于 50% 才算低于下限', () => {
    expect(isBelowReadableScale(0.5)).toBe(false)
    expect(isBelowReadableScale(0.6117)).toBe(false)
    expect(isBelowReadableScale(1)).toBe(false)
    expect(isBelowReadableScale(0.49)).toBe(true)
    expect(isBelowReadableScale(0.45)).toBe(true)
    expect(isBelowReadableScale(0.25)).toBe(true)
  })

  it('浮点误差不会让读数 50% 的视图被判为不可读', () => {
    expect(isBelowReadableScale(0.5 - 1e-12)).toBe(false)
    expect(isBelowReadableScale(0.495)).toBe(false)
    expect(isBelowReadableScale(0.494)).toBe(true)
  })

  it('fitArtboardScale 缺省下限仍是 10%, 既有调用方行为不变', () => {
    // (450 - 72) / 1200 = 31.5%: 巡查时 1024 宽展开面板后的缩放
    expect(fitArtboardScale(NARROW_STAGE, CANVAS)).toBeCloseTo(0.315, 10)
    expect(fitArtboardScale(NARROW_STAGE, CANVAS)).toBeCloseTo(
      fitArtboardScale(NARROW_STAGE, CANVAS, 0.1),
      12,
    )
  })

  it('自动适配带 50% 下限: 舞台放不下完整画板时停在 50%', () => {
    expect(fitArtboardScale(NARROW_STAGE, CANVAS, READABLE_SCALE_FLOOR)).toBe(0.5)
  })

  it('舞台放得下时仍按画板适配, 下限不抬高缩放', () => {
    // (806 - 72) / 1200 = 61.2%: 1024 宽收起面板后的缩放
    expect(fitArtboardScale(COLLAPSED_STAGE, CANVAS, READABLE_SCALE_FLOOR)).toBeCloseTo(0.611667, 6)
    // 高度成为限制时同样只取较小的一边
    expect(
      fitArtboardScale({ ...COLLAPSED_STAGE, width: 1200 }, CANVAS, READABLE_SCALE_FLOOR),
    ).toBeCloseTo((704 - 150) / 800, 10)
    // 舞台足够大时最多 100%
    expect(
      fitArtboardScale(
        { ...COLLAPSED_STAGE, width: 2000, height: 2000 },
        CANVAS,
        READABLE_SCALE_FLOOR,
      ),
    ).toBe(1)
  })

  it('「适应」按画板适配的分支不带可读下限(用户的明确意图是看到全部内容)', () => {
    const fit = fitViewportToContent({
      layout: {
        stageRect: NARROW_STAGE,
        paddingTop: 62,
        paddingBottom: 84,
        canvasOrigin: { x: 218 + 30, y: 64 + 62 },
        transformOrigin: { x: 600, y: 0 },
      },
      contentBox: null,
      canvasSize: CANVAS,
      minScale: 0.25,
      maxScale: 2.5,
    })
    expect(fit).not.toBeNull()
    expect(fit!.exceedsArtboard).toBe(false)
    expect(fit!.scale).toBeCloseTo(0.315, 10)
  })
})
