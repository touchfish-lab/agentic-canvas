/** reflow_scene:按已持久化的 SceneSpec 重新布局整个场景,一条事务替换子元素。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { AttributedTransaction, CanvasOperation } from '../transaction'
import { createHlc } from '../../shared/transaction'
import { createId } from '../../shared/id'
import type { CanvasElement, ConnectorElement, SceneElement } from '../../shared/element'
import { attachSceneId, buildSceneElement, layoutScene } from '../../canvas/layout/scene'
import { validateSceneLayout, validateSceneSpec } from '../../canvas/layout/validate'
import type { SceneSpec, SequenceSpec } from '../../canvas/layout/types'
import { layoutSequence, sequenceRowHeight } from '../../canvas/layout/sequence'
import { sceneChildrenBox } from '../../canvas/renderer/sceneFrame'
import { sceneConflict, sequenceMessages } from './create-scene'

export const reflowSceneTool: ToolDefinition = {
  name: 'reflow_scene',
  description:
    '按场景元素里持久化的 SceneSpec 重新布局整个场景,也可通过可选 spec 原子更新内容;' +
    '用于改标题/事件/行列/分支后重新排版；在时序图上用 appendMessages 单独追加新消息，保留旧步骤和角色列。' +
    '只接受已存在的 sceneId(上下文 elementIndex 中 type=scene 的元素),不会触碰不属于该场景的元素。',
  inputSchema: {
    type: 'object',
    properties: {
      sceneId: { type: 'string', description: '要重排的 scene 元素 ID' },
      spec: { type: 'object', description: '可选的完整 SceneSpec;传入时先更新再重排' },
      appendMessages: sequenceMessages,
    },
    required: ['sceneId'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, path: string, message: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: reflowSceneTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path,
  }
}

interface ScenePlan {
  readonly spec: SceneSpec
  readonly oldChildren: readonly CanvasElement[]
  readonly children: readonly CanvasElement[]
  readonly sceneElement: SceneElement
  readonly updates?: readonly { id: string; type: string; data: Record<string, unknown> }[]
}

/** 仅追加末尾步骤。沿用旧角色、消息和生命线 ID，避免外部引用随整场重排被级联删除。 */
function appendSequence(
  call: ToolCall,
  scene: SceneElement,
  document: Readonly<Record<string, CanvasElement>>,
): ScenePlan | ToolExecutionFailure {
  const extra = call.input.appendMessages
  if (call.input.spec !== undefined || !Array.isArray(extra) || !extra.length)
    return invalid(call, '/appendMessages', '请只提供新增的时序消息，并省略 spec')
  if (scene.template !== 'sequence' || !Array.isArray(scene.spec.messages))
    return invalid(call, '/sceneId', '只有 sequence 时序场景可以追加消息')
  const checked = validateSceneSpec({ ...scene.spec, messages: [...scene.spec.messages, ...extra] })
  if (!checked.ok) return invalid(call, checked.issue.path, checked.issue.message)
  const { spec } = checked
  if (spec.template !== 'sequence') return invalid(call, '/sceneId', '时序场景内容无效')
  const pitch = scene.size.width / spec.participants.length
  const layout = layoutSequence(spec, pitch)
  const tooWide = layout.rowPitches.findIndex(
    (needed, index) => index >= spec.messages.length - extra.length && needed > pitch,
  )
  if (tooWide >= 0) {
    const step = spec.messages[tooWide]
    const span = Math.abs(spec.participants.indexOf(step.from) - spec.participants.indexOf(step.to))
    const limit = Math.floor((pitch * span - 48 - 32) / 14)
    return invalid(
      call,
      '/appendMessages/' + (tooWide - scene.spec.messages.length) + '/text',
      '第 ' +
        (tooWide + 1) +
        ' 步超过原列间距，请缩短至约 ' +
        limit +
        ' 个汉字，省略序号并用 appendMessages 重试整批新增消息',
    )
  }
  const valid = validateSceneLayout(layout)
  if (!valid.ok) return invalid(call, valid.issue.path, valid.issue.message)
  const bounds = buildSceneElement(spec, scene.id, layout.elements)
  const all = Object.values(document)
  const lines = all
    .filter(
      (el): el is ConnectorElement =>
        el.sceneId === scene.id && el.type === 'connector' && el.fromAnchor === 'bottom',
    )
    .sort((a, b) => a.position.x - b.position.x)
  if (lines.length !== layout.lanes.length)
    return invalid(call, '/sceneId', '生命线不完整，请先重排时序图')
  // 整框平移后按现有生命线恢复偏移，原句柄可能仍保留创建时坐标。
  const dx = lines[0].position.x - layout.lanes[0].line.position.x
  const dy = lines[0].position.y - layout.lanes[0].line.position.y
  const shifted = (el: CanvasElement) => ({ x: el.position.x + dx, y: el.position.y + dy })
  const sceneElement = { ...bounds, position: shifted(bounds) }
  const projected = { ...document, [scene.id]: sceneElement }
  const updates = []
  const height = extra.length * sequenceRowHeight
  // 非整数缩放后整框拖动会产生亚像素偏移。
  const aligned = (actual: CanvasElement, expected: CanvasElement, advance = 0) => {
    const { x, y } = shifted(expected)
    return (
      Math.abs(actual.position.x - x) < 0.01 &&
      Math.abs(actual.position.y + advance - y) < 0.01 &&
      actual.size.width === expected.size.width &&
      actual.size.height === expected.size.height
    )
  }
  for (const [index, { head, tail, line }] of layout.lanes.entries()) {
    const previous = lines[index]
    const role = document[previous.fromId]
    const end = document[previous.toId]
    if (
      role?.type !== 'shape' ||
      role.text !== head.text ||
      role.sceneId !== scene.id ||
      end?.sceneId !== scene.id ||
      !aligned(role, head) ||
      !aligned(end, tail, height)
    )
      return invalid(call, '/sceneId', '角色列或生命线已变动，请先重排时序图')
    const position = shifted(tail)
    projected[end.id] = { ...end, position }
    projected[previous.id] = { ...previous, size: line.size }
    updates.push(
      { id: end.id, type: end.type, data: { position } },
      { id: previous.id, type: previous.type, data: { size: line.size } },
    )
  }
  const children = layout.rows
    .slice(-extra.length)
    .flat()
    .map((el) => ({ ...el, sceneId: scene.id, position: shifted(el) }))
  for (const el of children) projected[el.id] = el
  const collision = sceneConflict(sceneElement, projected)
  if (collision)
    return invalid(
      call,
      '/appendMessages',
      '追加后的时序图与已有元素重叠，请先移开冲突元素 ' + collision.id,
    )
  return { spec, sceneElement, children, oldChildren: [], updates }
}

