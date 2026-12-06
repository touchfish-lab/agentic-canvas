/**
 * issue #164 细节一致性回归（@F9.22）：
 * 1) 就地编辑框配色跟随画布视觉主题：4 套深色 + 4 套浅色预设下实测编辑态文字对比度 ≥ 4.5:1，
 *    深色预设为深底浅字、浅色预设保持白底深字，且编辑行为（提交 / 取消）不受影响；
 * 2) 模式选择器中的 Mock 模式名使用全角括号的「Mock（离线演示）」。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../../src/shared/element'
import { THEME_PRESETS, type ThemePreset } from '../../../src/app/themePresets'
import {
  expectCanvasTextContrastAtLeast,
  expectTextContrastAtLeast,
  switchThemePreset,
} from '../../helpers/a11y'
import { openSeededCanvasWorkspace } from '../../helpers/workbench'

const NODE_ID = 'node-a'
const NODE_TEXT = '就地编辑节点'
const TEXT_ID = 'text-b'
const TEXT_CONTENT = '自由文本就地编辑'

/** #rrggbb → rgb(r, g, b)，与浏览器 getComputedStyle 的返回写法对齐 */
function toCssRgb(hex: string): string {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
  return `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`
}

/** WCAG 2.x 相对亮度，用于判定「深底 / 浅字」极性 */
function relativeLuminance(cssRgb: string): number {
  const channels = /rgb\((\d+), (\d+), (\d+)\)/.exec(cssRgb)!.slice(1).map(Number)
  const [r, g, b] = channels.map((value) => {
    const scaled = value / 255
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** 读取行内编辑框实际生效的底色与文字色 */
function readEditorColors(editor: Locator): Promise<{ background: string; text: string }> {
  return editor.evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, text: style.color }
  })
}

/** 双击指定元素进入就地编辑，并断言编辑框配色与对比度符合该预设 */
async function expectEditorFollowsPreset(
  page: Page,
  preset: ThemePreset,
  target: Locator,
  expectedValue: string,
): Promise<void> {
  await target.dblclick()
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeVisible()
  await expect(editor).toHaveValue(expectedValue)

  const label = `${preset.name}（${preset.id}）就地编辑文字`
  const colors = await readEditorColors(editor)
  expect(colors.background, `${label}：编辑框底色`).toBe(toCssRgb(preset.canvas.background))
  expect(colors.text, `${label}：编辑框文字色`).toBe(toCssRgb(preset.canvas.textColor))

  // 深色预设为深底浅字；浅色预设保持白底深字
  const darkPreset = preset.polarity === 'dark'
  expect(relativeLuminance(colors.background) < 0.1, `${label}：底色深浅`).toBe(darkPreset)
  expect(relativeLuminance(colors.text) > 0.7, `${label}：文字明暗`).toBe(darkPreset)

  await expectTextContrastAtLeast(editor, 4.5, { label })

  // 取消编辑：编辑框关闭，节点恢复原渲染
  await editor.press('Escape')
  await expect(editor).toHaveCount(0)
}

test.describe('F9 体验巡查修复回归 · issue #164 细节一致性', () => {
  test('@F9.22 就地编辑框配色跟随画布主题：8 套预设下深色深底浅字、浅色白底深字且文字对比度不低于 4.5:1', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument({ id: 'canvas-issue-164' }),
        elements: {
          [NODE_ID]: {
            id: NODE_ID,
            type: 'shape' as const,
            shapeKind: 'rectangle' as const,
            position: { x: 140, y: 160 },
            size: { width: 200, height: 76 },
            text: NODE_TEXT,
            // 不显式指定配色：节点沿用各预设的默认配色
            style: {},
          },
          [TEXT_ID]: {
            id: TEXT_ID,
            type: 'text' as const,
            position: { x: 560, y: 176 },
            size: { width: 220, height: 48 },
            text: TEXT_CONTENT,
            style: {},
          },
        },
      },
    })

    const appShell = page.locator('.app-shell')
    const node = page.locator(`.canvas-frame svg g[data-element-id="${NODE_ID}"]`)
    const freeText = page.locator(`.canvas-frame svg g[data-element-id="${TEXT_ID}"]`)
    await expect(node).toBeVisible()
    await expect(freeText).toBeVisible()
    expect(THEME_PRESETS).toHaveLength(8)

    // 依次切到 4 套浅色 + 4 套深色预设，图形节点与自由文本各进入一次就地编辑
    for (const preset of THEME_PRESETS) {
      await switchThemePreset(page, preset.id)
      await expect(appShell).toHaveAttribute('data-theme', preset.polarity)

      await expectEditorFollowsPreset(page, preset, node, NODE_TEXT)
      await expectEditorFollowsPreset(page, preset, freeText, TEXT_CONTENT)
    }

    // 深色主题下编辑行为不受影响：改字并提交后节点文字更新，节点自身文字仍清晰可读
    const graphite = THEME_PRESETS.find((preset) => preset.id === 'linear-graphite')!
    await switchThemePreset(page, graphite.id)
    await node.dblclick()
    const editor = page.getByTestId('inline-text-editor')
    await expect(editor).toBeVisible()
    await editor.fill('深色主题下改字提交')
    await editor.press('Enter')
    await expect(editor).toHaveCount(0)
    await expect(node).toContainText('深色主题下改字提交')

    // 画布节点文字按「节点底色 + 画布底色」口径度量
    const nodeLabel = node.locator('[data-role="element-label"]')
    const nodeSample = await expectCanvasTextContrastAtLeast(nodeLabel, 4.5, {
      label: '提交后深墨石墨节点文字',
    })
    expect(nodeSample.ratio).toBeGreaterThan(4.5)
  })

  test('@F9.22 模式选择器中的 Mock 模式名使用全角括号「Mock（离线演示）」', async ({ page }) => {
    // 仅在本页面内把「服务端供应商配置」替换为已配置真实模型，使模式选择器出现两个候选；
    // 不写入服务端配置文件，避免影响并行执行的其它用例。
    await page.route('**/api/settings/providers', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          configured: true,
          source: 'file',
          activePreset: 'openai',
          providerLabel: 'OpenAI',
          protocol: 'openai-compatible',
          baseURL: '/api/openai',
          model: 'gpt-4o-mini',
          hasApiKey: true,
          apiKeyMasked: 'sk-***',
          reuseForSearch: false,
          reuseForVision: false,
          presets: [],
        }),
      })
    })

    await page.goto('/')
    const select = page.getByRole('combobox', { name: 'Agent 模式' })
    await expect(select).toBeVisible()

    // 无障碍语义层的两个候选：Mock 使用全角括号，且任何候选都不含半角括号
    const optionLabels = await select.locator('option').allTextContents()
    expect(optionLabels).toEqual(['Mock（离线演示）', 'OpenAI · gpt-4o-mini'])
    expect(optionLabels.some((label) => /[()]/.test(label))).toBe(false)

    // 视觉层：触发器显示同一模式名，展开弹层后可见的选项文字一致
    const landingSelect = page.locator('.mode-select.landing-model')
    await expect(landingSelect.locator('.mode-trigger-label')).toHaveText('Mock（离线演示）')
    await landingSelect.locator('.mode-trigger').click()
    const menu = landingSelect.locator('.mode-menu')
    await expect(menu).toBeVisible()
    await expect(menu.locator('.mode-item-text strong')).toHaveText([
      'Mock（离线演示）',
      'OpenAI · gpt-4o-mini',
    ])
  })
})
