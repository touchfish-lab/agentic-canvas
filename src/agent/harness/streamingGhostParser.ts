/**
 * 容错增量 JSON 虚影解析器（Issue #201，规格 streaming-ghost-preview）。
 *
 * 职责与约束：
 * - 仅针对 create_elements 与 create_scene 从不完整的 partialJson 中提取已闭合元素/节点；
 * - 容错处理截断字符串、未闭合数组/对象、转义引号（\"）、转义反斜杠（\\）及字符串内嵌套括号；
 * - 永不抛异常、不修改任何工具校验或执行逻辑、不写入 CanvasStore；
 * - 对 update_elements / delete_elements 等非创建类工具直接返回空数组。
 */

import type { Point, ShapeKind, Size } from '../../shared/element'
import type {
  StreamingGhostConnector,
  StreamingGhostElement,
  StreamingGhostNode,
} from '../../canvas/renderer/streamingGhost'

export type {
  StreamingGhostConnector,
  StreamingGhostElement,
  StreamingGhostNode,
} from '../../canvas/renderer/streamingGhost'

const VALID_SHAPE_KINDS = new Set<ShapeKind>([
  'rectangle',
  'circle',
  'diamond',
  'triangle',
  'hexagon',
  'star',
])

const DEFAULT_TEXT_SIZE: Size = { width: 200, height: 48 }
const DEFAULT_SHAPE_SIZE: Size = { width: 180, height: 80 }

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'
}

function skipWhitespace(src: string, index: number): number {
  let i = index
  while (i < src.length && isWhitespace(src[i]!)) {
    i += 1
  }
  return i
}

/**
 * 扫描从 startQuoteIndex（指向双引号 '"'）开始的 JSON 字符串结束引号索引。
 * 若字符串未闭合或尾部停在未完成转义符（如 `\`），返回 -1。
 */
function scanJsonStringEnd(src: string, startQuoteIndex: number): number {
  if (src[startQuoteIndex] !== '"') return -1
  let i = startQuoteIndex + 1
  while (i < src.length) {
    const ch = src[i]!
    if (ch === '\\') {
      // 转义序列至少需要两个字符；如果落到尾部说明字符串尚未传完
      if (i + 1 >= src.length) return -1
      i += 2
      continue
    }
    if (ch === '"') {
      return i
    }
    i += 1
  }
  return -1
}

/**
 * 扫描从 startIndex 开始的单个完整 JSON 值（对象、数组、字符串或基本类型）的结束索引（含）。
 * 若该值尚未闭合或处于流尾可能被截断，返回 -1。
 */
function scanJsonValueEnd(src: string, startIndex: number): number {
  const i = skipWhitespace(src, startIndex)
  if (i >= src.length) return -1
  const first = src[i]!

  if (first === '"') {
    return scanJsonStringEnd(src, i)
  }

  if (first === '{' || first === '[') {
    let depth = 0
    let cursor = i
    while (cursor < src.length) {
      const ch = src[cursor]!
      if (ch === '"') {
        const strEnd = scanJsonStringEnd(src, cursor)
        if (strEnd < 0) return -1
        cursor = strEnd + 1
        continue
      }
      if (ch === '{' || ch === '[') {
        depth += 1
      } else if (ch === '}' || ch === ']') {
        depth -= 1
        if (depth === 0) return cursor
        if (depth < 0) return -1
      }
      cursor += 1
    }
    return -1
  }

  // 基本类型（数字 / true / false / null）：必须遇到明确的后续分隔符才算完整，防止把 "12" 误判为终值
  let cursor = i
  while (cursor < src.length) {
    const ch = src[cursor]!
    if (ch === ',' || ch === '}' || ch === ']' || isWhitespace(ch)) {
      return cursor > i ? cursor - 1 : -1
    }
    cursor += 1
  }
  return -1
}

/**
 * 在顶层 JSON 对象中定位指定属性名对应值的起始索引（不要求该值自身已闭合）。
 * 若尚未到达该属性或前序值未闭合，返回 -1。
 */
function findTopLevelPropertyValueStart(src: string, targetKey: string): number {
  let cursor = skipWhitespace(src, 0)
  if (cursor >= src.length || src[cursor] !== '{') return -1
  cursor += 1

  while (cursor < src.length) {
    cursor = skipWhitespace(src, cursor)
    if (cursor >= src.length || src[cursor] === '}') return -1
    if (src[cursor] === ',') {
      cursor += 1
      continue
    }
    if (src[cursor] !== '"') return -1

    const keyEnd = scanJsonStringEnd(src, cursor)
    if (keyEnd < 0) return -1

    let key: unknown
    try {
      key = JSON.parse(src.slice(cursor, keyEnd + 1))
    } catch {
      return -1
    }
    cursor = skipWhitespace(src, keyEnd + 1)
    if (cursor >= src.length || src[cursor] !== ':') return -1
    const valueStart = skipWhitespace(src, cursor + 1)
    if (valueStart >= src.length) return -1

    if (key === targetKey) {
      return valueStart
    }

    const valueEnd = scanJsonValueEnd(src, valueStart)
    if (valueEnd < 0) return -1
    cursor = valueEnd + 1
  }

  return -1
}

