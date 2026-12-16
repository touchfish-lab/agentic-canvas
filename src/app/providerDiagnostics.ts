/**
 * 服务商接口地址检测（issue #297）。
 * 只给出提示和建议地址，不改用户正在输入的内容。
 */

export interface BaseUrlIssue {
  readonly message: string
  /** 可以一键写回输入框的地址；无法安全纠正时不提供 */
  readonly corrected?: string
}

/** 越长的越先匹配，避免 /chat/completions 被 /completions 截短。 */
const ENDPOINT_SUFFIXES = [
  '/chat/completions',
  '/completions',
  '/responses',
  '/messages',
  '/embeddings',
  '/models',
] as const

/**
 * 检查接口地址该填到哪一层。
 * 空字符串、预设默认地址和 localhost 返回 null，调用方不展示任何提示。
 */
export function diagnoseBaseUrl(raw: string): BaseUrlIssue | null {
  if (raw.trim() === '') return null
  if (raw !== raw.trim()) {
    return { message: '地址首尾有空白', corrected: raw.trim() }
  }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { message: '地址无法解析' }
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { message: '只支持 http 或 https 协议' }
  }

  if (url.username !== '' || url.password !== '') {
    return {
      message: '地址不应包含账号密码',
      corrected: `${url.protocol}//${url.host}${url.pathname}${url.search}${url.hash}`,
    }
  }

  if (url.search !== '' || url.hash !== '') {
    const kind =
      url.search !== '' && url.hash !== ''
        ? '查询参数或片段'
        : url.search !== ''
          ? '查询参数'
          : '片段'
    return {
      message: `地址不应包含${kind}`,
      corrected: `${url.origin}${url.pathname}`,
    }
  }

  const stripped = stripEndpoint(url.pathname)
  if (stripped !== null) {
    return {
      message: '应填写到版本前缀为止',
      corrected: stripped === '' ? url.origin : `${url.origin}${stripped}`,
    }
  }

  return null
}

function stripEndpoint(pathname: string): string | null {
  const trimmed = pathname.replace(/\/+$/, '')
  const lower = trimmed.toLowerCase()
  for (const suffix of ENDPOINT_SUFFIXES) {
    if (!lower.endsWith(suffix)) continue
    return trimmed.slice(0, trimmed.length - suffix.length).replace(/\/+$/, '')
  }
  return null
}
