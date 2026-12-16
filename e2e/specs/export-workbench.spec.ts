import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { createEmptyCanvasDocument, type ShapeElement } from '../../src/shared/element'
import {
  buildShapeElement,
  buildConnectorElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { openSeededCanvasWorkspace, openExportMenu } from '../helpers/workbench'

test('@F3.3 扩张画布的预览、倍率限制和 PNG 实际尺寸一致', async ({ page }) => {
  const shape: ShapeElement = {
    type: 'shape',
    shapeKind: 'rectangle',
    id: 'a',
    position: { x: -2150, y: 120 },
    size: { width: 140, height: 70 },
    text: '在画板外',
    style: {},
  }
  await openSeededCanvasWorkspace(page, {
    document: { ...createEmptyCanvasDocument(), elements: { a: shape } },
  })
  await openExportMenu(page)
  await page.getByTestId('export-scale-3').click()
  const size = page.getByTestId('export-preview-size')
  await expect(size).toContainText('8192 ×')
  await expect(page.getByTestId('export-png-btn')).not.toContainText('3x')
  const expected = await size.innerText()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-png-btn').click(),
  ])
  const png = await readFile(await file.path())
  expect(expected).toContain(png.readUInt32BE(16) + ' × ' + png.readUInt32BE(20) + ' px')
  await openExportMenu(page)
  await page.getByTestId('export-region-content').click()
  await expect(size).toContainText('612 × 402 px')
})

for (const mode of ['content', 'selection'] as const) {
  test('@F3.3 绕行长标签在预览、SVG 和 PNG 中完整保留（#330） ' + mode, async ({ page }) => {
    const a = buildShapeElement({ x: -170, y: 80 }, 'rectangle', '申请')
    const b = buildShapeElement({ x: -170, y: 450 }, 'rectangle', '审核')
    const obstacle = buildShapeElement({ x: 17, y: 265 }, 'rectangle', '已归档')
    const text = '需要申请人重新上传个人身份证件与授权文件后进行人工审核'
    const edge = buildConnectorElement(a, b, 'bottom', 'top', text)
    const elements = [a, b, obstacle, edge]
    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument({ id: 'export-route-' + mode }),
        elements: Object.fromEntries(elements.map((el) => [el.id, el])),
      },
      transactions: [buildUserCreateTransaction(elements)],
    })
    await page.getByTestId('zoom-fit-btn').click()
    if (mode === 'selection') {
      const cards = page.locator('.canvas-frame [data-type="shape"]')
      await cards.nth(0).click()
      await cards.nth(1).click({ modifiers: ['Shift'] })
    }
    const label = await page
      .locator('.canvas-frame [data-role="connector-label-bg"]')
      .evaluate((node) => {
        const { x, y, width, height } = (node as SVGRectElement).getBBox()
        return { x, y, width, height }
      })
    // 标签因右侧卡片向左避让，左沿越过两端节点的边界。
    expect(label.x).toBeLessThan(a.position.x)
    await openExportMenu(page)
    const image = page.getByTestId('export-preview-img')
    const boardPreview = await image.getAttribute('src')
    await page.getByTestId('export-region-' + mode).click()
    // 工作台在下一帧生成预览，等本次取景生效再下载。
    await expect(image).not.toHaveAttribute('src', boardPreview!)
    const preview = await image.evaluate((img: HTMLImageElement) => img.src)
    const [svg] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-svg-btn').click(),
    ])
    const source = await readFile(await svg.path(), 'utf8')
    const exported = await page.evaluate(
      ({ source, preview, obstacleId }) => {
        const parse = (xml: string) => new DOMParser().parseFromString(xml, 'image/svg+xml')
        const doc = parse(source)
        const rect = doc.querySelector('[data-role="connector-label-bg"]')!
        return {
          viewBox: doc.documentElement.getAttribute('viewBox')!,
          previewBox: parse(
            decodeURIComponent(preview.slice(preview.indexOf(',') + 1)),
          ).documentElement.getAttribute('viewBox'),
          label: Object.fromEntries(
            ['x', 'y', 'width', 'height'].map((key) => [key, Number(rect.getAttribute(key))]),
          ),
          hasObstacle: !!doc.querySelector('[data-element-id="' + obstacleId + '"]'),
          text: doc.querySelector('[data-role="connector-label"]')?.textContent,
        }
      },
      { source, preview, obstacleId: obstacle.id },
    )
    expect(exported.hasObstacle).toBe(mode === 'content')
    expect(exported.text).toBe(text)
    expect(exported.label).toEqual(label)
    expect(exported.previewBox).toBe(exported.viewBox)
    const [x = NaN, y = NaN, width = NaN, height = NaN] = exported.viewBox.split(' ').map(Number)
    expect(label.x - x).toBeGreaterThanOrEqual(32)
    expect(label.y - y).toBeGreaterThanOrEqual(32)
    expect(x + width - label.x - label.width).toBeGreaterThanOrEqual(32)
    expect(y + height - label.y - label.height).toBeGreaterThanOrEqual(32)
    await openExportMenu(page)
    await expect(page.getByTestId('export-preview-size')).toContainText(
      width * 2 + ' × ' + height * 2 + ' px',
    )
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-png-btn').click(),
    ])
    const png = await readFile(await file.path())
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width * 2, height * 2])
  })
}
