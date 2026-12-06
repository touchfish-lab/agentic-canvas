/**
 * 供应商请求失败的错误气泡引导(issue #165):
 * 可读文案 + 建议动作 + 服务端原文;401 / 403 提供「打开设置」;「复制错误详情」包含状态码与原始错误文本;
 * 「重试」按钮的出现条件与行为不变。
 */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentPanel, type AgentPanelProps } from '../AgentPanel'
import { agentSessionStorageKey } from '../../session/storage'
import { formatProviderFailure, providerHttpFailure } from '../../runtime/providerErrors'
import { createMockRuntimeProvider } from '../../runtime'
import { createOpenAICompatibleProvider } from '../../runtime/providers'
import type { AgentPanelDeps } from '../types'
import type {
  AgentErrorCode,
  MockScript,
  RuntimeDeps,
  ScriptedRuntime,
  ToolRegistryFacade,
} from '../../../shared/agent-runtime'

const AUTH_HEADLINE = 'API Key 未配置或无效，请到设置 → 连接大模型供应商填写'
const AUTH_SUGGESTION =
  '建议：点「打开设置」，在「连接大模型供应商」里填写 API Key 并保存，然后重试'
/** 同源代理在没有 API Key 时返回的响应体(src/server/provider-proxy.ts) */
const PROXY_401_BODY = '{"error":"OPENAI_API_KEY 未配置"}'

const registryFacade: ToolRegistryFacade = {
  list: () => [],
  execute: async () => {
    throw new Error('测试门面不应被调用')
  },
  dryRun: async () => {
    throw new Error('测试门面不应被调用')
  },
}
const runtimeDeps: RuntimeDeps = { config: {}, registry: registryFacade }

function failStep(message: string, retryable = true): MockScript {
  return [{ kind: 'fail', error: { code: 'provider_error' as AgentErrorCode, message, retryable } }]
}

/** 按 Runtime 的真实编排生成一条 HTTP 失败脚本 */
function httpFailureScript(status: number, body: string): MockScript {
  return failStep(providerHttpFailure(status, body).message)
}

function makeDeps(runtime: AgentPanelDeps['runtime']): AgentPanelDeps {
  return {
    runtime,
    executeTool: async () => {
      throw new Error('不应执行工具')
    },
    onHighlight: () => undefined,
  }
}

/** 用装载了脚本的 Mock Runtime 渲染面板;props 用于传入「打开设置」回调 */
async function renderPanel(script: MockScript, props: Partial<AgentPanelProps> = {}) {
  const runtime = createMockRuntimeProvider().createRuntime(runtimeDeps) as ScriptedRuntime
  runtime.load(script)
  const onOpenProviderSettings = vi.fn()
  render(
    <AgentPanel
      deps={makeDeps(runtime)}
      onOpenProviderSettings={onOpenProviderSettings}
      {...props}
    />,
  )
  const user = userEvent.setup()
  const send = async (message: string): Promise<void> => {
    await user.type(screen.getByRole('textbox', { name: '指令输入' }), message)
    await user.click(screen.getByRole('button', { name: '发送' }))
  }
  return { runtime, onOpenProviderSettings, send }
}

/**
 * 替换浏览器剪贴板接口;不传 writeText 表示该接口不可用。
 * userEvent.setup() 会挂上它自己的剪贴板替身,所以测试替身必须在 renderPanel 之后安装。
 */
function stubClipboard(writeText?: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText === undefined ? undefined : { writeText: vi.fn(writeText) },
  })
}

function copiedText(): string {
  return vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0]
}

async function sendFromKeyboard(message: string): Promise<void> {
  const user = userEvent.setup()
  await user.type(screen.getByRole('textbox', { name: '指令输入' }), message)
  await user.click(screen.getByRole('button', { name: '发送' }))
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
})

