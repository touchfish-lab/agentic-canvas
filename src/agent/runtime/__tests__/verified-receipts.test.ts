import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import { AgentHarness } from '../../harness'
import { createOpenAICompatibleProvider } from '..'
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
  receipt.record({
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
      ],
    },
  })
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
async function run(input: string, replies: (string | object)[]) {
  const store = createCanvasStore()
  let calls = 0
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async () => {
        const reply = replies[calls++]
        if (!reply) throw new Error('请求越界')
        const delta =
          typeof reply === 'string'
            ? { content: reply }
            : {
                tool_calls: [
                  {
                    id: 'test',
                    index: 0,
                    function: { name: 'create_elements', arguments: JSON.stringify(reply) },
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
  for await (const event of new AgentHarness(panelDeps).send(input))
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
  expect(result).toEqual({ calls: 3, text: '本轮实际改动\n• 新增「保险 2000」', transactions: 1 })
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
