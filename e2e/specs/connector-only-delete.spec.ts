import { expect, test, type Page } from '@playwright/test'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument, type CanvasDocument } from '../../src/shared/element'
import {
  ensureRightDrawerOpen,
  openSeededCanvasWorkspace,
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
  SESSIONS_STORAGE_KEY,
} from '../helpers/workbench'

async function openFlow(page: Page, count: number, secondTitle = '阶段1') {
  const cards = Array.from({ length: count }, (_, i) => ({
    ...buildShapeElement(
      { x: 80 + (i % 4) * 220, y: 60 + Math.floor(i / 4) * 156 },
      'rectangle',
      i === 1 ? secondTitle : '阶段' + i,
    ),
    id: 'card' + i,
  }))
  const edges = cards.slice(1).map((to, i) => ({
    ...buildConnectorElement(cards[i]!, to, 'auto', 'auto'),
    id: 'edge' + i,
  }))
  const all = [...cards, ...edges]
  const elements = Object.fromEntries(all.map((el) => [el.id, el]))
  await openSeededCanvasWorkspace(page, {
    document: {
      ...createEmptyCanvasDocument({ id: 'connector-only-' + crypto.randomUUID() }),
      elements,
    },
    transactions: [buildUserCreateTransaction(all)],
  })
  const rendered = page.locator('.canvas-frame svg g[data-element-id]')
  await expect(rendered).toHaveCount(all.length)
  const stored = () =>
    page.evaluate((key) => {
      const data = JSON.parse(localStorage.getItem(key)!) as {
        activeId: string
        sessions: { id: string; document: CanvasDocument }[]
      }
      return data.sessions.find((s) => s.id === data.activeId)?.document.elements
    }, SESSIONS_STORAGE_KEY)
  return { rendered, stored, elements, nodes: Object.fromEntries(cards.map((el) => [el.id, el])) }
}

test('@F4.7 @F5.2 只删连线的审批可取消，确认后保留原卡片，刷新后撤回此轮复原', async ({ page }) => {
  const { rendered, stored, elements, nodes } = await openFlow(page, 16)
  const guard = page.getByTestId('delete-guard')
  await sendPromptInRightAgent(page, '请删除全部连线')
  await expect(guard).toContainText('15 条连线')
  await expect(guard).not.toContainText('16 个元素')
  await page.getByTestId('delete-guard-cancel').click()
  await expect(guard).toHaveCount(0)
  await expect(page.getByTestId('right-workbench')).toContainText(/用户取消批量删除|拒绝/)
  await expect(rendered).toHaveCount(31)
  await expect.poll(stored).toEqual(elements)

  await sendPromptInRightAgent(page, '移除所有连线')
  await expect(guard).toContainText('15 条连线')
  await page.getByTestId('delete-guard-confirm').click()
  await expect(guard).toHaveCount(0)
  await expect(rendered).toHaveCount(16)
  await expect.poll(stored).toEqual(nodes)

  await page.reload()
  await expect(rendered).toHaveCount(16)
  await ensureRightDrawerOpen(page)
  await page
    .getByTestId('exec-episode-summary')
    .last()
    .getByRole('button', { name: '撤回此轮' })
    .click()
  await expect(rendered).toHaveCount(31)
  await expect.poll(stored).toEqual(elements)
})

test('@F4.7 单条连线在审批阈值以下也只删除连线，不删除端点', async ({ page }) => {
  const { rendered, stored, nodes } = await openFlow(page, 2)
  await sendPromptInRightAgent(page, '清空连线')
  await expect(rendered).toHaveCount(2)
  await expect(page.getByTestId('delete-guard')).toHaveCount(0)
  await expect.poll(stored).toEqual(nodes)
})

test('@F4.7 颜色与方向限定不应删除两个端点或生成审批，刷新后文档不变', async ({ page }) => {
  const { rendered, stored, elements } = await openFlow(page, 2)
  const drawer = page.getByTestId('right-workbench')
  for (const [index, request] of ['删除所有红线', '移除所有指向终点的边'].entries()) {
    await sendPromptInRightAgent(page, request)
    await expect(drawer.getByText(/无法确定要删除哪些连线/)).toHaveCount(index + 1)
    await expect(rendered).toHaveCount(3)
    await expect(page.getByTestId('delete-guard')).toHaveCount(0)
    await expect(page.getByTestId('exec-episode-summary')).toHaveCount(0)
    await expect.poll(stored).toEqual(elements)
  }
  await page.reload()
  await expect(rendered).toHaveCount(3)
  await expect.poll(stored).toEqual(elements)
})

