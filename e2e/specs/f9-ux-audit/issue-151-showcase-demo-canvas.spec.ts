/**
 * F9.9 · issue #151 回归：展示页「加载系统架构图演示」在画布非空时是空操作，且退出后地址栏残留 view=showcase。
 *
 * - 画布为空 / 非空时点「加载系统架构图演示」都新建并打开一张演示画布，元素数等于模板元素数；
 * - 原画布仍在左侧「最近画布」里且元素数不变；加载后全部内容完整可见，视图与点「适应」后一致，
 *   并出现一次轻提示说明已新建演示画布；
 * - 经 `?view=showcase` 进入展示页后，以任一方式离开，地址栏都不再包含 `view=showcase`，刷新停留在工作区；
 * - 「继续编辑当前画布」与点击主题按钮不改变画布内容。
 */

import { expect, test, type Page } from '@playwright/test'
import { createTemplateElements } from '../../../src/app/templates'
import { openBlankCanvasWorkspace } from '../../helpers/workbench'

/** 演示画布的名称：左侧「最近画布」与轻提示里用的都是它 */
const DEMO_TITLE = '系统架构图演示'
/** 首次进入工作区时自带的那张空白画布的名称 */
const INITIAL_TITLE = '未命名画布'
/** 「architecture」模板的元素数（演示画布的元素数必须等于它） */
const TEMPLATE_COUNT = createTemplateElements('architecture').length
/** 画布上的全部元素分组 */
const ALL_GROUPS = '.canvas-frame svg g[data-element-id]'
/** 节点元素（文本 / 图形）；连线另有命中层，不计入包围盒与命中断言 */
const NODE_GROUPS = `${ALL_GROUPS}:not(:has([data-role="connector-hit"]))`

interface Viewport {
  panX: number
  panY: number
  scale: number
}

/** 进入空白画布工作区并新建指定数量的矩形 */
async function openWorkspaceWithRectangles(page: Page, count: number): Promise<void> {
  await openBlankCanvasWorkspace(page)
  for (let index = 0; index < count; index += 1) {
    await page.getByTestId('toolbar-create-rectangle').click()
  }
  await expect(page.locator(ALL_GROUPS)).toHaveCount(count)
}

/** 左侧「最近画布」列表：画布名称 → 右侧说明（当前画布是「当前」，其余是「N 项」） */
async function readRecentList(page: Page): Promise<Map<string, string>> {
  // 页面内只返回可序列化的数组，Map 在测试侧组装
  const entries = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.recent-item')).map(
      (item): [string, string] => [
        item.querySelector('.recent-name')?.textContent?.trim() ?? '',
        item.querySelector('.recent-meta')?.textContent?.trim() ?? '',
      ],
    ),
  )
  return new Map(entries)
}

/** 等画板的平移 / 缩放过渡与进场动画完全停止：包围盒连续 0.4 秒不变 */
async function expectCanvasSettled(page: Page): Promise<void> {
  let previous: string | null = null
  let stableCount = 0
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const current = await page.locator('.canvas-frame').boundingBox()
    const key =
      current === null ? 'none' : `${current.x},${current.y},${current.width},${current.height}`
    stableCount = key === previous ? stableCount + 1 : 0
    if (stableCount >= 8) return
    previous = key
    await page.waitForTimeout(50)
  }
  throw new Error('画板包围盒在 6 秒内未稳定')
}

/** 画板当前的视图状态（平移量与缩放），取自计算样式里的 transform 矩阵 */
async function readViewport(page: Page): Promise<Viewport> {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLElement>('.canvas-frame')!
    const transform = getComputedStyle(frame).transform
    if (transform === 'none') return { panX: 0, panY: 0, scale: 1 }
    // matrix(a, 0, 0, d, e, f): a 为缩放, e / f 为平移量
    const values = transform.slice('matrix('.length, -1).split(',').map(Number)
    return { panX: values[4]!, panY: values[5]!, scale: values[0]! }
  })
}

