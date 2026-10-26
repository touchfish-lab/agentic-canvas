/**
 * 画布结构不变量检查器 (任务 5.3, D8)
 *
 * 规范依据: openspec/changes/m0-foundation/specs/canvas-store/spec.md
 * 核心目标: 保证任何 bug 路径都无法把画布写进不可恢复状态。
 *
 * 不变量约束:
 * 1. connector 的 fromId 必须在元素集合中存在
 * 2. connector 的 toId 必须在元素集合中存在
 * 3. 基础元素 ID 与字典键必须完全一致
 * 4. connector 禁止自环: fromId 与 toId 不得指向同一元素 (审查整改 3.4)
 * 5. connector 两端不得指向另一条连线, 端点必须是 text/shape 元素 (审查整改 3.4)
 */

import type { CanvasElement } from '../shared/element'
import { isConnectorElement } from '../shared/element'
import { StoreInvariantError } from './errors'

/**
 * 校验元素集合的结构不变量
 * @throws {StoreInvariantError} 发现任何悬挂引用或损坏结构时抛出
 */
export function checkStructureInvariants(elements: Readonly<Record<string, CanvasElement>>): void {
  for (const [id, element] of Object.entries(elements)) {
    if (!element || typeof element !== 'object') {
      throw new StoreInvariantError(`画布元素 "${id}" 数据无效: 必须是非空对象`)
    }

    if (element.id !== id) {
      throw new StoreInvariantError(
        `画布元素 ID 不匹配: 字典键为 "${id}", 但元素内部 id 为 "${element.id}"`,
      )
    }

    if (isConnectorElement(element)) {
      if (!element.fromId || typeof element.fromId !== 'string') {
        throw new StoreInvariantError(`连线元素 "${id}" 缺少有效的 "fromId"`)
      }
      if (!element.toId || typeof element.toId !== 'string') {
        throw new StoreInvariantError(`连线元素 "${id}" 缺少有效的 "toId"`)
      }

      const sourceExists = Boolean(elements[element.fromId])
      const targetExists = Boolean(elements[element.toId])

      if (!sourceExists && !targetExists) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的起点元素 "${element.fromId}" 与终点元素 "${element.toId}" 均不存在 (双端悬挂引用)`,
        )
      }

      if (!sourceExists) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的起点元素 "${element.fromId}" 不存在 (起点悬挂引用)`,
        )
      }

      if (!targetExists) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的终点元素 "${element.toId}" 不存在 (终点悬挂引用)`,
        )
      }

      // 审查整改 3.4: 禁止自环连线
      if (element.fromId === element.toId) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的起点与终点指向同一元素 "${element.fromId}" (禁止自环)`,
        )
      }

      // 审查整改 3.4: 禁止连线端点指向另一条连线
      if (isConnectorElement(elements[element.fromId])) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的起点 "${element.fromId}" 是连线元素 (禁止连线连接连线)`,
        )
      }
      if (isConnectorElement(elements[element.toId])) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的终点 "${element.toId}" 是连线元素 (禁止连线连接连线)`,
        )
      }
    }
  }
}
