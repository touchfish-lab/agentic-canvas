/**
 * 离线智能动态规划器：为默认 Mock Runtime 提供真实画布感知、工具联动与避让排布能力。
 *
 * 所有回复均通过真实 ToolCall → ToolRegistry → CanvasStore 链路读写状态，
 * 根据真实返回结果动态决定后续修复或文字说明，不修改任何共享接口协议。
 */

import type { CanvasElement, ShapeElement } from '../../shared/element'
import { computeBoundingBox } from '../../shared/geometry'
import type { CanvasStoreSnapshot } from '../../shared/store'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { CanvasInspectionReport } from '../../tools/insights/rule-engine'
import type { MockDynamicStep, MockTurnPlanContext, MockTurnPlanner } from './mock'

export interface SmartMockPlannerDeps {
  readonly getSnapshot: () => CanvasStoreSnapshot
  /** 当前回合用户通过 @ 显式提及的元素 ID 列表 */
  readonly getMentionedIds?: () => readonly string[] | undefined
}

type SceneTemplateChoice = 'product-mindmap' | 'editorial-poster' | 'comparison-table' | 'timeline'

const MAX_SAFE_ROW_WIDTH = 960

const RULE_ENGINE_SUGGESTION_RE =
  /(?:建议调用|请调用|请结合业务前后关系调用)\s*(?:arrange_elements|connect_elements|update_elements)/

function formatElementRef(element: CanvasElement): string {
  const rawLabel =
    'text' in element && typeof element.text === 'string' && element.text.trim() !== ''
      ? element.text.trim().slice(0, 20)
      : 'title' in element && typeof element.title === 'string' && element.title.trim() !== ''
        ? element.title.trim().slice(0, 20)
        : element.type
  return `\`${element.id}\`（${rawLabel}）`
}

function listElementCodeRefs(ids: readonly string[], limit = 6): string {
  if (ids.length === 0) return ''
  const shown = ids.slice(0, limit).map((id) => `\`${id}\``)
  const suffix = ids.length > limit ? ` 等 ${ids.length} 个元素` : ''
  return `${shown.join('、')}${suffix}`
}

function visibleFreeNodes(snapshot: CanvasStoreSnapshot): CanvasElement[] {
  return Object.values(snapshot.document.elements).filter(
    (element) =>
      element.type !== 'connector' && element.type !== 'scene' && element.sceneId === undefined,
  )
}

function extractTopicLabel(rawMessage: string, fallback: string): string {
  const cleaned = rawMessage
    .replace(/^(请|帮我|麻烦|试着|能否|可以)?(生成|创建|画一个|绘制|制作|新建|整理|搜索|查找)/, '')
    .replace(/(流程图|架构图|思维导图|脑图|海报|对比表|横评|时间线|时间轴|示意图)$/g, '')
    .trim()
  if (cleaned === '') return fallback
  return cleaned.slice(0, 18)
}

/** 空白画布上第一组内容的起始 y */
const FIRST_ROW_BASE_Y = 70

/** 追加的一组内容与既有内容(或画板下边缘)之间的间距 */
const APPEND_GAP = 96

/** 追加的一组内容的总高度: 标题 40 + 标题与步骤框间距 90 + 步骤框 84, 与 buildFlowElementsPayload 的版式一致 */
const APPEND_GROUP_HEIGHT = 214

/**
 * 追加内容的起始 y: 既有内容底部再留一段间距。
 *
 * 边界策略(issue #146): Agent 创建的内容允许超出画板, 不像用户拖拽那样夹取在画板内。
 * 画板放不下时若强行夹取, 新内容只能压在既有内容上; 超出画板的内容改由工作台保证可见
 * (画板不裁剪溢出内容、一轮生成结束后视图跟随、「适应」按内容缩放)。
 *
 * 唯一的边界规则是「不骑跨」: 一组内容要么完整留在画板内, 要么完整落在画板下方。
 * 按常规间距它恰好横跨画板下边缘(标题在画板内、步骤框在画板外)时, 整组下移到画板之下。
 */
