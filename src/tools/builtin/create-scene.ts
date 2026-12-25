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
import { collectContentBox } from '../../canvas/canvasBounds'
import { connectorHitsCard, crosses, overlaps, routeEdge } from '../../canvas/layout/spatial'
import { connectorLabelBox, resolveConnectorPath } from '../../canvas/renderer/connectorPath'
import type { CanvasElement } from '../../shared/element'
import { attachSceneId, buildSceneElement, layoutScene } from '../../canvas/layout/scene'
import {
  type SceneValidationIssue,
  MAX_MINDMAP_TOTAL_NODES,
  MAX_PRODUCT_BRANCHES,
  validateSceneLayout,
  validateSceneSpec,
} from '../../canvas/layout/validate'
import type { SceneSpec } from '../../canvas/layout/types'
import { mindmapConstraints, branchLimits, childLimits } from './mindmap-schema'

export const sequenceMessages = {
  type: 'array',
  description:
    '按时间排列消息，from 和 to 填不同的参与者全名，text 仅写短语，省略序号，系统自动连续编号。相邻列建议 18 个汉字以内，单条最多 48 字符，返回消息可设 reply 为 true。全图最多 40 步。',
  items: {
    type: 'object',
    properties: {
      from: { type: 'string' },
      to: { type: 'string' },
      text: { type: 'string' },
      reply: { type: 'boolean' },
    },
    required: ['from', 'to', 'text'],
    additionalProperties: false,
  },
}

