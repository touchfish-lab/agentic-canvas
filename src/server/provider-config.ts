/**
 * 服务端供应商与 API Key 动态配置中心（参考 DeepSeek Harness 设置体验）：
 * - 应用内保存的配置以原子写入 + 0600 权限落盘至 `.data/provider-config.json`（已纳入 .gitignore）；
 * - 优先于 `.env` 生效，清除本地密钥后自动回退 `.env`；
 * - GET 接口只返回脱敏状态，永不下发明文 API Key；
 * - PUT / DELETE 默认仅允许本机 loopback 请求，防止局域网/远端篡改服务端密钥；
 * - 独立 Node 服务端与 Vite 开发/预览代理共享同一 Store，保存即热生效，无需重启进程。
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { EmbeddingsProxyOptions } from './embeddings.js'
import type { ProviderProxyOptions } from './provider-proxy.js'
import type { VisionOptions } from './vision.js'
import type { WebSearchOptions } from './web-search.js'

export type ProviderProtocol = 'openai-compatible' | 'anthropic'

export type ProviderPresetId =
  | 'deepseek'
  | 'openai'
  | 'anthropic'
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

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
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
    docHint: '支持 DeepSeek V3 对话与 R1 深度推理，兼容联网搜索',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    shortLabel: 'OpenAI',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    quickModels: ['gpt-4o-mini', 'gpt-4.1', 'o4-mini'],
    requiresApiKey: true,
    placeholderKey: 'sk-proj-xxxxxxxxxxxx',
    docHint: '原生支持多模态图片理解与结构化工具调用',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    shortLabel: 'Anthropic',
    protocol: 'anthropic',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    quickModels: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest'],
    requiresApiKey: true,
    placeholderKey: 'sk-ant-xxxxxxxxxxxx',
    docHint: 'Anthropic Messages 协议，擅长复杂结构与长上下文',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    shortLabel: 'OpenRouter',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat-v3-0324',
    quickModels: [
      'deepseek/deepseek-chat-v3-0324',
      'openai/gpt-4o-mini',
      'anthropic/claude-sonnet-4',
    ],
    requiresApiKey: true,
    placeholderKey: 'sk-or-v1-xxxxxxxxxxxx',
    docHint: '聚合多厂商模型的统一 OpenAI 兼容网关',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    shortLabel: 'Ollama',
    protocol: 'openai-compatible',
    defaultBaseURL: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    quickModels: ['qwen2.5:14b', 'deepseek-r1:14b', 'llama3.3:latest'],
    requiresApiKey: false,
    placeholderKey: '本地 Ollama 通常无需填写 API Key',
    docHint: '完全离线运行本地大模型，无需云端 API Key',
  },
  {
    id: 'custom-openai',
    label: '自定义 OpenAI',
    shortLabel: 'OpenAI 兼容',
    protocol: 'openai-compatible',
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    quickModels: ['deepseek-chat', 'gpt-4o-mini', 'qwen-plus'],
    requiresApiKey: true,
    placeholderKey: 'sk-xxxxxxxxxxxxxxxx',
    docHint: '任意兼容 OpenAI Chat Completions 的中转站或私有部署',
  },
  {
    id: 'custom-anthropic',
    label: '自定义 Anthropic',
    shortLabel: 'Anthropic 兼容',
    protocol: 'anthropic',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    quickModels: ['claude-sonnet-4-20250514'],
    requiresApiKey: true,
    placeholderKey: 'sk-ant-xxxxxxxxxxxx',
    docHint: '任意兼容 Anthropic Messages 接口的代理网关',
  },
]

export interface StoredProviderConfig {
  readonly version: 1
  readonly activePreset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly apiKey: string
  readonly reuseForSearch: boolean
  readonly reuseForVision: boolean
  readonly updatedAt: number
}

export interface ProviderSettingsPublicView {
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

export interface ProviderSettingsUpdatePayload {
  readonly activePreset?: string
  readonly protocol?: string
  readonly baseURL?: string
  readonly model?: string
  readonly apiKey?: string
  readonly clearApiKey?: boolean
  readonly resetToEnv?: boolean
  readonly reuseForSearch?: boolean
  readonly reuseForVision?: boolean
}

export interface ProviderTestPayload {
  readonly activePreset?: string
  readonly protocol?: string
  readonly baseURL?: string
  readonly model?: string
  readonly apiKey?: string
}

export interface ProviderTestResult {
  readonly ok: boolean
  readonly status?: number
  readonly latencyMs: number
  readonly model: string
  readonly message: string
}

export interface ProviderConfigStoreOptions {
  readonly configPath?: string
  readonly fetchImpl?: typeof fetch
  readonly testTimeoutMs?: number
}

export interface ProviderRequestContext {
  readonly remoteAddress?: string | undefined
  /** 仅用于单测直调处理器场景显式绕过 socket 地址校验 */
  readonly allowWriteOverride?: boolean
}

