/**
 * 归因事务流与 HLC 逻辑时钟(任务 2.2, D1, D9, D14, D15)
 *
 * 规范依据: openspec/changes/m0-foundation/specs/canvas-store/spec.md
 * 设计依据: openspec/changes/m0-foundation/design.md (D1, D9, D14, D15)
 * 职责归属: 成员 A (画布引擎与协同通道), 供 B、C 线共用
 *
 * 核心约束:
 * 1. 唯一写路径: store 只接受归因事务格式的写入 (origin + actorId + episode + operations)
 * 2. 事务原子性: 一条事务整体成功或整体失败
 * 3. HLC 时间戳: 混合逻辑时钟 (physical, counter), 客户端生成, 支持分布式因果排序与 LWW
 * 4. 全序比较: 同元素并发以 (HLC, actorId) 字典序全序比较, 最后写入为准 (D14, D15)
 */

import type { CanvasElement } from './element.js'

/**
 * 混合逻辑时钟 (Hybrid Logical Clock, HLC)
 * 二元组: 物理毫秒时间戳 + 逻辑计数器, 序列化时各自为整数 (D14)
 */
export interface HlcTimestamp {
  readonly physical: number
  readonly counter: number
}

/**
 * 画布操作: 对元素集合的一次原子变更
 */
export type CanvasOperation =
  | { readonly kind: 'create'; readonly element: CanvasElement | Record<string, unknown> }
  | {
      readonly kind: 'update'
      readonly elementId: string
      readonly patch: Partial<CanvasElement> | Record<string, unknown>
    }
  | { readonly kind: 'delete'; readonly elementId: string }

/**
 * 归因事务 (AttributedTransaction)
 * 操作数组 + origin + actorId + episode + HLC 时间戳 (D9, D14)
 */
export interface AttributedTransaction {
  /** 事务唯一 ID (全局唯一字符串, 如 UUID 或 txn- 前缀) */
  readonly id: string
  /** 写入来源: 本地用户操作 / Agent 工具改写 */
  readonly origin: 'user' | 'agent'
  /** 操作者唯一 ID (区分具体用户或 Agent 实例) */
  readonly actorId: string
  /** 用户指令关联的 episode ID (D14: 由 B 在指令发起时生成, 执行层只引用不生成) */
  readonly episode: string
  /** 事务发出时生成的 HLC 时间戳, 原子应用期间不更新 */
  readonly hlc: HlcTimestamp
  /** 本事务包含的操作批次 */
  readonly operations: readonly CanvasOperation[]
  /**
   * 本源事务回退/重做的事务 ID。
   * 撤销事务写入它;context history 与操作日志据此避免把撤销动作当成新的用户编辑。
   */
  readonly reverts?: readonly string[]
}

// ==================== HLC 混合逻辑时钟生成与比较工具 ====================

/** 创建初始或指定值的 HLC 时间戳 */
export function createHlc(physical: number = Date.now(), counter: number = 0): HlcTimestamp {
  return {
    physical: Math.floor(physical),
    counter: Math.max(0, Math.floor(counter)),
  }
}

/**
 * 本地发出事件时推进 HLC (D14, 标准 Kulkarni 混合逻辑时钟):
 * l' = max(last.physical, P)
 * 若 l' === last.physical 则 c' = last.counter + 1; 否则 c' = 0
 */
export function nextHlcLocal(lastHlc: HlcTimestamp, nowMs: number = Date.now()): HlcTimestamp {
  const physicalNow = Math.floor(nowMs)
  const l = Math.max(lastHlc.physical, physicalNow)
  if (l === lastHlc.physical) {
    return { physical: l, counter: lastHlc.counter + 1 }
  }
  return { physical: l, counter: 0 }
}

/**
 * 接收远端事务时更新本地 HLC (D14, 标准 Kulkarni 混合逻辑时钟):
 * l' = max(last.physical, remote.physical, P)
 * 若 l' === last.physical 且 l' === remote.physical 则 c' = max(last.counter, remote.counter) + 1
 * 若 l' === last.physical 则 c' = last.counter + 1
 * 若 l' === remote.physical 则 c' = remote.counter + 1
 * 否则 (即 P 严格大于两端物理时间) 则 c' = 0
 */
