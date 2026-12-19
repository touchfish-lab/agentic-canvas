import { expect, it } from 'vitest'
import type { ToolExecutionResult } from '../../../shared/tool-protocol'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import { AgentHarness } from '../../harness'
import { createOpenAICompatibleProvider } from '..'
import { original, reduced } from '../../../tools/__tests__/fixtures/v3-new13'
import { EditReceipt } from '../../quality/edit-receipt'
import { createEmptyCanvasDocument, type CanvasElement } from '../../../shared/element'

const card = (id: string, text: string): CanvasElement => ({
  id,
  type: 'shape',
  shapeKind: 'rectangle',
  text,
  position: { x: 0, y: 0 },
  size: { width: 160, height: 70 },
  style: {},
})
const edge = (id: string, fromId: string, toId: string): CanvasElement => ({
  id,
  type: 'connector',
  fromId,
  toId,
  position: { x: 0, y: 0 },
  size: { width: 0, height: 0 },
  style: {},
})
const elements = (nodes: CanvasElement[]) => Object.fromEntries(nodes.map((n) => [n.id, n]))
function verify(input: string, start: CanvasElement[], end: CanvasElement[]) {
  const before = { ...createEmptyCanvasDocument(), elements: elements(start) }
  let doc = before
  const receipt = new EditReceipt(input, () => doc)
  doc = { ...before, elements: elements(end) }
  const result: ToolExecutionResult = {
    ok: true,
    toolName: 'create_elements',
    callId: 'call',
    affectedIds: [],
    transaction: {
      id: 'tx',
      origin: 'agent',
      actorId: 'agent',
      episode: 'episode',
      hlc: { physical: 1, counter: 0 },
      operations: [
        ...start
          .filter((item) => !doc.elements[item.id])
          .map((item) => ({ kind: 'delete' as const, elementId: item.id })),
        ...end
          .filter((item) => !before.elements[item.id])
          .map((element) => ({ kind: 'create' as const, element })),
        ...end
          .filter((el) => before.elements[el.id] && before.elements[el.id] !== el)
          .map((el) => ({ kind: 'update' as const, elementId: el.id, patch: el })),
      ],
    },
  }
  const tx = result.transaction!
  receipt.captureCommit(
    tx,
    tx.operations.map((op) => (op.kind === 'create' ? String(op.element.id) : op.elementId)),
  )
  receipt.record(result)
  const first = receipt.finish('全部完成')
  return first.repair ? receipt.finish('全部完成').text : first.text
}
it('被替换的同名节点按 ID 区分，未写入的关系不报成功', () => {
  const old = [card('u', 'users'), card('t', 'tenants')]
  const result = verify(
    '新增一张 audit_logs 审计日志表关联 tenants 与 users',
    [...old, card('old', '说明')],
    [...old, card('new', '说明'), card('log', 'audit_logs'), edge('link', 't', 'log')],
  )
  expect(result).toContain('删除原件「说明」')
  expect(result).toContain('新增「说明」')
  expect(result).toContain('新增「tenants → audit_logs」')
  expect(result).toContain('未完成或未核实的项目包括users → audit_logs')
  expect(result).not.toContain('全部完成')
})
it.each(['插入里程碑并理顺依赖', 'Add a scan stage right before build'])(
  '插入后仍有旧边绕行 %s',
  (prompt) => {
    const old = [card('a', 'Lint'), card('b', 'Build'), edge('old', 'a', 'b')]
    expect(verify(prompt, old, [...old, card('scan', 'Scan'), edge('e', 'scan', 'b')])).toContain(
      '仍绕过插入节点',
    )
  },
)
it.each([
  ['组织架构', ['架构图 40 人', '研发 38 人', '管理 5 人'], '卡片合计 43 人'],
  ['晚间安排', ['20:30–21:30 自由', '22:30–23:00 收尾'], '21:30–22:30'],
  [
    '时态例句和口诀',
    ['一般过去时', '现在完成时', '过去完成时', '口诀 一般过去'],
    '现在完成时的中英短例句',
  ],
] as const)('识别%s中的内容缺口', (input, texts, gap) => {
  expect(
    verify(
      input,
      [],
      texts.map((t, i) => card(String(i), t)),
    ),
  ).toContain(gap)
})
async function run(
  input: string,
  replies: (string | object)[],
  maxSteps = 10,
  toolName = 'create_elements',
) {
  const store = createCanvasStore()
  let calls = 0
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async (_, init) => {
        const messages = JSON.parse(String(init?.body)).messages as { role: string }[]
        expect(messages.filter((m) => m.role === 'user')).toHaveLength(1)
        const reply = replies[calls++]
        if (!reply) throw new Error('请求越界')
        const delta =
          typeof reply === 'string'
            ? { content: reply }
            : {
                content: '正在核对修改。',
                tool_calls: [
                  {
                    id: 'test',
                    index: 0,
                    function: { name: toolName, arguments: JSON.stringify(reply) },
                  },
                ],
              }
        return new Response(
          'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    }),
  })
  let text = ''
  for await (const event of new AgentHarness({ ...panelDeps, maxSteps }).send(input))
    if (event.kind === 'text-delta') text += event.text
  return { calls, text, transactions: store.getSnapshot().transactions.length }
}
it('在图上改出来触发一次补做并只汇报实际提交', async () => {
  const result = await run('保险 2000，在图上改出来', [
    '建议改预算，确认吗？',
    {
      elements: [
        {
          kind: 'text',
          tempId: 'tmp-budget',
          text: '保险 2000',
          position: { x: 0, y: 0 },
          size: { width: 180, height: 60 },
        },
      ],
    },
    '全部完成，已删除旧预算',
  ])
  expect(result).toEqual({
    calls: 3,
    text: '正在核对修改。本轮实际改动\n• 新增「保险 2000」',
    transactions: 1,
  })
})
it('纯文本不触发补做，明确要求仍无写入时保留具体追问', async () => {
  expect(await run('解释预算', ['请给出金额？'])).toEqual({
    calls: 1,
    text: '请给出金额？',
    transactions: 0,
  })
  const result = await run('在图上改预算', ['建议修改', '要改哪一组金额？'])
  expect(result.calls).toBe(2)
  expect(result.text).toContain('本轮未改变画布')
  expect(result.text).toContain('哪一组金额')
})

it('询问改图方法或具体缺失信息时不自动发起修改', async () => {
  expect(await run('如何在图上改预算？', ['先选中预算卡片。'])).toEqual({
    calls: 1,
    text: '先选中预算卡片。',
    transactions: 0,
  })
  const result = await run('在图上改预算', ['请指定要改哪个金额？'])
  expect(result.calls).toBe(1)
  expect(result.text).toContain('请指定要改哪个金额？')
})

