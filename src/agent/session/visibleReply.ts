// 仅处理助手消息。协议占位可能跨多个流式片段，整段合并后再过滤。
const placeholder = /\[System: Empty message content sanitised to satisfy protocol\]/gi
const field =
  /\b(strokeStyle|shapeKind|pathStyle|strokeWidth)\s*[:=]\s*["']?[\w.-]+["']?|(?:\b([xy])\s*[:=]|([宽高])\s*[:：=]?)\s*-?\d+(?:\.\d+)?(?:px)?/gi

/** 模型回显运行时或历史中的工具结果。普通 JSON 可能是用户要求解释的示例。 */
function isToolResult(line: string) {
  const payload = line.replace(/^output:\s*/, '')
  if (!payload.startsWith('{') || !payload.endsWith('}')) return false
  try {
    const value = JSON.parse(payload) as Record<string, unknown>
    return (
      (Array.isArray(value.affectedIds) &&
        (Array.isArray(value.actualNonMentionedElements) || Array.isArray(value.roadmapLinks))) ||
      (Array.isArray(value.layoutWarnings) &&
        (line !== payload || Object.keys(value).length === 1)) ||
      (typeof value.callId === 'string' &&
        typeof value.toolName === 'string' &&
        typeof value.ok === 'boolean')
    )
  } catch {
    return false
  }
}

function cleanReceipt(line: string) {
  const trimmed = line.trim()
  if (isToolResult(trimmed)) return ''
  // 只识别整行字段回执。普通句子里的坐标和样式名可能正是要解释的内容。
  const fields = trimmed.replace(/^(?:已完成\s*)?(?:位置|坐标|尺寸|样式)?[:：]?\s*/, '')
  const keys = new Set<string>()
  const rest = fields.replace(field, (_, style, axis, size) => {
    keys.add(style ? 'style' : (axis ?? size).toLowerCase())
    return ''
  })
  if (
    /^[\s,，、。;；]*$/.test(rest) &&
    (keys.has('style') || (keys.has('x') && keys.has('y')) || (keys.has('宽') && keys.has('高')))
  ) {
    return trimmed.startsWith('已完成') ? '已完成' : ''
  }
  // 将画布的线型回执改为语义描述，不替换技术说明中独立出现的字段。
  return line
    .replace(/^(虚线(?:目前)?以)\s*strokeStyle:\s*dashed\s*和(?=.+表现)/, '$1')
    .replace(/`?layoutWarnings`?\s*为空(?=[，。；！、\s]|$)/g, '本次检查未发现布局冲突')
    .replace(
      /`?actualNonMentioned(?:Elements|Ids)`?\s*为空(?=[，。；！、\s]|$)/g,
      '其余原有元素保持原样',
    )
    .replace(/以\s*`?anchorId`?\s*指向(?=(?:各自的|对应的)?目标节点)/g, '关联到')
}

export function visibleReply(text: string) {
  // 按行识别围栏，未闭合的流式代码也保持原样。行内代码不符合整行回执格式。
  let fence = ''
  const lines = text.replace(placeholder, '').split('\n')
  const visible: string[] = []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    const trimmed = line.trim()
    if (fence) {
      if (trimmed.startsWith(fence) && /^(?:`+|~+)$/.test(trimmed)) fence = ''
      visible.push(line)
      continue
    }
    const marker = trimmed.match(/^(`{3,}|~{3,})/)
    if (marker) {
      fence = marker[0]
      visible.push(line)
      continue
    }
    if (/^<canvas_context>\s*\{.*\}\s*<\/canvas_context>$/.test(trimmed)) continue
    // renderCanvasContext 将标签独占一行。孤立的起始标签不能吞掉后面的正文。
    if (trimmed === '<canvas_context>' && lines[index + 1]?.trimStart().startsWith('{')) {
      const end = lines.indexOf('</canvas_context>', index + 2)
      if (end > index && lines[end - 1]?.trimEnd().endsWith('}')) {
        index = end
        continue
      }
    }
    const result = cleanReceipt(line)
    if (result || !trimmed) visible.push(result)
  }
  return visible.join('\n').trim()
}
