import { expect, test } from '@playwright/test'
import { createCanvasStore } from '../../src/canvas/store'
import { createBuiltinToolRegistry } from '../../src/tools/builtin'
import { createTempIdScope } from '../../src/tools/temp-id'
import { login, refresh } from '../../src/tools/__tests__/sequence-fixture'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

test('@F2.13 场景 13：五列八步登录与追加刷新锁后，生命线、箭头和标签对齐', async ({ page }) => {
  const store = createCanvasStore()
  const registry = createBuiltinToolRegistry()
  let serial = 0
  const context = {
    actorId: 'agent',
    store: { getDocument: () => store.getDocument(), apply: store.applyTransaction.bind(store) },
    tempIds: createTempIdScope(() => 'sequence-' + ++serial),
  }
  const created = await registry.execute(
    { callId: 'initial', toolName: 'create_scene', input: login },
    { ...context, episode: 'login' },
  )
  if (!created.ok) throw new Error(created.message)
  const sceneId = created.affectedIds.at(-1)!
  const appended = await registry.execute(
    { callId: 'append', toolName: 'reflow_scene', input: { sceneId, appendMessages: refresh } },
    { ...context, episode: 'refresh' },
  )
  if (!appended.ok) throw new Error(appended.message)
  const { document, transactions } = store.getSnapshot()
  await openSeededCanvasWorkspace(page, { document, transactions })
  const frame = page.locator('.canvas-frame')
  const labels = frame.locator('[data-role="connector-label"]')
  const messages = [...login.messages, ...refresh]
  await expect(labels).toHaveCount(messages.length)
  const paths = await frame.locator('[data-role="connector-line"]').evaluateAll((lines) =>
    lines.map((element) => {
      const path = element as SVGPathElement
      const start = path.getPointAtLength(0)
      const end = path.getPointAtLength(path.getTotalLength())
      const box = path.getBBox()
      return {
        from: start.x,
        to: end.x,
        y: start.y,
        endY: end.y,
        width: box.width,
        height: box.height,
        arrow: path.hasAttribute('marker-end'),
        dashed: path.hasAttribute('stroke-dasharray'),
      }
    }),
  )
  const lanes = paths.filter((p) => !p.arrow).sort((a, b) => a.from - b.from)
  const steps = paths.filter((p) => p.arrow).sort((a, b) => a.y - b.y)
  expect(lanes).toHaveLength(5)
  expect(steps).toHaveLength(messages.length)
  for (const lane of lanes) {
    expect(lane.width).toBeLessThan(1)
    expect(lane.dashed).toBe(true)
    expect(lane.y).toBeLessThan(steps[0].y)
    expect(lane.endY).toBeGreaterThan(steps.at(-1)!.y)
  }
  const bounds = await frame.locator('[data-role="connector-label-group"]').evaluateAll((nodes) =>
    nodes
      .map((n) => {
        const { y, height } = (n as SVGGElement).getBBox()
        return { y, bottom: y + height, text: n.textContent }
      })
      .sort((a, b) => a.y - b.y),
  )
  for (const [i, step] of steps.entries()) {
    const message = messages[i]
    expect(step.height).toBeLessThan(1)
    expect(step.dashed).toBe(Boolean(message.reply))
    expect(
      Math.abs(step.from - lanes[login.participants.indexOf(message.from)].from),
    ).toBeLessThanOrEqual(5)
    expect(
      Math.abs(step.to - lanes[login.participants.indexOf(message.to)].from),
    ).toBeLessThanOrEqual(5)
    expect(bounds[i].text).toBe(String(i + 1) + '. ' + message.text)
    if (i > 0) expect(bounds[i].y).toBeGreaterThan(bounds[i - 1].bottom)
  }
  await page.getByTestId('scene-frame-edit').click()
  const dialog = page.getByRole('dialog', { name: '场景内容' })
  const last = dialog.getByRole('textbox').last()
  await expect(last).toHaveValue(refresh.at(-1)!.text)
  await last.fill('同步新令牌，释放锁')
  await dialog.getByRole('button', { name: '保存并重排' }).click()
  await expect(labels.filter({ hasText: '同步新令牌，释放锁' })).toHaveCount(1)
})
