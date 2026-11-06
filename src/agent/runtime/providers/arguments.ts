/** 工具入参 JSON 解析:流被截断时宁可报错,也不能把半截 JSON 当成空参数执行。 */

import { ProviderRequestError } from './errors'

export function parseToolArguments(value: string, label: string): Record<string, unknown> {
  if (value.trim() === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new ProviderRequestError(
      `${label} 返回的工具入参不是合法 JSON(可能被截断)`,
      502,
      value.slice(0, 500),
    )
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ProviderRequestError(`${label} 返回的工具入参不是对象`, 502, value.slice(0, 500))
  }
  return parsed as Record<string, unknown>
}
