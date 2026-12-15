// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { serializeCanvasSvg } from '../export'
import { computeEqualSpacingSnap } from '../interactions/equalSpacingSnap'
import { buildShapeElement, buildUserCreateTransaction } from '../interactions/userTransactions'
import { CanvasView } from '../renderer/CanvasView'
import { createCanvasStore } from '../store'
import {
  computeMultiAlignUpdates,
  computeSizeMatchUpdates,
  computeTidyArrangeUpdates,
} from '../../app/ui/layoutHelpers'
import { App } from '../../app/App'

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('等距磁吸与多选几何排版算法（#238）', () => {
  it('只选择分区内的部分卡片时不遮挡未选中的便签', () => {
    const frame = {
      ...buildShapeElement({ x: 0, y: 0 }, 'rectangle', '分区'),
      size: { width: 360, height: 480 },
    }
    const cards = [
      buildShapeElement({ x: 20, y: 186 }, 'rectangle', 'A'),
      buildShapeElement({ x: 40, y: 336 }, 'rectangle', 'B'),
    ]
    const fixed = buildShapeElement({ x: 40, y: 44 }, 'rectangle', '保留')
    const grid = (others: typeof cards) =>
      computeTidyArrangeUpdates(cards, 'tidy-grid', {
        visibleElements: [...cards, frame, ...others],
      })
    expect(grid([])).toHaveLength(2)
    expect(grid([fixed])).toEqual([])
  })

  it('支持右侧顺延、左侧顺延与中间插入等距磁吸及像素间距标尺', () => {
    const nodeA = { ...buildShapeElement({ x: 100, y: 160 }, 'rectangle', 'A'), id: 'el-a' } // x: 100..240
    const nodeB = { ...buildShapeElement({ x: 300, y: 160 }, 'rectangle', 'B'), id: 'el-b' } // x: 300..440 (gap = 60)

    // 1. 右侧顺延：目标 x = 440 + 60 = 500；拖到 x = 497 (偏差 +3 <= 5px)
    const rightSnap = computeEqualSpacingSnap(
      { x: 497, y: 162, width: 140, height: 80 },
      [nodeA, nodeB],
      5,
    )
    expect(rightSnap.dx).toBe(3)
    expect(rightSnap.guides).toHaveLength(2)
    expect(rightSnap.guides[0]?.gap).toBe(60)
    expect(rightSnap.guides[1]?.gap).toBe(60)

    // 2. 中间插入：A (100..240) 与 Far (580..720) 间距 340；插入宽 140 的块 -> 两侧等距各 100，目标 x = 340
    const nodeFar = { ...buildShapeElement({ x: 580, y: 160 }, 'rectangle', 'Far'), id: 'el-far' }
    const midSnap = computeEqualSpacingSnap(
      { x: 343, y: 160, width: 140, height: 80 },
      [nodeA, nodeFar],
      5,
    )
    expect(midSnap.dx).toBe(-3)
    expect(midSnap.guides).toHaveLength(2)
    expect(midSnap.guides[0]?.gap).toBe(100)
    expect(midSnap.guides[1]?.gap).toBe(100)
  })

  it('支持 1600x1000 全幅对齐、最大包络尺寸统一与紧凑网格整理', () => {
    const n1 = {
      ...buildShapeElement({ x: 1320, y: 200 }, 'rectangle', '右翼节点 1'),
      size: { width: 160, height: 64 },
    }
    const n2 = {
      ...buildShapeElement({ x: 1380, y: 310 }, 'rectangle', '右翼节点 2'),
      size: { width: 210, height: 90 },
    }
    const n3 = {
      ...buildShapeElement({ x: 640, y: 250 }, 'rectangle', '中路节点 3'),
      size: { width: 150, height: 70 },
    }
    const n4 = {
      ...buildShapeElement({ x: 880, y: 410 }, 'rectangle', '中路节点 4'),
      size: { width: 175, height: 76 },
    }

    // 1600 宽度右对齐不再被旧版 1200 上限截断（maxX = 1380 + 210 = 1590 -> n1 nextX = 1590 - 160 = 1430）
    const rightAligned = computeMultiAlignUpdates([n1, n2], 'right')
    expect(rightAligned).toEqual([{ elementId: n1.id, patch: { position: { x: 1430, y: 200 } } }])

    // 统一尺寸对齐最大宽高 (210 x 90)
    const sizeMatched = computeSizeMatchUpdates([n1, n2, n3], 'match-size')
    expect(sizeMatched).toHaveLength(2)
    expect(sizeMatched[0]?.patch).toEqual({ size: { width: 210, height: 90 } })

    // 紧凑 2x2 网格整理
    const gridded = computeTidyArrangeUpdates([n1, n2, n3, n4], 'tidy-grid')
    expect(gridded.length).toBeGreaterThan(0)
  })
})

