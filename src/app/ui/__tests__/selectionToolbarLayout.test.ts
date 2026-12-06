/**
 * 选中工具条收纳与定位决策（issue #147）纯逻辑测试：
 * 1) 收纳等级到各组动作显示位置的映射，以及越界 / 非数字等级的边界取值；
 * 2) 最高收纳等级与等级常量之间的关系；
 * 3) 工具条与舞台顶行控件（缩放条 / 归因开关 / 专注浮岛）挤不到同一行时的下移判定。
 * 盒子数值取自真机实测（舞台坐标，单位 px）。
 */

import { describe, expect, it } from 'vitest'
import {
  MAX_SELECTION_COLLAPSE_LEVEL,
  SELECTION_COLLAPSE,
  STAGE_TOP_ROW_GAP,
  STAGE_TOP_ROW_SELECTOR,
  resolveToolbarVisibility,
  resolveTopRowOffset,
  type StageBox,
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

/** 左上角缩放条：左 22、上 18、宽 200、高 32（真机实测） */
const zoomBar = (top = 18): StageBox => ({ left: 22, top, width: 200, height: 32 })
/** 右上角归因开关：右缘距舞台右缘 22、宽 118、高 33 */
const legend = (stageWidth: number, bottom = 51): StageBox => ({
  left: stageWidth - 22 - 118,
  top: 18,
  width: 118,
  height: bottom - 18,
})
/** 默认位置（上 18）的工具条，按舞台宽度居中 */
const toolbar = (stageWidth: number, width: number): StageBox => ({
  left: (stageWidth - width) / 2,
  top: 18,
  width,
  height: 38,
})

describe('resolveTopRowOffset', () => {
  it('舞台顶行没有控件时留在默认位置', () => {
    expect(resolveTopRowOffset({ toolbar: toolbar(836, 483), obstacles: [] })).toBe(0)
  })

  it('放得下时留在顶行：1440×900 与 1366×768 右侧面板收起的单选与多选', () => {
    // 舞台 1192：单选工具条 355–838，多选 282–910；缩放条到 222，归因开关从 1052 起
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(1192, 483),
        obstacles: [zoomBar(), legend(1192)],
      }),
    ).toBe(0)
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(1192, 628),
        obstacles: [zoomBar(), legend(1192)],
      }),
    ).toBe(0)
    // 舞台 1118：单选 318–801，多选 245–873；归因开关从 978 起
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(1118, 483),
        obstacles: [zoomBar(), legend(1118)],
      }),
    ).toBe(0)
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(1118, 628),
        obstacles: [zoomBar(), legend(1118)],
      }),
    ).toBe(0)
  })

  it('挤不到缩放条与归因开关之间时下移到整行控件下方并留出间距：1440×900 面板展开单选', () => {
    // 舞台 836：工具条 177–660，左端压到缩放条（到 222），与归因开关（从 696 起）并不冲突
    // 归因开关下缘 51 是整行最低处 → 工具条上缘移到 51 + 10 = 61，即下移 43
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(836, 483),
        obstacles: [zoomBar(), legend(836)],
      }),
    ).toBe(43)
    expect(STAGE_TOP_ROW_GAP).toBe(10)
  })

  it('两端都压到时同样下移：1366×768 面板展开多选 12 个', () => {
    // 舞台 762：工具条 67–695，缩放条到 222，归因开关从 622 起
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(762, 628),
        obstacles: [zoomBar(), legend(762)],
      }),
    ).toBe(43)
  })

  it('横向间距不足 10px 也算放不下，正好 10px 算放得下', () => {
    // 工具条右缘 600：归因开关左缘 609 时只有 9px → 下移；610 时正好 10px → 留在顶行
    const nearLegend = (legendLeft: number): StageBox => ({
      left: legendLeft,
      top: 18,
      width: 100,
      height: 33,
    })
    const rightEdge600: StageBox = { left: 117, top: 18, width: 483, height: 38 }
    expect(resolveTopRowOffset({ toolbar: rightEdge600, obstacles: [nearLegend(609)] })).toBe(43)
    expect(resolveTopRowOffset({ toolbar: rightEdge600, obstacles: [nearLegend(610)] })).toBe(0)
    // 左侧同理：缩放条右缘 222，工具条左缘 231 时只有 9px → 下移；232 时正好 10px
    expect(
      resolveTopRowOffset({
        toolbar: { left: 231, top: 18, width: 300, height: 38 },
        obstacles: [zoomBar()],
      }),
    ).toBe(42)
    expect(
      resolveTopRowOffset({
        toolbar: { left: 232, top: 18, width: 300, height: 38 },
        obstacles: [zoomBar()],
      }),
    ).toBe(0)
  })

  it('专注模式：舞台底部的缩放条不算顶行，左上角浮岛才算', () => {
    const hud: StageBox = { left: 18, top: 14, width: 285, height: 36 }
    const bottomZoomBar = zoomBar(718)
    // 只剩底部的缩放条：与工具条默认位置不在同一高度，不需要下移
    expect(resolveTopRowOffset({ toolbar: toolbar(1366, 628), obstacles: [bottomZoomBar] })).toBe(0)
    // 1366 宽：工具条 369–997，浮岛到 303，放得下
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(1366, 628),
        obstacles: [hud, bottomZoomBar, legend(1366)],
      }),
    ).toBe(0)
    // 1024 宽：工具条 198–826，压到浮岛 → 下移到整行最低处（归因开关下缘 51）之下 10px，即下移 43
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(1024, 628),
        obstacles: [hud, bottomZoomBar, legend(1024)],
      }),
    ).toBe(43)
  })

  it('不占位的控件（宽高为 0）直接忽略', () => {
    const hidden: StageBox = { left: 0, top: 18, width: 0, height: 0 }
    expect(resolveTopRowOffset({ toolbar: toolbar(1192, 483), obstacles: [hidden] })).toBe(0)
  })

  it('下移到整行最低控件的下方：归因开关折成两行时跟着往下让', () => {
    // 归因开关下缘 84 → 工具条上缘移到 94，即下移 76
    expect(
      resolveTopRowOffset({
        toolbar: toolbar(762, 483),
        obstacles: [zoomBar(), legend(762, 84)],
      }),
    ).toBe(76)
  })

  it('工具条自身宽度为 0（无布局环境）时不下移', () => {
    expect(
      resolveTopRowOffset({
        toolbar: { left: 0, top: 18, width: 0, height: 0 },
        obstacles: [zoomBar()],
      }),
    ).toBe(0)
  })

  it('顶行控件选择器覆盖缩放条、归因开关与专注浮岛', () => {
    for (const testId of ['viewport-bar', 'attribution-legend', 'zen-hud']) {
      expect(STAGE_TOP_ROW_SELECTOR).toContain(`[data-testid="${testId}"]`)
    }
  })
})
