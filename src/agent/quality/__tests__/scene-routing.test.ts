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
  const login = {
    callId: 'login',
    toolName: 'create_scene',
    input: {
      template: 'sequence',
      messages: Array.from({ length: 12 }, () => ({ from: 'A', to: 'B', text: '消息' })),
    },
  }

  it.each([
    ['绘制五角色时序交互图，清晰标出 1~8 步挑战码生成、签名校验与 Token 签发顺序。', 8],
    ['时序图要求严格 6 步', 6],
    ['时序图按 1～10 步编号', 10],
    ['按 1 到 15 步标明顺序', 15],
  ] as const)('新建时序场景遵守明示步数 %s', (input, count) => {
    const result = guardSceneRouting(login, input)
    if (result.ok) throw new Error('应要求按明示数量纠正')
    expect(result.message).toContain('恰好 ' + count + ' 条')
    expect(result.message).toContain('不同参与者')
    const corrected = {
      ...login,
      input: {
        ...login.input,
        messages: Array.from({ length: count }, () => login.input.messages[0]),
      },
    }
    expect(guardSceneRouting(corrected, input).ok).toBe(true)
    expect(guardSceneRouting({ ...login, toolName: 'reflow_scene' }, input).ok).toBe(true)
    expect(
      guardSceneRouting({ ...login, input: { ...login.input, template: 'timeline' } }, input).ok,
    ).toBe(true)
  })

  it.each([
    '建议 1~8 步',
    '控制在 1~8 步之间',
    '1 到 8 步均可',
    '控制在 5~8 步左右',
    '1~8 步以内',
    '无需严格 8 步',
    '继续追加严格 2 步',
    '按 11-18 步编号',
    '画一张五角色时序图',
    '至少 8 步',
  ])('数量或范围不适用于新图硬约束时放行 %s', (input) => {
    expect(guardSceneRouting(login, input).ok).toBe(true)
  })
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
