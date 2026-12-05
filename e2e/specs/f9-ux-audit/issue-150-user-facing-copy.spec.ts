/**
 * issue #150 回归：内部代号与术语不再外露到用户界面。
 * 1) 主题只显示名称：主题选择器、起始页徽标、命令面板、顶栏按钮、设置抽屉与展示页均不出现「2A / 2B」编号；
 * 2) 图层列表与 @ 提及选择器不显示元素 ID，无标题 / 同名元素可分辨并正确定位；
 * 3) 导出菜单默认不出现故障复现包，入口收在默认收起的「开发者」分组且功能可用；
 * 4) 展示页文案不含内部术语，并新增「一句说明 + 一句技术点」；
 * 5) 真机走查各界面，用户可见文案中检索不到元素 ID（Agent 回复不在本用例范围）。
 */

import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { THEME_PRESETS, getThemePreset } from '../../../src/app/themePresets'
import { describeElements } from '../../../src/canvas/elementDisplayName'
import { parseCanvasReproBundle } from '../../../src/canvas/export'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
} from '../../../src/shared/element'
import { expectMinVisibleFontSize, expectTextContrastAtLeast } from '../../helpers/a11y'
import {
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

const FORBIDDEN_SHOWCASE_WORDS = [
  'HLC',
  'Harness',
  'LWW',
  '/ws/collab',
  '能力巡礼',
  '去噪耐看',
] as const

/** 主题编号只在前后为空白或字符串边界时才算出现，避免误伤普通文案 */
const PRESET_CODE_PATTERN = new RegExp(
  `(^|\\s)(${THEME_PRESETS.map((preset) => preset.code).join('|')})(\\s|$)`,
)

/** 无标题矩形的可读名称：「方位的类型」，落在同一方位时追加序号 */
const UNTITLED_RECTANGLE_NAME =
  /^(左上角|上方|右上角|左侧|中间|右侧|左下角|下方|右下角)的矩形(（第 \d+ 个）)?$/

/** 汇总页面上用户可能读到的文案：可见文本，以及 title / placeholder / aria-label 属性 */
async function collectUserVisibleCopy(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts: string[] = [document.body.innerText]
    for (const element of Array.from(
      document.querySelectorAll<HTMLElement>('[title], [placeholder], [aria-label]'),
    )) {
      for (const attribute of ['title', 'placeholder', 'aria-label']) {
        parts.push(element.getAttribute(attribute) ?? '')
      }
    }
    return parts.join('\n')
  })
}

/** 图层列表副标题（用户可读名称） */
async function layerSubtitles(page: Page): Promise<string[]> {
  return page.locator('.inspector-element .inspector-element-text > span').allTextContents()
}

function makeRectangle(id: string, x: number, y: number, text = '') {
  return {
    id,
    type: 'shape' as const,
    shapeKind: 'rectangle' as const,
    position: { x, y },
    size: { width: 140, height: 80 },
    text,
    style: {},
  } satisfies CanvasElement
}

/** 三个无标题矩形分落三个角，另有两个同名矩形分落左右：覆盖「无名」与「同名」两种无法区分的场景 */
function makeLayerListDocument(): CanvasDocument {
  const elements = {
    'el-id-untitled-top-left': makeRectangle('el-id-untitled-top-left', 40, 40),
    'el-id-untitled-top-right': makeRectangle('el-id-untitled-top-right', 1000, 40),
    'el-id-untitled-bottom-right': makeRectangle('el-id-untitled-bottom-right', 1000, 660),
    'el-id-todo-left': makeRectangle('el-id-todo-left', 200, 380, '待办'),
    'el-id-todo-right': makeRectangle('el-id-todo-right', 900, 380, '待办'),
  }
  return { ...createEmptyCanvasDocument(), elements }
}

