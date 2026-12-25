/**
 * 运行中切换画布二次确认保护、会话隔离、重试去重与单步并发工具错误自纠 E2E 测试。
 * 全程拦截 `/api/settings/providers` 与 `/api/openai/**`，不发起真实外部模型请求。
 */

import { expect, test, type Page } from '@playwright/test'
import {
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  ensureRightDrawerOpen,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../helpers/workbench'

async function stubOpenAIProvider(page: Page): Promise<void> {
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
  await ensureRightDrawerOpen(page)
  const trigger = page.getByTestId('right-workbench').getByTestId('model-config-trigger')
  await trigger.click()
  await page
    .getByTestId('model-config-popover')
    .locator('[role="option"]')
    .filter({ hasNotText: /Mock/i })
    .first()
    .click()
}

function sseToolCalls(
  calls: readonly {
    readonly id: string
    readonly name: string
    readonly args: Record<string, unknown>
  }[],
): string {
  return (
    'data: ' +
    JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: calls.map((call, index) => ({
              index,
              id: call.id,
              type: 'function',
              function: {
                name: call.name,
                arguments: JSON.stringify(call.args),
              },
            })),
          },
          finish_reason: 'tool_calls',
        },
      ],
    }) +
    '\n\ndata: [DONE]\n\n'
  )
}

function sseText(text: string): string {
  return (
    'data: ' +
    JSON.stringify({
      choices: [{ delta: { content: text }, finish_reason: 'stop' }],
    }) +
    '\n\ndata: [DONE]\n\n'
  )
}

