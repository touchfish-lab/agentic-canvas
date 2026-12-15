/**
 * 结构化场景路由门禁（创意自由 + 快捷模板双轨模式）。
 *
 * 历史版本会在命中结构关键词时硬拦截 create_elements；现已解除硬拦截，
 * 把版式与创意选择权交还模型：模型既可自由使用 create_elements（配合内置
 * layout / autoSize / avoidOverlap 护航），也可按需选用 create_scene 快捷模板。
 * 保留纯函数签名与意图探测函数，便于审计、提示与平滑兼容既有装配。
 */

import type { ToolCall } from '../../shared/tool-protocol'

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

/**
 * 双轨放行门禁：不再强制拒绝 create_elements 自由创作。
 * 保留既有调用签名以兼容 Harness 装配与单测。
 */
export function guardSceneRouting(
  _call: ToolCall,
  _input: string,
  createdBefore = 0,
): ToolGuardResult {
  void createdBefore
  return { ok: true }
}
