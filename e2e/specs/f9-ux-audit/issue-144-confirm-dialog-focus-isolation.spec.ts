/**
 * issue #144 · 确认弹窗未隔离键盘（真机回归，功能点 F9.2）
 *
 * 锁定的用户可见行为：
 * 1. 确认弹窗打开后焦点落在「取消」，Tab / Shift+Tab 只在弹窗内循环，键盘焦点可见；
 * 2. 弹窗打开期间，Delete / Backspace / 方向键 / Ctrl+Z / Ctrl+Shift+Z / Ctrl+D / V / H 等快捷键
 *    以及真实鼠标点击都作用不到背后的画布、侧栏与右侧面板；
 * 3. Esc 关闭弹窗且不执行任何动作，关闭后焦点回到打开弹窗的按钮，快捷键随即恢复生效；
 * 4. 「清空所有画布？」「关闭当前画布？」「新建画布？」「撤回此轮？」四个弹窗逐一成立；
 * 5. 从设置抽屉打开清空确认时弹窗位于抽屉之上，同一次 Esc 只关闭最上层的确认弹窗。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../../helpers/workbench'

const DOC_STORAGE_KEY = 'ac::canvas::agentic_canvas_doc'
const SESSIONS_STORAGE_KEY = 'ac::canvas::sessions::v1'

/** 与 issue 验收标准列出的按键一一对应 */
const BLOCKED_KEYS = [
  'Delete',
  'Backspace',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Control+z',
  'Control+Shift+z',
  'Control+d',
  'v',
  'h',
] as const

const canvasElements = (page: Page) => page.locator('.canvas-frame svg g[data-element-id]')
const firstShape = (page: Page) =>
  page.locator('.canvas-frame svg g[data-element-id][data-type="shape"]').first()

/** 与快捷键相关的全部可观察状态：画布文档、选区、撤销 / 重做栈、创作工具与专注模式 */
function readShortcutState(page: Page) {
  return page.evaluate((docKey) => {
    const buttonState = (label: string) =>
      (document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null)
        ?.disabled ?? null
    return {
      doc: window.localStorage.getItem(docKey),
      selectedIds: Array.from(
        document.querySelectorAll('[data-element-id][data-highlighted="true"]'),
      ).map((node) => node.getAttribute('data-element-id')),
      undoDisabled: buttonState('撤销'),
      redoDisabled: buttonState('重做'),
      panMode: document
        .querySelector('button[aria-label="平移模式"]')
        ?.getAttribute('aria-pressed'),
      panReady: document.querySelector('.canvas-stage')?.classList.contains('is-pan-ready'),
      zenMode: document.querySelector('.app-shell')?.classList.contains('is-zen-mode'),
      agentTabSelected: document
        .querySelector('[data-testid="right-tab-agent"]')
        ?.getAttribute('aria-selected'),
    }
  }, DOC_STORAGE_KEY)
}

/** 当前画布文档快照（每次事务后同步落盘，可直接反映 store 文档是否变化） */
function readStoredDocument(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), DOC_STORAGE_KEY)
}

/** 弹窗所在层（.app-shell 的直接子节点）的 inert 标记情况 */
function readShellLayerInert(page: Page): Promise<{ cls: string; inert: boolean }[]> {
  return page.evaluate(() =>
    Array.from(document.querySelector('.app-shell')!.children).map((node) => ({
      cls: node.className.split(' ')[0] ?? node.tagName.toLowerCase(),
      inert: node.hasAttribute('inert'),
    })),
  )
}

/** 目标中心点的真实命中结果：返回命中的最内层元素所在的遮罩层（标签名.首个类名） */
async function hitLayerAt(page: Page, target: Locator): Promise<string | null> {
  const box = await target.boundingBox()
  expect(box).not.toBeNull()
  const x = box!.x + box!.width / 2
  const y = box!.y + box!.height / 2
  return page.evaluate(
    ([px, py]) => {
      // 用 class 属性而非 className：SVG 元素的 className 不是字符串
      const describe = (node: Element) =>
        `${node.tagName.toLowerCase()}.${node.getAttribute('class')?.split(' ')[0] ?? ''}`
      const hit = document.elementFromPoint(px, py)
      if (hit === null) return null
      const layer = hit.closest('.confirm-backdrop, .confirm-dialog, .settings-scrim')
      return layer === null ? describe(hit) : describe(layer)
    },
    [x, y],
  )
}

