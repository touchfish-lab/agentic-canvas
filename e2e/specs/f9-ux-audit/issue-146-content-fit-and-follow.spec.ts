/**
 * F9.4 · issue #146 回归：AI 生成的内容落到视野外且视图不跟随，「适应」只复位画板不按内容缩放。
 *
 * - 连续 4 次生成后，不手动平移即可看到最新一组元素完整位于画布可视区内（真实可见：不被画板裁剪、不被小地图遮挡）
 * - 点击「适应」后全部元素（含位于画板范围之外的）完整进入视野；画布为空或元素都在画板内时行为不变
 * - 用户手动新建、拖动元素时不触发视图跳变
 * - Agent 生成过程中正在输入 / 拖拽时，视图跟随延迟到操作结束
 * - 画板范围之外的元素可双击就地编辑；点击执行记录里的元素引用能把它定位到可视区域中央（不再受固定平移夹取限制）
 */

import { expect, test, type Page } from '@playwright/test'
import { buildShapeElement } from '../../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument } from '../../../src/shared/element'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

/** 画布上的全部元素分组 */
const ALL_GROUPS = '.canvas-frame svg g[data-element-id]'
/** 节点元素（文本 / 图形）；连线另有命中层，不计入包围盒与命中断言 */
const NODE_GROUPS = `${ALL_GROUPS}:not(:has([data-role="connector-hit"]))`

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface Viewport {
  panX: number
  panY: number
  scale: number
}

function centerOf(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

function unionOf(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  }
}

function sameBox(left: Box | null, right: Box | null): boolean {
  if (left === null || right === null) return left === right
  return (
    Math.abs(left.x - right.x) < 0.5 &&
    Math.abs(left.y - right.y) < 0.5 &&
    Math.abs(left.width - right.width) < 0.5 &&
    Math.abs(left.height - right.height) < 0.5
  )
}

async function readBox(page: Page, selector: string): Promise<Box | null> {
  return page.locator(selector).first().boundingBox()
}

/** 等待画板的平移 / 缩放过渡与进场动画完全停止：包围盒连续 0.4 秒不变 */
async function waitForCanvasSettled(page: Page): Promise<void> {
  let previous: Box | null = null
  let stableCount = 0
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const current = await readBox(page, '.canvas-frame')
    if (sameBox(current, previous)) {
      stableCount += 1
      if (stableCount >= 8) return
    } else {
      stableCount = 0
    }
    previous = current
    await page.waitForTimeout(50)
  }
  throw new Error('画板包围盒在 6 秒内未稳定')
}

/** 画板当前的视图状态（平移量与缩放），取自计算样式里的 transform 矩阵 */
async function readViewport(page: Page): Promise<Viewport> {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLElement>('.canvas-frame')!
    const transform = getComputedStyle(frame).transform
    if (transform === 'none') return { panX: 0, panY: 0, scale: 1 }
    // matrix(a, 0, 0, d, e, f): a 为缩放, e / f 为平移量
    const values = transform.slice('matrix('.length, -1).split(',').map(Number)
    return { panX: values[4]!, panY: values[5]!, scale: values[0]! }
  })
}

/** 画布可视区域：舞台扣除顶部视口工具条、底部工具岛以及展开时的右侧浮层抽屉占位 */
async function readVisibleArea(page: Page): Promise<Box> {
  const stage = await readBox(page, '.canvas-stage')
  expect(stage).not.toBeNull()
  const metrics = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector<HTMLElement>('.canvas-stage')!)
    const drawer = document.querySelector<HTMLElement>('.workbench-drawer')
    return {
      top: Number.parseFloat(style.paddingTop),
      bottom: Number.parseFloat(style.paddingBottom),
      drawerWidth: drawer !== null ? drawer.getBoundingClientRect().width : 0,
    }
  })
  return {
    x: stage!.x,
    y: stage!.y + metrics.top,
    width: Math.max(0, stage!.width - metrics.drawerWidth),
    height: stage!.height - metrics.top - metrics.bottom,
  }
}