export interface ProviderConfigStore {
  getPublicView(): ProviderSettingsPublicView
  update(payload: ProviderSettingsUpdatePayload): ProviderSettingsPublicView
  resetToEnv(): ProviderSettingsPublicView
  testConnection(payload?: ProviderTestPayload): Promise<ProviderTestResult>
  getProxyOptions(): ProviderProxyOptions
  getWebSearchOptions(): WebSearchOptions
  getVisionOptions(): VisionOptions
  getEmbeddingsOptions(): EmbeddingsProxyOptions
  isWriteAllowed(context?: ProviderRequestContext): boolean
}

interface EffectiveProviderConfig {
  readonly source: 'file' | 'env' | 'none'
  readonly configured: boolean
  readonly activePreset: ProviderPresetId
  readonly providerLabel: string
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly apiKey: string
  readonly reuseForSearch: boolean
  readonly reuseForVision: boolean
  readonly updatedAt?: number
}

const DEFAULT_CONFIG_REL_PATH = '.data/provider-config.json'
const DEFAULT_TEST_TIMEOUT_MS = 10_000

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

export function findProviderPreset(id: string | undefined): ProviderPreset | undefined {
  if (!id) return undefined
  return PROVIDER_PRESETS.find((item) => item.id === id)
}

export function isProviderPresetId(value: unknown): value is ProviderPresetId {
  return typeof value === 'string' && PROVIDER_PRESETS.some((item) => item.id === value)
}

export function isProviderProtocol(value: unknown): value is ProviderProtocol {
  return value === 'openai-compatible' || value === 'anthropic'
}

/** 密钥脱敏：只展示前后少量字符，永不暴露完整明文 */
export function maskApiKey(key: string): string {
  const trimmed = key.trim()
  if (trimmed === '') return ''
  if (trimmed.length <= 8) {
    return `***${trimmed.slice(-2)}`
  }
  return `${trimmed.slice(0, 4)}***${trimmed.slice(-4)}`
}

/** 校验并规范化 Base URL（只允许 http/https，移除末尾斜杠） */
export function normalizeBaseURL(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') {
    throw new Error('Base URL 不能为空')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Base URL 格式不正确，请填写完整的 http(s):// 地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL 仅支持 http:// 或 https:// 协议')
  }
  return trimmed.replace(/\/+$/, '')
}

/** 判断请求来源是否属于本机回环地址 */
export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false
  const normalized = address.trim().toLowerCase()
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1' ||
    normalized === 'localhost'
  )
}

function inferPresetFromEnv(protocol: ProviderProtocol, baseURL: string): ProviderPresetId {
  const lower = baseURL.toLowerCase()
  if (protocol === 'anthropic') {
    return lower.includes('api.anthropic.com') ? 'anthropic' : 'custom-anthropic'
  }
  if (lower.includes('deepseek.com')) return 'deepseek'
  if (lower.includes('openrouter.ai')) return 'openrouter'
  if (lower.includes(':11434') || lower.includes('ollama')) return 'ollama'
  if (lower.includes('api.openai.com')) return 'openai'
  return 'custom-openai'
}