/** 通过角色名和消息编号识别原端点。外部连线引用端点 ID，删除再创建会触发级联删除。 */
function sequenceEndpoints(elements: readonly CanvasElement[], spec: SequenceSpec) {
  const byId = new Map(elements.map((el) => [el.id, el]))
  const endpoints = new Map<string, string>()
  for (const el of elements) {
    if (el.type === 'text') endpoints.set('title', el.id)
    if (el.type !== 'connector') continue
    const from = byId.get(el.fromId)
    const to = byId.get(el.toId)
    if (from?.type !== 'shape' || to?.type !== 'shape') continue
    if (el.fromAnchor === 'bottom') {
      endpoints.set('head:' + from.text, from.id)
      endpoints.set('tail:' + from.text, to.id)
    } else {
      const number = Number(el.text?.match(/^(\d+)\. /)?.[1])
      const message = spec.messages[number - 1]
      if (!message) continue
      // 仅按编号匹配会在插入或换序后把用户的外部连线接到其他角色上。
      const key = JSON.stringify([number, message.from, message.to])
      endpoints.set('from:' + key, from.id)
      endpoints.set('to:' + key, to.id)
    }
  }
  return endpoints
}

/** 同一模板内仅复用前后均唯一的具名端点，重名或删除时由外部引用检查拒绝整笔操作。 */
function uniqueEndpoints(elements: readonly CanvasElement[]) {
  const ids = new Map<string, string | null>()
  for (const el of elements) {
    if (el.type === 'scene' || el.type === 'connector') continue
    const name = el.type === 'image' ? el.src : el.text
    if (!name.trim()) continue
    const key = JSON.stringify([el.type, el.type === 'shape' ? el.shapeKind : null, name])
    ids.set(key, ids.has(key) ? null : el.id)
  }
  return ids
}

