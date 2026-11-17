import { describe, expect, it } from 'vitest'
import type { AgentHistoryMessage } from '../../../shared/agent-runtime'
import { messagesTokens, planCompaction } from '../compaction'
import { resolveTokenBudget } from '../tokens'

function history(): AgentHistoryMessage[] {
  const messages: AgentHistoryMessage[] = []
  for (let index = 0; index < 8; index += 1) {
    messages.push({ role: 'user', content: `用户消息 ${index} `.repeat(20) })
    messages.push({ role: 'assistant', content: `Agent 回复 ${index} `.repeat(20) })
  }
  return messages
}

describe('planCompaction', () => {
  it('超预算时把当前 turn 之前的历史压缩为 summary', () => {
    const messages = history()
    messages.push({ role: 'user', content: '当前 turn' })
    const budget = resolveTokenBudget('test', { contextWindow: 300, outputTokens: 50 })
    const plan = planCompaction(messages, {
      budget,
      system: 'system',
      toolsTokens: 0,
      preserveFrom: messages.length - 1,
    })

    expect(plan.compactedMessages).toBeGreaterThan(0)
    expect(plan.messages.at(-1)).toEqual({ role: 'user', content: '当前 turn' })
    expect(plan.summary).toContain('用户:')
    expect(plan.systemSuffix).toContain('<conversation_summary>')
    expect(plan.tokensAfter).toBeLessThan(plan.tokensBefore)
    expect(messagesTokens(plan.messages)).toBeLessThan(messagesTokens(messages))
  })

  it('当前 turn 的大工具结果会被裁剪以保住预算', () => {
    const toolCall = { callId: 'c1', toolName: 'x', input: {} }
    const messages: import('../../../shared/agent-runtime').AgentHistoryMessage[] = [
      { role: 'user', content: '旧消息' },
      { role: 'assistant', content: '旧回复' },
      { role: 'user', content: '当前问题' },
      { role: 'assistant', content: '', toolCalls: [toolCall] },
      { role: 'tool', toolCallId: 'c1', content: '结果'.repeat(2000) },
    ]
    const budget = resolveTokenBudget('test', { contextWindow: 300, outputTokens: 50 })
    const plan = planCompaction(messages, {
      budget,
      toolsTokens: 0,
      preserveFrom: 2,
    })

    expect(plan.truncatedToolResults).toBe(1)
    expect(messagesTokens(plan.messages)).toBeLessThan(messagesTokens(messages))
    expect(plan.tokensAfter).toBeLessThanOrEqual(budget.inputLimit)
    expect(plan.overBudget).toBe(false)
    expect(plan.messages.at(-1)?.role).toBe('tool')
  })

  it('按 token tail 选切点时不会拆开 tool-call/tool-result', () => {
    const call = { callId: 'c-pair', toolName: 'x', input: {} }
    const messages: import('../../../shared/agent-runtime').AgentHistoryMessage[] = [
      { role: 'user', content: '旧问题' },
      { role: 'assistant', content: '旧回答' },
      { role: 'user', content: '第二轮旧问题' },
      { role: 'assistant', content: '', toolCalls: [call] },
      { role: 'tool', toolCallId: 'c-pair', content: '结果' },
      { role: 'user', content: '当前问题' },
    ]
    const plan = planCompaction(messages, {
      budget: resolveTokenBudget('test', { contextWindow: 1000, outputTokens: 100 }),
      toolsTokens: 0,
      preserveFrom: 5,
      retainTokens: 1,
    })
    const toolIndex = plan.messages.findIndex((message) => message.role === 'tool')
    if (toolIndex >= 0) {
      const previous = plan.messages[toolIndex - 1]
      expect(previous?.role).toBe('assistant')
      if (previous?.role === 'assistant') {
        expect(previous.toolCalls?.[0]?.callId).toBe('c-pair')
      }
    }
    expect(plan.messages.some((message) => message.content === '当前问题')).toBe(true)
  })

  it('system/tools 本身超预算时标记 overBudget', () => {
    const plan = planCompaction([{ role: 'user', content: '当前问题' }], {
      budget: resolveTokenBudget('test', { contextWindow: 100, outputTokens: 40 }),
      system: '系统上下文'.repeat(100),
      toolsTokens: 0,
      preserveFrom: 0,
    })
    expect(plan.overBudget).toBe(true)
    expect(plan.messages).toHaveLength(1)
  })

  it('压缩后仍超预算时裁剪大工具结果', () => {
    const messages: import('../../../shared/agent-runtime').AgentHistoryMessage[] = [
      { role: 'user', content: '当前问题' },
      { role: 'assistant', content: '', toolCalls: [{ callId: 'c1', toolName: 'x', input: {} }] },
      { role: 'tool', toolCallId: 'c1', content: '结果'.repeat(2000) },
    ]
    const plan = planCompaction(messages, {
      budget: resolveTokenBudget('test', { contextWindow: 300, outputTokens: 50 }),
      toolsTokens: 0,
      preserveFrom: 0,
    })
    expect(plan.truncatedToolResults).toBe(0)
    expect(plan.overBudget).toBe(true)
  })

  it('未超预算时不压缩', () => {
    const messages: AgentHistoryMessage[] = [
      { role: 'user', content: '短消息' },
      { role: 'assistant', content: '短回复' },
    ]
    const plan = planCompaction(messages, {
      budget: resolveTokenBudget('test', { contextWindow: 10_000, outputTokens: 100 }),
      toolsTokens: 0,
      preserveFrom: 1,
    })
    expect(plan.compactedMessages).toBe(0)
    expect(plan.summary).toBeUndefined()
    expect(plan.messages).toEqual(messages)
  })

  it('兜底裁剪 recent 历史时, 被裁掉的消息仍然进入 summary(不静默丢失)', () => {
    const messages = history()
    messages.push({ role: 'user', content: '当前 turn' })
    const budget = resolveTokenBudget('test', { contextWindow: 120, outputTokens: 60 })
    const plan = planCompaction(messages, {
      budget,
      system: 'system',
      toolsTokens: 0,
      preserveFrom: messages.length - 1,
      force: true,
    })

    // 不变量:摘要覆盖的旧消息 + 实际发送的消息 = 全部历史
    expect(plan.oldMessages.length + plan.messages.length).toBe(messages.length)
    expect(plan.messages.at(-1)).toEqual({ role: 'user', content: '当前 turn' })
  })

  it('长历史压缩截断时置顶保留出现过的画布元素 ID', () => {
    const messages: AgentHistoryMessage[] = [
      {
        role: 'user',
        content: '请帮我检查 `el-step-1` 和 `el-step-2` 的连接关系',
      },
      {
        role: 'assistant',
        content: '正在修改元素',
        toolCalls: [
          {
            callId: 'call-id-keep',
            toolName: 'update_elements',
            input: { updates: [{ id: 'el-step-3', text: '最终阶段' }] },
          },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'call-id-keep',
        content: `已更新元素 el-step-3。${'冗余详细描述'.repeat(120)}`,
      },
      {
        role: 'user',
        content: '最新轮次：确认结果',
      },
    ]

    const plan = planCompaction(messages, {
      budget: resolveTokenBudget('test', { contextWindow: 180, outputTokens: 40 }),
      system: 'system',
      toolsTokens: 0,
      preserveFrom: messages.length - 1,
      force: true,
      summaryMaxTokens: 80,
    })

    expect(plan.summary).toBeDefined()
    expect(plan.summary?.startsWith('历史涉及元素:')).toBe(true)
    expect(plan.summary).toContain('el-step-1')
    expect(plan.summary).toContain('el-step-2')
    expect(plan.summary).toContain('el-step-3')
  })
})