export function computeNextVerticalBaseY(
  snapshot: CanvasStoreSnapshot,
  canvasHeight = 800,
): number {
  const nodes = Object.values(snapshot.document.elements).filter(
    (element) => element.type !== 'connector' && element.type !== 'scene',
  )
  if (nodes.length === 0) return FIRST_ROW_BASE_Y
  let maxBottom = 0
  for (const node of nodes) {
    const box = computeBoundingBox(node.position, node.size)
    if (box.y + box.height > maxBottom) {
      maxBottom = box.y + box.height
    }
  }
  const baseY = Math.max(FIRST_ROW_BASE_Y, Math.round(maxBottom + APPEND_GAP))
  const straddlesArtboardBottom = baseY < canvasHeight && baseY + APPEND_GROUP_HEIGHT > canvasHeight
  return straddlesArtboardBottom ? canvasHeight + APPEND_GAP : baseY
}

function buildFlowElementsPayload(
  title: string,
  steps: readonly [string, string, string],
  baseY: number,
  isDefaultBlank: boolean,
): Readonly<Record<string, unknown>> {
  const shapeY = baseY + 130
  return {
    elements: [
      {
        kind: 'text',
        tempId: 'tmp-title',
        position: { x: 400, y: baseY },
        size: { width: 400, height: 40 },
        text: title,
        // 标题不写死文字色：缺省时由渲染层回退到当前画布视觉主题的文字色，深浅预设下都可读
        style: { fontSize: 18, textAlign: 'center' },
      },
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        tempId: 'tmp-step-1',
        position: { x: 160, y: shapeY },
        size: { width: 200, height: 84 },
        text: steps[0],
        style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
      },
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        tempId: 'tmp-step-2',
        position: { x: 500, y: shapeY },
        size: { width: 200, height: 84 },
        text: steps[1],
        style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
      },
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        tempId: 'tmp-step-3',
        position: { x: 840, y: shapeY },
        size: { width: 200, height: 84 },
        text: steps[2],
        style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
      },
      {
        kind: 'connector',
        tempId: 'tmp-link-1',
        fromTempId: 'tmp-step-1',
        toTempId: 'tmp-step-2',
        style: { stroke: isDefaultBlank ? '#9aa6a3' : '#7a8f89', arrowEnd: true },
      },
      {
        kind: 'connector',
        tempId: 'tmp-link-2',
        fromTempId: 'tmp-step-2',
        toTempId: 'tmp-step-3',
        style: { stroke: isDefaultBlank ? '#9aa6a3' : '#7a8f89', arrowEnd: true },
      },
    ],
  }
}

function detectSceneTemplate(message: string): SceneTemplateChoice | undefined {
  if (/对比表|横评|参数对比|多产品对比/.test(message)) return 'comparison-table'
  if (/时间线|时间轴|路线图|里程碑|发展史/.test(message)) return 'timeline'
  if (/海报|主图|封面/.test(message)) return 'editorial-poster'
  if (/思维导图|脑图|信息架构/.test(message)) return 'product-mindmap'
  return undefined
}

