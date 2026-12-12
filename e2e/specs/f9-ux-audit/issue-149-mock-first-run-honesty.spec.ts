/**
 * issue #149 回归：默认 Mock 模式的首次体验是诚实的。
 * 1) 起始页在 Mock 模式下有一行不小于 12px 的离线演示说明，且不挤掉「从空白画布开始」入口；
 * 2) 首次体验：起始页输入一句未命中规则的指令，回复说明离线演示支持的范围并给出切换真实模型的入口，
 *    画布不新增元素；非空画布上同样不改动；
 * 3) 流程类请求的标题取自输入主题，回复说明三个步骤只是占位；Mock 回复不含元素 ID 与内部说法；
 * 4) 就地微调三个快捷项在 Mock 下让选中元素产生可见变化，或明确提示需要真实模型；
 * 5) 带 @ 提及发送消息后，对话流可见文本不含元素 ID，回复用元素名称。
 *
 * 断言的都是行为结果：元素数量、节点上的文字与填充色、可见文本、字号与对比度的实测值、boundingBox。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
} from '../../../src/shared/element'
import { expectMinVisibleFontSize, expectTextContrastAtLeast } from '../../helpers/a11y'
import {
  SESSIONS_STORAGE_KEY,
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

/** WCAG AA 正文及格线 */
const TEXT_MIN = 4.5
/** 新增界面文字的字号下限 */
const MIN_FONT_SIZE = 12

/** 离线演示支持的范围，回复都要点到 */
const SCOPE_PHRASES = [
  '示例流程',
  '时间线',
  '对比表',
  '思维导图',
  '整理 / 体检 / 解释类指令',
] as const

/** Mock 回复里不应再出现的内部说法 */
const INTERNAL_TERMS_RE = /registry|chip|C 的|工具执行/

function rightWorkbench(page: Page): Locator {
  return page.getByTestId('right-workbench')
}

function canvasElements(page: Page): Locator {
  return page.locator('.canvas-frame svg g[data-element-id]')
}

/** 右侧协作舱最新一条 Agent 回复 */
function lastReply(page: Page): Locator {
  return rightWorkbench(page).locator('.agent-text').last()
}

/** 等本轮结束：统一画布指令栏的发送按钮换回来 */
async function waitTurnIdle(page: Page): Promise<void> {
  await expect(
    page
      .locator('.agent-composer, .canvas-command-bar')
      .getByRole('button', { name: '发送', exact: true }),
  ).toBeVisible()
}

function makeRectangle(id: string, x: number, y: number, text = ''): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 200, height: 76 },
    text,
    style: {},
  }
}

/** 读出当前保存在本地的画布文档 */
async function storedDocument(page: Page): Promise<CanvasDocument> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    if (raw === null) throw new Error('本地还没有保存画布会话')
    const parsed = JSON.parse(raw) as {
      activeId: string
      sessions: { id: string; document: CanvasDocument }[]
    }
    const document = parsed.sessions.find((session) => session.id === parsed.activeId)?.document
    if (document === undefined) throw new Error('本地会话里找不到当前画布')
    return document
  }, SESSIONS_STORAGE_KEY)
}

