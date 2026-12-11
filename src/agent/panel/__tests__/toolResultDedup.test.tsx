/**
 * 消息流与执行记录的渲染级测试（issue #163）：
 * 1) 工具结果与 Agent 回复内容完全相同 / 不同但包含时，结果文本在界面上只出现一次；
 * 2) 执行记录卡片默认折叠完整结果，只显示工具名、状态、耗时与受影响元素标签；
 * 3) 「撤回本轮 AI 改动」「撤回此轮」入口在折叠前后都可见可用；
 * 4) 右侧协作舱（sidebar）、全屏对话视图（feed）与 dock 三种形态行为一致，刷新恢复后仍成立。
 *
 * 使用真实 Mock Runtime + stub 的 executeTool / onHighlight，走完整的事件链路。
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentPanel } from '../AgentPanel'
import { useAgentHarness, type UseAgentHarnessResult } from '../useAgentHarness'
import type { AgentPanelDeps } from '../types'
import { agentSessionStorageKey } from '../../session/storage'
import { createMockRuntimeProvider } from '../../runtime'
import type {
  MockScript,
  RuntimeDeps,
  ScriptedRuntime,
  ToolRegistryFacade,
} from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'

const SUMMARY = '已创建 6 个元素'
const REPORT = [
  '【协作者与 AI 变更归因】共 1 轮有效编辑(已排除 0 轮已撤销操作):',
  '各参与方贡献:',
  '- AI Agent: 参与 1 轮, 新建 6 / 修改 0 / 删除 0',
].join('\n')
const AFFECTED = ['el-1', 'el-2', 'el-3', 'el-4', 'el-5', 'el-6']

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

/** 成功结果：带归因事务，因此卡片所在轮次会出现撤回入口 */
function makeSuccess(summary?: string): ToolExecutionResult {
  return {
    ok: true,
    toolName: callA.toolName,
    callId: callA.callId,
    affectedIds: AFFECTED,
    transaction: {
      id: 'txn-call-a',
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-test',
      hlc: { physical: 1759800000000, counter: 1 },
      operations: [{ kind: 'create', element: { id: 'el-1', type: 'text' } }],
    },
    ...(summary === undefined ? {} : { summary }),
  }
}

const makeFailure = (): ToolExecutionResult => ({
  ok: false,
  toolName: callA.toolName,
  callId: callA.callId,
  code: 'invalid_params',
  message: '第 1 个元素文本为空',
  path: '/elements/0/text',
})

interface RenderOptions {
  readonly variant?: 'dock' | 'feed' | 'sidebar'
  readonly result?: ToolExecutionResult
  readonly onRevertEpisode?: (episode: string) => void
  readonly executeTool?: AgentPanelDeps['executeTool']
}

let renderSeq = 0

/** 渲染面板：装载脚本的 Mock Runtime + stub 桥接回调；每个实例使用独立的会话命名空间 */
async function renderPanel(script: MockScript, options: RenderOptions = {}) {
  renderSeq += 1
  const runtime = createMockRuntimeProvider().createRuntime(runtimeDeps) as ScriptedRuntime
  runtime.load(script)
  const result = options.result ?? makeSuccess(SUMMARY)
  const executeTool = vi.fn(
    options.executeTool ?? (async (): Promise<ToolExecutionResult> => result),
  )
  const onHighlight = vi.fn()
  const deps: AgentPanelDeps = { runtime, executeTool, onHighlight }
  const canvasId = `dedup-canvas-${renderSeq}`
  const variant = options.variant ?? 'dock'
  let controllerRef: UseAgentHarnessResult | null = null
  function SidebarHarnessHost() {
    const harness = useAgentHarness(deps, canvasId, { previewMode: false, imageMode: 'native' })
    controllerRef = harness
    return (
      <AgentPanel
        deps={deps}
        controller={harness}
        canvasId={canvasId}
        variant="sidebar"
        elementLabels={{ 'el-1': '「需求梳理」', 'el-2': '「方案设计」' }}
        {...(options.onRevertEpisode === undefined
          ? {}
          : { onRevertEpisode: options.onRevertEpisode })}
      />
    )
  }

  const { container } = render(
    variant === 'sidebar' ? (
      <SidebarHarnessHost />
    ) : (
      <AgentPanel
        deps={deps}
        canvasId={canvasId}
        variant={variant}
        elementLabels={{ 'el-1': '「需求梳理」', 'el-2': '「方案设计」' }}
        {...(options.onRevertEpisode === undefined
          ? {}
          : { onRevertEpisode: options.onRevertEpisode })}
      />
    ),
  )
  const user = userEvent.setup()
  const send = async (message: string): Promise<void> => {
    if (variant === 'sidebar') {
      void controllerRef!.send(message)
      return
    }
    await user.type(screen.getByRole('textbox', { name: '指令输入' }), message)
    await user.click(screen.getByRole('button', { name: '发送' }))
  }
  /** 等本轮结束：发送按钮换回来（或只读 sidebar 下 busy 归 false）即本轮结束 */
  const waitTurnDone = async (): Promise<void> => {
    if (variant === 'sidebar') {
      await waitFor(() => {
        expect(controllerRef?.busy).toBe(false)
        expect(
          (controllerRef?.entries.length ?? 0) + (controllerRef?.records.length ?? 0),
        ).toBeGreaterThan(0)
      })
      return
    }
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument()
    })
  }
  return { canvasId, container, executeTool, onHighlight, runtime, send, waitTurnDone }
}

