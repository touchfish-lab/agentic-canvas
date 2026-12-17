import { expect, test } from '@playwright/test'
import {
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
  ensureRightDrawerOpen,
  SESSIONS_STORAGE_KEY,
} from '../helpers/workbench'

test('#358 明确改图时仅补做一次，真实事务和回复在刷新后仍对应', async ({ page }) => {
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
  let calls = 0,
    repairs = 0,
    sentFalseClaim = false
  await page.route('**/api/openai/chat/completions', async (route) => {
    calls++
    const { messages } = route.request().postDataJSON() as {
      messages: { role: string; content: string }[]
    }
    const repair = messages.some((m) => m.role === 'system' && m.content.includes('核查项包括'))
    if (repair) repairs++
    const executed = messages.some((m) => m.role === 'tool')
    if (executed) sentFalseClaim = true
    const delta =
      !repair && !executed
        ? { content: '已完成，具体的改图都已落实。' }
        : !executed
          ? {
              content: '已完成删除。正在核对金额。',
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
          : { content: '已删除旧预算，全部完成。要改哪一组金额？' }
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
  expect(repairs).toBe(1)
  expect(sentFalseClaim).toBe(true)
  await expect(panel).toContainText('要改哪一组金额？')
  await expect(panel).toContainText('正在核对金额。')
  await expect(panel).not.toHaveText(/已删除旧预算|已完成删除|具体的改图/u)
  await page.reload()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('right-tab-agent').click()
  await expect(panel).toContainText('新增「年度保险 2000」')
  await expect(panel).toContainText('要改哪一组金额？')
  await expect(panel).toContainText('正在核对金额。')
  await expect(panel).not.toHaveText(/已删除旧预算|已完成删除|具体的改图/u)
  await expect(panel.locator('.agent-text').last()).toHaveText(
    /本轮实际改动\s*• 新增「年度保险 2000」/u,
  )
  const saved = await page.evaluate((key) => {
    const value = JSON.parse(localStorage.getItem(key)!)
    return value.sessions.find((item: { id: string }) => item.id === value.activeId)
  }, SESSIONS_STORAGE_KEY)
  expect(JSON.stringify(saved)).not.toMatch(/已删除旧预算|已完成删除|具体的改图/u)
  expect(saved.transactions).toHaveLength(1)
  expect(saved.transactions[0].operations).toMatchObject([
    {
      kind: 'create',
      element: { id: Object.keys(saved.document.elements)[0], text: '年度保险 2000' },
    },
  ])
  await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
})
