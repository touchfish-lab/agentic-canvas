import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { parseCanvasReproBundle } from '../../src/canvas/export'
import {
  DOC_STORAGE_KEY,
  SESSIONS_STORAGE_KEY,
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
} from '../helpers/workbench'

test.describe('F3 持久化恢复、损坏自愈、真机文件导出与多标签页租约锁', () => {
  test('@F3.1 刷新浏览器后画布元素与 Agent 会话执行记录完整恢复', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    await page.reload()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    await page.getByTestId('right-tab-agent').click()
    await expect(page.getByTestId('right-workbench')).toContainText('生成示例流程图')
  })

  test('@F3.2 注入损坏 localStorage 数据时弹出告警横幅并以安全空画布兜底可用', async ({ page }) => {
    await page.addInitScript(
      ({ docKey, sessionsKey }) => {
        if (window.sessionStorage.getItem('__corrupt_injected__') === '1') return
        window.sessionStorage.setItem('__corrupt_injected__', '1')
        window.localStorage.setItem(docKey, '{broken-json-payload')
        window.localStorage.setItem(sessionsKey, '{broken-sessions-payload')
      },
      { docKey: DOC_STORAGE_KEY, sessionsKey: SESSIONS_STORAGE_KEY },
    )

    await page.goto('/')
    await expect(page.getByTestId('right-workbench')).toBeVisible()

    const hasRestoreAlert = await page.getByTestId('restore-warning').isVisible()
    const hasSessionsAlert = await page.getByTestId('sessions-warning').isVisible()
    expect(hasRestoreAlert || hasSessionsAlert).toBe(true)

    // 兜底后画布依然可正常创作
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
  })

  test('@F3.3 真机导出 SVG（含 XHTML 命名空间）、高清 PNG（校验魔数头）、JSON 与故障复现包', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 1. 导出 SVG 并验证 XHTML xmlns 与节点文案存在
    await page.getByTestId('export-menu-btn').click()
    const [svgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-svg-btn').click(),
    ])
    const svgPath = await svgDownload.path()
    expect(svgPath).not.toBeNull()
    const svgContent = readFileSync(svgPath!, 'utf8')
    expect(svgContent).toContain('xmlns="http://www.w3.org/1999/xhtml"')
    expect(svgContent).toContain('Agent 推理')

    // 2. 导出高清 PNG 位图并校验真实 PNG 8 字节文件头签名 (\x89PNG\r\n\x1a\n)
    await page.getByTestId('export-menu-btn').click()
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-png-btn').click(),
    ])
    const pngPath = await pngDownload.path()
    expect(pngPath).not.toBeNull()
    const pngBytes = readFileSync(pngPath!)
    expect(pngBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
      true,
    )

    // 3. 导出 JSON 文档快照
    await page.getByTestId('export-menu-btn').click()
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-json-btn').click(),
    ])
    const jsonPath = await jsonDownload.path()
    const parsedDoc = JSON.parse(readFileSync(jsonPath!, 'utf8')) as {
      elements: Record<string, unknown>
    }
    expect(Object.keys(parsedDoc.elements)).toHaveLength(6)

    // 4. 导出故障复现包 (.repro.json) 并通过解析器结构校验
    //    （入口收在导出菜单底部默认收起的「开发者」分组里，需先展开）
    await page.getByTestId('export-menu-btn').click()
    await page.getByTestId('export-developer-toggle').click()
    const [reproDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-repro-btn').click(),
    ])
    expect(reproDownload.suggestedFilename()).toMatch(/\.repro\.json$/)
    const reproPath = await reproDownload.path()
    const bundle = parseCanvasReproBundle(readFileSync(reproPath!, 'utf8'))
    expect(Object.keys(bundle.document.elements)).toHaveLength(6)
    expect(bundle.transactions.length).toBeGreaterThanOrEqual(1)
  })

  test('@F3.4 同浏览器上下文双标签页共享同一画布时写入租约锁拦截并发冲突', async ({ context }) => {
    const page1 = await context.newPage()
    await openBlankCanvasWorkspace(page1)

    // 获取当前活跃 canvasId 并人为写入未过期的异源 tabId 租约锁
    const activeCanvasId = await page1.evaluate((sessionsKey) => {
      const raw = window.localStorage.getItem(sessionsKey)
      if (!raw) return 'default'
      const parsed = JSON.parse(raw) as { activeId?: string }
      return parsed.activeId ?? 'default'
    }, SESSIONS_STORAGE_KEY)

    const page2 = await context.newPage()
    await page2.goto('/')
    const startBtn = page2.getByRole('button', { name: '从空白画布开始' })
    if (await startBtn.isVisible()) await startBtn.click()

    await page2.evaluate((cid) => {
      window.localStorage.setItem(
        `ac::agent::lock::v1::${cid}`,
        JSON.stringify({
          tabId: 'other-tab-holder-lock',
          holderId: 'other-tab-holder-lock',
          expiresAt: Date.now() + 60_000,
        }),
      )
      window.dispatchEvent(new StorageEvent('storage', { key: `ac::agent::lock::v1::${cid}` }))
    }, activeCanvasId)

    await page2.reload()
    const startBtnAfter = page2.getByRole('button', { name: '从空白画布开始' })
    if (await startBtnAfter.isVisible()) await startBtnAfter.click()
    await page2.getByTestId('right-tab-agent').click()

    // 租约被其他标签页持有时，page2 输入框自动禁用或提示只读保护，防止双页并发写坏同一画布
    const input2 = page2.getByTestId('right-workbench').locator('[data-agent-input]')
    await expect(input2).toBeDisabled()
  })
})
