/**
 * issue #161：导出成败反馈与「包含来源标记」开关。
 * 1) SVG / PNG / JSON / 故障复现包导出成功后都弹出「已导出 <文件名>」，文件名与实际下载一致；
 * 2) PNG 生成失败、画布尚未显示时弹出说明原因的失败提示，且不产生下载；
 * 3) 导出菜单的「包含来源标记」开关默认关闭、写入本地偏好并在重新打开应用后保持，
 *    关闭时导出内容不含角标、打开时含，且不改动画布上的归因显示；
 * 4) 画布未显示角标时开关打开后给出提示；JSON 说明文字不再出现内部类型名。
 *
 * jsdom 没有真实的 2D 图像上下文与图片解码：PNG 流水线按用例需要替换为成功或失败的桩。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { EXPORT_INCLUDE_BADGE_KEY } from '../exportPreference'

/** 角标分组在序列化结果里的标记 */
const BADGE_MARK = 'data-role="attribution-badge"'
const PNG_FAILURE_TEXT = '导出 PNG 失败：浏览器无法创建图像画布，可改用「导出 SVG 矢量图」'

interface DownloadRecord {
  readonly filename: string
  readonly href: string
}

type PngPipeline = 'ok' | 'no-canvas' | 'decode-fails'

/**
 * 替换浏览器侧的下载与图像能力：记录下载锚点的点击、截获导出文本，
 * 并让 PNG 流水线按参数走成功或某条失败分支。
 */
function stubExportCapabilities(png: PngPipeline): {
  downloads: DownloadRecord[]
  textBlobs: Blob[]
  /** 依次记录交给图片解码的画布图像地址（即序列化后的 SVG） */
  imageSources: string[]
} {
  const downloads: DownloadRecord[] = []
  const textBlobs: Blob[] = []
  const imageSources: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ filename: this.download, href: this.href })
  })
  vi.spyOn(URL, 'createObjectURL').mockImplementation((object: Blob | MediaSource) => {
    textBlobs.push(object as Blob)
    return 'blob:mock-object-url'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() =>
    png === 'no-canvas'
      ? null
      : ({ fillRect() {}, drawImage() {} } as unknown as CanvasRenderingContext2D),
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
    'data:image/png;base64,UEdHLU1PQ0s=',
  )

  class FakeImage {
    onload: null | (() => void) = null
    onerror: null | (() => void) = null
    private source = ''
    get src(): string {
      return this.source
    }
    set src(next: string) {
      this.source = next
      imageSources.push(next)
      queueMicrotask(() => {
        if (png === 'decode-fails') this.onerror?.()
        else this.onload?.()
      })
    }
  }
  vi.stubGlobal('Image', FakeImage)
  return { downloads, textBlobs, imageSources }
}

/** 读取导出文本的内容（jsdom 支持 FileReader） */
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取导出内容失败'))
    reader.readAsText(blob)
  })
}

/** 挂载应用并确认工作台已就绪 */
async function enterBlankWorkspace(): Promise<void> {
  render(<App autoSyncProviderSettings={false} />)
  await screen.findByTestId('workbench-shell')
}

/** 显式开启来源(issue #195 后默认关闭) */
function enableAttributionLens(): void {
  const toggle = screen.getByTestId('attribution-toggle-btn')
  if (toggle.getAttribute('aria-pressed') !== 'true') fireEvent.click(toggle)
}

function openExportMenu(): void {
  fireEvent.click(screen.getByTestId('canvas-more-btn'))
  fireEvent.click(screen.getByTestId('canvas-more-export-item'))
}

