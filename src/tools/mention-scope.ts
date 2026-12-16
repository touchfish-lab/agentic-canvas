import { editScope } from '../agent/quality/edit-scope'
import { elementTitle, elementTypeName } from '../canvas/elementDisplayName'
import type { CanvasDocument, CanvasElement } from '../shared/element'
import type {
  PlannedChanges,
  PlannedElement,
  PlannedDeletion,
  ToolExecutionContext,
  ToolExecutionSuccess,
} from '../shared/tool-protocol'
import type { AttributedTransaction } from '../shared/transaction'
import { checkLocalPositions } from './insights/localNotes'
import { expandDeletedIds } from './delete-plan'

/** 本轮用户授权与本轮成功创建的草稿，均由应用维护。 */
export interface MentionScope {
  readonly mentionedIds: ReadonlySet<string>
  readonly draftIds: Set<string>
  readonly noteAnchors: Map<string, string>
  readonly restricted: boolean
}

export type ScopedToolExecutionContext = ToolExecutionContext & {
  readonly mentionScope?: MentionScope
}

export function createMentionScope(prompt: string, mentionedIds: readonly string[]): MentionScope {
  const ids = new Set(mentionedIds.filter((id) => id.trim() !== ''))
  const limited = editScope(prompt) !== 'unrestricted'
  return {
    mentionedIds: ids,
    draftIds: new Set(),
    noteAnchors: new Map(),
    restricted: ids.size > 0 && limited,
  }
}

function nameOf(element: CanvasElement): string {
  return elementTitle(element, 48) || elementTypeName(element)
}

/** 真实提交前把最终事务映射为与试算相同的检查输入。 */
export function planFromTransaction(transaction: AttributedTransaction) {
  const creates: PlannedElement[] = []
  const updates: PlannedElement[] = []
  const deletes: PlannedDeletion[] = []
  for (const op of transaction.operations) {
    if (op.kind === 'create') {
      creates.push({
        id: String(op.element.id),
        type: String(op.element.type),
        data: { ...op.element },
      })
    } else if (op.kind === 'update') {
      updates.push({ id: op.elementId, type: '', data: { ...op.patch } })
    } else {
      deletes.push({ id: op.elementId, type: '' })
    }
  }
  return { creates, updates, deletes }
}

export function checkMentionPlan(
  plan: Pick<PlannedChanges, 'creates' | 'updates' | 'deletes'>,
  doc: CanvasDocument,
  scope: MentionScope,
): string | undefined {
  const allowed = new Set([
    ...scope.mentionedIds,
    ...scope.draftIds,
    ...plan.creates.map((c) => c.id),
  ])
  const touched = new Set(plan.updates.map((update) => update.id))
  const deletes = expandDeletedIds(
    doc.elements,
    plan.deletes.map((item) => item.id),
  )
  for (const id of deletes) touched.add(id)
  for (const item of plan.creates) {
    if (item.type === 'scene' || item.data?.sceneId)
      return '局部编辑无法新建或重排整幅场景，未写入。请只更新提及节点或补充附注。'
    if (item.type === 'connector') {
      touched.add(String(item.data?.fromId))
      touched.add(String(item.data?.toId))
    }
  }
  const blocked = [...touched].filter((id) => !allowed.has(id))
  if (blocked.length) {
    const names = blocked.map((id) => (doc.elements[id] ? nameOf(doc.elements[id]) : id))
    return (
      '局部编辑涉及未提及元素「' +
      names.join('、') +
      '」，整批未写入。请只修改 @ 提及的元素和本轮新增说明。'
    )
  }
  return checkLocalPositions(plan.updates, doc, scope.noteAnchors)
}

/** 用提交前快照保留删除、改名元素的原名，区别本轮草稿和已有节点。 */
export function mentionReceipt(
  result: ToolExecutionSuccess,
  before: CanvasDocument,
  scope: MentionScope,
  appliedIds: ReadonlySet<string>,
) {
  const changed = new Set([...result.affectedIds, ...appliedIds])
  for (const operation of result.transaction?.operations ?? []) {
    if (operation.kind === 'create') scope.draftIds.add(String(operation.element.id))
    else changed.add(operation.elementId)
  }
  const actualNonMentionedIds = [...changed].filter(
    (id) => before.elements[id] && !scope.mentionedIds.has(id) && !scope.draftIds.has(id),
  )
  const actualNonMentionedElements = actualNonMentionedIds.map((id) => ({
    id,
    name: nameOf(before.elements[id]),
  }))
  const output = typeof result.output === 'object' ? result.output : null
  const scopeWarnings = actualNonMentionedIds.length
    ? [
        '实际改动了未提及存量元素，请如实说明：' +
          actualNonMentionedElements.map((item) => item.name).join('、'),
      ]
    : []
  return {
    ...result,
    affectedIds: [...changed],
    output: { scopeWarnings, ...output, actualNonMentionedIds, actualNonMentionedElements },
  }
}
