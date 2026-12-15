/**
 * issue #143 回归：深色主题下关键文字必须可读。
 *
 * 用真实 Chromium 按 WCAG 公式在页面内实测对比度（口径见 e2e/helpers/a11y.ts）：
 * - 4 套深色预设：确认弹窗标题与正文、全屏对话模式下拉选项与勾号、执行记录元素标签、
 *   模板卡片分类标签、头像首字、Mock 标题节点全部达标（正文 ≥ 4.5:1，头像与勾号 ≥ 3:1）；
 * - 4 套浅色预设：同样的位置逐一实测，不出现新的低于 4.5:1 的项。
 * 每处实测值都会写进 Playwright 报告的用例注解，便于评审核对具体数值。
 *
 * 起始页只存在「清空所有画布？」一类确认弹窗（新建、关闭、撤回都依附于画布会话，仅工作区可达）。
 */

import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { FALLBACK_PROVIDER_PRESETS } from '../../../src/app/providerSettings'
import {
  DARK_THEME_PRESETS,
  LIGHT_THEME_PRESETS,
  type ThemePreset,
  type ThemePresetId,
} from '../../../src/app/themePresets'
import {
  expectCanvasTextContrastAtLeast,
  expectStrokeContrastAtLeast,
  expectTextContrastAtLeast,
  switchThemePreset,
  type ContrastSample,
} from '../../helpers/a11y'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../../helpers/workbench'

/** 正文及格线与图形及格线（WCAG 2.x AA） */
const TEXT_MIN = 4.5
const GRAPHIC_MIN = 3

/**
 * 浅色预设的元素标签在修复前就存在一处既有缺口：「素纸暖墨」的强调色文字压在同色浅底上为 3.82:1。
 * 该缺口来自浅色预设自身的令牌取值，本次不改动浅色预设，这里按「不低于修复前基线」断言，防止继续变差。
 */
const LIGHT_EXEC_REF_BASELINE_MIN: Partial<Record<ThemePresetId, number>> = {
  'warm-paper': 3.8,
}

/** 实测并断言 HTML 文字对比度，返回实测样本 */
type MeasureText = (locator: Locator, min: number, label: string) => Promise<ContrastSample>

/** 把 #rrggbb 转成浏览器计算样式输出的 rgb() 写法 */
function toRgbString(hex: string): string {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
  return `rgb(${channels.join(', ')})`
}

/** 把一处实测值写进 Playwright 报告的用例注解 */
function annotate(testInfo: TestInfo, label: string, sample: ContrastSample, min: number): void {
  testInfo.annotations.push({
    type: '对比度',
    description: `${label}：${sample.ratio.toFixed(2)}:1（要求 ≥ ${min}，前景 ${sample.fg} / 背景 ${sample.bg}）`,
  })
}

/** 仅在本页拦截供应商配置接口：让模式下拉出现「Mock」与一个真实供应商两个选项，不写服务端配置 */
async function stubConfiguredProvider(page: Page): Promise<void> {
  await page.route('**/api/settings/providers', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        configured: true,
        source: 'file',
        activePreset: 'deepseek',
        providerLabel: 'DeepSeek',
        protocol: 'openai-compatible',
        baseURL: '/api/openai',
        model: 'deepseek-chat',
        hasApiKey: true,
        apiKeyMasked: 'sk-e***4321',
        reuseForSearch: false,
        reuseForVision: false,
        presets: FALLBACK_PROVIDER_PRESETS,
      }),
    }),
  )
}

