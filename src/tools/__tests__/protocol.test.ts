import { describe, expect, it } from 'vitest'
import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
  ToolExecutionSuccess,
} from '../protocol'
import { toToolResultPayload } from '../protocol'
import type { AttributedTransaction } from '../transaction'

/** 示例工具定义:仅验证协议形状可实例化,不是内置工具实现(五工具属于 M1/M2) */
const sampleTool: ToolDefinition = {
  name: 'create_elements',
  description: '根据用户意图批量创建文本、图形或连线元素',
  inputSchema: {
    type: 'object',
    properties: {
      elements: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            tempId: { type: 'string', description: '调用内临时引用,以 tmp- 开头' },
            kind: { type: 'string', enum: ['text', 'shape', 'connector'] },
          },
          required: ['tempId', 'kind'],
        },
      },
    },
    required: ['elements'],
    additionalProperties: false,
  },
}

const sampleTransaction: AttributedTransaction = {
  id: 'txn-1',
  origin: 'agent',
  actorId: 'agent-main',
  episode: 'ep-1',
  hlc: { physical: 1759800000000, counter: 3 },
  operations: [{ kind: 'create', element: { id: 'elem-1', type: 'text' } }],
}

const success: ToolExecutionSuccess = {
  ok: true,
  toolName: 'create_elements',
  callId: 'call-1',
  affectedIds: ['elem-1', 'elem-2'],
  transaction: sampleTransaction,
  summary: '已创建 2 个元素',
}

const failure: ToolExecutionFailure = {
  ok: false,
  toolName: 'create_elements',
  callId: 'call-1',
  code: 'invalid_params',
  message: '第 1 个元素文本为空:请为文本元素提供非空 text 字段',
  path: '/elements/0/text',
}

describe('工具描述 schema(D11)', () => {
  it('ToolDefinition 形状完整:name/description/inputSchema 三要素齐备', () => {
    expect(sampleTool.name).toMatch(/^[a-z][a-z0-9_]*$/)
    expect(sampleTool.description.length).toBeGreaterThan(0)
    expect(sampleTool.inputSchema.type).toBe('object')
  })

  it('工具定义可 JSON 序列化往返:provider 翻译层拿到的是纯数据', () => {
    const round: ToolDefinition = JSON.parse(JSON.stringify(sampleTool))
    expect(round).toEqual(sampleTool)
  })
})

describe('归因事务结构(D14)', () => {
  it('事务可 JSON 序列化,HLC 的 physical/counter 各自为整数', () => {
    const round: AttributedTransaction = JSON.parse(JSON.stringify(sampleTransaction))
    expect(round.hlc.physical).toBeTypeOf('number')
    expect(round.hlc.counter).toBeTypeOf('number')
    expect(round.operations).toHaveLength(1)
  })
})

describe('执行结果与错误回传(spec)', () => {
  it('成功结果 payload 携带 affectedIds 与摘要(D13)', () => {
    const payload = toToolResultPayload(success)
    expect(payload).toEqual({
      ok: true,
      toolName: 'create_elements',
      affectedIds: ['elem-1', 'elem-2'],
      summary: '已创建 2 个元素',
    })
    expect(() => JSON.stringify(payload)).not.toThrow()
  })

  it('失败结果 payload 携带错误码、自纠提示与出错位置', () => {
    const payload = toToolResultPayload(failure)
    expect(payload).toEqual({
      ok: false,
      toolName: 'create_elements',
      code: 'invalid_params',
      message: failure.message,
      path: '/elements/0/text',
    })
  })

  it('判别字段 ok 可区分联合类型的两个分支', () => {
    const results: ToolExecutionResult[] = [success, failure]
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toHaveLength(1)
  })

  it('dry-run 两种出口:plan 与 error', () => {
    const plan: DryRunResult = {
      kind: 'plan',
      plan: {
        toolName: 'create_elements',
        callId: 'call-2',
        creates: [{ id: 'elem-9', type: 'text', data: { text: '示例' } }],
        updates: [],
        deletes: [],
      },
    }
    const error: DryRunResult = { kind: 'error', error: failure }
    expect(plan.kind).toBe('plan')
    expect(error.kind).toBe('error')
    if (plan.kind === 'plan') {
      expect(plan.plan.creates[0]?.id).toBe('elem-9')
    }
  })

  it('ToolCall 携带 callId/toolName/input 三要素', () => {
    const call: ToolCall = { callId: 'c1', toolName: 'create_elements', input: { elements: [] } }
    expect(call.callId).toBe('c1')
  })
})
