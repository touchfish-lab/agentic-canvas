import { describe, expect, it } from 'vitest'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext } from '../registry'
import { createTempIdScope } from '../temp-id'

const ctx: ToolExecutionContext = {
  actorId: 'agent-brief',
  episode: 'ep-brief',
  store: {
    apply: () => {
      throw new Error('read-only')
    },
    getDocument: () => ({
      schemaVersion: 1,
      id: 'd',
      title: 'd',
      elements: {},
      createdAt: 0,
      updatedAt: 0,
    }),
  },
  tempIds: createTempIdScope(() => 'id'),
}

describe('research_brief', () => {
  it('输出四类 query 和 artDirection', async () => {
    const registry = createBuiltinToolRegistry()
    const result = await registry.execute(
      {
        callId: 'brief-1',
        toolName: 'research_brief',
        input: { topic: 'BLG 3:1 T1', style: 'noir' },
      },
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const output = result.output as {
      queries: Record<string, string[]>
      artDirection: Record<string, unknown>
      imageNeeds: string[]
    }
    expect(Object.keys(output.queries)).toEqual(['facts', 'photos', 'environment', 'direction'])
    expect(output.queries.photos?.join(' ')).toContain('官方')
    expect(output.artDirection).toMatchObject({ imageTreatment: 'noir', typography: 'condensed' })
    expect(output.imageNeeds.length).toBeGreaterThan(0)
    expect(result.transaction).toBeUndefined()
  })

  it('空 topic / 非法 style 被拒绝', async () => {
    const registry = createBuiltinToolRegistry()
    const empty = await registry.execute(
      { callId: 'brief-2', toolName: 'research_brief', input: { topic: ' ' } },
      ctx,
    )
    expect(empty.ok).toBe(false)
    const fallback = await registry.execute(
      { callId: 'brief-3', toolName: 'research_brief', input: { topic: 'x', style: 'unknown' } },
      ctx,
    )
    expect(fallback.ok).toBe(false)
  })
})
