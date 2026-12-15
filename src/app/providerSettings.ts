/**
 * 前端供应商配置客户端与动态 Runtime 装配器：
 * - 与同源 `/api/settings/providers` 及 `/api/settings/providers/test` 通信；
 * - 永不向浏览器 localStorage / sessionStorage 写入明文 API Key；
 * - 配置保存或首屏水合后动态构建 AgentRuntimeProvider，实现免重启、免刷新热切换。
 */

import { createAnthropicProvider, createOpenAICompatibleProvider } from '../agent/runtime'

export type ProviderProtocol = 'openai-compatible' | 'anthropic'

export type ProviderPresetId =
  | 'openai'
  | 'anthropic'
  | 'deepseek'
  | 'gemini'
  | 'openrouter'
  | 'ollama'
  | 'custom-openai'
  | 'custom-anthropic'

export interface ProviderPreset {
  readonly id: ProviderPresetId
  readonly label: string
  readonly shortLabel: string
  readonly protocol: ProviderProtocol
  readonly defaultBaseURL: string
  readonly defaultModel: string
  readonly quickModels: readonly string[]
  readonly requiresApiKey: boolean
  readonly placeholderKey: string
  readonly docHint: string
}

export interface ProviderProfileView {
  readonly id: string
  readonly name: string
  readonly preset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly models: readonly string[]
  readonly hasApiKey: boolean
  readonly apiKeyMasked: string
  readonly reuseForSearch: boolean
  readonly reuseForVision: boolean
  readonly updatedAt: number
}

export type WebSearchEngine =
  | 'auto'
  | 'magpie'
  | 'exa-mcp'
  | 'baidu'
  | 'sogou'
  | 'duckduckgo'
  | 'bing'
  | 'searxng'
  | 'tavily'
  | 'brave'
  | 'exa'
  | 'deepseek'
  | 'anthropic'

/** 识别服务商地址是否指向 Magpie 网关（严格基于 URL 特征：路径含 `/mcp/magpie` 或本机默认端口 3425）。 */
export function isLikelyMagpieProvider(baseURL: string): boolean {
  const trimmed = baseURL.trim()
  if (trimmed === '') return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (parsed.pathname.toLowerCase().includes('/mcp/magpie')) return true
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (
      (host === '127.0.0.1' || host === 'localhost' || host === '::1') &&
      parsed.port === '3425'
    ) {
      return true
    }
  } catch {
    return false
  }
  return false
}

export function normalizeMagpieGatewayBaseURL(baseURL: string): string {
  const trimmed = baseURL.trim()
  if (trimmed === '') return 'http://127.0.0.1:3425'
  try {
    const parsed = new URL(trimmed)
    const stripped = parsed.pathname
      .replace(/\/+$/, '')
      .replace(
        /(?:\/anthropic\/v1|\/v1\/chat\/completions|\/v1\/responses|\/v1\/messages|\/v1)$/i,
        '',
      )
    parsed.pathname = stripped
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return trimmed.replace(/\/+$/, '')
  }
}

export interface WebSearchProviderMeta {
  readonly id: WebSearchEngine
  readonly label: string
  readonly defaultBaseURL: string
  readonly defaultModel: string
  readonly placeholderKey: string
  readonly hint: string
  readonly requiresApiKey: boolean
  readonly supportsBaseURL: boolean
  readonly requiresModel: boolean
}

export interface WebSearchSettingsView {
  readonly configured: boolean
  readonly enabled: boolean
  readonly source: 'file' | 'env' | 'provider' | 'builtin' | 'none'
  readonly engine: WebSearchEngine
  readonly baseURL: string
  readonly model: string
  readonly hasApiKey: boolean
  readonly apiKeyMasked: string
  readonly updatedAt?: number
}

export interface WebSearchSettingsUpdateInput {
  readonly enabled?: boolean
  readonly engine?: WebSearchEngine
  readonly apiKey?: string
  readonly clearApiKey?: boolean
  readonly baseURL?: string
  readonly model?: string
}

export interface WebSearchTestInput {
  readonly engine?: WebSearchEngine
  readonly apiKey?: string
  readonly baseURL?: string
  readonly model?: string
}

export interface WebSearchTestResult {
  readonly ok: boolean
  readonly latencyMs: number
  readonly engine: WebSearchEngine
  readonly resultCount?: number
  readonly message: string
}