test.describe('F9 体验巡查修复回归 · issue #149 默认 Mock 模式的首次体验', () => {
  test('@F9.7 首次体验：0 元素空白画布破冰卡下短单行未命中规则指令不拼转图前缀、如实说明且画布保持 0 元素', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await expect(canvasElements(page)).toHaveCount(0)
    await expect(page.getByTestId('command-bar-launcher')).toBeVisible()

    // 在 0 元素破冰卡直接输入短单行普通指令（非粘贴、非多行）
    const input = page.getByTestId('command-bar-launcher').getByLabel('指令输入')
    await input.fill('帮我把画布换成深色背景')
    await input.press('Enter')
    await ensureRightDrawerOpen(page)
    const workbench = rightWorkbench(page)
    await expect(workbench).toBeVisible()
    await waitTurnIdle(page)

    // 1. 用户消息原文保持未改写（不拼接破冰卡粘贴转图前缀）
    await expect(workbench).toContainText('帮我把画布换成深色背景')
    await expect(workbench).not.toContainText('把以下内容转成结构图')

    // 2. 回复明确说明不支持、离线演示支持的范围，以及怎么切换到真实模型
    const reply = lastReply(page)
    await expect(reply).toContainText('离线演示不支持这条指令')
    for (const phrase of SCOPE_PHRASES) await expect(reply).toContainText(phrase)
    await expect(reply).toContainText('输入区的「Mock（离线演示）」')
    await expect(reply).toContainText('真实模型')

    // 3. 画布仍为 0 元素、破冰卡收起，本轮没有任何执行记录
    await expect(canvasElements(page)).toHaveCount(0)
    await expect(page.getByTestId('command-bar-collapsed')).toBeVisible()
    await expect(workbench.locator('.sidebar-turn-group').last().locator('.exec-card')).toHaveCount(
      0,
    )

    // 4. 回复指向的切换入口真实存在：输入区的模型菜单可点开模型设置
    const modePill = page.getByTestId('model-config-trigger')
    await expect(modePill).toContainText('Mock')
    await modePill.click()
    await page.getByRole('button', { name: /前往配置服务商与模型/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
  })

  test('@F9.7 非空画布上未命中规则的指令不改动任何元素，回复不含元素 ID 与内部说法', async ({
    page,
  }) => {
    const document: CanvasDocument = {
      ...createEmptyCanvasDocument({ id: 'canvas-issue-149-keep' }),
      elements: {
        'el-id-order': makeRectangle('el-id-order', 160, 180, '订单处理'),
        'el-id-ship': makeRectangle('el-id-ship', 480, 180, '发货安排'),
      },
    }
    await openSeededCanvasWorkspace(page, { document })
    await expect(canvasElements(page)).toHaveCount(2)

    await sendPromptInRightAgent(page, '把这两个节点改成更活泼的配色，再补两个关联节点')
    await waitTurnIdle(page)

    await expect(lastReply(page)).toContainText('画布没有改动')
    await expect(canvasElements(page)).toHaveCount(2)
    await expect(page.locator('.canvas-frame svg div[data-role="element-label"]')).toHaveText([
      '订单处理',
      '发货安排',
    ])
    // 预置的两个元素逐字段保持原样
    const after = await storedDocument(page)
    expect(after.elements).toEqual(document.elements)

    // 对话流可见文本不含元素 ID，也没有内部说法
    const visible = (await rightWorkbench(page).innerText()) ?? ''
    expect(visible).not.toContain('el-id-')
    expect(visible).not.toMatch(INTERNAL_TERMS_RE)
  })

  test('@F9.7 流程类请求的标题取自输入主题，回复说明三个步骤只是占位', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    await sendPromptInRightAgent(page, '画一个电商下单流程，包含支付和发货')
    await expect(canvasElements(page)).toHaveCount(6)
    await waitTurnIdle(page)

    // 标题体现输入主题；三个步骤是占位内容（DOM 里标题文本元素排在步骤框之后，按集合比对）
    const labels = page.locator('.canvas-frame svg div[data-role="element-label"]')
    await expect(labels).toHaveCount(4)
    const labelTexts = [...(await labels.allTextContents())].sort()
    expect(labelTexts).toEqual(['电商下单流程', '需求输入', '处理执行', '结果输出'].sort())

    const reply = lastReply(page)
    await expect(reply).toContainText('「电商下单流程」')
    await expect(reply).toContainText('占位')
    await expect(reply).toContainText('真实模型')

    // 示例流程的请求仍是内置示例，回复说明当前是离线演示
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(12)
    await waitTurnIdle(page)
    await expect(lastReply(page)).toContainText('离线演示')
    await expect(lastReply(page)).toContainText('示例流程')

    // 整段对话里没有元素 ID，也没有内部说法
    const visible = (await rightWorkbench(page).innerText()) ?? ''
    expect(visible).not.toContain('el-id-')
    expect(visible).not.toMatch(INTERNAL_TERMS_RE)
  })

  test('@F9.7 就地微调：Mock 下精简文案与统一排版风格让节点产生可见变化，扩展关联节点提示需要真实模型', async ({
    page,
  }) => {
    const NODE_ID = 'el-id-node'
    const LONG_TEXT = '这是一段很长的节点文案，需要精简，还有第二句。'
    const document: CanvasDocument = {
      ...createEmptyCanvasDocument({ id: 'canvas-issue-149-inline' }),
      elements: { [NODE_ID]: makeRectangle(NODE_ID, 240, 220, LONG_TEXT) },
    }
    await openSeededCanvasWorkspace(page, { document })

    const node = page.locator(`.canvas-frame svg g[data-element-id="${NODE_ID}"]`)
    const nodeLabel = node.locator('div[data-role="element-label"]')
    const nodeRect = node.locator('rect').first()
    await expect(nodeLabel).toHaveText(LONG_TEXT)
    const fillBefore = await nodeRect.getAttribute('fill')
    // 图形几何用 SVG 属性比对（不受生成结束后视图跟随带来的平移缩放影响）
    const geometryBefore = await nodeRect.evaluate((el) => ({
      x: el.getAttribute('x'),
      y: el.getAttribute('y'),
      width: el.getAttribute('width'),
      height: el.getAttribute('height'),
    }))

    await node.click()
    const toolbar = page.getByTestId('selection-toolbar')
    await expect(toolbar).toBeVisible()
    await expect(toolbar.getByTestId('selection-inline-ai-toggle')).toHaveCount(0)

    // 1. 选区快捷动作合并至统一画布指令栏，悬停提示说明当前是离线演示、只有固定效果
    const quickActions = page.getByTestId('command-bar-quick-actions')
    await expect(quickActions).toBeVisible()
    await expect(quickActions.getByTestId('quick-action-condense-text')).toHaveAttribute(
      'title',
      /离线演示/,
    )
    await expectMinVisibleFontSize(
      page,
      '[data-testid="command-bar-quick-actions"] button',
      MIN_FONT_SIZE,
      '指令栏选区快捷胶囊',
    )
    await expectTextContrastAtLeast(
      quickActions.getByTestId('quick-action-condense-text'),
      TEXT_MIN,
      {
        label: '指令栏选区快捷胶囊',
      },
    )

    // 展开抽屉以便断言回复文案

    // 2. 精简文案：节点上的文字被截短为第一句
    await quickActions.getByTestId('quick-action-condense-text').click()
    await expect(nodeLabel).toHaveText('这是一段很长的节点文案')
    await ensureRightDrawerOpen(page)
    await waitTurnIdle(page)
    await expect(lastReply(page)).toContainText('已精简 1 个元素的文字')
    await expect(lastReply(page)).toContainText('没有改写措辞')

    // 3. 扩展关联节点：画布不新增元素，回复明确说明离线演示做不到
    await page.getByTestId('drawer-close-btn').click()
    await quickActions.getByTestId('quick-action-extend-related').click()
    await ensureRightDrawerOpen(page)
    await waitTurnIdle(page)
    await expect(lastReply(page)).toContainText('离线演示做不到')
    await expect(canvasElements(page)).toHaveCount(1)

    // 4. 统一排版风格：节点换成同一套配色，尺寸保持不变
    await page.getByTestId('drawer-close-btn').click()
    await quickActions.getByTestId('quick-action-unify-style').click()
    await ensureRightDrawerOpen(page)
    await waitTurnIdle(page)
    await expect(lastReply(page)).toContainText('已统一 1 个元素的排版风格')
    await expect(nodeRect).toHaveAttribute('fill', '#eef6ff')
    expect(await nodeRect.getAttribute('fill'), '配色应发生变化').not.toBe(fillBefore)
    const geometryAfter = await nodeRect.evaluate((el) => ({
      x: el.getAttribute('x'),
      y: el.getAttribute('y'),
      width: el.getAttribute('width'),
      height: el.getAttribute('height'),
    }))
    expect(geometryAfter, '统一排版风格只换配色，不改图形尺寸与位置').toEqual(geometryBefore)

    // 5. 三轮对话的可见文本不含元素 ID 与内部说法
    const visible = (await rightWorkbench(page).innerText()) ?? ''
    expect(visible).not.toContain('el-id-')
    expect(visible).not.toMatch(INTERNAL_TERMS_RE)
  })

  test('@F9.7 带 @ 提及发送消息后，对话流可见文本不含元素 ID，回复用元素名称', async ({ page }) => {
    const document: CanvasDocument = {
      ...createEmptyCanvasDocument({ id: 'canvas-issue-149-mention' }),
      elements: {
        'el-id-todo-left': makeRectangle('el-id-todo-left', 200, 380, '待办'),
        'el-id-todo-right': makeRectangle('el-id-todo-right', 900, 380, '待办'),
      },
    }
    await openSeededCanvasWorkspace(page, { document })
    await ensureRightDrawerOpen(page)

    await page.getByTestId('right-tab-agent').click()
    const workbench = rightWorkbench(page)
    const commandBar = workbench
    const input = commandBar.getByLabel('指令输入')
    await input.fill('请解释 @')
    const mentionPicker = commandBar.getByTestId('mention-picker')
    await expect(mentionPicker).toBeVisible()
    await mentionPicker.locator('[data-testid^="mention-option-"]').first().click()
    const chip = commandBar.locator('[data-testid^="mention-chip-"]')
    await expect(chip).toHaveCount(1)
    await input.press('Enter')
    await waitTurnIdle(page)

    // 1. 用户消息只写元素名称：不回显元素 ID，名称里也不再嵌套一层引号
    const userBubble = workbench.locator('.user-bubble').last()
    await expect(userBubble).toContainText('针对元素 ')
    await expect(userBubble).toContainText('矩形「')
    await expect(userBubble).not.toContainText('el-id-')
    await expect(userBubble).not.toContainText('「矩形「')
    await expect(userBubble).not.toContainText('」」')

    // 2. 回复用元素名称指代被提及的元素
    const reply = lastReply(page)
    await expect(reply).toContainText('针对提及的 1 个画布元素')
    await expect(reply).toContainText('矩形「')

    // 3. 整个对话流的可见文本不含元素 ID；画布保持不变
    const visible = (await workbench.innerText()) ?? ''
    expect(visible).not.toContain('el-id-')
    await expect(canvasElements(page)).toHaveCount(2)
  })
})
