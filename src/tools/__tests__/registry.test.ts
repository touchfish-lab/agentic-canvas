import Ajv from 'ajv'
import { describe, expect, it, vi } from 'vitest'
import { createBuiltinToolRegistry } from '../builtin'
import { validateSchema } from '../validate'
import type { ToolCall, ToolDefinition } from '../protocol'
import {
  ToolExecutionAbort,
  createToolRegistry,
  type BuiltinToolRegistry,
  type BuiltinToolHandler,
  type ToolExecutionContext,
  type ToolHandler,
} from '../registry'
import { createMemoryStore, type MemoryStore } from '../memory-store'
import { createTempIdScope } from '../temp-id'
import type { AttributedTransaction } from '../transaction'

/** 测试用工具:结构校验要求必填 message;execute 会真实写 store,dryRun 只出计划。 */
const echoTool: ToolDefinition = {
  name: 'echo',
  description: '测试用回显工具',
  inputSchema: {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
    additionalProperties: false,
  },
}

const sampleTx = (overwrites: Partial<AttributedTransaction> = {}): AttributedTransaction => ({
  id: 'txn-sample',
  origin: 'agent',
  actorId: 'agent-test',
  episode: 'ep-test',
  hlc: { physical: 1759800000000, counter: 0 },
  operations: [],
  ...overwrites,
})

/** 构造执行上下文:内存 store + 顺序 ID 分配器,便于断言「画布是否变化」。 */
const makeCtx = (): { ctx: ToolExecutionContext; store: MemoryStore } => {
  const store = createMemoryStore()
  let n = 0
  const ctx: ToolExecutionContext = {
    actorId: 'agent-test',
    episode: 'ep-test',
    store,
    tempIds: createTempIdScope(() => `elem-${++n}`),
  }
  return { ctx, store }
}

const call = (input: Record<string, unknown>, toolName = 'echo'): ToolCall => ({
  callId: 'call-1',
  toolName,
  input,
})

