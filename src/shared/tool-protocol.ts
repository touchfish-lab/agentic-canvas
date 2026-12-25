/**
 * 工具调用协议 · provider 无关的中立 schema(M0 任务 3.1~3.3,D10/D11/D12)。
 *
 * 权威定义位于 `src/shared/`(M1-B 决策:跨 B/C 线的交界面统一落 shared,
 * TEAM_PLAN 约定 ToolCall 属公共类型)。`src/tools/protocol.ts` 保留为纯 re-export,
 * 既有 `./protocol` / `@tools/protocol` 导入路径零改动。
 *
 * 除原工具协议外,本文件还承载自 `src/tools/registry.ts` 与 `src/tools/temp-id.ts`
 * 上移的执行环境类型(ToolStorePort、ToolExecutionContext、tempId 映射类型):
 * Agent Runtime 接口(shared/agent-runtime.ts)依赖它们描述工具执行上下文,
 * 上移至 shared 以避免 shared 反向依赖业务目录。
 *
 * 注意:本目录相对导入必须带 `.js` 扩展名 —— src/shared 同时被
 * tsconfig.server.json(nodenext 解析)检查。
 */

// AttributedTransaction 权威定义在 src/shared/transaction.ts(PR #4 合入后直连,
// 不再经 src/tools/transaction.js 的兼容 re-export 绕行)。
import type { AttributedTransaction } from './transaction.js'
import type { CanvasDocument } from './element.js'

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
  /** 已写入 store 的归因事务(origin 为 'agent');只读工具可以省略 */
  readonly transaction?: AttributedTransaction
  /** 只读工具的模型可见输出(如 web_search 的来源列表) */
  readonly output?: unknown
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
      ...(result.output === undefined ? {} : { output: result.output }),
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

// ---------------------------------------------------------------------------
// 执行环境类型(自 src/tools/registry.ts、src/tools/temp-id.ts 上移,M1-B)
// ---------------------------------------------------------------------------

/**
 * C 侧对画布 store 的最小写入端口(D9/D12)。
 * 完整 store API 由成员 A 在 shared 定案(任务 2.3);形状漂移将在此处成为编译错误
 * (协作规则:对接口编程)。
 *
 * `apply` 的返回值与 `CanvasStore.applyTransaction` 的 `TransactionApplyResult` 对齐:
 * `affectedIds` 含级联受影响元素(如级联删除的 connector)。预期内的拒绝
 * (结构不变量/操作非法)由适配器抛 `ToolExecutionAbort`,registry 映射为
 * `execution_failed`;其余异常视为 `internal_error`。
 */
export interface ToolStorePort {
  /**
   * 以归因事务批量写入 store:整体成功或整体失败(D9)。
   * 结构不变量检查(悬挂引用、connector 两端缺失)由 store 侧执行,拒绝时抛错。
   */
  apply(transaction: AttributedTransaction): {
    transactionId: string
    affectedIds: readonly string[]
  }
  /**
   * 只读查询当前画布文档:供工具层在 execute/dry-run 预检查引用存在性
   * (dry-run 不写 store,store 侧不变量不会触发,悬挂引用必须在此预检),
   * 与 `CanvasStore.getDocument` 形状一致。
   */
  getDocument(): CanvasDocument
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
  /** 可选取消信号:供外部网络请求类工具在画布切换、停止或超时时及时中止 */
  readonly signal?: AbortSignal
}

/**
 * tempId 映射类型契约(M0 任务 3.3,D10/D14)。
 * 行为规则与实现(createTempIdScope 等)保留在 `src/tools/temp-id.ts`;
 * 真实元素 ID 由工具执行层在执行时分配,禁止模型直接提供最终元素 ID,
 * 模型引用「本次执行内新建的元素」时统一使用 tmp- 前缀的 tempId。
 */

/** 引用解析结果。 */
export type TempIdResolution =
  /** 直接是真实 ID(无前缀),或 tempId 已绑定、返回映射后的真实 ID */
  | { readonly kind: 'real'; readonly id: string }
  /** tmp- 前缀但尚未绑定 → 构成悬挂引用,校验必须拒绝并回传模型自纠 */
  | { readonly kind: 'unbound'; readonly tempId: string }

/** 真实 ID 分配器:可注入,默认实现属于执行层(任务 3.3 冻结形状,M1 定策略)。 */
export type RealIdAllocator = () => string

/** tempId 映射器(episode 级作用域:D10/D14,一条用户指令触发的全部工具执行共享同一映射)。 */
export interface TempIdMapper {
  /** 为新元素分配真实 ID;分配出的 ID 保证不以 tmp- 开头 */
  allocateRealId(): string
  /** 绑定 tempId → 真实 ID;tempId 必须带前缀且不可重复绑定 */
  bind(tempId: string, realId: string): void
  /** 解析引用:tempId 查映射表,无前缀引用原样返回 */
  resolve(ref: string): TempIdResolution
  /** 当前绑定快照(供执行历史与调试) */
  bindings(): ReadonlyMap<string, string>
}
