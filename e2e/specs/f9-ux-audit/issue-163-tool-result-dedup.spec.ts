/**
 * issue #163 回归：对话里同一段工具结果不再展示两遍。
 * 1) 执行记录卡片默认只显示工具名、状态、耗时与「受影响元素」标签，完整结果折叠在「查看结果」后；
 *    标签默认可见、可点击定位，排在折叠入口之前；
 * 2) Agent 回复与某条工具结果原文完全相同时只显示一处；回复「包含」原文时只保留其余内容；
 * 3) 右侧协作舱与全屏专注对话视图（复用同一消息流组件）行为一致；
 * 4) 「撤回本轮 AI 改动」「撤回此轮」「查看元素轨迹」入口在折叠后仍然可见可用；
 * 5) 8 套主题预设下新增文字（「查看结果」入口与展开后的结果正文）对比度不低于 4.5:1、字号不小于 12px。
 *
 * 断言的都是行为结果：折叠状态、元素数量、文本出现次数、boundingBox、实测对比度与字号。
 * 断言不依赖 Mock 回复的具体措辞（归 issue #149），只看「结果原文是否被复述」。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { THEME_PRESETS, type ThemePresetId } from '../../../src/app/themePresets'
import {
  expectTextContrastAtLeast,
  measureTextContrast,
  switchThemePreset,
  type ContrastSample,
} from '../../helpers/a11y'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

const PRESET_IDS = THEME_PRESETS.map((preset) => preset.id) as readonly ThemePresetId[]

/** WCAG AA 正文及格线 */
const TEXT_MIN = 4.5
/** 新增界面文字的字号下限 */
const MIN_FONT_SIZE = 12

/** 统计一段文本在另一段文本里出现的次数 */
function countOccurrences(text: string, needle: string): number {
  return needle === '' ? 0 : text.split(needle).length - 1
}

function rightWorkbench(page: Page): Locator {
  return page.getByTestId('right-workbench')
}

function canvasElements(page: Page): Locator {
  return page.locator('.canvas-frame svg g[data-element-id]')
}

/** 右侧协作舱最新一轮对话分组 */
function lastTurn(page: Page): Locator {
  return rightWorkbench(page).locator('.sidebar-turn-group').last()
}

/** 等本轮结束：发送按钮换回来 */
async function waitTurnIdle(page: Page): Promise<void> {
  await expect(
    page
      .locator('.agent-composer, .canvas-command-bar')
      .getByRole('button', { name: '发送', exact: true }),
  ).toBeVisible()
}

/** 某个范围内的 Agent 回复都不曾复述这段结果原文，也没有留下空气泡 */
async function expectNoEchoedReply(scope: Locator, report: string): Promise<void> {
  const replies = await scope.locator('.agent-text').allTextContents()
  for (const text of replies) {
    expect(text.trim(), '去重后的回复不应留下空气泡').not.toBe('')
    expect(text, 'Agent 回复不应复述工具结果原文').not.toContain(report)
  }
}

/** 在统一画布指令栏用 `/brief` 技能发送它的默认指令（选中技能后输入框为空，再按回车即发送） */
async function sendBriefSkill(page: Page): Promise<void> {
  const commandBar = page.locator('.agent-composer, .canvas-command-bar')
  const input = commandBar.getByLabel('指令输入')
  await input.fill('/brief')
  const picker = commandBar.getByTestId('skills-picker')
  await expect(picker).toBeVisible()
  await expect(commandBar.getByTestId('skill-option-collab-brief')).toBeVisible()
  await input.press('Enter')
  await expect(commandBar.getByTestId('active-skill-chip')).toBeVisible()
  await expect(picker).toHaveCount(0)
  await input.press('Enter')
  await expect(commandBar.getByTestId('active-skill-chip')).toHaveCount(0)
  await waitTurnIdle(page)
}

