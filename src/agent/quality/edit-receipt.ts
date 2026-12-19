import { MAX_MINDMAP_TOTAL_NODES, validateSceneSpec } from '../../canvas/layout/validate'
import type { CanvasDocument, CanvasElement } from '../../shared/element'
import type { ToolExecutionResult } from '../../shared/tool-protocol'
import type { AttributedTransaction } from '../../shared/transaction'
import { instructionWithoutReference } from '../referenceAttachment'

import { contentGaps, differences, sceneChanged, sceneLabel } from './receipt-facts'
import {
  claimsEdit,
  planRequest,
  isClarification,
  independentQuestion,
  type ReceiptIntent,
} from './receipt-language'

function matchesCount(s: string, doc: CanvasDocument) {
  const count = s.trim().match(/^画布(?:目前|上)?(?:共)?有\s*(\d+)\s*个元素[。.]?$/u)
  return !!count && Number(count[1]) === Object.keys(doc.elements).length
}

export class EditReceipt {
  private intent: ReceiptIntent
  private reflowForbidden = false
  private editsConfig = false
  private readonly independentTargets = new Set<string>()
  private readonly protectedSubjects = new Set<string>()
  private parseRequest(input: string) {
    const plan = planRequest(input)
    // 追加配置编辑不撤销已有的独立目标，明确要求“只改配置”才收窄范围。
    // 已禁止重排且只允许配置写入时，后续补充也不能解除限制。
    if (plan.restrictToConfig) this.independentTargets.clear()
    else if (!(this.reflowForbidden && this.editsConfig && !this.independentTargets.size))
      for (const target of plan.independentTargets) this.independentTargets.add(target)
    this.editsConfig ||= plan.editsConfig
    this.reflowForbidden ||= plan.forbidReflow
    for (const subject of plan.protectedSubjects) this.protectedSubjects.add(subject)
    return plan
  }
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
    const { intent: next, onlyReflowBan } = this.parseRequest(instructionWithoutReference(text))
    // 单独撤回重排不撤回先前授权的配置写入。
    if (onlyReflowBan) return
    // 既有修改仍须结算。撤回是本轮的终止约束，普通补充说明不能重新授权。
    if (next === 'query' || next === 'guidance' || next === 'hold') this.intent = 'hold'
    else if (this.allowsWrite && next === 'append') this.intent = 'append'
    else if (
      this.allowsWrite &&
      this.intent !== 'append' &&
      (next === 'command' || next === 'edit' || next === 'revision')
    )
      this.intent = 'edit'
  }

  get allowsWrite() {
    return this.intent !== 'hold' && this.intent !== 'query' && this.intent !== 'guidance'
  }

  get allowsReflow() {
    return !this.reflowForbidden
  }

  // 两个入口在提交时再核对一次，覆盖工具分派后收到的纠偏。手动编辑有独立的 episode。
  private allowsSceneOperations(tx: AttributedTransaction) {
    if (this.allowsReflow || tx.origin !== 'agent' || (this.episode && tx.episode !== this.episode))
      return true
    const { elements } = this.read()
    return tx.operations.every((op) => {
      // 只改配置时逐项核对，避免混入子节点更新，或在同一事务中删除再重建。
      if (this.editsConfig) {
        if (op.kind !== 'update') return false
        const element = elements[op.elementId]
        if (element?.type === 'scene')
          return Object.keys(op.patch).every((key) => key === 'spec' || key === 'title')
        // 从原卡识别独立目标，不能通过改写后的文字把场景子卡或无关卡片伪装成预算。
        if (element?.sceneId || (element?.type !== 'text' && element?.type !== 'shape'))
          return false
        if (!('text' in op.patch) || Object.keys(op.patch).some((key) => key !== 'text'))
          return false
        const label = element.text.trim().split(/[\s:：￥¥\d]/u)[0]!
        return this.independentTargets.has(label)
      }
      // 单独禁止重排仍允许原位改文案，禁止把布局变化拆成多个子节点操作。
      if (op.kind === 'create')
        return typeof op.element.sceneId !== 'string' || !elements[op.element.sceneId]
      const element = elements[op.elementId]
      if (!element?.sceneId && element?.type !== 'scene') return true
      return op.kind === 'update' && !('template' in op.patch || 'position' in op.patch)
    })
  }

  // 整笔事务通过后才交给 store。不能混入受保护对象，或把新图接到原图上。
  canApply(tx: AttributedTransaction) {
    if (!this.allowsWrite || !this.allowsSceneOperations(tx)) return false
    if (this.intent !== 'append' && !this.protectedSubjects.size) return true
    const current = this.read()
    const existing = (id: unknown) =>
      typeof id === 'string' &&
      (Object.hasOwn(this.before.elements, id) ||
        (Object.hasOwn(current.elements, id) && !this.committed.has(id)))
    const protectedObject = (id: unknown, text: unknown) => {
      for (const subject of this.protectedSubjects) {
        if (id === subject || (typeof text === 'string' && text.split('\n')[0]!.includes(subject)))
          return true
      }
      return false
    }
    return tx.operations.every((op) => {
      if (op.kind !== 'create') {
        const original = current.elements[op.elementId]
        return (
          this.intent !== 'append' &&
          !protectedObject(op.elementId, original && 'text' in original ? original.text : undefined)
        )
      }
      const element = op.element
      if (protectedObject(element.id, 'text' in element ? element.text : undefined)) return false
      return (
        this.intent !== 'append' ||
        (!existing(element.id) &&
          (element.type !== 'connector' || (!existing(element.fromId) && !existing(element.toId))))
      )
    })
  }

  settle() {
    if (!this.pending) return
    this.retry = 'revoked'
    return this.finish('').text
  }

  // 仅审批删除也会有回执，不能据此推断已补线。只认本轮新建且仍在原画布的连线。
  get hasNewConnector() {
    const after = this.read()
    if (after.id !== this.before.id) return false
    for (const [id, element] of this.committed) {
      if (
        element?.type === 'connector' &&
        !this.before.elements[id] &&
        after.elements[id] === element
      )
        return true
    }
    return false
  }

  // 审批回报也核对提交凭据，包含由 store 级联删除的连线。
  deletedIds(transaction: AttributedTransaction) {
    const affected = this.observed.get(transaction)
    if (!affected) return []
    const after = this.read()
    if (after.id !== this.before.id) return []
    return [...affected].filter(
      (id) => this.committed.get(id) === undefined && !Object.hasOwn(after.elements, id),
    )
  }

  private readonly ids = new Set<string>()
  private failed = false
  private writeFailed = false
  private readonly rejectedMindmaps = new Map<string, { count: number; createdIds: Set<string> }>()
  // 只接受拒绝后由本轮成功创建且仍在画布上的纠正结果。后续撤销不能永久抹掉提示。
  private unresolvedMindmaps(doc: CanvasDocument) {
    // 创建时已按同名登记。后续重排、手动编辑不影响留存判定，归因另按提交版本核验。
    return [...this.rejectedMindmaps].filter(([, { createdIds }]) => {
      for (const id of createdIds) {
        const scene = doc.elements[id]
        if (
          scene?.type === 'scene' &&
          scene.template === 'mindmap' &&
          scene.spec.template === 'mindmap' &&
          validateSceneSpec(scene.spec).ok
        )
          return false
      }
      return true
    })
  }
  get hasRejectedMindmap() {
    return this.rejectedMindmaps.size > 0 && this.unresolvedMindmaps(this.read()).length > 0
  }
  private replayed = false
  private readonly committed = new Map<string, CanvasElement | undefined>()
  private readonly input: string
  private readonly before: CanvasDocument
  private previousElements: CanvasDocument['elements']
  private readonly sceneBases = new Map<string, CanvasDocument['elements']>()
  constructor(
    input: string,
    private readonly read: () => CanvasDocument,
    private readonly episode?: string,
  ) {
    this.input = instructionWithoutReference(input)
    this.before = read()
    this.previousElements = this.before.elements
    this.intent = this.parseRequest(this.input).intent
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
  captureCommit(tx: AttributedTransaction, affectedIds: readonly string[], current = this.read()) {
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
    for (const id of affectedIds) {
      const prior = this.previousElements[id]
      const next = current.elements[id]
      // 每张图从最近一次改规格之前的快照开始核对。同笔重排有效，先前的旧布局不能抵扣。
      if (
        prior?.type === 'scene' &&
        next?.type === 'scene' &&
        JSON.stringify(prior.spec) !== JSON.stringify(next.spec)
      ) {
        const baseline = this.sceneBases.get(id)
        // 连续改规格而一直未重排时，图面仍对应最初的规格。回退到它不需要再次重排。
        if (!baseline || sceneChanged(id, baseline, this.previousElements, this.committed.keys()))
          this.sceneBases.set(id, this.previousElements)
      }
      this.committed.set(id, next)
    }
    this.previousElements = current.elements
  }

  record(result: ToolExecutionResult) {
    if (!result.ok) {
      this.failed = true
      // 只用本地校验器核实的数量，避免把模型回复或工具异常原文放入回执。
      if (
        result.toolName === 'create_scene' &&
        result.code === 'invalid_params' &&
        'mindmapOverflow' in result
      ) {
        const info = result.mindmapOverflow
        if (
          typeof info === 'object' &&
          info &&
          'title' in info &&
          typeof info.title === 'string' &&
          'count' in info &&
          typeof info.count === 'number' &&
          Number.isSafeInteger(info.count) &&
          info.count > MAX_MINDMAP_TOTAL_NODES
        ) {
          this.rejectedMindmaps.set(info.title, { count: info.count, createdIds: new Set() })
          // 没有成功事务时也要结算，避免对话入口丢掉预算提示。
          this.pending = true
        }
      }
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
    // 整理工具在所有对象已经位于目标位置时明确返回空影响列表和零事务。
    if (!tx && result.toolName === 'arrange_elements' && result.affectedIds.length === 0) return
    const actual = tx && this.observed.get(tx)
    if (!actual) {
      if (tx || /^(?:create|update|delete|connect|arrange|reflow|move)_/u.test(result.toolName))
        this.unverified = true
      return
    }
    if (this.rejectedMindmaps.size && result.toolName === 'create_scene' && tx) {
      for (const op of tx.operations) {
        if (op.kind !== 'create' || typeof op.element.id !== 'string' || !actual.has(op.element.id))
          continue
        const scene = this.committed.get(op.element.id)
        if (scene?.type === 'scene' && scene.template === 'mindmap')
          this.rejectedMindmaps.get(scene.title)?.createdIds.add(scene.id)
      }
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
      ((this.intent === 'conversation' || this.intent === 'guidance') &&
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
    const {
      missing: gaps,
      unknown,
      pendingScenes,
      peopleMismatch,
    } = changes.length || (unchanged && scope.size > 0)
      ? contentGaps(this.input, after, this.before, scope, this.sceneBases)
      : { missing: [], unknown: [], pendingScenes: [], peopleMismatch: undefined }
    if (live.size < this.ids.size) gaps.push('部分对象随后发生变化')
    if (this.ids.size && !changes.length) gaps.push('没有保留可核实的净改动')
    // 历史回执会包含带问号的节点标题，不能把改动明细或引号内的标点当成新追问。
    const parts = reply
      .split('\n')
      .filter((line) => !/^\s*• (?:原位修改|删除原件|新增)/u.test(line))
      .flatMap((line) => line.split(/(?<=[。！？?，,])(?![」』”’"])/u))
      .map((s) => s.trim())
    const unresolved = this.unresolvedMindmaps(after)
    const questions = parts.filter(isClarification)
    const detail = unresolved.length
      ? unresolved
          .map(
            ([title, { count }], i) =>
              `思维导图「${sceneLabel(title, '未创建的导图 ' + (i + 1))}」需要 ${count} 个分支节点，最多支持 ${MAX_MINDMAP_TOTAL_NODES} 个分支节点（不含根节点）。是否至少精简 ${count - MAX_MINDMAP_TOTAL_NODES} 个分支节点后再创建？`,
          )
          .join('\n')
      : peopleMismatch
        ? questions.find(independentQuestion)
        : questions[0]
    const asksAboutPeople =
      peopleMismatch &&
      (questions.length ||
        parts.some((part) => /(?:人数|名额|员工|部门|人|增|减|裁|删).*[？?]$/u.test(part)))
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
      !asksAboutPeople &&
      live.size === this.ids.size &&
      !unknown.length &&
      // 禁止重排时，每个仅更新规格的场景只提示一次，不阻断其他授权缺项。
      gaps.length > (this.allowsReflow ? 0 : pendingScenes.length) &&
      ((unchanged &&
        (this.intent === 'command' ||
          this.intent === 'append' ||
          (this.intent === 'revision' && existingGaps.length > 0))) ||
        changes.length > 0)
    ) {
      this.retry = 'sent'
      this.pending = true
      repair =
        '请对照当前画布和用户原指令，只在原有授权范围内用画布工具补齐缺项，保留已完成的修改。若信息不足，只明确询问缺少的具体信息。核查项包括' +
        (unchanged
          ? '尚未在画布上落实修改'
          : '已写入内容与原要求不完全一致，请核对相关对象、数值与连接')
      if (this.allowsReflow && pendingScenes.length)
        repair +=
          '。场景配置尚未反映到图面，请用 reflow_scene 重排这些已有场景：' +
          JSON.stringify(pendingScenes)
    }
    gaps.push(...unknown, ...existingGaps.map((g) => '现有画布待核实：' + g))
    // 明细与总数不一致时，无法凭模型措辞判断该调哪一项或增减多少人。
    const clarification = []
    if (peopleMismatch === 'total') clarification.push('请确认团队人数应以标题还是卡片明细为准？')
    if (peopleMismatch === 'subtotal')
      clarification.push('请确认部门人数应以部门小计还是下属明细为准？')
    if (detail) clarification.push(detail)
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
        clarification.map((question) => '\n' + question).join(''),
    }
  }
}
