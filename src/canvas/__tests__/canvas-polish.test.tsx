import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { CanvasElement, ConnectorElement, ShapeElement } from '../../shared/element'
import { type AttributedTransaction, createHlc } from '../../shared/transaction'
import { deriveElementAttributions } from '../attribution'
import { serializeCanvasDocumentJson, serializeCanvasSvg } from '../export'
import { CanvasView } from '../renderer/CanvasView'
import { createCanvasStore } from '../store'

afterEach(cleanup)

function makeShape(
  id: string,
  x: number,
  y: number,
  width: number = 100,
  height: number = 60,
): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width, height },
    text: id,
    style: {},
  }
}

function makeConnector(
  id: string,
  fromId: string,
  toId: string,
  stroke: string = '#dc2626',
  text?: string,
): ConnectorElement {
  return {
    id,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 0, height: 0 },
    ...(text === undefined ? {} : { text }),
    style: {
      stroke,
      arrowEnd: true,
    },
  }
}

function seedStore(
  elements: readonly CanvasElement[],
  origin: 'user' | 'agent' = 'user',
  actorId: string = 'user-local',
) {
  const store = createCanvasStore()
  const tx: AttributedTransaction = {
    id: `tx-${actorId}-${Date.now()}`,
    origin,
    actorId,
    episode: 'ep-seed',
    hlc: createHlc(1_000, 1),
    operations: elements.map((element) => ({ kind: 'create' as const, element })),
  }
  store.applyTransaction(tx)
  return store
}

