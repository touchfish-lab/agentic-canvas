import { expect, test, type Page } from '@playwright/test'
import { createCanvasStore } from '../../src/canvas/store'
import { createBuiltinToolRegistry } from '../../src/tools/builtin'
import { createTempIdScope } from '../../src/tools/temp-id'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

/** 用真实工具和 Store 生成多轮事务，浏览器直接量取持久化画布的 SVG。 */
function canvas() {
  const registry = createBuiltinToolRegistry()
  const store = createCanvasStore()
  let serial = 0
  async function create(episode: string, input: Record<string, unknown>) {
    const result = await registry.execute(
      { toolName: 'create_elements', callId: episode, input },
      {
        episode,
        actorId: 'agent',
        store: {
          getDocument: () => store.getDocument(),
          apply: store.applyTransaction.bind(store),
        },
        tempIds: createTempIdScope(() => 'card-' + ++serial),
      },
    )
    if (!result.ok) throw new Error(result.message)
    return result.affectedIds
  }
  async function open(page: Page) {
    const { document, transactions } = store.getSnapshot()
    await openSeededCanvasWorkspace(page, { document, transactions })
    await page.getByTestId('zoom-reset-btn').click()
    await expect(page.getByTestId('zoom-reset-btn')).toHaveText('100%')
    const frame = page.locator('.canvas-frame')
    await expect(frame.locator('[data-element-id]')).toHaveCount(
      Object.keys(document.elements).length,
    )
    await page.evaluate(() => window.document.fonts.ready.then(() => {}))
    return frame
  }
  return { create, open }
}

async function boxes(page: Page) {
  return page.locator('.canvas-frame [data-layer="nodes"] [data-element-id]').evaluateAll((items) =>
    Object.fromEntries(
      items.map((item) => {
        const { x, y, width, height } = (item as SVGGElement).getBBox()
        return [item.getAttribute('data-element-id')!, { x, y, width, height }]
      }),
    ),
  )
}

test('@F4.1 场景 08：插入 W6 后里程碑和主线保持水平，批注跟随所在列', async ({ page }) => {
  const { create, open } = canvas()
  const weeks = [
    'W1-2 调研',
    'W3-4 开发',
    'W5-6 公开 Beta',
    'W7-8 发布',
    'W9-10 增长',
    'W11-12 复盘',
  ]
  const original = await create('roadmap', {
    layout: 'roadmap',
    elements: [
      ...weeks.map((text, i) => ({ kind: 'shape', text, tempId: 'tmp-step-' + i })),
      ...weeks.map((_, i) => ({ kind: 'text', text: '交付说明' + i, tempId: 'tmp-note-' + i })),
    ],
  })
  const inserted = await create('poc', {
    insertMode: 'roadmap',
    elements: [
      { kind: 'shape', text: 'W6 PoC', tempId: 'tmp-poc', anchorId: original[2] },
      { kind: 'text', text: '验证支付链路', tempId: 'tmp-note' },
    ],
  })
  const frame = await open(page)
  const nodes = await boxes(page)
  const order = [...original.slice(0, 3), inserted[0]!, ...original.slice(3, 6)]
  const notes = [...original.slice(6, 9), inserted[1]!, ...original.slice(9, 12)]
  for (const [i, id] of order.entries()) {
    const node = nodes[id]!
    expect(node.y).toBe(nodes[order[0]!]!.y)
    if (i > 0) {
      const previous = nodes[order[i - 1]!]!
      expect(node.x).toBeGreaterThan(previous.x + previous.width)
    }
    const note = nodes[notes[i]!]!
    expect(Math.abs(note.x - node.x)).toBeLessThan(12)
  }
  const paths = frame.locator('[data-role="connector-line"]')
  await expect(paths).toHaveCount(6)
  const spans = await paths.evaluateAll((lines) =>
    lines
      .map((line) => {
        const { x, width, height } = (line as SVGPathElement).getBBox()
        return { x, width, height }
      })
      .sort((a, b) => a.x - b.x),
  )
  for (const [i, line] of spans.entries()) {
    expect(line.height).toBeLessThan(1)
    const source = nodes[order[i]!]!
    expect(line.x).toBeCloseTo(source.x + source.width)
    expect(line.x + line.width).toBeCloseTo(nodes[order[i + 1]!]!.x)
  }
})

