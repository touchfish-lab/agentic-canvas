import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import { checkStructureInvariants } from '../../canvas/invariants'
import type { CanvasElement, ConnectorElement } from '../../shared/element'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'

function makeShape(
  id: string,
  x: number,
  y: number,
  text = id,
  width = 140,
  height = 80,
): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width, height },
    text,
    style: {},
  }
}

function makeScene(id: string): CanvasElement {
  return {
    id,
    type: 'scene',
    template: 'timeline',
    title: '时间线',
    spec: { template: 'timeline', title: '时间线' },
    position: { x: 0, y: 0 },
    size: { width: 100, height: 100 },
    style: {},
  }
}

function makeImage(id: string, x: number, y: number): CanvasElement {
  return {
    id,
    type: 'image',
    src: 'https://example.com/poster.jpg',
    alt: '示例图',
    position: { x, y },
    size: { width: 200, height: 120 },
    style: { fit: 'cover' },
  }
}

function setup(extraElements: readonly CanvasElement[] = []) {
  const store = createCanvasStore()
  const baseElements: CanvasElement[] = [
    makeShape('node-left', 100, 200, '起点'),
    makeShape('node-right', 480, 200, '终点'),
    makeShape('node-bottom', 100, 480, '下游'),
    makeImage('img-1', 480, 480),
    makeScene('scene-1'),
    ...extraElements,
  ]
  store.applyTransaction({
    id: 'tx-init',
    origin: 'user',
    actorId: 'user-1',
    episode: 'ep-init',
    hlc: { physical: Date.now(), counter: 1 },
    operations: baseElements.map((element) => ({ kind: 'create', element })),
  })
  const port: ToolStorePort = {
    apply: (tx) => store.applyTransaction(tx),
    getDocument: () => store.getDocument(),
  }
  const ctx: ToolExecutionContext = {
    actorId: 'agent-c',
    episode: 'ep-connect',
    store: port,
    tempIds: createTempIdScope(() => `tmp-real-${Math.random()}`),
  }
  return { registry: createBuiltinToolRegistry(), store, ctx }
}

