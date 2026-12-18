import { act, renderHook } from '@testing-library/react'
import { it, expect } from 'vitest'
import { useCanvasUndo } from '../../app/useCanvasUndo'
import { layoutMindmap } from '../../canvas/layout/mindmap'
import { buildUserCreateTransaction } from '../../canvas/interactions/userTransactions'
import { checkStructureInvariants } from '../../canvas/invariants'
import { createCanvasStore } from '../../canvas/store'
import { createBuiltinToolRegistry } from '../builtin'
import { createTempIdScope } from '../temp-id'
import { full, reduced, thirdLevel } from './fixtures/v3-new13'

it.each(['场景', '自由图形'])('V3新增13 %s 真实删减、撤销、重做保持完整拓扑', async (mode) => {
  const store = createCanvasStore()
  const registry = createBuiltinToolRegistry()
  let nextId = 0
  const execute = (toolName: string, input: Record<string, unknown>) =>
    registry.execute(
      { toolName, callId: toolName, input },
      {
        actorId: 'agent',
        episode: toolName,
        store: {
          getDocument: () => store.getDocument(),
          apply: (tx) => store.applyTransaction(tx),
        },
        tempIds: createTempIdScope(() => 'node-' + ++nextId),
      },
    )
  if (mode === '场景') {
    const result = await execute('create_scene', full)
    if (!result.ok) throw new Error(result.message)
  } else {
    store.applyTransaction(buildUserCreateTransaction([...layoutMindmap(full).elements], 'free'))
  }
  const before = store.getDocument().elements
  const nodes = Object.values(before)
  const elementIds = nodes
    .filter((e) => e.type === 'shape' && thirdLevel.has(e.text))
    .map((e) => e.id)
  expect(elementIds).toHaveLength(32)
  expect(nodes.filter((e) => e.type === 'connector')).toHaveLength(48)
  const { result, unmount } = renderHook(() => useCanvasUndo(store, mode))
  await act(async () => {
    const removed = await execute('delete_elements', { elementIds })
    if (mode === '场景') {
      expect(removed).toMatchObject({ ok: false, message: expect.stringContaining('reflow_scene') })
      expect(store.getDocument().elements).toBe(before)
      expect(store.getSnapshot().transactions).toHaveLength(1)
      const sceneId = nodes.find((e) => e.type === 'scene')!.id
      const reflow = await execute('reflow_scene', { sceneId, spec: reduced })
      if (!reflow.ok) throw new Error(reflow.message)
    } else if (!removed.ok) throw new Error(removed.message)
  })
  const after = store.getDocument().elements
  expect(store.getSnapshot().transactions).toHaveLength(2)
  expect(Object.values(after).filter((e) => e.type === 'shape')).toHaveLength(17)
  expect(Object.values(after).filter((e) => e.type === 'connector')).toHaveLength(16)
  expect(elementIds.every((id) => !after[id])).toBe(true)
  checkStructureInvariants(after)
  act(() => result.current.undo())
  expect(store.getDocument().elements).toEqual(before)
  checkStructureInvariants(store.getDocument().elements)
  act(() => result.current.redo())
  expect(store.getDocument().elements).toEqual(after)
  checkStructureInvariants(store.getDocument().elements)
  unmount()
})
