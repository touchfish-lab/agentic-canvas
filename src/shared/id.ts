/** 跨安全上下文 ID 生成:局域网 HTTP 下 crypto.randomUUID 可能不存在。 */
export function createId(prefix = 'id'): string {
  const cryptoApi = globalThis.crypto
  if (typeof cryptoApi?.randomUUID === 'function') {
    return `${prefix}-${cryptoApi.randomUUID()}`
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