export const createSceneTool: ToolDefinition = {
  name: 'create_scene',
  description:
    '用确定性版式创建结构化场景。mindmap 适合通用思维导图/脑图/知识图谱/信息架构（支持多层级 children 分支与左右双翼放射布局，无需 specs 参数卡）；' +
    '甘特图用 gantt，组织树和鱼骨图用 mindmap 的 tree 和 fishbone 布局；修改排期和汇报关系用 reflow_scene 提交完整 spec。' +
    'product-mindmap 适合带硬件/产品规格参数卡的产品结构说明；' +
    'comparison-table 适合多产品横评/参数对比；timeline 适合历史、赛事、人物或产品演进时间线。' +
    'sequence 用于时序交互图，提供 participants 和 messages，自动绘制垂直生命线和横向消息箭头。' +
    '不要自己计算坐标,也不要传 position/size;只提供标题、根节点、分支、参数、图片和结论。' +
    '适合人群/参数必须来自用户提供或可靠上下文,不确定的数值不要编造。' +
    '创建前先看 elementIndex。已有场景增删分支时请用 reflow_scene 传入原 sceneId 与完整新 spec，不要重复创建同一场景。',
  inputSchema: {
    type: 'object',
    ...mindmapConstraints,
    properties: {
      template: {
        type: 'string',
        enum: ['mindmap', 'product-mindmap', 'timeline', 'gantt', 'comparison-table', 'sequence'],
        description:
          '场景模板:思维导图 mindmap;甘特排期 gantt;产品结构 product-mindmap;时间线 timeline;对比表 comparison-table;时序图 sequence',
      },
      title: { type: 'string', description: '标题,不超过 80 字' },
      placement: {
        type: 'string',
        enum: ['below', 'auto'],
        description:
          '续画摆放方式（支持包括时序图在内的全部场景模板）：below 固定放在已有内容下方，auto 在默认区域冲突时自动顺延到已有内容下方',
      },
      participants: {
        type: 'array',
        items: { type: 'string' },
        description: 'sequence 的参与者名称，按列从左到右给出 2 至 8 个不同的名称',
      },
      messages: sequenceMessages,
      subtitle: { type: 'string', description: '副标题,可选' },
      intro: {
        type: 'string',
        description: '一句简介,可选,不超过 240 字（product-mindmap / timeline）',
      },
      root: { type: 'string', description: '根节点，product-mindmap 必填，mindmap 默认取标题' },
      layout: {
        type: 'string',
        enum: ['balanced', 'right', 'fishbone', 'tree'],
        description:
          'mindmap 布局方向:balanced（左右双翼）、right（向右树形）、fishbone（鱼骨归因）、tree（组织架构）',
      },
      branches: {
        minItems: branchLimits.minItems,
        type: 'array',
        description: `mindmap 支持 ${branchLimits.minItems}-${branchLimits.maxItems} 个一级分支、最多 3 级且分支节点总数不超过 ${MAX_MINDMAP_TOTAL_NODES}（不含根节点，每个分支最多 ${childLimits.maxItems} 个子节点）。超限时先询问用户是否精简，确认后再提交调整后的完整导图。product-mindmap 支持 ${branchLimits.minItems}-${MAX_PRODUCT_BRANCHES} 个分支。`,
        items: {
          type: 'object',
          properties: {
            label: { type: 'string', description: '分支名称' },
            detail: { type: 'string', description: '可选简短说明' },
            highlight: {
              type: 'boolean',
              description: '突出强调该根因或团队，例如鱼骨图中的最可能原因',
            },
            children: {
              type: 'array',
              ...childLimits,
              description: `mindmap 可选二级子节点（每节点最多 ${childLimits.maxItems} 项）`,
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', description: '子节点名称' },
                  detail: { type: 'string', description: '可选简短说明' },
                  highlight: { type: 'boolean', description: '突出强调该原因或团队' },
                  children: {
                    type: 'array',
                    ...childLimits,
                    description: `mindmap 可选三级子节点（每节点最多 ${childLimits.maxItems} 项）`,
                    items: {
                      type: 'object',
                      properties: {
                        label: { type: 'string', description: '三级节点名称' },
                        detail: { type: 'string', description: '可选简短说明' },
                        highlight: { type: 'boolean', description: '突出强调该说明节点' },
                      },
                      required: ['label'],
                      additionalProperties: false,
                    },
                  },
                },
                required: ['label'],
                additionalProperties: false,
              },
            },
          },
          required: ['label'],
          additionalProperties: false,
        },
      },
      specs: {
        type: 'array',
        description: 'product-mindmap 必填 1-8 个参数行，timeline 可选 0-4 个，通用 mindmap 请省略',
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
      image: {
        type: 'object',
        description: 'timeline 的配图 URL;web_search 的 images[].url 优先',
        properties: {
          url: { type: 'string', description: '图片 URL' },
          alt: { type: 'string', description: '图片说明,可选' },
        },
        required: ['url'],
        additionalProperties: false,
      },
      events: {
        type: 'array',
        description: 'timeline 的 2-24 个事件，每项含 year、detail，可选 title。分段时每项给 phase',
        items: {
          type: 'object',
          properties: {
            year: { type: 'string', description: '年份或时间' },
            phase: { type: 'string', description: '所属阶段，相邻同名事件共用色带' },
            title: { type: 'string', description: '事件标题,可选' },
            detail: { type: 'string', description: '事件说明' },
          },
          required: ['year', 'detail'],
          additionalProperties: false,
        },
      },
      weeks: { type: 'integer', description: 'gantt 的总周数，1 到 24' },
      lanes: {
        type: 'array',
        description: '甘特图泳道数组，每条含 label 和任务数组',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  start: { type: 'integer' },
                  end: { type: 'integer' },
                  milestone: { type: 'boolean' },
                },
                required: ['label', 'start', 'end'],
                additionalProperties: false,
              },
            },
          },
          required: ['label', 'tasks'],
          additionalProperties: false,
        },
      },
      badge: { type: 'string', description: 'timeline 的徽标/比分,可选' },
      timelineLabel: { type: 'string', description: 'timeline 左侧标题,默认“时间轴”' },
      highlights: {
        type: 'array',
        description: 'timeline 的 0-4 条亮点,可选',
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

function invalidSpec(call: ToolCall, issue: SceneValidationIssue): ToolExecutionFailure {
  return {
    ok: false,
    toolName: createSceneTool.name,
    callId: call.callId,
    code: 'invalid_params',
    ...issue,
  }
}

function invalid(call: ToolCall, path: string, message: string): ToolExecutionFailure {
  return invalidSpec(call, { path, message })
}

/** 以实际路径和标签检测穿过场景留白的外部连线，忽略隐藏句柄及场景自身的连接。 */
export function sceneConflict(
  frame: CanvasElement,
  document: Readonly<Record<string, CanvasElement>>,
) {
  const elements = Object.values(document)
  return elements.find((el) => {
    if (el.type === 'scene' || el.sceneId === frame.id) return false
    if (el.type !== 'connector') return overlaps(frame, el)
    const from = document[el.fromId]
    const to = document[el.toId]
    if (!from || !to) return true
    const points = routeEdge(el, document)
    const label = el.text ? connectorLabelBox(resolveConnectorPath(el, points).mid, el.text) : null
    const labelBox = label && { position: label, size: label }
    const fromInside = from.sceneId === frame.id
    const toInside = to.sceneId === frame.id
    // 追加消息也需检查整个扩展框，原有留白中可能出现了新的外部卡片或连线。
    if (!fromInside && !toInside) {
      return (
        (labelBox && overlaps(frame, labelBox)) ||
        points.some((point, i) => i > 0 && crosses(points[i - 1]!, point, frame))
      )
    }
    if (fromInside !== toInside) {
      if (labelBox && overlaps(frame, labelBox)) return true
      // 从框内端点向外检查，只允许连续的出框路径。出框后即使只穿过留白也算冲突。
      const outward = fromInside ? points : [...points].reverse()
      const { position, size } = frame
      const exit = outward.findIndex(
        (p) =>
          p.x < position.x ||
          p.x > position.x + size.width ||
          p.y < position.y ||
          p.y > position.y + size.height,
      )
      if (exit >= 0 && outward.some((p, i) => i > exit && crosses(outward[i - 1]!, p, frame)))
        return true
    }
    return elements.some((node) => {
      if (node.type === 'scene' || node.type === 'connector') return false
      return connectorHitsCard(node, from, to, points, labelBox)
    })
  })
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
  if (spec.template === 'product-poster' || spec.template === 'editorial-poster') {
    return invalid(
      call,
      '/template',
      '海报场景模板已下线，请改用 mindmap / product-mindmap / timeline / comparison-table',
    )
  }
  const { placement } = call.input
  if (placement !== undefined && placement !== 'below' && placement !== 'auto') {
    return invalid(call, '/placement', 'placement 仅支持 below 或 auto')
  }
  const current = Object.values(existing)
  let layout = layoutScene(spec)
  const shiftBelow = (base: typeof layout) => {
    const bounds = collectContentBox(current)
    if (!bounds) return base
    const baseFrame = buildSceneElement(spec, '', base.elements)
    const dy = Math.max(0, bounds.y + bounds.height + 80 - baseFrame.position.y)
    if (dy <= 0) return base
    return {
      ...base,
      height: base.height + dy,
      elements: base.elements.map((element) => ({
        ...element,
        position: { ...element.position, y: element.position.y + dy },
      })),
    }
  }
  if (placement === 'below') {
    layout = shiftBelow(layout)
  } else if (placement === 'auto') {
    const defaultFrame = buildSceneElement(spec, '', layout.elements)
    if (sceneConflict(defaultFrame, existing)) {
      layout = shiftBelow(layout)
    }
  }
  const validation = validateSceneLayout(layout)
  if (!validation.ok) {
    return invalid(call, validation.issue.path, validation.issue.message)
  }
  // 用整框检测，包含消息标签、连线及场景内留白。
  const frame = buildSceneElement(spec, '', layout.elements)
  const conflict = sceneConflict(frame, existing)
  if (!conflict) return { elements: layout.elements }
  if (spec.template === 'sequence') {
    return invalid(
      call,
      '/scene',
      '时序图区域与已有元素重叠，请传 placement="below" 或移开元素 ' + conflict.id,
    )
  }
  return invalid(
    call,
    '/scene',
    '场景区域与已有元素重叠，请传 placement="below" 或移开冲突元素 ' + conflict.id,
  )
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
    if (!parsed.ok) return invalidSpec(call, parsed.issue)

    const scene = buildScene(call, parsed.spec, ctx.store.getDocument().elements)
    if ('ok' in scene) return scene

    const allocated = allocateSceneIds(scene.elements, ctx)
    const children = attachSceneId(allocated.elements, allocated.sceneId)
    const sceneElement = buildSceneElement(parsed.spec, allocated.sceneId, children)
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
    if (!parsed.ok) return { kind: 'error', error: invalidSpec(call, parsed.issue) }

    const scene = buildScene(call, parsed.spec, ctx.store.getDocument().elements)
    if ('ok' in scene) return { kind: 'error', error: scene }

    const allocated = allocateSceneIds(scene.elements, ctx)
    const children = attachSceneId(allocated.elements, allocated.sceneId)
    const sceneElement = buildSceneElement(parsed.spec, allocated.sceneId, children)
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
