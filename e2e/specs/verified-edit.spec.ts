import { expect, test, type Page } from '@playwright/test'
import { agentSessionStorageKey } from '../../src/agent/session/storage'
import { scenarios } from '../../src/agent/runtime/__tests__/receipt-fixtures'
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

test('#358 明确改图时仅补做一次，真实事务和回复在刷新后仍对应', async ({ page }) => {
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
  await openWorkspace(page)
  await sendPromptInRightAgent(page, '增加年度保险 2000，在图上改出来')
  const panel = page.getByTestId('right-workbench')
  await expect(panel).toContainText('新增「年度保险 2000」')
  expect(calls).toBe(3)
  expect(repairs).toBe(1)
  expect(sentFalseClaim).toBe(true)
  // 刷新前后只展示应用生成的进度，模型夹带的未经核实的陈述也不能写进会话。
  const unverified = /已删除旧预算|已完成删除|具体的改图|正在核对金额/u
  await expect(panel).toContainText('要改哪一组金额？')
  await expect(panel).toContainText('正在核对修改。')
  await expect(panel).not.toHaveText(unverified)
  await page.reload()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('right-tab-agent').click()
  await expect(panel).toContainText('新增「年度保险 2000」')
  await expect(panel).toContainText('要改哪一组金额？')
  await expect(panel).toContainText('正在核对修改。')
  await expect(panel).not.toHaveText(unverified)
  await expect(panel.locator('.agent-text').last()).toHaveText(
    /本轮实际改动\s*• 新增「年度保险 2000」/u,
  )
  const saved = await page.evaluate((key) => {
    const value = JSON.parse(localStorage.getItem(key)!)
    return value.sessions.find((item: { id: string }) => item.id === value.activeId)
  }, SESSIONS_STORAGE_KEY)
  const events = await page.evaluate(
    (key) => localStorage.getItem(key),
    agentSessionStorageKey(saved.id),
  )
  expect(events).toContain('正在核对修改。')
  expect(events).toContain('新增「年度保险 2000」')
  expect(events).not.toMatch(unverified)
  expect(JSON.stringify(saved)).not.toMatch(unverified)
  expect(saved.transactions).toHaveLength(1)
  expect(saved.transactions[0].operations).toMatchObject([
    {
      kind: 'create',
      element: { id: Object.keys(saved.document.elements)[0], text: '年度保险 2000' },
    },
  ])
  await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
})

// 两轮输入取自同一份证据。上游只提供工具调用和错误总结，文档和事务全部由工作台产生。
test('#358 V2日常22 连续两轮改预算，补做只修改目标项并保持收支平衡', async ({ page }) => {
  const [first, second] = scenarios.find((s) => s.scene === 'V2日常22')!.prompts
  const read = () =>
    page.evaluate((key) => {
      const value = JSON.parse(localStorage.getItem(key)!)
      return value.sessions.find((s: { id: string }) => s.id === value.activeId) as {
        document: CanvasDocument
        transactions: AttributedTransaction[]
      }
    }, SESSIONS_STORAGE_KEY)
  const entries = [
    '房租水电 3500',
    '吃饭日常 3000',
    '交通话费 500',
    '社交娱乐 1000',
    '强制储蓄 2500',
    '备用金 1500',
  ]
  const item = (text: string, i: number) => ({
    kind: 'text',
    tempId: 'tmp-item-' + i,
    text,
    position: { x: 30 + (i % 3) * 230, y: 30 + Math.floor(i / 3) * 100 },
    size: { width: 185, height: 65 },
  })
  const tool = (name: string, input: object, id: string) => ({
    tool_calls: [
      {
        id,
        index: 0,
        type: 'function',
        function: { name, arguments: JSON.stringify(input) },
      },
    ],
  })
  const requests: boolean[] = []
  let entertainment = '',
    saving = ''
  await page.route('**/api/openai/chat/completions', async (route) => {
    const messages = route.request().postDataJSON().messages as { role: string; content: string }[]
    requests.push(messages.some((m) => m.role === 'system' && m.content.includes('核查项包括')))
    const delta = [
      tool('create_elements', { elements: entries.map(item) }, 'initial'),
      { content: '已生成预算。' },
      { content: '保险已安排好了，预算修改完成。' },
      tool(
        'update_elements',
        {
          updates: [
            { elementId: entertainment, text: '社交娱乐 0' },
            { elementId: saving, text: '强制储蓄 1500' },
          ],
        },
        'cut',
      ),
      tool('create_elements', { elements: [item('年度保险 2000', 6)] }, 'insurance'),
      { content: '已删除原预算并减少房租。' },
    ][requests.length - 1] ?? { content: '请求越界' }
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
    })
  })
  await openWorkspace(page)
  await sendPromptInRightAgent(page, first!)
  const panel = page.getByTestId('right-workbench')
  await expect(panel).toContainText('新增「备用金 1500」')
  await expect.poll(async () => (await read()).transactions.length).toBe(1)
  const before = await read()
  const nodes = Object.values(before.document.elements)
  const idOf = (name: string) => nodes.find((e) => 'text' in e && e.text === name)!.id
  expect(nodes).toHaveLength(6)
  entertainment = idOf('社交娱乐 1000')
  saving = idOf('强制储蓄 2500')
  await sendPromptInRightAgent(page, second!)
  await expect(panel).toContainText('新增「年度保险 2000」')
  await expect.poll(async () => (await read()).transactions.length).toBe(3)
  await page.reload()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('right-tab-agent').click()
  const answer = panel.locator('.agent-text').last()
  await expect(answer).toContainText('原位修改「社交娱乐 1000」为「社交娱乐 0」')
  await expect(answer).toContainText('原位修改「强制储蓄 2500」为「强制储蓄 1500」')
  await expect(answer).toContainText('新增「年度保险 2000」')
  await expect(answer).not.toContainText(/未完成|已删除原预算|已安排好|请求越界/u)
  expect(requests).toHaveLength(6)
  expect(requests[2]).toBe(false)
  expect(requests[3]).toBe(true)
  const after = await read()
  expect(after.document.id).toBe(before.document.id)
  const [seed, cut, addition] = after.transactions
  expect(seed).toEqual(before.transactions[0])
  expect(cut!.episode).not.toBe(seed!.episode)
  expect(addition!.episode).toBe(cut!.episode)
  expect(new Set(after.transactions.map((tx) => tx.id)).size).toBe(3)
  expect(cut!.operations).toMatchObject([
    { kind: 'update', elementId: entertainment, patch: { text: '社交娱乐 0' } },
    { kind: 'update', elementId: saving, patch: { text: '强制储蓄 1500' } },
  ])
  const final = Object.values(after.document.elements)
  expect(final).toHaveLength(7)
  const insurance = final.find((e) => !before.document.elements[e.id])!
  expect(addition!.operations).toMatchObject([
    { kind: 'create', element: { id: insurance.id, text: '年度保险 2000' } },
  ])
  for (const node of nodes)
    if (node.id !== entertainment && node.id !== saving)
      expect(after.document.elements[node.id]).toEqual(node)
  expect(
    final.reduce((sum, e) => sum + Number('text' in e ? e.text?.split(' ').at(-1) : NaN), 0),
  ).toBe(12000)
})
