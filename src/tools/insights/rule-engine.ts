import { directedConnectors } from '../../canvas/layout/connectorDirection'
import {
  routeEdge,
  segmentCrossesShape,
  isExtremeConnectorDetour,
  layoutCards,
  containers,
  encloses,
  groupsExistingCards,
} from '../../canvas/layout/spatial'
/**
 * 画布结构健康体检纯规则引擎（成员 C · 组 4 主动发现画布问题并提出建议）。
 *
 * 仅依赖 CanvasDocument、shared/geometry 与 elementDisplayName 的纯函数，单机离线运行：
 * - isolated-node：自由图形节点未接入任何自由连线（隔离 scene 内部受控卡片）；
 * - duplicate-content：同类型自由可见节点存在完全一致的非空文本内容（隔离表格等模板单元格）；
 * - hierarchy-disorder：自由有向连线存在双向直接互连环路，或主轴流向明确的图谱出现逆向折返连线；
 * - overlapping-elements：自由节点实际重叠或路由穿过非端点卡片（隔离同一 scene 内部设计层叠）；
 * - unnamed-shape：未填写说明文案的空白自由图形节点。
 *
 * 建议文案里提到的元素一律用 elementDisplayName 的可定位名称指代（类型 + 名称，或方位 + 类型），
 * 不出现元素 ID；调用方可通过 InspectCanvasOptions.draftElementIds 声明「尚未定稿」的元素
 * （用户刚手工新建、还没来得及输入文字），这些元素暂不参与任何规则，避免刚落笔就被判定有问题。
 */

import type {
  CanvasDocument,
  CanvasElement,
  ConnectorElement,
  ShapeElement,
} from '../../shared/element'
import {
  type BoundingBox,
  boundingBoxCenter,
  boundingBoxesOverlap,
  computeBoundingBox,
  hasInvertedConcreteAnchors,
} from '../../shared/geometry'
import { describeElements, formatElementNameList } from '../../canvas/elementDisplayName'

export type CanvasRuleCategory =
  | 'isolated-node'
  | 'duplicate-content'
  | 'hierarchy-disorder'
  | 'overlapping-elements'
  | 'unnamed-shape'

export const ALL_CANVAS_RULE_CATEGORIES: readonly CanvasRuleCategory[] = [
  'isolated-node',
  'duplicate-content',
  'hierarchy-disorder',
  'overlapping-elements',
  'unnamed-shape',
]

export type CanvasRuleSeverity = 'warning' | 'info'

export interface CardCrossing {
  readonly edgeId: string
  readonly fromId: string
  readonly toId: string
  readonly cardId: string
}

export interface CanvasRuleFinding {
  readonly id: string
  readonly kind: CanvasRuleCategory
  readonly severity: CanvasRuleSeverity
  readonly title: string
  readonly detail: string
  readonly elementIds: readonly string[]
  /** 定位包含连线；整理仅接收可移动节点，局部错开仅接收实际相交的节点。 */
  readonly repairElementIds?: readonly string[]
  readonly overlapNodeIds?: readonly string[]
  readonly crossings?: readonly CardCrossing[]
  readonly recommendedTool:
    'connect_elements' | 'update_elements' | 'delete_elements' | 'arrange_elements' | 'reflow_scene'
  readonly suggestion: string
}

export interface CanvasInspectionCounts {
  readonly totalVisibleNodes: number
  readonly freeVisibleNodes: number
  readonly connectors: number
  readonly scenes: number
  readonly findings: number
}

export interface CanvasInspectionReport {
  readonly score: number
  readonly summary: string
  readonly counts: CanvasInspectionCounts
  readonly findings: readonly CanvasRuleFinding[]
}

export interface InspectCanvasOptions {
  readonly categories?: readonly CanvasRuleCategory[]
  readonly overlapRatioThreshold?: number
  /**
   * 尚未定稿的元素 ID：用户刚手工新建、还没来得及输入文字的元素。
   * 这些元素视同尚未参与构图，不参与任何规则的检出，也不计入评分扣分。
   */
  readonly draftElementIds?: readonly string[]
}

const DEFAULT_OVERLAP_RATIO_THRESHOLD = 0.04

/** 建议文案里最多点名的元素个数，超出部分折叠为「等 N 个元素」 */
const NAMED_ELEMENT_LIMIT = 3

/**
 * 用可定位的名称指代一批元素（有名称用「类型「名称」」，无名称用「方位的类型」）。
 * 无名元素的方位要对照整张画布才能算出，这里只给前 limit 个取名以控制大开销，
 * 其余元素折叠为「等 N 个元素」。
 */
function nameElements(
  document: CanvasDocument,
  ids: readonly string[],
  limit: number = NAMED_ELEMENT_LIMIT,
): string {
  const shown = formatElementNameList(describeElements(document, ids.slice(0, limit)), limit)
  return ids.length > limit ? `${shown} 等 ${ids.length} 个元素` : shown
}

