// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { serializeCanvasSvg } from '../../../canvas/export'
import { CanvasView } from '../../../canvas/renderer/CanvasView'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { App } from '../../App'
import { ChangeReceipt, type ChangeReceiptData } from '../ChangeReceipt'
import { computeChangeReceiptPlacement } from '../changeReceiptPlacement'

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('ChangeReceipt 单元测试（#193）', () => {
  it('展示去重后的改动数 N 并支持撤回、详情与视口外贴边平移', () => {
    const receipt: ChangeReceiptData = {
      episode: 'ep-receipt-1',
      affectedIds: ['el-1', 'el-2', 'el-3'],
      createdIds: ['el-1'],
      updatedIds: ['el-2'],
      deletedBoxes: [{ id: 'el-3', x: 900, y: 700, width: 120, height: 60 }],
      unionBox: { x: 100, y: 100, width: 920, height: 660 },
      glowActive: true,
    }
    const onRevert = vi.fn()
    const onOpenDetails = vi.fn()
    const onPanToChanges = vi.fn()

    const { rerender } = render(
      <ChangeReceipt
        receipt={receipt}
        anchorRect={{ left: 200, top: 220, width: 300, height: 140 }}
        stageSize={{ width: 1200, height: 800 }}
        onRevert={onRevert}
        onOpenDetails={onOpenDetails}
        onPanToChanges={onPanToChanges}
      />,
    )

    const capsule = screen.getByTestId('change-receipt')
    expect(capsule.textContent).toContain('AI 改了 3 处')
    expect(capsule).toHaveAttribute('data-offscreen', 'false')

    fireEvent.click(screen.getByTestId('change-receipt-revert'))
    expect(onRevert).toHaveBeenCalledWith('ep-receipt-1')

    fireEvent.click(screen.getByTestId('change-receipt-details'))
    expect(onOpenDetails).toHaveBeenCalledWith('ep-receipt-1')

    // 目标区域落在视口外右侧下方时，胶囊贴近视口边缘并带方向箭头，点击可平移
    rerender(
      <ChangeReceipt
        receipt={receipt}
        anchorRect={{ left: 1600, top: 1050, width: 220, height: 120 }}
        stageSize={{ width: 1200, height: 800 }}
        onRevert={onRevert}
        onOpenDetails={onOpenDetails}
        onPanToChanges={onPanToChanges}
      />,
    )
    expect(screen.getByTestId('change-receipt')).toHaveAttribute('data-offscreen', 'true')
    const panBtn = screen.getByTestId('change-receipt-pan')
    expect(panBtn.textContent).toContain('↘')
    fireEvent.click(panBtn)
    expect(onPanToChanges).toHaveBeenCalledTimes(1)

    const fallback = computeChangeReceiptPlacement(null, null, 0)
    expect(fallback.offscreen).toBe(false)
    expect(fallback.arrow).toBeNull()
  })

  it('CanvasView 渲染三色改动发光层与并集删除红框，且导出 SVG 剔除发光层', () => {
    const store = createCanvasStore()
    const s1 = buildShapeElement({ x: 100, y: 120 }, 'rectangle', '新增卡片')
    const s2 = buildShapeElement({ x: 340, y: 120 }, 'rectangle', '修改卡片')
    store.applyTransaction(buildUserCreateTransaction([s1, s2], 'ep-seed'))

    const { container } = render(
      <CanvasView
        store={store}
        changeReceiptGlow={{
          createdIds: [s1.id],
          updatedIds: [s2.id],
          deletedBoxes: [{ id: 'el-del-1', x: 580, y: 120, width: 140, height: 60 }],
          active: true,
        }}
        plannedPreview={{
          toolName: 'delete_elements',
          callId: 'c-del',
          creates: [{ id: 'ignored-c', type: 'shape' }],
          updates: [{ id: 'ignored-u', type: 'shape' }],
          deletes: [
            { id: s1.id, type: 'shape' },
            { id: s2.id, type: 'shape' },
            { id: 'conn-1', type: 'connector' },
          ],
        }}
      />,
    )

    const glowLayer = container.querySelector('g[data-layer="change-receipt-glow"]')
    expect(glowLayer).not.toBeNull()
    expect(glowLayer!.querySelector('[data-glow-kind="created"]')).toHaveAttribute(
      'stroke',
      '#10b981',
    )
    expect(glowLayer!.querySelector('[data-glow-kind="updated"]')).toHaveAttribute(
      'stroke',
      '#f59e0b',
    )
    expect(glowLayer!.querySelector('[data-glow-kind="deleted"]')).toHaveAttribute(
      'stroke',
      '#ef4444',
    )

    const deleteLayer = container.querySelector('g[data-layer="dry-run-preview"]')
    expect(deleteLayer).not.toBeNull()
    expect(deleteLayer!.querySelectorAll('rect')).toHaveLength(1)
    expect(screen.getByTestId('delete-guard-union-box')).toHaveAttribute('stroke', '#ef4444')

    const svg = container.querySelector('svg')!
    const exported = serializeCanvasSvg(svg)
    expect(exported).not.toContain('data-layer="change-receipt-glow"')
    expect(exported).not.toContain('data-layer="dry-run-preview"')
  })
})

