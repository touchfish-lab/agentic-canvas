import type { CanvasElement, ConnectorElement, Point, ShapeElement } from '../../shared/element'
import {
  boundingBoxCenter,
  computeElementBoundingBox,
  resolveConnectorSide,
} from '../../shared/geometry'
import type { MutableLayoutDraft as Draft } from './create-elements-layout'
import type { SchemaIssue } from '../validate'
import { fitCard } from '../../canvas/layout/measure'
import { connectorLabelBox } from '../../canvas/layout/connectorGeometry'
import { connectorHitsCard, layoutCards, overlaps, routeEdge } from '../../canvas/layout/spatial'
import { resolveConnectorPath } from '../../canvas/renderer/connectorPath'

type Node = Pick<CanvasElement, 'position' | 'size'>
type Moves = Map<CanvasElement, Point>
type LinkPatch = Partial<Pick<ConnectorElement, 'fromId' | 'toId' | 'fromAnchor' | 'toAnchor'>>
type FlowLink = ConnectorElement & { directed: boolean; pointsToStart: boolean }

/** 布局按箭头阅读依赖，写回时还原连线的存储顺序，保留原样式及两端的锚点约定。 */
export function storedLinkPatch(pointsToStart: boolean, patch: LinkPatch): LinkPatch {
  if (!pointsToStart) return patch
  return {
    ...(patch.fromId && { toId: patch.fromId }),
    ...(patch.toId && { fromId: patch.toId }),
    ...(patch.fromAnchor && { toAnchor: patch.fromAnchor }),
    ...(patch.toAnchor && { fromAnchor: patch.toAnchor }),
  }
}

function readLink(edge: ConnectorElement): FlowLink {
  const { arrowStart = false, arrowEnd = true } = edge.style
  const pointsToStart = arrowStart && !arrowEnd
  return {
    ...edge,
    directed: arrowStart !== arrowEnd,
    pointsToStart,
    fromId: pointsToStart ? edge.toId : edge.fromId,
    toId: pointsToStart ? edge.fromId : edge.toId,
    fromAnchor: pointsToStart ? edge.toAnchor : edge.fromAnchor,
    toAnchor: pointsToStart ? edge.fromAnchor : edge.toAnchor,
  }
}

export interface InsertionPlan {
  issue: SchemaIssue | null
  updates: { id: string; type: string; data: Record<string, unknown> }[]
  branches?: { fromId: string; target: Draft }[]
  before?: {
    target: ShapeElement
    incoming: Pick<FlowLink, 'id' | 'pointsToStart' | 'fromAnchor' | 'toAnchor'>[]
    horizontal: boolean
  }
  split?: {
    edge: FlowLink
    continuation?: FlowLink
    milestone: Draft
    reversed: boolean
    turnsDown: boolean
  }
}

const aligned = (a: number, b: number) => Math.abs(a - b) <= 3
const right = (node: Node) => node.position.x + node.size.width
const bottom = (node: Node) => node.position.y + node.size.height
const boxCenterDistance = (a: Node, b: Node) =>
  Math.hypot(
    a.position.x + a.size.width / 2 - (b.position.x + b.size.width / 2),
    a.position.y + a.size.height / 2 - (b.position.y + b.size.height / 2),
  )
// 区间匹配和单周的排除条件共享分隔符，避免 W9-W10C 等名称退回到单周前缀。
const weekSeparator = /[ \t]*[-–—~至～－][ \t]*(?:W[ \t]*)?/.source
const weekRange = new RegExp(
  String.raw`^(W\s*)(\d+)(?:(${weekSeparator})(\d+))?(?!\w|${weekSeparator}\d)`,
  'i',
)

function readWeek(text?: string) {
  const match = text?.match(weekRange)
  if (!match) return
  return { start: Number(match[2]), end: Number(match[4] ?? match[2]), single: !match[4] }
}

function invalidWeek(week: ReturnType<typeof readWeek>, previousEnd = 0) {
  if (!week) return false
  return !Number.isSafeInteger(week.end) || week.end < week.start || week.start < previousEnd
}

const timed = (node: { text?: string }) => {
  const text = node.text?.trim() ?? ''
  return weekRange.test(text) || /^(?:第\s*\d+\s*周|Q[1-4]|\d{4}年)/i.test(text)
}

function reject(message: string, path = '/insertMode'): InsertionPlan {
  return { issue: { path, message }, updates: [] }
}

