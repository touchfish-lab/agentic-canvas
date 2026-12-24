import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import type { ScriptedRuntime } from '../../../shared/agent-runtime'
import type { AttributedTransaction, CanvasOperation } from '../../../shared/transaction'
import { AgentHarness } from '../../harness'
import { createMockRuntimeProvider, createOpenAICompatibleProvider } from '..'
import type { ProviderRuntime } from '../providers/runtime'

const node = (id: string, text: string) => ({
  id,
  text,
  type: 'text' as const,
  position: { x: 0, y: 0 },
  size: { width: 140, height: 60 },
  style: {},
})
const userEdit = (id: string, ...operations: CanvasOperation[]): AttributedTransaction => ({
  id,
  operations,
  origin: 'user',
  actorId: 'human',
  episode: 'user',
  hlc: { physical: 1, counter: 0 },
})

// 经过真实装配和中间件，只替换上游 SSE。让工具返回的影响列表故意偏离实际提交。
async function exercise(
  mode: 'extra' | 'overwrite' | 'fake' | 'cascade' | 'nested' | 'independent',
) {
  const store = createCanvasStore()
  if (mode === 'cascade')
    store.applyTransaction(
      userEdit(
        'seed',
        { kind: 'create', element: node('a', '前置') },
        { kind: 'create', element: node('b', '后续') },
        {
          kind: 'create',
          element: {
            id: 'ab',
            style: {},
            type: 'connector',
            fromId: 'a',
            toId: 'b',
            position: { x: 0, y: 0 },
            size: { width: 0, height: 0 },
          },
        },
      ),
    )
  if (mode === 'nested' || mode === 'independent') {
    store.subscribe((_, event) => {
      const tx = event.transaction
      if (tx?.origin !== 'agent') return
      const op = tx.operations[0]
      if (op?.kind !== 'create' || typeof op.element.id !== 'string') throw Error('需要真实创建')
      store.applyTransaction(
        userEdit(
          'reentrant',
          mode === 'nested'
            ? { kind: 'update', elementId: op.element.id, patch: { text: '人工重写' } }
            : { kind: 'create', element: node('user', '人工创建') },
        ),
      )
    })
  }
  let calls = 0
  const tool = mode === 'cascade' ? 'delete_elements' : 'create_elements'
  const input =
    mode === 'cascade'
      ? { elementIds: ['a'] }
      : {
          elements: [
            {
              kind: 'text',
              tempId: 'tmp-test',
              text: '真实提交',
              position: { x: 10, y: 10 },
              size: { width: 140, height: 60 },
            },
          ],
        }
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async () => {
        const delta =
          ++calls === 1
            ? {
                tool_calls: [
                  {
                    index: 0,
                    id: 'tool',
                    type: 'function',
                    function: { name: tool, arguments: JSON.stringify(input) },
                  },
                ],
              }
            : { content: '已完成所有修改。' }
        return new Response(
          'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    }),
  })
  const harness = new AgentHarness({
    ...panelDeps,
    plugins: [
      {
        name: '模拟工具结果与提交之间的偏差',
        beforeToolCall({ episode, call }) {
          if (mode !== 'fake') return
          const op = { kind: 'create' as const, element: node('other', '人工创建') }
          store.applyTransaction(userEdit('other-tx', op))
          return {
            kind: 'block',
            result: {
              ok: true,
              toolName: tool,
              callId: call.callId,
              affectedIds: ['other'],
              transaction: {
                ...userEdit('never-committed', op),
                origin: 'agent',
                episode,
              },
            },
          }
        },
        afterToolCall({ result }) {
          if (!result.ok) throw Error(result.message)
          if (mode === 'extra') {
            store.applyTransaction(
              userEdit('manual', { kind: 'create', element: node('other', '人工创建') }),
            )
            return { ...result, affectedIds: [...result.affectedIds, 'other'] }
          }
          if (mode === 'overwrite')
            store.applyTransaction(
              userEdit('manual', {
                kind: 'update',
                elementId: result.affectedIds[0]!,
                patch: { text: '人工重写' },
              }),
            )
          if (mode === 'cascade') return { ...result, affectedIds: ['a'] }
        },
      },
    ],
  })
  let text = ''
  for await (const e of harness.send(mode === 'cascade' ? '删除前置节点' : '添加真实提交卡片'))
    if (e.kind === 'text-delta') text += e.text
  expect(calls).toBe(2)
  const summary = (panelDeps.runtime as ProviderRuntime).lastReceiptSummary
  return { text, summary, snapshot: store.getSnapshot() }
}

it('工具多报人工对象时只认领真实提交且完整保留模型回复原文', async () => {
  const { text, summary, snapshot } = await exercise('extra')
  expect(snapshot.transactions.map((t) => t.origin)).toEqual(['agent', 'user'])
  expect(text).toBe('已完成所有修改。')
  expect(summary?.changes).toEqual(['新增「真实提交」'])
  expect(summary?.changes.join('\n')).not.toContain('人工创建')
})
it('中间件返回同轮伪事务不能认领用户写入，并在事实摘要标记未核实写入', async () => {
  const { text, summary, snapshot } = await exercise('fake')
  expect(snapshot.transactions.map((t) => t.origin)).toEqual(['user'])
  expect(text).toBe('已完成所有修改。')
  expect(summary?.changed).toBe(false)
  expect(summary?.hasUnverifiedWrite).toBe(true)
  expect(summary?.changes.join('\n')).not.toContain('人工创建')
})
it('提交与工具返回之间用户已改写，不把新文案当成 Agent 写入', async () => {
  const { text, summary, snapshot } = await exercise('overwrite')
  expect(Object.values(snapshot.document.elements)[0]).toMatchObject({ text: '人工重写' })
  expect(text).toBe('已完成所有修改。')
  expect(summary?.externallyModified).toBe(true)
  expect(summary?.changes.join('\n')).not.toContain('人工重写')
})
it('工具漏报时仍核对实际级联删除', async () => {
  const { text, summary, snapshot } = await exercise('cascade')
  expect(Object.keys(snapshot.document.elements)).toEqual(['b'])
  expect(text).toBe('已完成所有修改。')
  expect(summary?.changes).toContain('删除原件「前置」')
  expect(summary?.changes).toContain('删除原件「前置 → 后续」')
})

