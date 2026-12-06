/**
 * 展示页在地址栏里的入口参数 `?view=showcase`。
 *
 * 这个参数只负责「打开应用时直接进入展示页」。离开展示页时必须把它从地址栏去掉：
 * 否则地址栏与实际所在的页面对不上，刷新还会再次回到展示页（issue #151）。
 */

/** 当前地址是否要求直接打开展示页 */
export function readShowcaseFromQuery(): boolean {
  if (typeof window === 'undefined' || !window.location?.search) return false
  return new URLSearchParams(window.location.search).get('view')?.trim() === 'showcase'
}

/**
 * 去掉展示页参数后的查询串（以 `?` 开头；没有剩余参数时为空串），其余参数原样保留。
 * 查询串里没有展示页参数时返回 null，表示地址栏不需要改动。
 */
export function stripShowcaseViewParam(search: string): string | null {
  const params = new URLSearchParams(search)
  if (params.get('view')?.trim() !== 'showcase') return null
  params.delete('view')
  const next = params.toString()
  return next.length > 0 ? `?${next}` : ''
}

/**
 * 离开展示页后把 `view=showcase` 从地址栏去掉。
 *
 * 用 replaceState 而不是 pushState：离开展示页不新增历史记录；路径、锚点与其余参数
 * （例如协同房间号）保持不变。
 */
export function clearShowcaseViewParam(): void {
  try {
    const nextSearch = stripShowcaseViewParam(window.location.search)
    if (nextSearch === null) return
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${nextSearch}${window.location.hash}`,
    )
  } catch {
    // 个别嵌入环境不允许改写地址：不影响离开展示页，只是刷新后会再次进入展示页
  }
}
