import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectTextContrastAtLeast } from '../../helpers/a11y'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openThemePicker,
} from '../../helpers/workbench'

/**
 * issue #155：左侧主导航「画布 / AI 协作 / 执行历史」各有唯一落点，高亮（aria-current）如实反映
 * 用户当前所在的界面；全屏对话页与右侧标签、左侧导航、顶栏入口菜单统一叫「AI 协作」。
 *
 * 期望文案直接写在这里（不从产品源码导入常量），作为独立判据。
 */
const NAV_LABELS = { canvas: '画布', agent: 'AI 协作', history: '执行历史' } as const
type NavId = keyof typeof NAV_LABELS
const AI_COLLAB_LABEL = 'AI 协作'

function nav(page: Page, id: NavId): Locator {
  return page.getByTestId(`nav-${id}`)
}

/**
 * 读取当前高亮（aria-current="page"）的导航项，没有高亮时返回 null。
 * 同时断言主导航恰好三项、名称正确，且样式高亮类与 aria-current 完全同步（始终至多一项）。
 */
async function highlightedNav(page: Page): Promise<NavId | null> {
  const items = page.locator('.sidebar-nav .nav-item')
  await expect(items).toHaveCount(3)
  await expect(nav(page, 'canvas')).toContainText(NAV_LABELS.canvas)
  await expect(nav(page, 'agent')).toContainText(NAV_LABELS.agent)
  await expect(nav(page, 'history')).toContainText(NAV_LABELS.history)

  const states = await items.evaluateAll((nodes) =>
    nodes.map((node) => ({
      id: node.getAttribute('data-testid') ?? '',
      current: node.getAttribute('aria-current'),
      active: node.classList.contains('active'),
    })),
  )
  const current = states.filter((item) => item.current === 'page')
  expect(
    current.length,
    `aria-current="page" 的导航项应至多一个：${JSON.stringify(states)}`,
  ).toBeLessThanOrEqual(1)
  expect(states.filter((item) => item.active).map((item) => item.id)).toEqual(
    current.map((item) => item.id),
  )
  const id = current[0]?.id.replace(/^nav-/, '') as NavId | undefined
  return id && id in NAV_LABELS ? id : null
}

/** 断言目标可见且完整落在视口内（不需要滚动就能看到） */
async function expectFullyInViewport(target: Locator, label: string): Promise<void> {
  await expect(target).toBeVisible()
  const box = await target.boundingBox()
  const viewport = target.page().viewportSize()
  expect(box, `${label} 应有布局盒子`).not.toBeNull()
  expect(viewport, '用例应设定固定视口').not.toBeNull()
  expect(box!.y, `${label} 顶部应在视口内`).toBeGreaterThanOrEqual(0)
  expect(box!.x, `${label} 左侧应在视口内`).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height, `${label} 底部应在视口内`).toBeLessThanOrEqual(viewport!.height)
  expect(box!.x + box!.width, `${label} 右侧应在视口内`).toBeLessThanOrEqual(viewport!.width)
}

