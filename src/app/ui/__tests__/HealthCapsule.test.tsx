// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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