describe('内置写工具的模型声明、预检和提交一致', () => {
  // 用独立的标准实现校验 registry.list() 输出，避免两端共用同一处校验缺陷。
  const standard = new Ajv({ ownProperties: true })

  it('从创建无标签连线到路径高亮、普通更新、连接、排版和删除均接受有效输入', async () => {
    const registry = createBuiltinToolRegistry()
    const { ctx } = makeCtx()
    const tools = registry.list()
    async function submit(name: string, input: Record<string, unknown>) {
      const schema = tools.find((tool) => tool.name === name)!.inputSchema
      expect(standard.validate(schema, input)).toBe(true)
      expect(validateSchema(input, schema)).toEqual([])
      const request = call(input, name)
      expect((await registry.dryRun(request, ctx)).kind).toBe('plan')
      const result = await registry.execute(request, ctx)
      if (!result.ok) throw new Error(result.message)
      return result.affectedIds
    }

    const [fromId, toId] = await submit('create_elements', {
      layout: 'layered-lr',
      elements: [
        { kind: 'text', tempId: 'tmp-a', text: '甲' },
        { kind: 'shape', tempId: 'tmp-b', text: '乙' },
        { kind: 'connector', tempId: 'tmp-line', fromTempId: 'tmp-a', toTempId: 'tmp-b' },
      ],
    })
    await submit('update_elements', { updates: [], highlightPath: [fromId, toId] })
    await submit('update_elements', { updates: [{ elementId: fromId, text: '丙' }] })
    await submit('connect_elements', { connections: [{ fromId, toId, text: '新关系' }] })
    await submit('arrange_elements', { layout: 'row', elementIds: [fromId, toId] })
    await submit('delete_elements', { elementIds: [fromId, toId] })
  })

  it.each([
    ['create_elements', { elements: [] }, '/elements'],
    ['create_elements', { elements: [{ tempId: 'tmp-a', text: '甲' }] }, '/elements/0/kind'],
    ['create_elements', { elements: [{ kind: 'text', tempId: 'tmp-a' }] }, '/elements/0/text'],
    ['create_elements', { elements: [{ kind: 'shape', tempId: 'tmp-a' }] }, '/elements/0/text'],
    [
      'create_elements',
      {
        elements: [
          {
            kind: 'connector',
            tempId: 'tmp-c',
            fromTempId: 'tmp-a',
            toTempId: 'tmp-b',
            style: { arrowEnd: 'false' },
          },
        ],
      },
      '/elements/0/style/arrowEnd',
    ],
    [
      'create_elements',
      { elements: [{ kind: 'connector', tempId: 'tmp-c', text: '关系', toTempId: 'tmp-a' }] },
      '/elements/0/fromTempId',
    ],
    [
      'create_elements',
      { elements: [{ kind: 'connector', tempId: 'tmp-c', fromTempId: 'tmp-a' }] },
      '/elements/0/toTempId',
    ],
    ['update_elements', { updates: [] }, '/updates'],
    ['update_elements', { highlightPath: ['a'] }, '/updates'],
    ['update_elements', { updates: [], highlightPath: [] }, '/updates'],
    ['update_elements', { updates: [{ text: '甲' }] }, '/updates/0/elementId'],
    ['update_elements', { updates: [{ elementId: 'a' }] }, '/updates/0'],
    [
      'update_elements',
      { updates: [{ elementId: 'a', style: { arrowStart: 1 } }] },
      '/updates/0/style/arrowStart',
    ],
    ['connect_elements', { connections: [] }, '/connections'],
    ['connect_elements', { connections: [{ fromId: 'a' }] }, '/connections/0/toId'],
    [
      'connect_elements',
      { connections: [{ fromId: 'a', toId: 'b', style: { arrowStart: 'true' } }] },
      '/connections/0/style/arrowStart',
    ],
    [
      'connect_elements',
      { connections: Array(51).fill({ fromId: 'a', toId: 'b' }) },
      '/connections',
    ],
    ['arrange_elements', { layout: 'grid', elementIds: ['a'] }, '/elementIds'],
    ['arrange_elements', { layout: 'grid', elementIds: ['a', 'a'] }, '/elementIds/1'],
    ['arrange_elements', { layout: 'grid', elementIds: Array(51).fill('a') }, '/elementIds'],
    ['arrange_elements', { layout: 'grid', elementIds: ['a', 'b'], columns: 1.5 }, '/columns'],
    ['delete_elements', { elementIds: [] }, '/elementIds'],
    ['delete_elements', { elementIds: ['a', 'a'] }, '/elementIds/1'],
    ['delete_elements', { elementIds: ['a'], constructor: '意外字段' }, '/constructor'],
    ['create_scene', { template: 'mindmap', title: '导图' }, '/branches'],
    [
      'create_scene',
      {
        template: 'product-mindmap',
        title: '产品图',
        branches: [{ label: '甲' }, { label: '乙' }],
      },
      '/root',
    ],
    [
      'create_scene',
      {
        template: 'product-mindmap',
        title: '产品图',
        root: '产品',
        branches: [{ label: '甲' }, { label: '乙' }],
      },
      '/specs',
    ],
  ] as const)('%s 拒绝 %j 并定位 %s', async (toolName, input, path) => {
    const registry = createBuiltinToolRegistry()
    const { ctx, store } = makeCtx()
    const schema = registry.list().find((item) => item.name === toolName)!.inputSchema
    const request = call(input, toolName)
    expect(standard.validate(schema, input)).toBe(false)
    const first = validateSchema(input, schema)[0]
    expect(first?.path).toBe(path)
    const result = await registry.execute(request, ctx)
    expect(result).toMatchObject({ ok: false, code: 'invalid_params', ...first })
    expect(await registry.dryRun(request, ctx)).toEqual({ kind: 'error', error: result })
    expect(store.getTransactions()).toHaveLength(0)
    expect(ctx.tempIds.bindings().size).toBe(0)
  })
})

describe('注册管理(任务 1.1)', () => {
  it('重名注册被拒绝:抛错且原注册项保持不变', () => {
    const registry = createToolRegistry()
    registry.register(echoTool, { execute: vi.fn(), dryRun: vi.fn() })
    expect(() => registry.register(echoTool, { execute: vi.fn(), dryRun: vi.fn() })).toThrow(/重名/)
    expect(registry.list()).toHaveLength(1)
  })

  it('unregister 返回是否确实移除,has 与 list 同步', () => {
    const registry = createToolRegistry()
    registry.register(echoTool, { execute: vi.fn(), dryRun: vi.fn() })
    expect(registry.has('echo')).toBe(true)
    expect(registry.unregister('echo')).toBe(true)
    expect(registry.unregister('echo')).toBe(false)
    expect(registry.has('echo')).toBe(false)
    expect(registry.list()).toEqual([])
  })

  it('非法 handler 形态在注册期快速失败', () => {
    const registry = createToolRegistry()
    expect(() => registry.register(echoTool, {} as unknown as ToolHandler)).toThrow(/handler/)
  })
})

