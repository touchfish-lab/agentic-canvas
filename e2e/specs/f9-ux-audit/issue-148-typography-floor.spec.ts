import { expect, test, type Page } from '@playwright/test'
import { THEME_PRESETS, type ThemePresetId } from '../../../src/app/themePresets'
import { contrastRatio, parseColor } from '../../../src/canvas/interactions/placeholderColor'
import { collectVisibleTextFontSizes, switchThemePreset } from '../../helpers/a11y'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../../helpers/workbench'

/**
 * issue #148 · 界面文字不小于 12px、正文不小于 14px、次要文字对比度不低于 4.5:1。
 *
 * 断言口径：字号一律读计算样式（`getComputedStyle(el).fontSize`）——像素高度会随字体度量变化，
 * GitHub CI 跑在 Linux 上，和本地 Windows 不同。行数 / 高度类判断留给各自的界面用例。
 */

/**
 * 界面文字的字号下限断言。
 *
 * 不检查画布内部的 SVG 文本（节点文字、元素上的「我 / AI」归因角标、连线标签）：它们属于画布内容，
 * 字号由元素自身样式决定、随缩放变化，也是导出的一部分——issue #148 明确把它列为 non-goal。
 * 这里的做法是先把 `svg` 里的文字节点临时排除，再复用 a11y 工具统计。
 */
async function expectUiTextFloor(page: Page, rootSelector: string, label: string): Promise<void> {
  const samples = await collectVisibleTextFontSizes(page, rootSelector)
  // 界面区域里的可见文字里，SVG 内的那些不计（按 tag 过滤：a11y 工具只给出父元素 tag，
  // 画布文本的父元素是 svg 的 text/tspan，界面上不会有 tspan）
  const ui = samples.filter((sample) => sample.tag !== 'text' && sample.tag !== 'tspan')
  const offenders = ui.filter((sample) => sample.fontSize < 12 - 1e-3)
  expect(
    offenders.map(
      (sample) =>
        `[${sample.fontSize}px ${sample.tag}.${sample.className || '(无 class)'}] ${sample.text}`,
    ),
    `${label} 下有 ${offenders.length} / ${ui.length} 处界面文字小于 12px`,
  ).toEqual([])
}

/** 正文类文字的抽样：消息气泡与说明段落不小于 14px */
async function expectBodyTextAtLeast14(page: Page, rootSelector: string): Promise<void> {
  const samples = await collectVisibleTextFontSizes(page, rootSelector)
  const body = samples.filter(
    (sample) =>
      (sample.className.includes('agent-text') ||
        sample.className.includes('agent-message') ||
        sample.className.includes('exec-detail')) &&
      sample.text.length >= 4,
  )
  expect(body.length, `${rootSelector} 下应至少有一段正文文字`).toBeGreaterThan(0)
  const offenders = body.filter((sample) => sample.fontSize < 14 - 1e-3)
  expect(
    offenders.map((sample) => `[${sample.fontSize}px ${sample.className}] ${sample.text}`),
    '正文字号应不小于 14px',
  ).toEqual([])
}

