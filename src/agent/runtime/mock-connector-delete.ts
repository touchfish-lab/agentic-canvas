/** 仅完整的操作指令可以删除连线。否定、问句和未知限定词也要拦住后续的补线分支。 */
export function connectorDeletionScope(
  instruction: string,
): 'all' | 'context' | 'unclear' | undefined {
  const text = instruction.replace(/[^\S\r\n]/gu, '')
  if (!/删|移除|清空|清除|断开|取消/u.test(text)) return undefined

  const command =
    /^(?:请|麻烦)?(?:帮我)?(?:仅|只)?(?:批量)?(?<action>删除|移除|清空|清除|删掉|删)(?:画布[上中]?的?)?(?<selection>(?:当前)?(?:选中|所选|选区内?)的?)?(?<all>(?:全部|所有)的?)?(?:连线|连接线?|连边|箭头|线条|边|线)[。！!]?$/u.exec(
      text,
    )
  if (!command?.groups) {
    return /连线|连接|连边|箭头|线条|虚线|实线|connectors?|edges?|(?:条|清空|删除|全部|所有|选中)的?[边线]/iu.test(
      text,
    )
      ? 'unclear'
      : undefined
  }

  const { action, selection, all } = command.groups
  if (selection) return 'context'
  return action === '清空' || all ? 'all' : 'context'
}