function readStoredConfigFile(configPath: string): StoredProviderConfig | null {
  if (!existsSync(configPath)) return null
  try {
    const raw = readFileSync(configPath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<StoredProviderConfig>
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !isProviderPresetId(parsed.activePreset) ||
      !isProviderProtocol(parsed.protocol) ||
      typeof parsed.baseURL !== 'string' ||
      typeof parsed.model !== 'string'
    ) {
      return null
    }
    const baseURL = normalizeBaseURL(parsed.baseURL)
    return {
      version: 1,
      activePreset: parsed.activePreset,
      protocol: parsed.protocol,
      baseURL,
      model: parsed.model.trim(),
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
      reuseForSearch: parsed.reuseForSearch !== false,
      reuseForVision: parsed.reuseForVision !== false,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    }
  } catch {
    return null
  }
}

function writeStoredConfigFile(configPath: string, config: StoredProviderConfig): void {
  const dir = dirname(configPath)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  try {
    chmodSync(tmpPath, 0o600)
  } catch {
    // Windows 等不支持 POSIX 权限位时忽略
  }
  renameSync(tmpPath, configPath)
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function extractUpstreamErrorMessage(rawText: string): string {
  const trimmed = rawText.trim()
  if (trimmed === '') return ''
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: string | { message?: string }
      message?: string
    }
    if (typeof parsed.error === 'string' && parsed.error.trim() !== '') {
      return parsed.error.trim()
    }
    if (
      typeof parsed.error === 'object' &&
      parsed.error !== null &&
      typeof parsed.error.message === 'string' &&
      parsed.error.message.trim() !== ''
    ) {
      return parsed.error.message.trim()
    }
    if (typeof parsed.message === 'string' && parsed.message.trim() !== '') {
      return parsed.message.trim()
    }
  } catch {
    // 非 JSON 文本直接截取摘要
  }
  return trimmed.slice(0, 160)
}

function diagnoseHttpError(status: number, detail: string): string {
  const suffix = detail === '' ? '' : `（${detail}）`
  if (status === 401 || status === 403) {
    return `API Key 无效或无权访问该接口${suffix}`
  }
  if (status === 402) {
    return `账户余额不足或套餐不可用${suffix}`
  }
  if (status === 404) {
    return `未找到指定模型或 Base URL 路径不正确${suffix}`
  }
  if (status === 429) {
    return `请求触发限流或配额不足${suffix}`
  }
  if (status >= 500) {
    return `上游模型服务暂时异常（HTTP ${status}）${suffix}`
  }
  return `上游返回错误（HTTP ${status}）${suffix}`
}

