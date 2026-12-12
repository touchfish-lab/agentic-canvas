/**
 * 模式名括号一致性(issue #164):Mock 候选模式名统一写作全角括号的「Mock（离线演示）」,
 * 与界面其余中文文案(如输入框提示里的「支持粘贴参考图」)保持同一套标点。
 *
 * 断言的是 App 实际渲染出来的模式文案, 而不是测试自己喂进去的夹具。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'

const MOCK_OPTION_LABEL = 'Mock（离线演示）'
/** 半角括号: 旧写法用半角括号包裹「离线演示」四个字, 模式名中不得再出现 */
const HALF_WIDTH_PARENS = /[()]/

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  // 配置真实 provider 后才会出现两个候选模式, Mock 模式名随之可见
  vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
  vi.stubEnv('VITE_AGENT_MODEL', 'gpt-4o-mini')
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

function readOptionLabels(select: HTMLSelectElement): string[] {
  return Array.from(select.options).map((option) => option.textContent ?? '')
}

describe('模式名括号一致性(issue #164)', () => {
  it('网关长路径仅在紧凑入口缩写，完整标识仍可查询', async () => {
    const model = 'workspace-long-deployment-identifier/deepseek-flash'
    vi.stubEnv('VITE_AGENT_MODEL', model)
    render(<App autoSyncProviderSettings={false} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Agent 模式' }), {
      target: { value: 'real' },
    })
    const label = document.querySelector('.mode-pill .mode-trigger-label')
    await waitFor(() => expect(label).toHaveTextContent(/^deepseek-flash$/))
    expect(label?.getAttribute('title')).toContain(model)
    expect(label?.closest('button')?.getAttribute('aria-label')).toContain(model)
  })

  it('工作台顶栏模式选择器的 Mock 选项显示为全角括号的「Mock（离线演示）」', () => {
    render(<App autoSyncProviderSettings={false} />)

    const select = screen.getByRole('combobox', { name: 'Agent 模式' }) as HTMLSelectElement
    const labels = readOptionLabels(select)

    expect(labels[0]).toBe(MOCK_OPTION_LABEL)
    expect(labels.some((label) => HALF_WIDTH_PARENS.test(label))).toBe(false)
  })

  it('工作台顶栏可见的模式触发器同样显示全角括号模式名, 切到真实模型后不再显示 Mock', async () => {
    render(<App autoSyncProviderSettings={false} />)

    const pill = document.querySelector('.mode-select.mode-pill') as HTMLElement
    const labels = readOptionLabels(pill.querySelector('select') as HTMLSelectElement)
    expect(labels[0]).toBe(MOCK_OPTION_LABEL)

    const trigger = pill.querySelector('.mode-trigger-label') as HTMLElement
    expect(trigger.textContent).toBe(MOCK_OPTION_LABEL)
    expect(pill.querySelector('.mode-trigger')?.getAttribute('aria-label')).toBe(
      `当前模式:${MOCK_OPTION_LABEL}`,
    )

    fireEvent.change(pill.querySelector('select') as HTMLSelectElement, {
      target: { value: 'real' },
    })
    await waitFor(() => {
      expect(
        document.querySelector('.mode-select.mode-pill .mode-trigger-label')?.textContent,
      ).toBe('OpenAI · gpt-4o-mini')
    })
  })
})
