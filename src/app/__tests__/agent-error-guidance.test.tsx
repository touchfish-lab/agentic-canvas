/**
 * issue #165 应用层链路:真实模型 401 → 错误气泡「打开设置」→ 设置抽屉打开并定位到供应商配置。
 * 1) 设置抽屉带 locate="provider" 打开时,滚动到供应商配置卡片并把键盘焦点移到 API Key 输入框;
 * 2) 不带 locate 时保持原有行为(焦点在抽屉面板上),关闭后定位标记不会残留;
 * 3) 从错误气泡进入的完整链路:真实 provider 适配层 → 401 响应体解析 → 气泡 → 抽屉。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { AGENT_MODE_KEY } from '../modePreference'
import { SettingsDrawer } from '../ui/SettingsDrawer'

/** 同源代理在没有 API Key 时返回的响应体(src/server/provider-proxy.ts) */
const PROXY_401_BODY = '{"error":"OPENAI_API_KEY 未配置"}'

const drawerBaseProps = {
  onClose: () => {},
  modeOptions: [{ value: 'mock', label: 'Mock（离线演示）' }],
  activeMode: 'mock',
  onModeChange: () => {},
  modeLabel: 'Mock（离线演示）',
  runtimeLabel: 'Mock',
  ambientEnabled: true,
  onAmbientToggle: () => {},
  onClearAllCanvas: () => {},
  canvasCount: 1,
} as const

function renderProviderDrawer(locate?: 'provider') {
  return render(
    <SettingsDrawer open {...drawerBaseProps} locate={locate} onProviderSettingsSaved={() => {}} />,
  )
}

const upstreamCalls: string[] = []
/** jsdom 没有实现 scrollIntoView:用替身记录「滚动到哪个元素」 */
const scrollIntoView = vi.fn()
const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')

beforeEach(() => {
  window.localStorage.clear()
  upstreamCalls.length = 0
  scrollIntoView.mockClear()
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  // 用环境变量声明一个真实 provider,不依赖服务端配置接口
  vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
  vi.stubEnv('VITE_AGENT_MODEL', 'test-model')
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : String((input as Request).url)
    upstreamCalls.push(url)
    if (url.includes('/api/openai/')) {
      return new Response(PROXY_401_BODY, {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })
  })
})

afterEach(() => {
  cleanup()
  if (originalScrollIntoView === undefined) {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  } else {
    Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView)
  }
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('设置抽屉定位到供应商配置', () => {
  it('locate="provider":滚动到供应商配置卡片,键盘焦点落在 API Key 输入框', () => {
    renderProviderDrawer('provider')

    const dialog = screen.getByRole('dialog', { name: '设置' })
    const card = within(dialog).getByTestId('provider-config-card')
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView.mock.instances[0]).toBe(card)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    expect(within(dialog).getByTestId('provider-api-key-input')).toHaveFocus()
    expect(dialog).not.toHaveFocus()
  })

  it('不带 locate 时保持原有行为:焦点在抽屉面板上', () => {
    renderProviderDrawer()

    expect(screen.getByRole('dialog', { name: '设置' })).toHaveFocus()
    expect(screen.getByTestId('provider-api-key-input')).not.toHaveFocus()
  })
})

describe('从错误气泡打开设置(完整链路)', () => {
  async function triggerProvider401(): Promise<HTMLElement> {
    render(<App />)

    // 输入区切到真实模型，展开抽屉并通过统一指令栏发送指令:请求打到同源代理,被拦截为 401
    fireEvent.click(screen.getByTestId('model-config-trigger'))
    fireEvent.click(screen.getByRole('option', { name: /test-model/ }))
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    const drawer = screen.getByTestId('right-workbench')
    const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      '[data-agent-input]',
    )!
    fireEvent.change(input, { target: { value: '画一个三层架构图' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    const bubble = await within(drawer).findByTestId('agent-error-bubble')
    await within(bubble).findByText('服务端返回（HTTP 401）：OPENAI_API_KEY 未配置')
    expect(upstreamCalls.some((url) => url.includes('/api/openai/chat/completions'))).toBe(true)
    expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull()
    return bubble
  }

  it('点「打开设置」:设置抽屉打开并定位到供应商配置的 API Key 输入框', async () => {
    const bubble = await triggerProvider401()

    expect(
      within(bubble).getByText('API Key 未配置或无效，请到设置 → 连接大模型供应商填写'),
    ).toBeInTheDocument()
    fireEvent.click(within(bubble).getByRole('button', { name: '打开设置' }))

    const dialog = await screen.findByRole('dialog', { name: '设置' })
    expect(within(dialog).getByTestId('provider-config-card')).toBeInTheDocument()
    expect(within(dialog).getByText('连接大模型供应商')).toBeInTheDocument()
    expect(screen.getByTestId('provider-api-key-input')).toHaveFocus()
    expect(window.localStorage.getItem(AGENT_MODE_KEY)).toBe('real')
  })

  it('关闭后再从侧栏「设置」打开:不再定位到供应商配置', async () => {
    const bubble = await triggerProvider401()
    fireEvent.click(within(bubble).getByRole('button', { name: '打开设置' }))
    await screen.findByRole('dialog', { name: '设置' })
    expect(screen.getByTestId('provider-api-key-input')).toHaveFocus()

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    await screen.findByRole('dialog', { name: '设置' })
    expect(screen.getByRole('dialog', { name: '设置' })).toHaveFocus()
    expect(screen.getByTestId('provider-api-key-input')).not.toHaveFocus()
  })
})
