/**
 * 单源只读画布工具白名单。
 *
 * 统一供 Ask 只读模式的工具列表物理裁剪（ProviderRuntime）、
 * Harness/装配层写工具兜底拦截以及无头评测评分器共同引用，
 * 避免各模块各自维护一份容易漂移的只读工具清单。
 */

export const READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
  'search_elements',
  'inspect_canvas',
  'summarize_canvas_history',
  'web_search',
  'research_web',
  'research_brief',
  'analyze_reference',
])

/** 判断工具是否属于只读工具（不写入 CanvasStore）。 */
export function isReadOnlyToolName(toolName: string): boolean {
  return READ_ONLY_TOOL_NAMES.has(toolName)
}
