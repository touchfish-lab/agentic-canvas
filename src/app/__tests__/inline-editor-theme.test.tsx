/**
 * 就地编辑器主题接线(issue #164):App 必须把当前生效主题的画布视觉配置传给行内编辑器,
 * 深色主题下双击节点进入编辑不再突兀变成白底, 浅色主题下保持白底深字。
 *
 * 组件级配色规则见 src/canvas/__tests__/inline-text-editor-theme.test.tsx,
 * 这里只锁「App 是否把生效主题接到了编辑器上」以及编辑行为不受影响。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { App } from '../App'
import { getThemePreset } from '../themePresets'

type ColorProperty = 'color' | 'backgroundColor'

/** 借助探针元素按同一套解析口径归一化颜色值, 避免测试依赖 #rrggbb 与 rgb() 的写法差异 */
function normalizeColor(property: ColorProperty, value: string): string {
  const probe = document.createElement('span')
  probe.style[property] = value
  document.body.append(probe)
  const normalized = probe.style[property]
  probe.remove()
  return normalized
}

function mockPrefersColorScheme(prefersDark: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  })
}

async function enterBlankWorkspace() {
  const rendered = render(<App autoSyncProviderSettings={false} />)
  fireEvent.click(await screen.findByRole('button', { name: /从空白画布开始/ }))
  await screen.findByTestId('right-workbench')
  return rendered
}

/** 双击画布上第一个元素进入就地编辑, 返回行内编辑框 */
function openInlineEditorForFirstElement(): HTMLTextAreaElement {
  fireEvent.dblClick(document.querySelector('[data-element-id]') as Element)
  return screen.getByTestId('inline-text-editor') as HTMLTextAreaElement
}

/** 读取画布上第一个元素的节点文字(元素分组内还带有归因角标, 只取文字标签本身) */
function readFirstElementLabel(): string | undefined {
  return document.querySelector('[data-element-id] [data-role="element-label"]')?.textContent
}

describe('就地编辑器主题接线(issue #164)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
    mockPrefersColorScheme(false)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('深色主题下双击图形进入就地编辑: 编辑框深底浅字, 提交后关闭并更新节点文字', async () => {
    mockPrefersColorScheme(true)
    await enterBlankWorkspace()
    const graphite = getThemePreset('linear-graphite')
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))

    const editor = openInlineEditorForFirstElement()
    expect(normalizeColor('backgroundColor', editor.style.backgroundColor)).toBe(
      normalizeColor('backgroundColor', graphite.canvas.background),
    )
    expect(normalizeColor('color', editor.style.color)).toBe(
      normalizeColor('color', graphite.canvas.textColor),
    )

    fireEvent.change(editor, { target: { value: '深色主题下改名' } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(screen.queryByTestId('inline-text-editor')).toBeNull()
    expect(readFirstElementLabel()).toBe('深色主题下改名')
  })

  it('浅色主题下双击文本进入就地编辑: 保持白底深字, 取消后节点文字不变', async () => {
    await enterBlankWorkspace()
    const daylight = getThemePreset('swiss-daylight')
    fireEvent.click(screen.getByTestId('toolbar-create-text'))
    const originalText = readFirstElementLabel()

    const editor = openInlineEditorForFirstElement()
    expect(normalizeColor('backgroundColor', editor.style.backgroundColor)).toBe(
      normalizeColor('backgroundColor', daylight.canvas.background),
    )
    expect(normalizeColor('color', editor.style.color)).toBe(
      normalizeColor('color', daylight.canvas.textColor),
    )

    fireEvent.keyDown(editor, { key: 'Escape' })
    expect(screen.queryByTestId('inline-text-editor')).toBeNull()
    expect(readFirstElementLabel()).toBe(originalText)
  })

  it('双击空白新建文本时, 编辑框同样跟随当前画布主题', async () => {
    mockPrefersColorScheme(true)
    await enterBlankWorkspace()
    const graphite = getThemePreset('linear-graphite')

    fireEvent.dblClick(document.querySelector('[data-role="canvas-background"]') as Element, {
      clientX: 260,
      clientY: 180,
    })
    const editor = screen.getByTestId('inline-text-editor') as HTMLTextAreaElement
    expect(normalizeColor('backgroundColor', editor.style.backgroundColor)).toBe(
      normalizeColor('backgroundColor', graphite.canvas.background),
    )
    expect(normalizeColor('color', editor.style.color)).toBe(
      normalizeColor('color', graphite.canvas.textColor),
    )

    fireEvent.change(editor, { target: { value: '深色主题下新建文本' } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(readFirstElementLabel()).toBe('深色主题下新建文本')
  })
})
