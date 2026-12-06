/**
 * issue #152 回归：确认弹窗与「关闭画布」菜单项的说明必须如实描述实际发生的事（真机，功能点 F9.10）。
 *
 * 锁定的用户可见行为：
 * 1. 新建画布确认弹窗写明「将新建一个空白画布，当前画布保留在左侧列表」，不再出现「会被清空」「不能撤销」；
 *    左侧栏与命令面板两个入口的文案相同；确认后回到首页，原画布连同元素与对话记录留在左侧列表，切回后完好；
 * 2. 还有其它画布时，「关闭画布」菜单项与确认弹窗点名将切换到的那一张，确认后停留在工作区并切到点名的那张；
 * 3. 只剩当前一张画布时才写「返回首页」，确认后确实回到首页。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../../helpers/workbench'

/** 对话记录按画布落盘的本地存储键前缀（与 Agent 会话持久化一致） */
const AGENT_SESSION_STORAGE_PREFIX = 'ac::agent::session::v1::'

/** 与实际不符的旧文案：新建画布确认弹窗里不得再出现 */
const INACCURATE_NEW_CANVAS_WORDS = ['会被清空', '不能撤销', '清空'] as const

const canvasElements = (page: Page) => page.locator('.canvas-frame svg g[data-element-id]')
const sidebar = (page: Page) => page.getByRole('complementary', { name: '工作区导航' })
const newCanvasDialog = (page: Page) => page.getByTestId('confirm-dialog-new-canvas')
const closeCanvasDialog = (page: Page) => page.getByTestId('confirm-dialog-close-canvas')
const closeCanvasDescription = (page: Page) =>
  page.getByTestId('close-canvas-menu-item-description')
const closeCanvasDestination = (page: Page) =>
  page.getByTestId('confirm-dialog-close-canvas-destination')
const canvasTitle = (page: Page) => page.locator('.topbar .doc-title-row h1')

/** 左侧「最近画布」列表：标识、标题、是否当前及其右侧说明（「当前」或「N 项」） */
function readRecentCanvases(
  page: Page,
): Promise<Array<{ id: string; title: string; active: boolean; meta: string }>> {
  return sidebar(page)
    .locator('.recent-item')
    .evaluateAll((items) =>
      items.map((item) => ({
        id: item.getAttribute('data-canvas-id') ?? '',
        title: item.querySelector('.recent-name')?.textContent ?? '',
        active: item.classList.contains('active'),
        meta: item.querySelector('.recent-meta')?.textContent ?? '',
      })),
    )
}

/** 当前画布的标识 */
async function activeCanvasId(page: Page): Promise<string> {
  const active = (await readRecentCanvases(page)).find((canvas) => canvas.active)
  expect(active).toBeDefined()
  return active!.id
}

/** 顶栏点击标题就地重命名当前画布 */
async function renameCurrentCanvas(page: Page, title: string): Promise<void> {
  await canvasTitle(page).click()
  const input = page.getByLabel('重命名画布')
  await expect(input).toBeVisible()
  await input.fill(title)
  await input.press('Enter')
  await expect(canvasTitle(page)).toHaveText(title)
}

/**
 * 从工作区经左侧栏新建一张画布：当前画布有内容时先过确认弹窗，随后回到首页并进入新画布的空白工作区。
 * `confirmDialog` 写明当前画布是否有内容（有内容才会弹确认）。
 */
async function createCanvasFromWorkspace(page: Page, confirmDialog: boolean): Promise<void> {
  await sidebar(page).getByRole('button', { name: '新建画布' }).click()
  if (confirmDialog) {
    await expect(newCanvasDialog(page)).toBeVisible()
    await page.getByTestId('confirm-dialog-new-canvas-confirm').click()
  } else {
    await expect(newCanvasDialog(page)).toHaveCount(0)
  }
  await page.getByRole('button', { name: '从空白画布开始' }).click()
  await expect(page.getByTestId('right-workbench')).toBeVisible()
}

/** 打开顶栏「更多画布操作」，返回「关闭画布」菜单项 */
async function openCloseCanvasMenu(page: Page): Promise<Locator> {
  await page.getByTestId('canvas-more-btn').click()
  const item = page.getByTestId('close-canvas-menu-item')
  await expect(item).toBeVisible()
  return item
}