export function createProviderConfigStore(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: ProviderConfigStoreOptions = {},
): ProviderConfigStore {
  const configPath =
    options.configPath ??
    nonEmpty(env.AGENTIC_PROVIDER_CONFIG_PATH) ??
    resolve(process.cwd(), DEFAULT_CONFIG_REL_PATH)
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
  const testTimeoutMs = options.testTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS
  const allowRemoteWrite = env.ALLOW_REMOTE_PROVIDER_CONFIG === '1'

  let stored: StoredProviderConfig | null = readStoredConfigFile(configPath)

  const resolveFromEnv = (): EffectiveProviderConfig => {
    const envProvider = nonEmpty(env.VITE_AGENT_PROVIDER)
    const openaiKey = nonEmpty(env.OPENAI_API_KEY)
    const anthropicKey = nonEmpty(env.ANTHROPIC_API_KEY)
    const envModel = nonEmpty(env.VITE_AGENT_MODEL)

    if (envProvider === 'anthropic' || (envProvider === undefined && !openaiKey && anthropicKey)) {
      const baseURL = (nonEmpty(env.ANTHROPIC_BASE_URL) ?? 'https://api.anthropic.com/v1').replace(
        /\/+$/,
        '',
      )
      const presetId = inferPresetFromEnv('anthropic', baseURL)
      const preset = findProviderPreset(presetId)!
      return {
        source: anthropicKey ? 'env' : 'none',
        configured: Boolean(anthropicKey),
        activePreset: presetId,
        providerLabel: preset.shortLabel,
        protocol: 'anthropic',
        baseURL,
        model: envModel ?? preset.defaultModel,
        apiKey: anthropicKey ?? '',
        reuseForSearch: true,
        reuseForVision: true,
      }
    }

    if (envProvider === 'openai-compatible' || openaiKey !== undefined) {
      const baseURL = (nonEmpty(env.OPENAI_BASE_URL) ?? 'https://api.openai.com/v1').replace(
        /\/+$/,
        '',
      )
      const presetId = inferPresetFromEnv('openai-compatible', baseURL)
      const preset = findProviderPreset(presetId)!
      const configured = Boolean(openaiKey) || !preset.requiresApiKey
      return {
        source: configured ? 'env' : 'none',
        configured,
        activePreset: presetId,
        providerLabel: preset.shortLabel,
        protocol: 'openai-compatible',
        baseURL,
        model: envModel ?? preset.defaultModel,
        apiKey: openaiKey ?? '',
        reuseForSearch: true,
        reuseForVision: true,
      }
    }

    const fallbackPreset = findProviderPreset('deepseek')!
    return {
      source: 'none',
      configured: false,
      activePreset: fallbackPreset.id,
      providerLabel: fallbackPreset.shortLabel,
      protocol: fallbackPreset.protocol,
      baseURL: fallbackPreset.defaultBaseURL,
      model: fallbackPreset.defaultModel,
      apiKey: '',
      reuseForSearch: true,
      reuseForVision: true,
    }
  }

  const resolveEffective = (): EffectiveProviderConfig => {
    if (stored !== null) {
      const preset = findProviderPreset(stored.activePreset) ?? PROVIDER_PRESETS[0]!
      const configured = stored.apiKey !== '' || !preset.requiresApiKey
      return {
        source: 'file',
        configured,
        activePreset: stored.activePreset,
        providerLabel: preset.shortLabel,
        protocol: stored.protocol,
        baseURL: stored.baseURL,
        model: stored.model || preset.defaultModel,
        apiKey: stored.apiKey,
        reuseForSearch: stored.reuseForSearch,
        reuseForVision: stored.reuseForVision,
        updatedAt: stored.updatedAt,
      }
    }
    return resolveFromEnv()
  }

  const toPublicView = (effective: EffectiveProviderConfig): ProviderSettingsPublicView => ({
    configured: effective.configured,
    source: effective.source,
    activePreset: effective.activePreset,
    providerLabel: effective.providerLabel,
    protocol: effective.protocol,
    baseURL: effective.baseURL,
    model: effective.model,
    hasApiKey: effective.apiKey !== '',
    apiKeyMasked: maskApiKey(effective.apiKey),
    reuseForSearch: effective.reuseForSearch,
    reuseForVision: effective.reuseForVision,
    ...(effective.updatedAt !== undefined ? { updatedAt: effective.updatedAt } : {}),
    presets: PROVIDER_PRESETS,
  })

  const resetToEnv = (): ProviderSettingsPublicView => {
    stored = null
    if (existsSync(configPath)) {
      rmSync(configPath, { force: true })
    }
    return toPublicView(resolveEffective())
  }

  const update = (payload: ProviderSettingsUpdatePayload): ProviderSettingsPublicView => {
    if (payload.resetToEnv === true) {
      return resetToEnv()
    }

    const current = resolveEffective()
    const presetId: ProviderPresetId = isProviderPresetId(payload.activePreset)
      ? payload.activePreset
      : current.activePreset
    const preset = findProviderPreset(presetId) ?? PROVIDER_PRESETS[0]!

    const protocol: ProviderProtocol = isProviderProtocol(payload.protocol)
      ? payload.protocol
      : preset.protocol

    const rawBaseURL =
      typeof payload.baseURL === 'string' && payload.baseURL.trim() !== ''
        ? payload.baseURL
        : presetId !== current.activePreset
          ? preset.defaultBaseURL
          : current.baseURL
    const baseURL = normalizeBaseURL(rawBaseURL)

    const rawModel =
      typeof payload.model === 'string' && payload.model.trim() !== ''
        ? payload.model.trim()
        : presetId !== current.activePreset
          ? preset.defaultModel
          : current.model
    if (rawModel === '') {
      throw new Error('模型名称不能为空')
    }

    let nextApiKey: string
    if (payload.clearApiKey === true) {
      nextApiKey = ''
    } else if (typeof payload.apiKey === 'string' && payload.apiKey.trim() !== '') {
      nextApiKey = payload.apiKey.trim()
    } else {
      // 未提交新 Key 时保留当前已保存的密钥（不强制要求每次改模型重填 Key）
      nextApiKey = stored?.apiKey ?? current.apiKey
    }

    const nextConfig: StoredProviderConfig = {
      version: 1,
      activePreset: presetId,
      protocol,
      baseURL,
      model: rawModel,
      apiKey: nextApiKey,
      reuseForSearch:
        typeof payload.reuseForSearch === 'boolean'
          ? payload.reuseForSearch
          : current.reuseForSearch,
      reuseForVision:
        typeof payload.reuseForVision === 'boolean'
          ? payload.reuseForVision
          : current.reuseForVision,
      updatedAt: Date.now(),
    }

    writeStoredConfigFile(configPath, nextConfig)
    stored = nextConfig
    return toPublicView(resolveEffective())
  }

  const testConnection = async (payload: ProviderTestPayload = {}): Promise<ProviderTestResult> => {
    const current = resolveEffective()
    const presetId: ProviderPresetId = isProviderPresetId(payload.activePreset)
      ? payload.activePreset
      : current.activePreset
    const preset = findProviderPreset(presetId) ?? PROVIDER_PRESETS[0]!
    const protocol: ProviderProtocol = isProviderProtocol(payload.protocol)
      ? payload.protocol
      : preset.protocol

    let baseURL: string
    try {
      const candidateURL =
        typeof payload.baseURL === 'string' && payload.baseURL.trim() !== ''
          ? payload.baseURL
          : current.baseURL
      baseURL = normalizeBaseURL(candidateURL)
    } catch (error) {
      return {
        ok: false,
        latencyMs: 0,
        model: payload.model?.trim() || current.model,
        message: error instanceof Error ? error.message : 'Base URL 格式不正确',
      }
    }

    const model =
      typeof payload.model === 'string' && payload.model.trim() !== ''
        ? payload.model.trim()
        : current.model || preset.defaultModel

    const rawDraftKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : ''
    const resolvedKey =
      rawDraftKey !== ''
        ? rawDraftKey
        : current.apiKey !== ''
          ? current.apiKey
          : !preset.requiresApiKey
            ? 'ollama'
            : ''

    if (resolvedKey === '') {
      return {
        ok: false,
        latencyMs: 0,
        model,
        message: '请先填写 API Key 再进行连通性检测',
      }
    }

    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), testTimeoutMs)

    try {
      const targetURL =
        protocol === 'anthropic' ? `${baseURL}/messages` : `${baseURL}/chat/completions`
      const headers: Record<string, string> = {
        'content-type': 'application/json',
      }
      if (protocol === 'anthropic') {
        headers['x-api-key'] = resolvedKey
        headers['anthropic-version'] = '2023-06-01'
      } else {
        headers.authorization = `Bearer ${resolvedKey}`
      }

      const body =
        protocol === 'anthropic'
          ? JSON.stringify({
              model,
              max_tokens: 1,
              messages: [{ role: 'user', content: 'ping' }],
            })
          : JSON.stringify({
              model,
              max_tokens: 1,
              stream: false,
              messages: [{ role: 'user', content: 'ping' }],
            })

      const upstream = await fetchImpl(targetURL, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
      })
      const latencyMs = Math.max(1, Date.now() - startedAt)

      if (upstream.ok) {
        return {
          ok: true,
          status: upstream.status,
          latencyMs,
          model,
          message: `连接成功 · ${model}（${latencyMs}ms）`,
        }
      }

      const text = await upstream.text().catch(() => '')
      const detail = extractUpstreamErrorMessage(text)
      return {
        ok: false,
        status: upstream.status,
        latencyMs,
        model,
        message: diagnoseHttpError(upstream.status, detail),
      }
    } catch (error) {
      const latencyMs = Math.max(1, Date.now() - startedAt)
      if (error instanceof Error && error.name === 'AbortError') {
        return {
          ok: false,
          latencyMs,
          model,
          message: `请求超时（>${Math.round(testTimeoutMs / 1000)}s），请检查 Base URL 或网络代理`,
        }
      }
      return {
        ok: false,
        latencyMs,
        model,
        message: `无法连接到 ${baseURL}：${error instanceof Error ? error.message : String(error)}`,
      }
    } finally {
      clearTimeout(timer)
    }
  }

  const getProxyOptions = (): ProviderProxyOptions => {
    const effective = resolveEffective()
    let openaiKey = nonEmpty(env.OPENAI_API_KEY)
    let openaiBaseURL = nonEmpty(env.OPENAI_BASE_URL)
    let anthropicKey = nonEmpty(env.ANTHROPIC_API_KEY)
    let anthropicBaseURL = nonEmpty(env.ANTHROPIC_BASE_URL)

    if (effective.source === 'file') {
      const preset = findProviderPreset(effective.activePreset)
      const effectiveKey =
        effective.apiKey !== ''
          ? effective.apiKey
          : preset && !preset.requiresApiKey
            ? 'ollama'
            : undefined
      if (effective.protocol === 'openai-compatible') {
        openaiKey = effectiveKey
        openaiBaseURL = effective.baseURL
      } else {
        anthropicKey = effectiveKey
        anthropicBaseURL = effective.baseURL
      }
    }

    return {
      ...(openaiKey ? { openaiKey } : {}),
      ...(anthropicKey ? { anthropicKey } : {}),
      ...(openaiBaseURL ? { openaiBaseURL } : {}),
      ...(anthropicBaseURL ? { anthropicBaseURL } : {}),
    }
  }

  const getWebSearchOptions = (): WebSearchOptions => {
    const effective = resolveEffective()
    const envKey = nonEmpty(env.OPENAI_API_KEY)
    const apiKey =
      effective.source === 'file' && effective.reuseForSearch && effective.apiKey !== ''
        ? effective.apiKey
        : envKey
    const baseURL = nonEmpty(env.WEB_SEARCH_BASE_URL)
    const model = nonEmpty(env.WEB_SEARCH_MODEL)
    return {
      ...(apiKey ? { apiKey } : {}),
      ...(baseURL ? { baseURL } : {}),
      ...(model ? { model } : {}),
    }
  }

  const getVisionOptions = (): VisionOptions => {
    const effective = resolveEffective()
    const canReuse =
      effective.source === 'file' &&
      effective.reuseForVision &&
      effective.protocol === 'openai-compatible' &&
      effective.configured

    const envVisionKey = nonEmpty(env.VISION_API_KEY)
    const envVisionBase = nonEmpty(env.VISION_BASE_URL)
    const envVisionModel = nonEmpty(env.VISION_MODEL)
    const fallbackKey = effective.apiKey || 'ollama'

    const apiKey = envVisionKey ?? (canReuse ? fallbackKey : nonEmpty(env.OPENAI_API_KEY))
    const baseURL = envVisionBase ?? (canReuse ? effective.baseURL : nonEmpty(env.OPENAI_BASE_URL))
    const model = envVisionModel ?? (canReuse ? effective.model : nonEmpty(env.VITE_AGENT_MODEL))

    return {
      ...(apiKey ? { apiKey } : {}),
      ...(baseURL ? { baseURL } : {}),
      ...(model ? { model } : {}),
    }
  }

  const getEmbeddingsOptions = (): EmbeddingsProxyOptions => {
    const effective = resolveEffective()
    const canReuse =
      effective.source === 'file' &&
      effective.protocol === 'openai-compatible' &&
      effective.configured

    const envEmbKey = nonEmpty(env.EMBEDDING_API_KEY)
    const envEmbBase = nonEmpty(env.EMBEDDING_BASE_URL)
    const envEmbModel = nonEmpty(env.EMBEDDING_MODEL)
    const fallbackKey = effective.apiKey || 'ollama'

    const apiKey = envEmbKey ?? (canReuse ? fallbackKey : nonEmpty(env.OPENAI_API_KEY))
    const baseURL = envEmbBase ?? (canReuse ? effective.baseURL : nonEmpty(env.OPENAI_BASE_URL))

    return {
      ...(apiKey ? { apiKey } : {}),
      ...(baseURL ? { baseURL } : {}),
      ...(envEmbModel ? { model: envEmbModel } : {}),
    }
  }

  const isWriteAllowed = (context?: ProviderRequestContext): boolean => {
    if (allowRemoteWrite || context?.allowWriteOverride === true) return true
    return isLoopbackAddress(context?.remoteAddress)
  }

  return {
    getPublicView: () => toPublicView(resolveEffective()),
    update,
    resetToEnv,
    testConnection,
    getProxyOptions,
    getWebSearchOptions,
    getVisionOptions,
    getEmbeddingsOptions,
    isWriteAllowed,
  }
}

