import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { contrastRatio, parseColor } from '../../src/canvas/interactions/placeholderColor'
import { createEmptyCanvasDocument, type ShapeElement } from '../../src/shared/element'
import { createBuiltinToolRegistry } from '../../src/tools/builtin'
import { createMemoryStore } from '../../src/tools/memory-store'
import { createTempIdScope } from '../../src/tools/temp-id'
import { openExportMenu, openSeededCanvasWorkspace } from '../helpers/workbench'

test('@F4.1 代码首字保留边距，远景大卡片保留正文', async ({ page }) => {
  const warnings: string[] = []
  page.on('console', (message) => {
    if (/Updating a? ?style property|textWrap|whiteSpace/i.test(message.text()))
      warnings.push(message.text())
  })
  const text = 'runBeforeToolCallWaterfall\nbefore.kind\nbefore.result'
  const note = '本地开发与国产算力注记<BR>检查推理引擎版本'
  const cards: ShapeElement[] = [text, text, note].map((value, i) => ({
    id: 'code-' + i,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 120, y: 90 + i * 170 },
    size: { width: i === 2 ? 510 : 216, height: 132 },
    text: value,
    style: { fontSize: 16, textAlign: i === 0 ? 'left' : 'center' },
  }))
  await openSeededCanvasWorkspace(page, {
    document: {
      ...createEmptyCanvasDocument({ id: crypto.randomUUID() }),
      elements: Object.fromEntries(cards.map((card) => [card.id, card])),
    },
  })
  const frame = page.locator('.canvas-frame')
  const zoom = page.getByTestId('zoom-reset-btn')
  const wheel = (deltas: number[]) =>
    frame.evaluate((el, values) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      for (const deltaY of values)
        el.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            deltaY,
            clientX: x + width / 2,
            clientY: y + height / 2,
          }),
        )
    }, deltas)
  await zoom.click()
  const labels = frame.locator('[data-type="shape"] [data-role="element-label"]')
  await expect(labels).toHaveCount(3)
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  for (const scale of [100, 86]) {
    if (scale === 86) await wheel([60])
    await expect(zoom).toHaveText(scale + '%')
    // 顶栏先显示目标比例，等画布完成缩放再测量屏幕像素。
    await frame.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished))
    })
    const margins = await labels.evaluateAll((nodes) =>
      nodes.slice(0, 2).flatMap((node) => {
        const box = node.getBoundingClientRect()
        const range = document.createRange()
        return ['runBefore', 'before.kind', 'before.result'].map((token) => {
          const start = node.textContent!.indexOf(token)
          range.setStart(node.firstChild!, start)
          range.setEnd(node.firstChild!, start + 1)
          const char = range.getBoundingClientRect()
          return char.left - box.left
        })
      }),
    )
    expect(Math.min(...margins)).toBeGreaterThanOrEqual((7 * scale) / 100)
  }
  await wheel([117, 117, 117, 117, 117])
  await expect(zoom).toHaveText('20%')
  const footer = frame.locator('[data-element-id="code-2"] [data-role="element-label"]')
  expect(await footer.textContent()).toBe(note.replace('<BR>', '\n'))
  expect(await footer.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
  await zoom.click()
  await expect(zoom).toHaveText('100%')
  expect(warnings).toEqual([])
})

test('@F4.1 建图后短公式、矩阵维度和中英混排在矩形与菱形内完整显示', async ({ page }) => {
  const store = createMemoryStore()
  const labels = [
    '降低首次付费门槛',
    '系统校验订单与金额',
    'WS Collab 中继 ↔ 协同会话',
    '高风险？转风控审核',
    '维度为 [seq_len, d_k] 的张量',
    '一个层级的表达式 softmax(QKᵀ/√d_k)·V 计算完毕',
    'getRequestCoordinator\n完成响应检查',
    'Transaction\n原子事务 / 不变量校验',
    '步骤三\n签名过期重新验证\n完成后回执\n回到审批入口',
    '结算服务\nWS Collab 中继 ↔ 协同会话\n数据库连接初始化',
  ]
  let serial = 0
  const result = await createBuiltinToolRegistry().execute(
    {
      callId: 'labels',
      toolName: 'create_elements',
      input: {
        elements: ['rectangle', 'diamond'].flatMap((shapeKind, col) =>
          labels.map((text, row) => ({
            kind: 'shape',
            shapeKind,
            text,
            tempId: 'tmp-' + col + '-' + row,
            position: { x: 100 + col * 520, y: 100 + row * 480 },
            size: { width: 108, height: 54 },
            style: { fontSize: 14 },
          })),
        ),
      },
    },
    {
      actorId: 'agent',
      episode: 'typography',
      store,
      tempIds: createTempIdScope(() => 'label-' + ++serial),
    },
  )
  if (!result.ok) throw new Error(result.message)
  await openSeededCanvasWorkspace(page, {
    document: store.getDocument(),
    transactions: result.transaction ? [result.transaction] : [],
  })
  await page.getByTestId('zoom-reset-btn').click()
  await expect(page.getByTestId('zoom-reset-btn')).toHaveText('100%')
  const cards = page.locator('.canvas-frame [data-type="shape"] [data-role=element-label]')
  await expect(cards).toHaveCount(labels.length * 2)
  await expect(cards.first()).not.toHaveAttribute('data-lod-full-text', /.*/)
  await page.evaluate(() => document.fonts.ready.then(() => {}))
  // 用实际字形边界判断是否被 overflow:hidden 裁掉，不能只看 DOM 里是否有全文。
  const measured = await cards.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect()
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      const lines = new Map<number, string>()
      const range = document.createRange()
      let overflow = false
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const value = text.textContent ?? ''
        for (let i = 0; i < value.length; i++) {
          const char = value[i]!
          if (!char.trim()) continue
          range.setStart(text, i)
          range.setEnd(text, i + 1)
          const rect = range.getBoundingClientRect()
          const y = Math.round(rect.top)
          lines.set(y, (lines.get(y) ?? '') + char)
          if (
            rect.left < box.left - 1 ||
            rect.right > box.right + 1 ||
            rect.top < box.top - 1 ||
            rect.bottom > box.bottom + 1
          )
            overflow = true
        }
      }
      return { text: node.textContent, lines: Array.from(lines.values()), overflow }
    }),
  )
  expect(measured.map((r) => r.text).sort()).toEqual([...labels, ...labels].sort())
  expect(measured.filter((r) => r.overflow)).toEqual([])
  expect(measured.filter((r) => r.lines.some((line) => line.length === 1))).toEqual([])
  for (const token of ['softmax(QKᵀ/√d_k)·V', '[seq_len,d_k]', 'getRequestCoordinator']) {
    expect(measured.filter((r) => r.lines.some((line) => line.includes(token)))).toHaveLength(2)
  }
})

