/**
 * useAgentHarness 的 hook 级回归测试(B 侧 review 阻塞项,2026-11-10 13:04Z)。
 *
 * 锁类本身(canvasLock.test.ts)与会话恢复(session.test.ts)已有用例,
 * 这里补的是「hook 接线」这一层:
 * 1. StrictMode 双初始化不会把自己锁死,且中断 turn 恢复仍会执行;
 * 2. turn 执行中失去租约时,工具不执行并以 execution_failed 回传。
 */

import { StrictMode, type ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentSession } from '../../session/session'
import {
  CANVAS_AGENT_LOCK_PREFIX,
  CANVAS_AGENT_LOCK_TTL_MS,
  getTabOwner,
} from '../../session/canvasLock'
import { useAgentHarness } from '../useAgentHarness'
import type { AgentEvent, AgentRuntime } from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import type { AgentPanelDeps } from '../types'

const CANVAS_ID = 'canvas-under-test'

function lockKey(canvasId: string = CANVAS_ID): string {
  return `${CANVAS_AGENT_LOCK_PREFIX}${canvasId}`
}

function createRuntime(events: readonly AgentEvent[]): AgentRuntime {
  return {
    async *converse() {
      for (const event of events) yield event
    },
    resume: () => {},
    tools: () => [],
  }
}

function createDeps(
  runtime: AgentRuntime,
  executeTool: (call: ToolCall, episode: string) => Promise<ToolExecutionResult>,
): AgentPanelDeps {
  return { runtime, executeTool, onHighlight: () => {} }
}

function neverCalledTool() {
  return vi.fn(async (call: ToolCall, episode: string): Promise<ToolExecutionResult> => {
    throw new Error(`本用例不应执行工具: ${call.toolName}/${episode}`)
  })
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useAgentHarness 租约接线', () => {
  it('StrictMode 双初始化后仍持有租约,并执行中断 turn 恢复', async () => {
    const recover = vi.spyOn(AgentSession.prototype, 'recoverInterruptedTurns')
    const deps = createDeps(createRuntime([{ kind: 'turn-done' }]), neverCalledTool())

    const { result } = renderHook(() => useAgentHarness(deps, CANVAS_ID), {
      wrapper: ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>,
    })

    // 首屏不是「别人持锁」的只读态;被丢弃的那次初始化没有留下他人 owner 的 lease
    expect(result.current.locked).toBe(false)
    expect(recover).toHaveBeenCalled()

    // StrictMode 的 setup → cleanup → setup 之后,lease 仍归本标签页所有
    await waitFor(() => {
      const raw = window.localStorage.getItem(lockKey())
      expect(raw).not.toBeNull()
      expect(JSON.parse(raw as string)).toMatchObject({ owner: getTabOwner() })
    })
  })

  it('turn 执行中失去租约时工具不执行,结果为 execution_failed', async () => {
    const resumed: { callId: string; result: ToolExecutionResult }[] = []
    const runtime: AgentRuntime = {
      async *converse() {
        yield { kind: 'episode-started', episode: 'episode-1' }
        // 模拟另一个标签页在 turn 执行中接管租约(未过期)
        window.localStorage.setItem(
          lockKey(),
          JSON.stringify({ owner: 'other-tab', expiresAt: Date.now() + CANVAS_AGENT_LOCK_TTL_MS }),
        )
        yield {
          kind: 'tool-call',
          call: { callId: 'call-1', toolName: 'create_elements', input: {} },
          episode: 'episode-1',
        }
      },
      resume: (callId, result) => {
        resumed.push({ callId, result })
      },
      tools: () => [],
    }
    const executeTool = neverCalledTool()
    const { result } = renderHook(() =>
      useAgentHarness(createDeps(runtime, executeTool), CANVAS_ID),
    )

    await act(async () => {
      await result.current.send('画一个三层架构图')
    })

    expect(executeTool).not.toHaveBeenCalled()
    expect(resumed).toHaveLength(1)
    expect(resumed[0]?.result).toMatchObject({ ok: false, code: 'execution_failed' })
  })
})
