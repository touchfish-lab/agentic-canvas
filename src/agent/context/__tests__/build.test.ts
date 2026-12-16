/** ContextBuilder(M2 任务 3.4):纯函数行为。 */

import { describe, expect, it } from 'vitest'
import { createHlc } from '../../../shared'
import type { AttributedTransaction, ConnectorElement } from '../../../shared'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
  buildUserUpdateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { buildCanvasContext } from '../build'
import { renderCanvasContext } from '../render'

describe('buildCanvasContext', () => {
  it('生成摘要、选中元素、附近元素与历史摘要', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 0, y: 0 }, '标题')
    const nearShape = buildShapeElement({ x: 180, y: 20 }, 'rectangle', '靠近的图形')
    const farShape = buildShapeElement({ x: 1200, y: 900 }, 'circle')
    store.applyTransaction(buildUserCreateTransaction([text, nearShape], 'ep-1'))
    store.applyTransaction(buildUserCreateTransaction([farShape], 'ep-2'))
    store.setSelection([text.id])

    const context = buildCanvasContext(store)

    expect(context.summary.total).toBe(3)
    expect(context.summary.text).toBe(1)
    expect(context.summary.shape).toBe(2)
    expect(context.selected.map((element) => element.id)).toEqual([text.id])
    expect(context.selected[0]?.text).toBe('标题')
    expect(context.nearby[0]?.id).toBe(nearShape.id)
    // 选中元素已由 selected 完整给出,目录里不再重复占预算
    expect(context.elementIndex.map((element) => element.id)).toEqual(
      expect.arrayContaining([nearShape.id, farShape.id]),
    )
    expect(context.elementIndex.map((element) => element.id)).not.toContain(text.id)
    expect(context.history.map((item) => item.episode)).toEqual(['ep-1', 'ep-2'])
    expect(context.history[1]?.elementIds).toContain(farShape.id)
  })

  it('estimatedChars 与真正发给 provider 的文本长度一致', () => {
    const store = createCanvasStore()
    const elements = Array.from({ length: 12 }, (_, index) =>
      buildTextElement({ x: index * 60, y: index * 40 }, `元素 ${index}`),
    )
    store.applyTransaction(buildUserCreateTransaction(elements, 'ep-budget'))
    store.setSelection([elements[0]!.id])

    const context = buildCanvasContext(store)

    expect(context.estimatedChars).toBe(renderCanvasContext(context).length)
  })

  it('默认预算下几十个元素也能完整进入目录', () => {
    const store = createCanvasStore()
    const elements = Array.from({ length: 30 }, (_, index) =>
      buildShapeElement({ x: (index % 6) * 120, y: Math.floor(index / 6) * 100 }, 'rectangle'),
    )
    store.applyTransaction(buildUserCreateTransaction(elements, 'ep-many'))

    const context = buildCanvasContext(store)

    expect(context.elementIndex).toHaveLength(30)
    expect(context.omitted).toBe(0)
    expect(context.estimatedChars).toBeGreaterThan(4_000)
  })

  it('低预算时先裁历史/目录,选中元素保留且显式报告 omitted', () => {
    const store = createCanvasStore()
    const selected = buildTextElement({ x: 0, y: 0 }, '必须保留的选中元素')
    const elements = [selected]
    for (let i = 0; i < 12; i += 1) {
      elements.push(buildTextElement({ x: i * 100, y: 200 }, `附近元素 ${i}`))
    }
    store.applyTransaction(buildUserCreateTransaction(elements, 'ep-big'))
    store.setSelection([selected.id])

    const context = buildCanvasContext(store, { maxChars: 4100 })

    expect(context.selected.map((element) => element.id)).toEqual([selected.id])
    expect(context.estimatedChars).toBeLessThanOrEqual(4100)
    expect(context.nearby.length).toBeLessThan(12)
    expect(context.history.length).toBeLessThanOrEqual(1)
    expect(context.omitted).toBeGreaterThan(0)
  })

  it('scene 元素在 elementIndex 中暴露持久化 spec', () => {
    const store = createCanvasStore()
    const scene = {
      id: 'scene-ctx',
      type: 'scene' as const,
      template: 'timeline',
      title: '时间线',
      spec: { template: 'timeline', title: '时间线' },
      position: { x: 0, y: 0 },
      size: { width: 100, height: 100 },
      style: {},
    }
    store.applyTransaction({
      id: 'tx-scene',
      origin: 'user',
      actorId: 'user-local',
      episode: 'ep-scene',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [{ kind: 'create', element: scene }],
    })
    const context = buildCanvasContext(store)
    const indexed = context.elementIndex.find((element) => element.id === scene.id)
    expect(indexed).toMatchObject({ type: 'scene', kind: 'timeline', text: '时间线' })
    expect(indexed?.spec).toEqual(scene.spec)
  })

  it('没有选中元素时以画布中心为参考,附近元素按距离排序', () => {
    const store = createCanvasStore()
    const a = buildTextElement({ x: 0, y: 0 }, 'A')
    const b = buildTextElement({ x: 500, y: 0 }, 'B')
    const c = buildTextElement({ x: 1000, y: 0 }, 'C')
    store.applyTransaction(buildUserCreateTransaction([a, b, c], 'ep-near'))

    const context = buildCanvasContext(store)

    expect(context.selected).toEqual([])
    expect(context.nearby).toHaveLength(3)
    // 以三者中心 (约 x=550) 为参考:b 最近
    expect(context.nearby[0]?.id).toBe(b.id)
  })

  it('connector 携带端点,且不污染画布范围与附近元素距离', () => {
    const store = createCanvasStore()
    const left = buildTextElement({ x: 100, y: 100 }, '左')
    const right = buildTextElement({ x: 900, y: 100 }, '右')
    const connector: ConnectorElement = {
      id: 'conn-lr',
      text: 'T7 取消续费',
      type: 'connector',
      fromId: left.id,
      toId: right.id,
      fromAnchor: 'right',
      toAnchor: 'left',
      // 真实渲染里 connector 的 position/size 只是包围盒投影
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      style: {},
    }
    const transaction: AttributedTransaction = {
      id: 'tx-conn',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-conn',
      hlc: createHlc(),
      operations: [
        { kind: 'create', element: left },
        { kind: 'create', element: right },
        { kind: 'create', element: connector },
      ],
    }
    store.applyTransaction(transaction)

    const context = buildCanvasContext(store)
    const contextConnector = context.elementIndex.find((element) => element.id === connector.id)
    const minX = Math.min(left.position.x, right.position.x)
    const minY = Math.min(left.position.y, right.position.y)

    expect(context.summary.connector).toBe(1)
    expect(context.summary.bounds).toEqual({
      x: minX,
      y: minY,
      width:
        Math.max(left.position.x + left.size.width, right.position.x + right.size.width) - minX,
      height:
        Math.max(left.position.y + left.size.height, right.position.y + right.size.height) - minY,
    })
    expect(contextConnector?.from).toBe(left.id)
    expect(contextConnector?.to).toBe(right.id)
    expect(contextConnector?.text).toBe('T7 取消续费')
    // connector 的几何是 (0,0) 投影盒,排序必须用两端中点:它正好落在线段中央
    expect(context.nearby[0]?.id).toBe(connector.id)
  })
})

