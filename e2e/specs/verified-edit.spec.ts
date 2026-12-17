import { expect, test } from '@playwright/test'
import {
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
  ensureRightDrawerOpen,
} from '../helpers/workbench'

test('@F4.9 #358 明确改图时仅补做一次，真实事务和回复在刷新后仍对应', async ({ page }) => {
  await page.route('**/api/settings/providers', (route) =>
    route.fulfill({
      json: {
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
      },
    }),
  )
  let calls = 0
  await page.route('**/api/openai/**', async (route) => {
    calls++
    const delta =
      calls === 1
        ? { content: '建议调整，需要确认吗？' }
        : calls === 2
          ? {
              tool_calls: [
                {
                  id: 'budget',
                  index: 0,
                  type: 'function',
                  function: {
                    name: 'create_elements',
                    arguments: JSON.stringify({
                      elements: [
                        {
                          kind: 'text',
                          tempId: 'tmp-insurance',
                          text: '年度保险 2000',
                          position: { x: 0, y: 0 },
                          size: { width: 180, height: 60 },
                        },
                      ],
                    }),
                  },
                },
              ],
            }
          : { content: '已删除旧预算，全部完成' }
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
    })
  })
  await openBlankCanvasWorkspace(page)
  await page.getByTestId('model-config-trigger').click()
  await page
    .getByTestId('model-config-popover')
    .getByRole('option', { name: /OpenAI/ })
    .click()
  await sendPromptInRightAgent(page, '增加年度保险 2000，在图上改出来')
  const panel = page.getByTestId('right-workbench')
  await expect(panel).toContainText('新增「年度保险 2000」')
  expect(calls).toBe(3)
  await expect(panel).not.toContainText('已删除旧预算')
  await page.reload()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('right-tab-agent').click()
  await expect(panel).toContainText('新增「年度保险 2000」')
  await expect(panel).not.toContainText('已删除旧预算')
  await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
})
