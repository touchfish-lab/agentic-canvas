/** 内置工具 delete_elements:按真实元素 ID 删除元素,store 会级联删除相关连线。 */

import { createHlc } from '../../shared/transaction'
import { createId } from '../../shared/id'
import type { AttributedTransaction, CanvasOperation } from '../transaction'
import type {
  DryRunResult,
  PlannedDeletion,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { SchemaIssue } from '../validate'

export const deleteElementsTool: ToolDefinition = {
  name: 'delete_elements',
  description:
    '按真实 elementId 删除画布元素,可批量;删除节点时会级联删除与它相连的连线。' +
    '不要用 create_elements 代替删除或覆盖。',
  inputSchema: {
    type: 'object',
    properties: {
      elementIds: {
        type: 'array',
        description: '待删除的真实元素 ID 列表,不能为空',
        items: { type: 'string' },
      },
    },
    required: ['elementIds'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, issue: SchemaIssue): ToolExecutionFailure {
  return {
    ok: false,
    toolName: deleteElementsTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message: issue.message,
    path: issue.path,
  }
}

function validate(
  call: ToolCall,
  ctx: ToolExecutionContext,
): { elementIds: string[]; types: string[] } | ToolExecutionFailure {
  const raw = call.input.elementIds
  if (!Array.isArray(raw) || raw.length === 0) {
    return invalid(call, {
      path: '/elementIds',
      message: 'elementIds 必须是非空数组',
    })
  }
  const document = ctx.store.getDocument()
  const seen = new Set<string>()
  const types: string[] = []
  for (let index = 0; index < raw.length; index += 1) {
    const id = raw[index]
    if (typeof id !== 'string' || id === '') {
      return invalid(call, { path: `/elementIds/${index}`, message: '元素 ID 必须是非空字符串' })
    }
    if (seen.has(id)) {
      return invalid(call, { path: `/elementIds/${index}`, message: `元素 ID '${id}' 重复` })
    }
    seen.add(id)
    const element = document.elements[id]
    if (element === undefined) {
      return invalid(call, {
        path: `/elementIds/${index}`,
        message: `元素 '${id}' 不存在:请使用当前画布上下文中的真实 ID`,
      })
    }
    if (element.sceneId !== undefined) {
      return invalid(call, {
        path: `/elementIds/${index}`,
        message: `元素 '${id}' 是场景子元素;请用 reflow_scene 重排,不能直接删除`,
      })
    }
    types.push(element.type)
  }
  return { elementIds: [...seen], types }
}

export const deleteElementsHandler: BuiltinToolHandler = {
  async execute(call, ctx) {
    const result = validate(call, ctx)
    if ('ok' in result) return result
    const operations: CanvasOperation[] = result.elementIds.map((elementId) => ({
      kind: 'delete',
      elementId,
    }))
    const transaction: AttributedTransaction = {
      id: createId('txn'),
      origin: 'agent',
      actorId: ctx.actorId,
      episode: ctx.episode,
      hlc: createHlc(),
      operations,
    }
    const applied = ctx.store.apply(transaction)
    return {
      ok: true,
      toolName: deleteElementsTool.name,
      callId: call.callId,
      affectedIds: applied.affectedIds,
      transaction,
      summary: `已删除 ${result.elementIds.length} 个元素`,
    } satisfies ToolExecutionResult
  },
  async dryRun(call, ctx): Promise<DryRunResult> {
    const result = validate(call, ctx)
    if ('ok' in result) return { kind: 'error', error: result }
    const deletes: PlannedDeletion[] = result.elementIds.map((id, index) => ({
      id,
      type: result.types[index] ?? 'unknown',
    }))
    // 与 CanvasStore 删除级联语义保持一致：先收集待删场景的子元素，再收集附着在任一待删元素上的连线
    const allElements = Object.values(ctx.store.getDocument().elements)
    const deleting = new Set(result.elementIds)
    for (const element of allElements) {
      if (
        element.sceneId !== undefined &&
        deleting.has(element.sceneId) &&
        !deleting.has(element.id)
      ) {
        deleting.add(element.id)
        deletes.push({ id: element.id, type: element.type })
      }
    }
    for (const element of allElements) {
      if (element.type !== 'connector') continue
      if (deleting.has(element.id)) continue
      if (!deleting.has(element.fromId) && !deleting.has(element.toId)) continue
      deleting.add(element.id)
      deletes.push({ id: element.id, type: 'connector' })
    }
    return {
      kind: 'plan',
      plan: {
        toolName: deleteElementsTool.name,
        callId: call.callId,
        creates: [],
        updates: [],
        deletes,
      },
    }
  },
}
