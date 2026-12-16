/**
 * 模式名括号一致性(issue #164):Mock 候选模式名统一写作全角括号的「Mock（离线演示）」,
 * 与界面其余中文文案(如输入框提示里的「支持粘贴参考图」)保持同一套标点。
 *
 * 断言的是 App 实际渲染出来的模式文案, 而不是测试自己喂进去的夹具。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ModelConfigSelect } from '../../agent/panel/ComposerControls'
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

describe('模式名括号一致性(issue #164)', () => {
  it('网关长路径仅在紧凑入口缩写，完整标识仍可查询', async () => {
    const model = 'workspace-long-deployment-identifier/deepseek-flash'
    vi.stubEnv('VITE_AGENT_MODEL', model)
    render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('model-config-trigger'))
    fireEvent.click(screen.getByRole('option', { name: /deepseek-flash/ }))
    const trigger = screen.getByTestId('model-config-trigger')
    await waitFor(() => expect(trigger).toHaveTextContent(/^deepseek-flash$/))
    expect(trigger.getAttribute('title')).toContain(model)
    expect(trigger.getAttribute('aria-label')).toContain(model)
  })

  it('输入区和菜单使用全角括号，切到在线模型后仍可返回离线演示', async () => {
    render(<App autoSyncProviderSettings={false} />)
    const trigger = screen.getByTestId('model-config-trigger')
    expect(trigger).toHaveTextContent(MOCK_OPTION_LABEL)
    fireEvent.click(trigger)
    const mock = screen.getByRole('option', { name: /Mock/ })
    expect(mock).toHaveTextContent(MOCK_OPTION_LABEL)
    expect(mock.textContent).not.toMatch(HALF_WIDTH_PARENS)
    fireEvent.click(screen.getByRole('option', { name: /gpt-4o-mini/ }))
    await waitFor(() =>
      expect(screen.getByTestId('model-config-trigger')).toHaveTextContent('gpt-4o-mini'),
    )
    fireEvent.click(screen.getByTestId('model-config-trigger'))
    expect(screen.getByRole('option', { name: /Mock/ })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('option', { name: /gpt-4o-mini/ })).toBeTruthy()
  })

  it('两个服务商配置完全相同模型 ID 时，选项与收起态触发器均附加服务商前缀且回传原始 ID', () => {
    const onSelectProviderModel = vi.fn()
    const onCustomModelChange = vi.fn()
    const modelGroups = [
      {
        profileId: 'p-openai',
        providerLabel: 'OpenAI',
        defaultModel: 'gpt-4o',
        models: ['gpt-4o'],
        isActiveProvider: true,
      },
      {
        profileId: 'p-magpie',
        providerLabel: 'Magpie',
        defaultModel: 'gpt-4o',
        models: ['gpt-4o'],
        isActiveProvider: false,
      },
    ]

    render(
      <ModelConfigSelect
        isMock={false}
        activeModelName="gpt-4o"
        defaultModelName="gpt-4o"
        providerLabel="OpenAI"
        modelGroups={modelGroups}
        onSelectProviderModel={onSelectProviderModel}
        customModel=""
        onCustomModelChange={onCustomModelChange}
        onOpenSettings={vi.fn()}
        open={true}
        onToggle={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    // 收起态触发器明确标注当前所属服务商
    expect(screen.getByTestId('model-config-trigger')).toHaveTextContent('OpenAI · gpt-4o')
    // 下拉菜单两个同名选项分别带服务商前缀，且在线模式隐藏 Mock
    expect(screen.getByRole('option', { name: 'OpenAI · gpt-4o' })).toBeTruthy()
    const magpieOption = screen.getByRole('option', { name: 'Magpie · gpt-4o' })
    expect(magpieOption).toBeTruthy()
    expect(screen.queryByRole('option', { name: /Mock/ })).toBeNull()

    // 点击跨服务商选项回传原始模型 ID 'gpt-4o'
    fireEvent.click(magpieOption)
    expect(onSelectProviderModel).toHaveBeenCalledWith('p-magpie', 'gpt-4o')
  })
})
