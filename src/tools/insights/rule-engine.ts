/**
 * 画布结构健康体检纯规则引擎（成员 C · 组 4 主动发现画布问题并提出建议）。
 *
 * 仅依赖 CanvasDocument、shared/geometry 与 elementDisplayName 的纯函数，单机离线运行：
 * - isolated-node：自由图形节点未接入任何自由连线（隔离 scene 内部受控卡片）；
 * - duplicate-content：同类型自由可见节点存在完全一致的非空文本内容（隔离表格等模板单元格）；
 * - hierarchy-disorder：自由有向连线存在双向直接互连环路，或主轴流向明确的图谱出现逆向折返连线；
 * - overlapping-elements：自由可见节点包围盒交集面积超过较小节点面积 30%（隔离同一 scene 内部设计层叠）；
 * - unnamed-shape：未填写说明文案的空白自由图形节点。
 *
 * 建议文案里提到的元素一律用 elementDisplayName 的可定位名称指代（类型 + 名称，或方位 + 类型），
 * 不出现元素 ID；调用方可通过 InspectCanvasOptions.draftElementIds 声明「尚未定稿」的元素
 * （用户刚手工新建、还没来得及输入文字），这些元素暂不参与任何规则，避免刚落笔就被判定有问题。
 */

import type { CanvasDocument, CanvasElement, ConnectorElement } from '../../shared/element'
import {
  type BoundingBox,
  boundingBoxCenter,
  boundingBoxesOverlap,
  computeBoundingBox,
} from '../../shared/geometry'
import { describeElements, formatElementNameList } from '../../canvas/elementDisplayName'

export type CanvasRuleCategory =
  | 'isolated-node'
  | 'duplicate-content'
  | 'hierarchy-disorder'
  | 'overlapping-elements'
  | 'unnamed-shape'

export const ALL_CANVAS_RULE_CATEGORIES: readonly CanvasRuleCategory[] = [
  'isolated-node',
  'duplicate-content',
  'hierarchy-disorder',
  'overlapping-elements',
  'unnamed-shape',
]

export type CanvasRuleSeverity = 'warning' | 'info'

export interface CanvasRuleFinding {
  readonly id: string
  readonly kind: CanvasRuleCategory
  readonly severity: CanvasRuleSeverity
  readonly title: string
  readonly detail: string
  readonly elementIds: readonly string[]
  readonly recommendedTool:
    'connect_elements' | 'update_elements' | 'delete_elements' | 'arrange_elements' | 'reflow_scene'
  readonly suggestion: string
}

export interface CanvasInspectionCounts {
  readonly totalVisibleNodes: number
  readonly freeVisibleNodes: number
  readonly connectors: number
  readonly scenes: number
  readonly findings: number
}

export interface CanvasInspectionReport {
  readonly score: number
  readonly summary: string
  readonly counts: CanvasInspectionCounts
  readonly findings: readonly CanvasRuleFinding[]
}

export interface InspectCanvasOptions {
  readonly categories?: readonly CanvasRuleCategory[]
  readonly overlapRatioThreshold?: number
  /**
   * 尚未定稿的元素 ID：用户刚手工新建、还没来得及输入文字的元素。
   * 这些元素视同尚未参与构图，不参与任何规则的检出，也不计入评分扣分。
   */
  readonly draftElementIds?: readonly string[]
}

const DEFAULT_OVERLAP_RATIO_THRESHOLD = 0.3

/** 建议文案里最多点名的元素个数，超出部分折叠为「等 N 个元素」 */
const NAMED_ELEMENT_LIMIT = 3

/**
 * 用可定位的名称指代一批元素（有名称用「类型「名称」」，无名称用「方位的类型」）。
 * 无名元素的方位要对照整张画布才能算出，这里只给前 limit 个取名以控制大开销，
 * 其余元素折叠为「等 N 个元素」。
 */
function nameElements(
  document: CanvasDocument,
  ids: readonly string[],
  limit: number = NAMED_ELEMENT_LIMIT,
): string {
  const shown = formatElementNameList(describeElements(document, ids.slice(0, limit)), limit)
  return ids.length > limit ? `${shown} 等 ${ids.length} 个元素` : shown
}