describe('execute 错误映射(任务 1.1 / 1.2,design M1-D)', () => {
  it('未知工具名 → unknown_tool,错误回传 callId 与工具名', async () => {
    const registry = createToolRegistry()
    const { ctx, store } = makeCtx()
    const result = await registry.execute(call({ message: 'hi' }, 'no_such_tool'), ctx)
    expect(result).toMatchObject({
      ok: false,
      toolName: 'no_such_tool',
      callId: 'call-1',
      code: 'unknown_tool',
    })
    expect(store.getTransactions()).toHaveLength(0)
  })

  it('入参缺必填字段 → invalid_params + 首个 issue 的 JSON Pointer,且不触达 handler', async () => {
    const registry = createToolRegistry()
    const handler = { execute: vi.fn(), dryRun: vi.fn() }
    registry.register(echoTool, handler)
    const { ctx, store } = makeCtx()
    const result = await registry.execute(call({}, 'echo'), ctx)
    expect(result).toMatchObject({ ok: false, code: 'invalid_params', path: '/message' })
    expect(handler.execute).not.toHaveBeenCalled()
    expect(store.getTransactions()).toHaveLength(0)
  })

  it('入参含未知字段(additionalProperties: false)同样拒绝', async () => {
    const registry = createToolRegistry()
    const handler = { execute: vi.fn(), dryRun: vi.fn() }
    registry.register(echoTool, handler)
    const { ctx } = makeCtx()
    const result = await registry.execute(call({ message: 'hi', extra: 1 }), ctx)
    expect(result).toMatchObject({ ok: false, code: 'invalid_params', path: '/extra' })
    expect(handler.execute).not.toHaveBeenCalled()
  })

  it('handler 抛 ToolExecutionAbort → execution_failed;其余异常 → internal_error', async () => {
    const registry: BuiltinToolRegistry = createToolRegistry()
    const { ctx } = makeCtx()

    const abortHandler: BuiltinToolHandler = {
      execute: vi.fn().mockRejectedValue(new ToolExecutionAbort('store 拒绝写入')),
      dryRun: vi.fn(),
    }
    registry.register({ ...echoTool, name: 'abort_tool' }, abortHandler)
    const aborted = await registry.execute(call({ message: 'x' }, 'abort_tool'), ctx)
    expect(aborted).toMatchObject({
      ok: false,
      code: 'execution_failed',
      message: 'store 拒绝写入',
    })

    const crashHandler: BuiltinToolHandler = {
      execute: vi.fn().mockRejectedValue(new Error('意外崩溃')),
      dryRun: vi.fn(),
    }
    registry.register({ ...echoTool, name: 'crash_tool' }, crashHandler)
    const crashed = await registry.execute(call({ message: 'x' }, 'crash_tool'), ctx)
    expect(crashed).toMatchObject({ ok: false, code: 'internal_error' })
    expect(crashed.ok === false && crashed.message).toContain('意外崩溃')
  })

  it('handler 返回的结果统一覆写为注册名与 callId(错误包装必含归位信息)', async () => {
    const registry = createToolRegistry()
    const handler: BuiltinToolHandler = {
      execute: vi.fn().mockResolvedValue({
        ok: true,
        toolName: '写错的名字',
        callId: '写错的调用',
        affectedIds: [],
        transaction: sampleTx(),
      }),
      dryRun: vi.fn(),
    }
    registry.register(echoTool, handler)
    const { ctx } = makeCtx()
    const result = await registry.execute(call({ message: 'hi' }), ctx)
    expect(result).toMatchObject({ ok: true, toolName: 'echo', callId: 'call-1', affectedIds: [] })
  })
})

describe('无旁路约束(spec:任何调用方都经过校验)', () => {
  it('校验失败时 handler 不可达;校验通过后才被调用一次', async () => {
    const registry = createToolRegistry()
    const handler = { execute: vi.fn(), dryRun: vi.fn() }
    registry.register(echoTool, handler)
    const { ctx } = makeCtx()

    await registry.execute(call({}, 'echo'), ctx)
    await registry.dryRun(call({}, 'echo'), ctx)
    expect(handler.execute).not.toHaveBeenCalled()
    expect(handler.dryRun).not.toHaveBeenCalled()

    await registry.execute(call({ message: 'ok' }), ctx)
    expect(handler.execute).toHaveBeenCalledTimes(1)
  })

  it('list() 返回深拷贝:篡改拿到的定义无法削弱注册表内的校验', async () => {
    const registry = createToolRegistry()
    const handler = { execute: vi.fn(), dryRun: vi.fn() }
    registry.register(echoTool, handler)
    const { ctx } = makeCtx()

    const exposed = registry.list()[0]
    expect(exposed).toBeDefined()
    const mutableSchema = exposed?.inputSchema as unknown as { required?: string[] }
    mutableSchema.required = []
    const result = await registry.execute(call({}, 'echo'), ctx)
    expect(result).toMatchObject({ ok: false, code: 'invalid_params', path: '/message' })
    expect(handler.execute).not.toHaveBeenCalled()
  })
})