function countOccurrences(text: string, needle: string): number {
  return needle === '' ? 0 : text.split(needle).length - 1
}

/** 展开所有仍处于折叠态的轮次摘要，便于核对卡片级去重与「查看结果」折叠（issue #197） */
function expandEpisodeSummaries(root: ParentNode = document): void {
  root
    .querySelectorAll<HTMLElement>('[data-testid="exec-episode-summary"][data-expanded="false"]')
    .forEach((node) => fireEvent.click(node))
}

/** 界面上与「工具结果原文出现几次、Agent 回复显示什么、折叠状态」相关的稳定快照 */
function snapshot(container: HTMLElement, resultText: string) {
  expandEpisodeSummaries(container)
  return {
    occurrences: countOccurrences(container.textContent ?? '', resultText),
    replies: Array.from(container.querySelectorAll('.agent-text')).map((node) => node.textContent),
    resultFolded: Array.from(container.querySelectorAll('details.exec-result')).map(
      (node) => (node as HTMLDetailsElement).open,
    ),
    affectedLabels: Array.from(container.querySelectorAll('.exec-ref')).map(
      (node) => node.textContent,
    ),
  }
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(cleanup)

describe('工具结果原文在界面上只出现一次', () => {
  it('工具结果与 Agent 回复内容完全相同：结果文本只出现一次，且在执行记录卡片的「查看结果」里', async () => {
    const { send, waitTurnDone } = await renderPanel(
      [
        { kind: 'call', call: callA },
        { kind: 'say', text: REPORT },
      ],
      { result: makeSuccess(REPORT) },
    )

    await send('生成一份周报')
    await waitTurnDone()
    expandEpisodeSummaries()

    // 整个界面里这段结果原文只出现一次，消息流里没有重复的 Agent 回复
    expect(countOccurrences(document.body.textContent ?? '', REPORT)).toBe(1)
    // 多行文本用函数匹配器:字符串匹配器只规范化元素一侧,期望值里的换行不会被折叠
    expect(screen.getAllByText((_, node) => node?.textContent === REPORT)).toHaveLength(1)
    expect(document.querySelectorAll('.agent-text')).toHaveLength(0)
    // 用户指令仍在，执行记录卡片可追溯这段结果
    expect(screen.getByText('生成一份周报')).toBeInTheDocument()
    const body = screen.getByTestId('exec-result-body')
    // 正文文本节点与工具结果原文逐字一致，换行保留（样式层用 pre-wrap 呈现）
    expect(body.textContent).toBe(REPORT)
    expect(body.closest('details')).toBe(screen.getByTestId('exec-result'))
  })

  it('不同但包含：回复「结果原文 + 后缀」时，结果文本仍只出现一次，回复只显示后缀', async () => {
    const { send, waitTurnDone } = await renderPanel(
      [
        { kind: 'call', call: callA },
        { kind: 'say', text: `${SUMMARY}。包含元素：「需求梳理」` },
      ],
      { result: makeSuccess(SUMMARY) },
    )

    await send('生成示例流程图')
    await waitTurnDone()
    expandEpisodeSummaries()

    expect(countOccurrences(document.body.textContent ?? '', SUMMARY)).toBe(1)
    expect(screen.getAllByText(SUMMARY)).toHaveLength(1)
    // 回复气泡只剩后缀，不再把结果原文再写一遍
    expect(screen.getAllByText('包含元素：「需求梳理」')).toHaveLength(1)
    expect(document.querySelectorAll('.agent-text')).toHaveLength(1)
    expect(screen.getByTestId('exec-result-body')).toHaveTextContent(SUMMARY)
  })

  it('不同但包含：周报原文后面跟「涉及存活元素」时，回复只剩「涉及存活元素」一段', async () => {
    const { send, waitTurnDone } = await renderPanel(
      [
        { kind: 'call', call: callA },
        { kind: 'say', text: `${REPORT}\n\n涉及存活元素：「需求梳理」、「方案设计」` },
      ],
      { result: makeSuccess(REPORT) },
    )

    await send('总结一下当前谁改了什么')
    await waitTurnDone()
    expandEpisodeSummaries()

    expect(countOccurrences(document.body.textContent ?? '', REPORT)).toBe(1)
    const reply = document.querySelector('.agent-text')
    expect(reply).toHaveTextContent(/^涉及存活元素：「需求梳理」、「方案设计」$/)
    expect(reply).not.toHaveTextContent('【协作者与 AI 变更归因】')
  })

  it('与工具结果无关的回复照常显示，不受去重影响', async () => {
    const { send, waitTurnDone } = await renderPanel([
      { kind: 'say', text: '我来创建元素。' },
      { kind: 'call', call: callA },
      { kind: 'say', text: '创建完成。' },
    ])

    await send('创建一个文本')
    await waitTurnDone()
    expandEpisodeSummaries()

    expect(await screen.findByText('我来创建元素。')).toBeInTheDocument()
    expect(screen.getByText('创建完成。')).toBeInTheDocument()
    expect(screen.getAllByText(SUMMARY)).toHaveLength(1)
  })

  it('结果原文在回复里出现两次，但都来自同一条工具结果时，界面上仍只有卡片里那一处', async () => {
    const { send, waitTurnDone } = await renderPanel(
      [
        { kind: 'call', call: callA },
        { kind: 'say', text: `${SUMMARY}\n\n${SUMMARY}` },
      ],
      { result: makeSuccess(SUMMARY) },
    )

    await send('生成示例流程图')
    await waitTurnDone()
    expandEpisodeSummaries()

    expect(countOccurrences(document.body.textContent ?? '', SUMMARY)).toBe(1)
    expect(document.querySelectorAll('.agent-text')).toHaveLength(0)
  })
})

describe('执行记录卡片默认折叠完整结果', () => {
  it('默认只显示工具名、状态、耗时与受影响元素标签；完整结果折叠在「查看结果」后', async () => {
    const { send, waitTurnDone } = await renderPanel([{ kind: 'call', call: callA }])

    await send('生成示例流程图')
    await waitTurnDone()
    expandEpisodeSummaries()

    const record = screen.getByLabelText('执行记录')
    expect(within(record).getByText('create_elements')).toBeInTheDocument()
    expect(within(record).getByText('成功')).toBeInTheDocument()
    expect(within(record).getByText(/\d+ ms/)).toBeInTheDocument()

    // 完整结果默认折叠：折叠区未展开，入口文案为「查看结果」
    const fold = screen.getByTestId('exec-result')
    expect(fold).not.toHaveAttribute('open')
    expect(fold).toHaveProperty('open', false)
    expect(screen.getByTestId('exec-result-toggle')).toHaveTextContent('查看结果')
    expect(screen.getByTestId('exec-result-body')).toHaveTextContent(SUMMARY)

    // 受影响元素标签默认可见：在折叠区之外，仍是可点击的按钮
    const refs = within(record).getByLabelText('受影响元素')
    expect(within(refs).getAllByRole('button')).toHaveLength(AFFECTED.length)
    expect(fold).not.toContainElement(refs)
    expect(within(refs).getByRole('button', { name: '「需求梳理」' })).toBeInTheDocument()

    // 「入参」折叠区保留
    expect(within(record).getByText('入参')).toBeInTheDocument()
  })

  it('点开「查看结果」后完整结果可见，再点一次重新折叠', async () => {
    const { send, waitTurnDone } = await renderPanel([{ kind: 'call', call: callA }])

    await send('生成示例流程图')
    await waitTurnDone()
    expandEpisodeSummaries()

    const toggle = screen.getByTestId('exec-result-toggle')
    fireEvent.click(toggle)
    expect(screen.getByTestId('exec-result')).toHaveAttribute('open')
    expect(screen.getByTestId('exec-result-body').textContent).toBe(SUMMARY)

    fireEvent.click(toggle)
    expect(screen.getByTestId('exec-result')).not.toHaveAttribute('open')
  })

  it('受影响元素标签点击仍然定位元素（折叠不影响引用定位）', async () => {
    const { send, waitTurnDone, onHighlight } = await renderPanel([{ kind: 'call', call: callA }])

    await send('生成示例流程图')
    await waitTurnDone()
    expandEpisodeSummaries()

    fireEvent.click(screen.getByRole('button', { name: '「方案设计」' }))
    expect(onHighlight).toHaveBeenCalledTimes(1)
    expect(onHighlight).toHaveBeenCalledWith(['el-2'])
  })

  it('没有摘要的结果：「查看结果」里显示影响元素数兜底，保持可追溯', async () => {
    const { send, waitTurnDone } = await renderPanel([{ kind: 'call', call: callA }], {
      result: makeSuccess(),
    })

    await send('生成示例流程图')
    await waitTurnDone()
    expandEpisodeSummaries()

    expect(screen.getByTestId('exec-result-body')).toHaveTextContent('影响 6 个元素')
    expect(screen.getByTestId('exec-result')).not.toHaveAttribute('open')
  })

  it('失败记录：错误码、自纠提示与入参位置直接可见，不折叠进「查看结果」', async () => {
    const { send, waitTurnDone } = await renderPanel([{ kind: 'call', call: callA }], {
      result: makeFailure(),
    })

    await send('创建一个空文本元素')
    await waitTurnDone()

    const error = await screen.findByRole('alert')
    expect(error).toHaveTextContent('invalid_params:第 1 个元素文本为空(/elements/0/text)')
    expect(screen.queryByTestId('exec-result')).toBeNull()
    expect(screen.getByText('失败')).toBeInTheDocument()
  })

  it('执行中的记录还没有结果，不出现「查看结果」；结果返回后才出现', async () => {
    let release: (result: ToolExecutionResult) => void = () => undefined
    const pending = new Promise<ToolExecutionResult>((resolve) => {
      release = resolve
    })
    const { send, waitTurnDone } = await renderPanel([{ kind: 'call', call: callA }], {
      executeTool: () => pending,
    })

    await send('生成示例流程图')
    expect(await screen.findByLabelText('执行记录')).toBeInTheDocument()
    // 运行中只渲染单行瞬态状态，不出现「查看结果」（#197）
    expect(screen.getByTestId('exec-live-status')).toHaveTextContent(
      '正在调用 create_elements…（第 1 步）',
    )
    expect(screen.queryByTestId('exec-result')).toBeNull()

    release(makeSuccess(SUMMARY))
    await waitTurnDone()
    expandEpisodeSummaries()
    expect(screen.getByTestId('exec-result-body')).toHaveTextContent(SUMMARY)
  })
})

describe('撤回入口在折叠后仍然可见可用', () => {
  it('右侧协作舱：「撤回此轮」在轮次折叠与展开时都可见，点击回传该轮 episode', async () => {
    const onRevertEpisode = vi.fn()
    const { send, waitTurnDone } = await renderPanel([{ kind: 'call', call: callA }], {
      variant: 'sidebar',
      onRevertEpisode,
    })

    await send('生成示例流程图')
    await waitTurnDone()

    const revert = () => screen.getByRole('button', { name: '撤回此轮' })
    // 轮次折叠态：撤回入口直接在摘要行可见
    expect(screen.getByTestId('exec-episode-summary')).toHaveAttribute('data-expanded', 'false')
    expect(revert()).toBeInTheDocument()

    // 展开轮次与卡片结果后：撤回入口仍在折叠区之外且点击可用
    expandEpisodeSummaries()
    expect(screen.getByTestId('exec-result')).not.toHaveAttribute('open')
    expect(screen.getByTestId('exec-result')).not.toContainElement(revert())
    fireEvent.click(screen.getByTestId('exec-result-toggle'))
    expect(screen.getByTestId('exec-result')).toHaveAttribute('open')
    expect(revert()).toBeInTheDocument()
    fireEvent.click(revert())
    expect(onRevertEpisode).toHaveBeenCalledTimes(1)
    expect(onRevertEpisode).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f-]{36}$/))
  })

  it('dock / 全屏对话视图：「撤回此轮」在轮次折叠与展开时都可见，点击回传该轮 episode', async () => {
    const onRevertEpisode = vi.fn()
    const { send, waitTurnDone } = await renderPanel([{ kind: 'call', call: callA }], {
      variant: 'feed',
      onRevertEpisode,
    })

    await send('生成示例流程图')
    await waitTurnDone()

    const revert = () => screen.getByRole('button', { name: '撤回此轮' })
    expect(screen.getByTestId('exec-episode-summary')).toHaveAttribute('data-expanded', 'false')
    expect(revert()).toBeInTheDocument()

    expandEpisodeSummaries()
    expect(screen.getByTestId('exec-result')).not.toHaveAttribute('open')
    fireEvent.click(screen.getByTestId('exec-result-toggle'))
    expect(screen.getByTestId('exec-result')).toHaveAttribute('open')
    expect(revert()).toBeInTheDocument()
    fireEvent.click(revert())
    expect(onRevertEpisode).toHaveBeenCalledTimes(1)
  })
})

