/**
 * 尚未定稿元素台账单元测试：手工新建元素的失焦 / 定稿判定。
 */

import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
  type ShapeElement,
  type TextElement,
} from '../../shared/element'
import type { AttributedTransaction, CanvasOperation } from '../../shared/transaction'
import { DraftElementLedger } from '../draftElementLedger'

let clock = 0

function makeTx(
  operations: readonly CanvasOperation[],
  origin: 'user' | 'agent' = 'user',
): AttributedTransaction {
  clock += 1
  return {
    id: `tx-${clock}`,
    origin,
    actorId: origin === 'user' ? 'user-local' : 'agent',
    episode: `ep-${Math.ceil(clock / 2)}`,
    hlc: { physical: 1_700_000_000_000 + clock, counter: 0 },
    operations,
  }
}

const createOp = (element: CanvasElement): CanvasOperation => ({ kind: 'create', element })
const updateOp = (elementId: string, patch: Record<string, unknown>): CanvasOperation => ({
  kind: 'update',
  elementId,
  patch,
})
const deleteOp = (elementId: string): CanvasOperation => ({ kind: 'delete', elementId })

function makeShape(id: string, text = ''): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 80, y: 80 },
    size: { width: 140, height: 80 },
    text,
    style: {},
  }
}

function makeText(id: string, text: string): TextElement {
  return {
    id,
    type: 'text',
    position: { x: 128, y: 128 },
    size: { width: 200, height: 60 },
    text,
    style: {},
  }
}

/** 与 App 一致的接法：事务应用后同步台账，reset 时清空；手工新建先登记再提交 */
function setup(initialDocument?: CanvasDocument) {
  const store = createCanvasStore(initialDocument)
  const ledger = new DraftElementLedger()
  store.subscribe((snap, event) => {
    if (event.type === 'reset') ledger.clear()
    else if (event.type === 'transaction_applied' && event.transaction !== undefined) {
      ledger.applyTransaction(event.transaction, snap.document)
    }
  })
  const manualCreate = (elements: readonly CanvasElement[]) => {
    ledger.register(elements.map((element) => element.id))
    store.applyTransaction(makeTx(elements.map(createOp)))
  }
  const apply = (operations: readonly CanvasOperation[], origin: 'user' | 'agent' = 'user') =>
    store.applyTransaction(makeTx(operations, origin))
  const drafts = () => ledger.getDraftIds(store.getDocument())
  return { store, ledger, manualCreate, apply, drafts }
}