describe('connect_elements 工具', () => {
  it('横向排列未指定锚点时自动推导 right -> left 并以单条归因事务写入', async () => {
    const { registry, store, ctx } = setup()
    const result = await registry.execute(
      {
        callId: 'conn-1',
        toolName: 'connect_elements',
        input: {
          connections: [{ fromId: 'node-left', toId: 'node-right' }],
        },
      },
      ctx,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.affectedIds).toHaveLength(1)
    expect(result.transaction?.origin).toBe('agent')
    expect(result.transaction?.operations).toHaveLength(1)

    const connId = result.affectedIds[0]!
    const created = store.getDocument().elements[connId] as ConnectorElement
    expect(created).toMatchObject({
      type: 'connector',
      fromId: 'node-left',
      toId: 'node-right',
      fromAnchor: 'right',
      toAnchor: 'left',
      style: { arrowEnd: true },
    })
    expect(() => checkStructureInvariants(store.getDocument().elements)).not.toThrow()
  })

  it('纵向排列自动推导 bottom -> top，并支持显式锚点、标签、样式与 image 端点', async () => {
    const { registry, store, ctx } = setup()
    const result = await registry.execute(
      {
        callId: 'conn-2',
        toolName: 'connect_elements',
        input: {
          connections: [
            {
              fromId: 'node-left',
              toId: 'node-bottom',
              text: '顺序流转',
            },
            {
              fromId: 'node-right',
              toId: 'img-1',
              fromAnchor: 'bottom',
              toAnchor: 'top',
              text: '关联配图',
              style: { stroke: '#2563eb', strokeWidth: 2, strokeStyle: 'dashed', arrowStart: true },
            },
          ],
        },
      },
      ctx,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.affectedIds).toHaveLength(2)

    const vertical = store.getDocument().elements[result.affectedIds[0]!] as ConnectorElement
    expect(vertical.fromAnchor).toBe('bottom')
    expect(vertical.toAnchor).toBe('top')
    expect(vertical.text).toBe('顺序流转')

    const toImg = store.getDocument().elements[result.affectedIds[1]!] as ConnectorElement
    expect(toImg.fromAnchor).toBe('bottom')
    expect(toImg.toAnchor).toBe('top')
    expect(toImg.style).toMatchObject({
      stroke: '#2563eb',
      strokeWidth: 2,
      strokeStyle: 'dashed',
      arrowStart: true,
      arrowEnd: true,
    })
  })

  it('dryRun 产出创建计划且不修改画布与事务历史', async () => {
    const { registry, store, ctx } = setup()
    const beforeDoc = store.getDocument()
    const beforeTxCount = store.getSnapshot().transactions.length

    const dry = await registry.dryRun(
      {
        callId: 'conn-dry',
        toolName: 'connect_elements',
        input: {
          connections: [{ fromId: 'node-left', toId: 'node-right' }],
        },
      },
      ctx,
    )

    expect(dry.kind).toBe('plan')
    if (dry.kind === 'plan') {
      expect(dry.plan.creates).toHaveLength(1)
      expect(dry.plan.creates[0]?.type).toBe('connector')
    }
    expect(store.getDocument()).toBe(beforeDoc)
    expect(store.getSnapshot().transactions).toHaveLength(beforeTxCount)
  })

  it.each([
    [{ arrowEnd: true }, { arrowStart: true, arrowEnd: false }],
    [{ arrowEnd: false }, { arrowEnd: false }],
    [
      { arrowStart: true, arrowEnd: true },
      { arrowStart: true, arrowEnd: true },
    ],
  ])('反向存储的同一关系不重复提交 %j', async (style, reversed) => {
    const { registry, store, ctx } = setup()
    const link = { fromId: 'node-left', toId: 'node-right', style }
    const reverse = { fromId: link.toId, toId: link.fromId, style: reversed }
    const submit = (connections: unknown[]) =>
      registry.execute(
        {
          callId: crypto.randomUUID(),
          toolName: 'connect_elements',
          input: { connections },
        },
        ctx,
      )
    expect(await submit([link, reverse])).toMatchObject({ ok: false, path: '/connections/1' })
    expect((await submit([link])).ok).toBe(true)
    const before = store.getDocument()
    expect(await submit([reverse])).toMatchObject({ ok: false, path: '/connections/0' })
    expect(store.getDocument()).toBe(before)
    expect((await submit([{ ...reverse, text: '另一路径' }])).ok).toBe(true)
    if (style.arrowEnd && !('arrowStart' in style))
      expect((await submit([{ ...link, style: reversed }])).ok).toBe(true)
  })

  it('拒绝自环、悬挂 ID、指向 connector 或 scene、重复连线与非法样式', async () => {
    const { registry, store, ctx } = setup()
    const first = await registry.execute(
      {
        callId: 'conn-seed',
        toolName: 'connect_elements',
        input: { connections: [{ fromId: 'node-left', toId: 'node-right' }] },
      },
      ctx,
    )
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const existingConnectorId = first.affectedIds[0]!
    const docBeforeErrors = store.getDocument()

    // 自环
    const selfLoop = await registry.execute(
      {
        callId: 'err-self',
        toolName: 'connect_elements',
        input: { connections: [{ fromId: 'node-left', toId: 'node-left' }] },
      },
      ctx,
    )
    expect(selfLoop).toMatchObject({
      ok: false,
      code: 'invalid_params',
      path: '/connections/0/toId',
    })

    // 不存在的 ID
    const missing = await registry.execute(
      {
        callId: 'err-missing',
        toolName: 'connect_elements',
        input: { connections: [{ fromId: 'node-left', toId: 'ghost-node' }] },
      },
      ctx,
    )
    expect(missing).toMatchObject({
      ok: false,
      code: 'invalid_params',
      path: '/connections/0/toId',
    })

    // 指向 connector
    const toConnector = await registry.execute(
      {
        callId: 'err-conn',
        toolName: 'connect_elements',
        input: { connections: [{ fromId: 'node-left', toId: existingConnectorId }] },
      },
      ctx,
    )
    expect(toConnector).toMatchObject({
      ok: false,
      code: 'invalid_params',
      path: '/connections/0/toId',
    })

    // 指向 scene
    const toScene = await registry.execute(
      {
        callId: 'err-scene',
        toolName: 'connect_elements',
        input: { connections: [{ fromId: 'scene-1', toId: 'node-right' }] },
      },
      ctx,
    )
    expect(toScene).toMatchObject({
      ok: false,
      code: 'invalid_params',
      path: '/connections/0/fromId',
    })

    // 与画布现有连线重复
    const dupExisting = await registry.execute(
      {
        callId: 'err-dup',
        toolName: 'connect_elements',
        input: { connections: [{ fromId: 'node-left', toId: 'node-right' }] },
      },
      ctx,
    )
    expect(dupExisting).toMatchObject({ ok: false, code: 'invalid_params', path: '/connections/0' })

    // 非法样式 strokeWidth <= 0
    const badStyle = await registry.execute(
      {
        callId: 'err-style',
        toolName: 'connect_elements',
        input: {
          connections: [{ fromId: 'node-left', toId: 'node-bottom', style: { strokeWidth: 0 } }],
        },
      },
      ctx,
    )
    expect(badStyle).toMatchObject({
      ok: false,
      code: 'invalid_params',
      path: '/connections/0/style/strokeWidth',
    })

    expect(store.getDocument()).toBe(docBeforeErrors)
  })

  it('上下分离且水平重叠的宽卡省略锚点时自动推导 bottom -> top，不产生反向 right -> left', async () => {
    const decision: CanvasElement = {
      id: 'decision-47',
      type: 'shape',
      shapeKind: 'diamond',
      position: { x: 566, y: 1871 },
      size: { width: 242, height: 116 },
      text: '满足发布标准吗？',
      style: {},
    }
    const failBox: CanvasElement = {
      id: 'fail-47',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 693.5, y: 2043 },
      size: { width: 272, height: 46 },
      text: '未达标：补齐差距项',
      style: {},
    }
    const { registry, store, ctx } = setup([decision, failBox])
    const result = await registry.execute(
      {
        callId: 'conn-47-wide',
        toolName: 'connect_elements',
        input: {
          connections: [{ fromId: 'decision-47', toId: 'fail-47', text: '未达标' }],
        },
      },
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const created = store.getDocument().elements[result.affectedIds[0]!] as ConnectorElement
    expect(created.fromAnchor).toBe('bottom')
    expect(created.toAnchor).toBe('top')
  })
})
