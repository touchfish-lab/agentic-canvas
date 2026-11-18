/**
 * 自迭代回归回放器（引擎 F1）：
 * 自动扫描 e2e/fixtures/regressions/*.repro.json（由工作台「导出故障复现包」一键生成），
 * 在真实 Chromium 中无损水合画布文档与历史归因事务流，校验结构不变量与无报错渲染。
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { parseCanvasReproBundle } from '../../src/canvas/export'
import { checkStructureInvariants } from '../../src/canvas/invariants'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

const REGRESSIONS_DIR = resolve(process.cwd(), 'e2e/fixtures/regressions')

const reproFiles = readdirSync(REGRESSIONS_DIR)
  .filter((name) => name.endsWith('.repro.json'))
  .sort()

test.describe('自迭代故障复现包（*.repro.json）真机自动回放', () => {
  for (const filename of reproFiles) {
    test(`回放复现快照: ${filename}`, async ({ page }) => {
      const raw = readFileSync(join(REGRESSIONS_DIR, filename), 'utf8')
      const bundle = parseCanvasReproBundle(raw)

      // 1. 静态结构不变量校验
      expect(() => checkStructureInvariants(bundle.document.elements)).not.toThrow()

      // 2. 真机水合渲染与零恢复警告校验
      await openSeededCanvasWorkspace(page, {
        canvasId: bundle.document.id,
        title: bundle.title,
        document: bundle.document,
        transactions: bundle.transactions,
      })

      await expect(page.getByTestId('restore-warning')).toHaveCount(0)
      const expectedVisibleCount = Object.values(bundle.document.elements).filter(
        (el) => el.type !== 'scene',
      ).length
      await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(
        expectedVisibleCount,
      )
    })
  }
})
