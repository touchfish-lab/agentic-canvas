/**
 * 供应商请求失败的归类与可读文案(issue #165)。
 *
 * Runtime 错误事件对调用方只有 `message` 一个字符串可用(shared 的 AgentError 契约不可改),
 * 会话持久化与刷新恢复同样只保留这个字符串。所以这里把「发生了什么 / 建议做什么 / 服务端原文与状态码」
 * 编排成固定格式的三行文本,面板再用 parseProviderFailureMessage 还原成结构化展示。
 * 编排与解析必须成对修改,往返一致性由单测锁定。
 */

import { ProviderRequestError } from './providers/errors'

/** 供应商请求失败的类别:决定错误文案,以及错误气泡里提供哪些动作 */
export type ProviderFailureKind =
  /** 401 / 403:API Key 未配置或无效 */
  | 'auth'
  /** 404:模型不存在 */
  | 'not_found'
  /** 429:限流或额度用尽 */
  | 'rate_limited'
  /** 5xx:服务端故障 */
  | 'server'
  /** 请求没有送达服务端(断网、连接被重置) */
  | 'network'
  /** 回复接收中途断开 */
  | 'interrupted'
  /** 其它 4xx:请求被拒绝 */
  | 'rejected'
  /** 其它状态码 */
  | 'unknown'

interface ProviderFailureCopy {
  /** 发生了什么 */
  readonly headline: string
  /** 建议做什么 */
  readonly suggestion: string
}

const FAILURE_COPY: Readonly<Record<ProviderFailureKind, ProviderFailureCopy>> = {
  auth: {
    headline: 'API Key 未配置或无效，请到设置 → 连接大模型供应商填写',
    suggestion: '点「打开设置」，在「连接大模型供应商」里填写 API Key 并保存，然后重试',
  },
  not_found: {
    headline: '模型不存在，或当前供应商不提供这个模型',
    suggestion: '到设置 → 连接大模型供应商检查默认模型名称是否填写正确',
  },
  rate_limited: {
    headline: '请求过于频繁，或调用额度已用完',
    suggestion: '稍等片刻后点「重试」',
  },
  server: {
    headline: '大模型服务暂时不可用',
    suggestion: '稍后点「重试」；持续失败时查看供应商的服务状态',
  },
  network: {
    headline: '无法连接到大模型服务',
    suggestion: '检查网络连接后点「重试」',
  },
  interrupted: {
    headline: '连接中途断开，回复没有接收完整',
    suggestion: '点「重试」重新生成',
  },
  rejected: {
    headline: '请求被大模型服务拒绝',
    suggestion: '查看下方服务端说明，调整指令或模型配置后重试',
  },
  unknown: {
    headline: '大模型请求失败',
    suggestion: '查看下方服务端说明，稍后点「重试」',
  },
}

/** 三行固定格式里第二、三行的结构前缀;编排与解析共用 */
const SUGGESTION_PREFIX = '建议：'
const SERVER_DETAIL_PREFIX = '服务端返回（HTTP '
const SERVER_DETAIL_SUFFIX = '）：'
const NETWORK_DETAIL_PREFIX = '连接失败：'
const INTERRUPTED_DETAIL_PREFIX = '连接中断：'
const EMPTY_SERVER_DETAIL = '（响应里没有说明文字）'
/** 展示在气泡里的服务端说明上限;超出部分截断,完整响应体仍保留在错误对象的 body 上 */
const MAX_DETAIL_CHARS = 500

/** HTTP 状态码 → 失败类别 */
export function classifyProviderStatus(status: number): ProviderFailureKind {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'not_found'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server'
  if (status >= 400 && status < 500) return 'rejected'
  return 'unknown'
}

