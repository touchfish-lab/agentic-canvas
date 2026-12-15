import { describe, expect, it } from 'vitest'
import type { ToolCall } from '../../../shared/tool-protocol'
import {
  detectSuggestedSceneIntent,
  guardSceneRouting,
  STRUCTURED_ELEMENT_THRESHOLD,
} from '../scene-routing'

function call(elements: number, toolName = 'create_elements'): ToolCall {
  return {
    callId: 'call-1',
    toolName,
    input: { elements: Array.from({ length: elements }, (_, index) => ({ id: `e${index}` })) },
  }
}

describe('guardSceneRouting（创意自由 + 快捷模板双轨模式）', () => {
  it('不再硬拦截 create_elements，允许模型自由创作导图、架构图、时间线与横评', () => {
    const prompts = [
      '做一个林李大战时间线',
      '做 7 款球拍横评',
      '画一个计算机网络的思维导图',
      '画一个三层架构图',
      '做一张产品海报',
      '把画布上的元素整体向右移动',
    ]
    for (const prompt of prompts) {
      expect(guardSceneRouting(call(STRUCTURED_ELEMENT_THRESHOLD + 4), prompt).ok).toBe(true)
    }
    expect(guardSceneRouting(call(20, 'update_elements'), '时间线').ok).toBe(true)
  })

  it('detectSuggestedSceneIntent 保留软意图识别并自动放行拓扑调用链架构图', () => {
    expect(detectSuggestedSceneIntent('做一个林李大战时间线')?.template).toBe('timeline')
    expect(detectSuggestedSceneIntent('做 7 款球拍横评')?.template).toBe('comparison-table')
    expect(detectSuggestedSceneIntent('画一个计算机网络的思维导图')?.template).toBe('mindmap')
    expect(detectSuggestedSceneIntent('画一个三层架构图')?.template).toBe('product-mindmap')
    expect(
      detectSuggestedSceneIntent(
        '帮我画一个微服务电商系统的架构图，包含用户端、API网关、订单服务和数据库，用连线标明调用关系',
      ),
    ).toBeUndefined()
  })
})