describe('错误气泡说明原因并给出建议动作', () => {
  it('401:说明原因与建议,服务端中文说明原样可见,并提供「打开设置」', async () => {
    const { onOpenProviderSettings, send } = await renderPanel(
      httpFailureScript(401, PROXY_401_BODY),
    )

    await send('画一个流程图')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText(AUTH_HEADLINE)).toBeInTheDocument()
    expect(within(bubble).getByText(AUTH_SUGGESTION)).toBeInTheDocument()
    expect(
      within(bubble).getByText('服务端返回（HTTP 401）：OPENAI_API_KEY 未配置'),
    ).toBeInTheDocument()
    // 不再只剩「请求失败: HTTP 401」这样的状态码
    expect(bubble.textContent).not.toContain('请求失败')

    const openSettings = within(bubble).getAllByRole('button', { name: '打开设置' })
    expect(openSettings).toHaveLength(1)
    fireEvent.click(openSettings[0]!)
    expect(onOpenProviderSettings).toHaveBeenCalledTimes(1)
  })

  it('403:同样提供「打开设置」', async () => {
    const { send } = await renderPanel(httpFailureScript(403, '{"error":"无权访问该模型"}'))

    await send('整理画布')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText(AUTH_HEADLINE)).toBeInTheDocument()
    expect(within(bubble).getByText('服务端返回（HTTP 403）：无权访问该模型')).toBeInTheDocument()
    expect(within(bubble).getByRole('button', { name: '打开设置' })).toBeInTheDocument()
  })

  it('404 模型不存在:建议检查模型名,不提供设置入口', async () => {
    const { send } = await renderPanel(
      httpFailureScript(
        404,
        '{"error":{"message":"The model `gpt-nope` does not exist","code":"model_not_found"}}',
      ),
    )

    await send('解释选中的内容')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText('模型不存在，或当前供应商不提供这个模型')).toBeInTheDocument()
    expect(
      within(bubble).getByText('建议：到设置 → 连接大模型供应商检查默认模型名称是否填写正确'),
    ).toBeInTheDocument()
    expect(
      within(bubble).getByText('服务端返回（HTTP 404）：The model `gpt-nope` does not exist'),
    ).toBeInTheDocument()
    expect(within(bubble).queryByRole('button', { name: '打开设置' })).toBeNull()
  })

  it.each([
    [
      429,
      '{"error":{"message":"Rate limit reached"}}',
      '请求过于频繁，或调用额度已用完',
      '建议：稍等片刻后点「重试」',
    ],
    [
      503,
      '{"error":"upstream unavailable"}',
      '大模型服务暂时不可用',
      '建议：稍后点「重试」；持续失败时查看供应商的服务状态',
    ],
  ] as const)('HTTP %s 有可读文案与建议动作', async (status, body, headline, suggestion) => {
    const { send } = await renderPanel(httpFailureScript(status, body))

    await send('再来一次')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText(headline)).toBeInTheDocument()
    expect(within(bubble).getByText(suggestion)).toBeInTheDocument()
    expect(within(bubble).queryByRole('button', { name: '打开设置' })).toBeNull()
  })

  it('网络断开:提示检查网络后重试,保留原始错误文本', async () => {
    const { send } = await renderPanel(
      failStep(formatProviderFailure('network', null, 'Failed to fetch')),
    )

    await send('你好')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText('无法连接到大模型服务')).toBeInTheDocument()
    expect(within(bubble).getByText('建议：检查网络连接后点「重试」')).toBeInTheDocument()
    expect(within(bubble).getByText('连接失败：Failed to fetch')).toBeInTheDocument()
  })

  it('不可重试的供应商失败不出现「重试」,复制错误详情仍在', async () => {
    const { send } = await renderPanel(
      failStep(providerHttpFailure(429, '{"error":"Rate limit reached"}').message, false),
    )

    await send('你好')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText('请求过于频繁，或调用额度已用完')).toBeInTheDocument()
    expect(within(bubble).queryByRole('button', { name: '重试' })).toBeNull()
    expect(within(bubble).queryByText('(可重试)')).toBeNull()
    expect(within(bubble).getByRole('button', { name: '复制错误详情' })).toBeInTheDocument()
  })

  it('未提供回调时不渲染无效的「打开设置」按钮,其余动作保留', async () => {
    const runtime = createMockRuntimeProvider().createRuntime(runtimeDeps) as ScriptedRuntime
    runtime.load(httpFailureScript(401, PROXY_401_BODY))
    render(<AgentPanel deps={makeDeps(runtime)} />)

    await sendFromKeyboard('你好')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText(AUTH_HEADLINE)).toBeInTheDocument()
    expect(within(bubble).queryByRole('button', { name: '打开设置' })).toBeNull()
    expect(within(bubble).getByRole('button', { name: '复制错误详情' })).toBeInTheDocument()
    expect(within(bubble).getByRole('button', { name: '重试' })).toBeInTheDocument()
  })
})

