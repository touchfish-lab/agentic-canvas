import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { createContextSnapshot } from '../snapshot'
import { buildCanvasContext } from '../build'

describe('createContextSnapshot', () => {
  it('生成稳定 hash、选中 id 与字符预算信息', () => {
    const store = createCanvasStore()
    const element = buildShapeElement({ x: 10, y: 20 }, 'rectangle', '上下文图形')
    store.applyTransaction(buildUserCreateTransaction([element], 'ep-snapshot'))
    store.setSelection([element.id])

    const snapshot = createContextSnapshot(store, { maxChars: 2000 })
    expect(snapshot.hash).toMatch(/^[0-9a-f]{8}$/)
    expect(snapshot.selectedIds).toEqual([element.id])
    expect(snapshot.elementCount).toBe(1)
    expect(snapshot.estimatedChars).toBe(snapshot.text.length)
    expect(snapshot.estimatedTokens).toBeGreaterThan(0)
    expect(createContextSnapshot(store, { maxChars: 2000 }).hash).toBe(snapshot.hash)
  })

  it('Agent 事务不进入 Canvas history, 用户事务才进入', () => {
    const store = createCanvasStore()
    const userElement = buildShapeElement({ x: 0, y: 0 }, 'rectangle', '用户')
    store.applyTransaction(buildUserCreateTransaction([userElement], 'ep-user'))
    store.applyTransaction({
      id: 'agent-tx',
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-agent',
      hlc: { physical: Date.now(), counter: 2 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'agent-element',
            type: 'text',
            position: { x: 50, y: 50 },
            size: { width: 100, height: 40 },
            text: 'Agent',
            style: {},
          },
        },
      ],
    })

    const context = buildCanvasContext(store)
    expect(context.history.map((entry) => entry.episode)).toEqual(['ep-user'])
  })
})
