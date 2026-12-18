import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { openSeededCanvasWorkspace, openExportMenu } from '../helpers/workbench'

for (const [entry, x, y] of [
  ['双击', 100, 240],
  ['工具栏', 1300, 8],
  ['右键菜单', -920, -160],
] as const) {
  test('@F1.5 @F2.1 ' + entry + '编辑绕行连线，编辑框跟随可见标签', async ({ page }) => {
    const nodes = [0, 250, 500].map((dx) =>
      buildShapeElement({ x: x + dx, y }, 'rectangle', '步骤' + dx),
    )
    const edge = buildConnectorElement(nodes[0]!, nodes[2]!, 'right', 'left', '通过')
    const all = [...nodes, edge]
    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument({ id: 'route-test', title: '绕行连线' }),
        elements: Object.fromEntries(all.map((n) => [n.id, n])),
      },
      transactions: [buildUserCreateTransaction(all)],
    })
    await page.getByTestId('zoom-fit-btn').click()
    const label = page.locator('[data-role="connector-label-bg"]')
    await expect(label).toBeVisible()
    // 选中边时工具栏会引发二次适配，在同一个画板坐标系比较，避免混用动画的两帧。
    const box = await label.evaluate((node) => {
      const rect = node as SVGRectElement
      const { x, y, width, height } = rect.getBBox()
      return { x, y, width, height, surfaceTop: rect.ownerSVGElement!.viewBox.baseVal.y }
    })
    expect(box.y).toBeGreaterThanOrEqual(box.surfaceTop)
    const text = page.locator('[data-role="connector-label"]')
    if (entry === '双击') await text.dblclick()
    else if (entry === '右键菜单') {
      await text.click({ button: 'right' })
      await page.getByRole('menuitem', { name: '编辑文字' }).click()
    } else {
      await text.click()
      await page.getByTestId('connector-edit-label-btn').click()
    }
    const editor = page.getByTestId('inline-text-editor')
    await expect(editor).toHaveValue('通过')
    const center = await editor.evaluate((node) => {
      const bounds = node.getBoundingClientRect()
      const svg = node.closest('.canvas-frame')!.querySelector('svg')!
      const point = new DOMPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      const { x, y } = point.matrixTransform(svg.getScreenCTM()!.inverse())
      return { x, y }
    })
    expect(Math.abs(center.x - box.x - box.width / 2)).toBeLessThan(2)
    expect(Math.abs(center.y - box.y - box.height / 2)).toBeLessThan(2)
    await editor.fill('已核验')
    await editor.press('Enter')
    await expect(text).toHaveText('已核验')
  })
}

test('@F1.5 竖排短间距双向边的文字和底色都不被卡片遮挡', async ({ page }) => {
  const a = buildShapeElement({ x: 360, y: 280 }, 'rectangle', '待审批')
  const b = buildShapeElement({ x: 360, y: 376 }, 'rectangle', '下一步')
  const all = [
    a,
    b,
    buildConnectorElement(a, b, 'bottom', 'top', '批准后继续处理'),
    buildConnectorElement(b, a, 'top', 'bottom', '驳回后退回审批处'),
  ]
  await openSeededCanvasWorkspace(page, {
    document: {
      ...createEmptyCanvasDocument({ id: 'short-edges' }),
      elements: Object.fromEntries(all.map((n) => [n.id, n])),
    },
    transactions: [buildUserCreateTransaction(all)],
  })
  await page.getByTestId('zoom-fit-btn').click()
  const labels = page.locator('[data-role="connector-label-group"]')
  await expect(labels).toHaveCount(2)
  await labels.first().hover()
  const collision = await labels.evaluateAll((groups) => {
    const boxes = Array.from(
      document.querySelectorAll('.canvas-frame [data-type="shape"]'),
      (node) => node.getBoundingClientRect(),
    )
    if (boxes.length !== 2) throw new Error('未找到两张待检卡片')
    return groups.some((group) => {
      const rect = group.getBoundingClientRect()
      const hit = boxes.some(
        (b) =>
          rect.left < b.right && rect.right > b.left && rect.top < b.bottom && rect.bottom > b.top,
      )
      boxes.push(rect)
      return hit
    })
  })
  expect(collision).toBe(false)
})

