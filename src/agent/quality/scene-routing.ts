/**
 * 结构化场景路由门禁（创意自由 + 快捷模板双轨模式）。
 *
 * 历史版本会在命中结构关键词时硬拦截 create_elements；现已解除硬拦截，
 * 把版式与创意选择权交还模型：模型既可自由使用 create_elements（配合内置
 * layout / autoSize / avoidOverlap 护航），也可按需选用 create_scene 快捷模板。
 * 保留纯函数签名与意图探测函数，便于审计、提示与平滑兼容既有装配。
 */

import type { ToolCall } from '../../shared/tool-protocol'
import type { CanvasSummary } from '../context/types'

export type ToolGuardResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly code: 'invalid_params' }

/** 兼容导出常量：历史批量阈值 */
export const STRUCTURED_ELEMENT_THRESHOLD = 8

export interface SceneIntent {
  readonly template: 'timeline' | 'comparison-table' | 'mindmap' | 'product-mindmap'
  readonly label: string
}

const INTENTS: readonly { readonly pattern: RegExp; readonly intent: SceneIntent }[] = [
  {
    pattern: /时间线|时间轴|大事记|历程|历史|赛事|对决/,
    intent: { template: 'timeline', label: '时间线' },
  },
  {
    pattern: /横评|对比|参数表|参数对比|选购|多产品|多型号/,
    intent: { template: 'comparison-table', label: '横评对比' },
  },
  {
    pattern: /思维导图|脑图|知识图谱|知识体系|知识框架|信息架构|导图/,
    intent: { template: 'mindmap', label: '思维导图' },
  },
  {
    pattern: /结构图|架构图|分层|模块图/,
    intent: { template: 'product-mindmap', label: '结构图' },
  },
]

const TOPOLOGY_FLOW_PATTERN = /调用关系|调用链|数据流|流向|连线|消息队列/

/** 软意图探测：可供规划器或推荐系统参考，但不用于硬拦截自由建图 */
export function detectSuggestedSceneIntent(input: string): SceneIntent | undefined {
  const matched = INTENTS.find((entry) => entry.pattern.test(input))?.intent
  if (
    (matched?.template === 'product-mindmap' || matched?.template === 'mindmap') &&
    TOPOLOGY_FLOW_PATTERN.test(input)
  ) {
    return undefined
  }
  return matched
}

/** 只识别明确的连续编号或总数。建议区间、局部步骤引用沿用自由生成。 */
function requestedSequenceSteps(input: string): number | undefined {
  for (const clause of input.normalize('NFKC').split(/[，,。；;\n]/)) {
    if (
      /建议|大约|大概|左右|大致|尽量|最好|可选|可用|约为?\s*\d|以内|至少|至多|最多|不少于|不超过|任选|不必|无需|不要|不要求|范围|控制在|之间|上下|均可|即可/.test(
        clause,
      )
    )
      continue
    const count =
      /(?:严格(?:按|限制为)?|恰好|正好|共计?|总计|限定为|固定为|必须是|只(?:能)?用|分为)\s*(\d{1,2})\s*步/.exec(
        clause,
      )
    const numbered = /(?<![\d.])1\s*[~至到–—-]\s*(\d{1,2})\s*步/.exec(clause)
    const steps = Number((count ?? numbered)?.[1])
    if (steps >= 1 && steps <= 40) return steps
  }
  return undefined
}

/** 明确要求续画原有时序时，拦下会脱离原生命线的新图，向模型反馈可直接使用的追加入口。 */
export function guardSceneRouting(
  call: ToolCall,
  input: string,
  createdBefore = 0,
  sequence?: CanvasSummary['sequence'],
): ToolGuardResult {
  void createdBefore
  if (call.toolName !== 'create_elements' && call.toolName !== 'create_scene') return { ok: true }
  const append = /追加|补充|新增|添加|加上|接着|继续|补上|再加|扩展/.test(input)
  const inSequence = /时序|生命线|角色.{0,4}(?:纵列|列对齐)|原图.{0,8}消息/.test(input)
  const separate = /另(?:起|建|画|外)|单独|独立|泳道图|矩阵图|便签|说明卡|新建|新图|图外|旁注/.test(
    input,
  )
  if (sequence && append && inSequence && !separate) {
    return {
      ok: false,
      code: 'invalid_params',
      message:
        '请沿已有时序图追加，调用 reflow_scene，sceneId=' +
        sequence.sceneId +
        '，appendMessages 只传新增消息，from 和 to 使用参与者原名 ' +
        sequence.participants.join('、') +
        '，text 省略序号。',
    }
  }
  if (!append && call.toolName === 'create_scene' && call.input.template === 'sequence') {
    const steps = requestedSequenceSteps(input)
    const messages = call.input.messages
    if (steps && Array.isArray(messages) && messages.length !== steps) {
      return {
        ok: false,
        code: 'invalid_params',
        message:
          '用户明确要求 ' +
          steps +
          ' 步，当前有 ' +
          messages.length +
          ' 条。请重新提交 create_scene，messages 恰好 ' +
          steps +
          ' 条，保留原角色和关键顺序。每条 from 和 to 须为不同参与者，角色内部操作并入相邻消息，text 省略序号。',
      }
    }
  }
  return { ok: true }
}