describe('DraftElementLedger 尚未定稿元素台账', () => {
  it('静置只定稿已有内容画布上的空白图形，重做后重新进入宽限', () => {
    const { ledger, store, manualCreate, apply, drafts } = setup()
    manualCreate([makeShape('a'), makeShape('b'), makeText('note', '文本')])
    expect(ledger.settleIdleShapes(store.getDocument())).toBe(false)
    apply([createOp(makeShape('content', '已有内容'))], 'agent')
    expect(ledger.settleIdleShapes(store.getDocument())).toBe(true)
    expect(drafts()).toEqual(['note'])
    expect(ledger.settleIdleShapes(store.getDocument())).toBe(false)
    apply([deleteOp('a')])
    apply([createOp(makeShape('a'))])
    expect(drafts()).toEqual(['a'])
  })

  it('刚手工新建的元素立即进入宽限，连续新建别的元素不会让它定稿', () => {
    const { manualCreate, drafts } = setup()

    manualCreate([makeShape('rect-a')])
    expect(drafts()).toEqual(['rect-a'])

    manualCreate([makeText('text-b', '文本')])
    expect(drafts()).toEqual(['rect-a', 'text-b'])

    manualCreate([makeShape('rect-c')])
    expect(drafts()).toEqual(['rect-a', 'text-b', 'rect-c'])
  })

  it('新建后出现一次无关改动即失焦，失焦后再来一次「新建以外」的改动才定稿', () => {
    const existing = makeShape('node-x', '已有节点')
    const { manualCreate, apply, drafts } = setup({
      ...createEmptyCanvasDocument(),
      elements: { 'node-x': existing },
    })

    manualCreate([makeShape('rect-a')])

    // 第一次无关改动：只是失焦，仍然宽限
    apply([updateOp('node-x', { position: { x: 300, y: 200 } })])
    expect(drafts()).toEqual(['rect-a'])

    // 失焦后的第一次「新建以外」的改动：定稿
    apply([updateOp('node-x', { position: { x: 320, y: 220 } })])
    expect(drafts()).toEqual([])
  })

  it('仅含新建的事务只让旧元素失焦，不会让它定稿；之后的修改类事务才定稿', () => {
    const { manualCreate, apply, drafts } = setup()

    manualCreate([makeShape('rect-a')])
    manualCreate([makeShape('rect-b')]) // rect-a 失焦

    // AI 整批新建节点与连线：仍然处于创作中
    apply(
      [
        createOp(makeShape('agent-1', '需求输入')),
        createOp(makeShape('agent-2', '结果输出')),
        createOp({
          id: 'agent-link',
          type: 'connector',
          fromId: 'agent-1',
          toId: 'agent-2',
          position: { x: 0, y: 0 },
          size: { width: 1, height: 1 },
          style: { arrowEnd: true },
        }),
      ],
      'agent',
    )
    expect(drafts()).toEqual(['rect-a', 'rect-b'])

    // AI 改动画布上已有的元素：两个空白图形都已失焦，一并定稿
    apply([updateOp('agent-1', { text: '需求输入（已更新）' })], 'agent')
    expect(drafts()).toEqual([])
  })

  it('在它自己身上移动、缩放、调整样式不算无关改动，不会打断创作', () => {
    const { manualCreate, apply, drafts } = setup()

    manualCreate([makeShape('rect-a')])
    apply([updateOp('rect-a', { position: { x: 200, y: 160 } })])
    apply([updateOp('rect-a', { size: { width: 220, height: 120 } })])
    apply([updateOp('rect-a', { style: { fill: '#e8f2ef' } })])
    expect(drafts()).toEqual(['rect-a'])

    // 失焦之后再去调整它自己，仍然不会定稿
    manualCreate([makeShape('rect-b')])
    apply([updateOp('rect-a', { position: { x: 240, y: 180 } })])
    expect(drafts()).toEqual(['rect-a', 'rect-b'])
  })

  it('填入文字立即定稿；把文字清空不算填入', () => {
    const { manualCreate, apply, drafts } = setup()

    manualCreate([makeText('text-a', '文本')])
    apply([updateOp('text-a', { text: '' })])
    expect(drafts()).toEqual(['text-a'])

    apply([updateOp('text-a', { text: '人工补充' })])
    expect(drafts()).toEqual([])
  })

  it('删除后结束跟踪；撤销新建后重做相当于重新新建，重新进入宽限', () => {
    const { manualCreate, apply, drafts } = setup()

    manualCreate([makeShape('rect-a')])
    apply([deleteOp('rect-a')])
    expect(drafts()).toEqual([])

    // 重做事务重新创建同一个元素
    apply([createOp(makeShape('rect-a'))])
    expect(drafts()).toEqual(['rect-a'])
  })

  it('只给手工新建的元素宽限：AI 新建的元素与已撤销登记的元素都不在名单里', () => {
    const { ledger, manualCreate, apply, drafts } = setup()

    apply([createOp(makeShape('agent-node'))], 'agent')
    expect(drafts()).toEqual([])

    // 创建事务未能提交：撤销登记之后，即使元素之后以别的方式出现也不给宽限
    ledger.register(['rect-failed'])
    ledger.unregister(['rect-failed'])
    apply([createOp(makeShape('rect-failed'))])
    expect(drafts()).toEqual([])

    // 登记之后紧跟着的不是它的新建事务：创建没有发生，不再等待
    ledger.register(['rect-stale'])
    manualCreate([makeShape('rect-real')])
    expect(drafts()).toEqual(['rect-real'])
    apply([createOp(makeShape('rect-stale'))])
    expect(drafts()).toEqual(['rect-real'])
  })

  it('元素被级联删除（所在场景被删）后结束跟踪', () => {
    const scene = {
      id: 'scene-1',
      type: 'scene' as const,
      template: 'editorial-poster' as const,
      title: '发布会海报',
      spec: { template: 'editorial-poster' as const, title: '发布会海报' },
      position: { x: 0, y: 0 },
      size: { width: 1200, height: 800 },
      style: {},
    }
    const { manualCreate, apply, drafts } = setup({
      ...createEmptyCanvasDocument(),
      elements: { 'scene-1': scene },
    })
    const child = { ...makeShape('child-a', ''), sceneId: 'scene-1' }

    manualCreate([child])
    expect(drafts()).toEqual(['child-a'])

    apply([deleteOp('scene-1')])
    expect(drafts()).toEqual([])
  })

  it('切换或重置画布后清空台账，所有元素按原规则判定', () => {
    const { store, manualCreate, drafts } = setup()

    manualCreate([makeShape('rect-a')])
    expect(drafts()).toEqual(['rect-a'])

    const document = store.getDocument()
    store.reset(document)
    expect(drafts()).toEqual([])
  })
})
