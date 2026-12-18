/**
 * C 线人机协同与撤销恢复集成测试：
 * 覆盖 Agent create_elements → 用户移动元素并新建独立备注 → Agent connect_elements + arrange_elements →
 * 连续撤销 Agent 轮次后验证用户独立元素完好且画布结构不变量成立。
 */

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useCanvasUndo } from '../../app/useCanvasUndo'
import {
  buildTextElement,
  buildUserCreateTransaction,
  buildUserUpdateTransaction,
} from '../../canvas/interactions/userTransactions'
import { checkStructureInvariants } from '../../canvas/invariants'
import { createCanvasStore } from '../../canvas/store'
import type { CanvasElement } from '../../shared/element'
import { createBuiltinToolRegistry } from '../builtin'
import { inspectCanvasDocument } from '../insights/rule-engine'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'

describe('人机混编、connect_elements / arrange_elements 与撤销恢复集成', () => {
  it('撤销 Agent 整理与连线操作后，用户后续新增与移动的元素完整保留且不破坏结构不变量', async () => {
    const store = createCanvasStore()
    const registry = createBuiltinToolRegistry()
    const port: ToolStorePort = {
      apply: (tx) => store.applyTransaction(tx),
      getDocument: () => store.getDocument(),
    }
    const { result: undoHook } = renderHook(() => useCanvasUndo(store, 'canvas-c-integration'))

    const ctxFor = (episode: string): ToolExecutionContext => ({
      actorId: 'agent-c',
      episode,
      store: port,
      tempIds: createTempIdScope(() => `el-${episode}-${Math.random().toString(36).slice(2, 8)}`),
    })

    // 1. Agent 创建三个流程图节点
    const createRes = await registry.execute(
      {
        callId: 'c1',
        toolName: 'create_elements',
        input: {
          elements: [
            {
              kind: 'shape',
              shapeKind: 'rectangle',
              tempId: 'tmp-step-1',
              position: { x: 100, y: 120 },
              size: { width: 150, height: 70 },
              text: '采集输入',
            },
            {
              kind: 'shape',
              shapeKind: 'rectangle',
              tempId: 'tmp-step-2',
              position: { x: 400, y: 260 },
              size: { width: 150, height: 70 },
              text: '规则校验',
            },
            {
              kind: 'shape',
              shapeKind: 'rectangle',
              tempId: 'tmp-step-3',
              position: { x: 700, y: 120 },
              size: { width: 150, height: 70 },
              text: '事务写入',
            },
          ],
        },
      },
      ctxFor('ep-agent-create'),
    )
    expect(createRes.ok).toBe(true)
    if (!createRes.ok) return
    const [step1Id, step2Id, step3Id] = createRes.affectedIds as [string, string, string]

    // 2. 用户手动拖动 step2 并创建一条独立文本备注
    const userNote = buildTextElement({ x: 120, y: 520 }, '人工备注说明')
    store.applyTransaction(
      buildUserUpdateTransaction(
        [{ elementId: step2Id, patch: { position: { x: 420, y: 340 } } }],
        'ep-user-move',
      ),
    )
    store.applyTransaction(buildUserCreateTransaction([userNote], 'ep-user-note'))

    // 3. Agent 调用 connect_elements 连接既有三个节点
    const connectCtx = ctxFor('ep-agent-connect')
    const beforeCorrection = store.getDocument()
    const failed = await registry.execute(
      {
        callId: 'bad-connection',
        toolName: 'connect_elements',
        input: {
          connections: [
            { fromId: step1Id, toId: step2Id },
            { fromId: step2Id, toId: 'tmp-missing' },
          ],
        },
      },
      connectCtx,
    )
    expect(failed.ok).toBe(false)
    expect(store.getDocument()).toBe(beforeCorrection)
    const connectRes = await registry.execute(
      {
        callId: 'c2',
        toolName: 'connect_elements',
        input: {
          connections: [
            { fromId: step1Id, toId: step2Id },
            { fromId: step2Id, toId: step3Id },
          ],
        },
      },
      connectCtx,
    )
    expect(connectRes.ok).toBe(true)
    if (!connectRes.ok) return
    expect(connectRes.affectedIds).toHaveLength(2)

    // 4. Agent 调用 arrange_elements 将三个节点按行排齐
    const arrangeRes = await registry.execute(
      {
        callId: 'c3',
        toolName: 'arrange_elements',
        input: {
          elementIds: [step1Id, step2Id, step3Id],
          layout: 'row',
          gap: 32,
        },
      },
      ctxFor('ep-agent-arrange'),
    )
    expect(arrangeRes.ok).toBe(true)
    const arrangedY = store.getDocument().elements[step2Id]!.position.y
    expect(store.getDocument().elements[step1Id]!.position.y).toBe(arrangedY)
    expect(store.getDocument().elements[step3Id]!.position.y).toBe(arrangedY)
    expect(inspectCanvasDocument(store.getDocument()).score).toBe(100)

    // 5. 撤销 Agent 的 arrange_elements，验证 step2 回到用户拖动后的坐标且连线和人工备注完好
    act(() => {
      undoHook.current.undo()
    })
    expect(store.getDocument().elements[step2Id]?.position).toEqual({ x: 420, y: 340 })
    expect(store.getDocument().elements[userNote.id]).toBeDefined()
    expect(
      Object.values(store.getDocument().elements).filter(
        (el: CanvasElement) => el.type === 'connector',
      ),
    ).toHaveLength(2)
    expect(() => checkStructureInvariants(store.getDocument().elements)).not.toThrow()

    // 6. 继续撤销 Agent 的 connect_elements，验证连线清空而 3 个图形与用户备注均完整保留
    act(() => {
      undoHook.current.undo()
    })
    expect(
      Object.values(store.getDocument().elements).filter(
        (el: CanvasElement) => el.type === 'connector',
      ),
    ).toHaveLength(0)
    expect(store.getDocument().elements[step1Id]).toBeDefined()
    expect(store.getDocument().elements[step2Id]?.position).toEqual({ x: 420, y: 340 })
    expect(store.getDocument().elements[step3Id]).toBeDefined()
    expect(store.getDocument().elements[userNote.id]).toBeDefined()
    expect(() => checkStructureInvariants(store.getDocument().elements)).not.toThrow()

    // 此时规则引擎应准确检出 3 个自由图形处于孤立未连线状态
    const afterUndoReport = inspectCanvasDocument(store.getDocument())
    expect(afterUndoReport.findings.some((item) => item.kind === 'isolated-node')).toBe(true)

    // 7. 重做恢复连线后画布健康评分恢复为 100
    act(() => {
      undoHook.current.redo()
    })
    expect(
      Object.values(store.getDocument().elements).filter(
        (el: CanvasElement) => el.type === 'connector',
      ),
    ).toHaveLength(2)
    expect(inspectCanvasDocument(store.getDocument()).score).toBe(100)
  })
})
