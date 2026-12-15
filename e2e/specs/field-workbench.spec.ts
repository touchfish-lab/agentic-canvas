import { test, expect } from '@playwright/test'
import { ensureRightDrawerOpen, sendPromptInRightAgent } from '../helpers/workbench'

test('@F4.9 附加代码文件后可在对话展开全部 115 行', async ({ page }) => {
  await page.goto('/')
  await ensureRightDrawerOpen(page)
  const drawer = page.getByTestId('right-workbench')
  await drawer.getByTestId('composer-add-context-btn').click()
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: '附加代码 / 文本文件' }).click()
  const text = Array.from({ length: 115 }, (_, i) => '    // example ' + i).join('\n')
  await (
    await picker
  ).setFiles({ name: 'harness.ts', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await expect(drawer.getByTitle('移除附件')).toContainText('harness.ts')
  await sendPromptInRightAgent(page, '请解释这段代码')
  const bubble = drawer.locator('.user-bubble').last()
  await expect(bubble).not.toContainText('example 114')
  await bubble.getByRole('button', { name: /展开全部/ }).click()
  expect(await bubble.textContent()).toContain(text)
})

for (const [name, prompt, total] of [
  ['赛程图', '生成 LOL S16 赛程晋级图', 30],
  ['路线图', '能否帮我绘制一张 12 周产品商业化路线图？', 11],
  ['泳道图', '请生成三层五阶段新用户旅程泳道图', 23],
] as const) {
  test('@F2.1 ' + name + '离线建图与适配', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await sendPromptInRightAgent(page, prompt)
    const elements = page.locator('.canvas-frame svg g[data-element-id]')
    await expect(elements).toHaveCount(total)
    await page.getByTestId('drawer-close-btn').click()
    await page.getByTestId('zoom-fit-btn').click()
    // 用最终屏幕上的中心坐标验收各列，不能依赖 SVG 绘制顺序或只数元素。
    const boxes = await elements.evaluateAll((els) =>
      els
        .map((el) => {
          const r = el.getBoundingClientRect()
          return {
            kind: el.getAttribute('data-type'),
            x: r.x + r.width / 2,
            y: r.y + r.height / 2,
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
          }
        })
        .sort((a, b) => a.x - b.x || a.y - b.y),
    )
    const cards = boxes.filter((b) => b.kind === 'shape')
    const notes = boxes.filter((b) => b.kind === 'text')
    const visible = [...cards, ...notes]
    expect(visible.every((b) => b.right > b.left && b.bottom > b.top)).toBe(true)
    const overlaps = visible.flatMap((first, index) =>
      visible
        .slice(index + 1)
        .filter(
          (other) =>
            first.right > other.left &&
            other.right > first.left &&
            first.bottom > other.top &&
            other.bottom > first.top,
        )
        .map((other) => [first, other]),
    )
    expect(overlaps).toEqual([])
    if (name === '赛程图') {
      expect(cards).toHaveLength(15)
      expect(boxes.filter((b) => b.kind === 'connector')).toHaveLength(14)
      for (let i = 0; i < 7; i++) {
        const upper = cards[2 * i]!,
          lower = cards[2 * i + 1]!,
          next = cards[8 + i]!
        expect(Math.abs(upper.x - lower.x)).toBeLessThanOrEqual(2)
        expect(next.left).toBeGreaterThan(upper.right)
        expect(Math.abs(next.y - (upper.y + lower.y) / 2)).toBeLessThanOrEqual(2)
      }
      return
    }
    if (name === '泳道图') {
      expect(cards).toHaveLength(18)
      expect(notes).toHaveLength(5)
      for (const [col, heading] of notes.entries()) {
        for (let row = 0; row < 3; row++) {
          const cell = cards[(col + 1) * 3 + row]!
          expect(Math.abs(cell.x - heading.x)).toBeLessThanOrEqual(2)
          expect(Math.abs(cell.y - cards[row]!.y)).toBeLessThanOrEqual(2)
        }
      }
      return
    }
    expect(cards).toHaveLength(4)
    expect(notes).toHaveLength(4)
    for (const [i, mark] of cards.entries()) {
      expect(Math.abs(mark.y - cards[0]!.y)).toBeLessThanOrEqual(2)
      expect(Math.abs(notes[i]!.x - mark.x)).toBeLessThanOrEqual(2)
      expect(notes[i]!.y < mark.y).toBe(i % 2 === 0)
    }
    await page.getByTestId('attribution-toggle-btn').click()
    const ai = page.getByTestId('attribution-filter-agent')
    await expect(ai).toContainText('11')
    await page.keyboard.press('Control+a')
    await page.getByTestId('selection-layout-toggle').click()
    await page.getByTestId('layout-tidy-grid').click()
    await expect(page.getByTestId('selection-layout-popover')).toHaveCount(0)
    await expect(ai).not.toContainText('11')
    await page.keyboard.press('Control+z')
    await expect(ai).toContainText('11')
  })
}