function expectFullyInside(inner: Box, outer: Box, tolerance = 1): void {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - tolerance)
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - tolerance)
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + tolerance)
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + tolerance)
}

function expectDisjoint(left: Box, right: Box): void {
  const separated =
    left.x + left.width <= right.x + 0.5 ||
    right.x + right.width <= left.x + 0.5 ||
    left.y + left.height <= right.y + 0.5 ||
    right.y + right.height <= left.y + 0.5
  expect(separated).toBe(true)
}

/** 全部元素 ID → 是否节点（非连线）。页面内只返回可序列化的数组，Map 在测试侧组装 */
async function readElementKinds(page: Page): Promise<Map<string, boolean>> {
  const entries = await page.evaluate((selector) => {
    return Array.from(document.querySelectorAll<SVGGElement>(selector)).map((group) => ({
      id: group.getAttribute('data-element-id') ?? '',
      isNode: group.querySelector('[data-role="connector-hit"]') === null,
    }))
  }, ALL_GROUPS)
  return new Map(entries.map((entry) => [entry.id, entry.isNode]))
}

function nodeIdsOf(kinds: ReadonlyMap<string, boolean>, ids: readonly string[]): string[] {
  return ids.filter((id) => kinds.get(id) === true)
}

async function nodeBoxes(page: Page, ids: readonly string[]): Promise<Box[]> {
  const boxes: Box[] = []
  for (const id of ids) {
    const box = await page.locator(`${NODE_GROUPS}[data-element-id="${id}"]`).boundingBox()
    expect(box, `节点 ${id} 应当存在于画布上`).not.toBeNull()
    boxes.push(box!)
  }
  return boxes
}

/**
 * 节点在页面上的真实可见性：在包围盒中心做命中测试，命中的元素必须落在该节点自身内。
 * 只断言包围盒不够 —— 被画板裁掉的内容包围盒依然在舞台里，但命中会穿透到下层。
 */
async function expectNodesHitTestable(page: Page, ids: readonly string[]): Promise<void> {
  const results = await page.evaluate(
    ({ selector, wanted }) => {
      const targets = new Set(wanted as string[])
      return Array.from(document.querySelectorAll<SVGGElement>(selector))
        .map((group) => group.getAttribute('data-element-id') ?? '')
        .filter((id) => targets.has(id))
        .map((id) => {
          const group = document.querySelector<SVGGElement>(`${selector}[data-element-id="${id}"]`)!
          const rect = group.getBoundingClientRect()
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          return { id, hitSelf: hit !== null && group.contains(hit) }
        })
    },
    { selector: NODE_GROUPS, wanted: ids },
  )
  expect(results).toHaveLength(ids.length)
  for (const result of results) {
    expect(result.hitSelf, `节点 ${result.id} 应当真实可见（命中测试落在自身内）`).toBe(true)
  }
}

/**
 * 断言一组节点完整位于画布可视区域内、不被小地图遮挡，并且真实可见。
 * 返回这组节点的整体包围盒。
 */
async function expectNodesFullyVisible(
  page: Page,
  ids: readonly string[],
  label: string,
): Promise<Box> {
  expect(ids.length, `${label}：参与断言的节点数量`).toBeGreaterThan(0)
  const [visibleArea, minimap, stage] = await Promise.all([
    readVisibleArea(page),
    readBox(page, '.canvas-minimap'),
    readBox(page, '.canvas-stage'),
  ])
  const boxes = await nodeBoxes(page, ids)
  for (const box of boxes) {
    expectFullyInside(box, visibleArea)
    expectFullyInside(box, stage!)
  }
  const union = unionOf(boxes)
  // 小地图展开时，内容不应被它盖住
  if (minimap !== null) expectDisjoint(union, minimap)
  await expectNodesHitTestable(page, ids)
  return union
}

