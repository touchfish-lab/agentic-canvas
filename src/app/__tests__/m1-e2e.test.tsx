/**
 * M1 任务 7.1:首工具端到端链路。
 *
 * 用真实 CanvasStore + createAppAssembly + Mock Runtime + AgentPanel,
 * 从 Mock 脚本发出 tool-call,经 registry 校验执行、store 事务写入,
 * 断言订阅事件、画布元素与面板执行记录同时出现。
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentPanel } from '../../agent/panel'
import { createAppAssembly } from '../assembly'
import { createCanvasStore } from '../../canvas/store'
import type { CanvasStoreEvent } from '../../shared/store'

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
})

describe('M1 首工具端到端链路(7.1)', () => {
  it('Mock script → runtime tool-call → registry → 真实 store → 订阅事件 → 面板记录', async () => {
    const store = createCanvasStore()
    const events: CanvasStoreEvent[] = []
    store.subscribe((_snapshot, event) => {
      events.push(event)
    })

    const { panelDeps } = createAppAssembly(store)
    render(<AgentPanel deps={panelDeps} initialPrompt="生成示例流程图" />)

    // 面板执行记录默认折叠为摘要，展开后可见 create_elements 真实执行记录
    const executionLog = await screen.findByLabelText('执行记录')
    const summary = await within(executionLog).findByTestId('exec-episode-summary')
    expect(summary).toHaveTextContent('1 次工具调用 · 影响 6 个元素')
    fireEvent.click(summary)
    expect(within(executionLog).getByText('create_elements')).toBeInTheDocument()
    expect(await screen.findByText('已创建 6 个元素')).toBeInTheDocument()

    // store 订阅者收到 agent 事务,且写入 6 个真实元素
    await waitFor(() => {
      expect(events.some((event) => event.type === 'transaction_applied')).toBe(true)
    })
    const transactionEvent = events.find((event) => event.type === 'transaction_applied')
    expect(transactionEvent?.transaction?.origin).toBe('agent')
    expect(transactionEvent?.transaction?.operations).toHaveLength(6)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(6)

    // 画布快照与面板记录指向同一批元素,且事务操作全部是 create
    expect(transactionEvent?.snapshot.document).toBe(store.getDocument())
    expect(
      transactionEvent?.transaction?.operations.every((operation) => operation.kind === 'create'),
    ).toBe(true)
  })
})
