import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { directedConnector } from '../../../canvas/layout/connectorDirection'
import { differences, contentGaps } from '../../quality/receipt-facts'
import { providerFlow } from '../selectedFlow'

const prompt =
  '把选中的三个框按需求→设计→开发依次连接，统一样式，并在首尾分别添加「开始」和「上线」。'
const cards = ['开始', '需求', '设计', '开发', '上线'].map((text, i) =>
  buildShapeElement({ x: i * 220, y: 100 }, 'rectangle', text),
)
const ids = cards.map((c) => c.id)
const links = cards.slice(1).map((to, i) => buildConnectorElement(cards[i]!, to, 'right', 'left'))

it.each([
  [{}, true, '需求 → 设计'],
  [{ arrowStart: true, arrowEnd: false }, false, '设计 → 需求'],
  [{ arrowStart: true, arrowEnd: true }, false, '需求 ↔ 设计'],
  [{ arrowEnd: false }, false, '需求 — 设计'],
] as const)('按箭头核对选区连线、落图回执和插入依赖 %j', (style, correct, caption) => {
  const store = createCanvasStore()
  store.applyTransaction(buildUserCreateTransaction(cards))
  const before = store.getDocument()
  const flow = providerFlow(store, prompt, ids)!
  const link = { ...links[1]!, style }
  const guard = flow.guard({
    toolName: 'connect_elements',
    callId: 'c',
    input: { connections: [{ fromId: link.fromId, toId: link.toId, style }] },
  })
  expect(guard === undefined).toBe(correct)
  const tx = buildUserCreateTransaction(
    links.map((e, i) => (i === 1 ? link : e)),
    'flow',
  )
  store.applyTransaction({ ...tx, origin: 'agent' })
  const after = store.getDocument()
  expect(flow.receipt('flow').includes('已连接')).toBe(correct)
  expect(differences(before, after, new Set([link.id]))).toEqual(['新增「' + caption + '」'])
  const old = buildConnectorElement(cards[1]!, cards[3]!, 'right', 'left')
  const original = {
    ...before,
    elements: { [old.id]: old, [cards[1]!.id]: cards[1]!, [cards[3]!.id]: cards[3]! },
  }
  const evidence = contentGaps(
    '在「需求」和「开发」之间插入「设计」',
    after,
    original,
    new Set([cards[2]!.id]),
  )
  expect(evidence.missing.length === 0 && evidence.unknown.length === 0).toBe(correct)
})

it('起点箭头与反向存储可以表达正确顺序，重复读取不会再次反转', () => {
  const store = createCanvasStore()
  store.applyTransaction(buildUserCreateTransaction(cards))
  const flow = providerFlow(store, prompt, ids)!
  const link = {
    ...buildConnectorElement(cards[2]!, cards[1]!, 'left', 'right'),
    style: { arrowStart: true, arrowEnd: false },
  }
  const view = directedConnector(link)!
  expect(view.fromId).toBe(cards[1]!.id)
  expect(directedConnector(view)).toEqual(view)
  expect(
    flow.guard({ toolName: 'connect_elements', callId: 'c', input: { connections: [link] } }),
  ).toBeUndefined()
})
