// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { buildShapeElement } from '../../../canvas/interactions/userTransactions'
import { App } from '../../App'
import {
  computeSizeMatchUpdates,
  computeTidyArrangeUpdates,
  layoutSelection,
} from '../layoutHelpers'

afterEach(cleanup)

const cards = Array.from({ length: 15 }, (_, i) => ({
  ...buildShapeElement({ x: (i % 5) * 260, y: 150 + Math.floor(i / 5) * 180 }, 'rectangle', `${i}`),
  size: { width: 220, height: 140 },
}))

it.each([0, 1000])('保护 y=%i 的宽幅矩形标题，统一尺寸和网格均只处理便签', (y) => {
  const banner = {
    ...buildShapeElement({ x: 120, y }, 'rectangle', '下一代 AI 白板 · 15 个惊艳创意'),
    size: { width: 600, height: 110 },
  }
  const selection = [banner, ...cards]
  expect(layoutSelection(selection)).toEqual(cards)
  expect(computeSizeMatchUpdates(selection, 'match-width')).toEqual([])
  expect(computeSizeMatchUpdates(selection, 'match-size')).toEqual([])
  const grid = computeTidyArrangeUpdates(selection, 'tidy-grid')
  expect(grid).toEqual(computeTidyArrangeUpdates(cards, 'tidy-grid'))
  expect(grid.length).toBeGreaterThan(0)
  const column = { ...banner, position: { x: 1400, y: 150 } }
  expect(layoutSelection([column, ...cards])).toContain(column)
})

it('显示连续排版提示，Shift 连续执行两次操作，普通点击收起', async () => {
  window.localStorage.clear()
  render(<App autoSyncProviderSettings={false} />)
  const create = await screen.findByTestId('toolbar-create-rectangle')
  for (let i = 0; i < 3; i++) fireEvent.doubleClick(create)
  fireEvent.keyDown(document.body, { key: 'a', metaKey: true })
  fireEvent.click(await screen.findByTestId('selection-layout-toggle'))
  const panel = screen.getByTestId('selection-layout-popover')
  expect(panel.textContent).toContain('按住 Shift 点击可连续排版不收起')
  for (const action of ['layout-align-left', 'layout-dist-y']) {
    fireEvent.click(screen.getByTestId(action), { shiftKey: true })
    expect(screen.getByTestId('selection-layout-popover')).toBe(panel)
  }
  fireEvent.click(screen.getByTestId('layout-match-width'))
  expect(screen.queryByTestId('selection-layout-popover')).toBeNull()
})
