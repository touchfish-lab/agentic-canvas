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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
      dryRunPreview: false,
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

    // 1. 默认抽屉收起态：由统一指令栏承载唯一 exec-live-status
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
    })

    // 2. 展开抽屉并切到 AI 协作标签：抽屉承载 exec-live-status，指令栏退为 command-bar-live-status
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    await screen.findByTestId('right-workbench')
    fireEvent.click(screen.getByTestId('right-tab-agent'))
    await waitFor(() => {
      expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)
      expect(screen.getByTestId('command-bar-live-status')).toBeTruthy()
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

  it('运行中经「更多」菜单/主题选择器/设置抽屉打开展示页均被拦截，exec-live-status 仍为 1 节点', async () => {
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

    // 1. 「更多」菜单直达展示页：被 harness.busy 门控拦截，提示且不卸载 Harness Provider
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('open-showcase-menu-item'))
    await waitFor(() => {
      expect(screen.getByTestId('app-global-toast')).toHaveTextContent('Agent 正在执行中')
    })
    expect(screen.queryByTestId('showcase-page')).toBeNull()
    expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)

    // 2. 「更多 → 主题与外观 → 查看炫彩产品展示页」同样被拦截
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('canvas-more-theme-item'))
    fireEvent.click(await screen.findByTestId('popover-open-showcase-btn'))
    expect(screen.queryByTestId('showcase-page')).toBeNull()
    expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)

    // 3. 设置抽屉内的展示页入口同样共用安全门控
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByTestId('settings-open-showcase-btn'))
    expect(screen.queryByTestId('showcase-page')).toBeNull()
    expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)

    // 4. 命令面板入口同样被拦截（既有入口不回归）
    fireEvent.click(screen.getByTestId('command-palette-btn'))
    fireEvent.click(await screen.findByText('打开炫彩产品展示页'))
    expect(screen.queryByTestId('showcase-page')).toBeNull()
    expect(screen.getAllByTestId('exec-live-status')).toHaveLength(1)

    // 放行完成后再打开展示页：门控自动解除，仍能正常进入
    releaseSecondResponse()
    await waitFor(() => {
      expect(screen.queryAllByTestId('exec-live-status')).toHaveLength(0)
    })
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('open-showcase-menu-item'))
    expect(await screen.findByTestId('showcase-page')).toBeTruthy()
  })
})
