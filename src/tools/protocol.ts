/**
 * 兼容 re-export:工具协议权威定义已上移 `src/shared/tool-protocol.ts`(M1-B 决策)。
 * 本文件只保留既有导入路径(`./protocol`、`@tools/protocol`)的兼容出口,禁止在此新增定义。
 */

export type {
  JsonSchemaNode,
  ToolInputSchema,
  ToolDefinition,
  ToolCall,
  ToolErrorCode,
  ToolExecutionFailure,
  PlannedElement,
  PlannedDeletion,
  PlannedChanges,
  DryRunResult,
  ToolExecutionSuccess,
  ToolExecutionResult,
} from '../shared/tool-protocol'

export { toToolResultPayload } from '../shared/tool-protocol'