/**
 * 从位于 arrayStartIndex（指向 '['）的数组中提取全部已完整闭合的直接元素。
 * 一旦遇到截断项或语法不完整的尾部立即停止，保证此前完整项稳定返回。
 */
function extractCompleteArrayItems(src: string, arrayStartIndex: number): unknown[] {
  if (arrayStartIndex < 0 || src[arrayStartIndex] !== '[') return []
  const items: unknown[] = []
  let cursor = arrayStartIndex + 1

  while (cursor < src.length) {
    cursor = skipWhitespace(src, cursor)
    if (cursor >= src.length || src[cursor] === ']') break

    const itemEnd = scanJsonValueEnd(src, cursor)
    if (itemEnd < 0) break

    const slice = src.slice(cursor, itemEnd + 1)
    try {
      items.push(JSON.parse(slice))
    } catch {
      break
    }

    cursor = skipWhitespace(src, itemEnd + 1)
    if (cursor >= src.length || src[cursor] === ']') break
    if (src[cursor] === ',') {
      cursor += 1
      continue
    }
    break
  }

  return items
}

function extractCompleteStringField(src: string, key: string): string | undefined {
  const start = findTopLevelPropertyValueStart(src, key)
  if (start < 0 || src[start] !== '"') return undefined
  const end = scanJsonStringEnd(src, start)
  if (end < 0) return undefined
  try {
    const parsed: unknown = JSON.parse(src.slice(start, end + 1))
    return typeof parsed === 'string' && parsed.trim() !== '' ? parsed.trim() : undefined
  } catch {
    return undefined
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readFinitePoint(raw: unknown): Point | null {
  if (!isPlainObject(raw)) return null
  const { x, y } = raw
  if (typeof x !== 'number' || !Number.isFinite(x)) return null
  if (typeof y !== 'number' || !Number.isFinite(y)) return null
  return { x, y }
}

function readPositiveSize(raw: unknown, fallback: Size): Size {
  if (!isPlainObject(raw)) return fallback
  const { width, height } = raw
  if (
    typeof width === 'number' &&
    Number.isFinite(width) &&
    width > 0 &&
    typeof height === 'number' &&
    Number.isFinite(height) &&
    height > 0
  ) {
    return { width, height }
  }
  return fallback
}

function centerOf(position: Point, size: Size): Point {
  return {
    x: position.x + size.width / 2,
    y: position.y + size.height / 2,
  }
}

function parseCreateElementsGhosts(partialJson: string, callId: string): StreamingGhostElement[] {
  const arrayStart = findTopLevelPropertyValueStart(partialJson, 'elements')
  if (arrayStart < 0) return []
  const items = extractCompleteArrayItems(partialJson, arrayStart)
  const ghosts: StreamingGhostElement[] = []
  const nodesByTempId = new Map<string, { readonly position: Point; readonly size: Size }>()

  items.forEach((raw, index) => {
    if (!isPlainObject(raw)) return
    const kind = raw.kind
    const tempId = typeof raw.tempId === 'string' && raw.tempId !== '' ? raw.tempId : undefined

    if (kind === 'text' || kind === 'shape') {
      const position = readFinitePoint(raw.position)
      if (position === null) return
      const size = readPositiveSize(
        raw.size,
        kind === 'text' ? DEFAULT_TEXT_SIZE : DEFAULT_SHAPE_SIZE,
      )
      const rawShapeKind = raw.shapeKind
      const shapeKind =
        kind === 'shape' &&
        typeof rawShapeKind === 'string' &&
        VALID_SHAPE_KINDS.has(rawShapeKind as ShapeKind)
          ? (rawShapeKind as ShapeKind)
          : kind === 'shape'
            ? 'rectangle'
            : undefined
      const text = typeof raw.text === 'string' ? raw.text : undefined
      const node: StreamingGhostNode = {
        kind: 'node',
        key: `${callId}:el:${tempId ?? index}`,
        callId,
        toolName: 'create_elements',
        elementType: kind,
        ...(shapeKind === undefined ? {} : { shapeKind }),
        position,
        size,
        ...(text === undefined ? {} : { text }),
      }
      ghosts.push(node)
      if (tempId !== undefined) {
        nodesByTempId.set(tempId, { position, size })
      }
      return
    }

    if (kind === 'connector') {
      const fromTempId = typeof raw.fromTempId === 'string' ? raw.fromTempId : undefined
      const toTempId = typeof raw.toTempId === 'string' ? raw.toTempId : undefined
      if (fromTempId === undefined || toTempId === undefined) return
      const fromNode = nodesByTempId.get(fromTempId)
      const toNode = nodesByTempId.get(toTempId)
      if (fromNode === undefined || toNode === undefined) return
      const connector: StreamingGhostConnector = {
        kind: 'connector',
        key: `${callId}:conn:${tempId ?? index}`,
        callId,
        toolName: 'create_elements',
        fromPoint: centerOf(fromNode.position, fromNode.size),
        toPoint: centerOf(toNode.position, toNode.size),
      }
      ghosts.push(connector)
    }
  })

  return ghosts
}

function summarizeSceneCardLabel(raw: unknown): string | null {
  if (typeof raw === 'string') {
    return raw.trim() === '' ? null : raw.trim()
  }
  if (Array.isArray(raw)) {
    const cells = raw
      .filter((cell): cell is string => typeof cell === 'string' && cell.trim() !== '')
      .slice(0, 2)
    return cells.length > 0 ? cells.join(' · ') : null
  }
  if (!isPlainObject(raw)) return null

  const year = typeof raw.year === 'string' ? raw.year.trim() : ''
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  const label = typeof raw.label === 'string' ? raw.label.trim() : ''
  const value = typeof raw.value === 'string' ? raw.value.trim() : ''
  const detail = typeof raw.detail === 'string' ? raw.detail.trim() : ''
  const text = typeof raw.text === 'string' ? raw.text.trim() : ''

  if (year !== '') {
    const body = title !== '' ? title : detail
    return body !== '' ? `${year} · ${body}` : year
  }
  if (label !== '' && value !== '') return `${label}: ${value}`
  if (label !== '') return label
  if (title !== '') return title
  if (text !== '') return text
  if (detail !== '') return detail
  return null
}

function parseCreateSceneGhosts(partialJson: string, callId: string): StreamingGhostElement[] {
  const ghosts: StreamingGhostElement[] = []
  const title = extractCompleteStringField(partialJson, 'title')
  const root = extractCompleteStringField(partialJson, 'root')

  if (title !== undefined) {
    ghosts.push({
      kind: 'node',
      key: `${callId}:scene:title`,
      callId,
      toolName: 'create_scene',
      elementType: 'text',
      position: { x: 100, y: 72 },
      size: { width: 520, height: 48 },
      text: title,
    })
  }

  if (root !== undefined) {
    ghosts.push({
      kind: 'node',
      key: `${callId}:scene:root`,
      callId,
      toolName: 'create_scene',
      elementType: 'shape',
      shapeKind: 'rectangle',
      position: { x: 100, y: 140 },
      size: { width: 240, height: 72 },
      text: root,
    })
  }

  const cardFields = ['branches', 'events', 'specs', 'stats', 'rows', 'nodes', 'steps'] as const
  const cardLabels: { readonly field: string; readonly idx: number; readonly label: string }[] = []

  for (const field of cardFields) {
    const start = findTopLevelPropertyValueStart(partialJson, field)
    if (start < 0) continue
    const items = extractCompleteArrayItems(partialJson, start)
    items.forEach((item, idx) => {
      const summary = summarizeSceneCardLabel(item)
      if (summary !== null) {
        cardLabels.push({ field, idx, label: summary })
      }
    })
  }

  const startY = root !== undefined ? 240 : title !== undefined ? 148 : 96
  const cols = 3
  const cardWidth = 220
  const cardHeight = 76
  const gapX = 28
  const gapY = 24

  cardLabels.forEach((entry, order) => {
    const col = order % cols
    const row = Math.floor(order / cols)
    ghosts.push({
      kind: 'node',
      key: `${callId}:scene:${entry.field}:${entry.idx}`,
      callId,
      toolName: 'create_scene',
      elementType: 'shape',
      shapeKind: 'rectangle',
      position: {
        x: 100 + col * (cardWidth + gapX),
        y: startY + row * (cardHeight + gapY),
      },
      size: { width: cardWidth, height: cardHeight },
      text: entry.label,
    })
  })

  return ghosts
}

/**
 * 从流式到达的部分工具参数中容错提取已完整的虚影元素列表。
 * 仅处理 create_elements 与 create_scene；其余工具返回空列表。
 */
export function parseStreamingToolGhosts(
  toolName: string,
  partialJson: string,
  callId = 'streaming',
): readonly StreamingGhostElement[] {
  if (partialJson.trim() === '') return []
  if (toolName === 'create_elements') {
    return parseCreateElementsGhosts(partialJson, callId)
  }
  if (toolName === 'create_scene') {
    return parseCreateSceneGhosts(partialJson, callId)
  }
  return []
}
