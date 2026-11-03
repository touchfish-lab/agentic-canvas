import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildTextElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { buildCanvasContext } from '../build'
import { renderCanvasContext } from '../render'

describe('renderCanvasContext', () => {
  it('把摘要/选中元素渲染为 system context,而不是完整文档', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 10, y: 20 }, '选中元素')
    store.applyTransaction(buildUserCreateTransaction([text], 'ep-render'))
    store.setSelection([text.id])

    const rendered = renderCanvasContext(buildCanvasContext(store, { maxChars: 4000 }))

    expect(rendered).toContain('Agentic Canvas')
    expect(rendered).toContain('<canvas_context>')
    expect(rendered).toContain('选中元素')
    expect(rendered).toContain('"summary"')
    expect(rendered).not.toContain('"schemaVersion"')
  })
})