function reflowAtCurrentPosition(
  call: ToolCall,
  scene: SceneElement,
  document: Readonly<Record<string, CanvasElement>>,
  plan: ScenePlan,
): ScenePlan | ToolExecutionFailure {
  const { position } = sceneChildrenBox(document, scene.id)
  const dx = position.x - plan.sceneElement.position.x
  const dy = position.y - plan.sceneElement.position.y
  const retained = new Map<string, string>()
  const original = validateSceneSpec(scene.spec)
  if (original.ok && original.spec.template === 'sequence' && plan.spec.template === 'sequence') {
    const previous = sequenceEndpoints(plan.oldChildren, original.spec)
    for (const [key, id] of sequenceEndpoints(plan.children, plan.spec)) {
      const oldId = previous.get(key)
      if (oldId) retained.set(id, oldId)
    }
  } else if (original.ok && original.spec.template === plan.spec.template) {
    const referenced = new Set<string>()
    for (const el of Object.values(document)) {
      if (el.type === 'connector' && el.sceneId !== scene.id) {
        referenced.add(el.fromId)
        referenced.add(el.toId)
      }
    }
    const previous = uniqueEndpoints(plan.oldChildren)
    for (const [key, id] of uniqueEndpoints(plan.children)) {
      const oldId = previous.get(key)
      if (id && oldId && referenced.has(oldId)) retained.set(id, oldId)
    }
  }
  const translated = plan.children.map((el) => ({
    ...el,
    position: { x: el.position.x + dx, y: el.position.y + dy },
  }))
  const sceneElement = buildSceneElement(plan.spec, scene.id, translated)
  const retainedIds = new Set(retained.values())
  const oldChildren = plan.oldChildren.filter((el) => !retainedIds.has(el.id))
  const removedIds = new Set(oldChildren.map((el) => el.id))
  for (const el of Object.values(document)) {
    if (el.id === scene.id || el.sceneId === scene.id) continue
    if (el.type === 'connector') {
      if (removedIds.has(el.fromId) || removedIds.has(el.toId))
        return invalid(call, '/sceneId', '重排会移除外部连线的端点，请先调整连线 ' + el.id)
    }
  }
  // 用事务落地后的快照路由，避免旧节点和旧端点位置参与避障。
  const projected = { ...document, [scene.id]: sceneElement }
  for (const id of removedIds) delete projected[id]
  const children: CanvasElement[] = []
  const updates = []
  for (const el of translated) {
    const id = retained.get(el.id)
    if (el.type === 'connector') {
      children.push({
        ...el,
        fromId: retained.get(el.fromId) ?? el.fromId,
        toId: retained.get(el.toId) ?? el.toId,
      })
    } else if (id && el.type !== 'scene') {
      const { position, size, style } = el
      const content = el.type === 'image' ? { alt: el.alt } : { text: el.text }
      updates.push({ id, type: el.type, data: { position, size, style, ...content } })
      projected[id] = { ...el, id }
    } else {
      children.push(el)
    }
  }
  for (const el of children) projected[el.id] = el
  const conflict = sceneConflict(sceneElement, projected)
  if (conflict)
    return invalid(call, '/sceneId', '重排后的场景与已有元素重叠，请先移开冲突元素 ' + conflict.id)
  return { spec: plan.spec, sceneElement, children, updates, oldChildren }
}

function plan(
  call: ToolCall,
  sceneId: string,
  document: Readonly<Record<string, CanvasElement>>,
): ScenePlan | ToolExecutionFailure {
  const scene = document[sceneId]
  if (scene === undefined || scene.type !== 'scene') {
    return invalid(call, '/sceneId', `sceneId '${sceneId}' 不存在或不是场景元素`)
  }
  // 拖出节点或手动重新接线后，连线可能仍带旧 sceneId。先按实际端点还原归属，
  // 保证端点复用、路径避障和最终事务看到的是同一组外部连线。
  const unbound = Object.values(document).filter(
    (el) =>
      el.type === 'connector' &&
      el.sceneId === sceneId &&
      (document[el.fromId]?.sceneId !== sceneId || document[el.toId]?.sceneId !== sceneId),
  )
  if (!unbound.length) return planScene(call, scene, document)
  const projected = { ...document }
  for (const edge of unbound) projected[edge.id] = { ...edge, sceneId: undefined }
  const result = planScene(call, scene, projected)
  if ('ok' in result) return result
  return {
    ...result,
    updates: [
      ...(result.updates ?? []),
      ...unbound.map((edge) => ({ id: edge.id, type: edge.type, data: { sceneId: '' } })),
    ],
  }
}

