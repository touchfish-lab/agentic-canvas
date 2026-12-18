import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import type { CanvasDocument, CanvasElement } from '../../../shared/element'
import type { AttributedTransaction, CanvasOperation } from '../../../shared/transaction'
import { EditReceipt } from '../../quality/edit-receipt'
import { samples, scenarios } from './receipt-fixtures'

type Sample = {
  prompt: string
  reply: string
  elements: CanvasDocument['elements']
  initial?: CanvasDocument['elements']
  transactions: Pick<AttributedTransaction, 'id' | 'operations'>[]
  tools: { name: string; ok: boolean; transactionId?: string; affectedIds: string[] }[]
}

const files = readdirSync(samples)
  .filter((f) => f.endsWith('.json'))
  .sort()
const load = (file: string) => JSON.parse(readFileSync(join(samples, file), 'utf8')) as Sample

// 原样本保存了事务 ID 与 operations。仅为回放补齐 actor、episode、时钟和工具调用号。
function replay(file: string) {
  // 每个用例从独立 store 开始，逐轮应用原事务，不用前轮快照伪造用户写入。
  const store = createCanvasStore()
  const [scene, round] = file.split(/[-.]/)
  for (let i = 1; i < Number(round); i++) {
    const previous = replayRound(scene + '-' + i + '.json', store)
    expect(previous.finish().text).toContain('本轮实际改动')
  }
  return replayRound(file, store)
}

function replayRound(file: string, store: ReturnType<typeof createCanvasStore>) {
  const sample = load(file)
  const [scene, round] = file.split(/[-.]/)
  const prompt = scenarios.find((item) => item.scene === scene)?.prompts[Number(round) - 1]
  expect(sample.prompt.replace(/^针对元素 [^：]+：/u, '')).toBe(prompt)
  const before = sample.initial ?? {}
  let order = store.getSnapshot().transactions.length
  function apply(
    id: string,
    operations: readonly CanvasOperation[],
    origin: 'user' | 'agent' = 'agent',
  ) {
    const tx: AttributedTransaction = {
      id,
      operations,
      origin,
      actorId: origin,
      episode: file,
      hlc: { physical: 1, counter: ++order },
    }
    store.applyTransaction(tx)
    return tx
  }
  if (Object.keys(before).length) {
    expect(round).toBe('1')
    apply(
      'seed',
      Object.values(before).map((element) => ({ kind: 'create', element })),
      'user',
    )
  }
  const start = store.getSnapshot().transactions.length
  const receipt = new EditReceipt(sample.prompt, () => store.getDocument(), file)
  const txs = [...sample.transactions]
  for (const [i, tool] of sample.tools.entries()) {
    const call = { toolName: tool.name, callId: 'call-' + i }
    if (!tool.ok) {
      expect(tool.transactionId).toBeFalsy()
      receipt.record({ ...call, ok: false, code: 'execution_failed', message: '历史工具执行失败' })
      continue
    }
    const row = tool.transactionId ? txs.shift() : undefined
    if (tool.transactionId) expect(row?.id).toBe(tool.transactionId)
    const transaction = row ? apply(row.id, row.operations) : undefined
    receipt.record({ ...call, ok: true, affectedIds: tool.affectedIds, transaction })
  }
  expect(txs).toHaveLength(0)
  const committed = store.getSnapshot().transactions.slice(start)
  expect(committed.map(({ id, operations }) => ({ id, operations }))).toEqual(sample.transactions)
  expect(committed.every((tx) => tx.episode === file && tx.origin === 'agent')).toBe(true)
  expect(store.getDocument().elements).toEqual(sample.elements)
  // 对照试验增加一笔明确的破坏性变更，只影响内存 store，保留原始样本不变。
  function damage(match: RegExp, replace?: (text: string) => string) {
    const node = Object.values(store.getDocument().elements).find(
      (el): el is Extract<CanvasElement, { type: 'text' | 'shape' }> =>
        (el.type === 'text' || el.type === 'shape') && match.test(el.text),
    )
    if (!node) throw Error('样本缺少目标 ' + match)
    const op: CanvasOperation = replace
      ? { kind: 'update', elementId: node.id, patch: { text: replace(node.text) } }
      : { kind: 'delete', elementId: node.id }
    const transaction = apply('damage-' + order, [op])
    receipt.record({
      toolName: replace ? 'update_elements' : 'delete_elements',
      callId: transaction.id,
      ok: true,
      affectedIds: [node.id],
      transaction,
    })
  }
  const finish = () => receipt.finish(sample.reply)
  return { sample, damage, finish }
}

it('回放清单含 #358 指定的八组原话全部轮次和额外的 V2回归08', () => {
  const required = [
    'V2日常22',
    'V2日常25',
    'V2日常31',
    'V2拓展12',
    'V2拓展15',
    'V3新增05',
    'V3新增08',
    'V3新增14',
    'V2回归08',
  ]
  const expected = required.flatMap((scene) => {
    const entry = scenarios.find((s) => s.scene === scene)
    if (!entry) throw Error('缺少场景原话 ' + scene)
    return entry.prompts.map((_, i) => scene + '-' + (i + 1) + '.json')
  })
  expect(expected).toHaveLength(17)
  expect(files).toEqual(expected.sort())
})
it.each(files)('%s 逐笔重建终态并重新计算可见的改动清单', (file) => {
  const { sample, finish } = replay(file)
  const { text } = finish()
  expect(text).toContain('本轮实际改动')
  if (file.startsWith('V3新增14')) {
    // 该历史回执来自选区规划器，核对原件和创建数量，不把两种回执要求成相同文案。
    for (const [id, original] of Object.entries(sample.initial ?? {})) {
      if (original.type !== 'shape') throw Error('样本中原件必须是手绘框')
      expect(sample.elements[id]).toMatchObject({
        position: original.position,
        text: original.text,
      })
      expect(sample.reply).toContain(original.text)
    }
    expect(text.match(/• 新增/g)).toHaveLength(6)
  } else {
    const items = (s: string) =>
      s.split('\n').filter((line) => line.startsWith('• ') || line.startsWith('另有 '))
    expect(items(text)).toEqual(items(sample.reply))
  }
  expect(text.includes('有工具未成功')).toBe(sample.tools.some((t) => !t.ok))
  if (/V2日常(25|31)|V3新增08/u.test(file)) expect(text).not.toContain('未完成或未核实')
})
it.each([1, 2])('第 %i 轮三时态的译文与口诀缺失时均列出', (n) => {
  const { damage, finish } = replay('V2日常25-' + n + '.json')
  damage(/例句：I lost my key yesterday/u, (t) => t.split('yesterday.')[0] + 'yesterday.')
  damage(/口诀：|记一句：/u)
  const { text } = finish()
  expect(text).toContain('一般过去时的中英短例句')
  expect(text).toContain('三时态口诀')
})
it.each([1, 2])('第 %i 轮周表丢失时段行名，其他列仍有内容', (n) => {
  const { damage, finish } = replay('V2日常31-' + n + '.json')
  damage(/^20:00 主课/u)
  expect(finish().text).toContain('时间段缺失')
})
it('周三缺少晚间活动时定位到对应星期和时段', () => {
  const { damage, finish } = replay('V2日常31-2.json')
  damage(/^跨国晚会/u)
  expect(finish().text).toContain('周三 20:00')
})
it.each([1, 2])('第 %i 轮组织图核对公司人数而不重复累计部门', (n) => {
  const { damage, finish } = replay('V3新增08-' + n + '.json')
  damage(/创业公司组织架构/u, (t) => t.replaceAll('40', '44'))
  expect(finish().text).toContain('卡片合计 40 人')
})