/** 在目标中心点做一次真实鼠标点击（弹窗打开期间应落在遮罩上，点不到目标本身） */
async function clickBehindModal(page: Page, target: Locator): Promise<void> {
  expect(await hitLayerAt(page, target)).toMatch(/^div\.(confirm-backdrop|confirm-dialog)$/)
  const box = (await target.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/**
 * 目标中心点处的真实层叠顺序（自上而下）。inert 节点不参与命中测试，测量前临时摘掉设置遮罩的
 * inert 再复原，才能量出「确认弹窗与设置抽屉谁压在上面」。
 */
async function stackingAt(page: Page, target: Locator): Promise<string[]> {
  const box = (await target.boundingBox())!
  return page.evaluate(
    ([px, py]) => {
      const scrim = document.querySelector('.settings-scrim')
      scrim?.removeAttribute('inert')
      const stack = document.elementsFromPoint(px, py).map((node) => {
        // 只认实际命中的元素，玻璃组件附加的类名顺序不影响层叠关系。
        if (node.matches('button.confirm-cancel')) return 'button.confirm-cancel'
        if (node.matches('div.settings-scrim')) return 'div.settings-scrim'
        return node.tagName.toLowerCase()
      })
      scrim?.setAttribute('inert', '')
      return stack
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  )
}

/** 当前获得焦点的元素是否为页面主体（点击遮罩空白处后焦点会回到这里，与修复前弹窗打开时的状态相同） */
function isBodyFocused(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement === document.body)
}

/** 依次按下全部被屏蔽的快捷键（真实按键，事件目标取决于当前焦点位置） */
async function pressBlockedKeys(page: Page): Promise<void> {
  for (const key of BLOCKED_KEYS) await page.keyboard.press(key)
}

/** 当前获得焦点的元素是否带有可见的键盘焦点描边 */
function focusOutline(element: Element): { style: string; width: string } {
  const style = getComputedStyle(element)
  return { style: style.outlineStyle, width: style.outlineWidth }
}

/** 断言弹窗打开期间的模态契约：焦点在「取消」、同层其余节点 inert、Tab 只在弹窗内循环 */
async function expectModalOpenState(
  page: Page,
  dialogTestId: string,
  cancelTestId: string,
  confirmTestId: string,
): Promise<void> {
  await expect(page.getByTestId(dialogTestId)).toBeVisible()
  await expect(page.getByTestId(dialogTestId)).toHaveAttribute('aria-modal', 'true')

  // 打开后焦点落在「取消」
  await expect(page.getByTestId(cancelTestId)).toBeFocused()

  // 弹窗所在层的其余节点（侧栏、工作区、设置抽屉等）全部 inert，弹窗自身不受影响
  const layer = await readShellLayerInert(page)
  const outside = layer.filter((node) => node.cls !== 'confirm-backdrop')
  expect(outside.length).toBeGreaterThan(0)
  expect(outside.filter((node) => !node.inert)).toEqual([])
  expect(layer.find((node) => node.cls === 'confirm-backdrop')?.inert).toBe(false)

  // Tab / Shift+Tab 只在弹窗内循环，键盘焦点可见（有描边）
  await page.keyboard.press('Tab')
  await expect(page.getByTestId(confirmTestId)).toBeFocused()
  expect(await page.getByTestId(confirmTestId).evaluate(focusOutline)).toEqual({
    style: 'solid',
    width: '2px',
  })
  await page.keyboard.press('Tab')
  await expect(page.getByTestId(cancelTestId)).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByTestId(confirmTestId)).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByTestId(cancelTestId)).toBeFocused()
}

