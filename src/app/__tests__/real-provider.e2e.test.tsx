/**
 * M2 任务 6.2:真实 provider 受控验证(默认跳过,需显式开启)。
 *
 * 与 CI 里的假上游用例不同,这里打的是真实模型:需要先在终端 1 起 dev 服务器,
 * 让它把 `/api/openai` 代理到上游(API key 只在 server env,不进浏览器):
 *
 *   OPENAI_API_KEY=$DEEPSEEK_API_KEY OPENAI_BASE_URL=https://api.deepseek.com/v1 \
 *     npx vite --port 5199
 *   REAL_PROVIDER_BASE_URL=http://localhost:5199/api/openai REAL_PROVIDER_MODEL=deepseek-chat \
 *     npx vitest run src/app/__tests__/real-provider.e2e.test.tsx
 *
 * 断言的是「自然语言 → provider 原生 tool call → registry 校验 → create_elements →
 * 真实 CanvasStore 事务」整条链路,不 mock provider 也不 mock store。
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentPanel } from '../../agent/panel'
import { createCanvasStore } from '../../canvas/store'
import { createOpenAICompatibleProvider } from '../../agent/runtime/providers'
import { createAppAssembly } from '../assembly'
import type { CanvasStoreEvent } from '../../shared/store'

const baseURL = process.env.REAL_PROVIDER_BASE_URL
const model = process.env.REAL_PROVIDER_MODEL ?? 'deepseek-chat'

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
})

describe.skipIf(baseURL === undefined)('真实 provider 端到端(6.2)', () => {
  it('自然语言 → tool call → create_elements → 真实 store', async () => {
    const store = createCanvasStore()
    const events: CanvasStoreEvent[] = []
    store.subscribe((_snapshot, event) => {
      events.push(event)
    })

    const { panelDeps } = createAppAssembly(store, {
      runtimeProvider: createOpenAICompatibleProvider({ baseURL }),
      runtimeConfig: { model, outputTokens: 1024 },
    })

    render(
      <AgentPanel
        deps={panelDeps}
        initialPrompt="在画布上创建一个文本元素，内容是“M2 真实 provider 验证”，位置 x=120 y=160，宽 260 高 64。只需要创建这一个元素。"
      />,
    )

    // 执行记录出现 = provider 真的返回了 tool call 并被执行
    const executionLog = await screen.findByLabelText('执行记录', {}, { timeout: 90_000 })
    const summary = await within(executionLog).findByTestId(
      'exec-episode-summary',
      {},
      { timeout: 90000 },
    )
    if (summary.getAttribute('data-expanded') === 'false') fireEvent.click(summary)
    expect(within(executionLog).getByTitle('create_elements')).toHaveTextContent('添加元素')

    await waitFor(
      () => {
        expect(Object.keys(store.getDocument().elements).length).toBeGreaterThanOrEqual(1)
      },
      { timeout: 30_000 },
    )

    // 事务来自 agent,且元素内容与指令一致
    const transactionEvent = events.find((event) => event.type === 'transaction_applied')
    expect(transactionEvent?.transaction?.origin).toBe('agent')
    const elements = Object.values(store.getDocument().elements)
    const textElement = elements.find((element) => element.type === 'text')
    expect(textElement).toBeDefined()
    expect(textElement?.type === 'text' ? textElement.text : '').toContain('M2 真实 provider 验证')

    // 面板侧记录到成功结果(不是 502/401 之类的失败)
    expect(await screen.findByText(/已创建 \d+ 个元素/)).toBeInTheDocument()
  }, 150_000)
})
