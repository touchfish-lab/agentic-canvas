/**
 * 服务端供应商与 API Key 动态配置中心（参考 DeepSeek Harness 设置体验）：
 * - 应用内保存的配置以原子写入 + 0600 权限落盘至 `.data/provider-config.json`（已纳入 .gitignore）；
 * - 优先于 `.env` 生效，清除本地密钥后自动回退 `.env`；
 * - GET 接口只返回脱敏状态，永不下发明文 API Key；
 * - PUT / DELETE 默认仅允许本机 loopback 请求，防止局域网/远端篡改服务端密钥；
 * - 独立 Node 服务端与 Vite 开发/预览代理共享同一 Store，保存即热生效，无需重启进程。
 */

import { randomBytes } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { isIP } from 'node:net'
import { dirname, resolve } from 'node:path'
import type { EmbeddingsProxyOptions } from './embeddings.js'
import type { ProviderProxyOptions } from './provider-proxy.js'
import type { VisionOptions } from './vision.js'
import {
  executeWebSearchQuery,
  isKeylessSearchEngine,
  type WebSearchEngine,
  type WebSearchOptions,
} from './web-search.js'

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

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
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

export interface StoredProviderProfile {
  readonly id: string
  readonly name: string
  readonly preset: ProviderPresetId
  readonly protocol: ProviderProtocol
  readonly baseURL: string
  readonly model: string
  readonly models: readonly string[]
  readonly apiKey: string
  readonly reuseForSearch: boolean
  readonly reuseForVision: boolean
  readonly updatedAt: number
}

export const WEB_SEARCH_ENGINES: readonly WebSearchEngine[] = [
  'auto',
  'magpie',
  'exa-mcp',
  'baidu',
  'sogou',
  'duckduckgo',
  'bing',
  'searxng',
  'tavily',
  'brave',
  'exa',
  'deepseek',
  'anthropic',
]

const DEFAULT_WEB_SEARCH_BASE_URLS: Readonly<Record<WebSearchEngine, string>> = {
  auto: '',
  magpie: 'http://127.0.0.1:3425',
  'exa-mcp': 'https://mcp.exa.ai/mcp',
  baidu: 'https://www.baidu.com',
  sogou: 'https://www.sogou.com',
  duckduckgo: 'https://html.duckduckgo.com',
  bing: 'https://www.bing.com',
  searxng: 'http://127.0.0.1:8080',
  tavily: 'https://api.tavily.com',
  brave: 'https://api.search.brave.com/res/v1',
  exa: 'https://api.exa.ai',
  deepseek: 'https://api.deepseek.com/anthropic/v1',
  anthropic: 'https://api.anthropic.com/v1',
}

const DEFAULT_WEB_SEARCH_MODELS: Readonly<Record<WebSearchEngine, string>> = {
  auto: '',
  magpie: '',
  'exa-mcp': '',
  baidu: '',
  sogou: '',
  duckduckgo: '',
  bing: '',
  searxng: '',
  tavily: '',
  brave: '',
  exa: '',
  deepseek: 'deepseek-chat',
  anthropic: 'claude-sonnet-4-20250514',
}

const WEB_SEARCH_ENGINE_LABELS: Readonly<Record<string, string>> = {
  auto: '自动',
  magpie: 'Magpie 网关',
  'exa-mcp': 'Exa 免费检索',
  baidu: '百度网页',
  sogou: '搜狗网页',
  duckduckgo: 'DuckDuckGo',
  bing: 'Bing',
  searxng: 'SearXNG',
  tavily: 'Tavily',
  brave: 'Brave',
  exa: 'Exa',
  deepseek: 'DeepSeek',
  anthropic: 'Anthropic',
}

const WEB_SEARCH_TEST_QUERY = 'OpenAI API documentation'

export function isWebSearchEngine(value: unknown): value is WebSearchEngine {
  return typeof value === 'string' && (WEB_SEARCH_ENGINES as readonly string[]).includes(value)
}

/**
 * 识别服务商地址是否指向 Magpie 网关（严格基于 URL 特征：路径含 `/mcp/magpie` 或本机默认端口 3425）。
 * 绝不因用户自定义档位名称含 "magpie" 而向任意第三方域名发送 MCP 请求或复用模型密钥。
 */
export function isLikelyMagpieProvider(baseURL: string): boolean {
  const trimmed = baseURL.trim()
  if (trimmed === '') return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (parsed.pathname.toLowerCase().includes('/mcp/magpie')) return true
    if (isLoopbackHostname(parsed.hostname) && parsed.port === '3425') return true
  } catch {
    return false
  }
  return false
}

function isCustomProviderPreset(preset: ProviderPresetId): boolean {
  return preset === 'custom-openai' || preset === 'custom-anthropic'
}

function normalizeMagpieDisplayBaseURL(baseURL: string): string {
  const trimmed = baseURL.trim()
  if (trimmed === '') return DEFAULT_WEB_SEARCH_BASE_URLS.magpie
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

export interface StoredWebSearchConfig {
  readonly enabled: boolean
  readonly engine: WebSearchEngine
  readonly apiKey: string
  readonly baseURL?: string
  readonly model?: string
  readonly updatedAt: number
}

export interface WebSearchSettingsPublicView {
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

export interface WebSearchUpdatePayload {
  readonly enabled?: boolean
  readonly engine?: string
  readonly apiKey?: string
  readonly clearApiKey?: boolean
  readonly baseURL?: string
  readonly model?: string
}

export interface WebSearchTestPayload {
  readonly engine?: string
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

export interface StoredProviderConfigV2 {
  readonly version: 2
  readonly activeProfileId: string
  readonly profiles: readonly StoredProviderProfile[]
  readonly webSearch?: StoredWebSearchConfig
}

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

export interface ProviderProfilePublicView {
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

export interface ProviderSettingsPublicView {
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
  readonly profiles: readonly ProviderProfilePublicView[]
  readonly presets: readonly ProviderPreset[]
  readonly webSearch: WebSearchSettingsPublicView
}

export interface ProviderSettingsUpdatePayload {
  readonly profileId?: string
  readonly name?: string
  readonly activePreset?: string
  readonly protocol?: string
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
  readonly webSearch?: WebSearchUpdatePayload
}

export interface ProviderTestPayload {
  readonly profileId?: string
  readonly activePreset?: string
  readonly protocol?: string
  readonly baseURL?: string
  readonly model?: string
  readonly apiKey?: string
}

export interface ProviderModelsPayload {
  readonly profileId?: string
  readonly activePreset?: string
  readonly protocol?: string
  readonly baseURL?: string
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
  /** 为 true 时忽略本地磁盘已有 `.data/provider-config.json`（用于单测/无头评测隔离） */
  readonly ignoreStoredProviderConfig?: boolean
  /** 可选 DNS 解析注入（用于 SSRF 单测确定性校验） */
  readonly lookupImpl?: (hostname: string) => Promise<readonly string[]>
}

export interface ProviderRequestContext {
  readonly remoteAddress?: string | undefined
  readonly headers?: Headers | Readonly<Record<string, string | string[] | undefined>> | undefined
  /** 仅用于单测直调处理器场景显式绕过 socket/header 校验 */
  readonly allowWriteOverride?: boolean
}

/** 用户参数校验错误（由 HTTP 处理器映射为 400，与 500 服务端 I/O 错误区分） */
export class ProviderConfigValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProviderConfigValidationError'
  }
}

export interface ProviderConfigStore {
  getPublicView(): ProviderSettingsPublicView
  update(payload: ProviderSettingsUpdatePayload): ProviderSettingsPublicView
  resetToEnv(): ProviderSettingsPublicView
  testConnection(payload?: ProviderTestPayload): Promise<ProviderTestResult>
  listModels(payload?: ProviderModelsPayload): Promise<ProviderModelsResult>
  testWebSearch(payload?: WebSearchTestPayload): Promise<WebSearchTestResult>
  getProxyOptions(): ProviderProxyOptions
  getWebSearchOptions(): WebSearchOptions
  getVisionOptions(): VisionOptions
  getEmbeddingsOptions(): EmbeddingsProxyOptions
  isWriteAllowed(context?: ProviderRequestContext): boolean
}

interface EffectiveProviderConfig {
  readonly source: 'file' | 'env' | 'none'
  readonly configured: boolean
  readonly activeProfileId?: string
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
  if (trimmed.length <= 4) {
    return '****'
  }
  if (trimmed.length <= 8) {
    return `***${trimmed.slice(-2)}`
  }
  return `${trimmed.slice(0, 4)}***${trimmed.slice(-4)}`
}

const BLOCKED_METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
  'metadata',
  'instance-data',
])