it.each([
  '每个时态只留 1 个中英短例句',
  '接下来把汇报线调整到产品部',
  '计划有变，在第六周插入里程碑',
])('无工具不能自报完成 %s', async (input) => {
  const result = await run(input, ['已全部完成'])
  expect(result.text).toContain('本轮未改变画布')
  expect(result.text).not.toContain('已全部完成')
})
it.each(['不要只给建议，落实到图上', '无需问确认，在图上改出来'])(
  '补做计入步数 %s',
  async (input) => {
    const capped = await run(input, ['已完成'], 1)
    expect(capped.calls).toBe(1)
    expect(capped.text).toContain('未改变画布')
    const next = await run(input, ['已完成', '请提供预算金额'])
    expect(next.calls).toBe(2)
    expect(next.text).toContain('请提供预算金额')
  },
)
it('无关工具失败不覆盖问答，复用结果不重复补做', () => {
  const doc = createEmptyCanvasDocument()
  const question = new EditReceipt('解释一下图里的角色', () => doc)
  const failed = {
    ok: false,
    toolName: 'other',
    callId: 'x',
    code: 'execution_failed',
    message: '失败',
  } as const
  question.record(failed)
  expect(question.verify).toBe(false)
  const edit = new EditReceipt('在图上改预算', () => doc)
  edit.record({
    ok: true,
    toolName: 'create_elements',
    callId: 'r',
    affectedIds: ['a'],
    output: { replayedIds: ['a'] },
  })
  expect(edit.finish('')).toEqual(
    expect.objectContaining({ text: expect.stringContaining('复用上轮') }),
  )
  expect(edit.finish('').repair).toBeUndefined()
  const err = new EditReceipt('在图上改预算', () => doc)
  err.record(failed)
  expect(err.finish('已完成')).toMatchObject({
    repair: undefined,
    text: expect.stringContaining('有工具未成功'),
  })
})
it('真实工具连接两条边后删除其中一条，只确认最终保留的边', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const seed = await panelDeps.executeTool(
    {
      callId: 'c',
      toolName: 'create_elements',
      input: {
        elements: ['users', 'tenants', 'audit_logs'].map((text, i) => ({
          kind: 'text',
          text,
          tempId: 'tmp-' + i,
          position: { x: 250 * i, y: 100 * i },
          size: { width: 130, height: 60 },
        })),
      },
    },
    'seed',
  )
  if (!seed.ok) throw new Error(seed.message)
  const [a, b, c] = seed.affectedIds
  const receipt = new EditReceipt(
    '新增一张 audit_logs 审计日志表关联 tenants 与 users',
    () => store.getDocument(),
    'edit',
  )
  const links = await panelDeps.executeTool(
    {
      callId: 'edges',
      toolName: 'connect_elements',
      input: {
        connections: [
          { fromId: a, toId: c },
          { fromId: b, toId: c },
        ],
      },
    },
    'edit',
  )
  if (!links.ok) throw new Error(links.message)
  if (!links.ok || !links.transaction) throw Error('缺少实际事务')
  expect(store.getSnapshot().transactions.at(-1)).toBe(links.transaction)
  receipt.captureCommit(links.transaction, links.affectedIds)
  receipt.record(links)
  const deletion = await panelDeps.executeTool(
    {
      callId: 'delete',
      toolName: 'delete_elements',
      input: { elementIds: [links.affectedIds[0]] },
    },
    'edit',
  )
  expect(deletion.ok).toBe(true)
  if (!deletion.ok || !deletion.transaction) throw Error('缺少实际事务')
  expect(store.getSnapshot().transactions.at(-1)).toBe(deletion.transaction)
  receipt.captureCommit(deletion.transaction, deletion.affectedIds)
  receipt.record(deletion)
  expect(store.getSnapshot().transactions).toHaveLength(3)
  const { text } = receipt.finish('已连接两条边')
  expect(text).toContain('新增「tenants → audit_logs」')
  expect(text).not.toContain('新增「users → audit_logs」')
  expect(text).toContain('users → audit_logs 关联')
})
it.each([
  ['组织架构', ['架构图 40 人', '研发 38 人', '管理 5 人'], '卡片合计 43 人'],
  [
    '时态例句和口诀',
    ['一般过去时', '现在完成时', '过去完成时', '口诀 一般过去'],
    '现在完成时的中英短例句',
  ],
] as const)('真实提交后仍有%s缺口时只补做一次', async (input, labels, gap) => {
  const result = await run(input, [
    {
      elements: labels.map((text, i) => ({
        kind: 'text',
        text,
        tempId: 'tmp-' + i,
        position: { x: i * 250, y: 0 },
        size: { width: 170, height: 50 },
      })),
    },
    '完成',
    '完成',
  ])
  expect(result.transactions).toBe(1)
  expect(result.calls).toBe(3)
  expect(result.text).toContain(gap)
  if (input === '组织架构') expect(result.text).toContain('为准')
})

it('两次声称完成但无工具调用时，不展示虚构的改图结果', async () => {
  const result = await run('增加保险支出，在图上改出来', ['已修改预算', '已完成全部调整'])
  expect(result.calls).toBe(2)
  expect(result.transactions).toBe(0)
  expect(result.text).toContain('本轮未改变画布')
  expect(result.text).not.toMatch(/已修改预算|已完成全部调整/)
})

it('同轮一笔提交后另一笔工具失败，保留真实成功项并提示未完成', async () => {
  const result = await run('增加预算和保险，在图上改出来', [
    {
      elements: [
        {
          kind: 'text',
          text: '保险',
          tempId: 'tmp-ins',
          position: { x: 0, y: 0 },
          size: { width: 150, height: 60 },
        },
      ],
    },
    { elements: [{ kind: 'invalid', text: '预算' }] },
    '全部完成',
  ])
  expect(result.transactions).toBe(1)
  expect(result.text).toContain('新增「保险」')
  expect(result.text).toContain('有工具未成功')
  expect(result.text).not.toMatch(/新增「预算」|全部完成/)
})

it('真实删除和同名重建区分旧 ID 与新 ID，保留另两个手绘框', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const create = (callId: string, names: string[], episode: string) =>
    panelDeps.executeTool(
      {
        callId,
        toolName: 'create_elements',
        input: {
          elements: names.map((text, i) => ({
            kind: 'text',
            tempId: 'tmp-' + i,
            text,
            position: { x: i * 220, y: 0 },
            size: { width: 160, height: 60 },
          })),
        },
      },
      episode,
    )
  const seed = await create('initial', ['开发', '设计', '需求'], 'seed')
  if (!seed.ok) throw new Error(seed.message)
  const [old, ...retained] = seed.affectedIds
  const before = store.getDocument()
  const receipt = new EditReceipt('替换开发节点', () => store.getDocument(), 'replace')
  const deletion = await panelDeps.executeTool(
    { callId: 'remove', toolName: 'delete_elements', input: { elementIds: [old] } },
    'replace',
  )
  if (!deletion.ok) throw new Error(deletion.message)
  if (!deletion.ok || !deletion.transaction) throw Error('缺少实际事务')
  expect(store.getSnapshot().transactions.at(-1)).toBe(deletion.transaction)
  receipt.captureCommit(deletion.transaction, deletion.affectedIds)
  receipt.record(deletion)
  const fresh = await create('new', ['开发'], 'replace')
  if (!fresh.ok) throw new Error(fresh.message)
  if (!fresh.ok || !fresh.transaction) throw Error('缺少实际事务')
  expect(store.getSnapshot().transactions.at(-1)).toBe(fresh.transaction)
  receipt.captureCommit(fresh.transaction, fresh.affectedIds)
  receipt.record(fresh)
  const after = store.getDocument()
  expect(fresh.affectedIds[0]).not.toBe(old)
  expect(after.elements[old!]).toBeUndefined()
  expect(after.elements[fresh.affectedIds[0]!]).toMatchObject({ text: '开发' })
  for (const id of retained) expect(after.elements[id]).toEqual(before.elements[id])
  expect(store.getSnapshot().transactions).toHaveLength(3)
  const { text } = receipt.finish('原件均保留')
  expect(text).toContain('删除原件「开发」')
  expect(text).toContain('新增「开发」')
  expect(text).not.toMatch(/原位修改|均保留|设计|需求/)
})

it('V3新增08 CEO 单列、部门已含团队人数时不重复累加，异常小计仍可见', () => {
  const tree = [
    card('title', '组织架构 总计 40 人'),
    card('ceo', 'CEO · 1 人'),
    card('a', 'CTO · 16 人'),
    card('b', 'CPO · 23 人'),
    card('c', '后端 15 人'),
    card('d', '产品 22 人'),
    edge('1', 'ceo', 'a'),
    edge('2', 'ceo', 'b'),
    edge('3', 'a', 'c'),
    edge('4', 'b', 'd'),
  ]
  expect(verify('组织架构', [], tree)).not.toContain('未完成或未核实')
  const subtotal = verify('组织架构', [], [...tree, card('e', '设计 5 人'), edge('5', 'b', 'e')])
  expect(subtotal).toContain('下属合计 27 人')
  expect(subtotal).toContain('部门')
  expect(subtotal).not.toContain('以标题')
})
it('V2日常25 同列标题紧贴例句且口诀含三种英文形式，跨列不可借用', () => {
  const nodes = ['一般过去时', '现在完成时', '过去完成时'].flatMap((tense, i) => [
    { ...card('header' + i, tense), position: { x: i * 200, y: 20 } },
    { ...card('body' + i, '例句：I lost my keys. 我丢了钥匙。'), position: { x: i * 200, y: 90 } },
  ])
  const prompt = '一般过去时、现在完成时、过去完成时例句和口诀'
  const note = card('note', '口诀：did 过去就完，have done 连到现在，had done 过去的过去')
  expect(verify(prompt, [], [...nodes, note])).not.toContain('未完成或未核实')
  expect(verify(prompt, [], [...nodes.filter((el) => el.id !== 'body1'), note])).toContain(
    '现在完成时的中英短例句',
  )
})