describe('右侧协作舱、全屏对话视图与 dock 行为一致', () => {
  const script: MockScript = [
    { kind: 'call', call: callA },
    { kind: 'say', text: `${SUMMARY}。包含元素：「需求梳理」` },
  ]

  it.each(['sidebar', 'feed', 'dock'] as const)(
    '%s 形态：结果原文只出现一次、回复只留后缀、标签默认可见',
    async (variant) => {
      const { send, waitTurnDone, container } = await renderPanel(script, { variant })

      await send('生成示例流程图')
      await waitTurnDone()

      expect(snapshot(container, SUMMARY)).toEqual({
        occurrences: 1,
        replies: ['包含元素：「需求梳理」'],
        resultFolded: [false],
        affectedLabels: ['「需求梳理」', '「方案设计」', 'el-3', 'el-4', 'el-5', 'el-6'],
      })
    },
  )

  it.each(['sidebar', 'feed', 'dock'] as const)(
    '%s 形态：回复与工具结果完全相同时不渲染回复气泡',
    async (variant) => {
      const { send, waitTurnDone, container } = await renderPanel(
        [
          { kind: 'call', call: callA },
          { kind: 'say', text: REPORT },
        ],
        { variant, result: makeSuccess(REPORT) },
      )

      await send('生成一份周报')
      await waitTurnDone()

      expect(snapshot(container, REPORT)).toEqual({
        occurrences: 1,
        replies: [],
        resultFolded: [false],
        affectedLabels: ['「需求梳理」', '「方案设计」', 'el-3', 'el-4', 'el-5', 'el-6'],
      })
    },
  )
})