test.describe('运行中切换画布保护与重试稳定性', () => {
  test('运行中切换画布支持留在当前画布、停止并保留改动且切回重试不重复创建，以及停止并撤回本轮', async ({
    page,
  }) => {
    await stubOpenAIProvider(page)

    let releaseHangingStep!: () => void
    let hangingGate = new Promise<void>((resolve) => {
      releaseHangingStep = resolve
    })
    let reqCount = 0

    await page.route('**/api/openai/**', async (route) => {
      reqCount += 1
      const current = reqCount
      if (current === 1) {
        // 画布 A 第 1 轮第 1 步：创建节点 A
        await route.fulfill({
          contentType: 'text/event-stream',
          body: sseToolCalls([
            {
              id: 'call-a-1',
              name: 'create_elements',
              args: {
                elements: [
                  {
                    tempId: 'tmp-node-a',
                    kind: 'shape',
                    shapeKind: 'rectangle',
                    text: '阶段一节点',
                    position: { x: 100, y: 100 },
                    size: { width: 160, height: 64 },
                  },
                ],
              },
            },
          ]),
        })
        return
      }
      if (current === 2) {
        // 画布 A 第 1 轮第 2 步：挂起等待切画布触发确认弹窗
        await hangingGate
        await route
          .fulfill({
            contentType: 'text/event-stream',
            body: sseText('过期内容'),
          })
          .catch(() => {})
        return
      }
      if (current === 3) {
        // 画布 B 独立发送：验证 per-canvas Runtime 隔离，不冲突报错
        await route.fulfill({
          contentType: 'text/event-stream',
          body: sseText('目标画布独立回复成功'),
        })
        return
      }
      if (current === 4) {
        // 切回画布 A 点重试：重发相同创建 + 补充节点 B（节点 A 命中复放不重复创建）
        await route.fulfill({
          contentType: 'text/event-stream',
          body: sseToolCalls([
            {
              id: 'call-a-retry-1',
              name: 'create_elements',
              args: {
                elements: [
                  {
                    tempId: 'tmp-node-a',
                    kind: 'shape',
                    shapeKind: 'rectangle',
                    text: '阶段一节点',
                    position: { x: 100, y: 100 },
                    size: { width: 160, height: 64 },
                  },
                  {
                    tempId: 'tmp-node-b',
                    kind: 'shape',
                    shapeKind: 'rectangle',
                    text: '阶段二节点',
                    position: { x: 340, y: 100 },
                    size: { width: 160, height: 64 },
                  },
                ],
              },
            },
          ]),
        })
        return
      }
      if (current === 5) {
        await route.fulfill({
          contentType: 'text/event-stream',
          body: sseText('画布A重试补全完成'),
        })
        return
      }
      if (current === 6) {
        // 第二场景：画布 C 提交 1 笔创建后挂起，测试「停止并撤回本轮」
        await route.fulfill({
          contentType: 'text/event-stream',
          body: sseToolCalls([
            {
              id: 'call-c-1',
              name: 'create_elements',
              args: {
                elements: [
                  {
                    tempId: 'tmp-node-c',
                    kind: 'shape',
                    shapeKind: 'rectangle',
                    text: '待撤回临时节点',
                    position: { x: 120, y: 120 },
                    size: { width: 160, height: 64 },
                  },
                ],
              },
            },
          ]),
        })
        return
      }
      await hangingGate
      await route
        .fulfill({
          contentType: 'text/event-stream',
          body: sseText('不应写入'),
        })
        .catch(() => {})
    })

    const seedCard = buildShapeElement({ x: 80, y: 80 }, 'rectangle', '种子节点')
    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument({ id: 'seed-target' }),
        elements: { [seedCard.id]: seedCard },
      },
      transactions: [buildUserCreateTransaction([seedCard])],
    })

    const activeItem = page.locator('.recent-item.active')
    const targetId = (await activeItem.getAttribute('data-canvas-id'))!

    // 新建画布 A 并发起真实模型生成
    await page
      .getByRole('complementary', { name: '工作区导航' })
      .getByRole('button', { name: '新建画布' })
      .click()
    await expect(activeItem).not.toHaveAttribute('data-canvas-id', targetId)
    const canvasAId = (await activeItem.getAttribute('data-canvas-id'))!

    await switchToRealModel(page)
    await sendPromptInRightAgent(page, '生成两阶段节点')

    const renderedNodes = page.locator('.canvas-frame svg g[data-element-id]')
    await expect(renderedNodes).toHaveCount(1)
    await expect.poll(() => reqCount).toBe(2)

    // 1) 点击切换到目标画布 -> 弹出三选项确认 -> 选择「继续留在本画布」
    await page.locator(`.recent-item[data-canvas-id="${targetId}"] .recent-name`).click()
    const switchDialog = page.getByTestId('confirm-dialog-busy-canvas-switch')
    await expect(switchDialog).toBeVisible()
    await expect(switchDialog.getByTestId('busy-switch-summary')).toContainText('已应用 1 个事务')
    await switchDialog.getByTestId('busy-switch-stay').click()
    await expect(switchDialog).toBeHidden()
    await expect(activeItem).toHaveAttribute('data-canvas-id', canvasAId)

    // 2) 再次点击切换到目标画布 -> 选择「停止并保留改动」
    await page.locator(`.recent-item[data-canvas-id="${targetId}"] .recent-name`).click()
    await expect(switchDialog).toBeVisible()
    await switchDialog.getByTestId('busy-switch-keep').click()
    await expect(activeItem).toHaveAttribute('data-canvas-id', targetId)
    releaseHangingStep()

    // 在目标画布立即发起新请求，验证 per-canvas Runtime 隔离
    await sendPromptInRightAgent(page, '检查目标画布')
    await expect(page.getByTestId('right-workbench')).toContainText('目标画布独立回复成功')

    // 切回画布 A：保留 1 个节点，显示中断事务数，点重试仅补建节点 B（总计 2 个节点不重复）
    await page.locator(`.recent-item[data-canvas-id="${canvasAId}"] .recent-name`).click()
    await expect(activeItem).toHaveAttribute('data-canvas-id', canvasAId)
    await expect(renderedNodes).toHaveCount(1)
    const bubble = page.getByTestId('right-workbench').getByTestId('agent-error-bubble')
    await expect(bubble).toContainText('切换画布，生成已中断，本轮已应用 1 个事务')
    await bubble.getByTestId('error-retry').click()
    await expect(page.getByTestId('right-workbench')).toContainText('画布A重试补全完成')
    await expect(renderedNodes).toHaveCount(2)

    // 3) 新建画布 C，验证「停止并撤回本轮」在切换前撤回已提交改动
    hangingGate = new Promise<void>((resolve) => {
      releaseHangingStep = resolve
    })
    await page
      .getByRole('complementary', { name: '工作区导航' })
      .getByRole('button', { name: '新建画布' })
      .click()
    await expect(activeItem).not.toHaveAttribute('data-canvas-id', canvasAId)
    const canvasCId = (await activeItem.getAttribute('data-canvas-id'))!

    await sendPromptInRightAgent(page, '生成待撤回节点')
    await expect(renderedNodes).toHaveCount(1)
    await expect.poll(() => reqCount).toBe(7)

    await page.locator(`.recent-item[data-canvas-id="${targetId}"] .recent-name`).click()
    await expect(switchDialog).toBeVisible()
    await expect(switchDialog.getByTestId('busy-switch-revert')).toBeEnabled()
    await switchDialog.getByTestId('busy-switch-revert').click()
    await expect(activeItem).toHaveAttribute('data-canvas-id', targetId)
    releaseHangingStep()

    // 切回画布 C：已提交节点已被撤回（0 个元素）
    await page.locator(`.recent-item[data-canvas-id="${canvasCId}"] .recent-name`).click()
    await expect(activeItem).toHaveAttribute('data-canvas-id', canvasCId)
    await expect(renderedNodes).toHaveCount(0)
  })

  test('单步 3 个并行越界写入工具报错不会触发 9ms 熔断，模型接收报错后下一步自纠成功', async ({
    page,
  }) => {
    await stubOpenAIProvider(page)

    const s1 = buildShapeElement({ x: 80, y: 80 }, 'rectangle', '允许修改节点')
    const s2 = buildShapeElement({ x: 300, y: 80 }, 'rectangle', '受限节点二')
    const s3 = buildShapeElement({ x: 520, y: 80 }, 'rectangle', '受限节点三')
    const s4 = buildShapeElement({ x: 740, y: 80 }, 'rectangle', '受限节点四')

    let step = 0
    await page.route('**/api/openai/**', async (route) => {
      step += 1
      if (step === 1) {
        // 单步并发 3 个越界 update_elements，均被 MentionScope 拒绝，但计为同一步，不触发熔断
        await route.fulfill({
          contentType: 'text/event-stream',
          body: sseToolCalls([
            {
              id: 'call-oob-1',
              name: 'update_elements',
              args: { updates: [{ elementId: s2.id, text: '越界1' }] },
            },
            {
              id: 'call-oob-2',
              name: 'update_elements',
              args: { updates: [{ elementId: s3.id, text: '越界2' }] },
            },
            {
              id: 'call-oob-3',
              name: 'update_elements',
              args: { updates: [{ elementId: s4.id, text: '越界3' }] },
            },
          ]),
        })
        return
      }
      if (step === 2) {
        // 下一步模型接收 3 条报错后自纠，只修改显式 @ 提及的 s1
        await route.fulfill({
          contentType: 'text/event-stream',
          body: sseToolCalls([
            {
              id: 'call-fixed-1',
              name: 'update_elements',
              args: { updates: [{ elementId: s1.id, text: '自纠修改后的目标节点' }] },
            },
          ]),
        })
        return
      }
      await route.fulfill({
        contentType: 'text/event-stream',
        body: sseText('已按限定范围完成自纠修改'),
      })
    })

    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument({ id: 'scope-self-correct' }),
        elements: {
          [s1.id]: s1,
          [s2.id]: s2,
          [s3.id]: s3,
          [s4.id]: s4,
        },
      },
      transactions: [buildUserCreateTransaction([s1, s2, s3, s4])],
    })

    await switchToRealModel(page)
    const drawer = page.getByTestId('right-workbench')
    const input = drawer.getByLabel('指令输入')
    await input.fill('@')
    await drawer.getByTestId(`mention-option-${s1.id}`).click()
    await input.fill('只针对这个节点更新标题文字')
    await drawer.getByRole('button', { name: '发送' }).click()

    await expect(drawer).toContainText('已按限定范围完成自纠修改')
    await expect(drawer.getByTestId('agent-error-bubble')).toHaveCount(0)
    await expect(page.locator(`[data-element-id="${s1.id}"]`)).toContainText('自纠修改后的目标节点')
    await expect(page.locator(`[data-element-id="${s2.id}"]`)).toContainText('受限节点二')
    expect(step).toBe(3)
  })
})
