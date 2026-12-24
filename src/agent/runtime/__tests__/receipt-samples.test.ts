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

function replay(file: string) {
  const store = createCanvasStore()
  const [scene, round] = file.split(/[-.]/)
  for (let i = 1; i < Number(round); i++) {
    const previous = replayRound(scene + '-' + i + '.json', store)
    expect(previous.finish().summary.changed).toBe(true)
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
    const applied = store.applyTransaction(tx)
    if (origin === 'agent') receipt.captureCommit(tx, applied.affectedIds)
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
  const receipt = new EditReceipt({ read: () => store.getDocument(), episode: file })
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

it('回放清单含全部归档样本场景', () => {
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
    const prompts = scenarios.find((item) => item.scene === scene)?.prompts ?? []
    expect(prompts.length).toBeGreaterThan(0)
    return prompts.map((_, i) => `${scene}-${i + 1}.json`)
  })
  expect(files).toEqual(expected.sort())
})

it.each(files)('真实回放 %s：准确核对提交事实且完整保留回复原文', (file) => {
  const { sample, finish } = replay(file)
  const result = finish()
  expect(result.text).toBe(sample.reply)
  expect(result.summary.changed).toBe(true)
  expect(result.summary.changes.length).toBeGreaterThan(0)
  expect(result.summary.hasUnverifiedWrite).toBe(false)
  if (sample.tools.some((t) => !t.ok)) {
    expect(result.summary.hasWriteFailure).toBe(true)
  }
})

it.each(files)('零提交对照 %s：未提交事务时事实摘要为未改动且不篡改回复原文', (file) => {
  const sample = load(file)
  const store = createCanvasStore()
  if (sample.initial && Object.keys(sample.initial).length) {
    store.applyTransaction({
      id: 'seed',
      origin: 'user',
      actorId: 'user',
      episode: 'seed',
      hlc: { physical: 1, counter: 1 },
      operations: Object.values(sample.initial).map((element) => ({ kind: 'create', element })),
    })
  }
  const receipt = new EditReceipt({ read: () => store.getDocument(), episode: file })
  const result = receipt.finish('这是模型原样输出的回复正文。')
  expect(result.text).toBe('这是模型原样输出的回复正文。')
  expect(result.summary.changed).toBe(false)
  expect(result.summary.changes).toEqual([])
})

it('回放后追加受控破坏性变更时，事实回执如实反映最新终态差异', () => {
  const run = replay('V2日常22-2.json')
  run.damage(/保险/, () => '保险（已修正）')
  const result = run.finish()
  expect(result.summary.changed).toBe(true)
  expect(result.summary.changes.some((line) => line.includes('保险（已修正）'))).toBe(true)
})
