/**
 * 确认弹窗模态隔离(issue #144)App 级集成测试:
 * 1) 任一确认弹窗打开时,对 document 派发的 Delete / Backspace / 方向键 / Ctrl+Z / Ctrl+Shift+Z /
 *    Ctrl+D / V / H 等快捷键都不改变画布文档、选区与撤销栈;
 * 2) 弹窗打开后焦点落在弹窗内,Tab / Shift+Tab 只在弹窗内循环,底层节点被标记 inert;
 * 3) 按 Esc 关闭弹窗且不执行业务动作,焦点回到打开弹窗的按钮;
 * 4) 「清空所有画布？」「关闭当前画布？」「新建画布？」「确认撤回本轮操作？」四个弹窗逐一成立,
 *    并覆盖设置抽屉叠加(同一次 Esc 只关最上层)与弹窗关闭后快捷键恢复生效。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { CANVAS_SESSIONS_STORAGE_KEY } from '../canvasSessions'

const DOC_STORAGE_KEY = 'ac::canvas::agentic_canvas_doc'

/** 弹窗打开期间必须被忽略的快捷键(与 issue 验收标准列出的按键一一对应) */
const BLOCKED_KEYS: ReadonlyArray<readonly [key: string, modifiers: KeyboardEventInit]> = [
  ['Delete', {}],
  ['Backspace', {}],
  ['ArrowUp', {}],
  ['ArrowDown', {}],
  ['ArrowLeft', {}],
  ['ArrowRight', {}],
  ['ArrowDown', { shiftKey: true }],
  ['z', { ctrlKey: true }],
  ['z', { metaKey: true }],
  ['z', { ctrlKey: true, shiftKey: true }],
  ['z', { metaKey: true, shiftKey: true }],
  ['d', { ctrlKey: true }],
  ['v', {}],
  ['h', {}],
  // 其余画布 / 全局快捷键同样不得生效
  ['a', { ctrlKey: true }],
  ['c', { ctrlKey: true }],
  ['v', { ctrlKey: true }],
  [' ', { code: 'Space' }],
  ['k', { ctrlKey: true }],
  ['f', { ctrlKey: true, shiftKey: true }],
]

/**
 * 弹窗打开期间在弹窗外派发全部被屏蔽的快捷键:
 * 1) 与 issue 验证方式一致,直接对 document 派发(事件目标不是任何元素);
 * 2) 再对 body 派发一遍 —— 真实浏览器里点击遮罩空白处后焦点回到页面主体,按键事件的目标就是 body,
 *    这一路不依赖任何「事件目标不是元素」的巧合,守卫一旦失效就会真的改动画布。
 */
function pressBlockedKeysOutsideDialog(): void {
  for (const target of [document, document.body]) {
    for (const [key, modifiers] of BLOCKED_KEYS) {
      fireEvent.keyDown(target, { key, ...modifiers })
    }
  }
}

async function enterBlankWorkspace() {
  const rendered = render(<App />)
  fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
  await screen.findByTestId('right-workbench')
  return rendered
}

function undoButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: '撤销' })
}
function redoButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: '重做' })
}

/** 读取与快捷键相关的全部可观察状态:文档、画布渲染、选区、撤销栈、创作工具与专注模式 */
function readWorkspaceState(container: HTMLElement) {
  return {
    doc: window.localStorage.getItem(DOC_STORAGE_KEY),
    canvasHtml: container.querySelector('[data-component="canvas-view"]')?.innerHTML,
    elementCount: container.querySelectorAll('[data-element-id]').length,
    selectedCount: container.querySelectorAll('[data-element-id][data-highlighted="true"]').length,
    selectionToolbar: screen.queryByTestId('selection-toolbar') !== null,
    undoDisabled: undoButton().disabled,
    redoDisabled: redoButton().disabled,
    panMode: screen.getByRole('button', { name: '平移模式' }).getAttribute('aria-pressed'),
    panReady: container.querySelector('.canvas-stage')?.classList.contains('is-pan-ready'),
    zenMode: container.querySelector('.app-shell')?.classList.contains('is-zen-mode'),
    commandPalette: screen.queryByTestId('command-palette') !== null,
  }
}