export function nextHlcRemote(
  lastHlc: HlcTimestamp,
  remoteHlc: HlcTimestamp,
  nowMs: number = Date.now(),
): HlcTimestamp {
  const physicalNow = Math.floor(nowMs)
  const l = Math.max(lastHlc.physical, remoteHlc.physical, physicalNow)

  let c: number
  if (l === lastHlc.physical && l === remoteHlc.physical) {
    c = Math.max(lastHlc.counter, remoteHlc.counter) + 1
  } else if (l === lastHlc.physical) {
    c = lastHlc.counter + 1
  } else if (l === remoteHlc.physical) {
    c = remoteHlc.counter + 1
  } else {
    c = 0
  }

  return { physical: l, counter: c }
}

/**
 * 比较两个 HLC 时间戳大小
 * @returns >0 表示 a > b; <0 表示 a < b; 0 表示完全相等
 */
export function compareHlc(a: HlcTimestamp, b: HlcTimestamp): number {
  if (a.physical !== b.physical) {
    return a.physical - b.physical
  }
  return a.counter - b.counter
}

/**
 * 事务并发全序排序规则 (D14, D15):
 * 优先比较 HLC 时间戳, 相等时以 actorId 字符串字典序仲裁
 */
export function compareTransactionOrder(
  a: { readonly hlc: HlcTimestamp; readonly actorId: string },
  b: { readonly hlc: HlcTimestamp; readonly actorId: string },
): number {
  const hlcDiff = compareHlc(a.hlc, b.hlc)
  if (hlcDiff !== 0) {
    return hlcDiff
  }
  return a.actorId.localeCompare(b.actorId)
}

// ==================== 归因字段合法性校验 ====================

export interface AttributionValidationResult {
  readonly ok: boolean
  readonly error?: string
}

/**
 * 校验事务对象的归因必填字段 (5.1, D9)
 * origin, actorId, episode, id, hlc, operations 均不能为空或缺失
 */
export function validateTransactionAttribution(tx: unknown): AttributionValidationResult {
  if (!tx || typeof tx !== 'object') {
    return { ok: false, error: '事务必须是非空对象' }
  }

  const candidate = tx as Partial<AttributedTransaction>

  if (!candidate.id || typeof candidate.id !== 'string') {
    return { ok: false, error: '事务缺少必填字段 "id" 或格式非字符串' }
  }

  if (candidate.origin !== 'user' && candidate.origin !== 'agent') {
    return {
      ok: false,
      error: `事务 "origin" 字段必须为 "user" 或 "agent", 当前为 "${String(candidate.origin)}"`,
    }
  }

  if (
    !candidate.actorId ||
    typeof candidate.actorId !== 'string' ||
    candidate.actorId.trim() === ''
  ) {
    return { ok: false, error: '事务缺少必填且非空的 "actorId" 字段' }
  }

  if (
    !candidate.episode ||
    typeof candidate.episode !== 'string' ||
    candidate.episode.trim() === ''
  ) {
    return { ok: false, error: '事务缺少必填且非空的 "episode" 字段' }
  }

  if (
    !candidate.hlc ||
    typeof candidate.hlc.physical !== 'number' ||
    typeof candidate.hlc.counter !== 'number' ||
    !Number.isFinite(candidate.hlc.physical) ||
    !Number.isFinite(candidate.hlc.counter)
  ) {
    return { ok: false, error: '事务缺少有效的 "hlc" 时间戳 (physical, counter 必须为有效数字)' }
  }

  if (!Array.isArray(candidate.operations)) {
    return { ok: false, error: '事务 "operations" 必须为操作数组' }
  }

  // 可选字段 reverts(撤销/重做事务关联的目标事务 ID 列表)。
  // 缺失合法;只要出现就必须是非空字符串数组,否则 context history 会把它
  // 当成「已标记撤销」而静默丢弃合法事务(M2 撤销链路依赖该字段的数组语义)。
  if (candidate.reverts !== undefined) {
    if (!Array.isArray(candidate.reverts)) {
      return { ok: false, error: '事务 "reverts" 必须为事务 ID 字符串数组' }
    }
    if (!candidate.reverts.every((id) => typeof id === 'string' && id.trim() !== '')) {
      return { ok: false, error: '事务 "reverts" 的元素必须为非空字符串' }
    }
  }

  return { ok: true }
}