function intersectionArea(left: BoundingBox, right: BoundingBox): number {
  if (!boundingBoxesOverlap(left, right)) return 0
  const overlapX = Math.max(
    0,
    Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x),
  )
  const overlapY = Math.max(
    0,
    Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y),
  )
  return overlapX * overlapY
}

function detectIsolatedNodes(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
  connectors: readonly ConnectorElement[],
): CanvasRuleFinding | undefined {
  const freeShapes = freeNodes.filter((node) => node.type === 'shape')
  if (freeShapes.length === 0) return undefined
  const connectedIds = new Set<string>()
  for (const connector of connectors) {
    connectedIds.add(connector.fromId)
    connectedIds.add(connector.toId)
  }
  const isolated = freeShapes.filter((shape) => !connectedIds.has(shape.id))
  if (isolated.length === 0) return undefined
  // 若整个画布尚未创建任何连线，至少存在 3 个自由图形节点再提示缺少关联
  if (connectors.length === 0 && freeShapes.length < 3) return undefined

  const names = nameElements(
    document,
    isolated.map((item) => item.id),
  )
  return {
    id: 'rule-isolated-node',
    kind: 'isolated-node',
    severity: 'warning',
    title: `发现 ${isolated.length} 个孤立图形节点`,
    detail: `${names} 尚未与其余节点建立连线，流程结构可能存在断点。`,
    elementIds: isolated.map((item) => item.id),
    recommendedTool: 'connect_elements',
    suggestion: `请结合业务前后关系调用 connect_elements 为 ${names} 补充连线，或确认是否需清理冗余节点。`,
  }
}

function detectDuplicateContent(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
): CanvasRuleFinding | undefined {
  const buckets = new Map<string, CanvasElement[]>()
  for (const node of freeNodes) {
    if (node.type !== 'shape' && node.type !== 'text') continue
    const normalized = node.text.trim()
    if (normalized === '') continue
    const key = `${node.type}:${normalized}`
    const group = buckets.get(key)
    if (group === undefined) buckets.set(key, [node])
    else group.push(node)
  }
  const duplicates = [...buckets.values()].filter((group) => group.length >= 2)
  if (duplicates.length === 0) return undefined

  const names = nameElements(
    document,
    duplicates.slice(0, 2).map((group) => group[0]!.id),
  )
  return {
    id: 'rule-duplicate-content',
    kind: 'duplicate-content',
    severity: 'info',
    title: `发现 ${duplicates.length} 组重复文案节点`,
    detail: `相同类型的自由节点包含重复文本 ${names}，可能造成读者语义混淆或存在误建副本。`,
    elementIds: duplicates.flat().map((item) => item.id),
    recommendedTool: 'update_elements',
    suggestion: `请调用 update_elements 为重复节点 ${names} 补充具体区分名称，或用 delete_elements 清理重复副本。`,
  }
}

