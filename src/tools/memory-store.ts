/**
 * 内存版 store 适配(任务 1.5):实现 ToolStorePort,仅供 C 线自测与联调前开发。
 *
 * 替换计划:成员 A 的真实 headless store 在未合并的 PR #4 中;该 PR 合并后,
 * 组装层注入真实 store 实现同一端口即可,本文件退居测试用途(联调时替换断言目标,
 * 见 m1 design「Risks:三线联调集中在里程碑末」的应对——C 线先以内存 store 自测)。
 *
 * 原子性:apply 先在暂存副本上对全部操作做结构不变量检查,任一失败即整体拒绝
 * (抛 ToolExecutionAbort → registry 映射 execution_failed),store 状态不变;
 * 全部通过后才一次性落盘(D9:整体成功或整体失败)。
 * 结构不变量(store 侧最终防线,spec):create 重复 ID 拒绝、update/delete 目标
 * 存在性拒绝、connector 的 fromId/toId 引用必须已存在(含同事务内先创建的元素)。
 */

import { ToolExecutionAbort, type ToolStorePort } from './registry'
import type { AttributedTransaction } from './transaction'
import { CURRENT_SCHEMA_VERSION, type CanvasDocument, type CanvasElement } from '../shared/element'

/** 元素负载:宽形状占位,字段形状以 A 线数据模型(PR #4)定案后收敛。 */
type MemoryElement = Record<string, unknown>

/** 内存版 store:ToolStorePort + 只读辅助方法(供测试断言)。 */
export interface MemoryStore extends ToolStorePort {
  /** 当前元素快照(id → 元素负载) */
  getElements(): ReadonlyMap<string, MemoryElement>
  /** 已成功应用的事务清单(失败事务不落盘) */
  getTransactions(): readonly AttributedTransaction[]
}

/** 内存版工具存储适配器类：基于暂存副本预演保证事务原子性与连线不变量。 */
export class InMemoryToolStore implements MemoryStore {
  private readonly elements = new Map<string, MemoryElement>()
  private readonly transactions: AttributedTransaction[] = []
  private readonly createdAt = Date.now()

  public apply(transaction: AttributedTransaction): {
    transactionId: string
    affectedIds: readonly string[]
  } {
    if (typeof transaction.id !== 'string' || transaction.id === '') {
      throw new ToolExecutionAbort('事务缺少有效 id')
    }
    if (!Array.isArray(transaction.operations)) {
      throw new ToolExecutionAbort(`事务 '${transaction.id}' 的 operations 必须是数组`)
    }

    // 暂存副本上预演全部操作:任一不变量被破坏即整体拒绝;同时追踪受影响元素
    const staged = new Map(this.elements)
    const affected = new Set<string>()
    for (const operation of transaction.operations) {
      if (typeof operation !== 'object' || operation === null || !('kind' in operation)) {
        throw new ToolExecutionAbort(`事务 '${transaction.id}' 包含非法操作`)
      }
      if (operation.kind === 'create') {
        const element = operation.element
        if (typeof element !== 'object' || element === null || Array.isArray(element)) {
          throw new ToolExecutionAbort(`事务 '${transaction.id}' 的 create 操作缺少元素负载`)
        }
        const id = element.id
        if (typeof id !== 'string' || id === '') {
          throw new ToolExecutionAbort(`事务 '${transaction.id}' 的 create 操作缺少有效元素 id`)
        }
        if (staged.has(id)) {
          throw new ToolExecutionAbort(`create 操作被拒绝: 元素 id '${id}' 已存在(重复 ID)`)
        }
        // connector 不变量:两端引用必须已存在(含同事务内先创建的元素)
        if (element.type === 'connector') {
          for (const endpoint of ['fromId', 'toId'] as const) {
            const ref = element[endpoint]
            if (typeof ref !== 'string' || ref === '') {
              throw new ToolExecutionAbort(
                `connector '${id}' 缺少有效 ${endpoint}: 连线两端必须指向已存在的元素`,
              )
            }
            if (!staged.has(ref)) {
              throw new ToolExecutionAbort(
                `connector '${id}' 的 ${endpoint} '${ref}' 引用的元素不存在(悬挂引用)`,
              )
            }
          }
        }
        staged.set(id, { ...element })
        affected.add(id)
      } else if (operation.kind === 'update') {
        if (!staged.has(operation.elementId)) {
          throw new ToolExecutionAbort(
            `update 操作被拒绝: 目标元素 '${operation.elementId}' 不存在`,
          )
        }
        if (
          typeof operation.patch !== 'object' ||
          operation.patch === null ||
          Array.isArray(operation.patch)
        ) {
          throw new ToolExecutionAbort(
            `update 操作被拒绝: 元素 '${operation.elementId}' 的 patch 必须是对象`,
          )
        }
        staged.set(operation.elementId, {
          ...this.mustGet(staged, operation.elementId),
          ...operation.patch,
        })
        affected.add(operation.elementId)
      } else if (operation.kind === 'delete') {
        if (!staged.has(operation.elementId)) {
          throw new ToolExecutionAbort(
            `delete 操作被拒绝: 目标元素 '${operation.elementId}' 不存在`,
          )
        }
        staged.delete(operation.elementId)
        affected.add(operation.elementId)
      } else {
        throw new ToolExecutionAbort(`事务 '${transaction.id}' 包含未知操作 kind`)
      }
    }

    // 预演全部通过,一次性提交(事务原子性)
    this.elements.clear()
    for (const [id, element] of staged) {
      this.elements.set(id, element)
    }
    this.transactions.push(transaction)
    return { transactionId: transaction.id, affectedIds: [...affected] }
  }

  public getDocument(): CanvasDocument {
    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: 'memory-document',
      title: '内存测试画布',
      // 宽形状负载投影为 CanvasElement:内存版只承载测试数据,字段合法性由写入侧校验
      elements: Object.fromEntries(this.elements) as unknown as Readonly<
        Record<string, CanvasElement>
      >,
      createdAt: this.createdAt,
      updatedAt: this.transactions.at(-1)?.hlc.physical ?? this.createdAt,
    }
  }

  public getElements(): ReadonlyMap<string, MemoryElement> {
    return new Map(this.elements)
  }

  public getTransactions(): readonly AttributedTransaction[] {
    return [...this.transactions]
  }

  /** 读取元素,不存在视为内部错误(前置检查已保证存在)。 */
  private mustGet(staged: Map<string, MemoryElement>, id: string): MemoryElement {
    const existing = staged.get(id)
    if (existing === undefined) {
      throw new Error(`内部错误: 元素 '${id}' 应已存在`)
    }
    return existing
  }
}

/** 创建内存版 store。 */
export function createMemoryStore(): MemoryStore {
  return new InMemoryToolStore()
}