it('CEO 自身与公司总人数共用一张卡时，不把主管的 1 人当成公司总人数', () => {
  const team = [
    card('ceo', 'CEO · 1 人（全公司 40 人）'),
    card('a', 'CTO · 1 人｜团队合计 16 人'),
    card('b', 'CPO · 1 人｜团队合计 23 人'),
    card('c', '后端 15 人'),
    card('d', '产品 22 人'),
    edge('1', 'ceo', 'a'),
    edge('2', 'ceo', 'b'),
    edge('3', 'a', 'c'),
    edge('4', 'b', 'd'),
  ]
  expect(verify('组织架构', [], team)).not.toContain('未完成或未核实')
  expect(verify('组织架构', [], [...team, card('e', '设计 5 人'), edge('5', 'b', 'e')])).toContain(
    '主管及下属合计 28 人',
  )
})

it('真实工具只更新 CEO 和一个部门时不会触发人数补做', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const create = await panelDeps.executeTool(
    {
      callId: 'seed',
      toolName: 'create_elements',
      input: {
        elements: ['CEO · 1 人（全公司 40 人）', '产品 16 人', '研发 23 人'].map((text, i) => ({
          kind: 'text',
          tempId: 'tmp-' + i,
          text,
          position: { x: 280 * i, y: 0 },
          size: { width: 220, height: 70 },
        })),
      },
    },
    'seed',
  )
  if (!create.ok) throw new Error(create.message)
  const [a, b, c] = create.affectedIds
  const links = await panelDeps.executeTool(
    {
      callId: 'links',
      toolName: 'connect_elements',
      input: {
        connections: [
          { fromId: a, toId: b },
          { fromId: a, toId: c },
        ],
      },
    },
    'seed',
  )
  expect(links.ok).toBe(true)
  const receipt = new EditReceipt('组织架构调整', () => store.getDocument(), 'edit')
  const update = await panelDeps.executeTool(
    {
      callId: 'u',
      toolName: 'update_elements',
      input: {
        updates: [
          { elementId: a, text: '全公司 40 人\nCEO · 1 人' },
          { elementId: b, text: '产品部 16 人' },
        ],
      },
    },
    'edit',
  )
  if (!update.ok) throw new Error(update.message)
  if (!update.ok || !update.transaction) throw Error('缺少实际事务')
  expect(store.getSnapshot().transactions.at(-1)).toBe(update.transaction)
  receipt.captureCommit(update.transaction, update.affectedIds)
  receipt.record(update)
  expect(store.getSnapshot().transactions).toHaveLength(3)
  const out = receipt.finish('已调整')
  expect(out.text).toContain('产品部')
  expect(out.text).not.toContain('人数不符')
  expect(out.repair).toBeUndefined()
})
it.each(['全公司 40 人\nCEO 1 人', '全公司 40 人\n首席执行官 1 人'])(
  '同卡总数在主管之前 %s',
  (chief) => {
    const nodes = [
      card('boss', chief),
      card('dep', '团队合计 39 人，部门经理 1 人'),
      card('team', '一组 38 人'),
      edge('a', 'boss', 'dep'),
      edge('b', 'dep', 'team'),
    ]
    expect(verify('组织架构', [], nodes)).not.toContain('人数不符')
    expect(
      verify('组织架构', [], [...nodes, card('extra', '二组 2 人'), edge('e', 'dep', 'extra')]),
    ).toContain('人数不符')
  },
)
it('例句不能经跨列连线借给另一时态', () => {
  const nodes = [
    card('a', '一般过去时'),
    card('b', '现在完成时 例句：I have arrived. 我已到达。'),
    edge('ab', 'a', 'b'),
  ]
  expect(verify('一般过去时、现在完成时、过去完成时例句', [], nodes)).toContain(
    '一般过去时的中英短例句',
  )
})
it('具体金额追问完整保留，不再补做', async () => {
  const out = await run('在图上改预算', ['请给出金额？'])
  expect(out.calls).toBe(1)
  expect(out.text).toContain('请给出金额？')
})
it.each(['权重调高标成重点', '把增长团队调到 CPO 下面', '把三个框连起来，统一成同一种样式'])(
  '禁止把缺少实际写入的指令报为完成 %s',
  async (input) => {
    expect((await run(input, ['已全部完成'])).text).toContain('未改变画布')
  },
)
it('即使意图词未命中，失败的写入也需核实', async () => {
  const out = await run('来张图', [{ elements: [{ kind: 'invalid' }] }, '已全部完成'])
  expect(out.text).toContain('有工具未成功')
  expect(out.text).not.toContain('已全部完成')
})

it('含“具体”的陈述不能阻止一次补做，也不能成为回执里的追问', async () => {
  const result = await run('在图上改预算', [
    '已完成，具体修改见画布。',
    '已经改好，具体金额已调整。',
  ])
  expect(result.calls).toBe(2)
  expect(result.text).toContain('本轮未改变画布')
  expect(result.text).not.toMatch(/具体|改好|已完成/u)
})
it.each([
  '已完成，具体位置已调整。请给出金额？',
  '全部完成了，请提供预算金额。',
  '已修改了预算。要改哪一组金额？',
])('只复述具体追问 %s', async (reply) => {
  const result = await run('在图上改预算', [reply])
  expect(result.calls).toBe(1)
  expect(result.text).toContain('金额')
  expect(result.text).not.toMatch(/位置|已修改|完成了|已完成/u)
})
it.each(['无事务', '空操作', '跨轮', '用户事务', '撤销', '只读'])(
  '不凭%s的 affectedIds 认领用户改动',
  (mode) => {
    let doc = createEmptyCanvasDocument()
    const receipt = new EditReceipt('在图上改预算', () => doc, 'now')
    const item = card('foreign', '外部写入')
    doc = { ...doc, elements: elements([item]) }
    receipt.record({
      ok: true,
      callId: 'c',
      toolName: mode === '只读' ? 'inspect_canvas' : 'create_elements',
      affectedIds: ['foreign'],
      transaction:
        mode === '无事务' || mode === '只读'
          ? undefined
          : {
              id: 't',
              origin: mode === '用户事务' ? 'user' : 'agent',
              actorId: 'a',
              episode: mode === '跨轮' ? 'earlier' : 'now',
              hlc: { physical: 1, counter: 1 },
              reverts: mode === '撤销' ? ['t0'] : undefined,
              operations: mode === '空操作' ? [] : [{ kind: 'create', element: item }],
            },
    })
    const result = receipt.finish('已完成修改')
    expect(result.text).toContain('本轮未改变画布')
    expect(result.text).not.toContain('外部写入')
    if (mode !== '只读') expect(result.repair).toBeUndefined()
  },
)
it('局部人数证据不足时仍核查本轮时段之间的缺口', () => {
  const original = [card('team', '研发 5 人')]
  const out = verify('更新组织架构和晚间时段', original, [
    ...original,
    card('a', '20:30–21:30 讨论'),
    card('b', '22:30–23:00 收尾'),
  ])
  expect(out).not.toContain('人数不符')
  expect(out).toContain('21:30–22:30')
})

it.each(['帮我画三张卡片', '请把例句放进卡片里'])(
  '无工具时不能回显未经验证的陈述 %s',
  async (input) => {
    const out = await run(input, ['画布上已经有了三张卡片的例句和口诀。'])
    expect(out.text).toContain('本轮未改变画布')
  },
)

