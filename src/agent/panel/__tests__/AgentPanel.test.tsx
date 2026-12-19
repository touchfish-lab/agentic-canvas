/**
 * 对话面板组件级测试(M1 任务 4.4,规格 agent-panel)。
 *
 * 使用真实 Mock Runtime(任务 3.2~3.3)+ stub 的 executeTool/onHighlight,
 * 验证面板经 AgentPanelDeps 注入后的完整链路:
 * 消息流渲染、工具执行循环(executeTool → resume → 流继续)、
 * 执行记录出现与 episode 分组、引用 chip 点击触发 onHighlight、错误事件展示。
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentPanel } from '../AgentPanel'
import { CANVAS_AGENT_LOCK_PREFIX, CANVAS_AGENT_LOCK_TTL_MS } from '../../session/canvasLock'
import { agentSessionStorageKey } from '../../session/storage'
import type { AgentPanelDeps } from '../types'
import { createMockRuntimeProvider, createOpenAICompatibleProvider } from '../../runtime'
import { createAppAssembly } from '../../../app/assembly'
import { createCanvasStore } from '../../../canvas/store'
import { original as oversizedMindmap } from '../../../tools/__tests__/fixtures/v3-new13'
import type {
  MockScript,
  RuntimeDeps,
  ScriptedRuntime,
  ToolRegistryFacade,
} from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'

/** UUID v4 格式(规格:episode 为全局唯一字符串,UUID v4) */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** 最小工具门面:Mock Runtime 只消费 list() */
const registryFacade: ToolRegistryFacade = {
  list: () => [],
  execute: async () => {
    throw new Error('测试门面不应被调用')
  },
  dryRun: async () => {
    throw new Error('测试门面不应被调用')
  },
}
const runtimeDeps: RuntimeDeps = { config: {}, registry: registryFacade }

const callA: ToolCall = {
  callId: 'call-a',
  toolName: 'create_elements',
  input: { elements: [{ tempId: 'tmp-1', kind: 'text', text: '你好' }] },
}

const callB: ToolCall = {
  callId: 'call-b',
  toolName: 'create_elements',
  input: { elements: [{ tempId: 'tmp-2', kind: 'shape' }] },
}

/** 构造成功结果(默认 executeTool stub 的返回形态) */
function makeSuccess(call: ToolCall): ToolExecutionResult {
  return {
    ok: true,
    toolName: call.toolName,
    callId: call.callId,
    affectedIds: ['elem-1'],
    transaction: {
      id: `txn-${call.callId}`,
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-test',
      hlc: { physical: 1759800000000, counter: 1 },
      operations: [{ kind: 'create', element: { id: 'elem-1', type: 'text' } }],
    },
    summary: '已创建 1 个元素',
  }
}

/** 构造失败结果(工具校验层回传模型自纠的形态) */
function makeFailure(call: ToolCall): ToolExecutionResult {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'invalid_params',
    message: '第 1 个元素文本为空:请提供非空 text 字段',
    path: '/elements/0/text',
  }
}

/** 渲染面板:装载脚本的 Mock Runtime + stub 桥接回调 */
async function renderPanel(
  script: MockScript,
  resultFor?: (call: ToolCall) => ToolExecutionResult,
  canvasId?: string,
  context?: AgentPanelDeps['context'],
  executeToolImpl?: (call: ToolCall) => Promise<ToolExecutionResult>,
) {
  const runtime = createMockRuntimeProvider().createRuntime(runtimeDeps) as ScriptedRuntime
  runtime.load(script)
  const executeTool = vi.fn(
    executeToolImpl ??
      (async (call: ToolCall): Promise<ToolExecutionResult> => (resultFor ?? makeSuccess)(call)),
  )
  const onHighlight = vi.fn()
  const deps: AgentPanelDeps = {
    runtime,
    executeTool,
    onHighlight,
    ...(context === undefined ? {} : { context }),
  }
  render(<AgentPanel deps={deps} canvasId={canvasId} />)

  const user = userEvent.setup()
  const send = async (message: string): Promise<void> => {
    await user.type(screen.getByRole('textbox', { name: '指令输入' }), message)
    await user.click(screen.getByRole('button', { name: '发送' }))
  }
  return { runtime, executeTool, onHighlight, send }
}

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
})

