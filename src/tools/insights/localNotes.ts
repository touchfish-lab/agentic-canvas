import { containers, encloses, overlaps } from '../../canvas/layout/spatial'
import type { CanvasDocument, CanvasElement, Point } from '../../shared/element'
import type { PlannedElement } from '../../shared/tool-protocol'
import type { MutableLayoutDraft } from '../builtin/create-elements-layout'
import type { MentionScope } from '../mention-scope'

type Box = Pick<CanvasElement, 'position' | 'size'>

/** 按面积从小到大排列，嵌套分栏优先取最内层。 */
function spatialIndex(existing: CanvasDocument['elements']) {
  const nodes = Object.values(existing).filter((n) => n.type !== 'scene' && n.type !== 'connector')
  const ids = containers(nodes)
  const frames = nodes
    .filter((n) => ids.has(n.id))
    .sort((a, b) => a.size.width * a.size.height - b.size.width * b.size.height)
  const owner = (node: Box) => frames.find((frame) => encloses(frame, node))
  return { nodes, frames, owner }
}

function inside(frame: Box, box: Box, inset = 0) {
  return (
    box.position.x >= frame.position.x + inset &&
    box.position.y >= frame.position.y + inset &&
    box.position.x + box.size.width <= frame.position.x + frame.size.width - inset &&
    box.position.y + box.size.height <= frame.position.y + frame.size.height - inset
  )
}

/** 检查实际测量后的尺寸和排版位置，避免改大卡片或移动附注时越过原分栏。 */
export function checkLocalPositions(
  updates: readonly PlannedElement[],
  doc: CanvasDocument,
  anchors: ReadonlyMap<string, string>,
) {
  const moved = updates.filter((update) => update.data?.position || update.data?.size)
  if (!moved.length) return
  const { nodes, frames, owner } = spatialIndex(doc.elements)
  const patches = new Map(moved.map((update) => [update.id, update.data]))
  for (const update of moved) {
    const original = doc.elements[update.id]
    if (!original || original.type === 'connector' || original.type === 'scene') continue
    const next = { ...original, ...update.data }
    const frame = owner(original)
    if (
      (frame && !inside(frame, next, anchors.has(original.id) ? 12 : 0)) ||
      frames.some(
        (other) => other !== original && !overlaps(other, original) && overlaps(other, next),
      )
    ) {
      return '局部编辑将跨越原分栏，整批未写入。请缩短内容或调整提及节点在原栏内的位置。'
    }
    const collision = nodes.find(
      (other) =>
        other !== original &&
        !overlaps(original, other) &&
        overlaps(next, { ...other, ...patches.get(other.id) }),
    )
    if (collision) {
      const name = 'text' in collision ? collision.text : collision.id
      return '局部编辑将覆盖「' + name + '」，整批未写入。请缩短内容或选择空位。'
    }
  }
  for (const [noteId, targetId] of anchors) {
    if (!patches.has(noteId) && !patches.has(targetId)) continue
    const note = doc.elements[noteId]
    const target = doc.elements[targetId]
    if (!note || !target) continue
    if (!near({ ...note, ...patches.get(noteId) }, { ...target, ...patches.get(targetId) })) {
      return '局部编辑将使说明远离对应的提及节点，整批未写入。请将说明保留在目标旁。'
    }
  }
}

function near(note: Box, target: Box) {
  const margin = 96
  return (
    note.position.x <= target.position.x + target.size.width + margin &&
    note.position.x + note.size.width >= target.position.x - margin &&
    note.position.y <= target.position.y + target.size.height + margin &&
    note.position.y + note.size.height >= target.position.y - margin
  )
}

function distance(a: Box, b: Box) {
  return Math.hypot(
    a.position.x - b.position.x + (a.size.width - b.size.width) / 2,
    a.position.y - b.position.y + (a.size.height - b.size.height) / 2,
  )
}