describe('dry-run(任务 1.1,spec:dry-run 不落库)', () => {
  it('合法调用返回计划改动清单,store 状态与调用前一致', async () => {
    const registry = createToolRegistry()
    const handler: BuiltinToolHandler = {
      execute: vi.fn().mockImplementation(async (_call, ctx) => {
        const tx = sampleTx({
          id: 'txn-real',
          operations: [{ kind: 'create', element: { id: 'elem-1' } }],
        })
        ctx.store.apply(tx)
        return {
          ok: true,
          toolName: 'echo',
          callId: _call.callId,
          affectedIds: ['elem-1'],
          transaction: tx,
        }
      }),
      dryRun: vi.fn().mockResolvedValue({
        kind: 'plan',
        plan: {
          toolName: 'echo',
          callId: 'call-1',
          creates: [{ id: 'elem-1', type: 'text', data: { text: 'hi' } }],
          updates: [],
          deletes: [],
        },
      }),
    }
    registry.register(echoTool, handler)
    const { ctx, store } = makeCtx()

    const dry = await registry.dryRun(call({ message: 'hi' }), ctx)
    expect(dry.kind).toBe('plan')
    if (dry.kind === 'plan') {
      expect(dry.plan.creates[0]).toMatchObject({ id: 'elem-1', type: 'text' })
      expect(dry.plan.toolName).toBe('echo')
      expect(dry.plan.callId).toBe('call-1')
    }
    expect(handler.execute).not.toHaveBeenCalled()
    expect(store.getElements().size).toBe(0)
    expect(store.getTransactions()).toHaveLength(0)
  })

  it('非法入参的 dry-run 返回 invalid_params 错误,不触达 handler', async () => {
    const registry = createToolRegistry()
    const handler = { execute: vi.fn(), dryRun: vi.fn() }
    registry.register(echoTool, handler)
    const { ctx, store } = makeCtx()
    const dry = await registry.dryRun(call({}, 'echo'), ctx)
    expect(dry.kind).toBe('error')
    if (dry.kind === 'error') {
      expect(dry.error).toMatchObject({ code: 'invalid_params', path: '/message' })
    }
    expect(handler.dryRun).not.toHaveBeenCalled()
    expect(store.getTransactions()).toHaveLength(0)
  })

  it('未知工具名的 dry-run 返回 unknown_tool 错误', async () => {
    const registry = createToolRegistry()
    const { ctx } = makeCtx()
    const dry = await registry.dryRun(call({ message: 'x' }, 'ghost'), ctx)
    expect(dry.kind).toBe('error')
    if (dry.kind === 'error') {
      expect(dry.error.code).toBe('unknown_tool')
    }
  })
})

describe('M0 函数形态 handler 的兼容(ToolHandler 保留)', () => {
  it('函数形态可注册可执行;dry-run 对其返回 internal_error(无计划路径)', async () => {
    const registry = createToolRegistry()
    const fn: ToolHandler = vi.fn().mockResolvedValue({
      ok: true,
      toolName: 'echo',
      callId: 'call-1',
      affectedIds: [],
      transaction: sampleTx(),
    })
    registry.register(echoTool, fn)
    const { ctx, store } = makeCtx()

    const result = await registry.execute(call({ message: 'hi' }), ctx)
    expect(result).toMatchObject({ ok: true, toolName: 'echo' })
    expect(fn).toHaveBeenCalledWith({ message: 'hi' }, ctx)
    expect(store.getTransactions()).toHaveLength(0) // 该测试工具不写 store

    const dry = await registry.dryRun(call({ message: 'hi' }), ctx)
    expect(dry.kind).toBe('error')
    if (dry.kind === 'error') {
      expect(dry.error.code).toBe('internal_error')
      expect(dry.error.message).toContain('dry-run')
    }
  })
})
