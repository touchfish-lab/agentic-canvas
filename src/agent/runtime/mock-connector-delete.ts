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

function mentionsConnectorAlias(text: string): boolean {
  // 「边（只删一条）」「线的标签」都可能出现在句中。只排除修饰节点的方位词，
  // 不能因为出现「左边的节点」就忽略同一句里的「红线之一」。
  const targets = text.replace(
    /[左右上下里外旁两这那]边(?=的?(?:[这那]?[一两二三四五六七八九十\d]*[个张块枚])?(?:节点|元素|卡片|便签|图形|矩形|圆形|方块|文本))/gu,
    '',
  )
  // 仅在明确建图时排除图名。「删除时间线标签」不能因此变成删除选区。
  const drawing = /^(?:请|麻烦)?(?:帮我)?(?:生成|创建|绘制|制作|新建|画(?!布))/u.test(text)
  return /[边线]/u.test(drawing ? targets.replace(/时间线|路线图/gu, '') : targets)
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
    const shortName = deleting && mentionsConnectorAlias(text)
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
