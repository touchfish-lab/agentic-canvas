import { expect, test, type Page } from '@playwright/test'
import { isReadOnlyToolName } from '../../src/tools/read-only'
import type { CanvasDocument } from '../../src/shared/element'
import type { AttributedTransaction } from '../../src/shared/transaction'
import {
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
  ensureRightDrawerOpen,
  SESSIONS_STORAGE_KEY,
} from '../helpers/workbench'

test.beforeEach(async ({ page }) => {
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
})

async function openWorkspace(page: Page) {
  await openBlankCanvasWorkspace(page)
  await page.getByTestId('model-config-trigger').click()
  await page
    .getByTestId('model-config-popover')
    .getByRole('option', { name: /OpenAI/ })
    .click()
}

test('聊天正文与真实事务回执彻底解耦：流式原文完整保留，画布改动以真实事务和独立回执呈现', async ({
  page,
}) => {
  let calls = 0
  await page.route('**/api/openai/chat/completions', async (route) => {
    calls += 1
    const delta =
      calls === 1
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
        : { content: '已在画布添加「年度保险 2000」，如需调整请告诉我。' }
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
    })
  })

  await openWorkspace(page)
  await sendPromptInRightAgent(page, '增加年度保险 2000')
  const panel = page.getByTestId('right-workbench')
  await expect(panel.locator('.agent-text').last()).toContainText(
    '已在画布添加「年度保险 2000」，如需调整请告诉我。',
  )
  expect(calls).toBe(2)

  await page.reload()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('right-tab-agent').click()
  await expect(panel.locator('.agent-text').last()).toContainText(
    '已在画布添加「年度保险 2000」，如需调整请告诉我。',
  )

  const saved = await page.evaluate((key) => {
    const value = JSON.parse(localStorage.getItem(key)!)
    return value.sessions.find((item: { id: string }) => item.id === value.activeId) as {
      document: CanvasDocument
      transactions: AttributedTransaction[]
    }
  }, SESSIONS_STORAGE_KEY)
  expect(saved.transactions).toHaveLength(1)
  expect(saved.transactions[0]?.operations).toMatchObject([
    {
      kind: 'create',
      element: { id: Object.keys(saved.document.elements)[0], text: '年度保险 2000' },
    },
  ])
  await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
})

test('显式 Ask 只读模式物理裁剪写工具、持久化并在只读总结/周报场景完整保留原文', async ({
  page,
}) => {
  const seenToolLists: string[][] = []
  await page.route('**/api/openai/chat/completions', async (route) => {
    const body = route.request().postDataJSON() as {
      tools?: Array<{ function?: { name?: string } }>
    }
    seenToolLists.push(
      (body.tools ?? []).map((t) => t.function?.name).filter((n): n is string => Boolean(n)),
    )
    const delta = { content: '本周画布进展汇报：架构师 Bob 与本地用户已完成首轮梳理。' }
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
    })
  })

  await openWorkspace(page)
  const trigger = page.getByTestId('canvas-write-mode-trigger').first()
  await trigger.click()
  await page.getByTestId('canvas-write-mode-ask').click()
  await expect(trigger).toContainText('只读')
  await expect(trigger).toHaveAttribute('data-write-mode', 'ask')

  await sendPromptInRightAgent(page, '帮我根据当前画布改动生成一份周报汇报文案')
  const panel = page.getByTestId('right-workbench')
  await expect(panel.locator('.agent-text').last()).toContainText(
    '本周画布进展汇报：架构师 Bob 与本地用户已完成首轮梳理。',
  )
  await expect(panel).not.toContainText('本轮未改变画布')
  expect(seenToolLists).toHaveLength(1)
  expect(seenToolLists[0]!.length).toBeGreaterThan(0)
  expect(seenToolLists[0]!.every((name) => isReadOnlyToolName(name))).toBe(true)

  // 刷新后 Ask 只读权限偏好仍保持持久化
  await page.reload()
  await expect(page.getByTestId('canvas-write-mode-trigger').first()).toContainText('只读')
  await expect(page.getByTestId('canvas-write-mode-trigger').first()).toHaveAttribute(
    'data-write-mode',
    'ask',
  )
})
