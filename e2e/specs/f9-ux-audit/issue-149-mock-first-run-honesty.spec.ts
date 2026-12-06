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
import {
  collectVisibleTextFontSizes,
  expectMinVisibleFontSize,
  expectTextContrastAtLeast,
} from '../../helpers/a11y'
import {
  SESSIONS_STORAGE_KEY,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

/** WCAG AA 正文及格线 */
const TEXT_MIN = 4.5
/** 新增界面文字的字号下限 */
const MIN_FONT_SIZE = 12

/** 离线演示支持的范围，回复与起始页说明都要点到 */
const SCOPE_PHRASES = [
  '示例流程',
  '时间线',
  '对比表',
  '思维导图',
  '海报',
  '整理 / 体检 / 解释类指令',
] as const

/** Mock 回复里不应再出现的内部说法 */
const INTERNAL_TERMS_RE = /registry|chip|C 的|工具执行/

/** 包围盒容差：亚像素舍入可能带来远小于 1px 的误差 */
const EPSILON = 0.5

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

/** 等本轮结束：发送按钮换回来 */
async function waitTurnIdle(page: Page): Promise<void> {
  await expect(
    rightWorkbench(page).getByRole('button', { name: '发送', exact: true }),
  ).toBeVisible()
}

async function boxOf(
  locator: Locator,
  label: string,
): Promise<NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>> {
  const box = await locator.boundingBox()
  expect(box, `${label} 应可见并具有包围盒`).not.toBeNull()
  return box!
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

/** 起始页离线演示说明的排布：位于副标题与输入框之间，空白画布入口仍在输入框下方并完整落在视口内 */
async function expectLandingNoteLayout(page: Page, label: string): Promise<void> {
  const landing = page.locator('main.landing')
  const note = landing.getByTestId('landing-mock-note')
  await expect(note).toBeVisible()
  // 字体就绪后再量尺寸，避免仍在加载的回退字体让读数漂移
  await page.evaluate(() => document.fonts.ready)

  const [noteBox, subtitleBox, promptBox, entryBox] = await Promise.all([
    boxOf(note, `${label} 离线演示说明`),
    boxOf(landing.locator('.landing-subtitle'), `${label} 副标题`),
    boxOf(landing.locator('.landing-prompt'), `${label} 输入框`),
    boxOf(landing.getByRole('button', { name: '从空白画布开始' }), `${label} 空白画布入口`),
  ])
  expect(noteBox.y, `${label} 说明应在副标题下方`).toBeGreaterThanOrEqual(
    subtitleBox.y + subtitleBox.height - EPSILON,
  )
  expect(noteBox.y + noteBox.height, `${label} 说明应在输入框上方`).toBeLessThanOrEqual(
    promptBox.y + EPSILON,
  )
  expect(entryBox.y, `${label} 空白画布入口应在输入框下方`).toBeGreaterThanOrEqual(
    promptBox.y + promptBox.height - EPSILON,
  )

  const viewport = page.viewportSize()
  expect(viewport).not.toBeNull()
  for (const [name, box] of [
    ['离线演示说明', noteBox],
    ['空白画布入口', entryBox],
  ] as const) {
    expect(box.y, `${label} ${name} 顶边应在视口内`).toBeGreaterThanOrEqual(0)
    expect(box.x, `${label} ${name} 左边缘应在视口内`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `${label} ${name} 右边缘应在视口内`).toBeLessThanOrEqual(
      viewport!.width + EPSILON,
    )
    expect(box.y + box.height, `${label} ${name} 底边应在视口内`).toBeLessThanOrEqual(
      viewport!.height + EPSILON,
    )
  }

  const samples = await collectVisibleTextFontSizes(page, '[data-testid="landing-mock-note"]')
  expect(samples.length, `${label} 说明应有可见文字`).toBeGreaterThan(0)
  const smallest = Math.min(...samples.map((sample) => sample.fontSize))
  test.info().annotations.push({
    type: 'a11y',
    description: `${label}：离线演示说明最小字号 ${smallest}px，共 ${samples.length} 处文字`,
  })
}

test.describe('F9 体验巡查修复回归 · issue #149 默认 Mock 模式的首次体验', () => {
  test('@F9.7 起始页在 Mock 模式下有一行不小于 12px 的离线演示说明，且不挤掉空白画布入口', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/')
    const landing = page.locator('main.landing')
    await expect(landing).toBeVisible()

    // 1. 说明行可见，讲清楚当前是离线演示、不连接大模型、支持范围与下一步
    const note = landing.getByTestId('landing-mock-note')
    await expect(note).toBeVisible()
    const text = (await note.innerText()) ?? ''
    for (const phrase of ['当前是离线演示', '不连接大模型', ...SCOPE_PHRASES, '「配置模型」']) {
      expect(text, `起始页说明应包含「${phrase}」`).toContain(phrase)
    }
    // 说明里的「配置模型」是输入框右下角真实存在的入口
    await expect(page.getByTestId('landing-open-settings')).toContainText('配置模型')

    // 2. 字号不小于 12px、文字对比度不低于 4.5:1
    await expectMinVisibleFontSize(
      page,
      '[data-testid="landing-mock-note"]',
      MIN_FONT_SIZE,
      '起始页离线演示说明',
    )
    await expectTextContrastAtLeast(note, TEXT_MIN, { label: '起始页离线演示说明' })

    // 3. 1440×900 与 1366×768 下的排布
    await expectLandingNoteLayout(page, '1440×900')
    await page.setViewportSize({ width: 1366, height: 768 })
    await expectLandingNoteLayout(page, '1366×768')

    // 4. 深色外观下说明同样可读
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.reload()
    await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark')
    await expect(note).toBeVisible()
    await expectTextContrastAtLeast(note, TEXT_MIN, { label: '深色外观下起始页离线演示说明' })
    await expectMinVisibleFontSize(
      page,
      '[data-testid="landing-mock-note"]',
      MIN_FONT_SIZE,
      '深色外观下起始页离线演示说明',
    )
  })

  test('@F9.7 首次体验：未命中规则的指令得到离线演示范围与切换入口的说明，画布不新增元素', async ({
    page,
  }) => {
    // 全新用户从起始页输入一句话进入工作区
    await page.goto('/')
    const landing = page.locator('main.landing')
    await landing.getByLabel('指令输入').fill('帮我把画布换成深色背景')
    await landing.getByLabel('指令输入').press('Enter')

    // 起始页提交后先落在全屏对话视图，点「回到画布」看同一轮对话与画布
    await page.getByTestId('feed-back-to-canvas').click()
    const workbench = rightWorkbench(page)
    await expect(workbench).toBeVisible()
    await waitTurnIdle(page)

    // 1. 回复明确说明不支持、离线演示支持的范围，以及怎么切换到真实模型
    const reply = lastReply(page)
    await expect(reply).toContainText('离线演示不支持这条指令')
    for (const phrase of SCOPE_PHRASES) await expect(reply).toContainText(phrase)
    await expect(reply).toContainText('「Mock」模式徽标')
    await expect(reply).toContainText('真实模型')

    // 2. 画布没有新增与输入无关的元素，本轮也没有任何执行记录
    await expect(canvasElements(page)).toHaveCount(0)
    await expect(workbench.locator('.sidebar-turn-group').last().locator('.exec-card')).toHaveCount(
      0,
    )

    // 3. 回复指向的切换入口真实存在：画布顶部的 Mock 模式徽标可点开模型设置
    const modePill = page.getByTestId('topbar-model-setup-btn')
    await expect(modePill).toContainText('Mock')
    await modePill.click()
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

    // 1. 入口提示说明当前是离线演示、只有固定效果；面板里的说明不小于 12px、对比度不低于 4.5:1
    const toggle = toolbar.getByTestId('selection-inline-ai-toggle')
    await expect(toggle).toHaveText('就地微调')
    await expect(toggle).toHaveAttribute('title', /离线演示/)
    await toggle.click()
    const panel = page.getByTestId('selection-inline-ai-panel')
    await expect(panel).toBeVisible()
    const modeNote = panel.getByTestId('selection-inline-ai-mode-note')
    await expect(modeNote).toContainText('离线演示')
    await expect(modeNote).toContainText('「扩展关联节点」需要真实模型')
    await expectMinVisibleFontSize(
      page,
      '[data-testid="selection-inline-ai-mode-note"]',
      MIN_FONT_SIZE,
      '就地微调面板的离线演示说明',
    )
    await expectTextContrastAtLeast(modeNote, TEXT_MIN, { label: '就地微调面板的离线演示说明' })

    // 2. 精简文案：节点上的文字被截短为第一句
    await panel.getByRole('button', { name: '精简文案' }).click()
    await expect(nodeLabel).toHaveText('这是一段很长的节点文案')
    await waitTurnIdle(page)
    await expect(lastReply(page)).toContainText('已精简 1 个元素的文字')
    await expect(lastReply(page)).toContainText('没有改写措辞')

    // 3. 扩展关联节点：画布不新增元素，回复明确说明离线演示做不到
    await toggle.click()
    await panel.getByRole('button', { name: '扩展关联节点' }).click()
    await waitTurnIdle(page)
    await expect(lastReply(page)).toContainText('离线演示做不到')
    await expect(canvasElements(page)).toHaveCount(1)

    // 4. 统一排版风格：节点换成同一套配色，尺寸保持不变
    await toggle.click()
    await panel.getByRole('button', { name: '统一排版风格' }).click()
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

    await page.getByTestId('right-tab-agent').click()
    const workbench = rightWorkbench(page)
    const input = workbench.getByLabel('指令输入')
    await input.fill('请解释 @')
    const mentionPicker = workbench.getByTestId('mention-picker')
    await expect(mentionPicker).toBeVisible()
    await mentionPicker.locator('[data-testid^="mention-option-"]').first().click()
    const chip = workbench.locator('[data-testid^="mention-chip-"]')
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
