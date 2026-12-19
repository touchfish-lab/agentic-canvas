import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { CanvasElement } from '../../shared/element'
import { createHlc } from '../../shared/transaction'
import {
  computeCanvasSurfaceBounds,
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
} from '../canvasBounds'
import { createCanvasStore } from '../store'
import { CanvasView } from '../renderer/CanvasView'
import { InlineTextEditor } from '../interactions/InlineTextEditor'

afterEach(() => {
  cleanup()
})

function box(id: string, x: number, y: number, width = 160, height = 80): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width, height },
    text: id,
    style: {},
  }
}

describe('computeCanvasSurfaceBounds · 自适应无限扩张画布边界（#310）', () => {
  it('空画布与常规安全区内元素严格保持 1200×800', () => {
    expect(computeCanvasSurfaceBounds([])).toEqual({
      x: 0,
      y: 0,
      width: DEFAULT_CANVAS_WIDTH,
      height: DEFAULT_CANVAS_HEIGHT,
    })
    expect(computeCanvasSurfaceBounds([box('a', 100, 120), box('b', 900, 600)])).toEqual({
      x: 0,
      y: 0,
      width: 1200,
      height: 800,
    })
  })

  it('元素超出右侧或底侧时自动向正方向扩张并留出呼吸边距', () => {
    const bounds = computeCanvasSurfaceBounds([box('far', 1800, 960, 200, 100)])
    expect(bounds.x).toBe(0)
    expect(bounds.y).toBe(0)
    expect(bounds.width).toBeGreaterThanOrEqual(2000 + 160)
    expect(bounds.height).toBeGreaterThanOrEqual(1060 + 160)
  })

  it('元素位于负坐标时自动向负方向扩张并覆盖负区', () => {
    const bounds = computeCanvasSurfaceBounds([box('neg', -240, -120, 160, 80)])
    expect(bounds.x).toBeLessThanOrEqual(-240 - 160)
    expect(bounds.y).toBeLessThanOrEqual(-120 - 160)
    expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(1200)
    expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(800)
  })

  it('CanvasView 使用动态 originX/originY 与扩张宽高同步 viewBox 及背景覆盖', () => {
    const store = createCanvasStore()
    const el = box('wide', -160, 900, 240, 80)
    store.applyTransaction({
      id: 'tx-bounds',
      origin: 'agent',
      actorId: 'agent',
      episode: 'ep-bounds',
      hlc: createHlc(1_000, 1),
      operations: [{ kind: 'create', element: el }],
    })
    const surface = computeCanvasSurfaceBounds(Object.values(store.getDocument().elements))
    const { container } = render(
      <CanvasView
        store={store}
        originX={surface.x}
        originY={surface.y}
        width={surface.width}
        height={surface.height}
      />,
    )
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('viewBox')).toBe(
      `${surface.x} ${surface.y} ${surface.width} ${surface.height}`,
    )
    const bg = container.querySelector('[data-role="canvas-background"]')
    expect(Number(bg?.getAttribute('x'))).toBe(surface.x)
    expect(Number(bg?.getAttribute('y'))).toBe(surface.y)
    expect(Number(bg?.getAttribute('width'))).toBe(surface.width)
    expect(Number(bg?.getAttribute('height'))).toBe(surface.height)
  })

  it('画板向负坐标扩张再收回时，原编辑器保持焦点、草稿和选区', () => {
    const store = createCanvasStore()
    const view = (originX: number, originY: number) => (
      <CanvasView store={store} originX={originX} originY={originY}>
        <InlineTextEditor
          point={{ x: 120, y: 90 }}
          initialValue="原文"
          onCommit={() => {}}
          onCancel={() => {}}
        />
      </CanvasView>
    )
    const { rerender, getByTestId } = render(view(0, 0))
    const editor = getByTestId('inline-text-editor') as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: '未提交的草稿' } })
    editor.setSelectionRange(1, 4)
    for (const [x, y] of [
      [-240, 0],
      [-240, -160],
      [0, 0],
    ]) {
      rerender(view(x, y))
      expect(getByTestId('inline-text-editor')).toBe(editor)
      expect(editor).toHaveFocus()
      expect(editor).toHaveValue('未提交的草稿')
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([1, 4])
      expect(editor.parentElement).toHaveStyle({ left: -x + 'px', top: -y + 'px' })
    }
  })
})
