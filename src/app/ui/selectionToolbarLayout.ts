/**
 * 选中工具条的收纳决策（纯逻辑，不依赖 React）。
 *
 * 宽度不足时工具条不压缩文字，而是按优先级把动作收进「更多」弹层：
 * 先收快速换色色板，再收排布 / 复制 / 操作日志等次级动作，最后才收「就地微调」入口；
 * 「已选 N」计数、删除与「交由 AI 优化」始终留在工具条上。
 */

/** 收纳等级：0 表示全部内联，数字越大收得越多 */
export const SELECTION_COLLAPSE = {
  none: 0,
  swatches: 1,
  secondary: 2,
  inlineAi: 3,
} as const

/** 最高收纳等级：到这一级仍放不下就保持单行，不再继续收纳 */
export const MAX_SELECTION_COLLAPSE_LEVEL: number = SELECTION_COLLAPSE.inlineAi

export interface SelectionToolbarVisibility {
  /** 快速换色色板留在工具条上 */
  readonly swatchesInline: boolean
  /** 排布 / 复制 / 操作日志留在工具条上 */
  readonly secondaryInline: boolean
  /** 「就地微调」入口留在工具条上 */
  readonly inlineAiInline: boolean
  /** 出现「更多」入口 */
  readonly moreVisible: boolean
}

/** 把收纳等级换算成各组动作的显示位置；越界或非数字的等级按边界取值 */
export function resolveToolbarVisibility(collapseLevel: number): SelectionToolbarVisibility {
  const level = Number.isFinite(collapseLevel)
    ? Math.min(
        Math.max(Math.trunc(collapseLevel), SELECTION_COLLAPSE.none),
        MAX_SELECTION_COLLAPSE_LEVEL,
      )
    : SELECTION_COLLAPSE.none
  return {
    swatchesInline: level < SELECTION_COLLAPSE.swatches,
    secondaryInline: level < SELECTION_COLLAPSE.secondary,
    inlineAiInline: level < SELECTION_COLLAPSE.inlineAi,
    moreVisible: level > SELECTION_COLLAPSE.none,
  }
}

/**
 * 实测工具条内容超出自身可用宽度的像素数，<= 0 表示放得下。
 * 工具条受外层最大宽度约束，子项不收缩、不换行，内容一旦放不下就整体溢出到右侧，
 * scrollWidth 随之大于 clientWidth。无布局环境（如 jsdom）下两者都是 0，返回 0。
 */
export function measureToolbarOverflowPx(toolbar: HTMLElement): number {
  return toolbar.scrollWidth - toolbar.clientWidth
}