/** 等待一轮 Agent 执行结束（停止按钮消失）并等画板过渡稳定 */
async function waitForTurnSettled(page: Page): Promise<void> {
  await expect(
    page.locator('.canvas-command-bar').getByRole('button', { name: '停止' }),
  ).toHaveCount(0)
  // 回执和待适配状态随本轮结果一起提交。
  await expect(page.getByTestId('change-receipt')).toBeVisible()
  await waitForCanvasSettled(page)
}

/** 发送一条指令并等这一轮结束，返回本轮新增元素中节点的 ID */
async function generateOnce(page: Page, expectedTotal: number): Promise<string[]> {
  const before = new Set((await readElementKinds(page)).keys())
  await sendPromptInRightAgent(page, '生成示例流程图')
  await expect(page.locator(ALL_GROUPS)).toHaveCount(expectedTotal)
  await waitForTurnSettled(page)
  const kinds = await readElementKinds(page)
  return nodeIdsOf(
    kinds,
    [...kinds.keys()].filter((id) => !before.has(id)),
  )
}

/**
 * 前两次生成的内容都在画板内；第三次会追加到画板之外，需要视图跟随。
 * 在指令栏填入待发指令但不提交，等测试进入输入 / 按住指针状态后再不抢焦点地触发发送。
 * 返回这一轮开始前已有的元素 ID。
 */
async function armPendingGeneration(
  page: Page,
): Promise<{ before: Set<string>; baselineViewport: Viewport }> {
  await openBlankCanvasWorkspace(page)
  // 固定测量基准，避免首次使用提示在两次视口读数之间定时收起并触发重新适配。
  await page.getByTestId('shortcuts-hint-close').click()
  await waitForCanvasSettled(page)
  await generateOnce(page, 6)
  await generateOnce(page, 12)
  const baselineViewport = await readViewport(page)
  const kinds = await readElementKinds(page)
  await expectNodesFullyVisible(page, nodeIdsOf(kinds, [...kinds.keys()]), '前两轮全部节点')
  const before = new Set((await readElementKinds(page)).keys())
  await page.locator('textarea[data-agent-input]').fill('生成示例流程图')
  await expect(page.locator(ALL_GROUPS)).toHaveCount(12)
  expect(await readViewport(page)).toEqual(baselineViewport)
  return { before, baselineViewport }
}

/** 不改变焦点地触发发送（真实点击会把焦点移到按钮上），然后等这一轮自动应用结束 */
async function approveWithoutMovingFocus(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: '发送' })
    .evaluate((button) => (button as HTMLButtonElement).click())
  await expect(page.locator(ALL_GROUPS)).toHaveCount(18)
  // 留出视图跟随本该发生的时间（过渡 220ms）再等画板稳定
  await page.waitForTimeout(600)
  await waitForCanvasSettled(page)
}

