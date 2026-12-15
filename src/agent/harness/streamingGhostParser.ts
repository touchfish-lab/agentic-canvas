/**
 * 容错增量 JSON 虚影解析器（Issue #201，规格 streaming-ghost-preview）。
 *
 * 职责与约束：
 * - 仅针对 create_elements 与 create_scene 从不完整的 partialJson 中提取已闭合元素/节点；
 * - 容错处理截断字符串、未闭合数组/对象、转义引号（\"）、转义反斜杠（\\）及字符串内嵌套括号；
 * - 两遍扫描确保连线即使排在节点前也能随同批节点一起生成连线虚影；
 * - 对非字符串输入、超长输出与超长文本做安全上限与截断，永不抛异常、不写入 CanvasStore；
 * - 提供按 callId 维护游标的增量解析器，避免每个 delta 全量重扫已闭合元素（消除 O(n²)）。
 */

import { previewLayeredElements } from '../../tools/builtin/create-elements'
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

/** 单次工具调用最多生成的虚影数量上限（防止失控输出放大 DOM 与内存） */
export const MAX_STREAMING_GHOSTS = 80
/** 单个虚影节点保留的文本最大字符数 */
export const MAX_GHOST_TEXT_LENGTH = 120
/** 单次容错扫描的 partialJson 最大字符数上限 */
const MAX_PARTIAL_JSON_LENGTH = 512_000

const SCENE_CARD_FIELDS = [
  'branches',
  'events',
  'specs',
  'stats',
  'rows',
  'nodes',
  'steps',
] as const
const SCENE_TOP_LEVEL_KEYS = new Set<string>(['title', 'root', ...SCENE_CARD_FIELDS])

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

