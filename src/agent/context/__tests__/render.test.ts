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

  it('产品结构/参数场景引导 create_scene, 不要求模型写坐标', () => {
    const rendered = renderCanvasContext(buildCanvasContext(createCanvasStore()))
    expect(rendered).toContain('优先使用 create_scene 或 create_elements')
    expect(rendered).toContain('create_scene')
    expect(rendered).toContain('不要为这类场景计算 position/size')
    expect(rendered).toContain('适合人群')
    expect(rendered).toContain('web_search')
    expect(rendered).toContain('图片')
    expect(rendered).toContain('timeline')
    expect(rendered).toContain('comparison-table')
    expect(rendered).toContain('product-mindmap')
    expect(rendered).toContain('reflow_scene')
    expect(rendered).toContain('search_elements')
    expect(rendered).toContain('arrange_elements')
  })
})
