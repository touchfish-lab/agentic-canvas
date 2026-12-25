/**
 * 真实事务事实核对器（EditReceipt）。
 *
 * 设计原则（解耦聊天正文与画布事实回执 + 显式 Ask 只读硬权限）：
 * 1. 零自然语言正则意图猜想：绝不根据用户措辞猜测编辑/只读意图，绝不截断、缓冲或覆写模型正文；
 * 2. 唯一事实来源：全部改动清单均由 CanvasStore 同步提交点（captureCommit）与最终文档对比得出，
 *    自动剔除工具谎报、伪造事务、重入事务与提交后又被人工覆盖的对象；
 * 3. 显式只读闸门：Ask 只读模式通过显式布尔标志 readOnly 物理拒绝一切 origin='agent' 的事务写入。
 */

import { MAX_MINDMAP_TOTAL_NODES, validateSceneSpec } from '../../canvas/layout/validate'
import type { CanvasDocument, CanvasElement } from '../../shared/element'
import type { ToolExecutionResult } from '../../shared/tool-protocol'
import type { AttributedTransaction } from '../../shared/transaction'
import { isReadOnlyToolName } from '../../tools/read-only'
import { differences, sceneChanged, sceneLabel } from './receipt-facts'

export interface EditReceiptOptions {
  readonly read: () => CanvasDocument
  readonly episode?: string
  /** 显式 Ask 只读权限标志：为 true 时在 Store 提交边界硬拒绝所有 Agent 写入 */
  readonly readOnly?: boolean
}

export interface FactReceiptSummary {
  /** 本轮是否在当前画布留下了可核实的净改动 */
  readonly changed: boolean
  /** 若画布在执行期间被切换，标记未在原画布完成核对 */
  readonly canvasSwitched: boolean
  /** 客观增删改清单（仅包含本轮真实提交且终态仍保留的对象） */
  readonly changes: readonly string[]
  /** 存在已提交但随后被人工/外部改写覆盖的对象 */
  readonly externallyModified: boolean
  /** 本轮存在跨轮幂等复用提交 */
  readonly replayed: boolean
  /** 本轮有写工具返回执行失败 */
  readonly hasWriteFailure: boolean
  /** 本轮有写工具声明成功但未经真实 Store 同步提交观测到凭据 */
  readonly hasUnverifiedWrite: boolean
  /** 思维导图超节点上限的结构化客观提示（零正则） */
  readonly mindmapOverflowNotices: readonly string[]
}

export interface EditReceiptFinishResult {
  /** 完整保留的助手回复原文（永不被正则覆写） */
  readonly text: string
  /** 供 UI、日志与测试消费的结构化客观事实摘要 */
  readonly summary: FactReceiptSummary
  /** 仅在存在未在正文中体现的结构化客观提示（如导图节点超限）时提供补充提示 */
  readonly appendix?: string
}

export class EditReceipt {
  readonly readOnly: boolean
  private writesRevoked = false
  private pending = false
  private replayed = false
  private writeFailed = false
  private unverified = false
  private readonly read: () => CanvasDocument
  private readonly episode?: string
  private readonly before: CanvasDocument
  private previousElements: CanvasDocument['elements']
  private readonly ids = new Set<string>()
  private readonly committed = new Map<string, CanvasElement | undefined>()
  private readonly observed = new Map<AttributedTransaction, ReadonlySet<string>>()
  private readonly sceneBases = new Map<string, CanvasDocument['elements']>()
  private readonly rejectedMindmaps = new Map<string, { count: number; createdIds: Set<string> }>()

  constructor(options: EditReceiptOptions) {
    this.read = options.read
    this.episode = options.episode
    this.readOnly = options.readOnly === true
    this.before = options.read()
    this.previousElements = this.before.elements
  }

  /** 显式撤销本轮后续写入权限（如轮次被取消或外部明确锁止）。 */
  revokeWrites(): void {
    this.writesRevoked = true
  }

  /** 写路径硬权限闸门：Ask 只读模式或已锁止状态一律拒绝 Agent 事务落盘。 */
  canApply(tx: AttributedTransaction): boolean {
    if (tx.origin !== 'agent') return true
    if (this.episode !== undefined && tx.episode !== this.episode) return true
    return !this.readOnly && !this.writesRevoked
  }