function expectSameViewport(actual: Viewport, expected: Viewport, label: string): void {
  expect(Math.abs(actual.scale - expected.scale), `${label}：缩放`).toBeLessThan(1e-6)
  expect(Math.abs(actual.panX - expected.panX), `${label}：水平平移`).toBeLessThan(0.5)
  expect(Math.abs(actual.panY - expected.panY), `${label}：垂直平移`).toBeLessThan(0.5)
}

/**
 * 全部节点元素完整落在画布可视区域内（舞台扣除顶部视口工具条与底部工具岛的占位），
 * 并且真实可见：在包围盒中心做命中测试，命中的元素落在节点自身内。
 */
async function expectAllNodesFullyVisible(page: Page): Promise<void> {
  const results = await page.evaluate((selector) => {
    const stage = document.querySelector<HTMLElement>('.canvas-stage')!
    const stageRect = stage.getBoundingClientRect()
    const style = getComputedStyle(stage)
    const top = stageRect.top + Number.parseFloat(style.paddingTop)
    const bottom = stageRect.bottom - Number.parseFloat(style.paddingBottom)
    return Array.from(document.querySelectorAll<SVGGElement>(selector)).map((group) => {
      const rect = group.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return {
        id: group.getAttribute('data-element-id') ?? '',
        inside:
          rect.left >= stageRect.left - 1 &&
          rect.right <= stageRect.right + 1 &&
          rect.top >= top - 1 &&
          rect.bottom <= bottom + 1,
        hitSelf: hit !== null && group.contains(hit),
      }
    })
  }, NODE_GROUPS)
  expect(results.length).toBeGreaterThan(0)
  for (const node of results) {
    expect(node.inside, `节点 ${node.id} 应完整落在画布可视区域内`).toBe(true)
    expect(node.hitSelf, `节点 ${node.id} 应真实可见（命中测试落在自身内）`).toBe(true)
  }
}

/** 地址栏里不再有打开展示页用的 `view` 参数 */
function expectNoShowcaseViewParam(page: Page, label: string): void {
  const url = new URL(page.url())
  expect(url.searchParams.has('view'), `${label}：地址栏不应再包含展示页参数`).toBe(false)
  expect(url.pathname, `${label}：路径不变`).toBe('/')
}

