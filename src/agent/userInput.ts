/** 单行指令沿用原有去空白规则。多行代码的首行缩进、空行和末尾换行都是正文。 */
export function normalizeUserInput(raw: string): string {
  const trimmed = raw.trim()
  return trimmed !== '' && /[\r\n]/.test(raw) ? raw : trimmed
}
