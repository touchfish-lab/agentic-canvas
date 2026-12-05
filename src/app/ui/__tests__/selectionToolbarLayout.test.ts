/**
 * 选中工具条收纳决策（issue #147）纯逻辑测试：
 * 1) 收纳等级到各组动作显示位置的映射，以及越界 / 非数字等级的边界取值；
 * 2) 最高收纳等级与等级常量之间的关系。
 */

import { describe, expect, it } from 'vitest'
import {
  MAX_SELECTION_COLLAPSE_LEVEL,
  SELECTION_COLLAPSE,
  resolveToolbarVisibility,
} from '../selectionToolbarLayout'

describe('resolveToolbarVisibility', () => {
  it('等级 0：全部动作留在工具条上，不出现「更多」', () => {
    expect(resolveToolbarVisibility(SELECTION_COLLAPSE.none)).toEqual({
      swatchesInline: true,
      secondaryInline: true,
      inlineAiInline: true,
      moreVisible: false,
    })
  })

  it('等级 1：只收色板，次级动作与「就地微调」仍在工具条上，并出现「更多」', () => {
    expect(resolveToolbarVisibility(SELECTION_COLLAPSE.swatches)).toEqual({
      swatchesInline: false,
      secondaryInline: true,
      inlineAiInline: true,
      moreVisible: true,
    })
  })

  it('等级 2：再收排布 / 复制 / 操作日志，「就地微调」仍在工具条上', () => {
    expect(resolveToolbarVisibility(SELECTION_COLLAPSE.secondary)).toEqual({
      swatchesInline: false,
      secondaryInline: false,
      inlineAiInline: true,
      moreVisible: true,
    })
  })

  it('等级 3：「就地微调」也收进「更多」，只余计数 / 删除 / 交由 AI 优化', () => {
    expect(resolveToolbarVisibility(SELECTION_COLLAPSE.inlineAi)).toEqual({
      swatchesInline: false,
      secondaryInline: false,
      inlineAiInline: false,
      moreVisible: true,
    })
  })

  it('收纳按色板 → 次级动作 → 就地微调的先后顺序逐级发生', () => {
    const levels = [0, 1, 2, 3].map((level) => {
      const visibility = resolveToolbarVisibility(level)
      return [visibility.swatchesInline, visibility.secondaryInline, visibility.inlineAiInline]
    })
    // 每升一级只多收一组，且顺序固定
    expect(levels).toEqual([
      [true, true, true],
      [false, true, true],
      [false, false, true],
      [false, false, false],
    ])
    expect(MAX_SELECTION_COLLAPSE_LEVEL).toBe(SELECTION_COLLAPSE.inlineAi)
  })

  it('越界的等级按边界取值：负数等同全部内联，超过最高等级等同最高等级', () => {
    expect(resolveToolbarVisibility(-4)).toEqual(resolveToolbarVisibility(SELECTION_COLLAPSE.none))
    expect(resolveToolbarVisibility(99)).toEqual(
      resolveToolbarVisibility(MAX_SELECTION_COLLAPSE_LEVEL),
    )
    // 小数先截断
    expect(resolveToolbarVisibility(1.9)).toEqual(
      resolveToolbarVisibility(SELECTION_COLLAPSE.swatches),
    )
  })

  it('非数字等级回退为全部内联，避免界面进入未定义状态', () => {
    expect(resolveToolbarVisibility(Number.NaN)).toEqual(
      resolveToolbarVisibility(SELECTION_COLLAPSE.none),
    )
    expect(resolveToolbarVisibility(Number.POSITIVE_INFINITY)).toEqual(
      resolveToolbarVisibility(SELECTION_COLLAPSE.none),
    )
  })
})
