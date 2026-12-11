/**
 * E2E 结构化断言契约（#220 / change fix-f4-f5-episode-assertion）离线守卫：
 * 固定 #197 按轮折叠交互下 `arrange_elements` 成功记录的 DOM 契约，说明真机用例
 * 为什么必须「先展开轮次、再展开结果/入参」才能精确读到 column 布局结果。
 *
 * 不改产品代码，仅用既有的 EpisodeExecutionGroup / RecordCard 渲染一条确定性执行记录：
 * 1) 默认折叠态不暴露工具卡片与结果原文；
 * 2) 展开轮次后可见工具名、4 个 affectedIds 引用 Chip，结果与入参仍默认折叠；
 * 3) 显式展开「查看结果」后正文精确为 `已按 column 整理 4 个元素`，入参折叠区可独立展开。
 */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { EpisodeExecutionGroup } from '../ExecutionLog'
import type { ExecutionRecordEntry } from '../types'
import type { ToolExecutionResult } from '../../../shared/tool-protocol'
import { createHlc } from '../../../shared/transaction'

const ARRANGE_SUMMARY = '已按 column 整理 4 个元素'
const AFFECTED_IDS = ['shape-1', 'shape-2', 'shape-3', 'shape-4']
const INPUT_SUMMARY = JSON.stringify({
  elementIds: AFFECTED_IDS,
  layout: 'column',
  gap: 32,
})

function arrangeRecord(): ExecutionRecordEntry {
  const result: ToolExecutionResult = {
    ok: true,
    toolName: 'arrange_elements',
    callId: 'call-arrange-column',
    affectedIds: AFFECTED_IDS,
    summary: ARRANGE_SUMMARY,
    transaction: {
      id: 'txn-arrange-column',
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-arrange-column',
      hlc: createHlc(1, 0),
      operations: [],
    },
  }
  return {
    callId: 'call-arrange-column',
    toolName: 'arrange_elements',
    episode: 'ep-arrange-column',
    turnId: 'turn-arrange-column',
    inputSummary: INPUT_SUMMARY,
    status: 'success',
    durationMs: 12,
    result,
  }
}

function renderArrangeEpisode() {
  return render(
    <EpisodeExecutionGroup
      episode="ep-arrange-column"
      episodeNumber={3}
      records={[arrangeRecord()]}
      onHighlight={() => undefined}
    />,
  )
}

afterEach(cleanup)

describe('按轮折叠下的结构化断言契约（#220）', () => {
  it('默认折叠态只有摘要行，不渲染工具卡片与可见结果原文', () => {
    const { container } = renderArrangeEpisode()
    const summary = screen.getByTestId('exec-episode-summary')
    expect(summary).toHaveAttribute('data-expanded', 'false')
    expect(summary).toHaveTextContent('1 次工具调用 · 影响 4 个元素')
    expect(container.querySelectorAll('.exec-card')).toHaveLength(0)
    expect(container.textContent).not.toContain(ARRANGE_SUMMARY)
    expect(container.textContent).not.toContain('column')
  })

  it('展开轮次后卡片与 4 个引用 Chip 可见，结果与入参仍默认折叠', () => {
    const { container } = renderArrangeEpisode()
    const summary = screen.getByTestId('exec-episode-summary')
    fireEvent.click(summary)
    expect(summary).toHaveAttribute('data-expanded', 'true')

    const cards = screen.getByTestId('exec-episode-cards')
    const card = within(cards).getByText('arrange_elements').closest('.exec-card')
    expect(card).not.toBeNull()
    expect(card?.querySelectorAll('.exec-ref')).toHaveLength(4)

    const result = screen.getByTestId('exec-result') as HTMLDetailsElement
    const params = container.querySelector('.exec-params') as HTMLDetailsElement
    expect(result.open).toBe(false)
    expect(params.open).toBe(false)
    expect(screen.getByTestId('exec-result-body').textContent).toBe(ARRANGE_SUMMARY)
    expect(params.querySelector('pre')?.textContent).toBe(INPUT_SUMMARY)
  })

  it('显式展开「查看结果」与「入参」后可精确读到 column 布局结果', () => {
    const { container } = renderArrangeEpisode()
    fireEvent.click(screen.getByTestId('exec-episode-summary'))
    fireEvent.click(screen.getByTestId('exec-result-toggle'))
    expect(screen.getByTestId('exec-result')).toHaveAttribute('open')
    // 真机用例首选判据：结果原文精确命中，不依赖对整个抽屉的宽泛子串扫描
    expect(screen.getByTestId('exec-result-body').textContent).toBe(ARRANGE_SUMMARY)

    const params = container.querySelector('.exec-params') as HTMLDetailsElement
    fireEvent.click(params.querySelector('summary')!)
    expect(params.open).toBe(true)
    // 入参摘要是补充证据；被 INPUT_SUMMARY_LIMIT 截断时不承担唯一判据
    expect(params.querySelector('pre')?.textContent).toContain('"layout":"column"')
  })
})
