/**
 * PR-B 前端集成测试：
 * 验证在「设置」抽屉中点选 DeepSeek 预设、测试连接、保存并启用后：
 * 1) 无需刷新页面即可热切换工作台模式为 DeepSeek 真实模型；
 * 2) 明文 API Key 立即从输入框清空且永不写入 localStorage / sessionStorage；
 * 3) 点击清除密钥后平滑回退至离线演示 模式。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { FALLBACK_PROVIDER_PRESETS, type ProviderSettingsView } from '../providerSettings'

function makeSettingsResponse(overrides: Partial<ProviderSettingsView> = {}): ProviderSettingsView {
  return {
    configured: false,
    source: 'none',
    activePreset: 'deepseek',
    providerLabel: 'DeepSeek',
    protocol: 'openai-compatible',
    baseURL: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    hasApiKey: false,
    apiKeyMasked: '',
    reuseForSearch: true,
    reuseForVision: true,
    presets: FALLBACK_PROVIDER_PRESETS,
    ...overrides,
  }
}

describe('PR-B 应用内供应商配置与热切换集成测试', () => {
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

  it('点选 DeepSeek 预设、测试连接、保存并热启用，绝不将明文 Key 写入浏览器存储', async () => {
    let serverState = makeSettingsResponse()
    const rawSecret = 'sk-deepseek-browser-never-store-9988'

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url.endsWith('/api/settings/providers') && method === 'GET') {
        return new Response(JSON.stringify(serverState), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }

      if (url.endsWith('/api/settings/providers/test') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string; apiKey?: string }
        expect(body.apiKey).toBe(rawSecret)
        return new Response(
          JSON.stringify({
            ok: true,
            status: 200,
            latencyMs: 128,
            model: body.model ?? 'deepseek-reasoner',
            message: `连接成功 · ${body.model ?? 'deepseek-reasoner'}（128ms）`,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }

      if (url.endsWith('/api/settings/providers') && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          activePreset: ProviderSettingsView['activePreset']
          protocol: ProviderSettingsView['protocol']
          baseURL: string
          model: string
          reuseForSearch: boolean
          reuseForVision: boolean
        }
        serverState = makeSettingsResponse({
          configured: true,
          source: 'file',
          activePreset: body.activePreset,
          providerLabel: 'DeepSeek',
          protocol: body.protocol,
          baseURL: body.baseURL,
          model: body.model,
          hasApiKey: true,
          apiKeyMasked: 'sk-d***9988',
          reuseForSearch: body.reuseForSearch,
          reuseForVision: body.reuseForVision,
          updatedAt: Date.now(),
        })
        return new Response(JSON.stringify(serverState), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }

      if (url.endsWith('/api/settings/providers') && method === 'DELETE') {
        serverState = makeSettingsResponse()
        return new Response(JSON.stringify(serverState), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 })
    })

    render(<App />)

    // 从落地页点击「Mock · 配置模型」直达设置抽屉
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    await screen.findByTestId('provider-config-card')

    // 选择 DeepSeek 预设与 deepseek-reasoner 快捷模型
    fireEvent.click(screen.getByTestId('provider-preset-deepseek'))
    expect((screen.getByTestId('provider-base-url-input') as HTMLInputElement).value).toBe(
      'https://api.deepseek.com/v1',
    )
    fireEvent.click(screen.getByTestId('provider-quick-model-deepseek-reasoner'))
    fireEvent.click(screen.getByRole('button', { name: 'deepseek-reasoner' }))
    expect(screen.getByTestId('provider-model-input').getAttribute('placeholder')).toContain(
      'deepseek-reasoner',
    )

    // 填写 API Key 并验证明文显隐切换
    const keyInput = screen.getByTestId('provider-api-key-input') as HTMLInputElement
    expect(keyInput.type).toBe('password')
    fireEvent.change(keyInput, { target: { value: rawSecret } })
    fireEvent.click(screen.getByTestId('provider-key-toggle-btn'))
    expect(keyInput.type).toBe('text')

    // 点击测试连接
    fireEvent.click(screen.getByTestId('provider-test-btn'))
    expect((await screen.findByTestId('provider-test-result')).textContent).toContain(
      '连接成功 · deepseek-reasoner（128ms）',
    )

    // 点击保存并启用
    fireEvent.click(screen.getByTestId('provider-save-btn'))
    expect((await screen.findByTestId('provider-status-message')).textContent).toContain(
      '已保存并启用：DeepSeek · deepseek-reasoner',
    )

    // 输入框明文已清空、服务端脱敏标签可见、模式已免刷新热切为 DeepSeek
    expect(keyInput.value).toBe('')
    expect(screen.getByTestId('provider-config-source').textContent).toContain('sk-d***9988')
    await waitFor(() => {
      expect(screen.getByTestId('model-config-trigger')).toHaveTextContent('deepseek-reasoner')
    })

    // 严格核查浏览器本地存储不包含任何明文 API Key
    const allLocalStorage = Object.values(window.localStorage).join('\n')
    const allSessionStorage = Object.values(window.sessionStorage).join('\n')
    expect(allLocalStorage).not.toContain(rawSecret)
    expect(allSessionStorage).not.toContain(rawSecret)

    // 清除本地密钥后平滑回退至离线演示
    fireEvent.click(screen.getByTestId('provider-reset-btn'))
    expect((await screen.findByTestId('provider-status-message')).textContent).toContain('离线演示')
    await waitFor(() => {
      expect(screen.getByTestId('model-config-trigger')).toHaveTextContent('Mock（离线演示）')
    })

    expect(fetchSpy).toHaveBeenCalled()
  })

  it('开启首屏自动同步时，启动即从服务端水合已保存供应商并暴露真实模式选择器', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify(
          makeSettingsResponse({
            configured: true,
            source: 'file',
            activePreset: 'deepseek',
            providerLabel: 'DeepSeek',
            model: 'deepseek-chat',
            hasApiKey: true,
            apiKeyMasked: 'sk-d***1234',
          }),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    render(<App autoSyncProviderSettings />)

    fireEvent.click(screen.getByTestId('model-config-trigger'))
    expect(await screen.findByRole('option', { name: /deepseek-chat/ })).toHaveTextContent(
      'DeepSeek',
    )
  })

  it('提供 Gemini / OpenRouter 等主流预设，自定义模式通过接口格式切换 OpenAI API 与 Anthropic API', async () => {
    render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    const card = await screen.findByTestId('provider-config-card')

    expect(card.textContent).not.toContain('OpenAI 兼容')
    expect(card.textContent).not.toContain('Anthropic 兼容')

    fireEvent.click(screen.getByTestId('provider-preset-gemini'))
    expect((screen.getByTestId('provider-base-url-input') as HTMLInputElement).value).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai',
    )

    fireEvent.click(screen.getByTestId('provider-preset-openrouter'))
    expect((screen.getByTestId('provider-base-url-input') as HTMLInputElement).value).toBe(
      'https://openrouter.ai/api/v1',
    )

    // 切到自定义后展示接口格式切换，统一在单一入口内选择协议格式
    fireEvent.click(screen.getByTestId('provider-preset-custom'))
    const openaiBtn = screen.getByTestId('provider-protocol-openai')
    const anthropicBtn = screen.getByTestId('provider-protocol-anthropic')
    expect(openaiBtn.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(anthropicBtn)
    expect(anthropicBtn.getAttribute('aria-checked')).toBe('true')
    expect((screen.getByTestId('provider-base-url-input') as HTMLInputElement).value).toBe(
      'https://api.anthropic.com/v1',
    )
  })

  it('搜索设置页展示 Exa 免费检索/百度/搜狗选项，且未自定义地址时测试请求不携带默认 baseURL', async () => {
    const testPayloads: Array<Record<string, unknown>> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/api/settings/providers/search-test') && init?.method === 'POST') {
        testPayloads.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>)
        return new Response(
          JSON.stringify({
            ok: true,
            latencyMs: 120,
            engine: 'baidu',
            resultCount: 2,
            message: '百度网页搜索可用（2 条结果）',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify(makeSettingsResponse()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByRole('tab', { name: '搜索' }))

    expect(await screen.findByTestId('websearch-auto-note')).toHaveTextContent('Exa 公开 MCP')
    expect(screen.getByTestId('websearch-engine-exa-mcp')).toHaveTextContent('Exa 免费检索')
    expect(screen.getByTestId('websearch-engine-baidu')).toHaveTextContent('百度网页')
    expect(screen.getByTestId('websearch-engine-sogou')).toHaveTextContent('搜狗网页')

    // 切换至百度网页且不改地址 -> 点击测试搜索不应冗余透传默认 baseURL
    fireEvent.click(screen.getByTestId('websearch-engine-baidu'))
    fireEvent.click(screen.getByTestId('websearch-test-btn'))
    expect((await screen.findByTestId('websearch-test-result')).textContent).toContain('百度网页')
    expect(testPayloads).toEqual([{ engine: 'baidu' }])
  })

  it('模型页仅对命中 Magpie URL 的自定义服务商展示复用开关，搜索页支持配置并提交 Magpie 网关', async () => {
    const savedWebSearchPayloads: Array<Record<string, unknown>> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/api/settings/providers') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          webSearch?: Record<string, unknown>
        }
        if (body.webSearch !== undefined) {
          savedWebSearchPayloads.push(body.webSearch)
        }
        return new Response(
          JSON.stringify(
            makeSettingsResponse({
              webSearch: {
                configured: true,
                enabled: true,
                source: 'file',
                engine: 'magpie',
                baseURL: 'https://gw.example.com',
                model: '',
                hasApiKey: false,
                apiKeyMasked: '',
              },
            }),
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify(
          makeSettingsResponse({
            activePreset: 'custom-openai',
            baseURL: 'http://127.0.0.1:3425/v1',
          }),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByRole('button', { name: '设置' }))

    // 自定义服务商：名称写 Magpie 但地址为第三方域名时不出现复用开关；改为 127.0.0.1:3425 时出现
    fireEvent.click(await screen.findByTestId('provider-preset-custom'))
    fireEvent.change(screen.getByTestId('provider-base-url-input'), {
      target: { value: 'https://thirdparty.example.com/v1' },
    })
    expect(screen.queryByText('联网搜索复用此 Magpie 网关')).toBeNull()

    fireEvent.change(screen.getByTestId('provider-base-url-input'), {
      target: { value: 'http://127.0.0.1:3425/v1' },
    })
    expect(screen.getByText('联网搜索复用此 Magpie 网关')).toBeTruthy()

    // 切换到搜索 tab 选择 Magpie 网关、填写远程网关地址并保存
    fireEvent.click(screen.getByRole('tab', { name: '搜索' }))
    fireEvent.click(await screen.findByTestId('websearch-engine-magpie'))
    fireEvent.change(screen.getByTestId('websearch-base-url-input'), {
      target: { value: 'https://gw.example.com/v1' },
    })
    fireEvent.click(screen.getByTestId('websearch-save-btn'))

    await waitFor(() => {
      expect(savedWebSearchPayloads).toEqual([
        {
          enabled: true,
          engine: 'magpie',
          baseURL: 'https://gw.example.com/v1',
          model: '',
        },
      ])
    })
  })
})