function intersectionArea(left: BoundingBox, right: BoundingBox): number {
  if (!boundingBoxesOverlap(left, right)) return 0
  const overlapX = Math.max(
    0,
    Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x),
  )
  const overlapY = Math.max(
    0,
    Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y),
  )
  return overlapX * overlapY
}

/** 表格可以按内容改变列宽。以列中心核对连续完整行，单独对齐的卡片仍需体检。 */
function groupedCards(cards: readonly ShapeElement[], connectors: readonly ConnectorElement[]) {
  const grouped = new Set<string>()
  const center = (c: ShapeElement) => c.position.x + c.size.width / 2
  const aligned = (a: number, b: number) => Math.abs(a - b) <= 8
  const cells = cards
    .filter((c) => c.shapeKind === 'rectangle' && c.text.trim())
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
  const rows: ShapeElement[][] = []
  for (const cell of cells) {
    const row = rows.at(-1)
    if (
      row &&
      aligned(row[0]!.position.y, cell.position.y) &&
      aligned(row[0]!.size.height, cell.size.height)
    )
      row.push(cell)
    else rows.push([cell])
  }
  const gap = (a: ShapeElement, b: ShapeElement) => b.position.x - a.position.x - a.size.width
  for (const row of rows) row.sort((a, b) => center(a) - center(b))
  // 紧凑表格按相邻单元格逐个核对四角，远处同列的单张卡不属于表格。
  const compact = (a: ShapeElement, b: ShapeElement) =>
    gap(a, b) >= 0 && gap(a, b) <= Math.min(24, a.size.width / 5, b.size.width / 5)
  type Block = readonly [ShapeElement, ShapeElement, ShapeElement, ShapeElement]
  const blocks: Block[] = []
  const appearances = new Map<string, number>()
  for (let i = 0; i < rows.length - 1; i++) {
    const top = rows[i]!,
      bottom = rows[i + 1]!
    const dy = bottom[0]!.position.y - top[0]!.position.y - top[0]!.size.height
    if (dy < 0 || dy > Math.min(24, top[0]!.size.height / 4)) continue
    for (let j = 1; j < top.length; j++) {
      const a = top[j - 1]!,
        b = top[j]!
      if (!compact(a, b)) continue
      const k = bottom.findIndex((c) => aligned(center(c), center(a)))
      const left = bottom[k],
        right = bottom[k + 1]
      if (
        left &&
        right &&
        compact(left, right) &&
        aligned(center(right), center(b)) &&
        aligned(left.size.width, a.size.width) &&
        aligned(right.size.width, b.size.width)
      ) {
        const block = [a, b, left, right] as const
        blocks.push(block)
        for (const cell of block) appearances.set(cell.id, (appearances.get(cell.id) ?? 0) + 1)
      }
    }
  }
  // 相邻四格共用单元格时有连续行列。孤立的 2×2 也可能是普通流程卡，须另有表头证据。
  const field =
    /^(?:阶段|负责人|事项|任务|时间|日期|名称|状态|备注|类别|数量|金额|优先级|phase|owner|task|date|name|status|notes?|category|quantity|priority)$/i
  const bold = (header: ShapeElement, body: ShapeElement) =>
    Number(header.style.fontWeight ?? 400) > Number(body.style.fontWeight ?? 400)
  for (const block of blocks) {
    const [a, b, left, right] = block
    const fill = a.style.fill
    const styled =
      (fill && fill === b.style.fill && fill !== left.style.fill && fill !== right.style.fill) ||
      (bold(a, left) && bold(b, right))
    if (
      block.filter((cell) => appearances.get(cell.id)! > 1).length >= 2 ||
      styled ||
      (field.test(a.text.trim()) && field.test(b.text.trim()))
    ) {
      for (const cell of block) grouped.add(cell.id)
    }
  }
  // 松散卡片表需至少三行、等行距、逐列居中，且有同列事项之间的真实依赖。
  const sameColumns = (a: ShapeElement[], b: ShapeElement[]) =>
    a.length >= 2 &&
    a.length === b.length &&
    a.every(
      (cell, i) =>
        aligned(center(cell), center(b[i]!)) &&
        (!i || (gap(a[i - 1]!, cell) >= 0 && gap(a[i - 1]!, cell) <= cell.size.width * 1.6)),
    )
  for (let start = 0; start + 2 < rows.length; start++) {
    const header = rows[start]!
    const stride = rows[start + 1]![0]!.position.y - header[0]!.position.y
    if (stride < header[0]!.size.height || stride > header[0]!.size.height * 2) continue
    let end = start + 1
    while (
      end < rows.length &&
      sameColumns(header, rows[end]!) &&
      aligned(rows[end]![0]!.position.y - rows[end - 1]![0]!.position.y, stride)
    )
      end++
    if (end - start < 3) continue
    const columns = new Map<string, number>()
    for (const row of rows.slice(start + 1, end)) row.forEach((cell, i) => columns.set(cell.id, i))
    if (
      connectors.some((e) => columns.has(e.fromId) && columns.get(e.fromId) === columns.get(e.toId))
    ) {
      for (const row of rows.slice(start, end)) for (const cell of row) grouped.add(cell.id)
      start = end - 1
    }
  }
  // 分栏待办的标题可能高度不同。只接纳标题下有两整行、两列均有负责人和期限的卡组。
  const task = (c: ShapeElement) =>
    /^[^\n]{1,30}[｜|][^\n]*(?:今天|明天|周[一二三四五六日天末]|星期[一二三四五六日天]|\d+月\d+日)[^\n]*\n\s*\S/.test(
      c.text.trim(),
    )
  for (const heading of cells.filter((c) => /^(?:责任人|负责人)?待办/.test(c.text.trim()))) {
    // 多组并排时只看同排左邻，不能跨过另一组标题或大片空白借用结论列。
    let summary: ShapeElement | undefined
    for (const c of cells) {
      const distance = gap(c, heading)
      if (distance < 0 || distance > heading.size.width * 1.6) continue
      if (!aligned(c.position.y + c.size.height / 2, heading.position.y + heading.size.height / 2))
        continue
      if (!summary || distance < gap(summary, heading)) summary = c
    }
    if (!summary || !/^(?:会议)?(?:结论|摘要|概览)$/.test(summary.text.trim())) continue
    const columns = [summary, heading]
    const tasks = cells.filter(
      (c) =>
        task(c) &&
        columns.some(
          (h) => aligned(center(c), center(h)) && c.position.y >= h.position.y + h.size.height,
        ),
    )
    const first = tasks[0]
    if (!first || first.position.y - summary.position.y - summary.size.height > first.size.height)
      continue
    const second = tasks.find((c) => c.position.y >= first.position.y + first.size.height)
    if (!second) continue
    const stride = second.position.y - first.position.y
    if (stride > 2 * first.size.height) continue
    const rowAt = (y: number) =>
      tasks.filter((c) => aligned(c.position.y, y) && aligned(c.size.height, first.size.height))
    // 首两行必须完整。允许末行仅有一个待办，行距中断后不再跨区吸收卡片。
    if (stride <= 8) continue
    const body: ShapeElement[] = []
    for (let y = first.position.y; body.length < tasks.length; y += stride) {
      const row = rowAt(y)
      if (row.length === 1 && body.length >= 4) {
        body.push(...row)
        break
      }
      if (row.length !== 2 || !columns.every((h) => row.some((c) => aligned(center(c), center(h)))))
        break
      body.push(...row)
    }
    if (body.length >= 4) for (const c of [...columns, ...body]) grouped.add(c.id)
  }
  // 说明卡必须成组且贴近流程。支持步骤旁并列的参考栏和首步上方的资料栏。
  const linked = new Set(connectors.flatMap((e) => [e.fromId, e.toId]))
  const notes = cells.filter(
    (c) => !linked.has(c.id) && /^[^：:\n]{1,16}[：:\n]\s*\S/.test(c.text.trim()),
  )
  for (const a of notes) {
    const b = notes.find(
      (c) =>
        c.position.y >= a.position.y + a.size.height &&
        Math.abs(center(c) - center(a)) <= a.size.width / 5,
    )
    if (!b || b.position.y - a.position.y > 2 * a.size.height) continue
    if (
      cells.some(
        (c) =>
          linked.has(c.id) &&
          ((Math.abs(center(c) - center(b)) <= b.size.width / 5 &&
            c.position.y >= b.position.y + b.size.height &&
            c.position.y - b.position.y <= 2 * b.size.height) ||
            (aligned(c.position.y, b.position.y) && gap(b, c) >= 0 && gap(b, c) <= b.size.width)),
      )
    )
      grouped.add(a.id).add(b.id)
  }
  return grouped
}