function detectHierarchyDisorder(
  document: CanvasDocument,
  freeConnectors: readonly ConnectorElement[],
): CanvasRuleFinding | undefined {
  if (freeConnectors.length < 2) return undefined
  const elements = document.elements

  const directedPairs = new Map<string, ConnectorElement>()
  const disorderedConnectorIds = new Set<string>()
  const reasons: string[] = []

  // 1. 双向直接互连环路检测（A -> B 同时存在 B -> A）
  for (const connector of freeConnectors) {
    const fromEl = elements[connector.fromId]
    const toEl = elements[connector.toId]
    if (
      fromEl === undefined ||
      toEl === undefined ||
      fromEl.sceneId !== undefined ||
      toEl.sceneId !== undefined
    ) {
      continue
    }
    const reverse = directedPairs.get(`${connector.toId}=>${connector.fromId}`)
    if (reverse !== undefined) {
      disorderedConnectorIds.add(connector.id)
      disorderedConnectorIds.add(reverse.id)
      if (reasons.length < 2) {
        const [fromName, toName] = describeElements(document, [fromEl.id, toEl.id])
        reasons.push(`${fromName} 与 ${toName} 存在双向互连环路`)
      }
    } else {
      directedPairs.set(`${connector.fromId}=>${connector.toId}`, connector)
    }
  }

  // 2. 主轴流向逆序检测（当自由连线多数按同向流转时，逆向折返视为层级流向错乱）
  interface FlowVector {
    readonly connector: ConnectorElement
    readonly dx: number
    readonly dy: number
    readonly from: CanvasElement
    readonly to: CanvasElement
  }
  const vectors: FlowVector[] = []
  for (const connector of freeConnectors) {
    const from = elements[connector.fromId]
    const to = elements[connector.toId]
    if (
      from === undefined ||
      to === undefined ||
      from.sceneId !== undefined ||
      to.sceneId !== undefined
    ) {
      continue
    }
    const cFrom = boundingBoxCenter(computeBoundingBox(from.position, from.size))
    const cTo = boundingBoxCenter(computeBoundingBox(to.position, to.size))
    vectors.push({ connector, dx: cTo.x - cFrom.x, dy: cTo.y - cFrom.y, from, to })
  }

  const horizontalCount = vectors.filter(
    (v) => Math.abs(v.dx) >= Math.abs(v.dy) && Math.abs(v.dx) > 24,
  ).length
  const verticalCount = vectors.filter(
    (v) => Math.abs(v.dy) > Math.abs(v.dx) && Math.abs(v.dy) > 24,
  ).length

  if (horizontalCount >= 2 && horizontalCount >= verticalCount) {
    const forward = vectors.filter((v) => v.dx > 24).length
    const backward = vectors.filter((v) => v.dx < -24).length
    const majoritySign = forward > backward ? 1 : backward > forward ? -1 : 0
    if (majoritySign !== 0 && Math.max(forward, backward) >= 2) {
      for (const vector of vectors) {
        if (vector.dx * majoritySign < -24) {
          disorderedConnectorIds.add(vector.connector.id)
          if (reasons.length < 2) {
            const [fromName, toName] = describeElements(document, [vector.from.id, vector.to.id])
            reasons.push(`${fromName} → ${toName} 流向与主轴相反`)
          }
        }
      }
    }
  } else if (verticalCount >= 2) {
    const downward = vectors.filter((v) => v.dy > 24).length
    const upward = vectors.filter((v) => v.dy < -24).length
    const majoritySign = downward > upward ? 1 : upward > downward ? -1 : 0
    if (majoritySign !== 0 && Math.max(downward, upward) >= 2) {
      for (const vector of vectors) {
        if (vector.dy * majoritySign < -24) {
          disorderedConnectorIds.add(vector.connector.id)
          if (reasons.length < 2) {
            const [fromName, toName] = describeElements(document, [vector.from.id, vector.to.id])
            reasons.push(`${fromName} → ${toName} 纵向层级逆序`)
          }
        }
      }
    }
  }

  if (disorderedConnectorIds.size === 0) return undefined

  const relatedNodeIds = new Set<string>()
  for (const connector of freeConnectors) {
    if (!disorderedConnectorIds.has(connector.id)) continue
    relatedNodeIds.add(connector.fromId)
    relatedNodeIds.add(connector.toId)
  }

  return {
    id: 'rule-hierarchy-disorder',
    kind: 'hierarchy-disorder',
    severity: 'warning',
    title: `发现 ${disorderedConnectorIds.size} 条连线存在层级或流向混乱`,
    detail: reasons.join('；'),
    elementIds: [...relatedNodeIds, ...disorderedConnectorIds],
    recommendedTool: 'arrange_elements',
    suggestion:
      '建议调用 arrange_elements 按 row/column/grid 重新梳理上下游坐标，保持层级流向一致。',
  }
}