/** 切到全屏专注对话视图 */
async function openFeedView(page: Page): Promise<Locator> {
  await page.getByTestId('canvas-more-btn').click()
  await page.getByRole('menuitem', { name: /^AI 助手/ }).click()
  const feed = page.locator('.agent-feed')
  await expect(feed).toBeVisible()
  return feed
}

/** 读取元素的计算字号 */
function readFontSize(locator: Locator): Promise<number> {
  return locator.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
}

/** 等主题切换引发的过渡动画结束，保证随后读取的是稳定的计算样式 */
async function settleStyles(scope: Locator): Promise<void> {
  await scope.evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            void Promise.all(
              el.getAnimations({ subtree: true }).map((animation) => animation.finished),
            ).then(() => resolve())
          }),
        )
      }),
  )
}

/** 元素自身 background-color 是否不透明 */
function hasOpaqueBackground(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const channels = /rgba?\(([^)]+)\)/.exec(getComputedStyle(el).backgroundColor)?.[1]
    return channels !== undefined && channels.split(/[,\s/]+/).length < 4
  })
}

/**
 * 断言一处执行记录文字的对比度与字号，返回实测样本。
 * 执行记录卡片有自己的底色：祖先链存在渐变时，只要卡片底色不透明，文字就不受渐变影响。
 */
async function expectRecordTextReadable(
  text: Locator,
  card: Locator,
  label: string,
): Promise<ContrastSample> {
  const sample = await measureTextContrast(text)
  if (sample.hasBackgroundImage) {
    expect(
      await hasOpaqueBackground(card),
      `${label}：卡片底色不是不透明，对比度测量结果不可信`,
    ).toBe(true)
  }
  const checked = await expectTextContrastAtLeast(text, TEXT_MIN, {
    label,
    allowBackgroundImage: true,
  })
  expect(await readFontSize(text), `${label}：字号`).toBeGreaterThanOrEqual(MIN_FONT_SIZE)
  return checked
}

