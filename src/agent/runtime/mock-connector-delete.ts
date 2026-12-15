/** 只有明确列出元素后才允许并列「和连线」，单独的「连线」不能匹配到这里。 */
function explicitElementScope(text: string): 'all' | 'context' | undefined {
  const command =
    /^(?:请|麻烦)?(?:帮我)?(?:批量)?(?<action>清空|删除|移除|清除)(?:(?:当前|整个)?画布[上中里内]?的?)?(?<selected>(?:当前)?(?:选中|所选|选区内?)的?)?(?<all>(?:全部|所有)的?)?(?:(?:画布)?(?:元素|节点|内容|对象|图形)(?:(?:和|与|及|、)(?:连线|连接线))?)?[。！!]?$/u.exec(
      text,
    )
  if (!command?.groups) return
  const { action, selected, all } = command.groups
  if (selected) return 'context'
  return action === '清空' || all ? 'all' : 'context'
}

export type DeletionRequest = {
  readonly target: 'connectors' | 'elements'
  readonly scope: 'all' | 'context'
  readonly pendingLinks?: true
}

/** 遇到连线字样时区分删除对象与后续补线操作。未知限定词也要拦住后续的补线分支。 */
export function parseDeletionRequest(instruction: string): DeletionRequest | 'unclear' | undefined {
  const text = instruction.replace(/[^\S\r\n]/gu, '')
  const deleting = /删|移除|清空|清除|断开/u.test(text)
  if (!deleting && !text.includes('取消')) return undefined

  const scope = explicitElementScope(text)
  if (scope) return { target: 'elements', scope }

  const command =
    /^(?:请|麻烦)?(?:帮我)?(?:仅|只)?(?:批量)?(?<action>删除|移除|清空|清除|删掉|删)(?:画布[上中]?的?)?(?<selection>(?:当前)?(?:选中|所选|选区内?)的?)?(?<all>(?:全部|所有)的?)?(?:连线|连接线?|连边|箭头|线条|边|线)[。！!]?$/u.exec(
      text,
    )
  if (!command?.groups) {
    // 短称要落在词尾，避免误拦「左边的节点」和「生成取消订单的时间线」。
    const shortName = deleting && /[边线](?=$|[，,。！!、？?；;\r\n]|吗|呢|吧)/u.test(text)
    const connector =
      /连线|连接|连边|箭头|线条|线段|虚线|实线|曲线|折线|直线|(?:connector|connection|edge|link|arrow|line)s?\b/iu.test(
        text,
      )
    if (!shortName && !connector) return undefined

    // 后半句的补线不能改变前半句的删除范围，仅放行原有的重复节点体检和选区删除。
    const first = text.replace(/(?:[，,]?(?:并且?|再|然后)|[，,])(?:补齐|补充)连线[。！!]?$/u, '')
    if (first !== text) {
      if (/^(?:请|麻烦)?(?:帮我)?清除重复(?:节点|文本|文案)$/u.test(first)) return undefined
      if (/选中|所选|选区/u.test(first) && explicitElementScope(first) === 'context') {
        return { target: 'elements', scope: 'context', pendingLinks: true }
      }
    }
    return 'unclear'
  }

  const { action, selection, all } = command.groups
  return {
    target: 'connectors',
    scope: !selection && (action === '清空' || all) ? 'all' : 'context',
  }
}

/** 未匹配完整句式的普通删除至多使用提及或选区，不能只按「清空所有路径」之类的关键词删整图。 */
export function allowsContextDeletion(instruction: string): boolean {
  const text = instruction.replace(/[^\S\r\n]/gu, '')
  if (/[?？]|吗|不要|保留|排除|除了/u.test(text)) return false
  return /选中|所选|选区/u.test(text) || !/清空|全部|所有/u.test(text)
}