function detectIsolatedNodes(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
  connectors: readonly ConnectorElement[],
): CanvasRuleFinding | undefined {
  const freeShapes = layoutCards(freeNodes).filter((node) => node.type === 'shape')
  if (freeShapes.length === 0) return undefined
  const connectedIds = new Set<string>()
  for (const connector of connectors) {
    connectedIds.add(connector.fromId)
    connectedIds.add(connector.toId)
  }
  const frames = containers(freeNodes)
  const backgrounds = freeNodes.filter((node) => frames.has(node.id))
  const grouped = groupedCards(freeShapes, connectors)
  const isolated = freeShapes.filter(
    (shape) =>
      !connectedIds.has(shape.id) &&
      !grouped.has(shape.id) &&
      !backgrounds.some((frame) => encloses(frame, shape)),
  )
  if (isolated.length === 0) return undefined
  // 若整个画布尚未创建任何连线，至少存在 3 个自由图形节点再提示缺少关联
  if (connectors.length === 0 && freeShapes.length < 3) return undefined

  const names = nameElements(
    document,
    isolated.map((item) => item.id),
  )
  return {
    id: 'rule-isolated-node',
    kind: 'isolated-node',
    severity: 'warning',
    title: `发现 ${isolated.length} 个孤立图形节点`,
    detail: `${names} 尚未与其余节点建立连线，流程结构可能存在断点。`,
    elementIds: isolated.map((item) => item.id),
    recommendedTool: 'connect_elements',
    suggestion: `请结合业务前后关系调用 connect_elements 为 ${names} 补充连线，保留表头、注释和背景。`,
  }
}