  /** 仅审批删除也会有回执，不能据此推断已补线。只认本轮新建且仍在原画布的连线。 */
  get hasNewConnector(): boolean {
    const after = this.read()
    if (after.id !== this.before.id) return false
    for (const [id, element] of this.committed) {
      if (
        element?.type === 'connector' &&
        !this.before.elements[id] &&
        after.elements[id] === element
      ) {
        return true
      }
    }
    return false
  }

  /** 是否存在本轮被结构化拒绝且尚未被合规重建的思维导图。 */
  get hasRejectedMindmap(): boolean {
    return this.rejectedMindmaps.size > 0 && this.unresolvedMindmaps(this.read()).length > 0
  }

  private unresolvedMindmaps(doc: CanvasDocument) {
    return [...this.rejectedMindmaps].filter(([, { createdIds }]) => {
      for (const id of createdIds) {
        const scene = doc.elements[id]
        if (
          scene?.type === 'scene' &&
          scene.template === 'mindmap' &&
          scene.spec.template === 'mindmap' &&
          validateSceneSpec(scene.spec).ok
        ) {
          return false
        }
      }
      return true
    })
  }

  /** 审批回报核对提交凭据，包含由 Store 级联删除的连线。 */
  deletedIds(transaction: AttributedTransaction): string[] {
    const affected = this.observed.get(transaction)
    if (!affected) return []
    const after = this.read()
    if (after.id !== this.before.id) return []
    return [...affected].filter(
      (id) => this.committed.get(id) === undefined && !Object.hasOwn(after.elements, id),
    )
  }

  /** 由真实 Store 提交点同步调用，先于工具结果中间件与后续人工改写。 */
  captureCommit(
    tx: AttributedTransaction,
    affectedIds: readonly string[],
    current: CanvasDocument = this.read(),
  ): void {
    if (
      !tx.id ||
      tx.origin !== 'agent' ||
      tx.reverts ||
      !tx.operations.length ||
      (this.episode !== undefined && tx.episode !== this.episode)
    ) {
      return
    }
    this.pending = true
    this.observed.set(tx, new Set(affectedIds))
    for (const id of affectedIds) {
      const prior = this.previousElements[id]
      const next = current.elements[id]
      if (
        prior?.type === 'scene' &&
        next?.type === 'scene' &&
        JSON.stringify(prior.spec) !== JSON.stringify(next.spec)
      ) {
        const baseline = this.sceneBases.get(id)
        if (!baseline || sceneChanged(id, baseline, this.previousElements, this.committed.keys())) {
          this.sceneBases.set(id, this.previousElements)
        }
      }
      this.committed.set(id, next)
    }
    this.previousElements = current.elements
  }

  /** 记录一次工具执行结果，并与真实 Store 提交凭据交叉核对。 */
  record(result: ToolExecutionResult): void {
    if (!result.ok) {
      if (
        result.toolName === 'create_scene' &&
        result.code === 'invalid_params' &&
        'mindmapOverflow' in result
      ) {
        const info = result.mindmapOverflow
        if (
          typeof info === 'object' &&
          info !== null &&
          'title' in info &&
          typeof info.title === 'string' &&
          'count' in info &&
          typeof info.count === 'number' &&
          Number.isSafeInteger(info.count) &&
          info.count > MAX_MINDMAP_TOTAL_NODES
        ) {
          this.rejectedMindmaps.set(info.title, { count: info.count, createdIds: new Set() })
          this.pending = true
        }
      }
      if (!isReadOnlyToolName(result.toolName)) {
        this.writeFailed = true
      }
      return
    }

    const output = result.output
    if (
      output &&
      typeof output === 'object' &&
      'replayedIds' in output &&
      Array.isArray(output.replayedIds)
    ) {
      this.replayed = true
      if (!result.transaction) return
    }

    const tx = result.transaction
    // arrange_elements 在元素已处于目标位置时允许返回空影响列表且不提交事务
    if (!tx && result.toolName === 'arrange_elements' && result.affectedIds.length === 0) return