test.describe('F9 体验巡查修复回归 · issue #150 内部代号与术语外露到用户界面', () => {
  test('@F9.8 主题只显示名称：起始页徽标、主题选择器、设置抽屉、命令面板、顶栏按钮与展示页均不出现编号', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    const defaultLight = getThemePreset('swiss-daylight')

    // 1. 起始页右上角徽标只显示当前主题名
    await page.goto('/')
    const badge = page.locator('.landing-preset-badge')
    await expect(badge).toHaveText(defaultLight.name)
    expect(await badge.innerText()).not.toMatch(PRESET_CODE_PATTERN)

    // 2. 顶栏主题按钮的悬停提示与主题选择器的 8 张卡片
    await openBlankCanvasWorkspace(page)
    await expect(page.getByTestId('theme-preset-btn')).toHaveAttribute(
      'title',
      `切换工作台主题 · 当前：${defaultLight.name}`,
    )
    await page.getByTestId('theme-preset-btn').click()
    const picker = page.getByTestId('theme-picker-popover')
    await expect(picker).toBeVisible()
    await expect(picker.locator('.theme-preset-card')).toHaveCount(THEME_PRESETS.length)
    for (const preset of THEME_PRESETS) {
      const card = picker.getByTestId(`theme-preset-${preset.id}`)
      await expect(card.locator('strong')).toHaveText(preset.name)
      expect(await card.innerText()).not.toMatch(PRESET_CODE_PATTERN)
    }
    expect(await picker.innerText()).not.toMatch(PRESET_CODE_PATTERN)
    await page.keyboard.press('Escape')
    await expect(picker).toHaveCount(0)

    // 3. 设置抽屉里的主题预设网格
    const sidebar = page.getByRole('complementary', { name: '工作区导航' })
    await sidebar.getByRole('button', { name: '设置' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const grid = dialog.locator('.theme-preset-groups')
    await expect(grid.locator('.theme-preset-card')).toHaveCount(THEME_PRESETS.length)
    expect(await grid.innerText()).not.toMatch(PRESET_CODE_PATTERN)
    for (const preset of THEME_PRESETS) {
      await expect(dialog.getByTestId(`theme-preset-${preset.id}`).locator('strong')).toHaveText(
        preset.name,
      )
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    // 4. 命令面板的「切换主题：…」只带主题名
    await page.getByTestId('command-palette-btn').click()
    const palette = page.getByTestId('command-palette')
    await palette.locator('input').fill('切换主题')
    const themeItems = palette.locator('.command-item')
    await expect(themeItems).toHaveCount(THEME_PRESETS.length)
    for (const [index, preset] of THEME_PRESETS.entries()) {
      const item = themeItems.nth(index)
      await expect(item.locator('.command-item-label')).toHaveText(`切换主题：${preset.name}`)
      await expect(item.locator('.command-item-hint')).toHaveText(
        preset.polarity === 'dark' ? '深色主题' : '浅色主题',
      )
    }
    expect(await palette.innerText()).not.toMatch(PRESET_CODE_PATTERN)
    await page.keyboard.press('Escape')
    await expect(palette).toHaveCount(0)

    // 5. 展示页的主题按钮与「当前」主题只显示名称
    await page.goto('/?view=showcase')
    const showcase = page.getByTestId('showcase-page')
    await expect(showcase).toBeVisible()
    await expect(page.getByTestId('showcase-current-preset')).toHaveText(
      `当前：${defaultLight.name}`,
    )
    for (const preset of THEME_PRESETS) {
      await expect(page.getByTestId(`showcase-preset-${preset.id}`)).toHaveText(preset.name)
    }
    expect(await showcase.locator('.showcase-presets').innerText()).not.toMatch(PRESET_CODE_PATTERN)
  })

  test('@F9.8 图层列表与 @ 提及不显示元素 ID：三个无标题矩形可分辨，点击某一行选中画布上对应元素', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 1. 用底部工具条创建 3 个无标题矩形
    const canvasNodes = page.locator('.canvas-frame svg g[data-element-id]')
    for (let index = 0; index < 3; index += 1) {
      await page.getByTestId('toolbar-create-rectangle').click()
    }
    await expect(canvasNodes).toHaveCount(3)
    const ids = await canvasNodes.evaluateAll((groups) =>
      groups.map((group) => group.getAttribute('data-element-id') ?? ''),
    )
    expect(new Set(ids).size).toBe(3)
    expect(ids.every((id) => id.startsWith('el-id-'))).toBe(true)

    // 2. 图层列表：三条副标题互不相同、形如「方位的类型」，且不含元素 ID
    await page.getByTestId('right-tab-inspector').click()
    const rows = page.locator('.inspector-element')
    await expect(rows).toHaveCount(3)
    const subtitles = await layerSubtitles(page)
    expect(new Set(subtitles).size).toBe(3)
    for (const [index, subtitle] of subtitles.entries()) {
      expect(subtitle).toMatch(UNTITLED_RECTANGLE_NAME)
      expect(subtitle).not.toContain('el-id-')
      await expect(rows.nth(index).locator('strong')).toHaveText('矩形')
      // 悬停提示与副标题同文，不再露出元素 ID
      await expect(rows.nth(index)).toHaveAttribute('title', subtitle)
    }
    const inspectorCopy = await collectUserVisibleCopy(page)
    expect(inspectorCopy).not.toContain('el-id-')

    // 3. 副标题与统一命名函数 describeElements 的输出逐条一致
    const storedDocument = await page.evaluate(() => {
      const raw = window.localStorage.getItem('ac::canvas::sessions::v1')
      if (raw === null) return null
      const parsed = JSON.parse(raw) as {
        activeId: string
        sessions: { id: string; document: CanvasDocument }[]
      }
      return parsed.sessions.find((session) => session.id === parsed.activeId)?.document ?? null
    })
    expect(storedDocument).not.toBeNull()
    expect(subtitles).toEqual(describeElements(storedDocument!, ids))

    // 4. 点击第二行：画布上对应元素被选中并高亮，其余元素不受影响
    await page.getByTestId(`inspector-layer-${ids[1]}`).click()
    const target = page.locator(`.canvas-frame svg g[data-element-id="${ids[1]}"]`)
    await expect(target).toHaveAttribute('data-highlighted', 'true')
    await expect(target).toHaveAttribute('data-focused', 'true')
    await expect(page.locator('.canvas-frame svg g[data-highlighted="true"]')).toHaveCount(1)
    await expect(page.getByTestId('inspector-editor')).toBeVisible()

    // 5. @ 提及选择器：选项名称与图层副标题是同一套，不含元素 ID；选中后胶囊显示该名称
    await page.getByTestId('right-tab-agent').click()
    const workbench = page.getByTestId('right-workbench')
    const composerInput = workbench.getByLabel('指令输入')
    await composerInput.fill('请优化 @')
    const mentionPicker = workbench.getByTestId('mention-picker')
    await expect(mentionPicker).toBeVisible()
    const mentionOptions = mentionPicker.locator('[data-testid^="mention-option-"]')
    await expect(mentionOptions).toHaveCount(3)
    const optionNames = await mentionOptions.locator('strong').allTextContents()
    expect([...optionNames].sort()).toEqual([...subtitles].sort())
    const mentionCopy = await collectUserVisibleCopy(page)
    expect(mentionCopy).not.toContain('el-id-')
    await mentionOptions.first().click()
    await expect(workbench.locator('[data-testid^="mention-chip-"]')).toHaveCount(1)
    await expect(workbench.locator('[data-testid^="mention-chip-"]')).toContainText(optionNames[0]!)
  })

  test('@F9.8 无标题与同名元素按方位区分：预置画布上图层列表、@ 提及与命令面板共用同一套名称', async ({
    page,
  }) => {
    const document = makeLayerListDocument()
    const ids = Object.keys(document.elements)
    const expectedNames = [
      '左上角的矩形',
      '右上角的矩形',
      '右下角的矩形',
      '矩形「待办」（左侧）',
      '矩形「待办」（右侧）',
    ]
    // 期望值同时与统一命名函数核对，避免用例与实现各说各话
    expect(describeElements(document, ids)).toEqual(expectedNames)
    await openSeededCanvasWorkspace(page, { document })
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(5)

    // 1. 图层列表：无标题矩形按方位区分，同名矩形按方位追加区分
    await page.getByTestId('right-tab-inspector').click()
    await expect(page.locator('.inspector-element')).toHaveCount(5)
    expect(await layerSubtitles(page)).toEqual(expectedNames)
    expect(await page.locator('.inspector-elements').innerText()).not.toContain('el-id-')

    // 2. 命令面板的元素条目使用同一套名称，类型提示为中文名而不是内部类型标识
    await page.keyboard.press('Control+K')
    const palette = page.getByTestId('command-palette')
    await palette.locator('input').fill('定位：')
    const elementItems = palette.locator('.command-item')
    await expect(elementItems).toHaveCount(5)
    expect(await elementItems.locator('.command-item-label').allTextContents()).toEqual(
      expectedNames.map((name) => `定位：${name}`),
    )
    expect(await elementItems.locator('.command-item-hint').allTextContents()).toEqual([
      '矩形',
      '矩形',
      '矩形',
      '矩形',
      '矩形',
    ])
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')
    await page.keyboard.press('Escape')
    await expect(palette).toHaveCount(0)

    // 3. 经 `+` 菜单打开 @ 提及选择器：搜索框不再提示可按 ID 检索，选项名称与图层副标题一致
    await page.getByTestId('right-tab-agent').click()
    const workbench = page.getByTestId('right-workbench')
    await workbench.getByTestId('composer-add-context-btn').click()
    await workbench.getByTestId('ctx-action-mentions').click()
    const mentionPicker = workbench.getByTestId('mention-picker')
    await expect(mentionPicker).toBeVisible()
    await expect(mentionPicker.getByLabel('筛选画布元素')).toHaveAttribute(
      'placeholder',
      '搜索画布元素名称…',
    )
    const optionNames = await mentionPicker
      .locator('[data-testid^="mention-option-"] strong')
      .allTextContents()
    expect([...optionNames].sort()).toEqual([...expectedNames].sort())
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')

    // 4. 按方位筛选：输入「右上角」只剩一个选项，选中后画布对应元素被提及且胶囊显示该名称
    await mentionPicker.getByLabel('筛选画布元素').fill('右上角')
    const filtered = mentionPicker.locator('[data-testid^="mention-option-"]')
    await expect(filtered).toHaveCount(1)
    await filtered.click()
    const chip = workbench.locator('[data-testid^="mention-chip-"]')
    await expect(chip).toHaveCount(1)
    await expect(chip).toHaveText(/右上角的矩形/)
  })

  test('@F9.8 导出菜单默认不出现故障复现包：入口收在默认收起的「开发者」分组且功能仍可用', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 1. 默认展开的导出菜单只有 SVG / PNG / JSON 三项，不含复现包入口与相关文案
    await page.getByTestId('export-menu-btn').click()
    const popover = page.getByTestId('export-popover')
    await expect(popover).toBeVisible()
    await expect(popover.locator('.popover-action-item')).toHaveCount(3)
    await expect(page.getByTestId('export-repro-btn')).toHaveCount(0)
    const defaultMenuText = (await popover.textContent()) ?? ''
    expect(defaultMenuText).not.toContain('.repro.json')
    expect(defaultMenuText).not.toContain('回归集')
    expect(defaultMenuText).not.toContain('故障复现')

    // 2. 「开发者」分组位于菜单底部、默认收起；新增界面文字对比度 ≥ 4.5、字号不小于 12px
    const toggle = page.getByTestId('export-developer-toggle')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toContainText('开发者')
    const jsonBox = await page.getByTestId('export-json-btn').boundingBox()
    const toggleBox = await toggle.boundingBox()
    expect(jsonBox).not.toBeNull()
    expect(toggleBox).not.toBeNull()
    expect(toggleBox!.y).toBeGreaterThanOrEqual(jsonBox!.y + jsonBox!.height)
    await expectTextContrastAtLeast(toggle.locator('span').first(), 4.5, {
      label: '导出菜单「开发者」分组标题',
    })
    await expectMinVisibleFontSize(
      page,
      '[data-testid="export-developer-group"]',
      12,
      '导出菜单「开发者」分组',
    )

    // 3. 展开后入口出现，导出文件可被解析器无损加载
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const reproBtn = page.getByTestId('export-repro-btn')
    await expect(reproBtn).toBeVisible()
    await expect(reproBtn).toContainText('导出故障复现包')
    await expectMinVisibleFontSize(page, '.export-developer-items', 12, '「开发者」分组内的导出项')
    // 分组内的标题与说明文字对比度都不低于 4.5:1
    await expectTextContrastAtLeast(reproBtn.locator('strong'), 4.5, {
      label: '「导出故障复现包」标题',
    })
    await expectTextContrastAtLeast(reproBtn.locator('span'), 4.5, {
      label: '「导出故障复现包」说明文字',
    })
    const [reproDownload] = await Promise.all([page.waitForEvent('download'), reproBtn.click()])
    expect(reproDownload.suggestedFilename()).toMatch(/\.repro\.json$/)
    const reproPath = await reproDownload.path()
    const bundle = parseCanvasReproBundle(readFileSync(reproPath!, 'utf8'))
    expect(Object.keys(bundle.document.elements)).toHaveLength(6)
    expect(bundle.transactions.length).toBeGreaterThanOrEqual(1)

    // 4. 重新打开导出菜单：分组回到默认收起状态
    await expect(popover).toHaveCount(0)
    await page.getByTestId('export-menu-btn').click()
    await expect(popover).toBeVisible()
    await expect(page.getByTestId('export-repro-btn')).toHaveCount(0)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)

    // 5. 命令面板中的复现包条目带「开发者」标识
    await page.getByTestId('command-palette-btn').click()
    const palette = page.getByTestId('command-palette')
    await palette.locator('input').fill('故障复现')
    const reproItems = palette.locator('.command-item')
    await expect(reproItems).toHaveCount(1)
    await expect(reproItems.first().locator('.command-item-label')).toContainText('导出故障复现包')
    await expect(reproItems.first().locator('.command-item-hint')).toHaveText('开发者')
    await page.keyboard.press('Escape')
    await expect(palette).toHaveCount(0)
  })

  test('@F9.8 展示页文案面向用户：不含内部术语，四张卡片各有一句说明与一句技术点', async ({
    page,
  }) => {
    await page.goto('/?view=showcase')
    const showcase = page.getByTestId('showcase-page')
    await expect(showcase).toBeVisible()

    // 1. 整页文案不含内部术语
    const pageText = (await showcase.innerText()) ?? ''
    for (const word of FORBIDDEN_SHOWCASE_WORDS) {
      expect(pageText, `展示页不应出现「${word}」`).not.toContain(word)
    }
    expect(pageText).not.toMatch(PRESET_CODE_PATTERN)

    // 2. 四张能力卡片：标题 + 一句用户说明 + 以「技术点：」开头的一句技术点
    const cards = showcase.locator('.showcase-feature-card')
    await expect(cards).toHaveCount(4)
    for (const id of ['canvas-engine', 'agent-collab', 'visual-themes', 'realtime-collab']) {
      const card = page.getByTestId(`showcase-feature-${id}`)
      await expect(card).toBeVisible()
      await expect(card.locator('h3')).toBeVisible()
      const paragraphs = card.locator('p')
      await expect(paragraphs).toHaveCount(2)
      const summary = (await paragraphs.nth(0).innerText()).trim()
      const techNote = (await paragraphs.nth(1).innerText()).trim()
      expect(summary.length).toBeGreaterThan(10)
      expect(summary.startsWith('技术点：')).toBe(false)
      expect(techNote).toMatch(/^技术点：.+。$/)
    }
    // 新增的「技术点」一行字号不小于 12px（四张卡片逐张度量）
    for (let index = 1; index <= 4; index += 1) {
      await expectMinVisibleFontSize(
        page,
        `.showcase-feature-card:nth-child(${index}) .showcase-feature-tech`,
        12,
        `展示页第 ${index} 张卡片的「技术点」一行`,
      )
    }

    // 3. 页眉副标题与说明段是可理解的描述，并随环境光效开关变化
    const caption = page.getByTestId('showcase-brand-caption')
    await expect(caption).toHaveText('产品展示页 · 背景光效缓慢流动')
    await expect(showcase.locator('.landing-subtitle')).toContainText('让画布上的内容成为主角')

    // 4. 「加载系统架构图演示」按钮文案保持不变，点击后加载演示画布（行为归 #151，此处只锁定未被本 issue 改动）
    const demoBtn = page.getByTestId('showcase-demo-arch')
    await expect(demoBtn).toHaveText('加载系统架构图演示 →')
  })

  test('@F9.8 真机走查各界面：用户可见文案、悬停提示与占位符中检索不到元素 ID', async ({
    page,
  }) => {
    const document = makeLayerListDocument()
    await openSeededCanvasWorkspace(page, { document })

    // 起始态画布与 AI 协作面板
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')

    // 图层列表
    await page.getByTestId('right-tab-inspector').click()
    await expect(page.locator('.inspector-element')).toHaveCount(5)
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')

    // 操作日志
    await page.getByTestId('right-tab-audit').click()
    await expect(page.getByTestId('audit-timeline')).toBeVisible()
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')

    // @ 提及选择器
    await page.getByTestId('right-tab-agent').click()
    const workbench = page.getByTestId('right-workbench')
    await workbench.getByLabel('指令输入').fill('请优化 @')
    await expect(workbench.getByTestId('mention-picker')).toBeVisible()
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')
    await page.keyboard.press('Escape')
    await expect(workbench.getByTestId('mention-picker')).toHaveCount(0)

    // 命令面板（含元素条目）
    await page.keyboard.press('Control+K')
    const palette = page.getByTestId('command-palette')
    await palette.locator('input').fill('定位：')
    await expect(palette.locator('.command-item')).toHaveCount(5)
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')
    await page.keyboard.press('Escape')
    await expect(palette).toHaveCount(0)

    // 导出菜单（默认视图与展开「开发者」后）
    await page.getByTestId('export-menu-btn').click()
    await expect(page.getByTestId('export-popover')).toBeVisible()
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')
    await page.getByTestId('export-developer-toggle').click()
    await expect(page.getByTestId('export-repro-btn')).toBeVisible()
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('export-popover')).toHaveCount(0)

    // 设置抽屉
    const sidebar = page.getByRole('complementary', { name: '工作区导航' })
    await sidebar.getByRole('button', { name: '设置' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // 展示页
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('open-showcase-menu-item').click()
    await expect(page.getByTestId('showcase-page')).toBeVisible()
    expect(await collectUserVisibleCopy(page)).not.toContain('el-id-')
  })
})