test('@F4.7 混选端点和线时，括号限定、关系与属性请求都不应删除选区', async ({ page }) => {
  const { rendered, stored, elements } = await openFlow(page, 2)
  const drawer = page.getByTestId('right-workbench')
  // 水平线的路径包围盒高度为零，全选后取消一个端点，得到一张卡片加一条线。
  await page.keyboard.press('Control+a')
  await expect(page.locator('.selbar-count')).toContainText('已选 3')
  await page.locator('.canvas-frame svg g[data-element-id="card1"]').click({ modifiers: ['Shift'] })
  await expect(page.locator('.selbar-count')).toContainText('已选 2')
  await expect(page.locator('[data-role="connector-selection-overlay"]')).toHaveCount(1)
  for (const [index, request] of [
    '删除选中的边（只删一条）',
    '删除线的标签',
    '请删除选中节点之间的关系',
    '删除选中图形的文字',
  ].entries()) {
    await expect(page.locator('.selbar-count')).toContainText('已选 2')
    await expect(page.locator('[data-role="connector-selection-overlay"]')).toHaveCount(1)
    await sendPromptInRightAgent(page, request)
    await expect(
      drawer.getByText(index < 2 ? /无法确定要删除哪些连线/ : /无法确定删除范围/),
    ).toHaveCount((index % 2) + 1)
    await expect(page.getByTestId('delete-guard')).toHaveCount(0)
    await expect(page.getByTestId('exec-episode-summary')).toHaveCount(0)
    await expect(rendered).toHaveCount(3)
    await expect.poll(stored).toEqual(elements)
  }
  await page.reload()
  await expect(rendered).toHaveCount(3)
  await expect.poll(stored).toEqual(elements)
})

test('@F4.7 只选中连线时删除节点不执行也不审批，刷新保留原图', async ({ page }) => {
  const { rendered, elements, stored } = await openFlow(page, 2)
  await page.keyboard.press('Control+a')
  for (const id of ['card0', 'card1']) {
    await page
      .locator(`.canvas-frame svg g[data-element-id="${id}"]`)
      .click({ modifiers: ['Shift'] })
  }
  await expect(page.locator('[data-role="connector-selection-overlay"]')).toHaveCount(1)
  await sendPromptInRightAgent(page, '删除选中的节点')
  await expect(page.getByTestId('right-workbench')).toContainText('没有可单独删除的节点')
  await expect(page.getByTestId('delete-guard')).toHaveCount(0)
  await expect(page.getByTestId('exec-episode-summary')).toHaveCount(0)
  await expect.poll(stored).toEqual(elements)
  await page.reload()
  await expect(rendered).toHaveCount(3)
  await expect.poll(stored).toEqual(elements)
})

test('@F4.7 混选删除节点时保留无关连线，刷新后可以撤回', async ({ page }) => {
  const { rendered, elements, stored } = await openFlow(page, 4)
  await page.keyboard.press('Control+a')
  // 留下末端节点和三条线，仅最后一条与该节点相连。
  for (const id of ['card0', 'card1', 'card2']) {
    await page
      .locator(`.canvas-frame svg g[data-element-id="${id}"]`)
      .click({ modifiers: ['Shift'] })
  }
  await expect(page.locator('.selbar-count')).toContainText('已选 4')
  await expect(page.locator('[data-role="connector-selection-overlay"]')).toHaveCount(3)
  await sendPromptInRightAgent(page, '删除选中的节点，并补齐连线')
  await expect(page.getByTestId('delete-guard')).toContainText('涉及已选原件：阶段3')
  await page.getByTestId('delete-guard-confirm').click()
  await expect(page.getByTestId('right-workbench')).toContainText('未执行补线')
  await expect(page.getByTestId('delete-guard')).toHaveCount(0)
  const remaining = Object.fromEntries(
    Object.entries(elements).filter(([id]) => id !== 'card3' && id !== 'edge2'),
  )
  await expect.poll(stored).toEqual(remaining)
  await page.reload()
  await expect(rendered).toHaveCount(5)
  await expect.poll(stored).toEqual(remaining)
  await ensureRightDrawerOpen(page)
  await page
    .getByTestId('exec-episode-summary')
    .last()
    .getByRole('button', { name: '撤回此轮' })
    .click()
  await expect(rendered).toHaveCount(7)
  await expect.poll(stored).toEqual(elements)
})

