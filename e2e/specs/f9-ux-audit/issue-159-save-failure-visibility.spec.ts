/**
 * issue #159 回归：自动保存失败可见、可恢复。
 * 1) 本地写入失败时顶栏显示「保存失败」及原因，并提供「重试」「导出备份」；恢复后重试回到「已自动保存」，
 *    数据确实写进本地，刷新后画布还在；
 * 2) 失败期间内存里的画布不丢、可以继续编辑，「导出备份」下载的是内存里的最新画布，刷新前出现离开确认；
 * 3) Ctrl+S 的提示跟随真实保存状态；
 * 4) localStorage 完全不可用时应用照常可用，并持续提示「当前不会保存」；
 * 5) 把浏览器 localStorage 真正写满时同样显示「保存失败」，腾出空间后重试成功；
 * 6) 失败状态的文字不小于 12px，浅色与深色主题下对比度都不低于 4.5:1，窄屏下也不隐藏。
 *
 * 写入失败用两种方式制造：替换 Storage.prototype.setItem 让它抛 QuotaExceededError（可控、可恢复），
 * 以及用真实数据把 localStorage 写到配额上限（验证真实浏览器的行为）。
 */

import { readFileSync } from 'node:fs'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { DARK_THEME_PRESETS, LIGHT_THEME_PRESETS } from '../../../src/app/themePresets'
import {
  expectMinVisibleFontSize,
  expectTextContrastAtLeast,
  switchThemePreset,
} from '../../helpers/a11y'
import {
  SESSIONS_STORAGE_KEY,
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

const QUOTA_FAILURE_TEXT =
  '画布保存失败：浏览器本地存储空间已满。可点顶栏「重试」，或先点「导出备份」'
const RECOVERED_TEXT = '画布已重新保存到本机'
const UNAVAILABLE_FAILURE_TEXT =
  '浏览器本地存储不可用，当前不会保存画布的改动，可点顶栏「导出备份」'
/** 本地存储整体不可用的原因文案 */
const STORAGE_BLOCKED_REASON = 'Access is denied for this document.'

/** 进入页面前安装开关：打开后每次 setItem 都抛 QuotaExceededError，关掉后恢复；不影响进入工作区前的初始化 */
async function installWriteFailureSwitch(page: Page): Promise<void> {
  await page.addInitScript((reason) => {
    const scope = window as unknown as { e2eFailWrites?: boolean }
    scope.e2eFailWrites = false
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      if (scope.e2eFailWrites === true) throw new DOMException(reason, 'QuotaExceededError')
      return original.call(this, key, value)
    }
  }, 'QuotaExceededError')
}

async function setWritesFailing(page: Page, failing: boolean): Promise<void> {
  await page.evaluate((next) => {
    ;(window as unknown as { e2eFailWrites?: boolean }).e2eFailWrites = next
  }, failing)
}

/** 进入页面前让访问 window.localStorage 本身抛 SecurityError（隐私模式 / 站点数据被拦截） */
async function blockLocalStorage(page: Page): Promise<void> {
  await page.addInitScript((reason) => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException(reason, 'SecurityError')
      },
    })
  }, STORAGE_BLOCKED_REASON)
}

/** 进入页面前用真实数据把 localStorage 写到配额上限：从 1MB 的块开始逐级减小，直到连 1 个字符都写不进去。
 *  只在本次打开页面后的第一次导航时写；刷新不再重复写，腾出空间后的刷新应当是正常的。 */
async function fillLocalStorageToQuota(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      // 空白页（about:blank）上访问不到存储：直接跳过，等真正进入应用再写
      if (sessionStorage.getItem('e2e-quota-filled') === '1') return
      sessionStorage.setItem('e2e-quota-filled', '1')
    } catch {
      return
    }
    let written = 0
    for (const size of [1_000_000, 100_000, 10_000, 1_000, 100, 10, 1]) {
      for (let index = 0; ; index += 1) {
        try {
          localStorage.setItem(`e2e-quota-fill-${size}-${index}`, 'x'.repeat(size))
          written += size
        } catch {
          break
        }
        // 浏览器给 localStorage 的上限约 10MB；万一这个环境不设上限，写到 64MB 也停下，不无限写下去
        if (written > 64_000_000) return
      }
    }
  })
}

/** 删掉填满配额用的测试数据，腾出空间 */
async function freeLocalStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('e2e-quota-fill-')) localStorage.removeItem(key)
    }
  })
}