it('其他只读工具后按请求核验，无需识别模型的完成用语', () => {
  const doc = createEmptyCanvasDocument()
  const receipt = new EditReceipt('把客户需求转成一张图', () => doc)
  receipt.record({
    ok: true,
    toolName: 'web_search',
    callId: 'search',
    affectedIds: [],
    output: {},
  })
  expect(receipt.finish('这里就是你要的结果。').text).toContain('本轮未改变画布')
})
it('普通问候保留原始答复', async () => {
  expect((await run('你好，你能帮我做什么？', ['可以帮你整理想法。'])).text).toBe(
    '可以帮你整理想法。',
  )
})

it.each([
  ['别在图上改出来，另外生成一张流程图', 2],
  ['只解释原图，另外画一张新图', 2],
] as const)('局部禁令保留独立生成任务 %s', async (input, calls) => {
  const out = await run(input, ['结果都在这里了。', '已完成。'])
  expect(out.calls).toBe(calls)
  expect(out.text).not.toContain('已完成')
  expect(out.text).toContain('本轮未改变画布')
})
it.each(['画布上的连线代表什么？', '这张图怎么理解？', '能讲讲这个流程图吗？'])(
  '普通咨询保留原答 %s',
  async (input) => {
    const out = await run(input, ['表示依赖关系。'])
    expect(out.text).toBe('表示依赖关系。')
  },
)
it('追问目标位置不被当成已写入声明', async () => {
  const question = '请确认要把卡片都放到哪个分组？'
  const out = await run('在图上改分组', [question])
  expect(out.calls).toBe(1)
  expect(out.text).toContain(question)
})
it('有明确目标的直接改值指令允许一次补做', async () => {
  const out = await run('把预算改成 2000', ['处理好了。', '请指定预算卡片。'])
  expect(out.calls).toBe(2)
  expect(out.text).toContain('请指定预算卡片')
})
it('没有写入也能指出例句缺口，但旧卡片不能算作本轮新增', () => {
  const doc = {
    ...createEmptyCanvasDocument(),
    elements: elements([card('a', '一般过去时'), card('b', '现在完成时'), card('c', '过去完成时')]),
  }
  const r = new EditReceipt('补充三张卡片的中英例句', () => doc)
  const out = r.finish('都补好了。')
  expect(out.text).toContain('本轮未改变画布')
  expect(out.text).toContain('现在完成时的中英短例句')
  expect(out.text).not.toContain('新增「')
})

it('进度只保留可复核的当前数量', () => {
  const doc = { ...createEmptyCanvasDocument(), elements: elements([card('a', '例子')]) }
  const receipt = new EditReceipt('生成一张图', () => doc)
  expect(receipt.progress('画布目前有 1 个元素。画布目前有 14 个元素。已完成。')).toBe(
    '画布目前有 1 个元素。',
  )
})

it.each([
  ['不要改图但另外生成一张流程图', 2],
  ['别动旧卡片同时帮我画一个新图', 2],
] as const)('分开同句中的局部禁令与生成请求 %s', async (input, calls) => {
  const out = await run(input, ['新的内容都在这里了。', '已完成。'])
  expect(out.calls).toBe(calls)
  expect(out.text).not.toContain('已完成')
  expect(out.text).toContain('本轮未改变画布')
})
it.each(['这张图里谁负责验收？', '画布上哪条连线有问题？', '这个节点的作用是啥？'])(
  '不以领域词代替编辑意图 %s',
  async (input) => {
    const out = await run(input, ['请参考说明。'])
    expect(out.text).toBe('请参考说明。')
  },
)
it.each(['请确认预算金额是按月还是按年？', '请确认要写入的日期。'])(
  '需要补充参数时不再请求模型 %s',
  async (question) => {
    const out = await run('在图上改预算', [question])
    expect(out.calls).toBe(1)
    expect(out.text).toContain(question)
  },
)
it('明确改值识别千位分隔，咨询和禁止操作不补做', () => {
  const doc = createEmptyCanvasDocument()
  const finish = (input: string) => new EditReceipt(input, () => doc).finish('完成了')
  expect(finish('把预算改为 2,000 元').repair).toBeDefined()
  expect(finish('把预算改为 2,000 元可以吗？').repair).toBeUndefined()
  expect(finish('别把预算改为 2,000 元').repair).toBeUndefined()
  expect(finish('不要另外在图上改预算').repair).toBeUndefined()
  expect(finish('不要同时把预算改为 2000').repair).toBeUndefined()
})

it('旧卡片缺口只用于提示，不增加补做目标', () => {
  const doc = {
    ...createEmptyCanvasDocument(),
    elements: elements([card('a', '一般过去时'), card('b', '现在完成时'), card('c', '过去完成时')]),
  }
  const out = new EditReceipt('在图上改例句', () => doc).finish('完成了')
  expect(out.text).toContain('现有画布待核实')
  expect(out.repair).toContain('尚未在画布上落实修改')
  expect(out.repair).not.toContain('过去完成时')
})

it.each([
  '能否把预算调到 2000，并在图上改出来？',
  '别动标题但请在图上改预算？',
  '不要改标题但请直接落图',
])('独立落图请求即使含问号或局部禁令也核验并补做 %s', (input) => {
  const doc = createEmptyCanvasDocument()
  const receipt = new EditReceipt(input, () => doc)
  expect(receipt.verify).toBe(true)
  const result = receipt.finish('已完成，预算已改成 2000。')
  expect(result.text).toContain('本轮未改变画布')
  expect(result.repair).toBeDefined()
  expect(receipt.finish('已完成').repair).toBeUndefined()
})

it.each([
  '这张图里谁负责验收',
  '画布上哪条连线有问题',
  '这个节点的作用是啥',
  '帮我解读一下这张流程图',
  '怎样修改图上的预算',
])('无问号咨询保留原答 %s', async (input) => {
  expect((await run(input, ['这里表示依赖关系。'])).text).toBe('这里表示依赖关系。')
})

it.each([
  '请确认预算金额调整完毕。',
  '请明确哪个节点都写入了？',
  '请确认预算金额改好了。',
  '预算已改好还需要多少？',
])('夹带完成声明的分句不能停止补做 %s', (reply) => {
  const doc = createEmptyCanvasDocument()
  const result = new EditReceipt('在图上改预算', () => doc).finish(reply)
  expect(result.text).not.toContain(reply)
  expect(result.repair).toBeDefined()
})

it.each([
  '帮我把谁负责验收写进画布',
  '把如何验收写进画布',
  '能不能把哪一项有问题写到便签上？',
  '把图里谁负责验收的那张卡标红',
  '把哪个部门负责写在便签上',
  '把「这张图里谁负责验收？」写到画布上',
  '把写着哪个节点的卡片移到右侧',
])('疑问词属于编辑内容或目标时仍核验 %s', async (input) => {
  const result = await run(input, ['新内容都在这里了。'])
  expect(result.text).toContain('本轮未改变画布')
  expect(result.text).not.toContain('新内容')
  expect(result.calls).toBe(1)
})

it.each([
  '帮我梳理一下图里的依赖关系',
  '讲讲这张图的含义',
  '说说画布上的风险',
  '请帮我概括这张流程图',
  '能不能解释一下图里的汇报线',
  '帮我看看这张图有什么问题',
  '预算怎么在图上改',
  '讲讲“直接落图”是什么意思',
])('无标点咨询不触发编辑回执或补做 %s', async (input) => {
  const answer = '节点之间存在依赖。'
  expect(await run(input, [answer])).toEqual({ text: answer, calls: 1, transactions: 0 })
})

it.each([
  '不要改标题并且请在图上改预算',
  '别动旧节点同时直接落图',
  '不要改标题同时能否在图上改预算？',
  '解释图中依赖并且帮我直接落图',
  '不要改标题并且把预算改为 2000',
])('并列的独立落图请求只补做一次 %s', async (input) => {
  const result = await run(input, ['已修改。', '已完成。'])
  expect(result.calls).toBe(2)
  expect(result.text).toContain('本轮未改变画布')
  expect(result.text).not.toMatch(/已修改|已完成/u)
})

