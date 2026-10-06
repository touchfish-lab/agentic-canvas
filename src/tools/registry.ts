/**
 * Tool Registry 接口(任务 3.2)。
 *
 * 所有工具通过注册表接入,对话组件禁止硬编码工具逻辑(spec);
 * 新增工具只需实现 ToolDefinition + ToolHandler 并注册,即可被 Agent 发现与调用。
 * 入参校验必须发生在 registry.execute 内部——任何调用方都经过它(spec)。
 */

import type { DryRunResult, ToolCall, ToolDefinition, ToolExecutionResult } from './protocol'
import type { AttributedTransaction } from './transaction'
import type { TempIdMapper } from './temp-id'

/**
 * C 侧对画布 store 的最小写入端口(D9/D12)。
 * 完整 store API 由成员 A 在 shared 定案(任务 2.3),M0 收敛会确认后对齐/上移;
 * 形状漂移将在此处成为编译错误(协作规则:对接口编程)。
 */
export interface ToolStorePort {
  /**
   * 以归因事务批量写入 store:整体成功或整体失败(D9)。
   * 结构不变量检查(悬挂引用、connector 两端缺失)由 store 侧执行,拒绝时抛错。
   */
  apply(transaction: AttributedTransaction): { transactionId: string }
}

/** 工具执行上下文:归因信息与跨线端口的注入点(组装层负责装配)。 */
export interface ToolExecutionContext {
  /** 发起本次执行的 Agent 身份(D9 归因必填) */
  readonly actorId: string
  /** 用户指令的 episode(D14:由 B 在指令发起时生成,执行层只引用不生成) */
  readonly episode: string
  /** 画布写入端口 */
  readonly store: ToolStorePort
  /** tempId 解析器(D10:episode 级作用域,一条用户指令内跨工具调用共享) */
  readonly tempIds: TempIdMapper
}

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
