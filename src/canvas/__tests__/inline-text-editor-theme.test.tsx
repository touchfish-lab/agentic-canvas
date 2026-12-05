/**
 * 就地文本编辑器配色跟随画布视觉主题(issue #164)。
 *
 * 锁定三件事:
 * 1) 深色预设下编辑框为深底浅字, 不再突兀变成白底;
 * 2) 浅色预设下保持白底深字, 未传主题时与改动前完全一致(回落默认浅色画布主题);
 * 3) 8 套预设下编辑态文字对比度均不低于 4.5:1, 且跟随主题不改变提交 / 取消行为。
 */

import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { InlineTextEditor, type InlineTextEditorProps } from '../interactions/InlineTextEditor'
import { DEFAULT_CANVAS_VISUAL_THEME } from '../renderer/theme'
import { DARK_THEME_PRESETS, LIGHT_THEME_PRESETS, THEME_PRESETS } from '../../app/themePresets'

afterEach(cleanup)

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

/** 解析 #rrggbb 或 rgb(r, g, b) */
function parseColor(value: string): readonly [number, number, number] {
  const trimmed = value.trim()
  const hex = /^#([0-9a-f]{6})$/i.exec(trimmed)
  if (hex !== null) {
    const digits = hex[1]!
    const channel = (offset: number) => Number.parseInt(digits.slice(offset, offset + 2), 16)
    return [channel(0), channel(2), channel(4)]
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(trimmed)
  if (rgb !== null) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  }
  throw new Error(`无法解析颜色值: ${value}`)
}

/** WCAG 2.x 相对亮度 */
function relativeLuminance(rgb: readonly [number, number, number]): number {
  const channel = (value: number) => {
    const scaled = value / 255
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2
  }
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
}

/** WCAG 2.x 对比度 */
function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(parseColor(foreground))
  const backgroundLuminance = relativeLuminance(parseColor(background))
  return (
    (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
    (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
  )
}

function renderEditor(props: Partial<InlineTextEditorProps> = {}) {
  const committed: string[] = []
  const cancelled: number[] = []
  const view = render(
    <InlineTextEditor
      point={{ x: 0, y: 0 }}
      onCommit={(text) => committed.push(text)}
      onCancel={() => cancelled.push(1)}
      {...props}
    />,
  )
  const editor = view.getByTestId('inline-text-editor') as HTMLTextAreaElement
  return { view, editor, committed, cancelled }
}

/** 读取编辑框实际生效的底色与文字色(行内样式, 归一化后便于比较) */
function readEditorColors(editor: HTMLTextAreaElement): {
  readonly background: string
  readonly text: string
} {
  return {
    background: normalizeColor('backgroundColor', editor.style.backgroundColor),
    text: normalizeColor('color', editor.style.color),
  }
}

describe('就地文本编辑器配色跟随画布视觉主题(issue #164)', () => {
  it('未传入画布主题时回落默认浅色画布主题, 保持白底深字', () => {
    const { editor } = renderEditor()
    const { background, text } = readEditorColors(editor)

    expect(background).toBe(
      normalizeColor('backgroundColor', DEFAULT_CANVAS_VISUAL_THEME.background),
    )
    expect(text).toBe(normalizeColor('color', DEFAULT_CANVAS_VISUAL_THEME.textColor))
    // 改动前的写死取值: 白底 + 深墨色文字
    expect(DEFAULT_CANVAS_VISUAL_THEME.background.toLowerCase()).toBe('#ffffff')
    expect(DEFAULT_CANVAS_VISUAL_THEME.textColor.toLowerCase()).toBe('#1e293b')
  })

  it.each(THEME_PRESETS)('$id 预设下编辑框底色与文字色取自画布主题', (preset) => {
    const { editor } = renderEditor({ canvasTheme: preset.canvas })

    expect(readEditorColors(editor)).toEqual({
      background: normalizeColor('backgroundColor', preset.canvas.background),
      text: normalizeColor('color', preset.canvas.textColor),
    })
  })

  it.each(DARK_THEME_PRESETS)('深色预设 $id 下编辑框为深底浅字', (preset) => {
    const { editor } = renderEditor({ canvasTheme: preset.canvas })
    const { background, text } = readEditorColors(editor)

    expect(relativeLuminance(parseColor(background))).toBeLessThan(0.1)
    expect(relativeLuminance(parseColor(text))).toBeGreaterThan(0.7)
  })

  it.each(LIGHT_THEME_PRESETS)('浅色预设 $id 下保持白底深字', (preset) => {
    const { editor } = renderEditor({ canvasTheme: preset.canvas })
    const { background, text } = readEditorColors(editor)

    expect(relativeLuminance(parseColor(background))).toBeGreaterThan(0.8)
    expect(relativeLuminance(parseColor(text))).toBeLessThan(0.2)
  })

  it.each(THEME_PRESETS)('$id 预设下编辑态文字对比度不低于 4.5:1', (preset) => {
    const { editor } = renderEditor({ canvasTheme: preset.canvas })
    const { background, text } = readEditorColors(editor)

    expect(contrastRatio(text, background)).toBeGreaterThanOrEqual(4.5)
  })

  it('显式传入 color 时以调用方指定的文字色为准', () => {
    const espresso = THEME_PRESETS.find((preset) => preset.id === 'warm-espresso')!
    const { editor } = renderEditor({ canvasTheme: espresso.canvas, color: '#fef3c7' })

    expect(readEditorColors(editor)).toEqual({
      background: normalizeColor('backgroundColor', espresso.canvas.background),
      text: normalizeColor('color', '#fef3c7'),
    })
  })

  it('跟随主题不改变交互行为: 深色主题下 Enter 提交、Escape 取消、失焦提交', () => {
    const graphite = THEME_PRESETS.find((preset) => preset.id === 'linear-graphite')!
    const first = renderEditor({ canvasTheme: graphite.canvas, initialValue: '原标签' })
    fireEvent.change(first.editor, { target: { value: '深色主题下改名' } })
    fireEvent.keyDown(first.editor, { key: 'Enter' })
    expect(first.committed).toEqual(['深色主题下改名'])
    expect(first.cancelled).toEqual([])
    first.view.unmount()

    const second = renderEditor({ canvasTheme: graphite.canvas })
    fireEvent.keyDown(second.editor, { key: 'Escape' })
    expect(second.committed).toEqual([])
    expect(second.cancelled).toEqual([1])
    second.view.unmount()

    const third = renderEditor({ canvasTheme: graphite.canvas })
    fireEvent.change(third.editor, { target: { value: '失焦提交' } })
    fireEvent.blur(third.editor)
    expect(third.committed).toEqual(['失焦提交'])
  })
})