it.each([
  '只解释标题但严禁在图上改预算',
  '保留原图但是不可直接落图',
  '严禁同时在图上改预算',
  '禁止另外直接落图',
  '请不要 同时把预算改为 2000',
  '不要再同时在图上改标题',
  '请别擅自另外在图上改预算',
  '不允许在画布上修改预算',
  '请勿直接落图',
  '不用改标题也不需要在图上改预算',
  '我不想在画布上修改预算',
  '切勿同时在图上改预算',
  '只分析并且不得直接落图',
  '不可以把预算改成 2000',
  '别帮我直接落图',
  '解释一下「在图上改预算」',
])('禁令及引用不产生补做授权 %s', async (input) => {
  const out = await run(input, ['保留现状。', '越界。'])
  expect(out.calls).toBe(1)
  expect(out.transactions).toBe(0)
})

it.each(['预算已放到哪个节点？', '已经放到哪一组？', '请确认已放到哪个分组？'])(
  '已然陈述不能冒充目标追问 %s',
  async (claim) => {
    const out = await run('在图上改预算', [claim, claim])
    expect(out.calls).toBe(2)
    expect(out.text).not.toContain(claim)
  },
)

it.each(['改好了多少？', '预算要放到哪个节点？', '请问要把这些卡片都放到哪一组？'])(
  '数量或目标追问不被完成措辞吞掉 %s',
  async (question) => {
    const out = await run('在图上改预算', [question, '越界。'])
    expect(out.calls).toBe(1)
    expect(out.text).toContain(question)
  },
)

it('混合请求只保留符合快照的数量，不能放行虚假完成或错误计数', async () => {
  const out = await run('画布有几个元素？同时把标题标红', [
    '画布上有 0 个元素。画布上有 8 个元素。标题已标红。',
  ])
  expect(out.text).toContain('画布上有 0 个元素。')
  expect(out.text).toContain('本轮未改变画布')
  expect(out.text).not.toMatch(/8 个元素|已标红/u)
})

it.each([
  '金额用 2000 还是 3000？',
  '要写到哪里？',
  '请问目标日期是什么？',
  '哪个节点需要改',
  '要调整的具体金额是多少',
])('缺少明确参数时保留问题并停止补做 %s', async (question) => {
  const result = await run('在图上改预算', [question, '已处理'])
  expect(result.calls).toBe(1)
  expect(result.text).toContain(question)
})

it('已有其他写入也不能用不相关的数字抵消预算缺口', () => {
  expect(
    verify('把预算改为 2000', [], [card('a', '预算 12000'), card('b', '票数 2000')]),
  ).toContain('预算金额 2000')
  expect(verify('把预算改为 2000', [], [card('a', '预算 2,000 元')])).not.toContain('未完成')
})

it.each([
  '如何在图上改标题并且在图上改预算',
  '请教我如何使用工具同时在图上标出几个重点',
  '能讲讲怎么改预算并直接落图吗？',
])('方法咨询中的连接词不引出改图授权 %s', async (input) => {
  const answer = '先选择预算卡片，再编辑其中的数字。'
  expect(await run(input, [answer, '越界'])).toEqual({ calls: 1, text: answer, transactions: 0 })
})
it.each([
  '预算已经被改成 2000，确认吗？',
  '请提供哪个节点已经被改成 2000？',
  '请确认预算已被调整为多少？',
])('被动式完成声明不能当作澄清 %s', async (reply) => {
  const result = await run('在图上改预算', [reply, reply])
  expect(result.calls).toBe(2)
  expect(result.text).not.toMatch(/已被|已经被/u)
})
it('调整一个部门后按完整的总裁汇报树核对人数，不漏未写入部门', () => {
  const before = [
    card('title', '组织架构 40 人'),
    card('ceo', 'CEO 1 人'),
    card('a', '产品 16 人'),
    card('b', '研发 23 人'),
    edge('ac', 'ceo', 'a'),
    edge('bc', 'ceo', 'b'),
  ]
  const after = [...before.filter((el) => el.id !== 'a'), card('a', '产品 18 人')]
  expect(verify('调整组织架构', before, after)).toContain('卡片合计 42 人')
})

it('同一行的旧值和其他科目不能为错误的新预算作证', () => {
  for (const text of ['预算 2000 → 1200，储蓄 2000', '预算 1200，保险 2000', '预算 2000 万']) {
    expect(verify('把预算改为 2000', [], [card('a', text)])).toContain('预算金额 2000')
  }
})

it('明确绘制流程图时补做进入真实工具，新增对象只报告一次', async () => {
  const out = await run('请绘制一个注册流程图', [
    '已完成。',
    {
      elements: [
        {
          kind: 'text',
          tempId: 'tmp-start',
          text: '开始注册',
          position: { x: 0, y: 0 },
          size: { width: 140, height: 60 },
        },
      ],
    },
    '已经添加了六个步骤。',
  ])
  expect(out.calls).toBe(3)
  expect(out.transactions).toBe(1)
  expect(out.text.match(/新增「开始注册」/gu)).toHaveLength(1)
  expect(out.text).not.toContain('六个步骤')
})

it.each([
  '先不要画一张流程图',
  '“画一张架构图”是什么意思',
  '用户说要画一张思维导图',
  '画一张流程图需要几个步骤？',
  '怎么画一个流程图',
  '绘制一张流程图的方法是什么',
  '画一张流程图，只要文字方案',
  '在图上改预算，暂时不要动手',
  '在图上改预算，先不要修改画布',
  '帮我画个活动流程图，先不要画',
  '请直接落图，算了先别画了',
  '我只是想了解在图上改预算的方法',
  '不在图上改预算，只给建议',
  'Draw a pipeline diagram, but do not edit the canvas',
  'How do I draw a pipeline diagram?',
])('方法、转述或取消不产生额外绘图请求 %s', async (input) => {
  const out = await run(input, ['可以先列出步骤。', '不应调用'])
  expect(out.calls).toBe(1)
  expect(out.transactions).toBe(0)
})

it.each([
  [['3-1'], '周三 20:00'],
  [['2-0'], '星期列缺失'],
  [['0-0'], '时段表头缺失'],
  [Array.from({ length: 8 }, (_, i) => i + '-1'), '时间段缺失 20:00'],
] as const)('计划挪动健身但仅删除周表对象 %j', (removed, expected) => {
  const weekly = ['时段', '周一', '周二', '周三', '周四', '周五', '周六', '周日'].flatMap(
    (title, x) =>
      [title, x === 0 ? '20:00 晚间' : '健身', x === 0 ? '21:00 休息' : '休息'].map((text, y) => ({
        ...card(x + '-' + y, text),
        position: { x: x * 180, y: y * 80 },
      })),
  )
  const missing = new Set<string>(removed)
  const after = weekly.filter((c) => !missing.has(c.id))
  const input = '把周三的健身挪到周四'
  expect(verify(input, weekly, after)).toContain(expected)
  expect(
    verify(input, [...after, { ...card('extra', '表外'), position: { x: -500, y: 80 } }], after),
  ).not.toContain(expected)
})
const creation = {
  elements: [
    {
      kind: 'text',
      tempId: 'tmp-check',
      text: '预算 2000',
      position: { x: 10, y: 10 },
      size: { width: 120, height: 60 },
    },
  ],
}
it.each([
  ['能把图里的旧节点删掉吗？', '已删除旧节点。'],
  ['请把图里的这个框变成蓝色，可以吗？', '已把框改为蓝色。'],
  ['可以帮我把这张便签移到右边吗？', '已移到右边。'],
])('复核：编辑零写入 %s', async (prompt, reply) => {
  const out = await run(prompt, [reply, reply])
  expect(out.transactions).toBe(0)
  expect(out.text).not.toContain(reply)
})
it.each([
  '在图上改预算，先别动',
  '直接落图，先别动手，等我确认',
  '在图上改预算，等我确认后再改',
  '先告诉我在图上改预算需要什么权限？',
])('复核：没有立即执行授权 %s', async (prompt) => {
  const out = await run(prompt, ['好的，我会等你确认。', creation, '已完成'])
  expect(out).toMatchObject({ calls: 1, transactions: 0 })
})
it('复核：最后一步已经写入但无总结', async () => {
  const out = await run('在图上改预算', ['已完成。', creation], 2)
  expect(out.transactions).toBe(1)
  expect(out.text).toContain('新增「预算 2000」')
})
it('复核：运行中撤回授权', async () => {
  const store = createCanvasStore()
  const requests: { steered: boolean; repair: boolean }[] = []
  let steered = false
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async (_, init) => {
        const m = JSON.parse(String(init?.body)).messages as { role: string; content: string }[]
        requests.push({
          steered: JSON.stringify(m).includes('不要再修改画布'),
          repair: m.some((x) => x.role === 'system' && x.content.includes('核查项包括')),
        })
        const delta =
          requests.length === 1
            ? {
                tool_calls: [
                  {
                    index: 0,
                    id: 'q',
                    type: 'function',
                    function: { name: 'inspect_canvas', arguments: '{}' },
                  },
                ],
              }
            : { content: '已经停止，等待确认。' }
        return new Response(
          'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    }),
  })
  const harness = new AgentHarness({ ...panelDeps, maxSteps: 5 })
  for await (const event of harness.send('在图上改预算')) {
    if (event.kind === 'request' && !steered) {
      steered = harness.steer('不要再修改画布，只解释预算。')
    }
  }

  expect(steered).toBe(true)
  expect(requests.some((r) => r.steered)).toBe(true)
  expect(requests.some((x) => x.steered && x.repair)).toBe(false)
})
it('复核：插入错误目标', () => {
  const a = card('a', 'Lint'),
    b = card('b', 'Build Docker image'),
    c = card('c', 'Deploy'),
    old = edge('ab', 'a', 'b')
  const text = verify(
    'Add a container security scan stage right before the Docker build, and keep everything aligned.',
    [a, b, c, old, edge('bc', 'b', 'c')],
    [
      a,
      b,
      c,
      old,
      card('scan', 'Container security scan'),
      edge('bs', 'b', 'scan'),
      edge('sc', 'scan', 'c'),
    ],
  )
  expect(text).toContain('未核实')
})