/** 仅检查本次改动形成的冲突，其他图元作为固定障碍。 */
function finish(
  all: CanvasElement[],
  drafts: Draft[],
  moves: Moves,
  split?: InsertionPlan['split'],
): InsertionPlan {
  const occupied: Node[] = all.filter(
    (n) => n.type !== 'connector' && n.type !== 'scene' && !moves.has(n),
  )
  const updates = Array.from(moves, ([node, position]) => ({
    id: node.id,
    type: node.type,
    data: { position },
  }))
  const moved = Array.from(moves, ([node, position]) => ({ position, size: node.size }))
  for (const box of [...moved, ...drafts]) {
    if (occupied.some((other) => overlaps(other, box)))
      return reject('插入后将与现有内容重叠，请核对目标行列或调整卡片尺寸。')
    occupied.push(box)
  }
  return { issue: null, updates, split }
}

/** 沿分层图的正向入边插入一步。下游返回锚点的回边仍指向原步骤。 */
function insertBefore(all: CanvasElement[], drafts: Draft[], anchorId: unknown): InsertionPlan {
  const step = drafts[0]
  if (drafts.length !== 1 || step?.kind !== 'shape') return reject('请只提供一个新增步骤 shape。')
  if (step.hasExplicitPosition)
    return reject('before 按目标步骤计算位置，请省略 position。', '/elements/0/position')
  const nodes = new Map(all.filter((n) => n.type === 'shape' && !n.sceneId).map((n) => [n.id, n]))
  const target = typeof anchorId === 'string' && nodes.get(anchorId)
  if (!target || target.type !== 'shape') return reject('请用 anchorId 指定要在其前插入的原步骤。')
  const targetCenter = boundingBoxCenter(computeElementBoundingBox(target))
  const incoming = []
  const outgoing = new Map<string, string[]>()
  for (const item of all) {
    if (item.type !== 'connector') continue
    const edge = readLink(item)
    if (!edge.directed || edge.sceneId) {
      if (edge.fromId === target.id || edge.toId === target.id)
        return reject('目标步骤存在方向不明确的连线，请核对主线。')
      continue
    }
    if (edge.toId === target.id) {
      const from = nodes.get(edge.fromId)
      if (!from) return reject('前驱端点缺失，请核对主线。')
      // 手写坐标或旧文档可以省略锚点，沿用画布对自动锚点的判向，原连线配置保留。
      const fromCenter = boundingBoxCenter(computeElementBoundingBox(from))
      incoming.push({
        edge,
        from,
        fromCenter,
        fromSide: resolveConnectorSide(from, edge.fromAnchor ?? 'auto', targetCenter),
        toSide: resolveConnectorSide(target, edge.toAnchor ?? 'auto', fromCenter),
      })
    }
    const links = outgoing.get(edge.fromId) ?? []
    links.push(edge.toId)
    outgoing.set(edge.fromId, links)
  }
  // 折行后的回滚卡也可能在目标左侧或上方。先按有向可达性排除回边，再从前驱判定主轴。
  const downstream = new Set([target.id])
  for (const id of downstream) {
    for (const next of outgoing.get(id) ?? []) downstream.add(next)
  }
  const predecessors = incoming.filter(({ from }) => !downstream.has(from.id))
  const first = predecessors.find(
    (e) =>
      (e.fromSide === 'right' && e.toSide === 'left' && e.fromCenter.x < targetCenter.x) ||
      (e.fromSide === 'bottom' && e.toSide === 'top' && e.fromCenter.y < targetCenter.y),
  )
  if (!first) return reject('找不到明确的正向前驱，请核对流程方向和插入位置。')
  const horizontal = first.fromSide === 'right'
  const axis = horizontal ? 'x' : 'y'
  const size = horizontal ? 'width' : 'height'
  const center = (node: Node) => node.position[axis] + node.size[size] / 2
  const across = horizontal ? 'y' : 'x'
  const breadth = horizontal ? 'height' : 'width'
  step.position = {
    ...target.position,
    [across]: target.position[across] + (target.size[breadth] - step.size[breadth]) / 2,
  }
  const newTarget = { ...target, position: step.position, size: step.size }
  const newCenter = boundingBoxCenter(computeElementBoundingBox(newTarget))
  const forward = []
  for (const { edge, from, fromCenter, fromSide, toSide } of predecessors) {
    const sameDirection = fromSide === first.fromSide && toSide === first.toSide
    if (!sameDirection || center(from) >= center(target))
      return reject('入边方向存在歧义，请核对主线与回边。')
    // 仅更新固定侧。省略或自动锚点继续由渲染器随端点移动计算。
    const fixed = (anchor: ConnectorElement['fromAnchor']) =>
      anchor && anchor !== 'auto' && anchor !== 'center'
    forward.push({
      id: edge.id,
      pointsToStart: edge.pointsToStart,
      ...(fixed(edge.fromAnchor) && { fromAnchor: resolveConnectorSide(from, 'auto', newCenter) }),
      ...(fixed(edge.toAnchor) && {
        toAnchor: resolveConnectorSide(newTarget, 'auto', fromCenter),
      }),
    })
  }
  const moves: Moves = new Map()
  for (const id of downstream) {
    const node = nodes.get(id)
    // 只有原步骤和主轴前方的自由步骤需要为新卡腾出位置。
    if (!node || (node !== target && center(node) <= center(target))) continue
    moves.set(node, { ...node.position, [axis]: node.position[axis] + step.size[size] + 64 })
  }
  return { ...finish(all, drafts, moves), before: { target, incoming: forward, horizontal } }
}