/** 判定单个 IPv4/IPv6 地址是否属于云元数据、链路本地或未指定地址（SSRF 防护） */
export function isBlockedSsrfIp(rawAddress: string): boolean {
  const normalized =
    rawAddress
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .split('%')[0] ?? ''
  if (normalized === '') return true
  if (normalized === '::' || normalized === '0:0:0:0:0:0:0:0') return true
  if (normalized === 'fd00:ec2::254') return true
  if (/^fe[89ab][0-9a-f]:/.test(normalized) || normalized.startsWith('fe80:')) return true

  // 兼容 IPv4-mapped IPv6（如 ::ffff:169.254.169.254）
  const ipv4 = normalized.startsWith('::ffff:') ? normalized.slice('::ffff:'.length) : normalized
  if (isIP(ipv4) === 4) {
    const parts = ipv4.split('.').map((segment) => Number(segment))
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true
    }
    const [a, b, c, d] = parts as [number, number, number, number]
    // 0.0.0.0/8 未指定网段
    if (a === 0) return true
    // 169.254.0.0/16 云元数据与链路本地网段
    if (a === 169 && b === 254) return true
    // 阿里云元数据 100.100.100.200
    if (a === 100 && b === 100 && c === 100 && d === 200) return true
  }
  return false
}

/** 校验并规范化 Base URL（只允许 http/https，禁止凭据/查询串/锚点及元数据 SSRF 地址） */
export function normalizeBaseURL(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') {
    throw new ProviderConfigValidationError('Base URL 不能为空')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new ProviderConfigValidationError('Base URL 格式不正确，请填写完整的 http(s):// 地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProviderConfigValidationError('Base URL 仅支持 http:// 或 https:// 协议')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new ProviderConfigValidationError('Base URL 不允许包含用户名或密码凭据')
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new ProviderConfigValidationError('Base URL 不允许包含查询参数或锚点')
  }
  const hostname = parsed.hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  if (
    hostname === '' ||
    BLOCKED_METADATA_HOSTS.has(hostname) ||
    (isIP(hostname) !== 0 && isBlockedSsrfIp(hostname))
  ) {
    throw new ProviderConfigValidationError(
      '出于安全限制，不允许使用云元数据或保留地址作为 Base URL',
    )
  }
  return trimmed.replace(/\/+$/, '')
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1'
}

function readHeaderValue(
  headers: ProviderRequestContext['headers'],
  name: string,
): string | undefined {
  if (!headers) return undefined
  if (headers instanceof Headers) {
    const val = headers.get(name)
    return val === null ? undefined : val
  }
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value.join(',')
  }
  return undefined
}

function isOriginAllowedForLoopback(origin: string, hostHeader: string | undefined): boolean {
  let parsed: URL
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  if (!isLoopbackHostname(parsed.hostname)) return false
  if (hostHeader !== undefined && hostHeader.trim() !== '') {
    let hostUrl: URL
    try {
      hostUrl = new URL(`http://${hostHeader.trim()}`)
    } catch {
      return false
    }
    if (!isLoopbackHostname(hostUrl.hostname)) return false
    const originPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
    const targetPort = hostUrl.port || '80'
    if (originPort !== targetPort) return false
  }
  return true
}

function safeOriginOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

function canReuseExistingKey(
  current: EffectiveProviderConfig,
  presetId: ProviderPresetId,
  protocol: ProviderProtocol,
  baseURL: string,
): boolean {
  if (current.apiKey === '') return false
  if (presetId !== current.activePreset || protocol !== current.protocol) return false
  const currentOrigin = safeOriginOf(current.baseURL)
  const targetOrigin = safeOriginOf(baseURL)
  return currentOrigin !== null && currentOrigin === targetOrigin
}

function scrubSecretFromText(text: string, secret: string): string {
  const trimmed = secret.trim()
  if (trimmed === '' || trimmed.length < 4) return text
  return text.split(trimmed).join('[REDACTED]')
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (response.body === null) {
    return (await response.text().catch(() => '')).slice(0, maxBytes)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  try {
    while (received < maxBytes) {
      const { done, value } = await reader.read()
      if (done || value === undefined) break
      const remain = maxBytes - received
      if (value.byteLength > remain) {
        chunks.push(value.subarray(0, remain))
        received += remain
        break
      }
      chunks.push(value)
      received += value.byteLength
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const merged = Buffer.concat(chunks)
  return merged.toString('utf8')
}

function isReasoningMaxCompletionModel(model: string): boolean {
  return /^(o[134]|gpt-5)/i.test(model.trim())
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
  if (lower.includes('generativelanguage.googleapis.com')) return 'gemini'
  if (lower.includes('openrouter.ai')) return 'openrouter'
  if (lower.includes(':11434') || lower.includes('ollama')) return 'ollama'
  if (lower.includes('api.openai.com')) return 'openai'
  return 'custom-openai'
}

function sanitizeModelsArray(values: unknown, primaryModel?: string): readonly string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (raw: unknown) => {
    if (typeof raw !== 'string') return
    const trimmed = raw.trim()
    if (trimmed === '' || seen.has(trimmed)) return
    seen.add(trimmed)
    out.push(trimmed)
  }
  if (primaryModel !== undefined) push(primaryModel)
  if (Array.isArray(values)) {
    for (const item of values) push(item)
  }
  return out
}

function defaultProfileName(presetId: ProviderPresetId, baseURL: string): string {
  const preset = findProviderPreset(presetId)
  if (presetId === 'custom-openai' || presetId === 'custom-anthropic') {
    try {
      const host = new URL(baseURL).hostname.replace(/^www\./, '')
      if (host !== '' && host !== 'api.openai.com' && host !== 'api.anthropic.com') {
        return host
      }
    } catch {
      // 忽略无效 URL
    }
  }
  return preset?.shortLabel ?? '自定义'
}

function normalizeStoredProfile(raw: unknown): StoredProviderProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const item = raw as Partial<StoredProviderProfile>
  if (
    typeof item.id !== 'string' ||
    item.id.trim() === '' ||
    !isProviderPresetId(item.preset) ||
    !isProviderProtocol(item.protocol) ||
    typeof item.baseURL !== 'string' ||
    typeof item.model !== 'string'
  ) {
    return null
  }
  const baseURL = normalizeBaseURL(item.baseURL)
  const model = item.model.trim()
  const models = sanitizeModelsArray(item.models, model)
  const name =
    typeof item.name === 'string' && item.name.trim() !== ''
      ? item.name.trim().slice(0, 48)
      : defaultProfileName(item.preset, baseURL)
  return {
    id: item.id.trim(),
    name,
    preset: item.preset,
    protocol: item.protocol,
    baseURL,
    model,
    models,
    apiKey: typeof item.apiKey === 'string' ? item.apiKey.trim() : '',
    reuseForSearch: item.reuseForSearch !== false,
    reuseForVision: item.reuseForVision !== false,
    updatedAt:
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? item.updatedAt
        : Date.now(),
  }
}

function normalizeStoredWebSearch(raw: unknown): StoredWebSearchConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const item = raw as Partial<StoredWebSearchConfig>
  if (!isWebSearchEngine(item.engine)) return undefined
  let baseURL: string | undefined
  if (typeof item.baseURL === 'string' && item.baseURL.trim() !== '') {
    try {
      baseURL = normalizeBaseURL(item.baseURL)
    } catch {
      return undefined
    }
  }
  const model =
    typeof item.model === 'string' && item.model.trim() !== '' ? item.model.trim() : undefined
  return {
    enabled: item.enabled !== false,
    engine: item.engine,
    apiKey: typeof item.apiKey === 'string' ? item.apiKey.trim() : '',
    ...(baseURL !== undefined ? { baseURL } : {}),
    ...(model !== undefined ? { model } : {}),
    updatedAt:
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? item.updatedAt
        : Date.now(),
  }
}

