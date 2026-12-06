/**
 * 选中元素「就地微调」的快捷项：选中工具条与离线规划器共用同一份定义。
 *
 * 工具条用 label 与 prompt 渲染快捷按钮，离线规划器按 prompt 原文识别指令；
 * 两边各写一份的话，改了措辞离线演示就会悄悄失配。
 */

export interface InlineQuickAction {
  readonly id: 'condense-text' | 'extend-related' | 'unify-style'
  readonly label: string
  readonly prompt: string
}

export const INLINE_QUICK_ACTIONS: readonly InlineQuickAction[] = [
  {
    id: 'condense-text',
    label: '精简文案',
    prompt: '请精简所选元素的文字表达，使其更凝练易读，保持原核心含义。',
  },
  {
    id: 'extend-related',
    label: '扩展关联节点',
    prompt: '请围绕所选元素补充 1 至 2 个关联节点并自动建立连线。',
  },
  {
    id: 'unify-style',
    label: '统一排版风格',
    prompt: '请统一优化所选元素的尺寸、间距与配色层次。',
  },
]

/**
 * 指令里带的是哪一个快捷项。
 * 面板提交时会在指令前加上「针对当前选中的 N 个元素（…）：」，所以除整句相同外也按结尾匹配。
 */
export function matchInlineQuickAction(message: string): InlineQuickAction | undefined {
  const trimmed = message.trim()
  return INLINE_QUICK_ACTIONS.find(
    (action) => trimmed === action.prompt || trimmed.endsWith(`：${action.prompt}`),
  )
}