function truncateDetail(text: string): string {
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}…（已截断）` : text
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

/**
 * 从服务端错误响应体里取出给人看的说明。
 * 同源代理返回 `{ error: 'OPENAI_API_KEY 未配置' }`;OpenAI 系返回 `{ error: { message } }`;
 * Anthropic 返回 `{ error: { type, message } }`;网关可能直接返回 HTML 错误页或纯文本。
 */
export function extractProviderErrorDetail(body: string): string {
  const trimmed = body.trim()
  if (trimmed === '') return ''
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown }
      if (typeof parsed.error === 'string') return truncateDetail(parsed.error.trim())
      const nested = parsed.error as { message?: unknown; msg?: unknown } | null | undefined
      const fromJson = firstText(nested?.message, nested?.msg, parsed.message)
      if (fromJson !== '') return truncateDetail(fromJson)
    } catch {
      // 不是合法 JSON:按纯文本处理
    }
  }
  // HTML 错误页只取标题,避免把整页标记当成错误说明
  if (trimmed.startsWith('<')) {
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(trimmed)
    return title === null ? '' : truncateDetail(title[1]!.trim())
  }
  return truncateDetail(trimmed.replace(/\s+/g, ' '))
}

function buildDetailLine(kind: ProviderFailureKind, status: number | null, detail: string): string {
  if (kind === 'network') return `${NETWORK_DETAIL_PREFIX}${detail}`
  if (kind === 'interrupted') return `${INTERRUPTED_DETAIL_PREFIX}${detail}`
  if (status === null) return `错误原文：${detail}`
  return `${SERVER_DETAIL_PREFIX}${status}${SERVER_DETAIL_SUFFIX}${detail === '' ? EMPTY_SERVER_DETAIL : detail}`
}

/**
 * 编排写入错误事件 message 的三行文本:发生了什么 / 建议做什么 / 服务端原文与状态码。
 * 与 parseProviderFailureMessage 互为逆运算。
 */
export function formatProviderFailure(
  kind: ProviderFailureKind,
  status: number | null,
  detail: string,
): string {
  const copy = FAILURE_COPY[kind]
  return [
    copy.headline,
    `${SUGGESTION_PREFIX}${copy.suggestion}`,
    buildDetailLine(kind, status, detail),
  ].join('\n')
}

/** 错误气泡从 message 还原出的结构化信息 */
export interface ProviderFailureParts {
  readonly kind: ProviderFailureKind
  readonly headline: string
  /** 不含「建议：」前缀的建议动作 */
  readonly suggestion: string
  /** HTTP 状态码;请求没有收到服务端响应时为 null */
  readonly status: number | null
  /** 服务端说明原文(或连接错误原文);没有说明时为空字符串 */
  readonly detail: string
  /** 第三行原文,气泡原样展示 */
  readonly detailLine: string
}

/** message 不是供应商失败格式(其它 Runtime 错误、Mock 失败脚本等)时返回 null */
export function parseProviderFailureMessage(message: string): ProviderFailureParts | null {
  const lines = message.split('\n')
  if (lines.length !== 3) return null
  const [headline, suggestionLine, detailLine] = lines as [string, string, string]
  if (headline === '' || suggestionLine.startsWith(SUGGESTION_PREFIX) !== true) return null

  let kind: ProviderFailureKind
  let status: number | null = null
  let detail = ''
  if (detailLine.startsWith(SERVER_DETAIL_PREFIX) && detailLine.includes(SERVER_DETAIL_SUFFIX)) {
    const rawStatus = detailLine.slice(
      SERVER_DETAIL_PREFIX.length,
      detailLine.indexOf(SERVER_DETAIL_SUFFIX),
    )
    if (/^\d{3}$/.test(rawStatus) === false) return null
    status = Number(rawStatus)
    kind = classifyProviderStatus(status)
    detail = detailLine.slice(
      detailLine.indexOf(SERVER_DETAIL_SUFFIX) + SERVER_DETAIL_SUFFIX.length,
    )
    if (detail === EMPTY_SERVER_DETAIL) detail = ''
  } else if (detailLine.startsWith(NETWORK_DETAIL_PREFIX)) {
    kind = 'network'
    detail = detailLine.slice(NETWORK_DETAIL_PREFIX.length)
  } else if (detailLine.startsWith(INTERRUPTED_DETAIL_PREFIX)) {
    kind = 'interrupted'
    detail = detailLine.slice(INTERRUPTED_DETAIL_PREFIX.length)
  } else {
    return null
  }

  return {
    kind,
    headline,
    suggestion: suggestionLine.slice(SUGGESTION_PREFIX.length),
    status,
    detail,
    detailLine,
  }
}

/** 只有 401 / 403 这类改配置才能解决的失败,气泡才提供「打开设置」 */
export function isProviderSettingsFailure(kind: ProviderFailureKind): boolean {
  return kind === 'auth'
}

/** 「复制错误详情」写入剪贴板的文本:包含状态码与原始错误文本,便于反馈问题 */
export function formatProviderFailureReport(parts: ProviderFailureParts): string {
  const statusLine =
    parts.status === null ? '状态码：无（请求没有收到服务端响应）' : `状态码：HTTP ${parts.status}`
  const rawLine =
    parts.detail === ''
      ? '原始错误文本：（服务端没有返回说明文字）'
      : `原始错误文本：${parts.detail}`
  return [parts.headline, `${SUGGESTION_PREFIX}${parts.suggestion}`, statusLine, rawLine].join('\n')
}

/** HTTP 非 2xx 响应:保留状态码与完整响应体,message 为可读文案 */
export function providerHttpFailure(
  status: number,
  body: string,
  statusText = '',
): ProviderRequestError {
  const detail = extractProviderErrorDetail(body) || statusText.trim()
  return new ProviderRequestError(
    formatProviderFailure(classifyProviderStatus(status), status, detail),
    status,
    body,
  )
}

/** 流在结束标记之前中断:没有状态码,按连接中断归类 */
export function providerStreamInterrupted(originalMessage: string): ProviderRequestError {
  return new ProviderRequestError(
    formatProviderFailure('interrupted', null, originalMessage),
    502,
    '',
  )
}

/** 浏览器与 Node 在断网、跨域、连接被重置时抛出的 TypeError 文案特征 */
const NETWORK_ERROR_PATTERN = /fetch|network|terminated|load failed|socket|connection/i

export function isNetworkError(error: unknown): error is Error {
  return error instanceof Error && NETWORK_ERROR_PATTERN.test(error.message)
}

/**
 * Runtime 捕获 adapter 异常时的统一出口:
 * 已带可读文案的错误原样透传;连接类错误编排成可读文案;其它错误保持原文。
 */
export function describeProviderError(error: unknown): string {
  if (error instanceof ProviderRequestError) return error.message
  if (isNetworkError(error)) return formatProviderFailure('network', null, error.message)
  return error instanceof Error ? error.message : String(error)
}
