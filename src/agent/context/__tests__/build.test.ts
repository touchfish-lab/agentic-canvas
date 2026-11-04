/** ContextBuilder(M2 任务 3.4):纯函数行为。 */

import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { buildCanvasContext } from '../build'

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
    expect(context.elementIndex.map((element) => element.id)).toEqual(
      expect.arrayContaining([text.id, nearShape.id, farShape.id]),
    )
    expect(context.history.map((item) => item.episode)).toEqual(['ep-1', 'ep-2'])
    expect(context.history[1]?.elementIds).toContain(farShape.id)
  })

  it('低预算时先裁历史/附近,选中元素保留', () => {
    const store = createCanvasStore()
    const selected = buildTextElement({ x: 0, y: 0 }, '必须保留的选中元素')
    const elements = [selected]
    for (let i = 0; i < 12; i += 1) {
      elements.push(buildTextElement({ x: i * 100, y: 200 }, `附近元素 ${i}`))
    }
    store.applyTransaction(buildUserCreateTransaction(elements, 'ep-big'))
    store.setSelection([selected.id])

    const context = buildCanvasContext(store, { maxChars: 420 })

    expect(context.selected.map((element) => element.id)).toEqual([selected.id])
    expect(context.estimatedChars).toBeLessThanOrEqual(420)
    expect(context.nearby.length).toBeLessThan(12)
    expect(context.history.length).toBeLessThanOrEqual(1)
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
})
