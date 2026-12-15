import { expect, test } from '@playwright/test'
import { createBuiltinToolRegistry } from '../../src/tools/builtin'
import { createMemoryStore } from '../../src/tools/memory-store'
import { createTempIdScope } from '../../src/tools/temp-id'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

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