describe('复制错误详情', () => {
  it('写入剪贴板的文本包含状态码与原始错误文本,并提示已复制', async () => {
    const { send } = await renderPanel(httpFailureScript(401, PROXY_401_BODY))
    stubClipboard(async () => undefined)

    await send('画一个流程图')
    const bubble = await screen.findByTestId('agent-error-bubble')
    fireEvent.click(within(bubble).getByRole('button', { name: '复制错误详情' }))

    expect(await screen.findByText('错误详情已复制')).toBeInTheDocument()
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1)
    expect(copiedText()).toContain(AUTH_HEADLINE)
    expect(copiedText()).toContain('状态码：HTTP 401')
    expect(copiedText()).toContain('原始错误文本：OPENAI_API_KEY 未配置')
    // 结果提示只有一条;按钮文案不变,气泡本身仍是错误提示
    expect(screen.getAllByText('错误详情已复制')).toHaveLength(1)
    expect(within(bubble).getAllByRole('button', { name: '复制错误详情' })).toHaveLength(1)
  })

  it('网络断开:复制内容写明没有状态码,并保留原始错误文本', async () => {
    const { send } = await renderPanel(
      failStep(formatProviderFailure('network', null, 'Failed to fetch')),
    )
    stubClipboard(async () => undefined)

    await send('你好')
    fireEvent.click(
      within(await screen.findByTestId('agent-error-bubble')).getByRole('button', {
        name: '复制错误详情',
      }),
    )

    expect(await screen.findByText('错误详情已复制')).toBeInTheDocument()
    expect(copiedText()).toContain('状态码：无（请求没有收到服务端响应）')
    expect(copiedText()).toContain('原始错误文本：Failed to fetch')
  })

  it('异步剪贴板接口不可用时退回到隐藏输入框方案', async () => {
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand
    try {
      const { send } = await renderPanel(httpFailureScript(401, PROXY_401_BODY))
      stubClipboard(undefined)
      const textareasBefore = document.querySelectorAll('textarea').length

      await send('画一个流程图')
      fireEvent.click(
        within(await screen.findByTestId('agent-error-bubble')).getByRole('button', {
          name: '复制错误详情',
        }),
      )

      expect(await screen.findByText('错误详情已复制')).toBeInTheDocument()
      expect(execCommand).toHaveBeenCalledWith('copy')
      // 临时输入框用完即删:文档里的 textarea 只剩输入区自己的那一个
      expect(document.querySelectorAll('textarea')).toHaveLength(textareasBefore)
    } finally {
      delete (document as { execCommand?: unknown }).execCommand
    }
  })

  it('两种方案都失败时提示手动复制,不谎报成功', async () => {
    const { send } = await renderPanel(httpFailureScript(401, PROXY_401_BODY))
    stubClipboard(async () => {
      throw new DOMException('NotAllowedError', 'NotAllowedError')
    })

    await send('画一个流程图')
    fireEvent.click(
      within(await screen.findByTestId('agent-error-bubble')).getByRole('button', {
        name: '复制错误详情',
      }),
    )

    expect(await screen.findByText('复制失败，请手动选择上方文字复制')).toBeInTheDocument()
    expect(screen.queryByText('错误详情已复制')).toBeNull()
  })
})

