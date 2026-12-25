import { spatialWarnings } from './insights/spatialWarnings'
import {
  checkMentionPlan,
  mentionReceipt,
  planFromTransaction,
  type MentionScope,
  type ScopedToolExecutionContext as ToolExecutionContext,
} from './mention-scope'
/**
 * Tool Registry · 接口(任务 3.2)+ 实现(任务 1.1,design M1-C/M1-D)。
 *
 * 所有工具通过注册表接入,对话组件禁止硬编码工具逻辑(spec);
 * 新增工具只需实现 ToolDefinition + ToolHandler 并注册,即可被 Agent 发现与调用。
 * 入参校验必须发生在 registry.execute 内部——任何调用方都经过它(spec),
 * 注册表是唯一执行入口,无其他公开写路径;list() 返回定义的深拷贝,
 * 防止调用方篡改已注册 schema 削弱后续校验。
 *
 * ToolStorePort 与 ToolExecutionContext 已上移 `src/shared/tool-protocol.ts`
 * (M1-B:B 线 Runtime 接口需要描述执行上下文,跨线交界类型统一落 shared);
 * 工具层在此基础上可选注入本轮提及范围，调用方沿用原导入路径。
 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../shared/tool-protocol'
import { validateSchema } from './validate'

export type { ToolExecutionContext }
export type { ToolStorePort } from '../shared/tool-protocol'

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

// ---------------------------------------------------------------------------
// M1 实现(任务 1.1)
// ---------------------------------------------------------------------------

/**
 * 预期内执行失败:handler 或 store 端口以此主动中止(如 store 拒绝写入破坏不变量的事务),
 * registry 映射为 `execution_failed`(spec:「校验通过但执行失败」)。
 * 其余一切异常一律视为 `internal_error`——两者都不改变画布状态。
 */
export class ToolExecutionAbort extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolExecutionAbort'
  }
}

/**
 * 支持双路径的工具处理器对象形态(M1 扩展,任务 1.1)。
 *
 * M0 冻结的函数式 `ToolHandler` 保留不动、仍可注册(兼容旧调用方),但函数形态无法提供
 * dry-run 路径;需要 dry-run 的工具(内置工具)一律采用本接口——`execute` 与 `dryRun`
 * 接收同一份入参与上下文,内部共享同一套校验实现,保证两条路径校验完全一致(design M1-C)。
 * 两个方法收到的入参均已通过 registry 的结构校验,语义校验由 handler 自行执行。
 */
export interface BuiltinToolHandler {
  /** 执行路径:语义校验 → 构造归因事务 → 写 store → 返回执行结果 */
  execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult>
  /** dry-run 路径:同校验、预分配 ID,但不绑定 tempId、不写 store,产出计划改动 */
  dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult>
}

/** registry 实现可注册的 handler 形态:双路径对象形态,或 M0 冻结的函数形态(无 dry-run)。 */
export type RegisterableToolHandler = BuiltinToolHandler | ToolHandler

/**
 * 注册表实现的公开接口:`register` 放宽为可注册两种 handler 形态
 * (参数收窄到联合类型,与 M0 冻结的 ToolRegistry 仍互相兼容——接受范围更宽是安全替换)。
 */
export interface BuiltinToolRegistry extends ToolRegistry {
  register(def: ToolDefinition, handler: RegisterableToolHandler): void
}

/** 注册表内部条目:def 与 handler 一起存放,外部仅能经接口方法触达。 */
interface RegistryEntry {
  readonly def: ToolDefinition
  readonly handler: RegisterableToolHandler
}

/** 构造失败结果(统一填入 toolName/callId,保证一切错误都带归位信息)。 */
function failureOf(
  call: ToolCall,
  code: ToolExecutionFailure['code'],
  message: string,
  path?: string,
): ToolExecutionFailure {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code,
    message,
    ...(path !== undefined ? { path } : {}),
  }
}

/** 捕获 handler 异常并映射为错误码:ToolExecutionAbort → execution_failed,其余 → internal_error。 */
function abortToFailure(call: ToolCall, error: unknown): ToolExecutionFailure {
  if (error instanceof ToolExecutionAbort) {
    return failureOf(call, 'execution_failed', error.message)
  }
  const detail = error instanceof Error ? error.message : String(error)
  return failureOf(call, 'internal_error', `工具 '${call.toolName}' 内部错误: ${detail}`)
}

/**
 * 创建 Tool Registry 实例(任务 1.1)。
 *
 * 行为约定:
 * - register 重名注册**抛错**而非返回错误——注册发生在装配期,重名属于编程错误,
 *   应当快速失败让开发者立即察觉(spec:「重名注册被拒绝」);
 * - execute/dryRun 流程(design M1-C/M1-D):查表(未注册 → unknown_tool)→
 *   结构校验(失败 → invalid_params + 首个 issue 的 JSON Pointer)→ 调用 handler;
 * - handler 抛出的 ToolExecutionAbort 映射 execution_failed,其余异常映射 internal_error;
 *   handler 返回的错误/计划统一覆写为注册名与 callId,保证结果与调用一一对应;
 * - dryRun 与 execute 共享同一查表与结构校验,函数形态 handler 无 dry-run 路径,
 *   对其调用 dryRun 返回 internal_error 错误结果。
 */
