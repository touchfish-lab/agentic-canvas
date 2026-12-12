/**
 * 画布元素拖入指令栏生成引用 Chip + 同源上下文光圈（issue #198）单测与组件集成测试：
 * 1) 同源性验证：同一快照、选区与手动提及下，光圈 ID 集合 === Harness 实际注入模型上下文的 nearby ID 集合；
 *    Chip 清空时光圈集合为空；
 * 2) CanvasView 拖拽引用：单选与多选 3 个元素拖入 [data-context-drop] 高亮并回调 onContextDrop，
 *    元素 position 与 Store 事务数不变；拖到画布内其他位置仍是正常移动；
 * 3) App 集成：拖入生成去重引用 Chip、重复拖入不重复、Chip 存在时光圈可见、Chip 清空时光圈消失。
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deriveContextHaloIds, SHARED_CONTEXT_BUDGET } from '../../agent/context/build'
import { createCanvasStore } from '../../canvas/store'
import { CanvasView } from '../../canvas/renderer/CanvasView'
import { serializeCanvasSvg } from '../../canvas/export'
import { createEmptyCanvasDocument, type ShapeElement } from '../../shared/element'
import { createHlc } from '../../shared/transaction'
import { App } from '../App'
import { createAppAssembly } from '../assembly'

function makeShape(id: string, x: number, y: number, text: string): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 140, height: 60 },
    text,
    style: {},
  }
}

/** 从 createAppAssembly 产出的 context 文本中解析 JSON 载荷并提取 nearby 元素 ID 列表 */
function extractNearbyIdsFromHarnessContext(contextText: string): string[] {
  const start = contextText.indexOf('{')
  const end = contextText.lastIndexOf('}')
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  const parsed = JSON.parse(contextText.slice(start, end + 1)) as {
    nearby?: Array<{ readonly id: string }>
  }
  return (parsed.nearby ?? []).map((item) => item.id)
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('同源上下文光圈计算（#198）', () => {
  it.each([
    { contextWindow: undefined, expectNonEmpty: true },
    { contextWindow: 128_000, expectNonEmpty: true },
    { contextWindow: 64_000, expectNonEmpty: true },
    { contextWindow: 16_000, expectNonEmpty: false },
  ])(
    '对同一快照与选区（contextWindow=$contextWindow），光圈 id 集合 === Harness 实际注入模型上下文的 nearby id 集合',
    ({ contextWindow, expectNonEmpty }) => {
      const store = createCanvasStore(createEmptyCanvasDocument({ id: 'halo-parity' }))
      // 写入 14 个分布在不同距离的元素，确保触发 nearbyLimit（8）裁剪
      const shapes = Array.from({ length: 14 }, (_, idx) =>
        makeShape(
          `n-${idx + 1}`,
          80 + (idx % 5) * 220,
          80 + Math.floor(idx / 5) * 160,
          `节点 ${idx + 1}`,
        ),
      )
      store.applyTransaction({
        id: 'tx-seed',
        origin: 'user',
        actorId: 'local-user',
        episode: 'ep-seed',
        hlc: createHlc(1, 0),
        operations: shapes.map((element) => ({ kind: 'create', element })),
      })

      const selectedIds = ['n-1', 'n-2']
      const mentionedIds = ['n-1', 'n-2', 'n-6']
      store.setSelection(selectedIds)

      // 路径 1：Harness 实际上下文构建路径（createAppAssembly）
      const { panelDeps } = createAppAssembly(store, {
        ...(contextWindow === undefined ? {} : { runtimeConfig: { contextWindow } }),
        getMentionedIds: () => mentionedIds,
      })
      const harnessContext = panelDeps.context!()
      expect(harnessContext).toBeDefined()
      const harnessNearbyIds = extractNearbyIdsFromHarnessContext(harnessContext!.text)

      // 路径 2：画布光圈派生路径（deriveContextHaloIds）
      const haloIds = deriveContextHaloIds(store, {
        hasChips: true,
        selectedIds,
        mentionedIds,
        ...(contextWindow === undefined ? {} : { contextWindow }),
      })

      if (expectNonEmpty) {
        expect(haloIds.length).toBeGreaterThan(0)
      }
      expect(haloIds.length).toBeLessThanOrEqual(SHARED_CONTEXT_BUDGET.nearbyLimit)
      expect(haloIds).toEqual(harnessNearbyIds)

      // Chip 清空时光圈立即归空
      expect(
        deriveContextHaloIds(store, {
          hasChips: false,
          selectedIds,
          mentionedIds: [],
          ...(contextWindow === undefined ? {} : { contextWindow }),
        }),
      ).toEqual([])
    },
  )
})

describe('CanvasView 拖拽至 [data-context-drop] 与光圈层渲染（#198）', () => {
  function setupStoreWithThreeShapes() {
    const store = createCanvasStore(createEmptyCanvasDocument({ id: 'drag-ref-test' }))
    store.applyTransaction({
      id: 'tx-init',
      origin: 'user',
      actorId: 'local-user',
      episode: 'ep-init',
      hlc: createHlc(1, 0),
      operations: [
        { kind: 'create', element: makeShape('s-1', 100, 100, '需求评审') },
        { kind: 'create', element: makeShape('s-2', 320, 100, '方案设计') },
        { kind: 'create', element: makeShape('s-3', 540, 100, '开发测试') },
        { kind: 'create', element: makeShape('s-4', 760, 100, '上线发布') },
      ],
    })
    return store
  }

  function mockSvgAndDropRects(svg: SVGSVGElement, dropEl: HTMLElement) {
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 1600,
      height: 1000,
      right: 1600,
      bottom: 1000,
      toJSON: () => ({}),
    })
    vi.spyOn(dropEl, 'getBoundingClientRect').mockReturnValue({
      x: 400,
      y: 820,
      left: 400,
      top: 820,
      width: 600,
      height: 90,
      right: 1000,
      bottom: 910,
      toJSON: () => ({}),
    })
  }

  it('单选与多选 3 元素拖入 [data-context-drop] 时目标高亮，松手零事务、位置不变；拖到画布内仍正常移动', () => {
    const store = setupStoreWithThreeShapes()
    const onElementMove = vi.fn()
    const onElementsMove = vi.fn()
    const onContextDrop = vi.fn()

    const { container } = render(
      <div>
        <CanvasView
          store={store}
          onElementMove={onElementMove}
          onElementsMove={onElementsMove}
          onContextDrop={onContextDrop}
          contextHaloIds={['s-4']}
        />
        <div data-context-drop="command-bar" data-testid="mock-drop-target">
          统一指令栏
        </div>
      </div>,
    )

    const svg = container.querySelector('svg') as SVGSVGElement
    const dropTarget = screen.getByTestId('mock-drop-target')
    mockSvgAndDropRects(svg, dropTarget)

    // 光圈层以 pointerEvents="none" 渲染 s-4，且独立 SVG 导出自动剔除 context-halo 瞬态层
    const halos = container.querySelectorAll('[data-role="context-halo"]')
    expect(halos).toHaveLength(1)
    expect(halos[0]).toHaveAttribute('data-halo-element-id', 's-4')
    expect(halos[0]).toHaveAttribute('pointer-events', 'none')
    const exportedSvg = serializeCanvasSvg(svg)
    expect(exportedSvg).not.toContain('data-layer="context-halo"')
    expect(exportedSvg).not.toContain('data-role="context-halo"')

    const txBefore = store.getSnapshot().transactions.length
    const posBeforeS1 = { ...store.getDocument().elements['s-1']!.position }

    // 1. 单元素拖入指令栏：悬停高亮，松手回调 onContextDrop(['s-1'])，零移动回调、零事务、坐标不变
    const nodeS1 = container.querySelector('g[data-element-id="s-1"]')!
    fireEvent.pointerDown(nodeS1, { button: 0, pointerId: 1, clientX: 150, clientY: 130 })
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 600, clientY: 860 })
    expect(dropTarget).toHaveAttribute('data-context-drop-active', 'true')

    fireEvent.pointerUp(svg, { pointerId: 1, clientX: 600, clientY: 860 })
    expect(dropTarget).not.toHaveAttribute('data-context-drop-active')
    expect(onContextDrop).toHaveBeenCalledTimes(1)
    expect(onContextDrop).toHaveBeenLastCalledWith(['s-1'])
    expect(onElementMove).not.toHaveBeenCalled()
    expect(onElementsMove).not.toHaveBeenCalled()
    expect(store.getDocument().elements['s-1']!.position).toEqual(posBeforeS1)
    expect(store.getSnapshot().transactions.length).toBe(txBefore)

    // 2. 多选 3 个元素拖入指令栏：松手回调包含全部 3 个元素 ID，且零事务
    act(() => {
      store.setSelection(['s-1', 's-2', 's-3'])
    })
    fireEvent.pointerDown(nodeS1, { button: 0, pointerId: 2, clientX: 150, clientY: 130 })
    fireEvent.pointerMove(svg, { pointerId: 2, clientX: 650, clientY: 850 })
    expect(dropTarget).toHaveAttribute('data-context-drop-active', 'true')
    fireEvent.pointerUp(svg, { pointerId: 2, clientX: 650, clientY: 850 })
    expect(onContextDrop).toHaveBeenCalledTimes(2)
    expect(onContextDrop).toHaveBeenLastCalledWith(['s-1', 's-2', 's-3'])
    expect(onElementsMove).not.toHaveBeenCalled()
    expect(store.getSnapshot().transactions.length).toBe(txBefore)

    // 3. 拖到画布内其他位置（不在指令栏上）：正常触发移动提交（回归）
    act(() => {
      store.setSelection(['s-1'])
    })
    fireEvent.pointerDown(nodeS1, { button: 0, pointerId: 3, clientX: 150, clientY: 130 })
    fireEvent.pointerMove(svg, { pointerId: 3, clientX: 250, clientY: 230 })
    expect(dropTarget).not.toHaveAttribute('data-context-drop-active')
    fireEvent.pointerUp(svg, { pointerId: 3, clientX: 250, clientY: 230 })
    expect(onElementMove).toHaveBeenCalledTimes(1)
    expect(onContextDrop).toHaveBeenCalledTimes(2)
  })
})

