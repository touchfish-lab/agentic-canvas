import { expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import { createCanvasStore } from '../../../canvas/store'
import type { ScriptedRuntime } from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { original, reduced } from '../../../tools/__tests__/fixtures/v3-new13'
import { AgentHarness } from '../../harness'
import { appendReference } from '../../referenceAttachment'
import { createMockRuntimeProvider, createOpenAICompatibleProvider } from '..'

// 仅固定模型的答复，工具、事务和回执均走应用装配。
function setup() {
  const store = createCanvasStore()
  let requests = 0
  const replies: (string | ToolCall)[] = []
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async () => {
        const reply = replies[requests++]
        if (reply === undefined) throw new Error('出现非预期的自动补做')
        const delta =
          typeof reply === 'string'
            ? { content: reply }
            : {
                tool_calls: [
                  {
                    id: reply.callId,
                    index: 0,
                    function: { name: reply.toolName, arguments: JSON.stringify(reply.input) },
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
  async function run(
    prompt: string,
    steps: (string | ToolCall)[],
    steer?: 'beforeUpdate' | 'duringReflow',
    beforeUpdateText = '暂时不要重排',
  ) {
    replies.push(...steps)
    const harness = new AgentHarness({
      ...panelDeps,
      executeTool(call, episode, signal) {
        // 模拟工具已经分派、尚未提交时用户撤回重排。
        if (steer === 'duringReflow' && call.toolName === 'reflow_scene')
          expect(harness.steer('先不要重排')).toBe(true)
        return panelDeps.executeTool(call, episode, signal)
      },
    })
    const results: ToolExecutionResult[] = []
    let text = ''
    for await (const event of harness.send(prompt)) {
      if (event.kind === 'text-delta') text += event.text
      if (event.kind === 'tool-finished') results.push(event.result)
      if (event.kind === 'tool-started' && steer === 'beforeUpdate' && !results.length)
        expect(harness.steer(beforeUpdateText)).toBe(true)
    }
    return { text, requests, results, transactions: store.getSnapshot().transactions.length }
  }
  return { store, run, panelDeps }
}

async function sceneSetup(mock = false) {
  const { store, run, panelDeps } = setup()
  const deps = mock
    ? createAppAssembly(store, { runtimeProvider: createMockRuntimeProvider() }).panelDeps
    : panelDeps
  const seed = await deps.executeTool(
    { toolName: 'create_scene', callId: 'seed', input: reduced },
    'seed',
  )
  if (!seed.ok) throw new Error(seed.message)
  const items = () => Object.values(store.getDocument().elements)
  const scene = items().find((el) => el.type === 'scene')!
  const visible = () => items().filter((el) => el.sceneId === scene.id)
  const children = visible()
  const spec = { ...reduced, root: '新主题' }
  const update = {
    toolName: 'update_elements',
    callId: 'update',
    input: { updates: [{ elementId: scene.id, spec }] },
  }
  const reflow = { toolName: 'reflow_scene', callId: 'reflow', input: { sceneId: scene.id } }
  function expectConfigOnly() {
    expect(store.getDocument().elements[scene.id]).toMatchObject({ spec })
    expect(visible()).toEqual(children)
    expect(store.getSnapshot().transactions).toHaveLength(2)
  }
  const editChild = {
    toolName: 'update_elements',
    callId: 'child',
    input: {
      updates: [{ elementId: children.find((c) => c.type === 'shape')!.id, text: '越界改图' }],
    },
  }
  const mixed = {
    ...update,
    callId: 'mixed',
    input: { updates: [...update.input.updates, ...editChild.input.updates] },
  }
  return { store, run, deps, update, reflow, editChild, mixed, expectConfigOnly }
}

it.each([
  '只修改场景配置，暂时不要重排',
  '只改配置',
  '仅更新场景规格',
  '修改场景配置，不用重排',
  '修改场景配置，不要对导图重新布局',
  '修改场景配置，不要把已有场景重排',
  '修改场景配置，暂时不重新布局',
  '修改场景配置，不重新排版',
  '修改场景配置，别动布局',
  '修改场景配置，不要执行 reflow_scene',
  '仅限更新场景配置',
  '仅更新场景配置，请问是否需要重排？',
  '只修改场景配置，说明写「然后重排」',
  '只改配置，等需要时再重排',
  '只改配置，是否再重排',
  '只改配置，随后重新布局，可以吗？',
  '只改配置，然后重排，可以吗',
  '只改配置，重排先放一放',
  '仅更新规格并重新布局，但禁止重排',
])('配置写入后不自动要求重排 %s', async (prompt) => {
  const { run, update, expectConfigOnly } = await sceneSetup()
  const out = await run(prompt, [update, '已经更新。'])
  expect(out.requests).toBe(2)
  expect(out.text).toContain('图面未更新')
  expectConfigOnly()
})

it.each(['initial', 'beforeUpdate', 'duringReflow'] as const)(
  '禁止重排后拒绝主动工具写入且保留配置 %s',
  async (when) => {
    const { run, update, reflow, expectConfigOnly } = await sceneSetup()
    const prompt = when === 'initial' ? '仅更新场景 spec' : '把导图根节点改为新主题'
    const out = await run(prompt, [update, reflow, '完成。'], when === 'initial' ? undefined : when)
    expect(out.results).toMatchObject([{ ok: true }, { ok: false, toolName: 'reflow_scene' }])
    expectConfigOnly()
  },
)

it('非分步入口拒绝夹带子卡的配置修改，手动重排仍然可用', async () => {
  const { deps, update, reflow, editChild, mixed, expectConfigOnly } = await sceneSetup(true)
  const runtime = deps.runtime as ScriptedRuntime
  runtime.load([
    { kind: 'call', call: mixed },
    { kind: 'call', call: update },
    { kind: 'call', call: editChild },
    { kind: 'call', call: reflow },
  ])
  const results = []
  for await (const event of new AgentHarness(deps).send('只修改场景配置，保持图面不变'))
    if (event.kind === 'tool-finished') results.push(event.result)
  expect(results).toMatchObject([
    { ok: false, toolName: 'update_elements' },
    { ok: true },
    { ok: false, toolName: 'update_elements' },
    { ok: false, toolName: 'reflow_scene' },
  ])
  expectConfigOnly()
  expect((await deps.executeTool(reflow, 'manual')).ok).toBe(true)
})

it.each([
  ['只更新场景配置', undefined],
  ['只修改场景配置，保持图面不变', undefined],
  ['仅更新场景配置，所有卡片保持原样', undefined],
  ['只改配置，把图面保持不变', undefined],
  ['仅更新场景配置，汇报线保持原样', undefined],
  ['修改场景配置', 'beforeUpdate'],
] as const)('拒绝混入配置的子卡编辑和单独改图 %s', async (prompt, steer) => {
  const { run, update, editChild, mixed, expectConfigOnly } = await sceneSetup()
  const out = await run(prompt, [mixed, update, editChild, '完成。'], steer)
  expect(out.results).toMatchObject([{ ok: false }, { ok: true }, { ok: false }])
  expect(out.text).toContain('图面未更新')
  expectConfigOnly()
})

async function setupBudget(mock = false) {
  const scene = await sceneSetup(mock)
  const card = {
    kind: 'text',
    tempId: 'tmp-budget',
    text: '预算 1000',
    position: { x: -600, y: -600 },
    size: { width: 180, height: 60 },
  }
  const seed = await scene.deps.executeTool(
    { toolName: 'create_elements', callId: 'budget', input: { elements: [card] } },
    'manual',
  )
  if (!seed.ok) throw new Error(seed.message)
  const elementId = seed.affectedIds[0]!
  const budget = {
    toolName: 'update_elements',
    callId: 'amount',
    input: { updates: [{ elementId, text: '预算 2000' }] },
  }
  return { ...scene, elementId, budget }
}

it.each([true, false])('独立预算不能授权夹带子卡更新（对话入口 %s）', async (mock) => {
  const { store, deps, run, update, editChild, budget, elementId } = await setupBudget(mock)
  const prompt = '只改配置，另外把预算改为 2000'
  const mixed = {
    ...update,
    callId: 'mixed',
    input: {
      updates: [...update.input.updates, ...budget.input.updates, ...editChild.input.updates],
    },
  }
  const calls = [mixed, update, editChild, budget]
  const results: ToolExecutionResult[] = []
  if (mock) {
    const runtime = deps.runtime as ScriptedRuntime
    runtime.load(calls.map((call) => ({ kind: 'call', call })))
    for await (const event of new AgentHarness(deps).send(prompt))
      if (event.kind === 'tool-finished') results.push(event.result)
  } else results.push(...(await run(prompt, [...calls, '完成。'])).results)
  expect(results.map((r) => r.ok)).toEqual([false, true, false, true])
  expect(store.getDocument().elements[elementId]).toMatchObject({ text: '预算 2000' })
  expect(store.getSnapshot().transactions).toHaveLength(4)
})

it('额外授权只绑定原有目标，不能把无关卡片改成预算', async () => {
  const { run, deps, update, budget, elementId } = await setupBudget()
  const other = await deps.executeTool(
    { ...budget, input: { updates: [{ elementId, text: '开支 1000' }] } },
    'manual',
  )
  expect(other.ok).toBe(true)
  const out = await run('只改配置，另外修改预算', [update, budget, '完成。'])
  expect(out.results.map((r) => r.ok)).toEqual([true, false])
})

it.each(['不要改知识管理，修改场景配置', '不要改原图，另外画一张流程图'])(
  '对话入口也要拒绝受保护对象的更新 %s',
  async (prompt) => {
    const { deps, store, editChild } = await sceneSetup(true)
    const runtime = deps.runtime as ScriptedRuntime
    runtime.load([{ kind: 'call', call: editChild }])
    const results = []
    for await (const event of new AgentHarness(deps).send(prompt))
      if (event.kind === 'tool-finished') results.push(event.result)
    expect(results).toMatchObject([{ ok: false }])
    expect(store.getSnapshot().transactions).toHaveLength(1)
  },
)

it.each([
  ['修改场景配置，把预算改为 2000', '暂时不要重排', true],
  ['修改场景配置，另外修改预算', '暂时不要重排', true],
  ['修改场景配置', '暂时不要重排，把预算改为 2000', true],
  ['把预算改为 2000，暂时不要重排', '另外修改场景配置', true],
  ['把预算改为 2000', '修改场景配置，暂时不要重排', true],
  ['把预算改为 2000，暂时不要重排', '只修改场景配置', false],
] as const)(
  '配置编辑与重排禁令按本轮授权决定预算能否修改 %s → %s',
  async (prompt, steer, allowed) => {
    const { store, run, update, reflow, budget, mixed, elementId } = await setupBudget()
    const out = await run(prompt, [mixed, update, budget, reflow, '完成。'], 'beforeUpdate', steer)
    expect(out.results.map((r) => r.ok)).toEqual([false, true, allowed, false])
    expect(store.getDocument().elements[elementId]).toMatchObject({
      text: allowed ? '预算 2000' : '预算 1000',
    })
  },
)

it('仅禁止重排时仍可按要求原位修改卡片文字', async () => {
  const { run, editChild } = await sceneSetup()
  const out = await run('修改这张卡片的文字，不要重排', [editChild, '完成。'])
  expect(out.results).toMatchObject([{ ok: true }])
  expect(out.transactions).toBe(2)
})

it.each([false, true])('对话入口超限且未提交也结算一次（有结束语 %s）', async (answered) => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store, { runtimeProvider: createMockRuntimeProvider() })
  const runtime = panelDeps.runtime as ScriptedRuntime
  runtime.load([
    { kind: 'call', call: { toolName: 'create_scene', callId: 'large', input: original } },
    ...(answered ? [{ kind: 'say' as const, text: '已全部完成。' }] : []),
  ])
  let text = ''
  for await (const event of new AgentHarness(panelDeps).send('画一张思维导图'))
    if (event.kind === 'text-delta') text += event.text
  expect(store.getSnapshot().transactions).toHaveLength(0)
  expect(text).not.toContain('已全部完成')
  expect(text.match(/至少精简 2 个/gu)).toHaveLength(1)
})

it.each(['先只改配置，然后重排', '仅更新场景规格并重新布局', '只改配置，随后重新布局'])(
  '明确要求的后续重排仍可执行 %s',
  async (prompt) => {
    const { run, update, reflow } = await sceneSetup()
    const out = await run(prompt, [update, reflow, '完成。'])
    expect(out.results).toMatchObject([{ ok: true }, { ok: true }])
    expect(out.transactions).toBe(3)
  },
)

it('附件和引号内的禁令不能阻止指令要求的重排', async () => {
  const { run, update, reflow } = await sceneSetup()
  const prompt = appendReference('把导图标题改为「只改配置」，然后重排', {
    name: '参考.txt',
    text: '不要重排',
  })
  const out = await run(prompt, [update, reflow, '完成。'])
  expect(out.results).toMatchObject([{ ok: true }, { ok: true }])
  expect(out.transactions).toBe(3)
})

it.each([
  '请告诉我，项目开始日期是哪天？',
  '请确认, 项目什么时候开始？',
  '请问，项目开始日期是哪天？',
  '项目开始日期是哪天？',
  '请问项目哪天开始？',
  '请问项目什么时候完成？',
  '请问需要哪几个人？',
  '需要几名负责人？',
  '项目计划何日启动？',
  '项目开始日期定在 2026-01-01 可以吗？',
  '2027年1月1日启动可以吗？',
  '明天开始合适吗？',
  '请问项目开始时间是？',
  '项目由谁负责？',
  '项目要放在哪里？',
])('保留具体追问，等待答复 %s', async (reply) => {
  const out = await setup().run('画一张项目时间轴', [reply])
  expect(out).toMatchObject({ requests: 1, transactions: 0 })
  expect(out.text).toContain(reply.split(/[，,]/u).at(-1)!.trim())
  expect(out.text).not.toMatch(/请告诉我|请确认/u)
})

it('孤立引导语和完成声明不能替代具体问题', async () => {
  const out = await setup().run('画一张项目时间轴', ['请告诉我，已写入哪天？', '请告诉我，'])
  expect(out).toMatchObject({ requests: 2, transactions: 0 })
  expect(out.text).not.toMatch(/请告诉我|已写入/u)
})