test('@F4.7 否定建图不写入，方位与序号仅作用于已选中的一个节点', async ({ page }) => {
  const { rendered, elements, stored } = await openFlow(page, 3)
  const drawer = page.getByTestId('right-workbench')
  for (const [index, request] of ['请不要生成路线图', '请不要生成账号删除的路线图'].entries()) {
    await sendPromptInRightAgent(page, request)
    await expect(drawer.getByText(/没有生成示例/)).toHaveCount(index + 1)
    await expect(page.getByTestId('exec-episode-summary')).toHaveCount(0)
    await expect.poll(stored).toEqual(elements)
  }
  await page.getByTestId('drawer-close-btn').click()
  await page.locator('.canvas-frame svg g[data-element-id="card1"]').click()
  await sendPromptInRightAgent(page, '先别画数据清除的时间线，删除左边第二个节点')
  const guard = page.getByTestId('delete-guard')
  await expect(guard).toContainText('将删除 1 个元素')
  await expect(guard).toContainText('2 条连线')
  await page.getByTestId('delete-guard-confirm').click()
  await expect(rendered).toHaveCount(2)
  const remaining = { card0: elements.card0, card2: elements.card2 }
  await expect.poll(stored).toEqual(remaining)
  await page.reload()
  await expect(rendered).toHaveCount(2)
  await expect.poll(stored).toEqual(remaining)
})

test('@F4.7 明确清空元素和连线保留审批，附带补线时只删除选中节点与级联边', async ({ page }) => {
  const { rendered, elements, stored } = await openFlow(page, 4)
  const guard = page.getByTestId('delete-guard')
  await sendPromptInRightAgent(page, '请清空全部元素和连线')
  await expect(guard).toContainText('将删除 4 个元素')
  await expect(guard).toContainText('3 条连线')
  const cancelStart = Date.now()
  await page.getByTestId('delete-guard-cancel').click()
  await expect(guard).toHaveCount(0)
  await expect(page.getByTestId('right-workbench')).toContainText(/用户取消批量删除|拒绝/)
  await expect(page.getByTestId('exec-live-status')).toHaveCount(0)
  expect(Date.now() - cancelStart).toBeLessThanOrEqual(2000)
  await expect.poll(stored).toEqual(elements)

  // 选择中间的一个节点，只有它和两条关联边进入确认，其他端点不参与。
  await page.getByTestId('drawer-close-btn').click()
  await page.locator('.canvas-frame svg g[data-element-id="card1"]').click()
  await sendPromptInRightAgent(page, '请删除选中的元素，并补齐连线')
  await expect(guard).toContainText('将删除 1 个元素')
  await expect(guard).toContainText('2 条连线')
  await expect(guard).toContainText('当前删除计划会移除这些原件及相关连线')
  const confirmStart = Date.now()
  await page.getByTestId('delete-guard-confirm').click()
  await expect(page.getByTestId('right-workbench')).toContainText('未执行补线')
  await expect(page.getByTestId('exec-live-status')).toHaveCount(0)
  expect(Date.now() - confirmStart).toBeLessThanOrEqual(2000)
  const expected = Object.fromEntries(
    Object.entries(elements).filter(([id]) => !['card1', 'edge0', 'edge1'].includes(id)),
  )
  await expect(rendered).toHaveCount(4)
  await expect.poll(stored).toEqual(expected)
  await page.reload()
  await expect(rendered).toHaveCount(4)
  await expect.poll(stored).toEqual(expected)
})