describe('自动应用 + 原地改动回执 + 原地批量删除拦截集成（#193）', () => {
  it('建图直接落库弹出回执（约 3s 描边淡出），详情展开抽屉，下次画布操作收起，撤回保留人工改写', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)
    const commandBar = screen.getByTestId('command-bar-launcher')
    const input = within(commandBar).getByLabelText('指令输入')

    fireEvent.change(input, { target: { value: '生成示例流程图' } })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]')).toHaveLength(6)
    })

    const receipt = await screen.findByTestId('change-receipt')
    expect(receipt.textContent).toContain('AI 改了 6 处')
    expect(container.querySelectorAll('[data-glow-kind="created"]')).toHaveLength(4)

    // 点击「详情」展开右侧抽屉并定位执行记录
    fireEvent.click(screen.getByTestId('change-receipt-details'))
    await waitFor(() => {
      expect(screen.getByTestId('right-workbench')).toBeTruthy()
    })
    expect(screen.getByTestId('exec-episode-summary')).toBeTruthy()

    // 点击画布舞台收起回执胶囊
    fireEvent.pointerDown(container.querySelector('.canvas-stage')!)
    await waitFor(() => {
      expect(screen.queryByTestId('change-receipt')).toBeNull()
    })
    expect(container.querySelector('g[data-layer="change-receipt-glow"]')).toBeNull()

    // 第二轮局部排布后通过检查器人工改一张卡片文字，再点击回执「撤回此轮」，人工修改保留
    const dockedInput = within(screen.getByTestId('right-workbench')).getByLabelText('指令输入')
    fireEvent.change(dockedInput, { target: { value: '把元素纵向排列整理' } })
    fireEvent.click(
      within(screen.getByTestId('right-workbench')).getByRole('button', { name: '发送' }),
    )

    await waitFor(() => {
      expect(screen.getByTestId('change-receipt').textContent).toContain('AI 改了 4 处')
    })
    expect(container.querySelectorAll('[data-glow-kind="updated"]')).toHaveLength(4)

    // 在右侧抽屉切到属性与结构面板选中并修改第 1 张卡片文字（不触发画布指针按下）
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    const inspector = screen.getByTestId('right-workbench')
    const firstShapeItem = inspector.querySelector('.inspector-element') as HTMLElement
    fireEvent.click(firstShapeItem)
    const textEditor = inspector.querySelector<HTMLTextAreaElement>('#insp-text')
    expect(textEditor).not.toBeNull()
    fireEvent.change(textEditor!, { target: { value: '人工修改后的文字' } })
    fireEvent.blur(textEditor!)
    expect(container.textContent).toContain('人工修改后的文字')

    fireEvent.click(screen.getByTestId('change-receipt-revert'))
    await waitFor(() => {
      expect(screen.queryByTestId('change-receipt')).toBeNull()
    })
    expect(container.textContent).toContain('人工修改后的文字')
  })

  it('批量删除 >= 3 原地红框：输入框聚焦按 Enter 不确认，Esc 取消零删库，确认原子清空', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)
    const launcher = screen.getByTestId('command-bar-launcher')
    const launcherInput = within(launcher).getByLabelText('指令输入')

    fireEvent.change(launcherInput, { target: { value: '生成示例流程图' } })
    fireEvent.click(within(launcher).getByRole('button', { name: '发送' }))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]')).toHaveLength(6)
    })

    fireEvent.click(screen.getByTestId('drawer-close-btn'))
    const docked = screen.getByTestId('command-bar-docked')
    const dockedInput = within(docked).getByLabelText('指令输入') as HTMLTextAreaElement
    fireEvent.change(dockedInput, { target: { value: '请清空全部元素' } })
    fireEvent.click(within(docked).getByRole('button', { name: '发送' }))

    const guard = await screen.findByTestId('delete-guard')
    expect(guard.textContent).toContain('将删除 4 个元素 · 级联 2 条连线')
    expect(screen.getByTestId('delete-guard-union-box')).toBeTruthy()

    // 焦点在可编辑输入控件内按 Enter 不触发确认删除
    const tempInput = document.createElement('input')
    document.body.appendChild(tempInput)
    tempInput.focus()
    fireEvent.keyDown(tempInput, { key: 'Enter', bubbles: true })
    expect(screen.queryByTestId('delete-guard')).toBeTruthy()
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(6)
    tempInput.remove()

    // 非可编辑焦点按 Escape 取消删除并记录拒绝
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('delete-guard')).toBeNull()
    })
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(6)

    // 再次发起后非输入框焦点按 Enter 确认原子清空
    fireEvent.change(dockedInput, { target: { value: '请清空全部元素' } })
    fireEvent.click(within(docked).getByRole('button', { name: '发送' }))
    await screen.findByTestId('delete-guard')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => {
      expect(screen.queryByTestId('delete-guard')).toBeNull()
      expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0)
    })
  })
})
