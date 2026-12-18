// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { CanvasHealthIssue } from '../../../tools/insights/diagnostics'
import { HealthCapsule } from '../HealthCapsule'

const SAMPLE_ISSUES: readonly CanvasHealthIssue[] = [
  {
    id: 'i-1',
    kind: 'isolated-node',
    severity: 'warning',
    title: '孤立图形节点',
    description: 'desc',
    elementIds: ['el-b'],
    suggestedPrompt: 'fix',
  },
  {
    id: 'i-2',
    kind: 'overlapping-nodes',
    severity: 'warning',
    title: '重叠遮挡',
    description: 'desc',
    elementIds: ['el-a', 'el-c'],
    suggestedPrompt: 'fix',
  },
  {
    id: 'i-3',
    kind: 'duplicate-text',
    severity: 'info',
    title: '重复文案',
    description: 'desc',
    elementIds: ['el-a', 'el-d'],
    suggestedPrompt: 'fix',
  },
  {
    id: 'i-4',
    kind: 'hierarchy-disorder',
    severity: 'warning',
    title: '层级混乱',
    description: 'desc',
    elementIds: ['el-c'],
    suggestedPrompt: 'fix',
  },
  {
    id: 'i-5',
    kind: 'empty-shape',
    severity: 'info',
    title: '空白图形',
    description: 'desc',
    elementIds: ['el-e'],
    suggestedPrompt: 'fix',
  },
]