function buildSceneInput(
  template: SceneTemplateChoice,
  rawMessage: string,
): Readonly<Record<string, unknown>> {
  const topic = extractTopicLabel(rawMessage, '画布主题方案')
  if (template === 'comparison-table') {
    return {
      template: 'comparison-table',
      title: `${topic}方案对比`,
      subtitle: '关键维度横向评估',
      columns: ['评估维度', '方案 A', '方案 B'],
      rows: [
        ['核心能力', '高扩展架构', '轻量离线模式'],
        ['协同体验', '实时多人同步', '局部快速响应'],
        ['推荐场景', '多轮复杂协作', '单机快速验证'],
      ],
      note: '以上数据由离线规划器根据当前结构模板生成',
    }
  }
  if (template === 'timeline') {
    return {
      template: 'timeline',
      title: `${topic}演进时间线`,
      subtitle: '阶段里程碑规划',
      events: [
        { year: '阶段一', title: '基础构建', detail: '确立数据结构与核心渲染引擎' },
        { year: '阶段二', title: '协议打通', detail: '接入统一工具调用与事务归因' },
        { year: '阶段三', title: '智能协同', detail: '实现上下文压缩、检索与多端联动' },
      ],
    }
  }
  if (template === 'editorial-poster') {
    return {
      template: 'editorial-poster',
      title: topic,
      kicker: 'AGENTIC CANVAS BRIEF',
      subtitle: '离线生成概念海报预览',
      highlights: ['结构清晰可读', '协同历史可追溯', '支持二次精修'],
      stats: [
        { label: '画布逻辑尺寸', value: '1200×800' },
        { label: '协作模式', value: '离线规划' },
      ],
    }
  }
  return {
    template: 'product-mindmap',
    title: `${topic}结构导图`,
    root: topic,
    branches: [
      { label: '核心输入', detail: '自然语言指令与选中上下文' },
      { label: '工具执行', detail: '原子事务校验与画布更新' },
      { label: '协同归因', detail: '本地、远端与 Agent 分源记录' },
    ],
    specs: [
      { label: '运行方式', value: '本地离线规划' },
      { label: '输出规范', value: '原子事务写入' },
    ],
  }
}

function extractSearchQuery(message: string): string {
  const stripped = message
    .replace(/^(请|帮我|麻烦)?(按关键词|用语义|混合)?(搜索|查找|定位|找一下|找出)/, '')
    .replace(/(相关的|有关的)?(元素|节点|卡片|图形|内容)$/g, '')
    .trim()
  if (stripped !== '') return stripped.slice(0, 60)
  return message.trim().slice(0, 60) || '流程'
}

function summarizeHistoryFocus(
  message: string,
): 'all' | 'who-changed-what' | 'version-summary' | 'report-copy' {
  if (/谁改|归因|协作者|贡献/.test(message)) return 'who-changed-what'
  if (/汇报|文案|周报/.test(message)) return 'report-copy'
  if (/版本|演进/.test(message)) return 'version-summary'
  return 'all'
}

function computeMissingConnections(
  snapshot: CanvasStoreSnapshot,
  preferSelection = true,
  preferredIds?: readonly string[],
): {
  readonly candidates: readonly CanvasElement[]
  readonly pairs: Array<{ readonly fromId: string; readonly toId: string }>
} {
  const elements = snapshot.document.elements
  const candidateIds =
    preferredIds !== undefined && preferredIds.length > 0 ? preferredIds : snapshot.selectedIds
  const selectedTargets = preferSelection
    ? candidateIds
        .map((id) => elements[id])
        .filter(
          (element): element is CanvasElement =>
            element !== undefined &&
            (element.type === 'text' || element.type === 'shape' || element.type === 'image') &&
            element.sceneId === undefined,
        )
    : []

  const pool =
    selectedTargets.length >= 2
      ? [...selectedTargets]
      : visibleFreeNodes(snapshot).filter((element) => element.type === 'shape')

  const sorted = [...pool].sort(
    (a, b) => a.position.x - b.position.x || a.position.y - b.position.y,
  )
  const existingEdges = new Set<string>()
  for (const element of Object.values(elements)) {
    if (element.type === 'connector') {
      existingEdges.add(`${element.fromId}=>${element.toId}`)
      existingEdges.add(`${element.toId}=>${element.fromId}`)
    }
  }

  const pairs: Array<{ readonly fromId: string; readonly toId: string }> = []
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const current = sorted[index]!
    const next = sorted[index + 1]!
    if (!existingEdges.has(`${current.id}=>${next.id}`)) {
      pairs.push({ fromId: current.id, toId: next.id })
    }
  }
  return { candidates: sorted, pairs }
}

