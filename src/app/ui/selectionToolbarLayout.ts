/**
 * 选中工具条的收纳与定位决策（纯逻辑，不依赖 React）。
 *
 * 宽度不足时工具条不压缩文字，而是按优先级把动作收进「更多」弹层：
 * 先收快速换色色板，再收排布 / 复制 / 操作日志等次级动作，最后才收「就地微调」入口；
 * 「已选 N」计数、删除与「交由 AI 优化」始终留在工具条上。
 *
 * 工具条按整个画布舞台居中后可能比舞台顶行两块控件之间的空隙宽，
 * 这时整体下移到顶行控件下方，而不是盖住它们。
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

/**
 * 画布舞台顶行上与工具条默认位置同高的既有控件：左上角缩放条、右上角归因开关、专注模式的浮岛。
 * 工具条按整个舞台居中后可能比它们之间的空隙宽，需要实测后决定留在顶行还是下移。
 */
export const STAGE_TOP_ROW_SELECTOR =
  '[data-testid="viewport-bar"], [data-testid="attribution-legend"], [data-testid="zen-hud"]'

/** 工具条与顶行控件之间保持的最小间距（px）：横向间距不够就下移到控件下方，并留出同样的间距 */
export const STAGE_TOP_ROW_GAP = 10

/** 元素相对画布舞台的布局盒子（不受 transform 与舞台滚动影响） */
export interface StageBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * 读取舞台顶行控件的布局盒子。只取直接以舞台为定位参照、且实际占位的控件；
 * 无布局环境（如 jsdom）下尺寸都是 0，返回空数组。
 */
export function readStageTopRowObstacles(stage: HTMLElement): StageBox[] {
  return Array.from(stage.querySelectorAll<HTMLElement>(STAGE_TOP_ROW_SELECTOR))
    .filter(
      (element) =>
        element.offsetParent === stage && element.offsetWidth > 0 && element.offsetHeight > 0,
    )
    .map((element) => ({
      left: element.offsetLeft,
      top: element.offsetTop,
      width: element.offsetWidth,
      height: element.offsetHeight,
    }))
}

/**
 * 决定工具条为避开舞台顶行控件需要下移的距离（px），0 表示留在默认位置。
 *
 * - 只考虑与工具条默认位置在纵向上有交叠的控件（专注模式下缩放条在舞台底部，不算顶行）；
 * - 工具条与其中任一控件的横向间距小于 STAGE_TOP_ROW_GAP 就算放不下；
 * - 放不下时下移到整行控件的下方，并留出 STAGE_TOP_ROW_GAP。
 *
 * 传入的盒子一律使用舞台布局坐标（以舞台内边距盒左上角为原点）。
 */
export function resolveTopRowOffset(input: {
  readonly toolbar: StageBox
  readonly obstacles: readonly StageBox[]
}): number {
  const { toolbar } = input
  if (toolbar.width <= 0) return 0
  const toolbarRight = toolbar.left + toolbar.width
  const toolbarBottom = toolbar.top + toolbar.height
  const inRow = input.obstacles.filter(
    (box) =>
      box.width > 0 &&
      box.height > 0 &&
      box.top < toolbarBottom &&
      box.top + box.height > toolbar.top,
  )
  const blocking = inRow.filter(
    (box) =>
      box.left < toolbarRight + STAGE_TOP_ROW_GAP &&
      box.left + box.width > toolbar.left - STAGE_TOP_ROW_GAP,
  )
  if (blocking.length === 0) return 0
  const rowBottom = Math.max(...inRow.map((box) => box.top + box.height))
  return Math.max(0, rowBottom + STAGE_TOP_ROW_GAP - toolbar.top)
}

/**
 * 实测工具条为避开舞台顶行控件需要下移的距离（px），0 表示留在默认位置。
 * 全部读布局值（offset*），不受进场动画的 transform 与舞台滚动影响；
 * currentOffset 是当前已经下移的距离，用来从容器的实际位置还原出默认位置。
 * 无布局环境（如 jsdom）下工具条宽度为 0，返回 0。
 */
export function measureTopRowOffset(
  wrap: HTMLElement,
  toolbar: HTMLElement,
  currentOffset: number,
): number {
  const stage = wrap.parentElement
  if (stage === null || toolbar.offsetWidth <= 0) return 0
  const baseTop = wrap.offsetTop - currentOffset
  // 工具条在容器里水平居中；容器只包住工具条时两者左缘重合
  const toolbarLeft = wrap.offsetLeft + (wrap.offsetWidth - toolbar.offsetWidth) / 2
  return resolveTopRowOffset({
    toolbar: {
      left: toolbarLeft,
      top: baseTop,
      width: toolbar.offsetWidth,
      height: toolbar.offsetHeight,
    },
    obstacles: readStageTopRowObstacles(stage),
  })
}