test.describe('F9 体验巡查修复回归 · issue #163 工具结果只出现一次', () => {
  test('@F9.21 执行记录卡片默认折叠完整结果：只显示工具名、状态、耗时与受影响元素标签，点「查看结果」才展开', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)
    await waitTurnIdle(page)

    const turn = lastTurn(page)
    // #197：完成后默认折叠为一行摘要，先展开轮次再核对卡片内部细节
    await turn.getByTestId('exec-episode-summary').click()
    const card = turn.locator('.exec-card').first()
    const fold = card.getByTestId('exec-result')
    const toggle = card.getByTestId('exec-result-toggle')
    const body = card.getByTestId('exec-result-body')
    const resultText = '已创建 6 个元素'

    // 1. 卡片默认可见的只有工具名、状态、耗时与受影响元素标签
    await expect(turn.locator('.exec-card')).toHaveCount(1)
    await expect(card.locator('.exec-tool')).toContainText('添加元素')
    await expect(card.locator('.exec-status')).toHaveText('成功')
    await expect(card.locator('.exec-duration')).toHaveText(/^\d+ ms$/)
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveText('查看结果')
    await expect(fold).toHaveJSProperty('open', false)
    await expect(body).toBeHidden()
    expect(await card.innerText()).not.toContain(resultText)
    // 完整结果在 DOM 里只渲染了一次
    expect(countOccurrences((await turn.textContent()) ?? '', resultText)).toBe(1)

    // 2. 受影响元素标签默认可见，共 6 个，且在文档顺序上排在折叠入口之前
    const refs = card.locator('.exec-ref')
    await expect(refs).toHaveCount(6)
    for (const ref of await refs.all()) {
      await expect(ref).toBeVisible()
    }
    expect(
      await card.evaluate((el) => {
        const group = el.querySelector('.exec-refs')
        const entry = el.querySelector('[data-testid="exec-result-toggle"]')
        return (
          group !== null &&
          entry !== null &&
          (group.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        )
      }),
      '受影响元素标签应排在「查看结果」之前',
    ).toBe(true)

    // 3. 标签点击仍然定位元素：画布出现高亮
    await refs.first().click()
    await expect(page.locator('.canvas-frame svg g[data-highlighted="true"]')).toHaveCount(1)

    // 4. 点「查看结果」展开后完整结果可见，落在卡片内、折叠入口下方
    await toggle.click()
    await expect(fold).toHaveJSProperty('open', true)
    await expect(body).toBeVisible()
    await expect(body).toHaveText(resultText)
    const [bodyBox, toggleBox, cardBox] = await Promise.all([
      body.boundingBox(),
      toggle.boundingBox(),
      card.boundingBox(),
    ])
    expect(bodyBox).not.toBeNull()
    expect(toggleBox).not.toBeNull()
    expect(cardBox).not.toBeNull()
    expect(bodyBox!.y).toBeGreaterThanOrEqual(toggleBox!.y + toggleBox!.height)
    expect(bodyBox!.x).toBeGreaterThanOrEqual(cardBox!.x)
    expect(bodyBox!.x + bodyBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1)

    // 5. 再点一次重新折叠
    await toggle.click()
    await expect(fold).toHaveJSProperty('open', false)
    await expect(body).toBeHidden()

    // 6. 与工具结果无关的 Agent 回复照常显示，不复述结果原文
    const replies = await turn.locator('.agent-text').allTextContents()
    expect(replies.length).toBeGreaterThan(0)
    await expectNoEchoedReply(turn, resultText)
  })

  test('@F9.21 Agent 回复与工具结果完全相同时界面只显示一处，右侧协作舱与全屏对话视图一致', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()

    // 1. 空白画布上用 /brief 技能发一次：结果没有存活元素，Mock 回复与结果原文完全相同
    await sendBriefSkill(page)

    const turn = lastTurn(page)
    await turn.getByTestId('exec-episode-summary').click()
    await expect(turn.locator('.exec-card')).toHaveCount(1)
    await expect(turn.locator('.exec-tool')).toContainText('summarize_canvas_history')
    await expect(turn.locator('.exec-status')).toHaveText('成功')
    await expect(turn.getByText('总结一下当前谁改了什么，并生成一份汇报文案')).toBeVisible()

    // 2. 完全相同的回复不再渲染：用户指令与执行记录仍在，结果默认折叠
    const fold = turn.getByTestId('exec-result')
    const body = turn.getByTestId('exec-result-body')
    await expect(fold).toHaveJSProperty('open', false)
    await expect(body).toBeHidden()

    // 3. 结果原文只保留在执行记录卡片里：整段原文在右侧协作舱里只渲染一次，回复不复述
    await turn.getByTestId('exec-result-toggle').click()
    await expect(body).toBeVisible()
    const report = ((await body.textContent()) ?? '').trim()
    expect(report.length).toBeGreaterThan(10)
    expect(report).toContain('暂无有效的历史编辑事务')
    await expectNoEchoedReply(turn, report)
    expect(countOccurrences((await rightWorkbench(page).textContent()) ?? '', report)).toBe(1)
    // 展开后，用户可见文本里也只有这一处
    expect(countOccurrences(await rightWorkbench(page).innerText(), report)).toBe(1)

    // 4. 全屏专注对话视图：同一份会话，展开摘要后结果同样默认折叠、原文同样只渲染一次
    const feed = await openFeedView(page)
    await expect(feed.getByText('总结一下当前谁改了什么，并生成一份汇报文案')).toBeVisible()
    await feed.locator('.execution-log').getByTestId('exec-episode-summary').first().click()
    const feedRecords = feed.locator('.execution-log .exec-card')
    await expect(feedRecords).toHaveCount(1)
    await expect(feedRecords.locator('.exec-tool')).toContainText('summarize_canvas_history')
    await expect(feedRecords.getByTestId('exec-result')).toHaveJSProperty('open', false)
    await expect(feedRecords.getByTestId('exec-result-body')).toBeHidden()
    await expectNoEchoedReply(feed, report)
    expect(countOccurrences((await feed.textContent()) ?? '', report)).toBe(1)
    await feedRecords.getByTestId('exec-result-toggle').click()
    await expect(feedRecords.getByTestId('exec-result-body')).toBeVisible()
    await expect(feedRecords.getByTestId('exec-result-body')).toHaveText(report)

    // 5. 回到画布工作区，右侧协作舱仍是同一条记录（展开后验证）
    await page.getByTestId('feed-back-to-canvas').click()
    await expect(rightWorkbench(page)).toBeVisible()
    await lastTurn(page).getByTestId('exec-episode-summary').click()
    await expect(lastTurn(page).locator('.exec-card')).toHaveCount(1)
    await expectNoEchoedReply(lastTurn(page), report)
  })

  test('@F9.21 Agent 回复包含工具结果原文时只保留其余内容，结果原文只在执行记录里出现一次', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)
    await waitTurnIdle(page)

    // 1. 画布已有一轮 AI 改动：Mock 回复 = 周报原文 + 一段补充说明
    await sendBriefSkill(page)

    const turn = lastTurn(page)
    await turn.getByTestId('exec-episode-summary').click()
    const card = turn.locator('.exec-card').first()
    await expect(turn.locator('.exec-card')).toHaveCount(1)
    await expect(card.locator('.exec-tool')).toContainText('summarize_canvas_history')
    await expect(card.getByTestId('exec-result')).toHaveJSProperty('open', false)

    // 2. 回复气泡仍有内容（原文之外的部分），但不再复述周报
    const reply = turn.locator('.agent-text')
    await expect(reply).toHaveCount(1)
    const replyText = ((await reply.textContent()) ?? '').trim()
    expect(replyText).not.toBe('')

    // 3. 展开执行记录：完整周报在卡片里；整段原文在右侧协作舱里只渲染一次
    await card.getByTestId('exec-result-toggle').click()
    const body = card.getByTestId('exec-result-body')
    await expect(body).toBeVisible()
    const report = ((await body.textContent()) ?? '').trim()
    expect(report).toContain('【协作者与 AI 变更归因】')
    expect(report).toContain('按轮次明细')
    // 回复只剩原文之外的内容：不含周报，且与原文并不相同
    expect(replyText).not.toContain(report)
    expect(replyText).not.toBe(report)
    await expectNoEchoedReply(turn, report)
    expect(countOccurrences((await rightWorkbench(page).textContent()) ?? '', report)).toBe(1)
    // 进对话视图前先取好右侧协作舱里两轮的全部回复（对话视图不渲染画布工作区）
    const sidebarReplies = await rightWorkbench(page).locator('.agent-text').allTextContents()
    expect(sidebarReplies.length).toBeGreaterThan(1)

    // 4. 全屏专注对话视图：全部回复与右侧协作舱逐字相同，展开两轮摘要后结果原文同样只渲染一次
    const feed = await openFeedView(page)
    await expect(feed.locator('.agent-text')).toHaveText(sidebarReplies)
    const feedSummaries = feed.locator('.execution-log').getByTestId('exec-episode-summary')
    await expect(feedSummaries).toHaveCount(2)
    await feedSummaries.nth(0).click()
    await feedSummaries.nth(1).click()
    expect(countOccurrences((await feed.textContent()) ?? '', report)).toBe(1)
    const feedRecords = feed.locator('.execution-log .exec-card')
    await expect(feedRecords).toHaveCount(2)
    const briefRecord = feedRecords.filter({
      has: page.locator('.exec-tool', { hasText: 'summarize_canvas_history' }),
    })
    await expect(briefRecord).toHaveCount(1)
    await expect(briefRecord.getByTestId('exec-result')).toHaveJSProperty('open', false)
    await expect(briefRecord.getByTestId('exec-result-body')).toBeHidden()
    await briefRecord.getByTestId('exec-result-toggle').click()
    await expect(briefRecord.getByTestId('exec-result-body')).toHaveText(report)
    // 第一步创建 6 个元素的那条记录：6 个受影响元素标签在全屏对话视图里同样默认可见
    await expect(feedRecords.filter({ hasNotText: 'summarize_canvas_history' })).toHaveCount(1)
    await expect(
      feedRecords.filter({ hasNotText: 'summarize_canvas_history' }).locator('.exec-ref'),
    ).toHaveCount(6)

    // 5. 刷新后从本地会话恢复：默认折叠为摘要，展开后去重与卡片折叠仍然成立
    await page.reload()
    await expect(rightWorkbench(page)).toBeVisible()
    await page.getByTestId('right-tab-agent').click()
    const restoredTurn = lastTurn(page)
    await expect(restoredTurn.getByTestId('exec-episode-summary')).toHaveAttribute(
      'data-expanded',
      'false',
    )
    await restoredTurn.getByTestId('exec-episode-summary').click()
    await expect(restoredTurn.locator('.exec-card')).toHaveCount(1)
    await expect(restoredTurn.locator('.agent-text')).toHaveText([replyText])
    await expect(restoredTurn.getByTestId('exec-result')).toHaveJSProperty('open', false)
    expect(countOccurrences((await rightWorkbench(page).textContent()) ?? '', report)).toBe(1)
  })

  test('@F9.21 折叠后「撤回此轮」与「查看元素轨迹」入口仍然可见可用', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)
    await waitTurnIdle(page)

    // 1. 轮次折叠时「撤回此轮」直接在摘要行可见；展开轮次与结果后仍在，且不在折叠区内
    const firstTurn = lastTurn(page)
    const summary = firstTurn.getByTestId('exec-episode-summary')
    const revert = firstTurn.getByRole('button', { name: '撤回此轮' })
    await expect(summary).toHaveAttribute('data-expanded', 'false')
    await expect(revert).toBeVisible()
    await summary.click()
    await expect(firstTurn.getByTestId('exec-result')).toHaveJSProperty('open', false)
    await firstTurn.getByTestId('exec-result-toggle').click()
    await expect(firstTurn.getByTestId('exec-result')).toHaveJSProperty('open', true)
    await expect(revert).toBeVisible()
    expect(
      await firstTurn.evaluate((el) => {
        const button = el.querySelector('.exec-revert-btn')
        return button !== null && button.closest('details') === null
      }),
      '撤回入口不应被收进折叠区',
    ).toBe(true)

    // 2. 点击撤回先弹出二次确认；取消后画布不变，入口仍在
    const dialog = page.getByTestId('confirm-revert-episode-dialog')
    await revert.click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('确认撤回本轮操作？')
    await page.getByTestId('confirm-revert-episode-cancel').click()
    await expect(dialog).toHaveCount(0)
    await expect(canvasElements(page)).toHaveCount(6)
    await expect(revert).toBeVisible()

    // 3. 再次撤回并确认：AI 创建的 6 个元素被移除，摘要标注「已撤回」，展开的卡片与结果仍在
    await revert.click()
    await expect(dialog).toBeVisible()
    await page.getByTestId('confirm-revert-episode-btn').click()
    await expect(dialog).toHaveCount(0)
    await expect(canvasElements(page)).toHaveCount(0)
    await expect(summary.getByText('已撤回')).toBeVisible()
    await expect(firstTurn.locator('.exec-card')).toHaveCount(1)
    await expect(firstTurn.getByTestId('exec-result-body')).toBeVisible()

    // 4. 「查看元素轨迹」：选中画布元素后从浮动工具条进入，右侧切到轨迹
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)
    await waitTurnIdle(page)
    await page.locator('.canvas-frame svg g[data-type="shape"]').first().click()
    const toolbar = page.getByTestId('selection-toolbar')
    await expect(toolbar).toBeVisible()
    const historyEntry = toolbar.getByRole('button', { name: '查看元素轨迹' })
    await expect(historyEntry).toBeVisible()
    const [historyBox, toolbarBox] = await Promise.all([
      historyEntry.boundingBox(),
      toolbar.boundingBox(),
    ])
    expect(historyBox).not.toBeNull()
    expect(toolbarBox).not.toBeNull()
    expect(historyBox!.x).toBeGreaterThanOrEqual(toolbarBox!.x)
    expect(historyBox!.x + historyBox!.width).toBeLessThanOrEqual(
      toolbarBox!.x + toolbarBox!.width + 1,
    )
    await historyEntry.click()
    await expect(page.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('audit-timeline')).toBeVisible()

    // 5. 全屏专注对话视图里执行记录分组上的「撤回此轮」同样可见可用：点击弹出同一个确认框
    //    （已撤回的那一轮显示「已撤回」标记，不再提供按钮）
    await page.getByTestId('right-tab-agent').click()
    const feed = await openFeedView(page)
    const feedRevert = feed.locator('.execution-log').getByRole('button', { name: '撤回此轮' })
    await expect(feedRevert).toHaveCount(1)
    await expect(feed.locator('.execution-log').getByText('已撤回')).toHaveCount(1)
    await feed.locator('.execution-log').getByTestId('exec-episode-summary').last().click()
    await feed.locator('.execution-log').getByTestId('exec-result-toggle').last().click()
    await expect(feedRevert).toBeVisible()
    await feedRevert.click()
    await expect(dialog).toBeVisible()
    await page.getByTestId('confirm-revert-episode-cancel').click()
    await expect(dialog).toHaveCount(0)

    // 6. 回到画布工作区：取消撤回后画布元素原样保留
    await page.getByTestId('feed-back-to-canvas').click()
    await expect(rightWorkbench(page)).toBeVisible()
    await expect(canvasElements(page)).toHaveCount(6)
  })

  test('@F9.21 8 套主题预设下「查看结果」入口、结果正文与「入参」入口对比度不低于 4.5:1 且字号不小于 12px', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)
    await waitTurnIdle(page)

    await lastTurn(page).getByTestId('exec-episode-summary').click()
    const card = lastTurn(page).locator('.exec-card').first()
    const fold = card.getByTestId('exec-result')
    const toggle = card.getByTestId('exec-result-toggle')
    const body = card.getByTestId('exec-result-body')
    const paramsToggle = card.locator('.exec-params > summary')

    for (const presetId of PRESET_IDS) {
      await switchThemePreset(page, presetId)
      await settleStyles(card)

      // 折叠态：「查看结果」与「入参」两个入口可读
      const toggleSample = await expectRecordTextReadable(
        toggle,
        card,
        `${presetId} ·「查看结果」入口`,
      )
      const paramsSample = await expectRecordTextReadable(
        paramsToggle,
        card,
        `${presetId} ·「入参」入口`,
      )

      // 展开态：结果正文可读（第一套预设时点开，之后保持展开）
      if ((await fold.evaluate((el) => (el as HTMLDetailsElement).open)) === false) {
        await toggle.click()
      }
      await expect(fold).toHaveJSProperty('open', true)
      await expect(body).toBeVisible()
      const bodySample = await expectRecordTextReadable(body, card, `${presetId} · 结果正文`)

      // 实测值写入用例注释，随 HTML 报告留档备查
      test.info().annotations.push({
        type: 'contrast',
        description: `${presetId}：「查看结果」入口 ${toggleSample.ratio.toFixed(2)}，「入参」入口 ${paramsSample.ratio.toFixed(2)}，结果正文 ${bodySample.ratio.toFixed(2)}`,
      })
    }
  })
})