export const WEB_SEARCH_PROVIDERS: readonly WebSearchProviderMeta[] = [
  {
    id: 'auto',
    label: '自动（免密钥）',
    defaultBaseURL: '',
    defaultModel: '',
    placeholderKey: '',
    hint: '优先使用已配置搜索服务或已开启复用的 Magpie 网关，未配置或失败时按 Exa 免费检索 / 百度 / 搜狗 / DuckDuckGo / Bing 自动回退并校验结果相关性',
    requiresApiKey: false,
    supportsBaseURL: false,
    requiresModel: false,
  },
  {
    id: 'magpie',
    label: 'Magpie 网关',
    defaultBaseURL: 'http://127.0.0.1:3425',
    defaultModel: '',
    placeholderKey: '可选，本机可留空；远程网关填写 gateway-key',
    hint: '通过本机或自建 Magpie 网关的 /mcp/magpie/web-search 执行联网搜索，复用网关内已配置的搜索服务',
    requiresApiKey: false,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'exa-mcp',
    label: 'Exa 免费检索',
    defaultBaseURL: 'https://mcp.exa.ai/mcp',
    defaultModel: '',
    placeholderKey: '可选，匿名免费额度耗尽时可填 Exa API Key',
    hint: 'Exa 官方公开免密钥 MCP 语义检索（同 OpenCode / omp 方案），直接返回正文高亮摘要，无网页反爬冲突',
    requiresApiKey: false,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'baidu',
    label: '百度网页',
    defaultBaseURL: 'https://www.baidu.com',
    defaultModel: '',
    placeholderKey: '',
    hint: '免 API Key 中文及通用网页检索，直连稳定且返回真实目标链接',
    requiresApiKey: false,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'sogou',
    label: '搜狗网页',
    defaultBaseURL: 'https://www.sogou.com',
    defaultModel: '',
    placeholderKey: '',
    hint: '免 API Key 网页检索，适合中文资讯与百科资料查询',
    requiresApiKey: false,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    defaultBaseURL: 'https://html.duckduckgo.com',
    defaultModel: '',
    placeholderKey: '',
    hint: '免 API Key 隐私网页搜索，支持填写自建反代地址',
    requiresApiKey: false,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'bing',
    label: 'Bing 网页',
    defaultBaseURL: 'https://www.bing.com',
    defaultModel: '',
    placeholderKey: '',
    hint: '免 API Key 网页检索，国内外网络均可直连',
    requiresApiKey: false,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'searxng',
    label: 'SearXNG',
    defaultBaseURL: 'http://127.0.0.1:8080',
    defaultModel: '',
    placeholderKey: '可选，如实例开启了鉴权令牌可在此填写',
    hint: '连接本地或自建 SearXNG 实例（JSON 接口），免商业密钥',
    requiresApiKey: false,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'tavily',
    label: 'Tavily',
    defaultBaseURL: 'https://api.tavily.com',
    defaultModel: '',
    placeholderKey: 'tvly-xxxxxxxxxxxxxxxx',
    hint: '面向 AI Agent 的联网搜索接口，返回摘要与来源链接',
    requiresApiKey: true,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'brave',
    label: 'Brave Search',
    defaultBaseURL: 'https://api.search.brave.com/res/v1',
    defaultModel: '',
    placeholderKey: 'BSAxxxxxxxxxxxxxxxx',
    hint: 'Brave 独立网页搜索索引，适合新闻、文档与资讯检索',
    requiresApiKey: true,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'exa',
    label: 'Exa',
    defaultBaseURL: 'https://api.exa.ai',
    defaultModel: '',
    placeholderKey: 'exa-xxxxxxxxxxxxxxxx',
    hint: 'Exa 神经语义搜索引擎，适合深度资料与技术检索',
    requiresApiKey: true,
    supportsBaseURL: true,
    requiresModel: false,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultBaseURL: 'https://api.deepseek.com/anthropic/v1',
    defaultModel: 'deepseek-chat',
    placeholderKey: 'sk-xxxxxxxxxxxxxxxx',
    hint: '使用 DeepSeek 官方内置联网检索工具',
    requiresApiKey: true,
    supportsBaseURL: true,
    requiresModel: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    placeholderKey: 'sk-ant-xxxxxxxxxxxx',
    hint: '使用 Claude 原生 web_search 工具进行联网检索',
    requiresApiKey: true,
    supportsBaseURL: true,
    requiresModel: true,
  },
]