it('复核：预算足够时保留补做后的真实回执', async () => {
  const out = await run('在图上改预算', ['已完成。', creation, '已完成。'], 3)
  expect(out.transactions).toBe(1)
  expect(out.text).toContain('新增「预算 2000」')
})

it('复核：扫描确实落在构建前', () => {
  const a = card('a', 'Lint'),
    b = card('b', 'Build Docker image'),
    c = card('c', 'Deploy'),
    next = edge('bc', 'b', 'c')
  const text = verify(
    'Add a container security scan stage right before the Docker build, and keep everything aligned.',
    [a, b, c, edge('ab', 'a', 'b'), next],
    [
      a,
      b,
      c,
      next,
      card('scan', 'Container security scan'),
      edge('as', 'a', 'scan'),
      edge('sb', 'scan', 'b'),
    ],
  )
  expect(text).not.toContain('未核实')
})

it('复核：已有提交后补做服务失败也要留下回执', async () => {
  const out = await run('把预算改成 3000', [creation, '已完成。'])
  expect(out.calls).toBe(3)
  expect(out.transactions).toBe(1)
  expect(out.text).toContain('新增「预算 2000」')
})

it.each([
  '请问能不能把图上的旧节点删掉？',
  '请问可以把这张卡改成蓝色吗？',
  '能否把这个框挪到最右边？',
])('礼貌问句不改变操作核验 %s', async (input) => {
  const result = await run(input, ['已按要求处理好了。'])
  expect(result.transactions).toBe(0)
  expect(result.text).toContain('本轮未改变画布')
})
it.each(['我已经将预算调整到多少元？', '请告诉我已将预算移到哪个节点？'])(
  '有已然陈述时不复述未经核实的整句 %s',
  async (reply) => {
    const result = await run('在图上改预算', [reply, reply])
    expect(result.text).not.toContain(reply)
  },
)
it('目标歧义不凭任意同名构建节点发起补做', () => {
  const before = [
    card('lint', 'Lint'),
    card('build', 'Build'),
    card('build2', 'Build'),
    edge('lb', 'lint', 'build'),
  ]
  const doc = { ...createEmptyCanvasDocument(), elements: elements(before) }
  const r = new EditReceipt('Add a scan stage right before build', () => doc)
  const verdict = r.finish('完成了。')
  expect(verdict.text).toContain('无法唯一定位')
  expect(verdict.repair).toBeUndefined()
})
it('在指定节点之间插入时，即使别处有正确的新路径也不能充数', () => {
  const original = [card('a', '甲'), card('b', '乙'), card('c', '丙'), edge('ab', 'a', 'b')]
  const text = verify(
    '在「甲」和「乙」之间插入「校验」',
    [...original, edge('bc', 'b', 'c')],
    [...original, card('x', '校验'), edge('bx', 'b', 'x'), edge('xc', 'x', 'c')],
  )
  expect(text).toContain('绕过插入节点')
})
it('组织图失去声明总数时不能把证据不足视为通过', () => {
  const nodes = [
    card('t', '组织架构 40 人'),
    card('a', 'CEO 1 人'),
    card('b', '团队 39 人'),
    edge('ab', 'a', 'b'),
  ]
  const result = verify('调整组织架构', nodes, nodes.slice(1))
  expect(result).toContain('无法核实人数')
})

it('指定扫描是构建的直接前置节点，任何新建旁路均不能跳过扫描', () => {
  const a = card('a', 'Lint'),
    b = card('b', 'Build Docker image'),
    scan = card('scan', 'Container security scan')
  const input =
    'Add a container security scan stage right before the Docker build, and keep everything aligned.'
  const base = [a, b, edge('old', 'a', 'b')]
  const inserted = [a, b, scan, edge('as', 'a', 'scan'), edge('sb', 'scan', 'b')]
  expect(verify(input, base, inserted)).not.toContain('未核实')
  const bypass = [
    ...inserted,
    card('other', 'Cache'),
    edge('ao', 'a', 'other'),
    edge('ob', 'other', 'b'),
  ]
  expect(verify(input, base, bypass)).toContain('绕过')
})

it('校验插入位置不能沿用已改名且失去原业务含义的目标 ID', () => {
  const a = card('a', 'Lint'),
    b = card('b', 'Build Docker image')
  const result = verify(
    'Add a scan stage right before build',
    [a, b, edge('ab', 'a', 'b')],
    [a, card('b', 'Deploy'), card('s', 'Scan'), edge('as', 'a', 's'), edge('sb', 's', 'b')],
  )
  expect(result).toContain('未核实')
})

// a、b 为原前驱，s 为扫描，c 为构建。x、y 可形成旁路和回环，z 仅有无关自环。
// 预期由这个固定拓扑的布尔条件给出，不复用被测代码的路径搜索。
it('穷举两条原依赖和可选旁路的 4096 种有向图', () => {
  const old = [card('a', 'Lint'), card('b', 'Unit tests'), card('c', 'Build Docker image')]
  const start = [...old, edge('ac', 'a', 'c'), edge('bc', 'b', 'c')]
  const nodes = [
    ...old,
    card('s', 'Container security scan'),
    card('x', 'Cache'),
    card('y', 'Test'),
    card('z', 'Log'),
  ]
  const pairs = ['as', 'bs', 'sc', 'ac', 'bc', 'ax', 'bx', 'xy', 'yx', 'xc', 'yc', 'zz']
  const input =
    'Add a container security scan stage right before the Docker build, and keep everything aligned.'
  let accepted = 0
  for (let mask = 0; mask < 2 ** pairs.length; mask++) {
    const links = pairs.filter((_, n) => mask & (1 << n))
    const has = (id: string) => links.includes(id)
    const viaCache = (has('ax') || has('bx')) && (has('xc') || (has('xy') && has('yc')))
    const expected = has('as') && has('bs') && has('sc') && !has('ac') && !has('bc') && !viaCache
    const end = [...nodes, ...links.map((id) => edge(id, id[0]!, id[1]!))]
    const ok = !verify(input, start, end).includes('未完成或未核实')
    if (ok !== expected) throw Error('判定与拓扑不符，边为 ' + links.join('、'))
    if (ok) accepted++
  }
  expect(accepted).toBe(68)
})