/** 新增或移动的步骤也可能挡住另一条路径。按最终端点、避障路由和标签位置检查本次变化。 */
export function flowConnectorConflict(
  map: Readonly<Record<string, CanvasElement>>,
  changed: ReadonlySet<string>,
  step?: { id: string; axis: 'x' | 'y' },
) {
  const all = Object.values(map)
  const cards = all.filter((n) => n.type !== 'connector' && n.type !== 'scene')
  return all.find((edge) => {
    if (edge.type !== 'connector') return false
    const from = map[edge.fromId]
    const to = map[edge.toId]
    const affected = changed.has(edge.id) || changed.has(edge.fromId) || changed.has(edge.toId)
    if (!from || !to) return affected
    const path = routeEdge(edge, map)
    if (step && (step.id === edge.fromId || step.id === edge.toId)) {
      const { axis } = step
      const center = (n: CanvasElement) => boundingBoxCenter(computeElementBoundingBox(n))[axis]
      const sign = readLink(edge).pointsToStart ? -1 : 1
      if (
        sign * (center(to) - center(from)) <= 0 ||
        path.some((p, i) => i > 0 && sign * (p[axis] - path[i - 1]![axis]) < 0)
      )
        return true
    }
    const label = edge.text
      ? connectorLabelBox(resolveConnectorPath(edge, path).mid, edge.text)
      : null
    const labelBox = label && { position: label, size: label }
    return cards.some((card) => {
      if (!affected && !changed.has(card.id)) return false
      return connectorHitsCard(card, from, to, path, labelBox)
    })
  })
}

/** 将追加分支放在锚点附近最先可用的方向，保留已有图元坐标。 */
function insertBranches(all: CanvasElement[], drafts: Draft[], anchors: unknown[]): InsertionPlan {
  if (drafts.some((draft) => draft.kind === 'connector'))
    return reject('分支插入会自动连接父节点，请只提供新节点。')
  const nodes = all.filter(
    (node): node is ShapeElement | Extract<CanvasElement, { type: 'text' }> =>
      node.type === 'shape' || node.type === 'text',
  )
  if (anchors.length !== drafts.length || anchors.some((anchor) => typeof anchor !== 'string'))
    return reject('每个追加节点都需用 anchorId 指定所属父节点。', '/elements')

  const moves: Moves = new Map()
  const branches: NonNullable<InsertionPlan['branches']> = []
  for (const [index, draft] of drafts.entries()) {
    const anchor = nodes.find((node) => node.id === anchors[index])
    if (!anchor)
      return reject(
        '未找到追加分支的 anchorId，请使用现有父节点真实 ID。',
        '/elements/' + index + '/anchorId',
      )
    if (!draft.hasExplicitSize)
      draft.size = fitCard(
        { width: Math.max(180, anchor.size.width), height: draft.size.height },
        draft.text ?? '',
        draft.shapeKind === 'diamond',
        typeof draft.style.fontSize === 'number' ? draft.style.fontSize : 14,
      )
    const candidates = [
      { x: right(anchor) + 48, y: anchor.position.y },
      { x: anchor.position.x, y: bottom(anchor) + 36 },
      { x: anchor.position.x - draft.size.width - 48, y: anchor.position.y },
      { x: anchor.position.x, y: anchor.position.y - draft.size.height - 36 },
    ]
    const occupied: Node[] = [
      ...nodes.filter((node) => node !== anchor),
      ...branches.map((branch) => branch.target),
    ]
    const position = candidates
      .sort(
        (a, b) =>
          boxCenterDistance({ position: a, size: draft.size }, anchor) -
          boxCenterDistance({ position: b, size: draft.size }, anchor),
      )
      .find((candidate) =>
        occupied.every((node) => !overlaps(node, { position: candidate, size: draft.size })),
      )
    if (!position)
      return reject(
        '父节点四周均被占用，未写入分支。请先整理父节点附近空间后重试。',
        '/elements/' + index + '/anchorId',
      )
    draft.position = position
    branches.push({ fromId: anchor.id, target: draft })
  }
  return { ...finish(all, drafts, moves), branches }
}

