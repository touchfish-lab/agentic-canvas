/**
 * 画布撤销/重做(M2):以事务为粒度生成逆向/重放事务,而不是 reset 文档。
 */

import { describe, expect, it, afterEach } from 'vitest'
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { useCanvasUndo } from '../useCanvasUndo'
import { onCanvasObservation, type CanvasObservation } from '../../canvas/events'
import { createCanvasStore, hydrateStoreTransactions } from '../../canvas/store'
import type { CanvasElement } from '../../shared/element'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
  buildUserUpdateTransaction,
} from '../../canvas/interactions/userTransactions'

afterEach(cleanup)

function setup() {
  const store = createCanvasStore()
  const view = renderHook(() => useCanvasUndo(store))
  const create = (text: string) =>
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([buildTextElement({ x: 0, y: 0 }, text)]))
    })
  return { store, view, create }
}

describe('useCanvasUndo(M2)', () => {
  it('撤销提交一条逆向事务,而不是 reset 文档', () => {
    const { store, view, create } = setup()
    create('第一个')

    const transactionsBeforeUndo = store.getSnapshot().transactions
    expect(transactionsBeforeUndo).toHaveLength(1)
    const target = transactionsBeforeUndo[0]!
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)

    act(() => view.result.current.undo())

    expect(store.getDocument().elements).toEqual({})
    const transactionsAfterUndo = store.getSnapshot().transactions
    expect(transactionsAfterUndo).toHaveLength(2)
    const undoTransaction = transactionsAfterUndo[1]!
    expect(undoTransaction.origin).toBe('user')
    expect(undoTransaction.reverts).toEqual([target.id])
    expect(undoTransaction.operations).toHaveLength(1)
    expect(undoTransaction.operations[0]?.kind).toBe('delete')
    // 原事务仍然保留,供审计/协同使用
    expect(transactionsAfterUndo[0]?.id).toBe(target.id)
  })

  it('撤销更新后重做恢复更新值', () => {
    const { store, view } = setup()
    const text = buildTextElement({ x: 0, y: 0 }, '移动')
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([text], 'ep-create-u'))
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: text.id, patch: { position: { x: 80, y: 60 } } }],
          'ep-update-u',
        ),
      )
    })

    act(() => view.result.current.undo())
    expect(store.getDocument().elements[text.id]?.position).toEqual({ x: 0, y: 0 })
    act(() => view.result.current.redo())
    expect(store.getDocument().elements[text.id]?.position).toEqual({ x: 80, y: 60 })
  })

  it('撤销删除时按依赖顺序恢复节点和级联连线', () => {
    const store = createCanvasStore()
    const view = renderHook(() => useCanvasUndo(store))
    const text = buildTextElement({ x: 10, y: 10 }, '节点')
    const shape = buildShapeElement({ x: 200, y: 10 }, 'rectangle', '目标')
    const connector: CanvasElement = {
      id: 'conn-undo',
      type: 'connector',
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      text: '',
      style: {},
      fromId: text.id,
      toId: shape.id,
    }
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([text, shape, connector], 'ep-create'))
      store.applyTransaction(buildUserDeleteTransaction([text.id], 'ep-delete'))
    })
    expect(store.getDocument().elements[connector.id]).toBeUndefined()

    act(() => view.result.current.undo())
    expect(store.getDocument().elements[text.id]).toBeDefined()
    expect(store.getDocument().elements[connector.id]).toBeDefined()

    act(() => view.result.current.redo())
    expect(store.getDocument().elements[text.id]).toBeUndefined()
    expect(store.getDocument().elements[connector.id]).toBeUndefined()
  })

  it('同一 episode 的多条事务合并为一次撤销', () => {
    const { store, view } = setup()
    const text = buildTextElement({ x: 0, y: 0 }, '分组撤销')
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([text], 'ep-agent-turn'))
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: text.id, patch: { position: { x: 120, y: 80 } } }],
          'ep-agent-turn',
        ),
      )
    })
    expect(store.getDocument().elements[text.id]?.position).toEqual({ x: 120, y: 80 })

    act(() => view.result.current.undo())

    expect(store.getDocument().elements[text.id]).toBeUndefined()
    expect(view.result.current.canUndo).toBe(false)
    expect(store.getSnapshot().transactions).toHaveLength(3)
  })

  it('撤销/重做发出画布观察事件, 供 AgentSession 记录', () => {
    const store = createCanvasStore()
    const observations: CanvasObservation[] = []
    const off = onCanvasObservation((observation) => observations.push(observation))
    const view = renderHook(() => useCanvasUndo(store, 'canvas-observation-test'))
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([buildTextElement({ x: 0, y: 0 }, '撤销')]))
    })
    act(() => view.result.current.undo())
    act(() => view.result.current.redo())
    off()

    expect(observations.map((observation) => observation.type)).toEqual(['undo', 'redo'])
    expect(observations[0]?.canvasId).toBe('canvas-observation-test')
  })

  it('撤销后重做回到事务后状态', () => {
    const { store, view, create } = setup()
    create('可重做')
    const idsAfterCreate = Object.keys(store.getDocument().elements)

    act(() => view.result.current.undo())
    expect(store.getDocument().elements).toEqual({})
    expect(view.result.current.canRedo).toBe(true)

    act(() => view.result.current.redo())
    expect(Object.keys(store.getDocument().elements)).toEqual(idsAfterCreate)
  })

  it('新事务会清空重做栈', () => {
    const { view, create } = setup()
    create('A')
    act(() => view.result.current.undo())
    expect(view.result.current.canRedo).toBe(true)

    create('B')
    expect(view.result.current.canRedo).toBe(false)
  })

  it('空栈时 undo/redo 是安全的空操作', () => {
    const { store, view } = setup()
    const before = store.getDocument()
    act(() => view.result.current.undo())
    act(() => view.result.current.redo())
    expect(store.getDocument()).toBe(before)
    expect(view.result.current.canUndo).toBe(false)
  })

  it('栈上限 50:最旧的一步被丢弃', () => {
    const { store, view } = setup()
    // 连做 55 次,撤销 50 次后仍应剩 5 个元素(最早的 5 步已不可撤销)
    for (let i = 0; i < 55; i += 1) {
      act(() => {
        store.applyTransaction(
          buildUserCreateTransaction([
            buildShapeElement({ x: i * 10, y: 0 }, 'rectangle', `s${i}`),
          ]),
        )
      })
    }
    expect(Object.keys(store.getDocument().elements)).toHaveLength(55)

    for (let i = 0; i < 60; i += 1) {
      act(() => view.result.current.undo())
    }
    expect(Object.keys(store.getDocument().elements)).toHaveLength(5)
    expect(view.result.current.canUndo).toBe(false)
  })

  it('输入框聚焦时 Ctrl+Z 不触发画布撤销', () => {
    const { store, view, create } = setup()
    create('保留')
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()

    fireEvent.keyDown(input, { key: 'z', ctrlKey: true })

    // 文本编辑器的撤销没有被画布抢走
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)
    expect(view.result.current.canUndo).toBe(true)
    input.remove()
  })

  it('外部 reset(如切换画布)清空撤销/重做栈', () => {
    const { store, view, create } = setup()
    create('切换前')
    expect(view.result.current.canUndo).toBe(true)

    // 切换画布走的是不带 keepTransactions 的 reset
    act(() => store.reset())
    expect(view.result.current.canUndo).toBe(false)
    expect(view.result.current.canRedo).toBe(false)
  })

  it('200 条历史窗口截断后, 撤回仅修改轮次保留既有元素并回退已知前值', () => {
    const originStore = createCanvasStore()
    const card = buildShapeElement({ x: 40, y: 60 }, 'rectangle', '核心模块')

    act(() => {
      originStore.applyTransaction(buildUserCreateTransaction([card], 'ep-init'))
      for (let i = 1; i <= 210; i += 1) {
        originStore.applyTransaction(
          buildUserUpdateTransaction(
            [{ elementId: card.id, patch: { position: { x: 40 + i, y: 60 } } }],
            `ep-drag-${i}`,
          ),
        )
      }
      originStore.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: card.id, patch: { position: { x: 999, y: 300 } } }],
          'ep-edit-pos',
        ),
      )
    })

    const hydratedStore = createCanvasStore()
    act(() => {
      hydratedStore.reset(originStore.getDocument())
      hydrateStoreTransactions(hydratedStore, originStore.getSnapshot().transactions.slice(-200))
    })

    const view = renderHook(() => useCanvasUndo(hydratedStore))
    const preview = view.result.current.previewEpisodeRevert('ep-edit-pos')
    expect(preview.canRevert).toBe(true)
    expect(preview.deleteCount).toBe(0)
    expect(preview.updateCount).toBe(1)

    let res: { ok: boolean; message?: string } = { ok: false }
    act(() => {
      res = view.result.current.revertEpisode('ep-edit-pos')
    })

    expect(res.ok).toBe(true)
    const afterElement = hydratedStore.getDocument().elements[card.id]
    expect(afterElement).toBeDefined()
    expect(afterElement?.position).toEqual({ x: 250, y: 60 })
    // 按轮撤回后支持通过 redo 一键恢复刚被撤回的改写
    expect(view.result.current.canRedo).toBe(true)
    act(() => view.result.current.redo())
    expect(hydratedStore.getDocument().elements[card.id]?.position).toEqual({ x: 999, y: 300 })
    expect(view.result.current.revertedEpisodes.has('ep-edit-pos')).toBe(false)
  })

  it('窗口截断且被修改字段无已知早期基准时, 不误删元素并返回不可回退说明', () => {
    const originStore = createCanvasStore()
    const card = buildShapeElement({ x: 40, y: 60 }, 'rectangle', '初始标题')

    act(() => {
      originStore.applyTransaction(buildUserCreateTransaction([card], 'ep-init'))
      for (let i = 1; i <= 210; i += 1) {
        originStore.applyTransaction(
          buildUserUpdateTransaction(
            [{ elementId: card.id, patch: { position: { x: 40 + i, y: 60 } } }],
            `ep-drag-${i}`,
          ),
        )
      }
      originStore.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: card.id, patch: { text: '新改写标题' } }],
          'ep-edit-text',
        ),
      )
    })

    const hydratedStore = createCanvasStore()
    act(() => {
      hydratedStore.reset(originStore.getDocument())
      hydrateStoreTransactions(hydratedStore, originStore.getSnapshot().transactions.slice(-200))
    })

    const view = renderHook(() => useCanvasUndo(hydratedStore))
    const preview = view.result.current.previewEpisodeRevert('ep-edit-text')
    expect(preview.canRevert).toBe(false)
    expect(preview.message).toContain('超出历史保留窗口')

    let res: { ok: boolean; message?: string } = { ok: true }
    act(() => {
      res = view.result.current.revertEpisode('ep-edit-text')
    })

    expect(res.ok).toBe(false)
    expect(hydratedStore.getDocument().elements[card.id]).toBeDefined()
  })

  it('撤回为既有连线新增可选字段的轮次后彻底移除新增属性', () => {
    const store = createCanvasStore()
    const left = buildShapeElement({ x: 40, y: 60 }, 'rectangle', '起点')
    const right = buildShapeElement({ x: 300, y: 60 }, 'rectangle', '终点')
    const conn: CanvasElement = {
      id: 'conn-opt',
      type: 'connector',
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      style: {},
      fromId: left.id,
      toId: right.id,
    }
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([left, right, conn], 'ep-setup'))
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: conn.id, patch: { text: '新增标签' } }],
          'ep-label',
        ),
      )
    })
    expect((store.getDocument().elements[conn.id] as { text?: string }).text).toBe('新增标签')

    const view = renderHook(() => useCanvasUndo(store))
    act(() => {
      view.result.current.revertEpisode('ep-label')
    })

    const revertedConn = store.getDocument().elements[conn.id]
    expect(revertedConn).toBeDefined()
    expect(Object.prototype.hasOwnProperty.call(revertedConn, 'text')).toBe(false)
  })

  it('撤回仅改坐标的 AI 轮次时保留人工后续修改的卡片文字', () => {
    const store = createCanvasStore()
    const card = buildShapeElement({ x: 80, y: 120 }, 'rectangle', '原始标题')
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([card], 'ep-init'))
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: card.id, patch: { position: { x: 260, y: 120 } } }],
          'ep-ai-arrange',
        ),
      )
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: card.id, patch: { text: '人工微调后的标题' } }],
          'ep-user-rename',
        ),
      )
    })

    const view = renderHook(() => useCanvasUndo(store))
    let res: { ok: boolean } = { ok: false }
    act(() => {
      res = view.result.current.revertEpisode('ep-ai-arrange')
    })

    expect(res.ok).toBe(true)
    const after = store.getDocument().elements[card.id]
    expect(after?.position).toEqual({ x: 80, y: 120 })
    expect((after as { text?: string } | undefined)?.text).toBe('人工微调后的标题')
  })

  it('按指令整组撤回多个重试 episode 时原子回滚全部变更并支持一键重做', () => {
    const store = createCanvasStore()
    const base = buildShapeElement({ x: 20, y: 20 }, 'rectangle', '既有节点')
    const created1 = buildShapeElement({ x: 220, y: 20 }, 'rectangle', '首轮新增')
    const created2 = buildShapeElement({ x: 420, y: 20 }, 'rectangle', '重试新增')

    act(() => {
      store.applyTransaction(buildUserCreateTransaction([base], 'ep-base'))
      store.applyTransaction(buildUserCreateTransaction([created1], 'ep-attempt-1'))
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: base.id, patch: { text: '首轮修改' } }],
          'ep-attempt-1',
        ),
      )
      store.applyTransaction(buildUserCreateTransaction([created2], 'ep-attempt-2'))
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: base.id, patch: { text: '重试修改' } }],
          'ep-attempt-2',
        ),
      )
    })

    const view = renderHook(() => useCanvasUndo(store))
    const preview = view.result.current.previewEpisodesRevert(['ep-attempt-1', 'ep-attempt-2'])
    expect(preview.canRevert).toBe(true)
    expect(preview.deleteCount).toBe(2)
    expect(preview.updateCount).toBe(1)

    let res: { ok: boolean } = { ok: false }
    act(() => {
      res = view.result.current.revertEpisodes(['ep-attempt-1', 'ep-attempt-2'])
    })

    expect(res.ok).toBe(true)
    expect(Object.keys(store.getDocument().elements)).toEqual([base.id])
    expect((store.getDocument().elements[base.id] as { text?: string }).text).toBe('既有节点')
    expect(view.result.current.revertedEpisodes.has('ep-attempt-1')).toBe(true)
    expect(view.result.current.revertedEpisodes.has('ep-attempt-2')).toBe(true)

    act(() => view.result.current.redo())
    expect(Object.keys(store.getDocument().elements).sort()).toEqual(
      [base.id, created1.id, created2.id].sort(),
    )
    expect((store.getDocument().elements[base.id] as { text?: string }).text).toBe('重试修改')
    expect(view.result.current.revertedEpisodes.has('ep-attempt-1')).toBe(false)
    expect(view.result.current.revertedEpisodes.has('ep-attempt-2')).toBe(false)
  })
})
it('非 Mac 的 Ctrl+Y 重做，保留无关节点引用', () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform')
  const originalUserAgent = Object.getOwnPropertyDescriptor(window.navigator, 'userAgent')
  Object.defineProperty(window.navigator, 'platform', {
    value: 'Win32',
    configurable: true,
  })
  Object.defineProperty(window.navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    configurable: true,
  })
  try {
    const { store, create, view } = setup()
    create('保留')
    const first = Object.values(store.getDocument().elements)[0]!
    create('恢复')
    act(() => view.result.current.undo())
    fireEvent.keyDown(window, { key: 'y', ctrlKey: true })
    expect(Object.keys(store.getDocument().elements)).toHaveLength(2)
    expect(store.getDocument().elements[first.id]).toBe(first)
  } finally {
    if (originalPlatform !== undefined) {
      Object.defineProperty(window.navigator, 'platform', originalPlatform)
    }
    if (originalUserAgent !== undefined) {
      Object.defineProperty(window.navigator, 'userAgent', originalUserAgent)
    }
  }
})