/** 从目标四周沿空隙尝试，候选坐标取障碍边缘，兼容负坐标和不同大小的说明。 */
function findSpace(note: Box, target: Box, frame: Box | undefined, obstacles: readonly Box[]) {
  const gap = 12
  const { width, height } = note.size
  const { x, y } = target.position
  const right = x + target.size.width
  const bottom = y + target.size.height
  const fits = (position: Point) => {
    const box = { position, size: note.size }
    return (
      (!frame || inside(frame, box, gap)) && obstacles.every((other) => !overlaps(other, box, gap))
    )
  }
  const nonnegative = (p: Point) => p.x >= 0 && p.y >= 0
  if (nonnegative(note.position) && near(note, target) && fits(note.position)) return note.position

  const xs = new Set([x, right - width, right + gap, x - width - gap])
  const ys = new Set([y, bottom - height, bottom + gap, y - height - gap])
  if (frame) {
    xs.add(frame.position.x + gap).add(frame.position.x + frame.size.width - width - gap)
    ys.add(frame.position.y + gap).add(frame.position.y + frame.size.height - height - gap)
  }
  for (const obstacle of obstacles) {
    if (!overlaps(target, obstacle, Math.max(width, height) + 96 + gap)) continue
    xs.add(obstacle.position.x + obstacle.size.width + gap).add(obstacle.position.x - width - gap)
    ys.add(obstacle.position.y + obstacle.size.height + gap).add(obstacle.position.y - height - gap)
  }
  let best: Point | undefined
  let nearest = Infinity
  for (const x of xs) {
    for (const y of ys) {
      const position = { x, y }
      if (!near({ position, size: note.size }, target)) continue
      const score = distance({ position, size: note.size }, target)
      // 旧分栏可能部分位于负坐标。优先找不触发新告警的位置，空间不足时仍可使用原栏。
      if (best && nonnegative(best) && !nonnegative(position)) continue
      if (
        (!best || (nonnegative(position) && !nonnegative(best)) || score < nearest) &&
        fits(position)
      ) {
        best = position
        nearest = score
      }
    }
  }
  return best
}

/** 试算与实际写入均以存量元素和本批已放好的说明为固定障碍。 */
export function placeLocalNotes(
  drafts: readonly MutableLayoutDraft[],
  rawElements: unknown,
  existing: CanvasDocument['elements'],
  scope: MentionScope,
) {
  const { nodes, owner, frames } = spatialIndex(existing)
  const targets = nodes.filter((node) => scope.mentionedIds.has(node.id))
  const placed: Box[] = []
  const anchors = new Map<string, string>()
  const scopeWarnings: string[] = []
  for (const [index, draft] of drafts.entries()) {
    if (draft.kind === 'connector') continue
    const anchorId = Array.isArray(rawElements) ? rawElements[index]?.anchorId : undefined
    const originalFrame = owner(draft)
    const sameFrame = targets.filter((node) => owner(node) === originalFrame)
    const candidates = sameFrame.length ? sameFrame : targets
    const target =
      anchorId === undefined
        ? [...candidates].sort((a, b) => distance(draft, a) - distance(draft, b))[0]
        : targets.find((node) => node.id === anchorId)
    const fail = (reason: string) => ({
      issue: { path: '/elements/' + index, message: '局部编辑' + reason + '，整批未写入。' },
      scopeWarnings: [],
    })
    if (!draft.hasExplicitPosition && anchorId === undefined && targets.length > 1)
      return fail('缺少对应目标，请为每条说明填写提及节点的 anchorId')
    if (!target) return fail('的 anchorId 须指向当前画布上的 @ 提及节点')
    const frame = owner(target)
    const obstacles = nodes.filter((node) => !frames.includes(node) || !encloses(node, target))
    const position = findSpace(draft, target, frame, [...obstacles, ...placed])
    if (!position) {
      const names = targets.map((item) => {
        const label = 'text' in item ? item.text.slice(0, 32) : item.type
        return '「' + label + '」' + item.id
      })
      return fail(
        '在提及节点旁没有足够空位。请停止重复新建说明。若用户允许补充原卡片，改用 update_elements，保留原标题和位置，在原文末尾换行补充精简细节。若必须独立放置，请向用户确认空间安排。可用目标为' +
          names.join('、'),
      )
    }
    if (position !== draft.position) {
      const name = 'text' in target ? target.text : target.id
      scopeWarnings.push('已将「' + draft.text + '」调整到「' + name + '」旁的空位')
      draft.position = position
    }
    anchors.set(draft.tempId, target.id)
    placed.push(draft)
  }
  return { issue: null, scopeWarnings, anchors }
}
