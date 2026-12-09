/**
 * 回归探针:Agent 通过真实 provider(假上游)创建元素后,切到画布视图元素必须仍在。
 *
 * 该用例由 issue #56 手工验收时发现的现象反推而来:浏览器里 Agent 创建 15 个元素、
 * 对话流显示「元素 15」,点「打开画布」后画布变成空的。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { AGENT_MODE_KEY } from '../modePreference'

function sse(chunks: readonly unknown[]): Response {
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

beforeEach(() => {
  window.localStorage.clear()
  // 直接预置真实模式:本用例要验证的是 provider 落库后切视图不丢内容
  window.localStorage.setItem(AGENT_MODE_KEY, 'real')
  vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
  vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('切视图不丢 Agent 创建的画布内容', () => {
  it('真实 provider 建元素后切到画布视图, 元素仍在', async () => {
    let call = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      call += 1
      if (call === 1) {
        return sse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call-1',
                      function: {
                        name: 'create_elements',
                        arguments: JSON.stringify({
                          elements: [
                            {
                              kind: 'text',
                              tempId: 'tmp-t1',
                              position: { x: 100, y: 100 },
                              size: { width: 200, height: 40 },
                              text: '架构图标题',
                            },
                          ],
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          },
        ])
      }
      return sse([{ choices: [{ delta: { content: '画好了。' }, finish_reason: 'stop' }] }])
    })

    const { container } = render(<App />)

    // 从「更多画布操作」切入全屏对话视图
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('open-feed-view-menu-item'))

    const feedInput = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      '.feed-shell [data-agent-input]',
    )!
    fireEvent.change(feedInput, { target: { value: '画一个标题' } })
    fireEvent.keyDown(feedInput, { key: 'Enter' })

    // Agent 落库后顶栏计数应先变成 1
    await waitFor(() => {
      expect(screen.getByText('元素 1')).toBeTruthy()
    })

    // 切到画布视图
    fireEvent.click(container.querySelector('.topbar-text-btn.view-toggle') as HTMLElement)

    await waitFor(() => {
      expect(screen.getByText('元素 1')).toBeTruthy()
    })
    expect(document.querySelector('[data-component="canvas-view"] svg')).not.toBeNull()
  })
})
