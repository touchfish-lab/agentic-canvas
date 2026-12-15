/**
 * 三级语义缩放（issue #200）真机 E2E 冒烟：
 * 1) 20% 远景字号补偿、25% 至 40% 中景摘要和 50% 起的近景全文；
 * 2) 远景连线标签隐藏且线宽变细；
 * 3) 远景放大标签不劫持空白区与相邻节点点击；
 * 4) 远景状态导出 SVG / PNG 仍为全文。
 */

import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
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

async function zoomToFar(page: Page) {
  const readout = page.getByTestId('zoom-reset-btn')
  await readout.click()
  await expect(readout).toHaveText('100%')
  for (let i = 0; i < 9; i += 1) {
    await page.getByTestId('zoom-out-btn').click()
  }
  await expect(readout).toHaveText('20%')
  return readout
}

test.describe('三级语义缩放与导出近景化（#200）', () => {
  test('@F2.14 四行长文本在 25% 和 40% 逐行保留 36 个码点，50% 恢复全文', async ({ page }) => {
    // 独立按规格构造预期。第 36 个码点占两个 UTF-16 码元，第 37 个码点应被截掉。
    const prefixes = ['甲', '乙', '丙'].map((char) => char.repeat(35) + '𠮷')
    const lines = [...prefixes.map((prefix) => prefix + '尾'), '第四行应在近景完整显示']
    const fullText = lines.join('\n')
    const doc = seededDocument()
    const t1 = { ...doc.elements.t1, text: fullText, size: { width: 640, height: 160 } }
    await openSeededCanvasWorkspace(page, { document: { ...doc, elements: { t1 } } })

    const readout = await zoomToFar(page)
    const label = page.locator('[data-element-id="t1"] [data-role="element-label"]')
    await expect(label).toHaveJSProperty('textContent', lines[0])
    await openExportMenu(page)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-svg-btn').click(),
    ])
    expect(readFileSync(await download.path(), 'utf8')).toContain(fullText)

    // 比较原始换行，避免文本匹配器合并空白后掩盖多行回退。
    const zoomIn = page.getByTestId('zoom-in-btn')
    await zoomIn.click()
    await expect(readout).toHaveText('25%')
    await expect(label).toHaveJSProperty('textContent', prefixes.join('\n'))
    await zoomIn.click()
    await zoomIn.click()
    await expect(readout).toHaveText('40%')
    await expect(label).toHaveJSProperty('textContent', prefixes.join('\n'))
    await zoomIn.click()
    await expect(readout).toHaveText('50%')
    await expect(label).toHaveJSProperty('textContent', fullText)
  })

  test('@F2.14 远景/中景/近景文本层级、连线收敛与远景导出全文', async ({ page }) => {
    const seedDocument = seededDocument()
    await openSeededCanvasWorkspace(page, {
      document: seedDocument,
      transactions: [
        {
          id: 'tx-lod-e2e',
          origin: 'agent',
          actorId: 'agent-e2e',
          episode: 'ep-lod-e2e',
          hlc: createHlc(1_700_000_000_000, 1),
          operations: Object.values(seedDocument.elements).map((element) => ({
            kind: 'create' as const,
            element,
          })),
        },
      ],
    })

    // 等进入工作区的浮现动画结束, 避免尺寸/屏幕坐标在动画中途变化
    await page
      .locator('.canvas-reveal')
      .evaluate((element) =>
        Promise.all(element.getAnimations().map((animation) => animation.finished)),
      )

    const readout = await zoomToFar(page)
    // 等 .canvas-frame 的 220ms 缩放过渡结束, 保证点击坐标与最终几何一致
    await page.waitForTimeout(400)
    const targetLabel = page.locator('[data-element-id="t1"] [data-role="element-label"]')
    const farLabel = targetLabel
    await expect(farLabel).toContainText('架构总览')
    await expect(farLabel).not.toContainText('第一步梳理模块边界')
    const farFont = await farLabel.evaluate((node) =>
      Number.parseFloat((node as HTMLElement).style.fontSize),
    )
    expect(farFont).toBeGreaterThan(14)
    // 远景放大层不接管指针事件;文本保留按真实 size 渲染的命中层;图形标签单行省略在节点内
    await expect(page.locator('[data-element-id="t1"] foreignObject')).toHaveAttribute(
      'pointer-events',
      'none',
    )
    await expect(page.locator('[data-element-id="t1"] [data-role="lod-text-hit"]')).toHaveCount(1)
    await expect(page.locator('[data-element-id="s1"] foreignObject')).toHaveAttribute(
      'width',
      '152',
    )
    await expect(page.locator('[data-element-id="s1"] [data-role="element-label"] span')).toHaveCSS(
      'text-overflow',
      'ellipsis',
    )
    await expect(page.locator('[data-role="connector-label-group"]')).toHaveCount(0)
    await expect(
      page.locator('[data-element-id="c1"] [data-role="connector-line"]'),
    ).toHaveAttribute('stroke-width', '1')

    // 远景放大标签不得把真实节点之外的空白区变成节点点击热区
    const textHitBox = await page
      .locator('[data-element-id="t1"] [data-role="lod-text-hit"]')
      .boundingBox()
    const textLabelBox = await page.locator('[data-element-id="t1"] foreignObject').boundingBox()
    expect(textHitBox).not.toBeNull()
    expect(textLabelBox).not.toBeNull()
    // 放大标签在真实包围盒上方仍有可视区域; 该区域内点击应落到画布空白
    expect(textLabelBox!.y).toBeLessThan(textHitBox!.y - 8)
    await page.mouse.click(
      textHitBox!.x + textHitBox!.width / 2,
      textHitBox!.y + textHitBox!.height / 2,
    )
    await expect(page.locator('[data-element-id="t1"]')).toHaveAttribute('data-highlighted', 'true')
    const blankPoint = { x: textHitBox!.x + textHitBox!.width / 2, y: textHitBox!.y - 8 }
    // 点击前确认该点当前命中的是画布背景而非任何元素
    await expect
      .poll(() =>
        page.evaluate(
          ({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-role') ?? null,
          blankPoint,
        ),
      )
      .toBe('canvas-background')
    await page.mouse.click(blankPoint.x, blankPoint.y)
    await expect(page.locator('[data-element-id="t1"]')).not.toHaveAttribute(
      'data-highlighted',
      'true',
    )
    // t1 的放大标签横向覆盖到 s1 附近时, 点击 s1 仍应命中 s1 而不是 t1
    const neighborBox = await page.locator('[data-element-id="s1"] rect').first().boundingBox()
    expect(neighborBox).not.toBeNull()
    await page.mouse.click(
      neighborBox!.x + neighborBox!.width / 2,
      neighborBox!.y + neighborBox!.height / 2,
    )
    await expect(page.locator('[data-element-id="s1"]')).toHaveAttribute('data-highlighted', 'true')
    await expect(page.locator('[data-element-id="t1"]')).not.toHaveAttribute(
      'data-highlighted',
      'true',
    )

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
    expect(svg).not.toContain('data-role="lod-text-hit"')

    // 远景 PNG 导出复用同一近景化路径,至少应产出合法 PNG
    await openExportMenu(page)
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

    await page.getByTestId('zoom-in-btn').click()
    await expect(readout).toHaveText('25%')
    await expect(targetLabel).toContainText('第一步梳理模块边界')
    await expect(targetLabel).not.toContainText('第二步确认协同协议与归因事务流')
    await expect(page.locator('[data-element-id="t1"] [data-role="lod-text-hit"]')).toHaveCount(0)
    await expect(page.locator('[data-element-id="t1"] foreignObject')).toHaveAttribute(
      'width',
      '240',
    )
    await expect(page.locator('[data-role="connector-label"]')).toHaveText('审批通过')
    // 40% 中景:标题 + 一行摘要,不含完整第二句;连线标签恢复
    for (let i = 0; i < 2; i += 1) {
      await page.getByTestId('zoom-in-btn').click()
    }
    await expect(readout).toHaveText('40%')
    await expect(targetLabel).toContainText('架构总览')
    await expect(targetLabel).toContainText('第一步梳理模块边界')
    await expect(targetLabel).not.toContainText('第二步确认协同协议与归因事务流')
    await expect(page.locator('[data-role="connector-label"]')).toHaveText('审批通过')

    // 恰好到达近景阈值时就应显示全文。
    await page.getByTestId('zoom-in-btn').click()
    await expect(readout).toHaveText('50%')
    await expect(targetLabel).toHaveText(FULL_TEXT)
    await expect(page.locator('[data-role="connector-label"]')).toHaveText('审批通过')
    await page.getByTestId('zoom-in-btn').click()
    await expect(readout).toHaveText('60%')
    await expect(targetLabel).toContainText('第一步梳理模块边界')
    await expect(targetLabel).toContainText('第二步确认协同协议与归因事务流')

    await readout.click()
    await expect(readout).toHaveText('100%')
    await expect(targetLabel).toContainText('第一步梳理模块边界')
    await expect(targetLabel).toContainText('第二步确认协同协议与归因事务流')
    await expect(page.locator('[data-role="connector-label"]')).toHaveText('审批通过')
  })
})