describe('CanvasView M2 交互打磨与视觉修复', () => {
  it('支持空白处拖拽框选(Marquee)与 Shift 增量框选, 且抬手后的合成空白 click 不清空框选结果', () => {
    const store = seedStore([
      makeShape('s1', 60, 60),
      makeShape('s2', 200, 80),
      makeShape('s3', 520, 400),
    ])
    const onSelectionChange = vi.fn((ids: readonly string[]) => store.setSelection(ids))
    const { container } = render(
      <CanvasView store={store} width={800} height={600} onSelectionChange={onSelectionChange} />,
    )

    const svg = container.querySelector('svg') as SVGSVGElement
    const bg = container.querySelector('[data-role="canvas-background"]') as SVGRectElement

    fireEvent.pointerDown(bg, { button: 0, clientX: 40, clientY: 40, pointerId: 1 })
    fireEvent.pointerMove(svg, { clientX: 340, clientY: 200, pointerId: 1 })
    expect(container.querySelector('[data-role="marquee-box"]')).not.toBeNull()

    fireEvent.pointerUp(svg, { clientX: 340, clientY: 200, pointerId: 1 })
    // 模拟真实浏览器紧跟 pointerup 派发的背景 click
    fireEvent.click(bg, { clientX: 340, clientY: 200 })

    expect(store.getSnapshot().selectedIds).toEqual(['s1', 's2'])

    // 按住 Shift 增量框选右下角 s3
    fireEvent.pointerDown(bg, {
      button: 0,
      shiftKey: true,
      clientX: 500,
      clientY: 380,
      pointerId: 2,
    })
    fireEvent.pointerMove(svg, { shiftKey: true, clientX: 650, clientY: 500, pointerId: 2 })
    fireEvent.pointerUp(svg, { shiftKey: true, clientX: 650, clientY: 500, pointerId: 2 })

    expect(store.getSnapshot().selectedIds).toEqual(['s1', 's2', 's3'])
  })

  it('同批次连续派发 pointerdown/pointermove/pointerup 时不因 React 闭包滞后丢失框选', () => {
    const store = seedStore([
      makeShape('fast-1', 60, 60),
      makeShape('fast-2', 200, 80),
      makeShape('fast-3', 520, 400),
    ])
    const onSelectionChange = vi.fn((ids: readonly string[]) => store.setSelection(ids))
    const { container } = render(
      <CanvasView store={store} width={800} height={600} onSelectionChange={onSelectionChange} />,
    )

    const svg = container.querySelector('svg') as SVGSVGElement
    const bg = container.querySelector('[data-role="canvas-background"]') as SVGRectElement

    // 在同一个 act 批次内同步触发完整指针序列（模拟高负载下中间尚未重渲染）
    act(() => {
      bg.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          button: 0,
          clientX: 40,
          clientY: 40,
          pointerId: 7,
        }),
      )
      svg.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          clientX: 340,
          clientY: 200,
          pointerId: 7,
        }),
      )
      svg.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          clientX: 340,
          clientY: 200,
          pointerId: 7,
        }),
      )
    })

    expect(store.getSnapshot().selectedIds).toEqual(['fast-1', 'fast-2'])
  })

  it('支持 Shift+Click 多选切换与多节点整组原子拖拽', () => {
    const store = seedStore([makeShape('a', 100, 100), makeShape('b', 260, 140)])
    const onSelectionChange = vi.fn((ids: readonly string[]) => store.setSelection(ids))
    const onElementsMove = vi.fn()
    const { container } = render(
      <CanvasView
        store={store}
        width={800}
        height={600}
        onSelectionChange={onSelectionChange}
        onElementsMove={onElementsMove}
      />,
    )

    const nodeA = container.querySelector('[data-element-id="a"]') as SVGGElement
    const nodeB = container.querySelector('[data-element-id="b"]') as SVGGElement
    const svg = container.querySelector('svg') as SVGSVGElement

    fireEvent.click(nodeA)
    expect(store.getSnapshot().selectedIds).toEqual(['a'])

    fireEvent.click(nodeB, { shiftKey: true })
    expect(store.getSnapshot().selectedIds).toEqual(['a', 'b'])

    // 拖动多选组中的任一节点, 整组保持相对间距一并提交
    fireEvent.pointerDown(nodeA, { clientX: 120, clientY: 120, pointerId: 5 })
    fireEvent.pointerMove(svg, { clientX: 170, clientY: 150, pointerId: 5 })
    fireEvent.pointerUp(svg, { clientX: 170, clientY: 150, pointerId: 5 })

    expect(onElementsMove).toHaveBeenCalledTimes(1)
    expect(onElementsMove).toHaveBeenCalledWith([
      { id: 'a', position: { x: 150, y: 130 } },
      { id: 'b', position: { x: 310, y: 170 } },
    ])
  })

  it('拖拽接近其他节点边缘 5px 内触发智能对齐参考线与自动吸附', async () => {
    const store = seedStore([makeShape('ref', 200, 80), makeShape('moving', 50, 260)])
    store.setSelection(['moving'])
    const onElementMove = vi.fn()
    const { container } = render(
      <CanvasView store={store} width={800} height={600} onElementMove={onElementMove} />,
    )

    const moving = container.querySelector('[data-element-id="moving"]') as SVGGElement
    const svg = container.querySelector('svg') as SVGSVGElement

    // 从 x=50 拖到 x=197 (距 ref.x=200 仅差 3px <= 5px), 应自动吸附到 x=200 并渲染对齐参考线
    fireEvent.pointerDown(moving, { clientX: 50, clientY: 260, pointerId: 9 })
    fireEvent.pointerMove(svg, { clientX: 197, clientY: 260, pointerId: 9 })
    await waitFor(() =>
      expect(
        container.querySelector('[data-role="alignment-guide"][data-axis="x"]'),
      ).not.toBeNull(),
    )

    fireEvent.pointerUp(svg, { clientX: 197, clientY: 260, pointerId: 9 })
    expect(onElementMove).toHaveBeenCalledWith('moving', { x: 200, y: 260 })
    // 抬手后参考线自动消失
    expect(container.querySelector('[data-role="alignment-guide"]')).toBeNull()
  })

  it('支持方向键微调(1px / Shift+10px)、Ctrl+A 全选与 Escape 取消选择', () => {
    const store = seedStore([makeShape('n1', 100, 100), makeShape('n2', 300, 100)])
    const onSelectionChange = vi.fn((ids: readonly string[]) => store.setSelection(ids))
    const onElementsMove = vi.fn()
    render(
      <CanvasView
        store={store}
        width={800}
        height={600}
        onSelectionChange={onSelectionChange}
        onElementsMove={onElementsMove}
      />,
    )

    // Ctrl+A 全选
    fireEvent.keyDown(window, { key: 'a', ctrlKey: true })
    expect(store.getSnapshot().selectedIds).toEqual(['n1', 'n2'])

    // 右方向键微调 1px
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(onElementsMove).toHaveBeenLastCalledWith([
      { id: 'n1', position: { x: 101, y: 100 } },
      { id: 'n2', position: { x: 301, y: 100 } },
    ])

    // Shift + 下方向键微调 10px
    fireEvent.keyDown(window, { key: 'ArrowDown', shiftKey: true })
    expect(onElementsMove).toHaveBeenLastCalledWith([
      { id: 'n1', position: { x: 100, y: 110 } },
      { id: 'n2', position: { x: 300, y: 110 } },
    ])

    // Escape 清空选中
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(store.getSnapshot().selectedIds).toEqual([])
  })

  it('修正四角缩放手柄光标方向, 并为连线提供 14px 热区、独立颜色箭头与选中覆盖层', () => {
    const store = seedStore([
      makeShape('from', 100, 100),
      makeShape('to', 380, 100),
      makeConnector('c-red', 'from', 'to', '#dc2626', 'HTTP 请求'),
    ])
    store.setSelection(['from'])

    const { container, rerender } = render(
      <CanvasView store={store} width={800} height={600} onElementResize={() => {}} />,
    )

    // 验证四角缩放光标 (审查整改: ne/sw 应为 nesw-resize)
    const nw = container.querySelector('[data-corner="nw"]') as HTMLElement
    const ne = container.querySelector('[data-corner="ne"]') as HTMLElement
    const sw = container.querySelector('[data-corner="sw"]') as HTMLElement
    const se = container.querySelector('[data-corner="se"]') as HTMLElement
    expect(nw.style.cursor).toBe('nwse-resize')
    expect(se.style.cursor).toBe('nwse-resize')
    expect(ne.style.cursor).toBe('nesw-resize')
    expect(sw.style.cursor).toBe('nesw-resize')

    // 验证连线 14px 透明热区、独立 marker 颜色(非 context-stroke)与胶囊标签
    const hitPath = container.querySelector('[data-element-id="c-red"] [data-role="connector-hit"]')
    expect(hitPath?.getAttribute('stroke-width')).toBe('14')

    const markerPath = container.querySelector('#connector-arrow-end-c-red path')
    expect(markerPath?.getAttribute('fill')).toBe('#dc2626')
    expect(container.querySelector('[data-role="connector-label"]')?.textContent).toBe('HTTP 请求')

    // 选中连线时出现连线专属高亮覆盖层
    store.setSelection(['c-red'])
    rerender(<CanvasView store={store} width={800} height={600} onElementResize={() => {}} />)
    expect(container.querySelector('[data-role="connector-selection-overlay"]')).not.toBeNull()
  })

  it('开启归因模式时渲染对应来源角标, 并在导出 SVG 时剔除瞬态辅助层', () => {
    const store = seedStore([makeShape('user-node', 80, 80)], 'user', 'user-local')
    store.applyTransaction({
      id: 'tx-agent-1',
      origin: 'agent',
      actorId: 'agent-runtime',
      episode: 'ep-agent',
      hlc: createHlc(2_000, 0),
      operations: [{ kind: 'create', element: makeShape('agent-node', 260, 80) }],
    })
    store.setSelection(['user-node'])

    const snap = store.getSnapshot()
    const summary = deriveElementAttributions(snap.transactions, snap.document.elements)

    let capturedSvg: SVGSVGElement | null = null
    const { container } = render(
      <CanvasView
        store={store}
        showAttribution
        attributions={summary.byElementId}
        attributionFilter="agent"
        onElementResize={() => {}}
        svgRefCallback={(node) => {
          capturedSvg = node
        }}
      />,
    )

    expect(
      container.querySelector('[data-element-id="user-node"] [data-role="attribution-badge"]'),
    ).not.toBeNull()
    // 归因角标只渲染角标胶囊，不在图形外圈绘制矩形外框
    expect(
      container.querySelectorAll(
        '[data-element-id="user-node"] [data-role="attribution-badge"] rect',
      ),
    ).toHaveLength(1)
    expect(
      container
        .querySelector('[data-element-id="agent-node"] [data-role="attribution-badge"]')
        ?.getAttribute('data-attribution'),
    ).toBe('agent')

    // 筛选 agent 时, user-node 视觉弱化
    const userGroup = container.querySelector('[data-element-id="user-node"]') as HTMLElement
    expect(userGroup.style.opacity).toBe('0.25')

    // 验证 SVG 导出净化掉选中框与缩放手柄
    expect(capturedSvg).not.toBeNull()
    const exportedSvg = serializeCanvasSvg(capturedSvg!)
    expect(exportedSvg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(exportedSvg).toContain('data-element-id="agent-node"')
    expect(exportedSvg).not.toContain('data-role="resize-handle"')

    const exportedJson = serializeCanvasDocumentJson(snap.document)
    expect(JSON.parse(exportedJson).elements['agent-node']).toBeDefined()
  })
})

