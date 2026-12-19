import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { ShapeElement } from '../../../shared/element'
import { createBuiltinToolRegistry } from '../../../tools/builtin'
import type { ToolExecutionContext } from '../../../tools/registry'
import { createTempIdScope } from '../../../tools/temp-id'
import { decodeHtmlEntities, normalizeLabel } from '../../layout/measure'
import { buildConnectorElement, buildShapeElement } from '../../interactions/userTransactions'
import { createCanvasStore } from '../../store'
import { ElementView } from '../ElementView'
import { resolveLod } from '../lod'

afterEach(cleanup)

it('画布标签保留代码、路径、转义文字和带属性的标签', () => {
  const source = [
    '`<br>`',
    '``<br/>``',
    '```html\n<Br />\n```',
    '~~~html\n<BR>\n~~~',
    'const line = "<br>"',
    "value.split('<br>')",
    'C:\\new',
    '\\<br>',
    '<br title="说明">',
    '\\\\n',
  ].join(' ')
  expect(normalizeLabel(source)).toBe(source)
  const literal = '```html\n&gt;\n``` C:\\new\\&gt;'
  expect(decodeHtmlEntities(literal)).toBe(literal)
  expect(normalizeLabel(literal)).toBe(literal)
  expect(normalizeLabel('甲<BR>乙<br/>丙<Br />丁\\n戊')).toBe('甲\n乙\n丙\n丁\n戊')
})

it('多层字符引用一次还原，受保护片段、无效码位和重复处理保持稳定', () => {
  const literal = '`&amp;gt;` C:\\new\\&amp;gt; &#0; &#xD800; &#1114112;'
  const text = 'A &amp;gt; B&#38;lt;br&#x26;gt;C&#92;nD &amp;#x1F34E; '
  const expected = 'A > B\nC\nD 🍎 ' + literal
  expect(normalizeLabel(text + literal)).toBe(expected)
  expect(normalizeLabel(expected)).toBe(expected)
  expect(normalizeLabel('&quot;&lt;br&gt;&quot;')).toBe('"<br>"')
  expect(decodeHtmlEntities('A &amp;#62; B &lt;br&gt;')).toBe('A > B <br>')
  expect(decodeHtmlEntities('&' + 'amp;'.repeat(10_000) + 'gt;')).toBe('>')
})

it('创建与更新写入真实换行，拒绝只有换行的更新', async () => {
  const store = createCanvasStore()
  const registry = createBuiltinToolRegistry()
  const context: ToolExecutionContext = {
    actorId: 'agent',
    episode: 'labels',
    store: {
      apply: (tx) => store.applyTransaction(tx),
      getDocument: () => store.getDocument(),
    },
    tempIds: createTempIdScope(() => crypto.randomUUID()),
  }
  const element = {
    kind: 'shape',
    tempId: 'tmp-review',
    shapeKind: 'diamond',
    position: { x: 100, y: 100 },
    size: { width: 200, height: 120 },
    text: '评审会 <BR> 通过?',
  }
  const created = await registry.execute(
    { callId: 'create', toolName: 'create_elements', input: { elements: [element] } },
    context,
  )
  if (!created.ok) throw new Error(created.message)
  const elementId = created.affectedIds[0]!
  const current = () => store.getDocument().elements[elementId]
  expect(current()).toMatchObject({ text: '评审会 \n 通过?' })
  const update = (text: string) =>
    registry.execute(
      {
        callId: crypto.randomUUID(),
        toolName: 'update_elements',
        input: { updates: [{ elementId, text }] },
      },
      context,
    )
  expect((await update('甲<br />乙 `<BR>`')).ok).toBe(true)
  expect(current()).toMatchObject({ text: '甲\n乙 `<BR>`' })
  expect((await update('<br>')).ok).toBe(false)
  expect(current()).toMatchObject({ text: '甲\n乙 `<BR>`' })
})

it('旧卡片切换行数和缩放时保留换行样式，远景正文按空间显示', () => {
  const at = (text: string, scale: number, width: number) => {
    const element: ShapeElement = {
      type: 'shape',
      id: 'card',
      shapeKind: 'rectangle',
      position: { x: 0, y: 0 },
      size: { width, height: 126 },
      text,
      style: { fontSize: 14 },
    }
    return (
      <svg>
        <ElementView
          element={element}
          elements={{ card: element }}
          highlighted={false}
          focused={false}
          lod={resolveLod(scale)}
          viewportScale={scale}
        />
      </svg>
    )
  }
  const { container, rerender } = render(at('标题', 1, 240))
  const label = container.querySelector<HTMLElement>('[data-role="element-label"]')!
  expect(label.style.textWrapStyle).toBe('balance')
  for (const scale of [0.86, 0.2, 1]) {
    rerender(at('标题<BR>本地开发与国产算力注记', scale, 440))
    expect(label.textContent).toBe('标题\n本地开发与国产算力注记')
    expect(label.style.whiteSpace).toBe('pre-wrap')
    expect(label.style.textWrapStyle).toBe('pretty')
    expect(label.style.textWrap).toBe('')
  }
  rerender(at('标题<BR>本地开发与国产算力注记', 0.2, 130))
  expect(label.textContent).toBe('标题')
})

it('来源与象限标签中的 HTML 字符引用按文字语义渲染', () => {
  const make = (scale: number) => {
    const element: ShapeElement = {
      type: 'shape',
      id: 'entity-label',
      shapeKind: 'rectangle',
      position: { x: 0, y: 0 },
      size: { width: 260, height: 52 },
      text: '来源 A &gt; B `&gt;`',
      style: { fontSize: 14 },
    }
    return (
      <svg>
        <ElementView
          element={element}
          elements={{ 'entity-label': element }}
          highlighted={false}
          focused={false}
          lod={resolveLod(scale)}
          viewportScale={scale}
        />
      </svg>
    )
  }
  const { container, rerender } = render(make(1))
  const label = container.querySelector<HTMLElement>('[data-role="element-label"]')!
  expect(label.textContent).toBe('来源 A > B `&gt;`')
  for (const scale of [0.4, 0.2]) {
    rerender(make(scale))
    expect(label.textContent).toBe('来源 A > B `&gt;`')
  }
})

it.each([
  [{}, false, true],
  [{ arrowStart: true, arrowEnd: false }, true, false],
  [{ arrowStart: true, arrowEnd: true }, true, true],
  [{ arrowEnd: false }, false, false],
] as const)('渲染方向与属性栏和删除审批一致 %j', (style, start, end) => {
  const a = buildShapeElement({ x: 0, y: 0 }, 'rectangle')
  const b = buildShapeElement({ x: 260, y: 0 }, 'rectangle')
  const edge = { ...buildConnectorElement(a, b, 'right', 'left'), style }
  const { container } = render(
    <svg>
      <ElementView
        element={edge}
        elements={{ [a.id]: a, [b.id]: b, [edge.id]: edge }}
        highlighted={false}
        focused={false}
        lod={resolveLod(1)}
        viewportScale={1}
      />
    </svg>,
  )
  expect(Boolean(container.querySelector('path[marker-start]'))).toBe(start)
  expect(Boolean(container.querySelector('path[marker-end]'))).toBe(end)
})