export interface ProviderSettingsView {
  readonly configured: boolean
  readonly source: 'file' | 'env' | 'none'
  readonly activeProfileId?: string
  readonly activePreset: ProviderPresetId
  readonly providerLabel: string
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly hasApiKey: boolean
  readonly apiKeyMasked: string
  readonly reuseForSearch: boolean
  readonly reuseForVision: boolean
  readonly updatedAt?: number
  readonly profiles?: readonly ProviderProfileView[]
  readonly presets: readonly ProviderPreset[]
  readonly webSearch?: WebSearchSettingsView
}

export interface ProviderSettingsUpdateInput {
  readonly profileId?: string
  readonly name?: string
  readonly activePreset?: ProviderPresetId
  readonly protocol?: ProviderProtocol
  readonly baseURL?: string
  readonly model?: string
  readonly models?: readonly string[]
  readonly apiKey?: string
  readonly clearApiKey?: boolean
  readonly resetToEnv?: boolean
  readonly reuseForSearch?: boolean
  readonly reuseForVision?: boolean
  readonly activate?: boolean
  readonly activateProfileId?: string
  readonly deleteProfileId?: string
  readonly webSearch?: WebSearchSettingsUpdateInput
}

export interface ProviderTestInput {
  readonly profileId?: string
  readonly activePreset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly apiKey?: string
}

export interface ProviderTestResult {
  readonly ok: boolean
  readonly status?: number
  readonly latencyMs: number
  readonly model: string
  readonly message: string
}

export interface ProviderModelsInput {
  readonly profileId?: string
  readonly activePreset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly apiKey?: string
}

export interface RemoteModelItem {
  readonly id: string
  readonly label?: string
  readonly ownedBy?: string
}

export interface ProviderModelsResult {
  readonly ok: boolean
  readonly status?: number
  readonly latencyMs: number
  readonly models: readonly RemoteModelItem[]
  readonly message: string
}

export interface RuntimeDescriptor {
  readonly runtimeProvider?: ReturnType<typeof createOpenAICompatibleProvider>
  readonly runtimeLabel: string
  readonly model?: string
  readonly baseURL?: string
  readonly contextWindow?: number
  readonly outputTokens?: number
}

export const FALLBACK_PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    shortLabel: 'OpenAI',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    quickModels: ['gpt-4.1', 'gpt-4o-mini', 'o4-mini', 'o3'],
    requiresApiKey: true,
    placeholderKey: 'sk-proj-xxxxxxxxxxxx',
    docHint: 'OpenAI 官方服务',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    shortLabel: 'Anthropic',
    protocol: 'anthropic',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    quickModels: [
      'claude-sonnet-4-20250514',
      'claude-3-7-sonnet-latest',
      'claude-3-5-haiku-latest',
    ],
    requiresApiKey: true,
    placeholderKey: 'sk-ant-xxxxxxxxxxxx',
    docHint: 'Anthropic Claude 官方服务',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    shortLabel: 'DeepSeek',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    quickModels: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner'],
    requiresApiKey: true,
    placeholderKey: 'sk-xxxxxxxxxxxxxxxx',
    docHint: 'DeepSeek 官方服务',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    shortLabel: 'Gemini',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-pro',
    quickModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    requiresApiKey: true,
    placeholderKey: 'AIzaSyxxxxxxxxxxxxxx',
    docHint: 'Google Gemini 服务',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    shortLabel: 'OpenRouter',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4.1',
    quickModels: ['openai/gpt-4.1', 'anthropic/claude-sonnet-4', 'deepseek/deepseek-chat-v3-0324'],
    requiresApiKey: true,
    placeholderKey: 'sk-or-v1-xxxxxxxxxxxx',
    docHint: 'OpenRouter 多模型聚合服务',
  },
  {
    id: 'ollama',
    label: 'Ollama',
    shortLabel: 'Ollama',
    protocol: 'openai-compatible',
    defaultBaseURL: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    quickModels: ['qwen2.5:14b', 'deepseek-r1:14b', 'llama3.3:latest'],
    requiresApiKey: false,
    placeholderKey: '本地运行无需填写 API Key',
    docHint: '本地 Ollama 服务，无需密钥',
  },
  {
    id: 'custom-openai',
    label: '自定义服务',
    shortLabel: '自定义',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    quickModels: [],
    requiresApiKey: true,
    placeholderKey: 'sk-xxxxxxxxxxxxxxxx',
    docHint: '使用自定义接口地址与模型',
  },
  {
    id: 'custom-anthropic',
    label: '自定义服务',
    shortLabel: '自定义',
    protocol: 'anthropic',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    quickModels: [],
    requiresApiKey: true,
    placeholderKey: 'sk-ant-xxxxxxxxxxxx',
    docHint: '使用自定义接口地址与模型',
  },
]

