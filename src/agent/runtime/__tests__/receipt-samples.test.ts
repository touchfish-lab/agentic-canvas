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
  function remove(ids: string[]) {
    const transaction = apply(
      'remove-' + order,
      ids.map((elementId) => ({ kind: 'delete', elementId })),
    )
    receipt.record({
      toolName: 'delete_elements',
      callId: transaction.id,
      ok: true,
      affectedIds: ids,
      transaction,
    })
  }
  return { sample, damage, finish, remove }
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

it.each([
  ['V3新增05-2.json', /^Lint/u, /Container security scan/u],
  ['V3新增05-2.json', /Container security scan/u, /Build Docker/u],
  ['V2回归08-2.json', /^W5/u, /^W7/u],
  ['V2回归08-2.json', /^W7/u, /^W9/u],
  ['V2拓展12-2.json', /^users/u, /^audit_logs/u],
])('%s 从存档删除 %s → %s 不能报链路完整', (file, source, target) => {
  const { sample, remove, finish } = replay(file)
  const label = (id: string) => {
    const e = sample.elements[id]
    return e && 'text' in e ? (e.text ?? '') : ''
  }
  const edge = Object.values(sample.elements).find(
    (e) => e.type === 'connector' && source.test(label(e.fromId)) && target.test(label(e.toId)),
  )
  if (!edge) throw Error('未找到待破坏的真实连线')
  remove([edge.id])
  const result = finish()
  expect(result.text).toMatch(/插入节点.*缺少|users → audit_logs 关联/u)
  if (sample.tools.some((t) => !t.ok)) expect(result.repair).toBeUndefined()
})

it('V2日常22 多笔提交中保险数字有误，不能靠其他预算数字证明落实', () => {
  const { sample, damage, finish } = replay('V2日常22-2.json')
  const labels = Object.values(sample.elements).filter(
    (e) => 'text' in e && /保险.*(?<!\d)2,000/u.test(e.text ?? ''),
  )
  expect(labels.length).toBeGreaterThan(0)
  for (let i = 0; i < labels.length; i++)
    damage(/保险.*(?<!\d)2,000/u, (t) => t.replaceAll('2,000', '12,000'))
  expect(finish().text).toContain('保险金额 2000')
})

it('V2日常25 整列标题消失也要指出具体缺失的时态', () => {
  const { damage, finish } = replay('V2日常25-2.json')
  damage(/^🟡 一般过去时/u)
  expect(finish().text).toContain('一般过去时的中英短例句')
})
it('V2日常31 整行包括七个活动一起丢失时比较原排期', () => {
  const { sample, remove, finish } = replay('V2日常31-2.json')
  const cells = Object.values(sample.elements)
  const axis = cells.find((e) => 'text' in e && e.text?.startsWith('20:00 主课'))
  if (!axis) throw Error('没有 20:00 行')
  const row = cells.filter(
    (e) => Math.abs(e.position.y + e.size.height / 2 - axis.position.y - axis.size.height / 2) < 4,
  )
  expect(row).toHaveLength(8)
  remove(row.map((e) => e.id))
  expect(finish().text).toContain('时间段缺失 20:00')
})
it('复核：V3新增08增长组断联且总数不符', () => {
  const { sample, damage, remove, finish } = replay('V3新增08-2.json')
  damage(/^CFO · 6 人/u, () => 'CFO · 16 人')
  const growth = Object.values(sample.elements).find(
    (e) => 'text' in e && e.text?.startsWith('增长与市场组'),
  )
  const link = Object.values(sample.elements).find(
    (e) => e.type === 'connector' && e.toId === growth!.id,
  )
  remove([link!.id])
  const result = finish()
  expect(result.text).toContain('未核实')
})
it('复核：V2日常25只留下三时态名称', () => {
  const { damage, finish } = replay('V2日常25-2.json')
  damage(/记一句：/u, () => '口诀：一般过去、现在完成、过去完成（待补充）')
  const result = finish()
  expect(result.text).toContain('三时态口诀')
})

it('复核：只修改 CFO 人数而保持组织连线', () => {
  const { damage, finish } = replay('V3新增08-2.json')
  damage(/^CFO · 6 人/u, () => 'CFO · 16 人')
  expect(finish().text).toContain('卡片合计 50 人')
})
it.each([
  '口诀：一般过去时 did，过去完成时 had done，现在完成时 have done',
  '口诀：did 待补内容，have done 待补内容，had done 待补内容',
])('重复形式和占位不能替代释义 %s', (note) => {
  const { damage, finish } = replay('V2日常25-2.json')
  damage(/记一句：/u, () => note)
  expect(finish().text).toContain('三时态口诀')
})
it('保留汇报树但调错部门时报告目标缺失', () => {
  const { damage, finish } = replay('V3新增08-2.json')
  damage(/^CPO · 11 人/u, () => '临时部门 · 11 人')
  const result = finish()
  expect(result.text).toContain('汇报')
})
