/**
 * issue #165 供应商请求失败的错误引导（@F9.23）：
 * 1) 真实模型未配置 Key（同源代理返回 401 + 中文说明）：错误气泡说明原因与服务端原文，「打开设置」把设置抽屉定位到
 *    供应商配置，「复制错误详情」包含状态码与原始错误文本，「重试」仍然发起下一轮请求；
 * 2) 404 / 429 / 5xx / 网络断开各有可读文案与建议动作，且不提供设置入口；
 * 3) 8 套主题预设下气泡文字与操作按钮对比度都不低于 4.5:1，气泡内可见文字不小于 12px。
 *
 * 全程不调用外部模型：供应商配置接口与模型代理接口都只在本次测试的页面内拦截，不写服务端配置。
 */

import { expect, test, type Page } from '@playwright/test'
import {
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument } from '../../../src/shared/element'
import type { AgentSessionEvent } from '../../../src/agent/session/types'
import { agentSessionStorageKey } from '../../../src/agent/session/storage'
import { THEME_PRESETS } from '../../../src/app/themePresets'
import {
  expectMinVisibleFontSize,
  expectTextContrastAtLeast,
  switchThemePreset,
} from '../../helpers/a11y'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
  SESSIONS_STORAGE_KEY,
} from '../../helpers/workbench'

const AUTH_HEADLINE = 'API Key 未配置或无效，请到设置 → 连接大模型供应商填写'
const AUTH_SUGGESTION =
  '建议：点「打开设置」，在「连接大模型供应商」里填写 API Key 并保存，然后重试'
/** 同源代理在没有 API Key 时返回的响应体（src/server/provider-proxy.ts） */
const SERVER_DETAIL = 'OPENAI_API_KEY 未配置'
const DETAIL_LINE = `服务端返回（HTTP 401）：${SERVER_DETAIL}`

type ProxyReply =
  | { readonly kind: 'http'; readonly status: number; readonly body: string }
  | { readonly kind: 'offline' }

/** 仅在本页面内把「服务端供应商配置」替换为已配置的真实模型，使模式选择器出现真实模型候选 */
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