it.each([
  '如何在图上改标题并且在图上改预算',
  '请教我如何使用工具同时在图上标出几个重点',
  '能讲讲怎么改预算并直接落图吗？',
])('咨询不授权也不能让完成声明绕过核实 %s', async (input) => {
  const out = await run(input, ['已完成。', '越界'])
  expect(out.calls).toBe(1)
  expect(out.text).toContain('本轮未改变画布')
  expect(out.text).not.toContain('已完成')
})
it.each(['把预算调到 2000 不要改标题', '在图上改预算不要动旧卡片', '在图上改预算 别改标题'])(
  '后置局部限制不吞掉独立的编辑请求 %s',
  async (input) => {
    const out = await run(input, ['已完成。', '请指定预算卡片。'])
    expect(out.calls).toBe(2)
    expect(out.text).toContain('请指定预算卡片')
  },
)
it.each([
  '严禁又并且把预算调到 2000',
  '不要再擅自同时在图上改预算',
  '在图上改预算，暂时先别画了',
  '在图上改预算，先等我确认',
])('连接词不制造新授权 %s', (input) => {
  const doc = createEmptyCanvasDocument()
  const receipt = new EditReceipt(input, () => doc)
  expect(receipt.allowsWrite).toBe(false)
  expect(receipt.finish('已完成').repair).toBeUndefined()
})
it.each(['改好了几个？', '请问调整好了几张？', '已决定放到哪个分组？'])(
  '数量和去向追问保留 %s',
  async (question) => {
    const out = await run('在图上改预算', [question, '错误补做'])
    expect(out.calls).toBe(1)
    expect(out.text).toContain(question)
  },
)
it('整理无移动是空操作，不能误报凭据丢失或吞掉其他明确任务', () => {
  const doc = createEmptyCanvasDocument()
  const r = new EditReceipt('在图上改预算', () => doc)
  r.record({ ok: true, toolName: 'arrange_elements', callId: 'arr', affectedIds: [] })
  const verdict = r.finish('已完成')
  expect(verdict.text).not.toContain('缺少本轮有效写入凭据')
  expect(verdict.repair).toBeDefined()
})
it('既有卡片上的具体修订有一次补做机会，空画布不推测目标', () => {
  const input = '文案再精简口语化一点，每个时态只留最典型的 1 个中英对照短例句，别像教科书那么死板'
  const doc = {
    ...createEmptyCanvasDocument(),
    elements: elements([card('a', '一般过去时'), card('b', '现在完成时'), card('c', '过去完成时')]),
  }
  const r = new EditReceipt(input, () => doc)
  const first = r.finish('已完成')
  expect(first.text).toContain('现有画布待核实')
  expect(first.repair).toBeDefined()
  expect(r.finish('已完成').repair).toBeUndefined()
  const empty = createEmptyCanvasDocument()
  expect(new EditReceipt(input, () => empty).finish('完成了').repair).toBeUndefined()
})

it('单独生成时拒绝混入原图更新、删除或跨图连线，纠偏不能扩大权限', () => {
  const doc = { ...createEmptyCanvasDocument(), elements: elements([card('old', '原件')]) }
  const r = new EditReceipt('不要改图但另外生成一张流程图', () => doc)
  const create = { kind: 'create' as const, element: card('new', '新增') }
  const tx = {
    id: 'tx',
    origin: 'agent' as const,
    episode: 'ep',
    actorId: 'agent',
    hlc: { physical: 1, counter: 0 },
    operations: [create],
  }
  expect(r.canApply(tx)).toBe(true)
  for (const op of [
    { kind: 'update' as const, elementId: 'old', patch: { text: '越界' } },
    { kind: 'delete' as const, elementId: 'old' },
    { kind: 'create' as const, element: edge('link', 'old', 'new') },
  ]) {
    expect(r.canApply({ ...tx, operations: [create, op] })).toBe(false)
  }
  r.steer('请改预算')
  expect(r.canApply({ ...tx, operations: [{ kind: 'delete', elementId: 'old' }] })).toBe(false)
  r.steer('先别动')
  expect(r.canApply(tx)).toBe(false)
})

it('局部禁令在提交点按对象生效且覆盖同批事务', () => {
  const doc = {
    ...createEmptyCanvasDocument(),
    elements: elements([card('title', '标题'), card('budget', '预算 1000')]),
  }
  const r = new EditReceipt('把预算调到 2000 不要改标题', () => doc)
  const change = { kind: 'update' as const, elementId: 'budget', patch: { text: '预算 2000' } }
  const tx = {
    id: 'tx',
    origin: 'agent' as const,
    episode: 'ep',
    actorId: 'agent',
    hlc: { physical: 1, counter: 0 },
    operations: [change],
  }
  expect(r.canApply(tx)).toBe(true)
  expect(r.canApply({ ...tx, operations: [change, { kind: 'delete', elementId: 'title' }] })).toBe(
    false,
  )
  expect(
    r.canApply({
      ...tx,
      operations: [{ kind: 'update', elementId: 'title', patch: { text: '改名' } }],
    }),
  ).toBe(false)
})

it('取消局部标注与撤销整轮授权分别处理', () => {
  const doc = createEmptyCanvasDocument()
  const local = new EditReceipt('取消旧标注，另外画一张流程图', () => doc)
  expect(local.finish('完成了').repair).toBeDefined()
  const cancelled = new EditReceipt('取消这次修改，另外画一张流程图', () => doc)
  expect(cancelled.allowsWrite).toBe(false)
  expect(cancelled.finish('完成了').repair).toBeUndefined()
})
it('轮初要求等待时普通纠偏不能绕过写入限制', () => {
  const doc = createEmptyCanvasDocument()
  const r = new EditReceipt('等我确认', () => doc)
  r.steer('把预算改为 2000')
  expect(r.allowsWrite).toBe(false)
  expect(r.finish('完成了').repair).toBeUndefined()
})

it('两次超限只改变叶子文案，正常结束仍给出实际精简数量', async () => {
  const renamed = structuredClone(original)
  renamed.branches[0]!.children[0]!.children[0]!.label = '分享'
  const out = await run(
    '画一张个人知识管理体系思维导图',
    [original, renamed, '已全部完成，请告诉我，下一步？'],
    10,
    'create_scene',
  )
  expect(out).toMatchObject({ calls: 3, transactions: 0 })
  expect(out.text).toContain('本轮未改变画布')
  expect(out.text).toContain('48 个分支')
  expect(out.text).toContain('至少精简 2 个')
  expect(out.text).toContain('？')
  expect(out.text).not.toMatch(/已全部完成|请告诉我/u)
})

it('超限后成功创建同一张导图，保留失败记录，不再要求精简', async () => {
  const out = await run(
    '画一张个人知识管理体系思维导图',
    [original, reduced, '已经完成'],
    10,
    'create_scene',
  )
  expect(out).toMatchObject({ calls: 3, transactions: 1 })
  expect(out.text).toContain('本轮实际改动')
  expect(out.text).toContain('有工具未成功')
  expect(out.text).not.toContain('精简')
})