test('@F4.7 提及名称里的冒号与清空命令不触发删除，显式删除只影响提及的节点', async ({ page }) => {
  const { rendered, elements, stored } = await openFlow(page, 4, '操作：清空全部元素和连线')
  await page.locator('.canvas-frame svg g[data-element-id="card0"]').click()
  await ensureRightDrawerOpen(page)
  const drawer = page.getByTestId('right-workbench')
  const guard = page.getByTestId('delete-guard')
  const mention = async () => {
    await drawer.locator('textarea[data-agent-input]').fill('@')
    await drawer.getByTestId('mention-option-card1').click()
    await expect(drawer.getByTestId('mention-chip-card1')).toContainText('操作：清空全部元素和连线')
  }
  await mention()
  await sendPromptInRightAgent(page, '请介绍这些元素')
  await expect(drawer).toContainText('针对提及的 1 个画布元素')
  await expect(guard).toHaveCount(0)
  await expect(page.getByTestId('exec-episode-summary')).toHaveCount(0)
  await expect.poll(stored).toEqual(elements)
  await mention()
  await sendPromptInRightAgent(page, '请删除选中的元素，并补齐连线')
  await expect(guard).toContainText('将删除 1 个元素 · 级联 2 条连线')
  await page.getByTestId('delete-guard-confirm').click()
  await expect(rendered).toHaveCount(4)
  await expect.poll(stored).toEqual({
    card0: elements.card0,
    card2: elements.card2,
    card3: elements.card3,
    edge2: elements.edge2,
  })
})

test('@F4.7 手绘框按原 ID 补全、整轮撤回和单框取消', async ({ page }) => {
  const cards = ['设计', '开发', '需求'].map((title, i) => ({
    ...buildShapeElement({ x: i * 240 + 100, y: 180 }, 'rectangle', title),
    id: 'manual' + i,
  }))
  const elements = Object.fromEntries(cards.map((c) => [c.id, c]))
  await openSeededCanvasWorkspace(page, {
    document: { ...createEmptyCanvasDocument({ id: 'manual-' + crypto.randomUUID() }), elements },
    transactions: [buildUserCreateTransaction(cards)],
  })
  const stored = () =>
    page.evaluate((key) => {
      const state = JSON.parse(localStorage.getItem(key)!) as {
        activeId: string
        sessions: { id: string; document: CanvasDocument }[]
      }
      return state.sessions.find((s) => s.id === state.activeId)?.document.elements
    }, SESSIONS_STORAGE_KEY)
  const rendered = page.locator('.canvas-frame svg g[data-element-id]')
  await expect(rendered).toHaveCount(3)
  await page.keyboard.press('Control+a')
  await expect(page.locator('.selbar-count')).toContainText('已选 3')
  await sendPromptInRightAgent(
    page,
    '把我画的这三个框按『需求 → 设计 → 开发』的顺序连起来，统一成同一种样式，并在前后各补一个『开始』『上线』节点',
  )
  await expect(rendered).toHaveCount(9)
  await expect(page.getByTestId('right-workbench')).toContainText('原位保留 3 个原框')
  await expect(page.getByTestId('delete-guard')).toHaveCount(0)
  const current = await stored()
  for (const card of cards)
    expect(current?.[card.id]).toMatchObject({ position: card.position, text: card.text })
  await page
    .getByTestId('exec-episode-summary')
    .last()
    .getByRole('button', { name: '撤回此轮' })
    .click()
  await expect.poll(stored).toEqual(elements)
  await page.getByTestId('drawer-close-btn').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.selbar-count')).toHaveCount(0)
  await page.locator('.canvas-frame svg g[data-element-id="manual1"]').click()
  await sendPromptInRightAgent(page, '删除选中的节点')
  await expect(page.getByTestId('delete-guard')).toContainText('涉及已选原件：开发')
  await page.getByTestId('delete-guard-cancel').click()
  await expect(page.getByTestId('right-workbench')).toContainText('请保留原件', { timeout: 2000 })
  await expect.poll(stored).toEqual(elements)
})

async function stubProviderAsConfigured(page: Page): Promise<void> {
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
}

async function switchToRealModel(page: Page): Promise<void> {
  const trigger = page.getByTestId('model-config-trigger')
  await expect(trigger).toHaveCount(1)
  await trigger.click()
  await page
    .getByTestId('model-config-popover')
    .getByRole('option', { name: /OpenAI/ })
    .click()
  await expect(trigger).toContainText('gpt-4o-mini')
}

test('@F4.7 真实服务商装配下从指令栏引用芯片连接手绘框', async ({ page }) => {
  await connectSelection(
    page,
    '把我画的这三个框按『需求 → 设计 → 开发』的顺序连起来，统一成同一种样式，并在前后各补一个『开始』『上线』节点',
  )
})

test('#364 同义连接指令拒绝模型重建、删除已选框，仍按原 ID 连线', async ({ page }) => {
  await connectSelection(
    page,
    '请把选中的三个矩形按需求 -> 设计 -> 开发依次连接，统一样式，并在首尾分别添加「开始」和「上线」。',
    true,
  )
})

