import { test, expect } from '@playwright/test'
import { makeDoc, regressions } from '../../src/tools/__tests__/fixtures/health-regressions'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

// 与 #362 的截图逐一核对。命中列表在规则单测中断言，这里验证工作台实际显示并保留截图。
for (const { name, elements, expected } of regressions) {
  test(name + ' 适应视图与静置体检', async ({ page }, info) => {
    await openSeededCanvasWorkspace(page, { document: makeDoc(elements), title: name })
    await page.getByTestId('zoom-fit-btn').click()
    for (const element of elements.filter((e) => e.type === 'shape')) {
      await expect(page.locator('[data-element-id="' + element.id + '"]').first()).toBeVisible()
    }
    // 体检胶囊需要连续空闲 2.5 秒，不能在尚未执行体检时判定为零告警。
    await page.waitForTimeout(3000)
    const capsule = page.getByTestId('health-capsule')
    await expect(capsule).toHaveCount(expected.length ? 1 : 0)
    await info.attach(name, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })
}