describe('AgentPanel(M1 任务 4.1~4.4)', () => {
  it('超限停止后先起草精简方案，用户发送前不再提交', async () => {
    const input = {
      template: 'mindmap',
      title: '知识管理',
      branches: Array.from({ length: 11 }, (_, i) => ({ label: String(i) })),
    }
    const { send, executeTool } = await renderPanel(
      ['m1', 'm2', 'm3'].map((callId) => ({
        kind: 'call' as const,
        call: { callId, toolName: 'create_scene', input },
      })),
      (call) => ({ ...makeFailure(call), path: '/branches', message: '最多允许 10 项' }),
    )
    await send('创建知识管理导图')
    fireEvent.click(await screen.findByRole('button', { name: '起草精简请求' }))
    const field = screen.getByRole('textbox', { name: '指令输入' }) as HTMLTextAreaElement
    expect(field.value).toContain('知识管理')
    expect(field.value).toContain('48 个节点')
    expect(executeTool).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  })
  it('同一批写入后导图超限时，后续跳过记录和回执不会遮掉精简入口', async () => {
    const store = createCanvasStore()
    const note = {
      elements: [
        {
          kind: 'text',
          tempId: 'tmp-note',
          text: '先写入的说明',
          position: { x: 0, y: 0 },
          size: { width: 160, height: 60 },
        },
      ],
    }
    const calls = [note, oversizedMindmap, oversizedMindmap, note].map((args, index) => ({
      index,
      id: 'step-' + index,
      type: 'function',
      function: {
        name: 'elements' in args ? 'create_elements' : 'create_scene',
        arguments: JSON.stringify(args),
      },
    }))
    const fetchImpl = vi.fn(async () => {
      const data = { choices: [{ delta: { tool_calls: calls }, finish_reason: 'tool_calls' }] }
      return new Response('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      })
    })
    const { panelDeps } = createAppAssembly(store, {
      runtimeProvider: createOpenAICompatibleProvider({ fetchImpl }),
    })
    render(<AgentPanel deps={{ ...panelDeps, maxSteps: 2 }} />)
    fireEvent.change(screen.getByRole('textbox', { name: '指令输入' }), {
      target: { value: '添加说明并创建知识管理导图' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    const draft = await screen.findByRole('button', { name: '起草精简请求' })
    expect(screen.getByText(/本轮实际改动/)).toBeInTheDocument()
    expect(store.getSnapshot().transactions).toHaveLength(1)
    fireEvent.click(draft)
    const field = screen.getByRole('textbox', { name: '指令输入' }) as HTMLTextAreaElement
    expect(field.value).toContain(oversizedMindmap.title)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
  it('历史错误不能触发最近一次用户输入，重试入口只属于最近一轮', async () => {
    const { runtime, send } = await renderPanel([
      { kind: 'fail', error: { code: 'provider_error', message: '第一轮中断', retryable: true } },
    ])
    await send('第一条指令')
    const old = await screen.findByRole('alert')
    expect(within(old).getByRole('button', { name: '重试' })).toBeInTheDocument()
    runtime.load([
      { kind: 'fail', error: { code: 'provider_error', message: '第二轮中断', retryable: true } },
    ])
    await send('另一条指令')
    expect(await screen.findByText('第二轮中断')).toBeInTheDocument()
    expect(within(old).queryByRole('button', { name: '重试' })).toBeNull()
    expect(screen.getAllByRole('button', { name: '重试' })).toHaveLength(1)
  })
  it('发送指令:消息流出现用户消息与 Mock 流式回复(拼接完整)', async () => {
    const reply =
      '你好,我是 Mock Agent,这是一段超过单个分片粒度的流式回复,验证 text-delta 追加渲染与 text-done 定型。'
    const { send } = await renderPanel([{ kind: 'say', text: reply }])

    await send('帮我画个流程图')

    expect(await screen.findByText('帮我画个流程图')).toBeInTheDocument()
    // 多分片文本追加后渲染为一条完整消息
    expect(await screen.findByText(reply)).toBeInTheDocument()
  })

  it('工具调用循环:executeTool 收到 call 与 episode,resume 被消费后流继续,执行记录出现', async () => {
    const { executeTool, send } = await renderPanel([
      { kind: 'say', text: '我来创建元素。' },
      { kind: 'call', call: callA },
      { kind: 'say', text: '创建完成。' },
    ])

    await send('创建一个文本')

    // resume 被消费的证明:工具调用之后的脚本步骤继续回放
    expect(await screen.findByText('创建完成。')).toBeInTheDocument()

    // executeTool 以 tool-call 事件的 call 与 episode(UUID)被调用
    expect(executeTool).toHaveBeenCalledTimes(1)
    expect(executeTool).toHaveBeenCalledWith(
      callA,
      expect.stringMatching(UUID_V4),
      expect.any(AbortSignal),
    )

    // 执行记录:默认折叠为单行摘要，展开后可见工具名 + 成功摘要（#197）
    const log = screen.getByLabelText('执行记录')
    const summary = within(log).getByTestId('exec-episode-summary')
    expect(summary).toHaveTextContent('1 次工具调用 · 影响 1 个元素')
    fireEvent.click(summary)
    expect(within(log).getByText('添加元素')).toBeInTheDocument()
    expect(within(log).getByText('已创建 1 个元素')).toBeInTheDocument()
  })

  it('引用定位:点击执行记录的 affectedIds chip → onHighlight 收到该元素 ID', async () => {
    const { onHighlight, send } = await renderPanel([{ kind: 'call', call: callA }])

    await send('创建一个文本')
    fireEvent.click(await screen.findByTestId('exec-episode-summary'))
    const chip = await screen.findByRole('button', { name: 'elem-1' })
    await userEvent.click(chip)

    expect(onHighlight).toHaveBeenCalledTimes(1)
    expect(onHighlight).toHaveBeenCalledWith(['elem-1'])
  })

  it('失败结果:执行记录展示错误码、自纠提示与入参位置', async () => {
    const { send } = await renderPanel([{ kind: 'call', call: callA }], makeFailure)

    await send('创建一个空文本元素')

    fireEvent.click(await screen.findByTestId('exec-episode-summary'))
    const record = await screen.findByText(/invalid_params:第 1 个元素文本为空/)
    expect(record).toHaveTextContent('(/elements/0/text)')
  })

  it('错误事件:展示可读信息与可重试提示,且不终止本轮回放', async () => {
    const { send } = await renderPanel([
      {
        kind: 'fail',
        error: { code: 'provider_error', message: '模拟供应商故障', retryable: true },
      },
      { kind: 'say', text: '兜底回复。' },
    ])

    await send('触发故障')

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('模拟供应商故障')).toBeInTheDocument()
    expect(within(alert).getByText('(可重试)')).toBeInTheDocument()
    expect(within(alert).getByRole('button', { name: '重试' })).toBeInTheDocument()
    // error 不终止流:兜底回复仍然出现
    expect(await screen.findByText('兜底回复。')).toBeInTheDocument()
  })

  it('刷新恢复的旧错误没有 lastInput, 不显示无效的重试按钮', async () => {
    window.localStorage.setItem(
      agentSessionStorageKey('default'),
      JSON.stringify([
        {
          id: 'old-error',
          turnId: 'old-turn',
          at: 1,
          kind: 'error',
          message: '上次会话的错误',
          retryable: true,
        },
      ]),
    )

    await renderPanel([])

    expect(screen.getByText('上次会话的错误')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
    expect(screen.queryByText('(可重试)')).toBeNull()
  })

  it('context snapshot 作为 session 事件落盘', async () => {
    const { send } = await renderPanel(
      [{ kind: 'say', text: '带上下文' }],
      undefined,
      undefined,
      () => ({
        text: 'system context',
        hash: 'deadbeef',
        selectedIds: [],
        elementCount: 0,
        estimatedChars: 14,
        estimatedTokens: 4,
      }),
    )

    await send('看上下文')
    await waitFor(() =>
      expect(window.localStorage.getItem(agentSessionStorageKey('default'))).not.toBeNull(),
    )
    const events = JSON.parse(
      window.localStorage.getItem(agentSessionStorageKey('default')) ?? '[]',
    ) as Array<{ kind: string; hash?: string; text?: string }>
    expect(events.some((event) => event.kind === 'context' && event.hash === 'deadbeef')).toBe(true)
  })

  it('不同 canvasId 的记忆互相隔离', async () => {
    const first = await renderPanel([{ kind: 'say', text: 'A 画布的回复' }], undefined, 'canvas-a')
    await first.send('A 画布的消息')
    expect(await screen.findByText('A 画布的回复')).toBeInTheDocument()
    await waitFor(() => expect(window.localStorage.length).toBeGreaterThan(0))

    cleanup()

    await renderPanel([], undefined, 'canvas-b')
    expect(screen.queryByText('A 画布的回复')).toBeNull()
    expect(screen.queryByText('A 画布的消息')).toBeNull()

    cleanup()

    await renderPanel([], undefined, 'canvas-a')
    expect(await screen.findByText('A 画布的回复')).toBeInTheDocument()
    expect(await screen.findByText('A 画布的消息')).toBeInTheDocument()
  })

  it('刷新恢复:重新挂载后消息与执行记录从本地快照恢复', async () => {
    const reply = '这条回复会被写入本地快照。'
    const { send } = await renderPanel([
      { kind: 'say', text: reply },
      { kind: 'call', call: callA },
    ])

    await send('创建一个文本并写入历史')
    expect(await screen.findByText(reply)).toBeInTheDocument()
    expect(await screen.findByTestId('exec-episode-summary')).toHaveTextContent(
      '1 次工具调用 · 影响 1 个元素',
    )
    await waitFor(() =>
      expect(window.localStorage.getItem(agentSessionStorageKey('default'))).not.toBeNull(),
    )

    cleanup()
    await renderPanel([])

    expect(await screen.findByText('创建一个文本并写入历史')).toBeInTheDocument()
    expect(await screen.findByText(reply)).toBeInTheDocument()
    const restoredSummary = await screen.findByTestId('exec-episode-summary')
    expect(restoredSummary).toHaveAttribute('data-expanded', 'false')
    fireEvent.click(restoredSummary)
    expect(await screen.findByText('已创建 1 个元素')).toBeInTheDocument()
  })

  it('图片附件进入用户消息, 无文本也可发送', async () => {
    await renderPanel([])
    const file = new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' })
    await userEvent.upload(screen.getByTestId('agent-image-input'), file)

    expect(await screen.findByAltText('shot.png')).toBeInTheDocument()
    const sendButton = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement
    expect(sendButton.disabled).toBe(false)
    await userEvent.click(sendButton)

    await waitFor(() => expect(screen.getAllByAltText('shot.png').length).toBeGreaterThan(0))
    expect(window.localStorage.getItem(agentSessionStorageKey('default'))).toContain('image/png')
  })

  it('在输入框粘贴图片会进入待发送附件', async () => {
    await renderPanel([])
    const file = new File([new Uint8Array([1, 2, 3])], 'pasted.png', { type: 'image/png' })
    fireEvent.paste(screen.getByRole('textbox', { name: '指令输入' }), {
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
        files: [file],
      },
    })

    expect(await screen.findByAltText('pasted.png')).toBeInTheDocument()
  })

  it('同一消息内多工具调用:执行记录归入同一 episode 分组', async () => {
    const { send } = await renderPanel([
      { kind: 'call', call: callA },
      { kind: 'call', call: callB },
    ])

    await send('创建两个元素')
    const summary = await screen.findByTestId('exec-episode-summary')
    expect(summary).toHaveTextContent('2 次工具调用 · 影响 1 个元素')
    fireEvent.click(summary)
    const toolNames = await screen.findAllByText('添加元素')
    expect(toolNames).toHaveLength(2)

    const groups = document.querySelectorAll('article[data-episode]')
    expect(groups).toHaveLength(1)
    expect(within(groups[0] as HTMLElement).getAllByText('添加元素')).toHaveLength(2)
  })
})

describe('M2 任务 6.3:取消与失败重试', () => {
  it('取消:点停止后本轮终止, 迟到结果不再 resume, 页面给出停止提示', async () => {
    let release: (result: ToolExecutionResult) => void = () => undefined
    const pending = new Promise<ToolExecutionResult>((resolve) => {
      release = resolve
    })
    const { runtime, executeTool, send } = await renderPanel(
      [{ kind: 'call', call: callA }],
      undefined,
      undefined,
      undefined,
      () => pending,
    )
    const resumeSpy = vi.spyOn(runtime, 'resume')

    await send('创建文本')
    expect(await screen.findByLabelText('执行记录')).toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: '停止' }))
    // 挂起中的工具调用在停止后才回传:harness 必须丢弃它而不是 resume 续写
    release(makeSuccess(callA))

    // 停止要有可见反馈，且运行中单行状态立即清零、该轮收口为摘要（不残留运行态）
    await waitFor(() => {
      expect(screen.getByText(/本轮已停止/)).toBeInTheDocument()
      expect(screen.queryByTestId('exec-live-status')).toBeNull()
    })
    const stoppedSummary = screen.getByTestId('exec-episode-summary')
    expect(stoppedSummary).toBeInTheDocument()
    expect(resumeSpy).not.toHaveBeenCalled()
    expect(executeTool).toHaveBeenCalledTimes(1)

    // 停止按钮换回发送按钮,输入框恢复可用(可以立刻再发一条)
    expect(await screen.findByRole('button', { name: '发送' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '指令输入' })).toBeEnabled()

    // 下一次发送清除停止提示
    runtime.load([{ kind: 'say', text: '重新开始' }])
    await send('再来一次')
    expect(await screen.findByText('重新开始')).toBeInTheDocument()
    expect(screen.queryByText(/本轮已停止/)).toBeNull()
  })

  it('失败重试:点重试复用上一轮输入开新 turn, 用户消息不重复', async () => {
    const { runtime, send } = await renderPanel([
      {
        kind: 'fail',
        error: { code: 'provider_error', message: '模拟供应商故障', retryable: true },
      },
    ])

    await send('帮我画个流程图')
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('模拟供应商故障')).toBeInTheDocument()

    // 第二轮换成成功脚本:重试走的是同一个 runtime,只是脚本被换掉了
    runtime.load([{ kind: 'say', text: '这次成功了' }])

    const user = userEvent.setup()
    await user.click(within(alert).getByRole('button', { name: '重试' }))

    expect(await screen.findByText('这次成功了')).toBeInTheDocument()
    // 界面上只有一条用户消息,持久化的 session 里也只有一条 user 事件
    expect(screen.getAllByText('帮我画个流程图')).toHaveLength(1)
    const events = JSON.parse(
      window.localStorage.getItem(agentSessionStorageKey('default')) ?? '[]',
    ) as Array<{ kind: string }>
    expect(events.filter((event) => event.kind === 'user')).toHaveLength(1)
  })
})

it('读取中的附件阻止推荐动作，读取完成后点击推荐只发送一次', async () => {
  await renderPanel([{ kind: 'say', text: '第一轮完成' }])
  let finish!: (value: string) => void
  const content = new Promise<string>((resolve) => {
    finish = resolve
  })
  const file = Object.assign(new File(['test'], 'slow.ts'), { text: () => content })
  fireEvent.change(screen.getByTestId('code-attachment'), { target: { files: [file] } })
  const suggestion = screen.getByRole('button', { name: '生成示例流程图' })
  expect(suggestion).toBeDisabled()
  fireEvent.click(suggestion)
  expect(screen.getByText('正在读取附件…')).toBeInTheDocument()
  finish('const attachmentOnce = 42')
  await screen.findByTitle('移除附件')
  expect(suggestion).toBeEnabled()
  fireEvent.click(suggestion)
  await screen.findByText('第一轮完成')
  expect(screen.queryByTitle('移除附件')).toBeNull()
  expect(screen.getAllByText(/attachmentOnce/)).toHaveLength(1)
})

it.each(['初始', '排队'])('%s指令不抢占或带出尚未提交的附件', async (source) => {
  const runtime = createMockRuntimeProvider().createRuntime(runtimeDeps) as ScriptedRuntime
  runtime.load([{ kind: 'say', text: '旧指令已完成' }])
  const deps: AgentPanelDeps = { runtime, executeTool: vi.fn(), onHighlight: vi.fn() }
  const consumed = vi.fn()
  const view = render(<AgentPanel deps={deps} />)
  const file = Object.assign(new File(['test'], 'draft.ts'), {
    text: async () => 'private-draft-329',
  })
  fireEvent.change(screen.getByTestId('code-attachment'), { target: { files: [file] } })
  const remove = await screen.findByTitle('移除附件')
  const request =
    source === '初始'
      ? { initialPrompt: '原始内容', onPromptConsumed: consumed }
      : {
          externalPrompt: { id: 1, text: '原始内容' },
          onExternalPromptConsumed: () => {
            consumed()
            view.rerender(<AgentPanel deps={deps} />)
          },
        }
  view.rerender(<AgentPanel deps={deps} {...request} />)
  // 外部队列在下一拍触发；跨过调度点，确保等待期间没有消费。
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 0))
  })
  expect(consumed).not.toHaveBeenCalled()
  expect(remove).toBeInTheDocument()
  fireEvent.click(remove)
  await screen.findByText('旧指令已完成')
  expect(consumed).toHaveBeenCalledTimes(1)
  expect(screen.getByText('原始内容')).toBeInTheDocument()
  expect(window.localStorage.getItem(agentSessionStorageKey('default'))).not.toContain(
    'private-draft-329',
  )
})

