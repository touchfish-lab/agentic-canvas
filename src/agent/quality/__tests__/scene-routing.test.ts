import { describe, expect, it } from 'vitest'
import type { ToolCall } from '../../../shared/tool-protocol'
import { STRUCTURED_ELEMENT_THRESHOLD, guardSceneRouting } from '../scene-routing'

function call(elements: number, toolName = 'create_elements'): ToolCall {
  return {
    callId: 'call-1',
    toolName,
    input: { elements: Array.from({ length: elements }, (_, index) => ({ id: `e${index}` })) },
  }
}

describe('guardSceneRouting', () => {
  it('结构化时间线请求 + 批量散元素 -> 拒绝并指向 timeline', () => {
    const result = guardSceneRouting(call(8), '做一个林李大战时间线')
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toContain('create_scene')
    expect(result.message).toContain('timeline')
    expect(result.message).toContain('8 个散元素')
  })

  it('横评/结构图路由到对应模板，海报请求不再被结构化路由拦截', () => {
    const cases = [
      ['做 7 款球拍横评', 'comparison-table'],
      ['画一个三层架构图', 'product-mindmap'],
    ] as const
    for (const [prompt, template] of cases) {
      const result = guardSceneRouting(call(8), prompt)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain(template)
    }
    expect(guardSceneRouting(call(8), '做一张产品海报').ok).toBe(true)
  })

  it('小范围补充/非结构化请求/非 create_elements 不拦截', () => {
    expect(guardSceneRouting(call(STRUCTURED_ELEMENT_THRESHOLD - 1), '时间线里补一个节点').ok).toBe(
      true,
    )
    expect(guardSceneRouting(call(20), '把画布上的元素整体向右移动').ok).toBe(true)
    expect(guardSceneRouting(call(20, 'update_elements'), '时间线').ok).toBe(true)
  })

  it('明确要求调用关系/连线/数据流拓扑的架构图放行自由 create_elements (#281)', () => {
    expect(
      guardSceneRouting(
        call(10),
        '帮我画一个微服务电商系统的架构图，包含用户端、API网关、订单服务和数据库，用连线标明调用关系',
      ).ok,
    ).toBe(true)
    expect(guardSceneRouting(call(10), '画一个支付系统数据流架构图并加入消息队列').ok).toBe(true)
  })
})
