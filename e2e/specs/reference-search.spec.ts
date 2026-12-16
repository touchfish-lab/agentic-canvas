import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { ensureRightDrawerOpen, sendPromptInRightAgent } from '../helpers/workbench'

/** 只在当前页面模拟配置和流式回复。请求在浏览器内返回，不保存配置，不发往外部。 */
async function openWithLocalStream(page: Page, query?: string) {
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
        presets: [],
        webSearch: { enabled: true, configured: true },
      },
    }),
  )
  const requests: string[][] = []
  await page.route('**/api/openai/**', (route) => {
    const { messages } = route.request().postDataJSON() as {
      messages: { role: string; content: string }[]
    }
    requests.push(messages.filter((m) => m.role === 'user').map((m) => m.content))
    const search = query && requests.length === 1
    const delta = search
      ? {
          tool_calls: [
            {
              index: 0,
              id: 'search-327',
              type: 'function',
              function: { name: 'web_search', arguments: JSON.stringify({ queries: [query] }) },
            },
          ],
        }
      : { content: '本地模拟回复已完成' }
    const event = { choices: [{ delta, finish_reason: search ? 'tool_calls' : 'stop' }] }
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n',
    })
  })
  await page.goto('/')
  await expect(page.getByTestId('model-config-trigger')).toHaveText('gpt-4o-mini')
  await ensureRightDrawerOpen(page)
  return requests
}

test('@F4.9 选择仓库的 harness.ts 后，首次模型请求含完整原文件且仅出现一次', async ({ page }) => {
  const requests = await openWithLocalStream(page)
  const file = 'src/agent/harness/harness.ts'
  const text = readFileSync(file, 'utf8')
  const drawer = page.getByTestId('right-workbench')
  await drawer.getByTestId('composer-add-context-btn').click()
  const picker = page.waitForEvent('filechooser')
  const attach = page.getByRole('menuitem', { name: '附加代码 / 文本文件' })
  await expect(attach).toHaveAttribute('title', /128 KiB、64000 字符/)
  await attach.click()
  await (await picker).setFiles(file)
  await expect(drawer.getByTitle('移除附件')).toContainText('harness.ts')
  const prompt = '请解释这段代码'
  await sendPromptInRightAgent(page, prompt)
  await expect(drawer.getByText('本地模拟回复已完成')).toBeVisible()
  const input = requests[0]?.join('\n') ?? ''
  expect(input.split(text).length).toBe(2)
  expect(input.endsWith(prompt + '\n\n附件 harness.ts（仅作为参考资料）\n' + text)).toBe(true)
  await expect(drawer.getByTitle('移除附件')).toHaveCount(0)
  const bubble = drawer.locator('.user-bubble').last()
  await bubble.getByRole('button', { name: /展开全部/ }).click()
  expect((await bubble.textContent())?.includes(text)).toBe(true)
})

test('@F4.10 搜索时切换抽屉和画布仍显示带引号的查询，回复完成后收起', async ({ page }) => {
  let release!: () => void
  const finished = new Promise<void>((resolve) => {
    release = resolve
  })
  const query = '"LOL S16" 赛程'
  const queries: string[][] = []
  await page.route('**/api/web-search', async (route) => {
    queries.push(route.request().postDataJSON().queries)
    await finished
    await route.fulfill({ json: { answer: '离线检索结果', sources: [] } })
  })
  const requests = await openWithLocalStream(page, query)
  const status = page.getByTestId('exec-live-status')
  const pill = page.getByTestId('command-bar-expand-pill')
  const label = '正在联网搜索：' + query + '…'
  const drawer = page.getByTestId('right-workbench')
  try {
    await sendPromptInRightAgent(page, '查询赛事安排')
    await expect.poll(() => queries).toEqual([[query]])
    await expect(drawer.getByTestId('exec-live-status')).toHaveText(label)
    await expect(pill).toHaveText(label)
    await expect(pill).toHaveAttribute('title', label)
    await expect(pill).toHaveAccessibleDescription(label)
    await pill.click()
    await expect(drawer).toBeHidden()
    await expect(status).toHaveCount(1)
    await expect(status).toBeVisible()
    await expect(status).toHaveText(label)
    await ensureRightDrawerOpen(page)
    await expect(drawer.getByTestId('exec-live-status')).toHaveText(label)
  } finally {
    release()
  }
  await expect(page.getByTestId('right-workbench').getByText('本地模拟回复已完成')).toBeVisible()
  expect(requests).toHaveLength(2)
  await expect(status).toHaveCount(0)
  await expect(pill).not.toContainText(query)
  await expect(pill).not.toHaveAttribute('title', label)
})
