import { expect, test, type Page } from '@playwright/test'
import { runBeforeToolCallWaterfall } from '../../src/agent/harness/middleware'
import {
  AGENT_SESSION_STORAGE_PREFIX,
  filterValidSessionEvents,
} from '../../src/agent/session/storage'
import { createAppAssembly } from '../../src/app/assembly'
import { createCanvasStore } from '../../src/canvas/store'
import type { CanvasElement } from '../../src/shared/element'
import type { ToolExecutionResult } from '../../src/shared/tool-protocol'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

function card(
  id: string,
  text: string,
  x: number,
  y: number,
  width = 180,
  height = 70,
): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    text,
    position: { x, y },
    size: { width, height },
    style: {},
  }
}

type EditStep = (last: ToolExecutionResult | undefined) => {
  name: string
  input: Record<string, unknown>
}

/** 使用实际工具输入重放整轮事务，浏览器读取提交后的文档。 */
async function edit(
  page: Page,
  cards: CanvasElement[],
  input: string,
  steps: EditStep[],
  mentionedIds: readonly string[] = [],
) {
  const store = createCanvasStore()
  store.applyTransaction({
    id: 'seed',
    episode: 'seed',
    origin: 'user',
    actorId: 'user',
    hlc: { physical: 1, counter: 0 },
    operations: cards.map((element) => ({ kind: 'create', element })),
  })
  const { panelDeps } = createAppAssembly(store)
  const plugins = panelDeps.plugins!
  const turnId = 'edit'
  const episode = 'changes'
  for (const plugin of plugins) {
    plugin.onEvent?.({ kind: 'turn-started', input, turnId, mentionedIds })
    plugin.onEvent?.({ kind: 'episode-started', turnId, episode })
  }
  const results: ToolExecutionResult[] = []
  for (const [index, step] of steps.entries()) {
    const request = step(results.at(-1))
    const call = { toolName: request.name, callId: `edit-${index}`, input: request.input }
    const decision = await runBeforeToolCallWaterfall(plugins, {
      turnId,
      episode,
      input,
      call,
      step: index + 1,
    })
    results.push(
      decision.kind === 'block'
        ? decision.result
        : await panelDeps.executeTool(decision.call, episode),
    )
  }
  for (const plugin of plugins) plugin.onEvent?.({ kind: 'turn-finished', turnId })
  const snapshot = store.getSnapshot()
  await openSeededCanvasWorkspace(page, snapshot)
  return { results, document: snapshot.document, transactions: snapshot.transactions.slice(1) }
}

function update(...updates: Record<string, unknown>[]) {
  return { name: 'update_elements', input: { updates } }
}

function receipt(result: ToolExecutionResult | undefined) {
  if (!result?.ok) throw new Error(result?.message ?? '缺少工具回执')
  return result
}

test('@F4.1 场景 09：要求展开原泳道时，模型收到每一行可用的原单元格', async ({ page }) => {
  const cards: CanvasElement[] = [
    {
      id: 'stage',
      type: 'text',
      text: '④ 多轮修改',
      position: { x: 400, y: 40 },
      size: { width: 180, height: 40 },
      style: {},
    },
    card('first', '用户行为', 100, 120),
    card('actions', '尝试改色', 400, 120),
    card('second', '系统响应', 100, 240),
    card('replies', '显示预览', 400, 240),
  ]
  const details = [
    { kind: 'shape', tempId: 'tmp-action', text: '指定改色区域', anchorId: 'actions' },
    { kind: 'shape', tempId: 'tmp-reply', text: '只显示选区预览', anchorId: 'replies' },
  ]
  const prompt = '重点展开多轮修改阶段，保持泳道对齐'
  const { results, document, transactions } = await edit(page, cards, prompt, [
    () => ({ name: 'create_elements', input: { layout: 'grid', elements: details } }),
    () => ({ name: 'create_elements', input: { insertMode: 'swimlane', elements: details } }),
  ])
  expect(results[0]).toMatchObject({
    ok: false,
    message: expect.stringMatching(/swimlane.*actions.*replies/),
  })
  expect(transactions).toHaveLength(1)
  await expect(page.locator('.canvas-frame')).toContainText('只显示选区预览')
  const additions = Object.values(document.elements).filter(
    (n) => !cards.some((c) => c.id === n.id),
  )
  expect(additions.map((n) => n.position.x)).toEqual([400, 400])
  expect(additions[0]!.position.y).toBeLessThan(document.elements.replies!.position.y)
  expect(additions[1]!.position.y).toBeGreaterThan(document.elements.replies!.position.y)
})

