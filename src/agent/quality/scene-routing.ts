/**
 * 结构化场景路由门禁。
 *
 * 模型有时会绕过 create_scene,用 create_elements 拼时间线/横评/结构图。
 * 这里在工具执行前拦截:结构化意图 + 批量元素 => 明确要求改用 create_scene。
 * 纯函数,便于在 harness 层复用与单测。
 */

import type { ToolCall } from '../../shared/tool-protocol'

export type ToolGuardResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly code: 'invalid_params' }

/** 批量阈值:低于这个数量允许作为局部补充,不拦截。 */
export const STRUCTURED_ELEMENT_THRESHOLD = 8

interface SceneIntent {
  readonly template: 'timeline' | 'comparison-table' | 'product-mindmap'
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
    pattern: /结构图|架构图|思维导图|脑图|信息架构|分层|模块图/,
    intent: { template: 'product-mindmap', label: '结构图' },
  },
]

/** 明确要求节点间调用链路/连线/数据流拓扑的架构图不适合强塞入单根 product-mindmap 模板 */
const TOPOLOGY_FLOW_PATTERN = /调用关系|调用链|数据流|流向|连线|消息队列/

function sceneIntent(input: string): SceneIntent | undefined {
  const matched = INTENTS.find((entry) => entry.pattern.test(input))?.intent
  if (matched?.template === 'product-mindmap' && TOPOLOGY_FLOW_PATTERN.test(input)) {
    return undefined
  }
  return matched
}

function elementCount(call: ToolCall): number {
  const raw = call.input.elements
  return Array.isArray(raw) ? raw.length : 0
}

/**
 * create_elements 的结构化路由门禁。
 * 只在「用户本轮明确要求结构化场景」且「一次创建 >= 8 个元素」时拒绝;
 * 小范围补充仍允许走 create_elements。
 */
export function guardSceneRouting(
  call: ToolCall,
  input: string,
  createdBefore = 0,
): ToolGuardResult {
  if (call.toolName !== 'create_elements') return { ok: true }
  const intent = sceneIntent(input)
  if (intent === undefined) return { ok: true }
  const count = elementCount(call)
  if (createdBefore + count < STRUCTURED_ELEMENT_THRESHOLD) return { ok: true }
  return {
    ok: false,
    code: 'invalid_params',
    message:
      `检测到「${intent.label}」结构化请求,但 create_elements 本轮累计要创建 ` +
      `${createdBefore + count} 个散元素;已拦截以避免布局不可控。` +
      `请改用 create_scene,template=${intent.template},只提供标题/事件/行列/图片等语义内容,不要手写坐标。`,
  }
}
