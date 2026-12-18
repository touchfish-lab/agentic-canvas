import { act, renderHook } from '@testing-library/react'
import { it, expect } from 'vitest'
import { useCanvasUndo } from '../../app/useCanvasUndo'
import { layoutMindmap } from '../../canvas/layout/mindmap'
import { buildUserCreateTransaction } from '../../canvas/interactions/userTransactions'
import { checkStructureInvariants } from '../../canvas/invariants'
import { createCanvasStore } from '../../canvas/store'
import { createBuiltinToolRegistry } from '../builtin'
import { createTempIdScope } from '../temp-id'
import { deletionCases, reduced } from './fixtures/v3-new13'

it.each(
  deletionCases.flatMap((fixture) => ['场景', '自由图形'].map((mode) => ({ ...fixture, mode }))),
)(
  'V3新增13 $mode $nodeCount 节点真实删减、撤销、重做保持完整拓扑',
  async ({ mode, nodeCount, full, thirdLevel }) => {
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
    expect(nodes.filter((e) => e.type === 'shape')).toHaveLength(nodeCount)
    expect(elementIds).toHaveLength(nodeCount - 17)
    expect(nodes.filter((e) => e.type === 'connector')).toHaveLength(nodeCount - 1)
    const { result, unmount } = renderHook(() => useCanvasUndo(store, mode))
    await act(async () => {
      const removed = await execute('delete_elements', { elementIds })
      if (mode === '场景') {
        expect(removed).toMatchObject({
          ok: false,
          message: expect.stringContaining('reflow_scene'),
        })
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
    // 自由图形按原 ID 保留。场景重排按约定替换子元素，逐条核实保留的父子关系。
    const relations = (elements: typeof before) =>
      Object.values(elements).flatMap((edge) => {
        if (edge.type !== 'connector') return []
        const from = elements[edge.fromId]
        const to = elements[edge.toId]
        if (from?.type !== 'shape' || to?.type !== 'shape') throw new Error('导图连线端点无效')
        return thirdLevel.has(to.text) ? [] : [[from.text, to.text]]
      })
    expect(relations(after)).toHaveLength(16)
    expect(relations(after)).toEqual(expect.arrayContaining(relations(before)))
    for (const node of nodes) {
      if (mode === '自由图形' && node.type === 'shape' && !thirdLevel.has(node.text)) {
        expect(after[node.id]).toMatchObject({ type: 'shape', text: node.text })
      }
    }
    checkStructureInvariants(after)
    act(() => result.current.undo())
    expect(store.getDocument().elements).toEqual(before)
    checkStructureInvariants(store.getDocument().elements)
    act(() => result.current.redo())
    expect(store.getDocument().elements).toEqual(after)
    checkStructureInvariants(store.getDocument().elements)
    unmount()
  },
)