    const actual = tx ? this.observed.get(tx) : undefined
    if (!actual) {
      if (tx || !isReadOnlyToolName(result.toolName)) {
        this.unverified = true
      }
      return
    }

    if (this.rejectedMindmaps.size && result.toolName === 'create_scene' && tx) {
      for (const op of tx.operations) {
        if (op.kind !== 'create' || typeof op.element.id !== 'string' || !actual.has(op.element.id))
          continue
        const scene = this.committed.get(op.element.id)
        if (scene?.type === 'scene' && scene.template === 'mindmap') {
          this.rejectedMindmaps.get(scene.title)?.createdIds.add(scene.id)
        }
      }
    }

    // 仅认领真实观测到的提交对象，工具自报顺序仅作展示排序参考
    for (const id of result.affectedIds) {
      if (actual.has(id)) this.ids.add(id)
    }
    for (const id of actual) {
      this.ids.add(id)
    }
  }

  /** 生成基于最终画布文档的纯客观事实摘要（随时可幂等调用）。 */
  summarize(): FactReceiptSummary {
    for (const id of this.committed.keys()) this.ids.add(id)
    const after = this.read()
    const unresolved = this.unresolvedMindmaps(after)
    const mindmapOverflowNotices = unresolved.map(
      ([title, { count }], i) =>
        `思维导图「${sceneLabel(title, '未创建的导图 ' + (i + 1))}」需要 ${count} 个分支节点，最多支持 ${MAX_MINDMAP_TOTAL_NODES} 个分支节点（不含根节点）。请至少精简 ${count - MAX_MINDMAP_TOTAL_NODES} 个分支节点后再创建。`,
    )
    if (after.id !== this.before.id) {
      return {
        changed: false,
        canvasSwitched: true,
        changes: [],
        externallyModified: false,
        replayed: this.replayed,
        hasWriteFailure: this.writeFailed,
        hasUnverifiedWrite: this.unverified,
        mindmapOverflowNotices,
      }
    }
    const live = new Set(
      [...this.ids].filter((id) => this.committed.get(id) === after.elements[id]),
    )
    const changes = differences(this.before, after, live)
    return {
      changed: changes.length > 0,
      canvasSwitched: false,
      changes,
      externallyModified: live.size < this.ids.size,
      replayed: this.replayed,
      hasWriteFailure: this.writeFailed,
      hasUnverifiedWrite: this.unverified,
      mindmapOverflowNotices,
    }
  }

  /**
   * 正常完成结算：永远完整保留模型回复原文（text），不以正则覆盖正文；
   * 仅在存在结构化导图超限提示且模型回复未提及时返回独立 appendix。
   */
  finish(reply: string): EditReceiptFinishResult {
    this.pending = false
    const summary = this.summarize()
    const notices = summary.mindmapOverflowNotices.filter(
      () => !reply.includes(String(MAX_MINDMAP_TOTAL_NODES)),
    )
    const appendix = notices.length > 0 ? notices.join('\n') : undefined
    return {
      text: reply,
      summary,
      ...(appendix !== undefined ? { appendix } : {}),
    }
  }

  /**
   * 中断/异常终止结算：仅当本轮已发生真实落盘改动或结构化导图超限时输出事实摘要，
   * 零改动时不凭空注入「本轮未改变画布。」。
   */
  settle(): string | undefined {
    if (!this.pending) return undefined
    this.pending = false
    const summary = this.summarize()
    if (summary.canvasSwitched) return '画布已切换，未核实本轮改动。'
    const sections: string[] = []
    if (summary.changes.length > 0) {
      sections.push(
        '本轮实际改动\n' +
          summary.changes
            .slice(0, 16)
            .map((c) => '• ' + c)
            .join('\n') +
          (summary.changes.length > 16
            ? '\n另有 ' + (summary.changes.length - 16) + ' 项，详见执行记录。'
            : ''),
      )
    } else if (summary.externallyModified) {
      sections.push('本轮已提交的对象随后被其他操作改写，请以当前画布为准。')
    }
    if (summary.mindmapOverflowNotices.length > 0) {
      sections.push(...summary.mindmapOverflowNotices)
    }
    return sections.length > 0 ? sections.join('\n') : undefined
  }
}