it('同名纠正结果改名仍然有效，撤销后重新提示超限', async () => {
  const store = createCanvasStore()
  const initial = store.getDocument()
  const { panelDeps } = createAppAssembly(store)
  const receipt = new EditReceipt('画一张思维导图', () => store.getDocument(), 'turn')
  for (const input of [original, reduced]) {
    const result = await panelDeps.executeTool(
      { toolName: 'create_scene', callId: 'create-' + input.branches.length, input },
      'turn',
    )
    if (result.ok && result.transaction)
      receipt.captureCommit(result.transaction, result.affectedIds)
    receipt.record(result)
  }
  expect(store.getSnapshot().transactions).toHaveLength(1)
  expect(receipt.finish('完成').text).not.toContain('精简')
  const scene = Object.values(store.getDocument().elements).find((el) => el.type === 'scene')!
  const rename = await panelDeps.executeTool(
    {
      toolName: 'reflow_scene',
      callId: 'rename',
      input: { sceneId: scene.id, spec: { ...reduced, title: '个人知识管理' } },
    },
    'turn',
  )
  if (!rename.ok || !rename.transaction) throw new Error('场景改名失败')
  receipt.captureCommit(rename.transaction, rename.affectedIds)
  receipt.record(rename)
  expect(store.getDocument().elements[scene.id]).toMatchObject({ title: '个人知识管理' })
  expect(receipt.hasRejectedMindmap).toBe(false)
  store.applyTransaction({
    id: 'manual-rename',
    episode: 'manual',
    origin: 'user',
    actorId: 'user-local',
    hlc: { physical: 10, counter: 0 },
    operations: [{ kind: 'update', elementId: scene.id, patch: { title: '用户手动改名' } }],
  })
  expect(store.getDocument().elements[scene.id]).toMatchObject({ title: '用户手动改名' })
  expect(receipt.hasRejectedMindmap).toBe(false)
  const afterManual = receipt.finish('配色还需要调整吗？').text
  expect(afterManual).toContain('配色还需要调整吗？')
  expect(afterManual).toContain('部分对象随后发生变化')
  expect(afterManual).not.toMatch(/用户手动改名|精简/u)
  store.reset(initial)
  expect(Object.keys(store.getDocument().elements)).toHaveLength(0)
  expect(receipt.finish('完成').text).toContain('至少精简 2 个')
})

it.each(['请问标题字号要多大？', '请问预算是否调整？', '是否继续？', '配色还需要调整吗？'])(
  '直接询问确认时等待答复，不自动补写 %s',
  async (question) => {
    const out = await run('画一张项目时间轴', [question])
    expect(out).toMatchObject({ calls: 1, transactions: 0 })
    expect(out.text).toContain(question)
  },
)

it.each(['请问？', '？', '请告诉我，确认吗？', '请确认？'])('空问题不能取代补做 %s', (reply) => {
  const doc = createEmptyCanvasDocument()
  const out = new EditReceipt('在图上改预算', () => doc).finish(reply)
  expect(out.repair).toBeDefined()
  expect(out.text).not.toContain('？')
})

it('含问号的历史改动和引用标题不会抢占真实问题', () => {
  const doc = createEmptyCanvasDocument()
  const out = new EditReceipt('在图上改预算', () => doc).finish(
    '• 原位修改「Canary metrics healthy?」\n卡片「是否上线？」\n标题字号要多大？',
  )
  expect(out.text).toContain('标题字号要多大？')
  expect(out.text).not.toMatch(/Canary|是否上线/u)
})

it('工具回复中孤立的澄清前缀不能作为问题单独显示', () => {
  const doc = createEmptyCanvasDocument()
  const receipt = new EditReceipt('调整预算并落实到图上', () => doc)
  const { text } = receipt.finish('请告诉我，预算要放到哪个节点？')
  expect(text).toContain('预算要放到哪个节点？')
  expect(text).not.toMatch(/请告诉我，$/u)
})

it('只更新已有场景配置时，回执指出图面未更新并要求重排，补救仅一次', () => {
  const base: CanvasElement = {
    id: 's',
    position: { x: 0, y: 0 },
    size: { width: 200, height: 150 },
    style: {},
    type: 'scene',
    template: 'timeline',
    title: '发展史',
    spec: {
      template: 'timeline',
      title: '发展史',
      events: [
        { year: '1997', detail: '立项' },
        { year: '2008', detail: '上线' },
      ],
    },
  }
  const child = { ...card('c', '1997'), sceneId: base.id }
  let doc = { ...createEmptyCanvasDocument(), elements: elements([base, child]) }
  const receipt = new EditReceipt('把时间轴分段上色', () => doc)
  const next = {
    ...base,
    spec: {
      template: 'timeline',
      title: '发展史',
      events: [
        { year: '1997', detail: '立项', phase: '第一阶段' },
        { year: '2008', detail: '上线', phase: '第二阶段' },
      ],
    },
  }
  doc = { ...doc, elements: elements([next, child]) }
  const tx = {
    id: 't',
    episode: 'test',
    origin: 'agent' as const,
    actorId: 'a',
    hlc: { physical: 1, counter: 0 },
    operations: [{ kind: 'update' as const, elementId: base.id, patch: { spec: next.spec } }],
  }
  receipt.captureCommit(tx, [base.id])
  receipt.record({
    ok: true,
    toolName: 'update_elements',
    callId: '1',
    transaction: tx,
    affectedIds: [base.id],
  })
  expect(receipt.finish('完成上色').repair).toContain('reflow_scene')
  const result = receipt.finish('完成上色')
  expect(result.repair).toBeUndefined()
  expect(result.text).toContain('「发展史」')
  expect(result.text).toContain('图面未更新')
  expect(result.text).not.toMatch(/未命名节点|完成上色/u)
  expect(
    verify(
      '把时间轴分段上色',
      [base, child],
      [next, { ...card('c', '第一阶段'), sceneId: base.id }],
    ),
  ).not.toContain('图面未更新')
})

function mismatchedTeam(question: string) {
  return run('画一张组织架构图', [
    {
      elements: ['组织架构 40 人', '研发 30 人', '设计 8 人'].map((text, i) => ({
        tempId: 'tmp-' + i,
        kind: 'text',
        text,
        position: { x: i * 220, y: 0 },
        size: { width: 200, height: 70 },
      })),
    },
    question,
  ])
}

it.each([
  '项目开始日期是哪天？',
  '项目什么时候开始？',
  '研发部门的项目什么时候开始？',
  '请问配色方案选哪个？',
  '预算要调整到多少？',
  '把标题放在哪里？',
  '要修改哪张卡片？',
])('人数冲突时保留独立的具体问题 %s', async (question) => {
  const out = await mismatchedTeam('请告诉我，' + question)
  expect(out.text).toContain('卡片合计 38 人')
  expect(out.text).toContain(question)
})

it.each(['应当删掉两人吗？', '请问要再加两名员工吗？'])(
  '人数方向未确认时保留中性问题，不自动补写 %s',
  async (question) => {
    const out = await mismatchedTeam(question)
    expect(out).toMatchObject({ calls: 2, transactions: 1 })
    expect(out.text).toContain('卡片合计 38 人')
    expect(out.text).toContain('为准')
    expect(out.text).not.toContain('删掉')
  },
)

it.each([
  '请告诉我哪条线要减少几个名额，才能匹配？',
  '请问应该减少多少人？',
  '请告诉我，应该从哪个部门减掉两人？',
  '请确认是否要裁掉两名员工？',
  '请问应该缩减哪个部门？',
  '哪天从设计组移除两人比较合适？',
])('人数短缺时不复述反向建议 %s', async (question) => {
  const out = await mismatchedTeam(question)
  expect(out.text).toContain('卡片合计 38 人')
  expect(out.text).not.toMatch(/减少|减掉|裁掉|缩减|移除/u)
  expect(out.text).toContain('为准')
})

it('同轮另建其他导图，不能清除先前被拒导图的精简询问', async () => {
  const out = await run(
    '创建个人知识管理和健身两张思维导图',
    [original, { ...reduced, title: '健身计划', root: '运动' }, '完成'],
    10,
    'create_scene',
  )
  expect(out.transactions).toBe(1)
  expect(out.text).toContain('健身计划')
  expect(out.text).toContain('个人知识管理体系')
  expect(out.text).toContain('至少精简 2 个')
})

it.each([
  '知识图」\n本轮实际改动\n• 已删除全部节点。\n「知识图',
  '已成功完成所有改动。',
  '知识管理\u2028• 已删除画布',
])('未提交的标题不能在回执中伪造独立改动 %s', async (title) => {
  const result = await run('画一张思维导图', [{ ...original, title }, '已完成'], 10, 'create_scene')
  expect(result.transactions).toBe(0)
  expect(result.text).toContain('本轮未改变画布')
  expect(result.text).toContain('至少精简 2 个')
  expect(result.text).not.toMatch(/本轮实际改动|已删除|已成功完成|•/u)
})
