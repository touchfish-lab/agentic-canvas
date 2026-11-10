/** 不依赖 DOM 的文本测量:布局使用近似值,渲染层仍会做 fitFontSize 兜底。 */

export function charWidthUnits(char: string): number {
  const code = char.codePointAt(0) ?? 0
  if (code <= 0x7f) return 0.56
  if (code >= 0x2e80) return 1
  return 0.8
}

export function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0
  for (const char of text) units += charWidthUnits(char)
  return Math.ceil(units * fontSize)
}

export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  if (text === '') return ['']
  const lines: string[] = []
  let line = ''
  let width = 0
  for (const char of text) {
    const charWidth = charWidthUnits(char) * fontSize
    if (line !== '' && width + charWidth > maxWidth) {
      lines.push(line)
      line = char
      width = charWidth
    } else {
      line += char
      width += charWidth
    }
  }
  if (line !== '') lines.push(line)
  return lines
}

export function estimateBlockHeight(
  text: string,
  maxWidth: number,
  fontSize: number,
  lineHeight = 1.35,
): number {
  return Math.max(1, wrapText(text, maxWidth, fontSize).length) * fontSize * lineHeight
}
