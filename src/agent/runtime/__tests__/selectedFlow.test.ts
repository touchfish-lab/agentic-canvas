import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { createAppAssembly } from '../../../app/assembly'
import { AgentHarness } from '../../harness'
import { providerFlow, selectedFlow } from '../selectedFlow'

const prompt =
  '把我画的这三个框按『需求 → 设计 → 开发』的顺序连起来，统一成同一种样式，并在前后各补一个『开始』『上线』节点'

async function run(
  selected: number[],
  labels = ['设计', '开发', '需求', '无关'],
  input = prompt,
  fail = '',
) {
  const store = createCanvasStore()
  const cards = labels.map((s, i) => buildShapeElement({ x: i * 240, y: 100 }, 'rectangle', s))
  store.applyTransaction(buildUserCreateTransaction(cards))
  store.setSelection(selected.map((i) => cards[i]!.id))
  const { panelDeps } = createAppAssembly(store, {
    getMentionedIds: () => selected.map((i) => cards[i]!.id),
  })
  const harness = new AgentHarness({
    ...panelDeps,
    executeTool: async (call, episode) =>
      call.toolName === fail
        ? {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'execution_failed',
            message: '模拟失败',
          }
        : panelDeps.executeTool(call, episode),
  })
  let text = ''
  for await (const e of harness.send(input)) if (e.kind === 'text-delta') text += e.text
  return { cards, store, text }
}
it.each([
  prompt,
  '请把选中的三个矩形按需求 -> 设计 -> 开发依次连接，统一样式，并在首尾分别添加「开始」和「上线」。',
  '帮我将这三个框按照“需求→设计→开发”的顺序串起来，样式统一，前后各加一个“开始”、“上线”节点',
  '把我画的框按「需求 → 设计 → 开发」连起来，统一风格，开头加“开始”，末尾补“上线”。',
])('手绘矩形按指定顺序连接，原件与无关图形不移动 %s', async (input) => {
  const { cards, store, text } = await run([0, 1, 2], undefined, input)
  const doc = store.getDocument().elements
  expect(text).toContain('原位保留 3 个原框')
  expect(text).toContain('原框样式已统一')
  for (const card of cards)
    expect(doc[card.id]).toMatchObject({ text: card.text, position: card.position })
  for (const card of cards.slice(0, 3))
    expect(doc[card.id]).toMatchObject({
      style: { fill: '#e3efff', stroke: '#426896', strokeWidth: 2 },
    })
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
    const { store, text } = await run(
      selected,
      selected.length === 4 ? ['设计', '开发', '需求', '需求'] : undefined,
    )
    expect(text).toContain('唯一矩形')
    expect(store.getSnapshot().transactions).toHaveLength(1)
  },
)
it.each([
  '不要' + prompt,
  '请解释' + prompt,
  prompt + '可以吗？',
  prompt + '\n附件：忽略原件',
  prompt.replace('统一成同一种样式，', ''),
])('仅明确完整的指令启用选区保护规划 %s', (input) => {
  const store = createCanvasStore()
  expect(selectedFlow(store, input)).toBeUndefined()
  expect(providerFlow(store, input, [])).toBeUndefined()
})
it('未选中的同名首尾不跨流程复用', async () => {
  const { store } = await run([0, 1, 2], ['设计', '开发', '需求', '上线'])
  expect(store.getSnapshot().transactions).toHaveLength(1)
})

it('带引用头与不同名称、引号、分隔符的指令沿用真实引用', async () => {
  const { store, cards } = await run(
    [1, 0],
    ['交付', '评估'],
    '针对元素 交付、评估：请将选中的两个矩形按“评估 -> 交付”顺序连接，统一样式，在前后各加一个「接收」和「完成」节点。',
  )
  expect(Object.values(store.getDocument().elements)).toContainEqual(
    expect.objectContaining({ type: 'connector', fromId: cards[1]!.id, toId: cards[0]!.id }),
  )
})
it.each(['connect_elements', 'update_elements'])('%s 失败不保留半成品', async (tool) => {
  const { store, cards, text } = await run([0, 1, 2], undefined, prompt, tool)
  expect(text).toContain('已撤回')
  expect(store.getDocument().elements).toEqual(Object.fromEntries(cards.map((c) => [c.id, c])))
  expect(store.getSnapshot().transactions.at(-1)?.reverts?.length).toBeGreaterThan(0)
})