function toastText(): string {
  return screen.getByTestId('app-global-toast').textContent ?? ''
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('四种导出统一给出成败反馈（issue #161）', () => {
  it('SVG / PNG / JSON / 故障复现包导出成功后都弹出「已导出 <文件名>」，文件名与下载一致', async () => {
    const env = stubExportCapabilities('ok')
    await enterBlankWorkspace()
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))

    // 1. SVG：同步导出，提示立即出现，以普通状态播报
    openExportMenu()
    fireEvent.click(screen.getByTestId('export-svg-btn'))
    expect(toastText()).toBe('已导出 未命名画布.svg')
    expect(screen.getByTestId('app-global-toast').getAttribute('role')).toBe('status')
    expect(screen.getByTestId('app-global-toast').className).not.toContain('is-error')
    expect(env.textBlobs[0]?.type).toBe('image/svg+xml;charset=utf-8')

    // 2. PNG：异步生成，完成后才提示
    openExportMenu()
    fireEvent.click(screen.getByTestId('export-png-btn'))
    await waitFor(() => expect(toastText()).toBe('已导出 未命名画布.png'))

    // 3. JSON
    openExportMenu()
    fireEvent.click(screen.getByTestId('export-json-btn'))
    expect(toastText()).toBe('已导出 未命名画布.json')

    // 4. 故障复现包：入口在默认收起的「开发者」分组里
    openExportMenu()
    fireEvent.click(screen.getByTestId('export-developer-toggle'))
    fireEvent.click(screen.getByTestId('export-repro-btn'))
    expect(toastText()).toBe('已导出 未命名画布.repro.json')

    // 提示里的文件名就是下载锚点上的文件名，四种各导出一次
    expect(env.downloads.map((download) => download.filename)).toEqual([
      '未命名画布.svg',
      '未命名画布.png',
      '未命名画布.json',
      '未命名画布.repro.json',
    ])
  })

  it('PNG 生成失败时弹出说明原因的失败提示，且不产生下载', async () => {
    const env = stubExportCapabilities('no-canvas')
    await enterBlankWorkspace()

    openExportMenu()
    fireEvent.click(screen.getByTestId('export-png-btn'))
    await waitFor(() => expect(toastText()).toBe(PNG_FAILURE_TEXT))

    // 失败提示带警示语义与错误样式，不是成功提示
    const toast = screen.getByTestId('app-global-toast')
    expect(toast.getAttribute('role')).toBe('alert')
    expect(toast.className).toContain('is-error')
    expect(toastText()).not.toContain('已导出')
    expect(env.downloads).toEqual([])
  })

  it('画布图像解码失败同样回报原因，不会停在没有任何反馈的状态', async () => {
    const env = stubExportCapabilities('decode-fails')
    await enterBlankWorkspace()

    openExportMenu()
    fireEvent.click(screen.getByTestId('export-png-btn'))
    await waitFor(() =>
      expect(toastText()).toBe('导出 PNG 失败：浏览器无法解码画布图像，可改用「导出 SVG 矢量图」'),
    )
    expect(env.downloads).toEqual([])
  })

  it('画布尚未显示时经命令面板导出，给出失败提示而不是没有反馈', async () => {
    const env = stubExportCapabilities('ok')
    // 切入全屏对话视图：承载导出的画布尚未挂载
    render(<App autoSyncProviderSettings={false} />)
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('open-feed-view-menu-item'))
    await waitFor(() => expect(document.querySelector('.view-toggle')).not.toBeNull())
    expect(document.querySelector('.canvas-frame')).toBeNull()

    fireEvent.click(screen.getByTestId('command-palette-btn'))
    const palette = screen.getByTestId('command-palette')
    fireEvent.change(within(palette).getByLabelText('搜索命令或画布元素'), {
      target: { value: '导出 SVG' },
    })
    fireEvent.click(within(palette).getByText('导出 SVG 矢量图'))

    expect(toastText()).toBe('导出 SVG 失败：画布尚未显示，请先切回画布视图')
    expect(screen.getByTestId('app-global-toast').getAttribute('role')).toBe('alert')
    expect(env.downloads).toEqual([])
  })
})

