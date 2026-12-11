import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  SESSIONS_STORAGE_KEY,
  ensureRightDrawerOpen,
  expandEpisodeSummary,
  expandRecordDetails,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../helpers/workbench'

test.describe('F4 & F5 Agent 对话、预览审批、中断恢复、审计日志与人机混编撤销', () => {
  test('@F4.1 @F4.2 @F4.4 自然语言建图与场景生成、选中询问 AI 及引用 chip 点击聚焦高亮', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 1. 自然语言创建流程图 (@F4.1)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 2. 展开轮次折叠摘要后点击执行记录中的元素引用 chip 触发高亮聚焦 (@F4.4)
    const workbench = page.getByTestId('right-workbench')
    const firstSummary = workbench.getByTestId('exec-episode-summary').first()
    await expect(firstSummary).toBeVisible()
    await firstSummary.click()
    const chip = workbench.locator('.exec-card .exec-ref').first()
    await expect(chip).toBeVisible()
    await chip.click()
    await expect(page.locator('.canvas-frame svg g[data-highlighted="true"]').first()).toBeVisible()

    // 3. 选中单个图形元素，点击浮动工具条「问 AI」聚焦统一指令栏并驱动选区问答 (@F4.2)
    const firstShape = page.locator('.canvas-frame svg g[data-type="shape"]').first()
    await firstShape.click()
    await expect(page.getByTestId('selection-toolbar')).toBeVisible()
    await page.getByTestId('selection-ask-ai').click()
    await expect(page.locator('textarea[data-agent-input]')).toBeFocused()
    await sendPromptInRightAgent(page, '解释选中元素的内容')
    await expect(workbench).toContainText(/针对提及的 1 个画布元素|当前选中了 1 个画布元素/)

    // 4. 在非空画布继续触发版面整理 (@F4.1)
    //    #197 起正常轮次默认折叠、结果原文与入参摘要亦默认折叠，且入参 JSON 受 120 字符截断，
    //    因此必须显式展开整理轮次并结构化核对 column 布局，而不是扫描整个抽屉的英文子串。
    //    本次指令带选区 Chip（自动拼接「针对元素 …：」），只读问答轮次不产生工具记录，
    //    故按摘要里「1 次工具调用 · 影响 4 个元素」定位整理轮次，不用固定摘要数量。
    await sendPromptInRightAgent(page, '把元素纵向排列整理')
    const cards = await expandEpisodeSummary(page, '1 次工具调用 · 影响 4 个元素')
    const arrangeCard = cards.locator('.exec-card', { hasText: 'arrange_elements' })
    await expect(arrangeCard).toBeVisible()
    const refs = arrangeCard.locator('.exec-ref')
    await expect(refs).toHaveCount(4)

    const resultBody = await expandRecordDetails(arrangeCard, 'result')
    await expect(resultBody).toHaveText('已按 column 整理 4 个元素')
    const paramsBody = await expandRecordDetails(arrangeCard, 'params')
    // 入参摘要被 INPUT_SUMMARY_LIMIT 截断时不承担唯一判据，结果原文已精确命中 column
    const paramsText = (await paramsBody.textContent()) ?? ''
    expect(
      paramsText === '' || paramsText.includes('"layout":"column"') || paramsText.endsWith('…'),
    ).toBe(true)

    // 画布坐标结构化验收：4 个受影响自由元素同 x 不同 y（纵向排列确实生效）
    // 渲染层对文本用 foreignObject、图形用 rect / ellipse / polygon，统一由首个带坐标的
    // 主体节点取值（LOD 命中层、高亮/聚焦环、归因徽章都带 data-role，跳过）。
    const affectedIds = await refs.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('title') ?? ''),
    )
    expect(new Set(affectedIds).size).toBe(4)
    const positions = await page.locator('.canvas-frame svg g[data-element-id]').evaluateAll(
      (nodes, ids) =>
        nodes
          .filter((node) => ids.includes(node.getAttribute('data-element-id') ?? ''))
          .map((node) => {
            const body = node.querySelector(
              'foreignObject:not([data-role]), rect:not([data-role]), ellipse:not([data-role]), polygon:not([data-role])',
            )
            if (body?.tagName.toLowerCase() === 'polygon') {
              const [first] = (body.getAttribute('points') ?? '').trim().split(/\s+/)
              const [x, y] = (first ?? '').split(',')
              return { x: Number(x), y: Number(y) }
            }
            const x = body?.getAttribute('x') ?? body?.getAttribute('cx') ?? ''
            const y = body?.getAttribute('y') ?? body?.getAttribute('cy') ?? ''
            return { x: Number(x), y: Number(y) }
          }),
      affectedIds,
    )
    expect(positions).toHaveLength(4)
    expect(positions.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
    expect(
      Math.max(...positions.map((p) => p.x)) - Math.min(...positions.map((p) => p.x)),
    ).toBeLessThanOrEqual(1)
    const ys = positions.map((p) => p.y).sort((a, b) => a - b)
    expect(new Set(ys).size).toBe(4)
    for (let i = 1; i < ys.length; i += 1) expect(ys[i]!).toBeGreaterThan(ys[i - 1]!)
  })

  test('@F4.3 开启执行前预览触发 dryRun 卡片：拒绝保持零写库，批准原子落库', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()

    // 开启执行前预览开关（统一画布指令栏）
    await page.getByTestId('preview-mode-toggle').click()

    // 第一轮：触发 dryRun 后点击「拒绝」，画布必须保持 0 元素
    await sendPromptInRightAgent(page, '生成示例流程图')
    const approvalCard = page.getByTestId('dryrun-approval-card')
    await expect(approvalCard).toBeVisible()
    await expect(page.locator('g[data-layer="dry-run-preview"]')).toBeVisible()

    await page.getByTestId('dryrun-reject-btn').click()
    await expect(approvalCard).toHaveCount(0)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(0)

    // 第二轮：再次触发 dryRun 后点击「批准」，6 个元素原子写入画布
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(approvalCard).toBeVisible()
    await page.getByTestId('dryrun-approve-btn').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
  })

  test('@F4.5 未闭合中断轮次在刷新后自动收口恢复且面板可继续正常对话', async ({ page }) => {
    const doc = createEmptyCanvasDocument({ id: 'canvas-Interrupted' })
    await page.addInitScript(
      ({ sessionsKey }) => {
        if (window.sessionStorage.getItem('__interrupted_seeded__') === '1') return
        window.sessionStorage.setItem('__interrupted_seeded__', '1')
        const cid = 'canvas-interrupted'
        window.localStorage.setItem(
          sessionsKey,
          JSON.stringify({
            version: 1,
            activeId: cid,
            sessions: [
              {
                id: cid,
                title: '中断恢复测试',
                createdAt: 1_700_000_000_000,
                updatedAt: 1_700_000_000_000,
                document: {
                  id: cid,
                  schemaVersion: 1,
                  title: '中断恢复测试',
                  createdAt: 1_700_000_000_000,
                  updatedAt: 1_700_000_000_000,
                  elements: {},
                },
                transactions: [],
              },
            ],
          }),
        )
        // 写入未闭合的 turn-started 与挂起 tool-started 事件，模拟刷新中断
        window.localStorage.setItem(
          `ac::agent::session::v1::${cid}`,
          JSON.stringify([
            {
              kind: 'turn-started',
              turnId: 'turn-dangling-1',
              input: '上次未完成的生成请求',
              at: 1_700_000_000_100,
            },
            {
              kind: 'tool-started',
              turnId: 'turn-dangling-1',
              episode: 'ep-dangling-1',
              call: { callId: 'call-dangling-1', toolName: 'create_elements', input: {} },
              at: 1_700_000_000_200,
            },
          ]),
        )
      },
      { sessionsKey: SESSIONS_STORAGE_KEY },
    )

    await openSeededCanvasWorkspace(page, { canvasId: 'canvas-interrupted', document: doc })
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()

    // 恢复后可立即发送新指令完成建图，不被未闭合历史锁死
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
  })

  test('@F5.1 @F5.2 操作日志来源筛选、字段级对比与人机混编按轮次定向撤回', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    // 1. AI 先创建 6 个元素
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 2. 人工独立新增 1 个六边形节点（共 7 个元素）
    await page.getByTestId('toolbar-create-hexagon').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(7)

    // 3. 切换至操作日志，验证来源筛选器 (@F5.1)
    await page.getByTestId('right-tab-audit').click()
    const timeline = page.getByTestId('audit-timeline')
    await expect(timeline).toBeVisible()
    await page.getByTestId('audit-filter-user').click()
    await expect(timeline.locator('[data-testid^="audit-entry-"]')).toHaveCount(1)
    await page.getByTestId('audit-filter-agent').click()
    await expect(timeline.locator('[data-testid^="audit-entry-"]')).toHaveCount(1)

    // 4. 点击 AI 轮次的「撤回此轮」并在二次确认弹窗确认 (@F5.2)
    const revertBtn = timeline.locator('[data-testid^="audit-revert-"]').first()
    await expect(revertBtn).toBeVisible()
    await revertBtn.click()

    const confirmDialog = page.getByTestId('confirm-revert-episode-dialog')
    await expect(confirmDialog).toBeVisible()
    await page.getByTestId('confirm-revert-episode-btn').click()

    // AI 创建的 6 个元素被撤回移除，人工独立新增的 1 个六边形完好保留
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
  })

  test('@F4.7 非预览模式下批量删除 >= 3 元素自动弹出批量删除保护，拒绝零删库、批准原子清空', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)

    // 确认默认处于「自动应用」（非全局预览）模式
    await expect(page.getByTestId('preview-mode-toggle')).toHaveAttribute('aria-pressed', 'false')

    // 先生成 6 元素流程图
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 发起批量清空指令：虽未开启预览模式，但删除 >= 3 个元素仍必须强制弹出批量删除保护卡片
    await sendPromptInRightAgent(page, '请清空全部元素')
    const card = page.getByTestId('dryrun-approval-card')
    await expect(card).toBeVisible()
    await expect(card).toHaveAttribute('data-approval-reason', 'destructive-delete')
    await expect(card).toContainText('批量删除保护')
    await expect(page.locator('textarea[data-agent-input]')).toBeDisabled()

    // 点击「拒绝并调整」后画布 6 元素零删库
    await page.getByTestId('dryrun-reject-btn').click()
    await expect(card).toHaveCount(0)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 再次发起清空并点击「确认应用到画布」，所有元素原子清空
    await sendPromptInRightAgent(page, '请清空全部元素')
    await expect(card).toBeVisible()
    await page.getByTestId('dryrun-approve-btn').click()
    await expect(card).toHaveCount(0)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(0)
  })

  test('@F4.8 选中节点后通过统一画布指令栏（自动选区 Chip + 快捷微调）提交局部指令并完成响应', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 1. 通过模板生成流程图并选中其中一个图形节点
    await page.getByTestId('template-flow').click()
    const shapes = page.locator('.canvas-frame svg g[data-element-id][data-type="shape"]')
    await expect(shapes.first()).toBeVisible()
    const shapeId = (await shapes.first().getAttribute('data-element-id'))!
    await shapes.first().click()

    // 2. 选中工具条不再渲染独立就地 AI 气泡，点击 AI 按钮聚焦统一画布指令栏
    const toolbar = page.getByTestId('selection-toolbar')
    await expect(toolbar).toBeVisible()
    await expect(toolbar.getByTestId('selection-inline-ai-toggle')).toHaveCount(0)
    await toolbar.getByTestId('selection-ask-ai').click()

    const commandBar = page.getByTestId('command-bar-docked')
    await expect(commandBar.getByTestId(`selection-chip-${shapeId}`)).toBeVisible()
    await expect(commandBar.getByTestId('command-bar-quick-actions')).toBeVisible()

    // 3. 输入局部指令并提交：指令送达抽屉协作流并给出选区一致响应
    await ensureRightDrawerOpen(page)
    const input = commandBar.locator('textarea[data-agent-input]')
    await input.fill('解释选中元素的内容')
    await input.press('Enter')

    const workbench = page.getByTestId('right-workbench')
    await expect(workbench).toContainText('解释选中元素的内容')
    await expect(workbench).toContainText('针对提及的 1 个画布元素')
  })
})
