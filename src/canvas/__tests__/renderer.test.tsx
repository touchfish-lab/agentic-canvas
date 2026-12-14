import { describe, expect, it, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { createCanvasStore } from '../store'
import { CanvasView } from '../renderer/CanvasView'
import { type AttributedTransaction, createHlc } from '../../shared/transaction'
import { createEmptyCanvasDocument } from '../../shared/element'
import type { CanvasStore, CanvasStoreSnapshot } from '../../shared/store'
import type {
  CanvasElement,
  ShapeElement,
  TextElement,
  ConnectorElement,
} from '../../shared/element'

afterEach(cleanup)

let txCounter = 0

/** 构造测试用创建事务 */
function createTx(elements: readonly CanvasElement[]): AttributedTransaction {
  txCounter += 1
  return {
    id: `txn-render-${txCounter}`,
    origin: 'agent',
    actorId: 'agent-test',
    episode: `ep-render-${txCounter}`,
    hlc: createHlc(Date.now(), txCounter),
    operations: elements.map((element) => ({ kind: 'create' as const, element })),
  }
}

function shape(id: string, kind: ShapeElement['shapeKind'], x: number, y: number): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: kind,
    position: { x, y },
    size: { width: 100, height: 60 },
    text: `标签-${id}`,
    style: {},
  }
}

function textElement(id: string, x: number, y: number, content: string): TextElement {
  return {
    id,
    type: 'text',
    position: { x, y },
    size: { width: 200, height: 60 },
    text: content,
    style: {},
  }
}

function connector(id: string, fromId: string, toId: string): ConnectorElement {
  return {
    id,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 0, height: 0 },
    style: {},
  }
}

function setupStore(): ReturnType<typeof createCanvasStore> {
  const store = createCanvasStore()
  store.applyTransaction(
    createTx([
      textElement('t1', 100, 100, 'hello 画布'),
      shape('r1', 'rectangle', 300, 100),
      shape('c1', 'circle', 500, 100),
      shape('d1', 'diamond', 300, 300),
      shape('tri1', 'triangle', 500, 300),
      shape('h1', 'hexagon', 700, 100),
      shape('s1', 'star', 700, 300),
      connector('conn1', 'r1', 'c1'),
    ]),
  )
  return store
}

