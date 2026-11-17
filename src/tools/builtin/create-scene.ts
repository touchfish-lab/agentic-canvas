/**
 * create_scene:把结构化 SceneSpec 交给本地布局引擎,一条事务写入。
 *
 * 模型只提供内容;坐标、尺寸、连线由布局引擎决定。
 * 任何 schema/布局校验失败都不写 store,不产生半成品。
 */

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
import type { CanvasElement } from '../../shared/element'
import { attachSceneId, buildSceneElement, layoutScene } from '../../canvas/layout/scene'
import { validateSceneLayout, validateSceneSpec } from '../../canvas/layout/validate'
import type { SceneSpec } from '../../canvas/layout/types'
import { mergeInferredArtDirection } from '../../canvas/layout/inferStyle'

export const createSceneTool: ToolDefinition = {
  name: 'create_scene',
  description:
    '用固定版式创建结构化场景。product-mindmap 适合结构说明;product-poster 适合产品海报/主图/价格/卖点;' +
    'comparison-table 适合多产品横评/参数对比;timeline 适合历史、赛事、人物或产品历程;' +
    'editorial-poster 适合赛事/新闻/人物/大片氛围海报(全幅照片+大字标题)。' +
    '不要自己计算坐标,也不要传 position/size;只提供标题、根节点、分支、参数、价格、图片和结论。' +
    '适合人群/参数必须来自用户提供或可靠上下文,不确定的数值不要编造。' +
    '创建前先看 elementIndex;已有内容请用 update_elements,不要重复创建同一场景。',
  inputSchema: {
    type: 'object',
    properties: {
      template: {
        type: 'string',
        enum: [
          'product-mindmap',
          'product-poster',
          'comparison-table',
          'timeline',
          'editorial-poster',
        ],
        description:
          '场景模板:结构说明 product-mindmap;产品图/价格 product-poster;对比 comparison-table;时间线 timeline;全幅照片海报 editorial-poster',
      },
      title: { type: 'string', description: '标题,不超过 80 字' },
      kicker: { type: 'string', description: 'editorial-poster 的眉题/赛事名,可选' },
      stats: {
        type: 'array',
        description: 'editorial-poster 的 0-4 条底部数据,可选',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            value: { type: 'string' },
          },
          required: ['label', 'value'],
          additionalProperties: false,
        },
      },
      footer: { type: 'string', description: 'editorial-poster 的落款/图源,可选' },
      artDirection: {
        type: 'object',
        description: 'editorial-poster 的视觉方向(由 research_brief 生成或模型给出)',
        properties: {
          accent: { type: 'string', description: '强调色,hex/rgba' },
          background: { type: 'string', description: '背景色,hex/rgba' },
          text: { type: 'string', description: '主文字色,hex/rgba' },
          muted: { type: 'string', description: '次要文字色,hex/rgba' },
          overlay: { type: 'string', description: '照片遮罩色,rgba' },
          typography: {
            type: 'string',
            enum: ['display', 'serif', 'condensed', 'sports', 'cinematic', 'tech'],
          },
          imageTreatment: { type: 'string', enum: ['none', 'noir', 'sepia', 'cinematic'] },
          composition: { type: 'string', enum: ['left', 'center', 'right'] },
          titleFill: { type: 'string', enum: ['solid', 'gold', 'silver'] },
        },
        additionalProperties: false,
      },
      subtitle: { type: 'string', description: '副标题,可选' },
      intro: { type: 'string', description: '一句简介,可选,不超过 240 字' },
      root: { type: 'string', description: '结构树根节点,如「羽毛球拍」' },
      branches: {
        type: 'array',
        description: '结构说明 2-8 个,产品海报 2-4 个分支/卖点',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string', description: '分支名称' },
            detail: { type: 'string', description: '可选说明' },
          },
          required: ['label'],
          additionalProperties: false,
        },
      },
      specs: {
        type: 'array',
        description: '结构说明 1-8 个参数行;产品海报 1-4 个,不要重复分支内容',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string', description: '参数名' },
            value: { type: 'string', description: '参数值' },
          },
          required: ['label', 'value'],
          additionalProperties: false,
        },
      },
      price: { type: 'string', description: 'product-poster 的价格文案,可选;没有来源不要编造' },
      image: {
        type: 'object',
        description:
          'product-poster/editorial-poster/timeline 的图片 URL;web_search 的 images[].url 优先',
        properties: {
          url: { type: 'string', description: '图片 URL' },
          alt: { type: 'string', description: '图片说明,可选' },
        },
        required: ['url'],
        additionalProperties: false,
      },
      events: {
        type: 'array',
        description: 'timeline 的 2-6 个事件;每项含 year、detail,可选 title',
        items: {
          type: 'object',
          properties: {
            year: { type: 'string', description: '年份或时间' },
            title: { type: 'string', description: '事件标题,可选' },
            detail: { type: 'string', description: '事件说明' },
          },
          required: ['year', 'detail'],
          additionalProperties: false,
        },
      },
      badge: { type: 'string', description: 'timeline 的徽标/比分,可选' },
      timelineLabel: { type: 'string', description: 'timeline 左侧标题,默认“时间轴”' },
      highlights: {
        type: 'array',
        description: 'timeline/editorial-poster 的 0-4 条亮点,可选',
        items: { type: 'string' },
      },
      columns: {
        type: 'array',
        description: 'comparison-table 的列名,2-7 项;其他模板不要传',
        items: { type: 'string' },
      },
      rows: {
        type: 'array',
        description: 'comparison-table 的数据行,1-12 行;每行单元格数必须等于 columns 数',
        items: { type: 'array', items: { type: 'string' } },
      },
      note: { type: 'string', description: 'comparison-table 的底部备注/来源,可选' },
      suitableFor: { type: 'string', description: '适合人群/定位,可选' },
      conclusion: { type: 'string', description: '结论/主打场景,可选' },
    },
    required: ['template', 'title'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, path: string, message: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: createSceneTool.name,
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

/** 场景子元素 ID 统一交给 tempIds 分配,避免 layout 内部 ID 与工具 ID 体系分裂。 */
function allocateSceneIds(
  elements: readonly CanvasElement[],
  ctx: ToolExecutionContext,
): { readonly elements: CanvasElement[]; readonly sceneId: string } {
  const idMap = new Map<string, string>()
  for (const element of elements) idMap.set(element.id, ctx.tempIds.allocateRealId())
  const sceneId = ctx.tempIds.allocateRealId()
  const remapped = elements.map((element) => {
    const id = idMap.get(element.id) ?? ctx.tempIds.allocateRealId()
    if (element.type === 'connector') {
      return {
        ...element,
        id,
        fromId: idMap.get(element.fromId) ?? element.fromId,
        toId: idMap.get(element.toId) ?? element.toId,
      }
    }
    return { ...element, id }
  })
  return { elements: remapped, sceneId }
}

function buildScene(
  call: ToolCall,
  spec: SceneSpec,
  existing: Readonly<Record<string, CanvasElement>>,
):
  | {
      readonly elements: readonly import('../../shared/element').CanvasElement[]
    }
  | ToolExecutionFailure {
  if (spec.template === 'product-poster' && spec.image === undefined) {
    return invalid(
      call,
      '/image',
      '产品海报需要真实产品图;请先 web_search 取图,或新闻/赛事/人物海报改用 editorial-poster',
    )
  }
  const effectiveSpec =
    spec.template === 'editorial-poster'
      ? { ...spec, artDirection: mergeInferredArtDirection(spec) }
      : spec
  const layout = layoutScene(effectiveSpec)
  const validation = validateSceneLayout(layout)
  if (!validation.ok) {
    return invalid(call, validation.issue.path, validation.issue.message)
  }
  // 已有画布不做静默覆盖:场景矩形与现有非连线元素重叠时整场拒绝
  const existingNodes = Object.values(existing).filter((element) => element.type !== 'connector')
  const plannedNodes = layout.elements.filter((element) => element.type !== 'connector')
  for (const planned of plannedNodes) {
    for (const current of existingNodes) {
      if (boxesOverlap(planned, current)) {
        return invalid(
          call,
          '/scene',
          `场景区域与现有元素 '${current.id}' 重叠;请先新建画布或清空目标区域,不要覆盖已有内容`,
        )
      }
    }
  }
  return { elements: layout.elements }
}

function transactionFor(
  elements: readonly import('../../shared/element').CanvasElement[],
  ctx: ToolExecutionContext,
): AttributedTransaction {
  const operations: CanvasOperation[] = elements.map((element) => ({
    kind: 'create',
    element,
  }))
  return {
    id: createId('txn'),
    origin: 'agent',
    actorId: ctx.actorId,
    episode: ctx.episode,
    hlc: createHlc(),
    operations,
  }
}

export const createSceneHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const parsed = validateSceneSpec(call.input)
    if (!parsed.ok) return invalid(call, parsed.issue.path, parsed.issue.message)

    const scene = buildScene(call, parsed.spec, ctx.store.getDocument().elements)
    if ('ok' in scene) return scene

    const allocated = allocateSceneIds(scene.elements, ctx)
    const children = attachSceneId(allocated.elements, allocated.sceneId)
    const effectiveSpec =
      parsed.spec.template === 'editorial-poster'
        ? { ...parsed.spec, artDirection: mergeInferredArtDirection(parsed.spec) }
        : parsed.spec
    const sceneElement = buildSceneElement(effectiveSpec, allocated.sceneId, children)
    const transaction = transactionFor([...children, sceneElement], ctx)
    ctx.store.apply(transaction)

    return {
      ok: true,
      toolName: createSceneTool.name,
      callId: call.callId,
      affectedIds: [...children.map((element) => element.id), sceneElement.id],
      transaction,
      summary: `已创建「${parsed.spec.title}」场景（${children.length} 个元素）`,
    }
  },

  async dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult> {
    const parsed = validateSceneSpec(call.input)
    if (!parsed.ok)
      return { kind: 'error', error: invalid(call, parsed.issue.path, parsed.issue.message) }

    const scene = buildScene(call, parsed.spec, ctx.store.getDocument().elements)
    if ('ok' in scene) return { kind: 'error', error: scene }

    const allocated = allocateSceneIds(scene.elements, ctx)
    const children = attachSceneId(allocated.elements, allocated.sceneId)
    const effectiveSpec =
      parsed.spec.template === 'editorial-poster'
        ? { ...parsed.spec, artDirection: mergeInferredArtDirection(parsed.spec) }
        : parsed.spec
    const sceneElement = buildSceneElement(effectiveSpec, allocated.sceneId, children)
    return {
      kind: 'plan',
      plan: {
        toolName: createSceneTool.name,
        callId: call.callId,
        creates: [...children, sceneElement].map((element) => ({
          id: element.id,
          type: element.type,
          data: { ...element },
        })),
        updates: [],
        deletes: [],
      },
    }
  },
}