/** 本地会话列表里每个画布的元素数，用来核对改动有没有真的写进去 */
function readStoredElementCounts(page: Page): Promise<number[]> {
  return page.evaluate((storageKey) => {
    const raw = localStorage.getItem(storageKey)
    if (raw === null) return []
    const parsed = JSON.parse(raw) as {
      sessions: { document: { elements: Record<string, unknown> } }[]
    }
    return parsed.sessions.map((session) => Object.keys(session.document.elements).length)
  }, SESSIONS_STORAGE_KEY)
}

function canvasNodes(page: Page) {
  return page.locator('.canvas-frame svg g[data-element-id]')
}

function saveStatus(page: Page) {
  return page.getByTestId('save-status')
}

/** 点「导出备份」并读出下载到的 JSON */
async function exportBackup(
  page: Page,
): Promise<{ filename: string; elements: Record<string, unknown> }> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('save-export-backup-btn').click(),
  ])
  const path = await download.path()
  expect(path, '备份文件应当已落盘到临时文件').not.toBeNull()
  const parsed = JSON.parse(readFileSync(path!, 'utf8')) as { elements: Record<string, unknown> }
  return { filename: download.suggestedFilename(), elements: parsed.elements }
}

/** 收集页面刷新 / 关闭时弹出的对话框类型，并一律确认离开，让导航继续 */
function watchLeaveDialogs(page: Page): string[] {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type())
    void dialog.accept()
  })
  return dialogs
}

/** 把一处实测值写进 Playwright 报告的用例注解，便于评审核对具体数值 */
function annotate(testInfo: TestInfo, label: string, detail: string): void {
  testInfo.annotations.push({ type: '实测', description: `${label}：${detail}` })
}