function planScene(
  call: ToolCall,
  scene: SceneElement,
  document: Readonly<Record<string, CanvasElement>>,
): ScenePlan | ToolExecutionFailure {
  if (call.input.appendMessages !== undefined) return appendSequence(call, scene, document)
  const parsed = validateSceneSpec(call.input.spec ?? scene.spec)
  if (!parsed.ok) return invalid(call, parsed.issue.path, parsed.issue.message)
  if (parsed.spec.template === 'product-poster' || parsed.spec.template === 'editorial-poster') {
    return invalid(
      call,
      '/spec/template',
      '海报场景模板已下线，请改用 mindmap / product-mindmap / timeline / comparison-table',
    )
  }
  const layout = layoutScene(parsed.spec)
  const layoutValidation = validateSceneLayout(layout)
  if (!layoutValidation.ok) {
    return invalid(call, '/spec', layoutValidation.issue.message)
  }
  const children = attachSceneId(layout.elements, scene.id)
  const sceneElement = buildSceneElement(parsed.spec, scene.id, children)
  const oldChildren = Object.values(document).filter(
    (element) => element.sceneId === scene.id && element.type !== 'scene',
  )
  return reflowAtCurrentPosition(call, scene, document, {
    spec: parsed.spec,
    sceneElement,
    children,
    oldChildren,
  })
}

function transactionFor(ctx: ToolExecutionContext, result: ScenePlan): AttributedTransaction {
  const deletes: CanvasOperation[] = [
    ...result.oldChildren.filter((element) => element.type === 'connector'),
    ...result.oldChildren.filter((element) => element.type !== 'connector'),
  ].map((element) => ({ kind: 'delete', elementId: element.id }))
  const creates: CanvasOperation[] = result.children.map((element) => ({ kind: 'create', element }))
  const updates: CanvasOperation[] = (result.updates ?? []).map(({ id, data }) => ({
    kind: 'update',
    elementId: id,
    patch: data,
  }))
  const update: CanvasOperation = {
    kind: 'update',
    elementId: result.sceneElement.id,
    patch: {
      template: result.sceneElement.template,
      spec: result.spec as unknown as Readonly<Record<string, unknown>>,
      title: result.spec.title,
      position: result.sceneElement.position,
      size: result.sceneElement.size,
    },
  }
  return {
    id: createId('txn'),
    origin: 'agent',
    actorId: ctx.actorId,
    episode: ctx.episode,
    hlc: createHlc(),
    operations: [...deletes, ...creates, ...updates, update],
  }
}

export const reflowSceneHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const sceneId = typeof call.input.sceneId === 'string' ? call.input.sceneId.trim() : ''
    if (sceneId === '') return invalid(call, '/sceneId', 'sceneId 必须是非空字符串')
    const result = plan(call, sceneId, ctx.store.getDocument().elements)
    if ('ok' in result) return result
    const transaction = transactionFor(ctx, result)
    ctx.store.apply(transaction)
    return {
      ok: true,
      toolName: reflowSceneTool.name,
      callId: call.callId,
      affectedIds: [
        ...result.children.map((element) => element.id),
        ...(result.updates ?? []).map((e) => e.id),
        result.sceneElement.id,
      ],
      transaction,
      summary:
        call.input.appendMessages !== undefined
          ? '已在「' + result.spec.title + '」末尾追加时序消息'
          : '已按场景模板重排「' + result.spec.title + '」',
    }
  },

  async dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult> {
    const sceneId = typeof call.input.sceneId === 'string' ? call.input.sceneId.trim() : ''
    if (sceneId === '')
      return { kind: 'error', error: invalid(call, '/sceneId', 'sceneId 必须是非空字符串') }
    const result = plan(call, sceneId, ctx.store.getDocument().elements)
    if ('ok' in result) return { kind: 'error', error: result }
    return {
      kind: 'plan',
      plan: {
        toolName: reflowSceneTool.name,
        callId: call.callId,
        creates: result.children.map((element) => ({
          id: element.id,
          type: element.type,
          data: { ...element },
        })),
        updates: [
          ...(result.updates ?? []),
          { id: result.sceneElement.id, type: 'scene', data: { ...result.sceneElement } },
        ],
        deletes: result.oldChildren.map((element) => ({ id: element.id, type: element.type })),
      },
    }
  },
}
