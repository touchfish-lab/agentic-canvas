/**
 * 面板模式标识(M2 任务 5.2):真实 provider 下必须让用户看到"用的是哪个模型",
 * 否则切换 key/baseURL 后界面完全一样,无法判断请求到底发给了谁。
 */
export function describeMode(runtimeLabel: string, model?: string): string {
  if (runtimeLabel === 'Mock') return 'Mock 模式'
  return `${runtimeLabel} · ${modelName(model)}`
}

/**
 * 供胶囊/标签等空间紧张处使用的短标签(issue #56)。
 *
 * 与 `describeMode` 的唯一差别是 Mock 分支不带「模式」二字:
 * 落地页那一行小字和画布胶囊放不下完整句子,但语义仍须与面板一致。
 */
export function describeModeShort(runtimeLabel: string, model?: string): string {
  if (runtimeLabel === 'Mock') return 'Mock'
  return `${runtimeLabel} · ${modelName(model)}`
}

function modelName(model?: string): string {
  const trimmed = model?.trim()
  return trimmed === undefined || trimmed === '' ? '默认模型' : trimmed
}