test.describe('字号下限与可读性 · issue #148', () => {
  test('@F9.6 起始页：8 套预设下可见文字都不小于 12px，Mock 说明行与入口完整可见', async ({
    page,
  }) => {
    // 起始页本身只显示主题名徽标、不提供切换；先在工作台把 8 套预设逐一选中
    // （预设存在本地偏好里，刷新后起始页沿用），再回到起始页断言字号下限。
    await openBlankCanvasWorkspace(page)
    for (const preset of THEME_PRESETS) {
      await switchThemePreset(page, preset.id as ThemePresetId)
      await page.goto('/')
      await expect(page.locator('.app-shell')).toHaveAttribute('data-preset', preset.id)
      await expect(page.getByTestId('landing-mock-note')).toBeVisible()
      await expectUiTextFloor(page, 'main.landing', `起始页（${preset.name}）`)

      // 入口与示例胶囊都不因字号变大而溢出
      const blankEntry = page.getByRole('button', { name: '从空白画布开始' })
      await expect(blankEntry).toBeVisible()
      const box = (await blankEntry.boundingBox())!
      expect(box.height, `空白画布入口不应被压扁（${preset.name}）`).toBeGreaterThanOrEqual(20)
      await openBlankCanvasWorkspace(page)
    }
  })

  test('@F9.6 工作区三个右侧标签：8 套预设下可见文字都不小于 12px', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await page
      .getByTestId('right-workbench')
      .getByRole('button', { name: '停止' })
      .waitFor({ state: 'hidden', timeout: 15000 })
      .catch(() => undefined)
    await page.waitForTimeout(400)

    for (const preset of THEME_PRESETS) {
      await switchThemePreset(page, preset.id as ThemePresetId)
      // 三个标签逐个打开
      for (const tab of ['属性与结构', '操作日志', 'AI 协作']) {
        await page.getByRole('tab', { name: tab }).click()
        await page.waitForTimeout(150)
        await expectUiTextFloor(page, '.app-shell', `工作区 · ${tab}（${preset.name}）`)
      }
    }
  })

  test('@F9.6 全屏对话页、命令面板、快捷键帮助面板、主题选择器与展示页都不小于 12px', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await page
      .getByTestId('right-workbench')
      .getByRole('button', { name: '停止' })
      .waitFor({ state: 'hidden', timeout: 15000 })
      .catch(() => undefined)

    // 全屏对话页
    await page.getByTestId('canvas-more-btn').click()
    await page.getByRole('menuitem', { name: /^AI 协作/ }).click()
    await page.locator('.agent-feed').waitFor()
    await expectUiTextFloor(page, '.agent-feed', '全屏对话页')
    // 正文（消息气泡与执行记录说明）不小于 14px
    await expectBodyTextAtLeast14(page, '.agent-feed')
    await page.getByRole('button', { name: '回到画布' }).click()
    await page.getByTestId('right-workbench').waitFor()

    // 命令面板
    await page.keyboard.press('Control+k')
    await page.getByTestId('command-palette').waitFor()
    await expectUiTextFloor(page, '[data-testid="command-palette"]', '命令面板')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('command-palette')).toHaveCount(0)

    // 快捷键帮助面板
    await page.keyboard.press('?')
    await page.getByTestId('shortcuts-help-dialog').waitFor()
    await expectUiTextFloor(page, '[data-testid="shortcuts-help-dialog"]', '快捷键帮助面板')
    await page.keyboard.press('Escape')

    // 主题选择器
    await page.getByTestId('theme-preset-btn').click()
    await page.getByTestId('theme-picker-popover').waitFor()
    await expectUiTextFloor(page, '[data-testid="theme-picker-popover"]', '主题选择器')
    await page.keyboard.press('Escape')

    // 展示页
    await page.goto('/?view=showcase')
    await page.getByTestId('showcase-page').waitFor()
    await expectUiTextFloor(page, '[data-testid="showcase-page"]', '展示页')
  })

  test('@F9.6 就地编辑框的占位提示在 8 套预设下对比度不低于 4.5:1', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    for (const preset of THEME_PRESETS) {
      await switchThemePreset(page, preset.id as ThemePresetId)
      // 双击画布空白处打开就地编辑框（画布坐标取舞台中央）
      const stage = (await page.locator('.canvas-stage').boundingBox())!
      await page.mouse.dblclick(stage.x + stage.width / 2, stage.y + stage.height / 2)
      const editor = page.getByTestId('inline-text-editor')
      await expect(editor).toBeVisible()

      const measured = await editor.evaluate((node) => {
        const placeholder = getComputedStyle(node, '::placeholder').color
        const background = getComputedStyle(node).backgroundColor
        return { placeholder, background }
      })
      const fg = parseColor(measured.placeholder)
      const bg = parseColor(measured.background)
      expect(fg, `${preset.name}：占位色应可解析（${measured.placeholder}）`).not.toBeNull()
      expect(bg, `${preset.name}：底色应可解析（${measured.background}）`).not.toBeNull()
      expect(
        contrastRatio(fg!, bg!),
        `${preset.name}：占位提示对比度（${measured.placeholder} / ${measured.background}）`,
      ).toBeGreaterThanOrEqual(4.5)

      await page.keyboard.press('Escape')
      await expect(editor).toHaveCount(0)
    }
  })

  test('@F9.6 1440×900、1366×768 与 1024×768 下放大字号后没有横向溢出', async ({ page }) => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1366, height: 768 },
      { width: 1024, height: 768 },
    ]) {
      await page.setViewportSize(viewport)
      await openBlankCanvasWorkspace(page)
      const overflow = await page.evaluate(() => {
        const root = document.documentElement
        return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth }
      })
      expect(
        overflow.scrollWidth,
        `${viewport.width}×${viewport.height}：页面不应出现横向滚动`,
      ).toBeLessThanOrEqual(overflow.clientWidth + 1)
      await expectUiTextFloor(page, '.app-shell', `${viewport.width}×${viewport.height} 工作区`)
    }
  })
})
