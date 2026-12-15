/**
 * 画布即主界面工作台外壳（issue #191）真机 E2E 冒烟与验收用例：
 * 1) 冷启动直接进入画布，DOM 无 LandingHero；抽屉默认收起，展开/收起前后画布 <svg> 宽高不变，刷新保持记忆；
 * 2) 多画布冷启动打开最近更新的那一张；
 * 3) 侧栏完成新建、切换、重命名、删除画布与导入画布文件；
 * 4) 窄窗口（< 960px）下布局不横向溢出。
 */

import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import { SESSIONS_STORAGE_KEY } from '../helpers/workbench'

test.describe('画布即主界面与浮层抽屉外壳（#191）', () => {
  test('@F2.11 冷启动直接看到画布、抽屉开合不改变画布 SVG 尺寸且跨刷新记忆', async ({ page }) => {
    await page.goto('/')

    // 1. 首屏直接是画布工作台，不存在首页 LandingHero 节点
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(page.locator('main.landing')).toHaveCount(0)
    await expect(page.locator('.app-shell.is-landing')).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)

    const svg = page.locator('.canvas-frame svg').first()
    await expect(svg).toBeVisible()
    const settleAnimations = async () => {
      await page.evaluate(() =>
        Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
      )
    }
    await settleAnimations()
    const beforeBox = await svg.boundingBox()
    expect(beforeBox).not.toBeNull()
    expect(beforeBox!.width).toBeGreaterThan(200)
    expect(beforeBox!.height).toBeGreaterThan(150)

    // 2. 点击顶栏抽屉开关展开「对话与审计」抽屉：浮层覆盖右侧，不挤压画布 <svg> 宽高
    const toggleBtn = page.getByTestId('toggle-right-workbench-btn')
    await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false')
    await toggleBtn.click()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true')

    await settleAnimations()
    const afterOpenBox = await svg.boundingBox()
    expect(afterOpenBox).not.toBeNull()
    expect(Math.abs(afterOpenBox!.width - beforeBox!.width)).toBeLessThan(1)
    expect(Math.abs(afterOpenBox!.height - beforeBox!.height)).toBeLessThan(1)

    // 3. 刷新后抽屉保持展开
    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true')

    // 4. 收起抽屉：画布 <svg> 宽高仍不变，刷新后保持收起
    await toggleBtn.click()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
    await settleAnimations()
    const afterCloseBox = await svg.boundingBox()
    expect(afterCloseBox).not.toBeNull()
    expect(Math.abs(afterCloseBox!.width - beforeBox!.width)).toBeLessThan(1)
    expect(Math.abs(afterCloseBox!.height - beforeBox!.height)).toBeLessThan(1)

    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
  })

  test('@F2.11 多画布冷启动打开最近更新的那一张，侧栏可新建/切换/重命名/删除与导入画布', async ({
    page,
  }) => {
    const emptyDoc = createEmptyCanvasDocument()
    const payload = {
      version: 1,
      activeId: 'canvas-older',
      sessions: [
        {
          id: 'canvas-older',
          title: '早期草稿',
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_100_000,
          document: { ...emptyDoc, id: 'canvas-older', title: '早期草稿' },
          transactions: [],
        },
        {
          id: 'canvas-latest',
          title: '最新架构图',
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_900_000,
          document: { ...emptyDoc, id: 'canvas-latest', title: '最新架构图' },
          transactions: [],
        },
      ],
    }

    await page.addInitScript(
      ({ key, data }) => {
        if (window.sessionStorage.getItem('__seed_multi__') === '1') return
        window.sessionStorage.setItem('__seed_multi__', '1')
        window.localStorage.setItem(key, JSON.stringify(data))
      },
      { key: SESSIONS_STORAGE_KEY, data: payload },
    )

    await page.goto('/')
    await expect(page.getByTestId('canvas-title')).toHaveText('最新架构图')

    // 侧栏切换到旧画布
    const sidebar = page.getByRole('complementary', { name: '工作区导航' })
    await sidebar.locator('.recent-item[data-canvas-id="canvas-older"]').click()
    await expect(page.getByTestId('canvas-title')).toHaveText('早期草稿')

    // 侧栏重命名旧画布
    const olderItem = sidebar.locator('.recent-item[data-canvas-id="canvas-older"]')
    await olderItem.hover()
    await olderItem.getByTestId('recent-canvas-menu-button').click()
    await page.getByTestId('recent-canvas-rename').click()
    const renameInput = page.getByTestId('recent-canvas-rename-input')
    await renameInput.fill('方案一')
    await renameInput.press('Enter')
    await expect(page.getByTestId('canvas-title')).toHaveText('方案一')

    // 侧栏新建一张画布
    await sidebar.getByRole('button', { name: '新建画布' }).click()
    await expect(sidebar.locator('.recent-item')).toHaveCount(3)

    // 侧栏删除刚才重命名的画布
    const targetItem = sidebar.locator('.recent-item[data-canvas-id="canvas-older"]')
    await targetItem.hover()
    await targetItem.getByTestId('recent-canvas-menu-button').click()
    await page.getByTestId('recent-canvas-delete').click()
    await page.getByTestId('confirm-dialog-delete-canvas-confirm').click()
    await expect(sidebar.locator('.recent-item')).toHaveCount(2)

    // 侧栏导入 JSON 画布文件
    const importPayload = {
      ...createEmptyCanvasDocument(),
      title: '真机导入画布',
      elements: {
        'el-imported-1': {
          id: 'el-imported-1',
          type: 'text',
          position: { x: 120, y: 120 },
          size: { width: 180, height: 48 },
          text: '来自导入文件',
          style: {},
        },
      },
    }
    await page.getByTestId('sidebar-import-canvas-input').setInputFiles({
      name: 'imported.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(importPayload), 'utf-8'),
    })
    await expect(page.getByTestId('canvas-title')).toHaveText('真机导入画布')
    await expect(page.locator('.canvas-frame svg')).toContainText('来自导入文件')
  })

  test('@F2.11 窄屏导航开合保持画布位置并保留桌面折叠偏好', async ({ page }) => {
    await page.setViewportSize({ width: 840, height: 700 })
    await page.goto('/')
    const expand = page.getByRole('button', { name: '展开侧栏', exact: true })
    const collapse = page.getByRole('button', { name: '收起侧栏', exact: true })
    const stage = page.locator('.canvas-stage')
    await expect(expand).toBeVisible()
    const before = await stage.boundingBox()
    expect(before!.width).toBeGreaterThan(700)
    await expand.click()
    await expect(page.locator('.sidebar')).toHaveCSS('width', '248px')
    await expect(page.locator('.sidebar .new-canvas-btn')).toBeVisible()
    expect(await stage.boundingBox()).toEqual(before)
    await collapse.click()
    expect(await stage.boundingBox()).toEqual(before)
    await page.getByTestId('toolbar-create-rectangle').click({ trial: true })

    await page.setViewportSize({ width: 1280, height: 700 })
    await collapse.click()
    await page.setViewportSize({ width: 900, height: 700 })
    await expand.click()
    await expect(collapse).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 700 })
    await expect(expand).toBeVisible()
  })

  test('@F2.11 窄窗口（900×700）下展开与收起抽屉均无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 })
    await page.goto('/')
    await expect(page.locator('.canvas-stage')).toBeVisible()

    const checkNoOverflow = async () => {
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }))
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth)
    }

    await checkNoOverflow()

    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await checkNoOverflow()
  })
})
