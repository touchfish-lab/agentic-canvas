/**
 * 左侧主导航语义(issue #155):导航项命名与高亮映射的唯一事实来源。
 *
 * 三个导航项各有唯一落点:
 * - 「画布」:中央画布舞台。右侧「属性与结构」是画布的属性面板,同属画布;
 * - 「AI 协作」:全屏对话视图;画布同屏时对应右侧「AI 协作」标签页;
 * - 「执行历史」:右侧「操作日志」标签页(人工操作、AI 工具执行与协同事务的统一时间轴)。
 *
 * 这里只放纯数据与纯函数,不依赖 React,便于单测直接覆盖「视图状态 → 导航高亮」的映射。
 */

export type NavId = 'canvas' | 'agent' | 'history'

export type WorkbenchView = 'feed' | 'canvas'

export type RightTab = 'inspector' | 'agent' | 'audit'

/** 用户最近一次操作所在的面:中央画布,或右侧面板 */
export type NavSurface = 'canvas' | 'panel'

/** 导航项的用户可见名称,左侧主导航与各落点的标题共用 */
export const NAV_LABELS = {
  canvas: '画布',
  agent: 'AI 协作',
  history: '执行历史',
} as const satisfies Readonly<Record<NavId, string>>

/**
 * 对话能力的唯一名称:左侧导航、右侧标签、全屏对话页标题与顶栏入口菜单必须共用同一个名字,
 * 不得再出现「专注对话视图」「Today」这类同义别名。
 */
export const AI_COLLAB_LABEL: string = NAV_LABELS.agent

/** 「对话与审计」抽屉(issue #191,原右侧三标签协作舱)的用户可见名称:顶栏开关、抽屉标题与提示文案共用 */
export const DRAWER_LABEL = '对话与审计'

export interface NavHighlightState {
  readonly view: WorkbenchView
  readonly rightTab: RightTab
  readonly rightCollapsed: boolean
  readonly surface: NavSurface
}

/** 右侧面板标签对应的导航项:「AI 协作」对应同名导航,「操作日志」对应「执行历史」 */
export function rightTabToNavId(tab: RightTab): NavId {
  if (tab === 'agent') return 'agent'
  if (tab === 'audit') return 'history'
  return 'canvas'
}

/**
 * 由视图状态推导唯一高亮的导航项:
 * 1. 全屏对话视图只有对话,一律高亮「AI 协作」;
 * 2. 右侧面板收起时画面上只有画布,高亮「画布」;
 * 3. 画布与右侧面板同屏时,高亮用户最近一次操作的面:在画布上操作高亮「画布」,
 *    在右侧面板内操作高亮该标签对应的导航项。
 */
export function resolveActiveNav(state: NavHighlightState): NavId {
  if (state.view === 'feed') return 'agent'
  if (state.rightCollapsed) return 'canvas'
  if (state.surface === 'canvas') return 'canvas'
  return rightTabToNavId(state.rightTab)
}