for (const distance of [640, 212])
  test(
    '@F1.5 @F3.3 交叉分支的可见标签、SVG 下载和双击编辑使用同一避让位置，横向间距 ' + distance,
    async ({ page }) => {
      const cards = (
        [
          [0, 200],
          [distance, 200],
          [distance / 2, 0],
          [distance / 2, 400],
        ] as const
      ).map(([x, y], i) => buildShapeElement({ x, y }, 'rectangle', '节点 ' + i))
      const all = [
        ...cards,
        buildConnectorElement(cards[0]!, cards[1]!, 'auto', 'auto', '需要审批'),
        buildConnectorElement(cards[2]!, cards[3]!, 'auto', 'auto', '再次校验'),
      ]
      await openSeededCanvasWorkspace(page, {
        document: {
          ...createEmptyCanvasDocument({ id: 'export-labels' }),
          elements: Object.fromEntries(all.map((n) => [n.id, n])),
        },
        transactions: [buildUserCreateTransaction(all)],
      })
      await page.getByTestId('zoom-fit-btn').click()
      const text = page.locator('.canvas-frame [data-role="connector-label"]')
      await expect(text).toHaveCount(2)
      const coords = await text.evaluateAll((nodes) =>
        nodes.map((n) => [n.textContent, n.getAttribute('x'), n.getAttribute('y')]),
      )
      const horizontal = coords.find(([name]) => name === '需要审批')!
      // 线段较长时平移标签；两卡之间仅有 72px 时，把仅有一个落点的短边绘制在竖线上方。
      if (distance === 640) expect(Math.abs(Number(horizontal[1]) - 390)).toBeGreaterThanOrEqual(32)
      else expect(coords.at(-1)).toEqual(horizontal)
      await openExportMenu(page)
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-svg-btn').click(),
      ])
      const svg = await readFile((await file.path())!, 'utf8')
      const exported = await page.evaluate((source) => {
        const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
        return {
          error: doc.querySelector('parsererror')?.textContent ?? null,
          coords: Array.from(doc.querySelectorAll('[data-role="connector-label"]'), (n) => [
            n.textContent,
            n.getAttribute('x'),
            n.getAttribute('y'),
          ]),
        }
      }, svg)
      expect(exported).toEqual({ error: null, coords })
      await text.filter({ hasText: '需要审批' }).dblclick()
      const editor = page.getByTestId('inline-text-editor')
      await expect(editor).toHaveValue('需要审批')
      const center = await editor.evaluate((node) => {
        const rect = node.getBoundingClientRect()
        const svg = node.closest('.canvas-frame')!.querySelector('svg')!
        return new DOMPoint(rect.left + rect.width / 2, rect.top + rect.height / 2).matrixTransform(
          svg.getScreenCTM()!.inverse(),
        ).x
      })
      expect(Math.abs(center - Number(horizontal[1]))).toBeLessThan(2)
    },
  )