/** 从插入点沿唯一的周次依赖回溯首列；合流、回环或方向不明确时不能据此改写标题。 */
function firstRoadmapStage(anchor: ShapeElement, stages: ShapeElement[], links: FlowLink[]) {
  const seen = new Set<string>()
  let first = anchor
  while (!seen.has(first.id)) {
    seen.add(first.id)
    const incoming = links.filter((edge) => edge.toId === first.id)
    const previous = stages.filter((stage) => incoming.some((edge) => edge.fromId === stage.id))
    if (!previous.length) return first
    if (previous.length !== 1 || incoming.some((edge) => !edge.directed)) return
    first = previous[0]!
  }
}

/** 插单占用原后继的周次时，把有向主线展开成单行，避免下游阶段折回。 */
function rescheduleWeeks(
  all: CanvasElement[],
  cards: CanvasElement[],
  links: FlowLink[],
  drafts: Draft[],
  anchor: ShapeElement,
  next: ShapeElement,
  split: NonNullable<InsertionPlan['split']>,
  shift: number,
) {
  const { milestone, edge, reversed } = split
  const note = drafts.find((d) => d.kind === 'text')
  const stages = cards.filter(
    (n): n is ShapeElement => n.type === 'shape' && weekRange.test(n.text),
  )
  const weekIds = new Set(stages.map((node) => node.id))
  const tail: ShapeElement[] = []
  const seen = new Set([anchor.id])
  let total = 0
  let current: ShapeElement | undefined = next
  while (current) {
    if (seen.has(current.id)) return reject('路线图存在回环，请确认主线方向。')
    seen.add(current.id)
    const week = readWeek(current.text)!
    if (invalidWeek(week, total) || !Number.isSafeInteger(week.end + shift))
      return reject('下游周次范围无效或时间倒退，请确认路线图主线。')
    total = week.end
    const previous = tail.at(-1) ?? anchor
    // 来自其他周次的入边意味着合流。禁止把另一份计划当成后继改写，也不能只顺延到歧义处。
    const targets = new Set<string>()
    for (const link of links) {
      if (
        link.toId === current.id &&
        weekIds.has(link.fromId) &&
        (!link.directed || link.fromId !== previous.id)
      )
        return reject('下游周次存在合流或方向不明确的依赖，请确认主线。')
      if (link.fromId !== current.id || !weekIds.has(link.toId)) continue
      if (!link.directed) return reject('下游周次依赖方向不明确，请确认主线。')
      targets.add(link.toId)
    }
    tail.push(current)
    const following = stages.filter((n) => targets.has(n.id))
    if (following.length > 1) return reject('下游有多条周次分支，请确认主线。')
    current = following[0]
  }
  const moves: Moves = new Map()
  const gap = (label?: string) =>
    Math.max(40, connectorLabelBox(anchor.position, label ?? '').width + 16)
  // 折行后可能从右向左推进。每列按阶段卡片和批注中较宽的一项占位。
  let cursor = reversed ? anchor.position.x : right(anchor)
  const placeColumn = (width: number, spacing: number) => {
    const left = reversed ? cursor - spacing - width : cursor + spacing
    cursor = reversed ? left : left + width
    return left
  }
  const x = placeColumn(Math.max(milestone.size.width, note?.size.width ?? 0), gap(edge.text))
  const y = anchor.position.y
  milestone.position = { x, y }
  const annotations = cards.filter((n) => n.type === 'text')
  const above = (node: ShapeElement) =>
    annotations.find(
      (n) =>
        aligned(n.position.x, node.position.x) &&
        bottom(n) <= node.position.y &&
        node.position.y - bottom(n) <= 64,
    )
  const upper = above(anchor)
  if (note)
    note.position = { x, y: upper ? bottom(upper) - note.size.height : bottom(milestone) + 24 }
  let spacing = 40
  const updates: InsertionPlan['updates'] = []
  for (const [i, node] of tail.entries()) {
    const attached = annotations.filter(
      (n) =>
        aligned(n.position.x, node.position.x) &&
        ((bottom(n) <= node.position.y && node.position.y - bottom(n) <= 64) ||
          (n.position.y >= bottom(node) &&
            n.position.y - bottom(node) <= 64 &&
            !tail.some((other) => above(other) === n))),
    )
    const left = placeColumn(
      Math.max(node.size.width, ...attached.map((item) => item.size.width)),
      spacing,
    )
    moves.set(node, { x: left, y })
    for (const item of attached)
      moves.set(item, { x: left, y: y + item.position.y - node.position.y })
    const edges = links.filter((e) => e.fromId === node.id && e.toId === tail[i + 1]?.id)
    for (const e of edges)
      updates.push({
        id: e.id,
        type: 'connector',
        data: storedLinkPatch(e.pointsToStart, {
          fromAnchor: reversed ? 'left' : 'right',
          toAnchor: reversed ? 'right' : 'left',
        }),
      })
    spacing = Math.max(40, ...edges.map((e) => gap(e.text)))
  }
  const plan = finish(all, drafts, moves, split)
  if (plan.issue) return plan
  const shiftLabel = (text: string) =>
    text.replace(
      weekRange,
      (_, prefix, start, sep, end) =>
        prefix + (Number(start) + shift) + (end ? sep + (Number(end) + shift) : ''),
    )
  for (const update of [...plan.updates, ...updates]) {
    const node = all.find((n) => n.id === update.id)
    if (node && 'text' in node && node.text && weekRange.test(node.text))
      update.data.text = shiftLabel(node.text)
  }
  const heading = /(?<!\d)(\d+)(?=\s*周.*路线图)/u
  const first = firstRoadmapStage(anchor, stages, links)
  const tailLeft = Math.min(...tail.map((card) => card.position.x))
  const titles = all
    .filter((n) => n.type === 'text')
    .filter((n) => !n.sceneId && !moves.has(n))
    .filter(
      (n) =>
        first &&
        Number(n.text.match(heading)?.[1]) === total &&
        ((n.style.fontSize ?? 0) >= 20 || n.size.width >= 480) &&
        bottom(n) <= first.position.y &&
        first.position.y - bottom(n) <= Math.max(240, first.size.height + 64) &&
        (aligned(n.position.x, first.position.x) ||
          (n.position.x <= right(anchor) && right(n) >= tailLeft)) &&
        // 首列前若另有周计划，不能把它的标题认作当前计划的短标题。
        !stages.some(
          (stage) =>
            stage.position.y >= bottom(n) &&
            stage.position.y < first.position.y &&
            stage.position.x < right(n) &&
            right(stage) > n.position.x,
        ),
    )
  if (titles.length === 1 && titles[0]?.type === 'text') {
    const title = titles[0]
    updates.push({
      id: title.id,
      type: 'text',
      data: { text: title.text.replace(heading, String(total + shift)) },
    })
  }
  plan.updates.push(...updates)
  return plan
}