describe('刷新恢复后去重与折叠仍然成立', () => {
  it('重新挂载后消息与执行记录从本地快照恢复：结果原文仍只出现一次，回复不再重复', async () => {
    const { canvasId, send, waitTurnDone } = await renderPanel(
      [
        { kind: 'call', call: callA },
        { kind: 'say', text: `${SUMMARY}。包含元素：「需求梳理」` },
      ],
      { variant: 'sidebar' },
    )

    await send('生成示例流程图')
    await waitTurnDone()
    // 等工具结果与 Agent 回复都已写入本地会话快照，再模拟刷新
    await waitFor(() => {
      const events = JSON.parse(
        window.localStorage.getItem(agentSessionStorageKey(canvasId)) ?? '[]',
      ) as Array<{ readonly kind: string }>
      expect(events.some((event) => event.kind === 'tool-result')).toBe(true)
      expect(events.some((event) => event.kind === 'assistant')).toBe(true)
    })

    cleanup()
    const restored = render(
      <AgentPanel
        deps={{
          runtime: createMockRuntimeProvider().createRuntime(runtimeDeps),
          executeTool: async () => makeSuccess(SUMMARY),
          onHighlight: () => undefined,
        }}
        canvasId={canvasId}
        variant="sidebar"
      />,
    )

    expect(await screen.findByText('生成示例流程图')).toBeInTheDocument()
    expect(screen.getByTestId('exec-episode-summary')).toHaveAttribute('data-expanded', 'false')
    expandEpisodeSummaries(restored.container)
    expect(countOccurrences(restored.container.textContent ?? '', SUMMARY)).toBe(1)
    expect(restored.container.querySelectorAll('.agent-text')).toHaveLength(1)
    expect(restored.container.querySelector('.agent-text')).toHaveTextContent(
      '包含元素：「需求梳理」',
    )
    expect(screen.getByTestId('exec-result')).not.toHaveAttribute('open')
  })
})

describe('抽屉轮次分组头编号（issue #195 B 线 review）', () => {
  it('多轮对话按全局 episode 顺序编号，而不是每轮都从「指令 1」开始', async () => {
    const { runtime, send, waitTurnDone, container } = await renderPanel(
      [{ kind: 'call', call: callA }],
      { variant: 'sidebar' },
    )

    await send('第一轮')
    await waitTurnDone()
    // 第二轮换一个 callId，避免工具结果按 callId 归并到下一条记录
    runtime.load([{ kind: 'call', call: { ...callA, callId: 'call-b' } }])
    await send('第二轮')
    await waitTurnDone()

    const headers = [...container.querySelectorAll('[data-testid="exec-episode-header"]')]
    expect(
      headers.map((header) => header.querySelector('.exec-episode-index')?.textContent?.trim()),
    ).toEqual(['指令 1', '指令 2'])
  })
})
