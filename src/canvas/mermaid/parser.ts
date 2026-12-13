/**
 * Mermaid flowchart / graph 语法解析器（零外部重依赖，纯 TypeScript 实现）。
 *
 * 支持特性：
 * - 图头：`flowchart` / `graph` + `TD` / `TB` / `BT` / `LR` / `RL`
 * - 节点形状：`[方角矩形]`、`(圆角矩形)`、`([胶囊体育场形])`、`((圆形))`、`{菱形判定}`、`{{六边形}}`
 * - 连线语法：`-->`、`---`、`-.->`、`-.-`、`==>`、`<-->`、`<-.->`、`<==>`，
 *   以及内联文案 `-- 文案 -->` / `-. 文案 .->` 与管道文案 `-->|文案|`
 * - 链式连线与 `&` 扇出/扇入：`A & B --> C --> D`
 * - 分组：`subgraph 标题 ... end`
 * - 容错：自动跳过 `%%` 注释、`classDef`、`class`、`style`、`linkStyle`、`click` 装饰指令；
 *   自动过滤自环（`from === to`）并输出可读中文警告，防止违反画布存储层不变量。
 */

export type MermaidDirection = 'TD' | 'TB' | 'BT' | 'LR' | 'RL'

export type MermaidNodeVisualKind = 'box' | 'rounded' | 'stadium' | 'circle' | 'diamond' | 'hexagon'

export interface MermaidParsedNode {
  readonly id: string
  readonly label: string
  readonly kind: MermaidNodeVisualKind
  readonly subgraphId?: string
}

export interface MermaidParsedEdge {
  readonly from: string
  readonly to: string
  readonly label: string
  readonly strokeStyle: 'solid' | 'dashed'
  readonly arrowStart: boolean
  readonly arrowEnd: boolean
}

export interface MermaidParsedSubgraph {
  readonly id: string
  readonly title: string
}

export interface MermaidParseSuccess {
  readonly ok: true
  readonly direction: MermaidDirection
  readonly nodes: readonly MermaidParsedNode[]
  readonly edges: readonly MermaidParsedEdge[]
  readonly subgraphs: readonly MermaidParsedSubgraph[]
  readonly warnings: readonly string[]
}

export interface MermaidParseFailure {
  readonly ok: false
  readonly error: string
}

export type MermaidParseResult = MermaidParseSuccess | MermaidParseFailure

interface MutableNode {
  id: string
  label: string
  kind: MermaidNodeVisualKind
  explicitLabel: boolean
  subgraphId?: string
}

interface ParsedArrowOp {
  readonly index: number
  readonly length: number
  readonly label: string
  readonly strokeStyle: 'solid' | 'dashed'
  readonly arrowStart: boolean
  readonly arrowEnd: boolean
}

const UNSUPPORTED_DIAGRAM_HEADERS: ReadonlyArray<{
  readonly pattern: RegExp
  readonly name: string
}> = [
  { pattern: /^sequenceDiagram\b/i, name: '时序图（sequenceDiagram）' },
  { pattern: /^classDiagram\b/i, name: '类图（classDiagram）' },
  { pattern: /^stateDiagram(?:-v2)?\b/i, name: '状态图（stateDiagram）' },
  { pattern: /^erDiagram\b/i, name: '实体关系图（erDiagram）' },
  { pattern: /^gantt\b/i, name: '甘特图（gantt）' },
  { pattern: /^pie\b/i, name: '饼图（pie）' },
  { pattern: /^mindmap\b/i, name: '思维导图（mindmap）' },
]

const DECORATION_DIRECTIVE_RE = /^(?:classDef|class|style|linkStyle|click|direction)\b/i