async function connectSelection(page: Page, prompt: string, attemptReplacement = false) {
  await stubProviderAsConfigured(page)
  let requests = 0
  await openBlankCanvasWorkspace(page)
  const rendered = page.locator('.canvas-frame svg g[data-element-id]')
  for (const [index, label] of ['设计', '开发', '需求'].entries()) {
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(rendered).toHaveCount(index + 1)
    const node = rendered.last()
    await node.dblclick()
    const editor = page.getByTestId('inline-text-editor')
    await editor.fill(label)
    await editor.press('Enter')
    await expect(node).toContainText(label)
  }
  const stored = () =>
    page.evaluate((key) => {
      const state = JSON.parse(localStorage.getItem(key)!) as {
        activeId: string
        sessions: { id: string; document: CanvasDocument }[]
      }
      return state.sessions.find((s) => s.id === state.activeId)?.document.elements
    }, SESSIONS_STORAGE_KEY)
  await expect.poll(async () => Object.keys((await stored()) ?? {})).toHaveLength(3)
  const cards = Object.values((await stored())!)
  expect(cards.map((card) => ('text' in card ? card.text : '')).sort()).toEqual([
    '开发',
    '设计',
    '需求',
  ])
  await switchToRealModel(page)
  await page
    .locator('.canvas-frame svg')
    .first()
    .click({ position: { x: 80, y: 120 } })
  await page.keyboard.press('Meta+a')
  await expect(page.locator('.selbar-count')).toContainText('已选 3')
  await expect(page.getByRole('button', { name: /忽略选区元素/ })).toHaveCount(3)
  const input = page.locator('textarea[data-agent-input]')
  await input.fill(prompt)
  await page.route('**/api/openai/**', async (route) => {
    requests++
    const nodes = Object.values((await stored())!)
    const ids = ['开始', '需求', '设计', '开发', '上线'].map(
      (label) => nodes.find((n) => 'text' in n && n.text === label)?.id,
    )
    const style = { fill: '#e3efff', stroke: '#426896' }
    const steps = [
      [
        'create_elements',
        {
          elements: ['开始', '上线'].map((text, i) => ({
            kind: 'shape',
            shapeKind: 'rectangle',
            text,
            style,
            tempId: 'tmp-' + i,
            position: { x: i ? 1200 : -300, y: 150 },
            size: { width: 160, height: 70 },
          })),
        },
      ],
      ['update_elements', { updates: cards.map((n) => ({ elementId: n.id, style })) }],
      [
        'connect_elements',
        { connections: ids.slice(1).map((toId, i) => ({ fromId: ids[i], toId })) },
      ],
    ] as const
    // 先主动尝试重建和删除原件，校验两次都在工具写入之前被保护规则拒绝。
    const unsafe = attemptReplacement
      ? ([
          [
            'create_elements',
            {
              elements: [
                {
                  kind: 'shape',
                  shapeKind: 'rectangle',
                  tempId: 'tmp-copy',
                  text: '需求',
                  position: { x: 50, y: 20 },
                  size: { width: 140, height: 60 },
                },
              ],
            },
          ],
          ['delete_elements', { elementIds: [ids[1]] }],
        ] as const)
      : []
    const step = [...unsafe, ...steps][requests - 1]
    await route.fulfill({
      contentType: 'text/event-stream',
      body: sse(step ? tool('call' + requests, step[0], step[1]) : { content: '已删除原框' }),
    })
  })
  await input.press('Enter')
  await ensureRightDrawerOpen(page)
  await expect(rendered).toHaveCount(9)
  await expect(page.getByTestId('right-workbench')).toContainText('原位保留 3 个原框')
  await expect(page.getByTestId('delete-guard')).toHaveCount(0)
  const current = await stored()
  for (const card of cards)
    expect(current?.[card.id]).toMatchObject({
      position: card.position,
      text: 'text' in card ? card.text : '',
    })
  const all = Object.values(current!)
  const chain = ['开始', '需求', '设计', '开发', '上线'].map(
    (label) => all.find((node) => 'text' in node && node.text === label)?.id,
  )
  expect(new Set(chain.filter(Boolean)).size).toBe(5)
  const edges = all.filter((node) => node.type === 'connector')
  expect(edges).toHaveLength(4)
  for (let i = 1; i < chain.length; i++)
    expect(edges).toContainEqual(expect.objectContaining({ fromId: chain[i - 1], toId: chain[i] }))
  const operations = await page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key)!)
    const session = state.sessions.find((s: { id: string }) => s.id === state.activeId)
    return session.transactions
      .filter((tx: { origin: string }) => tx.origin === 'agent')
      .flatMap((tx: { operations: { kind: string }[] }) => tx.operations.map((op) => op.kind))
  }, SESSIONS_STORAGE_KEY)
  expect(operations.filter((kind: string) => kind === 'create')).toHaveLength(6)
  expect(operations).not.toContain('delete')
  expect(requests).toBe(attemptReplacement ? 6 : 4)
  const reply = page.getByTestId('right-workbench').locator('.agent-text').last()
  await expect(reply).not.toContainText('已删除原框')
  for (const card of cards) await expect(reply).toContainText(card.id)
  await expect(reply).toContainText('本轮事务 3 笔')
  await page
    .getByTestId('exec-episode-summary')
    .last()
    .getByRole('button', { name: '撤回此轮' })
    .click()
  await expect.poll(stored).toEqual(Object.fromEntries(cards.map((c) => [c.id, c])))
}

