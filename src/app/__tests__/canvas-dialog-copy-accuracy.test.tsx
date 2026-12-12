/**
 * 画布确认弹窗与「关闭画布」菜单项的文案准确性(issue #152)App 级集成测试:
 * 1) 画布有内容时点「新建画布」,确认弹窗写明「将新建一个空白画布,当前画布保留在左侧列表」,
 *    不再出现「会被清空」「不能撤销」;确认后回到首页,原画布连同内容与对话记录保留,切回后完好;
 * 2) 「关闭画布」菜单项说明与实际去向一致:有其它画布时点名将切换到的那一张,
 *    只剩当前一张时才写「返回首页」;确认弹窗里的去向句与菜单项指向同一张画布;
 * 3) 确认关闭后实际停留的画布就是文案点名的那一张(三个画布、当前为第三张时切到剩余的第一个)。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { createCanvasSession, saveCanvasSessions } from '../canvasSessions'
import { agentSessionStorageKey } from '../../agent/session/storage'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
} from '../../shared/element'

/** 与实际不符的旧文案:新建画布确认弹窗里不得再出现 */
const INACCURATE_NEW_CANVAS_WORDS = ['会被清空', '不能撤销'] as const

interface SeededCanvas {
  readonly id: string
  readonly title: string
  readonly elementCount: number
}

const RELEASE: SeededCanvas = { id: 'canvas-release', title: '发布计划', elementCount: 3 }
const PROTOTYPE: SeededCanvas = { id: 'canvas-prototype', title: '原型草图', elementCount: 2 }
const NOTES: SeededCanvas = { id: 'canvas-notes', title: '会议纪要', elementCount: 1 }

/** 带若干文本元素的画布文档 */
function makeDocument(elementCount: number): CanvasDocument {
  const elements: Record<string, CanvasElement> = {}
  for (let index = 0; index < elementCount; index += 1) {
    const id = `el-seeded-${index + 1}`
    elements[id] = {
      id,
      type: 'text',
      position: { x: 80 + index * 200, y: 80 },
      size: { width: 160, height: 48 },
      text: `节点 ${index + 1}`,
      style: {},
    }
  }
  return { ...createEmptyCanvasDocument(), elements }
}

/** 预置多张画布;当前画布有元素时 App 直接进入工作区 */
function seedSessions(canvases: readonly SeededCanvas[], activeId: string): void {
  // 固定同一批会话的更新时间，避免跨毫秒创建时较晚的会话抢占指定 activeId。
  const updatedAt = Date.now()
  saveCanvasSessions({
    sessions: canvases.map((canvas) => ({
      ...createCanvasSession(canvas.title, makeDocument(canvas.elementCount)),
      id: canvas.id,
      updatedAt,
    })),
    activeId,
  })
}

async function renderWorkspace() {
  const rendered = render(<App />)
  await screen.findByTestId('workbench-shell')
  return rendered
}

function workspaceSidebar(): HTMLElement {
  return screen.getByRole('complementary', { name: '工作区导航' })
}

/** 左侧「最近画布」列表:标识、标题、是否当前及其右侧说明文字 */
function sidebarCanvases() {
  return Array.from(document.querySelectorAll<HTMLElement>('.recent-item')).map((item) => ({
    id: item.getAttribute('data-canvas-id') ?? '',
    title: item.querySelector('.recent-name')?.textContent ?? '',
    active: item.classList.contains('active'),
    meta: item.querySelector('.recent-meta')?.textContent ?? '',
  }))
}

function sidebarItem(id: string): HTMLElement {
  const item = document.querySelector<HTMLElement>(`.recent-item[data-canvas-id="${id}"]`)
  if (item === null) throw new Error(`左侧列表里没有画布 ${id}`)
  return item
}

/** 打开顶栏「更多画布操作」并返回「关闭画布」菜单项;菜单已打开时不重复点击入口 */
function openCloseCanvasMenu(): HTMLElement {
  const existing = screen.queryByTestId('close-canvas-menu-item')
  if (existing !== null) return existing
  fireEvent.click(screen.getByTestId('canvas-more-btn'))
  return screen.getByTestId('close-canvas-menu-item')
}