test.describe('F9.9 展示页演示画布与地址栏（issue #151）', () => {
  test('@F9.9 画布非空时点「加载系统架构图演示」：新建并打开演示画布，原画布仍在列表且元素数不变', async ({
    page,
  }) => {
    const originalCount = 3
    await openWorkspaceWithRectangles(page, originalCount)

    // 1. 经顶栏菜单打开展示页：画布非空，按钮文案说明会回到当前画布
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('open-showcase-menu-item').click()
    const showcase = page.getByTestId('showcase-page')
    await expect(showcase).toBeVisible()
    await expect(page.getByTestId('showcase-start-blank')).toHaveText('继续编辑当前画布')

    // 2. 加载演示：回到工作区，出现一次轻提示说明已新建演示画布
    await page.getByTestId('showcase-demo-arch').click()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(showcase).toHaveCount(0)
    const toast = page.getByTestId('app-global-toast')
    await expect(toast).toHaveCount(1)
    await expect(toast).toHaveText(`已新建演示画布「${DEMO_TITLE}」，原画布保持不变`)

    // 3. 新画布被打开：元素数等于模板元素数
    await expect(page.locator(ALL_GROUPS)).toHaveCount(TEMPLATE_COUNT)
    expectNoShowcaseViewParam(page, '加载演示后')

    // 4. 左侧「最近画布」：原画布仍在且元素数不变，演示画布是当前画布
    expect(await readRecentList(page)).toEqual(
      new Map([
        [INITIAL_TITLE, `${originalCount} 项`],
        [DEMO_TITLE, '当前'],
      ]),
    )

    // 5. 视图已适应到内容：全部节点完整可见，且与点「适应」后的视图一致
    await expectCanvasSettled(page)
    await expectAllNodesFullyVisible(page)
    const afterLoad = await readViewport(page)
    await page.getByTestId('zoom-fit-btn').click()
    await expectCanvasSettled(page)
    expectSameViewport(await readViewport(page), afterLoad, '加载后的视图应已是「适应」的结果')
    // 轻提示自动消失，没有再次出现
    await expect(toast).toHaveCount(0, { timeout: 6000 })

    // 6. 切回原画布：元素数不变
    await page.locator('.recent-item', { hasText: INITIAL_TITLE }).click()
    await expect(page.locator(ALL_GROUPS)).toHaveCount(originalCount)
  })

  test('@F9.9 画布为空时经地址栏进入展示页再加载演示：同样新建演示画布，地址栏不再残留 view=showcase，刷新停留在工作区', async ({
    page,
  }) => {
    const expectedRecentList = new Map([
      [INITIAL_TITLE, '0 项'],
      [DEMO_TITLE, '当前'],
    ])
    await page.goto('/?view=showcase')
    await expect(page.getByTestId('showcase-page')).toBeVisible()
    await expect(page.getByTestId('showcase-start-blank')).toHaveText('立即进入工作台')

    // 加载演示：新建并打开演示画布
    await page.getByTestId('showcase-demo-arch').click()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(page.getByTestId('showcase-page')).toHaveCount(0)
    await expect(page.getByTestId('app-global-toast')).toHaveCount(1)
    await expect(page.locator(ALL_GROUPS)).toHaveCount(TEMPLATE_COUNT)
    expect(await readRecentList(page)).toEqual(expectedRecentList)

    // 地址栏与实际页面一致
    expectNoShowcaseViewParam(page, '加载演示后')

    // 刷新：停留在工作区里的演示画布，不再回到展示页
    await page.reload()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(page.getByTestId('showcase-page')).toHaveCount(0)
    await expect(page.locator(ALL_GROUPS)).toHaveCount(TEMPLATE_COUNT)
    expect(await readRecentList(page)).toEqual(expectedRecentList)
  })

  test('@F9.9 离开展示页的每条路径都清掉地址栏里的 view=showcase，刷新停留在工作区；继续编辑与点主题不改变画布内容', async ({
    page,
  }) => {
    const originalCount = 2
    await openWorkspaceWithRectangles(page, originalCount)

    const exits = [
      { name: '页眉「返回当前画布」', testId: 'showcase-enter-workspace' },
      { name: '「继续编辑当前画布」', testId: 'showcase-start-blank' },
      { name: '主题预览卡', testId: 'showcase-preset-obsidian-focus' },
    ]
    for (const exit of exits) {
      // 经地址栏进入展示页，并带上一个与展示页无关的参数（离开后它应被保留）
      await page.goto('/?view=showcase&trace=1')
      await expect(page.getByTestId('showcase-page')).toBeVisible()

      await page.getByTestId(exit.testId).click()
      await expect(page.getByTestId('right-workbench')).toBeVisible()
      await expect(page.getByTestId('showcase-page')).toHaveCount(0)

      // 地址栏：展示页参数已去掉，其余参数与路径保持不变
      expectNoShowcaseViewParam(page, exit.name)
      expect(new URL(page.url()).search, `${exit.name}：其余参数应保留`).toBe('?trace=1')

      // 画布内容不变，也没有新建画布
      await expect(page.locator(ALL_GROUPS)).toHaveCount(originalCount)
      expect(await readRecentList(page)).toEqual(new Map([[INITIAL_TITLE, '当前']]))
      await expect(page.getByTestId('app-global-toast')).toHaveCount(0)

      // 刷新：停留在工作区，不再回到展示页
      await page.reload()
      await expect(page.getByTestId('right-workbench')).toBeVisible()
      await expect(page.getByTestId('showcase-page')).toHaveCount(0)
      await expect(page.locator(ALL_GROUPS)).toHaveCount(originalCount)
      expect(new URL(page.url()).search).toBe('?trace=1')
    }

    // 点主题预览卡离开时，进入工作台用的是所选主题
    await expect(page.locator('.app-shell')).toHaveAttribute('data-preset', 'obsidian-focus')
  })
})
