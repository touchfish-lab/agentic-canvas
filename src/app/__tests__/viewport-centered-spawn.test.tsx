/**
 * 新建元素落点跟随视口在工作台层面的回归(#145):
 * - 工具条 / 双击创建后新元素立即进入选中态, Delete 直接删除, Ctrl+Z 可撤销
 * - 无布局环境(jsdom)回退为画板中心并级联错开; 有选中元素时贴其下方
 * - 双击贴近画板边缘时落点夹取在画板内
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { App } from '../App'

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

function openBlankWorkspace(): void {
  expect(document.querySelector('.canvas-stage')).not.toBeNull()
}

function elementGroups(): Element[] {
  return Array.from(document.querySelectorAll('.canvas-frame svg g[data-element-id]'))
}

function selectionOverlays(): Element[] {
  return Array.from(document.querySelectorAll('[data-role="selection-overlay"]'))
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** 当前选中元素的包围盒(取自选中框, 即画板坐标下的元素包围盒) */
function selectedBox(): Box {
  const rect = document.querySelector('[data-role="selection-overlay"] > rect')
  expect(rect).not.toBeNull()
  return {
    x: Number(rect!.getAttribute('x')),
    y: Number(rect!.getAttribute('y')),
    width: Number(rect!.getAttribute('width')),
    height: Number(rect!.getAttribute('height')),
  }
}

function boxesIntersect(left: Box, right: Box): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  )
}

function pressDelete(): void {
  fireEvent.keyDown(document.body, { key: 'Delete' })
}

function pressUndo(): void {
  fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
}

describe('新建元素立即可操作(#145)', () => {
  it('工具条创建后新元素处于选中态, 按 Delete 直接删除', () => {
    render(<App />)
    openBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))

    expect(elementGroups()).toHaveLength(1)
    expect(selectionOverlays()).toHaveLength(1)
    expect(document.querySelectorAll('[data-role="resize-handle"]')).toHaveLength(4)
    expect(document.querySelectorAll('[data-role="connection-port"]')).toHaveLength(4)
    expect(elementGroups()[0]?.getAttribute('data-highlighted')).toBe('true')
    expect(elementGroups()[0]?.getAttribute('data-focused')).toBe('true')
    expect(screen.getByTestId('selection-toolbar')).toBeTruthy()

    pressDelete()

    expect(elementGroups()).toHaveLength(0)
    expect(selectionOverlays()).toHaveLength(0)
    expect(screen.queryByText('元素 0')).toBeNull()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })

  it('Ctrl+Z 撤销新建, 再按一次重做恢复', () => {
    render(<App />)
    openBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    expect(elementGroups()).toHaveLength(1)

    pressUndo()
    expect(elementGroups()).toHaveLength(0)

    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(elementGroups()).toHaveLength(1)
  })

  it('新建 → Delete 删除 → Ctrl+Z 恢复 → Ctrl+Z 撤销创建', () => {
    render(<App />)
    openBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-circle'))
    const createdId = elementGroups()[0]?.getAttribute('data-element-id')
    expect(createdId).toBeTruthy()

    pressDelete()
    expect(elementGroups()).toHaveLength(0)

    pressUndo()
    expect(elementGroups()).toHaveLength(1)
    expect(elementGroups()[0]?.getAttribute('data-element-id')).toBe(createdId)

    pressUndo()
    expect(elementGroups()).toHaveLength(0)
  })

  it('新建被撤销后再按 Delete 不会命中已不存在的选中项而报错', () => {
    render(<App />)
    openBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    pressUndo()
    expect(elementGroups()).toHaveLength(0)

    pressDelete()
    expect(elementGroups()).toHaveLength(0)
    expect(selectionOverlays()).toHaveLength(0)
  })
})

describe('工作台内的落点规则(#145)', () => {
  it('无布局环境回退为画板中心; 连续新建时贴上一个元素下方, 互不重叠', () => {
    render(<App />)
    openBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    const first = selectedBox()
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-text'))
    const second = selectedBox()
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-circle'))
    const third = selectedBox()

    expect(first).toEqual({ x: 530, y: 360, width: 140, height: 80 })
    expect(second).toEqual({ x: 530, y: 464, width: 200, height: 60 })
    expect(third).toEqual({ x: 530, y: 548, width: 140, height: 80 })
    expect(boxesIntersect(first, second)).toBe(false)
    expect(boxesIntersect(first, third)).toBe(false)
    expect(boxesIntersect(second, third)).toBe(false)
    expect(elementGroups()).toHaveLength(3)
  })

  it('有选中元素时新建落在其下方, Delete 只删除新元素', () => {
    render(<App />)
    openBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    const firstId = elementGroups()[0]?.getAttribute('data-element-id')
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    expect(selectedBox()).toEqual({ x: 530, y: 464, width: 140, height: 80 })
    expect(elementGroups()).toHaveLength(2)

    pressDelete()

    expect(elementGroups()).toHaveLength(1)
    expect(elementGroups()[0]?.getAttribute('data-element-id')).toBe(firstId)
  })

  it('撤销新建后位置释放, 再次新建落回原位', () => {
    render(<App />)
    openBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    expect(selectedBox()).toEqual({ x: 530, y: 464, width: 140, height: 80 })

    // 撤销后画板上只剩第一个矩形, 失效的选中项不作为锚点, 基准位置回到画板中心
    pressUndo()
    expect(elementGroups()).toHaveLength(1)
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))

    expect(elementGroups()).toHaveLength(2)
    expect(selectedBox()).toEqual({ x: 530, y: 464, width: 140, height: 80 })
  })
})

describe('双击创建与工具条行为一致(#145)', () => {
  function doubleClickAt(clientX: number, clientY: number): HTMLTextAreaElement {
    const background = document.querySelector('[data-role="canvas-background"]') as Element
    fireEvent.dblClick(background, { clientX, clientY })
    return screen.getByTestId('inline-text-editor') as HTMLTextAreaElement
  }

  function commit(editor: HTMLTextAreaElement, text: string): void {
    fireEvent.change(editor, { target: { value: text } })
    fireEvent.keyDown(editor, { key: 'Enter' })
  }

  it('双击提交后文本元素在双击位置创建并处于选中态, 可删除可撤销', () => {
    render(<App />)
    openBlankWorkspace()

    commit(doubleClickAt(260, 180), '双击新建')

    const groups = elementGroups()
    expect(groups).toHaveLength(1)
    const foreignObject = groups[0]?.querySelector('foreignObject')
    expect(foreignObject?.getAttribute('x')).toBe('260')
    expect(foreignObject?.getAttribute('y')).toBe('180')
    expect(selectedBox()).toEqual({ x: 260, y: 180, width: 200, height: 60 })
    expect(selectionOverlays()).toHaveLength(1)

    pressDelete()
    expect(elementGroups()).toHaveLength(0)

    pressUndo()
    expect(elementGroups()).toHaveLength(1)
    expect(elementGroups()[0]?.textContent).toContain('双击新建')
  })

  it('双击位置贴近画板右下边缘时, 编辑器与文本元素都夹取在画板内', () => {
    render(<App />)
    openBlankWorkspace()

    const editor = doubleClickAt(1150, 790)

    // 默认文本框 200×60, 画板 1200×800: 左上角夹取到 (1000, 740)
    expect(editor.style.left).toBe('1000px')
    expect(editor.style.top).toBe('740px')

    commit(editor, '贴边文本')

    expect(elementGroups()).toHaveLength(1)
    expect(selectedBox()).toEqual({ x: 1000, y: 740, width: 200, height: 60 })
    expect(selectionOverlays()).toHaveLength(1)
  })
})