/** 从主线出边确定行进方向，只在当前行向右腾出一列。 */
function insertMilestone(
  all: CanvasElement[],
  cards: CanvasElement[],
  drafts: Draft[],
  anchorId: unknown,
  explicit: boolean,
) {
  const milestone = drafts.find((d) => d.kind === 'shape')
  const note = drafts.find((d) => d.kind === 'text')
  if (!milestone || drafts.length !== (note ? 2 : 1))
    return explicit ? reject('路线图插单需提供一个 shape 和可选的一条 text 说明。') : undefined
  const shapes = cards.filter((n) => n.type === 'shape')
  const links = all
    .filter((n): n is ConnectorElement => n.type === 'connector' && !n.sceneId)
    .map(readLink)
  const linked = (a: ShapeElement, b: ShapeElement) =>
    links.filter((e) => e.fromId === a.id && e.toId === b.id)
  // 旧版手写坐标仅在明确的时间主线上启用，普通自由图继续使用原有避让策略。
  const anchor = explicit
    ? shapes.find((n) => n.id === anchorId)
    : shapes
        .filter(
          (n) =>
            timed(n) &&
            aligned(n.position.y, milestone.position.y) &&
            n.position.x < milestone.position.x,
        )
        .sort((a, b) => b.position.x - a.position.x)[0]
  if (!anchor) return explicit ? reject('请用 shape.anchorId 指向已有的前一个里程碑。') : undefined
  const row = shapes
    .filter((n) => aligned(n.position.y, anchor.position.y))
    .sort((a, b) => a.position.x - b.position.x)
  const outgoing = links.filter((e) => e.directed && e.fromId === anchor.id)
  const weeks = new Set(shapes.filter((n) => weekRange.test(n.text)).map((n) => n.id))
  const ambiguous = links.some(
    (edge) =>
      !edge.directed &&
      ((edge.fromId === anchor.id && weeks.has(edge.toId)) ||
        (edge.toId === anchor.id && weeks.has(edge.fromId))),
  )
  if (explicit && ambiguous) return reject('里程碑与其他周次之间存在方向不明确的连线，请核对主线。')
  const weekTargets = shapes.filter((n) => weeks.has(n.id) && outgoing.some((e) => e.toId === n.id))
  const successors =
    explicit && weekTargets.length
      ? weekTargets
      : explicit
        ? row.filter((n) => outgoing.some((e) => e.toId === n.id))
        : []
  if (explicit && !successors.length) {
    // 没有同行出边时，才允许沿明确向下的折返边继续。
    const downward = outgoing.filter((e) => e.fromAnchor === 'bottom' && e.toAnchor === 'top')
    successors.push(
      ...shapes.filter(
        (n) => n.position.y > anchor.position.y && downward.some((e) => e.toId === n.id),
      ),
    )
  }
  if (successors.length > 1) return reject('存在多个后继节点，请先确认路线图主线。')
  const next = successors[0] ?? row[row.indexOf(anchor) + 1]
  if (!next) return explicit ? reject('请选择主线还有后继节点的里程碑。') : undefined
  const edges = linked(anchor, next)
  if (!explicit && (!timed(next) || !edges.length || milestone.position.x > next.position.x + 3))
    return
  if (!edges.length && !(timed(anchor) && timed(next)))
    return reject('无法确定路线图后继关系，请核对里程碑和主线连线。')
  // 既有路线图可能同时持有自动连线和后来单独补的带标签连线。分成两段，复用两个 ID。
  const edge = edges.find((e) => e.text) ?? edges[0]
  const continuation = edges.find((e) => e !== edge && !e.text)
  if (
    edges.some((e) => !e.directed) ||
    edges.length > 2 ||
    (edges.length === 2 && !continuation) ||
    linked(next, anchor).length
  )
    return reject('里程碑间存在多条或反向连线，请先确认主线方向。')
  if (!milestone.hasExplicitSize)
    milestone.size = fitCard(
      { width: Math.max(anchor.size.width, milestone.size.width), height: anchor.size.height },
      milestone.text!,
      milestone.shapeKind === 'diamond',
      typeof milestone.style.fontSize === 'number' ? milestone.style.fontSize : 14,
    )
  const insertedWeek = readWeek(milestone.text)
  const anchorWeek = readWeek(anchor.text)
  const nextWeek = readWeek(next.text)
  if (
    invalidWeek(insertedWeek) ||
    invalidWeek(anchorWeek) ||
    invalidWeek(nextWeek, anchorWeek?.end)
  )
    return reject('里程碑周次范围无效或时间倒退，请核对起止周和主线方向。')
  if (explicit && insertedWeek && weeks.has(anchor.id) && !timed(next))
    return reject('无法确认下一周次，请核对路线图主线。')
  if (explicit && edge && insertedWeek && nextWeek && insertedWeek.start === nextWeek.start) {
    const end = insertedWeek.single ? nextWeek.end : insertedWeek.end
    const shift = end - insertedWeek.start + 1
    const reversed = row.includes(next)
      ? next.position.x < anchor.position.x
      : row.some(
          (n) => n.position.x > anchor.position.x && linked(n, anchor).some((e) => e.directed),
        )
    return rescheduleWeeks(
      all,
      cards,
      links,
      drafts,
      anchor,
      next,
      { edge, continuation, milestone, reversed, turnsDown: false },
      shift,
    )
  }
  // 折返点先沿本行的来向插入，再从新增节点向下连到原有下一行。
  const turnsDown = !row.includes(next)
  const incoming = turnsDown ? row.filter((n) => linked(n, anchor).length) : []
  if (turnsDown && incoming.length !== 1) return reject('无法确定折返点方向，请核对前一个里程碑。')
  const reversed = turnsDown
    ? incoming[0]!.position.x > anchor.position.x
    : next.position.x < anchor.position.x
  const [left, rightNode] = reversed ? [next, anchor] : [anchor, next]
  const gap = turnsDown ? 40 : Math.max(24, Math.min(64, rightNode.position.x - right(left)))
  const label = connectorLabelBox(anchor.position, edge?.text ?? '')
  const labeledGap = Math.max(gap, label.width + 16)
  const x = turnsDown && reversed ? anchor.position.x : right(left) + (reversed ? gap : labeledGap)
  milestone.position = { x, y: anchor.position.y }
  // 折行图批注统一放在里程碑上方。行间上下等距时，下方文字属于下一行。
  const above = (node: ShapeElement) =>
    cards.find(
      (card) =>
        card.type === 'text' &&
        aligned(card.position.x, node.position.x) &&
        bottom(card) <= node.position.y &&
        node.position.y - bottom(card) <= 64,
    )
  if (note) {
    const reference = above(anchor) ?? (turnsDown ? undefined : above(next))
    if (reference && !note.hasExplicitSize)
      note.size = {
        width: Math.max(note.size.width, milestone.size.width),
        height: Math.max(note.size.height, reference.size.height),
      }
    note.position = {
      x,
      y: reference ? bottom(reference) - note.size.height : bottom(milestone) + 24,
    }
  }
  const dx = Math.max(
    0,
    x +
      Math.max(milestone.size.width, note?.size.width ?? 0) +
      (reversed ? labeledGap : gap) -
      rightNode.position.x,
  )
  const moves: Moves = new Map()
  let previous = left
  const moving = turnsDown && !reversed ? [] : row.slice(row.indexOf(rightNode))
  for (const node of moving) {
    if (!dx) break
    if (insertedWeek && weeks.has(previous.id) && !timed(node)) break
    const [from, to] = reversed ? [node, previous] : [previous, node]
    const connected = linked(from, to)
    if (connected.some((edge) => !edge.directed) || linked(to, from).length)
      return reject('后续里程碑连线方向不明确，请核对路线图主线。')
    if (!connected.length && !(explicit && timed(previous) && timed(node))) {
      break
    }
    moves.set(node, { ...node.position, x: node.position.x + dx })
    const upperNote = above(node)
    for (const card of cards) {
      if (!aligned(card.position.x, node.position.x) || card === node) continue
      const gapY = Math.max(card.position.y - bottom(node), node.position.y - bottom(card))
      if (gapY < 0 || gapY > 64 || card === next) continue
      const follows =
        card.type === 'text'
          ? !upperNote || card === upperNote
          : card.type === 'shape' &&
            !timed(card) &&
            (linked(card, node).length || linked(node, card).length)
      if (follows) {
        moves.set(card, { ...card.position, x: card.position.x + dx })
      }
    }
    previous = node
  }
  return finish(all, drafts, moves, edge && { edge, continuation, milestone, reversed, turnsDown })
}