test.describe('F9 体验巡查修复回归 · issue #159 自动保存失败可见、可恢复', () => {
  test('@F9.17 本地写入失败后顶栏显示「保存失败」及原因，提供「重试」「导出备份」；恢复后重试回到「已自动保存」，刷新后画布还在', async ({
    page,
  }) => {
    await installWriteFailureSwitch(page)
    await openBlankCanvasWorkspace(page)
    const status = saveStatus(page)
    // 保存正常：与改动前一致，没有失败入口
    await expect(status).toHaveAttribute('data-save-state', 'saved')
    await expect(status).toContainText('已自动保存')
    await expect(page.getByTestId('save-retry-btn')).toHaveCount(0)
    await expect(page.getByTestId('save-export-backup-btn')).toHaveCount(0)

    // 1. 让写入失败，再编辑画布：下一次保存即显示保存失败与原因
    await setWritesFailing(page, true)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(canvasNodes(page)).toHaveCount(1)
    await expect(status).toHaveAttribute('data-save-state', 'failed')
    await expect(status).toContainText('保存失败：浏览器本地存储空间已满')
    await expect(status).not.toContainText('已自动保存')
    await expect(page.getByTestId('save-retry-btn')).toBeVisible()
    await expect(page.getByTestId('save-export-backup-btn')).toBeVisible()
    // 同一次失败用全局两态轻提示报一次，带失败样式
    const toast = page.getByTestId('app-global-toast')
    await expect(toast).toHaveAttribute('role', 'alert')
    await expect(toast).toHaveClass(/is-error/)
    await expect(toast).toHaveText(QUOTA_FAILURE_TEXT)
    // 存储里确实没有这次改动
    expect(await readStoredElementCounts(page)).toEqual([0])

    // 2. 恢复写入后点「重试」：回到已自动保存，失败入口消失，数据写进本地
    await setWritesFailing(page, false)
    await page.getByTestId('save-retry-btn').click()
    await expect(status).toHaveAttribute('data-save-state', 'saved')
    await expect(status).toContainText('已自动保存')
    await expect(status).not.toContainText('保存失败')
    await expect(page.getByTestId('save-retry-btn')).toHaveCount(0)
    await expect(page.getByTestId('save-export-backup-btn')).toHaveCount(0)
    await expect(toast).toHaveText(RECOVERED_TEXT)
    await expect(toast).not.toHaveClass(/is-error/)
    expect(await readStoredElementCounts(page)).toEqual([1])

    // 3. 刷新后画布还在，且没有离开确认（改动已保存）
    const dialogs = watchLeaveDialogs(page)
    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(canvasNodes(page)).toHaveCount(1)
    await expect(status).toHaveAttribute('data-save-state', 'saved')
    expect(dialogs).toEqual([])
  })

  test('@F9.17 失败期间内存里的画布不丢、可继续编辑；「导出备份」下载最新画布，刷新前出现离开确认', async ({
    page,
  }) => {
    await installWriteFailureSwitch(page)
    await openBlankCanvasWorkspace(page)
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await setWritesFailing(page, true)

    // 失败后继续编辑两次：都不报错，元素都还在内存里
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(saveStatus(page)).toHaveAttribute('data-save-state', 'failed')
    await page.getByTestId('toolbar-create-star').dblclick()
    await expect(canvasNodes(page)).toHaveCount(2)
    await page.getByTestId('toolbar-create-text').dblclick()
    await expect(saveStatus(page)).toContainText('元素 3')
    expect(pageErrors).toEqual([])

    // 导出备份：不经过本地存储，下载到的是内存里的最新画布
    const backup = await exportBackup(page)
    expect(backup.filename).toBe('未命名画布.json')
    expect(Object.keys(backup.elements)).toHaveLength(3)
    // 备份文件里的元素与画布上一一对应
    const canvasIds = await canvasNodes(page).evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-element-id')),
    )
    expect(Object.keys(backup.elements).sort()).toEqual(canvasIds.sort())
    expect(await readStoredElementCounts(page)).toEqual([0])

    // 刷新前出现离开确认；确认离开后这次没保存的改动确实丢了
    const dialogs = watchLeaveDialogs(page)
    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(canvasNodes(page)).toHaveCount(0)
    expect(dialogs).toEqual(['beforeunload'])
    expect(await readStoredElementCounts(page)).toEqual([0])
    expect(pageErrors).toEqual([])
  })

  test('@F9.17 Ctrl+S 的提示跟随真实保存状态：保存失败时不再提示「画布已自动保存」', async ({
    page,
  }) => {
    await installWriteFailureSwitch(page)
    await openBlankCanvasWorkspace(page)
    await setWritesFailing(page, true)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(saveStatus(page)).toHaveAttribute('data-save-state', 'failed')

    // 保存失败：Ctrl+S 先重试，仍然失败就如实报失败，不说已自动保存
    await page.keyboard.press('Control+s')
    const toast = page.getByTestId('app-global-toast')
    await expect(toast).toHaveAttribute('role', 'alert')
    await expect(toast).toContainText('画布保存失败：浏览器本地存储空间已满')
    await expect(page.getByTestId('workbench-toast')).toHaveCount(0)
    await expect(saveStatus(page)).toHaveAttribute('data-save-state', 'failed')

    // 存储恢复：Ctrl+S 重试成功，顶栏回到已自动保存
    await setWritesFailing(page, false)
    await page.keyboard.press('Control+s')
    await expect(saveStatus(page)).toHaveAttribute('data-save-state', 'saved')
    await expect(toast).toHaveText(RECOVERED_TEXT)
    await expect(toast).not.toHaveClass(/is-error/)
    expect(await readStoredElementCounts(page)).toEqual([1])

    // 保存正常时沿用 issue #157 的约定
    await page.keyboard.press('Control+s')
    await expect(page.getByTestId('workbench-toast')).toContainText('画布已自动保存')
  })

  test('@F9.17 localStorage 完全不可用时应用照常可用，并持续提示「当前不会保存」', async ({
    page,
  }) => {
    // 这一用例要跑一轮 Agent 并刷新两次，机器繁忙时留足时间
    test.setTimeout(90_000)
    await blockLocalStorage(page)
    await openBlankCanvasWorkspace(page)
    const status = saveStatus(page)

    // 进入工作区时就如实提示，不显示「已自动保存」；整体不可用时重试没有意义，只留导出备份
    await expect(status).toHaveAttribute('data-save-state', 'unavailable')
    await expect(status).toContainText('当前不会保存')
    await expect(status).not.toContainText('已自动保存')
    await expect(page.getByTestId('save-retry-btn')).toHaveCount(0)
    await expect(page.getByTestId('save-export-backup-btn')).toBeVisible()

    // 照常手工编辑，也能照常让 AI 改动画布：提示一直在
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(canvasNodes(page)).toHaveCount(1)
    // 取消新矩形选中，避免选区 Chip 路由到针对单节点改写分支
    await page.keyboard.press('Escape')
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasNodes(page)).toHaveCount(7)
    await expect(status).toHaveAttribute('data-save-state', 'unavailable')
    await expect(status).toContainText('当前不会保存')
    await expect(status).toContainText('元素 7')

    // Ctrl+S 不说已自动保存
    await page.keyboard.press('Control+s')
    await expect(page.getByTestId('app-global-toast')).toHaveAttribute('role', 'alert')
    await expect(page.getByTestId('app-global-toast')).toHaveText(UNAVAILABLE_FAILURE_TEXT)
    await expect(page.getByTestId('workbench-toast')).toHaveCount(0)

    // 导出备份仍可用，拿到的是内存里的画布
    const backup = await exportBackup(page)
    expect(Object.keys(backup.elements)).toHaveLength(7)

    // 这次编辑确实不会保存：刷新前确认；确认离开后 7 个元素一个都没留下，应用照常打开，提示依旧
    const dialogs = watchLeaveDialogs(page)
    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    expect(dialogs).toEqual(['beforeunload'])
    await expect(canvasNodes(page)).toHaveCount(0)
    await expect(status).toHaveAttribute('data-save-state', 'unavailable')
    await expect(status).toContainText('当前不会保存')
    await expect(status).not.toContainText('元素 0')
  })

  test('@F9.17 把 localStorage 真正写满时同样显示「保存失败」，腾出空间后重试成功', async ({
    page,
  }) => {
    // 先要往 localStorage 写满约 10MB 数据，机器繁忙时留足时间
    test.setTimeout(90_000)
    await fillLocalStorageToQuota(page)
    await openBlankCanvasWorkspace(page)
    const status = saveStatus(page)

    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(canvasNodes(page)).toHaveCount(1)
    // 真实浏览器的配额错误被如实上报，原因指向空间已满
    await expect(status).toHaveAttribute('data-save-state', 'failed')
    await expect(status).toContainText('保存失败')
    await expect(status).not.toContainText('已自动保存')
    await expect(page.getByTestId('save-retry-btn')).toBeVisible()

    // 腾出空间后重试：写进本地，刷新后画布还在
    await freeLocalStorage(page)
    await page.getByTestId('save-retry-btn').click()
    await expect(status).toHaveAttribute('data-save-state', 'saved')
    await expect(status).toContainText('已自动保存')
    expect(await readStoredElementCounts(page)).toEqual([1])
    await page.reload()
    await expect(canvasNodes(page)).toHaveCount(1)
  })

  test('@F9.17 保存失败状态文字不小于 12px，浅色与深色主题下对比度不低于 4.5:1，窄屏下不隐藏', async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await installWriteFailureSwitch(page)
    await openBlankCanvasWorkspace(page)
    await setWritesFailing(page, true)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(saveStatus(page)).toHaveAttribute('data-save-state', 'failed')

    // 字号：状态文字、原因与两个入口都不小于 12px
    const sizes = await expectMinVisibleFontSize(
      page,
      '[data-testid="save-status"]',
      12,
      '保存失败状态的顶栏',
    )
    annotate(
      testInfo,
      '保存失败状态顶栏最小字号',
      `${Math.min(...sizes.map((sample) => sample.fontSize))}px（共 ${sizes.length} 处可见文字）`,
    )

    // 对比度：全部 8 套主题下，状态文字、「重试」「导出备份」都不低于 4.5:1
    const status = saveStatus(page)
    for (const preset of [...LIGHT_THEME_PRESETS, ...DARK_THEME_PRESETS]) {
      await switchThemePreset(page, preset.id)
      const label = await expectTextContrastAtLeast(status.locator('.autosave-state'), 4.5, {
        label: `${preset.id} 下顶栏「保存失败」文字`,
      })
      const retry = await expectTextContrastAtLeast(page.getByTestId('save-retry-btn'), 4.5, {
        label: `${preset.id} 下「重试」按钮`,
      })
      const backup = await expectTextContrastAtLeast(
        page.getByTestId('save-export-backup-btn'),
        4.5,
        {
          label: `${preset.id} 下「导出备份」按钮`,
        },
      )
      annotate(
        testInfo,
        `${preset.id} 对比度`,
        `状态文字 ${label.ratio.toFixed(2)}:1（前景 ${label.fg} / 背景 ${label.bg}），重试 ${retry.ratio.toFixed(2)}:1，导出备份 ${backup.ratio.toFixed(2)}:1`,
      )
    }

    // 窄屏：常规的保存状态本来会隐藏，存不进去时必须留在屏幕上，入口可点
    await page.setViewportSize({ width: 480, height: 800 })
    await expect(status).toBeVisible()
    await expect(page.getByTestId('save-retry-btn')).toBeVisible()
    await expect(page.getByTestId('save-export-backup-btn')).toBeVisible()
    const box = await status.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(480)
  })
})
