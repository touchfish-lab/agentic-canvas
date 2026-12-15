import { describe, expect, it } from 'vitest'
import type { ToolCall, ToolExecutionSuccess } from '../protocol'
import { createBuiltinToolRegistry } from '../builtin'
import { createMemoryStore, type MemoryStore } from '../memory-store'
import { createTempIdScope, type TempIdMapper } from '../temp-id'
import type { ToolExecutionContext } from '../registry'

/** 文本元素的最小合法入参模板(覆盖字段做非法场景变体)。 */
const textElement = (overwrites: Record<string, unknown> = {}) => ({
  kind: 'text',
  tempId: 'tmp-a',
  position: { x: 0, y: 0 },
  size: { width: 10, height: 10 },
  text: '合法文本',
  ...overwrites,
})

/** 批量创建的合法样例:文本 + 图形 + 连线(连线引用同批 tempId)。 */
const validInput = {
  elements: [
    {
      kind: 'text',
      tempId: 'tmp-title',
      position: { x: 10, y: 20 },
      size: { width: 120, height: 40 },
      text: '标题文本',
    },
    {
      kind: 'shape',
      tempId: 'tmp-box',
      position: { x: 200, y: 300 },
      size: { width: 160, height: 90 },
      text: '流程框',
      style: { fill: '#ddeeff' },
    },
    {
      kind: 'connector',
      tempId: 'tmp-link',
      // 连线不提供 position/size(审查 2.4:端点由几何派生,入参不收坐标)
      fromTempId: 'tmp-title',
      toTempId: 'tmp-box',
    },
  ],
}

/** 构造上下文:内存 store + 顺序分配器(elem-1 起),ID 可预测便于断言。 */
const setup = (): { ctx: ToolExecutionContext; store: MemoryStore; tempIds: TempIdMapper } => {
  const store = createMemoryStore()
  let n = 0
  const tempIds = createTempIdScope(() => `elem-${++n}`)
  const ctx: ToolExecutionContext = {
    actorId: 'agent-c',
    episode: 'ep-m1',
    store,
    tempIds,
  }
  return { ctx, store, tempIds }
}

const call = (input: unknown, callId = 'call-create'): ToolCall => ({
  callId,
  toolName: 'create_elements',
  input: input as Record<string, unknown>,
})

/** 断言失败形态:invalid_params + path,且 store 与 tempId 绑定均无变化。 */
const expectRejectedCleanly = async (input: unknown, path: string): Promise<void> => {
  const registry = createBuiltinToolRegistry()
  const { ctx, store, tempIds } = setup()
  const result = await registry.execute(call(input), ctx)
  expect(result.ok).toBe(false)
  if (!result.ok) {
    expect(result.code).toBe('invalid_params')
    expect(result.path).toBe(path)
    expect(result.message.length).toBeGreaterThan(0)
  }
  expect(store.getElements().size).toBe(0)
  expect(store.getTransactions()).toHaveLength(0)
  expect(tempIds.bindings().size).toBe(0)
}

