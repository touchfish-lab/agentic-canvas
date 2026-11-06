/**
 * 面板模式标识(M2 任务 5.2):真实 provider 下必须让用户看到"用的是哪个模型",
 * 否则切换 key/baseURL 后界面完全一样,无法判断请求到底发给了谁。
 */
export function describeMode(runtimeLabel: string, model?: string): string {
  if (runtimeLabel === 'Mock') return 'Mock 模式'
  const trimmed = model?.trim()
  return `${runtimeLabel} · ${trimmed === undefined || trimmed === '' ? '默认模型' : trimmed}`
}
