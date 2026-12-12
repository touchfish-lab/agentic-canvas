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
  | 'qwen'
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

export interface ProviderSettingsView {
  readonly configured: boolean
  readonly source: 'file' | 'env' | 'none'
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
  readonly presets: readonly ProviderPreset[]
}

export interface ProviderSettingsUpdateInput {
  readonly activePreset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly apiKey?: string
  readonly clearApiKey?: boolean
  readonly resetToEnv?: boolean
  readonly reuseForSearch: boolean
  readonly reuseForVision: boolean
}

export interface ProviderTestInput {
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
    docHint: 'OpenAI 官方接口，支持多模态图片理解与工具调用',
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
    docHint: 'Anthropic Claude 官方接口，擅长复杂结构与长上下文',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    shortLabel: 'DeepSeek',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    quickModels: ['deepseek-chat', 'deepseek-reasoner'],
    requiresApiKey: true,
    placeholderKey: 'sk-xxxxxxxxxxxxxxxx',
    docHint: 'DeepSeek 官方接口，支持 V3 对话与 R1 深度思考',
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
    docHint: 'Google Gemini 接口，支持长上下文与多模态理解',
  },
  {
    id: 'qwen',
    label: '通义千问',
    shortLabel: '通义千问',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    quickModels: ['qwen-plus', 'qwen-max', 'qwq-32b'],
    requiresApiKey: true,
    placeholderKey: 'sk-xxxxxxxxxxxxxxxx',
    docHint: '阿里云百炼通义千问模型服务',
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
    docHint: '一个密钥聚合多家主流大模型服务',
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
    docHint: '本地离线运行开源大模型，无需云端 API Key',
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
    docHint: '连接第三方模型服务或私有部署端点',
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
    docHint: '连接第三方模型服务或私有部署端点',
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
