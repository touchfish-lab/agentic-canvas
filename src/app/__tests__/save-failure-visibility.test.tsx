/**
 * issue #159：自动保存失败可见、可恢复（App 级）。
 * 1) localStorage.setItem 抛出 QuotaExceededError 后，下一次保存顶栏显示「保存失败」与原因；
 * 2) 失败状态提供「重试」与「导出备份」，重试成功后回到「已自动保存」，数据确实写进了本地；
 * 3) 失败期间内存里的画布数据不丢、继续编辑不报错，刷新或关闭页面前出现离开确认；
 * 4) localStorage 完全不可用时应用可正常使用，并持续提示「当前不会保存」；
 * 5) Ctrl+S 的提示跟随真实保存状态。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { CANVAS_SESSIONS_STORAGE_KEY } from '../canvasSessions'

const QUOTA_FAILURE_TEXT =
  '画布保存失败：浏览器本地存储空间已满。可点顶栏「重试」，或先点「导出备份」'
const UNAVAILABLE_FAILURE_TEXT =
  '浏览器本地存储不可用，当前不会保存画布的改动，可点顶栏「导出备份」'

/** 让 localStorage 的每次写入都抛出配额错误, 返回还原函数 */
function failLocalStorageWrites(): () => void {
  // jsdom 的 Storage 实例不接受在实例上替换方法, 这里替换原型上的 setItem
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('QuotaExceededError', 'QuotaExceededError')
  })
  return () => setItem.mockRestore()
}

/** 让访问 window.localStorage 本身抛错(隐私模式 / 站点数据被拦截), 返回还原函数 */
function blockLocalStorage(): () => void {
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage')
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('Access is denied for this document.', 'SecurityError')
    },
  })
  return () => {
    if (original !== undefined) Object.defineProperty(window, 'localStorage', original)
    else delete (window as { localStorage?: unknown }).localStorage
  }
}

/** 拦截文件下载: 记录文件名与交给浏览器的文本内容 */
function stubDownloads(): { filenames: string[]; blobs: Blob[] } {
  const filenames: string[] = []
  const blobs: Blob[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    filenames.push(this.download)
  })
  vi.spyOn(URL, 'createObjectURL').mockImplementation((object: Blob | MediaSource) => {
    blobs.push(object as Blob)
    return 'blob:mock-object-url'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  return { filenames, blobs }
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取导出内容失败'))
    reader.readAsText(blob)
  })
}

/** 模拟刷新或关闭页面前的 beforeunload, 返回事件(可查看 defaultPrevented) */
function dispatchBeforeUnload(): Event {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event
}

/** 挂载应用并进入空白工作区 */
async function enterBlankWorkspace(): Promise<void> {
  render(<App autoSyncProviderSettings={false} />)
  const startBlank = await screen.findByRole('button', { name: /从空白画布开始/ })
  fireEvent.click(startBlank)
  await screen.findByTestId('right-workbench')
}

function saveStatus(): HTMLElement {
  return screen.getByTestId('save-status')
}

function canvasElementCount(): number {
  return document.querySelectorAll('[data-element-id]').length
}