it.each(['nested', 'independent'] as const)(
  '同步订阅者改写时保留独立的提交证据 %s',
  async (mode) => {
    const { text, summary, snapshot } = await exercise(mode)
    expect(snapshot.transactions.map((t) => t.origin)).toEqual(['agent', 'user'])
    expect(text).toBe('已完成所有修改。')
    expect(summary?.hasUnverifiedWrite).toBe(false)
    expect(summary?.changes.join('\n')).not.toContain('人工')
    if (mode === 'nested') {
      expect(summary?.externallyModified).toBe(true)
      expect(summary?.changed).toBe(false)
    } else {
      expect(summary?.changes).toEqual(['新增「真实提交」'])
    }
  },
)

it.each([
  ['converse', false],
  ['converse', true],
  ['converse', 'fake'],
  ['converse', 'deleteOnly'],
  ['step', false],
  ['step', true],
  ['step', 'fake'],
  ['step', 'deleteOnly'],
] as const)('%s 审批删除按实际提交核实删除和补线，确认=%s', async (mode, approve) => {
  const store = createCanvasStore()
  store.applyTransaction(
    userEdit(
      'seed',
      { kind: 'create', element: node('a', '需求') },
      { kind: 'create', element: { ...node('b', '设计'), position: { x: 240, y: 0 } } },
      { kind: 'create', element: { ...node('c', '草稿'), position: { x: 480, y: 0 } } },
    ),
  )
  store.setSelection(['c'])
  const actions = [
    ['connect_elements', { connections: [{ fromId: 'a', toId: 'b' }] }],
    ['delete_elements', { elementIds: ['c'] }],
    ['delete_elements', { elementIds: ['a'] }],
  ] as const
  const tools = approve === 'deleteOnly' ? actions.slice(1) : actions
  const approvalId = approve === 'deleteOnly' ? 'call-0' : 'call-1'
  const approved = approve === true || approve === 'deleteOnly'
  const delta = {
    tool_calls: tools.map(([name, input], index) => ({
      index,
      id: 'call-' + index,
      type: 'function',
      function: { name, arguments: JSON.stringify(input) },
    })),
  }
  let requests = 0
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider:
      mode === 'converse'
        ? createMockRuntimeProvider()
        : createOpenAICompatibleProvider({
            fetchImpl: async () => {
              requests++
              return new Response(
                'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
                { headers: { 'content-type': 'text/event-stream' } },
              )
            },
          }),
  })
  if (mode === 'converse') {
    const runtime = panelDeps.runtime as ScriptedRuntime
    runtime.load(
      tools.map(([toolName, input], index) => ({
        kind: 'call',
        call: { toolName, input, callId: 'call-' + index },
      })),
    )
  }
  const harness = new AgentHarness({
    ...panelDeps,
    maxSteps: 3,
    approvalResolved: (id) => id === approvalId,
    executeTool: async (call, episode, signal) => {
      if (call.callId !== approvalId || approved)
        return panelDeps.executeTool(call, episode, signal)
      const { callId, toolName } = call
      if (approve === 'fake')
        return {
          ok: true,
          callId,
          toolName,
          affectedIds: ['c'],
          transaction: {
            ...userEdit('never-committed', { kind: 'delete', elementId: 'c' }),
            origin: 'agent',
            episode,
          },
        }
      return { ok: false, code: 'execution_failed', callId, toolName, message: '已取消删除。' }
    },
  })
  const events = []
  for await (const e of harness.send('删除选中的草稿，并补齐连线')) events.push(e)
  expect(requests).toBe(mode === 'converse' ? 0 : 1)
  const { elements } = store.getDocument()
  expect(elements.a).toBeDefined()
  expect(Boolean(elements.c)).toBe(!approved)
  expect(Object.values(elements).filter((e) => e.type === 'connector')).toMatchObject(
    approve === 'deleteOnly' ? [] : [{ fromId: 'a', toId: 'b' }],
  )
  const text = events
    .filter((e) => e.kind === 'text-delta')
    .map((e) => e.text)
    .join('')
  expect(events.filter((e) => e.kind === 'text-done')).toHaveLength(1)
  if (approve === 'fake') {
    expect(text).toContain('未核实删除事务')
    expect(text).not.toContain('已按确认删除')
  } else expect(text).toContain(approve ? '已按确认删除' : '已取消删除')
  if (approve === 'deleteOnly') expect(text).toContain('未执行补线')
  else {
    expect(text.match(/新增「需求 → 设计」/gu)).toHaveLength(1)
    expect(text).not.toContain('未执行补线')
  }
  expect(events.at(-1)).toMatchObject({
    kind: 'turn-finished',
    stopReason: approved ? 'completed' : 'error',
  })
})
