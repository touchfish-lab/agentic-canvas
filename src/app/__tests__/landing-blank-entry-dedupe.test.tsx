/**
 * issue #162：起始页「空白画布」入口去重，输入框里只有一种「+」。
 * 1) 起始页只有一个空白画布入口（输入框下方的「从空白画布开始」），且不带「+」图标或「+」文本；
 * 2) 输入框内唯一的「+」是「添加上下文」，起始页主区域其余位置没有「+」；
 * 3) 唯一入口点击后照常进入空白画布工作区。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { App } from '../App'

/** 「+」图标：一条竖线段与一条横线段组成的十字形路径，先竖后横或先横后竖，与具体坐标无关 */
const PLUS_PATH_PATTERNS = [
  /^\s*m\s*[\d.-]+[ ,]+[\d.-]+\s*v\s*[\d.-]+\s*m\s*[\d.-]+[ ,]+[\d.-]+\s*h\s*[\d.-]+\s*$/i,
  /^\s*m\s*[\d.-]+[ ,]+[\d.-]+\s*h\s*[\d.-]+\s*m\s*[\d.-]+[ ,]+[\d.-]+\s*v\s*[\d.-]+\s*$/i,
] as const

/** 含半角或全角加号的文本 */
const PLUS_TEXT_PATTERN = /[+＋]/

/** 范围内的全部文本节点 */
function textNodesIn(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) {
    nodes.push(walker.currentNode as Text)
  }
  return nodes
}

/**
 * 范围内呈现「+」的元素：写了加号的文本节点的父元素，以及十字形的 SVG 路径。
 * 图标按路径形状判定而不是比对固定坐标，换一套尺寸的同形「+」同样会被识别。
 */
function plusGlyphElementsIn(root: ParentNode): Array<HTMLElement | SVGElement> {
  const found: Array<HTMLElement | SVGElement> = []
  for (const node of textNodesIn(root)) {
    if (PLUS_TEXT_PATTERN.test(node.data)) {
      // SVG 内文本节点的父元素是 SVGElement，因此按 Element 判断而不沿用 parentElement 的字面类型
      const owner: Element | null = node.parentElement
      if (owner instanceof HTMLElement || owner instanceof SVGElement) {
        found.push(owner)
      }
    }
  }
  for (const path of Array.from(root.querySelectorAll('path'))) {
    const d = path.getAttribute('d') ?? ''
    if (PLUS_PATH_PATTERNS.some((pattern) => pattern.test(d))) {
      found.push(path)
    }
  }
  return found
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  // 锁定离线 Mock 分支，起始页底部不出现模式下拉，渲染结果与开发者本机 .env 无关
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

function renderLanding() {
  const rendered = render(<App />)
  const landing = rendered.container.querySelector('main.landing')
  expect(landing).not.toBeNull()
  return { ...rendered, landing: landing as HTMLElement }
}

describe('起始页空白画布入口去重（#162）', () => {
  it('起始页只有一个空白画布入口「从空白画布开始」，且不带「+」', () => {
    const { landing } = renderLanding()

    // 「空白画布」类按钮只剩一个：输入框下方的「从空白画布开始」胶囊
    const blankButtons = screen.getAllByRole('button', { name: /空白画布/ })
    expect(blankButtons).toHaveLength(1)
    const entry = blankButtons[0]!
    expect(entry).toHaveClass('landing-blank')
    expect(entry).toHaveTextContent('从空白画布开始')

    // 输入框内带「+」的「新建空白画布」磁贴已移除
    expect(screen.queryByRole('button', { name: '新建空白画布' })).toBeNull()
    expect(landing.querySelector('.landing-attach')).toBeNull()

    // 保留下来的入口既没有「+」图标，也没有「+」文本
    expect(plusGlyphElementsIn(entry)).toEqual([])
    expect(entry.textContent ?? '').not.toMatch(PLUS_TEXT_PATTERN)
  })

  it('输入框内唯一的「+」是「添加上下文」，起始页主区域没有第二个「+」', () => {
    const { landing } = renderLanding()

    const prompt = landing.querySelector('.landing-prompt')
    expect(prompt).not.toBeNull()
    const addContextButton = within(prompt as HTMLElement).getByTestId('composer-add-context-btn')

    // 判定口径自检：「添加上下文」按钮自身确实被识别为带「+」，下面的断言不是空转
    const addButtonGlyphs = plusGlyphElementsIn(addContextButton)
    expect(addButtonGlyphs).toHaveLength(1)

    // 输入框内全部「+」都落在「添加上下文」按钮里，没有第二个
    const promptGlyphs = plusGlyphElementsIn(prompt as HTMLElement)
    expect(promptGlyphs).toHaveLength(1)
    for (const glyph of promptGlyphs) {
      expect(addContextButton).toContainElement(glyph)
    }

    // 输入框之外（示例胶囊、空白画布入口等）同样没有「+」
    expect(plusGlyphElementsIn(landing)).toHaveLength(1)
    expect(addContextButton).toContainElement(plusGlyphElementsIn(landing)[0]!)
  })

  it('点击唯一的空白画布入口后进入空白画布工作区，起始页随之卸载', () => {
    renderLanding()

    fireEvent.click(screen.getByRole('button', { name: '从空白画布开始' }))

    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    expect(document.querySelector('main.landing')).toBeNull()
    expect(screen.queryByRole('button', { name: /空白画布/ })).toBeNull()
    expect(document.querySelectorAll('.canvas-frame svg g[data-element-id]')).toHaveLength(0)
  })
})