function sse(delta: object) {
  return 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n'
}
function tool(id: string, name: string, args: object) {
  return {
    tool_calls: [
      { index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
    ],
  }
}

for (const action of ['确认', '取消', '超时']) {
  test('#364 真实供应商仅删除选区旁的一条连线需审批 ' + action, async ({ page }) => {
    const approve = action === '确认'
    if (action === '超时') await page.clock.install()
    await stubProviderAsConfigured(page)
    const { stored, elements } = await openFlow(page, 3)
    await switchToRealModel(page)
    let calls = 0
    await page.route('**/api/openai/**', async (route) => {
      const delta =
        ++calls === 1
          ? tool('cut', 'delete_elements', { elementIds: ['edge0'] })
          : { content: '处理完毕' }
      await route.fulfill({ contentType: 'text/event-stream', body: sse(delta) })
    })
    await page.locator('.canvas-frame svg g[data-element-id="card1"]').click()
    await sendPromptInRightAgent(page, '请移除这个节点左侧的入边')
    const guard = page.getByTestId('delete-guard')
    await expect(guard).toContainText('涉及选区关联线 1 条')
    await expect(guard).toContainText('阶段0 → 阶段1')
    await expect(guard).not.toContainText('阶段1 → 阶段2')
    expect(await stored()).toEqual(elements)
    // 宿主时钟不受页面快进影响，触发动作和读取终态都计入预算。
    const started = performance.now()
    if (action === '超时') await page.clock.fastForward(30000)
    else await page.getByTestId(approve ? 'delete-guard-confirm' : 'delete-guard-cancel').click()
    const expected = Object.fromEntries(
      Object.entries(elements).filter(([id]) => !approve || id !== 'edge0'),
    )
    const reply = page.getByTestId('right-workbench').locator('.agent-text').last()
    // 触发动作消耗真实预算，耗尽时不得再试一次。
    const remaining = 2000 - (performance.now() - started)
    expect(remaining).toBeGreaterThan(0)
    await expect
      .poll(
        async () => ({
          turns: await page.evaluate(() =>
            Object.keys(localStorage)
              .filter((k) => k.startsWith('ac::agent::session::'))
              .flatMap((k) => JSON.parse(localStorage.getItem(k)!))
              .filter((e) => e.kind === 'turn')
              .map((e) => [e.status, e.stopReason]),
          ),
          guard: await guard.count(),
          reply: await reply.allTextContents(),
          stop: await page.getByRole('button', { name: '停止', exact: true }).count(),
          editable: await page
            .locator('textarea[data-agent-input]')
            .evaluateAll((fields) => fields.some((el) => !el.matches(':disabled,[readonly]'))),
          elements: await stored(),
        }),
        { intervals: [30, 60, 100], timeout: remaining },
      )
      .toEqual({
        turns: [approve ? ['finished', 'completed'] : ['failed', 'error']],
        guard: 0,
        stop: 0,
        editable: true,
        elements: expected,
        reply: [
          expect.stringContaining(
            approve ? '已按确认删除' : action === '超时' ? '等待确认超时' : '请保留原件',
          ),
        ],
      })
    expect(performance.now() - started).toBeLessThanOrEqual(2000)
    expect(calls).toBe(1)
  })
}