test('@F4.1 提及图名的解释、否定和查找均不写入新示例', async ({ page }) => {
  await page.goto('/')
  await sendPromptInRightAgent(page, '生成路线图')
  const items = page.locator('.canvas-frame svg g[data-element-id]')
  await expect(items).toHaveCount(11)
  const ids = () =>
    items.evaluateAll((els) => els.map((el) => el.getAttribute('data-element-id')).sort())
  const original = await ids()
  const drawer = page.getByTestId('right-workbench')
  for (const [prompt, response] of [
    ['请解释这张路线图', /当前画布共有|针对.*选中|针对提及/],
    ['请不要生成泳道图', /没有生成示例/],
    ['请查找路线图中的风险', /在当前画布中找到 2 个匹配「风险」的元素/],
  ] as const) {
    await sendPromptInRightAgent(page, prompt)
    await expect(drawer).toContainText(response)
    expect(await ids()).toEqual(original)
  }
  await page.reload()
  await expect(items).toHaveCount(11)
  expect(await ids()).toEqual(original)
})

test('@F4.9 破冰卡附件随草稿进入抽屉，发送后不会带入下一轮', async ({ page }) => {
  await page.goto('/')
  const launcher = page.getByTestId('command-bar-launcher')
  await launcher.locator('textarea').fill('请解释文件')
  await launcher.getByTestId('code-attachment').setInputFiles({
    name: 'demo.ts',
    mimeType: 'text/plain',
    buffer: Buffer.from('// sample-329'),
  })
  await expect(launcher.getByTitle('移除附件')).toContainText('demo.ts')
  await ensureRightDrawerOpen(page)
  const drawer = page.getByTestId('right-workbench')
  await expect(drawer.getByTitle('移除附件')).toContainText('demo.ts')
  const input = drawer.locator('textarea[data-agent-input]')
  await expect(input).toHaveValue('请解释文件')
  await input.press('Enter')
  const bubble = drawer.locator('.user-bubble').last()
  await expect(bubble).toContainText('sample-329')
  await expect(page.getByTitle('移除附件')).toHaveCount(0)
  await sendPromptInRightAgent(page, '继续说明')
  await expect(bubble).toContainText('继续说明')
  await expect(bubble).not.toContainText('sample-329')
})

for (const width of [1440, 1024, 660]) {
  test(
    '@F9.11 ' + width + 'px 缩放、选区、提示与体检按钮在抽屉开合后互不遮挡',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/')
      await page.getByTestId('launcher-pill-flawed-order').click()
      for (let i = 0; i < 4; i++) await page.getByTestId('zoom-out-btn').click()
      await page.keyboard.press('Control+a')
      await expect(page.getByTestId('shortcuts-hint-toast')).toBeVisible()
      for (const drawer of [false, true]) {
        if (drawer) await ensureRightDrawerOpen(page)
        const capsule = page.getByTestId('health-capsule')
        await expect(capsule).toBeVisible()
        await expect(page.getByTestId('selection-toolbar')).toBeVisible()
        await expect(page.getByTestId('zoom-restore-readable-btn')).toBeVisible()
        await expect
          .poll(() =>
            page.evaluate(() => {
              const ids = [
                'viewport-bar',
                'selection-toolbar',
                'shortcuts-hint-toast',
                'health-capsule',
              ]
              const boxes = ids.flatMap((id) => {
                const el = document.querySelector('[data-testid="' + id + '"]')
                return el ? [el.getBoundingClientRect()] : []
              })
              return boxes.every((box, i) =>
                boxes
                  .slice(i + 1)
                  .every(
                    (other) =>
                      box.bottom <= other.top ||
                      other.bottom <= box.top ||
                      box.right <= other.left ||
                      other.right <= box.left,
                  ),
              )
            }),
          )
          .toBe(true)
        for (const name of [
          'health-capsule-fix',
          'health-capsule-dismiss',
          'zoom-restore-readable-btn',
        ]) {
          await page.getByTestId(name).click({ trial: true, timeout: 3000 })
        }
      }
    },
  )
}