test.describe('F9 体验巡查修复回归 · issue #152 确认弹窗文案如实描述实际去向', () => {
  test('@F9.10 新建画布确认弹窗写明当前画布会保留，不再声称会清空；确认后原画布与对话记录仍在左侧列表', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)
    // 复现步骤：给画布放一些元素并重命名
    await renameCurrentCanvas(page, '发布计划')
    const releaseId = await activeCanvasId(page)
    const agentSessionKey = `${AGENT_SESSION_STORAGE_PREFIX}${releaseId}`
    // 前置：这张画布已有按画布落盘的对话记录
    expect(
      await page.evaluate((key) => window.localStorage.getItem(key), agentSessionKey),
    ).not.toBeNull()

    // 1. 左侧栏「新建画布」：弹窗只写真正会发生的事
    await sidebar(page).getByRole('button', { name: '新建画布' }).click()
    await expect(newCanvasDialog(page)).toBeVisible()
    await expect(newCanvasDialog(page)).toContainText('将新建一个空白画布，当前画布保留在左侧列表')
    await expect(newCanvasDialog(page)).toContainText('新建后会回到首页')
    for (const word of INACCURATE_NEW_CANVAS_WORDS) {
      await expect(newCanvasDialog(page)).not.toContainText(word)
    }
    await expect(page.getByTestId('confirm-dialog-new-canvas-summary')).toHaveText(
      '将新建一个空白画布，当前画布保留在左侧列表，内容与对话记录都不会丢失。',
    )
    // 取消：停留在原画布，什么都不变
    await page.getByTestId('confirm-dialog-new-canvas-cancel').click()
    await expect(newCanvasDialog(page)).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(canvasElements(page)).toHaveCount(6)

    // 2. 命令面板「新建画布」：同一段文案
    await page.getByTestId('command-palette-btn').click()
    const palette = page.getByTestId('command-palette')
    await palette.locator('input').fill('新建画布')
    await palette.locator('input').press('Enter')
    await expect(newCanvasDialog(page)).toBeVisible()
    await expect(newCanvasDialog(page)).toContainText('将新建一个空白画布，当前画布保留在左侧列表')
    for (const word of INACCURATE_NEW_CANVAS_WORDS) {
      await expect(newCanvasDialog(page)).not.toContainText(word)
    }

    // 3. 确认：回到首页，原画布连同 6 个元素留在左侧列表，对话记录没有被清除
    await page.getByTestId('confirm-dialog-new-canvas-confirm').click()
    await expect(newCanvasDialog(page)).toHaveCount(0)
    await expect(page.getByText('画成一张图')).toBeVisible()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
    const canvases = await readRecentCanvases(page)
    expect(canvases).toHaveLength(2)
    expect(canvases.find((canvas) => canvas.id === releaseId)).toEqual({
      id: releaseId,
      title: '发布计划',
      active: false,
      meta: '6 项',
    })
    expect(canvases.filter((canvas) => canvas.active)).toHaveLength(1)
    expect(
      await page.evaluate((key) => window.localStorage.getItem(key), agentSessionKey),
    ).not.toBeNull()

    // 4. 切回原画布：内容与标题完好
    await page.locator(`.recent-item[data-canvas-id="${releaseId}"]`).click()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(canvasElements(page)).toHaveCount(6)
    await expect(canvasTitle(page)).toHaveText('发布计划')
    expect(await activeCanvasId(page)).toBe(releaseId)
  })

  test('@F9.10 关闭画布的说明与实际去向一致：有其它画布时点名将切换到的那一张并停留在工作区，最后一张才返回首页', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)
    await renameCurrentCanvas(page, '发布计划')
    const releaseId = await activeCanvasId(page)

    // 再建两张画布:列表按更新时间倒序,最后建的在最前
    // (发布计划先建并改名、原型草图其后放 1 个元素、会议纪要最后;改名后「未命名画布」被释放,新画布依次取到它)
    await createCanvasFromWorkspace(page, true)
    await page.getByTestId('toolbar-create-star').click()
    await expect(canvasElements(page)).toHaveCount(1)
    const prototypeId = await activeCanvasId(page)
    await createCanvasFromWorkspace(page, true)
    await expect(canvasElements(page)).toHaveCount(0)
    const notesId = await activeCanvasId(page)
    expect(await readRecentCanvases(page)).toEqual([
      { id: notesId, title: '未命名画布 2', active: true, meta: '当前' },
      { id: prototypeId, title: '未命名画布', active: false, meta: '1 项' },
      { id: releaseId, title: '发布计划', active: false, meta: '6 项' },
    ])

    // 1. 关闭最新的一张:说明点名剩余画布里的第一个「未命名画布」,不写「返回首页」
    let menuItem = await openCloseCanvasMenu(page)
    await expect(closeCanvasDescription(page)).toHaveText('删除当前画布并切换到「未命名画布」')
    await expect(menuItem).not.toContainText('返回首页')
    await menuItem.click()
    await expect(closeCanvasDialog(page)).toBeVisible()
    await expect(closeCanvasDialog(page)).toContainText(
      '「未命名画布 2」的画布和对话记录会删除，这个操作不能撤销。',
    )
    await expect(closeCanvasDestination(page)).toHaveText('关闭后将切换到画布「未命名画布」。')
    await page.getByTestId('confirm-dialog-close-canvas-confirm').click()
    // 实际去向与文案一致:没有回首页,当前画布就是文案点名的「未命名画布」
    await expect(closeCanvasDialog(page)).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(page.getByText('画成一张图')).toHaveCount(0)
    await expect(page.locator('.recent-item.active')).toHaveAttribute('data-canvas-id', prototypeId)
    await expect(canvasTitle(page)).toHaveText('未命名画布')
    await expect(canvasElements(page)).toHaveCount(1)

    // 2. 关闭「未命名画布」:点名的是剩下的「发布计划」,确认后切到它
    menuItem = await openCloseCanvasMenu(page)
    await expect(closeCanvasDescription(page)).toHaveText('删除当前画布并切换到「发布计划」')
    await menuItem.click()
    await expect(closeCanvasDestination(page)).toHaveText('关闭后将切换到画布「发布计划」。')
    await page.getByTestId('confirm-dialog-close-canvas-confirm').click()
    await expect(closeCanvasDialog(page)).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(page.getByText('画成一张图')).toHaveCount(0)
    await expect(page.locator('.recent-item.active')).toHaveAttribute('data-canvas-id', releaseId)
    await expect(canvasTitle(page)).toHaveText('发布计划')
    await expect(canvasElements(page)).toHaveCount(6)

    // 3. 只剩当前一张：才写「返回首页」，确认后确实回到首页
    menuItem = await openCloseCanvasMenu(page)
    await expect(closeCanvasDescription(page)).toHaveText('删除当前画布并返回首页')
    await expect(menuItem).not.toContainText('切换到')
    await menuItem.click()
    await expect(closeCanvasDestination(page)).toHaveText('关闭后将返回首页。')
    await page.getByTestId('confirm-dialog-close-canvas-confirm').click()
    await expect(closeCanvasDialog(page)).toHaveCount(0)
    await expect(page.getByText('画成一张图')).toBeVisible()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
  })
})