async function extractErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const parsed = (await response.json()) as { error?: string; message?: string }
    if (typeof parsed.error === 'string' && parsed.error.trim() !== '') return parsed.error.trim()
    if (typeof parsed.message === 'string' && parsed.message.trim() !== '') {
      return parsed.message.trim()
    }
  } catch {
    // 忽略非 JSON 错误体
  }
  return `${fallback}（HTTP ${response.status}）`
}

export async function fetchProviderSettings(
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderSettingsView | null> {
  try {
    const response = await fetchImpl('/api/settings/providers', {
      method: 'GET',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json()) as Partial<ProviderSettingsView>
    if (
      !data ||
      typeof data !== 'object' ||
      typeof data.configured !== 'boolean' ||
      typeof data.protocol !== 'string'
    ) {
      return null
    }
    return data as ProviderSettingsView
  } catch {
    return null
  }
}

export async function saveProviderSettings(
  input: ProviderSettingsUpdateInput,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderSettingsView> {
  const response = await fetchImpl('/api/settings/providers', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response, '保存供应商配置失败'))
  }
  return (await response.json()) as ProviderSettingsView
}

export async function resetProviderSettings(
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderSettingsView> {
  const response = await fetchImpl('/api/settings/providers', {
    method: 'DELETE',
    headers: { accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response, '清除本地配置失败'))
  }
  return (await response.json()) as ProviderSettingsView
}

export async function testProviderConnection(
  input: ProviderTestInput,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderTestResult> {
  const response = await fetchImpl('/api/settings/providers/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response, '连通性检测失败'))
  }
  return (await response.json()) as ProviderTestResult
}

export async function fetchProviderModels(
  input: ProviderModelsInput,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderModelsResult> {
  const response = await fetchImpl('/api/settings/providers/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response, '获取模型列表失败'))
  }
  return (await response.json()) as ProviderModelsResult
}

export async function activateProviderProfile(
  profileId: string,
  model?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderSettingsView> {
  return saveProviderSettings(
    {
      activateProfileId: profileId,
      ...(model !== undefined && model.trim() !== '' ? { model: model.trim() } : {}),
    },
    fetchImpl,
  )
}

export async function deleteProviderProfile(
  profileId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderSettingsView> {
  return saveProviderSettings({ deleteProfileId: profileId }, fetchImpl)
}

export async function saveWebSearchSettings(
  input: WebSearchSettingsUpdateInput,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderSettingsView> {
  return saveProviderSettings({ webSearch: input }, fetchImpl)
}

export async function testWebSearchConnection(
  input: WebSearchTestInput,
  fetchImpl: typeof fetch = fetch,
): Promise<WebSearchTestResult> {
  const response = await fetchImpl('/api/settings/providers/search-test', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response, '联网搜索测试失败'))
  }
  return (await response.json()) as WebSearchTestResult
}

/**
 * 将服务端返回的脱敏配置热装配为前端 RuntimeDescriptor：
 * - 已配置真实供应商时直接走同源 `/api/openai` 或 `/api/anthropic` 代理；
 * - 未配置时回退至传入的环境变量默认描述（无 env 时为 Mock）。
 */
export function buildRuntimeFromServerSettings(
  settings: ProviderSettingsView,
  envFallback: RuntimeDescriptor,
  imageSupport: boolean,
): RuntimeDescriptor {
  if (!settings.configured) {
    return { runtimeLabel: 'Mock' }
  }

  const baseURL = settings.protocol === 'anthropic' ? '/api/anthropic' : '/api/openai'
  const runtimeProvider =
    settings.protocol === 'anthropic'
      ? createAnthropicProvider({ baseURL, imageSupport })
      : createOpenAICompatibleProvider({ baseURL, imageSupport })

  return {
    runtimeProvider,
    runtimeLabel: settings.providerLabel,
    model: settings.model,
    baseURL,
    ...(envFallback.contextWindow !== undefined
      ? { contextWindow: envFallback.contextWindow }
      : {}),
    ...(envFallback.outputTokens !== undefined ? { outputTokens: envFallback.outputTokens } : {}),
  }
}
