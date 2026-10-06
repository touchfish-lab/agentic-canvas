/**
 * 归因事务格式(D1/D14)——M0 临时落位于成员 C 线,M0 收敛会(任务 6.1)确认后上移 `src/shared/`,
 * 与成员 A 的任务 2.2 对齐为一处定义;字段形状以 design.md D14 定案为准。
 *
 * 每一次画布写入(用户、Agent、远程用户)都是一条带归因的事务记录,store 只接受事务形式写入;
 * 操作日志、协同广播、历史上下文消费同一份数据。
 */

/** HLC 时间戳(D14):物理毫秒时间戳 + 逻辑计数器,序列化时各自为整数。 */
export interface HlcTimestamp {
  readonly physical: number
  readonly counter: number
}

/**
 * 画布操作:对元素集合的一次变更。
 * `create.element` / `update.patch` 的字段形状由画布数据模型定案(任务 2.1,成员 A),
 * M0 先以宽形状占位,收敛后收窄为 shared 中的具体元素类型。
 */
export type CanvasOperation =
  | { readonly kind: 'create'; readonly element: Record<string, unknown> }
  | { readonly kind: 'update'; readonly elementId: string; readonly patch: Record<string, unknown> }
  | { readonly kind: 'delete'; readonly elementId: string }

/**
 * 归因事务:操作数组 + origin + actorId + episode + HLC 时间戳(D9/D14)。
 * 一次工具调用构成一条事务:整体成功或整体失败,构成一个撤销单元。
 */
export interface AttributedTransaction {
  /** 事务 ID,全局唯一 */
  readonly id: string
  /** 写入来源:用户操作 / Agent 工具执行 */
  readonly origin: 'user' | 'agent'
  /** 操作者 ID(区分用户与具体 Agent 实例) */
  readonly actorId: string
  /** 用户指令的 episode(D14:由 B 在指令发起时生成,执行层只引用不生成) */
  readonly episode: string
  /** 事务发出时生成的 HLC,原子应用期间不再更新 */
  readonly hlc: HlcTimestamp
  readonly operations: readonly CanvasOperation[]
}
