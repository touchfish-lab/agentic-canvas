import { describe, expect, it, afterEach } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { Toolbar } from '../interactions/Toolbar'
import { InlineTextEditor } from '../interactions/InlineTextEditor'
import {
  LOCAL_USER_ACTOR_ID,
  LocalHlcClock,
  buildConnectorElement,
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
  buildUserUpdateTransaction,
} from '../interactions/userTransactions'
import { compareHlc } from '../../shared/transaction'
import { createCanvasStore } from '../store'

afterEach(cleanup)

describe('工具栏(任务 6.3)', () => {
  it('点击文本按钮触发 onCreateText, 点击图形按钮携带种类回调', () => {
    const textCalls: number[] = []
    const shapeCalls: string[] = []
    const { getByTestId } = render(
      <Toolbar
        onCreateText={() => textCalls.push(1)}
        onCreateShape={(kind) => shapeCalls.push(kind)}
      />,
    )

    fireEvent.click(getByTestId('toolbar-create-text'))
    expect(textCalls).toHaveLength(1)

    fireEvent.click(getByTestId('toolbar-create-rectangle'))
    fireEvent.click(getByTestId('toolbar-create-circle'))
    fireEvent.click(getByTestId('toolbar-create-diamond'))
    fireEvent.click(getByTestId('toolbar-create-triangle'))
    fireEvent.click(getByTestId('toolbar-create-hexagon'))
    fireEvent.click(getByTestId('toolbar-create-star'))
    expect(shapeCalls).toEqual(['rectangle', 'circle', 'diamond', 'triangle', 'hexagon', 'star'])
  })
})

describe('用户创建事务构造(任务 6.3)', () => {
  it('事务 origin 为 user, actorId 为本地用户, 操作为 create 批次', () => {
    const element = buildTextElement({ x: 10, y: 20 }, '手动创建')
    const tx = buildUserCreateTransaction([element])

    expect(tx.origin).toBe('user')
    expect(tx.actorId).toBe(LOCAL_USER_ACTOR_ID)
    expect(tx.operations).toEqual([{ kind: 'create', element }])
  })

  it('同一时钟连续生成的事务 HLC 严格递增, 元素 ID 互不重复', () => {
    const clock = new LocalHlcClock()
    const first = clock.next()
    const second = clock.next()
    expect(compareHlc(second, first)).toBeGreaterThan(0)

    const a = buildShapeElement({ x: 0, y: 0 }, 'rectangle')
    const b = buildShapeElement({ x: 0, y: 0 }, 'rectangle')
    expect(a.id).not.toBe(b.id)
  })
})

