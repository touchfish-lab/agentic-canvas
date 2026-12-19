import type { CanvasElement, Point, ShapeElement } from '../../shared/element'
import { containerTitleHeight, estimateBlockHeight } from './measure'
import { containers, containsChild, encloses, overlaps } from './spatial'

type PartitionNode = Pick<CanvasElement, 'position' | 'size'> & {
  readonly type: string
  readonly text?: string
  readonly shapeKind?: string
  readonly draftIndex?: number
}

/** 只检查本次新建涉及的标题，保留说明文字和分区内同名的普通卡片。 */
export function duplicatePartitionTitle(nodes: readonly PartitionNode[]): number | undefined {
  const labels = nodes.filter((node) => node.type === 'text' && node.text?.trim())
  if (!labels.length) return
  for (const frame of nodes) {
    if (frame.type !== 'shape' || frame.shapeKind !== 'rectangle' || !frame.text) continue
    const title = frame.text.split(/[·\n]/, 1)[0]!.trim()
    for (const label of labels) {
      const index = label.draftIndex ?? frame.draftIndex
      if (index === undefined || label.text?.trim() !== title) continue
      const dy = label.position.y - frame.position.y
      if (dy < -label.size.height - 8 || dy > 44) continue
      if (label.position.x < frame.position.x) continue
      if (label.position.x + label.size.width > frame.position.x + frame.size.width) continue
      if (nodes.some((node) => node !== label && encloses(frame, node))) return index
    }
  }
}

const inset = 12
export function partitionContentTop(
  frame: Pick<ShapeElement, 'position' | 'size'>,
  text: string,
  fontSize: number,
) {
  return (
    frame.position.y +
    inset +
    (text.trim() ? containerTitleHeight(fontSize, text, frame.size.width) : 0)
  )
}

/** 后加底框和旧图的子卡位置已确定。无子卡时返回 undefined，空间不足时返回 null。 */
export function partitionTitleBox(
  frame: Pick<ShapeElement, 'position' | 'size'>,
  text: string,
  fontSize: number,
  nodes: readonly CanvasElement[],
) {
  const children = nodes.filter(
    (n) => n.type !== 'connector' && n.type !== 'scene' && containsChild(frame, n),
  )
  if (!children.some((n) => encloses(frame, n))) return undefined
  const x = frame.position.x + 4
  const y = frame.position.y + 4
  const width = frame.size.width - 8
  const height = frame.size.height - 8
  const top = Math.min(...children.map((n) => n.position.y))
  const left = Math.min(...children.map((n) => n.position.x))
  const right = Math.max(...children.map((n) => n.position.x + n.size.width))
  const bottom = Math.max(...children.map((n) => n.position.y + n.size.height))
  // 优先保留顶部标题带。其余空白按排版后剩余高度、可用宽度择优，避免挤进狭窄的侧栏。
  const bands = [
    { side: 'top', x, y, width, height: Math.min(height, top - y) },
    { side: 'left', x, y, width: left - x, height },
    { side: 'right', x: right, y, width: x + width - right, height },
    { side: 'bottom', x, y: bottom, width, height: y + height - bottom },
  ] as const
  let best: (typeof bands)[number] | null = null
  let spare = -1
  for (const band of bands) {
    if (band.width < fontSize + 16 || band.height < fontSize) continue
    let titleHeight = containerTitleHeight(fontSize, text, band.width + 8)
    // 紧凑标题在渲染时只需上下各 2px 内边距。
    if (
      titleHeight > band.height &&
      band.height <= 42 &&
      estimateBlockHeight(text, band.width - 16, fontSize) + 4 <= band.height
    )
      titleHeight = band.height
    const remaining = band.height - titleHeight
    if (remaining < 0) continue
    if (band.side === 'top') return { ...band, height: titleHeight }
    if (!best || remaining > spare || (remaining === spare && band.width > best.width)) {
      best = { ...band, height: titleHeight }
      spare = remaining
    }
  }
  return best
}

