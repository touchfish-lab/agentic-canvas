/**
 * Scene Frame 容器（issue #199）单元测试：
 * 1) 纯派生包围盒 / 归属集合 / 拖出边界判定；
 * 2) Frame 渲染层不污染 data-element-id，重排按钮与标题栏回调；
 * 3) 解绑事务的撤销恢复、LWW 收敛与导出净化。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { CanvasElement, SceneElement, ShapeElement } from '../../shared/element'
import { createHlc, type AttributedTransaction } from '../../shared/transaction'
import { buildUserUpdateTransaction } from '../interactions/userTransactions'
import { CanvasView, type ElementMoveItem } from '../renderer/CanvasView'
import {
  SCENE_FRAME_PADDING,
  collectSceneFrames,
  isInsideFrame,
  sceneChildrenBox,
  sceneFrameBox,
  sceneFrameChildren,
} from '../renderer/sceneFrame'
import { serializeCanvasSvg } from '../export'
import { createCanvasStore } from '../store'
import { buildEpisodeRevertPlan } from '../../app/useCanvasUndo'
import { ElementLwwTracker } from '../collab/lww'
import { LocalHlcClock } from '../interactions/userTransactions'

afterEach(cleanup)

const SCENE_ID = 'scene-1'

function shape(id: string, x: number, y: number, sceneId?: string): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 100, height: 60 },
    text: id,
    style: {},
    ...(sceneId === undefined ? {} : { sceneId }),
  }
}

function sceneElement(): SceneElement {
  return {
    id: SCENE_ID,
    type: 'scene',
    template: 'product-mindmap',
    title: '示例导图',
    spec: {},
    position: { x: 100, y: 100 },
    size: { width: 300, height: 200 },
    style: {},
  }
}

function seedElements(): Record<string, CanvasElement> {
  const elements: CanvasElement[] = [
    sceneElement(),
    shape('a', 100, 100, SCENE_ID),
    shape('b', 300, 200, SCENE_ID),
    shape('free', 700, 500),
  ]
  return Object.fromEntries(elements.map((element) => [element.id, element]))
}

function seedStore(): ReturnType<typeof createCanvasStore> {
  const store = createCanvasStore()
  const tx: AttributedTransaction = {
    id: 'tx-seed',
    origin: 'agent',
    actorId: 'agent-test',
    episode: 'ep-seed',
    hlc: createHlc(1_000, 1),
    operations: Object.values(seedElements()).map((element) => ({
      kind: 'create' as const,
      element,
    })),
  }
  store.applyTransaction(tx)
  return store
}

function seedEmptySceneStore(): ReturnType<typeof createCanvasStore> {
  const store = createCanvasStore()
  const tx: AttributedTransaction = {
    id: 'tx-seed-empty',
    origin: 'agent',
    actorId: 'agent-test',
    episode: 'ep-seed-empty',
    hlc: createHlc(1_000, 1),
    operations: [{ kind: 'create', element: sceneElement() }],
  }
  store.applyTransaction(tx)
  return store
}

interface CanvasElementPosition {
  readonly id: string
  readonly position: { readonly x: number; readonly y: number }
}

describe('Scene Frame 纯派生层（#199）', () => {
  it('包围盒由归属节点实时派生,排除 connector 与自由图元', () => {
    const elements = seedElements()
    const scene = sceneElement()
    const box = sceneFrameBox(scene, elements)
    expect(box).toEqual({
      x: 100 - SCENE_FRAME_PADDING,
      y: 100 - SCENE_FRAME_PADDING,
      width: 300 + SCENE_FRAME_PADDING * 2,
      height: 160 + SCENE_FRAME_PADDING * 2,
    })
    expect(sceneFrameChildren(elements, SCENE_ID).map((el) => el.id)).toEqual(['a', 'b'])
    expect(collectSceneFrames(elements)).toHaveLength(1)
    expect(isInsideFrame(box, { x: 110, y: 110, width: 100, height: 60 })).toBe(true)
    expect(isInsideFrame(box, { x: 500, y: 500, width: 100, height: 60 })).toBe(false)
    expect(sceneChildrenBox(elements, SCENE_ID, 'a')).toEqual({
      position: { x: 300, y: 200 },
      size: { width: 100, height: 60 },
    })
  })
})

describe('Scene Frame 渲染层（#199）', () => {
  it('渲染标题/边框/重排按钮且不带 data-element-id,重排回调按 sceneId 触发', () => {
    const store = seedStore()
    const onReflowScene = vi.fn()
    const { container } = render(
      <CanvasView store={store} width={1000} height={800} onReflowScene={onReflowScene} />,
    )
    const frame = screen.getByTestId('scene-frame')
    expect(frame.getAttribute('data-scene-id')).toBe(SCENE_ID)
    expect(frame.textContent).toContain('示例导图')
    expect(frame.querySelector('[data-role="scene-frame-border"]')).not.toBeNull()
    expect(container.querySelector('[data-layer="scene-frames"] [data-element-id]')).toBeNull()
    fireEvent.click(screen.getByTestId('scene-frame-reflow'))
    expect(onReflowScene).toHaveBeenCalledTimes(1)
    expect(onReflowScene).toHaveBeenCalledWith(SCENE_ID)
  })

  it('导出时 Frame 编辑态层被净化,元素分组不受影响', () => {
    const store = seedStore()
    let svg: SVGSVGElement | null = null
    render(
      <CanvasView
        store={store}
        width={1000}
        height={800}
        svgRefCallback={(node) => {
          svg = node
        }}
      />,
    )
    expect(svg).not.toBeNull()
    const content = serializeCanvasSvg(svg!)
    expect(content).not.toContain('data-layer="scene-frames"')
    expect(content).not.toContain('scene-frame-reflow')
    expect(content.match(/data-element-id="[abfree]+"/g)?.length).toBeGreaterThan(0)
  })
})

describe('Scene Frame 撤销重演（#199）', () => {
  it('按 episode 定向撤回不把空串墓碑当作有效 sceneId', () => {
    const store = createCanvasStore()
    const seed: AttributedTransaction = {
      id: 'tx-seed-undo',
      origin: 'agent',
      actorId: 'agent-test',
      episode: 'ep-seed',
      hlc: createHlc(1_000, 1),
      operations: Object.values(seedElements()).map((element) => ({
        kind: 'create' as const,
        element,
      })),
    }
    store.applyTransaction(seed)
    store.applyTransaction(
      buildUserUpdateTransaction(
        [{ elementId: 'a', patch: { position: { x: 700, y: 400 }, sceneId: '' } }],
        undefined,
        'user-local',
      ),
    )
    const snap = store.getSnapshot()
    const plan = buildEpisodeRevertPlan(snap.transactions, snap.document, 'ep-seed')
    expect(plan.preview.canRevert).toBe(true)
    if (!plan.preview.canRevert) return
    for (const op of plan.operations) {
      if (op.kind === 'create') expect((op.element as { sceneId?: string }).sceneId).not.toBe('')
    }
  })
})

describe('Scene Frame 指针手势（#199）', () => {
  /** 在标题栏按下、向指定页面坐标拖动后抬手 */
  function dragTitle(
    container: HTMLElement,
    from: { readonly x: number; readonly y: number },
    to: { readonly x: number; readonly y: number },
  ): void {
    const svg = container.querySelector('svg')
    const title = container.querySelector('[data-role="scene-frame-title"]')
    expect(svg).not.toBeNull()
    expect(title).not.toBeNull()
    fireEvent.pointerDown(title!, { button: 0, pointerId: 1, clientX: from.x, clientY: from.y })
    fireEvent.pointerMove(svg!, { pointerId: 1, clientX: to.x, clientY: to.y })
    fireEvent.pointerUp(svg!, { pointerId: 1, clientX: to.x, clientY: to.y })
  }

  it('标题栏拖动整框平移:一次回调提交全部归属元素,纵向夹取保留标题栏高度', () => {
    const store = seedStore()
    const onSceneFrameMove = vi.fn<(moves: readonly ElementMoveItem[]) => void>()
    const { container } = render(
      <CanvasView store={store} width={1000} height={800} onSceneFrameMove={onSceneFrameMove} />,
    )

    // 向上猛拖:被归属节点 y=100 / 标题栏 40px 预留挡住,只允许上移 60
    dragTitle(container, { x: 110, y: 110 }, { x: 110, y: 0 })

    expect(onSceneFrameMove).toHaveBeenCalledTimes(1)
    const moves = onSceneFrameMove.mock.calls[0]?.[0] as readonly CanvasElementPosition[]
    const positions = Object.fromEntries(moves.map((move) => [move.id, move.position]))
    expect(positions.a).toEqual({ x: 100, y: 40 })
    expect(positions.b).toEqual({ x: 300, y: 140 })
    expect(positions[SCENE_ID]).toEqual({ x: 100, y: 40 })
  })

  it('空 Frame 拖动回退场景句柄包围盒夹取,不会算出 Infinity', () => {
    const store = seedEmptySceneStore()
    const onSceneFrameMove = vi.fn<(moves: readonly ElementMoveItem[]) => void>()
    const { container } = render(
      <CanvasView store={store} width={1000} height={800} onSceneFrameMove={onSceneFrameMove} />,
    )

    dragTitle(container, { x: 110, y: 110 }, { x: 110, y: 0 })

    expect(onSceneFrameMove).toHaveBeenCalledTimes(1)
    const moves = onSceneFrameMove.mock.calls[0]?.[0] as readonly CanvasElementPosition[]
    expect(moves).toEqual([{ id: SCENE_ID, position: { x: 100, y: 40 } }])
  })

  it('归属节点拖出 Frame 时只回调 onSceneDetach,普通移动回调不触发', () => {
    const store = seedStore()
    const onSceneDetach =
      vi.fn<
        (detach: {
          readonly id: string
          readonly position: { readonly x: number; readonly y: number }
          readonly sceneId: string
        }) => void
      >()
    const onElementMove =
      vi.fn<(id: string, position: { readonly x: number; readonly y: number }) => void>()
    const { container } = render(
      <CanvasView
        store={store}
        width={1000}
        height={800}
        onSceneDetach={onSceneDetach}
        onElementMove={onElementMove}
      />,
    )
    const svg = container.querySelector('svg')
    const nodeA = container.querySelector('g[data-element-id="a"]')
    expect(svg).not.toBeNull()
    expect(nodeA).not.toBeNull()

    fireEvent.pointerDown(nodeA!, { button: 0, clientX: 110, clientY: 110 })
    fireEvent.pointerMove(svg!, { clientX: 900, clientY: 700 })
    fireEvent.pointerUp(svg!, { clientX: 900, clientY: 700 })

    expect(onElementMove).not.toHaveBeenCalled()
    expect(onSceneDetach).toHaveBeenCalledTimes(1)
    expect(onSceneDetach.mock.calls[0]?.[0]).toEqual({
      id: 'a',
      position: { x: 890, y: 690 },
      sceneId: SCENE_ID,
    })
  })

  it('双击标题栏/重排按钮不触发画布或元素双击(不会被就地文本编辑误吞)', () => {
    const store = seedStore()
    const onCanvasDoubleClick = vi.fn()
    const onElementDoubleClick = vi.fn()
    const { container } = render(
      <CanvasView
        store={store}
        width={1000}
        height={800}
        onReflowScene={vi.fn()}
        onCanvasDoubleClick={onCanvasDoubleClick}
        onElementDoubleClick={onElementDoubleClick}
      />,
    )

    fireEvent.doubleClick(screen.getByTestId('scene-frame-reflow'))
    fireEvent.doubleClick(screen.getByText('示例导图'))
    const border = container.querySelector('[data-role="scene-frame-border"]')
    expect(border).not.toBeNull()
    fireEvent.doubleClick(border!)
    expect(onCanvasDoubleClick).not.toHaveBeenCalled()
    expect(onElementDoubleClick).not.toHaveBeenCalled()

    // 画布空白处双击仍保留「新建文本」入口
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    fireEvent.doubleClick(svg!)
    expect(onCanvasDoubleClick).toHaveBeenCalledTimes(1)
  })

  it('双击被指针捕获重定向到 svg 时按页面命中还原 Frame 层,不冒泡成新建文本', () => {
    const store = seedStore()
    const onCanvasDoubleClick = vi.fn()
    const { container } = render(
      <CanvasView
        store={store}
        width={1000}
        height={800}
        onCanvasDoubleClick={onCanvasDoubleClick}
      />,
    )
    const svg = container.querySelector('svg')
    const title = container.querySelector('[data-role="scene-frame-title"]')
    expect(svg).not.toBeNull()
    expect(title).not.toBeNull()

    // 真实浏览器里指针捕获会把 dblclick 的 target 重定向到 svg;用命中测试模拟该场景
    const hadElementFromPoint = 'elementFromPoint' in document
    const original = document.elementFromPoint
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => title,
    })
    try {
      fireEvent.doubleClick(svg!, { clientX: 120, clientY: 60 })
    } finally {
      if (hadElementFromPoint) {
        Object.defineProperty(document, 'elementFromPoint', {
          configurable: true,
          value: original,
        })
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint')
      }
    }
    expect(onCanvasDoubleClick).not.toHaveBeenCalled()
  })

  it('interactionDisabled 时重排按钮不可用且标题栏不启动整框拖动', () => {
    const store = seedStore()
    const onReflowScene = vi.fn()
    const onSceneFrameMove = vi.fn<(moves: readonly ElementMoveItem[]) => void>()
    const { container } = render(
      <CanvasView
        store={store}
        width={1000}
        height={800}
        interactionDisabled
        onReflowScene={onReflowScene}
        onSceneFrameMove={onSceneFrameMove}
      />,
    )

    expect(screen.queryByTestId('scene-frame-reflow')).toBeNull()
    dragTitle(container, { x: 110, y: 110 }, { x: 110, y: 0 })
    expect(onSceneFrameMove).not.toHaveBeenCalled()
    expect(onReflowScene).not.toHaveBeenCalled()
  })

  it('Frame 顶到画布上边时标题栏收敛到 y=0,不会裁出视口', () => {
    const store = createCanvasStore()
    const scene = sceneElement()
    const child = shape('a', 100, 34, SCENE_ID)
    const tx: AttributedTransaction = {
      id: 'tx-seed-top',
      origin: 'agent',
      actorId: 'agent-test',
      episode: 'ep-seed-top',
      hlc: createHlc(1_000, 1),
      operations: [
        { kind: 'create', element: scene },
        { kind: 'create', element: child },
      ],
    }
    store.applyTransaction(tx)
    render(<CanvasView store={store} width={1000} height={800} />)

    const titleRect = document.querySelector('[data-role="scene-frame-title"] rect')
    expect(titleRect?.getAttribute('y')).toBe('0')
  })
})