test('@F4.1 场景 09：第四列展开的 15 张卡片分别归属三条泳道', async ({ page }) => {
  const { create, open } = canvas()
  const ids = await create('journey', {
    layout: 'swimlane',
    elements: [
      ...['进入', '提问', '首轮生成', '多轮微调', '分享'].map((text, i) => ({
        kind: 'text',
        text,
        tempId: 'tmp-stage-' + i,
      })),
      ...['用户行为', '系统响应', '风险'].flatMap((row, r) =>
        Array.from({ length: 6 }, (_, i) => ({
          kind: 'shape',
          text: row + (i || ''),
          tempId: 'tmp-cell-' + r + '-' + i,
        })),
      ),
    ],
  })
  const rows = [0, 1, 2].map((i) => ids.slice(5 + 6 * i, 11 + 6 * i))
  const details = await create('expand', {
    insertMode: 'swimlane',
    elements: Array.from({ length: 15 }, (_, i) => ({
      kind: 'shape',
      text: '详情' + i,
      tempId: 'tmp-detail-' + i,
      anchorId: rows[i % 3]![4],
    })),
  })
  await open(page)
  const nodes = await boxes(page)
  for (const [index, row] of rows.entries()) {
    const anchor = nodes[row[4]!]!
    for (const [col, id] of row.entries()) {
      expect(nodes[id]!.y).toBe(anchor.y)
      expect(nodes[id]!.x).toBe(nodes[rows[0]![col]!]!.x)
    }
    let end = anchor.y + anchor.height
    for (let i = index; i < 15; i += 3) {
      const detail = nodes[details[i]!]!
      expect(detail.x).toBe(anchor.x)
      expect(detail.y).toBeGreaterThan(end)
      end = detail.y + detail.height
    }
    if (index < 2) expect(end).toBeLessThan(nodes[rows[index + 1]![4]!]!.y)
  }
})

test('@F1.5 场景 17：三条虚线分轨，十条状态跃迁的标签互不重叠', async ({ page }) => {
  const { create, open } = canvas()
  // 保留 V2 末轮的卡片几何、回流方向及锚点组合，使用独立的示例文案。
  const states = [
    [120, 180, 230, 112],
    [640, 170, 250, 120],
    [640, 440, 250, 124],
    [640, 700, 250, 124],
    [1120, 460, 250, 124],
    [1120, 170, 250, 124],
  ]
  const transitions = [
    [1, 2, 'top', 'left'],
    [1, 5, 'bottom', 'left'],
    [2, 3, 'left', 'left'],
    [3, 2, 'top', 'bottom'],
    [3, 4, 'bottom', 'top'],
    [4, 2, 'left', 'bottom'],
    [2, 5, 'right', 'top'],
    [5, 2, 'bottom', 'right'],
    [2, 6, 'top', 'left'],
    [4, 5, 'right', 'bottom'],
  ] as const
  await create('states', {
    elements: [
      ...states.map(([x, y, width, height], i) => ({
        kind: 'shape',
        text: 'S' + (i + 1),
        tempId: 'tmp-s' + (i + 1),
        position: { x, y },
        size: { width, height },
      })),
      ...transitions.map(([from, to, fromAnchor, toAnchor], i) => ({
        kind: 'connector',
        tempId: 'tmp-t' + (i + 1),
        text: 'T' + (i + 1) + ' 会员状态变更',
        fromTempId: 'tmp-s' + from,
        toTempId: 'tmp-s' + to,
        fromAnchor,
        toAnchor,
        style: {
          arrowEnd: true,
          strokeStyle: [3, 4, 7, 8].includes(i + 1) ? 'dashed' : 'solid',
          ...([2, 6, 10].includes(i + 1) && { pathStyle: 'bezier' }),
        },
      })),
    ],
  })
  const frame = await open(page)
  const dashed = frame
    .locator('[data-type="connector"]')
    .filter({ hasText: /^T[478] / })
    .locator('[data-role="connector-line"][stroke-dasharray]')
  await expect(dashed).toHaveCount(3)
  // 三条边都经过 S2 与 S3 之间的空白带，按实际 SVG 弧长采样量取竖向通道。
  const channels = await dashed.evaluateAll((lines) =>
    lines
      .map((element) => {
        const path = element as SVGPathElement
        for (let s = 0; s < path.getTotalLength(); s += 2) {
          const p = path.getPointAtLength(s)
          if (Math.abs(p.y - 360) <= 1 && Math.abs(p.x - path.getPointAtLength(s + 4).x) < 0.1)
            return p.x
        }
        throw new Error('未找到穿过状态间空白带的垂直主线')
      })
      .sort((a, b) => a - b),
  )
  expect(channels[1]! - channels[0]!).toBeGreaterThanOrEqual(12)
  expect(channels[2]! - channels[1]!).toBeGreaterThanOrEqual(12)
  const labels = frame.locator('[data-role="connector-label-group"]')
  await expect(labels).toHaveCount(10)
  const overlaps = await labels.evaluateAll((groups) => {
    const rects = groups.map((g) => g.getBoundingClientRect())
    return rects.some((a, i) =>
      rects
        .slice(0, i)
        .some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
    )
  })
  expect(overlaps).toBe(false)
})