function detectDuplicateContent(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
): CanvasRuleFinding | undefined {
  const buckets = new Map<string, CanvasElement[]>()
  for (const node of freeNodes) {
    if (node.type !== 'shape' && node.type !== 'text') continue
    const normalized = node.text.trim()
    if (normalized === '') continue
    const key = `${node.type}:${normalized}`
    const group = buckets.get(key)
    if (group === undefined) buckets.set(key, [node])
    else group.push(node)
  }
  const duplicates = [...buckets.values()].filter((group) => group.length >= 2)
  if (duplicates.length === 0) return undefined

  const names = nameElements(
    document,
    duplicates.slice(0, 2).map((group) => group[0]!.id),
  )
  return {
    id: 'rule-duplicate-content',
    kind: 'duplicate-content',
    severity: 'info',
    title: `发现 ${duplicates.length} 组重复文案节点`,
    detail: `相同类型的自由节点包含重复文本 ${names}，可能造成读者语义混淆或存在误建副本。`,
    elementIds: duplicates.flat().map((item) => item.id),
    recommendedTool: 'update_elements',
    suggestion: `请调用 update_elements 为重复节点 ${names} 补充具体区分名称，或用 delete_elements 清理重复副本。`,
  }
}

// 只否决当前动作。“重试均失败”不是回边，但“重试失败后重新提交”仍有明确回退。
function hasAffirmedAction(text: string, actions: RegExp, accept?: (after: string) => boolean) {
  for (const match of text.matchAll(actions)) {
    const before = text.slice(0, match.index).trimEnd()
    const after = text.slice(match.index + match[0].length).trimStart()
    if (
      /(?:禁止|禁用|拒绝|停用|暂停|不得|不能|不可|不会|不许|不准|不允许|不再|无法|无需|不要|不|未|勿)(?:\s*(?:自动|手动|再次|继续|再|短信|验证码))*$/.test(
        before,
      ) ||
      /\b(?:not(?: (?:allowed|permitted) to)?|never|no(?: more)?|disabled?|reject|suspend|cannot|(?:do|ca)n['’]t|failed to)(?:\s+automatic(?:ally)?)?$/i.test(
        before,
      )
    )
      continue
    // “重发 3 次均失败”和“重发按钮已禁用”都要核对动作结果，次数本身不代表失败。
    const status = after.replace(
      /^(?:按钮|功能|请求|操作|(?:\d+|[一二三四五六七八九十百两多]+)\s*次(?:后)?)?\s*[:：]?\s*/u,
      '',
    )
    if (
      /^(?:均|都|全部|仍|已)?(?:失败|未成功|未执行|未生效|(?:不可|无法|不能|不会)(?:执行|成功))/.test(
        status,
      ) ||
      /^已?被?(?:禁止|禁用|拒绝|停用|暂停)/.test(status) ||
      /^(?:次数(?:已)?耗尽|后(?:无需|禁止|不得|不再)再?(?:重试|重发|发送|提交))/.test(status) ||
      /^(?:(?:is|was|has been|has)\s+)?(?:disabled|failed|forbidden|prohibited|rejected|suspended|denied|unsuccessful|not (?:allowed|permitted|enabled|successful))\b/i.test(
        status,
      ) ||
      /^(?:did not|didn['’]t)\s+succeed\b/i.test(status)
    )
      continue
    if (!accept || accept(after)) return true
  }
  return false
}

function isRetry(text: string) {
  return hasAffirmedAction(
    text,
    /(?:重新|再次)(?:订阅|提交|申诉|申请|审核|审批|校验|验证|检查|上传|执行|发起)|(?:(?:重新|再次)发送|重发)(?:\s*(?:短信验证码|验证码|短信))?|补扣成功|续费解冻|解冻成功|重试|重审|返工|退回(?:补充|修改|上一步)|回到(?:上一步|初始|前一状态)|\b(?:retry|resend(?: (?:the )?(?:code|otp))?|resubmit|reapply|recheck|roll\s*back|shift traffic back)\b/gi,
  )
}

function isTimeoutExit(text: string, allowShortExit: boolean) {
  // 条件和退出动作都要成立，避免截掉“禁止超时取消”的否定词。
  // 票数相等且目标为退出状态时才接受“冻结超时”这样的简写。
  return hasAffirmedAction(
    text,
    /超时|到期|超(?:过)?\s*\d+/g,
    (after) =>
      (allowShortExit && !after && /(?:超时|到期)$/.test(text.trim())) ||
      hasAffirmedAction(after, /取消|终止|关闭|失效/g),
  )
}

function hasPath(outgoing: ReadonlyMap<string, string[]>, start: string, end: string) {
  const reachable = new Set([start])
  for (const id of reachable) {
    if (id === end) return true
    for (const next of outgoing.get(id) ?? []) reachable.add(next)
  }
  return false
}

// 只有明确表达重试且确实构成回环的边可豁免，普通逆向边仍参加主轴判断。
export function withoutBusinessReturns(edges: readonly ConnectorElement[]) {
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    const next = outgoing.get(edge.fromId) ?? []
    next.push(edge.toId)
    outgoing.set(edge.fromId, next)
  }
  return edges.filter(
    (edge) =>
      !isRetry(edge.text ?? '') ||
      edge.fromId === edge.toId ||
      !hasPath(outgoing, edge.toId, edge.fromId),
  )
}

function detectHierarchyDisorder(
  document: CanvasDocument,
  connectors: readonly ConnectorElement[],
): CanvasRuleFinding | undefined {
  if (connectors.length < 2) return undefined
  const elements = document.elements
  // 主轴流向逆序检测（当自由连线多数按同向流转时，逆向折返视为层级流向错乱）
  interface FlowVector {
    readonly connector: ConnectorElement
    readonly dx: number
    readonly dy: number
    readonly from: CanvasElement
    readonly to: CanvasElement
  }
  const vectors: FlowVector[] = []
  for (const connector of directedConnectors(connectors)) {
    const from = elements[connector.fromId]
    const to = elements[connector.toId]
    if (
      from === undefined ||
      to === undefined ||
      from.sceneId !== undefined ||
      to.sceneId !== undefined
    ) {
      continue
    }
    const cFrom = boundingBoxCenter(computeBoundingBox(from.position, from.size))
    const cTo = boundingBoxCenter(computeBoundingBox(to.position, to.size))
    vectors.push({ connector, dx: cTo.x - cFrom.x, dy: cTo.y - cFrom.y, from, to })
  }

  const horizontalCount = vectors.filter(
    (v) => Math.abs(v.dx) >= Math.abs(v.dy) && Math.abs(v.dx) > 24,
  ).length
  const verticalCount = vectors.filter(
    (v) => Math.abs(v.dy) > Math.abs(v.dx) && Math.abs(v.dy) > 24,
  ).length

  const axis = horizontalCount >= verticalCount ? 'dx' : 'dy'
  const votes = vectors.filter((v) => Math.abs(v[axis]) > 24)
  const balance = votes.reduce((sum, v) => sum + Math.sign(v[axis]), 0)
  // 双向票数相等时，使用标准从左到右、从上到下顺序核实回边；不据此判定普通逆序。
  const sign = Math.sign(balance) || 1
  const outgoing = new Map<string, string[]>()
  for (const v of vectors) {
    // 明确顺向的“重新发送成功”仍然可以到达校验节点，只有同层边需要排除重试。
    const advance = v[axis] * sign
    if (advance < -24 || (advance <= 24 && isRetry(v.connector.text ?? ''))) continue
    const next = outgoing.get(v.from.id) ?? []
    next.push(v.to.id)
    outgoing.set(v.from.id, next)
  }
  const decision = (v: FlowVector) => v.from.type === 'shape' && v.from.shapeKind === 'diamond'
  const positive = (v: FlowVector) =>
    decision(v) &&
    /^(是|(?:校验|验证|审核)?通过|成功|yes|true)$/i.test(v.connector.text?.trim() ?? '')
  // 两次判断均可成功进入同一终点。后一次的成功出口可能回到画面中部。
  const joinsExit = (v: FlowVector) =>
    positive(v) &&
    !vectors.some((e) => e.from === v.to) &&
    vectors.some(
      (e) =>
        e.from !== v.from &&
        positive(e) &&
        e.to === v.to &&
        e[axis] * sign > 24 &&
        hasPath(outgoing, e.from.id, v.from.id),
    )
  const isReturn = (v: FlowVector) => {
    if (v[axis] * sign > 24 || v.from === v.to) return false
    if (joinsExit(v)) return true
    const text = v.connector.text?.trim() ?? ''
    const negativeBranch =
      decision(v) &&
      /^(否|不通过|(?:校验|验证|审核)?失败|no|false)$/i.test(text) &&
      vectors.some((e) => e.from === v.from && positive(e) && (e[axis] * sign > 24 || joinsExit(e)))
    return (negativeBranch || isRetry(text)) && hasPath(outgoing, v.to.id, v.from.id)
  }
  const returns = new Set(vectors.filter(isReturn))
  const candidates = vectors.filter((v) => !returns.has(v))
  const freeConnectors = candidates.map((v) => v.connector)
  const directedPairs = new Map<string, ConnectorElement>()
  const disorderedConnectorIds = new Set<string>()
  const reasons: string[] = []

  // 1. 双向直接互连环路检测（A -> B 同时存在 B -> A）
  for (const connector of freeConnectors) {
    const fromEl = elements[connector.fromId]
    const toEl = elements[connector.toId]
    if (
      fromEl === undefined ||
      toEl === undefined ||
      fromEl.sceneId !== undefined ||
      toEl.sceneId !== undefined
    ) {
      continue
    }
    const reverse = directedPairs.get(`${connector.toId}=>${connector.fromId}`)
    if (reverse !== undefined) {
      disorderedConnectorIds.add(connector.id)
      disorderedConnectorIds.add(reverse.id)
      if (reasons.length < 2) {
        const [fromName, toName] = describeElements(document, [fromEl.id, toEl.id])
        reasons.push(`${fromName} 与 ${toName} 存在双向互连环路`)
      }
    } else {
      directedPairs.set(`${connector.fromId}=>${connector.toId}`, connector)
    }
  }

  // 票数相等时仅用非回边打破平局，保留与合法回边并行的普通错连。
  const majoritySign = Math.sign(
    balance ||
      candidates.reduce((sum, v) => sum + (Math.abs(v[axis]) > 24 ? Math.sign(v[axis]) : 0), 0),
  )
  // 两个并列状态均能返回同一上游，彼此间的横向跃迁不代表整图流向。
  // 只排除这对状态间有标注的边，不能让一处回环掩盖其他逆序。
  const returnTargets = new Map<string, Set<string>>()
  for (const v of returns) {
    if (!isRetry(v.connector.text ?? '')) continue
    const targets = returnTargets.get(v.from.id) ?? new Set<string>()
    targets.add(v.to.id)
    returnTargets.set(v.from.id, targets)
  }
  if (votes.filter((v) => v[axis] * majoritySign > 24).length >= 2) {
    for (const vector of candidates) {
      if (vector[axis] * majoritySign >= -24) continue
      const left = returnTargets.get(vector.from.id)
      const right = returnTargets.get(vector.to.id)
      if (
        // 共享恢复目标的并列状态允许显式超时退出，其他转移仍按主轴判定。
        left &&
        right &&
        isTimeoutExit(
          vector.connector.text ?? '',
          balance === 0 &&
            'text' in vector.to &&
            /^已?(?:取消|终止|关闭|失效)(?:[\s（(]|$)/u.test(vector.to.text?.trim() ?? ''),
        ) &&
        [...left].some((id) => right.has(id)) &&
        !hasPath(outgoing, vector.to.id, vector.from.id)
      )
        continue
      disorderedConnectorIds.add(vector.connector.id)
      if (reasons.length < 2) {
        const [fromName, toName] = describeElements(document, [vector.from.id, vector.to.id])
        reasons.push(`${fromName} → ${toName} ${axis === 'dx' ? '流向与主轴相反' : '纵向层级逆序'}`)
      }
    }
  }

  if (disorderedConnectorIds.size === 0) return undefined

  const relatedNodeIds = new Set<string>()
  for (const connector of freeConnectors) {
    if (!disorderedConnectorIds.has(connector.id)) continue
    relatedNodeIds.add(connector.fromId)
    relatedNodeIds.add(connector.toId)
  }

  return {
    id: 'rule-hierarchy-disorder',
    kind: 'hierarchy-disorder',
    severity: 'warning',
    title: `发现 ${disorderedConnectorIds.size} 条连线存在层级或流向混乱`,
    detail: reasons.join('；'),
    elementIds: [...relatedNodeIds, ...disorderedConnectorIds],
    repairElementIds: [...relatedNodeIds],
    recommendedTool: 'arrange_elements',
    suggestion:
      '请核对有向端点。对于无环数据流，建议调用 arrange_elements 的 layered-lr 或 layered-tb 整理主线和分支节点，保留标题、分区与业务回路。',
  }
}

function detectOverlappingElements(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
  edges: readonly ConnectorElement[],
  ratioThreshold: number,
): CanvasRuleFinding | undefined {
  const overlapIds = new Set<string>()
  const reportedPairs: Array<readonly [string, string]> = []
  for (let i = 0; i < freeNodes.length; i += 1) {
    for (let j = i + 1; j < freeNodes.length; j += 1) {
      const left = freeNodes[i]!
      const right = freeNodes[j]!
      if (
        (left.type === 'shape' && encloses(left, right)) ||
        (right.type === 'shape' && encloses(right, left))
      )
        continue
      const boxA = computeBoundingBox(left.position, left.size)
      const boxB = computeBoundingBox(right.position, right.size)
      const inter = intersectionArea(boxA, boxB)
      if (inter <= 0) continue
      const minArea = Math.max(1, Math.min(boxA.width * boxA.height, boxB.width * boxB.height))
      if (
        inter / minArea >
        (left.type === 'text' || right.type === 'text'
          ? Math.max(0.3, ratioThreshold)
          : ratioThreshold)
      ) {
        overlapIds.add(left.id)
        overlapIds.add(right.id)
        if (reportedPairs.length < 2) reportedPairs.push([left.id, right.id])
      }
    }
  }
  // 使用渲染器实际选择的路径。已绕开的障碍、端点和背景不算穿卡。
  const frames = containers(freeNodes)
  const cards = freeNodes.filter((n) => !frames.has(n.id))
  const overlapNodeIds = [...overlapIds]
  const repairIds = new Set(overlapNodeIds)
  const crossings: CardCrossing[] = []
  const invertedEdges: Array<{
    readonly edgeId: string
    readonly fromId: string
    readonly toId: string
  }> = []
  const detourEdges: Array<{
    readonly edgeId: string
    readonly fromId: string
    readonly toId: string
  }> = []
  for (const edge of edges) {
    const from = document.elements[edge.fromId],
      to = document.elements[edge.toId]
    if (!from || !to || from.sceneId || to.sceneId) continue
    const path = routeEdge(edge, document.elements)
    for (const card of cards) {
      if (card === from || card === to) continue
      if (!path.some((point, i) => i > 0 && segmentCrossesShape(path[i - 1]!, point, card)))
        continue
      overlapIds.add(edge.id).add(card.id)
      repairIds.add(from.id).add(to.id).add(card.id)
      crossings.push({ edgeId: edge.id, fromId: from.id, toId: to.id, cardId: card.id })
    }
    if (hasInvertedConcreteAnchors(from, to, edge.fromAnchor, edge.toAnchor)) {
      overlapIds.add(edge.id)
      repairIds.add(from.id).add(to.id)
      invertedEdges.push({ edgeId: edge.id, fromId: from.id, toId: to.id })
    } else if (isExtremeConnectorDetour(path, from, to)) {
      overlapIds.add(edge.id)
      repairIds.add(from.id).add(to.id)
      detourEdges.push({ edgeId: edge.id, fromId: from.id, toId: to.id })
    }
  }
  if (overlapIds.size === 0) return undefined

  // 点名的几组重叠元素放在一起取名：同方位的无名元素按序号区分，组与组之间不会重名
  const namedIds = [...repairIds]
  const nameById = new Map(
    describeElements(document, namedIds).map((name, index) => [namedIds[index]!, name]),
  )
  const pairs = reportedPairs.map(
    ([leftId, rightId]) => `${nameById.get(leftId)} 与 ${nameById.get(rightId)}`,
  )
  const routingOnly = pairs.length === 0 && crossings.length === 0

  return {
    id: 'rule-overlapping-elements',
    kind: 'overlapping-elements',
    severity: 'warning',
    title: routingOnly
      ? `${overlapIds.size} 条连线存在锚点反向或绕行异常`
      : `${overlapIds.size} 个自由元素存在明显重叠遮挡`,
    detail: [
      pairs.length
        ? `${pairs.join('、')} 交集面积占比超过 ${Math.round(ratioThreshold * 100)}%，影响元素可读性。`
        : '',
      ...crossings.map(
        ({ fromId, toId, cardId }) =>
          `${nameById.get(fromId)} → ${nameById.get(toId)} 的连线穿过${nameById.get(cardId)}`,
      ),
      ...invertedEdges.map(
        ({ fromId, toId }) =>
          `${nameById.get(fromId)} → ${nameById.get(toId)} 的连线锚点方向与节点位置相反`,
      ),
      ...detourEdges.map(
        ({ fromId, toId }) => `${nameById.get(fromId)} → ${nameById.get(toId)} 的连线绕行过长`,
      ),
    ]
      .filter(Boolean)
      .join('；'),
    elementIds: [...overlapIds],
    repairElementIds: [...repairIds],
    overlapNodeIds,
    crossings,
    recommendedTool: 'arrange_elements',
    suggestion: crossings.length
      ? '建议调用 arrange_elements 仅整理被遮挡的卡片和连线端点，保留原有业务关系。'
      : routingOnly
        ? '建议调用 arrange_elements 重新整理连线端点布局，或用 update_elements 将连线锚点调整为 auto。'
        : '建议调用 arrange_elements 为重叠元素重新计算互不重叠的安全坐标。',
  }
}

function detectUnnamedShapes(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
): CanvasRuleFinding | undefined {
  const emptyShapes = freeNodes.filter(
    (node) => node.type === 'shape' && !node.text.trim() && !groupsExistingCards(node, freeNodes),
  )
  if (emptyShapes.length === 0) return undefined

  const names = nameElements(
    document,
    emptyShapes.map((item) => item.id),
  )
  return {
    id: 'rule-unnamed-shape',
    kind: 'unnamed-shape',
    severity: 'info',
    title: `${emptyShapes.length} 个图形尚未填写标题说明`,
    detail: `${names} 为空白图形，尚未填写文字，对话上下文与语义检索均无法识别其含义。`,
    elementIds: emptyShapes.map((item) => item.id),
    recommendedTool: 'update_elements',
    suggestion: `建议调用 update_elements 为 ${names} 补充明确的业务说明文本。`,
  }
}

/** 对画布文档执行离线纯规则结构健康检测，产出结构化体检报告。 */
export function inspectCanvasDocument(
  document: CanvasDocument,
  options: InspectCanvasOptions = {},
): CanvasInspectionReport {
  const activeCategories = new Set<CanvasRuleCategory>(
    options.categories ?? ALL_CANVAS_RULE_CATEGORIES,
  )
  const overlapThreshold = options.overlapRatioThreshold ?? DEFAULT_OVERLAP_RATIO_THRESHOLD
  const draftIds = options.draftElementIds ?? []

  const allElements = Object.values(document.elements)
  const visibleNodes = allElements.filter(
    (element) => element.type !== 'connector' && element.type !== 'scene',
  )
  // 排除隶属 scene 的受控模板子元素与连线，防止对海报叠加背景与表格单元格误报
  const freeNodes = visibleNodes.filter((element) => element.sceneId === undefined)
  const connectors = allElements.filter(
    (element): element is ConnectorElement => element.type === 'connector',
  )
  const freeConnectors = connectors.filter((connector) => connector.sceneId === undefined)
  const scenes = allElements.filter((element) => element.type === 'scene')

  // 尚未定稿的元素视同尚未参与构图：自身与两端连着它的连线都不参与规则检出
  let settledNodes = freeNodes
  let settledConnectors = freeConnectors
  if (draftIds.length > 0) {
    const draftSet = new Set(draftIds)
    settledNodes = freeNodes.filter((node) => !draftSet.has(node.id))
    settledConnectors = freeConnectors.filter(
      (connector) => !draftSet.has(connector.fromId) && !draftSet.has(connector.toId),
    )
  }

  const findings: CanvasRuleFinding[] = []
  if (activeCategories.has('isolated-node')) {
    const finding = detectIsolatedNodes(document, settledNodes, settledConnectors)
    if (finding !== undefined) findings.push(finding)
  }
  if (activeCategories.has('overlapping-elements')) {
    const finding = detectOverlappingElements(
      document,
      settledNodes,
      settledConnectors,
      overlapThreshold,
    )
    if (finding !== undefined) findings.push(finding)
  }
  if (activeCategories.has('hierarchy-disorder')) {
    const finding = detectHierarchyDisorder(document, settledConnectors)
    if (finding !== undefined) findings.push(finding)
  }
  if (activeCategories.has('duplicate-content')) {
    const finding = detectDuplicateContent(document, settledNodes)
    if (finding !== undefined) findings.push(finding)
  }
  if (activeCategories.has('unnamed-shape')) {
    const finding = detectUnnamedShapes(document, settledNodes)
    if (finding !== undefined) findings.push(finding)
  }

  const penalty = findings.reduce((sum, item) => sum + (item.severity === 'warning' ? 18 : 8), 0)
  const score = Math.max(0, 100 - penalty)
  const summary =
    findings.length === 0
      ? `画布健康评分 100 分（共 ${visibleNodes.length} 个可见元素、${connectors.length} 条连线），未发现结构异常。`
      : `画布健康评分 ${score} 分，检出 ${findings.length} 项结构建议：${findings.map((item) => item.title).join('；')}。`

  return {
    score,
    summary,
    counts: {
      totalVisibleNodes: visibleNodes.length,
      freeVisibleNodes: freeNodes.length,
      connectors: connectors.length,
      scenes: scenes.length,
      findings: findings.length,
    },
    findings,
  }
}