function closeCanvasMenuDescription(): string {
  return screen.getByTestId('close-canvas-menu-item-description').textContent ?? ''
}

function closeDialogDestination(): string {
  return screen.getByTestId('confirm-dialog-close-canvas-destination').textContent ?? ''
}

function resetStorage(): void {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
}

describe('「新建画布？」确认弹窗文案(issue #152)', () => {
  beforeEach(resetStorage)

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('画布有内容时点「新建画布」:写明将新建空白画布且当前画布保留,不再出现「会被清空」「不能撤销」', async () => {
    seedSessions([RELEASE], RELEASE.id)
    await renderWorkspace()

    fireEvent.click(within(workspaceSidebar()).getByRole('button', { name: '新建画布' }))

    const dialog = await screen.findByTestId('confirm-dialog-new-canvas')
    const text = dialog.textContent ?? ''
    for (const word of INACCURATE_NEW_CANVAS_WORDS) expect(text).not.toContain(word)
    expect(screen.getByTestId('confirm-dialog-new-canvas-summary')).toHaveTextContent(
      '将新建一个空白画布，当前画布保留在左侧列表，内容与对话记录都不会丢失。',
    )
    expect(screen.getByTestId('confirm-dialog-new-canvas-destination')).toHaveTextContent(
      '新建后直接打开新画布，可随时从左侧列表切回。',
    )
    // 弹窗仍是 #144 约定的确认弹窗:标题与「取消」「新建画布」按钮文案不变
    expect(within(dialog).getByRole('heading', { level: 2 })).toHaveTextContent('新建画布？')
    expect(within(dialog).getByRole('button', { name: '取消' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '新建画布' })).toBeTruthy()
  })

  it('确认新建后直接打开新画布:原画布连同内容与对话记录保留在左侧列表,切回后元素完好', async () => {
    // 预置一条当前画布的对话记录,用来核对「对话记录都不会丢失」与事实一致
    window.localStorage.setItem(agentSessionStorageKey(RELEASE.id), '[]')
    seedSessions([RELEASE], RELEASE.id)
    const { container } = await renderWorkspace()
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(3)

    fireEvent.click(within(workspaceSidebar()).getByRole('button', { name: '新建画布' }))
    const dialog = await screen.findByTestId('confirm-dialog-new-canvas')
    fireEvent.click(within(dialog).getByRole('button', { name: '新建画布' }))

    await waitFor(() => expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0))
    expect(screen.queryByTestId('confirm-dialog-new-canvas')).toBeNull()
    expect(screen.getByTestId('workbench-shell')).toBeTruthy()

    const canvases = sidebarCanvases()
    expect(canvases).toHaveLength(2)
    expect(canvases.find((canvas) => canvas.id === RELEASE.id)).toMatchObject({
      title: RELEASE.title,
      active: false,
      meta: '3 个元素',
    })
    expect(canvases.filter((canvas) => canvas.active)).toHaveLength(1)
    expect(window.localStorage.getItem(agentSessionStorageKey(RELEASE.id))).toBe('[]')

    fireEvent.click(sidebarItem(RELEASE.id))
    await waitFor(() => expect(container.querySelectorAll('[data-element-id]')).toHaveLength(3))
    expect(sidebarCanvases().find((canvas) => canvas.active)?.id).toBe(RELEASE.id)
  })
})

