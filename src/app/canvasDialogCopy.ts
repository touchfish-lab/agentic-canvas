/**
 * 画布确认弹窗与「关闭画布」菜单项的说明文案(issue #152)。
 *
 * 确认弹窗只描述真正会发生的事,并始终与 App 里的实际行为一致:
 * - 新建画布不删除任何内容:当前画布连同对话记录留在左侧列表,新建后直接打开新画布;
 * - 关闭画布会删除该画布及其对话记录,之后去哪里取决于还剩几张画布——
 *   还有其它画布时切到剩余的第一个,被关闭的是最后一张时换上一张新的空白画布。
 * 画布即主界面(issue #191)起没有首页,任何情况下都停留在工作台里。
 */

import type { CanvasSession } from './canvasSessions'

/** 「新建画布？」确认弹窗正文的第一句:与 issue 验收标准的措辞一致 */
export const NEW_CANVAS_CONFIRM_SUMMARY =
  '将新建一个空白画布，当前画布保留在左侧列表，内容与对话记录都不会丢失。'

/** 「新建画布？」确认弹窗正文的第二句:说明确认之后的去向 */
export const NEW_CANVAS_CONFIRM_DESTINATION = '新建后直接打开新画布，可随时从左侧列表切回。'

/** 说明文字里最多保留的标题长度(按字符计),更长的标题以省略号收尾,避免菜单与弹窗被撑宽 */
const MAX_TITLE_LENGTH = 24

/** 文案只用到画布的标识与标题 */
export type CanvasBrief = Pick<CanvasSession, 'id' | 'title'>

/**
 * 关闭指定画布之后停留的画布。
 *
 * 与 App 的 `doCloseCanvas` 取同一规则:剩余画布里的第一个;
 * 没有剩余画布时返回 null,表示关闭后换上一张新的空白画布。
 */
export function findCanvasAfterClose(
  sessions: readonly CanvasBrief[],
  closingId: string,
): CanvasBrief | null {
  return sessions.find((session) => session.id !== closingId) ?? null
}

/** 按字符截断过长的画布标题,保留完整的字符而不是半个代理对 */
function abbreviateTitle(title: string): string {
  const characters = Array.from(title)
  if (characters.length <= MAX_TITLE_LENGTH) return title
  return `${characters.slice(0, MAX_TITLE_LENGTH - 1).join('')}…`
}

/**
 * 「关闭画布」菜单项的说明。
 * 有其它画布时写明会切换到哪一张;被关闭的是最后一张画布时写明会换上空白画布。
 */
export function describeCloseCanvasMenuAction(
  sessions: readonly CanvasBrief[],
  closingId: string,
): string {
  const next = findCanvasAfterClose(sessions, closingId)
  if (next === null) return '删除当前画布并换上空白画布'
  return `删除当前画布并切换到「${abbreviateTitle(next.title)}」`
}

/**
 * 「关闭当前画布？」确认弹窗里说明关闭后去向的那一句,与菜单项的说明指向同一张画布。
 */
export function describeCloseCanvasDestination(
  sessions: readonly CanvasBrief[],
  closingId: string,
): string {
  const next = findCanvasAfterClose(sessions, closingId)
  if (next === null) return '关闭后将打开一张新的空白画布。'
  return `关闭后将切换到画布「${abbreviateTitle(next.title)}」。`
}

/**
 * 左侧列表「删除画布？」确认弹窗里说明删除后去向的那一句(issue #154)。
 *
 * 删的不是当前画布:其它画布不受影响,仍停留在当前画布;
 * 删的是当前画布:与关闭画布同一规则——切到剩余画布里的第一个,没有剩余画布时换上空白画布。
 * 调用方传入按列表顺序(最近更新的在前)排好的画布,「第一个」即用户在列表里看到的第一张。
 */
export function describeDeleteCanvasDestination(
  sessions: readonly CanvasBrief[],
  deletingId: string,
  activeId: string,
): string {
  if (deletingId !== activeId) return '其它画布不受影响，仍停留在当前画布。'
  const next = findCanvasAfterClose(sessions, deletingId)
  if (next === null) return '删除后将打开一张新的空白画布。'
  return `删除后将切换到画布「${abbreviateTitle(next.title)}」。`
}