/** 拦截模型代理接口：记录每次请求，按测试需要返回指定响应或直接断开连接 */
async function interceptProviderProxy(page: Page): Promise<{
  readonly calls: string[]
  readonly replyWith: (reply: ProxyReply) => void
}> {
  let reply: ProxyReply = {
    kind: 'http',
    status: 401,
    body: JSON.stringify({ error: SERVER_DETAIL }),
  }
  const calls: string[] = []
  await page.route('**/api/openai/**', async (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${new URL(request.url()).pathname}`)
    if (reply.kind === 'offline') {
      await route.abort('connectionfailed')
      return
    }
    await route.fulfill({
      status: reply.status,
      contentType: 'application/json',
      body: reply.body,
    })
  })
  return { calls, replyWith: (next) => void (reply = next) }
}

/** 用页面内替身接管剪贴板，记录写入内容（系统剪贴板在并行执行时会被多个用例互相覆盖） */
async function stubClipboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const writes: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          writes.push(text)
          return Promise.resolve()
        },
      },
    })
    ;(window as unknown as { __e2eClipboardWrites: string[] }).__e2eClipboardWrites = writes
  })
}

function readClipboardWrites(page: Page): Promise<string[]> {
  return page.evaluate(
    () => (window as unknown as { __e2eClipboardWrites: string[] }).__e2eClipboardWrites,
  )
}

/** 在输入区的模式选择器里切到真实模型 */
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

test.describe('F9 体验巡查修复回归 · issue #165 供应商请求失败的错误引导', () => {
  test('@F9.23 真实模型未配置 Key（401）：气泡说明原因与服务端原文，「打开设置」定位到供应商配置，「复制错误详情」含状态码与原文，「重试」可用', async ({
    page,
  }) => {
    await stubProviderAsConfigured(page)
    const proxy = await interceptProviderProxy(page)
    await stubClipboard(page)
    await openBlankCanvasWorkspace(page)
    await switchToRealModel(page)

    await sendPromptInRightAgent(page, '画一个两层流程图')

    // 请求打到同源代理的 chat/completions，并被 401 拦下
    await expect.poll(() => proxy.calls.length).toBe(1)
    expect(proxy.calls).toEqual(['POST /api/openai/chat/completions'])

    // 工作区同时挂着全屏对话视图（隐藏）与右侧协作舱，二者共用同一会话；这里只看右侧协作舱里可见的气泡
    const workbench = page.getByTestId('right-workbench')
    const bubbles = workbench.getByTestId('agent-error-bubble')
    await expect(bubbles).toHaveCount(1)
    const bubble = bubbles.first()
    await expect(bubble.getByText(AUTH_HEADLINE)).toBeVisible()
    await expect(bubble.getByText(AUTH_SUGGESTION)).toBeVisible()
    // 服务端返回的中文说明原样可见，并带上状态码；不再只剩「请求失败: HTTP 401」
    await expect(bubble.getByText(DETAIL_LINE)).toBeVisible()
    expect(await bubble.textContent()).not.toContain('请求失败')
    await expect(bubble.getByText('(可重试)')).toBeVisible()
    await expect(bubble.getByRole('button', { name: '打开设置' })).toHaveCount(1)
    await expect(bubble.getByRole('button', { name: '复制错误详情' })).toHaveCount(1)
    await expect(bubble.getByRole('button', { name: '重试' })).toHaveCount(1)

    // 浅色主题：新增文字与操作按钮对比度不低于 4.5:1，气泡内可见文字不小于 12px
    await expectTextContrastAtLeast(bubble.locator('.error-headline'), 4.5, {
      label: '错误气泡标题',
    })
    await expectTextContrastAtLeast(bubble.locator('.error-suggestion'), 4.5, {
      label: '错误气泡建议动作',
    })
    await expectTextContrastAtLeast(bubble.locator('.error-detail'), 4.5, {
      label: '错误气泡服务端原文',
    })
    await expectTextContrastAtLeast(bubble.getByRole('button', { name: '打开设置' }), 4.5, {
      label: '「打开设置」按钮',
    })
    await expectTextContrastAtLeast(bubble.getByRole('button', { name: '复制错误详情' }), 4.5, {
      label: '「复制错误详情」按钮',
    })
    const fontSizes = await expectMinVisibleFontSize(
      page,
      '[data-testid="right-workbench"] [data-testid="agent-error-bubble"]',
      12,
      '错误气泡',
    )
    expect(fontSizes.length).toBeGreaterThan(4)

    // 复制错误详情：写入剪贴板的文本包含状态码与原始错误文本
    await bubble.getByRole('button', { name: '复制错误详情' }).click()
    await expect(workbench.getByText('错误详情已复制')).toBeVisible()
    const copied = await readClipboardWrites(page)
    expect(copied).toHaveLength(1)
    expect(copied[0]).toContain(AUTH_HEADLINE)
    expect(copied[0]).toContain('状态码：HTTP 401')
    expect(copied[0]).toContain(`原始错误文本：${SERVER_DETAIL}`)
    expect(copied[0]).not.toContain('本轮已应用')

    // 打开设置：抽屉出现，供应商配置卡片与 API Key 输入框都在抽屉可视区内，键盘焦点落在 API Key 输入框
    await bubble.getByRole('button', { name: '打开设置' }).click()
    const drawer = page.getByTestId('settings-drawer')
    await expect(drawer).toBeVisible()
    await expect(
      drawer.getByTestId('provider-config-card').getByText('连接大模型供应商'),
    ).toBeVisible()
    const apiKeyInput = page.getByTestId('provider-api-key-input')
    await expect(apiKeyInput).toBeFocused()

    const [bodyBox, cardBox, inputBox] = await Promise.all([
      page.locator('.settings-body').boundingBox(),
      page.getByTestId('provider-config-card').boundingBox(),
      apiKeyInput.boundingBox(),
    ])
    expect(bodyBox).not.toBeNull()
    expect(cardBox).not.toBeNull()
    expect(inputBox).not.toBeNull()
    const inputTop = inputBox!.y
    const inputBottom = inputBox!.y + inputBox!.height
    expect(inputTop).toBeGreaterThanOrEqual(bodyBox!.y - 1)
    expect(inputBottom).toBeLessThanOrEqual(bodyBox!.y + bodyBox!.height + 1)
    expect(cardBox!.y).toBeLessThanOrEqual(inputTop)
    expect(cardBox!.y).toBeGreaterThanOrEqual(bodyBox!.y - cardBox!.height)

    // 关闭抽屉后点「重试」：行为不变，仍然用上一轮输入再发一次请求
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await bubble.getByRole('button', { name: '重试' }).click()
    await expect.poll(() => proxy.calls.length).toBe(2)
    await expect(bubbles).toHaveCount(2)
    await expect(bubbles.last().getByText(DETAIL_LINE)).toBeVisible()
    // 重试复用上一轮输入：用户消息不重复
    await expect(workbench.getByText('画一个两层流程图', { exact: true })).toHaveCount(1)
  })

  test('@F9.23 模型不存在（404）、限流（429）、服务端故障（5xx）与网络断开各有可读文案与建议动作，不提供设置入口', async ({
    page,
  }) => {
    await stubProviderAsConfigured(page)
    const proxy = await interceptProviderProxy(page)
    await openBlankCanvasWorkspace(page)
    await switchToRealModel(page)
    // 只看右侧协作舱里可见的气泡（全屏对话视图与协作舱共用同一会话，前者隐藏挂在文档里）
    const bubbles = page.getByTestId('right-workbench').getByTestId('agent-error-bubble')

    const cases: ReadonlyArray<{
      readonly label: string
      readonly reply: ProxyReply
      readonly headline: string
      readonly suggestion: string
      readonly detail: RegExp
    }> = [
      {
        label: '模型不存在',
        reply: {
          kind: 'http',
          status: 404,
          body: JSON.stringify({
            error: { message: 'The model `gpt-4o-mini-x` does not exist', code: 'model_not_found' },
          }),
        },
        headline: '模型不存在，或当前供应商不提供这个模型',
        suggestion: '建议：到设置 → 连接大模型供应商检查默认模型名称是否填写正确',
        detail: /^服务端返回（HTTP 404）：The model `gpt-4o-mini-x` does not exist$/,
      },
      {
        label: '限流',
        reply: {
          kind: 'http',
          status: 429,
          body: JSON.stringify({ error: { message: 'Rate limit reached' } }),
        },
        headline: '请求过于频繁，或调用额度已用完',
        suggestion: '建议：稍等片刻后点「重试」',
        detail: /^服务端返回（HTTP 429）：Rate limit reached$/,
      },
      {
        label: '服务端故障',
        reply: {
          kind: 'http',
          status: 503,
          body: JSON.stringify({ error: 'upstream unavailable' }),
        },
        headline: '大模型服务暂时不可用',
        suggestion: '建议：稍后点「重试」；持续失败时查看供应商的服务状态',
        detail: /^服务端返回（HTTP 503）：upstream unavailable$/,
      },
      {
        label: '网络断开',
        reply: { kind: 'offline' },
        headline: '无法连接到大模型服务',
        suggestion: '建议：检查网络连接后点「重试」',
        detail: /^连接失败：.+/,
      },
    ]

    let requests = 0
    let seen = 0
    for (const [index, testCase] of cases.entries()) {
      const where = `【${testCase.label}】`
      proxy.replyWith(testCase.reply)
      await sendPromptInRightAgent(page, `第 ${index + 1} 次请求`)
      seen += 1
      requests += testCase.label === '服务端故障' ? 2 : 1

      await expect(bubbles, where).toHaveCount(seen)
      await expect.poll(() => proxy.calls.length, where).toBe(requests)
      const bubble = bubbles.last()
      await expect(bubble.getByText(testCase.headline), `${where}可读文案`).toBeVisible()
      await expect(bubble.getByText(testCase.suggestion), `${where}建议动作`).toBeVisible()
      await expect(bubble.getByText(testCase.detail), `${where}服务端原文`).toBeVisible()
      // 只有 401 / 403 才提供设置入口；复制与重试对其余失败同样可用
      await expect(bubble.getByRole('button', { name: '打开设置' }), where).toHaveCount(0)
      await expect(bubble.getByRole('button', { name: '复制错误详情' }), where).toHaveCount(1)
      await expect(bubble.getByRole('button', { name: '重试' }), where).toHaveCount(1)
    }
    expect(proxy.calls).toEqual([
      'POST /api/openai/chat/completions',
      'POST /api/openai/chat/completions',
      'POST /api/openai/chat/completions',
      'POST /api/openai/chat/completions',
      'POST /api/openai/chat/completions',
    ])
  })

  test('@F9.23 8 套主题预设下错误气泡的文字与操作按钮对比度都不低于 4.5:1，可见文字不小于 12px', async ({
    page,
  }) => {
    await stubProviderAsConfigured(page)
    await interceptProviderProxy(page)
    await openBlankCanvasWorkspace(page)
    await switchToRealModel(page)

    await sendPromptInRightAgent(page, '画一个两层流程图')

    const bubble = page.getByTestId('right-workbench').getByTestId('agent-error-bubble')
    await expect(bubble).toHaveCount(1)
    await expect(bubble.getByText(DETAIL_LINE)).toBeVisible()
    const appShell = page.locator('.app-shell')
    expect(THEME_PRESETS).toHaveLength(8)

    for (const preset of THEME_PRESETS) {
      const where = `${preset.name}（${preset.id}）`
      await switchThemePreset(page, preset.id)
      await expect(appShell).toHaveAttribute('data-theme', preset.polarity)

      const headline = await expectTextContrastAtLeast(bubble.locator('.error-headline'), 4.5, {
        label: `${where} 错误气泡标题`,
      })
      await expectTextContrastAtLeast(bubble.locator('.error-suggestion'), 4.5, {
        label: `${where} 错误气泡建议动作`,
      })
      await expectTextContrastAtLeast(bubble.locator('.error-detail'), 4.5, {
        label: `${where} 错误气泡服务端原文`,
      })
      for (const name of ['打开设置', '复制错误详情', '重试']) {
        await expectTextContrastAtLeast(bubble.getByRole('button', { name }), 4.5, {
          label: `${where}「${name}」按钮`,
        })
      }
      expect(headline.ratio, `${where} 标题对比度`).toBeGreaterThan(4.5)
    }

    await expectMinVisibleFontSize(
      page,
      '[data-testid="right-workbench"] [data-testid="agent-error-bubble"]',
      12,
      '错误气泡',
    )
  })
})

test('@F4.5 #363 请求开始 5 秒后切换画布，切回后可重试且目标无写入', async ({ page }) => {
  await stubProviderAsConfigured(page)
  const prompt = '画一张 10 个节点的双十一大促备战流程图，带 2 个判断分支'
  const requests: { prompt: string | undefined; repair: boolean }[] = []
  let release!: () => void
  const paused = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/openai/**', async (route) => {
    const { messages } = route.request().postDataJSON() as {
      messages: { role: string; content: string }[]
    }
    const attempt = requests.push({
      prompt: messages.filter((m) => m.role === 'user').at(-1)?.content,
      repair: messages.some((m) => m.role === 'system' && m.content.includes('核查项包括')),
    })
    if (attempt === 1) await paused
    await route
      .fulfill({
        contentType: 'text/event-stream',
        body:
          'data: ' +
          JSON.stringify({
            choices: [{ delta: { content: attempt === 1 ? '过期响应' : '重试请求已恢复' } }],
          }) +
          '\n\ndata: [DONE]\n\n',
      })
      .catch(() => {})
  })
  const cards = Array.from({ length: 32 }, (_, i) => ({
    ...buildShapeElement({ x: (i % 8) * 180, y: Math.floor(i / 8) * 120 }, 'rectangle', '团队' + i),
    id: 'team-' + i,
  }))
  const elements = Object.fromEntries(cards.map((card) => [card.id, card]))
  const transactions = [buildUserCreateTransaction(cards)]
  await openSeededCanvasWorkspace(page, {
    document: { ...createEmptyCanvasDocument({ id: 'org-' + crypto.randomUUID() }), elements },
    transactions,
  })
  await page.locator('.topbar .doc-title-row h1').click()
  const title = page.getByLabel('重命名画布')
  await title.fill('已有目标画布')
  await title.press('Enter')
  const active = page.locator('.recent-item.active')
  const target = await active.getAttribute('data-canvas-id')
  await page
    .getByRole('complementary', { name: '工作区导航' })
    .getByRole('button', { name: '新建画布' })
    .click()
  await expect(active).not.toHaveAttribute('data-canvas-id', target!)
  const source = await active.getAttribute('data-canvas-id')
  await switchToRealModel(page)
  await sendPromptInRightAgent(page, prompt)
  await expect.poll(() => requests.length).toBe(1)
  // 复现 V3新增15 指定时序，保持首个请求未返回。
  await page.waitForTimeout(5000)
  await page.locator(`.recent-item[data-canvas-id="${target}"] .recent-name`).click()
  await expect(active).toHaveAttribute('data-canvas-id', target!)
  release()
  const rendered = page.locator('.canvas-frame svg g[data-element-id]')
  await expect(rendered).toHaveCount(32)
  // 对应原复现记录中切换后的 10 秒观察窗口。
  await page.waitForTimeout(10_000)
  await expect(rendered).toHaveCount(32)
  await page.locator(`.recent-item[data-canvas-id="${source}"] .recent-name`).click()
  await ensureRightDrawerOpen(page)
  const bubble = page.getByTestId('right-workbench').getByTestId('agent-error-bubble')
  await expect(bubble).toContainText('切换画布，生成已中断，本轮已应用 0 个事务')
  await assertStopped(page, source!)
  await page.reload()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('right-tab-agent').click()
  await expect(bubble).toContainText('切换画布，生成已中断，本轮已应用 0 个事务')
  await assertStopped(page, source!)
  await expect(page.getByTestId('exec-live-status')).toHaveCount(0)
  await expect(page.locator('.agent-text')).toHaveCount(0)
  await expect(rendered).toHaveCount(0)
  expect(await turnStatus(page, source!)).toBe('interrupted')
  expect(requests).toEqual([{ prompt, repair: false }])
  await bubble.getByRole('button', { name: '重试' }).click()
  // #371 对只返回文本的绘图请求在同一轮内补救一次，不能把补救误当作重复重试。
  await expect.poll(() => turnStatus(page, source!)).toBe('finished')
  const retried = await ledger(page, source!)
  expect(retried.ids).toEqual([])
  expect(retried.turns).toEqual([
    expect.objectContaining({ status: 'interrupted', writes: [] }),
    { status: 'finished', errors: [], writes: [] },
  ])
  await expect(page.locator('.agent-text')).toHaveCount(1)
  await expect(page.locator('.agent-text')).toContainText('本轮未改变画布')
  await expect(page.locator('.agent-text')).toContainText('尚未在画布上落实修改')
  await expect(page.getByTestId('right-workbench')).not.toContainText('过期响应')
  expect(requests).toEqual([
    { prompt, repair: false },
    { prompt, repair: false },
    { prompt, repair: true },
  ])
  const saved = await page.evaluate(
    (key) =>
      JSON.parse(localStorage.getItem(key)!).sessions as {
        id: string
        document: { elements: unknown }
        transactions: unknown[]
      }[],
    SESSIONS_STORAGE_KEY,
  )
  expect(saved.find((item) => item.id === source)).toMatchObject({ transactions: [] })
  expect(saved.find((item) => item.id === source)?.document.elements).toEqual({})
  const other = saved.find((item) => item.id === target)
  expect(other?.document.elements).toEqual(elements)
  expect(other?.transactions).toEqual(transactions)
})

async function assertStopped(page: Page, id: string) {
  await expect(page.locator('[data-role="streaming-ghost"], .streaming-cursor')).toHaveCount(0)
  await expect(page.getByTestId('exec-live-status')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0)
  await expect(page.locator('.agent-text')).toHaveCount(0)
  await expect(page.getByTestId('exec-timeline-node')).toHaveCount(0)
  await expect(
    page.getByTestId('agent-error-bubble').getByRole('button', { name: '重试' }),
  ).toBeVisible()
  const history = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? '[]') as AgentSessionEvent[],
    agentSessionStorageKey(id),
  )
  expect(history.filter((e) => e.kind === 'assistant' || e.kind === 'tool-call')).toHaveLength(0)
  expect(history.filter((e) => e.kind === 'turn')).toHaveLength(1)
}

async function ledger(page: Page, id: string) {
  return page.evaluate(
    ([key, storeKey]) => {
      const events = JSON.parse(localStorage.getItem(key!) ?? '[]') as AgentSessionEvent[]
      const state = JSON.parse(localStorage.getItem(storeKey!)!)
      const txs = state.sessions.find((s: { id: string }) => s.id === state.activeId)
        .transactions as { id: string }[]
      return {
        ids: txs.map((t) => t.id),
        turns: events
          .filter((e) => e.kind === 'turn')
          .map((turn) => {
            const own = events.filter((e) => e.turnId === turn.turnId)
            return {
              status: turn.status,
              errors: own.filter((e) => e.kind === 'error').map((e) => e.appliedTransactions),
              writes: own.flatMap((e) =>
                e.kind === 'tool-result' && e.result.ok && e.result.transaction
                  ? [e.result.transaction.id]
                  : [],
              ),
            }
          }),
      }
    },
    [agentSessionStorageKey(id), SESSIONS_STORAGE_KEY],
  )
}

async function turnStatus(page: Page, id: string) {
  return page.evaluate((key) => {
    const events = JSON.parse(localStorage.getItem(key) ?? '[]') as {
      kind: string
      status?: string
    }[]
    return events.filter((e) => e.kind === 'turn').at(-1)?.status
  }, agentSessionStorageKey(id))
}

for (const mode of ['网络中止', '网关 HTTP 504', '主动取消'] as const) {
  test('@F4.5 #363 ' + mode + ' 后退出运行并保留重试', async ({ page }) => {
    await stubProviderAsConfigured(page)
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/openai/**', async (route) => {
      if (mode === '网关 HTTP 504') return route.fulfill({ status: 504, body: 'Gateway Timeout' })
      if (mode === '主动取消') await hold
      await route.abort('aborted').catch(() => {})
    })
    await openBlankCanvasWorkspace(page)
    await switchToRealModel(page)
    const id = await page.locator('.recent-item.active').getAttribute('data-canvas-id')
    const started = page.waitForRequest('**/api/openai/**')
    await sendPromptInRightAgent(page, '画一张流程图')
    await started
    if (mode === '主动取消') {
      await page.getByRole('button', { name: '停止', exact: true }).first().click()
      release()
    }
    await expect
      .poll(() => turnStatus(page, id!), { timeout: 15000 })
      .toBe(mode === '主动取消' ? 'aborted' : 'failed')
    await expect(page.getByTestId('exec-live-status')).toHaveCount(0)
    await expect(page.getByTestId('agent-error-bubble')).toContainText('本轮已应用 0 个事务')
    await assertStopped(page, id!)
    await page.reload()
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()
    await assertStopped(page, id!)
    await expect(
      page.getByTestId('agent-error-bubble').getByRole('button', { name: '重试' }),
    ).toBeVisible()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(0)
  })
}

test('@F4.5 #363 部分写入后断网，重试复用真实 ID 且只提交新元素', async ({ page }) => {
  await stubProviderAsConfigured(page)
  let step = 0
  let replay = ''
  await page.route('**/api/openai/**', async (route) => {
    const n = ++step
    if (n === 2) return route.abort('connectionfailed')
    if (n === 4) replay = JSON.stringify(route.request().postDataJSON().messages)
    const delta =
      n > 4
        ? { content: '重试结束' }
        : {
            tool_calls: [
              {
                index: 0,
                id: 'step' + n,
                type: 'function',
                function: {
                  name: 'create_elements',
                  arguments: JSON.stringify({
                    elements: [
                      {
                        tempId: 'tmp-' + n,
                        kind: 'text',
                        text: n === 4 ? '新增阶段' : '保留阶段',
                        position: { x: n === 4 ? 240 : 0, y: 0 },
                        size: { width: 160, height: 60 },
                      },
                    ],
                  }),
                },
              },
            ],
          }
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
    })
  })
  await openBlankCanvasWorkspace(page)
  await switchToRealModel(page)
  await sendPromptInRightAgent(page, '画出保留阶段和新增阶段')
  const rendered = page.locator('.canvas-frame svg g[data-element-id]')
  const retry = page.getByTestId('agent-error-bubble').getByRole('button', { name: '重试' })
  await expect(retry).toBeVisible()
  await expect(rendered).toHaveCount(1)
  const id = await rendered.getAttribute('data-element-id')
  expect(id).toBeTruthy()
  const bubble = page.getByTestId('agent-error-bubble')
  await expect(bubble).toContainText('本轮已应用 1 个事务')
  await expect(bubble.getByTestId('error-copy-details')).toBeVisible()
  await page.reload()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('right-tab-agent').click()
  await expect(bubble).toContainText('本轮已应用 1 个事务')
  await expect(bubble.getByTestId('error-copy-details')).toBeVisible()
  await expect(page.getByTestId('model-config-trigger')).toContainText('gpt-4o-mini')
  const canvasId = await page.locator('.recent-item.active').getAttribute('data-canvas-id')
  const before = await ledger(page, canvasId!)
  expect(before.ids).toHaveLength(1)
  expect(before.turns).toEqual([{ status: 'failed', errors: [1], writes: before.ids }])
  await retry.click()
  await expect.poll(() => turnStatus(page, canvasId!)).toBe('finished')
  await expect(page.getByTestId('exec-live-status')).toHaveCount(0)
  const after = await ledger(page, canvasId!)
  expect(after.ids).toEqual([before.ids[0], expect.any(String)])
  expect(after.ids[1]).not.toBe(before.ids[0])
  expect(after.turns).toEqual([
    ...before.turns,
    { status: 'finished', errors: [], writes: [after.ids[1]] },
  ])
  expect(step).toBe(5)
  expect(replay).toContain('replayedIds')
  expect(replay).toContain(id!)
  await expect(rendered).toHaveCount(2)
  await expect(page.locator('[data-element-id="' + id + '"]').first()).toContainText('保留阶段')
  await expect(rendered.filter({ hasText: '新增阶段' })).toHaveCount(1)
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const state = JSON.parse(localStorage.getItem(key)!)
        return state.sessions.find((s: { id: string }) => s.id === state.activeId).transactions
          .length
      }, SESSIONS_STORAGE_KEY),
    )
    .toBe(2)
})

for (const suspended of [false, true]) {
  test(
    '@F4.5 #363 默认十分钟时限仅记录一次失败 ' + (suspended ? '休眠恢复' : '持续续租'),
    async ({ page }) => {
      await page.clock.install()
      await stubProviderAsConfigured(page)
      let release!: () => void
      const hold = new Promise<void>((ok) => {
        release = ok
      })
      await page.route('**/api/openai/**', async (route) => {
        await hold
        await route.abort('aborted').catch(() => {})
      })
      await openBlankCanvasWorkspace(page)
      await switchToRealModel(page)
      const id = await page.locator('.recent-item.active').getAttribute('data-canvas-id')
      const started = page.waitForRequest('**/api/openai/**')
      await sendPromptInRightAgent(page, '画一张流程图')
      await started
      try {
        // 大步快进模拟页面休眠，小步推进允许租约定时器持续续期。
        if (suspended) await page.clock.fastForward(590000)
        else for (let i = 0; i < 295; i++) await page.clock.fastForward(2000)
        await expect(page.getByRole('button', { name: '停止', exact: true }).first()).toBeVisible()
        for (let i = 0; i < 6; i++) await page.clock.fastForward(2000)
        await expect(page.getByTestId('agent-error-bubble')).toContainText('生成超时')
        await assertStopped(page, id!)
        const terminal = await page.evaluate(
          (key) =>
            (JSON.parse(localStorage.getItem(key) ?? '[]') as AgentSessionEvent[]).filter(
              (e) => e.kind === 'turn',
            ),
          agentSessionStorageKey(id!),
        )
        expect(terminal).toMatchObject([{ status: 'failed', stopReason: 'max_duration' }])
      } finally {
        release()
      }
    },
  )
}

for (const stream of ['工具参数', '文本'] as const) {
  test('@F4.5 #363 ' + stream + '流中断后清除可见预览，两张画布不发生写入', async ({ page }) => {
    await stubProviderAsConfigured(page)
    await page.addInitScript((mode) => {
      let interrupted = false
      const original = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (!url.includes('/api/openai/')) return original(input, init)
        // 第一项完整但整个工具参数仍未闭合，等待测试确认预览出现后再断流。
        const item = {
          kind: 'shape',
          shapeKind: 'rectangle',
          tempId: 'tmp-1',
          position: { x: 80, y: 120 },
          size: { width: 160, height: 72 },
          text: '未提交',
        }
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const part of ['{"elements":[', JSON.stringify(item) + ',']) {
              const delta =
                mode === '文本'
                  ? { content: '草稿片段' }
                  : {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'partial',
                          type: 'function',
                          function: { name: 'create_elements', arguments: part },
                        },
                      ],
                    }
              controller.enqueue(
                new TextEncoder().encode(
                  'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n',
                ),
              )
            }
            // 自动重试也模拟断流，避免测试制造一个永久挂起的新连接。
            if (interrupted) controller.error(new TypeError('本地模拟连接中断'))
            else
              window.addEventListener(
                'cut-response',
                () => {
                  interrupted = true
                  controller.error(new TypeError('本地模拟连接中断'))
                },
                { once: true },
              )
          },
        })
        return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
      }
    }, stream)
    const card = {
      ...buildShapeElement({ x: 40, y: 60 }, 'rectangle', '目标原件'),
      id: 'before-cut',
    }
    const elements = { [card.id]: card }
    const transactions = [buildUserCreateTransaction([card])]
    await openSeededCanvasWorkspace(page, {
      document: { ...createEmptyCanvasDocument({ id: 'cut-target' }), elements },
      transactions,
    })
    const active = page.locator('.recent-item.active')
    const target = await active.getAttribute('data-canvas-id')
    await page.locator('.new-canvas-btn').click()
    await expect(active).not.toHaveAttribute('data-canvas-id', target!)
    const source = await active.getAttribute('data-canvas-id')
    expect(source).toBeTruthy()
    expect(target).toBeTruthy()
    const snapshots = () =>
      page.evaluate(
        ({ key, ids }) => {
          const state = JSON.parse(localStorage.getItem(key)!)
          return ids.map((id) => {
            const canvas = state.sessions.find((s: { id: string }) => s.id === id)
            return {
              id: canvas.id,
              elements: canvas.document.elements,
              transactions: canvas.transactions,
            }
          })
        },
        { key: SESSIONS_STORAGE_KEY, ids: [source, target] },
      )
    const expected = [
      { id: source, elements: {}, transactions: [] },
      { id: target, elements, transactions },
    ]
    await expect.poll(snapshots).toEqual(expected)
    await switchToRealModel(page)
    await sendPromptInRightAgent(page, stream === '文本' ? '图上有几个元素？' : '画两个步骤框')
    const preview = page.locator(
      stream === '文本' ? '.streaming-cursor' : '[data-role="streaming-ghost"]',
    )
    await expect(preview.first()).toBeVisible()
    expect(await snapshots()).toEqual(expected)
    await page.evaluate(() => window.dispatchEvent(new Event('cut-response')))
    await expect.poll(() => turnStatus(page, source!)).toBe('failed')
    await expect(page.locator('[data-role="streaming-ghost"], .streaming-cursor')).toHaveCount(0)
    await expect(
      page.getByTestId('agent-error-bubble').getByRole('button', { name: '重试' }),
    ).toBeVisible()
    if (stream === '工具参数') await assertStopped(page, source!)
    expect(await snapshots()).toEqual(expected)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(0)
    await page.reload()
    await ensureRightDrawerOpen(page)
    await expect(page.locator('[data-role="streaming-ghost"], .streaming-cursor')).toHaveCount(0)
    expect(await snapshots()).toEqual(expected)
    expect(await turnStatus(page, source!)).toBe('failed')
  })
}
