/**
 * issue #154 回归：左侧「最近画布」列表的日常管理能力（真机，功能点 F9.12）。
 *
 * 锁定的用户可见行为：
 * 1. 列表项悬停出现「重命名 / 复制 / 删除」菜单；删除弹确认弹窗，确认后该画布从列表消失，
 *    删的不是当前画布时其它画布不受影响，删的是当前画布时切到剩余画布里的第一个、最后一张才回首页；
 * 2. 复制得到「原名 副本」，元素与对话记录一并复制，复制后切换到副本，导出的 JSON 标题与显示一致；
 * 3. 新建命名去重（删 1 新 1 不再重名）；顶栏标题旁有编辑图标与可见提示，列表菜单也能重命名，
 *    重命名后导出 JSON 的 title 与显示一致；
 * 4. 列表按更新时间倒序并显示相对时间，操作当前画布后它即时排到最前；
 * 5. 画布很多时列表自身可滚动，当前画布始终可见。
 */

import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { CURRENT_SCHEMA_VERSION } from '../../../src/shared/element'
import { SESSIONS_STORAGE_KEY, openBlankCanvasWorkspace } from '../../helpers/workbench'

const AGENT_SESSION_PREFIX = 'ac::agent::session::v1::'

const sidebar = (page: Page) => page.getByRole('complementary', { name: '工作区导航' })
const canvasNodes = (page: Page) => page.locator('.canvas-frame svg g[data-element-id]')
const canvasTitle = (page: Page) => page.locator('.topbar .doc-title-row h1')
const recentItems = (page: Page) => page.locator('.recent-item')
const itemFor = (page: Page, canvasId: string) =>
  page.locator(`.recent-item[data-canvas-id="${canvasId}"]`)
const deleteDialog = (page: Page) => page.getByTestId('confirm-dialog-delete-canvas')

/** 列表项的可见信息：标识、标题、是否当前、右侧状态与相对更新时间 */
function readRecent(
  page: Page,
): Promise<Array<{ id: string; title: string; active: boolean; meta: string; time: string }>> {
  return sidebar(page)
    .locator('.recent-item')
    .evaluateAll((items) =>
      items.map((item) => ({
        id: item.getAttribute('data-canvas-id') ?? '',
        title: item.querySelector('.recent-name')?.textContent ?? '',
        active: item.classList.contains('active'),
        meta: item.querySelector('.recent-meta')?.textContent ?? '',
        time: item.querySelector('.recent-time')?.textContent ?? '',
      })),
    )
}

async function activeCanvasId(page: Page): Promise<string> {
  const active = (await readRecent(page)).find((item) => item.active)
  expect(active).toBeDefined()
  return active!.id
}

/** 打开某张画布的「更多」菜单：先悬停条目让按钮显形，再点开菜单 */
async function openItemMenu(page: Page, canvasId: string): Promise<Locator> {
  await itemFor(page, canvasId).hover()
  await itemFor(page, canvasId).getByTestId('recent-canvas-menu-button').click()
  const menu = page.getByTestId('recent-canvas-menu')
  await expect(menu).toBeVisible()
  return menu
}

/** 从工作区经左侧栏新建一张空白画布：当前画布有内容时先过确认弹窗 */
async function createBlankCanvas(page: Page, hasContent: boolean): Promise<void> {
  await sidebar(page).getByRole('button', { name: '新建画布' }).click()
  if (hasContent) {
    const dialog = page.getByTestId('confirm-dialog-new-canvas')
    await expect(dialog).toBeVisible()
    await page.getByTestId('confirm-dialog-new-canvas-confirm').click()
    await expect(dialog).toHaveCount(0)
  }
  await page.getByRole('button', { name: '从空白画布开始' }).click()
  await expect(page.getByTestId('right-workbench')).toBeVisible()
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

/** 导出 JSON 并解析其内容（走真实下载） */
async function exportJson(page: Page): Promise<Record<string, unknown>> {
  if (!(await page.getByTestId('export-popover').isVisible())) {
    await page.getByTestId('export-menu-btn').click()
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-json-btn').click(),
  ])
  const path = await download.path()
  expect(path, '下载应当已落盘到临时文件').not.toBeNull()
  return JSON.parse(readFileSync(path!, 'utf8')) as Record<string, unknown>
}