test('@F4.1 场景 16：双栏点名后拒绝越界写入及后续跨栏搬动，回执只含真实操作', async ({
  page,
  context,
}) => {
  const cards = [
    card('left', '改造前', 60, 60, 620, 760),
    card('right', '改造后', 720, 60, 1120, 760),
    card('mysql', '单库 MySQL 行锁竞争（瓶颈）', 470, 600),
    card('redis', 'Redis Lua 预扣库存', 720, 470),
    card('kafka', 'Kafka 削峰', 940, 620),
  ]
  const composer = await context.newPage()
  await openSeededCanvasWorkspace(composer, {
    document: {
      ...createCanvasStore().getDocument(),
      elements: Object.fromEntries(cards.map((c) => [c.id, c])),
    },
  })
  const input = composer.locator('textarea[data-agent-input]')
  await composer.locator('.canvas-frame [data-element-id="mysql"]').click()
  await expect(composer.getByRole('button', { name: /忽略选区元素.*MySQL/ })).toBeVisible()
  for (const id of ['redis', 'kafka']) {
    await input.fill('@')
    await composer.getByTestId('mention-option-' + id).click()
    await expect(composer.getByTestId('mention-chip-' + id)).toBeVisible()
  }
  await input.fill('只针对这两个节点补充细节，绝不要动左侧改造前区域和其他无关节点')
  await input.press('Enter')
  await composer.waitForFunction(
    (prefix) => Object.keys(localStorage).some((key) => key.startsWith(prefix)),
    AGENT_SESSION_STORAGE_PREFIX,
  )
  const entries = await composer.evaluate(
    (prefix) =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith(prefix))
        .flatMap((key) => JSON.parse(localStorage.getItem(key)!)),
    AGENT_SESSION_STORAGE_PREFIX,
  )
  const user = filterValidSessionEvents(entries).find((event) => event.kind === 'user')
  if (!user) throw new Error('缺少本轮指令')
  expect(user.mentionedIds).toEqual(['redis', 'kafka'])
  await composer.close()
  const steps: EditStep[] = [
    () => update({ elementId: 'mysql', position: { x: 470, y: 714 } }),
    () => update({ elementId: 'redis', text: 'Redis Lua 原子预扣' }),
    () => ({
      name: 'create_elements',
      input: {
        elements: [
          {
            tempId: 'tmp-lua',
            kind: 'text',
            text: '防超卖：定时回补库存',
            size: { width: 190, height: 40 },
            position: { x: 470, y: 560 },
          },
          {
            tempId: 'tmp-dlq',
            kind: 'text',
            text: '死信队列降级告警',
            size: { width: 190, height: 40 },
            anchorId: 'kafka',
            position: { x: 470, y: 586 },
          },
        ],
      },
    }),
    (last) => update({ elementId: receipt(last).affectedIds[0], position: { x: 470, y: 560 } }),
  ]
  const { results, document, transactions } = await edit(
    page,
    cards,
    user.text,
    steps,
    user.mentionedIds,
  )
  expect(results[0]).toMatchObject({ ok: false, message: expect.stringMatching(/MySQL.*未写入/) })
  expect(receipt(results[1])).toMatchObject({
    affectedIds: ['redis'],
    output: { actualNonMentionedIds: [] },
  })
  const notes = receipt(results[2]!)
  expect(notes.output).toMatchObject({
    actualNonMentionedIds: [],
    scopeWarnings: [expect.stringContaining('Redis'), expect.stringContaining('Kafka')],
  })
  expect(results[3]).toMatchObject({
    ok: false,
    message: expect.stringMatching(/跨越原分栏.*未写入/),
  })
  expect(transactions).toHaveLength(2)
  await page.reload()
  await expect(page.locator('.canvas-frame [data-element-id="redis"]')).toContainText(
    'Redis Lua 原子预扣',
  )
  for (const original of cards.filter((c) => c.id !== 'redis'))
    expect(document.elements[original.id]).toEqual(original)
  expect(notes.affectedIds).toHaveLength(2)
  for (const id of notes.affectedIds) {
    const bounds = await page
      .locator('.canvas-frame [data-element-id="' + id + '"]')
      .evaluate((g) => {
        const { x, width } = (g as SVGGElement).getBBox()
        return [x, x + width] as const
      })
    expect(bounds[0]).toBeGreaterThan(720)
    expect(bounds[1]).toBeLessThan(1840)
  }
})

test('@F4.1 场景 19：替换晚餐时保留次日景点，在原餐次卡片上补价', async ({ page }) => {
  const dinner = { elementId: 'dinner', text: '19:30 不辣汤锅 人均约 80 元' }
  const { results, transactions } = await edit(
    page,
    [
      card('dinner', '19:30 火锅或串串', 100, 100, 320),
      card('panda', '08:30 熊猫基地', 500, 100, 320),
      card('lunch', '12:30 素斋', 900, 100, 320),
    ],
    '把周六晚上的重辣火锅换成地道不辣的川菜或汤锅，再顺手标一下每顿大概人均多少钱',
    [
      () => update(dinner, { elementId: 'panda', text: '18:00 不辣川菜 人均 55 元' }),
      () => update({ elementId: 'dinner', text: '19:30 不辣汤锅' }),
      () => update(dinner, { elementId: 'lunch', text: '12:30 素斋 人均约 30 元' }),
    ],
  )
  expect(results[0]).toMatchObject({
    ok: false,
    message: expect.stringMatching(/时刻.*未写入.*dinner/),
  })
  expect(results[1]).toMatchObject({ ok: false, message: expect.stringContaining('人均费用') })
  const frame = page.locator('.canvas-frame')
  await expect(frame.locator('[data-element-id="dinner"]')).toContainText('人均约 80 元')
  await expect(frame.locator('[data-element-id="lunch"]')).toContainText('人均约 30 元')
  await expect(frame.locator('[data-element-id="panda"]')).toContainText('08:30 熊猫基地')
  expect(transactions).toHaveLength(1)
})

test('@F4.1 场景 23：在原有候选卡上圈出推荐', async ({ page }) => {
  const { results } = await edit(
    page,
    [card('air', 'Air 15', 100, 100), card('pro', 'Pro 14', 400, 100)],
    '在图上直接圈出最终选哪款最不后悔',
    [
      () => ({
        name: 'create_elements',
        input: {
          layout: 'grid',
          elements: [{ tempId: 'tmp-recommend', kind: 'shape', text: '推荐 Air 15' }],
        },
      }),
      () => ({ name: 'update_elements', input: { highlightPath: ['air'], updates: [] } }),
    ],
  )
  expect(results[0]).toMatchObject({ ok: false, message: expect.stringContaining('highlightPath') })
  await expect(
    page.locator('.canvas-frame [data-element-id="air"] [stroke-width="2.5"]'),
  ).toBeVisible()
  await expect(page.locator('.canvas-frame [data-layer="nodes"] [data-element-id]')).toHaveCount(2)
})