import { buildUserDeleteTransaction } from '../interactions/userTransactions'
import { InlineTextEditor } from '../interactions/InlineTextEditor'
import { computeMultiAlignUpdates } from '../../app/ui/layoutHelpers'
import { parseStreamingToolGhosts } from '../../agent/harness/streamingGhostParser'
import { computeConnectorPathPoints } from '../../shared/geometry'
import { roundedPolylinePath } from '../renderer/connectorPath'

it('重复瞬态不广播，删除后清理无效的焦点和选区', () => {
  const store = seedStore([makeShape('a', 10, 20), makeShape('b', 80, 90)])
  const listener = vi.fn()
  store.subscribe(listener)
  for (let i = 0; i < 2; i++) {
    store.setSelection(['a', 'b'])
    store.setHighlight(['a'])
    store.setFocus('a')
  }
  expect(listener).toHaveBeenCalledTimes(3)
  expect(store.getSnapshot()).toBe(store.getSnapshot())
  store.applyTransaction(buildUserDeleteTransaction(['a']))
  expect(store.getSnapshot()).toMatchObject({
    selectedIds: ['b'],
    highlightedIds: [],
    focusedId: null,
  })
})
it('画板外微调和对齐不跳回画板，Escape 丢弃预览', () => {
  const a = makeShape('a', -230, 100),
    b = makeShape('b', 30, 100)
  expect(computeMultiAlignUpdates([a, b], 'left')).toContainEqual({
    elementId: 'b',
    patch: { position: { x: -230, y: 100 } },
  })
  const store = seedStore([a, b])
  store.setSelection(['a'])
  const move = vi.fn(),
    select = vi.fn()
  const { container } = render(
    <CanvasView store={store} onElementMove={move} onSelectionChange={select} />,
  )
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(move).toHaveBeenCalledWith('a', { x: -229, y: 100 })
  move.mockClear()
  const svg = container.querySelector('svg')!
  fireEvent.pointerDown(container.querySelector('[data-element-id="a"]')!, {
    button: 0,
    clientX: 10,
    clientY: 10,
  })
  fireEvent.pointerMove(svg, { clientX: 50, clientY: 50 })
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.pointerUp(svg, { clientX: 50, clientY: 50 })
  expect(move).not.toHaveBeenCalled()
  expect(select).not.toHaveBeenCalledWith([])
})
it('悬停时不重新读取另一个节点的标签', () => {
  const read = vi.fn(() => '乙')
  const store = seedStore([
    makeShape('a', 10, 20),
    {
      ...makeShape('b', 200, 80),
      get text() {
        return read()
      },
    },
  ])
  const { container } = render(<CanvasView store={store} />)
  expect(read).toHaveBeenCalled()
  read.mockClear()
  fireEvent.pointerOver(container.querySelector('[data-element-id="a"]')!)
  expect(container.querySelector('[data-role="hover-outline"]')).toBeTruthy()
  expect(read).not.toHaveBeenCalled()
})
it('多行行内输入增高且左对齐文字初始居中', () => {
  const { getByTestId } = render(
    <InlineTextEditor point={{ x: 0, y: 0 }} height={60} onCommit={vi.fn()} onCancel={vi.fn()} />,
  )
  const input = getByTestId('inline-text-editor')
  expect(parseFloat(input.style.paddingBlock)).toBeGreaterThan(16)
  Object.defineProperty(input, 'scrollHeight', { value: 90 })
  fireEvent.input(input, { target: { value: '甲\n乙\n丙' } })
  expect(input.style.height).toBe('94px')
})
it('流式连线与正式连线使用同样的圆角路径', () => {
  const a = makeShape('a', 0, 0),
    b = makeShape('b', 260, 180)
  const elements = [
    ...[a, b].map((node) => ({ ...node, kind: 'shape', tempId: node.id })),
    { kind: 'connector', fromTempId: 'a', toTempId: 'b' },
  ]
  const ghosts = parseStreamingToolGhosts('create_elements', JSON.stringify({ elements }), 'c')
  const { container } = render(<CanvasView store={createCanvasStore()} streamingGhosts={ghosts} />)
  expect(container.querySelector('[data-ghost-kind="connector"] path')?.getAttribute('d')).toBe(
    roundedPolylinePath(computeConnectorPathPoints(a, b)),
  )
})

it('35% 缩放时修正图形低对比文字且不改写文档', () => {
  const style = { fill: '#ffffffff', color: 'rgba(0, 0, 0, 0.2)' }
  const store = seedStore([{ ...makeShape('idle', 60, 60), style }], 'agent')
  const { container } = render(
    <CanvasView store={store} width={800} height={600} viewportScale={0.35} lod="mid" />,
  )
  const label = container.querySelector<HTMLElement>('[data-role="element-label"]')
  expect(label?.textContent).toBe('idle')
  expect(label?.style.color).toBe('rgb(0, 0, 0)')
  expect(store.getDocument().elements.idle?.style.color).toBe('rgba(0, 0, 0, 0.2)')
})