describe('CanvasView 拖拽间距标尺渲染与 SelectionToolbar 智能排版面板集成（#238）', () => {
  it('拖拽命中等距时渲染 spacing-guide 与 px 胶囊，导出与松手自动清除', async () => {
    const store = createCanvasStore()
    const a = { ...buildShapeElement({ x: 100, y: 140 }, 'rectangle', '卡片 A'), id: 'el-a' }
    const b = { ...buildShapeElement({ x: 300, y: 140 }, 'rectangle', '卡片 B'), id: 'el-b' }
    const c = { ...buildShapeElement({ x: 620, y: 140 }, 'rectangle', '卡片 C'), id: 'el-c' }
    store.applyTransaction(buildUserCreateTransaction([a, b, c]))

    const onElementMove = vi.fn()
    const { container } = render(<CanvasView store={store} onElementMove={onElementMove} />)
    const svg = container.querySelector('svg')!
    const groupC = container.querySelector('[data-element-id="el-c"]')!

    // 从 C 初始位置 (620, 140) 向左拖 -118px -> x = 502（距等距目标 500 仅 2px <= 5px）
    fireEvent.pointerDown(groupC, { clientX: 650, clientY: 170, pointerId: 1 })
    fireEvent.pointerMove(svg, { clientX: 532, clientY: 170, pointerId: 1 })

    await waitFor(() => {
      expect(container.querySelectorAll('[data-role="spacing-guide"]')).toHaveLength(2)
    })
    expect(svg.textContent).toContain('60 px')

    // 导出 SVG 时自动剔除 guides 层内的等距标尺
    const exported = serializeCanvasSvg(svg)
    expect(exported).not.toContain('spacing-guide')
    expect(exported).not.toContain('60 px')

    // 松手提交精确磁吸后的 x = 500 并清空标尺
    fireEvent.pointerUp(svg, { clientX: 532, clientY: 170, pointerId: 1 })
    expect(onElementMove).toHaveBeenCalledWith('el-c', { x: 500, y: 140 })
    expect(container.querySelectorAll('[data-role="spacing-guide"]')).toHaveLength(0)
  })

  it('多选节点后点击工具条「排版」展开浮层，支持统一尺寸、横向成行整理与 Escape 收起保留选区', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))

    // 全选 3 个图形节点
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true, bubbles: true })
    const layoutBtn = await screen.findByTestId('selection-layout-toggle')
    fireEvent.click(layoutBtn)

    const popover = screen.getByTestId('selection-layout-popover')
    expect(popover).toBeTruthy()
    expect(screen.getByTestId('layout-dist-x')).not.toBeDisabled()

    fireEvent.click(screen.getByTestId('layout-match-size'), { shiftKey: true })
    fireEvent.click(screen.getByTestId('layout-tidy-row'), { shiftKey: true })

    // 按 Escape 仅收起排版浮层，不清空当前 3 个节点的选区
    fireEvent.keyDown(popover, { key: 'Escape', bubbles: true })
    await waitFor(() => {
      expect(screen.queryByTestId('selection-layout-popover')).toBeNull()
    })
    expect(container.querySelector('.selbar-count')?.textContent).toBe('已选 3')
  })
})

it('仅选 2 至 3 个文本元素仍允许统一至选区的实际最大尺寸', () => {
  const labels = [120, 140, 510].map((width, i) => ({
    id: 'text-' + i,
    type: 'text' as const,
    text: '注释' + i,
    style: {},
    size: { width, height: 40 },
    position: { x: 80, y: 80 * i },
  }))
  for (const count of [2, 3]) {
    const selection = labels.slice(-count)
    const updates = computeSizeMatchUpdates(selection, 'match-size')
    expect(updates).toHaveLength(count - 1)
    for (const item of updates) expect(item.patch.size).toEqual({ width: 510, height: 40 })
  }
})