/** 断言弹窗已关闭：遮罩消失、不再有任何 inert 节点 */
async function expectDialogClosed(page: Page, dialogTestId: string): Promise<void> {
  await expect(page.getByTestId(dialogTestId)).toHaveCount(0)
  await expect(page.locator('.confirm-backdrop')).toHaveCount(0)
  await expect(page.locator('[inert]')).toHaveCount(0)
}

test.describe('确认弹窗模态隔离（issue #144）', () => {
  test('@F9.2 关闭画布弹窗打开时快捷键与鼠标都作用不到背后画布，Esc 关闭并归还焦点', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)

    // 复现路径：选中一个带连线的图形节点
    await firstShape(page).click()
    await expect(page.getByTestId('selection-toolbar')).toBeVisible()
    const before = await readShortcutState(page)
    expect(before.selectedIds).toHaveLength(1)

    // 顶栏「更多画布操作」→「关闭画布」，不点任何地方
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('close-canvas-menu-item').click()
    await expectModalOpenState(
      page,
      'confirm-dialog-close-canvas',
      'confirm-dialog-close-canvas-cancel',
      'confirm-dialog-close-canvas-confirm',
    )

    // A. 焦点在弹窗内时直接按快捷键：画布元素、选区、撤销栈与创作工具均不变
    await pressBlockedKeys(page)
    await page.keyboard.press('Control+k')
    expect(await readShortcutState(page)).toEqual(before)
    await expect(canvasElements(page)).toHaveCount(6)
    await expect(page.getByTestId('confirm-dialog-close-canvas')).toBeVisible()
    await expect(page.getByTestId('command-palette')).toHaveCount(0)
    await expect(page.getByTestId('canvas-more-popover')).toHaveCount(0)

    // 真实鼠标点击背后的画布节点、空白画布、侧栏按钮、右侧面板标签与顶栏按钮：全部落在遮罩上
    await clickBehindModal(page, canvasElements(page).nth(2))
    await clickBehindModal(page, page.locator('[data-role="canvas-background"]'))
    await clickBehindModal(page, page.locator('.new-canvas-btn'))
    await clickBehindModal(page, page.getByTestId('right-tab-inspector'))
    await clickBehindModal(page, page.getByTestId('canvas-more-btn'))
    expect(await readShortcutState(page)).toEqual(before)
    await expect(page.getByTestId('selection-toolbar')).toBeVisible()
    await expect(page.locator('.confirm-backdrop')).toHaveCount(1)
    await expect(page.getByTestId('canvas-more-popover')).toHaveCount(0)

    // B. 点击遮罩后焦点回到页面主体（正是修复前弹窗打开时的焦点状态）：守卫不依赖焦点位置
    expect(await isBodyFocused(page)).toBe(true)
    await pressBlockedKeys(page)
    await page.keyboard.press('Control+k')
    // 按住 Space 期间画布不得进入平移待命态（松开后状态会自动复位，必须在按住时读取）
    await page.keyboard.down('Space')
    expect(await readShortcutState(page)).toEqual(before)
    await expect(page.locator('.canvas-stage')).not.toHaveClass(/is-pan-ready/)
    await page.keyboard.up('Space')
    expect(await readShortcutState(page)).toEqual(before)
    await expect(canvasElements(page)).toHaveCount(6)
    await expect(page.getByTestId('confirm-dialog-close-canvas')).toBeVisible()
    await expect(page.getByTestId('command-palette')).toHaveCount(0)
    expect(await isBodyFocused(page)).toBe(true)

    // Tab 把焦点拉回弹窗内，之后继续在弹窗内循环
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('confirm-dialog-close-canvas-cancel')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('confirm-dialog-close-canvas-confirm')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('confirm-dialog-close-canvas-cancel')).toBeFocused()

    // Esc 关闭弹窗：不执行关闭画布，焦点回到菜单入口「更多画布操作」按钮
    await page.keyboard.press('Escape')
    await expectDialogClosed(page, 'confirm-dialog-close-canvas')
    await expect(page.getByTestId('canvas-more-btn')).toBeFocused()
    expect(await readShortcutState(page)).toEqual(before)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(canvasElements(page)).toHaveCount(6)

    // 弹窗关闭后同样的快捷键立即恢复作用
    await page.keyboard.press('Delete')
    expect(await canvasElements(page).count()).toBeLessThan(6)
    await page.keyboard.press('Control+z')
    await expect(canvasElements(page)).toHaveCount(6)
  })

  test('@F9.2 清空所有画布、新建画布、撤回本轮三个确认弹窗同样隔离键盘与鼠标，Esc 关闭不执行动作并归还焦点', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(canvasElements(page)).toHaveCount(6)
    const sidebar = page.getByRole('complementary', { name: '工作区导航' })
    await firstShape(page).click()
    await expect(page.getByTestId('selection-toolbar')).toBeVisible()
    const before = await readShortcutState(page)

    // 1. 「清空所有画布？」—— 左侧栏
    const clearAllBtn = sidebar.getByRole('button', { name: '清空所有画布' })
    await clearAllBtn.click()
    await expectModalOpenState(
      page,
      'confirm-dialog-clear-all',
      'confirm-dialog-clear-all-cancel',
      'confirm-dialog-clear-all-confirm',
    )
    await pressBlockedKeys(page)
    await clickBehindModal(page, firstShape(page))
    await clickBehindModal(page, page.getByTestId('right-tab-inspector'))
    // 点击遮罩后焦点回到页面主体，再按一遍：守卫同样不依赖焦点位置
    await pressBlockedKeys(page)
    expect(await readShortcutState(page)).toEqual(before)
    // 点击没有在确认弹窗之上叠开第二个弹窗
    await expect(page.locator('.confirm-backdrop')).toHaveCount(1)
    await expect(page.getByTestId('confirm-dialog-clear-all')).toBeVisible()
    await page.keyboard.press('Escape')
    await expectDialogClosed(page, 'confirm-dialog-clear-all')
    await expect(clearAllBtn).toBeFocused()
    // 未执行清空：本地画布数据原样保留
    expect(
      await page.evaluate((key) => window.localStorage.getItem(key), SESSIONS_STORAGE_KEY),
    ).not.toBeNull()
    await expect(canvasElements(page)).toHaveCount(6)
    expect(await readShortcutState(page)).toEqual(before)

    // 2. 「新建画布？」—— 左侧栏
    const newCanvasBtn = sidebar.getByRole('button', { name: '新建画布' })
    await newCanvasBtn.click()
    await expectModalOpenState(
      page,
      'confirm-dialog-new-canvas',
      'confirm-dialog-new-canvas-cancel',
      'confirm-dialog-new-canvas-confirm',
    )
    await pressBlockedKeys(page)
    await clickBehindModal(page, clearAllBtn)
    await pressBlockedKeys(page)
    expect(await readShortcutState(page)).toEqual(before)
    await expect(page.locator('.confirm-backdrop')).toHaveCount(1)
    await expect(page.getByTestId('confirm-dialog-new-canvas')).toBeVisible()
    await page.keyboard.press('Escape')
    await expectDialogClosed(page, 'confirm-dialog-new-canvas')
    await expect(newCanvasBtn).toBeFocused()
    // 未执行新建：仍停留在当前画布工作区
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(page.getByText('画成一张图')).toHaveCount(0)
    await expect(canvasElements(page)).toHaveCount(6)

    // 3. 「确认撤回本轮操作？」—— 操作日志的「撤回此轮」
    await page.getByTestId('right-tab-audit').click()
    const timeline = page.getByTestId('audit-timeline')
    const revertBtn = timeline.locator('[data-testid^="audit-revert-"]').first()
    await revertBtn.click()
    await expectModalOpenState(
      page,
      'confirm-revert-episode-dialog',
      'confirm-revert-episode-cancel',
      'confirm-revert-episode-btn',
    )
    const auditBefore = await readShortcutState(page)
    await pressBlockedKeys(page)
    await clickBehindModal(page, firstShape(page))
    await clickBehindModal(page, page.getByTestId('right-tab-agent'))
    await pressBlockedKeys(page)
    expect(await readShortcutState(page)).toEqual(auditBefore)
    await page.keyboard.press('Escape')
    await expectDialogClosed(page, 'confirm-revert-episode-dialog')
    await expect(revertBtn).toBeFocused()
    // 未执行撤回：AI 创建的元素原样保留，撤回入口仍在
    await expect(canvasElements(page)).toHaveCount(6)
    await expect(revertBtn).toBeVisible()
    await expect(timeline.getByText('已撤回')).toHaveCount(0)
    expect(await readStoredDocument(page)).toBe(before.doc)
  })

  test('@F9.2 从设置抽屉打开清空确认时弹窗位于抽屉之上，Esc 只关闭弹窗并把焦点还给抽屉里的触发按钮', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const sidebar = page.getByRole('complementary', { name: '工作区导航' })
    await sidebar.getByRole('button', { name: '设置' }).click()
    const drawer = page.getByRole('dialog', { name: '设置' })
    await expect(drawer).toBeVisible()

    await drawer.getByTestId('settings-nav-data').click()
    const trigger = drawer.getByRole('button', { name: '清空所有画布与对话记录' })
    await trigger.click()
    const dialog = page.getByTestId('confirm-dialog-clear-all')
    const cancel = page.getByTestId('confirm-dialog-clear-all-cancel')
    await expect(dialog).toBeVisible()

    // 确认弹窗压在设置抽屉及其遮罩之上：取消按钮中心点落在确认弹窗内
    expect(await hitLayerAt(page, cancel)).toBe('div.confirm-dialog')
    // 真实层叠顺序：摘掉 inert 后量出来仍是「取消」按钮在最上、设置遮罩在其下
    const stacking = await stackingAt(page, cancel)
    expect(stacking[0]).toBe('button.confirm-cancel')
    expect(stacking.indexOf('button.confirm-cancel')).toBeLessThan(
      stacking.indexOf('div.settings-scrim'),
    )
    await expect(cancel).toBeFocused()
    await expect(page.locator('.settings-drawer')).toHaveAttribute('inert', '')
    await expect(page.locator('.settings-scrim')).toHaveAttribute('inert', '')

    // 直接点击「取消」：只关闭确认弹窗，设置抽屉保持打开，焦点回到触发按钮
    await cancel.click()
    await expectDialogClosed(page, 'confirm-dialog-clear-all')
    await expect(drawer).toBeVisible()
    await expect(trigger).toBeFocused()

    // 再打开一次并按 Esc：同一次 Esc 只关闭最上层的确认弹窗
    await trigger.click()
    await expect(dialog).toBeVisible()
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Escape')
    await expectDialogClosed(page, 'confirm-dialog-clear-all')
    await expect(drawer).toBeVisible()
    await expect(trigger).toBeFocused()

    // 未执行清空：本地画布数据原样保留
    expect(
      await page.evaluate((key) => window.localStorage.getItem(key), SESSIONS_STORAGE_KEY),
    ).not.toBeNull()
    await expect(page.locator('.canvas-stage')).toBeVisible()
  })

  test('@F9.2 确认弹窗打开时 Ctrl+K 不再叠开命令面板，命令面板自身打开时 Ctrl+K 仍可关闭它', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 命令面板自己也是模态弹窗：原有的「再按一次 Ctrl+K 关闭」必须保留
    await page.keyboard.press('Control+k')
    await expect(page.getByTestId('command-palette')).toBeVisible()
    await page.keyboard.press('Control+k')
    await expect(page.getByTestId('command-palette')).toHaveCount(0)

    // 确认弹窗打开期间，Ctrl+K 不得在其上再叠开命令面板
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('close-canvas-menu-item').click()
    await expect(page.getByTestId('confirm-dialog-close-canvas')).toBeVisible()
    await page.keyboard.press('Control+k')
    await expect(page.getByTestId('command-palette')).toHaveCount(0)
    await expect(page.getByTestId('confirm-dialog-close-canvas')).toBeVisible()
  })
})
