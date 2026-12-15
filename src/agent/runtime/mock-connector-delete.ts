/** 仅完整的操作指令可以删除连线。否定、问句和未知限定词也要拦住后续的补线分支。 */
export function connectorDeletionScope(
  instruction: string,
): 'all' | 'context' | 'unclear' | undefined {
  const text = instruction.replace(/[^\S\r\n]/gu, '')
  const deleting = /删|移除|清空|清除|断开/u.test(text)
  if (!deleting && !text.includes('取消')) return undefined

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
    return shortName || connector ? 'unclear' : undefined
  }

  const { action, selection, all } = command.groups
  if (selection) return 'context'
  return action === '清空' || all ? 'all' : 'context'
}

/** 防止未识别的对象（例如「清空所有路径」）按关键词扩大为整图。仅完整的清空指令可枚举节点。 */
export function elementDeletionScope(instruction: string): 'all' | 'context' | 'unclear' {
  const text = instruction.replace(/[^\S\r\n]/gu, '')
  const command =
    /^(?:请|麻烦)?(?:帮我)?(?:批量)?(?<action>清空|删除|移除|清除)(?:(?:当前|整个)?画布[上中里内]?的?)?(?<all>(?:全部|所有)的?)?(?:(?:画布)?(?:元素|节点|内容|对象|图形))?[。！!]?$/u.exec(
      text,
    )
  if (command?.groups) {
    return command.groups.action === '清空' || command.groups.all ? 'all' : 'context'
  }

  // 保留按提及、选区操作的既有用法，但不猜测否定、问句或未知的全量限定。
  if (/[?？]|吗|不要|保留|排除|除了/u.test(text)) return 'unclear'
  if (/选中|所选|选区/u.test(text)) return 'context'
  return /清空|全部|所有/u.test(text) ? 'unclear' : 'context'
}
