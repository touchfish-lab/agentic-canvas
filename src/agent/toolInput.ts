/** 工具入参来自 JSON。忽略对象键序，保留数组顺序及结构，供重试和错误计数共用。 */
export function orderedFields(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value
}
