import type { CanvasElement, ConnectorElement, Point, ShapeElement } from '../../shared/element'
import type { MutableLayoutDraft as Draft } from './create-elements-layout'
import type { SchemaIssue } from '../validate'
import { fitCard } from '../../canvas/layout/measure'
import { connectorLabelBox } from '../../canvas/layout/connectorGeometry'
import { layoutCards, overlaps } from '../../canvas/layout/spatial'

type Node = Pick<CanvasElement, 'position' | 'size'>
type Moves = Map<CanvasElement, Point>
export interface InsertionPlan {
  issue: SchemaIssue | null
  updates: { id: string; type: string; data: Record<string, unknown> }[]
  split?: {
    edge: ConnectorElement
    continuation?: ConnectorElement
    milestone: Draft
    reversed: boolean
    turnsDown: boolean
  }
}

const aligned = (a: number, b: number) => Math.abs(a - b) <= 3
const right = (node: Node) => node.position.x + node.size.width
const bottom = (node: Node) => node.position.y + node.size.height
const timed = (node: { text?: string }) =>
  /^(?:W\s*\d+|第\s*\d+\s*周|Q[1-4]|\d{4}年)/i.test(node.text?.trim() ?? '')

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
  const links = all.filter((n): n is ConnectorElement => n.type === 'connector' && !n.sceneId)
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
  const outgoing = links.filter((e) => e.fromId === anchor.id)
  const successors = explicit ? row.filter((n) => outgoing.some((e) => e.toId === n.id)) : []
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
  if (edges.length > 2 || (edges.length === 2 && !continuation) || linked(next, anchor).length)
    return reject('里程碑间存在多条或反向连线，请先确认主线方向。')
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
  if (!milestone.hasExplicitSize)
    milestone.size = fitCard(
      { width: Math.max(anchor.size.width, milestone.size.width), height: anchor.size.height },
      milestone.text!,
      milestone.shapeKind === 'diamond',
      typeof milestone.style.fontSize === 'number' ? milestone.style.fontSize : 14,
    )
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
    const connected = reversed ? linked(node, previous) : linked(previous, node)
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
  if (mode === 'swimlane') return expandLanes(all, cards, drafts, anchors)
  // 一对里程碑和附注共用一个前驱，允许提供在任一项上。
  const anchor = anchors.find((id) => id !== undefined)
  if (mode && anchors.some((id) => id !== undefined && id !== anchor))
    return reject('路线图插单只能指定一个前置里程碑。')
  return insertMilestone(all, cards, drafts, anchor, mode === 'roadmap')
}