test.describe('F9.4 生成内容视野跟随与「适应」按内容缩放（issue #146）', () => {
  test('@F9.4 连续 4 次生成后，不手动平移即可看到全部节点完整位于安全区内', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)
    const nodes: string[] = []

    for (let round = 1; round <= 4; round += 1) {
      // 最新生成的一组：3 个步骤框 + 1 个标题（2 条连线不计）
      const newNodes = await generateOnce(page, round * 6)
      expect(newNodes).toHaveLength(4)
      nodes.push(...newNodes)
      const union = await expectNodesFullyVisible(page, nodes, `第 ${round} 次生成`)
      for (const selector of [
        '.floating-toolbar',
        '.zoom-pill',
        '.workbench-drawer',
        '.change-receipt-bar',
        '.canvas-command-bar',
      ]) {
        const box = await readBox(page, selector)
        if (box) expectDisjoint(union, box)
      }
      const receipt = await readBox(page, '.change-receipt-bar')
      expect(receipt).not.toBeNull()
      expectDisjoint(receipt!, (await readBox(page, '.canvas-minimap'))!)
      if (round >= 3) {
        const frame = (await readBox(page, '.canvas-frame'))!
        const viewport = await readViewport(page)
        expect(frame.height).toBeGreaterThan(800 * viewport.scale + 1)
        const latest = unionOf(await nodeBoxes(page, newNodes))
        expect(latest.y).toBeGreaterThanOrEqual(frame.y + 800 * viewport.scale - 1)
        expectFullyInside(latest, frame)
      }
    }

    // 全程没有手动平移：最后一次的 24 个元素里，第 3、4 次生成的两组都在画板之外
    const kinds = await readElementKinds(page)
    expect([...kinds.values()].filter(Boolean)).toHaveLength(16)
  })

  test('@F9.4 重开画布自动适配，Ctrl+0 和 Meta+0 按内容中心恢复 100%', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(page.locator(NODE_GROUPS)).toHaveCount(1)
    await page.reload()
    await expect(page.locator(NODE_GROUPS)).toHaveCount(1)
    await expect(page.locator('.shortcuts-hint-toast')).toHaveCount(0)
    await ensureRightDrawerOpen(page)
    await waitForCanvasSettled(page)
    await expect(page.getByTestId('zoom-fit-btn')).toHaveClass(/active/)
    const stage = (await readVisibleArea(page))!
    const toolbar = (await readBox(page, '.floating-toolbar'))!
    const controls = (await readBox(page, '.zoom-pill'))!
    const map = (await readBox(page, '.canvas-minimap'))!
    const bar = (await readBox(page, '.canvas-command-bar'))!
    const bottom = Math.min(stage.y + stage.height, map.y, bar.y)
    const top = Math.max(stage.y, controls.y + controls.height)
    const centerX = (toolbar.x + toolbar.width + stage.x + stage.width) / 2
    for (const key of ['Control+0', 'Meta+0']) {
      await page.getByTestId('zoom-out-btn').click()
      await page.keyboard.press(key)
      await waitForCanvasSettled(page)
      const node = (await readBox(page, NODE_GROUPS))!
      expect((await readViewport(page)).scale).toBe(1)
      expect(Math.abs(centerOf(node).x - centerX)).toBeLessThanOrEqual(2)
      expect(Math.abs(centerOf(node).y - (top + bottom) / 2)).toBeLessThanOrEqual(2)
    }
  })

  test('@F9.4 点击「适应」后全部元素（含画板范围之外的）完整进入视野', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)
    let newest: string[] = []
    for (let round = 1; round <= 4; round += 1) newest = await generateOnce(page, round * 6)
    // 先把视图放大移开，确认「适应」确实把内容找回来
    await page.getByTestId('zoom-in-btn').click()
    await page.getByTestId('zoom-in-btn').click()
    await waitForCanvasSettled(page)
    const before = await readViewport(page)
    await page.getByTestId('zoom-fit-btn').click()
    await waitForCanvasSettled(page)

    const kinds = await readElementKinds(page)
    expect(kinds.size).toBe(24)
    await expectNodesFullyVisible(page, nodeIdsOf(kinds, [...kinds.keys()]), '适应后的全部节点')

    // 内容超出了画板：需要缩小才能完整看到，且「适应」按钮保持高亮的适配态
    const after = await readViewport(page)
    expect(after.scale).toBeLessThan(before.scale)
    await expect(page.getByTestId('zoom-fit-btn')).toHaveClass(/active/)
    // #326 适应以内容为准，画板空白可以超出舞台。
    const content = unionOf(await nodeBoxes(page, nodeIdsOf(kinds, [...kinds.keys()])))
    for (const selector of [
      '.zoom-pill',
      '.floating-toolbar',
      '.workbench-drawer',
      '.canvas-command-bar',
    ]) {
      const box = await readBox(page, selector)
      if (box) expectDisjoint(content, box)
    }
    // 扩张区域（超出默认 800px 高度）的节点不仅完整位于扩张后的画板内可见，双击也能就地进入编辑且编辑框精确对齐
    const outsideNode = page.locator(`${NODE_GROUPS}[data-element-id="${newest[1]}"]`)
    const nodeBox = await outsideNode.boundingBox()
    const frameBox = await readBox(page, '.canvas-frame')
    expect(nodeBox).not.toBeNull()
    expect(frameBox).not.toBeNull()
    expect(nodeBox!.y).toBeGreaterThanOrEqual(frameBox!.y + 800 * after.scale - 1)
    expect(nodeBox!.y + nodeBox!.height).toBeLessThanOrEqual(frameBox!.y + frameBox!.height + 1)
    await outsideNode.dblclick()
    const editor = page.getByTestId('inline-text-editor')
    await expect(editor).toBeVisible()
    const editorBox = await editor.boundingBox()
    expect(editorBox).not.toBeNull()
    expect(
      Math.abs(editorBox!.x + editorBox!.width / 2 - (nodeBox!.x + nodeBox!.width / 2)),
    ).toBeLessThanOrEqual(3)
    expect(
      Math.abs(editorBox!.y + editorBox!.height / 2 - (nodeBox!.y + nodeBox!.height / 2)),
    ).toBeLessThanOrEqual(3)
    await editor.press('Escape')
    await expect(editor).toHaveCount(0)
  })

  test('@F9.4 空画布适配画板，有内容时适配全部节点', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)
    const initial = await readViewport(page)
    const initialFrame = await readBox(page, '.canvas-frame')
    const readout = page.getByTestId('zoom-reset-btn')
    const initialReadout = await readout.textContent()

    // 空画布：放大并平移后点「适应」，回到默认的按画板适配视图（避开居中破冰卡在画布空白处滚动）
    await page.getByTestId('zoom-in-btn').click()
    await page.getByTestId('zoom-in-btn').click()
    const stage = await readBox(page, '.canvas-stage')
    expect(stage).not.toBeNull()
    await page.mouse.move(stage!.x + 120, stage!.y + 120)
    await page.mouse.wheel(240, 160)
    await waitForCanvasSettled(page)
    expect((await readViewport(page)).panY).toBeLessThan(0)

    await page.getByTestId('zoom-fit-btn').click()
    await waitForCanvasSettled(page)
    expect(await readViewport(page)).toEqual(initial)
    expect(sameBox(await readBox(page, '.canvas-frame'), initialFrame)).toBe(true)
    await expect(readout).toHaveText(initialReadout ?? '')

    // 有内容时按收起抽屉后的可用空间居中。
    await generateOnce(page, 6)
    await generateOnce(page, 12)
    await page.getByTestId('drawer-close-btn').click()
    await page.getByTestId('zoom-fit-btn').click()
    await waitForCanvasSettled(page)
    const kinds = await readElementKinds(page)
    await expectNodesFullyVisible(page, nodeIdsOf(kinds, [...kinds.keys()]), '画板内的全部节点')
  })

  test('@F9.4 用户手动新建、拖动元素时不触发视图跳变', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)
    const frameBefore = await readBox(page, '.canvas-frame')

    // 手工新建：新元素落在可视区域中心，视图保持不动
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(page.locator(ALL_GROUPS)).toHaveCount(1)
    await waitForCanvasSettled(page)
    expect(sameBox(await readBox(page, '.canvas-frame'), frameBefore)).toBe(true)

    // 拖动元素：元素跟着指针移动，视图保持不动
    const rectangle = page.locator(NODE_GROUPS).first()
    const before = await rectangle.boundingBox()
    expect(before).not.toBeNull()
    const start = centerOf(before!)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 48, start.y + 32, { steps: 8 })
    const during = await rectangle.boundingBox()
    await page.mouse.up()
    await waitForCanvasSettled(page)

    const after = await rectangle.boundingBox()
    expect(during).not.toBeNull()
    expect(after).not.toBeNull()
    expect(Math.abs(during!.x - before!.x - 48)).toBeLessThanOrEqual(1.5)
    expect(Math.abs(during!.y - before!.y - 32)).toBeLessThanOrEqual(1.5)
    expect(sameBox(after, during)).toBe(true)
    expect(sameBox(await readBox(page, '.canvas-frame'), frameBefore)).toBe(true)
  })

  test('@F9.4 Agent 生成过程中正在输入时，视图跟随延迟到输入结束', async ({ page }) => {
    const { before, baselineViewport } = await armPendingGeneration(page)

    // 用户正在输入（画布上的就地编辑框有焦点，且里面有还没提交的文字）时，这一轮生成结束。
    // 待确认期间右侧指令输入框按产品设计不可输入，所以用就地编辑来构造「正在输入」。
    await page.locator(NODE_GROUPS).first().dblclick()
    const editor = page.getByTestId('inline-text-editor')
    await editor.fill('还没写完的文字')
    await expect(editor).toBeFocused()
    await approveWithoutMovingFocus(page)

    // 视图没有被拉动
    const held = await readViewport(page)
    expect(held).toEqual(baselineViewport)

    // 输入结束（关掉编辑框、焦点离开）后才跟随：最新一组元素进入可视区域
    await editor.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect
      .poll(async () => (await readViewport(page)).scale, { timeout: 5_000 })
      .toBeLessThan(baselineViewport.scale)
    await waitForCanvasSettled(page)
    const kinds = await readElementKinds(page)
    const newNodes = nodeIdsOf(
      kinds,
      [...kinds.keys()].filter((id) => !before.has(id)),
    )
    expect(newNodes).toHaveLength(4)
    await expectNodesFullyVisible(page, newNodes, '延迟跟随后的最新一组')
  })

  test('@F9.4 空编辑器阻止浮层和窗口适配，清空后按最新宽度恢复，手动缩放取消下一次等待', async ({
    page,
  }) => {
    const cards = [100, 600, 1120].map((x, i) =>
      buildShapeElement({ x, y: 200 }, 'rectangle', i === 0 ? '初稿' : ''),
    )
    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument(),
        elements: Object.fromEntries(cards.map((card) => [card.id, card])),
      },
    })
    await page.getByTestId('shortcuts-hint-close').click()
    await page.getByTestId('zoom-fit-btn').click()
    await waitForCanvasSettled(page)
    const stage = await readVisibleArea(page)
    const shapes = page.locator('.canvas-frame g[data-type="shape"]')
    const editor = page.getByTestId('inline-text-editor')
    // SVG 捕获会阻止默认失焦。直接转向下一张卡时，原草稿仍应提交。
    await shapes.nth(0).dblclick()
    await editor.fill('已编辑')
    await shapes.nth(1).dblclick()
    await expect(shapes.nth(0)).toContainText('已编辑')
    await editor.fill('测试清空')
    await editor.fill('')
    await shapes.nth(2).dblclick()
    await expect(editor).toBeFocused()
    await expect(editor).toHaveValue('')
    const baseline = await readViewport(page)
    await page.setViewportSize({ width: 1300, height: 820 })
    await page.waitForTimeout(650)
    expect(await readViewport(page)).toEqual(baseline)
    await editor.fill('暂存')
    await page.setViewportSize({ width: 1120, height: 780 })
    await waitForCanvasSettled(page)
    expect(await readViewport(page)).toEqual(baseline)
    await editor.fill('')
    await expect.poll(async () => (await readViewport(page)).scale).toBeLessThan(baseline.scale)
    await waitForCanvasSettled(page)
    const resumed = await readViewport(page)
    await editor.fill('再次输入')
    await page.setViewportSize({ width: 1440, height: 900 })
    await waitForCanvasSettled(page)
    expect(await readViewport(page)).toEqual(resumed)
    await page.mouse.move(stage.x + 100, stage.y + 110)
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -120)
    await page.keyboard.up('Control')
    await expect.poll(async () => (await readViewport(page)).scale).toBeGreaterThan(resumed.scale)
    const manual = await readViewport(page)
    await editor.press('Escape')
    await waitForCanvasSettled(page)
    expect(await readViewport(page)).toEqual(manual)
    await page.getByTestId('zoom-fit-btn').click()
    await waitForCanvasSettled(page)
    expect(await readViewport(page)).toEqual(baseline)
  })

  test('@F9.4 协作者把节点拖到负坐标时，正在编辑的卡片保留屏幕位置和草稿', async ({
    page,
    browser,
  }) => {
    const room = '/?room=fit-draft-' + crypto.randomUUID()
    const peer = await browser.newPage()
    try {
      await page.goto(room)
      await peer.goto(room)
      await expect(page.getByTestId('collab-menu-btn')).toContainText('协作 · 2')
      await generateOnce(peer, 6)
      const shapes = ALL_GROUPS + '[data-type="shape"]'
      await expect(page.locator(shapes)).toHaveCount(3)
      await page.getByTestId('zoom-fit-btn').click()
      await waitForCanvasSettled(page)
      await page.locator(shapes).nth(1).dblclick()
      const editor = page.getByTestId('inline-text-editor')
      await editor.fill('本地未提交草稿')
      const before = await editor.boundingBox()
      expect(before).not.toBeNull()

      const first = peer.locator(shapes).first()
      const start = centerOf((await first.boundingBox())!)
      await peer.mouse.move(start.x, start.y)
      await peer.mouse.down()
      await peer.mouse.move(30, start.y, { steps: 6 })
      await peer.mouse.up()
      await expect
        .poll(async () =>
          Number(await page.locator(shapes).first().locator('rect').first().getAttribute('x')),
        )
        .toBeLessThan(0)
      await expect(editor).toBeFocused()
      await expect(editor).toHaveValue('本地未提交草稿')
      expect(await editor.boundingBox()).toEqual(before)
      await editor.press('Enter')
      await expect(peer.locator(shapes).nth(1)).toContainText('本地未提交草稿')
      await expect
        .poll(async () => Number(await page.locator('.canvas-frame').getAttribute('data-origin-x')))
        .toBeLessThan(0)
    } finally {
      await peer.close()
    }
  })

  test('@F9.4 等待输入结束时手动平移会取消该轮适配', async ({ page }) => {
    const { baselineViewport } = await armPendingGeneration(page)
    await page.locator(NODE_GROUPS).first().dblclick()
    const editor = page.getByTestId('inline-text-editor')
    await editor.fill('编辑中')
    await approveWithoutMovingFocus(page)
    const stage = (await readVisibleArea(page))!
    await page.mouse.move(stage.x + 110, stage.y + 110)
    await page.mouse.wheel(0, 120)
    await expect
      .poll(async () => (await readViewport(page)).panY)
      .toBeLessThan(baselineViewport.panY)
    const manual = await readViewport(page)
    await editor.press('Escape')
    await expect(editor).toHaveCount(0)
    await waitForCanvasSettled(page)
    expect(await readViewport(page)).toEqual(manual)
    expect(manual.scale).toBe(baselineViewport.scale)
  })

  test('@F9.4 Agent 生成过程中按住指针拖拽时，视图跟随延迟到松开', async ({ page }) => {
    const { before, baselineViewport } = await armPendingGeneration(page)

    // 按住画板内的一个节点向右下拖动，保持按住
    const target = page.locator(NODE_GROUPS).first()
    const targetId = await target.getAttribute('data-element-id')
    expect(targetId).not.toBeNull()
    const startBox = await target.boundingBox()
    expect(startBox).not.toBeNull()
    const start = centerOf(startBox!)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 40, start.y + 20, { steps: 6 })

    // 拖拽进行中这一轮生成结束：视图不动，节点仍跟在指针下
    await approveWithoutMovingFocus(page)
    const held = await readViewport(page)
    expect(held).toEqual(baselineViewport)
    const during = await target.boundingBox()
    expect(during).not.toBeNull()
    // 节点跟着指针移动（舞台缩放换算与对齐吸附允许 8px 以内的偏差）
    expect(Math.abs(during!.x - startBox!.x - 40)).toBeLessThanOrEqual(8)
    expect(Math.abs(during!.y - startBox!.y - 20)).toBeLessThanOrEqual(8)

    const beforeFrame = (await readBox(page, '.canvas-frame'))!
    await page.mouse.up()
    await expect
      .poll(async () => (await readViewport(page)).scale, { timeout: 5_000 })
      .toBeLessThan(baselineViewport.scale)
    await waitForCanvasSettled(page)
    const kinds = await readElementKinds(page)
    const newNodes = nodeIdsOf(
      kinds,
      [...kinds.keys()].filter((id) => !before.has(id)),
    )
    expect(newNodes).toHaveLength(4)
    await expectNodesFullyVisible(page, newNodes, '松开后的最新一组')

    // 比较同一画板坐标在缩放前后的投影。
    const viewport = await readViewport(page)
    const afterFrame = (await readBox(page, '.canvas-frame'))!
    const ratio = viewport.scale / baselineViewport.scale
    const landed = await page.locator(`${NODE_GROUPS}[data-element-id="${targetId}"]`).boundingBox()
    expect(landed).not.toBeNull()
    expect(
      Math.abs(landed!.x - (afterFrame.x + (during!.x - beforeFrame.x) * ratio)),
    ).toBeLessThanOrEqual(1.5)
    expect(
      Math.abs(landed!.y - (afterFrame.y + (during!.y - beforeFrame.y) * ratio)),
    ).toBeLessThanOrEqual(1.5)
  })

  test('@F9.4 点击执行记录里的元素引用，能定位到画板范围之外的元素', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)
    let newest: string[] = []
    // 第 3 组起每组顺延 310：第 6 组的步骤框在画板之下约 y 1956..2040
    for (let round = 1; round <= 6; round += 1) newest = await generateOnce(page, round * 6)
    const targetId = newest[newest.length - 1]!
    await page.getByTestId('zoom-reset-btn').click()
    await waitForCanvasSettled(page)
    const scaleBefore = (await readViewport(page)).scale

    // #197 执行记录按轮默认折叠：展开抽屉与最后一轮摘要行后再点击受影响元素引用
    await ensureRightDrawerOpen(page)
    const drawerPanel = page.getByTestId('right-workbench')
    const lastSummary = drawerPanel.getByTestId('exec-episode-summary').last()
    if ((await lastSummary.count()) > 0) {
      await lastSummary.click()
    }
    await drawerPanel.locator(`button.exec-ref[title="${targetId}"]`).click()
    await expect(page.locator(`${NODE_GROUPS}[data-element-id="${targetId}"]`)).toHaveAttribute(
      'data-highlighted',
      'true',
    )
    await waitForCanvasSettled(page)

    // 把它居中需要的纵向平移超过了原先写死的 ±500 夹取
    const viewport = await readViewport(page)
    expect(Math.abs(viewport.panY)).toBeGreaterThan(500)
    expect(viewport.scale).toBeCloseTo(scaleBefore, 5)

    // 节点中心落在安全区（可视区域再扣除右侧浮层抽屉与小地图的 8px 间隙）的中央
    const [nodeBox, visibleArea, minimap, drawer] = await Promise.all([
      page.locator(`${NODE_GROUPS}[data-element-id="${targetId}"]`).boundingBox(),
      readVisibleArea(page),
      readBox(page, '.canvas-minimap'),
      readBox(page, '.workbench-drawer'),
    ])
    expect(nodeBox).not.toBeNull()
    const safeRight = drawer === null ? visibleArea.x + visibleArea.width : drawer.x - 8
    const safeCenter = {
      x: (visibleArea.x + safeRight) / 2,
      y:
        (visibleArea.y + (minimap === null ? visibleArea.y + visibleArea.height : minimap.y - 8)) /
        2,
    }
    expect(Math.abs(nodeBox!.x + nodeBox!.width / 2 - safeCenter.x)).toBeLessThanOrEqual(2)
    expect(Math.abs(nodeBox!.y + nodeBox!.height / 2 - safeCenter.y)).toBeLessThanOrEqual(2)
    expectFullyInside(nodeBox!, visibleArea)
  })
})
