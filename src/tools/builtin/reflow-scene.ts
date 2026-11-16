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
import { computeBoundingBox } from '../../shared/geometry'
import type { CanvasElement, SceneElement } from '../../shared/element'
import { attachSceneId, buildSceneElement, layoutScene } from '../../canvas/layout/scene'
import { validateSceneSpec } from '../../canvas/layout/validate'
import type { EditorialPosterSpec, SceneSpec } from '../../canvas/layout/types'
import { mergeInferredArtDirection } from '../../canvas/layout/inferStyle'

export const reflowSceneTool: ToolDefinition = {
  name: 'reflow_scene',
  description:
    '按场景元素里持久化的 SceneSpec 重新布局整个场景,也可通过可选 spec 原子更新内容;' +
    '用于改标题/事件/行列/分支后重新排版;' +
    '只接受已存在的 sceneId(上下文 elementIndex 中 type=scene 的元素),不会触碰不属于该场景的元素。',
  inputSchema: {
    type: 'object',
    properties: {
      sceneId: { type: 'string', description: '要重排的 scene 元素 ID' },
      spec: { type: 'object', description: '可选的完整 SceneSpec;传入时先更新再重排' },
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

function boxesOverlap(a: CanvasElement, b: CanvasElement): boolean {
  const boxA = computeBoundingBox(a.position, a.size)
  const boxB = computeBoundingBox(b.position, b.size)
  return (
    boxA.x < boxB.x + boxB.width &&
    boxA.x + boxA.width > boxB.x &&
    boxA.y < boxB.y + boxB.height &&
    boxA.y + boxA.height > boxB.y
  )
}

function plan(
  call: ToolCall,
  sceneId: string,
  document: Readonly<Record<string, CanvasElement>>,
):
  | {
      readonly scene: SceneElement
      readonly spec: SceneSpec
      readonly oldChildren: readonly CanvasElement[]
      readonly children: readonly CanvasElement[]
      readonly sceneElement: SceneElement
    }
  | ToolExecutionFailure {
  const scene = document[sceneId]
  if (scene === undefined || scene.type !== 'scene') {
    return invalid(call, '/sceneId', `sceneId '${sceneId}' 不存在或不是场景元素`)
  }
  const parsed = validateSceneSpec(call.input.spec ?? scene.spec)
  if (!parsed.ok) return invalid(call, parsed.issue.path, parsed.issue.message)
  if (parsed.spec.template === 'product-poster' && parsed.spec.image === undefined) {
    return invalid(
      call,
      '/spec/image',
      '产品海报需要真实产品图;请改用 editorial-poster 或先补充图片',
    )
  }
  const inheritedArtDirection =
    parsed.spec.template === 'editorial-poster' && parsed.spec.artDirection === undefined
      ? (scene.spec as unknown as EditorialPosterSpec).artDirection
      : undefined
  const effectiveSpec =
    parsed.spec.template === 'editorial-poster'
      ? {
          ...parsed.spec,
          artDirection: mergeInferredArtDirection({
            ...parsed.spec,
            ...(inheritedArtDirection === undefined ? {} : { artDirection: inheritedArtDirection }),
          }),
        }
      : parsed.spec
  const layout = layoutScene(effectiveSpec)
  const children = attachSceneId(layout.elements, scene.id)
  const sceneElement = buildSceneElement(effectiveSpec, scene.id, children)
  const oldChildren = Object.values(document).filter(
    (element) => element.sceneId === sceneId && element.type !== 'scene',
  )
  const unrelated = Object.values(document).filter(
    (element) => element.id !== sceneId && element.sceneId !== sceneId && element.type !== 'scene',
  )
  for (const child of children) {
    for (const other of unrelated) {
      if (boxesOverlap(child, other)) {
        return invalid(
          call,
          '/sceneId',
          `重排后的场景与现有元素 '${other.id}' 重叠;请先移动或删除冲突元素`,
        )
      }
    }
  }
  return { scene, spec: effectiveSpec, oldChildren, children, sceneElement }
}

function transactionFor(
  ctx: ToolExecutionContext,
  result: {
    readonly spec: SceneSpec
    readonly oldChildren: readonly CanvasElement[]
    readonly children: readonly CanvasElement[]
    readonly sceneElement: SceneElement
  },
): AttributedTransaction {
  const deletes: CanvasOperation[] = [
    ...result.oldChildren.filter((element) => element.type === 'connector'),
    ...result.oldChildren.filter((element) => element.type !== 'connector'),
  ].map((element) => ({ kind: 'delete', elementId: element.id }))
  const creates: CanvasOperation[] = result.children.map((element) => ({ kind: 'create', element }))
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
    operations: [...deletes, ...creates, update],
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
      affectedIds: [...result.children.map((element) => element.id), result.sceneElement.id],
      transaction,
      summary: `已按场景模板重排「${result.scene.title}」`,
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
        updates: [{ id: result.sceneElement.id, type: 'scene', data: { ...result.sceneElement } }],
        deletes: result.oldChildren.map((element) => ({ id: element.id, type: element.type })),
      },
    }
  },
}
