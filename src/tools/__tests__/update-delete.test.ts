import { describe, expect, it } from 'vitest'
import { createBuiltinToolRegistry } from '../builtin'
import { createMemoryStore } from '../memory-store'
import { createTempIdScope } from '../temp-id'
import type { ToolExecutionContext } from '../registry'
import type { ToolCall } from '../protocol'

function setup(): {
  registry: ReturnType<typeof createBuiltinToolRegistry>
  ctx: ToolExecutionContext
} {
  return {
    registry: createBuiltinToolRegistry(),
    ctx: {
      actorId: 'agent-test',
      episode: 'ep-update',
      store: createMemoryStore(),
      tempIds: createTempIdScope(() => `elem-${Math.random().toString(16).slice(2)}`),
    },
  }
}

const createCall: ToolCall = {
  callId: 'create-1',
  toolName: 'create_elements',
  input: {
    elements: [
      {
        kind: 'text',
        tempId: 'tmp-a',
        position: { x: 10, y: 20 },
        size: { width: 100, height: 40 },
        text: '旧文本',
      },
    ],
  },
}

describe('update_elements / delete_elements', () => {
  it('更新已有元素而不是重复创建', async () => {
    const { registry, ctx } = setup()
    const created = await registry.execute(createCall, ctx)
    expect(created.ok).toBe(true)
    if (!created.ok) throw new Error(created.message)
    const id = created.affectedIds[0]
    if (id === undefined) throw new Error('missing id')

    const updated = await registry.execute(
      {
        callId: 'update-1',
        toolName: 'update_elements',
        input: { updates: [{ elementId: id, text: '新文本', position: { x: 50, y: 60 } }] },
      },
      ctx,
    )
    expect(updated.ok).toBe(true)
    const element = ctx.store.getDocument().elements[id]
    expect((element as { text?: string } | undefined)?.text).toBe('新文本')
    expect(element?.position).toEqual({ x: 50, y: 60 })
    expect(ctx.store.getDocument().elements[id]?.id).toBe(id)
    expect(ctx.store.getDocument().elements[id]).toBeDefined()

    const deleted = await registry.execute(
      { callId: 'delete-1', toolName: 'delete_elements', input: { elementIds: [id] } },
      ctx,
    )
    expect(deleted.ok).toBe(true)
    expect(ctx.store.getDocument().elements[id]).toBeUndefined()
  })

  it('场景子元素不能通过 delete_elements 直接删除', async () => {
    const { registry, ctx } = setup()
    const created = await registry.execute(
      {
        callId: 'create-scene',
        toolName: 'create_scene',
        input: {
          template: 'timeline',
          title: '场景保护',
          events: [
            { year: '2025', detail: '开始' },
            { year: '2026', detail: '测试' },
          ],
        },
      },
      ctx,
    )
    expect(created.ok).toBe(true)
    const scene = Object.values(ctx.store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    const child = Object.values(ctx.store.getDocument().elements).find(
      (element) => element.sceneId !== undefined,
    )
    if (scene === undefined || child === undefined) throw new Error('missing scene child')
    const deleted = await registry.execute(
      {
        callId: 'delete-child',
        toolName: 'delete_elements',
        input: { elementIds: [child.id] },
      },
      ctx,
    )
    expect(deleted.ok).toBe(false)
    if (!deleted.ok) expect(deleted.message).toContain('reflow_scene')
    expect(ctx.store.getDocument().elements[child.id]).toBeDefined()
  })

  it('dryRun 删除节点时把级联连线一并列入计划', async () => {
    const { registry, ctx } = setup()
    const created = await registry.execute(
      {
        callId: 'create-chain',
        toolName: 'create_elements',
        input: {
          elements: [
            {
              kind: 'shape',
              tempId: 'tmp-a',
              text: 'A',
              position: { x: 0, y: 0 },
              size: { width: 100, height: 40 },
            },
            {
              kind: 'shape',
              tempId: 'tmp-b',
              text: 'B',
              position: { x: 200, y: 0 },
              size: { width: 100, height: 40 },
            },
            { kind: 'connector', tempId: 'tmp-c', fromTempId: 'tmp-a', toTempId: 'tmp-b' },
          ],
        },
      },
      ctx,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) throw new Error(created.message)
    const [fromId, , connectorId] = created.affectedIds
    if (fromId === undefined || connectorId === undefined) throw new Error('missing ids')

    const dry = await registry.dryRun(
      { callId: 'dry-delete', toolName: 'delete_elements', input: { elementIds: [fromId] } },
      ctx,
    )

    expect(dry.kind).toBe('plan')
    if (dry.kind !== 'plan') throw new Error('expected plan')
    expect(dry.plan.deletes.map((item) => item.id)).toEqual(
      expect.arrayContaining([fromId, connectorId]),
    )
    // dry-run 不能真的改动画布
    expect(ctx.store.getDocument().elements[fromId]).toBeDefined()
  })

  it('delete_elements dryRun 级联计入 scene 子元素与连线，杜绝绕过批量删除保护', async () => {
    const { registry, ctx } = setup()
    const created = await registry.execute(
      {
        callId: 'create-scene-for-dryrun',
        toolName: 'create_scene',
        input: {
          template: 'timeline',
          title: '待删场景',
          events: [
            { year: 'M1', title: '一阶段', detail: '方案' },
            { year: 'M2', title: '二阶段', detail: '开发' },
          ],
        },
      },
      ctx,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) throw new Error(created.message)

    const sceneEl = Object.values(ctx.store.getDocument().elements).find(
      (el) => el.type === 'scene',
    )
    expect(sceneEl).toBeDefined()
    const totalSceneElements = Object.values(ctx.store.getDocument().elements).filter(
      (el) => el.id === sceneEl!.id || el.sceneId === sceneEl!.id,
    ).length
    expect(totalSceneElements).toBeGreaterThanOrEqual(3)

    const dry = await registry.dryRun(
      {
        callId: 'dry-delete-scene',
        toolName: 'delete_elements',
        input: { elementIds: [sceneEl!.id] },
      },
      ctx,
    )
    expect(dry.kind).toBe('plan')
    if (dry.kind !== 'plan') throw new Error('expected plan')
    expect(dry.plan.deletes.length).toBeGreaterThanOrEqual(totalSceneElements)
    expect(ctx.store.getDocument().elements[sceneEl!.id]).toBeDefined()
  })
})

it('同批扩宽 0、2 列时试算与执行均按最终列边界推移，尺寸与样式同事务保留', async () => {
  const { registry, ctx } = setup()
  const created = await registry.execute(
    {
      callId: 'create-cols',
      toolName: 'create_elements',
      input: {
        elements: Array.from({ length: 5 }, (_, i) => ({
          kind: 'shape',
          tempId: 'tmp-s' + i,
          text: '列' + i,
          position: { x: i * 164, y: 84 },
          size: { width: 140, height: 80 },
        })),
      },
    },
    ctx,
  )
  if (!created.ok) throw new Error(created.message)
  const ids = created.affectedIds
  const call = {
    toolName: 'update_elements',
    callId: 'resize-cols',
    input: {
      updates: [
        { elementId: ids[2], size: { width: 300, height: 80 }, style: { fill: '#EEEEFF' } },
        { elementId: ids[0], size: { width: 400, height: 80 } },
      ],
    },
  }
  const dry = await registry.dryRun(call, ctx)
  if (dry.kind !== 'plan') throw new Error('未收到试算计划')
  const positions = () => ids.map((id) => ctx.store.getDocument().elements[id]!.position.x)
  expect(positions()).toEqual([0, 164, 328, 492, 656])
  const expected = [0, 424, 588, 912, 1076]
  const planned = new Map(dry.plan.updates.map((n) => [n.id, n.data?.position]))
  expect(ids.map((id) => planned.get(id))).toEqual(expected.map((x) => ({ x, y: 84 })))
  const result = await registry.execute(call, ctx)
  if (!result.ok) throw new Error(result.message)
  expect(positions()).toEqual(expected)
  expect(ctx.store.getDocument().elements[ids[2]!]).toMatchObject({
    size: { width: 300 },
    style: { fill: '#EEEEFF' },
  })
  expect(result.transaction?.operations).toHaveLength(5)
  expect(new Set(result.affectedIds).size).toBe(5)
})

it('只改字号也按新行高扩容，试算和执行都为下一行留出净空', async () => {
  const { registry, ctx } = setup()
  const result = await registry.execute(
    {
      toolName: 'create_elements',
      callId: 'font-size-create',
      input: {
        elements: ['校验订单\n核对金额\n发起审批', '下一步'].map((text, index) => ({
          kind: 'shape',
          tempId: 'tmp-card-' + index,
          text,
          position: { x: 0, y: index * 106 },
          size: { width: 160, height: 82 },
        })),
      },
    },
    ctx,
  )
  if (!result.ok) throw new Error(result.message)
  const [card, next] = result.affectedIds
  const call = {
    toolName: 'update_elements',
    callId: 'font-size-update',
    input: { updates: [{ elementId: card, style: { fontSize: 24 } }] },
  }
  const preview = await registry.dryRun(call, ctx)
  if (preview.kind !== 'plan') throw new Error('未收到试算计划')
  expect(ctx.store.getDocument().elements[card!]!.size.height).toBe(82)
  const updated = await registry.execute(call, ctx)
  if (!updated.ok) throw new Error(updated.message)
  const el = ctx.store.getDocument().elements[card!]!
  expect(el.size.height).toBeGreaterThanOrEqual(3 * 24 * 1.35 + 20)
  expect(ctx.store.getDocument().elements[next!]!.position.y).toBeGreaterThanOrEqual(
    el.size.height + 16,
  )
  expect(preview.plan.updates.find((u) => u.id === card)?.data?.size).toEqual(el.size)
  expect(updated.transaction?.operations).toHaveLength(2)
})