describe('「关闭画布」菜单项说明与确认弹窗去向(issue #152)', () => {
  beforeEach(resetStorage)

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('只剩当前一张画布:说明写「换上空白画布」,确认后换上空白画布并删除原画布对话记录', async () => {
    window.localStorage.setItem(agentSessionStorageKey(RELEASE.id), '[]')
    seedSessions([RELEASE], RELEASE.id)
    const { container } = await renderWorkspace()

    const menuItem = openCloseCanvasMenu()
    expect(closeCanvasMenuDescription()).toBe('删除当前画布并换上空白画布')
    expect(menuItem.textContent).not.toContain('切换到')

    fireEvent.click(menuItem)
    const dialog = await screen.findByTestId('confirm-dialog-close-canvas')
    expect(dialog.textContent).toContain('「发布计划」的画布和对话记录会删除，这个操作不能撤销。')
    expect(closeDialogDestination()).toBe('关闭后将打开一张新的空白画布。')

    fireEvent.click(within(dialog).getByRole('button', { name: '关闭画布' }))

    await waitFor(() => expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0))
    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    await waitFor(() =>
      expect(window.localStorage.getItem(agentSessionStorageKey(RELEASE.id))).toBeNull(),
    )
  })

  it('还有其它画布:说明点名将切换到的那一张,确认后停留在工作区并切到点名的那张', async () => {
    seedSessions([RELEASE, PROTOTYPE], RELEASE.id)
    const { container } = await renderWorkspace()
    // 画布会话恢复与图层渲染可能晚于 workbench-shell 出现,需等元素挂载完成再断言初始态
    await waitFor(() => expect(container.querySelectorAll('[data-element-id]')).toHaveLength(3))

    const menuItem = openCloseCanvasMenu()
    expect(closeCanvasMenuDescription()).toBe('删除当前画布并切换到「原型草图」')
    expect(menuItem.textContent).not.toContain('返回首页')

    fireEvent.click(menuItem)
    const dialog = await screen.findByTestId('confirm-dialog-close-canvas')
    expect(closeDialogDestination()).toBe('关闭后将切换到画布「原型草图」。')
    expect(dialog.textContent).not.toContain('返回首页')

    fireEvent.click(within(dialog).getByRole('button', { name: '关闭画布' }))

    // 实际去向与文案一致:没有回首页,当前画布就是文案点名的「原型草图」
    await waitFor(() =>
      expect(sidebarCanvases().map((canvas) => canvas.title)).toEqual(['原型草图']),
    )
    expect(screen.queryByText('画成一张图')).toBeNull()
    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    await waitFor(() => expect(container.querySelectorAll('[data-element-id]')).toHaveLength(2))
    expect(sidebarCanvases()[0]).toMatchObject({ id: PROTOTYPE.id, active: true, meta: '当前' })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('原型草图')
  })

  it('三个画布且当前是第三张:点名的是剩余画布里的第一个,确认后切到的也是它', async () => {
    seedSessions([RELEASE, PROTOTYPE, NOTES], NOTES.id)
    const { container } = await renderWorkspace()
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(1)

    // 先读菜单项说明再点击:点击后菜单随弹窗打开而卸载
    openCloseCanvasMenu()
    expect(closeCanvasMenuDescription()).toBe('删除当前画布并切换到「发布计划」')
    fireEvent.click(screen.getByTestId('close-canvas-menu-item'))

    const dialog = await screen.findByTestId('confirm-dialog-close-canvas')
    expect(dialog.textContent).toContain('「会议纪要」的画布和对话记录会删除，这个操作不能撤销。')
    expect(closeDialogDestination()).toBe('关闭后将切换到画布「发布计划」。')

    fireEvent.click(within(dialog).getByRole('button', { name: '关闭画布' }))

    await waitFor(() =>
      expect(sidebarCanvases().map((canvas) => canvas.title)).toEqual(['发布计划', '原型草图']),
    )
    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    await waitFor(() => expect(container.querySelectorAll('[data-element-id]')).toHaveLength(3))
    expect(sidebarCanvases()[0]).toMatchObject({ id: RELEASE.id, active: true })
  })

  it('切换到另一张画布后,菜单项说明与弹窗去向随之更新', async () => {
    seedSessions([RELEASE, PROTOTYPE], PROTOTYPE.id)
    await renderWorkspace()

    openCloseCanvasMenu()
    expect(closeCanvasMenuDescription()).toBe('删除当前画布并切换到「发布计划」')

    // 切到列表第一张「发布计划」:关闭它之后将切到「原型草图」
    fireEvent.click(sidebarItem(RELEASE.id))
    await waitFor(() => expect(sidebarCanvases()[0]?.active).toBe(true))

    openCloseCanvasMenu()
    expect(closeCanvasMenuDescription()).toBe('删除当前画布并切换到「原型草图」')
    fireEvent.click(screen.getByTestId('close-canvas-menu-item'))
    await screen.findByTestId('confirm-dialog-close-canvas')
    expect(closeDialogDestination()).toBe('关闭后将切换到画布「原型草图」。')
  })
})
