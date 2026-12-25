import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import * as canvasModule from '../../canvas'
import { AGENT_SESSION_STORAGE_PREFIX, loadSessionEvents } from '../../agent/session/storage'
import { WORKBENCH_PREFS_KEY } from '../modelConfigPreference'

function setupRealProviderEnv() {
  vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
  vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
  window.localStorage.setItem('ac::agent::mode::v1', 'real')
  window.localStorage.setItem(
    WORKBENCH_PREFS_KEY,
    JSON.stringify({
      theme: 'light',
      thinkingEffort: 'off',
      writeMode: 'edit',
      customModel: '',
      userName: 'Tester',
    }),
  )
}

function sseToolCallResponse(callId: string, toolName: string, args: Record<string, unknown>) {
  const body =
    `data: ${JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: callId,
                type: 'function',
                function: {
                  name: toolName,
                  arguments: JSON.stringify(args),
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

function sseTextResponse(text: string) {
  const body =
    `data: ${JSON.stringify({
      choices: [{ delta: { content: text }, finish_reason: 'stop' }],
    })}\n\n` + 'data: [DONE]\n\n'
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

describe('运行中切换画布保护、会话隔离与失败回执约束', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('运行中切换画布弹出三选项确认：留在本画布继续执行；停止并保留改动则隔离新画布并支持切回重试', async () => {
    setupRealProviderEnv()

    let releaseFirstStep2!: () => void
    const firstStep2Gate = new Promise<void>((resolve) => {
      releaseFirstStep2 = resolve
    })
    let fetchCount = 0

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      fetchCount += 1
      const current = fetchCount
      if (current === 1) {
        return sseToolCallResponse('call-a-1', 'create_elements', {
          elements: [
            {
              tempId: 'tmp-a-1',
              kind: 'shape',
              shapeKind: 'rectangle',
              text: '画布A新建节点',
              position: { x: 80, y: 80 },
              size: { width: 150, height: 60 },
            },
          ],
        })
      }
      if (current === 2) {
        await new Promise<void>((resolve, reject) => {
          const signal = init?.signal
          if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'))
            return
          }
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
          void firstStep2Gate.then(resolve)
        })
        return sseTextResponse('画布A后续回复')
      }
      if (current === 3) {
        // 切到画布 B 后立即发送新指令：独立 ProviderRuntime 不会报「上一轮 Agent 仍在执行」
        return sseTextResponse('画布B独立响应成功')
      }
      return sseTextResponse('画布A重试完成')
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    // 先在首张画布放模板使其成为实质画布，再新建画布 A
    fireEvent.click(screen.getByTestId('template-flow'))
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const initialCanvasId = sidebar
      .querySelector('.recent-item.active')!
      .getAttribute('data-canvas-id')!

    fireEvent.click(within(sidebar).getByRole('button', { name: '新建画布' }))
    await waitFor(() => {
      const activeId = sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')
      expect(activeId).toBeTruthy()
      expect(activeId).not.toBe(initialCanvasId)
    })
    const canvasAId = sidebar.querySelector('.recent-item.active')!.getAttribute('data-canvas-id')!

    const bar = within(screen.getByTestId('command-bar-launcher'))
    fireEvent.change(bar.getByLabelText('指令输入'), { target: { value: '创建节点并继续完善' } })
    fireEvent.click(bar.getByRole('button', { name: '发送' }))

    // 等待第 1 步写入提交并且第 2 步请求挂起
    await waitFor(() => {
      expect(fetchCount).toBe(2)
      expect(container.querySelectorAll('[data-element-id]').length).toBe(1)
    })

    // 点击切换到另一张画布：弹出运行中切换确认弹窗，并展示本轮已应用 1 个事务
    const targetItem = sidebar.querySelector(
      `.recent-item[data-canvas-id="${initialCanvasId}"] .recent-name`,
    )!
    fireEvent.click(targetItem)
    const dialog = await screen.findByTestId('confirm-dialog-busy-canvas-switch')
    expect(within(dialog).getByTestId('busy-switch-summary').textContent).toContain(
      '已应用 1 个事务',
    )

    // 选项 1：继续留在本画布
    fireEvent.click(within(dialog).getByTestId('busy-switch-stay'))
    await waitFor(() => {
      expect(screen.queryByTestId('confirm-dialog-busy-canvas-switch')).toBeNull()
    })
    expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).toBe(
      canvasAId,
    )

    // 再次点击切换画布 -> 选择选项 2：停止并保留改动
    fireEvent.click(targetItem)
    const dialog2 = await screen.findByTestId('confirm-dialog-busy-canvas-switch')
    fireEvent.click(within(dialog2).getByTestId('busy-switch-keep'))

    await waitFor(() => {
      expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).toBe(
        initialCanvasId,
      )
    })

    // 核对画布 A 的持久化会话记录已核对并记录本轮已应用 1 个事务
    const canvasAEvents = loadSessionEvents(canvasAId, window.localStorage)
    const interrupted = canvasAEvents.find((e) => e.kind === 'turn' && e.status === 'interrupted')
    const interruptedError = canvasAEvents.find(
      (e) => e.kind === 'error' && e.message.includes('切换画布，生成已中断'),
    )
    expect(interrupted).toBeDefined()
    expect(interruptedError?.kind === 'error' ? interruptedError.message : '').toContain(
      '本轮已应用 1 个事务',
    )

    // 在画布 B 立即发送新指令：验证 per-canvas Runtime 隔离，不会冲突报错
    // 首轮打开右侧抽屉后底部指令栏会收起，直接通过已展开的右侧助手发送
    const drawerB = within(await screen.findByTestId('right-workbench'))
    fireEvent.change(drawerB.getByLabelText('指令输入'), { target: { value: '说明当前流程' } })
    fireEvent.click(drawerB.getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(fetchCount).toBe(3)
    })
    await screen.findByText('画布B独立响应成功')

    // 切回画布 A：保留了之前的 1 个新建节点，并显示中断错误气泡与重试按钮
    fireEvent.click(
      sidebar.querySelector(`.recent-item[data-canvas-id="${canvasAId}"] .recent-name`)!,
    )
    await waitFor(() => {
      expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).toBe(
        canvasAId,
      )
      expect(container.querySelectorAll('[data-element-id]').length).toBe(1)
    })
    const retryBtn = await screen.findByTestId('error-retry')
    fireEvent.click(retryBtn)
    await screen.findByText('画布A重试完成')
    releaseFirstStep2()
  })

  it('运行中切换画布选择「停止并撤回本轮」会在切换前撤回画布 A 的已提交改动', async () => {
    setupRealProviderEnv()

    let fetchCount = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      fetchCount += 1
      if (fetchCount === 1) {
        return sseToolCallResponse('call-revert-1', 'create_elements', {
          elements: [
            {
              tempId: 'tmp-rev-1',
              kind: 'shape',
              shapeKind: 'rectangle',
              text: '待撤回节点',
              position: { x: 80, y: 80 },
              size: { width: 150, height: 60 },
            },
          ],
        })
      }
      await new Promise<void>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      })
      return sseTextResponse('不会到达')
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('template-flow'))
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const initialCanvasId = sidebar
      .querySelector('.recent-item.active')!
      .getAttribute('data-canvas-id')!

    fireEvent.click(within(sidebar).getByRole('button', { name: '新建画布' }))
    await waitFor(() => {
      expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).not.toBe(
        initialCanvasId,
      )
    })
    const canvasAId = sidebar.querySelector('.recent-item.active')!.getAttribute('data-canvas-id')!

    const bar = within(screen.getByTestId('command-bar-launcher'))
    fireEvent.change(bar.getByLabelText('指令输入'), { target: { value: '新建待撤回卡片' } })
    fireEvent.click(bar.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(fetchCount).toBe(2)
      expect(container.querySelectorAll('[data-element-id]').length).toBe(1)
    })

    // 切换画布并选择「停止并撤回本轮」
    fireEvent.click(
      sidebar.querySelector(`.recent-item[data-canvas-id="${initialCanvasId}"] .recent-name`)!,
    )
    const dialog = await screen.findByTestId('confirm-dialog-busy-canvas-switch')
    fireEvent.click(within(dialog).getByTestId('busy-switch-revert'))

    await waitFor(() => {
      expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).toBe(
        initialCanvasId,
      )
    })

    // 切回画布 A：本轮新增的节点已被彻底撤回
    fireEvent.click(
      sidebar.querySelector(`.recent-item[data-canvas-id="${canvasAId}"] .recent-name`)!,
    )
    await waitFor(() => {
      expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).toBe(
        canvasAId,
      )
    })
    expect(container.querySelectorAll('[data-element-id]').length).toBe(0)
  })

  it('失败轮次不回退展示上一轮旧 ChangeReceipt，且 Ask 模式冲突时点重试保留错误横幅', async () => {
    setupRealProviderEnv()

    let fetchCount = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      fetchCount += 1
      if (fetchCount === 1) {
        return sseToolCallResponse('call-ok-1', 'create_elements', {
          elements: [
            {
              tempId: 'tmp-ok-1',
              kind: 'shape',
              shapeKind: 'rectangle',
              text: '首轮成功节点',
              position: { x: 60, y: 60 },
              size: { width: 150, height: 60 },
            },
          ],
        })
      }
      if (fetchCount === 2) {
        return sseTextResponse('首轮完成')
      }
      return new Response(JSON.stringify({ error: { message: 'temporary 503' } }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    const launcher = within(screen.getByTestId('command-bar-launcher'))
    fireEvent.change(launcher.getByLabelText('指令输入'), { target: { value: '首轮创建成功节点' } })
    fireEvent.click(launcher.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBe(1)
      expect(fetchCount).toBe(2)
    })

    // 关闭首轮打开的右侧抽屉，使用底部统一指令栏发起第二轮并让其失败
    if (screen.queryByTestId('right-workbench') !== null) {
      fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    }
    const bar = within(await screen.findByTestId('command-bar-docked'))
    fireEvent.change(bar.getByLabelText('指令输入'), { target: { value: '第二轮编辑请求' } })
    fireEvent.click(bar.getByRole('button', { name: '发送' }))

    const banner = await screen.findByTestId('command-bar-error-banner')
    expect(banner).toBeTruthy()
    // 第二轮失败后，不能回退展示首轮的 ChangeReceipt
    expect(screen.queryByTestId('change-receipt')).toBeNull()

    // 切到 Ask 只读模式后点击底部错误横幅的「重试」：因模式冲突未启动，横幅保持可见并展示冲突提示
    const dockedBar = within(screen.getByTestId('command-bar-docked'))
    fireEvent.click(dockedBar.getByTestId('canvas-write-mode-trigger'))
    fireEvent.click(await screen.findByTestId('canvas-write-mode-ask'))
    fireEvent.click(screen.getByTestId('command-bar-error-retry'))

    await waitFor(() => {
      expect(screen.getByTestId('command-bar-error-banner')).toBeTruthy()
      expect(screen.getByTestId('command-bar-docked').textContent).toContain('「Ask 只读」模式')
    })

    const sessionKeys = Object.keys(window.localStorage).filter((key) =>
      key.startsWith(AGENT_SESSION_STORAGE_PREFIX),
    )
    expect(sessionKeys.length).toBeGreaterThanOrEqual(1)
  })

  it('第二轮尚未产生 episode 时触发切画布确认，不回退统计上一已完成轮次且不启用撤回', async () => {
    setupRealProviderEnv()

    let fetchCount = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      fetchCount += 1
      if (fetchCount === 1) {
        return sseToolCallResponse('call-turn1-ok', 'create_elements', {
          elements: [
            {
              tempId: 'tmp-turn1',
              kind: 'shape',
              shapeKind: 'rectangle',
              text: '首轮已定稿节点',
              position: { x: 80, y: 80 },
              size: { width: 150, height: 60 },
            },
          ],
        })
      }
      if (fetchCount === 2) {
        return sseTextResponse('首轮已完成')
      }
      // 第 2 轮请求挂起且尚未提交任何事务
      await new Promise<void>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      })
      return sseTextResponse('不会到达')
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('template-flow'))
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const initialCanvasId = sidebar
      .querySelector('.recent-item.active')!
      .getAttribute('data-canvas-id')!

    fireEvent.click(within(sidebar).getByRole('button', { name: '新建画布' }))
    await waitFor(() => {
      expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).not.toBe(
        initialCanvasId,
      )
    })
    const canvasAId = sidebar.querySelector('.recent-item.active')!.getAttribute('data-canvas-id')!

    const launcher = within(screen.getByTestId('command-bar-launcher'))
    fireEvent.change(launcher.getByLabelText('指令输入'), { target: { value: '首轮创建节点' } })
    fireEvent.click(launcher.getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(fetchCount).toBe(2)
      expect(container.querySelectorAll('[data-element-id]').length).toBe(1)
    })

    // 发起第 2 轮（挂起，尚未提交任何画布改动）
    const drawer = within(await screen.findByTestId('right-workbench'))
    fireEvent.change(drawer.getByLabelText('指令输入'), { target: { value: '第二轮分析' } })
    fireEvent.click(drawer.getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(fetchCount).toBe(3)
    })

    // 点击切回首张画布：确认框只能显示当前轮次（0 事务），不能误把首轮的 1 个事务算进撤回范围
    fireEvent.click(
      sidebar.querySelector(`.recent-item[data-canvas-id="${initialCanvasId}"] .recent-name`)!,
    )
    const dialog = await screen.findByTestId('confirm-dialog-busy-canvas-switch')
    expect(within(dialog).getByTestId('busy-switch-summary').textContent).toContain(
      '尚未提交画布改动',
    )
    expect((within(dialog).getByTestId('busy-switch-revert') as HTMLButtonElement).disabled).toBe(
      true,
    )

    fireEvent.click(within(dialog).getByTestId('busy-switch-keep'))
    await waitFor(() => {
      expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).toBe(
        initialCanvasId,
      )
    })

    // 切回画布 A：首轮节点完整保留
    fireEvent.click(
      sidebar.querySelector(`.recent-item[data-canvas-id="${canvasAId}"] .recent-name`)!,
    )
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBe(1)
    })
  })

  it('首轮改动已撤回后再重试挂起时，切画布确认弹窗只统计未撤回的活动事务并与撤回按钮一致', async () => {
    setupRealProviderEnv()

    let fetchCount = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      fetchCount += 1
      if (fetchCount === 1) {
        return sseToolCallResponse('call-reverted-1', 'create_elements', {
          elements: [
            {
              tempId: 'tmp-rev-first',
              kind: 'shape',
              shapeKind: 'rectangle',
              text: '将被撤回的节点',
              position: { x: 80, y: 80 },
              size: { width: 150, height: 60 },
            },
          ],
        })
      }
      if (fetchCount === 2 || fetchCount === 3) {
        return new Response(JSON.stringify({ error: { message: 'temporary 503' } }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        })
      }
      // 重试轮挂起且无新提交
      await new Promise<void>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      })
      return sseTextResponse('不会到达')
    })

    const { container } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('template-flow'))
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const initialCanvasId = sidebar
      .querySelector('.recent-item.active')!
      .getAttribute('data-canvas-id')!

    fireEvent.click(within(sidebar).getByRole('button', { name: '新建画布' }))
    await waitFor(() => {
      expect(sidebar.querySelector('.recent-item.active')?.getAttribute('data-canvas-id')).not.toBe(
        initialCanvasId,
      )
    })

    const launcher = within(screen.getByTestId('command-bar-launcher'))
    fireEvent.change(launcher.getByLabelText('指令输入'), { target: { value: '首轮创建后失败' } })
    fireEvent.click(launcher.getByRole('button', { name: '发送' }))

    const retryBtn = await screen.findByTestId('error-retry')
    expect(container.querySelectorAll('[data-element-id]').length).toBe(1)

    // 先手动撤销首轮新建的节点
    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBe(0)
    })

    // 点击重试（重试轮进入挂起，尚未提交新事务），然后触发切画布确认弹窗
    fireEvent.click(retryBtn)
    await waitFor(() => {
      expect(fetchCount).toBe(4)
    })

    fireEvent.click(
      sidebar.querySelector(`.recent-item[data-canvas-id="${initialCanvasId}"] .recent-name`)!,
    )
    const dialog = await screen.findByTestId('confirm-dialog-busy-canvas-switch')
    // 已撤回的首轮事务不能再被统计为「已应用 1 个事务」，文案与禁用的撤回按钮保持一致
    expect(within(dialog).getByTestId('busy-switch-summary').textContent).toContain(
      '尚未提交画布改动',
    )
    expect((within(dialog).getByTestId('busy-switch-revert') as HTMLButtonElement).disabled).toBe(
      true,
    )
    fireEvent.click(within(dialog).getByTestId('busy-switch-keep'))
  })

  it('StrictMode 下挂载与多次切换权限/思考强度不会在单例 store 上泄漏订阅监听器', async () => {
    let activeSubscribers = 0
    const realCreateCanvasStore = canvasModule.createCanvasStore
    vi.spyOn(canvasModule, 'createCanvasStore').mockImplementation((...args) => {
      const store = realCreateCanvasStore(...args)
      const origSubscribe = store.subscribe.bind(store)
      store.subscribe = (listener) => {
        activeSubscribers += 1
        const unsub = origSubscribe(listener)
        let done = false
        return () => {
          if (done) return
          done = true
          activeSubscribers -= 1
          unsub()
        }
      }
      return store
    })

    const rendered = render(
      <StrictMode>
        <App autoSyncProviderSettings={false} />
      </StrictMode>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('command-bar-launcher')).toBeTruthy()
    })
    const baselineSubscribers = activeSubscribers

    // 在 StrictMode 下连续 4 次切换 writeMode（触发 createSessionAssembly 重建）
    for (const nextMode of ['ask', 'edit', 'ask', 'edit'] as const) {
      const bar = within(screen.getByTestId('command-bar-launcher'))
      fireEvent.click(bar.getByTestId('canvas-write-mode-trigger'))
      fireEvent.click(await screen.findByTestId(`canvas-write-mode-${nextMode}`))
    }

    await waitFor(() => {
      expect(activeSubscribers).toBe(baselineSubscribers)
    })

    rendered.unmount()
    expect(activeSubscribers).toBe(0)
  })
})
