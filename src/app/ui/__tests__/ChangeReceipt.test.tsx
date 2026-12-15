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
import { DEFAULT_BOTTOM_CLEARANCE, computeChangeReceiptPlacement } from '../changeReceiptPlacement'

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

  it('审阅面板点击「新增 / 修改 / 删除」统计按钮可切换分类筛选并再次点击恢复全部 (#287)', () => {
    const receipt: ChangeReceiptData = {
      episode: 'ep-filter-1',
      affectedIds: ['el-1', 'el-2', 'el-3'],
      createdIds: ['el-1'],
      updatedIds: ['el-2'],
      deletedBoxes: [{ id: 'el-3', x: 900, y: 700, width: 120, height: 60 }],
      unionBox: { x: 100, y: 100, width: 920, height: 660 },
      glowActive: true,
    }
    render(
      <ChangeReceipt
        receipt={receipt}
        anchorRect={{ left: 200, top: 220, width: 300, height: 140 }}
        stageSize={{ width: 1200, height: 800 }}
        onRevert={vi.fn()}
        onOpenDetails={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTestId('change-receipt-review-toggle'))
    expect(screen.getByTestId('change-receipt-group-created')).toBeTruthy()
    expect(screen.getByTestId('change-receipt-group-updated')).toBeTruthy()
    expect(screen.getByTestId('change-receipt-group-deleted')).toBeTruthy()

    const updatedPill = screen.getByTestId('change-receipt-stat-updated')
    fireEvent.click(updatedPill)
    expect(updatedPill).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('change-receipt-group-created')).toBeNull()
    expect(screen.getByTestId('change-receipt-group-updated')).toBeTruthy()
    expect(screen.queryByTestId('change-receipt-group-deleted')).toBeNull()

    // 再次点击取消筛选，恢复全部 3 个分组
    fireEvent.click(updatedPill)
    expect(updatedPill).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('change-receipt-group-created')).toBeTruthy()
    expect(screen.getByTestId('change-receipt-group-updated')).toBeTruthy()
    expect(screen.getByTestId('change-receipt-group-deleted')).toBeTruthy()
  })

  it('底部停靠指令栏展开时保持 >= 192px 底部避让净空并向上弹出分组审阅卡片（#235 / #238）', () => {
    const bottomPlacement = computeChangeReceiptPlacement(
      { left: 420, top: 610, width: 320, height: 140 },
      { width: 1280, height: 800 },
      0,
    )
    expect(DEFAULT_BOTTOM_CLEARANCE).toBe(192)
    expect(Number(bottomPlacement.style.top)).toBeLessThanOrEqual(800 - 192 - 42)
    expect(bottomPlacement.dropUp).toBe(true)

    const receipt: ChangeReceiptData = {
      episode: 'ep-review-1',
      affectedIds: ['el-id-c1', 'el-id-u1', 'el-id-d1'],
      createdIds: ['el-id-c1'],
      updatedIds: ['el-id-u1'],
      deletedBoxes: [{ id: 'el-id-d1', x: 780, y: 520, width: 140, height: 64 }],
      reviewItems: [
        { id: 'el-id-c1', label: '椭圆「产品规划」', kind: 'created' },
        { id: 'el-id-u1', label: '矩形「核心输入」', kind: 'updated' },
        {
          id: 'el-id-d1',
          label: '矩形「旧草稿卡片」',
          kind: 'deleted',
          deletedBox: { id: 'el-id-d1', x: 780, y: 520, width: 140, height: 64 },
        },
      ],
      unionBox: { x: 420, y: 520, width: 500, height: 180 },
      glowActive: false,
    }
    const onHoverItem = vi.fn()
    const onSelectItem = vi.fn()
    const onDismiss = vi.fn()

    render(
      <ChangeReceipt
        receipt={receipt}
        anchorRect={{ left: 420, top: 610, width: 320, height: 140 }}
        stageSize={{ width: 1280, height: 800 }}
        onRevert={vi.fn()}
        onOpenDetails={vi.fn()}
        onHoverItem={onHoverItem}
        onSelectItem={onSelectItem}
        onDismiss={onDismiss}
      />,
    )

    expect(screen.queryByTestId('change-receipt-review-panel')).toBeNull()
    fireEvent.click(screen.getByTestId('change-receipt-review-toggle'))

    const panel = screen.getByTestId('change-receipt-review-panel')
    expect(panel).toHaveClass('is-drop-up')
    expect(panel.textContent).toContain('新增 1')
    expect(panel.textContent).toContain('修改 1')
    expect(panel.textContent).toContain('删除 1')
    expect(panel.textContent).toContain('椭圆「产品规划」')
    expect(panel.textContent).toContain('矩形「核心输入」')
    expect(panel.textContent).toContain('矩形「旧草稿卡片」')
    expect(panel.textContent).not.toMatch(/el-id-/)

    const items = screen.getAllByTestId('change-receipt-item')
    expect(items).toHaveLength(3)

    fireEvent.mouseEnter(items[0]!)
    expect(onHoverItem).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'el-id-c1', kind: 'created' }),
    )
    fireEvent.click(items[0]!)
    expect(onSelectItem).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'el-id-c1', kind: 'created' }),
    )

    fireEvent.mouseLeave(panel)
    expect(onHoverItem).toHaveBeenLastCalledWith(null)

    // 按 Escape 关闭审阅清单并把焦点归还「审阅」按钮
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(screen.queryByTestId('change-receipt-review-panel')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('change-receipt-review-toggle'))

    fireEvent.click(screen.getByTestId('change-receipt-dismiss'))
    expect(onDismiss).toHaveBeenCalledTimes(1)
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

    // 原地展开分组审阅卡片：不强开抽屉即可查看零 ID 人类可读名称并悬停聚光定位
    fireEvent.click(screen.getByTestId('drawer-close-btn'))
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    fireEvent.click(screen.getByTestId('change-receipt-review-toggle'))
    const reviewPanel = screen.getByTestId('change-receipt-review-panel')
    expect(reviewPanel.textContent).toContain('新增 6')
    expect(reviewPanel.textContent).not.toMatch(/el-id-/)
    expect(screen.queryByTestId('right-workbench')).toBeNull()

    const firstReviewItem = within(reviewPanel).getAllByTestId('change-receipt-item')[0]!
    fireEvent.mouseEnter(firstReviewItem)
    expect(container.querySelector('g[data-layer="transient-highlight"]')).not.toBeNull()
    fireEvent.click(firstReviewItem)
    fireEvent.mouseLeave(reviewPanel)
    expect(container.querySelector('g[data-layer="transient-highlight"]')).toBeNull()

    // 点击「详情」展开右侧抽屉、定位并自动展开目标执行记录 (#287)
    fireEvent.click(screen.getByTestId('change-receipt-details'))
    await waitFor(() => {
      expect(screen.getByTestId('right-workbench')).toBeTruthy()
      expect(screen.getByTestId('exec-episode-summary')).toHaveAttribute('data-expanded', 'true')
    })

    // 点击画布舞台收起回执胶囊
    fireEvent.pointerDown(container.querySelector('.canvas-stage')!)
    await waitFor(() => {
      expect(screen.queryByTestId('change-receipt')).toBeNull()
    })
    expect(container.querySelector('g[data-layer="change-receipt-glow"]')).toBeNull()

    // 第二轮局部排布后通过检查器人工改一张卡片文字，再从操作日志「撤回此轮」，人工修改保留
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

    expect(screen.queryByTestId('change-receipt')).toBeNull()
    fireEvent.click(screen.getByTestId('right-tab-audit'))
    const timeline = await screen.findByTestId('audit-timeline')
    fireEvent.click(within(timeline).getAllByTestId(/^audit-revert-/)[0]!)
    expect(await within(timeline).findByText('已撤回')).toBeInTheDocument()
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
it('依据胶囊实测宽度与工具条底边避让', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(410)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(46)
  const view = render(
    <div className="workspace-body">
      <div className="selection-toolbar" />
      <ChangeReceipt
        receipt={{
          episode: 'ep',
          affectedIds: ['a'],
          createdIds: ['a'],
          updatedIds: [],
          deletedBoxes: [],
          unionBox: null,
          glowActive: false,
        }}
        anchorRect={{ left: 1190, top: 0, width: 20, height: 20 }}
        stageSize={{ width: 1200, height: 800 }}
        drawerInset={300}
        onRevert={vi.fn()}
        onOpenDetails={vi.fn()}
        onPanToChanges={vi.fn()}
      />
    </div>,
  )
  const toolbar = view.container.querySelector('.selection-toolbar')!
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 80, 500, 40))
  toolbar.parentElement!.classList.add('canvas-stage')
  toolbar.parentElement!.style.width = '1200px'
  const capsule = screen.getByTestId('change-receipt')
  expect(capsule.style.left).toBe('474px')
  return waitFor(() => expect(capsule.style.top).toBe('130px'))
})

it('改动回执与左侧浮动工具岛纵向重叠时向右避让，不重叠时保持原位', () => {
  const leftObstacle = { left: 16, top: 220, width: 44, height: 320 }
  // 胶囊落点 y=300..342 与工具岛纵向重叠，应避让至 left >= 16 + 44 + 10 = 70
  const overlapping = computeChangeReceiptPlacement(
    { left: 20, top: 354, width: 120, height: 100 },
    { width: 900, height: 800 },
    320,
    { leftObstacle },
  )
  expect(Number(overlapping.style.left)).toBeGreaterThanOrEqual(70)

  // 胶囊落点 y=72..114 在工具岛上方，不纵向重叠，保持贴近左安全边距
  const above = computeChangeReceiptPlacement(
    { left: 20, top: 126, width: 120, height: 80 },
    { width: 900, height: 800 },
    320,
    { leftObstacle },
  )
  expect(Number(above.style.left)).toBe(16)
})