describe('create_elements · 成功路径(任务 2.1/2.2,m1 spec 批量创建场景)', () => {
  it('文本+图形+连线批量创建:单条归因事务、真实 ID 端点解析、affectedIds 完整', async () => {
    const registry = createBuiltinToolRegistry()
    const { ctx, store, tempIds } = setup()

    const result = await registry.execute(call(validInput), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    const success: ToolExecutionSuccess = result

    // 单条归因事务(origin 'agent',归因取自 ctx)
    expect(store.getTransactions()).toHaveLength(1)
    const tx = store.getTransactions()[0]
    expect(tx).toMatchObject({ origin: 'agent', actorId: 'agent-c', episode: 'ep-m1' })
    expect(tx?.operations).toHaveLength(3)
    expect(success.transaction).toEqual(tx)

    // store 状态:三个元素,负载形状完整(样式键原样透传)
    expect(store.getElements().size).toBe(3)
    expect(store.getElements().get(success.affectedIds[0] ?? '')).toMatchObject({
      type: 'text',
      text: '标题文本',
      position: { x: 10, y: 20 },
    })
    expect(store.getElements().get(success.affectedIds[1] ?? '')).toMatchObject({
      type: 'shape',
      style: { fill: '#ddeeff' },
    })

    // affectedIds:全部新建真实 ID(含连线),按输入顺序;面向用户的摘要
    expect(success.affectedIds).toHaveLength(3)
    expect(success.affectedIds[0]).toMatch(/^elem-/)
    expect(success.summary).toBe('已创建 3 个元素')

    // tempId 全链路:执行层分配真实 ID 并绑定,resolve 可解析
    expect(tempIds.resolve('tmp-title')).toEqual({ kind: 'real', id: success.affectedIds[0] })
    expect(tempIds.resolve('tmp-box')).toEqual({ kind: 'real', id: success.affectedIds[1] })

    // connector 端点解析为同批元素的真实 ID(而非 tempId):store 负载与事务操作一致
    const connector = store.getElements().get(success.affectedIds[2] ?? '')
    expect(connector).toMatchObject({ type: 'connector' })
    expect(connector?.fromId).toBe(success.affectedIds[0])
    expect(connector?.toId).toBe(success.affectedIds[1])
    expect(tx?.operations[2]).toMatchObject({
      kind: 'create',
      element: { fromId: success.affectedIds[0], toId: success.affectedIds[1] },
    })
  })

  it('连线可引用同批中更晚出现的元素(顺序无关)', async () => {
    const registry = createBuiltinToolRegistry()
    const { ctx, store } = setup()
    const result = await registry.execute(
      call({
        elements: [
          {
            kind: 'connector',
            tempId: 'tmp-l',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            fromTempId: 'tmp-later',
            toTempId: 'tmp-first',
          },
          {
            kind: 'text',
            tempId: 'tmp-first',
            position: { x: 0, y: 0 },
            size: { width: 10, height: 10 },
            text: '先声明的终点',
          },
          {
            kind: 'shape',
            tempId: 'tmp-later',
            position: { x: 5, y: 5 },
            size: { width: 10, height: 10 },
            text: '后声明的起点',
          },
        ],
      }),
      ctx,
    )
    expect(result.ok).toBe(true)
    expect(store.getElements().size).toBe(3)
  })
})

describe('create_elements · 非法入参整批拒绝(m1 spec:画布状态不变)', () => {
  it('空文本 → /elements/0/text', async () => {
    await expectRejectedCleanly({ elements: [textElement({ text: '   ' })] }, '/elements/0/text')
  })

  it('缺失 text 字段 → /elements/0/text', async () => {
    await expectRejectedCleanly(
      {
        elements: [
          {
            kind: 'text',
            tempId: 'tmp-a',
            position: { x: 0, y: 0 },
            size: { width: 10, height: 10 },
          },
        ],
      },
      '/elements/0/text',
    )
  })

  it('非法坐标(NaN) → /elements/0/position/x', async () => {
    await expectRejectedCleanly(
      { elements: [textElement({ position: { x: Number.NaN, y: 0 } })] },
      '/elements/0/position/x',
    )
  })

  it('重复 tempId → 第二个重复元素的 /elements/1/tempId', async () => {
    await expectRejectedCleanly(
      { elements: [textElement(), textElement({ text: '第二个' })] },
      '/elements/1/tempId',
    )
  })

  it('悬挂 fromTempId → /elements/0/fromTempId', async () => {
    await expectRejectedCleanly(
      {
        elements: [
          textElement({ kind: 'connector', fromTempId: 'tmp-missing', toTempId: 'tmp-b' }),
          textElement({ tempId: 'tmp-b', text: '目标' }),
        ],
      },
      '/elements/0/fromTempId',
    )
  })

  it('tempId 缺少 tmp- 前缀 → /elements/0/tempId', async () => {
    await expectRejectedCleanly(
      { elements: [textElement({ tempId: 'plain-id' })] },
      '/elements/0/tempId',
    )
  })

  it('零/负尺寸 → /elements/0/size/width', async () => {
    await expectRejectedCleanly(
      { elements: [textElement({ size: { width: 0, height: 10 } })] },
      '/elements/0/size/width',
    )
    await expectRejectedCleanly(
      { elements: [textElement({ size: { width: -5, height: 10 } })] },
      '/elements/0/size/width',
    )
  })

  it('连线端点指向连线元素 → /elements/0/fromTempId,提示指向非连线元素', async () => {
    await expectRejectedCleanly(
      {
        elements: [
          textElement({
            kind: 'connector',
            tempId: 'tmp-link',
            fromTempId: 'tmp-chain',
            toTempId: 'tmp-end',
          }),
          textElement({
            kind: 'connector',
            tempId: 'tmp-chain',
            fromTempId: 'tmp-end',
            toTempId: 'tmp-end',
          }),
          textElement({ tempId: 'tmp-end', text: '终点' }),
        ],
      },
      '/elements/0/fromTempId',
    )
  })

  it('text 缺 position → /elements/0/position(坐标仅 text/shape 必填,审查 2.4)', async () => {
    await expectRejectedCleanly(
      {
        elements: [
          { kind: 'text', tempId: 'tmp-a', text: '缺坐标', size: { width: 1, height: 1 } },
        ],
      },
      '/elements/0/position',
    )
  })

  it('connector 不带 position/size 可创建成功(端点由几何派生,零值占位落库)', async () => {
    const registry = createBuiltinToolRegistry()
    const { ctx, store } = setup()
    const result = await registry.execute(
      call({
        elements: [
          {
            kind: 'text',
            tempId: 'tmp-a',
            text: 'A',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
          },
          {
            kind: 'text',
            tempId: 'tmp-b',
            text: 'B',
            position: { x: 9, y: 9 },
            size: { width: 1, height: 1 },
          },
          { kind: 'connector', tempId: 'tmp-l', fromTempId: 'tmp-a', toTempId: 'tmp-b' },
        ],
      }),
      ctx,
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.affectedIds).toHaveLength(3)
    }
    expect(store.getElements().get('elem-3')?.type).toBe('connector')
  })

  it('元素级未知字段(additionalProperties: false)→ /elements/0/foo', async () => {
    await expectRejectedCleanly({ elements: [textElement({ foo: 'bar' })] }, '/elements/0/foo')
  })

  it('elements 空数组 → /elements', async () => {
    await expectRejectedCleanly({ elements: [] }, '/elements')
  })

  it('批内含多个问题时,首个问题的位置被回传', async () => {
    const registry = createBuiltinToolRegistry()
    const { ctx, store } = setup()
    const result = await registry.execute(
      call({
        elements: [textElement({ text: '' }), textElement({ tempId: 'bad', text: 'x' })],
      }),
      ctx,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.path).toBe('/elements/0/text')
    }
    expect(store.getElements().size).toBe(0)
  })
})