test.describe('F9 体验巡查修复回归 · issue #154 最近画布列表可删除 / 复制 / 重命名', () => {
  test('@F9.12 列表菜单可删除画布：删非当前画布不影响其它，删当前画布切到剩余里的第一个、最后一张回首页', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptForCanvas(page, '生成示例流程图', 6)
    await renameCurrentCanvas(page, '发布计划')
    const releaseId = await activeCanvasId(page)

    // 再建两张画布：第二张放 1 个元素，第三张为空白；当前是第三张
    await createBlankCanvas(page, true)
    const secondId = await activeCanvasId(page)
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(canvasNodes(page)).toHaveCount(1)
    await createBlankCanvas(page, true)
    const thirdId = await activeCanvasId(page)
    expect(new Set([releaseId, secondId, thirdId]).size).toBe(3)
    // 最近建的一张排在最前（按更新时间倒序）
    expect((await readRecent(page))[0]!.id).toBe(thirdId)

    // 删除「非当前画布」发布计划：确认弹窗写明其它画布不受影响，确认后仍停在当前画布
    await (await openItemMenu(page, releaseId)).getByTestId('recent-canvas-delete').click()
    await expect(deleteDialog(page)).toBeVisible()
    await expect(deleteDialog(page)).toContainText(
      '「发布计划」的画布和对话记录会删除，这个操作不能撤销。',
    )
    await expect(page.getByTestId('confirm-dialog-delete-canvas-destination')).toHaveText(
      '其它画布不受影响，仍停留在当前画布。',
    )
    await page.getByTestId('confirm-dialog-delete-canvas-confirm').click()
    await expect(deleteDialog(page)).toHaveCount(0)
    await expect(recentItems(page)).toHaveCount(2)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    expect(await activeCanvasId(page)).toBe(thirdId)
    await expect(canvasTitle(page)).toHaveText('未命名画布 2')

    // 删除当前画布：文案点名剩余里的第一个，确认后切过去
    await (await openItemMenu(page, thirdId)).getByTestId('recent-canvas-delete').click()
    await expect(page.getByTestId('confirm-dialog-delete-canvas-destination')).toHaveText(
      '删除后将切换到画布「未命名画布」。',
    )
    await page.getByTestId('confirm-dialog-delete-canvas-confirm').click()
    await expect(deleteDialog(page)).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    expect(await activeCanvasId(page)).toBe(secondId)
    await expect(canvasTitle(page)).toHaveText('未命名画布')
    await expect(canvasNodes(page)).toHaveCount(1)

    // 删除唯一一张当前画布：文案写返回首页，确认后确实回到首页
    await (await openItemMenu(page, secondId)).getByTestId('recent-canvas-delete').click()
    await expect(page.getByTestId('confirm-dialog-delete-canvas-destination')).toHaveText(
      '删除后将返回首页。',
    )
    await page.getByTestId('confirm-dialog-delete-canvas-confirm').click()
    await expect(deleteDialog(page)).toHaveCount(0)
    await expect(page.getByText('画成一张图')).toBeVisible()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
  })

  test('@F9.12 列表菜单可复制画布：得到「原名 副本」，元素与对话记录一并复制并切到副本，导出标题一致', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptForCanvas(page, '生成示例流程图', 6)
    await renameCurrentCanvas(page, '发布计划')
    const sourceId = await activeCanvasId(page)
    const sourceRecord = await page.evaluate(
      (key) => window.localStorage.getItem(key),
      `${AGENT_SESSION_PREFIX}${sourceId}`,
    )
    expect(sourceRecord, '源画布应已有按画布落盘的对话记录').not.toBeNull()

    await (await openItemMenu(page, sourceId)).getByTestId('recent-canvas-duplicate').click()

    // 副本叫「原名 副本」并切换过去
    await expect(page.getByTestId('app-global-toast')).toHaveText('已复制为「发布计划 副本」')
    await expect(canvasTitle(page)).toHaveText('发布计划 副本')
    const copyId = await activeCanvasId(page)
    expect(copyId).not.toBe(sourceId)
    // 元素一并复制
    await expect(canvasNodes(page)).toHaveCount(6)
    // 对话记录一并复制：副本名下的记录与源画布逐字节一致
    const copyRecord = await page.evaluate(
      (key) => window.localStorage.getItem(key),
      `${AGENT_SESSION_PREFIX}${copyId}`,
    )
    expect(copyRecord).toBe(sourceRecord)

    // 列表里两张画布都在，副本最近更新排在最前且为当前
    const recent = await readRecent(page)
    expect(recent.map((item) => item.title)).toEqual(['发布计划 副本', '发布计划'])
    expect(recent[0].active).toBe(true)
    expect(recent[0].meta).toBe('当前')

    // 导出 JSON 的 title 与显示一致
    expect((await exportJson(page)).title).toBe('发布计划 副本')
  })

  test('@F9.12 重命名入口可发现且写入导出；新建命名去重；列表按更新时间倒序并显示相对时间', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const firstId = await activeCanvasId(page)

    // 顶栏标题旁有编辑图标与可见提示
    const title = page.getByTestId('canvas-title')
    await expect(title).toBeVisible()
    await expect(title.locator('svg')).toHaveCount(1)
    const hint = page.getByTestId('canvas-title-edit-hint')
    await expect(hint).toHaveText('点击重命名画布')
    await expect(hint).toBeHidden()
    await page.locator('.doc-title-edit').hover()
    await expect(hint).toBeVisible()

    // 建两张画布：B 放了 1 个元素，C 为空白
    await createBlankCanvas(page, false)
    const secondId = await activeCanvasId(page)
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(canvasNodes(page)).toHaveCount(1)
    await createBlankCanvas(page, true)
    const thirdId = await activeCanvasId(page)
    expect(new Set([firstId, secondId, thirdId]).size).toBe(3)

    // 删除 B，再新建：新名称取被空出的「未命名画布 2」，列表里不存在同名画布
    await (await openItemMenu(page, secondId)).getByTestId('recent-canvas-delete').click()
    await page.getByTestId('confirm-dialog-delete-canvas-confirm').click()
    await createBlankCanvas(page, false)
    await expect(recentItems(page)).toHaveCount(3)
    const titles = (await readRecent(page)).map((item) => item.title)
    expect(new Set(titles).size).toBe(titles.length)
    expect(titles).toContain('未命名画布 2')

    // 列表菜单重命名：改名后列表与顶栏一致，导出 JSON 的 title 也一致
    await (await openItemMenu(page, firstId)).getByTestId('recent-canvas-rename').click()
    const renameInput = itemFor(page, firstId).getByTestId('recent-canvas-rename-input')
    await expect(renameInput).toHaveValue('未命名画布')
    await renameInput.fill('路线图')
    await renameInput.press('Enter')
    await expect(itemFor(page, firstId).locator('.recent-name')).toHaveText('路线图')
    await itemFor(page, firstId).getByTestId('recent-canvas-switch').click()
    await expect(canvasTitle(page)).toHaveText('路线图')
    expect((await exportJson(page)).title).toBe('路线图')

    // 每项都显示相对更新时间
    const times = (await readRecent(page)).map((item) => item.time)
    expect(times.every((time) => time.length > 0)).toBe(true)

    // 在「路线图」上新建一个元素：它成为最近更新的一张，即时排到最前
    await page.getByTestId('toolbar-create-rectangle').click()
    const sorted = await readRecent(page)
    expect(sorted[0].id).toBe(firstId)
    expect(sorted[0].active).toBe(true)
    expect(sorted[0].time).toMatch(/刚刚|\d+ 分钟前/)
    expect((await exportJson(page)).title).toBe('路线图')
  })

  test('@F9.12 画布很多时列表自身可滚动，当前画布始终滚动到可见范围', async ({ page }) => {
    const base = Date.now()
    const seeded = Array.from({ length: 20 }, (_, index) => {
      const title = `画布 ${index + 1}`
      return {
        id: `seed-${index}`,
        title,
        updatedAt: base - index * 60_000,
        transactions: [],
        document: {
          schemaVersion: CURRENT_SCHEMA_VERSION,
          id: `seed-${index}`,
          title,
          elements: {},
          createdAt: base,
          updatedAt: base,
        },
      }
    })
    // 当前项是更新时间最早的一张：列表最后一行，必须靠自动滚动才可见
    const payload = { version: 1, activeId: seeded[19]!.id, sessions: seeded }
    await page.addInitScript(
      ({ key, data }) => window.localStorage.setItem(key, JSON.stringify(data)),
      { key: SESSIONS_STORAGE_KEY, data: payload },
    )

    await openBlankCanvasWorkspace(page)
    await expect(recentItems(page)).toHaveCount(20)

    const list = page.locator('.recent-list')
    const activeItem = page.locator('.recent-item.active')
    await expect(activeItem).toHaveCount(1)
    await expect(activeItem).toHaveAttribute('data-canvas-id', seeded[19]!.id)

    // 列表自身是滚动容器（内容高于可视区），且已把当前项滚入可见范围
    const geometry = await list.evaluate((element) => ({
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      scrollTop: element.scrollTop,
    }))
    expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight)
    expect(geometry.scrollTop).toBeGreaterThan(0)

    const listBox = await list.boundingBox()
    const activeBox = await activeItem.boundingBox()
    expect(listBox).not.toBeNull()
    expect(activeBox).not.toBeNull()
    expect(activeBox!.y).toBeGreaterThanOrEqual(listBox!.y - 2)
    expect(activeBox!.y + activeBox!.height).toBeLessThanOrEqual(listBox!.y + listBox!.height + 2)
  })
})

/** 右侧 AI 协作面板发一条指令，等待画布上出现预期数量的元素 */
async function sendPromptForCanvas(page: Page, prompt: string, expected: number): Promise<void> {
  await page.getByTestId('right-tab-agent').click()
  const input = page.getByTestId('right-workbench').locator('[data-agent-input]')
  await expect(input).toBeVisible()
  await input.fill(prompt)
  await input.press('Enter')
  await expect(canvasNodes(page)).toHaveCount(expected)
}