function detectOverlappingElements(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
  ratioThreshold: number,
): CanvasRuleFinding | undefined {
  const overlapIds = new Set<string>()
  const reportedPairs: Array<readonly [string, string]> = []
  for (let i = 0; i < freeNodes.length; i += 1) {
    for (let j = i + 1; j < freeNodes.length; j += 1) {
      const left = freeNodes[i]!
      const right = freeNodes[j]!
      const boxA = computeBoundingBox(left.position, left.size)
      const boxB = computeBoundingBox(right.position, right.size)
      const inter = intersectionArea(boxA, boxB)
      if (inter <= 0) continue
      const minArea = Math.max(1, Math.min(boxA.width * boxA.height, boxB.width * boxB.height))
      if (inter / minArea > ratioThreshold) {
        overlapIds.add(left.id)
        overlapIds.add(right.id)
        if (reportedPairs.length < 2) reportedPairs.push([left.id, right.id])
      }
    }
  }
  if (overlapIds.size === 0) return undefined

  // 点名的几组重叠元素放在一起取名：同方位的无名元素按序号区分，组与组之间不会重名
  const namedIds = [...new Set(reportedPairs.flat())]
  const nameById = new Map(
    describeElements(document, namedIds).map((name, index) => [namedIds[index]!, name]),
  )
  const pairs = reportedPairs.map(
    ([leftId, rightId]) => `${nameById.get(leftId)} 与 ${nameById.get(rightId)}`,
  )

  return {
    id: 'rule-overlapping-elements',
    kind: 'overlapping-elements',
    severity: 'warning',
    title: `${overlapIds.size} 个自由元素存在明显重叠遮挡`,
    detail: `${pairs.join('、')} 交集面积占比超过 ${Math.round(ratioThreshold * 100)}%，影响元素可读性。`,
    elementIds: [...overlapIds],
    recommendedTool: 'arrange_elements',
    suggestion: '建议调用 arrange_elements 为重叠元素重新计算互不重叠的安全坐标。',
  }
}

function detectUnnamedShapes(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
): CanvasRuleFinding | undefined {
  const emptyShapes = freeNodes.filter((node) => node.type === 'shape' && node.text.trim() === '')
  if (emptyShapes.length === 0) return undefined

  const names = nameElements(
    document,
    emptyShapes.map((item) => item.id),
  )
  return {
    id: 'rule-unnamed-shape',
    kind: 'unnamed-shape',
    severity: 'info',
    title: `${emptyShapes.length} 个图形尚未填写标题说明`,
    detail: `${names} 为空白图形，尚未填写文字，对话上下文与语义检索均无法识别其含义。`,
    elementIds: emptyShapes.map((item) => item.id),
    recommendedTool: 'update_elements',
    suggestion: `建议调用 update_elements 为 ${names} 补充明确的业务说明文本。`,
  }
}

/** 规则检测共享只读上下文：已剔除受控 scene 子元素与尚未定稿的草稿图形。 */
export interface RuleInspectionContext {
  readonly document: CanvasDocument
  readonly settledNodes: readonly CanvasElement[]
  readonly settledConnectors: readonly ConnectorElement[]
  readonly overlapRatioThreshold: number
}

/** 面向对象规则策略接口：每类画布结构体检规则独立封装检测逻辑，满足开闭原则。 */
export interface CanvasInspectionRule {
  readonly category: CanvasRuleCategory
  detect(ctx: RuleInspectionContext): CanvasRuleFinding | undefined
}

/** 规则策略 1：检测未接入任何自由连线的孤立图形节点。 */
export class IsolatedNodeRule implements CanvasInspectionRule {
  public readonly category: CanvasRuleCategory = 'isolated-node'

  public detect(ctx: RuleInspectionContext): CanvasRuleFinding | undefined {
    return detectIsolatedNodes(ctx.document, ctx.settledNodes, ctx.settledConnectors)
  }
}

/** 规则策略 2：检测包围盒交集面积超过阈值的重叠遮挡元素。 */
export class OverlappingElementsRule implements CanvasInspectionRule {
  public readonly category: CanvasRuleCategory = 'overlapping-elements'

  public detect(ctx: RuleInspectionContext): CanvasRuleFinding | undefined {
    return detectOverlappingElements(ctx.document, ctx.settledNodes, ctx.overlapRatioThreshold)
  }
}

/** 规则策略 3：检测双向互连环路与主轴流向逆序折返连线。 */
export class HierarchyDisorderRule implements CanvasInspectionRule {
  public readonly category: CanvasRuleCategory = 'hierarchy-disorder'

  public detect(ctx: RuleInspectionContext): CanvasRuleFinding | undefined {
    return detectHierarchyDisorder(ctx.document, ctx.settledConnectors)
  }
}

/** 规则策略 4：检测相同类型自由节点的重复文案。 */
export class DuplicateContentRule implements CanvasInspectionRule {
  public readonly category: CanvasRuleCategory = 'duplicate-content'

  public detect(ctx: RuleInspectionContext): CanvasRuleFinding | undefined {
    return detectDuplicateContent(ctx.document, ctx.settledNodes)
  }
}

/** 规则策略 5：检测尚未填写说明标题的空白自由图形节点。 */
export class UnnamedShapeRule implements CanvasInspectionRule {
  public readonly category: CanvasRuleCategory = 'unnamed-shape'