describe('create_elements · dry-run(任务 2.3,spec:dry-run 不落库)', () => {
  it('返回含预分配真实 ID 的计划;store 与 tempId 绑定均不变', async () => {
    const registry = createBuiltinToolRegistry()
    const { ctx, store, tempIds } = setup()

    const dry = await registry.dryRun(call(validInput, 'call-dry'), ctx)
    expect(dry.kind).toBe('plan')
    if (dry.kind === 'plan') {
      expect(dry.plan.toolName).toBe('create_elements')
      expect(dry.plan.callId).toBe('call-dry')
      expect(dry.plan.creates).toHaveLength(3)
      expect(dry.plan.updates).toEqual([])
      expect(dry.plan.deletes).toEqual([])
      for (const created of dry.plan.creates) {
        expect(created.id).toMatch(/^elem-/)
        expect(created.id.startsWith('tmp-')).toBe(false)
      }
      // 计划中的连线端点已解析为预分配的真实 ID
      const connector = dry.plan.creates[2]
      expect(connector?.type).toBe('connector')
      expect(connector?.data?.fromId).toBe(dry.plan.creates[0]?.id)
      expect(connector?.data?.toId).toBe(dry.plan.creates[1]?.id)
    }
    expect(store.getElements().size).toBe(0)
    expect(store.getTransactions()).toHaveLength(0)
    expect(tempIds.bindings().size).toBe(0)
  })

  it('dry-run 与 execute 共享校验:非法入参返回 invalid_params 错误', async () => {
    const registry = createBuiltinToolRegistry()
    const { ctx, store } = setup()
    const dry = await registry.dryRun(call({ elements: [textElement({ text: ' ' })] }), ctx)
    expect(dry.kind).toBe('error')
    if (dry.kind === 'error') {
      expect(dry.error).toMatchObject({ code: 'invalid_params', path: '/elements/0/text' })
    }
    expect(store.getElements().size).toBe(0)
  })
})

it('路线图高亮联动边与节点，试算不改变画布', async () => {
  const { ctx, store } = setup()
  const registry = createBuiltinToolRegistry()
  const result = await registry.execute(
    call({
      layout: 'roadmap',
      elements: ['启动', '交付', '复盘'].map((text, i) => ({
        kind: 'shape',
        tempId: 'tmp-' + i,
        text,
      })),
    }),
    ctx,
  )
  if (!result.ok) throw new Error(result.message)
  const ids = result.affectedIds
  const update = {
    toolName: 'update_elements',
    callId: 'path',
    input: { updates: [], highlightPath: ids.slice(0, 2) },
  }
  const dry = await registry.dryRun(update, ctx)
  expect(dry.kind === 'plan' && dry.plan.updates.length).toBe(3)
  expect(store.getTransactions()).toHaveLength(1)
  const applied = await registry.execute(update, ctx)
  expect(applied.ok).toBe(true)
  for (const index of [0, 1, 3])
    expect(store.getElements().get(ids[index]!)).toMatchObject({
      style: { stroke: '#147560', strokeWidth: 2.5 },
    })
})

it('同轮连续创建路线图，自动边避开已绑定 ID，试算不占用绑定', async () => {
  const { ctx, store, tempIds } = setup()
  const registry = createBuiltinToolRegistry()
  for (const batch of [1, 2]) {
    const request = call({
      layout: 'roadmap',
      elements: ['a', 'b'].map((text) => ({ kind: 'shape', text, tempId: 'tmp-' + text + batch })),
    })
    const dry = await registry.dryRun(request, ctx)
    expect(dry.kind).toBe('plan')
    expect(tempIds.bindings().size).toBe((batch - 1) * 3)
    const result = await registry.execute(request, ctx)
    if (!result.ok) throw new Error(result.message)
    const [fromId, toId, edge] = result.affectedIds
    expect(store.getElements().get(edge!)).toMatchObject({ fromId, toId })
  }
  expect(store.getElements().size).toBe(6)
})
