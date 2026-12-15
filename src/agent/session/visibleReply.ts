// 仅处理助手消息。协议占位可能跨多个流式片段，整段合并后再过滤。
const internalStyle =
  /\b(?:strokeStyle|shapeKind|pathStyle|strokeWidth)\s*[:=]\s*["']?[\w.-]+["']?/g
const coordinate = /\b[xy]\s*[:=]\s*-?\d+(?:\.\d+)?(?:px)?/gi

function cleanProse(text: string) {
  // 只有成对的画布坐标或带样式回执的坐标才按内部数据处理，保留正文中的单个变量赋值。
  const coords = text.match(coordinate) ?? []
  const paired = new Set(coords.map((value) => value[0]?.toLowerCase())).size === 2
  const stripped = text.replace(internalStyle, '')
  return paired || stripped !== text ? stripped.replace(coordinate, '') : stripped
}

export function visibleReply(text: string) {
  return text
    .replace(/\[System: Empty message content sanitised to satisfy protocol\]/gi, '')
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((s, i) => (i % 2 ? s : s.split('\n').map(cleanProse).join('\n')))
    .join('')
    .trim()
}