it.each(['租约丢失', '上下文失败'])(
  '%s时保留助手的文字和附件，重新发送后才命名会话和清空草稿',
  async (cause) => {
    const runtime = createMockRuntimeProvider().createRuntime(runtimeDeps) as ScriptedRuntime
    runtime.load([{ kind: 'say', text: '已成功发送' }])
    const onFirstPrompt = vi.fn()
    let contextFails = cause === '上下文失败'
    const deps: AgentPanelDeps = {
      runtime,
      executeTool: vi.fn(),
      onHighlight: vi.fn(),
      context: () => {
        if (contextFails) throw new Error('无法构建测试上下文')
        return undefined
      },
    }
    render(<AgentPanel deps={deps} onFirstPrompt={onFirstPrompt} />)
    const file = Object.assign(new File(['test'], 'retry.ts'), {
      text: async () => 'test-retry-327',
    })
    const input = screen.getByRole('textbox', { name: '指令输入' })
    fireEvent.change(input, { target: { value: '核对这段代码' } })
    fireEvent.change(screen.getByTestId('code-attachment'), { target: { files: [file] } })
    const remove = await screen.findByTitle('移除附件')
    const key = CANVAS_AGENT_LOCK_PREFIX + 'default'
    const send = screen.getByRole('button', { name: '发送' })
    if (cause === '租约丢失') {
      window.localStorage.setItem(
        key,
        JSON.stringify({ owner: 'other-tab', expiresAt: Date.now() + CANVAS_AGENT_LOCK_TTL_MS }),
      )
    }
    fireEvent.click(send)
    if (cause === '租约丢失') {
      await waitFor(() => expect(send).toBeDisabled())
      window.localStorage.removeItem(key)
    } else {
      await screen.findByText(/无法构建测试上下文/)
      expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
      contextFails = false
    }
    expect(onFirstPrompt).not.toHaveBeenCalled()
    expect(input).toHaveValue('核对这段代码')
    expect(remove).toBeInTheDocument()
    expect(screen.queryByText(/test-retry-327/)).toBeNull()
    const again = await screen.findByRole('button', { name: '发送' })
    await waitFor(() => expect(again).toBeEnabled(), { timeout: 2500 })
    fireEvent.click(again)
    await screen.findByText('已成功发送')
    expect(onFirstPrompt).toHaveBeenCalledExactlyOnceWith('核对这段代码')
    expect(input).toHaveValue('')
    expect(screen.queryByTitle('移除附件')).toBeNull()
    expect(screen.getAllByText(/test-retry-327/)).toHaveLength(1)
  },
)
