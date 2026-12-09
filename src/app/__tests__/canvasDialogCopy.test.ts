/**
 * 画布确认弹窗与「关闭画布」菜单项的说明文案(issue #152):纯函数部分。
 * 1) 关闭画布后的去向规则与 doCloseCanvas 一致——剩余画布里的第一个,没有剩余画布才返回首页;
 * 2) 菜单项说明与确认弹窗的去向句指向同一张画布,有其它画布时点名,最后一张才写「返回首页」;
 * 3) 过长的标题在说明里截断,不会把菜单与弹窗撑宽;
 * 4) 新建画布确认弹窗的正文只描述真正会发生的事,不含「会被清空」「不能撤销」。
 */

import { describe, expect, it } from 'vitest'
import {
  NEW_CANVAS_CONFIRM_DESTINATION,
  NEW_CANVAS_CONFIRM_SUMMARY,
  describeCloseCanvasDestination,
  describeCloseCanvasMenuAction,
  findCanvasAfterClose,
  type CanvasBrief,
} from '../canvasDialogCopy'

const RELEASE = { id: 'canvas-release', title: '发布计划' }
const PROTOTYPE = { id: 'canvas-prototype', title: '原型草图' }
const NOTES = { id: 'canvas-notes', title: '会议纪要' }

/** 模拟 doCloseCanvas 的实际去向:剩余画布里的第一个;没有剩余画布时返回首页 */
function actualDestination(
  sessions: readonly CanvasBrief[],
  closingId: string,
): CanvasBrief | null {
  return sessions.filter((session) => session.id !== closingId)[0] ?? null
}

describe('findCanvasAfterClose', () => {
  it('返回剩余画布里的第一个,与 doCloseCanvas 的实际去向逐个位置一致', () => {
    const sessions = [RELEASE, PROTOTYPE, NOTES]
    for (const closing of sessions) {
      const expected = actualDestination(sessions, closing.id)
      expect(findCanvasAfterClose(sessions, closing.id)).toBe(expected)
      expect(expected?.id).not.toBe(closing.id)
    }
  })

  it('关闭的是最后一张画布时没有去向,返回 null', () => {
    expect(findCanvasAfterClose([RELEASE], RELEASE.id)).toBeNull()
    expect(findCanvasAfterClose([], RELEASE.id)).toBeNull()
  })
})

describe('describeCloseCanvasMenuAction', () => {
  it('有其它画布时点名将切换到的那一张,且不写「返回首页」', () => {
    const text = describeCloseCanvasMenuAction([RELEASE, PROTOTYPE], RELEASE.id)
    expect(text).toBe('删除当前画布并切换到「原型草图」')
    expect(text).not.toContain('返回首页')
  })

  it('当前不是列表第一张时,点名的仍是剩余画布里的第一个', () => {
    const sessions = [RELEASE, PROTOTYPE, NOTES]
    expect(describeCloseCanvasMenuAction(sessions, NOTES.id)).toBe(
      '删除当前画布并切换到「发布计划」',
    )
    expect(describeCloseCanvasMenuAction(sessions, PROTOTYPE.id)).toBe(
      '删除当前画布并切换到「发布计划」',
    )
  })

  it('只剩当前一张画布时写「换上空白画布」', () => {
    const text = describeCloseCanvasMenuAction([RELEASE], RELEASE.id)
    expect(text).toBe('删除当前画布并换上空白画布')
    expect(text).not.toContain('切换到')
  })
})

describe('describeCloseCanvasDestination', () => {
  it('与菜单项说明指向同一张画布', () => {
    const sessions = [RELEASE, PROTOTYPE, NOTES]
    for (const closing of sessions) {
      const menu = describeCloseCanvasMenuAction(sessions, closing.id)
      const destination = describeCloseCanvasDestination(sessions, closing.id)
      const expected = actualDestination(sessions, closing.id)!.title
      expect(menu).toContain(`「${expected}」`)
      expect(destination).toBe(`关闭后将切换到画布「${expected}」。`)
    }
  })

  it('只剩当前一张画布时写「关闭后将打开一张新的空白画布。」', () => {
    expect(describeCloseCanvasDestination([RELEASE], RELEASE.id)).toBe(
      '关闭后将打开一张新的空白画布。',
    )
    expect(describeCloseCanvasDestination([RELEASE], RELEASE.id)).not.toContain('切换到')
  })
})

describe('过长的画布标题', () => {
  const longTitle = '一个特别特别长的画布标题'.repeat(4)
  const sessions: CanvasBrief[] = [{ id: 'canvas-long', title: longTitle }, RELEASE]

  it('在菜单项说明里截到 24 个字符并以省略号收尾', () => {
    const text = describeCloseCanvasMenuAction(sessions, RELEASE.id)
    const shown = text.slice(text.indexOf('「') + 1, text.lastIndexOf('」'))
    expect(Array.from(shown)).toHaveLength(24)
    expect(shown.endsWith('…')).toBe(true)
    expect(longTitle.startsWith(shown.slice(0, -1))).toBe(true)
  })

  it('在确认弹窗去向句里按同一长度截断', () => {
    const text = describeCloseCanvasDestination(sessions, RELEASE.id)
    const shown = text.slice(text.indexOf('「') + 1, text.lastIndexOf('」'))
    expect(Array.from(shown)).toHaveLength(24)
    expect(shown.endsWith('…')).toBe(true)
  })

  it('不超过 24 个字符的标题原样保留,含表情等代理对字符', () => {
    const title = '🎯 发布计划 #12'.repeat(2)
    expect(Array.from(title).length).toBeLessThanOrEqual(24)
    const briefs: CanvasBrief[] = [{ id: 'canvas-emoji', title }, RELEASE]
    expect(describeCloseCanvasMenuAction(briefs, RELEASE.id)).toBe(
      `删除当前画布并切换到「${title}」`,
    )
    expect(describeCloseCanvasDestination(briefs, RELEASE.id)).toBe(
      `关闭后将切换到画布「${title}」。`,
    )
  })

  it('截断不会切开代理对:结果仍是合法字符串且以完整字符开头', () => {
    const emojiTitle = '🎯'.repeat(40)
    const briefs: CanvasBrief[] = [{ id: 'canvas-emoji-only', title: emojiTitle }, RELEASE]
    const text = describeCloseCanvasMenuAction(briefs, RELEASE.id)
    const shown = text.slice(text.indexOf('「') + 1, text.lastIndexOf('」'))
    expect(shown).toBe(`${'🎯'.repeat(23)}…`)
  })
})

describe('新建画布确认弹窗正文', () => {
  it('写明将新建空白画布且当前画布保留在左侧列表', () => {
    expect(NEW_CANVAS_CONFIRM_SUMMARY).toBe(
      '将新建一个空白画布，当前画布保留在左侧列表，内容与对话记录都不会丢失。',
    )
    expect(NEW_CANVAS_CONFIRM_DESTINATION).toBe('新建后直接打开新画布，可随时从左侧列表切回。')
  })

  it('不再出现与实际行为不符的「会被清空」「不能撤销」', () => {
    const text = `${NEW_CANVAS_CONFIRM_SUMMARY}${NEW_CANVAS_CONFIRM_DESTINATION}`
    expect(text).not.toContain('会被清空')
    expect(text).not.toContain('清空')
    expect(text).not.toContain('不能撤销')
    expect(text).not.toContain('删除')
  })
})
