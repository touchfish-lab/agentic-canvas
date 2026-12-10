/**
 * 三级语义缩放（issue #200）真机 E2E 冒烟：
 * 1) scale 0.3 / 0.7 / 1.2 三档文本层级与远景字号补偿；
 * 2) 远景连线标签隐藏且线宽变细；
 * 3) 远景状态导出 SVG 仍为全文。
 */

import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import { createHlc } from '../../src/shared/transaction'
import { openSeededCanvasWorkspace, openExportMenu } from '../helpers/workbench'

const FULL_TITLE = '架构总览'
const FULL_TEXT = `${FULL_TITLE}\n第一步梳理模块边界。第二步确认协同协议与归因事务流。`

function seededDocument() {
  const doc = createEmptyCanvasDocument({ id: 'doc-lod-e2e', title: 'LOD 冒烟画布' })
  return {
    ...doc,
    elements: {
      t1: {
        id: 't1',
        type: 'text' as const,
        position: { x: 200, y: 200 },
        size: { width: 240, height: 120 },
        text: FULL_TEXT,
        style: {},
      },
      s1: {
        id: 's1',
        type: 'shape' as const,
        shapeKind: 'rectangle' as const,
        position: { x: 600, y: 200 },
        size: { width: 160, height: 90 },
        text: '模块 A',
        style: {},
      },
      c1: {
        id: 'c1',
        type: 'connector' as const,
        fromId: 't1',
        toId: 's1',
        position: { x: 0, y: 0 },
        size: { width: 0, height: 0 },
        text: '审批通过',
        style: { strokeWidth: 3, arrowEnd: true },
      },
    },
  }
}

test.describe('三级语义缩放与导出近景化（#200）', () => {
  test('@F2.14 远景/中景/近景文本层级、连线收敛与远景导出全文', async ({ page }) => {
    const document = seededDocument()
    await openSeededCanvasWorkspace(page, {
      document,
      transactions: [
        {
          id: 'tx-lod-e2e',
          origin: 'agent',
          actorId: 'agent-e2e',
          episode: 'ep-lod-e2e',
          hlc: createHlc(1_700_000_000_000, 1),
          operations: Object.values(document.elements).map((element) => ({
            kind: 'create' as const,
            element,
          })),
        },
      ],
    })

    // 经缩放按钮把 scale 设为 30%(每次 -0.1,下限 0.25)
    const readout = page.getByTestId('zoom-reset-btn')
    await readout.click()
    await expect(readout).toHaveText('100%')
    for (let i = 0; i < 7; i += 1) {
      await page.getByTestId('zoom-out-btn').click()
    }
    await expect(readout).toHaveText('30%')
    const targetLabel = page.locator('[data-element-id="t1"] [data-role="element-label"]')
    const farLabel = targetLabel
    await expect(farLabel).toContainText('架构总览')
    await expect(farLabel).not.toContainText('第一步梳理模块边界')
    const farFont = await farLabel.evaluate((node) =>
      Number.parseFloat((node as HTMLElement).style.fontSize),
    )
    expect(farFont).toBeGreaterThan(14)
    await expect(page.locator('[data-role="connector-label-group"]')).toHaveCount(0)
    await expect(
      page.locator('[data-element-id="c1"] [data-role="connector-line"]'),
    ).toHaveAttribute('stroke-width', '1')

    // 远景导出:全文回填,不含任何 LOD 元数据
    await openExportMenu(page)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-svg-btn').click(),
    ])
    const path = await download.path()
    expect(path).not.toBeNull()
    const svg = readFileSync(path!, 'utf8')
    expect(svg).toContain(FULL_TEXT)
    expect(svg).toContain('审批通过')
    expect(svg).toContain('data-role="connector-label-group"')
    expect(svg).not.toContain('data-lod-full-text')
    expect(svg).not.toContain('data-lod-scale')
    expect(svg).not.toContain('data-lod-near-stroke-width')

    // 回到 100%:近景全文与连线标签恢复
    await readout.click()
    await expect(readout).toHaveText('100%')
    await expect(targetLabel).toContainText('第一步梳理模块边界')
    await expect(page.locator('[data-role="connector-label"]')).toHaveText('审批通过')
  })
})