describe('导出菜单的「包含来源标记」开关（issue #161）', () => {
  it('透镜显式开启时开关默认关闭；关闭时导出不含角标，打开后含并写入本地偏好，重新打开应用后保持', async () => {
    const env = stubExportCapabilities('ok')
    await enterBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    enableAttributionLens()
    // 前置：显式开启透镜后，元素右上角确实渲染了角标
    expect(document.querySelectorAll(`[${BADGE_MARK}]`)).toHaveLength(1)

    // 1. 首次打开：关闭，且没有写过偏好
    openExportMenu()
    const popover = screen.getByTestId('export-popover')
    const toggle = within(popover).getByTestId('export-attribution-switch')
    expect(toggle).not.toBeChecked()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(toggle.getAttribute('role')).toBe('switch')
    expect(window.localStorage.getItem(EXPORT_INCLUDE_BADGE_KEY)).toBeNull()

    // 2. 关闭状态导出 SVG：下载内容不含角标，元素本身仍在
    fireEvent.click(within(popover).getByTestId('export-svg-btn'))
    const cleanSvg = await readBlobText(env.textBlobs[0]!)
    expect(cleanSvg).not.toContain(BADGE_MARK)
    expect(cleanSvg).toContain('data-element-id=')

    // 3. 打开开关：立即生效并写入本地偏好
    openExportMenu()
    fireEvent.click(screen.getByTestId('export-attribution-switch'))
    expect(screen.getByTestId('export-attribution-switch')).toBeChecked()
    expect(window.localStorage.getItem(EXPORT_INCLUDE_BADGE_KEY)).toBe('true')
    fireEvent.click(screen.getByTestId('export-svg-btn'))
    const svgWithBadge = await readBlobText(env.textBlobs[1]!)
    expect(svgWithBadge.match(new RegExp(BADGE_MARK, 'g'))).toHaveLength(1)
    // 开关只影响导出：画布上的角标显示与缩放条「归因」按钮不随之变化
    expect(document.querySelectorAll(`[${BADGE_MARK}]`)).toHaveLength(1)
    expect(screen.getByTestId('attribution-toggle-btn').getAttribute('aria-pressed')).toBe('true')

    // 4. 重新打开应用：偏好保持为打开
    cleanup()
    await enterBlankWorkspace()
    openExportMenu()
    expect(screen.getByTestId('export-attribution-switch')).toBeChecked()

    // 5. 关回去：偏好写回关闭
    fireEvent.click(screen.getByTestId('export-attribution-switch'))
    expect(window.localStorage.getItem(EXPORT_INCLUDE_BADGE_KEY)).toBe('false')
    expect(screen.getByTestId('export-attribution-switch')).not.toBeChecked()
  })

  it('PNG 导出与 SVG 共用开关：关闭时画布图像不带角标，打开时带', async () => {
    const env = stubExportCapabilities('ok')
    await enterBlankWorkspace()

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    enableAttributionLens()

    // 关闭状态
    openExportMenu()
    fireEvent.click(screen.getByTestId('export-png-btn'))
    await waitFor(() => expect(toastText()).toBe('已导出 未命名画布.png'))
    expect(decodeURIComponent(env.imageSources[0]!)).not.toContain(BADGE_MARK)

    // 打开开关后
    openExportMenu()
    fireEvent.click(screen.getByTestId('export-attribution-switch'))
    fireEvent.click(screen.getByTestId('export-png-btn'))
    await waitFor(() => expect(env.imageSources).toHaveLength(2))
    await waitFor(() => expect(toastText()).toBe('已导出 未命名画布.png'))
    expect(
      decodeURIComponent(env.imageSources[1]!).match(new RegExp(BADGE_MARK, 'g')),
    ).toHaveLength(1)
  })

  it('画布未显示来源标记时，开关打开后提示导出结果同样不含角标', async () => {
    await enterBlankWorkspace()
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    // 顶栏关闭来源：画布上不再渲染角标
    enableAttributionLens()
    fireEvent.click(screen.getByTestId('attribution-toggle-btn'))
    expect(document.querySelector(`[${BADGE_MARK}]`)).toBeNull()

    openExportMenu()
    // 开关关闭时没有提示
    expect(screen.queryByTestId('export-attribution-hint')).toBeNull()
    fireEvent.click(screen.getByTestId('export-attribution-switch'))
    expect(screen.getByTestId('export-attribution-hint').textContent).toBe(
      '画布当前未显示来源标记，导出结果也不会包含；可在顶栏点「来源」打开',
    )

    // 画布重新显示角标后提示消失，开关保持打开
    fireEvent.click(screen.getByTestId('attribution-toggle-btn'))
    expect(screen.queryByTestId('export-attribution-hint')).toBeNull()
    expect(screen.getByTestId('export-attribution-switch')).toBeChecked()

    // 关闭开关后不出现提示
    fireEvent.click(screen.getByTestId('export-attribution-switch'))
    expect(screen.queryByTestId('export-attribution-hint')).toBeNull()
  })

  it('开关位于三个常规导出项之后、「开发者」分组之前，不计入常规导出项；JSON 说明面向用户', async () => {
    await enterBlankWorkspace()
    openExportMenu()
    const popover = screen.getByTestId('export-popover')

    // 导出工作台(#294)的预览与设置块固定在最前;其后仍是三个常规导出项、开关与开发者分组
    expect(Array.from(popover.children).map((child) => child.getAttribute('data-testid'))).toEqual([
      'export-workbench',
      'export-svg-btn',
      'export-png-btn',
      'export-json-btn',
      'export-attribution-option',
      'export-developer-group',
    ])
    expect(popover.querySelectorAll('.popover-action-item')).toHaveLength(3)
    expect(
      within(popover)
        .getByTestId('export-attribution-option')
        .querySelector('.popover-action-item'),
    ).toBeNull()
    expect(screen.queryByTestId('export-repro-btn')).toBeNull()

    expect(popover.textContent).not.toContain('CanvasDocument')
    expect(within(popover).getByTestId('export-json-btn').textContent).toContain(
      '可用于备份或再次导入',
    )
  })
})