describe('buildCanvasContext: 撤销后的历史一致性', () => {
  it('事务级撤销(带 reverts)后 history 不再报告已撤销的创建', () => {
    // 与 useCanvasUndo 的生产路径一致:撤销提交一条 origin user、带 reverts 的逆向事务,
    // 而不是 reset 文档。这里直接构造等价事务,锁住 buildHistory 对 reverts 的跳过逻辑。
    const store = createCanvasStore()
    const text = buildTextElement({ x: 10, y: 20 }, '会被事务级撤销的元素')
    store.applyTransaction(buildUserCreateTransaction([text], 'ep-create'))

    expect(buildCanvasContext(store).history.map((item) => item.elementIds)).toEqual([[text.id]])

    const createdTx = store.getSnapshot().transactions.at(-1)!
    store.applyTransaction({
      id: 'undo-tx-1',
      origin: 'user',
      actorId: 'user-local',
      episode: `undo:${createdTx.episode}`,
      hlc: createHlc(1759800000000, 1),
      operations: [{ kind: 'delete', elementId: text.id }],
      reverts: [createdTx.id],
    })

    const context = buildCanvasContext(store)
    expect(store.getDocument().elements[text.id]).toBeUndefined()
    expect(context.summary.total).toBe(0)
    // 撤销事务自身带 reverts,不作为「用户编辑」注入;原创建事务的元素已不存在,也不再报告
    expect(context.history).toEqual([])
  })

  it('快照回滚(keepTransactions)后 history 同样不报告已不存在的元素', () => {
    const store = createCanvasStore()
    const before = store.getDocument()
    const text = buildTextElement({ x: 10, y: 20 }, '会被撤销的元素')
    store.applyTransaction(buildUserCreateTransaction([text], 'ep-undo-me'))

    expect(buildCanvasContext(store).history.map((item) => item.elementIds)).toEqual([[text.id]])

    // 撤销:文档回滚,但 transactions 因 keepTransactions 保留
    store.reset(before, { keepTransactions: true })
    expect(store.getSnapshot().transactions).toHaveLength(1)

    const context = buildCanvasContext(store)
    // 画布已空,历史里不得再出现该元素 ID,否则模型会去引用一个幻觉 ID
    expect(context.summary.total).toBe(0)
    expect(context.history).toEqual([])
  })

  it('撤销后另一笔事务改成同值, 旧 update 不会复活', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 0, y: 0 }, '原值')
    store.applyTransaction(buildUserCreateTransaction([text], 'ep-create'))
    const beforeUpdate = store.getDocument()
    store.applyTransaction(
      buildUserUpdateTransaction([{ elementId: text.id, patch: { text: '更新值' } }], 'ep-update'),
    )
    // 模拟撤销 update 后,另一笔独立事务恰好改成同一个值
    store.reset(beforeUpdate, { keepTransactions: true })
    store.applyTransaction(
      buildUserUpdateTransaction([{ elementId: text.id, patch: { text: '更新值' } }], 'ep-other'),
    )

    const history = buildCanvasContext(store).history
    expect(history.map((item) => item.episode)).toEqual(['ep-create', 'ep-other'])
  })

  it('同一字段连续更新只保留最后一笔', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 0, y: 0 }, '拖我')
    store.applyTransaction(buildUserCreateTransaction([text], 'ep-create'))
    store.applyTransaction(
      buildUserUpdateTransaction(
        [{ elementId: text.id, patch: { position: { x: 50, y: 50 } } }],
        'ep-move',
      ),
    )
    store.applyTransaction(
      buildUserUpdateTransaction(
        [{ elementId: text.id, patch: { position: { x: 99, y: 99 } } }],
        'ep-move-2',
      ),
    )

    const history = buildCanvasContext(store).history
    expect(history.map((item) => item.episode)).toEqual(['ep-create', 'ep-move-2'])
  })

  it('撤销更新后, history 不再报告已撤销的修改', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 10, y: 20 }, '更新前')
    store.applyTransaction(buildUserCreateTransaction([text], 'ep-create'))
    const beforeUpdate = store.getDocument()
    store.applyTransaction(
      buildUserUpdateTransaction(
        [{ elementId: text.id, patch: { text: '更新后', position: { x: 100, y: 200 } } }],
        'ep-update',
      ),
    )
    expect((store.getDocument().elements[text.id] as { text?: string } | undefined)?.text).toBe(
      '更新后',
    )

    store.reset(beforeUpdate, { keepTransactions: true })
    const history = buildCanvasContext(store).history
    expect(history.map((item) => item.episode)).toEqual(['ep-create'])
  })

  it('撤销删除后, history 不再报告已删除', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 10, y: 20 }, '删除后撤销')
    store.applyTransaction(buildUserCreateTransaction([text], 'ep-create'))
    const beforeDelete = store.getDocument()
    store.applyTransaction(buildUserDeleteTransaction([text.id], 'ep-delete'))
    expect(store.getDocument().elements).toEqual({})

    store.reset(beforeDelete, { keepTransactions: true })
    const history = buildCanvasContext(store).history
    // delete 事务已被撤销,不能再作为“已删除”的事实进入上下文
    expect(history.map((item) => item.episode)).toEqual(['ep-create'])
    expect(history[0]?.elementIds).toEqual([text.id])
  })

  it('撤销后仍存在的元素保留在 history,已失效的被剔除', () => {
    const store = createCanvasStore()
    const kept = buildTextElement({ x: 0, y: 0 }, '保留')
    const removed = buildShapeElement({ x: 200, y: 0 }, 'rectangle', '撤销')
    store.applyTransaction(buildUserCreateTransaction([kept, removed], 'ep-mixed'))

    // 模拟撤销只回滚掉其中一个(与 reset 的文档快照语义一致)
    const docWithKeptOnly = {
      ...store.getDocument(),
      elements: { [kept.id]: store.getDocument().elements[kept.id]! },
    }
    store.reset(docWithKeptOnly, { keepTransactions: true })

    const history = buildCanvasContext(store).history
    expect(history).toHaveLength(1)
    expect(history[0]?.elementIds).toEqual([kept.id])
  })

  it('整笔操作都失效的 episode 不进 history,新旧 episode 顺序保持', () => {
    const store = createCanvasStore()
    const stale = buildTextElement({ x: 0, y: 0 }, '旧')
    store.applyTransaction(buildUserCreateTransaction([stale], 'ep-stale'))

    const beforeSecond = store.getDocument()
    const live = buildShapeElement({ x: 50, y: 50 }, 'circle', '新')
    store.applyTransaction(buildUserCreateTransaction([live], 'ep-live'))

    // 回到第二笔之前:ep-live 的元素消失,ep-stale 的元素仍在
    store.reset(beforeSecond, { keepTransactions: true })

    const episodes = buildCanvasContext(store).history.map((item) => item.episode)
    expect(episodes).toContain('ep-stale')
    expect(episodes).not.toContain('ep-live')
  })
})
