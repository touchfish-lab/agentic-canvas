/**
 * Tool Registry 接口(任务 3.2)。
 *
 * 所有工具通过注册表接入,对话组件禁止硬编码工具逻辑(spec);
 * 新增工具只需实现 ToolDefinition + ToolHandler 并注册,即可被 Agent 发现与调用。
 * 入参校验必须发生在 registry.execute 内部——任何调用方都经过它(spec)。
 *
 * ToolStorePort 与 ToolExecutionContext 已上移 `src/shared/tool-protocol.ts`
 * (M1-B:B 线 Runtime 接口需要描述执行上下文,跨线交界类型统一落 shared);
 * 此处 re-export 保持 `./registry` / `@tools/registry` 导入路径零改动。
 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionContext,
  ToolExecutionResult,
} from '../shared/tool-protocol'

export type { ToolExecutionContext, ToolStorePort } from '../shared/tool-protocol'

/** 工具处理器:校验已由 registry 完成,handler 只做业务与事务产出。 */
export type ToolHandler = (
  input: Readonly<Record<string, unknown>>,
  ctx: ToolExecutionContext,
) => Promise<ToolExecutionResult>

/**
 * Tool Registry 接口。
 * M0 只冻结接口形状;注册表实现、校验器与五个内置工具属于 M1/M2 变更。
 */
export interface ToolRegistry {
  /** 注册工具;重名注册必须被拒绝 */
  register(def: ToolDefinition, handler: ToolHandler): void
  /** 注销工具;返回是否确实移除了一个注册项 */
  unregister(name: string): boolean
  /** 是否已注册 */
  has(name: string): boolean
  /** 全部已注册工具的 provider 无关描述,供 Runtime 翻译为供应商格式(D11) */
  list(): readonly ToolDefinition[]

  /**
   * 校验并执行一次工具调用(校验必须发生在内部,spec)。
   * 未注册工具名 → unknown_tool 错误;入参不合法 → invalid_params 错误;
   * 两类错误都以 tool result 形式回传给模型自纠,同时写入执行历史。
   */
  execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult>

  /**
   * dry-run:产出该调用将产生的计划改动(创建/修改/删除清单)而不实际应用(spec)。
   * 「先确认再执行」交互依赖它;画布状态在用户确认前保持不变。
   */
  dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult>
}