/** 在起始页选中指定预设：默认预设直接命中，其余经设置抽屉里的主题色卡切换 */
async function openLandingWithPreset(page: Page, preset: ThemePreset): Promise<Locator> {
  await page.emulateMedia({ colorScheme: preset.polarity })
  await page.goto('/')
  const appShell = page.locator('.app-shell')
  await expect(appShell).toHaveAttribute('data-theme', preset.polarity)
  if ((await appShell.getAttribute('data-preset')) !== preset.id) {
    const sidebar = page.getByRole('complementary', { name: '工作区导航' })
    await sidebar.getByRole('button', { name: '设置' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByTestId('settings-nav-appearance').click()
    await dialog.getByTestId(`theme-preset-${preset.id}`).click()
    await expect(appShell).toHaveAttribute('data-preset', preset.id)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  return appShell
}

/** 断言确认弹窗的标题与全部正文段落达标，返回标题的实测样本 */
async function expectConfirmDialogContrast(
  page: Page,
  title: string,
  measure: MeasureText,
): Promise<ContrastSample> {
  const dialog = page.getByRole('dialog', { name: title })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('h2')).toHaveText(title)
  const titleSample = await measure(dialog.locator('h2'), TEXT_MIN, `「${title}」标题`)
  const paragraphs = dialog.locator('p')
  for (const paragraph of await paragraphs.all()) {
    await measure(paragraph, TEXT_MIN, `「${title}」正文`)
  }
  return titleSample
}

async function cancelConfirmDialog(page: Page): Promise<void> {
  await page.locator('.confirm-dialog .confirm-cancel').click()
  await expect(page.locator('.confirm-dialog')).toHaveCount(0)
}

/** 逐个打开工作区的破坏性确认弹窗并实测标题与正文，返回各弹窗标题的实测样本 */
async function openWorkspaceDialogsAndMeasure(
  page: Page,
  measure: MeasureText,
): Promise<ContrastSample[]> {
  const samples: ContrastSample[] = []

  await page.getByTestId('canvas-more-btn').click()
  await page.getByTestId('close-canvas-menu-item').click()
  samples.push(await expectConfirmDialogContrast(page, '删除当前画布？', measure))
  await cancelConfirmDialog(page)

  await page.locator('.sidebar .clear-all-btn').click()
  samples.push(await expectConfirmDialogContrast(page, '清空所有画布？', measure))
  await cancelConfirmDialog(page)

  expect(samples).toHaveLength(2)
  return samples
}

/** 为每条用例创建带注解记录的度量函数 */
function createMeasureText(testInfo: TestInfo): MeasureText {
  return async (locator, min, label) => {
    const sample = await expectTextContrastAtLeast(locator, min, { label })
    annotate(testInfo, label, sample, min)
    return sample
  }
}

test.describe('issue #143 深色主题关键文字对比度', () => {
  for (const preset of [...DARK_THEME_PRESETS, ...LIGHT_THEME_PRESETS]) {
    test(`@F9.1 ${preset.name}：全屏对话模式下拉选项与清空弹窗`, async ({ page }, testInfo) => {
      const measure = createMeasureText(testInfo)
      await stubConfiguredProvider(page)
      const appShell = await openLandingWithPreset(page, preset)
      await expect(appShell).toHaveAttribute('data-preset', preset.id)

      // 1. 在保留 ModeSelect 的全屏对话中验证菜单定位和对比度
      await page.getByTestId('canvas-more-btn').click()
      await page.getByTestId('open-feed-view-menu-item').click()
      await page.locator('.mode-trigger').first().click()
      const menu = page.locator('.mode-menu')
      await expect(menu).toBeVisible()
      await expect(menu.locator('.mode-item')).toHaveCount(2)
      await expect
        .poll(async () =>
          menu.evaluate((el) => {
            const anchor = el.closest('.mode-select')!.getBoundingClientRect()
            const box = el.getBoundingClientRect()
            return Math.max(
              Math.abs(box.right - anchor.right),
              Math.abs(box.top - anchor.bottom - 8),
            )
          }),
        )
        .toBeLessThan(2)
      await expect(menu.locator('.mode-item-text strong')).toHaveText([
        // 模式名的括号写法由 #164 统一为全角
        'Mock（离线演示）',
        'DeepSeek · deepseek-chat',
      ])
      // 移开鼠标，避免触发器的悬停配色参与度量
      await page.mouse.move(0, 0)

      // 未选中项在 8 套预设下都是实底
      const unselected = menu.locator('.mode-item:not(.selected)')
      await expect(unselected).toHaveCount(1)
      const unselectedSample = await measure(
        unselected.locator('.mode-item-text strong'),
        TEXT_MIN,
        `${preset.name} 模式下拉未选中选项`,
      )

      if (preset.polarity === 'dark') {
        // 菜单底取当前预设自己的浮层色，选中项与勾号改为预设实底后可以稳定度量
        expect(unselectedSample.bg).toBe(toRgbString(preset.shell.elevated))
        const selected = menu.locator('.mode-item.selected')
        await expect(selected).toHaveCount(1)
        await measure(
          selected.locator('.mode-item-text strong'),
          TEXT_MIN,
          `${preset.name} 模式下拉选中选项`,
        )
        await measure(
          selected.locator('.mode-item-check'),
          GRAPHIC_MIN,
          `${preset.name} 模式下拉选中勾号`,
        )
      }
      // 命中测试会触发悬停过渡，在对比度采样后执行。
      await menu.getByRole('option').last().click({ trial: true })
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)

      await page.getByTestId('feed-back-to-canvas').click()
      // 2. 起始页可达的确认弹窗
      await page.locator('.sidebar .clear-all-btn').click()
      const dialogSample = await expectConfirmDialogContrast(page, '清空所有画布？', measure)
      if (preset.polarity === 'dark') {
        expect(dialogSample.bg).toBe(toRgbString(preset.shell.elevated))
      }
      await cancelConfirmDialog(page)
    })

    test(`@F9.1 ${preset.name}：工作区弹窗、执行记录标签、模板卡片、头像与 Mock 标题`, async ({
      page,
    }, testInfo) => {
      const measure = createMeasureText(testInfo)
      await page.emulateMedia({ colorScheme: preset.polarity })
      await openBlankCanvasWorkspace(page)
      await switchThemePreset(page, preset.id)
      const appShell = page.locator('.app-shell')
      await expect(appShell).toHaveAttribute('data-theme', preset.polarity)

      // 1. 空白画布：破冰卡模板入口与顶栏头像首字
      const templateLabels = page.locator(
        '[data-testid="command-bar-launcher"] .command-bar-template-link',
      )
      await expect(templateLabels).toHaveText(['流程图', '架构图', '思维导图', '更多模板…'])
      for (const label of await templateLabels.all()) {
        await measure(
          label,
          TEXT_MIN,
          `${preset.name} 模板卡片分类「${(await label.textContent()) ?? ''}」`,
        )
      }

      await page.getByTestId('template-gallery-open').click()
      const card = page.getByTestId('template-gallery-card-roadmap')
      await expect(card).toBeVisible()
      for (const selector of [
        'strong',
        '.gallery-card-category',
        'p',
        '.gallery-card-count',
        'button',
      ]) {
        await measure(card.locator(selector), TEXT_MIN, preset.name + ' 画廊 ' + selector)
      }
      const active = page.locator('.template-gallery-filter.is-active')
      await expect(active).toHaveAttribute('aria-checked', 'true')
      await measure(active, TEXT_MIN, preset.name + ' 画廊选中分类')
      const preview = card.locator('svg')
      await expect(preview).toHaveCSS('background-color', toRgbString(preset.shell.panel2))
      const shape = preview.locator('.template-thumb-shape').first()
      const label = preset.name + ' 画廊形状描边'
      const stroke = await expectStrokeContrastAtLeast(shape, GRAPHIC_MIN, label)
      annotate(testInfo, label, stroke, GRAPHIC_MIN)
      expect(stroke.fg).toBe(toRgbString(preset.shell.accent))
      expect(stroke.bg).toBe(toRgbString(preset.shell.panel2))
      await expect(preview.locator('line').first()).toHaveCSS(
        'stroke',
        toRgbString(preset.shell.accent),
      )
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('template-gallery-open')).toBeFocused()
      const avatars = appShell.locator('.avatar')
      await expect(avatars).toHaveCount(1)
      for (const avatar of await avatars.all()) {
        await measure(avatar, GRAPHIC_MIN, `${preset.name} 头像首字`)
      }

      // 2. Mock 生成：标题节点跟随画布主题，执行记录元素标签可读（深色下悬停态同样实测）
      await sendPromptInRightAgent(page, '生成示例流程图')
      await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

      const titleLabel = page.locator('.canvas-frame svg div[data-role="element-label"]', {
        hasText: 'Mock 示例流程',
      })
      await expect(titleLabel).toHaveCount(1)
      const titleSample = await expectCanvasTextContrastAtLeast(titleLabel, TEXT_MIN, {
        label: `${preset.name} Mock 标题节点`,
      })
      annotate(testInfo, `${preset.name} Mock 标题节点`, titleSample, TEXT_MIN)
      expect(titleSample.fg).toBe(toRgbString(preset.canvas.textColor))

      const execRefMin = LIGHT_EXEC_REF_BASELINE_MIN[preset.id] ?? TEXT_MIN
      // #197 完成后轮次默认折叠，先展开摘要再测量卡片内元素标签对比度
      await page.getByTestId('right-workbench').getByTestId('exec-episode-summary').first().click()
      const execRefs = page.getByTestId('right-workbench').locator('.exec-card .exec-ref')
      await expect(execRefs).toHaveCount(6)
      for (const ref of await execRefs.all()) {
        await measure(ref, execRefMin, `${preset.name} 执行记录元素标签`)
      }
      if (preset.polarity === 'dark') {
        // 悬停态在深色下改为预设浮层实底；浅色预设的悬停底色未被本次改动，仍沿用原有样式
        await execRefs.first().hover()
        // 元素标签的底色有 150ms 过渡，等过渡结束后再量
        await page.waitForTimeout(250)
        await measure(execRefs.first(), TEXT_MIN, `${preset.name} 执行记录元素标签（悬停）`)
        await page.mouse.move(0, 0)
      }

      // 3. 破坏性确认弹窗
      await page.getByTestId('right-tab-agent').click()
      const dialogSamples = await openWorkspaceDialogsAndMeasure(page, measure)
      if (preset.polarity === 'dark') {
        for (const sample of dialogSamples) {
          expect(sample.bg).toBe(toRgbString(preset.shell.elevated))
        }
      }
    })
  }
})