  public detect(ctx: RuleInspectionContext): CanvasRuleFinding | undefined {
    return detectUnnamedShapes(ctx.document, ctx.settledNodes)
  }
}

/** 默认规则策略注册顺序：优先输出 warning 级别拓扑/几何风险，再输出 info 级别语义建议。 */
export const DEFAULT_CANVAS_INSPECTION_RULES: readonly CanvasInspectionRule[] = [
  new IsolatedNodeRule(),
  new OverlappingElementsRule(),
  new HierarchyDisorderRule(),
  new DuplicateContentRule(),
  new UnnamedShapeRule(),
]

/** 画布结构健康体检规则引擎：聚合多条 CanvasInspectionRule 策略并汇总健康评分。 */
export class CanvasRuleEngine {
  private readonly rules: readonly CanvasInspectionRule[]

  constructor(rules: readonly CanvasInspectionRule[] = DEFAULT_CANVAS_INSPECTION_RULES) {
    this.rules = [...rules]
  }

  public getRules(): readonly CanvasInspectionRule[] {
    return [...this.rules]
  }

  public inspect(
    document: CanvasDocument,
    options: InspectCanvasOptions = {},
  ): CanvasInspectionReport {
    const activeCategories = new Set<CanvasRuleCategory>(
      options.categories ?? ALL_CANVAS_RULE_CATEGORIES,
    )
    const overlapThreshold = options.overlapRatioThreshold ?? DEFAULT_OVERLAP_RATIO_THRESHOLD
    const draftIds = options.draftElementIds ?? []

    const allElements = Object.values(document.elements)
    const visibleNodes = allElements.filter(
      (element) => element.type !== 'connector' && element.type !== 'scene',
    )
    // 排除隶属 scene 的受控模板子元素与连线，防止对海报叠加背景与表格单元格误报
    const freeNodes = visibleNodes.filter((element) => element.sceneId === undefined)
    const connectors = allElements.filter(
      (element): element is ConnectorElement => element.type === 'connector',
    )
    const freeConnectors = connectors.filter((connector) => connector.sceneId === undefined)
    const scenes = allElements.filter((element) => element.type === 'scene')

    // 尚未定稿的元素视同尚未参与构图：自身与两端连着它的连线都不参与规则检出
    let settledNodes = freeNodes
    let settledConnectors = freeConnectors
    if (draftIds.length > 0) {
      const draftSet = new Set(draftIds)
      settledNodes = freeNodes.filter((node) => !draftSet.has(node.id))
      settledConnectors = freeConnectors.filter(
        (connector) => !draftSet.has(connector.fromId) && !draftSet.has(connector.toId),
      )
    }

    const context: RuleInspectionContext = {
      document,
      settledNodes,
      settledConnectors,
      overlapRatioThreshold: overlapThreshold,
    }

    const findings: CanvasRuleFinding[] = []
    for (const rule of this.rules) {
      if (!activeCategories.has(rule.category)) continue
      const finding = rule.detect(context)
      if (finding !== undefined) {
        findings.push(finding)
      }
    }

    const penalty = findings.reduce((sum, item) => sum + (item.severity === 'warning' ? 18 : 8), 0)
    const score = Math.max(0, 100 - penalty)
    const summary =
      findings.length === 0
        ? `画布健康评分 100 分（共 ${visibleNodes.length} 个可见元素、${connectors.length} 条连线），未发现结构异常。`
        : `画布健康评分 ${score} 分，检出 ${findings.length} 项结构建议：${findings.map((item) => item.title).join('；')}。`

    return {
      score,
      summary,
      counts: {
        totalVisibleNodes: visibleNodes.length,
        freeVisibleNodes: freeNodes.length,
        connectors: connectors.length,
        scenes: scenes.length,
        findings: findings.length,
      },
      findings,
    }
  }
}

const defaultCanvasRuleEngine = new CanvasRuleEngine()

/** 对画布文档执行离线纯规则结构健康检测，产出结构化体检报告。 */
export function inspectCanvasDocument(
  document: CanvasDocument,
  options: InspectCanvasOptions = {},
): CanvasInspectionReport {
  return defaultCanvasRuleEngine.inspect(document, options)
}
