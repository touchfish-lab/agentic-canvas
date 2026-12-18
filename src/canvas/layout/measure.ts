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

// 代码围栏、行内代码、路径和字符串中的标签保留原文。
const protectedLabelParts =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|``[^`]*``|`[^`]*`|[A-Za-z]:\\[^\s]+|"[^"\n]*<br[ \t]*\/?>[^"\n]*"|'[^'\n]*<br[ \t]*\/?>[^'\n]*')/gi

function transformLabel(text: string, transform: (part: string) => string): string {
  return text
    .split(protectedLabelParts)
    .map((part, i) => (i % 2 ? part : transform(part)))
    .join('')
}

export function normalizeLabel(text: string): string {
  const decoded = decodeHtmlEntities(text)
  // 解码后可能出现换行标签、引号或路径，按最终文字重新判定保护范围。
  return transformLabel(decoded, (part) =>
    part.replace(/(?<!\\)(?:\\n|<[bB][rR][ \t]*\/?>)/g, '\n'),
  )
}

/** 将用户提供的 HTML 字符引用还原为画布中应显示的文字。 */
export function decodeHtmlEntities(text: string): string {
  return text.includes('&') && text.includes(';') ? transformLabel(text, decodeEntities) : text
}

const namedEntities = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00a0'],
])

function entityValue(name: string): string | undefined {
  if (!name.startsWith('#')) return namedEntities.get(name.toLowerCase())
  if (!/^#(?:x[\da-f]+|\d+)$/i.test(name)) return undefined
  const codePoint = Number(name.slice(1).replace(/^x/i, '0x'))
  if (codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff))
    return undefined
  return String.fromCodePoint(codePoint)
}

function decodeEntities(text: string): string {
  // 解出的 & 或分号仍可能组成引用。只回看待闭合的片段，避免深层转义反复扫描全文。
  const chars: string[] = []
  const starts: number[] = []
  for (let char of text) {
    while (char === ';' && starts.length) {
      const start = starts.pop()!
      const value = entityValue(chars.slice(start + 1).join(''))
      if (value === undefined) {
        starts.length = 0
        break
      }
      chars.length = start
      char = value
    }
    if (char === '&') starts.push(chars.length)
    chars.push(char)
  }
  return chars.join('')
}

// 方括号内的维度与短函数式优先整体换行，点乘的后缀属于同一公式。
const expression = /(\[[^\]\n]{1,48}\]|\b\w+\([^()\n]{1,48}\)(?:·\w+)?)/gu
const labelToken = new RegExp(expression.source + '|\\w+|.', 'gu')

/** 奇数位是需要作为整体换行的表达式，偶数位保留原有空白和换行。 */
export function splitLabelExpressions(text: string): string[] {
  return text.split(expression)
}

export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  return text.split(/\r?\n/).flatMap((paragraph) => {
    const tokens = paragraph.match(labelToken) ?? []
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
  if (!Number.isFinite(font) || font <= 0) font = 14
  const scale = diamond ? 2 : 1
  // 矩形两边各内缩 4px，标签另有 8px 内边距。菱形使用中央半宽、半高的内接区域。
  const padX = diamond ? 16 : 24
  const padY = diamond ? 12 : 20
  let width = Math.max(size.width, diamond ? 164 : 0)
  for (const token of text.match(labelToken) ?? []) {
    if (token.length < 2) continue
    // 过长的连续串由浏览器折行，不把整段代码撑成一个极宽的节点。
    const required = Math.min(font * 16, estimateTextWidth(token, font))
    width = Math.max(width, Math.ceil((required + padX) * scale))
  }
  const usable = Math.max(1, width / scale - padX)
  const lines = wrapText(text, usable, font).reduce(
    (count, line) => count + Math.max(1, Math.ceil(estimateTextWidth(line, font) / usable)),
    0,
  )
  if (!diamond && lines < 2 && width === size.width) {
    // 空形状和原本已能放下一行的紧凑标签保留手动尺寸。
    const available = size.height - (size.height <= 42 ? 8 : padY)
    if (!text.trim() || font * 1.35 <= available) return size
  }
  const height = Math.max(
    size.height,
    Math.ceil((lines * font * 1.35 + padY) * scale),
    diamond ? Math.ceil(width / 2.1) : 0,
  )
  return { width: diamond ? Math.max(width, Math.ceil(height * 1.35)) : width, height }
}

export function containerTitleHeight(fontSize: number, text: string, width: number): number {
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14
  return Math.max(
    32,
    Math.ceil(estimateBlockHeight(text, Math.max(size, width - 24), size, 1.5) + 12),
  )
}

export function estimateBlockHeight(
  text: string,
  maxWidth: number,
  fontSize: number,
  lineHeight = 1.35,
): number {
  const lines = wrapText(normalizeLabel(text), maxWidth, fontSize).reduce(
    (count, line) =>
      count + Math.max(1, Math.ceil(estimateTextWidth(line, fontSize) / Math.max(1, maxWidth))),
    0,
  )
  return lines * fontSize * lineHeight
}
