// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { EpisodeExecutionGroup } from '../ExecutionLog'
import { summarizeEpisodeRecords } from '../sessionView'
import type { ExecutionRecordEntry } from '../types'
import { createHlc } from '../../../shared/transaction'
import { App } from '../../../app/App'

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

function makeSampleRecords(): readonly ExecutionRecordEntry[] {
  const tx = {
    id: 'tx-1',
    origin: 'agent' as const,
    actorId: 'agent',
    episode: 'ep-timeline-1',
    hlc: createHlc(1, 0),
    operations: [],
  }
  return [
    {
      callId: 'call-1',
      toolName: 'create_elements',
      episode: 'ep-timeline-1',
      turnId: 'turn-1',
      step: 1,
      durationMs: 40,
      inputSummary: '{"elements":[...]}',
      status: 'success',
      result: {
        ok: true,
        toolName: 'create_elements',
        callId: 'call-1',
        affectedIds: ['el-a', 'el-b'],
        output: { summary: '已创建 2 个节点' },
        transaction: tx,
      },
    },
    {
      callId: 'call-2',
      toolName: 'connect_elements',
      episode: 'ep-timeline-1',
      turnId: 'turn-1',
      step: 2,
      durationMs: 120,
      inputSummary: '{"edges":[...]}',
      status: 'success',
      result: {
        ok: true,
        toolName: 'connect_elements',
        callId: 'call-2',
        affectedIds: ['el-conn-1'],
        output: { summary: '已连接 1 条边' },
        transaction: tx,
      },
    },
  ]
}

describe('AI 执行时间轴、耗时占比条与三级画布聚光联动（#238）', () => {
  it('呈现总耗时徽章、时间轴步骤节点、分类标识、归一化耗时条与单步/单胶囊递进聚光，且保持按钮顺序契约', () => {
    const records = makeSampleRecords()
    const summary = summarizeEpisodeRecords(records)
    expect(summary.totalDurationMs).toBe(160)
    expect(summary.maxStepDurationMs).toBe(120)

    const onHighlight = vi.fn()
    const onTransientHighlight = vi.fn()

    const { container, rerender } = render(
      <EpisodeExecutionGroup
        episode="ep-timeline-1"
        episodeNumber={1}
        records={records}
        onHighlight={onHighlight}
        onTransientHighlight={onTransientHighlight}
        elementLabels={{
          'el-a': '矩形「网关」',
          'el-b': '矩形「服务」',
          'el-conn-1': '连线（网关 → 服务）',
        }}
      />,
    )

    // 默认折叠，摘要展示累计耗时 160 ms
    const summaryEl = screen.getByTestId('exec-episode-summary')
    expect(summaryEl).toHaveAttribute('data-expanded', 'false')
    expect(screen.getByTestId('exec-episode-duration')).toHaveTextContent('160 ms')

    // 点击展开时间轴
    fireEvent.click(summaryEl)
    expect(summaryEl).toHaveAttribute('data-expanded', 'true')
    const timelineNodes = screen.getAllByTestId('exec-timeline-node')
    expect(timelineNodes.map((n) => n.textContent)).toEqual(['1', '2'])
    expect(screen.getAllByTestId('exec-tool-category').map((n) => n.textContent)).toEqual([
      '创建',
      '连线',
    ])
    expect(screen.getAllByTestId('exec-duration-bar')).toHaveLength(2)

    const cards = container.querySelectorAll('.exec-card')
    expect(cards).toHaveLength(2)
    // 严格守护按钮顺序红线：.exec-card 内的第一颗 button 恒为 .exec-ref
    const firstCardFirstBtn = cards[0]!.querySelector('button')
    expect(firstCardFirstBtn).toHaveClass('exec-ref')

    // 1) 悬停第 1 步卡片 -> 画布聚光第 1 步的 2 个元素 ['el-a', 'el-b']
    fireEvent.mouseEnter(cards[0]!)
    expect(cards[0]).toHaveClass('is-spotlighting')
    expect(onTransientHighlight).toHaveBeenLastCalledWith({
      ids: ['el-a', 'el-b'],
      origin: 'agent',
    })

    // 2) 移入第 1 步内的第 2 颗元素胶囊 -> 聚光收敛到单元素 ['el-b']
    const firstCardRefs = cards[0]!.querySelectorAll('button.exec-ref')
    fireEvent.mouseEnter(firstCardRefs[1]!)
    expect(onTransientHighlight).toHaveBeenLastCalledWith({
      ids: ['el-b'],
      origin: 'agent',
    })

    // 3) 移出胶囊但仍在第 1 步卡片内 -> 恢复第 1 步整组 ['el-a', 'el-b']
    fireEvent.mouseLeave(firstCardRefs[1]!, { relatedTarget: cards[0]! })
    expect(onTransientHighlight).toHaveBeenLastCalledWith({
      ids: ['el-a', 'el-b'],
      origin: 'agent',
    })

    // 4) 移出第 1 步卡片 -> 清空瞬态聚光
    fireEvent.mouseLeave(cards[0]!)
    expect(onTransientHighlight).toHaveBeenLastCalledWith({
      ids: [],
      origin: 'agent',
    })

    // 已撤回轮次带有 is-reverted 时间轴视觉态
    rerender(
      <EpisodeExecutionGroup
        episode="ep-timeline-1"
        episodeNumber={1}
        records={records}
        isReverted
        onHighlight={onHighlight}
        onTransientHighlight={onTransientHighlight}
      />,
    )
    expect(container.querySelector('article.exec-group')).toHaveClass('is-reverted')
  })

  it('App 工作台集成：展开执行记录时间轴后悬停单步卡片聚光全步元素，悬停单颗胶囊收敛为单元素聚光', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)
    const launcher = screen.getByTestId('command-bar-launcher')
    fireEvent.change(within(launcher).getByLabelText('指令输入'), {
      target: { value: '生成示例流程图' },
    })
    fireEvent.click(within(launcher).getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]')).toHaveLength(6)
    })

    const drawer = await screen.findByTestId('right-workbench')
    const summary = await within(drawer).findByTestId('exec-episode-summary')
    fireEvent.click(summary)

    const card = drawer.querySelector('.exec-card')!
    expect(card).not.toBeNull()

    // 悬停整张步骤卡片 -> 6 个受影响元素全部显示瞬态高亮环
    fireEvent.mouseEnter(card)
    expect(container.querySelectorAll('[data-role="transient-highlight-ring"]')).toHaveLength(6)

    // 悬停单颗元素胶囊 -> 瞬态高亮环精准收敛为 1 个
    const firstChip = card.querySelector('button.exec-ref')!
    fireEvent.mouseEnter(firstChip)
    expect(container.querySelectorAll('[data-role="transient-highlight-ring"]')).toHaveLength(1)

    fireEvent.mouseLeave(card)
    expect(container.querySelectorAll('[data-role="transient-highlight-ring"]')).toHaveLength(0)
  })
})