describe('App 集成：拖入去重引用 Chip 与上下文光圈显隐（#198）', () => {
  it('多选拖入生成 3 个去重 Chip，重复拖入不重复；清空 Chip 后光圈消失', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    // 使用流程图模板创建 6 个元素（3 节点 + 1 标题 + 2 连线）
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('g[data-element-id]').length).toBe(6)
    })

    const commandBar = screen.getByTestId('command-bar-docked')
    const svg = container.querySelector('.canvas-frame svg') as SVGSVGElement
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 1600,
      height: 1000,
      right: 1600,
      bottom: 1000,
      toJSON: () => ({}),
    })
    vi.spyOn(commandBar, 'getBoundingClientRect').mockReturnValue({
      x: 300,
      y: 800,
      left: 300,
      top: 800,
      width: 600,
      height: 100,
      right: 900,
      bottom: 900,
      toJSON: () => ({}),
    })

    // 初始无选区无 Chip：光圈为 0
    expect(container.querySelectorAll('[data-role="context-halo"]')).toHaveLength(0)

    const shapes = Array.from(
      container.querySelectorAll<SVGGElement>('[data-element-id][data-type="shape"]'),
    )
    expect(shapes).toHaveLength(3)
    const ids = shapes.slice(0, 3).map((node) => node.getAttribute('data-element-id')!)

    // 多选 3 个图形节点并拖入统一指令栏
    fireEvent.click(shapes[0]!)
    fireEvent.click(shapes[1]!, { shiftKey: true })
    fireEvent.click(shapes[2]!, { shiftKey: true })

    // 选区 Chip 存在时光圈自动显现（指向其余邻近元素）
    await waitFor(() => {
      expect(container.querySelectorAll('[data-role="context-halo"]').length).toBeGreaterThan(0)
    })

    fireEvent.pointerDown(shapes[0]!, { button: 0, pointerId: 10, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(svg, { pointerId: 10, clientX: 500, clientY: 850 })
    fireEvent.pointerUp(svg, { pointerId: 10, clientX: 500, clientY: 850 })

    // 指令栏生成 3 个手动引用 Chip
    await waitFor(() => {
      for (const id of ids) {
        expect(within(commandBar).getByTestId(`mention-chip-${id}`)).toBeTruthy()
      }
    })
    expect(commandBar.querySelectorAll('[data-testid^="mention-chip-"]')).toHaveLength(3)

    // 再次单独拖入第 1 个元素：去重，仍为 3 个 Chip
    fireEvent.click(container.querySelector('[data-role="canvas-background"]')!)
    fireEvent.pointerDown(shapes[0]!, { button: 0, pointerId: 11, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(svg, { pointerId: 11, clientX: 500, clientY: 850 })
    fireEvent.pointerUp(svg, { pointerId: 11, clientX: 500, clientY: 850 })
    expect(commandBar.querySelectorAll('[data-testid^="mention-chip-"]')).toHaveLength(3)

    // 取消画布选区并移除全部 3 个手动 Chip：光圈彻底消失
    fireEvent.keyDown(window, { key: 'Escape' })
    for (const id of ids) {
      const chip = within(commandBar).getByTestId(`mention-chip-${id}`)
      fireEvent.click(within(chip).getByRole('button'))
    }
    await waitFor(() => {
      expect(commandBar.querySelectorAll('[data-testid^="mention-chip-"]')).toHaveLength(0)
      expect(commandBar.querySelectorAll('[data-testid^="selection-chip-"]')).toHaveLength(0)
      expect(container.querySelectorAll('[data-role="context-halo"]')).toHaveLength(0)
    })
  })

  it('连线元素在 contextHaloIds 中渲染虚线 <path> 光圈且导出 SVG 时完整剔除', () => {
    const store = createCanvasStore()
    const baseDoc = createEmptyCanvasDocument({ id: 'halo-conn-test', title: '连线光圈' })
    const s1 = makeShape('s-a', 100, 100, '节点 A')
    const s2 = makeShape('s-b', 420, 100, '节点 B')
    const conn = {
      id: 'c-ab',
      type: 'connector' as const,
      position: { x: 240, y: 130 },
      size: { width: 180, height: 1 },
      fromId: 's-a',
      toId: 's-b',
      style: {},
    }
    store.reset({
      ...baseDoc,
      elements: { 's-a': s1, 's-b': s2, 'c-ab': conn },
    })

    const { container } = render(<CanvasView store={store} contextHaloIds={['s-b', 'c-ab']} />)
    const shapeHalo = container.querySelector(
      'rect[data-role="context-halo"][data-halo-element-id="s-b"]',
    )
    const connHalo = container.querySelector(
      'path[data-role="context-halo"][data-halo-element-id="c-ab"]',
    )
    expect(shapeHalo).not.toBeNull()
    expect(connHalo).not.toBeNull()
    expect(connHalo).toHaveAttribute('pointer-events', 'none')

    const svg = container.querySelector('svg') as SVGSVGElement
    const exported = serializeCanvasSvg(svg)
    expect(exported).not.toContain('data-layer="context-halo"')
    expect(exported).not.toContain('data-halo-element-id="c-ab"')
  })

  it('拖拽悬停指令栏期间在画布外释放指针或窗口失焦时，兜底清理 data-context-drop-active 且不产生事务', () => {
    const store = createCanvasStore()
    const baseDoc = createEmptyCanvasDocument({ id: 'drop-cleanup-test', title: '窗口失焦清理' })
    const s1 = makeShape('s-1', 120, 120, '节点 1')
    store.reset({ ...baseDoc, elements: { 's-1': s1 } })
    const onElementMove = vi.fn()
    const onContextDrop = vi.fn()

    const { container } = render(
      <div>
        <CanvasView store={store} onElementMove={onElementMove} onContextDrop={onContextDrop} />
        <div data-context-drop="command-bar" data-testid="mock-drop-bar" />
      </div>,
    )

    const svg = container.querySelector('svg') as SVGSVGElement
    const dropBar = screen.getByTestId('mock-drop-bar')
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 1200,
      height: 800,
      right: 1200,
      bottom: 800,
      toJSON: () => ({}),
    })
    vi.spyOn(dropBar, 'getBoundingClientRect').mockReturnValue({
      x: 300,
      y: 680,
      left: 300,
      top: 680,
      width: 500,
      height: 80,
      right: 800,
      bottom: 760,
      toJSON: () => ({}),
    })

    const node = container.querySelector('[data-element-id="s-1"]') as SVGGElement

    // 1. 悬停高亮后窗口失焦（blur）：高亮属性立即清除、零事务
    fireEvent.pointerDown(node, { button: 0, pointerId: 30, clientX: 160, clientY: 150 })
    fireEvent.pointerMove(svg, { pointerId: 30, clientX: 500, clientY: 720 })
    expect(dropBar.getAttribute('data-context-drop-active')).toBe('true')
    fireEvent(window, new Event('blur'))
    expect(dropBar.getAttribute('data-context-drop-active')).toBeNull()
    expect(store.getSnapshot().transactions).toHaveLength(0)

    // 2. 悬停高亮后指针在画布外触发 window pointerup / pointercancel：高亮属性同样清除
    fireEvent.pointerDown(node, { button: 0, pointerId: 31, clientX: 160, clientY: 150 })
    fireEvent.pointerMove(svg, { pointerId: 31, clientX: 500, clientY: 720 })
    expect(dropBar.getAttribute('data-context-drop-active')).toBe('true')
    fireEvent(window, new Event('pointercancel'))
    expect(dropBar.getAttribute('data-context-drop-active')).toBeNull()

    fireEvent.pointerDown(node, { button: 0, pointerId: 32, clientX: 160, clientY: 150 })
    fireEvent.pointerMove(svg, { pointerId: 32, clientX: 500, clientY: 720 })
    expect(dropBar.getAttribute('data-context-drop-active')).toBe('true')
    fireEvent(window, new Event('pointerup'))
    expect(dropBar.getAttribute('data-context-drop-active')).toBeNull()
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })
})
