/**
 * 工作区外壳的视口布局策略（issue #153）：窄窗口判定、右侧面板默认态、自动缩放的可读下限。
 *
 * 这里只放常量与纯函数，不依赖 React，便于单测直接覆盖边界取值。
 */

/** 窄窗口上限（含，CSS px）：视口宽度不超过它即为窄窗口，顶栏收起带文字的动作、右侧面板默认收起 */
export const NARROW_VIEWPORT_MAX_WIDTH = 1279

/** 自动适配缩放的可读下限（百分比）：低于它画板上的文字无法辨认 */
export const READABLE_SCALE_PERCENT = 50

/** 自动适配缩放的可读下限（比例），与 READABLE_SCALE_PERCENT 同源 */
export const READABLE_SCALE_FLOOR = READABLE_SCALE_PERCENT / 100

/** 用户对右侧面板折叠态的选择：null 表示尚未选择，跟随窗口宽度决定的默认态 */
export type RightPanelChoice = boolean | null

/** 判定窄窗口时可用的布局信息 */
export interface ViewportProbe {
  /** 视口宽度（CSS px），与样式表媒体查询使用的是同一个量 */
  readonly viewportWidth: number
  /** 文档根元素的布局宽度；没有布局信息的环境（如 jsdom）里为 0 */
  readonly layoutWidth: number
}

/** 视口宽度是否落在窄窗口区间 */
export function isNarrowViewportWidth(viewportWidth: number): boolean {
  return viewportWidth <= NARROW_VIEWPORT_MAX_WIDTH
}

/**
 * 是否为窄窗口。没有布局信息（文档根元素宽度为 0）时不做窄窗口判定，按宽窗口处理：
 * 组件级测试环境没有布局，保持宽窗口的默认态，既有用例不受影响。
 */
export function resolveNarrowViewport(probe: ViewportProbe): boolean {
  if (!(probe.layoutWidth > 0)) return false
  return isNarrowViewportWidth(probe.viewportWidth)
}

/** 读取当前窗口是否为窄窗口（判定规则见 resolveNarrowViewport） */
export function readNarrowViewport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  const root = document.documentElement
  return resolveNarrowViewport({
    viewportWidth: window.innerWidth,
    layoutWidth: root === null ? 0 : root.clientWidth,
  })
}

/** 右侧面板是否收起：用户的选择优先，尚未选择时由窗口宽度决定（窄窗口默认收起） */
export function resolveRightPanelCollapsed(
  choice: RightPanelChoice,
  narrowViewport: boolean,
): boolean {
  return choice ?? narrowViewport
}

/**
 * 缩放是否低于可读下限。按界面显示的百分比比较：缩放值有浮点误差，
 * 读数显示 50% 的视图不应同时被提示不可读。
 */
export function isBelowReadableScale(scale: number): boolean {
  return Math.round(scale * 100) < READABLE_SCALE_PERCENT
}
