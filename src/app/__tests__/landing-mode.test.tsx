/**
 * 落地页模式切换(issue #56 / change m2-model-switch-entry 任务 5.4)。
 *
 * 锁定的是「入口通到哪里」而不只是「控件存在」:在落地页选真实 provider 后提交指令,
 * 首个 turn 必须已经使用真实 provider,而不是先跑一轮 Mock 脚本。
 *
 * provider 用假的 SSE 上游替身(与 `providers/__tests__` 同风格),避免 CI 依赖外网。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { AGENT_MODE_KEY } from '../modePreference'

/** 记录所有打到「上游」的请求,用来断言首轮走的是真实 provider 而非 Mock 脚本。 */
const upstreamCalls: string[] = []

function sseResponse(chunks: string[]): Response {
  const body = chunks.map((chunk) => `data: ${chunk}\n\n`).join('') + 'data: [DONE]\n\n'
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

function textStream(text: string): Response {
  return sseResponse([
    JSON.stringify({ choices: [{ delta: { content: text } }] }),
    JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
  ])
}

beforeEach(() => {
  window.localStorage.clear()
  upstreamCalls.length = 0
  vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
  vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : String((input as Request).url)
    upstreamCalls.push(url)
    return textStream('好的,我来画。')
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('落地页切换模式后立即生效', () => {
  it('在落地页选真实 provider 后提交, 首轮请求打到真实 provider', async () => {
    render(<App />)

    // 落地页:选真实模式
    const select = screen.getByRole('combobox', { name: 'Agent 模式' })
    fireEvent.change(select, { target: { value: 'real' } })
    expect(window.localStorage.getItem(AGENT_MODE_KEY)).toBe('real')

    // 提交指令,进入工作区并触发首轮
    fireEvent.change(screen.getByLabelText('指令输入'), {
      target: { value: '画一个三层架构图' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    // 首轮必须已经用真实 provider:出现发往 /api/openai 的请求
    await waitFor(() => {
      expect(upstreamCalls.some((url) => url.includes('/api/openai'))).toBe(true)
    })
  })

  it('停留在 Mock 模式时提交, 不产生上游请求', async () => {
    render(<App />)

    expect(window.localStorage.getItem(AGENT_MODE_KEY)).toBeNull()

    fireEvent.change(screen.getByLabelText('指令输入'), {
      target: { value: '生成示例流程图' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    // Mock 脚本走本地 registry,不应接触网络
    await waitFor(() => {
      expect(screen.getByText(/Mock Agent/)).toBeTruthy()
    })
    expect(upstreamCalls).toEqual([])
  })
})
