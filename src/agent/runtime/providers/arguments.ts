/** 工具入参 JSON 解析:流被截断时宁可报错,也不能把半截 JSON 当成空参数执行。 */

import { ProviderRequestError } from './errors'

/** 仅由工具参数解析抛出，区分可拆批恢复的错误与普通 HTTP 502。 */
export class ToolArgumentsJsonError extends ProviderRequestError {
  constructor(label: string, value: string) {
    super(`${label} 返回的工具入参不是合法 JSON(可能被截断)`, 502, value.slice(0, 500))
  }
}

/**
 * 兼容部分模型（如 DeepSeek V4.1 Flash）在长嵌套工具入参末尾偶发多吐出多余闭合大括号 `}` 的场景（#317）：
 * 按 JSON 字符串/转义规则扫描根对象首次平衡闭合位置，仅当闭合位置之后只剩空白与 `}` 时才返回剥离后的根对象前缀；
 * 对真正截断、内部语法错误或拼接多个 JSON 对象（如 `{"a":1}{"b":2}`）一律返回 null 交由调用方报错。
 */
function extractBalancedRootWithTrailingBraces(raw: string): string | null {
  if (!raw.startsWith('{') || !raw.endsWith('}')) return null
  let depth = 0
  let inString = false
  let escaped = false
  let closeIndex = -1

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        closeIndex = i
        break
      }
      if (depth < 0) return null
    }
  }

  if (closeIndex < 0 || closeIndex >= raw.length - 1) return null
  const tail = raw.slice(closeIndex + 1)
  if (!/^[\s}]+$/.test(tail)) return null
  return raw.slice(0, closeIndex + 1)
}

export function parseToolArguments(value: string, label: string): Record<string, unknown> {
  const trimmed = value.trim()
  if (trimmed === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    const recovered = extractBalancedRootWithTrailingBraces(trimmed)
    if (recovered === null) throw new ToolArgumentsJsonError(label, value)
    try {
      parsed = JSON.parse(recovered)
    } catch {
      throw new ToolArgumentsJsonError(label, value)
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ProviderRequestError(`${label} 返回的工具入参不是对象`, 502, value.slice(0, 500))
  }
  return parsed as Record<string, unknown>
}