describe('Scene Frame 解绑事务（#199）', () => {
  it('sceneId 墓碑由 Store 移除、撤销可恢复、JSON 往返后 LWW 不复活', () => {
    const store = seedStore()
    const before = store.getSnapshot()
    const box = sceneChildrenBox(before.document.elements, SCENE_ID, 'a')
    const tx = buildUserUpdateTransaction(
      [
        { elementId: 'a', patch: { position: { x: 700, y: 400 }, sceneId: '' } },
        { elementId: SCENE_ID, patch: { position: box.position, size: box.size } },
      ],
      undefined,
      'user-local',
    )
    store.applyTransaction(tx)
    const after = store.getDocument().elements
    expect('sceneId' in after.a!).toBe(false)
    expect(after.a!.position).toEqual({ x: 700, y: 400 })
    expect(after[SCENE_ID]!.position).toEqual({ x: 300, y: 200 })

    // 逆向事务用事务前快照恢复 sceneId
    const restore = buildUserUpdateTransaction(
      [
        {
          elementId: 'a',
          patch: { position: before.document.elements.a!.position, sceneId: SCENE_ID },
        },
        { elementId: SCENE_ID, patch: { position: before.document.elements[SCENE_ID]!.position } },
      ],
      undefined,
      'user-local',
    )
    store.applyTransaction(restore)
    expect(store.getDocument().elements.a!.sceneId).toBe(SCENE_ID)

    // JSON 事务流丢掉 undefined 键后,对端字段墓碑不会被反向写回
    const remote = new ElementLwwTracker()
    const remoteStore = createCanvasStore()
    remoteStore.applyTransaction(
      JSON.parse(JSON.stringify(before.transactions[0]!)) as AttributedTransaction,
    )
    const roundTrip = JSON.parse(JSON.stringify(tx)) as AttributedTransaction
    const outcome = remote.applyRemoteTransaction(remoteStore, roundTrip, new LocalHlcClock())
    expect(outcome.applied).toBe(true)
    expect(remoteStore.getDocument().elements.a!.sceneId).toBeUndefined()
    expect(remoteStore.getDocument().elements.a!.position).toEqual({ x: 700, y: 400 })

    // B 端落库的是 effectiveTx:必须仍带可序列化墓碑,新端回放 B 事务流时不会复活归属
    const effectiveTx = remoteStore.getSnapshot().transactions.at(-1)!
    const detachPatch = effectiveTx.operations.find(
      (op) => op.kind === 'update' && op.elementId === 'a',
    )
    expect(detachPatch?.kind === 'update' && detachPatch.patch.sceneId).toBe('')
    const replayStore = createCanvasStore()
    replayStore.applyTransaction(
      JSON.parse(JSON.stringify(before.transactions[0]!)) as AttributedTransaction,
    )
    replayStore.applyTransaction(JSON.parse(JSON.stringify(effectiveTx)) as AttributedTransaction)
    expect(replayStore.getDocument().elements.a!.sceneId).toBeUndefined()
  })

  it('场景框标题栏传入 onEditScene 时展示「编辑」按钮并直达回调，不误触重排与拖拽 (#285)', () => {
    const store = seedStore()
    const onEditScene = vi.fn<(sceneId: string) => void>()
    const onReflowScene = vi.fn<(sceneId: string) => void>()
    const onSceneFrameMove = vi.fn()
    const { container } = render(
      <CanvasView
        store={store}
        width={1000}
        height={800}
        onEditScene={onEditScene}
        onReflowScene={onReflowScene}
        onSceneFrameMove={onSceneFrameMove}
      />,
    )

    const editBtn = container.querySelector('[data-testid="scene-frame-edit"]')
    const reflowBtn = container.querySelector('[data-testid="scene-frame-reflow"]')
    expect(editBtn).not.toBeNull()
    expect(reflowBtn).not.toBeNull()
    expect(editBtn?.getAttribute('aria-label')).toContain('编辑场景')

    fireEvent.pointerDown(editBtn!, { button: 0, pointerId: 1 })
    fireEvent.click(editBtn!)
    expect(onEditScene).toHaveBeenCalledTimes(1)
    expect(onEditScene).toHaveBeenCalledWith(SCENE_ID)
    expect(onReflowScene).not.toHaveBeenCalled()
    expect(onSceneFrameMove).not.toHaveBeenCalled()
  })
})