/** 处理 GET / PUT / DELETE `/api/settings/providers` */
export async function handleProviderSettings(
  request: Request,
  store: ProviderConfigStore,
  context?: ProviderRequestContext,
): Promise<Response> {
  const method = request.method.toUpperCase()
  if (method === 'GET') {
    return jsonResponse(200, store.getPublicView())
  }

  if (method === 'PUT' || method === 'DELETE') {
    if (!store.isWriteAllowed(context)) {
      return jsonResponse(403, {
        error: '出于安全限制，仅允许在本机（localhost / 127.0.0.1）修改模型供应商与 API Key 配置',
      })
    }

    if (method === 'DELETE') {
      return jsonResponse(200, store.resetToEnv())
    }

    let body: ProviderSettingsUpdatePayload
    try {
      const parsed = (await request.json()) as unknown
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return jsonResponse(400, { error: '请求体必须为 JSON 对象' })
      }
      body = parsed as ProviderSettingsUpdatePayload
    } catch {
      return jsonResponse(400, { error: '无效的 JSON 请求体' })
    }

    try {
      const next = store.update(body)
      return jsonResponse(200, next)
    } catch (error) {
      return jsonResponse(400, {
        error: error instanceof Error ? error.message : '保存供应商配置失败',
      })
    }
  }

  return jsonResponse(405, { error: 'method not allowed' })
}

/** 处理 POST `/api/settings/providers/test` */
export async function handleProviderTest(
  request: Request,
  store: ProviderConfigStore,
  context?: ProviderRequestContext,
): Promise<Response> {
  if (request.method.toUpperCase() !== 'POST') {
    return jsonResponse(405, { error: 'method not allowed' })
  }
  if (!store.isWriteAllowed(context)) {
    return jsonResponse(403, {
      error: '出于安全限制，仅允许在本机（localhost / 127.0.0.1）发起供应商连通性测试',
    })
  }

  let body: ProviderTestPayload = {}
  const rawText = await request.text().catch(() => '')
  if (rawText.trim() !== '') {
    try {
      const parsed = JSON.parse(rawText) as unknown
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return jsonResponse(400, { error: '请求体必须为 JSON 对象' })
      }
      body = parsed as ProviderTestPayload
    } catch {
      return jsonResponse(400, { error: '无效的 JSON 请求体' })
    }
  }

  const result = await store.testConnection(body)
  return jsonResponse(200, result)
}