describe('重试与刷新恢复', () => {
  it('「重试」行为不变:点重试复用上一轮输入开新 turn, 用户消息不重复', async () => {
    const { runtime, send } = await renderPanel(httpFailureScript(401, PROXY_401_BODY))

    await send('帮我画个流程图')
    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText('(可重试)')).toBeInTheDocument()
    expect(within(bubble).getAllByRole('button', { name: '重试' })).toHaveLength(1)

    // 重试走同一个 runtime,只是脚本换成了成功回复
    runtime.load([{ kind: 'say', text: '这次成功了' }])
    fireEvent.click(within(bubble).getByRole('button', { name: '重试' }))

    expect(await screen.findByText('这次成功了')).toBeInTheDocument()
    expect(screen.getAllByText('帮我画个流程图')).toHaveLength(1)
    const events = JSON.parse(
      window.localStorage.getItem(agentSessionStorageKey('default')) ?? '[]',
    ) as Array<{ kind: string }>
    expect(events.filter((event) => event.kind === 'user')).toHaveLength(1)
  })

  it('刷新恢复的旧错误没有重试按钮,但仍保留「打开设置」与「复制错误详情」', async () => {
    window.localStorage.setItem(
      agentSessionStorageKey('default'),
      JSON.stringify([
        {
          id: 'old-auth-error',
          turnId: 'old-turn',
          at: 1,
          kind: 'error',
          message: providerHttpFailure(401, PROXY_401_BODY).message,
          retryable: true,
        },
      ]),
    )
    await renderPanel([])
    stubClipboard(async () => undefined)

    const bubble = screen.getByTestId('agent-error-bubble')
    expect(within(bubble).getByText(AUTH_HEADLINE)).toBeInTheDocument()
    expect(
      within(bubble).getByText('服务端返回（HTTP 401）：OPENAI_API_KEY 未配置'),
    ).toBeInTheDocument()
    expect(within(bubble).queryByRole('button', { name: '重试' })).toBeNull()
    expect(within(bubble).queryByText('(可重试)')).toBeNull()

    fireEvent.click(within(bubble).getByRole('button', { name: '复制错误详情' }))
    expect(await screen.findByText('错误详情已复制')).toBeInTheDocument()
    expect(copiedText()).toContain('状态码：HTTP 401')
  })

  it('其它 Runtime 错误保持原文展示,不出现供应商失败专有的按钮', async () => {
    const { send } = await renderPanel(failStep('模拟供应商故障'))

    await send('触发故障')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(within(bubble).getByText('模拟供应商故障')).toBeInTheDocument()
    expect(within(bubble).getByText('(可重试)')).toBeInTheDocument()
    expect(within(bubble).getByRole('button', { name: '重试' })).toBeInTheDocument()
    expect(within(bubble).queryByRole('button', { name: '打开设置' })).toBeNull()
    expect(within(bubble).queryByRole('button', { name: '复制错误详情' })).toBeNull()
  })
})

describe('真实 provider 适配层到面板的完整链路', () => {
  function realDeps(fetchImpl: () => Promise<Response>): AgentPanelDeps {
    const runtime = createOpenAICompatibleProvider({
      baseURL: '/api/openai',
      fetchImpl: () => fetchImpl(),
    }).createRuntime({ config: { model: 'gpt-test' }, registry: registryFacade })
    return makeDeps(runtime)
  }

  it('同源代理返回 401 + 中文说明:气泡展示原因、原文与「打开设置」', async () => {
    const onOpenProviderSettings = vi.fn()
    const deps = realDeps(() => Promise.resolve(new Response(PROXY_401_BODY, { status: 401 })))
    render(<AgentPanel deps={deps} onOpenProviderSettings={onOpenProviderSettings} />)

    await sendFromKeyboard('画一个流程图')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(
      await within(bubble).findByText('服务端返回（HTTP 401）：OPENAI_API_KEY 未配置'),
    ).toBeInTheDocument()
    expect(within(bubble).getByText(AUTH_HEADLINE)).toBeInTheDocument()
    fireEvent.click(within(bubble).getByRole('button', { name: '打开设置' }))
    expect(onOpenProviderSettings).toHaveBeenCalledTimes(1)
  })

  it('请求没有送达服务端:气泡提示检查网络', async () => {
    const deps = realDeps(() => Promise.reject(new TypeError('Failed to fetch')))
    render(<AgentPanel deps={deps} />)

    await sendFromKeyboard('你好')

    const bubble = await screen.findByTestId('agent-error-bubble')
    expect(await within(bubble).findByText('无法连接到大模型服务')).toBeInTheDocument()
    expect(within(bubble).getByText('连接失败：Failed to fetch')).toBeInTheDocument()
  })
})