for (const [kind, value] of [
  ['中文', '需要申请人重新上传个人身份证件与授权文件后进行人工审核'],
  ['英文', 'REQUEST_STATUS_WAITING_FOR_ACCOUNT_VERIFICATION'],
  ['中英混排', '重新提交申请并验证 ID 和 Authorization 令牌才能发布'],
] as const) {
  test(
    '@F1.5 @F3.3 长' + kind + '标签按可见字形避开旁边卡片，适配、导出和编辑保持一致',
    async ({ page }) => {
      const a = buildShapeElement({ x: -170, y: 80 }, 'rectangle', '申请')
      const b = buildShapeElement({ x: -170, y: 450 }, 'rectangle', '审核')
      // 原标签宽度上限为 220，旧右边缘在 x=10，旁边的卡片不会触发旧避让。
      const near = buildShapeElement({ x: 17, y: 265 }, 'rectangle', '已归档')
      const line = buildConnectorElement(a, b, 'bottom', 'top', value)
      const all = [a, b, near, line]
      const group = page.locator('.canvas-frame [data-role="connector-label-group"]')
      // 在备用字体已绘制一帧之后才放行字体请求，不能依靠手动适应或重新选中触发重算。
      let delayed = false
      if (kind === '英文') {
        await page.route('**/noto-sans-sc-chinese-simplified-500-normal-*.woff2', async (route) => {
          await group.waitFor({ state: 'attached' })
          // 安装了同名系统字体时 check 可提前返回 true，直接核实请求中的 Web 字体。
          delayed = await group.evaluate(() =>
            Array.from(document.fonts).some(
              (face) =>
                face.family.includes('Noto Sans SC') &&
                face.weight === '500' &&
                face.status === 'loading',
            ),
          )
          await route.continue()
        })
      }
      await openSeededCanvasWorkspace(page, {
        document: {
          ...createEmptyCanvasDocument({ id: 'long-connector' }),
          elements: Object.fromEntries(all.map((n) => [n.id, n])),
        },
        transactions: [buildUserCreateTransaction(all)],
      })
      await page.evaluate(async () => {
        await document.fonts.ready
      })
      if (kind === '英文') expect(delayed).toBe(true)
      await expect
        .poll(() =>
          group.evaluate(
            (node) =>
              node.querySelector('rect')!.getBBox().width -
              node.querySelector('text')!.getBBox().width,
          ),
        )
        .toBeGreaterThanOrEqual(12)
      await expect(group).toBeInViewport({ ratio: 1 })
      await page.getByTestId('zoom-fit-btn').click()
      await expect(group).toBeInViewport({ ratio: 1 })
      const geometry = await group.evaluate((node) => {
        const bg = node.querySelector('rect')!
        const text = node.querySelector('text')!
        const box = bg.getBBox()
        const ink = text.getBBox()
        const frame = bg.ownerSVGElement!.viewBox.baseVal
        const rect = bg.getBoundingClientRect()
        const intersects = [...document.querySelectorAll('.canvas-frame [data-type="shape"]')].some(
          (shape) => {
            const card = shape.getBoundingClientRect()
            return (
              rect.left < card.right &&
              rect.right > card.left &&
              rect.top < card.bottom &&
              rect.bottom > card.top
            )
          },
        )
        return {
          x: box.x,
          y: box.y,
          width: box.width,
          left: ink.x - box.x,
          right: box.x + box.width - ink.x - ink.width,
          surface: [box.x - frame.x, frame.x + frame.width - box.x - box.width],
          intersects,
          attributes: ['x', 'y', 'width', 'height'].map((key) => bg.getAttribute(key)),
        }
      })
      expect(geometry.intersects).toBe(false)
      expect(geometry.width).toBeGreaterThan(220)
      for (const padding of [geometry.left, geometry.right]) {
        expect(padding).toBeGreaterThanOrEqual(5)
        expect(padding).toBeLessThan(13)
      }
      expect(Math.min(...geometry.surface)).toBeGreaterThan(0)
      await openExportMenu(page)
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-svg-btn').click(),
      ])
      const downloaded = await page.evaluate(
        (svg) => {
          const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
          const rect = doc.querySelector('[data-role="connector-label-bg"]')!
          return {
            value: doc.querySelector('[data-role="connector-label"]')?.textContent,
            attributes: ['x', 'y', 'width', 'height'].map((key) => rect.getAttribute(key)),
          }
        },
        await readFile((await file.path())!, 'utf8'),
      )
      expect(downloaded).toEqual({ value, attributes: geometry.attributes })
      await group.locator('text').dblclick()
      const editor = page.getByTestId('inline-text-editor')
      await expect(editor).toHaveValue(value)
      const actual = await editor.evaluate((node) => {
        const rect = node.getBoundingClientRect()
        const inverse = node
          .closest('.canvas-frame')!
          .querySelector('svg')!
          .getScreenCTM()!
          .inverse()
        const start = new DOMPoint(rect.left, rect.top).matrixTransform(inverse)
        const end = new DOMPoint(rect.right, rect.bottom).matrixTransform(inverse)
        return { x: start.x, y: (start.y + end.y) / 2, width: end.x - start.x }
      })
      expect(Math.abs(actual.x - geometry.x)).toBeLessThan(2)
      expect(Math.abs(actual.y - geometry.y - 10)).toBeLessThan(2)
      expect(Math.abs(actual.width - geometry.width)).toBeLessThan(2)
    },
  )
}