function cleanTextLabel(raw: string): string {
  let text = raw.trim()
  if (
    (text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
    (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
  ) {
    text = text.slice(1, -1).trim()
  }
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\n/g, '\n')
    .replace(/&quot;|#quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .trim()
}

function stripMarkdownFence(source: string): string {
  const trimmed = source.trim()
  const fenceMatch = /^```(?:mermaid)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed)
  return fenceMatch ? fenceMatch[1]!.trim() : trimmed
}

function stripInlineComment(line: string): string {
  let inDouble = false
  let inSingle = false
  for (let i = 0; i < line.length - 1; i += 1) {
    const ch = line[i]
    if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (!inDouble && !inSingle && ch === '%' && line[i + 1] === '%') {
      return line.slice(0, i).trim()
    }
  }
  return line.trim()
}

/** 按分号拆分不在引号/括号内的多语句行 */
function splitStatements(rawLine: string): string[] {
  const result: string[] = []
  let start = 0
  let depth = 0
  let inQuote: '"' | "'" | null = null

  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i]!
    if (inQuote !== null) {
      if (ch === inQuote) inQuote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch
      continue
    }
    if (ch === '[' || ch === '(' || ch === '{') depth += 1
    else if (ch === ']' || ch === ')' || ch === '}') depth = Math.max(0, depth - 1)
    else if (ch === ';' && depth === 0) {
      const piece = rawLine.slice(start, i).trim()
      if (piece.length > 0) result.push(piece)
      start = i + 1
    }
  }
  const tail = rawLine.slice(start).trim()
  if (tail.length > 0) result.push(tail)
  return result
}

/**
 * 在语句顶层（不在括号或引号内）寻找下一处 Mermaid 连线操作符。
 */
function findNextArrow(statement: string, fromIndex = 0): ParsedArrowOp | null {
  let depth = 0
  let inQuote: '"' | "'" | null = null
  let inPipe = false

  for (let i = fromIndex; i < statement.length; i += 1) {
    const ch = statement[i]!
    if (inQuote !== null) {
      if (ch === inQuote) inQuote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch
      continue
    }
    if (ch === '|' && depth === 0) {
      inPipe = !inPipe
      continue
    }
    if (inPipe) continue
    if (ch === '[' || ch === '(' || ch === '{') {
      depth += 1
      continue
    }
    if (ch === ']' || ch === ')' || ch === '}') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth > 0) continue

    const slice = statement.slice(i)

    // 1. 带内联标签的虚线：-. 文案 .-> 或 -. 文案 .-
    const inlineDashed = /^-\.\s*([^.\n]+?)\s*\.(-?>)/.exec(slice)
    if (inlineDashed) {
      const arrowToken = inlineDashed[2]!
      return consumeTrailingPipeLabel(statement, {
        index: i,
        length: inlineDashed[0].length,
        label: cleanTextLabel(inlineDashed[1]!),
        strokeStyle: 'dashed',
        arrowStart: false,
        arrowEnd: arrowToken.endsWith('>'),
      })
    }

    // 2. 带内联标签的实线/粗线：-- 文案 --> 或 == 文案 ==> 或 -- 文案 ---
    const inlineSolid = /^(?:--|==)\s*([^->=\n]+?)\s*(?:-->|==>|---|===)/.exec(slice)
    if (inlineSolid) {
      const full = inlineSolid[0]
      return consumeTrailingPipeLabel(statement, {
        index: i,
        length: full.length,
        label: cleanTextLabel(inlineSolid[1]!),
        strokeStyle: 'solid',
        arrowStart: false,
        arrowEnd: full.endsWith('>'),
      })
    }

    // 3. 标准双向 / 单向 / 无箭头操作符（按长度从长到短匹配）
    const directPatterns: ReadonlyArray<{
      readonly token: string
      readonly strokeStyle: 'solid' | 'dashed'
      readonly arrowStart: boolean
      readonly arrowEnd: boolean
    }> = [
      { token: '<-.->', strokeStyle: 'dashed', arrowStart: true, arrowEnd: true },
      { token: '<-->', strokeStyle: 'solid', arrowStart: true, arrowEnd: true },
      { token: '<==>', strokeStyle: 'solid', arrowStart: true, arrowEnd: true },
      { token: '-.->', strokeStyle: 'dashed', arrowStart: false, arrowEnd: true },
      { token: '-.-', strokeStyle: 'dashed', arrowStart: false, arrowEnd: false },
      { token: '-->', strokeStyle: 'solid', arrowStart: false, arrowEnd: true },
      { token: '==>', strokeStyle: 'solid', arrowStart: false, arrowEnd: true },
      { token: '---', strokeStyle: 'solid', arrowStart: false, arrowEnd: false },
      { token: '===', strokeStyle: 'solid', arrowStart: false, arrowEnd: false },
    ]

    for (const candidate of directPatterns) {
      if (slice.startsWith(candidate.token)) {
        return consumeTrailingPipeLabel(statement, {
          index: i,
          length: candidate.token.length,
          label: '',
          strokeStyle: candidate.strokeStyle,
          arrowStart: candidate.arrowStart,
          arrowEnd: candidate.arrowEnd,
        })
      }
    }
  }

  return null
}

function consumeTrailingPipeLabel(statement: string, base: ParsedArrowOp): ParsedArrowOp {
  const after = statement.slice(base.index + base.length)
  const pipeMatch = /^\s*\|([^|]*)\|/.exec(after)
  if (!pipeMatch) return base
  return {
    ...base,
    length: base.length + pipeMatch[0].length,
    label: cleanTextLabel(pipeMatch[1]!) || base.label,
  }
}

/** 按顶层 `&` 拆分并联节点段（如 `A[网关] & B[鉴权]`） */
function splitAmpersandGroup(segment: string): string[] {
  const parts: string[] = []
  let start = 0
  let depth = 0
  let inQuote: '"' | "'" | null = null

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!
    if (inQuote !== null) {
      if (ch === inQuote) inQuote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch
      continue
    }
    if (ch === '[' || ch === '(' || ch === '{') depth += 1
    else if (ch === ']' || ch === ')' || ch === '}') depth = Math.max(0, depth - 1)
    else if (ch === '&' && depth === 0) {
      const piece = segment.slice(start, i).trim()
      if (piece.length > 0) parts.push(piece)
      start = i + 1
    }
  }
  const tail = segment.slice(start).trim()
  if (tail.length > 0) parts.push(tail)
  return parts
}

function parseSingleNodeToken(rawToken: string): {
  readonly id: string
  readonly label: string
  readonly kind: MermaidNodeVisualKind
  readonly explicitLabel: boolean
} | null {
  // 剥离尾部 `:::className` 样式修饰
  const token = rawToken.replace(/:::[A-Za-z0-9_-]+$/g, '').trim()
  if (token.length === 0) return null

  const idMatch = /^([A-Za-z0-9_\u4e00-\u9fa5.-]+)\s*([\s\S]*)$/.exec(token)
  if (!idMatch) return null

  const id = idMatch[1]!.trim()
  const rest = idMatch[2]!.trim()
  if (rest.length === 0) {
    return { id, label: id, kind: 'box', explicitLabel: false }
  }

  const shapeMatchers: ReadonlyArray<{
    readonly open: string
    readonly close: string
    readonly kind: MermaidNodeVisualKind
  }> = [
    { open: '([', close: '])', kind: 'stadium' },
    { open: '((', close: '))', kind: 'circle' },
    { open: '{{', close: '}}', kind: 'hexagon' },
    { open: '[[', close: ']]', kind: 'box' },
    { open: '[(', close: ')]', kind: 'stadium' },
    { open: '[/', close: '/]', kind: 'box' },
    { open: '[\\', close: '\\]', kind: 'box' },
    { open: '[', close: ']', kind: 'box' },
    { open: '(', close: ')', kind: 'rounded' },
    { open: '{', close: '}', kind: 'diamond' },
    { open: '>', close: ']', kind: 'box' },
  ]

  for (const matcher of shapeMatchers) {
    if (
      rest.startsWith(matcher.open) &&
      rest.endsWith(matcher.close) &&
      rest.length >= matcher.open.length + matcher.close.length
    ) {
      const inner = rest.slice(matcher.open.length, rest.length - matcher.close.length)
      const cleaned = cleanTextLabel(inner)
      return {
        id,
        label: cleaned.length > 0 ? cleaned : id,
        kind: matcher.kind,
        explicitLabel: true,
      }
    }
  }

  return null
}

export function parseMermaidFlowchart(rawSource: string): MermaidParseResult {
  const unwrapped = stripMarkdownFence(rawSource)
  if (unwrapped.length === 0) {
    return { ok: false, error: '请输入 Mermaid 流程图代码（如 flowchart TD 或 flowchart LR）' }
  }

  const rawLines = unwrapped.split(/\r?\n/)
  const statements: string[] = []
  for (const rawLine of rawLines) {
    const cleaned = stripInlineComment(rawLine)
    if (cleaned.length === 0) continue
    for (const stmt of splitStatements(cleaned)) {
      statements.push(stmt)
    }
  }

  if (statements.length === 0) {
    return { ok: false, error: '未检测到有效的 Mermaid 语句，请检查注释外的节点与连线定义' }
  }

  const firstStmt = statements[0]!
  for (const unsupported of UNSUPPORTED_DIAGRAM_HEADERS) {
    if (unsupported.pattern.test(firstStmt)) {
      return {
        ok: false,
        error: `当前工作台面向节点连线架构图，暂不支持 ${unsupported.name}；请使用 flowchart TD 或 flowchart LR`,
      }
    }
  }

  let direction: MermaidDirection = 'TD'
  let startIndex = 0
  const headerMatch = /^(?:flowchart|graph)(?:\s+(TD|TB|BT|LR|RL))?\s*$/i.exec(firstStmt)
  if (headerMatch) {
    const dir = headerMatch[1]?.toUpperCase() as MermaidDirection | undefined
    direction = dir ?? 'TD'
    startIndex = 1
  } else if (/^(?:flowchart|graph)\b/i.test(firstStmt)) {
    const inlineHeader = /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\b(.*)$/i.exec(firstStmt)
    if (!inlineHeader) {
      return {
        ok: false,
        error: '图头方向格式有误，支持的方向为 TD、TB、BT、LR 或 RL（例如：flowchart LR）',
      }
    }
    direction = inlineHeader[1]!.toUpperCase() as MermaidDirection
    const rest = inlineHeader[2]!.trim()
    startIndex = 1
    if (rest.length > 0) {
      statements.splice(1, 0, rest)
    }
  }

  const nodeMap = new Map<string, MutableNode>()
  const edges: MermaidParsedEdge[] = []
  const subgraphs: MermaidParsedSubgraph[] = []
  const subgraphIds = new Set<string>()
  const subgraphStack: string[] = []
  const warnings: string[] = []

  const upsertNode = (token: string): string | null => {
    const parsed = parseSingleNodeToken(token)
    if (!parsed) return null
    const activeSubgraph = subgraphStack[subgraphStack.length - 1]
    const existing = nodeMap.get(parsed.id)
    if (!existing) {
      nodeMap.set(parsed.id, {
        id: parsed.id,
        label: parsed.label,
        kind: parsed.kind,
        explicitLabel: parsed.explicitLabel,
        ...(activeSubgraph !== undefined ? { subgraphId: activeSubgraph } : {}),
      })
    } else {
      if (parsed.explicitLabel) {
        existing.label = parsed.label
        existing.kind = parsed.kind
        existing.explicitLabel = true
      }
      if (existing.subgraphId === undefined && activeSubgraph !== undefined) {
        existing.subgraphId = activeSubgraph
      }
    }
    return parsed.id
  }

  for (let idx = startIndex; idx < statements.length; idx += 1) {
    const stmt = statements[idx]!
    if (DECORATION_DIRECTIVE_RE.test(stmt)) continue

    if (/^subgraph\b/i.test(stmt)) {
      const body = stmt.replace(/^subgraph\b/i, '').trim()
      let sgId = `sg_${subgraphs.length + 1}`
      let sgTitle = body
      const bracketMatch = /^([A-Za-z0-9_.-]+)\s*\[([\s\S]+)\]$/.exec(body)
      if (bracketMatch) {
        sgId = bracketMatch[1]!
        sgTitle = cleanTextLabel(bracketMatch[2]!)
      } else {
        sgTitle = cleanTextLabel(body) || `分组 ${subgraphs.length + 1}`
        if (/^[A-Za-z0-9_.-]+$/.test(body)) {
          sgId = body
        }
      }
      if (!subgraphIds.has(sgId)) {
        subgraphIds.add(sgId)
        subgraphs.push({ id: sgId, title: sgTitle })
      }
      subgraphStack.push(sgId)
      continue
    }

    if (/^end$/i.test(stmt)) {
      if (subgraphStack.length > 0) subgraphStack.pop()
      continue
    }

    // 解析含连线的链式表达式或单节点声明
    const firstArrow = findNextArrow(stmt, 0)
    if (!firstArrow) {
      const groupTokens = splitAmpersandGroup(stmt)
      let matchedAny = false
      for (const tok of groupTokens) {
        if (upsertNode(tok) !== null) matchedAny = true
      }
      if (!matchedAny) {
        warnings.push(`已跳过无法识别的语句：${stmt.slice(0, 48)}`)
      }
      continue
    }

    const segments: string[] = []
    const ops: ParsedArrowOp[] = []
    let cursor = 0
    let currentArrow: ParsedArrowOp | null = firstArrow
    while (currentArrow !== null) {
      segments.push(stmt.slice(cursor, currentArrow.index).trim())
      ops.push(currentArrow)
      cursor = currentArrow.index + currentArrow.length
      currentArrow = findNextArrow(stmt, cursor)
    }
    segments.push(stmt.slice(cursor).trim())

    const segmentNodeIds: string[][] = []
    let brokenSegment = false
    for (const seg of segments) {
      const ids: string[] = []
      for (const tok of splitAmpersandGroup(seg)) {
        // 若某个目标本身正好是已知 subgraph id，则跳过边指向容器（避免悬挂引用）
        const cleanTok = tok.trim()
        if (subgraphIds.has(cleanTok)) {
          warnings.push(`已忽略指向分组容器「${cleanTok}」的连线，请直接连接分组内的具体节点`)
          continue
        }
        const id = upsertNode(tok)
        if (id !== null) ids.push(id)
      }
      if (ids.length === 0) {
        brokenSegment = true
        break
      }
      segmentNodeIds.push(ids)
    }

    if (brokenSegment) continue

    for (let step = 0; step < ops.length; step += 1) {
      const fromIds = segmentNodeIds[step]!
      const toIds = segmentNodeIds[step + 1]!
      const op = ops[step]!
      for (const fromId of fromIds) {
        for (const toId of toIds) {
          if (fromId === toId) {
            const nodeLabel = nodeMap.get(fromId)?.label ?? fromId
            warnings.push(
              `已自动忽略自环连线：「${nodeLabel}」→「${nodeLabel}」（画布连线需连接两个不同节点）`,
            )
            continue
          }
          edges.push({
            from: fromId,
            to: toId,
            label: op.label,
            strokeStyle: op.strokeStyle,
            arrowStart: op.arrowStart,
            arrowEnd: op.arrowEnd,
          })
        }
      }
    }
  }

  // 剔除与 subgraph 同名且从未显式定义文本的伪节点
  const finalNodes = Array.from(nodeMap.values())
    .filter(
      (n) =>
        !(
          subgraphIds.has(n.id) &&
          !n.explicitLabel &&
          !edges.some((e) => e.from === n.id || e.to === n.id)
        ),
    )
    .map<MermaidParsedNode>((n) => ({
      id: n.id,
      label: n.label,
      kind: n.kind,
      ...(n.subgraphId !== undefined ? { subgraphId: n.subgraphId } : {}),
    }))

  if (finalNodes.length === 0) {
    return {
      ok: false,
      error: '未解析出任何有效流程图节点，请使用例如 A[网关] --> B{鉴权} --> C[核心服务] 的语法',
    }
  }

  return {
    ok: true,
    direction,
    nodes: finalNodes,
    edges,
    subgraphs,
    warnings,
  }
}