function truncateGhostText(raw: string): string {
  if (raw.length <= MAX_GHOST_TEXT_LENGTH) return raw
  return raw.slice(0, MAX_GHOST_TEXT_LENGTH)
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
 * 单遍扫描顶层 JSON 对象，一次性收集目标属性集合各自的值起始索引（不要求该值自身已闭合）。
 * 相比逐字段多次从头扫描，显著降低 create_scene 多字段解析开销。
 */
function scanTopLevelProperties(src: string, wantedKeys: ReadonlySet<string>): Map<string, number> {
  const found = new Map<string, number>()
  let cursor = skipWhitespace(src, 0)
  if (cursor >= src.length || src[cursor] !== '{') return found
  cursor += 1

  while (cursor < src.length && found.size < wantedKeys.size) {
    cursor = skipWhitespace(src, cursor)
    if (cursor >= src.length || src[cursor] === '}') break
    if (src[cursor] === ',') {
      cursor += 1
      continue
    }
    if (src[cursor] !== '"') break

    const keyEnd = scanJsonStringEnd(src, cursor)
    if (keyEnd < 0) break

    let key: unknown
    try {
      key = JSON.parse(src.slice(cursor, keyEnd + 1))
    } catch {
      break
    }
    cursor = skipWhitespace(src, keyEnd + 1)
    if (cursor >= src.length || src[cursor] !== ':') break
    const valueStart = skipWhitespace(src, cursor + 1)
    if (valueStart >= src.length) break

    if (typeof key === 'string' && wantedKeys.has(key) && !found.has(key)) {
      found.set(key, valueStart)
      if (found.size >= wantedKeys.size) break
    }

    const valueEnd = scanJsonValueEnd(src, valueStart)
    if (valueEnd < 0) break
    cursor = valueEnd + 1
  }

  return found
}

interface ArrayScanState {
  nextCursor: number
  closed: boolean
  readonly items: unknown[]
}

/**
 * 从游标位置继续扫描数组中已完整闭合的直接元素，支持增量续扫与上限提前截断。
 */
function advanceCompleteArrayItems(src: string, state: ArrayScanState, maxItems: number): boolean {
  if (state.closed || state.items.length >= maxItems) return false
  let cursor = state.nextCursor
  let added = false

  while (cursor < src.length && state.items.length < maxItems) {
    cursor = skipWhitespace(src, cursor)
    if (cursor >= src.length) break
    if (src[cursor] === ']') {
      state.closed = true
      state.nextCursor = cursor + 1
      break
    }
    // 连续逗号（含上次停在元素之后、本次补来逗号的增量场景）在主循环内迭代消费，
    // 绝不递归补扫：畸形 partialJson 的长逗号序列不会打爆调用栈。
    if (src[cursor] === ',') {
      cursor += 1
      state.nextCursor = cursor
      continue
    }

    const itemEnd = scanJsonValueEnd(src, cursor)
    if (itemEnd < 0) break

    const slice = src.slice(cursor, itemEnd + 1)
    try {
      state.items.push(JSON.parse(slice))
      added = true
    } catch {
      state.closed = true
      break
    }

    const afterItem = skipWhitespace(src, itemEnd + 1)
    if (afterItem >= src.length) {
      // 当前元素已闭合，但后续是逗号还是闭合中括号尚未到达：保留游标在元素之后，避免下次重复解析同一项
      state.nextCursor = itemEnd + 1
      break
    }
    if (src[afterItem] === ']') {
      state.closed = true
      state.nextCursor = afterItem + 1
      break
    }
    if (src[afterItem] === ',') {
      cursor = afterItem + 1
      state.nextCursor = cursor
      continue
    }
    state.closed = true
    break
  }

  // 上次停在元素之后且本次补来了闭合中括号时，同样在主循环之外收敛游标。
  if (!state.closed && state.items.length < maxItems) {
    const peek = skipWhitespace(src, state.nextCursor)
    if (peek < src.length && src[peek] === ']') {
      state.closed = true
      state.nextCursor = peek + 1
    }
  }

  return added
}

function extractCompleteArrayItems(
  src: string,
  arrayStartIndex: number,
  maxItems = MAX_STREAMING_GHOSTS,
): unknown[] {
  if (arrayStartIndex < 0 || src[arrayStartIndex] !== '[') return []
  const state: ArrayScanState = {
    nextCursor: arrayStartIndex + 1,
    closed: false,
    items: [],
  }
  advanceCompleteArrayItems(src, state, maxItems)
  return state.items
}

function extractStringAt(src: string, start: number | undefined): string | undefined {
  if (start === undefined || start < 0 || src[start] !== '"') return undefined
  const end = scanJsonStringEnd(src, start)
  if (end < 0) return undefined
  try {
    const parsed: unknown = JSON.parse(src.slice(start, end + 1))
    return typeof parsed === 'string' && parsed.trim() !== ''
      ? truncateGhostText(parsed.trim())
      : undefined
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

/**
 * 将已闭合的 create_elements 数组项映射为虚影列表。
 * 采用两遍扫描：先收集全部 text/shape 节点与 tempId 几何，再解析 connector，
 * 保证即使模型把连线排在节点之前，两端节点齐备后仍能生成连线虚影。
 */
function buildCreateElementsGhosts(
  items: readonly unknown[],
  callId: string,
): StreamingGhostElement[] {
  const ghosts: StreamingGhostElement[] = []
  const nodesByTempId = new Map<string, { readonly position: Point; readonly size: Size }>()
  const pendingConnectors: { readonly raw: Record<string, unknown>; readonly index: number }[] = []

  // 第一遍：收集节点虚影与 tempId -> 几何映射
  for (let index = 0; index < items.length; index += 1) {
    const raw = items[index]
    if (!isPlainObject(raw)) continue
    const kind = raw.kind
    const tempId = typeof raw.tempId === 'string' && raw.tempId !== '' ? raw.tempId : undefined

    if (kind === 'text' || kind === 'shape') {
      const position = readFinitePoint(raw.position)
      if (position === null) continue
      const size = readPositiveSize(
        raw.size,
        kind === 'text' ? DEFAULT_TEXT_SIZE : DEFAULT_SHAPE_SIZE,
      )
      if (tempId !== undefined) {
        nodesByTempId.set(tempId, { position, size })
      }
      if (ghosts.length >= MAX_STREAMING_GHOSTS) continue
      const rawShapeKind = raw.shapeKind
      const shapeKind =
        kind === 'shape' &&
        typeof rawShapeKind === 'string' &&
        VALID_SHAPE_KINDS.has(rawShapeKind as ShapeKind)
          ? (rawShapeKind as ShapeKind)
          : kind === 'shape'
            ? 'rectangle'
            : undefined
      const text = typeof raw.text === 'string' ? truncateGhostText(raw.text) : undefined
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
      continue
    }

    if (kind === 'connector') {
      pendingConnectors.push({ raw, index })
    }
  }

  // 第二遍：解析同批连线虚影（允许连线在 elements 中早于节点出现）
  for (const { raw, index } of pendingConnectors) {
    if (ghosts.length >= MAX_STREAMING_GHOSTS) break
    const tempId = typeof raw.tempId === 'string' && raw.tempId !== '' ? raw.tempId : undefined
    const fromTempId = typeof raw.fromTempId === 'string' ? raw.fromTempId : undefined
    const toTempId = typeof raw.toTempId === 'string' ? raw.toTempId : undefined
    if (fromTempId === undefined || toTempId === undefined) continue
    const fromNode = nodesByTempId.get(fromTempId)
    const toNode = nodesByTempId.get(toTempId)
    if (fromNode === undefined || toNode === undefined) continue
    // 保留引用键以消除坐标相同的端点歧义，中心点兼容旧预览。
    const connector: StreamingGhostConnector & { fromKey: string; toKey: string } = {
      fromKey: `${callId}:el:${fromTempId}`,
      toKey: `${callId}:el:${toTempId}`,
      kind: 'connector',
      key: `${callId}:conn:${tempId ?? index}`,
      callId,
      toolName: 'create_elements',
      fromPoint: centerOf(fromNode.position, fromNode.size),
      toPoint: centerOf(toNode.position, toNode.size),
    }
    ghosts.push(connector)
  }

  return ghosts
}

const ELEMENTS_KEY_SET = new Set<string>(['elements', 'layout'])

function parseCreateElementsGhosts(partialJson: string, callId: string): StreamingGhostElement[] {
  const props = scanTopLevelProperties(partialJson, ELEMENTS_KEY_SET)
  const arrayStart = props.get('elements')
  if (arrayStart === undefined) return []
  // 留出一定余量给可能包含连线的数组项，再由 buildCreateElementsGhosts 严格截断至 MAX_STREAMING_GHOSTS
  const items = extractCompleteArrayItems(partialJson, arrayStart, MAX_STREAMING_GHOSTS * 2)
  return buildCreateElementsGhosts(
    previewLayeredElements(items, extractStringAt(partialJson, props.get('layout'))),
    callId,
  )
}

function summarizeSceneCardLabel(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return trimmed === '' ? null : truncateGhostText(trimmed)
  }
  if (Array.isArray(raw)) {
    const cells = raw
      .filter((cell): cell is string => typeof cell === 'string' && cell.trim() !== '')
      .slice(0, 2)
    return cells.length > 0 ? truncateGhostText(cells.join(' · ')) : null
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
    return truncateGhostText(body !== '' ? `${year} · ${body}` : year)
  }
  if (label !== '' && value !== '') return truncateGhostText(`${label}: ${value}`)
  if (label !== '') return truncateGhostText(label)
  if (title !== '') return truncateGhostText(title)
  if (text !== '') return truncateGhostText(text)
  if (detail !== '') return truncateGhostText(detail)
  return null
}

function parseCreateSceneGhosts(partialJson: string, callId: string): StreamingGhostElement[] {
  const props = scanTopLevelProperties(partialJson, SCENE_TOP_LEVEL_KEYS)
  const ghosts: StreamingGhostElement[] = []
  const title = extractStringAt(partialJson, props.get('title'))
  const root = extractStringAt(partialJson, props.get('root'))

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

  if (root !== undefined && ghosts.length < MAX_STREAMING_GHOSTS) {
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

  const remainingBudget = MAX_STREAMING_GHOSTS - ghosts.length
  if (remainingBudget <= 0) return ghosts

  const cardLabels: { readonly field: string; readonly idx: number; readonly label: string }[] = []

  for (const field of SCENE_CARD_FIELDS) {
    if (cardLabels.length >= remainingBudget) break
    const start = props.get(field)
    if (start === undefined) continue
    const items = extractCompleteArrayItems(partialJson, start, remainingBudget - cardLabels.length)
    for (let idx = 0; idx < items.length; idx += 1) {
      if (cardLabels.length >= remainingBudget) break
      const summary = summarizeSceneCardLabel(items[idx])
      if (summary !== null) {
        cardLabels.push({ field, idx, label: summary })
      }
    }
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
 * 仅处理 create_elements 与 create_scene；其余工具或非法输入返回空列表。
 */
export function parseStreamingToolGhosts(
  toolName: string,
  partialJson: string,
  callId = 'streaming',
): readonly StreamingGhostElement[] {
  if (typeof toolName !== 'string' || typeof partialJson !== 'string') return []
  const bounded =
    partialJson.length > MAX_PARTIAL_JSON_LENGTH
      ? partialJson.slice(0, MAX_PARTIAL_JSON_LENGTH)
      : partialJson
  if (bounded.trim() === '') return []
  if (toolName === 'create_elements') {
    return parseCreateElementsGhosts(bounded, callId)
  }
  if (toolName === 'create_scene') {
    return parseCreateSceneGhosts(bounded, callId)
  }
  return []
}

interface IncrementalElementsSession {
  readonly toolName: 'create_elements'
  lastLength: number
  layout?: string
  arrayStart: number
  arrayState: ArrayScanState | null
  ghosts: readonly StreamingGhostElement[]
}

interface IncrementalSceneSession {
  readonly toolName: 'create_scene'
  lastLength: number
  title: string | undefined
  root: string | undefined
  readonly fieldStates: Map<string, ArrayScanState>
  readonly propsFound: Map<string, number>
  ghosts: readonly StreamingGhostElement[]
}

type IncrementalCallSession = IncrementalElementsSession | IncrementalSceneSession

export interface IncrementalStreamingGhostParser {
  /** 喂入最新累计 partialJson，返回当前虚影及本分片是否产生了新虚影变化 */
  update(
    callId: string,
    toolName: string,
    partialJson: string,
  ): { readonly ghosts: readonly StreamingGhostElement[]; readonly changed: boolean }
  delete(callId: string): void
  clear(): void
}

/**
 * 带增量游标缓存的流式虚影解析器（供 useAgentHarness 在高频 delta 场景下使用）。
 * 当同一 callId 的 partialJson 单调追加时，仅从上次扫描游标继续解析新闭合的元素，
 * 避免每收到几个字节就从头重扫并重解析全部已闭合元素。
 */
export function createIncrementalStreamingGhostParser(): IncrementalStreamingGhostParser {
  const sessions = new Map<string, IncrementalCallSession>()

  function buildSceneGhostsFromSession(
    callId: string,
    session: IncrementalSceneSession,
  ): StreamingGhostElement[] {
    const ghosts: StreamingGhostElement[] = []
    if (session.title !== undefined) {
      ghosts.push({
        kind: 'node',
        key: `${callId}:scene:title`,
        callId,
        toolName: 'create_scene',
        elementType: 'text',
        position: { x: 100, y: 72 },
        size: { width: 520, height: 48 },
        text: session.title,
      })
    }
    if (session.root !== undefined && ghosts.length < MAX_STREAMING_GHOSTS) {
      ghosts.push({
        kind: 'node',
        key: `${callId}:scene:root`,
        callId,
        toolName: 'create_scene',
        elementType: 'shape',
        shapeKind: 'rectangle',
        position: { x: 100, y: 140 },
        size: { width: 240, height: 72 },
        text: session.root,
      })
    }
    const remainingBudget = MAX_STREAMING_GHOSTS - ghosts.length
    if (remainingBudget <= 0) return ghosts

    const cardLabels: { readonly field: string; readonly idx: number; readonly label: string }[] =
      []
    for (const field of SCENE_CARD_FIELDS) {
      if (cardLabels.length >= remainingBudget) break
      const state = session.fieldStates.get(field)
      if (state === undefined) continue
      for (let idx = 0; idx < state.items.length; idx += 1) {
        if (cardLabels.length >= remainingBudget) break
        const summary = summarizeSceneCardLabel(state.items[idx])
        if (summary !== null) {
          cardLabels.push({ field, idx, label: summary })
        }
      }
    }

    const startY = session.root !== undefined ? 240 : session.title !== undefined ? 148 : 96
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

  return {
    update(callId, toolName, partialJson) {
      if (typeof toolName !== 'string' || typeof partialJson !== 'string') {
        return { ghosts: [], changed: false }
      }
      if (toolName !== 'create_elements' && toolName !== 'create_scene') {
        return { ghosts: [], changed: false }
      }
      const bounded =
        partialJson.length > MAX_PARTIAL_JSON_LENGTH
          ? partialJson.slice(0, MAX_PARTIAL_JSON_LENGTH)
          : partialJson
      if (bounded.trim() === '') {
        return { ghosts: [], changed: false }
      }

      if (toolName === 'create_elements') {
        let session = sessions.get(callId)
        if (
          session === undefined ||
          session.toolName !== 'create_elements' ||
          bounded.length < session.lastLength
        ) {
          session = {
            toolName: 'create_elements',
            lastLength: 0,
            arrayStart: -1,
            arrayState: null,
            ghosts: [],
          }
          sessions.set(callId, session)
        }
        session.lastLength = bounded.length

        if (session.arrayStart < 0) {
          const props = scanTopLevelProperties(bounded, ELEMENTS_KEY_SET)
          const start = props.get('elements')
          if (start === undefined || bounded[start] !== '[') {
            return { ghosts: session.ghosts, changed: false }
          }
          session.layout = extractStringAt(bounded, props.get('layout'))
          session.arrayStart = start
          session.arrayState = {
            nextCursor: start + 1,
            closed: false,
            items: [],
          }
        }

        const added = advanceCompleteArrayItems(
          bounded,
          session.arrayState!,
          MAX_STREAMING_GHOSTS * 2,
        )
        // 部分供应商将 layout 放到数组后面，收齐顶层对象时再补算一次。
        const lateLayout =
          !session.layout && session.arrayState!.closed && bounded.trimEnd().endsWith('}')
            ? extractStringAt(
                bounded,
                scanTopLevelProperties(bounded, ELEMENTS_KEY_SET).get('layout'),
              )
            : undefined
        if (!added && !lateLayout) {
          return { ghosts: session.ghosts, changed: false }
        }
        session.layout ??= lateLayout
        session.ghosts = buildCreateElementsGhosts(
          previewLayeredElements(session.arrayState!.items, session.layout),
          callId,
        )
        return { ghosts: session.ghosts, changed: true }
      }

      // create_scene 增量游标路径
      let session = sessions.get(callId)
      if (
        session === undefined ||
        session.toolName !== 'create_scene' ||
        bounded.length < session.lastLength
      ) {
        session = {
          toolName: 'create_scene',
          lastLength: 0,
          title: undefined,
          root: undefined,
          fieldStates: new Map(),
          propsFound: new Map(),
          ghosts: [],
        }
        sessions.set(callId, session)
      }
      session.lastLength = bounded.length

      let changed = false
      // 仅当仍有未发现的目标顶层属性时才重扫顶层键位置
      if (session.propsFound.size < SCENE_TOP_LEVEL_KEYS.size) {
        const scanned = scanTopLevelProperties(bounded, SCENE_TOP_LEVEL_KEYS)
        for (const [key, pos] of scanned) {
          if (!session.propsFound.has(key)) {
            session.propsFound.set(key, pos)
          }
        }
      }

      if (session.title === undefined && session.propsFound.has('title')) {
        const nextTitle = extractStringAt(bounded, session.propsFound.get('title'))
        if (nextTitle !== undefined) {
          session.title = nextTitle
          changed = true
        }
      }
      if (session.root === undefined && session.propsFound.has('root')) {
        const nextRoot = extractStringAt(bounded, session.propsFound.get('root'))
        if (nextRoot !== undefined) {
          session.root = nextRoot
          changed = true
        }
      }

      let totalCards = 0
      for (const state of session.fieldStates.values()) {
        totalCards += state.items.length
      }

      for (const field of SCENE_CARD_FIELDS) {
        if (totalCards >= MAX_STREAMING_GHOSTS) break
        const start = session.propsFound.get(field)
        if (start === undefined || bounded[start] !== '[') continue
        let state = session.fieldStates.get(field)
        if (state === undefined) {
          state = { nextCursor: start + 1, closed: false, items: [] }
          session.fieldStates.set(field, state)
        }
        const beforeCount = state.items.length
        const added = advanceCompleteArrayItems(
          bounded,
          state,
          beforeCount + (MAX_STREAMING_GHOSTS - totalCards),
        )
        if (added) {
          totalCards += state.items.length - beforeCount
          changed = true
        }
      }

      if (!changed) {
        return { ghosts: session.ghosts, changed: false }
      }
      session.ghosts = buildSceneGhostsFromSession(callId, session)
      return { ghosts: session.ghosts, changed: true }
    },
    delete(callId) {
      sessions.delete(callId)
    },
    clear() {
      sessions.clear()
    },
  }
}