function readStoredConfigFile(configPath: string): StoredProviderConfigV2 | null {
  if (!existsSync(configPath)) return null
  try {
    const raw = readFileSync(configPath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<StoredProviderConfigV2> &
      Partial<StoredProviderConfig>
    if (!parsed || typeof parsed !== 'object') return null

    if (parsed.version === 2 && Array.isArray(parsed.profiles)) {
      const profiles: StoredProviderProfile[] = []
      const seenIds = new Set<string>()
      for (const entry of parsed.profiles) {
        const normalized = normalizeStoredProfile(entry)
        if (normalized !== null && !seenIds.has(normalized.id)) {
          seenIds.add(normalized.id)
          profiles.push(normalized)
        }
      }
      const webSearch = normalizeStoredWebSearch(parsed.webSearch)
      if (profiles.length === 0 && webSearch === undefined) return null
      const activeProfileId =
        typeof parsed.activeProfileId === 'string' && seenIds.has(parsed.activeProfileId)
          ? parsed.activeProfileId
          : (profiles[0]?.id ?? '')
      return {
        version: 2,
        activeProfileId,
        profiles,
        ...(webSearch !== undefined ? { webSearch } : {}),
      }
    }

    if (
      !isProviderPresetId(parsed.activePreset) ||
      !isProviderProtocol(parsed.protocol) ||
      typeof parsed.baseURL !== 'string' ||
      typeof parsed.model !== 'string'
    ) {
      return null
    }
    const baseURL = normalizeBaseURL(parsed.baseURL)
    const model = parsed.model.trim()
    const profileId = `profile-${parsed.activePreset}`
    const migrated: StoredProviderProfile = {
      id: profileId,
      name: defaultProfileName(parsed.activePreset, baseURL),
      preset: parsed.activePreset,
      protocol: parsed.protocol,
      baseURL,
      model,
      models: sanitizeModelsArray([], model),
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
      reuseForSearch: parsed.reuseForSearch !== false,
      reuseForVision: parsed.reuseForVision !== false,
      updatedAt:
        typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
          ? parsed.updatedAt
          : Date.now(),
    }
    return {
      version: 2,
      activeProfileId: profileId,
      profiles: [migrated],
    }
  } catch {
    return null
  }
}

function writeStoredConfigFile(configPath: string, config: StoredProviderConfigV2): void {
  const dir = dirname(configPath)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmpPath = `${configPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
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
  } catch (error) {
    try {
      rmSync(tmpPath, { force: true })
    } catch {
      // 清理临时文件失败时忽略，抛出原始写入异常
    }
    throw error
  }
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
  const rawEnvPath = nonEmpty(env.AGENTIC_PROVIDER_CONFIG_PATH)
  const configPath =
    options.configPath ??
    (rawEnvPath !== undefined ? resolve(process.cwd(), rawEnvPath) : undefined) ??
    resolve(process.cwd(), DEFAULT_CONFIG_REL_PATH)
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
  const shouldCheckDns = options.lookupImpl !== undefined || options.fetchImpl === undefined
  const lookupAddresses =
    options.lookupImpl ??
    (async (hostname: string) => {
      const records = await dnsLookup(hostname, { all: true })
      return records.map((entry) => entry.address)
    })
  const testTimeoutMs = options.testTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS
  const allowRemoteWrite = env.ALLOW_REMOTE_PROVIDER_CONFIG === '1'

  let stored: StoredProviderConfigV2 | null =
    options.ignoreStoredProviderConfig === true ? null : readStoredConfigFile(configPath)

  const getActiveStoredProfile = (): StoredProviderProfile | null => {
    if (stored === null || stored.profiles.length === 0) return null
    return (
      stored.profiles.find((item) => item.id === stored!.activeProfileId) ??
      stored.profiles[0] ??
      null
    )
  }

  const findStoredProfileById = (profileId: string | undefined): StoredProviderProfile | null => {
    if (stored === null || profileId === undefined || profileId.trim() === '') return null
    return stored.profiles.find((item) => item.id === profileId.trim()) ?? null
  }

  const toPublicProfile = (profile: StoredProviderProfile): ProviderProfilePublicView => ({
    id: profile.id,
    name: profile.name,
    preset: profile.preset,
    protocol: profile.protocol,
    baseURL: profile.baseURL,
    model: profile.model,
    models: profile.models,
    hasApiKey: profile.apiKey !== '',
    apiKeyMasked: maskApiKey(profile.apiKey),
    reuseForSearch: profile.reuseForSearch,
    reuseForVision: profile.reuseForVision,
    updatedAt: profile.updatedAt,
  })

  const resolveFromEnv = (): EffectiveProviderConfig => {
    const envProvider = nonEmpty(env.VITE_AGENT_PROVIDER)
    const openaiKey = nonEmpty(env.OPENAI_API_KEY)
    const anthropicKey = nonEmpty(env.ANTHROPIC_API_KEY)
    const envModel = nonEmpty(env.VITE_AGENT_MODEL)

    if (envProvider === 'mock') {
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
    const activeProfile = getActiveStoredProfile()
    if (activeProfile !== null) {
      const preset = findProviderPreset(activeProfile.preset) ?? PROVIDER_PRESETS[0]!
      const configured = activeProfile.apiKey !== '' || !preset.requiresApiKey
      return {
        source: 'file',
        configured,
        activeProfileId: activeProfile.id,
        activePreset: activeProfile.preset,
        providerLabel: activeProfile.name || preset.shortLabel,
        protocol: activeProfile.protocol,
        baseURL: activeProfile.baseURL,
        model: activeProfile.model || preset.defaultModel,
        apiKey: activeProfile.apiKey,
        reuseForSearch: activeProfile.reuseForSearch,
        reuseForVision: activeProfile.reuseForVision,
        updatedAt: activeProfile.updatedAt,
      }
    }
    return resolveFromEnv()
  }

  const toWebSearchPublicView = (
    effective: EffectiveProviderConfig,
  ): WebSearchSettingsPublicView => {
    const saved = stored?.webSearch
    if (saved !== undefined) {
      const hasApiKey = saved.apiKey !== ''
      const keyless = isKeylessSearchEngine(saved.engine)
      return {
        configured: saved.enabled && (keyless || hasApiKey),
        enabled: saved.enabled,
        source: 'file',
        engine: saved.engine,
        baseURL: saved.baseURL ?? DEFAULT_WEB_SEARCH_BASE_URLS[saved.engine],
        model: saved.model ?? DEFAULT_WEB_SEARCH_MODELS[saved.engine],
        hasApiKey,
        apiKeyMasked: maskApiKey(saved.apiKey),
        updatedAt: saved.updatedAt,
      }
    }

    const envSearchKey = nonEmpty(env.WEB_SEARCH_API_KEY)
    const envSearchBase = nonEmpty(env.WEB_SEARCH_BASE_URL)
    const envSearchModel = nonEmpty(env.WEB_SEARCH_MODEL)
    const envEngineRaw = nonEmpty(env.WEB_SEARCH_ENGINE)
    const envEngine: WebSearchEngine = isWebSearchEngine(envEngineRaw) ? envEngineRaw : 'deepseek'
    if (envSearchKey !== undefined || envSearchBase !== undefined) {
      const key = envSearchKey ?? nonEmpty(env.OPENAI_API_KEY) ?? ''
      const keyless = isKeylessSearchEngine(envEngine)
      return {
        configured: keyless || key !== '',
        enabled: keyless || key !== '',
        source: 'env',
        engine: envEngine,
        baseURL: envSearchBase ?? DEFAULT_WEB_SEARCH_BASE_URLS[envEngine],
        model: envSearchModel ?? DEFAULT_WEB_SEARCH_MODELS[envEngine],
        hasApiKey: key !== '',
        apiKeyMasked: maskApiKey(key),
      }
    }

    if (
      effective.source === 'file' &&
      effective.reuseForSearch &&
      effective.apiKey !== '' &&
      (effective.activePreset === 'deepseek' || effective.activePreset === 'anthropic')
    ) {
      const engine: WebSearchEngine =
        effective.activePreset === 'anthropic' ? 'anthropic' : 'deepseek'
      return {
        configured: true,
        enabled: true,
        source: 'provider',
        engine,
        baseURL: engine === 'anthropic' ? effective.baseURL : DEFAULT_WEB_SEARCH_BASE_URLS.deepseek,
        model:
          envSearchModel ??
          (engine === 'anthropic' ? effective.model : DEFAULT_WEB_SEARCH_MODELS.deepseek),
        hasApiKey: true,
        apiKeyMasked: maskApiKey(effective.apiKey),
      }
    }

    if (
      effective.source === 'file' &&
      effective.reuseForSearch &&
      isCustomProviderPreset(effective.activePreset) &&
      isLikelyMagpieProvider(effective.baseURL)
    ) {
      return {
        configured: true,
        enabled: true,
        source: 'provider',
        engine: 'magpie',
        baseURL: normalizeMagpieDisplayBaseURL(effective.baseURL),
        model: '',
        hasApiKey: effective.apiKey !== '',
        apiKeyMasked: maskApiKey(effective.apiKey),
      }
    }

    if (effective.source !== 'file') {
      const envOpenAIKey = nonEmpty(env.OPENAI_API_KEY)
      if (envOpenAIKey !== undefined) {
        return {
          configured: true,
          enabled: true,
          source: 'env',
          engine: 'deepseek',
          baseURL: DEFAULT_WEB_SEARCH_BASE_URLS.deepseek,
          model: envSearchModel ?? DEFAULT_WEB_SEARCH_MODELS.deepseek,
          hasApiKey: true,
          apiKeyMasked: maskApiKey(envOpenAIKey),
        }
      }
    }

    return {
      configured: true,
      enabled: true,
      source: 'builtin',
      engine: 'auto',
      baseURL: '',
      model: '',
      hasApiKey: false,
      apiKeyMasked: '',
    }
  }

  const toPublicView = (effective: EffectiveProviderConfig): ProviderSettingsPublicView => ({
    configured: effective.configured,
    source: effective.source,
    ...(effective.activeProfileId !== undefined
      ? { activeProfileId: effective.activeProfileId }
      : {}),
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
    profiles: stored !== null ? stored.profiles.map(toPublicProfile) : [],
    presets: PROVIDER_PRESETS,
    webSearch: toWebSearchPublicView(effective),
  })

  const resetToEnv = (): ProviderSettingsPublicView => {
    if (existsSync(configPath)) {
      rmSync(configPath, { force: true })
    }
    stored = null
    return toPublicView(resolveEffective())
  }

  const update = (payload: ProviderSettingsUpdatePayload): ProviderSettingsPublicView => {
    if (payload.resetToEnv === true) {
      return resetToEnv()
    }

    if (payload.webSearch !== undefined) {
      const ws = payload.webSearch
      const existing = stored?.webSearch
      if (ws.engine !== undefined && !isWebSearchEngine(ws.engine)) {
        throw new ProviderConfigValidationError(`不支持的搜索引擎：${ws.engine}`)
      }
      const engine: WebSearchEngine = ws.engine ?? existing?.engine ?? 'auto'
      const keyless = isKeylessSearchEngine(engine)
      let nextBaseURL: string | undefined
      if (engine === 'auto') {
        nextBaseURL = undefined
      } else if (ws.baseURL !== undefined) {
        const trimmedBase = ws.baseURL.trim()
        nextBaseURL = trimmedBase === '' ? undefined : normalizeBaseURL(trimmedBase)
      } else if (existing !== undefined && existing.engine === engine) {
        nextBaseURL = existing.baseURL
      }
      const effectiveTargetURL = nextBaseURL ?? DEFAULT_WEB_SEARCH_BASE_URLS[engine]
      const existingEffectiveURL =
        existing !== undefined
          ? (existing.baseURL ?? DEFAULT_WEB_SEARCH_BASE_URLS[existing.engine])
          : undefined
      const canReuseSavedSearchKey =
        existing !== undefined &&
        existing.apiKey !== '' &&
        existing.engine === engine &&
        existingEffectiveURL !== undefined &&
        effectiveTargetURL !== '' &&
        safeOriginOf(existingEffectiveURL) === safeOriginOf(effectiveTargetURL)

      let nextApiKey: string
      if (ws.clearApiKey === true) {
        nextApiKey = ''
      } else if (typeof ws.apiKey === 'string' && ws.apiKey.trim() !== '') {
        nextApiKey = ws.apiKey.trim()
      } else if (canReuseSavedSearchKey) {
        nextApiKey = existing.apiKey
      } else {
        nextApiKey = ''
      }

      const nextEnabled =
        ws.clearApiKey === true
          ? keyless
            ? (ws.enabled ?? existing?.enabled ?? true)
            : false
          : typeof ws.enabled === 'boolean'
            ? ws.enabled
            : keyless || nextApiKey !== ''
      if (nextEnabled && !keyless && nextApiKey === '') {
        throw new ProviderConfigValidationError('请填写联网搜索 API Key 后再启用')
      }

      let nextModel: string | undefined
      if (ws.model !== undefined) {
        const trimmedModel = ws.model.trim()
        nextModel = trimmedModel === '' ? undefined : trimmedModel
      } else if (existing !== undefined && existing.engine === engine) {
        nextModel = existing.model
      }

      const nextWebSearch: StoredWebSearchConfig = {
        enabled: nextEnabled,
        engine,
        apiKey: nextApiKey,
        ...(nextBaseURL !== undefined ? { baseURL: nextBaseURL } : {}),
        ...(nextModel !== undefined ? { model: nextModel } : {}),
        updatedAt: Date.now(),
      }
      const nextStored: StoredProviderConfigV2 = {
        version: 2,
        activeProfileId: stored?.activeProfileId ?? '',
        profiles: stored?.profiles ?? [],
        webSearch: nextWebSearch,
      }
      writeStoredConfigFile(configPath, nextStored)
      stored = nextStored
      return toPublicView(resolveEffective())
    }

    if (typeof payload.deleteProfileId === 'string' && payload.deleteProfileId.trim() !== '') {
      const deleteId = payload.deleteProfileId.trim()
      if (stored === null) {
        return toPublicView(resolveEffective())
      }
      const remaining = stored.profiles.filter((item) => item.id !== deleteId)
      if (remaining.length === 0) {
        if (stored.webSearch !== undefined) {
          const nextStored: StoredProviderConfigV2 = {
            version: 2,
            activeProfileId: '',
            profiles: [],
            webSearch: stored.webSearch,
          }
          writeStoredConfigFile(configPath, nextStored)
          stored = nextStored
          return toPublicView(resolveEffective())
        }
        return resetToEnv()
      }
      const nextActiveId =
        stored.activeProfileId === deleteId ? remaining[0]!.id : stored.activeProfileId
      const nextStored: StoredProviderConfigV2 = {
        version: 2,
        activeProfileId: nextActiveId,
        profiles: remaining,
        ...(stored.webSearch !== undefined ? { webSearch: stored.webSearch } : {}),
      }
      writeStoredConfigFile(configPath, nextStored)
      stored = nextStored
      return toPublicView(resolveEffective())
    }

    if (typeof payload.activateProfileId === 'string' && payload.activateProfileId.trim() !== '') {
      const targetId = payload.activateProfileId.trim()
      const target = findStoredProfileById(targetId)
      if (target === null || stored === null) {
        throw new ProviderConfigValidationError('未找到指定的服务商配置')
      }
      const nextModel =
        typeof payload.model === 'string' && payload.model.trim() !== ''
          ? payload.model.trim()
          : target.model
      const nextModels = sanitizeModelsArray(target.models, nextModel)
      const nextProfiles = stored.profiles.map((item) =>
        item.id === target.id
          ? {
              ...item,
              model: nextModel,
              models: nextModels,
              updatedAt: Date.now(),
            }
          : item,
      )
      const nextStored: StoredProviderConfigV2 = {
        version: 2,
        activeProfileId: target.id,
        profiles: nextProfiles,
        ...(stored.webSearch !== undefined ? { webSearch: stored.webSearch } : {}),
      }
      writeStoredConfigFile(configPath, nextStored)
      stored = nextStored
      return toPublicView(resolveEffective())
    }

    const current = resolveEffective()
    if (payload.activePreset !== undefined && !isProviderPresetId(payload.activePreset)) {
      throw new ProviderConfigValidationError(`不支持的供应商预设：${payload.activePreset}`)
    }
    if (payload.protocol !== undefined && !isProviderProtocol(payload.protocol)) {
      throw new ProviderConfigValidationError(`不支持的接口协议：${payload.protocol}`)
    }

    const requestedProfileId =
      typeof payload.profileId === 'string' && payload.profileId.trim() !== ''
        ? payload.profileId.trim()
        : undefined
    const isExplicitNew = requestedProfileId === '__new__'
    const existingById = isExplicitNew ? null : findStoredProfileById(requestedProfileId)

    const presetId: ProviderPresetId =
      payload.activePreset ?? existingById?.preset ?? current.activePreset
    const preset = findProviderPreset(presetId) ?? PROVIDER_PRESETS[0]!
    const protocol: ProviderProtocol = payload.protocol ?? existingById?.protocol ?? preset.protocol

    const rawBaseURL =
      typeof payload.baseURL === 'string' && payload.baseURL.trim() !== ''
        ? payload.baseURL
        : existingById !== null
          ? existingById.baseURL
          : !isExplicitNew && presetId === current.activePreset
            ? current.baseURL
            : preset.defaultBaseURL
    const baseURL = normalizeBaseURL(rawBaseURL)

    const matchedSameProfile =
      existingById ??
      (!isExplicitNew && stored !== null
        ? (stored.profiles.find(
            (item) =>
              item.preset === presetId &&
              item.protocol === protocol &&
              safeOriginOf(item.baseURL) === safeOriginOf(baseURL),
          ) ?? null)
        : null)

    const rawModel =
      typeof payload.model === 'string' && payload.model.trim() !== ''
        ? payload.model.trim()
        : matchedSameProfile !== null
          ? matchedSameProfile.model
          : !isExplicitNew && presetId === current.activePreset
            ? current.model
            : preset.defaultModel
    if (rawModel === '') {
      throw new ProviderConfigValidationError('模型名称不能为空')
    }

    let nextApiKey: string
    const sameProfileOriginReusable =
      matchedSameProfile !== null &&
      matchedSameProfile.apiKey !== '' &&
      matchedSameProfile.protocol === protocol &&
      safeOriginOf(matchedSameProfile.baseURL) === safeOriginOf(baseURL)
    if (payload.clearApiKey === true) {
      nextApiKey = ''
    } else if (typeof payload.apiKey === 'string' && payload.apiKey.trim() !== '') {
      nextApiKey = payload.apiKey.trim()
    } else if (sameProfileOriginReusable) {
      nextApiKey = matchedSameProfile.apiKey
    } else if (!isExplicitNew && canReuseExistingKey(current, presetId, protocol, baseURL)) {
      nextApiKey = current.apiKey
    } else if (!preset.requiresApiKey) {
      nextApiKey = ''
    } else {
      throw new ProviderConfigValidationError(
        '切换供应商或修改 Base URL 后，请重新填写该供应商的 API Key',
      )
    }

    const nextProfileId =
      matchedSameProfile?.id ??
      (requestedProfileId !== undefined && !isExplicitNew
        ? requestedProfileId
        : `profile-${presetId}-${randomBytes(3).toString('hex')}`)

    const nextName =
      typeof payload.name === 'string' && payload.name.trim() !== ''
        ? payload.name.trim().slice(0, 48)
        : matchedSameProfile !== null
          ? matchedSameProfile.name
          : defaultProfileName(presetId, baseURL)

    const nextModels = sanitizeModelsArray(
      payload.models !== undefined ? payload.models : matchedSameProfile?.models,
      rawModel,
    )

    const nextProfile: StoredProviderProfile = {
      id: nextProfileId,
      name: nextName,
      preset: presetId,
      protocol,
      baseURL,
      model: rawModel,
      models: nextModels,
      apiKey: nextApiKey,
      reuseForSearch:
        typeof payload.reuseForSearch === 'boolean'
          ? payload.reuseForSearch
          : (matchedSameProfile?.reuseForSearch ?? current.reuseForSearch),
      reuseForVision:
        typeof payload.reuseForVision === 'boolean'
          ? payload.reuseForVision
          : (matchedSameProfile?.reuseForVision ?? current.reuseForVision),
      updatedAt: Date.now(),
    }

    const existingList = stored?.profiles ?? []
    const hasExisting = existingList.some((item) => item.id === nextProfile.id)
    const nextProfiles = hasExisting
      ? existingList.map((item) => (item.id === nextProfile.id ? nextProfile : item))
      : [...existingList, nextProfile]

    const shouldActivate =
      payload.activate !== false || stored === null || stored.activeProfileId === ''
    const nextStored: StoredProviderConfigV2 = {
      version: 2,
      activeProfileId: shouldActivate || stored === null ? nextProfile.id : stored.activeProfileId,
      profiles: nextProfiles,
      ...(stored?.webSearch !== undefined ? { webSearch: stored.webSearch } : {}),
    }

    writeStoredConfigFile(configPath, nextStored)
    stored = nextStored
    return toPublicView(resolveEffective())
  }

  const testConnection = async (payload: ProviderTestPayload = {}): Promise<ProviderTestResult> => {
    const current = resolveEffective()
    if (payload.activePreset !== undefined && !isProviderPresetId(payload.activePreset)) {
      return {
        ok: false,
        latencyMs: 0,
        model: payload.model?.trim() || current.model,
        message: `不支持的供应商预设：${payload.activePreset}`,
      }
    }
    if (payload.protocol !== undefined && !isProviderProtocol(payload.protocol)) {
      return {
        ok: false,
        latencyMs: 0,
        model: payload.model?.trim() || current.model,
        message: `不支持的接口协议：${payload.protocol}`,
      }
    }

    const presetId: ProviderPresetId = payload.activePreset ?? current.activePreset
    const preset = findProviderPreset(presetId) ?? PROVIDER_PRESETS[0]!
    const protocol: ProviderProtocol = payload.protocol ?? preset.protocol

    const model =
      typeof payload.model === 'string' && payload.model.trim() !== ''
        ? payload.model.trim()
        : presetId !== current.activePreset
          ? preset.defaultModel
          : current.model || preset.defaultModel

    let baseURL: string
    try {
      const candidateURL =
        typeof payload.baseURL === 'string' && payload.baseURL.trim() !== ''
          ? payload.baseURL
          : presetId !== current.activePreset
            ? preset.defaultBaseURL
            : current.baseURL
      baseURL = normalizeBaseURL(candidateURL)
    } catch (error) {
      return {
        ok: false,
        latencyMs: 0,
        model,
        message: error instanceof Error ? error.message : 'Base URL 格式不正确',
      }
    }

    const rawDraftKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : ''
    const targetProfile = findStoredProfileById(payload.profileId)
    const canReuseProfileKey =
      targetProfile !== null &&
      targetProfile.apiKey !== '' &&
      targetProfile.protocol === protocol &&
      safeOriginOf(targetProfile.baseURL) === safeOriginOf(baseURL)
    let resolvedKey = ''
    if (rawDraftKey !== '') {
      resolvedKey = rawDraftKey
    } else if (canReuseProfileKey) {
      resolvedKey = targetProfile.apiKey
    } else if (canReuseExistingKey(current, presetId, protocol, baseURL)) {
      resolvedKey = current.apiKey
    } else if (!preset.requiresApiKey) {
      resolvedKey = 'ollama'
    }

    if (resolvedKey === '') {
      const switchedTarget =
        current.apiKey !== '' && !canReuseExistingKey(current, presetId, protocol, baseURL)
      return {
        ok: false,
        latencyMs: 0,
        model,
        message: switchedTarget
          ? '切换供应商或修改 Base URL 后，请填写新的 API Key 再进行连通性检测'
          : '请先填写 API Key 再进行连通性检测',
      }
    }

    if (shouldCheckDns) {
      const hostname = new URL(baseURL).hostname.replace(/^\[|\]$/g, '')
      if (isIP(hostname) === 0 && !isLoopbackHostname(hostname)) {
        try {
          const addresses = await lookupAddresses(hostname)
          if (addresses.some((addr) => isBlockedSsrfIp(addr))) {
            return {
              ok: false,
              latencyMs: 0,
              model,
              message: '出于安全限制，目标域名解析到了受禁的云元数据或保留地址，已阻断请求',
            }
          }
        } catch {
          // DNS 无法解析交由后续 fetch 报错给出网络提示
        }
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
              ...(isReasoningMaxCompletionModel(model)
                ? { max_completion_tokens: 16 }
                : { max_tokens: 1 }),
              stream: false,
              messages: [{ role: 'user', content: 'ping' }],
            })

      const upstream = await fetchImpl(targetURL, {
        method: 'POST',
        headers,
        body,
        redirect: 'error',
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

      const text = await readBoundedText(upstream, 16 * 1024).catch(() => '')
      const detail = scrubSecretFromText(extractUpstreamErrorMessage(text), resolvedKey).slice(
        0,
        200,
      )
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
      const rawErrMsg = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        latencyMs,
        model,
        message: `无法连接到 ${baseURL}：${scrubSecretFromText(rawErrMsg, resolvedKey).slice(0, 200)}`,
      }
    } finally {
      clearTimeout(timer)
    }
  }

  const listModels = async (payload: ProviderModelsPayload = {}): Promise<ProviderModelsResult> => {
    const current = resolveEffective()
    const targetProfile = findStoredProfileById(payload.profileId)
    if (payload.activePreset !== undefined && !isProviderPresetId(payload.activePreset)) {
      return {
        ok: false,
        latencyMs: 0,
        models: [],
        message: `不支持的服务商预设：${payload.activePreset}`,
      }
    }
    if (payload.protocol !== undefined && !isProviderProtocol(payload.protocol)) {
      return {
        ok: false,
        latencyMs: 0,
        models: [],
        message: `不支持的接口协议：${payload.protocol}`,
      }
    }

    const presetId: ProviderPresetId =
      payload.activePreset ?? targetProfile?.preset ?? current.activePreset
    const preset = findProviderPreset(presetId) ?? PROVIDER_PRESETS[0]!
    const protocol: ProviderProtocol =
      payload.protocol ?? targetProfile?.protocol ?? preset.protocol

    let baseURL: string
    try {
      const candidateURL =
        typeof payload.baseURL === 'string' && payload.baseURL.trim() !== ''
          ? payload.baseURL
          : (targetProfile?.baseURL ??
            (presetId !== current.activePreset ? preset.defaultBaseURL : current.baseURL))
      baseURL = normalizeBaseURL(candidateURL)
    } catch (error) {
      return {
        ok: false,
        latencyMs: 0,
        models: [],
        message: error instanceof Error ? error.message : '接口地址格式不正确',
      }
    }

    const rawDraftKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : ''
    const canReuseProfileKey =
      targetProfile !== null &&
      targetProfile.apiKey !== '' &&
      targetProfile.protocol === protocol &&
      safeOriginOf(targetProfile.baseURL) === safeOriginOf(baseURL)
    let resolvedKey = ''
    if (rawDraftKey !== '') {
      resolvedKey = rawDraftKey
    } else if (canReuseProfileKey) {
      resolvedKey = targetProfile.apiKey
    } else if (canReuseExistingKey(current, presetId, protocol, baseURL)) {
      resolvedKey = current.apiKey
    } else if (!preset.requiresApiKey) {
      resolvedKey = 'ollama'
    }

    if (resolvedKey === '' && preset.requiresApiKey) {
      return {
        ok: false,
        latencyMs: 0,
        models: [],
        message: '请先填写 API Key 再获取模型列表',
      }
    }

    if (shouldCheckDns) {
      const hostname = new URL(baseURL).hostname.replace(/^\[|\]$/g, '')
      if (isIP(hostname) === 0 && !isLoopbackHostname(hostname)) {
        try {
          const addresses = await lookupAddresses(hostname)
          if (addresses.some((addr) => isBlockedSsrfIp(addr))) {
            return {
              ok: false,
              latencyMs: 0,
              models: [],
              message: '出于安全限制，目标域名解析到了受禁地址，已阻断请求',
            }
          }
        } catch {
          // DNS 无法解析交由后续 fetch 报错
        }
      }
    }

    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), testTimeoutMs)
    try {
      const targetURL = `${baseURL}/models`
      const headers: Record<string, string> = { accept: 'application/json' }
      if (protocol === 'anthropic') {
        if (resolvedKey !== '') headers['x-api-key'] = resolvedKey
        headers['anthropic-version'] = '2023-06-01'
      } else if (resolvedKey !== '') {
        headers.authorization = `Bearer ${resolvedKey}`
      }

      const upstream = await fetchImpl(targetURL, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: controller.signal,
      })
      const latencyMs = Math.max(1, Date.now() - startedAt)
      const text = await readBoundedText(upstream, 512 * 1024).catch(() => '')

      if (!upstream.ok) {
        const detail = scrubSecretFromText(extractUpstreamErrorMessage(text), resolvedKey).slice(
          0,
          200,
        )
        return {
          ok: false,
          status: upstream.status,
          latencyMs,
          models: [],
          message: diagnoseHttpError(upstream.status, detail),
        }
      }

      let parsed: unknown
      try {
        parsed = JSON.parse(text) as unknown
      } catch {
        return {
          ok: false,
          status: upstream.status,
          latencyMs,
          models: [],
          message: '该接口未返回标准 JSON 模型列表，请手动添加模型名',
        }
      }

      const rawList: unknown[] = Array.isArray(parsed)
        ? parsed
        : typeof parsed === 'object' && parsed !== null
          ? Array.isArray((parsed as { data?: unknown }).data)
            ? (parsed as { data: unknown[] }).data
            : Array.isArray((parsed as { models?: unknown }).models)
              ? (parsed as { models: unknown[] }).models
              : []
          : []

      const seen = new Set<string>()
      const models: RemoteModelItem[] = []
      for (const entry of rawList) {
        if (typeof entry === 'string') {
          const id = entry.trim()
          if (id !== '' && !seen.has(id)) {
            seen.add(id)
            models.push({ id })
          }
          continue
        }
        if (typeof entry !== 'object' || entry === null) continue
        const rec = entry as Record<string, unknown>
        const rawId =
          typeof rec.id === 'string' ? rec.id : typeof rec.name === 'string' ? rec.name : ''
        const id = rawId.trim()
        if (id === '' || seen.has(id)) continue
        seen.add(id)
        const label =
          typeof rec.display_name === 'string' && rec.display_name.trim() !== ''
            ? rec.display_name.trim()
            : undefined
        const ownedBy =
          typeof rec.owned_by === 'string' && rec.owned_by.trim() !== ''
            ? rec.owned_by.trim()
            : undefined
        models.push({
          id,
          ...(label !== undefined ? { label } : {}),
          ...(ownedBy !== undefined ? { ownedBy } : {}),
        })
      }

      models.sort((a, b) => a.id.localeCompare(b.id))
      return {
        ok: true,
        status: upstream.status,
        latencyMs,
        models,
        message:
          models.length > 0
            ? `已获取 ${models.length} 个可用模型（${latencyMs}ms）`
            : '接口已连通，但未返回可用模型列表，可手动输入添加',
      }
    } catch (error) {
      const latencyMs = Math.max(1, Date.now() - startedAt)
      if (error instanceof Error && error.name === 'AbortError') {
        return {
          ok: false,
          latencyMs,
          models: [],
          message: `获取模型超时（>${Math.round(testTimeoutMs / 1000)}s），请检查接口地址或网络`,
        }
      }
      const rawErrMsg = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        latencyMs,
        models: [],
        message: `无法获取模型列表：${scrubSecretFromText(rawErrMsg, resolvedKey).slice(0, 200)}`,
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
    } else if (
      effective.source === 'env' &&
      effective.configured &&
      effective.protocol === 'openai-compatible' &&
      openaiKey === undefined
    ) {
      // .env 指向本机 Ollama（免 Key 预设）时补充占位 Bearer 令牌以便代理透传
      openaiKey = 'ollama'
    }

    return {
      ...(openaiKey ? { openaiKey } : {}),
      ...(anthropicKey ? { anthropicKey } : {}),
      ...(openaiBaseURL ? { openaiBaseURL } : {}),
      ...(anthropicBaseURL ? { anthropicBaseURL } : {}),
    }
  }

  const canReuseActiveProfileKeyForMagpie = (
    effective: EffectiveProviderConfig,
    targetBaseURL: string,
  ): boolean =>
    effective.source === 'file' &&
    effective.reuseForSearch &&
    effective.apiKey !== '' &&
    isCustomProviderPreset(effective.activePreset) &&
    isLikelyMagpieProvider(effective.baseURL) &&
    safeOriginOf(effective.baseURL) !== null &&
    safeOriginOf(effective.baseURL) === safeOriginOf(targetBaseURL)

  const resolveImplicitKeyedSearch = (): {
    readonly primaryEngine?: Exclude<WebSearchEngine, 'auto'>
    readonly apiKey?: string
    readonly baseURL?: string
    readonly model?: string
  } => {
    const effective = resolveEffective()
    const envSearchKey = nonEmpty(env.WEB_SEARCH_API_KEY)
    const rawEnvSearchBase = nonEmpty(env.WEB_SEARCH_BASE_URL)
    let envSearchBase: string | undefined
    if (rawEnvSearchBase !== undefined) {
      try {
        envSearchBase = normalizeBaseURL(rawEnvSearchBase)
      } catch {
        // 忽略指向受禁主机/非法协议的环境变量地址，避免绕过 SSRF 护栏
        envSearchBase = undefined
      }
    }
    const envSearchModel = nonEmpty(env.WEB_SEARCH_MODEL)
    const envEngineRaw = nonEmpty(env.WEB_SEARCH_ENGINE)
    const envEngine =
      isWebSearchEngine(envEngineRaw) && envEngineRaw !== 'auto' ? envEngineRaw : undefined

    if (envSearchKey !== undefined || envSearchBase !== undefined) {
      if (rawEnvSearchBase !== undefined && envSearchBase === undefined) {
        return {}
      }
      const apiKey = envSearchKey ?? nonEmpty(env.OPENAI_API_KEY)
      return {
        primaryEngine: envEngine ?? 'deepseek',
        ...(apiKey ? { apiKey } : {}),
        ...(envSearchBase ? { baseURL: envSearchBase } : {}),
        ...(envSearchModel ? { model: envSearchModel } : {}),
      }
    }

    if (effective.source === 'file') {
      if (effective.reuseForSearch) {
        if (effective.apiKey !== '' && effective.activePreset === 'deepseek') {
          return {
            primaryEngine: 'deepseek',
            apiKey: effective.apiKey,
            ...(envSearchModel ? { model: envSearchModel } : {}),
          }
        }
        if (effective.apiKey !== '' && effective.activePreset === 'anthropic') {
          return {
            primaryEngine: 'anthropic',
            apiKey: effective.apiKey,
            baseURL: effective.baseURL,
            model: envSearchModel ?? effective.model,
          }
        }
        if (
          isCustomProviderPreset(effective.activePreset) &&
          isLikelyMagpieProvider(effective.baseURL)
        ) {
          return {
            primaryEngine: 'magpie',
            baseURL: effective.baseURL,
            ...(effective.apiKey !== '' ? { apiKey: effective.apiKey } : {}),
          }
        }
      }
      return {}
    }

    const envOpenAIKey = nonEmpty(env.OPENAI_API_KEY)
    if (envOpenAIKey !== undefined) {
      return {
        primaryEngine: 'deepseek',
        apiKey: envOpenAIKey,
        ...(envSearchModel ? { model: envSearchModel } : {}),
      }
    }
    return {}
  }

  const testWebSearch = async (
    payload: WebSearchTestPayload = {},
  ): Promise<WebSearchTestResult> => {
    const existing = stored?.webSearch
    if (payload.engine !== undefined && !isWebSearchEngine(payload.engine)) {
      return {
        ok: false,
        latencyMs: 0,
        engine: existing?.engine ?? 'auto',
        message: `不支持的搜索引擎：${payload.engine}`,
      }
    }
    const engine: WebSearchEngine = payload.engine ?? existing?.engine ?? 'auto'
    const keyless = isKeylessSearchEngine(engine)

    if (engine === 'auto') {
      const implicit = resolveImplicitKeyedSearch()
      const startedAt = Date.now()
      try {
        const result = await executeWebSearchQuery(WEB_SEARCH_TEST_QUERY, {
          engine: 'auto',
          ...implicit,
          fetchImpl,
          timeoutMs: testTimeoutMs,
        })
        const latencyMs = Math.max(1, Date.now() - startedAt)
        const hitLabel =
          result.provider !== undefined
            ? (WEB_SEARCH_ENGINE_LABELS[result.provider] ?? result.provider)
            : '自动'
        return {
          ok: true,
          latencyMs,
          engine,
          resultCount: result.sources.length,
          message: `搜索连通成功（${hitLabel}），返回 ${result.sources.length} 条结果（${latencyMs}ms）`,
        }
      } catch (error) {
        const latencyMs = Math.max(1, Date.now() - startedAt)
        const rawErrMsg = error instanceof Error ? error.message : String(error)
        return {
          ok: false,
          latencyMs,
          engine,
          message: `搜索测试失败：${scrubSecretFromText(rawErrMsg, implicit.apiKey ?? '').slice(0, 200)}`,
        }
      }
    }

    let baseURL: string
    try {
      const rawBase =
        typeof payload.baseURL === 'string' && payload.baseURL.trim() !== ''
          ? payload.baseURL
          : existing !== undefined && existing.engine === engine && existing.baseURL !== undefined
            ? existing.baseURL
            : DEFAULT_WEB_SEARCH_BASE_URLS[engine]
      baseURL = normalizeBaseURL(rawBase)
    } catch (error) {
      return {
        ok: false,
        latencyMs: 0,
        engine,
        message: error instanceof Error ? error.message : '搜索接口地址格式不正确',
      }
    }

    const existingEffectiveURL =
      existing !== undefined
        ? (existing.baseURL ?? DEFAULT_WEB_SEARCH_BASE_URLS[existing.engine])
        : undefined
    const canReuseSavedKey =
      existing !== undefined &&
      existing.apiKey !== '' &&
      existing.engine === engine &&
      existingEffectiveURL !== undefined &&
      safeOriginOf(existingEffectiveURL) === safeOriginOf(baseURL)

    const rawDraftKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : ''
    let resolvedKey = ''
    if (rawDraftKey !== '') {
      resolvedKey = rawDraftKey
    } else if (canReuseSavedKey) {
      resolvedKey = existing.apiKey
    } else {
      const currentOptions = getWebSearchOptions()
      const currentEngine: WebSearchEngine =
        currentOptions.primaryEngine ?? currentOptions.engine ?? 'deepseek'
      const currentBase = currentOptions.baseURL ?? DEFAULT_WEB_SEARCH_BASE_URLS[currentEngine]
      if (
        currentOptions.apiKey !== undefined &&
        currentOptions.apiKey !== '' &&
        currentEngine === engine &&
        currentBase !== '' &&
        safeOriginOf(currentBase) === safeOriginOf(baseURL)
      ) {
        resolvedKey = currentOptions.apiKey
      } else if (engine === 'magpie') {
        const effective = resolveEffective()
        if (canReuseActiveProfileKeyForMagpie(effective, baseURL)) {
          resolvedKey = effective.apiKey
        }
      }
    }

    if (!keyless && resolvedKey === '') {
      return {
        ok: false,
        latencyMs: 0,
        engine,
        message: '请先填写该搜索引擎的 API Key 再测试',
      }
    }

    if (shouldCheckDns) {
      const hostname = new URL(baseURL).hostname.replace(/^\[|\]$/g, '')
      if (isIP(hostname) === 0 && !isLoopbackHostname(hostname)) {
        try {
          const addresses = await lookupAddresses(hostname)
          if (addresses.some((addr) => isBlockedSsrfIp(addr))) {
            return {
              ok: false,
              latencyMs: 0,
              engine,
              message: '出于安全限制，目标域名解析到了受禁地址，已阻断测试请求',
            }
          }
        } catch {
          // DNS 无法解析交由后续 fetch 报错
        }
      }
    }

    const model =
      typeof payload.model === 'string' && payload.model.trim() !== ''
        ? payload.model.trim()
        : existing !== undefined && existing.engine === engine && existing.model !== undefined
          ? existing.model
          : DEFAULT_WEB_SEARCH_MODELS[engine]

    const startedAt = Date.now()
    try {
      const result = await executeWebSearchQuery(WEB_SEARCH_TEST_QUERY, {
        engine,
        ...(resolvedKey !== '' ? { apiKey: resolvedKey } : {}),
        baseURL,
        ...(model !== '' ? { model } : {}),
        fetchImpl,
        timeoutMs: testTimeoutMs,
      })
      const latencyMs = Math.max(1, Date.now() - startedAt)
      const hitLabel =
        result.provider !== undefined
          ? (WEB_SEARCH_ENGINE_LABELS[result.provider] ?? result.provider)
          : (WEB_SEARCH_ENGINE_LABELS[engine] ?? engine)
      return {
        ok: true,
        latencyMs,
        engine,
        resultCount: result.sources.length,
        message: `搜索连通成功（${hitLabel}），返回 ${result.sources.length} 条结果（${latencyMs}ms）`,
      }
    } catch (error) {
      const latencyMs = Math.max(1, Date.now() - startedAt)
      const rawErrMsg = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        latencyMs,
        engine,
        message: `搜索测试失败：${scrubSecretFromText(rawErrMsg, resolvedKey).slice(0, 200)}`,
      }
    }
  }

  const getWebSearchOptions = (): WebSearchOptions => {
    const savedSearch = stored?.webSearch
    if (savedSearch !== undefined) {
      if (!savedSearch.enabled) {
        return {}
      }
      if (savedSearch.engine === 'auto') {
        const implicit = resolveImplicitKeyedSearch()
        return {
          engine: 'auto',
          ...implicit,
        }
      }
      if (isKeylessSearchEngine(savedSearch.engine)) {
        let resolvedApiKey = savedSearch.apiKey
        if (savedSearch.engine === 'magpie' && resolvedApiKey === '') {
          const effective = resolveEffective()
          const targetBase = savedSearch.baseURL ?? DEFAULT_WEB_SEARCH_BASE_URLS.magpie
          if (canReuseActiveProfileKeyForMagpie(effective, targetBase)) {
            resolvedApiKey = effective.apiKey
          }
        }
        return {
          engine: savedSearch.engine,
          ...(resolvedApiKey !== '' ? { apiKey: resolvedApiKey } : {}),
          ...(savedSearch.baseURL !== undefined ? { baseURL: savedSearch.baseURL } : {}),
        }
      }
      if (savedSearch.apiKey === '') {
        return {}
      }
      return {
        engine: savedSearch.engine,
        apiKey: savedSearch.apiKey,
        ...(savedSearch.baseURL !== undefined ? { baseURL: savedSearch.baseURL } : {}),
        ...(savedSearch.model !== undefined ? { model: savedSearch.model } : {}),
      }
    }

    const implicit = resolveImplicitKeyedSearch()
    return {
      engine: 'auto',
      ...implicit,
    }
  }

  const getVisionOptions = (): VisionOptions => {
    const effective = resolveEffective()
    const envVisionKey = nonEmpty(env.VISION_API_KEY)
    const envVisionBase = nonEmpty(env.VISION_BASE_URL)
    const envVisionModel = nonEmpty(env.VISION_MODEL)

    // 专用 VISION_* 环境变量原子生效，防止 env 密钥误发往文件配置的新 Base URL
    if (envVisionKey !== undefined || envVisionBase !== undefined) {
      const apiKey = envVisionKey ?? nonEmpty(env.OPENAI_API_KEY)
      const baseURL = envVisionBase ?? nonEmpty(env.OPENAI_BASE_URL)
      const model = envVisionModel ?? nonEmpty(env.VITE_AGENT_MODEL)
      return {
        ...(apiKey ? { apiKey } : {}),
        ...(baseURL ? { baseURL } : {}),
        ...(model ? { model } : {}),
      }
    }

    const canReuse =
      effective.source === 'file' &&
      effective.reuseForVision &&
      effective.protocol === 'openai-compatible' &&
      effective.configured
    const fallbackKey = effective.apiKey || 'ollama'

    const apiKey = canReuse ? fallbackKey : nonEmpty(env.OPENAI_API_KEY)
    const baseURL = canReuse ? effective.baseURL : nonEmpty(env.OPENAI_BASE_URL)
    const model = envVisionModel ?? (canReuse ? effective.model : nonEmpty(env.VITE_AGENT_MODEL))

    return {
      ...(apiKey ? { apiKey } : {}),
      ...(baseURL ? { baseURL } : {}),
      ...(model ? { model } : {}),
    }
  }

  function supportsOpenAIEmbeddings(preset: string, baseURL: string): boolean {
    if (preset === 'deepseek') return false
    try {
      const hostname = new URL(baseURL).hostname.toLowerCase()
      if (hostname === 'api.deepseek.com' || hostname.endsWith('.deepseek.com')) {
        return false
      }
    } catch {
      // 非法 URL 不按域名拦截
    }
    return true
  }

  const getEmbeddingsOptions = (): EmbeddingsProxyOptions => {
    const effective = resolveEffective()
    const envEmbKey = nonEmpty(env.EMBEDDING_API_KEY)
    const envEmbBase = nonEmpty(env.EMBEDDING_BASE_URL)
    const envEmbModel = nonEmpty(env.EMBEDDING_MODEL)

    if (envEmbKey !== undefined || envEmbBase !== undefined) {
      const apiKey = envEmbKey ?? nonEmpty(env.OPENAI_API_KEY)
      const baseURL = envEmbBase ?? nonEmpty(env.OPENAI_BASE_URL)
      return {
        ...(apiKey ? { apiKey } : {}),
        ...(baseURL ? { baseURL } : {}),
        ...(envEmbModel ? { model: envEmbModel } : {}),
      }
    }

    const canReuse =
      effective.source === 'file' &&
      effective.protocol === 'openai-compatible' &&
      effective.configured &&
      supportsOpenAIEmbeddings(effective.activePreset, effective.baseURL)
    const fallbackKey = effective.apiKey || 'ollama'

    const envOpenAIBase = nonEmpty(env.OPENAI_BASE_URL)
    const canFallbackEnv =
      envOpenAIBase === undefined || supportsOpenAIEmbeddings('', envOpenAIBase)
    const apiKey = canReuse
      ? fallbackKey
      : canFallbackEnv
        ? nonEmpty(env.OPENAI_API_KEY)
        : undefined
    const baseURL = canReuse ? effective.baseURL : canFallbackEnv ? envOpenAIBase : undefined

    return {
      ...(apiKey ? { apiKey } : {}),
      ...(baseURL ? { baseURL } : {}),
      ...(envEmbModel ? { model: envEmbModel } : {}),
    }
  }

  const isWriteAllowed = (context?: ProviderRequestContext): boolean => {
    if (allowRemoteWrite || context?.allowWriteOverride === true) return true
    if (!isLoopbackAddress(context?.remoteAddress)) return false
    const headers = context?.headers
    if (!headers) return true

    // 拒绝经反向代理转发的写请求（即使本机 nginx 的 socket 为 127.0.0.1）
    if (
      nonEmpty(readHeaderValue(headers, 'x-forwarded-for')) !== undefined ||
      nonEmpty(readHeaderValue(headers, 'forwarded')) !== undefined
    ) {
      return false
    }

    // 校验 Host 防止 DNS Rebinding
    const host = nonEmpty(readHeaderValue(headers, 'host'))
    if (host !== undefined) {
      try {
        const hostUrl = new URL(`http://${host}`)
        if (!isLoopbackHostname(hostUrl.hostname)) return false
      } catch {
        return false
      }
    }

    // 校验浏览器同源头防止跨站 CSRF
    const origin = nonEmpty(readHeaderValue(headers, 'origin'))
    if (origin !== undefined && !isOriginAllowedForLoopback(origin, host)) {
      return false
    }
    const secFetchSite = nonEmpty(readHeaderValue(headers, 'sec-fetch-site'))?.toLowerCase()
    if (secFetchSite !== undefined && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return false
    }
    return true
  }

  return {
    getPublicView: () => toPublicView(resolveEffective()),
    update,
    resetToEnv,
    testConnection,
    listModels,
    testWebSearch,
    getProxyOptions,
    getWebSearchOptions,
    getVisionOptions,
    getEmbeddingsOptions,
    isWriteAllowed,
  }
}