/** 断言弹窗打开期间的隔离契约:焦点在弹窗内、Tab 循环、弹窗所在层其余节点全部 inert */
function expectDialogIsolation(container: HTMLElement, dialogTestId: string): void {
  const dialog = screen.getByTestId(dialogTestId)
  const cancel = within(dialog).getByRole('button', { name: '取消' })
  const confirm = within(dialog).getByRole('button', {
    name: /清空所有画布|关闭画布|新建画布|确认撤回/,
  })
  const layer = dialog.closest('.confirm-backdrop')!

  expect(cancel).toHaveFocus()
  expect(layer).not.toHaveAttribute('inert')
  expect(dialog).not.toHaveAttribute('inert')
  // 弹窗的遮罩与弹窗之外的界面(侧栏、工作区、设置抽屉等)都在同一层:除弹窗外全部不可交互
  for (const sibling of Array.from(layer.parentElement!.children)) {
    if (sibling === layer) continue
    expect(sibling, `${sibling.tagName}.${sibling.className}`).toHaveAttribute('inert')
  }
  expect(container.querySelector('.app-shell')!.contains(layer)).toBe(true)
  expect(container.querySelector('aside.sidebar')).toHaveAttribute('inert')
  expect(container.querySelector('section.workspace')).toHaveAttribute('inert')

  // Tab / Shift+Tab 只在弹窗内循环
  fireEvent.keyDown(cancel, { key: 'Tab' })
  expect(confirm).toHaveFocus()
  fireEvent.keyDown(confirm, { key: 'Tab' })
  expect(cancel).toHaveFocus()
  fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true })
  expect(confirm).toHaveFocus()
  fireEvent.keyDown(confirm, { key: 'Tab', shiftKey: true })
  expect(cancel).toHaveFocus()
}

/** 断言弹窗关闭后底层恢复:不再有 inert 节点,焦点回到触发按钮 */
function expectDialogClosed(
  container: HTMLElement,
  dialogTestId: string,
  trigger: HTMLElement,
): void {
  expect(screen.queryByTestId(dialogTestId)).toBeNull()
  expect(container.querySelectorAll('[inert]')).toHaveLength(0)
  expect(trigger).toHaveFocus()
  expect(trigger.closest('[inert]')).toBeNull()
}

/** 在工作区里制造「可撤销 + 可重做」的历史并选中一个节点 */
async function seedUndoableHistoryAndSelect(container: HTMLElement): Promise<void> {
  for (const testId of ['toolbar-create-text', 'toolbar-create-rectangle', 'toolbar-create-star']) {
    fireEvent.doubleClick(screen.getByTestId(testId))
  }
  await waitFor(() => expect(undoButton().disabled).toBe(false))
  fireEvent.click(undoButton())
  await waitFor(() => expect(redoButton().disabled).toBe(false))
  expect(container.querySelectorAll('[data-element-id]')).toHaveLength(2)

  fireEvent.click(container.querySelector('[data-element-id]')!)
  expect(screen.getByTestId('selection-toolbar')).toBeTruthy()
}

