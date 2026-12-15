/**
 * 抽屉内执行记录瞬态化（issue #197）单测与组件测试：
 * 1) summarizeEpisodeRecords 纯函数：给定记录数组正确计算 N（工具调用数）、M（去重受影响元素数）、失败与写事务标记；
 * 2) 4 步 Mock 运行期间 DOM 中 exec-live-status 始终只有 1 个节点，文本随步骤更新；抽屉关闭/展开下与统一指令栏同步且不重复；
 * 3) 完成后默认折叠为单行摘要 exec-episode-summary，支持点击与 Enter 展开/收起完整卡片；
 * 4) 含失败工具调用的轮次默认折叠，展开后，错误码与自纠提示直接可见；
 * 5) 折叠态下可直接点击「撤回此轮」，撤回后摘要标注「已撤回」；
 * 6) 刷新恢复后正常轮次默认折叠，失败轮次默认折叠。
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AgentPanel,
  CanvasCommandBar,
  deriveLiveExecutionStatus,
  formatLiveExecutionStatus,
  summarizeEpisodeRecords,
  useAgentHarness,
  type AgentPanelDeps,
  type ExecutionRecordEntry,
} from '..'
import { formatToolDisplayName } from '../sessionView'
import { createMockRuntimeProvider } from '../../runtime'
import type {
  MockScript,
  RuntimeDeps,
  ScriptedRuntime,
  ToolRegistryFacade,
} from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { createHlc, type AttributedTransaction } from '../../../shared/transaction'

const noopRegistry: ToolRegistryFacade = {
  list: () => [],
  execute: async () => {
    throw new Error('not called directly')
  },
  dryRun: async () => {
    throw new Error('not called directly')
  },
}
const runtimeDeps: RuntimeDeps = { config: {}, registry: noopRegistry }

function createScriptedRuntime(): ScriptedRuntime {
  return createMockRuntimeProvider().createRuntime(runtimeDeps) as ScriptedRuntime
}

function makeTx(id: string, episode = 'ep-1'): AttributedTransaction {
  return {
    id,
    origin: 'agent',
    actorId: 'agent',
    episode,
    hlc: createHlc(1, 0),
    operations: [],
  }
}

function makeRecord(overrides: Partial<ExecutionRecordEntry>): ExecutionRecordEntry {
  return {
    callId: 'c1',
    toolName: 'create_elements',
    episode: 'ep-1',
    turnId: 'turn-1',
    inputSummary: '{}',
    status: 'success',
    ...overrides,
  }
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(cleanup)

describe('summarizeEpisodeRecords 与 deriveLiveExecutionStatus 纯函数（#197）', () => {
  it('按记录数组准确计算调用次数 N 与去重受影响元素数 M', () => {
    const records: ExecutionRecordEntry[] = [
      makeRecord({
        callId: 'c1',
        toolName: 'inspect_canvas',
        result: { ok: true, toolName: 'inspect_canvas', callId: 'c1', output: {}, affectedIds: [] },
      }),
      makeRecord({
        callId: 'c2',
        toolName: 'create_elements',
        result: {
          ok: true,
          toolName: 'create_elements',
          callId: 'c2',
          output: {},
          affectedIds: ['el-1', 'el-2', 'el-3'],
          transaction: makeTx('tx-1'),
        },
      }),
      makeRecord({
        callId: 'c3',
        toolName: 'connect_elements',
        result: {
          ok: true,
          toolName: 'connect_elements',
          callId: 'c3',
          output: {},
          // el-2 重复出现，el-4 为新增连线
          affectedIds: ['el-2', 'el-4'],
          transaction: makeTx('tx-2'),
        },
      }),
      makeRecord({
        callId: 'c4',
        toolName: 'arrange_elements',
        result: {
          ok: true,
          toolName: 'arrange_elements',
          callId: 'c4',
          output: {},
          affectedIds: ['el-1', 'el-2', 'el-3'],
        },
      }),
    ]

    const summary = summarizeEpisodeRecords(records)
    expect(summary.toolCount).toBe(4)
    expect(summary.affectedCount).toBe(4)
    expect(summary.affectedIds).toEqual(['el-1', 'el-2', 'el-3', 'el-4'])
    expect(summary.hasFailure).toBe(false)
    expect(summary.hasMutation).toBe(true)
    expect(summary.hasRunning).toBe(false)
  })

  it('包含失败调用时标记 hasFailure=true 且不把失败记录计入受影响元素', () => {
    const records: ExecutionRecordEntry[] = [
      makeRecord({
        callId: 'c1',
        toolName: 'update_elements',
        status: 'failure',
        result: {
          ok: false,
          toolName: 'update_elements',
          callId: 'c1',
          code: 'execution_failed',
          message: '元素不存在',
        },
      }),
    ]
    const summary = summarizeEpisodeRecords(records)
    expect(summary.toolCount).toBe(1)
    expect(summary.affectedCount).toBe(0)
    expect(summary.hasFailure).toBe(true)
    expect(summary.hasMutation).toBe(false)
  })

  it('deriveLiveExecutionStatus 在运行中返回当前步骤，且新轮未调用工具时不复用上一轮记录', () => {
    const finishedTurn1 = makeRecord({
      callId: 'c1',
      toolName: 'create_elements',
      episode: 'ep-1',
      turnId: 'turn-1',
      step: 1,
      status: 'success',
    })
    const runningStep3 = makeRecord({
      callId: 'c3',
      toolName: 'arrange_elements',
      episode: 'ep-2',
      turnId: 'turn-2',
      step: 3,
      status: 'running',
    })

    // 新轮尚未发起工具调用时返回 null，不误复用 turn-1
    expect(
      deriveLiveExecutionStatus([finishedTurn1], { busy: true, activeTurnId: 'turn-2' }),
    ).toBeNull()

    // 运行中精确返回当前工具与步骤
    const live = deriveLiveExecutionStatus([finishedTurn1, runningStep3], {
      busy: true,
      activeTurnId: 'turn-2',
    })
    expect(live).toEqual({
      toolName: 'arrange_elements',
      step: 3,
      episode: 'ep-2',
      turnId: 'turn-2',
    })
    expect(formatLiveExecutionStatus(live!)).toBe('正在调用 整理排版…（第 3 步）')

    // 步骤间隙（刚结束第 3 步、busy 仍为 true）保持单行不闪烁
    const betweenSteps = deriveLiveExecutionStatus(
      [finishedTurn1, { ...runningStep3, status: 'success' }],
      { busy: true, activeTurnId: 'turn-2' },
    )
    expect(formatLiveExecutionStatus(betweenSteps!)).toBe('正在调用 整理排版…（第 3 步）')

    // 轮次结束后归 null
    expect(
      deriveLiveExecutionStatus([finishedTurn1, { ...runningStep3, status: 'success' }], {
        busy: false,
      }),
    ).toBeNull()
  })
})

describe('执行记录瞬态化与按轮折叠组件交互（#197）', () => {
  it('4 步 Mock 运行期间 DOM 中 exec-live-status 恒为 1 个节点且逐步更新，完成后折叠并支持点击/Enter 展开收起', async () => {
    const calls: ToolCall[] = [
      { callId: 's1', toolName: 'inspect_canvas', input: {} },
      { callId: 's2', toolName: 'create_elements', input: { elements: [] } },
      { callId: 's3', toolName: 'connect_elements', input: { edges: [] } },
      { callId: 's4', toolName: 'arrange_elements', input: { ids: ['a', 'b', 'c'] } },
    ]
    const script: MockScript = [
      ...calls.map((call) => ({ kind: 'call' as const, call })),
      { kind: 'say', text: '四步完成。' },
    ]

    const resolvers: Array<(result: ToolExecutionResult) => void> = []
    const runtime = createScriptedRuntime()
    runtime.load(script)

    const deps: AgentPanelDeps = {
      runtime,
      executeTool: () =>
        new Promise<ToolExecutionResult>((resolve) => {
          resolvers.push(resolve)
        }),
      onHighlight: () => undefined,
    }

    function HarnessBridge({ drawerOpen }: { readonly drawerOpen: boolean }) {
      const harness = useAgentHarness(deps, 'ephemeral-4-steps')
      return (
        <div>
          <CanvasCommandBar
            collapsed={drawerOpen}
            isEmptyCanvas={false}
            harness={harness}
            selectedIds={[]}
            canvasElements={[]}
            templates={[]}
            onUseTemplate={() => undefined}
            onOpenFlawedOrderSample={() => undefined}
            liveStatusMirroredInDrawer={drawerOpen}
          />
          {drawerOpen && <AgentPanel deps={deps} controller={harness} variant="sidebar" />}
        </div>
      )
    }

    const { rerender } = render(<HarnessBridge drawerOpen={true} />)
    const input = screen.getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '执行四步流程' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    const expectedSteps: Array<{ tool: string; affected: string[]; mutate: boolean }> = [
      { tool: 'inspect_canvas', affected: [], mutate: false },
      { tool: 'create_elements', affected: ['el-1', 'el-2', 'el-3'], mutate: true },
      { tool: 'connect_elements', affected: ['el-2', 'el-4'], mutate: true },
      { tool: 'arrange_elements', affected: ['el-1', 'el-3'], mutate: true },
    ]

    for (let idx = 0; idx < expectedSteps.length; idx += 1) {
      const stepInfo = expectedSteps[idx]!
      await waitFor(() => {
        expect(resolvers.length).toBe(idx + 1)
        const liveNodes = screen.getAllByTestId('exec-live-status')
        expect(liveNodes).toHaveLength(1)
        expect(liveNodes[0]).toHaveTextContent(
          `正在调用 ${['检查画布', '添加元素', '连接元素', '整理排版'][idx]}…（第 ${idx + 1} 步）`,
        )
      })

      expect(screen.getByTestId('command-bar-collapsed')).toHaveTextContent('运行中')

      // 在第 2 步切关闭抽屉：此时指令栏上方承载唯一 exec-live-status
      if (idx === 1) {
        rerender(<HarnessBridge drawerOpen={false} />)
        const closedNodes = screen.getAllByTestId('exec-live-status')
        expect(closedNodes).toHaveLength(1)
        expect(closedNodes[0]).toHaveTextContent('正在调用 添加元素…（第 2 步）')
        rerender(<HarnessBridge drawerOpen={true} />)
      }

      resolvers[idx]!({
        ok: true,
        toolName: stepInfo.tool,
        callId: calls[idx]!.callId,
        output: { summary: `${stepInfo.tool} 完成` },
        affectedIds: stepInfo.affected,
        ...(stepInfo.mutate ? { transaction: makeTx(`tx-${idx}`) } : {}),
      })
    }

    // 4 步全部完成后：exec-live-status 消失，折叠为单行摘要（4 次工具调用 · 影响 4 个元素）
    await waitFor(() => {
      expect(screen.queryByTestId('exec-live-status')).toBeNull()
      expect(screen.getByTestId('exec-episode-summary')).toHaveTextContent(
        '4 次工具调用 · 影响 4 个元素',
      )
    })
    expect(document.querySelectorAll('.exec-card')).toHaveLength(0)

    // 点击摘要展开全部 4 张完整卡片
    const summary = screen.getByTestId('exec-episode-summary')
    fireEvent.click(summary)
    expect(summary).toHaveAttribute('data-expanded', 'true')
    expect(document.querySelectorAll('.exec-card')).toHaveLength(4)

    // 再次点击收起；聚焦内层 toggle 按钮后按 Enter 重新展开
    fireEvent.click(summary)
    expect(summary).toHaveAttribute('data-expanded', 'false')
    expect(document.querySelectorAll('.exec-card')).toHaveLength(0)

    const user = userEvent.setup()
    const toggleBtn = summary.querySelector<HTMLButtonElement>('.exec-episode-summary-toggle')!
    toggleBtn.focus()
    await user.keyboard('{Enter}')
    expect(summary).toHaveAttribute('data-expanded', 'true')
    expect(document.querySelectorAll('.exec-card')).toHaveLength(4)
  })

  it('含失败调用的轮次默认折叠，展开后且错误码可见；刷新恢复后失败轮次仍折叠、成功轮次默认折叠', async () => {
    const canvasId = 'ephemeral-reload-mixed'
    const runtime = createScriptedRuntime()
    runtime.load([
      {
        kind: 'call',
        call: { callId: 'ok-1', toolName: 'create_elements', input: { elements: [] } },
      },
    ])

    let shouldFail = false
    const deps: AgentPanelDeps = {
      runtime,
      executeTool: async (call, episode): Promise<ToolExecutionResult> =>
        shouldFail
          ? {
              ok: false,
              toolName: call.toolName,
              callId: call.callId,
              code: 'invalid_params',
              message: '参数缺少必填字段',
              path: '/elements/0/text',
            }
          : {
              ok: true,
              toolName: call.toolName,
              callId: call.callId,
              output: { summary: '已创建 2 个元素' },
              affectedIds: ['n-1', 'n-2'],
              transaction: makeTx('tx-ok', episode),
            },
      onHighlight: () => undefined,
    }

    render(<AgentPanel deps={deps} canvasId={canvasId} variant="dock" />)
    const input = screen.getByLabelText('指令输入')

    // 第 1 轮：成功，默认折叠
    fireEvent.change(input, { target: { value: '第一轮成功' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => {
      const summaries = screen.getAllByTestId('exec-episode-summary')
      expect(summaries).toHaveLength(1)
      expect(summaries[0]).toHaveAttribute('data-expanded', 'false')
    })

    // 第 2 轮：失败，默认折叠，展开后且错误码可见
    shouldFail = true
    runtime.load([
      {
        kind: 'call',
        call: { callId: 'fail-1', toolName: 'update_elements', input: { updates: [] } },
      },
    ])
    fireEvent.change(input, { target: { value: '第二轮失败' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      const summaries = screen.getAllByTestId('exec-episode-summary')
      expect(summaries).toHaveLength(2)
      expect(summaries[0]).toHaveAttribute('data-expanded', 'false')
      expect(summaries[1]).toHaveAttribute('data-expanded', 'false')
    })
    fireEvent.click(screen.getAllByTestId('exec-episode-summary')[1]!)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'invalid_params:参数缺少必填字段(/elements/0/text)',
    )

    // 模拟刷新恢复：成功轮次默认折叠，失败轮次默认折叠
    cleanup()
    const freshRuntime = createScriptedRuntime()
    render(
      <AgentPanel
        deps={{ ...deps, runtime: freshRuntime }}
        canvasId={canvasId}
        variant="sidebar"
      />,
    )

    await waitFor(() => {
      const summaries = screen.getAllByTestId('exec-episode-summary')
      expect(summaries).toHaveLength(2)
      expect(summaries[0]).toHaveAttribute('data-expanded', 'false')
      expect(summaries[1]).toHaveAttribute('data-expanded', 'false')
    })
    fireEvent.click(screen.getAllByTestId('exec-episode-summary')[1]!)
    expect(screen.getByRole('alert')).toHaveTextContent('invalid_params:参数缺少必填字段')
  })

  it('折叠态下可直接点击「撤回此轮」，撤回后摘要显示「已撤回」且不展开卡片', async () => {
    const runtime = createScriptedRuntime()
    runtime.load([
      {
        kind: 'call',
        call: { callId: 'mut-1', toolName: 'create_elements', input: { elements: [] } },
      },
    ])
    const deps: AgentPanelDeps = {
      runtime,
      executeTool: async (call, episode): Promise<ToolExecutionResult> => ({
        ok: true,
        toolName: call.toolName,
        callId: call.callId,
        output: { summary: '已创建 3 个元素' },
        affectedIds: ['e1', 'e2', 'e3'],
        transaction: makeTx('tx-mut', episode),
      }),
      onHighlight: () => undefined,
    }

    const reverted = new Set<string>()
    const onRevert = vi.fn((ep: string) => {
      reverted.add(ep)
    })

    const { rerender } = render(
      <AgentPanel
        deps={deps}
        canvasId="ephemeral-revert"
        variant="dock"
        revertedEpisodes={reverted}
        onRevertEpisode={onRevert}
      />,
    )

    fireEvent.change(screen.getByLabelText('指令输入'), { target: { value: '创建三个节点' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    const summary = await screen.findByTestId('exec-episode-summary')
    expect(summary).toHaveAttribute('data-expanded', 'false')
    expect(summary).toHaveTextContent('1 次工具调用 · 影响 3 个元素')
    expect(document.querySelectorAll('.exec-card')).toHaveLength(0)

    // 折叠态直接点击「撤回此轮」
    fireEvent.click(within(summary).getByRole('button', { name: '撤回此轮' }))
    expect(onRevert).toHaveBeenCalledTimes(1)
    // 未展开卡片
    expect(summary).toHaveAttribute('data-expanded', 'false')

    // 重渲染注入已撤回集合：摘要显示「已撤回」，隐藏「撤回此轮」
    rerender(
      <AgentPanel
        deps={deps}
        canvasId="ephemeral-revert"
        variant="dock"
        revertedEpisodes={new Set(reverted)}
        onRevertEpisode={onRevert}
      />,
    )
    expect(summary).toHaveTextContent('已撤回')
    expect(within(summary).queryByRole('button', { name: '撤回此轮' })).toBeNull()
  })

  it('重试轮首个工具调用前不复用上一轮记录；多步自纠运行中错误码即时可见', async () => {
    const failedCall: ToolCall = {
      callId: 'c-fail-step1',
      toolName: 'update_elements',
      input: { updates: [] },
    }
    const retryStep2Call: ToolCall = {
      callId: 'c-recover-step2',
      toolName: 'create_elements',
      input: { elements: [] },
    }
    let releaseStep2!: (res: ToolExecutionResult) => void
    const step2Gate = new Promise<ToolExecutionResult>((resolve) => {
      releaseStep2 = resolve
    })

    const runtime = createScriptedRuntime()
    runtime.load([
      { kind: 'call', call: failedCall },
      { kind: 'call', call: retryStep2Call },
      { kind: 'say', text: '自纠完成' },
    ])
    const deps: AgentPanelDeps = {
      runtime,
      executeTool: async (call, episode): Promise<ToolExecutionResult> => {
        if (call.callId === failedCall.callId) {
          return {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'invalid_params',
            message: '更新列表不能为空',
            path: 'updates',
          }
        }
        await step2Gate
        return {
          ok: true,
          toolName: call.toolName,
          callId: call.callId,
          output: { summary: '已补建 1 个元素' },
          affectedIds: ['el-recovered'],
          transaction: makeTx('tx-recover', episode),
        }
      },
      onHighlight: () => undefined,
    }

    function SelfCorrectProbe() {
      const harness = useAgentHarness(deps, 'ephemeral-self-correct')
      return (
        <>
          <CanvasCommandBar
            isEmptyCanvas={false}
            harness={harness}
            selectedIds={[]}
            canvasElements={[]}
            templates={[]}
            onUseTemplate={() => undefined}
            onOpenFlawedOrderSample={() => undefined}
            liveStatusMirroredInDrawer
          />
          <AgentPanel deps={deps} controller={harness} variant="sidebar" />
        </>
      )
    }

    render(<SelfCorrectProbe />)
    fireEvent.change(screen.getAllByLabelText('指令输入')[0]!, {
      target: { value: '测试自纠错误可见' },
    })
    fireEvent.click(screen.getAllByRole('button', { name: '发送' })[0]!)

    // 第 1 步失败、第 2 步正在执行时：exec-live-status 恒为 1 且行内直接可见结构化错误码 invalid_params
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
      expect(screen.getByTestId('exec-live-status')).toHaveTextContent(
        '正在调用 添加元素…（第 2 步）',
      )
      expect(screen.getByTestId('exec-live-failure')).toHaveTextContent(
        'invalid_params:更新列表不能为空(updates)',
      )
      expect(screen.getAllByTestId('exec-live-failure')).toHaveLength(1)
      expect(
        screen.getAllByRole('alert').filter((node) => node.classList.contains('exec-live-error')),
      ).toHaveLength(1)
    })

    releaseStep2({
      ok: true,
      toolName: retryStep2Call.toolName,
      callId: retryStep2Call.callId,
      affectedIds: ['el-recovered'],
    })
    await waitFor(() => {
      expect(screen.queryByTestId('exec-live-status')).toBeNull()
    })

    // 纯函数验证：步骤间隙回退排除失败记录，不把失败步骤报成「正在调用」
    const failedTurnRecord = makeRecord({
      callId: 'c-failed-only',
      toolName: 'update_elements',
      episode: 'ep-fail-only',
      turnId: 'turn-fail',
      step: 1,
      status: 'failure',
    })
    expect(
      deriveLiveExecutionStatus([failedTurnRecord], { busy: true, activeTurnId: 'turn-fail' }),
    ).toBeNull()
  })

  it('重试轮在首个工具调用发出前不误显示上一轮状态，且保留上一轮失败摘要', async () => {
    let releaseRetryGate!: () => void
    const retryGate = new Promise<void>((resolve) => {
      releaseRetryGate = resolve
    })
    let callCount = 0
    const customRuntime = {
      async *converse() {
        callCount += 1
        const ep = `ep-retry-${callCount}`
        yield { kind: 'episode-started' as const, episode: ep }
        if (callCount === 1) {
          yield {
            kind: 'tool-call' as const,
            call: { callId: 'c-prev-1', toolName: 'update_elements', input: {} },
            episode: ep,
          }
          yield {
            kind: 'error' as const,
            error: { code: 'provider_error' as const, message: '模拟失败', retryable: true },
          }
          yield { kind: 'turn-done' as const }
          return
        }
        await retryGate
        yield { kind: 'text-delta' as const, text: '重试成功' }
        yield { kind: 'text-done' as const }
        yield { kind: 'turn-done' as const }
      },
      async resume() {},
      tools: () => [],
    }

    const deps: AgentPanelDeps = {
      runtime: customRuntime,
      executeTool: async (call) => ({
        ok: true,
        toolName: call.toolName,
        callId: call.callId,
        affectedIds: ['el-1'],
      }),
      onHighlight: () => undefined,
    }

    function SidebarRetryProbe() {
      const harness = useAgentHarness(deps, 'ephemeral-retry-isolation')
      return (
        <div>
          <CanvasCommandBar
            isEmptyCanvas={false}
            harness={harness}
            selectedIds={[]}
            canvasElements={[]}
            templates={[]}
            onUseTemplate={() => undefined}
            onOpenFlawedOrderSample={() => undefined}
            liveStatusMirroredInDrawer
          />
          <AgentPanel
            deps={deps}
            controller={harness}
            canvasId="ephemeral-retry-isolation"
            variant="sidebar"
          />
        </div>
      )
    }

    render(<SidebarRetryProbe />)
    fireEvent.change(screen.getAllByLabelText('指令输入')[0]!, { target: { value: '首轮请求' } })
    fireEvent.click(screen.getAllByRole('button', { name: '发送' })[0]!)

    // 首轮结束后出现重试按钮与首轮摘要
    const retryBtn = await screen.findByTestId('error-retry')
    expect(screen.getByTestId('exec-episode-summary')).toBeTruthy()

    // 点重试：新轮处于等待模型首字/首工具期间，DOM 中 exec-live-status 必须为 0，且首轮摘要保留
    fireEvent.click(retryBtn)
    await waitFor(() => {
      expect(callCount).toBe(2)
    })
    expect(screen.queryByTestId('exec-live-status')).toBeNull()
    expect(screen.queryByTestId('command-bar-live-status')).toBeNull()
    expect(screen.getByTestId('exec-episode-summary')).toBeTruthy()

    releaseRetryGate()
    await screen.findByText('重试成功')
  })

  it('formatToolDisplayName 覆盖 inspect_canvas / research_brief / environment_image 中文名 (#291)', () => {
    expect(formatToolDisplayName('inspect_canvas')).toBe('检查画布')
    expect(formatToolDisplayName('research_brief')).toBe('生成调研简报')
    expect(formatToolDisplayName('environment_image')).toBe('生成场景背景图')
  })
})
