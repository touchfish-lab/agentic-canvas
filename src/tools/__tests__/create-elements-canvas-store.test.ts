/**
 * create_elements 与真实 CanvasStore 的集成测试(补 C 线内存 store 覆盖不到的契约)。
 *
 * 背景:C 线原有测试使用宽松的 createMemoryStore,不校验 A 线的 style/shapeKind 结构不变量,
 * 曾出现「单测全绿但接真实 store 全部失败」的契约漂移。本文件直接使用 A 的
 * createCanvasStore,覆盖:
 * - 文本不传 style(shadow 默认空对象);
 * - 图形不传 shapeKind(默认 rectangle);
 * - 图形显式 shapeKind + style;
 * - store 拒绝后 tempId 不残留绑定,同一 episode 可重试;
 * - 同一 episode 重复使用 tempId 被拒绝。
 */

import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import type { ConnectorElementStyle } from '../../shared/element'
import { createId } from '../../shared/id'
import { createBuiltinToolRegistry } from '../builtin'
import { ToolExecutionAbort, type ToolExecutionContext, type ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'
import type { ToolCall } from '../protocol'

/** 真实 CanvasStore 的 ToolStorePort 适配(与组装层即将使用的适配方式一致)。 */
function createStorePort(store: ReturnType<typeof createCanvasStore>): ToolStorePort {
  return {
    apply: (tx) => store.applyTransaction(tx),
    getDocument: () => store.getDocument(),
  }
}

/** 构造一个顺序 ID 分配器,便于断言真实 ID。 */
function createSequentialIds(): () => string {
  let n = 0
  return () => `elem-${++n}`
}

function makeCall(input: Record<string, unknown>, callId = 'call-1'): ToolCall {
  return { callId, toolName: 'create_elements', input }
}

const batchInput = {
  elements: [
    {
      kind: 'text',
      tempId: 'tmp-title',
      position: { x: 10, y: 20 },
      size: { width: 120, height: 40 },
      text: '标题',
    },
    {
      kind: 'shape',
      tempId: 'tmp-box',
      position: { x: 200, y: 300 },
      size: { width: 160, height: 90 },
      text: '流程框',
    },
    {
      kind: 'connector',
      tempId: 'tmp-link',
      fromTempId: 'tmp-title',
      toTempId: 'tmp-box',
    },
  ],
}

describe('create_elements × 真实 CanvasStore(M1 首工具契约)', () => {
  it.each<[ConnectorElementStyle, ConnectorElementStyle]>([
    [{ arrowStart: true }, { arrowStart: true, arrowEnd: true }],
    [{ arrowStart: true, arrowEnd: false }, { arrowEnd: true }],
    [{ arrowEnd: false }, { arrowEnd: false }],
  ])('跨工具按实际箭头去重，反向存储不重复提交 %j', async (style, reversed) => {
    const registry = createBuiltinToolRegistry()
    const store = createCanvasStore()
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-arrows',
      store: createStorePort(store),
      tempIds: createTempIdScope(createSequentialIds()),
    }
    const elements = [...batchInput.elements.slice(0, 2), { ...batchInput.elements[2], style }]
    expect((await registry.execute(makeCall({ elements }), ctx)).ok).toBe(true)
    expect(store.getDocument().elements['elem-3']?.style).toEqual({ arrowEnd: true, ...style })
    const same = { fromId: 'elem-1', toId: 'elem-2', style }
    const reverse = { fromId: 'elem-2', toId: 'elem-1', style: reversed }
    const connect = (edge: typeof same) => ({
      callId: 'again',
      toolName: 'connect_elements',
      input: { connections: [edge] },
    })
    for (const edge of [same, reverse]) {
      const request = connect(edge)
      const error = await registry.execute(request, ctx)
      expect(error).toMatchObject({ code: 'invalid_params', path: '/connections/0' })
      expect(await registry.dryRun(request, ctx)).toEqual({ kind: 'error', error })
    }
    expect(store.getSnapshot().transactions).toHaveLength(1)
    const distinct = connect({ ...same, style: { ...style, arrowEnd: style.arrowEnd === false } })
    expect((await registry.execute(distinct, ctx)).ok).toBe(true)
    expect(store.getSnapshot().transactions).toHaveLength(2)
  })

  it.each(['bracket', 'swimlane'])('预检按 %s 缺省无向线拒绝相反端点的重复边', async (layout) => {
    const registry = createBuiltinToolRegistry()
    const store = createCanvasStore()
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-domain',
      store: createStorePort(store),
      tempIds: createTempIdScope(createSequentialIds()),
    }
    const elements = [
      ...(layout === 'swimlane' ? [{ kind: 'text', tempId: 'tmp-head', text: '流程' }] : []),
      ...(layout === 'bracket' ? [{ kind: 'shape', tempId: 'tmp-c', text: '决赛' }] : []),
      { kind: 'shape', tempId: 'tmp-a', text: '甲' },
      { kind: 'shape', tempId: 'tmp-b', text: '乙' },
      { kind: 'connector', tempId: 'tmp-ab', fromTempId: 'tmp-a', toTempId: 'tmp-b' },
      { kind: 'connector', tempId: 'tmp-ba', fromTempId: 'tmp-b', toTempId: 'tmp-a' },
    ]
    const request = makeCall({ layout, elements })
    const error = await registry.execute(request, ctx)
    expect(error).toMatchObject({ code: 'invalid_params', path: '/elements/4' })
    expect(await registry.dryRun(request, ctx)).toEqual({ kind: 'error', error })
    expect(store.getSnapshot().transactions).toHaveLength(0)
    expect(ctx.tempIds.bindings().size).toBe(0)
    const corrected = makeCall({ layout, elements: elements.slice(0, -1) })
    expect((await registry.execute(corrected, ctx)).ok).toBe(true)
    expect(store.getDocument().elements['elem-4']?.style).toMatchObject({ arrowEnd: false })
  })

  it('同批自环与重复连线在预检时整批拒绝，修正后可提交不同标签和反向连线', async () => {
    const registry = createBuiltinToolRegistry()
    const store = createCanvasStore()
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-links',
      store: createStorePort(store),
      tempIds: createTempIdScope(createSequentialIds()),
    }
    const extra = { ...batchInput.elements[2], tempId: 'tmp-extra' }
    for (const [edge, path] of [
      [{ ...extra, toTempId: 'tmp-title' }, '/elements/3/toTempId'],
      [{ ...extra, text: ' ' }, '/elements/3'],
      [
        {
          ...extra,
          fromTempId: 'tmp-box',
          toTempId: 'tmp-title',
          style: { arrowStart: true, arrowEnd: false },
        },
        '/elements/3',
      ],
    ] as const) {
      const request = makeCall({ elements: [...batchInput.elements, edge] })
      const preview = await registry.dryRun(request, ctx)
      expect(preview).toMatchObject({ kind: 'error', error: { code: 'invalid_params', path } })
      expect(preview).toEqual({ kind: 'error', error: await registry.execute(request, ctx) })
      expect(store.getSnapshot().transactions).toHaveLength(0)
      expect(ctx.tempIds.bindings().size).toBe(0)
    }
    const corrected = makeCall({
      elements: [
        ...batchInput.elements,
        { ...extra, text: '另一路径' },
        { ...extra, tempId: 'tmp-return', fromTempId: 'tmp-box', toTempId: 'tmp-title' },
      ],
    })
    expect((await registry.dryRun(corrected, ctx)).kind).toBe('plan')
    expect((await registry.execute(corrected, ctx)).ok).toBe(true)
    expect(store.getSnapshot().transactions).toHaveLength(1)
    expect(
      Object.values(store.getDocument().elements).filter((e) => e.type === 'connector'),
    ).toHaveLength(3)
  })

  it('试算和提交均拒绝重复分区标题，保留独立的说明文字', async () => {
    const registry = createBuiltinToolRegistry()
    const store = createCanvasStore()
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-section',
      store: createStorePort(store),
      tempIds: createTempIdScope(() => createId('el')),
    }
    const frame = {
      kind: 'shape',
      tempId: 'tmp-frame',
      position: { x: 50, y: 50 },
      size: { width: 540, height: 380 },
      text: '交互手感 · 操作反馈',
    }
    const label = {
      kind: 'text',
      tempId: 'tmp-heading',
      position: { x: 64, y: 62 },
      size: { width: 150, height: 32 },
      text: '交互手感',
    }
    const card = {
      kind: 'shape',
      tempId: 'tmp-card',
      position: { x: 80, y: 150 },
      size: { width: 220, height: 140 },
      text: '撤销反馈',
    }
    const call = makeCall({ elements: [frame, label, card], avoidOverlap: false })
    const error = { code: 'invalid_params', path: '/elements/1/text' }
    expect(await registry.dryRun(call, ctx)).toMatchObject({ kind: 'error', error })
    expect(await registry.execute(call, ctx)).toMatchObject(error)
    expect(store.getDocument().elements).toEqual({})
    const elements = [frame, { ...label, text: '共 3 条建议' }, card]
    expect((await registry.execute(makeCall({ elements }), ctx)).ok).toBe(true)
    const extra = { ...label, tempId: 'tmp-extra' }
    expect(await registry.execute(makeCall({ elements: [extra] }), ctx)).toMatchObject({
      code: 'invalid_params',
      path: '/elements/0/text',
    })
    expect(Object.keys(store.getDocument().elements)).toHaveLength(3)
  })

  it('文本+图形+连线批量创建成功,默认 style/shapeKind 满足 A 线结构不变量', async () => {
    const registry = createBuiltinToolRegistry()
    const store = createCanvasStore()
    const tempIds = createTempIdScope(createSequentialIds())
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-1',
      store: createStorePort(store),
      tempIds,
    }

    const result = await registry.execute(makeCall(batchInput), ctx)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.affectedIds).toEqual(['elem-1', 'elem-2', 'elem-3'])
    expect(result.summary).toBe('已创建 3 个元素')

    const elements = store.getDocument().elements
    expect(Object.keys(elements)).toHaveLength(3)

    // 文本:未传 style 时由执行层补空对象,store 不变量通过
    expect(elements['elem-1']).toMatchObject({
      type: 'text',
      text: '标题',
      style: {},
      position: { x: 10, y: 20 },
      size: { width: 120, height: 40 },
    })

    // 图形:未传 shapeKind 时默认 rectangle,且始终带 style
    expect(elements['elem-2']).toMatchObject({
      type: 'shape',
      shapeKind: 'rectangle',
      text: '流程框',
      style: {},
    })

    // 连线端点解析为同批真实 ID，默认开启终点箭头。
    expect(elements['elem-3']).toMatchObject({
      type: 'connector',
      fromId: 'elem-1',
      toId: 'elem-2',
      style: { arrowEnd: true },
    })

    // 成功路径才提交 tempId 绑定
    expect(tempIds.bindings().size).toBe(3)
    expect(tempIds.resolve('tmp-title')).toEqual({ kind: 'real', id: 'elem-1' })
  })

  it('显式 shapeKind 与 style 原样写入', async () => {
    const registry = createBuiltinToolRegistry()
    const store = createCanvasStore()
    const tempIds = createTempIdScope(createSequentialIds())
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-2',
      store: createStorePort(store),
      tempIds,
    }

    const result = await registry.execute(
      makeCall({
        elements: [
          {
            kind: 'shape',
            tempId: 'tmp-diamond',
            shapeKind: 'diamond',
            position: { x: 0, y: 0 },
            size: { width: 100, height: 80 },
            text: '判断',
            style: { fill: '#fef3c7' },
          },
        ],
      }),
      ctx,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(store.getDocument().elements['elem-1']).toMatchObject({
      type: 'shape',
      shapeKind: 'diamond',
      style: { fill: '#fef3c7' },
    })
  })

  it('store 拒绝时不残留 tempId 绑定,同一 episode 可重试成功', async () => {
    const registry = createBuiltinToolRegistry()
    const store = createCanvasStore()
    const tempIds = createTempIdScope(createSequentialIds())
    const input = {
      elements: [
        {
          kind: 'text',
          tempId: 'tmp-retry',
          position: { x: 0, y: 0 },
          size: { width: 100, height: 40 },
          text: '重试文本',
        },
      ],
    }

    const failingPort: ToolStorePort = {
      apply: () => {
        throw new ToolExecutionAbort('模拟 store 拒绝(如结构不变量失败)')
      },
      getDocument: () => store.getDocument(),
    }
    const failingCtx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-3',
      store: failingPort,
      tempIds,
    }

    const first = await registry.execute(makeCall(input), failingCtx)
    expect(first.ok).toBe(false)
    if (!first.ok) {
      expect(first.code).toBe('execution_failed')
    }
    // 关键:失败路径不得留下绑定,否则重试会命中「tempId 重复绑定」
    expect(tempIds.bindings().size).toBe(0)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(0)

    const retryCtx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-3',
      store: createStorePort(store),
      tempIds,
    }
    const second = await registry.execute(makeCall(input, 'call-2'), retryCtx)
    expect(second.ok).toBe(true)
    expect(tempIds.bindings().size).toBe(1)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)
  })

  it('同一 episode 重复使用已绑定的 tempId 被拒绝,store 不变', async () => {
    const registry = createBuiltinToolRegistry()
    const store = createCanvasStore()
    const tempIds = createTempIdScope(createSequentialIds())
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-4',
      store: createStorePort(store),
      tempIds,
    }
    const input = {
      elements: [
        {
          kind: 'text',
          tempId: 'tmp-same',
          position: { x: 0, y: 0 },
          size: { width: 100, height: 40 },
          text: '第一次',
        },
      ],
    }

    const first = await registry.execute(makeCall(input), ctx)
    expect(first.ok).toBe(true)

    const second = await registry.execute(makeCall(input, 'call-2'), ctx)
    expect(second.ok).toBe(false)
    if (!second.ok) {
      expect(second.code).toBe('invalid_params')
      expect(second.path).toBe('/elements/0/tempId')
    }

    // dry-run 与 execute 共用同一 tempId 检查,不能为必然失败的调用产出计划
    const dry = await registry.dryRun(makeCall(input, 'call-dry'), ctx)
    expect(dry.kind).toBe('error')
    if (dry.kind === 'error') {
      expect(dry.error.code).toBe('invalid_params')
      expect(dry.error.path).toBe('/elements/0/tempId')
    }

    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)
  })
})
