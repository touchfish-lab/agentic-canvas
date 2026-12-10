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
import { CanvasView } from '../renderer/CanvasView'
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
})