describe('HealthCapsule 单元测试（#196）', () => {
  afterEach(() => {
    cleanup()
  })

  it('穿卡定位含连线，单项和全部 AI 修复只提交节点，纯穿卡不提供节点错开', () => {
    const locate = vi.fn(),
      fix = vi.fn(),
      quick = vi.fn()
    const issue = {
      ...SAMPLE_ISSUES[1]!,
      elementIds: ['edge', 'card'],
      repairElementIds: ['src', 'dst', 'card'],
      overlapNodeIds: [],
    }
    render(
      <HealthCapsule
        issues={[issue]}
        visible
        dismissedSignature={null}
        onHoverIssues={vi.fn()}
        onFixIssues={fix}
        onDismiss={vi.fn()}
        onLocateIssue={locate}
        onResolveOverlaps={quick}
      />,
    )
    fireEvent.click(screen.getByTestId('health-capsule-expand'))
    fireEvent.click(screen.getByTestId('health-issue-locate'))
    expect(locate).toHaveBeenCalledWith(['card', 'edge'])
    expect(screen.queryByTestId('health-issue-quickfix')).toBeNull()
    fireEvent.click(screen.getByTestId('health-issue-ai'))
    fireEvent.click(screen.getByTestId('health-capsule-fix'))
    expect(fix.mock.calls).toEqual([
      [['card', 'dst', 'src'], 'overlapping-nodes'],
      [['card', 'dst', 'src']],
    ])
  })

  it('零问题或未空闲时不渲染任何 DOM', () => {
    const { container, rerender } = render(
      <HealthCapsule
        issues={[]}
        visible
        dismissedSignature={null}
        onHoverIssues={vi.fn()}
        onFixIssues={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(container.firstChild).toBeNull()
    expect(screen.queryByTestId('health-capsule')).toBeNull()

    rerender(
      <HealthCapsule
        issues={SAMPLE_ISSUES}
        visible={false}
        dismissedSignature={null}
        onHoverIssues={vi.fn()}
        onFixIssues={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('展示问题总数与五类分类计数，支持悬停高亮、交给 AI 修复与按排序签名暂不提示', () => {
    const onHoverIssues = vi.fn()
    const onFixIssues = vi.fn()
    const onDismiss = vi.fn()

    const { rerender } = render(
      <HealthCapsule
        issues={SAMPLE_ISSUES}
        visible
        dismissedSignature={null}
        onHoverIssues={onHoverIssues}
        onFixIssues={onFixIssues}
        onDismiss={onDismiss}
      />,
    )

    const capsule = screen.getByTestId('health-capsule')
    expect(capsule.textContent).toContain('检出 5 处问题')
    expect(capsule.textContent).toContain('孤立 1 · 重叠 1 · 重复 1 · 层级 1 · 空白 1')
    expect(capsule).toHaveAttribute('data-signature', 'el-a,el-b,el-c,el-d,el-e')

    // hover 高亮去重排序后的全部问题元素
    fireEvent.mouseEnter(capsule)
    expect(onHoverIssues).toHaveBeenLastCalledWith(['el-a', 'el-b', 'el-c', 'el-d', 'el-e'])

    fireEvent.mouseLeave(capsule)
    expect(onHoverIssues).toHaveBeenLastCalledWith([])

    // 点击「交给 AI 修复」透传全部问题元素 ID
    fireEvent.click(screen.getByTestId('health-capsule-fix'))
    expect(onFixIssues).toHaveBeenCalledWith(['el-a', 'el-b', 'el-c', 'el-d', 'el-e'])

    // 点击 × 传递排序后的签名并抑制同签名展示
    fireEvent.click(screen.getByTestId('health-capsule-dismiss'))
    expect(onDismiss).toHaveBeenCalledWith('el-a,el-b,el-c,el-d,el-e')

    rerender(
      <HealthCapsule
        issues={SAMPLE_ISSUES}
        visible
        dismissedSignature="el-a,el-b,el-c,el-d,el-e"
        onHoverIssues={onHoverIssues}
        onFixIssues={onFixIssues}
        onDismiss={onDismiss}
      />,
    )
    expect(screen.queryByTestId('health-capsule')).toBeNull()

    // 问题元素集合变化后（新增 el-f）恢复显示
    rerender(
      <HealthCapsule
        issues={[
          ...SAMPLE_ISSUES,
          {
            id: 'i-6',
            kind: 'isolated-node',
            severity: 'warning',
            title: '新增孤立节点',
            description: 'desc',
            elementIds: ['el-f'],
            suggestedPrompt: 'fix',
          },
        ]}
        visible
        dismissedSignature="el-a,el-b,el-c,el-d,el-e"
        onHoverIssues={onHoverIssues}
        onFixIssues={onFixIssues}
        onDismiss={onDismiss}
      />,
    )
    expect(screen.getByTestId('health-capsule').textContent).toContain('检出 6 处问题')
  })

  it('卸载时清空悬停高亮，避免画布残留高亮或 data-focused', () => {
    const onHoverIssues = vi.fn()
    const { unmount } = render(
      <HealthCapsule
        issues={SAMPLE_ISSUES}
        visible
        dismissedSignature={null}
        onHoverIssues={onHoverIssues}
        onFixIssues={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )

    fireEvent.mouseEnter(screen.getByTestId('health-capsule'))
    expect(onHoverIssues).toHaveBeenLastCalledWith(['el-a', 'el-b', 'el-c', 'el-d', 'el-e'])

    unmount()
    expect(onHoverIssues).toHaveBeenLastCalledWith([])
  })
})

describe('HealthCapsule 可展开诊断面板（#293）', () => {
  afterEach(() => {
    cleanup()
  })

  function renderPanel(overrides: Partial<Parameters<typeof HealthCapsule>[0]> = {}) {
    const props = {
      issues: SAMPLE_ISSUES,
      visible: true,
      dismissedSignature: null,
      onHoverIssues: vi.fn(),
      onFixIssues: vi.fn(),
      onDismiss: vi.fn(),
      score: 46,
      onLocateIssue: vi.fn(),
      onResolveOverlaps: vi.fn(() => ({ ok: true })),
      onClearEmptyShapes: vi.fn(),
      ...overrides,
    }
    render(<HealthCapsule {...props} />)
    return props
  }

  it('空白按图形计数，展开后仍按类别展示并复核清理数量', () => {
    renderPanel({
      issues: [SAMPLE_ISSUES[1]!, { ...SAMPLE_ISSUES[4]!, elementIds: ['a', 'b'] }],
    })
    const capsule = screen.getByTestId('health-capsule')
    expect(capsule).toHaveAttribute('data-issue-count', '3')
    expect(capsule).toHaveTextContent('检出 3 处问题')
    expect(capsule).toHaveTextContent('重叠 1 · 空白 2')
    fireEvent.click(screen.getByTestId('health-capsule-expand'))
    expect(capsule).toHaveTextContent('检出 3 处问题')
    expect(screen.getAllByTestId('health-issue-card')).toHaveLength(2)
    fireEvent.click(screen.getByTestId('health-issue-clear'))
    expect(screen.getByTestId('health-issue-clear-confirm')).toHaveTextContent('删除 2 个')
  })

  it('默认收起，点击「详情」展开逐条问题卡片与健康度，再次点击收起', () => {
    renderPanel()
    expect(screen.queryByTestId('health-panel')).toBeNull()
    const toggle = screen.getByTestId('health-capsule-expand')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('health-capsule')).toHaveClass('is-expanded')
    expect(screen.getByTestId('health-panel-score').textContent).toContain('46')
    expect(screen.getAllByTestId('health-issue-card')).toHaveLength(SAMPLE_ISSUES.length)

    fireEvent.click(toggle)
    expect(screen.queryByTestId('health-panel')).toBeNull()
  })

  it('悬停单条问题只聚光该问题元素，移出卡片恢复全部问题元素', () => {
    const props = renderPanel()
    fireEvent.click(screen.getByTestId('health-capsule-expand'))
    const overlapCard = screen
      .getAllByTestId('health-issue-card')
      .find((card) => card.getAttribute('data-issue-kind') === 'overlapping-nodes')!

    fireEvent.mouseEnter(overlapCard)
    expect(props.onHoverIssues).toHaveBeenLastCalledWith(['el-a', 'el-c'])
    // 指针从卡片移到面板空白处（仍在胶囊内）：恢复聚光全部问题元素
    fireEvent.mouseLeave(overlapCard, { relatedTarget: screen.getByTestId('health-panel') })
    expect(props.onHoverIssues).toHaveBeenLastCalledWith(['el-a', 'el-b', 'el-c', 'el-d', 'el-e'])
    // 指针直接移出整个胶囊：清空聚光
    fireEvent.mouseEnter(overlapCard)
    fireEvent.mouseLeave(overlapCard, { relatedTarget: document.body })
    expect(props.onHoverIssues).toHaveBeenLastCalledWith([])
  })

  it('定位与 AI 修复只携带该条问题的元素', () => {
    const props = renderPanel()
    fireEvent.click(screen.getByTestId('health-capsule-expand'))
    const dupCard = screen
      .getAllByTestId('health-issue-card')
      .find((card) => card.getAttribute('data-issue-kind') === 'duplicate-text')!

    fireEvent.click(within(dupCard).getByTestId('health-issue-locate'))
    expect(props.onLocateIssue).toHaveBeenCalledWith(['el-a', 'el-d'])
    fireEvent.click(within(dupCard).getByTestId('health-issue-ai'))
    expect(props.onFixIssues).toHaveBeenCalledWith(['el-a', 'el-d'], 'duplicate-text')
  })

  it('一键错开只出现在重叠问题上；失败时就地展示原因', () => {
    const onResolveOverlaps = vi.fn(() => ({ ok: false, message: '画布空间不足' }))
    renderPanel({ onResolveOverlaps })
    fireEvent.click(screen.getByTestId('health-capsule-expand'))
    expect(screen.getAllByTestId('health-issue-quickfix')).toHaveLength(1)

    fireEvent.click(screen.getByTestId('health-issue-quickfix'))
    expect(onResolveOverlaps).toHaveBeenCalledWith(['el-a', 'el-c'])
    expect(screen.getByTestId('health-issue-failure').textContent).toContain('画布空间不足')
  })

  it('清理空白需要二次确认，取消不触发删除', () => {
    const props = renderPanel()
    fireEvent.click(screen.getByTestId('health-capsule-expand'))

    fireEvent.click(screen.getByTestId('health-issue-clear'))
    fireEvent.click(screen.getByTestId('health-issue-clear-cancel-btn'))
    expect(props.onClearEmptyShapes).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('health-issue-clear'))
    fireEvent.click(screen.getByTestId('health-issue-clear-confirm-btn'))
    expect(props.onClearEmptyShapes).toHaveBeenCalledWith(['el-e'])
  })

  it('确认只包含发起清理时复核通过且仍在问题中的元素，不追加新空白图形', () => {
    const onClear = vi.fn()
    const panel = (ids: string[]) => (
      <HealthCapsule
        issues={[{ ...SAMPLE_ISSUES[4]!, elementIds: ids }]}
        visible
        dismissedSignature={null}
        onHoverIssues={vi.fn()}
        onFixIssues={vi.fn()}
        onDismiss={vi.fn()}
        reviewEmptyShapes={(candidates) => candidates.filter((id) => id !== 'edited')}
        onClearEmptyShapes={onClear}
      />
    )
    const { rerender } = render(panel(['edited', 'removed', 'blank']))
    fireEvent.click(screen.getByTestId('health-capsule-expand'))
    fireEvent.click(screen.getByTestId('health-issue-clear'))
    expect(screen.getByTestId('health-issue-clear-confirm')).toHaveTextContent('删除 2 个')
    rerender(panel(['edited', 'blank', 'new']))
    expect(screen.getByTestId('health-issue-clear-confirm')).toHaveTextContent('删除 1 个')
    fireEvent.click(screen.getByTestId('health-issue-clear-confirm-btn'))
    expect(onClear).toHaveBeenCalledWith(['blank'])

    fireEvent.click(screen.getByTestId('health-issue-clear'))
    rerender(panel(['another']))
    expect(screen.getByTestId('health-issue-clear-confirm')).toHaveTextContent('本次未删除')
    expect(screen.queryByTestId('health-issue-clear-confirm-btn')).toBeNull()
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('未传入可选回调时不渲染对应按钮（向后兼容）', () => {
    render(
      <HealthCapsule
        issues={SAMPLE_ISSUES}
        visible
        dismissedSignature={null}
        onHoverIssues={vi.fn()}
        onFixIssues={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('health-capsule-expand'))
    expect(screen.queryByTestId('health-panel-score')).toBeNull()
    expect(screen.queryByTestId('health-issue-locate')).toBeNull()
    expect(screen.queryByTestId('health-issue-quickfix')).toBeNull()
    expect(screen.queryByTestId('health-issue-clear')).toBeNull()
    expect(screen.getAllByTestId('health-issue-ai')).toHaveLength(SAMPLE_ISSUES.length)
  })

  it('Escape 收起面板、取消确认、清除聚光并还焦', () => {
    const props = renderPanel()
    const toggle = screen.getByTestId('health-capsule-expand')
    expect(toggle).not.toHaveAttribute('aria-controls')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-controls', screen.getByTestId('health-panel').id)
    fireEvent.click(screen.getByTestId('health-issue-clear'))
    const confirm = screen.getByTestId('health-issue-clear-confirm-btn')
    confirm.focus()
    fireEvent.keyDown(confirm, { key: 'Escape' })
    expect(screen.queryByTestId('health-panel')).toBeNull()
    expect(toggle).toHaveFocus()
    expect(props.onHoverIssues).toHaveBeenLastCalledWith([])
    fireEvent.click(toggle)
    expect(screen.queryByTestId('health-issue-clear-confirm-btn')).toBeNull()
  })
})
