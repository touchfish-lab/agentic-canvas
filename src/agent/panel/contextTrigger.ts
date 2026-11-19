/**
 * 输入框内联触发器（`@提及` 与 `/技能`）的纯文本识别与清理工具。
 */

export interface InlineTriggerMatch {
  readonly kind: 'mentions' | 'skills'
  readonly query: string
  readonly startIndex: number
}

/** 识别输入框末尾正在键入的 `@关键词` 或开头 `/命令` 触发器 */
export function detectInlineTrigger(
  value: string,
  supportsMentions: boolean,
): InlineTriggerMatch | null {
  if (value.startsWith('/')) {
    const rest = value.slice(1)
    if (!/\s/.test(rest)) {
      return { kind: 'skills', query: rest, startIndex: 0 }
    }
  }
  if (supportsMentions) {
    // 支持中文/标点紧邻 `@` 触发（如“请优化@支付网关”），同时避开邮箱地址（user@domain.com）
    const match = /(?:^|[^A-Za-z0-9._%+-])@([^\s@]*)$/.exec(value)
    if (match !== null) {
      const tokenOffset = match[0].lastIndexOf('@')
      return {
        kind: 'mentions',
        query: match[1] ?? '',
        startIndex: match.index + tokenOffset,
      }
    }
  }
  return null
}

/** 生成用于区分同一次内联触发的稳定标识（供 Escape / 外部点击关闭态记录） */
export function inlineTriggerKey(trigger: InlineTriggerMatch | null): string | null {
  if (trigger === null) return null
  return `${trigger.kind}:${trigger.startIndex}:${trigger.query}`
}

/** 选中浮层条目后移除输入框中刚键入的 `@xxx` 或 `/xxx` 触发词 */
export function stripInlineTrigger(value: string, trigger: InlineTriggerMatch | null): string {
  if (trigger === null) return value
  return value.slice(0, trigger.startIndex).trimEnd()
}
