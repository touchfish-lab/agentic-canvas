/**
 * 只读工具 inspect_canvas：调用纯规则体检引擎主动发现画布结构问题并产出修复建议。
 */

import {
  ALL_CANVAS_RULE_CATEGORIES,
  inspectCanvasDocument,
  type CanvasRuleCategory,
} from '../insights/rule-engine'
import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'

const CATEGORY_SET: ReadonlySet<string> = new Set(ALL_CANVAS_RULE_CATEGORIES)

export const inspectCanvasTool: ToolDefinition = {
  name: 'inspect_canvas',
  description:
    '只读画布结构健康体检工具。离线检测孤立节点、重复内容、层级与流向混乱、重叠遮挡与空白图形，' +
    '返回受影响元素 ID、健康评分与推荐修复工具（不修改画布）。',
  inputSchema: {
    type: 'object',
    properties: {
      categories: {
        type: 'array',
        description: '可选：限定检测的问题类别子集',
        items: {
          type: 'string',
          enum: [...ALL_CANVAS_RULE_CATEGORIES],
        },
      },
    },
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, message: string, path: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: inspectCanvasTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path,
  }
}

function parseCategories(
  call: ToolCall,
):
  | { readonly ok: true; readonly categories?: readonly CanvasRuleCategory[] }
  | { readonly ok: false; readonly error: ToolExecutionFailure } {
  const raw = call.input.categories
  if (raw === undefined) return { ok: true }
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      ok: false,
      error: invalid(call, 'categories 若提供则必须是非空数组', '/categories'),
    }
  }
  const seen = new Set<CanvasRuleCategory>()
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (typeof item !== 'string' || !CATEGORY_SET.has(item)) {
      return {
        ok: false,
        error: invalid(
          call,
          `categories/${index} 必须是 ${ALL_CANVAS_RULE_CATEGORIES.join('/')} 之一`,
          `/categories/${index}`,
        ),
      }
    }
    seen.add(item as CanvasRuleCategory)
  }
  return { ok: true, categories: [...seen] }
}

export const inspectCanvasHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const parsed = parseCategories(call)
    if (!parsed.ok) return parsed.error

    const report = inspectCanvasDocument(ctx.store.getDocument(), {
      ...(parsed.categories === undefined ? {} : { categories: parsed.categories }),
    })
    const affectedIds = [...new Set(report.findings.flatMap((finding) => finding.elementIds))]
    const detailLines = report.findings.map(
      (finding) =>
        `- [${finding.kind}] ${finding.title}：${finding.detail}（建议工具：${finding.recommendedTool}；元素：${finding.elementIds.join(', ')}）`,
    )
    const summary =
      detailLines.length === 0 ? report.summary : `${report.summary}\n${detailLines.join('\n')}`

    return {
      ok: true,
      toolName: inspectCanvasTool.name,
      callId: call.callId,
      affectedIds,
      output: report,
      summary,
    }
  },

  async dryRun(call: ToolCall): Promise<DryRunResult> {
    const parsed = parseCategories(call)
    if (!parsed.ok) return { kind: 'error', error: parsed.error }
    return {
      kind: 'plan',
      plan: {
        toolName: inspectCanvasTool.name,
        callId: call.callId,
        creates: [],
        updates: [],
        deletes: [],
      },
    }
  },
}
