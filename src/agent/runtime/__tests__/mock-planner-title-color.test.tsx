/**
 * 离线智能规划器生成元素的文字色契约（issue #143）：
 * 1) 标题文本元素不写死文字色，由渲染层回退到当前画布视觉主题的文字色；
 * 2) 步骤图形自带实色底，继续保持显式配色，不随主题变化；
 * 3) 8 套预设下标题文字与画布底色都满足 WCAG AA（≥ 4.5:1）。
 */

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import { THEME_PRESETS } from '../../../app/themePresets'
import { ElementView } from '../../../canvas/renderer/ElementView'
import type { CanvasVisualTheme } from '../../../canvas/renderer/theme'
import { createCanvasStore } from '../../../canvas/store'
import type { ShapeElement, TextElement } from '../../../shared/element'
import { AgentHarness } from '../../harness'

type CanvasStoreInstance = ReturnType<typeof createCanvasStore>

function makeHarness() {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const harness = new AgentHarness({
    runtime: panelDeps.runtime,
    executeTool: panelDeps.executeTool,
  })
  return { store, harness }
}

/** 跑完一轮指令（消费完事件流），返回本轮出现过的事件类型 */
async function runTurn(harness: AgentHarness, message: string): Promise<ReadonlySet<string>> {
  const kinds = new Set<string>()
  for await (const event of harness.send(message)) {
    kinds.add(event.kind)
  }
  return kinds
}

function textElements(store: CanvasStoreInstance): readonly TextElement[] {
  return Object.values(store.getDocument().elements).filter(
    (element): element is TextElement => element.type === 'text',
  )
}

function shapeElements(store: CanvasStoreInstance): readonly ShapeElement[] {
  return Object.values(store.getDocument().elements).filter(
    (element): element is ShapeElement => element.type === 'shape',
  )
}

/** 把 #rgb / #rrggbb / rgb() / rgba() 统一成小写 #rrggbb，便于比较内联颜色 */
function toHex(color: string): string {
  const value = color.trim().toLowerCase()
  const hex3 = /^#([0-9a-f]{3})$/.exec(value)
  if (hex3) {
    return `#${hex3[1]!
      .split('')
      .map((char) => char + char)
      .join('')}`
  }
  const functional = /^rgba?\(([^)]+)\)$/.exec(value)
  if (functional) {
    const channels = functional[1]!.split(/[,\s/]+/).map(Number)
    const digits = channels
      .slice(0, 3)
      .map((channel) => Math.round(channel).toString(16).padStart(2, '0'))
    return `#${digits.join('')}`
  }
  return value
}

/** WCAG 2.x 相对亮度与对比度（入参为 #rrggbb） */
function luminance(hex: string): number {
  const channel = (value: number) => {
    const s = value / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const r = Number.parseInt(hex.slice(1, 3), 16)
  const g = Number.parseInt(hex.slice(3, 5), 16)
  const b = Number.parseInt(hex.slice(5, 7), 16)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(foreground: string, background: string): number {
  const a = luminance(toHex(foreground))
  const b = luminance(toHex(background))
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** 渲染单个文本元素，返回节点标题文字的内联颜色（统一成 #rrggbb） */
function renderTitleLabelColor(element: TextElement, canvasTheme: CanvasVisualTheme): string {
  const { container } = render(
    <svg>
      <ElementView
        element={element}
        elements={{ [element.id]: element }}
        highlighted={false}
        focused={false}
        canvasTheme={canvasTheme}
      />
    </svg>,
  )
  const label = container.querySelector<HTMLDivElement>('[data-role="element-label"]')
  return toHex(label?.style.color ?? '')
}

function makeTitle(): TextElement {
  return {
    id: 'el-title',
    type: 'text',
    position: { x: 400, y: 70 },
    size: { width: 400, height: 40 },
    text: 'Mock 示例流程',
    style: { fontSize: 18, textAlign: 'center' },
  }
}

afterEach(() => {
  cleanup()
})

describe('Mock 规划器标题元素不写死文字色', () => {
  it('空白画布首轮生成的标题文本元素样式不含 color，字号与对齐保持不变', async () => {
    const { store, harness } = makeHarness()

    const kinds = await runTurn(harness, '生成示例流程图')
    expect(kinds.has('turn-finished')).toBe(true)
    expect(kinds.has('turn-failed')).toBe(false)
    const texts = textElements(store)

    expect(Object.keys(store.getDocument().elements)).toHaveLength(6)
    expect(texts).toHaveLength(1)
    const title = texts[0]!
    expect(title.text).toBe('Mock 示例流程')
    expect(title.style).not.toHaveProperty('color')
    expect(title.style.fontSize).toBe(18)
    expect(title.style.textAlign).toBe('center')
    // 写死值一旦回流应当立刻被发现
    expect(JSON.stringify(title.style)).not.toContain('#1d232b')
  })

  it('非空画布追加创建的标题文本元素同样不含 color', async () => {
    const { store, harness } = makeHarness()

    await runTurn(harness, '生成示例流程图')
    await runTurn(harness, '绘制审批流图')

    const texts = textElements(store)
    expect(texts).toHaveLength(2)
    for (const title of texts) {
      expect(title.style).not.toHaveProperty('color')
    }
  })

  it('步骤图形继续保留显式实色配色，不随画布主题变化', async () => {
    const { store, harness } = makeHarness()

    await runTurn(harness, '生成示例流程图')
    const shapes = shapeElements(store)

    expect(shapes).toHaveLength(3)
    for (const shape of shapes) {
      expect(shape.style.fill).toBe('#e8f2ef')
      expect(shape.style.color).toBe('#24312e')
    }
  })
})

describe('标题文字色随画布视觉主题回退', () => {
  it('元素自带 color 时以元素为准（尊重显式改色）', () => {
    const base = makeTitle()
    const explicitTitle: TextElement = { ...base, style: { ...base.style, color: '#123456' } }
    expect(renderTitleLabelColor(explicitTitle, THEME_PRESETS[0]!.canvas)).toBe('#123456')
  })

  it('8 套预设下标题文字均取各自画布主题的文字色', () => {
    expect(THEME_PRESETS).toHaveLength(8)
    for (const preset of THEME_PRESETS) {
      expect(renderTitleLabelColor(makeTitle(), preset.canvas), `${preset.id} 的标题文字色`).toBe(
        toHex(preset.canvas.textColor),
      )
    }
  })

  it('8 套预设下标题文字与画布底色对比度均不低于 4.5:1', () => {
    for (const preset of THEME_PRESETS) {
      const ratio = contrast(preset.canvas.textColor, preset.canvas.background)
      expect(ratio, `${preset.id} 标题文字对比度`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