for (const [name, count] of [
  ['路线图', 11],
  ['赛程图', 30],
] as const) {
  test('@F9.4 ' + name + '适应后所有元素随抽屉开合保持 12px 净空', async ({ page }) => {
    await page.goto('/')
    await page.getByTestId('shortcuts-hint-close').click()
    await sendPromptInRightAgent(page, '生成' + name)
    const nodes = page.locator('.canvas-frame svg g[data-element-id]')
    await expect(nodes).toHaveCount(count)
    await page.getByTestId('zoom-fit-btn').click()
    for (const open of [true, false, true]) {
      if (!open) await page.getByTestId('drawer-close-btn').click()
      else await ensureRightDrawerOpen(page)
      // 等待真实抽屉及画布过渡完成，避免在进场第一帧误判。
      await page.getByTestId('workspace-body').evaluate(async (body) => {
        const animations = body
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        await Promise.allSettled(animations.map((a) => a.finished))
      })
      await expect
        .poll(() =>
          nodes.evaluateAll((elements) => {
            const rect = (s: string) => document.querySelector(s)?.getBoundingClientRect()
            const boxes = elements
              .map((e) => e.getBoundingClientRect())
              .filter((r) => r.width || r.height)
            const left = rect('.floating-toolbar')!.right,
              top = rect('.viewport-bar')!.bottom
            const right = rect('.workbench-drawer')?.left ?? innerWidth
            const bottom = rect('.canvas-command-bar')!.top
            return Math.min(
              ...boxes.flatMap((b) => [
                b.left - left,
                b.top - top,
                right - b.right,
                bottom - b.bottom,
              ]),
            )
          }),
        )
        .toBeGreaterThanOrEqual(12)
    }
    const restore = page.getByTestId('zoom-restore-readable-btn')
    if (name === '赛程图') {
      for (let i = 0; i < 6 && !(await restore.isVisible()); i++)
        await page.getByTestId('zoom-out-btn').click()
      await restore.click()
      await expect(restore).toHaveCount(0)
      await expect
        .poll(() =>
          nodes.evaluateAll((els) => {
            const left = document.querySelector('.floating-toolbar')!.getBoundingClientRect().right
            const right = document.querySelector('.workbench-drawer')!.getBoundingClientRect().left
            return els.filter((e) => {
              const b = e.getBoundingClientRect()
              return (
                e.getAttribute('data-type') === 'shape' &&
                b.left >= left &&
                b.right <= right &&
                b.top >= 140 &&
                b.bottom <= innerHeight - 100
              )
            }).length
          }),
        )
        .toBeGreaterThan(0)
    }
  })
}

test('@F4.9 59 项全选只占一行', async ({ page }) => {
  await page.goto('/')
  for (const [prompt, count] of [
    ['生成赛程图', 30],
    ['生成泳道图', 53],
    ['生成示例流程图', 59],
  ] as const) {
    await sendPromptInRightAgent(page, prompt)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(count)
  }
  await page.getByTestId('drawer-close-btn').click()
  await page.getByTestId('zoom-fit-btn').click()
  await page.keyboard.press('Control+a')
  const rail = page.getByTestId('command-bar-docked').getByTestId('composer-context-chips')
  await expect(rail).toContainText('已选 59 项')
  expect(await rail.evaluate((e) => e.getBoundingClientRect().height)).toBeLessThanOrEqual(44)
})
