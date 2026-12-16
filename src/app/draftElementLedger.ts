/**
 * 尚未定稿元素台账：跟踪用户刚手工新建、还没来得及输入文字的元素，供体检判定「创作宽限」。
 *
 * 用户从工具条、画布落点或剪贴板新建的元素，刚落笔时往往还是空白或占位文字。如果体检此刻就对它
 * 下结论，就会出现「刚画一个矩形立刻被扣分」的打扰。台账只跟踪这类手工新建的节点，并约定：
 * - 新建之后，第一次出现与它无关的画布改动即视为「失焦」（用户已转向别处）；
 * - 失焦之后，再出现一次与它无关的「新建以外」的改动（移动、改文字、删除、AI 改动画布等）即「定稿」，
 *   此后按原规则参与体检；
 * - 在它自己身上移动、缩放、调整样式不算无关改动，不会打断创作；
 * - 连续新建别的元素只会让它失焦，不会让它定稿（连续落笔记为同一段创作）；
 * - 画布已有内容时，停止操作满 3 秒的空白图形自动定稿；
 * - 一旦给它填入文字立即定稿（已成形的内容按原规则判定）；被删除或切换画布时结束跟踪，
 *   撤销新建后重做相当于重新新建，重新进入宽限。
 *
 * 台账只存在于内存中：刷新页面后所有元素都按原规则判定。
 */

import type { CanvasDocument } from '../shared/element'
import type { AttributedTransaction } from '../shared/transaction'

interface DraftEntry {
  /** 新建事务是否已经应用（登记先于事务提交，提交后才开始计算失焦） */
  created: boolean
  /** 是否已经失焦：新建之后出现过一次与它无关的改动 */
  blurred: boolean
}

/** 结束跟踪的元素最多记住多少个，用于识别「撤销新建后重做」 */
const RETIRED_LIMIT = 32

/** 补丁是否给元素填入了非空文字 */
function hasTypedText(patch: unknown): boolean {
  if (typeof patch !== 'object' || patch === null) return false
  const text = (patch as { readonly text?: unknown }).text
  return typeof text === 'string' && text.trim() !== ''
}

export class DraftElementLedger {
  private readonly entries = new Map<string, DraftEntry>()
  private readonly retired: string[] = []

  /** 登记一批即将由手工新建入口创建的节点元素，必须在提交创建事务之前调用 */
  register(ids: readonly string[]): void {
    for (const id of ids) {
      if (!this.entries.has(id)) this.entries.set(id, { created: false, blurred: false })
    }
  }

  /** 创建事务未能提交时撤销登记 */
  unregister(ids: readonly string[]): void {
    for (const id of ids) {
      const entry = this.entries.get(id)
      // 新建事务已经应用过的条目不能回滚
      if (entry !== undefined && !entry.created) this.entries.delete(id)
    }
  }

  /** 清空台账：切换、重置或新建画布后，所有元素都按原规则判定 */
  clear(): void {
    this.entries.clear()
    this.retired.length = 0
  }

  /**
   * 处理一条已经应用到 store 的事务，推进每个条目的失焦 / 定稿状态。
   * 返回尚未定稿的元素集合是否发生变化。
   */
  applyTransaction(tx: AttributedTransaction, document: CanvasDocument): boolean {
    if (this.entries.size === 0 && this.retired.length === 0) return false

    const touched = new Map<string, 'create' | 'update' | 'delete'>()
    const typedIds = new Set<string>()
    let hasModification = false
    for (const op of tx.operations) {
      if (op.kind === 'create') {
        const id = (op.element as { readonly id?: unknown }).id
        if (typeof id === 'string') touched.set(id, 'create')
        continue
      }
      hasModification = true
      touched.set(op.elementId, op.kind)
      if (op.kind === 'update' && hasTypedText(op.patch)) typedIds.add(op.elementId)
    }

    let changed = false
    for (const [id, relation] of touched) {
      // 撤销新建后重做：元素被重新创建，回到刚落笔的状态
      if (
        relation === 'create' &&
        !this.entries.has(id) &&
        document.elements[id] !== undefined &&
        this.takeRetired(id)
      ) {
        this.entries.set(id, { created: true, blurred: false })
        changed = true
      }
    }

    for (const [id, entry] of [...this.entries]) {
      const relation = touched.get(id)

      if (entry.created && relation === undefined && document.elements[id] === undefined) {
        // 被级联删除（例如所在的场景被删）而事务里没有显式的删除操作
        this.entries.delete(id)
        this.rememberRetired(id)
        changed = true
        continue
      }

      if (relation === 'create') {
        if (!entry.created || entry.blurred) changed = true
        // 自己的新建事务：回到刚落笔的状态
        this.entries.set(id, { created: true, blurred: false })
        continue
      }
      if (!entry.created) {
        // 登记之后紧跟着的不是它的新建事务，说明创建没有发生，不再给宽限
        this.entries.delete(id)
        changed = true
        continue
      }
      if (relation === 'delete') {
        this.entries.delete(id)
        this.rememberRetired(id)
        changed = true
        continue
      }
      if (relation === 'update') {
        // 填入了文字即已成形，立即定稿；移动、缩放、调整样式则不打断创作
        if (typedIds.has(id)) {
          this.entries.delete(id)
          changed = true
        }
        continue
      }

      // 与它无关的改动：第一次使其失焦；失焦后再来一次「新建以外」的改动即定稿
      if (entry.blurred && hasModification) {
        this.entries.delete(id)
        changed = true
      } else if (!entry.blurred) {
        entry.blurred = true
      }
    }
    return changed
  }

  /** 只有草稿的画布仍处于连续绘制阶段。定稿后记住 ID，撤销新建再重做时恢复宽限。 */
  settleIdleShapes(document: CanvasDocument): boolean {
    if (!Object.keys(document.elements).some((id) => !this.entries.has(id))) return false
    let changed = false
    for (const [id, entry] of this.entries) {
      const node = document.elements[id]
      if (!entry.created || node?.type !== 'shape' || node.text.trim()) continue
      this.entries.delete(id)
      this.rememberRetired(id)
      changed = true
    }
    return changed
  }

  /** 当前尚未定稿、且仍存在于画布上的元素 ID，按登记顺序排列 */
  getDraftIds(document: CanvasDocument): string[] {
    const ids: string[] = []
    for (const [id, entry] of this.entries) {
      if (entry.created && document.elements[id] !== undefined) ids.push(id)
    }
    return ids
  }

  private rememberRetired(id: string): void {
    this.retired.push(id)
    if (this.retired.length > RETIRED_LIMIT) this.retired.shift()
  }

  /** 取出并移除已结束跟踪的元素记录；没找到时返回 false */
  private takeRetired(id: string): boolean {
    const index = this.retired.indexOf(id)
    if (index < 0) return false
    this.retired.splice(index, 1)
    return true
  }
}
