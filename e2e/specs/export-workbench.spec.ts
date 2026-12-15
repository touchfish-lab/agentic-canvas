import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { createEmptyCanvasDocument, type ShapeElement } from '../../src/shared/element'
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
