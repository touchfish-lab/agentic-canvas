/**
 * 工具调用协议 · provider 无关的中立 schema(任务 3.1,D11)。
 *
 * 工具名、自然语言描述、入参 JSON Schema、执行结果与错误结构全部与模型供应商解耦;
 * 翻译为 OpenAI tools / Anthropic tool_use 的职责属于各 Agent Runtime 实现(成员 B),
 * 切换供应商时本协议与注册表零改动。
 */

import type { AttributedTransaction } from './transaction'

/** JSON Schema 节点(2020-12 子集):保留任意关键字原样传递,具体校验器在 validate(M1)落地。 */
export type JsonSchemaNode = {
  type?: string
  description?: string
  [keyword: string]: unknown
}

/** 工具入参 schema:必须是 object 形 schema。 */
export interface ToolInputSchema {
  readonly type: 'object'
  readonly properties: Readonly<Record<string, JsonSchemaNode>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
  [keyword: string]: unknown
}

/** provider 无关的工具描述。 */
export interface ToolDefinition {
  /** 工具名,snake_case,注册表内唯一(如 create_elements) */
  readonly name: string
  /** 自然语言描述(给模型看):何时用、做什么、边界 */
  readonly description: string
  /** 入参 JSON Schema(D11) */
  readonly inputSchema: ToolInputSchema
}

/** 一次工具调用请求(Runtime 已把供应商格式解析为中立形态)。 */
export interface ToolCall {
  /** 调用 ID:串起「模型发起 → 执行 → 结果回传」的关联键 */
  readonly callId: string
  readonly toolName: string
  /** 模型给出的入参对象 */
  readonly input: Readonly<Record<string, unknown>>
}

/** 结构化错误码:以 tool result 形式回传给模型,支持自纠(spec)。 */
export type ToolErrorCode =
  /** 未注册的工具名(spec 场景:回传模型并写入执行历史) */
  | 'unknown_tool'
  /** 入参不合法:空文本、非法坐标、重复 ID、悬挂引用、破坏画布结构 */
  | 'invalid_params'
  /** 校验通过但执行失败(如 store 拒绝写入) */
  | 'execution_failed'
  /** 执行层内部错误 */
  | 'internal_error'

/** 工具执行失败:画布状态不变。 */
export interface ToolExecutionFailure {
  readonly ok: false
  readonly toolName: string
  readonly callId: string
  readonly code: ToolErrorCode
  /** 面向模型的自纠提示:指明哪个字段、什么原因、应当怎么改 */
  readonly message: string
  /** 出错入参位置,JSON Pointer 形式(如 /elements/0/text) */
  readonly path?: string
}

/** 计划创建/修改的元素投影:dry-run 产出,画布状态在确认前不变(spec)。 */
export interface PlannedElement {
  /** 执行后将具有的元素 ID(dry-run 阶段即为执行层预分配的真实 ID) */
  readonly id: string
  readonly type: string
  /** 其余字段载荷(位置、尺寸、文本、样式),形状由数据模型定案(任务 2.1) */
  readonly data?: Readonly<Record<string, unknown>>
}

/** 计划删除的元素投影。 */
export interface PlannedDeletion {
  readonly id: string
  readonly type: string
}

/** dry-run 产出的计划改动清单(spec:不实际应用,供确认/预览交互使用)。 */
export interface PlannedChanges {
  readonly toolName: string
  readonly callId: string
  readonly creates: readonly PlannedElement[]
  readonly updates: readonly PlannedElement[]
  readonly deletes: readonly PlannedDeletion[]
}

export type DryRunResult =
  | { readonly kind: 'plan'; readonly plan: PlannedChanges }
  | { readonly kind: 'error'; readonly error: ToolExecutionFailure }

/** 工具执行成功:画布已更新。 */
export interface ToolExecutionSuccess {
  readonly ok: true
  readonly toolName: string
  readonly callId: string
  /** 本次执行影响的元素 ID(D13),供对话面板引用定位高亮 */
  readonly affectedIds: readonly string[]
  /** 已写入 store 的归因事务(origin 为 'agent');diff 与操作日志由事务流产出 */
  readonly transaction: AttributedTransaction
  /** 执行后面向用户的摘要(可选) */
  readonly summary?: string
}

export type ToolExecutionResult = ToolExecutionSuccess | ToolExecutionFailure

/**
 * 序列化为回传给模型的 tool result 内容(结构化 + 可读)。
 * 各 Runtime 实现负责把它装进供应商的 tool result 消息形态(D11:翻译职责在 B)。
 */
export function toToolResultPayload(result: ToolExecutionResult): Record<string, unknown> {
  if (result.ok) {
    return {
      ok: true,
      toolName: result.toolName,
      affectedIds: [...result.affectedIds],
      summary: result.summary ?? null,
    }
  }
  return {
    ok: false,
    toolName: result.toolName,
    code: result.code,
    message: result.message,
    ...(result.path !== undefined ? { path: result.path } : {}),
  }
}