describe('导出工作台联动（#294）', () => {
  it('空选区禁用，预览随倍率与背景更新并记住设置', async () => {
    await enterBlankWorkspace()
    openExportMenu()
    expect(screen.getByTestId('export-region-selection')).toBeDisabled()
    await waitFor(() =>
      expect(screen.getByTestId('export-preview-size')).toHaveTextContent('2400 × 1600'),
    )
    fireEvent.click(screen.getByTestId('export-scale-3'))
    fireEvent.click(screen.getByTestId('export-bg-transparent'))
    await waitFor(() =>
      expect(screen.getByTestId('export-preview-size')).toHaveTextContent('3600 × 2400'),
    )
    await waitFor(() =>
      expect(
        decodeURIComponent(screen.getByTestId('export-preview-img').getAttribute('src')!),
      ).not.toContain('canvas-background'),
    )
    cleanup()
    await enterBlankWorkspace()
    openExportMenu()
    expect(screen.getByTestId('export-bg-transparent')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('export-scale-3')).toHaveAttribute('aria-checked', 'true')
  })
  it.each(['ok', 'denied', 'timeout'])('复制 PNG 给出结果反馈 %s', async (mode) => {
    stubExportCapabilities('ok')
    const write = vi.fn(async () => {
      if (mode === 'denied') throw new Error('权限不足')
    })
    vi.stubGlobal('ClipboardItem', class {})
    vi.stubGlobal('navigator', {
      platform: navigator.platform,
      userAgent: navigator.userAgent,
      clipboard: { write },
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      if (mode !== 'timeout') callback(new Blob(['image'], { type: 'image/png' }))
    })
    await enterBlankWorkspace()
    openExportMenu()
    try {
      if (mode === 'timeout') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      fireEvent.click(screen.getByTestId('export-copy-png-btn'))
      if (mode === 'timeout') await vi.advanceTimersByTimeAsync(10001)
    } finally {
      vi.useRealTimers()
    }
    await waitFor(() =>
      expect(toastText()).toContain(
        mode === 'ok' ? '已复制 PNG' : mode === 'denied' ? '权限不足' : '生成图像时出错',
      ),
    )
    expect(write).toHaveBeenCalledTimes(mode === 'timeout' ? 0 : 1)
  })
})