describe('SVG 渲染三类元素(任务 6.1)', () => {
  it('文本、六种图形与连线全部出现在 DOM 中', () => {
    const store = setupStore()
    const { container } = render(<CanvasView store={store} />)

    const groups = container.querySelectorAll('[data-element-id]')
    expect(groups).toHaveLength(8)

    // 文本经 foreignObject 容器渲染
    const textDiv = container.querySelector('[data-element-id="t1"] foreignObject div')
    expect(textDiv?.textContent).toBe('hello 画布')

    // 四类图形节点
    expect(container.querySelector('[data-element-id="r1"] rect')).not.toBeNull()
    expect(container.querySelector('[data-element-id="c1"] ellipse')).not.toBeNull()
    expect(container.querySelectorAll('[data-element-id="d1"] polygon')).toHaveLength(1)
    expect(container.querySelectorAll('[data-element-id="tri1"] polygon')).toHaveLength(1)
    expect(container.querySelectorAll('[data-element-id="h1"] polygon')).toHaveLength(1)
    expect(container.querySelectorAll('[data-element-id="s1"] polygon')).toHaveLength(1)

    // 图形标签
    expect(
      container.querySelector('[data-element-id="r1"] [data-role="element-label"]')?.textContent,
    ).toBe('标签-r1')
  })

  it('connector auto 端点按两端元素几何计算: 并排矩形与椭圆连线落在相接边缘', () => {
    const store = setupStore()
    const { container } = render(<CanvasView store={store} />)

    const path = container.querySelector('[data-element-id="conn1"] [data-role="connector-line"]')
    expect(path).not.toBeNull()
    // r1: (300,100,100,60) 右缘 x=400; c1: (500,100,100,60) 左缘 x=500; 纵向中心 y=130
    const d = path?.getAttribute('d') ?? ''
    expect(d).toMatch(/^M 400 130/)
    expect(d).toContain('500 130')
  })

  it('store 事务应用后渲染自动更新(订阅驱动, 任务 5.4)', () => {
    const store = setupStore()
    const { container } = render(<CanvasView store={store} />)

    act(() => {
      store.applyTransaction({
        id: 'txn-move-1',
        origin: 'agent',
        actorId: 'agent-test',
        episode: 'ep-move-1',
        hlc: createHlc(Date.now(), 99),
        operations: [
          {
            kind: 'update',
            elementId: 'r1',
            patch: { position: { x: 800, y: 500 } },
          },
        ],
      })
    })

    const rect = container.querySelector('[data-element-id="r1"] rect')
    expect(rect?.getAttribute('x')).toBe('800')
    expect(rect?.getAttribute('y')).toBe('500')

    // 移动后 conn1 的起点跟随重算: 新中心 (850,530) 朝 c1 中心连线从上缘穿出
    const path = container.querySelector('[data-element-id="conn1"] [data-role="connector-line"]')
    expect(path?.getAttribute('d')).toMatch(/^M 827\.5 500/)
  })

  it('从连接点拖到另一个元素创建连接, 空白处取消', () => {
    const store = createCanvasStore()
    store.applyTransaction(
      createTx([shape('a', 'rectangle', 100, 100), shape('b', 'rectangle', 400, 100)]),
    )
    store.setSelection(['a'])
    const onConnect = vi.fn()
    const { container } = render(<CanvasView store={store} onConnect={onConnect} />)
    const svg = container.querySelector('svg') as SVGSVGElement
    const port = container.querySelector(
      '[data-role="connection-port"][data-anchor="right"]',
    ) as SVGCircleElement
    expect(port).not.toBeNull()

    fireEvent.pointerDown(port, { clientX: 240, clientY: 140, pointerId: 1 })
    fireEvent.pointerMove(svg, { clientX: 470, clientY: 140, pointerId: 1 })
    expect(container.querySelector('[data-role="connection-preview"]')).not.toBeNull()
    fireEvent.pointerUp(svg, { clientX: 470, clientY: 140, pointerId: 1 })

    expect(onConnect).toHaveBeenCalledWith({
      fromId: 'a',
      toId: 'b',
      fromAnchor: 'right',
      toAnchor: 'left',
    })
  })

  it('连接目标按几何推断 toAnchor, 离开目标清除高亮', () => {
    const store = createCanvasStore()
    store.applyTransaction(
      createTx([shape('a', 'rectangle', 100, 100), shape('b', 'rectangle', 100, 300)]),
    )
    store.setSelection(['a'])
    const onConnect = vi.fn()
    const { container } = render(<CanvasView store={store} onConnect={onConnect} />)
    const svg = container.querySelector('svg') as SVGSVGElement
    const port = container.querySelector(
      '[data-role="connection-port"][data-anchor="right"]',
    ) as SVGCircleElement

    fireEvent.pointerDown(port, { clientX: 240, clientY: 140, pointerId: 1 })
    fireEvent.pointerMove(svg, { clientX: 170, clientY: 340, pointerId: 1 })
    expect(container.querySelector('[data-role="connection-preview"] rect')).not.toBeNull()
    fireEvent.pointerUp(svg, { clientX: 170, clientY: 340, pointerId: 1 })
    expect(onConnect).toHaveBeenCalledWith(expect.objectContaining({ toAnchor: 'top' }))

    fireEvent.pointerDown(port, { clientX: 240, clientY: 140, pointerId: 2 })
    fireEvent.pointerMove(svg, { clientX: 170, clientY: 340, pointerId: 2 })
    expect(container.querySelector('[data-role="connection-preview"] rect')).not.toBeNull()
    fireEvent.pointerMove(svg, { clientX: 900, clientY: 700, pointerId: 2 })
    expect(container.querySelector('[data-role="connection-preview"] rect')).toBeNull()
    fireEvent.pointerUp(svg, { clientX: 900, clientY: 700, pointerId: 2 })
    expect(onConnect).toHaveBeenCalledTimes(1)
  })

  it('拖到隐藏 scene 元素或按 Escape 不会创建连接', () => {
    const store = createCanvasStore()
    store.applyTransaction(
      createTx([
        shape('a', 'rectangle', 100, 100),
        {
          id: 'scene-hidden',
          type: 'scene',
          template: 'timeline',
          title: '隐藏场景',
          spec: { template: 'timeline', title: '隐藏场景' },
          position: { x: 400, y: 100 },
          size: { width: 200, height: 120 },
          style: {},
        },
      ]),
    )
    store.setSelection(['a'])
    const onConnect = vi.fn()
    const { container } = render(<CanvasView store={store} onConnect={onConnect} />)
    const svg = container.querySelector('svg') as SVGSVGElement
    const port = container.querySelector(
      '[data-role="connection-port"][data-anchor="right"]',
    ) as SVGCircleElement

    fireEvent.pointerDown(port, { clientX: 240, clientY: 140, pointerId: 3 })
    fireEvent.pointerUp(svg, { clientX: 450, clientY: 140, pointerId: 3 })
    expect(onConnect).not.toHaveBeenCalled()

    fireEvent.pointerDown(port, { clientX: 240, clientY: 140, pointerId: 4 })
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.pointerUp(svg, { clientX: 450, clientY: 20, pointerId: 4 })
    expect(onConnect).not.toHaveBeenCalled()
  })

  it('连接拖到空白处不创建, 自连不创建', () => {
    const store = createCanvasStore()
    store.applyTransaction(
      createTx([shape('a', 'rectangle', 100, 100), shape('b', 'rectangle', 400, 100)]),
    )
    store.setSelection(['a'])
    const onConnect = vi.fn()
    const { container } = render(<CanvasView store={store} onConnect={onConnect} />)
    const svg = container.querySelector('svg') as SVGSVGElement
    const port = container.querySelector(
      '[data-role="connection-port"][data-anchor="right"]',
    ) as SVGCircleElement

    fireEvent.pointerDown(port, { clientX: 240, clientY: 140, pointerId: 1 })
    fireEvent.pointerUp(svg, { clientX: 900, clientY: 900, pointerId: 1 })
    expect(onConnect).not.toHaveBeenCalled()

    fireEvent.pointerDown(port, { clientX: 240, clientY: 140, pointerId: 2 })
    fireEvent.pointerUp(svg, { clientX: 180, clientY: 140, pointerId: 2 })
    expect(onConnect).not.toHaveBeenCalled()
  })

  it('高亮与聚焦瞬态呈现可区分视觉, 清除后恢复常态', () => {
    const store = setupStore()
    const { container } = render(<CanvasView store={store} />)

    act(() => {
      store.setHighlight(['t1'])
      store.setFocus('r1')
    })

    const highlighted = container.querySelector('[data-element-id="t1"]')
    expect(highlighted?.getAttribute('data-highlighted')).toBe('true')
    expect(
      container.querySelector('[data-element-id="t1"] [data-role="highlight-ring"]'),
    ).not.toBeNull()

    const focused = container.querySelector('[data-element-id="r1"]')
    expect(focused?.getAttribute('data-focused')).toBe('true')
    expect(
      container.querySelector('[data-element-id="r1"] [data-role="focus-ring"]'),
    ).not.toBeNull()

    act(() => {
      store.clearTransientStates()
    })
    expect(
      container.querySelector('[data-element-id="t1"] [data-role="highlight-ring"]'),
    ).toBeNull()
    expect(container.querySelector('[data-element-id="r1"] [data-role="focus-ring"]')).toBeNull()
  })

  it('双击画布空白触发回调, 双击元素内部不触发', () => {
    const store = setupStore()
    const points: { x: number; y: number }[] = []
    const { container } = render(
      <CanvasView store={store} onCanvasDoubleClick={(point) => points.push(point)} />,
    )

    const background = container.querySelector('[data-role="canvas-background"]') as Element
    fireEvent.dblClick(background, { clientX: 220, clientY: 150 })
    expect(points).toEqual([{ x: 220, y: 150 }])

    const shapeRect = container.querySelector('[data-element-id="r1"] rect') as Element
    fireEvent.dblClick(shapeRect, { clientX: 350, clientY: 130 })
    expect(points).toHaveLength(1)
  })

  it('长文本会换行/缩小并裁剪在元素框内', () => {
    const store = createCanvasStore()
    store.applyTransaction(
      createTx([
        textElement('t-long', 0, 0, '这是一个非常长的文本'.repeat(20)),
        shape('r-long', 'rectangle', 300, 0),
      ]),
    )
    const { container } = render(<CanvasView store={store} width={600} height={300} />)

    const textLabel = container.querySelector(
      '[data-element-id="t-long"] [data-role="element-label"]',
    ) as HTMLElement | null
    expect(textLabel).not.toBeNull()
    expect(textLabel?.style.overflow).toBe('hidden')
    expect(textLabel?.style.whiteSpace).toBe('pre-wrap')
    expect(Number.parseInt(textLabel?.style.fontSize ?? '99', 10)).toBeLessThan(14)

    const shapeLabel = container.querySelector(
      '[data-element-id="r-long"] [data-role="element-label"]',
    ) as HTMLElement | null
    expect(shapeLabel).not.toBeNull()
    expect(shapeLabel?.style.overflow).toBe('hidden')
  })

  it('拖动元素、缩放、双击编辑与 Delete 删除回调', () => {
    const store = createCanvasStore()
    store.applyTransaction(createTx([shape('r-drag', 'rectangle', 10, 10)]))
    store.setSelection(['r-drag'])
    const onMove = vi.fn()
    const onResize = vi.fn()
    const onDoubleClick = vi.fn()
    const onDelete = vi.fn()
    const { container } = render(
      <CanvasView
        store={store}
        width={600}
        height={400}
        onElementMove={onMove}
        onElementResize={onResize}
        onElementDoubleClick={onDoubleClick}
        onDeleteSelected={onDelete}
      />,
    )
    const group = container.querySelector('[data-element-id="r-drag"]') as Element
    fireEvent.pointerDown(group, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(container.querySelector('svg') as Element, {
      clientX: 60,
      clientY: 50,
      pointerId: 1,
    })
    fireEvent.pointerUp(container.querySelector('svg') as Element, { pointerId: 1 })
    expect(onMove).toHaveBeenCalledWith('r-drag', { x: 60, y: 50 })

    const handle = container.querySelector(
      '[data-role="resize-handle"][data-corner="se"]',
    ) as Element
    fireEvent.pointerDown(handle, { clientX: 110, clientY: 70, pointerId: 2 })
    fireEvent.pointerMove(container.querySelector('svg') as Element, {
      clientX: 160,
      clientY: 100,
      pointerId: 2,
    })
    fireEvent.pointerUp(container.querySelector('svg') as Element, { pointerId: 2 })
    expect(onResize).toHaveBeenCalledWith(
      'r-drag',
      expect.objectContaining({ size: { width: 150, height: 90 } }),
    )

    const currentGroup = container.querySelector('[data-element-id="r-drag"]') as Element
    fireEvent.doubleClick(currentGroup)
    expect(onDoubleClick).toHaveBeenCalledWith('r-drag')

    fireEvent.keyDown(window, { key: 'Delete' })
    expect(onDelete).toHaveBeenCalledWith(['r-drag'])
  })

  it('点击元素触发 onElementSelect, 点击空白返回 null', () => {
    const store = createCanvasStore()
    store.applyTransaction(createTx([shape('r-select', 'rectangle', 10, 10)]))
    const onSelect = vi.fn()
    const { container } = render(
      <CanvasView store={store} width={400} height={300} onElementSelect={onSelect} />,
    )

    fireEvent.click(container.querySelector('[data-element-id="r-select"]') as Element)
    expect(onSelect).toHaveBeenLastCalledWith('r-select')

    fireEvent.click(container.querySelector('[data-role="canvas-background"]') as Element)
    expect(onSelect).toHaveBeenLastCalledWith(null)
  })

  it('拖动超出画布边界时坐标被夹在扩展区域内', () => {
    const store = createCanvasStore()
    store.applyTransaction(createTx([shape('r-clamp', 'rectangle', 10, 10)]))
    store.setSelection(['r-clamp'])
    const onMove = vi.fn()
    const { container } = render(
      <CanvasView store={store} width={600} height={400} onElementMove={onMove} />,
    )

    fireEvent.pointerDown(container.querySelector('[data-element-id="r-clamp"]') as Element, {
      clientX: 10,
      clientY: 10,
      pointerId: 11,
    })
    fireEvent.pointerMove(container.querySelector('svg') as Element, {
      clientX: 5000,
      clientY: 5000,
      pointerId: 11,
    })
    fireEvent.pointerUp(container.querySelector('svg') as Element, { pointerId: 11 })

    // 扩展区域最右下仍保留完整元素
    expect(onMove).toHaveBeenCalledWith('r-clamp', { x: 2900, y: 1940 })
  })

  it('拖拽期间元素被改动时, 松手不覆盖新状态', () => {
    const store = createCanvasStore()
    store.applyTransaction(createTx([shape('r-stale', 'rectangle', 10, 10)]))
    store.setSelection(['r-stale'])
    const onMove = vi.fn()
    const { container } = render(
      <CanvasView store={store} width={600} height={400} onElementMove={onMove} />,
    )

    fireEvent.pointerDown(container.querySelector('[data-element-id="r-stale"]') as Element, {
      clientX: 10,
      clientY: 10,
      pointerId: 12,
    })
    fireEvent.pointerMove(container.querySelector('svg') as Element, {
      clientX: 60,
      clientY: 50,
      pointerId: 12,
    })

    // 拖拽中撤销/Agent 改了同一元素
    const doc = store.getSnapshot().document
    act(() => {
      store.reset({
        ...doc,
        elements: {
          ...doc.elements,
          'r-stale': { ...(doc.elements['r-stale'] as ShapeElement), position: { x: 300, y: 300 } },
        },
      })
    })

    fireEvent.pointerUp(container.querySelector('svg') as Element, { pointerId: 12 })
    expect(onMove).not.toHaveBeenCalled()
  })
  it('图片元素渲染为 SVG image, 保留 fit 设置', () => {
    const store = createCanvasStore()
    store.applyTransaction(
      createTx([
        {
          id: 'img-1',
          type: 'image',
          position: { x: 20, y: 20 },
          size: { width: 120, height: 80 },
          src: 'https://example.com/a.webp',
          alt: '产品图',
          style: { fit: 'contain' },
        },
      ]),
    )
    const { container } = render(<CanvasView store={store} />)
    const image = container.querySelector('[data-element-id="img-1"] image')
    expect(image?.getAttribute('href')).toBe('/api/image?url=https%3A%2F%2Fexample.com%2Fa.webp')
    expect(image?.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet')
  })
})

describe('瞬态高亮叠加层的悬空连线守卫（issue #195 B 线 review）', () => {
  /** 用只读快照挂载 CanvasView,便于构造 store 不变量拒绝的端点缺失连线 */
  function renderWithTransient(elements: Record<string, CanvasElement>, ids: readonly string[]) {
    const document = { ...createEmptyCanvasDocument(), elements }
    const snapshot: CanvasStoreSnapshot = {
      document,
      selectedIds: [],
      highlightedIds: [],
      focusedId: null,
      transactions: [],
    }
    const store = {
      getSnapshot: () => snapshot,
      getDocument: () => document,
      subscribe: () => () => undefined,
      setSelection: () => undefined,
    } as unknown as CanvasStore
    return render(<CanvasView store={store} transientHighlight={{ ids, origin: 'agent' }} />)
  }

  it('仅含端点缺失的连线时不绘制外环，也不弱化其它元素', () => {
    const { container } = renderWithTransient(
      {
        keep: shape('keep', 'rectangle', 40, 40),
        dangling: connector('dangling', 'missing-a', 'missing-b'),
      },
      ['dangling'],
    )

    expect(container.querySelector('[data-layer="transient-highlight"]')).toBeNull()
    expect(container.querySelector('[data-role="transient-highlight-ring"]')).toBeNull()
    const keep = container.querySelector('[data-element-id="keep"]') as SVGGElement | null
    expect(keep?.getAttribute('data-transient-dimmed')).toBeNull()
    expect(keep?.style.opacity ?? '').toBe('')
  })

  it('混合有效元素与悬空连线时只为有效元素绘环并按其弱化其余元素', () => {
    const { container } = renderWithTransient(
      {
        keep: shape('keep', 'rectangle', 40, 40),
        other: shape('other', 'rectangle', 240, 40),
        dangling: connector('dangling', 'missing-a', 'missing-b'),
      },
      ['dangling', 'keep'],
    )

    const rings = container.querySelectorAll('[data-role="transient-highlight-ring"]')
    expect(rings).toHaveLength(1)
    expect(rings[0]?.getAttribute('data-transient-highlight-id')).toBe('keep')
    expect(
      container.querySelector('[data-element-id="keep"]')?.getAttribute('data-transient-dimmed'),
    ).toBeNull()
    expect(
      container.querySelector('[data-element-id="other"]')?.getAttribute('data-transient-dimmed'),
    ).toBe('true')
  })

  it('双击落在图形坐标但 event.target 为背景/覆盖层时回退几何命中该图形，不误建独立文本 (#289)', () => {
    const store = createCanvasStore()
    store.applyTransaction({
      id: 'tx-dbl-hit',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-dbl-hit',
      hlc: createHlc(),
      operations: [{ kind: 'create', element: shape('rect-hit', 'rectangle', 100, 100) }],
    })
    const onElementDoubleClick = vi.fn()
    const onCanvasDoubleClick = vi.fn()
    const { container } = render(
      <CanvasView
        store={store}
        width={1200}
        height={800}
        onElementDoubleClick={onElementDoubleClick}
        onCanvasDoubleClick={onCanvasDoubleClick}
      />,
    )

    const svg = container.querySelector('svg')!
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    const bg = container.querySelector('[data-role="canvas-background"]')!
    // 模拟真实浏览器双击时事件 target 落在背景/选中覆盖层，但坐标处于 rect-hit (100..220, 100..160) 内
    fireEvent.doubleClick(bg, { clientX: 140, clientY: 125 })
    expect(onElementDoubleClick).toHaveBeenCalledTimes(1)
    expect(onElementDoubleClick).toHaveBeenCalledWith('rect-hit')
    expect(onCanvasDoubleClick).not.toHaveBeenCalled()

    // 双击真正空白区域仍调用 onCanvasDoubleClick
    fireEvent.doubleClick(bg, { clientX: 600, clientY: 500 })
    expect(onCanvasDoubleClick).toHaveBeenCalledTimes(1)
  })
})
