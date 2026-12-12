/**
 * 前端工作台端到端集成测试：
 * 1) 右侧三标签页切换、同屏驱动 Mock Agent 并按轮次一键撤回;
 * 2) 多画布切换与重新挂载后保留归因与操作日志记录;
 * 3) 可编辑 Inspector 提交人工事务、多选批量排布与 Ctrl+C/Ctrl+V 复制粘贴;
 * 4) 明暗主题切换、思考强度持久保存与 Ctrl+K 命令面板定位画布元素。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { createCanvasSession, saveCanvasSessions } from '../canvasSessions'
import { WORKBENCH_PREFS_KEY } from '../modelConfigPreference'
import { createEmptyCanvasDocument } from '../../shared/element'

async function enterBlankWorkspace() {
  const rendered = render(<App />)
  if (screen.queryByTestId('right-workbench') === null) {
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
  }
  await screen.findByTestId('right-workbench')
  return rendered
}

describe('前端工作台全面改造集成测试', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('在右侧 AI 协作标签页同屏驱动 Mock Agent 创建元素，并在操作日志按轮次一键撤回', async () => {
    const { container } = await enterBlankWorkspace()

    // 右侧默认聚焦 AI 协作标签页，并支持在三标签页间自由切换
    const tabInspector = screen.getByTestId('right-tab-inspector')
    const tabAgent = screen.getByTestId('right-tab-agent')
    const tabAudit = screen.getByTestId('right-tab-audit')

    expect(tabAgent.getAttribute('aria-selected')).toBe('true')
    expect(tabInspector.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(tabInspector)
    expect(tabInspector.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(tabAgent)
    expect(tabAgent.getAttribute('aria-selected')).toBe('true')

    // 画布舞台保持常驻可见
    expect(container.querySelector('[data-role="canvas-background"]')).not.toBeNull()

    // 在统一指令栏发起 Mock 对话
    const commandBar = screen.getByTestId('right-workbench')
    const input = within(commandBar).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '请绘制三步工作流' } })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    await waitFor(
      () => {
        expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)
      },
      { timeout: 6000 },
    )

    // 切到操作日志标签页，校验 AI 记录与带二次确认的一键撤回
    fireEvent.click(tabAudit)
    const timeline = await screen.findByTestId('audit-timeline')
    expect(within(timeline).getByTestId('audit-filter-agent').textContent).toMatch(/AI\s*[1-9]/)

    const revertButtons = timeline.querySelectorAll<HTMLButtonElement>(
      '[data-testid^="audit-revert-"]',
    )
    expect(revertButtons.length).toBe(1)
    fireEvent.click(revertButtons[0]!)

    // 先验证二次确认弹窗出现且取消时不改动元素
    const confirmDialog = await screen.findByTestId('confirm-revert-episode-dialog')
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByTestId('confirm-revert-episode-dialog')).toBeNull()
    expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)

    // 再次点击并确认撤回
    fireEvent.click(revertButtons[0]!)
    const confirmBtn = await screen.findByTestId('confirm-revert-episode-btn')
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBe(0)
    })
    expect(within(timeline).getByText('已撤回')).toBeTruthy()
    expect(await screen.findByTestId('workbench-toast')).toBeTruthy()
  })

  it('切换多画布并重新挂载后保留元素归因与操作日志记录', async () => {
    const firstRender = await enterBlankWorkspace()

    // 在首个画布使用流程图模板创建人工元素
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(firstRender.container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)
    })

    // 新建第二个画布（有元素时经由确认弹窗完成创建）并切换回首个画布
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    fireEvent.click(within(sidebar).getByRole('button', { name: /新建画布/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '新建画布' }))
    await waitFor(() => {
      expect(firstRender.container.querySelectorAll('[data-element-id]').length).toBe(0)
    })

    const sidebarOnLanding = screen.getByRole('complementary', { name: '工作区导航' })
    const firstCanvasBtn = within(sidebarOnLanding).getByRole('button', {
      name: /未命名画布.*\d+\s*个元素/,
    })
    fireEvent.click(firstCanvasBtn)
    await waitFor(() => {
      expect(firstRender.container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)
    })

    // 卸载并重新挂载 App，验证本地持久化水合
    firstRender.unmount()
    const secondRender = render(<App />)
    await screen.findByTestId('right-workbench')
    expect(secondRender.container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)

    // 验证操作日志中仍保留人工创建记录与属性检查器中的归因徽标
    fireEvent.click(screen.getByTestId('right-tab-audit'))
    const timeline = await screen.findByTestId('audit-timeline')
    expect(within(timeline).getByTestId('audit-filter-user').textContent).toMatch(/手动\s*[1-9]/)
  })

  it('通过可编辑检查器修改属性、多选批量统一左边缘坐标并支持 Ctrl+C/Ctrl+V 粘贴元素', async () => {
    const { container } = await enterBlankWorkspace()

    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThanOrEqual(3)
    })

    // 寻找两个图形节点
    const shapeNodes = Array.from(
      container.querySelectorAll<SVGGElement>('[data-element-id][data-type="shape"]'),
    )
    expect(shapeNodes.length).toBeGreaterThanOrEqual(2)
    const nodeA = shapeNodes[0]!
    const nodeB = shapeNodes[1]!

    // 单选第一个节点并切换到检查器修改文案与配色
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    fireEvent.click(nodeA)
    const textInput = await screen.findByTestId('inspector-text-input')
    fireEvent.change(textInput, { target: { value: '核心网关' } })
    fireEvent.click(screen.getByTestId('inspector-color-ocean'))
    expect(container.textContent).toContain('核心网关')

    // 复制并粘贴选中节点
    const beforeCopyCount = container.querySelectorAll('[data-element-id]').length
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true })
    fireEvent.keyDown(window, { key: 'v', ctrlKey: true })
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBe(beforeCopyCount + 1)
    })

    // Shift+点击多选两个图形节点并执行左边缘排布
    fireEvent.click(nodeA)
    fireEvent.click(nodeB, { shiftKey: true })
    await screen.findByTestId('inspector-multi-align')
    fireEvent.click(screen.getByTestId('align-left'))

    await waitFor(() => {
      const rectA = nodeA.querySelector(':scope > g rect')?.getAttribute('x')
      const rectB = nodeB.querySelector(':scope > g rect')?.getAttribute('x')
      expect(rectA).not.toBeNull()
      expect(rectA).toBe(rectB)
    })

    // 验证检查器编辑在操作日志中记为人工修改
    fireEvent.click(screen.getByTestId('right-tab-audit'))
    const timeline = await screen.findByTestId('audit-timeline')
    expect(within(timeline).getByTestId('audit-filter-user').textContent).toMatch(/手动\s*[1-9]/)
  })

  it('明暗主题与思考强度选项持久化存储，并支持 Ctrl+K 命令面板检索聚焦元素', async () => {
    const { container } = await enterBlankWorkspace()
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)
    })

    // 通过「更多 → 主题与外观」切换工作台主题（默认跟随系统，在 jsdom 下解析为 light，点击切换为 dark）并验证持久化
    const shell = container.querySelector('.app-shell')
    expect(shell?.getAttribute('data-theme')).toBe('light')
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('canvas-more-theme-item'))
    fireEvent.click(
      within(screen.getByTestId('theme-picker-popover')).getByRole('radio', { name: '深' }),
    )
    expect(shell?.getAttribute('data-theme')).toBe('dark')

    // 在统一指令栏设置思考强度
    const commandBar = screen.getByTestId('command-bar-docked')
    fireEvent.click(within(commandBar).getByTestId('thinking-effort-trigger'))
    fireEvent.click(within(commandBar).getByTestId('thinking-effort-high'))

    const savedPrefs = JSON.parse(window.localStorage.getItem(WORKBENCH_PREFS_KEY) ?? '{}') as {
      theme?: string
      thinkingEffort?: string
    }
    expect(savedPrefs.theme).toBe('dark')
    expect(savedPrefs.thinkingEffort).toBe('high')

    // 使用 Ctrl+K 打开命令面板搜索并定位第一个图形元素
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const palette = await screen.findByTestId('command-palette')
    const searchInput = within(palette).getByLabelText('搜索命令或画布元素')
    fireEvent.change(searchInput, { target: { value: '定位：' } })

    const firstElementItem = palette.querySelector<HTMLButtonElement>('.command-item')
    expect(firstElementItem).not.toBeNull()
    fireEvent.click(firstElementItem!)

    await waitFor(() => {
      expect(screen.queryByTestId('command-palette')).toBeNull()
    })
    expect(screen.getByTestId('selection-toolbar')).toBeTruthy()
  })

  it('工作台向 Agent 组装层注入协同 selfPeer 身份与用户名，准确区分本机与远端协作者事务', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'deepseek-chat')
    window.localStorage.setItem('ac::agent::mode::v1', 'real')
    window.localStorage.setItem(
      WORKBENCH_PREFS_KEY,
      JSON.stringify({
        theme: 'dark',
        thinkingEffort: 'off',
        customModel: '',
        userName: 'Alice',
      }),
    )
    window.sessionStorage.setItem(
      'ac::collab::peer::v1',
      JSON.stringify({ actorId: 'peer-self-alice', name: '成员 A', color: '#38bdf8' }),
    )

    const seededSession = createCanvasSession(
      '协同联调画布',
      {
        ...createEmptyCanvasDocument(),
        elements: {
          'el-alice': {
            id: 'el-alice',
            type: 'text',
            position: { x: 80, y: 80 },
            size: { width: 160, height: 48 },
            text: '本机方案节点',
            style: {},
          },
          'el-bob': {
            id: 'el-bob',
            type: 'text',
            position: { x: 320, y: 80 },
            size: { width: 160, height: 48 },
            text: '远端评审节点',
            style: {},
          },
        },
      },
      [
        {
          id: 'tx-self',
          origin: 'user',
          actorId: 'peer-self-alice',
          episode: 'ep-alice',
          hlc: { physical: 1_700_000_000_000, counter: 1 },
          operations: [
            {
              kind: 'create',
              element: {
                id: 'el-alice',
                type: 'text',
                position: { x: 80, y: 80 },
                size: { width: 160, height: 48 },
                text: '本机方案节点',
                style: {},
              },
            },
          ],
        },
        {
          id: 'tx-remote',
          origin: 'user',
          actorId: 'peer-remote-bob',
          episode: 'ep-bob',
          hlc: { physical: 1_700_000_001_000, counter: 1 },
          operations: [
            {
              kind: 'create',
              element: {
                id: 'el-bob',
                type: 'text',
                position: { x: 320, y: 80 },
                size: { width: 160, height: 48 },
                text: '远端评审节点',
                style: {},
              },
            },
          ],
        },
      ],
    )
    saveCanvasSessions({ sessions: [seededSession], activeId: seededSession.id })

    const capturedBodies: Array<{ messages?: Array<{ role: string; content?: unknown }> }> = []
    let round = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      round += 1
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content?: unknown }>
      }
      capturedBodies.push(parsedBody)

      const sseChunks =
        round === 1
          ? [
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'call-sum-collab',
                          type: 'function',
                          function: {
                            name: 'summarize_canvas_history',
                            arguments: '{"focus":"who-changed-what"}',
                          },
                        },
                      ],
                    },
                    finish_reason: 'tool_calls',
                  },
                ],
              })}\n\n`,
              'data: [DONE]\n\n',
            ]
          : [
              `data: ${JSON.stringify({
                choices: [{ delta: { content: '已完成协同历史核对。' }, finish_reason: 'stop' }],
              })}\n\n`,
              'data: [DONE]\n\n',
            ]

      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of sseChunks) controller.enqueue(encoder.encode(chunk))
          controller.close()
        },
      })
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    render(<App />)
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    await screen.findByTestId('right-workbench')
    fireEvent.click(screen.getByTestId('right-tab-agent'))

    const dock = screen.getByTestId('right-workbench')
    const commandBar = screen.getByTestId('right-workbench')
    const input = within(commandBar).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '请汇总当前画布改动归因' } })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    await within(dock).findByText('已完成协同历史核对。')

    expect(capturedBodies.length).toBe(2)
    // 第一轮系统上下文中 peer-self-alice 应识别为 local-user，peer-remote-bob 识别为 remote-user
    const firstTurnText = JSON.stringify(capturedBodies[0]?.messages ?? [])
    expect(firstTurnText).toContain('local-user')
    expect(firstTurnText).toContain('remote-user')

    // 第二轮回传给模型的 summarize_canvas_history 工具结果应包含本机昵称 Alice 且区分远端协作者
    const toolMsg = (capturedBodies[1]?.messages ?? []).find((m) => m.role === 'tool')
    const toolContent = String(toolMsg?.content ?? '')
    expect(toolContent).toContain('Alice')
    expect(toolContent).toContain('peer-remote-bob')
  })
})
