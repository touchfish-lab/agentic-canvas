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
    expect(element?.text).toBe('新文本')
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
})