describe('确认弹窗模态隔离(issue #144)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('「关闭当前画布？」打开时,对 document 派发的各快捷键均不改变画布元素与撤销栈', async () => {
    const { container } = await enterBlankWorkspace()
    await seedUndoableHistoryAndSelect(container)

    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('close-canvas-menu-item'))
    await screen.findByTestId('confirm-dialog-close-canvas')

    expectDialogIsolation(container, 'confirm-dialog-close-canvas')

    const before = readWorkspaceState(container)
    expect(before.selectedCount).toBe(1)
    expect(before.undoDisabled).toBe(false)
    expect(before.redoDisabled).toBe(false)
    expect(before.doc).not.toBeNull()

    pressBlockedKeysOutsideDialog()

    // 画布文档、渲染、选区、撤销 / 重做栈、创作工具、专注模式与命令面板全部保持不变
    expect(readWorkspaceState(container)).toEqual(before)
    expect(screen.getByTestId('confirm-dialog-close-canvas')).toBeTruthy()
    expect(screen.getByTestId('confirm-dialog-close-canvas-cancel')).toHaveFocus()
  })

  it('弹窗关闭后同样的快捷键立即恢复作用(删除、撤销、重做)', async () => {
    const { container } = await enterBlankWorkspace()
    await seedUndoableHistoryAndSelect(container)
    const moreBtn = screen.getByTestId('canvas-more-btn')

    moreBtn.focus()
    fireEvent.click(moreBtn)
    fireEvent.click(screen.getByTestId('close-canvas-menu-item'))
    await screen.findByTestId('confirm-dialog-close-canvas')

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog-close-canvas')).toBeNull())

    // 菜单项已随菜单卸载:焦点回到菜单入口「更多画布操作」按钮
    expectDialogClosed(container, 'confirm-dialog-close-canvas', moreBtn)
    // 关闭画布的动作没有执行:仍停留在工作区,元素与可撤销 / 可重做历史都在
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    expect(screen.queryByText('画成一张图')).toBeNull()
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(2)
    expect(undoButton().disabled).toBe(false)
    expect(redoButton().disabled).toBe(false)

    // 对照:没有弹窗时同样的按键恢复作用
    const countAfterDelete = (() => {
      fireEvent.keyDown(document, { key: 'Delete' })
      expect(screen.queryByTestId('selection-toolbar')).toBeNull()
      return container.querySelectorAll('[data-element-id]').length
    })()
    expect(countAfterDelete).toBe(1)
    // (此时焦点在页面主体上,真实浏览器的按键事件目标即 body)
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(countAfterDelete + 1)
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(countAfterDelete)
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(countAfterDelete + 1)
  })

  it('「新建画布？」(左侧栏)打开时隔离快捷键,Esc 关闭不执行动作并把焦点还给「新建画布」按钮', async () => {
    const { container } = await enterBlankWorkspace()
    await seedUndoableHistoryAndSelect(container)
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const newCanvasBtn = within(sidebar).getByRole('button', { name: '新建画布' })
    newCanvasBtn.focus()
    fireEvent.click(newCanvasBtn)

    await screen.findByTestId('confirm-dialog-new-canvas')
    expectDialogIsolation(container, 'confirm-dialog-new-canvas')

    const before = readWorkspaceState(container)
    pressBlockedKeysOutsideDialog()
    expect(readWorkspaceState(container)).toEqual(before)

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog-new-canvas')).toBeNull())

    // 新建画布的动作没有执行:没有回到首页,画布内容原样保留
    expectDialogClosed(container, 'confirm-dialog-new-canvas', newCanvasBtn)
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    expect(screen.queryByText('画成一张图')).toBeNull()
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(2)
  })

  it('「清空所有画布？」(左侧栏)打开时隔离快捷键,Esc 关闭不删除本地数据', async () => {
    const { container } = await enterBlankWorkspace()
    await seedUndoableHistoryAndSelect(container)
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const clearAllBtn = within(sidebar).getByRole('button', { name: '清空所有画布' })
    clearAllBtn.focus()
    fireEvent.click(clearAllBtn)

    await screen.findByTestId('confirm-dialog-clear-all')
    expectDialogIsolation(container, 'confirm-dialog-clear-all')

    const before = readWorkspaceState(container)
    const sessionsBefore = window.localStorage.getItem(CANVAS_SESSIONS_STORAGE_KEY)
    expect(sessionsBefore).not.toBeNull()
    pressBlockedKeysOutsideDialog()
    expect(readWorkspaceState(container)).toEqual(before)

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog-clear-all')).toBeNull())

    // 清空所有画布的动作没有执行:本地画布数据原样保留
    expectDialogClosed(container, 'confirm-dialog-clear-all', clearAllBtn)
    expect(window.localStorage.getItem(CANVAS_SESSIONS_STORAGE_KEY)).toBe(sessionsBefore)
    expect(window.localStorage.getItem(DOC_STORAGE_KEY)).toBe(before.doc)
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
  })

  it('工作台冷启动直接打开「清空所有画布？」时同样隔离,Esc 关闭后焦点归还', async () => {
    const { container } = render(<App />)
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const clearAllBtn = within(sidebar).getByRole('button', { name: '清空所有画布' })
    clearAllBtn.focus()
    fireEvent.click(clearAllBtn)

    const dialog = await screen.findByTestId('confirm-dialog-clear-all')
    const cancel = within(dialog).getByRole('button', { name: '取消' })
    const confirm = within(dialog).getByRole('button', { name: '清空所有画布' })
    const layer = dialog.closest('.confirm-backdrop')!

    expect(cancel).toHaveFocus()
    expect(sidebar).toHaveAttribute('inert')
    expect(layer).not.toHaveAttribute('inert')

    fireEvent.keyDown(cancel, { key: 'Tab' })
    expect(confirm).toHaveFocus()
    fireEvent.keyDown(confirm, { key: 'Tab', shiftKey: true })
    expect(cancel).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog-clear-all')).toBeNull())

    expectDialogClosed(container, 'confirm-dialog-clear-all', clearAllBtn)
    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    expect(window.localStorage.getItem(CANVAS_SESSIONS_STORAGE_KEY)).not.toBeNull()
  })

  it('从设置抽屉打开「清空所有画布？」:抽屉被压在弹窗之下,同一次 Esc 只关闭弹窗', async () => {
    const { container } = await enterBlankWorkspace()
    await seedUndoableHistoryAndSelect(container)
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    fireEvent.click(within(sidebar).getByRole('button', { name: '设置' }))
    const drawer = await screen.findByRole('dialog', { name: '设置' })
    fireEvent.click(screen.getByTestId('settings-nav-data'))
    const settingsClearBtn = within(drawer).getByRole('button', {
      name: '清空所有画布与对话记录',
    })
    settingsClearBtn.focus()
    fireEvent.click(settingsClearBtn)

    await screen.findByTestId('confirm-dialog-clear-all')
    expectDialogIsolation(container, 'confirm-dialog-clear-all')
    // 设置抽屉是确认弹窗的底层:遮罩与面板都不可交互,确认弹窗自身保持可用
    expect(document.querySelector('.settings-scrim')).toHaveAttribute('inert')
    expect(document.querySelector('.settings-drawer')).toHaveAttribute('inert')
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus()

    const before = readWorkspaceState(container)
    pressBlockedKeysOutsideDialog()
    expect(readWorkspaceState(container)).toEqual(before)

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog-clear-all')).toBeNull())

    // 只关闭最上层:设置抽屉保持打开,焦点回到抽屉里的触发按钮
    expect(screen.getByRole('dialog', { name: '设置' })).toBeTruthy()
    expectDialogClosed(container, 'confirm-dialog-clear-all', settingsClearBtn)
    expect(window.localStorage.getItem(CANVAS_SESSIONS_STORAGE_KEY)).not.toBeNull()
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
  })

  it('「确认撤回本轮操作？」打开时隔离快捷键,Esc 关闭不执行撤回并把焦点还给「撤回此轮」按钮', async () => {
    const { container } = await enterBlankWorkspace()
    const commandBar = screen.getByTestId('right-workbench')
    const input = within(commandBar).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '请绘制三步工作流' } })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))
    await waitFor(
      () => expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0),
      { timeout: 6000 },
    )

    fireEvent.click(screen.getByTestId('right-tab-audit'))
    const timeline = await screen.findByTestId('audit-timeline')
    const revertBtn = within(timeline).getAllByTestId(/^audit-revert-/)[0]!
    const agentElementCount = container.querySelectorAll('[data-element-id]').length
    revertBtn.focus()
    fireEvent.click(revertBtn)

    await screen.findByTestId('confirm-revert-episode-dialog')
    expectDialogIsolation(container, 'confirm-revert-episode-dialog')
    // 保留既有 data-testid
    const revertDialog = screen.getByTestId('confirm-revert-episode-dialog')
    expect(within(revertDialog).getByTestId('confirm-revert-episode-btn')).toBeTruthy()

    const before = readWorkspaceState(container)
    pressBlockedKeysOutsideDialog()
    expect(readWorkspaceState(container)).toEqual(before)

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('confirm-revert-episode-dialog')).toBeNull())

    // 撤回的动作没有执行:AI 创建的元素原样保留,撤回入口仍在
    expectDialogClosed(container, 'confirm-revert-episode-dialog', revertBtn)
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(agentElementCount)
    expect(screen.queryByText('已撤回')).toBeNull()
    expect(screen.queryByTestId('workbench-toast')).toBeNull()
    expect(
      within(screen.getByTestId('audit-timeline')).getAllByTestId(/^audit-revert-/),
    ).toHaveLength(1)
  })

  it('确认弹窗打开时 Ctrl+K 不再叠开命令面板;命令面板自身打开时 Ctrl+K 仍可关闭它', async () => {
    const { container } = await enterBlankWorkspace()

    // 命令面板自己也是模态弹窗:原有的「再按一次 Ctrl+K 关闭」必须保留
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(await screen.findByTestId('command-palette')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Delete' })
    expect(screen.getByTestId('command-palette')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())

    await seedUndoableHistoryAndSelect(container)
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('close-canvas-menu-item'))
    await screen.findByTestId('confirm-dialog-close-canvas')

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })

    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(screen.getByTestId('confirm-dialog-close-canvas')).toBeTruthy()
  })
})
