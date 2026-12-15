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

// 保留代码围栏、行内代码、路径和显式转义的反斜杠。
export function normalizeLabel(text: string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`]*`|[A-Za-z]:\\[^\s]+)/g)
    .map((part, i) => (i % 2 ? part : part.replace(/(?<!\\)\\n/g, '\n')))
    .join('')
}

export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  return text.split(/\r?\n/).flatMap((paragraph) => {
    const tokens = paragraph.match(/\[[^\]\n]{1,48}\]|[\w]+(?:\([^()\n]{1,48}\))?|./gu) ?? []
    const lines: string[][] = [[]]
    let width = 0
    for (const token of tokens) {
      const advance = estimateTextWidth(token, fontSize)
      if (width && width + advance > maxWidth && !/^[，。！？、；：）)\]】]/u.test(token)) {
        lines.push([])
        width = 0
      }
      lines.at(-1)!.push(token)
      width += advance
    }
    const last = lines.at(-1)!,
      prev = lines.at(-2)
    if (
      prev &&
      prev.length > 2 &&
      last.join('').trim().length <= 2 &&
      estimateTextWidth(prev.at(-1)! + last.join(''), fontSize) <= maxWidth
    )
      last.unshift(prev.pop()!)
    return lines.map((line) => line.join(''))
  })
}

export function fitCard(
  size: { width: number; height: number },
  text: string,
  diamond: boolean,
  font = 14,
) {
  const width = diamond ? Math.max(164, size.width) : size.width
  const lines = wrapText(text, width * (diamond ? 0.5 : 1) - 24, font).length
  if (!diamond && lines < 2) return size
  const height = Math.max(
    size.height,
    Math.ceil((lines * font * 1.35 + 16) * (diamond ? 2 : 1)),
    diamond ? Math.ceil(width / 2.1) : 0,
  )
  return { width: diamond ? Math.max(width, Math.ceil(height * 1.35)) : width, height }
}

export function estimateBlockHeight(
  text: string,
  maxWidth: number,
  fontSize: number,
  lineHeight = 1.35,
): number {
  return Math.max(1, wrapText(text, maxWidth, fontSize).length) * fontSize * lineHeight
}
