/**
 * 统一画布指令栏（issue #192）单元测试与集成测试：
 * 1) createFlawedOrderFlowSample() 经 analyzeCanvasHealth 同时检出 isolated-node / overlapping-nodes / empty-shape；
 * 2) 空画布显示破冰卡（command-bar-launcher），出现第 1 个元素后切换为底部常驻（command-bar-docked），清空后继续停靠；
 * 3) 全应用任意视图与抽屉状态下仅存在 1 个 Agent 文本输入框（textarea[data-agent-input]）；
 * 4) 框选 3 个元素自动生成 3 个选区 Chip，提交后发给 Harness 的上下文包含这 3 个元素引用；
 * 5) 取消选择后自动选区 Chip 移除，手动 `@` 添加的 Chip 保留；
 * 6) 破冰卡粘贴框提交自动拼接建图前缀并在 Mock 模式下完成一轮建图；
 * 7) 破冰卡「打开示例」以 origin 'user' 写入示例并可通过体检检出全部 3 类瑕疵；
 * 8) 选区工具条不再存在独立就地 AI 气泡，点击 AI 按钮聚焦统一指令栏；
 * 9) 待审批挂起时破冰入口禁用；粘贴标记跨形态切换后不误加转图前缀。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LAUNCHER_PASTE_PROMPT_PREFIX } from '../../agent/panel'
import { AGENT_SESSION_STORAGE_PREFIX, loadSessionEvents } from '../../agent/session/storage'
import { createEmptyCanvasDocument } from '../../shared/element'
import { analyzeCanvasHealth } from '../../tools/insights/diagnostics'
import { App } from '../App'
import { WORKBENCH_PREFS_KEY } from '../modelConfigPreference'
import { createFlawedOrderFlowSample } from '../templates'

function agentTextareas(): NodeListOf<HTMLTextAreaElement> {
  return document.querySelectorAll<HTMLTextAreaElement>('textarea[data-agent-input]')
}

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

describe('createFlawedOrderFlowSample（#192 含逻辑漏洞的订单状态流示例）', () => {
  it('写入画布文档后 analyzeCanvasHealth 同时包含 isolated-node、overlapping-nodes、empty-shape', () => {
    const sampleElements = createFlawedOrderFlowSample()
    const doc = createEmptyCanvasDocument({ id: 'order-sample', title: '订单状态流' })
    const elementsMap = Object.fromEntries(sampleElements.map((el) => [el.id, el]))
    const report = analyzeCanvasHealth({ ...doc, elements: elementsMap })
    const kinds = new Set(report.issues.map((issue) => issue.kind))

    expect(kinds.has('isolated-node')).toBe(true)
    expect(kinds.has('overlapping-nodes')).toBe(true)
    expect(kinds.has('empty-shape')).toBe(true)
    // 包含主状态流节点
    const texts = sampleElements.filter((el) => el.type === 'shape').map((el) => el.text)
    expect(texts).toEqual(
      expect.arrayContaining(['待支付', '已支付', '已发货', '已完成', '已取消']),
    )
  })
})

describe('统一画布指令栏（#192）', () => {
  it('0 元素显示破冰卡，出现元素后切到底部常驻，清空后继续停靠；全应用恒仅有 1 个 Agent textarea', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    // 1. 0 元素：破冰卡形态 + 唯一 Agent textarea
    const launcher = screen.getByTestId('command-bar-launcher')
    expect(
      within(launcher).getByPlaceholderText(
        '描述想画的流程图、架构图或思维导图，也可直接粘贴文档内容…',
      ),
    ).toBeTruthy()
    expect(within(launcher).getByTestId('launcher-pill-paste-to-diagram')).toHaveTextContent(
      '粘贴文本转流程/架构图',
    )
    expect(within(launcher).getByTestId('launcher-pill-mindmap')).toHaveTextContent(
      '一句话发散思维导图',
    )
    expect(within(launcher).getByTestId('launcher-pill-flawed-order')).toHaveTextContent(
      '试用示例：电商订单流转图',
    )
    expect(within(launcher).getByTestId('template-flow')).toHaveTextContent('流程图')
    expect(within(launcher).getByTestId('template-architecture')).toHaveTextContent('架构图')
    expect(within(launcher).getByTestId('template-mindmap')).toHaveTextContent('思维导图')
    expect(agentTextareas()).toHaveLength(1)

    // 展开抽屉后由右侧接管输入
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    const drawer = await screen.findByTestId('right-workbench')
    expect(drawer.querySelectorAll('textarea[data-agent-input]')).toHaveLength(1)
    expect(screen.getByTestId('command-bar-collapsed')).toBeTruthy()
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    expect(agentTextareas()).toHaveLength(1)

    // 2. 添加第 1 个元素：切换为底部常驻形态
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    expect(screen.queryByTestId('command-bar-launcher')).toBeNull()
    expect(screen.getByTestId('command-bar-docked')).toBeTruthy()
    expect(agentTextareas()).toHaveLength(1)

    // 3. 删除该元素清空画布：继续停靠
    fireEvent.keyDown(document.body, { key: 'Delete' })
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0)
    })
    expect(screen.getByTestId('command-bar-docked')).toBeTruthy()
    expect(screen.queryByTestId('command-bar-launcher')).toBeNull()
    expect(agentTextareas()).toHaveLength(1)

    // 4. 切到全屏对话视图：全应用仍只有 1 个 Agent textarea
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('open-feed-view-menu-item'))
    await screen.findByTestId('feed-back-to-canvas')
    expect(agentTextareas()).toHaveLength(1)
  })

  it.each(['仅图片', '粘贴转图', '思维导图'])('%s 首轮发送由抽屉接管输入', async (entry) => {
    render(<App autoSyncProviderSettings={false} />)
    const launcher = within(screen.getByTestId('command-bar-launcher'))
    const title = screen.getByTestId('canvas-title').textContent
    if (entry === '仅图片') {
      const file = new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' })
      fireEvent.change(launcher.getByTestId('agent-image-input'), { target: { files: [file] } })
      await launcher.findByAltText('shot.png')
      fireEvent.click(launcher.getByRole('button', { name: '发送' }))
    } else if (entry === '粘贴转图') {
      const pill = launcher.getByTestId('launcher-pill-paste-to-diagram')
      fireEvent.click(pill)
      expect(screen.queryByTestId('right-workbench')).toBeNull()
      fireEvent.change(launcher.getByLabelText('指令输入'), { target: { value: '订单流' } })
      fireEvent.click(pill)
    } else {
      fireEvent.click(launcher.getByTestId('launcher-pill-mindmap'))
    }
    expect(screen.getByTestId('canvas-title').textContent).toBe(
      entry === '粘贴转图' ? '订单流' : title,
    )
    expect(screen.getByTestId('command-bar-collapsed')).toBeVisible()
    expect(agentTextareas()).toHaveLength(1)
    expect(screen.getByTestId('right-workbench')).toContainElement(agentTextareas()[0])
    await waitFor(() => expect(screen.queryByTestId('exec-live-status')).toBeNull())
  })

  it('专注模式首轮发送保持抽屉关闭', async () => {
    render(<App autoSyncProviderSettings={false} />)
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
    expect(screen.getByTestId('exit-zen-mode-btn')).toBeTruthy()
    const launcher = within(screen.getByTestId('command-bar-launcher'))
    fireEvent.change(launcher.getByLabelText('指令输入'), { target: { value: '你能搜索了吗' } })
    fireEvent.click(launcher.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(screen.queryByTestId('exec-live-status')).toBeNull())
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    expect(screen.getByTestId('command-bar-docked')).toBeTruthy()
  })

  it('破冰卡粘贴文本提交拼接指定前缀并在 Mock 模式下走完一轮建图', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    const launcher = screen.getByTestId('command-bar-launcher')
    const input = within(launcher).getByLabelText('指令输入')
    fireEvent.paste(input, { clipboardData: { files: [], items: [] } })
    fireEvent.change(input, {
      target: { value: '用户提交订单后校验库存，通过则扣款发货，否则提示缺货' },
    })
    fireEvent.click(within(launcher).getByRole('button', { name: '发送' }))

    await waitFor(
      () => {
        expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThanOrEqual(3)
      },
      { timeout: 6000 },
    )
    // 连线层先于节点层渲染且可能有空占位 <g>，可见元素断言必须落在 nodes 层（issue #192 / #195）
    const nodesLayer = container.querySelector<SVGGElement>('g[data-layer="nodes"]')!
    expect(nodesLayer.querySelectorAll('g[data-element-id]').length).toBeGreaterThanOrEqual(1)
    expect(nodesLayer.querySelector('g[data-element-id][data-type="shape"]')).not.toBeNull()
    expect(screen.getByTestId('command-bar-collapsed')).toBeTruthy()
    const drawer = await screen.findByTestId('right-workbench')
    expect(drawer.textContent).toContain(LAUNCHER_PASTE_PROMPT_PREFIX)
  })

  it('点击「打开示例」以 user 事务写入订单状态流并切到底部形态', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    fireEvent.click(screen.getByTestId('launcher-pill-flawed-order'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThanOrEqual(10)
    })
    expect(screen.getByTestId('command-bar-docked')).toBeTruthy()
    expect(container.textContent).toContain('待支付')
    expect(container.textContent).toContain('售后退款审核')

    // 展开操作日志确认写入来源为人工（origin: 'user'）
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    fireEvent.click(screen.getByTestId('right-tab-audit'))
    const timeline = await screen.findByTestId('audit-timeline')
    expect(within(timeline).getByTestId('audit-filter-user').textContent).toMatch(/手动\s*[1-9]/)
  })

  it('选中 3 个元素自动生成 3 个选区 Chip，提交后上下文包含全部 3 个元素引用；取消选择保留手动 @ Chip', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
    window.localStorage.setItem('ac::agent::mode::v1', 'real')
    window.localStorage.setItem(
      WORKBENCH_PREFS_KEY,
      JSON.stringify({
        theme: 'light',
        thinkingEffort: 'off',
        customModel: '',
        userName: 'Tester',
      }),
    )

    const capturedRequestBodies: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      capturedRequestBodies.push(String(init?.body ?? ''))
      const body =
        `data: ${JSON.stringify({ choices: [{ delta: { content: '已收到 3 个元素上下文。' }, finish_reason: 'stop' }] })}\n\n` +
        'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id][data-type="shape"]')).toHaveLength(3)
    })

    const shapes = Array.from(
      container.querySelectorAll<SVGGElement>('[data-element-id][data-type="shape"]'),
    )
    const shapeIds = shapes.map((node) => node.getAttribute('data-element-id')!)
    expect(shapeIds).toHaveLength(3)

    // 先手动通过 `@` 添加文本标题节点为手动 Chip
    const textNode = container.querySelector<SVGGElement>('[data-element-id][data-type="text"]')!
    const textId = textNode.getAttribute('data-element-id')!

    const commandBar = screen.getByTestId('command-bar-docked')
    const input = within(commandBar).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '@' } })
    const picker = await within(commandBar).findByTestId('mention-picker')
    fireEvent.click(within(picker).getByTestId(`mention-option-${textId}`))
    expect(within(commandBar).getByTestId(`mention-chip-${textId}`)).toBeTruthy()

    // Shift 多选 3 个图形节点
    fireEvent.click(shapes[0]!)
    fireEvent.click(shapes[1]!, { shiftKey: true })
    fireEvent.click(shapes[2]!, { shiftKey: true })

    // 指令栏自动出现 3 个选区 Chip，且与手动 `@` Chip 共存
    for (const id of shapeIds) {
      expect(within(commandBar).getByTestId(`selection-chip-${id}`)).toBeTruthy()
    }
    expect(within(commandBar).getByTestId(`mention-chip-${textId}`)).toBeTruthy()

    // 选区工具条不再存在独立就地 AI 气泡，点击 AI 按钮聚焦统一指令栏
    const toolbar = screen.getByTestId('selection-toolbar')
    expect(within(toolbar).queryByTestId('selection-inline-ai-toggle')).toBeNull()
    expect(screen.queryByTestId('selection-inline-ai-panel')).toBeNull()
    fireEvent.click(within(toolbar).getByTestId('selection-ask-ai'))
    expect(input).toHaveFocus()

    // 取消选择：3 个自动选区 Chip 立即移除，手动 `@` Chip 保留
    fireEvent.click(container.querySelector('[data-role="canvas-background"]')!)
    await waitFor(() => {
      for (const id of shapeIds) {
        expect(within(commandBar).queryByTestId(`selection-chip-${id}`)).toBeNull()
      }
    })
    expect(within(commandBar).getByTestId(`mention-chip-${textId}`)).toBeTruthy()

    // 重新选中 3 个图形节点并提交，拦截发往上游的请求验证上下文包含全部 3 个元素引用
    fireEvent.click(shapes[0]!)
    fireEvent.click(shapes[1]!, { shiftKey: true })
    fireEvent.click(shapes[2]!, { shiftKey: true })
    for (const id of shapeIds) {
      expect(within(commandBar).getByTestId(`selection-chip-${id}`)).toBeTruthy()
    }

    fireEvent.change(input, { target: { value: '帮我统一这几个节点的措辞' } })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(capturedRequestBodies.length).toBeGreaterThanOrEqual(1)
    })
    const payload = capturedRequestBodies[0]!
    for (const id of shapeIds) {
      expect(payload).toContain(id)
    }
    expect(payload).toContain(textId)
  })

  it.each([
    ['只针对这两个节点补充细节，绝不要动左侧改造前区域和其他无关节点', 'pair'],
    ['只更改这个节点的文字', 'manual'],
    ['只改这个节点', 'pure'],
    ['只针对提及的节点补充说明，别动选区', 'manual'],
    ['只改 @ 的节点，选区保持不变', 'manual'],
    ['选区仅供参考，只扩展提及的节点', 'manual'],
    ['仅修改选中元素', 'selected'],
    ['手动提及的节点仅供参考，只改选区', 'selected'],
    ['仅供参考，请对齐所有元素', 'unrestricted'],
    ['只改选区和手动提及的节点', 'both'],
    ['只改框选的元素', 'overlap'],
    ['只改选区', 'pure'],
  ])('局部编辑提交准确的引用，保留选区上下文：%s', async (prompt, target) => {
    const { container } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('template-flow'))
    const bar = within(await screen.findByTestId('command-bar-docked'))
    const input = bar.getByLabelText('指令输入')
    const shapes = container.querySelectorAll('[data-element-id][data-type="shape"]')
    const selected = shapes[0]!.getAttribute('data-element-id')!
    const manual = [shapes[1]!.getAttribute('data-element-id')!]
    if (target === 'pair') manual.push(shapes[2]!.getAttribute('data-element-id')!)
    fireEvent.click(shapes[0]!)
    if (target === 'overlap') {
      fireEvent.change(input, { target: { value: '@' } })
      fireEvent.click(await bar.findByTestId('mention-option-' + selected))
    }
    for (const id of target === 'pure' ? [] : manual) {
      fireEvent.change(input, { target: { value: '@' } })
      fireEvent.click(await bar.findByTestId('mention-option-' + id))
    }
    fireEvent.change(input, { target: { value: prompt } })
    fireEvent.click(bar.getByRole('button', { name: '发送' }))
    let expectedMentions: readonly string[] = []
    if (target === 'both') expectedMentions = [selected, ...manual]
    if (target === 'manual' || target === 'pair' || target === 'unrestricted')
      expectedMentions = manual
    if (target === 'overlap') expectedMentions = [selected]
    await waitFor(() => {
      const events = Object.keys(localStorage)
        .filter((key) => key.startsWith(AGENT_SESSION_STORAGE_PREFIX))
        .flatMap((key) =>
          loadSessionEvents(key.slice(AGENT_SESSION_STORAGE_PREFIX.length), localStorage),
        )
      expect(events.find((event) => event.kind === 'user')?.mentionedIds).toEqual(expectedMentions)
      expect(events.find((event) => event.kind === 'context')?.selectedIds).toEqual([selected])
    })
  })

  it('仅选中画布元素而不显式 @ 提及时，不会把选区注入 mentionedIds 触发受限 MentionScope', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
    window.localStorage.setItem('ac::agent::mode::v1', 'real')
    window.localStorage.setItem(
      WORKBENCH_PREFS_KEY,
      JSON.stringify({
        theme: 'light',
        thinkingEffort: 'off',
        customModel: '',
        userName: 'Tester',
      }),
    )

    const { container } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('template-flow'))
    const bar = within(await screen.findByTestId('command-bar-docked'))
    const shapes = container.querySelectorAll('[data-element-id][data-type="shape"]')
    const selectedId = shapes[0]!.getAttribute('data-element-id')!
    const otherId = shapes[1]!.getAttribute('data-element-id')!

    let step = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      step += 1
      if (step === 1) {
        const body =
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call-global-edit',
                      type: 'function',
                      function: {
                        name: 'update_elements',
                        arguments: JSON.stringify({
                          updates: [{ elementId: otherId, text: '跨选区全局修改成功' }],
                        }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          })}\n\n` + 'data: [DONE]\n\n'
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      }
      const body =
        `data: ${JSON.stringify({
          choices: [{ delta: { content: '已完成更新' }, finish_reason: 'stop' }],
        })}\n\n` + 'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    fireEvent.click(shapes[0]!)
    const input = bar.getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '只保留关键标题并修改其他节点文字' } })
    fireEvent.click(bar.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      const targetNode = container.querySelector(`[data-element-id="${otherId}"]`)
      expect(targetNode?.textContent).toContain('跨选区全局修改成功')
    })

    const events = Object.keys(localStorage)
      .filter((key) => key.startsWith(AGENT_SESSION_STORAGE_PREFIX))
      .flatMap((key) =>
        loadSessionEvents(key.slice(AGENT_SESSION_STORAGE_PREFIX.length), localStorage),
      )
    expect(events.find((event) => event.kind === 'user')?.mentionedIds).toEqual([])
    expect(events.find((event) => event.kind === 'context')?.selectedIds).toEqual([selectedId])
  })

  it('重试轮自动恢复上轮提交的引用元素，且选中连线也生成选区 Chip 并注入上下文', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
    window.localStorage.setItem('ac::agent::mode::v1', 'real')
    window.localStorage.setItem(
      WORKBENCH_PREFS_KEY,
      JSON.stringify({
        theme: 'light',
        thinkingEffort: 'off',
        customModel: '',
        userName: 'Tester',
      }),
    )

    const capturedRequestBodies: string[] = []
    let attempt = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      attempt += 1
      capturedRequestBodies.push(String(init?.body ?? ''))
      if (attempt <= 2) {
        return new Response(JSON.stringify({ error: { message: 'temporary 503' } }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        })
      }
      const body =
        `data: ${JSON.stringify({ choices: [{ delta: { content: '重试已成功。' }, finish_reason: 'stop' }] })}\n\n` +
        'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-element-id][data-type="connector"]').length,
      ).toBeGreaterThanOrEqual(1)
    })

    const firstShape = container.querySelector<SVGGElement>('[data-element-id][data-type="shape"]')!
    const firstConnector = container.querySelector<SVGGElement>(
      '[data-element-id][data-type="connector"]',
    )!
    const shapeId = firstShape.getAttribute('data-element-id')!
    const connectorId = firstConnector.getAttribute('data-element-id')!

    const commandBar = screen.getByTestId('command-bar-docked')
    fireEvent.click(firstShape)
    fireEvent.click(firstConnector, { shiftKey: true })

    // 图形与连线都必须生成对应的选区 Chip
    expect(within(commandBar).getByTestId(`selection-chip-${shapeId}`)).toBeTruthy()
    expect(within(commandBar).getByTestId(`selection-chip-${connectorId}`)).toBeTruthy()

    const input = within(commandBar).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '检查这个节点和连线' } })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    // 展开抽屉等待失败并取消画布选择，再点抽屉中的重试按钮
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    const drawer = await screen.findByTestId('right-workbench')
    const retryBtn = await within(drawer).findByTestId('error-retry')

    // 取消选择后点重试：重试轮 payload 仍应包含首轮提交的 shapeId 与 connectorId
    fireEvent.click(container.querySelector('[data-role="canvas-background"]')!)
    fireEvent.click(retryBtn)

    await waitFor(() => {
      expect(capturedRequestBodies.length).toBeGreaterThanOrEqual(2)
    })
    const retryPayload = capturedRequestBodies[1]!
    expect(retryPayload).toContain(shapeId)
    expect(retryPayload).toContain(connectorId)
  })

  it('运行中或待审批挂起时破冰示例与模板入口禁用且不写入画布；离开破冰卡清空粘贴标记且粘贴保留技能前缀', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
    window.localStorage.setItem('ac::agent::mode::v1', 'real')
    window.localStorage.setItem(
      WORKBENCH_PREFS_KEY,
      JSON.stringify({
        theme: 'light',
        thinkingEffort: 'off',
        customModel: '',
        userName: 'Tester',
      }),
    )

    let resolveStream!: () => void
    const capturedBodies: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      capturedBodies.push(String(init?.body ?? ''))
      await new Promise<void>((resolve) => {
        resolveStream = resolve
      })
      const body =
        `data: ${JSON.stringify({ choices: [{ delta: { content: '已完成。' }, finish_reason: 'stop' }] })}\n\n` +
        'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    const launcher = screen.getByTestId('command-bar-launcher')
    const input = within(launcher).getByLabelText('指令输入')

    // 1. 破冰卡内先选 /flow 技能，再粘贴文本提交：同时保留技能引导前缀与转图前缀
    fireEvent.change(input, { target: { value: '/flow' } })
    const skillPicker = await within(launcher).findByTestId('skills-picker')
    fireEvent.click(within(skillPicker).getByTestId('skill-option-flow-blueprint'))
    fireEvent.paste(input, { clipboardData: { files: [], items: [] } })
    fireEvent.change(input, { target: { value: '步骤A -> 步骤B' } })
    fireEvent.click(within(launcher).getByRole('button', { name: '发送' }))
    expect(screen.getByTestId('command-bar-collapsed')).toBeTruthy()
    expect(screen.queryByTestId('template-flow')).toBeNull()

    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0)

    await waitFor(() => expect(resolveStream).toBeTypeOf('function'))
    resolveStream()
    await waitFor(() => {
      expect(screen.getByLabelText('指令输入')).not.toHaveAttribute(
        'placeholder',
        expect.stringContaining('运行中'),
      )
    })
    expect(capturedBodies[0]).toContain('请绘制结构清晰的流程图：')
    expect(capturedBodies[0]).toContain(LAUNCHER_PASTE_PROMPT_PREFIX)
  })

  it('运行中三个破冰胶囊与模板入口全部隐藏，画布保持空白', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
    window.localStorage.setItem('ac::agent::mode::v1', 'real')
    window.localStorage.setItem(
      WORKBENCH_PREFS_KEY,
      JSON.stringify({
        theme: 'light',
        thinkingEffort: 'off',
        customModel: '',
        userName: 'Tester',
      }),
    )
    let resolveStream!: () => void
    const streamGate = new Promise<void>((resolve) => {
      resolveStream = resolve
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await streamGate
      const body =
        `data: ${JSON.stringify({ choices: [{ delta: { content: '已完成。' }, finish_reason: 'stop' }] })}\n\n` +
        'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    const launcher = screen.getByTestId('command-bar-launcher')
    const input = within(launcher).getByLabelText('指令输入')

    fireEvent.change(input, { target: { value: '请等待流完成' } })
    fireEvent.click(within(launcher).getByRole('button', { name: '发送' }))
    expect(screen.getByTestId('command-bar-collapsed')).toBeTruthy()

    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0)

    const blockedIds = [
      'launcher-pill-paste-to-diagram',
      'launcher-pill-mindmap',
      'launcher-pill-flawed-order',
      'template-flow',
      'template-architecture',
      'template-mindmap',
    ]
    for (const testId of blockedIds) {
      expect(screen.queryByTestId(testId)).toBeNull()
    }

    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0)

    await waitFor(() => expect(resolveStream).toBeTypeOf('function'))
    resolveStream()
    expect(await within(screen.getByTestId('right-workbench')).findByText('已完成。')).toBeVisible()
  })

  it('粘贴后不提交、切到常驻形态再重新输入的短单行指令不会误加转图前缀', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
    window.localStorage.setItem('ac::agent::mode::v1', 'real')
    window.localStorage.setItem(
      WORKBENCH_PREFS_KEY,
      JSON.stringify({
        theme: 'light',
        thinkingEffort: 'off',
        customModel: '',
        userName: 'Tester',
      }),
    )
    const capturedBodies: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      capturedBodies.push(String(init?.body ?? ''))
      const body =
        `data: ${JSON.stringify({ choices: [{ delta: { content: '已收到。' }, finish_reason: 'stop' }] })}\n\n` +
        'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    const launcher = screen.getByTestId('command-bar-launcher')
    const launcherInput = within(launcher).getByLabelText('指令输入')

    // 1. 破冰卡内粘贴一段文本但不提交，随后清空输入框
    fireEvent.paste(launcherInput, { clipboardData: { files: [], items: [] } })
    fireEvent.change(launcherInput, { target: { value: '粘贴的 PRD 草稿' } })
    fireEvent.change(launcherInput, { target: { value: '' } })

    // 2. 手工新建 1 个元素切到底部常驻形态，退出破冰卡时清空粘贴标记
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    await waitFor(() => {
      expect(screen.queryByTestId('command-bar-launcher')).toBeNull()
    })
    const docked = screen.getByTestId('command-bar-docked')
    const dockedInput = within(docked).getByLabelText('指令输入')

    // 3. 重新输入短单行普通指令并提交：原文原样发送，不带转图前缀
    const plainPrompt = '帮我把画布换成深色背景'
    fireEvent.change(dockedInput, { target: { value: plainPrompt } })
    fireEvent.click(within(docked).getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(capturedBodies.length).toBeGreaterThanOrEqual(1)
    })
    expect(capturedBodies[0]).toContain(plainPrompt)
    expect(capturedBodies[0]).not.toContain(LAUNCHER_PASTE_PROMPT_PREFIX)
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(1)
  })

  it('底部指令栏点击「侧边打开」可展开右侧 AI 助手抽屉、收起底栏、退出专注模式并保留草稿', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    // 先创建一个节点，切到底部常驻指令栏形态
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    const docked = await screen.findByTestId('command-bar-docked')

    // 输入草稿并点击「侧边打开」
    const draftText = '把订单超时分支补全为异步重试节点'
    fireEvent.change(within(docked).getByLabelText('指令输入'), { target: { value: draftText } })
    fireEvent.click(within(docked).getByTestId('command-bar-open-sidebar-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('command-bar-collapsed')).toBeTruthy()
    })
    const rightWorkbench = screen.getByTestId('right-workbench')
    expect(rightWorkbench).toBeTruthy()
    expect((within(rightWorkbench).getByLabelText('指令输入') as HTMLTextAreaElement).value).toBe(
      draftText,
    )

    // 进入专注无界模式后再从底部指令栏点击「侧边打开」，应自动退出专注、展开右侧栏并保持左侧导航收起
    const drawerPrefBeforeZen = window.localStorage.getItem('ac::workbench::drawer-open::v1')
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
    const appShell = container.querySelector('.app-shell') as HTMLElement
    await waitFor(() => {
      expect(appShell.classList.contains('is-zen-mode')).toBe(true)
    })
    const dockedInZen = await screen.findByTestId('command-bar-docked')
    fireEvent.click(within(dockedInZen).getByTestId('command-bar-open-sidebar-btn'))

    await waitFor(() => {
      expect(appShell.classList.contains('is-zen-mode')).toBe(false)
      expect(screen.getByTestId('command-bar-collapsed')).toBeTruthy()
    })
    expect(appShell.classList.contains('has-collapsed-sidebar')).toBe(true)
    expect(window.localStorage.getItem('ac::workbench::drawer-open::v1')).toBe(drawerPrefBeforeZen)
    expect(
      (
        within(screen.getByTestId('right-workbench')).getByLabelText(
          '指令输入',
        ) as HTMLTextAreaElement
      ).value,
    ).toBe(draftText)
  })

  it('抽屉关闭状态下 AI 请求失败时在底部指令栏显示错误条并支持重试与展开详情，抽屉展开后自动隐藏', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'deepseek-flash')
    window.localStorage.setItem('ac::agent::mode::v1', 'real')
    window.localStorage.setItem(
      WORKBENCH_PREFS_KEY,
      JSON.stringify({
        theme: 'dark',
        thinkingEffort: 'off',
        customModel: '',
        userName: 'Tester',
      }),
    )

    let attempts = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      attempts += 1
      if (attempts <= 2) {
        return new Response(JSON.stringify({ error: { message: 'upstream interrupted' } }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        })
      }
      const body =
        `data: ${JSON.stringify({ choices: [{ delta: { content: '重试成功。' }, finish_reason: 'stop' }] })}\n\n` +
        'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    render(<App autoSyncProviderSettings={false} />)
    // 先创建一个节点，确保处于底部常驻指令栏形态且右侧抽屉关闭
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    const docked = await screen.findByTestId('command-bar-docked')

    fireEvent.change(within(docked).getByLabelText('指令输入'), {
      target: { value: '帮我补全架构图' },
    })
    fireEvent.click(within(docked).getByRole('button', { name: '发送' }))

    // 抽屉未打开时，底部指令栏应直接展示错误条与重试/详情按钮
    const errorBanner = await screen.findByTestId('command-bar-error-banner')
    expect(errorBanner.getAttribute('role')).toBe('alert')
    expect(within(errorBanner).getByTestId('command-bar-error-retry')).toBeTruthy()
    expect(within(errorBanner).getByTestId('command-bar-error-details')).toBeTruthy()

    // 折叠指令栏时胶囊亦显示失败状态，展开后错误条仍在
    fireEvent.click(within(docked).getByTestId('command-bar-collapse-btn'))
    const collapsedPill = await screen.findByTestId('command-bar-expand-pill')
    expect(collapsedPill.textContent).toContain('执行失败')
    fireEvent.click(collapsedPill)
    expect(await screen.findByTestId('command-bar-error-banner')).toBeTruthy()

    // 点击「查看详情」展开右侧抽屉后，底部错误条不再与抽屉内错误气泡重复渲染
    fireEvent.click(screen.getByTestId('command-bar-error-details'))
    await waitFor(() => {
      expect(screen.getByTestId('right-workbench')).toBeTruthy()
      expect(screen.queryByTestId('command-bar-error-banner')).toBeNull()
    })

    // 关掉抽屉后在底部错误条直接点击「重试」，二次请求成功并消除错误条
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    const retryBtn = await screen.findByTestId('command-bar-error-retry')
    fireEvent.click(retryBtn)

    await waitFor(() => {
      expect(attempts).toBe(3)
      expect(screen.queryByTestId('command-bar-error-banner')).toBeNull()
    })
  })

  it('底部指令栏输入 @ 并点击提及选项时稳定挂载引用 Chip 并清除 @ 触发词 (#289)', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)
    // 创建矩形后取消选中，确保测试的是手动 @ 引用挂载
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBe(1)
    })
    const createdId = container.querySelector('[data-element-id]')!.getAttribute('data-element-id')!
    fireEvent.click(container.querySelector('[data-role="canvas-background"]')!)

    const docked = await screen.findByTestId('command-bar-docked')
    const input = within(docked).getByLabelText('指令输入') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '@' } })

    const picker = await within(docked).findByTestId('mention-picker')
    const option = within(picker).getByTestId(`mention-option-${createdId}`)
    fireEvent.mouseDown(option)
    fireEvent.click(option)

    await waitFor(() => {
      expect(within(docked).getByTestId(`mention-chip-${createdId}`)).toBeTruthy()
      expect(input.value).toBe('')
    })
  })

  it('窄视口（<= 900px）初始化默认折叠侧栏，点击切换按钮后可展开浮层抽屉', () => {
    const originalInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', {
      value: 820,
      configurable: true,
      writable: true,
    })
    try {
      const { container } = render(<App autoSyncProviderSettings={false} />)
      const appShell = container.querySelector('.app-shell')!
      expect(appShell.classList.contains('has-collapsed-sidebar')).toBe(true)

      fireEvent.click(screen.getByRole('button', { name: '展开侧栏' }))
      expect(appShell.classList.contains('has-collapsed-sidebar')).toBe(false)
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        value: originalInnerWidth,
        configurable: true,
        writable: true,
      })
    }
  })
})