/** 本地会话列表里每个画布的元素数, 用来核对改动有没有真的写进去 */
function readStoredElementCounts(): number[] {
  const stored = JSON.parse(
    window.localStorage.getItem(CANVAS_SESSIONS_STORAGE_KEY) ?? '{"sessions":[]}',
  ) as { sessions: { document: { elements: Record<string, unknown> } }[] }
  return stored.sessions.map((session) => Object.keys(session.document.elements).length)
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('保存失败可见、可恢复（issue #159）', () => {
  it('写入抛出配额错误后, 下一次保存顶栏显示「保存失败」及原因, 不再是「已自动保存」', async () => {
    await enterBlankWorkspace()
    expect(saveStatus()).toHaveAttribute('data-save-state', 'saved')
    expect(saveStatus()).toHaveTextContent('已自动保存')
    expect(screen.queryByTestId('save-retry-btn')).toBeNull()
    expect(screen.queryByTestId('save-export-backup-btn')).toBeNull()

    const restore = failLocalStorageWrites()
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))

    await waitFor(() => expect(saveStatus()).toHaveAttribute('data-save-state', 'failed'))
    expect(saveStatus()).toHaveTextContent('保存失败：浏览器本地存储空间已满')
    expect(saveStatus()).not.toHaveTextContent('已自动保存')
    // 同一次失败用全局两态轻提示报一次
    const toast = screen.getByTestId('app-global-toast')
    expect(toast).toHaveAttribute('role', 'alert')
    expect(toast).toHaveClass('is-error')
    expect(toast).toHaveTextContent(QUOTA_FAILURE_TEXT)
    // 悬停提示说明原因与办法
    expect(saveStatus().querySelector('.autosave-state')).toHaveAttribute(
      'title',
      expect.stringContaining('「重试」'),
    )

    restore()
  })

  it('失败状态提供「重试」与「导出备份」; 重试成功后回到「已自动保存」, 数据确实写入本地', async () => {
    await enterBlankWorkspace()
    const restore = failLocalStorageWrites()
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    await waitFor(() => expect(saveStatus()).toHaveAttribute('data-save-state', 'failed'))

    expect(screen.getByTestId('save-retry-btn')).toHaveTextContent('重试')
    expect(screen.getByTestId('save-export-backup-btn')).toHaveTextContent('导出备份')
    // 存不进去时, 本地没有这次改动
    expect(readStoredElementCounts()).toEqual([0])

    restore()
    fireEvent.click(screen.getByTestId('save-retry-btn'))

    await waitFor(() => expect(saveStatus()).toHaveAttribute('data-save-state', 'saved'))
    expect(saveStatus()).toHaveTextContent('已自动保存')
    expect(screen.queryByTestId('save-retry-btn')).toBeNull()
    expect(screen.queryByTestId('save-export-backup-btn')).toBeNull()
    expect(screen.getByTestId('app-global-toast')).toHaveTextContent('画布已重新保存到本机')
    expect(screen.getByTestId('app-global-toast')).not.toHaveClass('is-error')
    // 重试之后本地有了这次改动
    expect(readStoredElementCounts()).toEqual([1])
  })

  it('失败期间内存里的画布数据不丢、继续编辑不报错; 刷新或关闭页面前出现离开确认; 「导出备份」下载的是内存里的最新画布', async () => {
    const downloads = stubDownloads()
    await enterBlankWorkspace()
    // 保存正常时离开不会有确认
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    const restore = failLocalStorageWrites()
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    await waitFor(() => expect(saveStatus()).toHaveAttribute('data-save-state', 'failed'))

    // 继续编辑: 不报错, 元素仍在内存里
    expect(() => fireEvent.click(screen.getByTestId('toolbar-create-star'))).not.toThrow()
    expect(canvasElementCount()).toBe(2)
    expect(saveStatus()).toHaveTextContent('元素 2')

    // 有未写入本机的改动: 离开前确认
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    // 导出备份: 不经过本地存储, 拿到的是内存里的最新画布
    fireEvent.click(screen.getByTestId('save-export-backup-btn'))
    expect(downloads.filenames).toEqual(['未命名画布.json'])
    const backup = JSON.parse(await readBlobText(downloads.blobs[0]!)) as {
      elements: Record<string, unknown>
    }
    expect(Object.keys(backup.elements)).toHaveLength(2)

    // 写入恢复后不再需要离开确认
    restore()
    fireEvent.click(screen.getByTestId('save-retry-btn'))
    await waitFor(() => expect(saveStatus()).toHaveAttribute('data-save-state', 'saved'))
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
  })

  it('Ctrl+S 的提示跟随真实保存状态: 保存失败时不再提示「画布已自动保存」, 恢复后照旧', async () => {
    await enterBlankWorkspace()
    const restore = failLocalStorageWrites()
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    await waitFor(() => expect(saveStatus()).toHaveAttribute('data-save-state', 'failed'))

    // 保存失败: Ctrl+S 先重试, 仍然失败就如实报失败, 不说已自动保存
    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })
    expect(screen.queryByTestId('workbench-toast')).toBeNull()
    expect(screen.getByTestId('app-global-toast')).toHaveAttribute('role', 'alert')
    expect(screen.getByTestId('app-global-toast')).toHaveTextContent(QUOTA_FAILURE_TEXT)

    // 存储恢复: Ctrl+S 重试成功, 报告已重新保存, 顶栏回到已自动保存
    restore()
    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })
    await waitFor(() => expect(saveStatus()).toHaveAttribute('data-save-state', 'saved'))
    expect(screen.getByTestId('app-global-toast')).toHaveTextContent('画布已重新保存到本机')

    // 保存正常时沿用 issue #157 的约定
    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })
    expect(screen.getByTestId('workbench-toast')).toHaveTextContent('画布已自动保存')
    expect(saveStatus()).toHaveTextContent('已自动保存')
  })

  it('localStorage 完全不可用时应用可正常使用, 并持续提示「当前不会保存」', async () => {
    const unblock = blockLocalStorage()
    try {
      await enterBlankWorkspace()

      // 进入工作区时就如实提示, 不显示「已自动保存」
      expect(saveStatus()).toHaveAttribute('data-save-state', 'unavailable')
      expect(saveStatus()).toHaveTextContent('当前不会保存')
      expect(saveStatus()).not.toHaveTextContent('已自动保存')
      // 整体不可用时重试没有意义: 只留导出备份
      expect(screen.queryByTestId('save-retry-btn')).toBeNull()
      expect(screen.getByTestId('save-export-backup-btn')).toHaveTextContent('导出备份')

      // 照常编辑: 不报错, 元素在内存里, 提示一直在
      expect(() => fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))).not.toThrow()
      expect(canvasElementCount()).toBe(1)
      expect(saveStatus()).toHaveTextContent('元素 1')
      expect(saveStatus()).toHaveAttribute('data-save-state', 'unavailable')

      // Ctrl+S 不说已自动保存
      fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })
      expect(screen.queryByTestId('workbench-toast')).toBeNull()
      expect(screen.getByTestId('app-global-toast')).toHaveTextContent(UNAVAILABLE_FAILURE_TEXT)

      // 这次编辑不会保存: 离开前同样确认
      expect(dispatchBeforeUnload().defaultPrevented).toBe(true)
    } finally {
      unblock()
    }
  })
})