export function createToolRegistry(
  getMentionScope?: (episode: string) => MentionScope | undefined,
): BuiltinToolRegistry {
  const entries = new Map<string, RegistryEntry>()

  const register = (def: ToolDefinition, handler: RegisterableToolHandler): void => {
    if (typeof def.name !== 'string' || def.name === '') {
      throw new Error('工具注册失败: name 必须是非空字符串')
    }
    if (entries.has(def.name)) {
      throw new Error(`工具重名注册被拒绝: '${def.name}' 已注册`)
    }
    const isFunctionForm = typeof handler === 'function'
    const isObjectForm =
      !isFunctionForm &&
      typeof handler === 'object' &&
      handler !== null &&
      typeof (handler as BuiltinToolHandler).execute === 'function' &&
      typeof (handler as BuiltinToolHandler).dryRun === 'function'
    if (!isFunctionForm && !isObjectForm) {
      throw new Error(
        `工具 '${def.name}' 注册失败: handler 必须是函数形态(ToolHandler)或含 execute/dryRun 的对象形态(BuiltinToolHandler)`,
      )
    }
    entries.set(def.name, { def, handler })
  }

  const lookup = (call: ToolCall): RegistryEntry | undefined => entries.get(call.toolName)

  const structurallyValidate = (
    call: ToolCall,
    entry: RegistryEntry,
  ): ToolExecutionFailure | undefined => {
    const issues = validateSchema(call.input, entry.def.inputSchema)
    const first = issues[0]
    return first === undefined
      ? undefined
      : failureOf(call, 'invalid_params', first.message, first.path)
  }

  return {
    register,

    unregister: (name: string): boolean => entries.delete(name),

    has: (name: string): boolean => entries.has(name),

    // 深拷贝返回:调用方(Runtime 翻译层)拿到的定义不可反向影响注册表内的校验 schema
    list: (): readonly ToolDefinition[] =>
      [...entries.values()].map((entry) => JSON.parse(JSON.stringify(entry.def)) as ToolDefinition),

    async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
      const entry = lookup(call)
      if (entry === undefined) {
        const known = [...entries.keys()].join(', ') || '(空)'
        return failureOf(
          call,
          'unknown_tool',
          `未知工具 '${call.toolName}':请从已注册工具中选择(${known})`,
        )
      }
      const invalid = structurallyValidate(call, entry)
      if (invalid !== undefined) {
        return invalid
      }
      if (ctx.signal?.aborted) {
        return failureOf(call, 'execution_failed', '本轮已停止，工具未执行')
      }
      try {
        const mentionScope = getMentionScope?.(ctx.episode) ?? ctx.mentionScope
        const before = mentionScope && ctx.store.getDocument()
        const appliedIds = new Set<string>()
        if (mentionScope) {
          const store = ctx.store
          ctx = {
            ...ctx,
            mentionScope,
            store: {
              getDocument: () => store.getDocument(),
              apply(transaction) {
                if (mentionScope.restricted || mentionScope.protectedIds.size > 0) {
                  const violation = checkMentionPlan(
                    planFromTransaction(transaction),
                    store.getDocument(),
                    mentionScope,
                  )
                  if (violation) throw new ToolExecutionAbort(violation)
                }
                // 场景重排等工具只返回新节点，级联删除以画布实际提交的结果为准。
                const applied = store.apply(transaction)
                for (const id of applied.affectedIds) appliedIds.add(id)
                return applied
              },
            },
          }
        }
        const executed =
          typeof entry.handler === 'function'
            ? await entry.handler(call.input, ctx)
            : await entry.handler.execute(call, ctx)
        const result =
          before && mentionScope && executed.ok && executed.transaction
            ? mentionReceipt(executed, before, mentionScope, appliedIds)
            : executed
        if (
          result.ok &&
          ['create_elements', 'update_elements', 'arrange_elements', 'connect_elements'].includes(
            entry.def.name,
          )
        ) {
          const layoutWarnings = spatialWarnings(ctx.store.getDocument(), result.affectedIds)
          return {
            ...result,
            output: { ...(typeof result.output === 'object' ? result.output : {}), layoutWarnings },
            toolName: entry.def.name,
            callId: call.callId,
          }
        }
        return { ...result, toolName: entry.def.name, callId: call.callId }
      } catch (error) {
        return abortToFailure(call, error)
      }
    },

    async dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult> {
      const entry = lookup(call)
      if (entry === undefined) {
        const known = [...entries.keys()].join(', ') || '(空)'
        return {
          kind: 'error',
          error: failureOf(
            call,
            'unknown_tool',
            `未知工具 '${call.toolName}':请从已注册工具中选择(${known})`,
          ),
        }
      }
      const invalid = structurallyValidate(call, entry)
      if (invalid !== undefined) {
        return { kind: 'error', error: invalid }
      }
      if (typeof entry.handler === 'function') {
        return {
          kind: 'error',
          error: failureOf(
            call,
            'internal_error',
            `工具 '${call.toolName}' 不支持 dry-run:函数形态 handler 未提供计划路径`,
          ),
        }
      }
      try {
        const mentionScope = getMentionScope?.(ctx.episode) ?? ctx.mentionScope
        if (mentionScope) ctx = { ...ctx, mentionScope }
        const outcome = await entry.handler.dryRun(call, ctx)
        if (outcome.kind === 'plan') {
          if (mentionScope && (mentionScope.restricted || mentionScope.protectedIds.size > 0)) {
            const violation = checkMentionPlan(outcome.plan, ctx.store.getDocument(), mentionScope)
            if (violation)
              return { kind: 'error', error: failureOf(call, 'execution_failed', violation) }
          }
          return {
            kind: 'plan',
            plan: { ...outcome.plan, toolName: entry.def.name, callId: call.callId },
          }
        }
        return {
          kind: 'error',
          error: { ...outcome.error, toolName: entry.def.name, callId: call.callId },
        }
      } catch (error) {
        return { kind: 'error', error: abortToFailure(call, error) }
      }
    },
  }
}