/** 在原底框内选取最接近方阵、且能容纳所有原尺寸卡片的行列数。 */
function sectionGrid(
  frame: ShapeElement,
  cards: CanvasElement[],
  gapX: number,
  gapY: number,
  nodes: readonly CanvasElement[],
) {
  const fontSize = frame.style.fontSize ?? 14
  const title = frame.text.trim()
    ? partitionTitleBox(frame, frame.text, fontSize, nodes)
    : undefined
  if (title === null) return
  let left = frame.position.x + inset
  let right = frame.position.x + frame.size.width - inset
  let top = frame.position.y + inset
  let bottom = frame.position.y + frame.size.height - inset
  if (title) {
    if (title.side === 'right') right = Math.min(right, title.x)
    else if (title.side === 'left') left = Math.max(left, title.x + title.width)
    else if (title.side === 'bottom') bottom = Math.min(bottom, title.y)
    else top = partitionContentTop(frame, frame.text, fontSize)
  }
  const width = right - left
  const height = bottom - top
  const cellWidth = Math.max(...cards.map((n) => n.size.width))
  const cellHeight = Math.max(...cards.map((n) => n.size.height))
  const capacity = (available: number, cell: number, gap: number) => {
    const minGap = Math.min(16, gap)
    return Math.floor((available + minGap) / (cell + minGap))
  }
  const maxCols = capacity(width, cellWidth, gapX)
  const maxRows = capacity(height, cellHeight, gapY)
  // 空间不足时保留原卡片，不挤出边界或偷偷缩小字号。
  if (cards.length < 2 || maxCols < 1 || maxRows < 1 || maxCols * maxRows < cards.length) return
  const cols = Math.min(
    maxCols,
    Math.max(Math.ceil(Math.sqrt(cards.length)), Math.ceil(cards.length / maxRows)),
  )
  const rows = Math.ceil(cards.length / cols)
  const dx = cols === 1 ? 0 : Math.min(gapX, Math.floor((width - cellWidth * cols) / (cols - 1)))
  const dy = rows === 1 ? 0 : Math.min(gapY, Math.floor((height - cellHeight * rows) / (rows - 1)))
  const start = left + (width - cellWidth * cols - dx * (cols - 1)) / 2
  const grid = [...cards]
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map((n, i) => ({
      node: n,
      position: {
        x: Math.round(start + (i % cols) * (cellWidth + dx) + (cellWidth - n.size.width) / 2),
        y: Math.round(top + Math.floor(i / cols) * (cellHeight + dy)),
      },
    }))
  if (title) {
    const next = new Map(grid.map(({ node, position }) => [node.id, { ...node, position }]))
    if ([...next.values()].some((n) => overlaps(n, { position: title, size: title }))) return
    const projected = nodes.map((n) => next.get(n.id) ?? n)
    if (!partitionTitleBox(frame, frame.text, fontSize, projected)) return
  }
  return grid
}

/** 调整本次网格计划。不能丢弃原始底框信息，否则第二次整理会把空出来的底框当作普通节点。 */
export function keepGridInFrames(
  nodes: readonly CanvasElement[],
  cards: readonly CanvasElement[],
  positions: Map<string, Point>,
  gapX: number,
  gapY: number,
) {
  const selected = new Set(cards.map((n) => n.id))
  const fixed = nodes.filter(
    (n) => n.type !== 'connector' && n.type !== 'scene' && !selected.has(n.id),
  )
  const backgrounds = containers(nodes)
  const frames = fixed
    .filter((n): n is ShapeElement => n.type === 'shape' && backgrounds.has(n.id))
    .sort((a, b) => a.size.width * a.size.height - b.size.width * b.size.height)
  if (!frames.length) return
  const groups = new Map<ShapeElement, CanvasElement[]>()
  const free: CanvasElement[] = []
  for (const n of cards) {
    const frame = frames.find((f) => containsChild(f, n))
    if (!frame) {
      free.push(n)
      continue
    }
    const group = groups.get(frame) ?? []
    group.push(n)
    groups.set(frame, group)
  }
  if (!groups.size) return
  for (const [frame, group] of groups) {
    const grid = sectionGrid(frame, group, gapX, gapY, nodes)
    // 仅选中部分便签时，未选中的同层内容仍占位。回退整个分区，避免只回退一张引入新碰撞。
    const blocked = grid?.some(({ node, position }) =>
      fixed.some(
        (other) =>
          other !== frame &&
          !containsChild(other, frame) &&
          overlaps({ position, size: node.size }, other),
      ),
    )
    if (grid && !blocked) {
      for (const { node, position } of grid) positions.set(node.id, position)
    } else {
      for (const n of group) positions.set(n.id, n.position)
    }
  }
  // 分区外的卡片不能因全图默认网格而被塞进分区，保留整组原位避免局部回退产生重叠。
  const occupied = Array.from(groups.keys())
  if (
    free.some((n) =>
      occupied.some((frame) =>
        overlaps({ position: positions.get(n.id) ?? n.position, size: n.size }, frame),
      ),
    )
  )
    for (const n of free) positions.set(n.id, n.position)
}
