/** DSH 风格 system prompt sections:有序、可过滤、确定性拼接。 */

export interface SystemPromptSection {
  readonly name: string
  readonly order: number
  readonly text: string
}

/** 空 section 不进入 prompt;同名 order 下按 name 稳定排序。 */
export function assembleSystemPrompt(sections: readonly SystemPromptSection[]): string {
  return [...sections]
    .filter((section) => section.text.trim() !== '')
    .sort((left, right) =>
      left.order === right.order ? left.name.localeCompare(right.name) : left.order - right.order,
    )
    .map((section) => section.text)
    .join('\n\n')
}