describe('行内文本编辑器(任务 6.3)', () => {
  it('输入文本后 Enter 提交内容', () => {
    const committed: string[] = []
    const { getByTestId } = render(
      <InlineTextEditor
        point={{ x: 10, y: 10 }}
        onCommit={(text) => committed.push(text)}
        onCancel={() => {}}
      />,
    )

    const input = getByTestId('inline-text-editor') as HTMLInputElement
    fireEvent.change(input, { target: { value: '流程开始' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(committed).toEqual(['流程开始'])
  })

  it('Escape 取消, 空文本 Enter 提交同样走取消路径', () => {
    const committed: string[] = []
    const cancelled: number[] = []

    const first = render(
      <InlineTextEditor
        point={{ x: 10, y: 10 }}
        onCommit={(text) => committed.push(text)}
        onCancel={() => cancelled.push(1)}
      />,
    )
    fireEvent.keyDown(first.getByTestId('inline-text-editor'), { key: 'Escape' })
    expect(cancelled).toHaveLength(1)
    expect(committed).toHaveLength(0)
    first.unmount()

    const second = render(
      <InlineTextEditor
        point={{ x: 10, y: 10 }}
        onCommit={(text) => committed.push(text)}
        onCancel={() => cancelled.push(1)}
      />,
    )
    fireEvent.change(second.getByTestId('inline-text-editor'), { target: { value: '   ' } })
    fireEvent.keyDown(second.getByTestId('inline-text-editor'), { key: 'Enter' })
    expect(cancelled).toHaveLength(2)
    expect(committed).toHaveLength(0)
  })

  it('输入法组合中的 Enter 不提交', () => {
    const committed: string[] = []
    const cancelled: number[] = []
    const view = render(
      <InlineTextEditor
        point={{ x: 0, y: 0 }}
        onCommit={(text) => committed.push(text)}
        onCancel={() => cancelled.push(1)}
      />,
    )
    const input = view.getByTestId('inline-text-editor')
    fireEvent.change(input, { target: { value: '你好' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(committed).toEqual([])
    expect(cancelled).toEqual([])
  })

  it('编辑已有文本时光标置尾而不是全选', () => {
    const view = render(
      <InlineTextEditor
        point={{ x: 0, y: 0 }}
        initialValue="已有文本"
        onCommit={() => {}}
        onCancel={() => {}}
      />,
    )
    const input = view.getByTestId('inline-text-editor') as HTMLTextAreaElement
    input.focus()
    expect(input.selectionStart).toBe('已有文本'.length)
    expect(input.selectionEnd).toBe('已有文本'.length)
  })
})

describe('用户更新/删除事务构造(M2 画布编辑)', () => {
  it('更新事务 origin/actorId/操作形态正确, patch 经 store 生效', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 0, y: 0 }, '原标题')
    store.applyTransaction(buildUserCreateTransaction([text]))

    const tx = buildUserUpdateTransaction([
      { elementId: text.id, patch: { position: { x: 120, y: 80 }, text: '新标题' } },
    ])

    expect(tx.origin).toBe('user')
    expect(tx.actorId).toBe(LOCAL_USER_ACTOR_ID)
    expect(tx.operations).toEqual([
      {
        kind: 'update',
        elementId: text.id,
        patch: { position: { x: 120, y: 80 }, text: '新标题' },
      },
    ])

    store.applyTransaction(tx)
    const updated = store.getDocument().elements[text.id]
    expect(updated?.position).toEqual({ x: 120, y: 80 })
    expect((updated as { text?: string } | undefined)?.text).toBe('新标题')
  })

  it('更新事务仍受结构不变量约束: 非法 patch 被拒绝且整体回滚', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 0, y: 0 }, '保留')
    store.applyTransaction(buildUserCreateTransaction([text]))
    const before = store.getDocument()

    // style 置为字符串属于结构性损坏,必须由写入边界拒绝
    const bad = buildUserUpdateTransaction([{ elementId: text.id, patch: { style: 'x' } }])
    expect(() => store.applyTransaction(bad)).toThrow()
    expect(store.getDocument()).toBe(before)
  })

  it('删除事务 origin 为 user, 删除元素后级联移除相连连线', () => {
    const store = createCanvasStore()
    const left = buildShapeElement({ x: 0, y: 0 }, 'rectangle', '左')
    const right = buildShapeElement({ x: 300, y: 0 }, 'rectangle', '右')
    store.applyTransaction(buildUserCreateTransaction([left, right]))

    const connector = {
      id: 'conn-1',
      type: 'connector' as const,
      fromId: left.id,
      toId: right.id,
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      style: {},
    }
    store.applyTransaction(buildUserCreateTransaction([connector]))
    expect(Object.keys(store.getDocument().elements)).toHaveLength(3)

    const tx = buildUserDeleteTransaction([left.id])
    expect(tx.origin).toBe('user')
    expect(tx.actorId).toBe(LOCAL_USER_ACTOR_ID)
    expect(tx.operations).toEqual([{ kind: 'delete', elementId: left.id }])

    store.applyTransaction(tx)
    // 被删节点与相连连线都消失,右节点保留
    expect(store.getDocument().elements[left.id]).toBeUndefined()
    expect(store.getDocument().elements['conn-1']).toBeUndefined()
    expect(store.getDocument().elements[right.id]).toBeDefined()
  })

  it('删除不存在的元素被拒绝, 画布状态不变', () => {
    const store = createCanvasStore()
    const text = buildTextElement({ x: 0, y: 0 }, '存在的')
    store.applyTransaction(buildUserCreateTransaction([text]))
    const before = store.getDocument()

    expect(() => store.applyTransaction(buildUserDeleteTransaction(['not-exist-id']))).toThrow()
    expect(store.getDocument()).toBe(before)
  })

  it('同一批次内多次编辑各自成一条 update 操作, 一次提交', () => {
    const store = createCanvasStore()
    const a = buildTextElement({ x: 0, y: 0 }, 'A')
    const b = buildTextElement({ x: 100, y: 0 }, 'B')
    store.applyTransaction(buildUserCreateTransaction([a, b]))

    const tx = buildUserUpdateTransaction([
      { elementId: a.id, patch: { position: { x: 5, y: 5 } } },
      { elementId: b.id, patch: { position: { x: 105, y: 5 } } },
    ])
    expect(tx.operations).toHaveLength(2)

    store.applyTransaction(tx)
    expect(store.getDocument().elements[a.id]?.position).toEqual({ x: 5, y: 5 })
    expect(store.getDocument().elements[b.id]?.position).toEqual({ x: 105, y: 5 })
    expect(store.getSnapshot().transactions).toHaveLength(2)
  })
})

describe('连接已有元素构造', () => {
  it('builder 保存两端锚点并生成带箭头的 connector', () => {
    const from = buildShapeElement({ x: 100, y: 100 }, 'rectangle', 'A')
    const to = buildShapeElement({ x: 400, y: 100 }, 'rectangle', 'B')
    const connector = buildConnectorElement(from, to, 'right', 'left')
    expect(connector.type).toBe('connector')
    expect(connector.fromId).toBe(from.id)
    expect(connector.toId).toBe(to.id)
    expect(connector.fromAnchor).toBe('right')
    expect(connector.toAnchor).toBe('left')
    expect(connector.style.arrowEnd).toBe(true)
    expect(connector.position).toEqual({ x: 240, y: 140 })
    expect(connector.size).toEqual({ width: 160, height: 0 })
  })
})
