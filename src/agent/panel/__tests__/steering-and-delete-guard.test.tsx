/**
 * PR-C 面板集成测试：
 * 1) Agent 运行期间输入框保持可用，支持输入并发送实时 Steering 纠偏并展示排队胶囊；
 * 2) 关闭全局预览模式时，delete_elements 删除 1~2 个元素直通执行，删除 >= 3 个元素自动触发「批量删除保护」确认卡。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { ProviderRuntime } from '../../runtime/providers/runtime'
import type { ProviderAdapter, ProviderMessage } from '../../runtime/providers/types'
import { AgentPanel } from '../AgentPanel'
import { useAgentHarness } from '../useAgentHarness'

const EMPTY_REGISTRY = {
  list: () => [],
  execute: async () => {
    throw new Error('unexpected')
  },
  dryRun: async () => {
    throw new Error('unexpected')
  },
}

function makeOk(call: ToolCall): ToolExecutionResult {
  return {
    ok: true,
    toolName: call.toolName,
    callId: call.callId,
    affectedIds: ['el-1'],
    transaction: {
      id: `txn-${call.callId}`,
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-panel',
      hlc: { physical: 1, counter: 1 },
      operations: [],
    },
    summary: '执行完成',
  }
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
})

describe('PR-C AgentPanel 实时 Steering 与批量删除自动保护', () => {
  it('运行中不锁死输入框，支持发送实时纠偏并在下一步推理生效', async () => {
    const capturedRequests: (readonly ProviderMessage[])[] = []
    let step = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        capturedRequests.push([...request.messages])
        step += 1
        if (step === 1) {
          yield {
            kind: 'tool-call' as const,
            call: { callId: 'call-live-1', toolName: 'create_elements', input: { elements: [] } },
          }
        } else {
          yield { kind: 'text-delta' as const, text: '已按实时纠偏调整结果' }
        }
        yield { kind: 'done' as const }
      },
    }

    let releaseTool!: () => void
    const pendingTool = new Promise<void>((resolve) => {
      releaseTool = resolve
    })

    render(
      <AgentPanel
        canvasId="steer-panel-test"
        deps={{
          runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
          executeTool: async (call) => {
            await pendingTool
            return makeOk(call)
          },
          onHighlight: () => undefined,
        }}
      />,
    )

    const input = screen.getByRole('textbox', { name: '指令输入' }) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '生成基础节点' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    // 等待进入运行态：红色停止按钮出现，但输入框仍保持可编辑以支持实时纠偏
    expect(await screen.findByRole('button', { name: '停止' })).toBeTruthy()
    expect(input.disabled).toBe(false)

    // 运行中输入纠偏指令并提交
    fireEvent.change(input, { target: { value: '只保留主链路' } })
    const steerBtn = await screen.findByTestId('steer-send-btn')
    fireEvent.click(steerBtn)

    expect(await screen.findByTestId('pending-steers-rail')).toHaveTextContent(
      '待生效纠偏：只保留主链路',
    )
    expect(input.value).toBe('')

    // 放行第一步工具，第二步模型应收到纠偏消息并在聊天流显示生效记录
    releaseTool()

    expect(await screen.findByText('已按实时纠偏调整结果')).toBeTruthy()
    expect(screen.getByText('[实时纠偏] 只保留主链路')).toBeTruthy()
    expect(capturedRequests).toHaveLength(2)
    expect(
      capturedRequests[1]!.some((m) => m.role === 'user' && m.content.includes('只保留主链路')),
    ).toBe(true)
  })

  it('非预览模式下删除 >= 3 个元素自动弹出批量删除保护，拒绝零删库、批准原子删除；删除 2 个元素直通', async () => {
    const deleteThreeCall: ToolCall = {
      callId: 'call-del-3',
      toolName: 'delete_elements',
      input: { elementIds: ['e1', 'e2', 'e3'] },
    }
    const deleteTwoCall: ToolCall = {
      callId: 'call-del-2',
      toolName: 'delete_elements',
      input: { elementIds: ['e1', 'e2'] },
    }

    let round = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        const lastMsg = request.messages.at(-1)
        if (lastMsg?.role === 'tool') {
          yield { kind: 'text-delta' as const, text: '已处理完毕' }
          yield { kind: 'done' as const }
          return
        }
        round += 1
        if (round === 1) {
          yield { kind: 'tool-call' as const, call: deleteTwoCall }
        } else {
          yield { kind: 'tool-call' as const, call: deleteThreeCall }
        }
        yield { kind: 'done' as const }
      },
    }

    const executeTool = vi.fn(async (call: ToolCall) => makeOk(call))
    const harnessHolder: { current: ReturnType<typeof useAgentHarness> | null } = { current: null }
    function DeleteGuardHost() {
      const harness = useAgentHarness(
        {
          runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
          executeTool,
          onHighlight: () => undefined,
        },
        'delete-guard-test',
      )
      harnessHolder.current = harness
      return (
        <AgentPanel
          controller={harness}
          canvasId="delete-guard-test"
          deps={{
            runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
            executeTool,
            onHighlight: () => undefined,
          }}
        />
      )
    }

    render(<DeleteGuardHost />)

    const input = screen.getByRole('textbox', { name: '指令输入' })

    // 第 1 轮：删除 2 个元素（< 3），自动应用下直接执行，不触发挂起
    fireEvent.change(input, { target: { value: '删掉两个节点' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(executeTool).toHaveBeenCalledTimes(1)
    })
    expect(harnessHolder.current?.pendingApproval).toBeNull()

    // 第 2 轮：删除 3 个元素（>= 3），自动挂起批量删除保护，拒绝后零执行
    fireEvent.change(input, { target: { value: '批量清空三个节点' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(harnessHolder.current?.pendingApproval).not.toBeNull()
    })
    expect(harnessHolder.current?.pendingApproval?.reason).toBe('destructive-delete')
    expect(harnessHolder.current?.pendingApproval?.reasonLabel).toContain(
      '批量删除保护：即将删除 3 个画布元素',
    )

    harnessHolder.current!.rejectPendingTool('取消批量删除')
    await waitFor(() => {
      expect(harnessHolder.current?.pendingApproval).toBeNull()
    })
    expect(executeTool).toHaveBeenCalledTimes(1)

    // 第 3 轮：再次批量删除 3 个元素，批准后执行删除
    fireEvent.change(input, { target: { value: '确认清空这三个节点' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(harnessHolder.current?.pendingApproval).not.toBeNull()
    })
    harnessHolder.current!.approvePendingTool()

    await waitFor(() => {
      expect(executeTool).toHaveBeenCalledTimes(2)
    })
  })

  it('级联删除保护：即使只传入 1 个场景 ID，若 dryRun 级联删除 >= 3 项仍强制挂起批量删除保护', async () => {
    const deleteSceneCall: ToolCall = {
      callId: 'call-del-scene',
      toolName: 'delete_elements',
      input: { elementIds: ['scene-1'] },
    }
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        if (request.messages.at(-1)?.role === 'tool') {
          yield { kind: 'text-delta' as const, text: '已取消场景删除' }
        } else {
          yield { kind: 'tool-call' as const, call: deleteSceneCall }
        }
        yield { kind: 'done' as const }
      },
    }
    const executeTool = vi.fn(async (call: ToolCall) => makeOk(call))
    const dryRunTool = vi.fn(async (call: ToolCall) => ({
      kind: 'plan' as const,
      plan: {
        toolName: call.toolName,
        callId: call.callId,
        creates: [],
        updates: [],
        deletes: [
          { id: 'scene-1', type: 'scene' },
          { id: 'child-1', type: 'shape' },
          { id: 'child-2', type: 'shape' },
          { id: 'child-3', type: 'text' },
        ],
      },
    }))

    const harnessHolder: { current: ReturnType<typeof useAgentHarness> | null } = { current: null }
    const deps = {
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool,
      dryRunTool,
      onHighlight: () => undefined,
    }
    function CascadeHost() {
      const harness = useAgentHarness(deps, 'cascade-delete-guard-test')
      harnessHolder.current = harness
      return <AgentPanel controller={harness} canvasId="cascade-delete-guard-test" deps={deps} />
    }

    render(<CascadeHost />)

    const input = screen.getByRole('textbox', { name: '指令输入' })
    fireEvent.change(input, { target: { value: '删除这个场景' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(harnessHolder.current?.pendingApproval).not.toBeNull()
    })
    expect(harnessHolder.current?.pendingApproval?.reason).toBe('destructive-delete')
    expect(harnessHolder.current?.pendingApproval?.reasonLabel).toContain(
      '批量删除保护：即将删除 4 个画布元素',
    )
    expect(dryRunTool).toHaveBeenCalledTimes(1)

    harnessHolder.current!.rejectPendingTool('取消场景删除')
    expect(await screen.findByText('已取消场景删除')).toBeTruthy()
    expect(executeTool).not.toHaveBeenCalled()
  })
})