/** 以原卡片 ID 归组，按每行实际增加的高度顺延后续泳道。 */
function expandLanes(
  all: CanvasElement[],
  cards: CanvasElement[],
  drafts: Draft[],
  anchors: unknown[],
) {
  const groups = new Map<ShapeElement, Draft[]>()
  for (const [i, draft] of drafts.entries()) {
    const anchor = cards.find((n) => n.id === anchors[i])
    if (draft.kind === 'connector' || anchor?.type !== 'shape')
      return reject('每条泳道详情都需用 anchorId 指向原行的阶段卡片。')
    const group = groups.get(anchor) ?? []
    group.push(draft)
    groups.set(anchor, group)
  }
  // 按不同原单元格计数，避免某行详情较多就压过其他行。票数相同时按输入顺序提示。
  const targets = [...groups.keys()]
  let first = targets[0]!
  let score = 0
  for (const target of targets) {
    const count = targets.filter((n) => aligned(target.position.x, n.position.x)).length
    if (count > score) {
      first = target
      score = count
    }
    if (score === targets.length) break
  }
  const shapes = cards.filter((n) => n.type === 'shape')
  const rowAt = (node: ShapeElement) => shapes.filter((n) => aligned(n.position.y, node.position.y))
  const columns = rowAt(first).map((n) => n.position.x)
  const rows = shapes
    .filter((n) => aligned(n.position.x, first.position.x))
    .sort((a, b) => a.position.y - b.position.y)
    .map((anchor) => ({
      anchor,
      row: rowAt(anchor).filter((n) => columns.some((x) => aligned(x, n.position.x))),
    }))
    .filter(({ row }) => row.length >= 2 && row.length === columns.length)
  if (rows.length < 2) return reject('未找到列对齐的多行泳道，请核对原卡片。')
  const mismatch = targets.find((node) => !aligned(node.position.x, first.position.x))
  if (mismatch) {
    const header = cards
      .filter((node) => node.type === 'text')
      .filter(
        (node) => aligned(node.position.x, first.position.x) && bottom(node) <= first.position.y,
      )
      .sort((a, b) => b.position.y - a.position.y)[0]
    const title = header?.text.slice(0, 32) ?? 'x=' + first.position.x
    const choices = rows.map(({ anchor, row }) => {
      const heading = row.reduce((left, node) => (node.position.x < left.position.x ? node : left))
      return (
        '「' + heading.text.slice(0, 20) + '」' + anchor.id + '（' + anchor.text.slice(0, 18) + '）'
      )
    })
    return reject(
      '泳道 anchorId ' +
        mismatch.id +
        ' 跨列，整批未写入。若目标为「' +
        title +
        '」，请按行改用 ' +
        choices.join('、') +
        '。核对所有 anchorId 后整批重试，请勿拆分。',
      '/elements/' + anchors.indexOf(mismatch.id) + '/anchorId',
    )
  }
  if (targets.some((node) => !rows.some(({ anchor }) => anchor === node)))
    return reject('未找到列对齐的多行泳道，请核对原卡片。')
  const connected = new Set(
    all.flatMap((node) => (node.type === 'connector' ? [node.fromId, node.toId] : [])),
  )
  const column = cards
    .filter(
      (node) =>
        (node.type === 'shape' || node.type === 'text') &&
        aligned(node.position.x, first.position.x) &&
        !connected.has(node.id),
    )
    .sort((a, b) => a.position.y - b.position.y)
  const moves: Moves = new Map()
  let end = -Infinity
  for (const [i, { anchor, row }] of rows.entries()) {
    const offset = Math.max(0, end + 24 - anchor.position.y)
    const details = groups.get(anchor)
    if (!offset && !details) continue
    // 分批追加时只接续原行下方同列、等宽、间隔恰为 16 的孤立详情。
    const nextRow = rows[i + 1]?.anchor.position.y ?? Infinity
    const rowWithDetails: CanvasElement[] = [...row]
    end = Math.max(...row.map(bottom))
    for (const card of column) {
      if (card.position.y >= nextRow) break
      if (card.position.x !== anchor.position.x || card.size.width !== anchor.size.width) continue
      if (card.position.y !== end + 16 || bottom(card) > nextRow) continue
      rowWithDetails.push(card)
      end = bottom(card)
    }
    if (offset) {
      for (const card of rowWithDetails) {
        moves.set(card, { ...card.position, y: card.position.y + offset })
      }
      end += offset
    }
    for (const detail of details ?? []) {
      if (!detail.hasExplicitSize)
        detail.size = fitCard(
          { width: anchor.size.width, height: detail.size.height },
          detail.text!,
          detail.shapeKind === 'diamond',
          typeof detail.style.fontSize === 'number' ? detail.style.fontSize : 14,
        )
      detail.position = { x: anchor.position.x, y: end + 16 }
      end = bottom(detail)
    }
  }
  return finish(all, drafts, moves)
}

export function planInsertion(
  drafts: Draft[],
  input: Readonly<Record<string, unknown>>,
  all: CanvasElement[],
) {
  const mode = input.insertMode
  if (!mode && (drafts.length !== 1 || drafts[0]!.kind !== 'shape' || !timed(drafts[0]!))) return
  const cards = layoutCards(all.filter((n) => !n.sceneId))
  const anchors = Array.isArray(input.elements) ? input.elements.map((item) => item.anchorId) : []
  if (mode === 'before') return insertBefore(all, drafts, anchors[0])
  if (mode === 'branch') return insertBranches(all, drafts, anchors)
  if (mode === 'swimlane') return expandLanes(all, cards, drafts, anchors)
  // 一对里程碑和附注共用一个前驱，允许提供在任一项上。
  const anchor = anchors.find((id) => id !== undefined)
  if (mode && anchors.some((id) => id !== undefined && id !== anchor))
    return reject('路线图插单只能指定一个前置里程碑。')
  return insertMilestone(all, cards, drafts, anchor, mode === 'roadmap')
}