function isJsonContentType(request: Request): boolean {
  const raw = request.headers.get('content-type')
  if (raw === null) return false
  return /^application\/json(?:\s*;|$)/i.test(raw.trim())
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
    const effectiveContext: ProviderRequestContext = {
      ...context,
      headers: context?.headers ?? request.headers,
    }
    if (!store.isWriteAllowed(effectiveContext)) {
      return jsonResponse(403, {
        error: '出于安全限制，仅允许在本机同源环境修改模型供应商与 API Key 配置',
      })
    }

    if (method === 'DELETE') {
      try {
        return jsonResponse(200, store.resetToEnv())
      } catch {
        return jsonResponse(500, { error: '服务端清除配置文件失败，请检查文件权限' })
      }
    }

    if (!isJsonContentType(request)) {
      return jsonResponse(415, { error: '请求头 Content-Type 必须为 application/json' })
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
      if (error instanceof ProviderConfigValidationError) {
        return jsonResponse(400, { error: error.message })
      }
      return jsonResponse(500, { error: '服务端写入配置文件失败，请检查磁盘与目录权限' })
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
  const effectiveContext: ProviderRequestContext = {
    ...context,
    headers: context?.headers ?? request.headers,
  }
  if (!store.isWriteAllowed(effectiveContext)) {
    return jsonResponse(403, {
      error: '出于安全限制，仅允许在本机同源环境发起供应商连通性测试',
    })
  }

  let body: ProviderTestPayload = {}
  const rawText = await request.text().catch(() => '')
  if (rawText.trim() !== '') {
    if (!isJsonContentType(request)) {
      return jsonResponse(415, { error: '请求头 Content-Type 必须为 application/json' })
    }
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

/** 处理 POST `/api/settings/providers/models` */
export async function handleProviderModels(
  request: Request,
  store: ProviderConfigStore,
  context?: ProviderRequestContext,
): Promise<Response> {
  if (request.method.toUpperCase() !== 'POST') {
    return jsonResponse(405, { error: 'method not allowed' })
  }
  const effectiveContext: ProviderRequestContext = {
    ...context,
    headers: context?.headers ?? request.headers,
  }
  if (!store.isWriteAllowed(effectiveContext)) {
    return jsonResponse(403, {
      error: '出于安全限制，仅允许在本机同源环境获取服务商模型列表',
    })
  }

  let body: ProviderModelsPayload = {}
  const rawText = await request.text().catch(() => '')
  if (rawText.trim() !== '') {
    if (!isJsonContentType(request)) {
      return jsonResponse(415, { error: '请求头 Content-Type 必须为 application/json' })
    }
    try {
      const parsed = JSON.parse(rawText) as unknown
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return jsonResponse(400, { error: '请求体必须为 JSON 对象' })
      }
      body = parsed as ProviderModelsPayload
    } catch {
      return jsonResponse(400, { error: '无效的 JSON 请求体' })
    }
  }

  const result = await store.listModels(body)
  return jsonResponse(200, result)
}

/** 处理 POST `/api/settings/providers/search-test` */
export async function handleWebSearchTest(
  request: Request,
  store: ProviderConfigStore,
  context?: ProviderRequestContext,
): Promise<Response> {
  if (request.method.toUpperCase() !== 'POST') {
    return jsonResponse(405, { error: 'method not allowed' })
  }
  const effectiveContext: ProviderRequestContext = {
    ...context,
    headers: context?.headers ?? request.headers,
  }
  if (!store.isWriteAllowed(effectiveContext)) {
    return jsonResponse(403, {
      error: '出于安全限制，仅允许在本机同源环境发起联网搜索测试',
    })
  }

  let body: WebSearchTestPayload = {}
  const rawText = await request.text().catch(() => '')
  if (rawText.trim() !== '') {
    if (!isJsonContentType(request)) {
      return jsonResponse(415, { error: '请求头 Content-Type 必须为 application/json' })
    }
    try {
      const parsed = JSON.parse(rawText) as unknown
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return jsonResponse(400, { error: '请求体必须为 JSON 对象' })
      }
      body = parsed as WebSearchTestPayload
    } catch {
      return jsonResponse(400, { error: '无效的 JSON 请求体' })
    }
  }

  const result = await store.testWebSearch(body)
  return jsonResponse(200, result)
}
