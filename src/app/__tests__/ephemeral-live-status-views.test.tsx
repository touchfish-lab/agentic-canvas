/**
 * #197 真实 App 多视图/多标签/抽屉开合/专注模式下 `exec-live-status` 唯一性集成测试：
 * 验证在真实 <App /> 装配下，一轮工具调用运行期间任意切换：
 * - 右侧抽屉「AI 协作」标签
 * - 右侧抽屉「属性与结构」标签
 * - 右侧抽屉「操作日志」标签
 * - 抽屉收起态
 * - 专注无界模式（Ctrl+Shift+F）
 * - 全屏对话视图（feed）
 * 整个 DOM 中 `data-testid="exec-live-status"` 始终恰好只有 1 个节点。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { WORKBENCH_PREFS_KEY } from '../modelConfigPreference'

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState({}, '', '/')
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
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('#197 真实 App 多视图切换 exec-live-status 唯一性', () => {
  it('运行中切换 agent/inspector/audit 标签、收起抽屉、专注模式与 feed 视图，DOM 中 exec-live-status 恒为 1 节点', async () => {
    let callIdx = 0
    let releaseSecondResponse!: () => void
    const secondResponseGate = new Promise<void>((resolve) => {
      releaseSecondResponse = resolve
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callIdx += 1
      if (callIdx === 1) {
        const body =
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call-live-1',
                      function: { name: 'inspect_canvas', arguments: '{}' },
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
      await secondResponseGate
      const body =
        `data: ${JSON.stringify({
          choices: [{ delta: { content: '体检完成。' }, finish_reason: 'stop' }],
        })}\n\n` + 'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    render(<App autoSyncProviderSettings={false} />)
    const input = screen.getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '检查当前画布' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    // 1. 首轮自动展开，手动收起后由统一指令栏承载唯一 exec-live-status
    expect(
      await within(screen.getByTestId('right-workbench')).findByTestId('exec-live-status'),
    ).toBeVisible()
    fireEvent.click(screen.getByTestId('drawer-close-btn'))
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    })

    // 2. 展开抽屉并切到 AI 协作标签：抽屉承载 exec-live-status，指令栏退为 command-bar-live-status
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    await screen.findByTestId('right-workbench')
    fireEvent.click(screen.getByTestId('right-tab-agent'))
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
      expect(screen.getByTestId('command-bar-collapsed')).toHaveTextContent('运行中')
    })

    // 3. 切到「属性与结构」标签：抽屉不渲染 AgentPanel，指令栏接管唯一 exec-live-status
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
      expect(screen.queryByTestId('command-bar-live-status')).toBeNull()
    })

    // 4. 切到「操作日志」标签：恒为 1 节点
    fireEvent.click(screen.getByTestId('right-tab-audit'))
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    })

    // 5. 回到 AI 协作再进入专注无界模式（Ctrl+Shift+F）：抽屉自动收起，指令栏承载唯一 1 节点
    fireEvent.click(screen.getByTestId('right-tab-agent'))
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    })
    fireEvent.keyDown(window, { key: 'F', ctrlKey: true, shiftKey: true })
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    })
    // 退出专注模式
    fireEvent.keyDown(window, { key: 'F', ctrlKey: true, shiftKey: true })
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    })

    // 6. 切到全屏对话视图（feed）：由 feed 的 ExecutionLog 承载唯一 1 节点
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('open-feed-view-menu-item'))
    await screen.findByTestId('feed-back-to-canvas')
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    })

    // 放行完成：归零
    releaseSecondResponse()
    await waitFor(() => {
      expect(screen.queryAllByTestId('exec-live-status')).toHaveLength(0)
    })
  })

  it('运行中打开设置切换子页，exec-live-status 仍为 1 节点', async () => {
    let callIdx = 0
    let releaseSecondResponse!: () => void
    const secondResponseGate = new Promise<void>((resolve) => {
      releaseSecondResponse = resolve
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callIdx += 1
      if (callIdx === 1) {
        const body =
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call-live-showcase',
                      function: { name: 'inspect_canvas', arguments: '{}' },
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
      await secondResponseGate
      const body =
        `data: ${JSON.stringify({
          choices: [{ delta: { content: '体检完成。' }, finish_reason: 'stop' }],
        })}\n\n` + 'data: [DONE]\n\n'
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    })

    render(<App autoSyncProviderSettings={false} />)
    const input = screen.getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '检查当前画布' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    })

    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    expect(screen.queryByTestId('open-showcase-menu-item')).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByTestId('settings-nav-appearance'))
    expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    releaseSecondResponse()
    await waitFor(() => expect(screen.queryAllByTestId('exec-live-status')).toHaveLength(0))
  })
})
