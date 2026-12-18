import type { CanvasDocument, CanvasElement } from '../../shared/element'
import type { ToolExecutionResult } from '../../shared/tool-protocol'
import type { AttributedTransaction } from '../../shared/transaction'
import { instructionWithoutReference } from '../referenceAttachment'

import { contentGaps, differences } from './receipt-facts'
import {
  claimsEdit,
  classifyRequest,
  isClarification,
  type ReceiptIntent,
} from './receipt-language'

function matchesCount(s: string, doc: CanvasDocument) {
  const count = s.trim().match(/^画布(?:目前|上)?(?:共)?有\s*(\d+)\s*个元素[。.]?$/u)
  return !!count && Number(count[1]) === Object.keys(doc.elements).length
}

export class EditReceipt {
  private intent: ReceiptIntent
  private unverified = false
  private retry: 'available' | 'sent' | 'revoked' = 'available'
  private pending = false

  // 工具混排只允许可复算的完整计数。一般进度由应用自己生成，不转述模型正文。
  progress(text: string) {
    const doc = this.read()
    return text
      .split(/(?<=[。！？?])|(?<=\n)/u)
      .filter((s) => matchesCount(s, doc))
      .join('')
  }

  steer(text: string) {
    this.retry = 'revoked'
    const next = classifyRequest(instructionWithoutReference(text))
    // 既有修改仍须结算。撤回是本轮的终止约束，普通补充说明不能重新授权。
    if (next === 'query' || next === 'hold') this.intent = 'hold'
    else if (this.intent !== 'hold' && (next === 'command' || next === 'edit')) this.intent = 'edit'
  }

  get allowsWrite() {
    return this.intent !== 'hold' && this.intent !== 'query'
  }

  settle() {
    if (!this.pending) return
    this.retry = 'revoked'
    return this.finish('').text
  }

  private readonly ids = new Set<string>()
  private failed = false
  private writeFailed = false
  private replayed = false
  private readonly committed = new Map<string, CanvasElement | undefined>()
  private readonly input: string
  private readonly before: CanvasDocument
  constructor(
    input: string,
    private readonly read: () => CanvasDocument,
    private readonly episode?: string,
  ) {
    this.input = instructionWithoutReference(input)
    this.before = read()
    this.intent = classifyRequest(this.input)
  }
  get verify() {
    return (
      this.intent !== 'query' ||
      this.unverified ||
      this.writeFailed ||
      this.committed.size > 0 ||
      this.replayed
    )
  }
  private readonly observed = new Map<AttributedTransaction, ReadonlySet<string>>()

  // 由真实 store 的提交点同步调用，先于工具结果中间件及随后的人工改写。
  captureCommit(tx: AttributedTransaction, affectedIds: readonly string[]) {
    if (
      !tx.id ||
      tx.origin !== 'agent' ||
      tx.reverts ||
      !tx.operations.length ||
      (this.episode && tx.episode !== this.episode)
    )
      return
    this.pending = true
    this.observed.set(tx, new Set(affectedIds))
    const current = this.read()
    for (const id of affectedIds) {
      this.committed.set(id, current.elements[id])
    }
  }

  record(result: ToolExecutionResult) {
    if (!result.ok) {
      this.failed = true
      if (/^(?:create|update|delete|connect|arrange|reflow|move)_/u.test(result.toolName))
        this.writeFailed = true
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
    const actual = tx && this.observed.get(tx)
    if (!actual) {
      if (tx || /^(?:create|update|delete|connect|arrange|reflow|move)_/u.test(result.toolName))
        this.unverified = true
      return
    }
    // 工具只决定展示顺序，例如重建场景时优先列新卡。集合及对象版本均以 store 为准。
    for (const id of result.affectedIds) if (actual.has(id)) this.ids.add(id)
    for (const id of actual) this.ids.add(id)
  }
  finish(reply: string) {
    this.pending = false
    // 提交后工具或插件仍可能失败。既不能漏掉已经落库的操作，也不能假定整个请求成功。
    for (const id of this.committed.keys()) this.ids.add(id)
    if (
      !this.verify ||
      (this.intent === 'conversation' &&
        !this.ids.size &&
        !this.writeFailed &&
        !this.unverified &&
        !this.replayed &&
        !claimsEdit(reply))
    )
      return { text: reply }
    const after = this.read()
    if (after.id !== this.before.id) return { text: '画布已切换，未核实本轮改动。' }
    // 外部改写、撤回后不再归功于本轮。稳定快照可以核对内容，但不作为本轮变更。
    const live = new Set(
      [...this.ids].filter((id) => this.committed.get(id) === after.elements[id]),
    )
    const changes = differences(this.before, after, live)
    const unchanged =
      !this.ids.size &&
      !this.replayed &&
      !this.unverified &&
      !this.failed &&
      this.intent !== 'conversation' &&
      after.elements === this.before.elements
    const scope = unchanged ? new Set(Object.keys(after.elements)) : live
    const { missing: gaps, unknown } =
      changes.length || (unchanged && scope.size > 0)
        ? contentGaps(this.input, after, this.before, scope)
        : { missing: [], unknown: [] }
    if (live.size < this.ids.size) gaps.push('部分对象随后发生变化')
    if (this.ids.size && !changes.length) gaps.push('没有保留可核实的净改动')
    const parts = reply.split(/(?<=[。！？?，,])|\n/u).map((s) => s.trim())
    const detail = parts.find(isClarification)
    const answer = /有几|有多少/u.test(this.input)
      ? parts.find((s) => matchesCount(s, after))
      : undefined
    // 旧文档缺口只作提示，不能成为重试时新增的编辑目标。
    const existingGaps = unchanged ? gaps.splice(0) : []
    if (!changes.length && !this.replayed) gaps.push('尚未在画布上落实修改')
    if (this.unverified) gaps.push('缺少本轮有效写入凭据')
    if (this.failed) gaps.push('有工具未成功，详见执行记录')
    let repair: string | undefined
    if (
      this.retry === 'available' &&
      this.allowsWrite &&
      !this.failed &&
      !this.unverified &&
      !this.replayed &&
      !detail &&
      live.size === this.ids.size &&
      !unknown.length &&
      gaps.length &&
      ((this.intent === 'command' && unchanged) || changes.length > 0)
    ) {
      this.retry = 'sent'
      this.pending = true
      repair =
        '请对照当前画布和用户原指令，只在原有授权范围内用画布工具补齐缺项，保留已完成的修改。若信息不足，只明确询问缺少的具体信息。核查项包括' +
        (unchanged
          ? '尚未在画布上落实修改'
          : '已写入内容与原要求不完全一致，请核对相关对象、数值与连接')
    }
    gaps.push(...unknown, ...existingGaps.map((g) => '现有画布待核实：' + g))
    const clarification = detail ? '\n' + detail : ''
    const summary = changes.length
      ? '本轮实际改动\n' +
        changes
          .slice(0, 16)
          .map((c) => '• ' + c)
          .join('\n') +
        (changes.length > 16 ? '\n另有 ' + (changes.length - 16) + ' 项，详见执行记录。' : '')
      : '本轮未改变画布。'
    return {
      repair,
      text:
        (this.replayed ? '已复用上轮提交结果。' : '') +
        (answer ? answer + '\n' : '') +
        summary +
        (gaps.length
          ? '\n未完成或未核实的项目包括' +
            gaps.slice(0, 16).join('、') +
            '。' +
            (gaps.length > 16 ? '另有 ' + (gaps.length - 16) + ' 项待核实。' : '')
          : '') +
        clarification,
    }
  }
}