test('@F4.1 @F3.3 命名色与 HSL 在 35% 和导出时保持文字对比度', async ({ page }) => {
  const samples = [
    ['white', '#eee'],
    ['#fff', 'whitesmoke'],
    ['hsl(0 0% 100%)', 'hsl(0 0% 88%)'],
    ['hsl(220 60% 14%)', '#222'],
    ['black', 'black'],
    ['rebeccapurple', 'purple'],
    ['white', 'hsla(0 0% 0% / 20%)'],
    ['#000', 'hsl(0 0% 100% / 25%)'],
    ['white', 'navy'],
    ['transparent', 'whitesmoke'],
    ['hsl(0 0% 100% / 50%)', 'whitesmoke'],
    ['black', 'transparent'],
    ['white', 'var(--custom-ink)'],
  ] as const
  const store = createMemoryStore()
  let serial = 0
  const result = await createBuiltinToolRegistry().execute(
    {
      callId: 'ink',
      toolName: 'create_elements',
      input: {
        elements: samples.map(([fill, color], i) => ({
          tempId: 'tmp-ink-' + i,
          kind: 'shape',
          shapeKind: 'rectangle',
          text: 'Deps 注入 ' + i,
          position: { x: 40 + (i % 4) * 220, y: 40 + Math.floor(i / 4) * 120 },
          size: { width: 180, height: 76 },
          style: { fill, color },
        })),
      },
    },
    {
      actorId: 'agent',
      episode: 'contrast',
      store,
      tempIds: createTempIdScope(() => 'ink-' + ++serial),
    },
  )
  if (!result.ok) throw new Error(result.message)
  await openSeededCanvasWorkspace(page, {
    document: store.getDocument(),
    transactions: result.transaction ? [result.transaction] : [],
  })
  const zoom = page.getByTestId('zoom-reset-btn')
  await zoom.click()
  await expect(zoom).toHaveText('100%')
  await page.locator('.canvas-frame').evaluate((frame) => {
    const b = frame.getBoundingClientRect()
    for (let i = 0; i < 4; i++)
      frame.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY: 105,
          clientX: b.left + b.width / 2,
          clientY: b.top + b.height / 2,
        }),
      )
  })
  await expect(zoom).toHaveText('35%')
  const cards = page.locator('.canvas-frame [data-type="shape"]')
  await expect(cards).toHaveCount(samples.length)
  const rendered = await cards.evaluateAll((nodes) =>
    nodes.map((node) => {
      const label = node.querySelector<HTMLElement>('[data-role="element-label"]')!
      return {
        fill: getComputedStyle(node.querySelector('rect')!).fill,
        color: getComputedStyle(label).color,
        ink: label.style.color,
      }
    }),
  )
  // 独立按浏览器的实际值计算，需修正的半透明文字也应变为实色。
  for (const { fill, color } of rendered.slice(0, 9)) {
    expect(color).toMatch(/^rgb\(/)
    expect(
      contrastRatio(parseColor(fill)!, parseColor(color)!),
      fill + ' / ' + color,
    ).toBeGreaterThanOrEqual(4.5)
  }
  expect(rendered.slice(8).map((r) => r.ink)).toEqual([
    'navy',
    'whitesmoke',
    'whitesmoke',
    'transparent',
    'var(--custom-ink)',
  ])
  await openExportMenu(page)
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-svg-btn').click(),
  ])
  const exported = await page.evaluate(
    (source) => {
      const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
      return [
        ...doc.querySelectorAll<HTMLElement>('[data-type="shape"] [data-role="element-label"]'),
      ].map((label) => label.style.color)
    },
    await readFile((await file.path())!, 'utf8'),
  )
  expect(exported).toEqual(rendered.map((r) => r.ink))
})
