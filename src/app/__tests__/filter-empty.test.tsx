import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { Inspector } from '../ui/Inspector'
import { AuditTimeline } from '../ui/AuditTimeline'
afterEach(cleanup)
it('图层无匹配与空画布使用不同说明', () => {
  const elements = Array.from({ length: 4 }, (_, i) => ({
    type: 'text' as const,
    id: String(i),
    text: '测试',
    position: { x: i, y: 0 },
    size: { width: 40, height: 40 },
    style: {},
  }))
  render(<Inspector elements={elements} highlightedIds={[]} onSelect={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('搜索图层元素'), { target: { value: '找不到' } })
  expect(screen.getByText(/没有匹配的图层/)).toBeInTheDocument()
})
it('轨迹筛选无匹配时提示清除筛选', () => {
  render(
    <AuditTimeline
      summary={{
        entries: [],
        counts: { total: 0, user: 0, agent: 0, remote: 0 },
        revertedEpisodes: new Set(),
      }}
      filterElementId={null}
      onClearElementFilter={vi.fn()}
      onFocusElements={vi.fn()}
      onRevertEpisode={vi.fn()}
    />,
  )
  expect(screen.getByText('暂无修改记录')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('搜索轨迹'), { target: { value: '查找' } })
  expect(screen.getByText('没有匹配的修改记录')).toBeInTheDocument()
})