test.describe('左侧导航语义（issue #155）', () => {
  test('@F9.13 全新状态下点「执行历史」：不进入全屏对话页，操作日志列表直接出现在视口内并高亮「执行历史」', async ({
    page,
  }) => {
    // 全新状态直接进入画布，默认高亮「画布」
    await page.goto('/')
    expect(await highlightedNav(page)).toBe('canvas')

    await nav(page, 'history').click()

    // 落点是工作台的右侧「操作日志」标签，而不是全屏对话页
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(page.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.feed-shell')).toBeHidden()
    await expect(page.locator('.canvas-stage')).toBeVisible()

    // 全新状态没有记录：操作日志的筛选工具条与空状态说明完整落在视口内，无需滚动或切换标签
    const timeline = page.getByTestId('audit-timeline')
    await expect(timeline).toBeVisible()
    await expectFullyInViewport(timeline.locator('.audit-toolbar'), '操作日志筛选工具条')
    await expect(timeline.locator('.audit-empty')).toContainText('暂无符合条件的操作记录')
    await expectFullyInViewport(timeline.locator('.audit-empty'), '操作日志空状态说明')

    expect(await highlightedNav(page)).toBe('history')
  })

  test('@F9.13 依次点击画布 / AI 协作 / 执行历史：点哪个高亮哪个，落点内容与高亮一致', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    // 刚进入工作区，尚未操作任何面板：高亮「画布」
    expect(await highlightedNav(page)).toBe('canvas')

    // 1. 画布：落点是画布舞台，右侧面板保持同屏
    await nav(page, 'agent').click()
    expect(await highlightedNav(page)).toBe('agent')
    await nav(page, 'canvas').click()
    expect(await highlightedNav(page)).toBe('canvas')
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(page.locator('.canvas-frame svg [data-role="canvas-background"]')).toBeVisible()
    await expect(page.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')

    // 2. AI 协作：落点是右侧「AI 协作」标签，输入框获得焦点，画布仍同屏
    await nav(page, 'agent').click()
    expect(await highlightedNav(page)).toBe('agent')
    await expect(page.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('right-workbench').locator('[data-agent-input]')).toBeFocused()
    await expect(page.locator('.canvas-stage')).toBeVisible()

    // 3. 执行历史：先手工新建两个元素，让操作日志有真实记录
    await page.getByTestId('toolbar-create-rectangle').click()
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(2)

    await nav(page, 'history').click()
    expect(await highlightedNav(page)).toBe('history')
    await expect(page.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.feed-shell')).toBeHidden()

    // 操作日志列表直接出现在视口内：首条记录完整可见，条数与标签上的计数一致
    const timeline = page.getByTestId('audit-timeline')
    await expect(timeline).toBeVisible()
    const cards = timeline.locator('.audit-card')
    const cardCount = await cards.count()
    expect(cardCount, '两次手工新建至少产生两条操作记录').toBeGreaterThanOrEqual(2)
    await expect(page.getByTestId('right-tab-audit').locator('.right-tab-count')).toHaveText(
      String(cardCount),
    )
    await expect(cards.first()).toContainText('人工')
    await expectFullyInViewport(timeline.locator('.audit-toolbar'), '操作日志筛选工具条')
    await expectFullyInViewport(cards.first(), '首条操作记录')

    // 再点「画布」：高亮回到「画布」，右侧仍停在操作日志标签
    await nav(page, 'canvas').click()
    expect(await highlightedNav(page)).toBe('canvas')
    await expect(page.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')
  })

  test('@F9.13 画布与右侧三个标签同屏：在画布上操作高亮「画布」，在右侧标签内操作高亮与该面板一致', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await page.getByTestId('toolbar-create-rectangle').click()
    const shape = page.locator('.canvas-frame svg g[data-element-id]').first()
    const agentInput = page.getByTestId('right-workbench').locator('[data-agent-input]')

    // 在右侧「AI 协作」标签内输入：高亮「AI 协作」
    await nav(page, 'agent').click()
    await agentInput.fill('把画布整理一下')
    expect(await highlightedNav(page)).toBe('agent')

    // 在画布上选中节点：高亮「画布」，右侧仍停在「AI 协作」标签
    await shape.click()
    expect(await highlightedNav(page)).toBe('canvas')
    await expect(page.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')

    // 在右侧「属性与结构」标签内编辑：属性面板属于画布，高亮「画布」
    await page.getByTestId('right-tab-inspector').click()
    await expect(page.getByTestId('inspector-editor')).toBeVisible()
    expect(await highlightedNav(page)).toBe('canvas')
    const textInput = page.getByTestId('inspector-text-input')
    await textInput.fill('导航语义')
    await textInput.blur()
    await expect(shape).toContainText('导航语义')
    expect(await highlightedNav(page)).toBe('canvas')

    // 在右侧「操作日志」标签内操作：高亮「执行历史」
    await page.getByTestId('right-tab-audit').click()
    await expect(page.getByTestId('audit-timeline')).toBeVisible()
    expect(await highlightedNav(page)).toBe('history')
    await page.getByTestId('audit-filter-user').click()
    expect(await highlightedNav(page)).toBe('history')

    // 回到「AI 协作」标签内点击输入框：高亮「AI 协作」
    await page.getByTestId('right-tab-agent').click()
    await agentInput.click()
    expect(await highlightedNav(page)).toBe('agent')

    // 在画布空白处按下：高亮「画布」
    await page
      .locator('.canvas-frame svg [data-role="canvas-background"]')
      .click({ position: { x: 40, y: 40 } })
    expect(await highlightedNav(page)).toBe('canvas')

    // 收起右侧面板：画面上只有画布；重新展开：回到面板标签对应的导航项
    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
    expect(await highlightedNav(page)).toBe('canvas')
    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
    expect(await highlightedNav(page)).toBe('agent')
  })

  test('@F9.13 全屏对话页标题与入口统一为「AI 协作」且标题行有「回到画布」入口，四处文案一致', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)

    // 左侧导航与右侧标签
    await expect(nav(page, 'agent')).toContainText(AI_COLLAB_LABEL)
    await expect(page.getByTestId('right-tab-agent')).toContainText(AI_COLLAB_LABEL)

    // 顶栏「更多画布操作」里的入口
    await page.getByTestId('canvas-more-btn').click()
    const menuItem = page.getByTestId('open-feed-view-menu-item')
    await expect(menuItem.locator('strong')).toHaveText(AI_COLLAB_LABEL)

    await menuItem.click()
    const feed = page.locator('.feed-shell')
    await expect(feed).toBeVisible()

    // 页面标题是中文且与三处入口同名；旧标题与旧入口名不再出现
    const heading = feed.getByRole('heading', { level: 2 })
    await expect(heading).toHaveCount(1)
    await expect(heading).toHaveText(AI_COLLAB_LABEL)
    await expect(feed).toContainText('全屏对话视图')
    await expect(page.locator('body')).not.toContainText('Today')
    await expect(page.locator('body')).not.toContainText('专注对话视图')
    expect(await highlightedNav(page)).toBe('agent')

    // 标题行里有明确的「回到画布」入口：可见、落在视口内、字号不小于 12px、文字对比度不低于 4.5:1
    const backButton = feed.getByTestId('feed-back-to-canvas')
    await expect(feed.locator('.feed-heading')).toContainText('回到画布')
    await expect(backButton).toHaveText('回到画布')
    await expectFullyInViewport(backButton, '「回到画布」入口')
    const fontSize = await backButton.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(fontSize, '「回到画布」入口字号').toBeGreaterThanOrEqual(12)
    const lightSample = await expectTextContrastAtLeast(backButton, 4.5, {
      label: '全屏对话页「回到画布」入口',
    })

    // 切到深色主题：等按钮配色过渡结束后再测量，确认两种主题下入口文字都可读
    await openThemePicker(page)
    await page
      .getByTestId('theme-picker-popover')
      .getByRole('radio', { name: '深', exact: true })
      .click()
    await page.keyboard.press('Escape')
    await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark')
    await backButton.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    await page.waitForTimeout(250)
    const darkSample = await expectTextContrastAtLeast(backButton, 4.5, {
      label: '深色主题下「回到画布」入口',
    })
    expect(darkSample.bg, '深色主题下入口应换成深色底再测量').not.toBe(lightSample.bg)

    // 点击「回到画布」回到画布视图，高亮「画布」
    await backButton.click()
    await expect(feed).toBeHidden()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    expect(await highlightedNav(page)).toBe('canvas')
  })
})
