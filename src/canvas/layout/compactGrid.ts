export const WORKSPACE_RATIO = 1.6

/** 以实际卡片尺寸和间距选择行列数，优先接近工作区比例，减少末行空位。 */
export function compactColumns(
  count: number,
  cellWidth: number,
  cellHeight: number,
  gapX: number,
  gapY: number,
) {
  if (count < 2) return 1
  let best = 2
  let bestCost = Infinity
  for (let cols = 2; cols <= Math.ceil(count / 2); cols++) {
    const rows = Math.ceil(count / cols)
    const width = cols * cellWidth + (cols - 1) * gapX
    const height = rows * cellHeight + (rows - 1) * gapY
    const cost =
      Math.abs(Math.log(width / height / WORKSPACE_RATIO)) + (cols * rows - count) / count
    if (cost < bestCost) {
      best = cols
      bestCost = cost
    }
  }
  return best
}

/** 相邻两行交替方向，使上行终点和下行起点位于同一列。 */
export function foldedCell(index: number, columns: number) {
  const row = Math.floor(index / columns)
  const col = index % columns
  return { row, col: row % 2 ? columns - 1 - col : col }
}

/** 用整棵树的宽高决定每组同级节点容量，父节点与所有子节点保持先后次序。 */
export function compactRanks<T extends { size: { width: number; height: number } }>(
  ranks: T[][],
  direction: 'lr' | 'tb',
  labeled: boolean,
) {
  const largest = Math.max(...ranks.map((rank) => rank.length))
  if (largest <= 6) return ranks
  const vertical = direction === 'tb'
  const gapX = vertical ? 36 : labeled ? 92 : 60
  const gapY = vertical ? (labeled ? 72 : 52) : 26
  let best = ranks
  let bestCost = Infinity
  for (let limit = 2; limit <= largest; limit++) {
    const groups = ranks.flatMap((rank) =>
      Array.from({ length: Math.ceil(rank.length / limit) }, (_, i) =>
        rank.slice(i * limit, (i + 1) * limit),
      ),
    )
    const extent = (axis: 'width' | 'height', gap: number, across: boolean) => {
      const sizes = groups.map((group) =>
        across
          ? group.reduce((sum, n) => sum + n.size[axis] + gap, -gap)
          : Math.max(...group.map((n) => n.size[axis])),
      )
      return across ? Math.max(...sizes) : sizes.reduce((sum, n) => sum + n + gap, -gap)
    }
    const cost = Math.max(
      extent('width', gapX, vertical) / WORKSPACE_RATIO,
      extent('height', gapY, !vertical),
    )
    if (cost <= bestCost) {
      best = groups
      bestCost = cost
    }
  }
  return best
}