function pickArrangeLayout(
  message: string,
  targets: readonly CanvasElement[],
): 'grid' | 'row' | 'column' {
  if (/网格|矩阵|方阵/.test(message)) return 'grid'
  if (/纵向|竖排|垂直|一列/.test(message)) return 'column'
  const totalWidth = targets.reduce((sum, item) => sum + item.size.width + 28, 0)
  if (targets.length >= 5 || totalWidth > MAX_SAFE_ROW_WIDTH) return 'grid'
  return 'row'
}

/** 创建离线智能动态规划器，注入 createMockRuntimeProvider({ planTurn }) 使用。 */
export function createSmartMockPlanner(deps: SmartMockPlannerDeps): MockTurnPlanner {
  return async function* smartMockPlan(
    ctx: MockTurnPlanContext,
  ): AsyncGenerator<MockDynamicStep, void, void> {
    const message = ctx.input.message.trim()
    let callSeq = 0
    const nextCall = (toolName: string, input: Readonly<Record<string, unknown>>): ToolCall => {
      callSeq += 1
      const prefix = ctx.episode.slice(0, 8) || 'mock'
      return { callId: `mock-${prefix}-${callSeq}`, toolName, input }
    }

    const sceneTemplate = detectSceneTemplate(message)

    // 1. 版本总结、多人归因与汇报文案（避免拦截「历史时间线」创作请求）
    const asksHistorySummary =
      /总结|汇报|谁改|变更|归因|改动|进版|(?:版本|修改|编辑)历史/.test(message) &&
      sceneTemplate === undefined
    if (asksHistorySummary) {
      const result = await ctx.callTool(
        nextCall('summarize_canvas_history', { focus: summarizeHistoryFocus(message) }),
      )
      if (!result.ok) {
        yield { kind: 'say', text: `历史总结调用未成功：${result.message}` }
        return
      }
      const refText = listElementCodeRefs(result.affectedIds)
      yield {
        kind: 'say',
        text:
          refText === ''
            ? (result.summary ?? '已完成画布历史总结。')
            : `${result.summary ?? '已完成画布历史总结。'}\n\n涉及存活元素：${refText}`,
      }
      return
    }

    // 2. 结构体检与可选一键修复（兼容单源规则引擎五类建议提示词，不劫持普通连线/排布选区指令）
    const isRuleSuggestion = RULE_ENGINE_SUGGESTION_RE.test(message)
    if (
      isRuleSuggestion ||
      /体检|诊断|健康|孤立|重叠|遮挡|层级混乱|流向混乱|双向.*环路|重复文案|重复文本|重复节点|空白图形/.test(
        message,
      )
    ) {
      const inspectResult = await ctx.callTool(nextCall('inspect_canvas', {}))
      if (!inspectResult.ok) {
        yield { kind: 'say', text: `画布体检失败：${inspectResult.message}` }
        return
      }

      const wantsAutoFix =
        isRuleSuggestion ||
        /修复|解决|补充连线|补线|拉开间距|重新规划|重新梳理|重新计算|补充清晰|补充明确|具体区分名称|清理重复|补齐/.test(
          message,
        )
      if (!wantsAutoFix) {
        const refText = listElementCodeRefs(inspectResult.affectedIds)
        yield {
          kind: 'say',
          text:
            refText === ''
              ? (inspectResult.summary ?? '画布结构状态良好。')
              : `${inspectResult.summary ?? ''}\n\n可点击定位问题元素：${refText}`,
        }
        return
      }

      const report = inspectResult.output as CanvasInspectionReport | undefined
      const findingKinds = new Set(report?.findings.map((finding) => finding.kind) ?? [])
      const fixNotes: string[] = []
      const fixedIds: string[] = []

      if (findingKinds.has('isolated-node')) {
        // 全图扫描会按 x 排序给每一对相邻自由图形补线;若直接全用,会把两个本来
        // 各自连通的集群在交界处桥接起来。这里只保留至少一端是规则引擎判定为
        // 孤立的图形,确保「孤立节点联通」不会改动既有拓扑。
        const isolatedIds = new Set(
          (report?.findings ?? [])
            .filter((finding) => finding.kind === 'isolated-node')
            .flatMap((finding) => finding.elementIds),
        )
        const { pairs } = computeMissingConnections(deps.getSnapshot(), false)
        const isolatedPairs = pairs.filter(
          (pair) => isolatedIds.has(pair.fromId) || isolatedIds.has(pair.toId),
        )
        if (isolatedPairs.length > 0) {
          const connectRes = await ctx.callTool(
            nextCall('connect_elements', { connections: isolatedPairs }),
          )
          if (connectRes.ok) {
            fixNotes.push(`已补充 ${isolatedPairs.length} 条流程连线`)
            fixedIds.push(...connectRes.affectedIds)
          }
        }
      }

      if (findingKinds.has('overlapping-elements') || findingKinds.has('hierarchy-disorder')) {
        const targets = visibleFreeNodes(deps.getSnapshot()).slice(0, 50)
        if (targets.length >= 2) {
          const layout = pickArrangeLayout(message, targets)
          const arrangeRes = await ctx.callTool(
            nextCall('arrange_elements', {
              elementIds: targets.map((item) => item.id),
              layout,
              gap: 36,
            }),
          )
          if (arrangeRes.ok) {
            fixNotes.push(`已按 ${layout} 重新排布 ${targets.length} 个元素`)
            fixedIds.push(...arrangeRes.affectedIds)
          }
        }
      }

      if (findingKinds.has('unnamed-shape')) {
        const emptyShapes = visibleFreeNodes(deps.getSnapshot()).filter(
          (item): item is ShapeElement => item.type === 'shape' && item.text.trim() === '',
        )
        if (emptyShapes.length > 0) {
          const updateRes = await ctx.callTool(
            nextCall('update_elements', {
              updates: emptyShapes.map((shape, idx) => ({
                elementId: shape.id,
                text: `功能节点 ${idx + 1}`,
              })),
            }),
          )
          if (updateRes.ok) {
            fixNotes.push(`已为 ${emptyShapes.length} 个空白图形补充名称`)
            fixedIds.push(...updateRes.affectedIds)
          }
        }
      }

      if (findingKinds.has('duplicate-content')) {
        const freeItems = visibleFreeNodes(deps.getSnapshot())
        const occupiedByType = new Map<string, Set<string>>()
        const textBuckets = new Map<string, CanvasElement[]>()
        for (const item of freeItems) {
          if (item.type !== 'shape' && item.type !== 'text') continue
          const normalized = item.text.trim()
          if (normalized === '') continue
          let occupied = occupiedByType.get(item.type)
          if (occupied === undefined) {
            occupied = new Set<string>()
            occupiedByType.set(item.type, occupied)
          }
          occupied.add(normalized)
          const bucketKey = `${item.type}:${normalized}`
          const bucket = textBuckets.get(bucketKey)
          if (bucket === undefined) textBuckets.set(bucketKey, [item])
          else bucket.push(item)
        }
        const renameUpdates: Array<{ readonly elementId: string; readonly text: string }> = []
        for (const group of textBuckets.values()) {
          const first = group[0]
          if (group.length < 2 || first === undefined) continue
          if (first.type !== 'shape' && first.type !== 'text') continue
          const baseText = first.text.trim()
          const occupied = occupiedByType.get(first.type) ?? new Set<string>()
          let branchIndex = 2
          for (let idx = 1; idx < group.length; idx += 1) {
            const target = group[idx]
            if (target === undefined) continue
            let nextText = `${baseText}（分支 ${branchIndex}）`
            while (occupied.has(nextText)) {
              branchIndex += 1
              nextText = `${baseText}（分支 ${branchIndex}）`
            }
            occupied.add(nextText)
            branchIndex += 1
            renameUpdates.push({
              elementId: target.id,
              text: nextText,
            })
          }
        }
        if (renameUpdates.length > 0) {
          const dupRes = await ctx.callTool(nextCall('update_elements', { updates: renameUpdates }))
          if (dupRes.ok) {
            fixNotes.push(`已为 ${renameUpdates.length} 个重复文案节点补充区分名称`)
            fixedIds.push(...dupRes.affectedIds)
          }
        }
      }

      if (fixNotes.length === 0) {
        yield {
          kind: 'say',
          text: inspectResult.summary ?? '画布暂无需自动修复的结构异常。',
        }
        return
      }

      const verifyResult = await ctx.callTool(nextCall('inspect_canvas', {}))
      const afterScore = verifyResult.ok
        ? (verifyResult.output as CanvasInspectionReport | undefined)?.score
        : undefined
      const uniqueIds = [...new Set(fixedIds)]
      yield {
        kind: 'say',
        text: `已完成体检并执行自动修复（${fixNotes.join('；')}）。${
          afterScore === undefined ? '' : `复检健康评分：${afterScore} 分。`
        }\n\n受影响元素：${listElementCodeRefs(uniqueIds)}`,
      }
      return
    }

    const mentionedIds = (deps.getMentionedIds?.() ?? []).filter(
      (id) => typeof id === 'string' && id.trim() !== '',
    )

    const isExplicitDeleteIntent =
      /^(?:(?:嗨[^，,。]*[，,]?)?(?:请|帮我|麻烦)?\s*)?(?:针对元素[^：:]+[：:]\s*)?(?:请|帮我|麻烦)?\s*(?:批量)?(?:删除|移除|清除|清空)/.test(
        message,
      )

    const hasExplicitToolIntent =
      sceneTemplate !== undefined ||
      isExplicitDeleteIntent ||
      /连接|连线|串联|整理|排布|排列|对齐|网格|横向|纵向|搜索|查找|定位|找一下/.test(message)

    const hasPoliteActionPrefix =
      /^(?:嗨.*麻烦|请|麻烦|能|可以|能否|能不能)?(?:帮我)?(?:针对元素[^：:]+[：:])?\s*(?:画|生成|创建|绘制|制作|新建|把|将|连接|连线|串联|整理|排布|排列|批量)?(?:删除|移除|清除|清空|用\s*(?:arrange_elements|connect_elements))?/.test(
        message,
      ) &&
      /^(?:嗨.*麻烦|请|麻烦|能|可以|能否|能不能)?(?:帮我)?(?:针对元素[^：:]+[：:])?\s*(?:画|生成|创建|绘制|制作|新建|把|将|连接|连线|串联|整理|排布|排列|批量删除|删除|移除|清除|清空|用\s*(?:arrange_elements|connect_elements))/.test(
        message,
      )

    const isExplicitReadOnlyInquiry =
      !/搜索|查找|定位|找一下/.test(message) &&
      !isExplicitDeleteIntent &&
      (/解释|介绍|说明一下|讲一下|为什么|为何|画布有什么|有哪些元素|几个元素|什么元素/.test(
        message,
      ) ||
        (!hasPoliteActionPrefix && /(?:怎么|如何|是否|有没有|吗[？?]?$|[？?]$)/.test(message)))

    // 3. 画布现状与选区/@ 提及问答（显式只读提问优先，避免误触发写工具改写画布）
    if (
      isExplicitReadOnlyInquiry ||
      (!hasExplicitToolIntent && /当前画布|选中.*(内容|元素)|针对元素/.test(message))
    ) {
      const snapshot = deps.getSnapshot()
      const elements = snapshot.document.elements
      const mentioned = mentionedIds
        .map((id) => elements[id])
        .filter((item): item is CanvasElement => item !== undefined)
      if (mentioned.length > 0) {
        const lines = mentioned.map((item) => `- ${formatElementRef(item)}（类型：${item.type}）`)
        yield {
          kind: 'say',
          text: `针对提及的 ${mentioned.length} 个画布元素：\n${lines.join('\n')}`,
        }
        return
      }
      const selected = snapshot.selectedIds
        .map((id) => elements[id])
        .filter((item): item is CanvasElement => item !== undefined)
      if (selected.length > 0) {
        const lines = selected.map((item) => `- ${formatElementRef(item)}（类型：${item.type}）`)
        yield {
          kind: 'say',
          text: `当前选中了 ${selected.length} 个画布元素：\n${lines.join('\n')}`,
        }
        return
      }
      const all = Object.values(elements)
      if (all.length === 0) {
        yield {
          kind: 'say',
          text: '当前画布为空，你可以直接发送“生成示例流程图”或“生成项目推进时间线”开始创作。',
        }
        return
      }
      const visible = all.filter((item) => item.type !== 'connector' && item.type !== 'scene')
      const connectors = all.filter((item) => item.type === 'connector')
      const preview = visible.slice(0, 6).map((item) => formatElementRef(item))
      yield {
        kind: 'say',
        text: `当前画布共有 ${visible.length} 个可见元素与 ${connectors.length} 条连线，包含：${preview.join('、')}。`,
      }
      return
    }

    // 3.5 显式删除指令（支持 @ 提及、选区或显式清空画布，触发真实 delete_elements 工具与批量删除保护）
    if (isExplicitDeleteIntent) {
      const snapshot = deps.getSnapshot()
      const elements = snapshot.document.elements
      const explicitPool =
        mentionedIds.length > 0
          ? mentionedIds
          : snapshot.selectedIds.length > 0
            ? snapshot.selectedIds
            : /清空|全部|所有/.test(message)
              ? Object.values(elements)
                  .filter((el) => el.sceneId === undefined && el.type !== 'connector')
                  .map((el) => el.id)
              : []
      const deleteIds = explicitPool.filter((id) => {
        const el = elements[id]
        return el !== undefined && el.sceneId === undefined
      })
      if (deleteIds.length === 0) {
        yield {
          kind: 'say',
          text: '请先选中、@ 提及待删除元素，或明确说明「清空全部元素」。',
        }
        return
      }
      const result = await ctx.callTool(nextCall('delete_elements', { elementIds: deleteIds }))
      yield {
        kind: 'say',
        text: result.ok
          ? `${result.summary ?? `已删除 ${deleteIds.length} 个元素`}。移除元素：${listElementCodeRefs(result.affectedIds)}`
          : `删除未执行：${result.message}`,
      }
      return
    }

    // 4. 节点连线意图（优先作用于 @ 提及目标，其次当前选区）
    if (/连接|连线|串联/.test(message)) {
      const { pairs } = computeMissingConnections(deps.getSnapshot(), true, mentionedIds)
      if (pairs.length === 0) {
        yield {
          kind: 'say',
          text: '当前没有可补充的新增节点连线（请至少准备 2 个未相连的图形/文本节点）。',
        }
        return
      }
      const result = await ctx.callTool(nextCall('connect_elements', { connections: pairs }))
      yield {
        kind: 'say',
        text: result.ok
          ? `${result.summary ?? `已创建 ${pairs.length} 条连线`}。新增连线：${listElementCodeRefs(result.affectedIds)}`
          : `连线未创建成功：${result.message}`,
      }
      return
    }

    // 5. 版面整理意图（优先作用于 @ 提及目标，其次当前选区）
    if (/整理|排布|排列|对齐|网格|横向|纵向/.test(message)) {
      const snapshot = deps.getSnapshot()
      const focusIds = mentionedIds.length > 0 ? mentionedIds : snapshot.selectedIds
      const selected = focusIds
        .map((id) => snapshot.document.elements[id])
        .filter(
          (item): item is CanvasElement =>
            item !== undefined &&
            item.type !== 'connector' &&
            item.type !== 'scene' &&
            item.sceneId === undefined,
        )
      const targets = (selected.length >= 2 ? selected : visibleFreeNodes(snapshot)).slice(0, 50)
      if (targets.length < 2) {
        yield {
          kind: 'say',
          text: '当前画布至少需要 2 个可排布的自由元素才能执行版面整理。',
        }
        return
      }
      const layout = pickArrangeLayout(message, targets)
      const result = await ctx.callTool(
        nextCall('arrange_elements', {
          elementIds: targets.map((item) => item.id),
          layout,
          gap: 32,
        }),
      )
      yield {
        kind: 'say',
        text: result.ok
          ? `${result.summary ?? '已完成元素整理'}。调整元素：${listElementCodeRefs(result.affectedIds)}`
          : `版面整理未成功：${result.message}`,
      }
      return
    }

    // 6. 元素搜索定位意图
    if (/搜索|查找|定位|找一下/.test(message)) {
      const query = extractSearchQuery(message)
      const result = await ctx.callTool(nextCall('search_elements', { query, limit: 8 }))
      if (!result.ok) {
        yield { kind: 'say', text: `检索未完成：${result.message}` }
        return
      }
      const refs = listElementCodeRefs(result.affectedIds)
      yield {
        kind: 'say',
        text:
          refs === ''
            ? (result.summary ?? '未检索到匹配元素。')
            : `${result.summary}\n\n快速定位：${refs}`,
      }
      return
    }

    // 7. 结构化场景生成意图（create_scene）
    if (sceneTemplate !== undefined) {
      const sceneResult: ToolExecutionResult = await ctx.callTool(
        nextCall('create_scene', buildSceneInput(sceneTemplate, message)),
      )
      if (sceneResult.ok) {
        yield {
          kind: 'say',
          text: `${sceneResult.summary ?? '已创建结构化场景'}。包含元素：${listElementCodeRefs(sceneResult.affectedIds)}`,
        }
        return
      }

      // 当现有非空画布占用了场景中心区时，改用防重叠小批量节点补充并如实说明
      const baseY = computeNextVerticalBaseY(deps.getSnapshot())
      const topic = extractTopicLabel(message, '新增主题模块')
      const fallbackResult = await ctx.callTool(
        nextCall(
          'create_elements',
          buildFlowElementsPayload(
            `${topic}（补充模块）`,
            [`${topic} · 要点一`, `${topic} · 要点二`, `${topic} · 要点三`],
            baseY,
            false,
          ),
        ),
      )
      yield {
        kind: 'say',
        text: fallbackResult.ok
          ? `检测到当前画布区域已被占用（${sceneResult.message}），已在下方安全区域 y=${baseY} 补充模块节点：${listElementCodeRefs(fallbackResult.affectedIds)}`
          : `场景创建未成功：${fallbackResult.message}`,
      }
      return
    }

    // 8. 流程图 / 架构图 / 默认创建意图（保持空白画布首轮 6 元素行为并支持非空画布防重叠追加）
    const snapshot = deps.getSnapshot()
    const isBlank = Object.keys(snapshot.document.elements).length === 0
    if (isBlank) {
      yield {
        kind: 'say',
        text: '你好,我是 Mock Agent。这次会通过真实工具链路创建一条三步流程,请看画布与「工具执行」记录。',
      }
      const result = await ctx.callTool(
        nextCall(
          'create_elements',
          buildFlowElementsPayload(
            'Mock 示例流程',
            ['用户指令', 'Agent 推理', '画布更新'],
            70,
            true,
          ),
        ),
      )
      yield {
        kind: 'say',
        text: result.ok
          ? '已通过 C 的 registry 创建 6 个元素;执行记录里的元素 chip 可点击定位到画布。'
          : `创建未成功：${result.message}`,
      }
      return
    }

    const baseY = computeNextVerticalBaseY(snapshot)
    const topic = extractTopicLabel(message, '扩展流程')
    const appendResult = await ctx.callTool(
      nextCall(
        'create_elements',
        buildFlowElementsPayload(topic, ['需求输入', '处理执行', '结果输出'], baseY, false),
      ),
    )
    yield {
      kind: 'say',
      text: appendResult.ok
        ? `已在现有元素下方安全区域（y=${baseY}）追加创建 ${appendResult.affectedIds.length} 个元素：${listElementCodeRefs(appendResult.affectedIds)}`
        : `追加创建未成功：${appendResult.message}`,
    }
  }
}
