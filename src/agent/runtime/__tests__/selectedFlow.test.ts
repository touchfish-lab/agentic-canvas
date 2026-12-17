import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { createAppAssembly } from '../../../app/assembly'
import { AgentHarness } from '../../harness'
import { createOpenAICompatibleProvider } from '../../runtime'

const prompt =
  '把我画的这三个框按『需求 → 设计 → 开发』的顺序连起来，统一成同一种样式，并在前后各补一个『开始』『上线』节点'

async function run(selected: number[], labels = ['设计', '开发', '需求', '无关']) {
  const store = createCanvasStore()
  const cards = labels.map((s, i) => buildShapeElement({ x: i * 240, y: 100 }, 'rectangle', s))
  store.applyTransaction(buildUserCreateTransaction(cards))
  store.setSelection(selected.map((i) => cards[i]!.id))
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({ baseURL: 'http://127.0.0.1:0/v1' }),
  })
  const harness = new AgentHarness(panelDeps)
  let text = ''
  for await (const e of harness.send(prompt)) if (e.kind === 'text-delta') text += e.text
  return { cards, store, text }
}
it('手绘矩形按指定顺序连接，原件与无关图形不移动', async () => {
  const { cards, store, text } = await run([0, 1, 2])
  const doc = store.getDocument().elements
  expect(text).toContain('原位保留 3 个原框')
  expect(text).toContain('原框样式已统一')
  for (const card of cards)
    expect(doc[card.id]).toMatchObject({ text: card.text, position: card.position })
  expect(doc[cards[3]!.id]).toEqual(cards[3])
  const links = Object.values(doc).filter((e) => e.type === 'connector')
  const names = new Map(Object.values(doc).map((el) => [el.id, 'text' in el ? el.text : '']))
  expect(links.map((e) => [names.get(e.fromId), names.get(e.toId)])).toEqual([
    ['开始', '需求'],
    ['需求', '设计'],
    ['设计', '开发'],
    ['开发', '上线'],
  ])
  expect(Object.keys(doc)).toHaveLength(10)
  const tx = store.getSnapshot().transactions.slice(1)
  expect(new Set(tx.map((t) => t.episode)).size).toBe(1)
  expect(tx.flatMap((t) => t.operations).some((op) => op.kind === 'delete')).toBe(false)
})
it.each([[], [0], [1, 2], [0, 1, 2, 3]].map((selected) => ({ selected })))(
  '无选区、部分选中或重名时不写入 $selected',
  async ({ selected }) => {
    const { store, text } = await run(selected, ['设计', '开发', '需求', '需求'])
    expect(text).toContain('唯一矩形')
    expect(store.getSnapshot().transactions).toHaveLength(1)
  },
)
it('未选中的同名首尾不跨流程复用', async () => {
  const { store } = await run([0, 1, 2], ['设计', '开发', '需求', '上线'])
  expect(store.getSnapshot().transactions).toHaveLength(1)
})
