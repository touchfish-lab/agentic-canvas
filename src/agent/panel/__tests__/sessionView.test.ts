/** sessionView:刷新后从事件日志重建视图,turn 事件必须收尾 running 记录。 */

import { describe, expect, it } from 'vitest'
import type { AgentSessionEvent } from '../../session/types'
import { deriveSessionView } from '../sessionView'

const turnId = 'turn-1'

function userEvent(): AgentSessionEvent {
  return { kind: 'user', id: 'e-1', at: 1, turnId, text: '画一个架构图' }
}

function toolCallEvent(callId: string): AgentSessionEvent {
  return {
    kind: 'tool-call',
    id: `e-call-${callId}`,
    at: 2,
    turnId,
    episode: 'ep-1',
    call: { callId, toolName: 'create_elements', input: { elements: [] } },
  }
}

function turnEvent(status: 'finished' | 'failed' | 'aborted'): AgentSessionEvent {
  return { kind: 'turn', id: `e-turn-${status}`, at: 9, turnId, status }
}

describe('deriveSessionView', () => {
  it('turn 失败时把没有结果的工具调用收尾,不再停留在运行中', () => {
    const view = deriveSessionView([userEvent(), toolCallEvent('call-1'), turnEvent('failed')])

    expect(view.records).toHaveLength(1)
    const record = view.records[0]
    expect(record?.status).toBe('failure')
    if (record?.result === undefined || record.result.ok) throw new Error('expected failure result')
    expect(record.result.message).toContain('本轮在工具返回结果前结束')
  })

  it('turn 被取消时给出取消文案', () => {
    const view = deriveSessionView([toolCallEvent('call-1'), turnEvent('aborted')])
    const record = view.records[0]

    expect(record?.status).toBe('failure')
    if (record?.result === undefined || record.result.ok) throw new Error('expected failure result')
    expect(record.result.message).toContain('已取消')
  })

  it('刷新后没有 turn 收尾的 tool-call 也会被标成中断', () => {
    const view = deriveSessionView([toolCallEvent('call-1')])
    const record = view.records[0]
    expect(record?.status).toBe('failure')
    if (record?.result === undefined || record.result.ok) throw new Error('expected failure result')
    expect(record.result.message).toContain('上次会话')
  })

  it('已经拿到结果的调用不被 turn 事件改写', () => {
    const result: AgentSessionEvent = {
      kind: 'tool-result',
      id: 'e-result',
      at: 3,
      turnId,
      call: { callId: 'call-1', toolName: 'create_elements', input: {} },
      result: {
        ok: true,
        toolName: 'create_elements',
        callId: 'call-1',
        affectedIds: ['el-1'],
        transaction: {
          id: 'tx-1',
          origin: 'agent',
          actorId: 'agent-1',
          episode: 'ep-1',
          hlc: { physical: 1, counter: 0 },
          operations: [],
        },
      },
    }

    const view = deriveSessionView([toolCallEvent('call-1'), result, turnEvent('finished')])

    const record = view.records[0]
    expect(record?.status).toBe('success')
    if (record?.result === undefined || !record.result.ok)
      throw new Error('expected success result')
    expect(record.result.affectedIds).toEqual(['el-1'])
  })

  it('重试轮次继承原始用户指令提示词并归入同一 instructionEpisodes 分组', () => {
    const events: AgentSessionEvent[] = [
      { kind: 'user', id: 'u1', at: 1, turnId: 't1', text: '画出微服务登录架构' },
      {
        kind: 'tool-call',
        id: 'tc1',
        at: 2,
        turnId: 't1',
        episode: 'ep-1',
        call: { callId: 'c1', toolName: 'create_elements', input: { elements: [] } },
      },
      { kind: 'turn', id: 'end1', at: 3, turnId: 't1', status: 'interrupted' },
      // 重试轮（无新的 user 事件）
      {
        kind: 'tool-call',
        id: 'tc2',
        at: 4,
        turnId: 't2',
        episode: 'ep-2',
        call: { callId: 'c2', toolName: 'create_elements', input: { elements: [] } },
      },
      { kind: 'turn', id: 'end2', at: 5, turnId: 't2', status: 'finished' },
      // 下一条独立用户指令
      { kind: 'user', id: 'u2', at: 6, turnId: 't3', text: '改成深色主题' },
      {
        kind: 'tool-call',
        id: 'tc3',
        at: 7,
        turnId: 't3',
        episode: 'ep-3',
        call: { callId: 'c3', toolName: 'update_elements', input: { updates: [] } },
      },
      { kind: 'turn', id: 'end3', at: 8, turnId: 't3', status: 'finished' },
    ]

    const view = deriveSessionView(events)
    expect(view.episodePrompts['ep-1']).toBe('画出微服务登录架构')
    expect(view.episodePrompts['ep-2']).toBe('画出微服务登录架构')
    expect(view.episodePrompts['ep-3']).toBe('改成深色主题')
    expect(view.instructionEpisodes['ep-1']).toEqual(['ep-1', 'ep-2'])
    expect(view.instructionEpisodes['ep-2']).toEqual(['ep-1', 'ep-2'])
    expect(view.instructionEpisodes['ep-3']).toEqual(['ep-3'])
  })
})
